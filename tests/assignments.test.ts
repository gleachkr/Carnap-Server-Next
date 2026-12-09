import { describe, expect, setDefaultTimeout, test } from "bun:test";

import type { CompiledContentArtifact } from "../src/worker/domain/content";
import type { Env } from "../src/worker/env";
import { CONTENT_SCRIPT_ASSET } from "../src/worker/web/script-assets";
import { CONTENT_STYLE_SHEET } from "../src/worker/web/style-assets";
import { utcTimestampText } from "../src/worker/web/timestamp-formats";
import { grantTestContentAuthor } from "./helpers/admin";
import { appRequest, createTestApp } from "./helpers/app";
import {
  authHeaders,
  createCourse,
  enrollStudent,
  jsonRequest,
  type LoginResult,
  login,
  withStorage,
} from "./helpers/http";
import type { TestStorage } from "./helpers/storage";

setDefaultTimeout(30_000);

interface ContentItemResponse {
  readonly item: { readonly id: string };
}

interface ContentRevisionResponse {
  readonly revision: {
    readonly compiled: CompiledContentArtifact;
    readonly createdAt: string;
    readonly id: string;
  };
}

interface AssignmentResponse {
  readonly assignment: {
    readonly assessmentMode: string;
    readonly contentRevisionId: string;
    readonly description: string;
    readonly dueAt: string | null;
    readonly gradesVisibleAt: string | null;
    readonly id: string;
    readonly listed: boolean;
    readonly maxAttempts: number;
    readonly state: string;
    readonly title: string;
  };
  readonly contentRevision: { readonly id: string };
  readonly contentVersions: readonly {
    readonly contentRevisionId: string;
    readonly note: string;
  }[];
  readonly exerciseExcuses: readonly {
    readonly exerciseId: string;
    readonly reason: string;
    readonly status: string;
  }[];
  readonly renderedHtml: string;
  readonly requiredComponents: readonly string[];
}

interface AssignmentListResponse {
  readonly assignments: readonly AssignmentResponse["assignment"][];
}

interface ItemListResponse {
  readonly items: readonly AssignmentResponse["assignment"][];
}

interface CourseGradebookResponse {
  readonly assignments: readonly { readonly id: string }[];
}

function source(exerciseId: string, prompt: string): string {
  return `# Lesson ${exerciseId}

Intro prose.

::::multiple-choice{#${exerciseId} title="Question" points="1"}
${prompt}

- [x] yes | Yes
- [ ] no | No
::::

Closing prose.`;
}

async function createContentItem(
  env: Env,
  author: LoginResult,
): Promise<ContentItemResponse> {
  // Writing content is a permission now. What that permission gates is
  // content.test.ts's subject; here an item is only ever a fixture, so the
  // helper hands it over rather than making every caller ask for it.
  await grantTestContentAuthor(env, author.actorId);

  const itemResponse = await appRequest(
    createTestApp(),
    "/content",
    jsonRequest({ title: "Lesson" }, author),
    env,
  );

  expect(itemResponse.status).toBe(201);

  return (await itemResponse.json()) as ContentItemResponse;
}

async function createRevisionForItem(
  env: Env,
  author: LoginResult,
  itemId: string,
  sourceText: string,
): Promise<ContentRevisionResponse> {
  const revisionResponse = await appRequest(
    createTestApp(),
    `/content/${itemId}/revisions`,
    jsonRequest({ sourceText }, author),
    env,
  );

  expect(revisionResponse.status).toBe(201);

  return (await revisionResponse.json()) as ContentRevisionResponse;
}

async function createRevision(
  env: Env,
  author: LoginResult,
  sourceText: string,
): Promise<ContentRevisionResponse> {
  const item = await createContentItem(env, author);

  return createRevisionForItem(env, author, item.item.id, sourceText);
}

async function createDraft(
  env: Env,
  instructor: LoginResult,
  courseId: string,
  revisionId: string,
  fields: Record<string, unknown> = {},
): Promise<AssignmentResponse> {
  const response = await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments`,
    jsonRequest(
      {
        contentRevisionId: revisionId,
        description: "Read the lesson and answer the question.",
        title: "Homework 1",
        ...fields,
      },
      instructor,
    ),
    env,
  );

  expect(response.status).toBe(201);

  return (await response.json()) as AssignmentResponse;
}

async function publish(
  env: Env,
  instructor: LoginResult,
  courseId: string,
  assignmentId: string,
): Promise<AssignmentResponse> {
  const response = await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments/${assignmentId}/publish`,
    {
      headers: {
        Cookie: instructor.cookieHeader,
        "X-CSRF-Token": instructor.csrfToken,
      },
      method: "POST",
    },
    env,
  );

  expect(response.status).toBe(200);

  return (await response.json()) as AssignmentResponse;
}

// Graded assignment content is withheld until the student has an active
// attempt, so tests that assert on delivered content must open one first.
async function startAttempt(
  env: Env,
  student: LoginResult,
  courseId: string,
  assignmentId: string,
): Promise<string> {
  const response = await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments/${assignmentId}/attempts`,
    {
      headers: {
        Cookie: student.cookieHeader,
        "X-CSRF-Token": student.csrfToken,
      },
      method: "POST",
    },
    env,
  );

  expect(response.status).toBe(201);

  return ((await response.json()) as { attempt: { id: string } }).attempt.id;
}

describe("assignment publication", () => {
  test("an instructor can create and publish a draft assignment", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const student = await login(env, "student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      expect(draft.assignment.state).toBe("draft");
      expect(draft.assignment.contentRevisionId).toBe(revision.revision.id);

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const listResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const list = (await listResponse.json()) as AssignmentListResponse;

      await startAttempt(env, student, courseId, draft.assignment.id);

      const detailResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const detail = (await detailResponse.json()) as AssignmentResponse;

      expect(list.assignments.map((item) => item.id)).toEqual([
        draft.assignment.id,
      ]);
      expect(detail.renderedHtml).toContain("Intro prose");
      expect(detail.renderedHtml).toContain("Closing prose");
      expect(detail.renderedHtml).toContain('data-exercise-id="q1"');
      expect(detail.renderedHtml).toContain(
        `data-content-revision-id="${revision.revision.id}"`,
      );
      expect(detail.requiredComponents).toEqual([
        "carnap-multiple-choice-v1",
      ]);
    });
  });

  test("a non-assessed item can be viewed without attempts", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "resource-teacher@example.test");
      const student = await login(env, "resource-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("resource_question", "Optional prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          assessmentMode: "none",
          dueAt: "2026-01-09T03:04:05.000Z",
          gradesVisibleAt: "2026-01-10T03:04:05.000Z",
          maxAttempts: 7,
          title: "Syllabus and resources",
        },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const listResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/items`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const list = (await listResponse.json()) as ItemListResponse;
      const detailResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/items/${draft.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const detail = (await detailResponse.json()) as AssignmentResponse;
      const htmlResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/items/${draft.assignment.id}`,
        {
          headers: {
            Accept: "text/html",
            Cookie: student.cookieHeader,
          },
        },
        env,
      );
      const html = await htmlResponse.text();
      const beginResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}/attempts`,
        {
          headers: {
            Cookie: student.cookieHeader,
            "X-CSRF-Token": student.csrfToken,
          },
          method: "POST",
        },
        env,
      );
      const gradebookResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/gradebook`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const gradebook =
        (await gradebookResponse.json()) as CourseGradebookResponse;

      expect(list.items.map((item) => item.id)).toEqual([
        draft.assignment.id,
      ]);
      expect(detail.assignment.assessmentMode).toBe("none");
      expect(detail.assignment.dueAt).toBe(null);
      expect(detail.assignment.gradesVisibleAt).toBe(null);
      expect(detail.assignment.maxAttempts).toBe(1);
      expect(detail.renderedHtml).toContain("Intro prose");
      expect(html).not.toContain("Start attempt");
      expect(beginResponse.status).toBe(403);
      expect(gradebook.assignments).toEqual([]);
    });
  });

  test("new content revisions do not alter old assignments", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "stable-teacher@example.test");
      const student = await login(env, "stable-student@example.test");
      const courseId = await createCourse(env, instructor);
      const first = await createRevision(
        env,
        instructor,
        source("old_question", "Old prompt."),
      );
      const second = await createRevision(
        env,
        instructor,
        source("new_question", "New prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        first.revision.id,
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);
      await startAttempt(env, student, courseId, draft.assignment.id);

      const response = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const detail = (await response.json()) as AssignmentResponse;

      expect(second.revision.id).not.toBe(first.revision.id);
      expect(detail.assignment.contentRevisionId).toBe(first.revision.id);
      expect(detail.renderedHtml).toContain("old_question");
      expect(detail.renderedHtml).not.toContain("new_question");
    });
  });

  test("an instructor can repoint a published assignment", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "repoint-teacher@example.test");
      const student = await login(env, "repoint-student@example.test");
      const courseId = await createCourse(env, instructor);
      const item = await createContentItem(env, instructor);
      const first = await createRevisionForItem(
        env,
        instructor,
        item.item.id,
        source("old_question", "Old prompt."),
      );
      const second = await createRevisionForItem(
        env,
        instructor,
        item.item.id,
        source("new_question", "New prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        first.revision.id,
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const repointResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${draft.assignment.id}/content-revision`,
        jsonRequest(
          {
            contentRevisionId: second.revision.id,
            note: "Removed the old problem.",
          },
          instructor,
        ),
        env,
      );
      const repointed = (await repointResponse.json()) as AssignmentResponse;

      await startAttempt(env, student, courseId, draft.assignment.id);

      const studentResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const detail = (await studentResponse.json()) as AssignmentResponse;

      expect(repointResponse.status).toBe(200);
      expect(repointed.assignment.contentRevisionId).toBe(second.revision.id);
      expect(
        repointed.contentVersions.map((entry) => entry.contentRevisionId),
      ).toEqual([first.revision.id, second.revision.id]);
      expect(detail.renderedHtml).toContain("new_question");
      expect(detail.renderedHtml).not.toContain("old_question");
      expect(detail.contentVersions.at(-1)?.note).toBe(
        "Removed the old problem.",
      );
    });
  });

  test("the corrections ledger lists every version, noted or not", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "ledger-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const item = await createContentItem(env, instructor);
      const first = await createRevisionForItem(
        env,
        instructor,
        item.item.id,
        source("first_question", "First prompt."),
      );
      const second = await createRevisionForItem(
        env,
        instructor,
        item.item.id,
        source("second_question", "Second prompt."),
      );
      const third = await createRevisionForItem(
        env,
        instructor,
        item.item.id,
        source("third_question", "Third prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        first.revision.id,
      );

      await publish(env, instructor, courseId, draft.assignment.id);

      const base = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;

      // One correction described, one not. The note is optional on the form, so
      // an instructor in a hurry publishes the second kind, and it changes the
      // content under whoever has already answered it exactly as the first does.
      await appRequest(
        createTestApp(),
        `${base}/content-revision`,
        jsonRequest(
          {
            contentRevisionId: second.revision.id,
            note: "Fixed a typo in the second question.",
          },
          instructor,
        ),
        env,
      );
      await appRequest(
        createTestApp(),
        `${base}/content-revision`,
        jsonRequest({ contentRevisionId: third.revision.id }, instructor),
        env,
      );

      const page = await appRequest(
        createTestApp(),
        base,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );
      const html = await page.text();
      const start = html.indexOf("Published assignment corrections");
      // The ledger table alone: it ends where the sheet's footer forms begin.
      const ledger = html.slice(
        start,
        html.indexOf(`${base}/content-revision`, start),
      );
      // Cells, not loose text: the sheet's own description says "Content
      // updates and excused exercises", and would be counted as a row. A cell
      // may carry a class for its phone layout.
      const rows = (cell: string): number =>
        ledger.split(new RegExp(`<td(?: class="[^"]*")?>${cell}</td>`))
          .length - 1;

      expect(page.status).toBe(200);
      expect(start).toBeGreaterThan(-1);
      // Three versions: the publication's own, and both corrections.
      expect(rows("Initial revision")).toBe(1);
      expect(rows("Content update")).toBe(2);
      expect(ledger).toContain("Fixed a typo in the second question.");
      // The publication and the undescribed correction. Neither carries a note,
      // and no sentence of the platform's is passed off as one.
      expect(rows("No details given")).toBe(2);
      expect(ledger).not.toContain("Initial published revision.");

      // The picker under the ledger. An `<option>` admits no `<time>` element,
      // so the instant rides on the option itself and the shell's script writes
      // the reader's own clock over the UTC text the server rendered. That
      // rewrite is a substring replacement: if the label ever stopped containing
      // the text the option was tagged with, the script would silently leave
      // every picker in UTC, and this is the assertion that would fail first.
      const option = html.match(
        new RegExp(
          `<option[^>]*value="${third.revision.id}"[^>]*>([^<]*)</option>`,
        ),
      );
      const stamp = html.match(
        new RegExp(
          `<option[^>]*value="${third.revision.id}"[^>]*` +
            `data-revision-time-utc="([^"]*)"`,
        ),
      );

      expect(html).toContain(
        `data-revision-time="${third.revision.createdAt}"`,
      );
      expect(stamp?.[1] ?? "").toContain("UTC");
      expect(option?.[1] ?? "").toContain(stamp?.[1] ?? "\0");
    });
  });

  test("an instructor can excuse an exercise", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "excuse-teacher@example.test");
      const student = await login(env, "excuse-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("too_hard", "Difficult prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const excuseResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${draft.assignment.id}/excuses`,
        jsonRequest(
          {
            exerciseId: "too_hard",
            reason: "This was more difficult than intended.",
          },
          instructor,
        ),
        env,
      );

      await startAttempt(env, student, courseId, draft.assignment.id);

      const detailResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const detail = (await detailResponse.json()) as AssignmentResponse;
      const htmlResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}`,
        {
          headers: {
            Accept: "text/html",
            Cookie: student.cookieHeader,
          },
        },
        env,
      );
      const html = await htmlResponse.text();
      const documentResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}/content`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const documentHtml = await documentResponse.text();
      const instructorResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`,
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );
      const instructorHtml = await instructorResponse.text();

      expect(excuseResponse.status).toBe(201);
      expect(
        detail.exerciseExcuses.map((excuse) => ({
          exerciseId: excuse.exerciseId,
          reason: excuse.reason,
          status: excuse.status,
        })),
      ).toEqual([
        {
          exerciseId: "too_hard",
          reason: "This was more difficult than intended.",
          status: "excused",
        },
      ]);
      // The student assignment page is content-only now; the excuse is
      // recorded (asserted above) but no longer surfaced as an updates notice.
      // The content itself lives in the iframe's document.
      expect(htmlResponse.status).toBe(200);
      expect(html).toContain('class="content-frame"');
      expect(documentResponse.status).toBe(200);
      expect(documentHtml).toContain("Difficult prompt.");
      // The ledger names the exercise the way the form above it offered it: the
      // instructor picked "Question" from a list of titles, so a row reading
      // "too_hard" names something they never chose.
      expect(instructorResponse.status).toBe(200);
      expect(instructorHtml).toContain(
        '<td class="phone-own-line">Question — This was more difficult than intended.</td>',
      );
      expect(instructorHtml).not.toContain("too_hard —");
    });
  });

  test("an instructor can reinstate an excused exercise from the ledger", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "reinstate-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("only", "The only prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      await publish(env, instructor, courseId, draft.assignment.id);

      const pagePath = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;
      const page = async () =>
        (
          await appRequest(
            createTestApp(),
            pagePath,
            {
              headers: {
                Accept: "text/html",
                Cookie: instructor.cookieHeader,
              },
            },
            env,
          )
        ).text();
      const formPost = (path: string, fields: Record<string, string>) =>
        appRequest(
          createTestApp(),
          path,
          {
            body: new URLSearchParams({
              csrfToken: instructor.csrfToken,
              ...fields,
            }),
            headers: {
              Accept: "text/html",
              Cookie: instructor.cookieHeader,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            method: "POST",
          },
          env,
        );
      const excuseOnly = () =>
        formPost(`${pagePath}/excuses`, { exerciseId: "only", reason: "" });

      expect((await excuseOnly()).status).toBe(303);

      const excused = await page();
      const [, excuseId = ""] =
        excused.match(/action="[^"]*\/excuses\/([^/"]+)\/reinstate"/) ?? [];

      expect(excuseId).not.toBe("");
      expect(excused).toContain(`id="confirm-reinstate-${excuseId}"`);
      expect(excused).toContain('aria-label="Reinstate Question"');
      // The only exercise is excused, so there is nothing left to offer.
      expect(excused).not.toContain("Exercise to excuse");

      const reinstated = await formPost(
        `${pagePath}/excuses/${excuseId}/reinstate`,
        {},
      );

      expect(reinstated.status).toBe(303);
      expect(reinstated.headers.get("Location")).toBe(
        `${pagePath}?reinstated=1`,
      );

      const after = await page();

      // The excuse stays on the record, with its reinstatement after it, and
      // nothing is left to reinstate.
      expect(after).toContain("<td>Excused exercise</td>");
      expect(after).toContain("<td>Exercise reinstated</td>");
      expect(after.indexOf("<td>Excused exercise</td>")).toBeLessThan(
        after.indexOf("<td>Exercise reinstated</td>"),
      );
      expect(after).not.toContain("/reinstate");
      expect(after).toContain("Exercise to excuse");

      // And it can be excused again.
      expect((await excuseOnly()).status).toBe(303);
      expect(await page()).toContain("/reinstate");
    });
  });

  test("student visibility hides unlisted work and previews upcoming work", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "visibility-teacher@example.test");
      const student = await login(env, "visibility-student@example.test");
      const outsider = await login(env, "outsider@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("visible_question", "Visible prompt."),
      );
      const hidden = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { listed: false, title: "Hidden homework" },
      );
      const future = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          availableFrom: "2999-01-01T00:00:00.000Z",
          title: "Future homework",
        },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, hidden.assignment.id);
      await publish(env, instructor, courseId, future.assignment.id);

      const listResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const list = (await listResponse.json()) as AssignmentListResponse;
      const hiddenDetail = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${hidden.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const futureDetail = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${future.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const outsiderDetail = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${hidden.assignment.id}`,
        { headers: { Cookie: outsider.cookieHeader } },
        env,
      );

      // The unlisted assignment stays hidden, but the future one now previews in
      // the student list as upcoming — while its detail page remains gated (404)
      // until it opens.
      expect(list.assignments.map((entry) => entry.id)).toEqual([
        future.assignment.id,
      ]);
      expect(hiddenDetail.status).toBe(200);
      expect(futureDetail.status).toBe(404);
      expect(outsiderDetail.status).toBe(403);
    });
  });

  test("student course page shows each assignment's availability", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "avail-teacher@example.test");
      const student = await login(env, "avail-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("avail_question", "Prompt."),
      );
      const open = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { title: "Open now" },
      );
      const closing = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          availableUntil: "2999-01-01T00:00:00.000Z",
          title: "Closing later",
        },
      );
      const upcoming = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { availableFrom: "2999-01-01T00:00:00.000Z", title: "Upcoming" },
      );
      const closed = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          availableUntil: "2000-01-01T00:00:00.000Z",
          title: "Already closed",
        },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, open.assignment.id);
      await publish(env, instructor, courseId, closing.assignment.id);
      await publish(env, instructor, courseId, upcoming.assignment.id);
      await publish(env, instructor, courseId, closed.assignment.id);

      const page = await appRequest(
        createTestApp(),
        `/courses/${courseId}`,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const html = await page.text();
      const openHref = `/courses/${courseId}/assignments/${open.assignment.id}`;
      const upcomingHref = `/courses/${courseId}/assignments/${upcoming.assignment.id}`;
      const closedHref = `/courses/${courseId}/assignments/${closed.assignment.id}`;

      expect(page.status).toBe(200);
      // No Availability column: an open assignment, closing date or not,
      // carries nothing, and only the exceptions get a badge by the title.
      expect(html).not.toContain("Availability");
      expect(html).not.toContain("Closes ");
      expect(html).toContain(
        'Upcoming <span class="status-badge status-badge-warn">Opens <time datetime="2999-01-01T00:00:00.000Z">',
      );
      expect(html).toContain(
        'Already closed <span class="status-badge status-badge-neutral">Closed</span>',
      );
      expect(html.match(/class="status-badge /g)).toHaveLength(2);
      // A closed assignment lingers in a greyed row.
      expect(html).toContain('class="assignment-closed"');
      // The open assignment links to its detail page; the upcoming and closed
      // ones preview as plain text, since their detail pages are gated.
      expect(html).toContain(`href="${openHref}"`);
      expect(html).not.toContain(`href="${upcomingHref}"`);
      expect(html).not.toContain(`href="${closedHref}"`);
    });
  });

  test("the assignments table hands its columns what they sort by", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "sorting-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("sorting_question", "Sorting prompt."),
      );
      const drafts = [
        { availableFrom: "2999-01-01T00:00:00.000Z", title: "Upcoming work" },
        { availableUntil: "2000-01-01T00:00:00.000Z", title: "Closed work" },
        { dueAt: "2030-05-31T20:00:00.000Z", title: "Available work" },
      ];

      for (const fields of drafts) {
        const draft = await createDraft(
          env,
          instructor,
          courseId,
          revision.revision.id,
          fields,
        );

        await publish(env, instructor, courseId, draft.assignment.id);
      }

      // The staff's list: a student's is grouped by date and does not sort.
      const page = await appRequest(
        createTestApp(),
        `/courses/${courseId}`,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );

      expect(page.status).toBe(200);

      const html = await page.text();

      // The instant, not the localized date the cell ends up showing.
      expect(html).toContain(
        '<td data-sort-value="2030-05-31T20:00:00.000Z">',
      );
      // No due date is absent rather than early or late, and reads as a
      // faint dash rather than a word.
      expect(html).toContain(
        '<td data-sort-value=""><span class="table-empty">—</span></td>',
      );
    });
  });

  test("browser forms create, edit, and publish assignments", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "browser-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("browser_question", "Browser prompt."),
      );
      const coursePageResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}`,
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );
      const quickCreateResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        {
          body: new URLSearchParams({
            csrfToken: instructor.csrfToken,
            quickCreate: "1",
            title: "Quick browser homework",
          }),
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        },
        env,
      );
      const quickLocation = quickCreateResponse.headers.get("Location") ?? "";
      const quickEditResponse = await appRequest(
        createTestApp(),
        quickLocation.split("?")[0] ?? "",
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );
      const coursePageHtml = await coursePageResponse.text();
      const quickEditHtml = await quickEditResponse.text();

      expect(coursePageResponse.status).toBe(200);
      expect(coursePageHtml).toContain(
        '<span class="bar-field-label">New assignment title</span>',
      );
      expect(coursePageHtml).toContain('name="quickCreate"');
      expect(quickCreateResponse.status).toBe(303);
      expect(quickLocation).toContain("/edit?created=1");
      expect(quickEditResponse.status).toBe(200);
      expect(quickEditHtml).toContain("Quick browser homework");

      const createResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        {
          body: new URLSearchParams({
            contentRevisionId: revision.revision.id,
            csrfToken: instructor.csrfToken,
            description: "Browser created.",
            listed: "1",
            title: "Browser homework",
          }),
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        },
        env,
      );
      const location = createResponse.headers.get("Location") ?? "";
      const assignmentId = location.match(/assignments\/([^/?]+)/)?.[1];

      expect(createResponse.status).toBe(303);
      expect(assignmentId).toBeDefined();

      const detailPath =
        `/courses/${courseId}` + `/instructor/assignments/${assignmentId}`;
      const detailResponse = await appRequest(
        createTestApp(),
        detailPath,
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );
      const editResponse = await appRequest(
        createTestApp(),
        `${detailPath}/edit`,
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );
      const updateResponse = await appRequest(
        createTestApp(),
        detailPath,
        {
          body: new URLSearchParams({
            contentRevisionId: revision.revision.id,
            csrfToken: instructor.csrfToken,
            description: "Browser edited.",
            listed: "1",
            maxAttempts: "2",
            title: "Browser homework edited",
          }),
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        },
        env,
      );
      const updatedResponse = await appRequest(
        createTestApp(),
        detailPath,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const updated = (await updatedResponse.json()) as AssignmentResponse;
      const publishResponse = await appRequest(
        createTestApp(),
        `${detailPath}/publish`,
        {
          body: new URLSearchParams({ csrfToken: instructor.csrfToken }),
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        },
        env,
      );

      const detailHtml = await detailResponse.text();
      const editHtml = await editResponse.text();

      expect(detailResponse.status).toBe(200);
      expect(detailHtml).toContain("Edit assignment");
      expect(editResponse.status).toBe(200);
      expect(editHtml).toContain("Save assignment");
      expect(editHtml).toContain('type="datetime-local"');
      expect(editHtml).toContain('name="dueAt" type="hidden"');
      // Nothing between the two attributes: no `step`, so the control is
      // minute-granular. Seconds are noise in a deadline, the seconds box
      // costs the width that was hiding the AM/PM marker, and the client
      // script writes minute-granular values — which a step of 1 second
      // would leave the browser refusing to submit as a step mismatch.
      expect(editHtml).toContain(
        '<input data-timestamp-local="dueAt" type="datetime-local"/>',
      );
      expect(updateResponse.status).toBe(303);
      expect(updateResponse.headers.get("Location")).toContain("updated=1");
      expect(updated.assignment.title).toBe("Browser homework edited");
      expect(updated.assignment.description).toBe("Browser edited.");
      expect(updated.assignment.maxAttempts).toBe(2);
      const publishedDetailResponse = await appRequest(
        createTestApp(),
        detailPath,
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );
      const publishedUpdateResponse = await appRequest(
        createTestApp(),
        detailPath,
        {
          body: new URLSearchParams({
            contentRevisionId: revision.revision.id,
            csrfToken: instructor.csrfToken,
            title: "Too late",
          }),
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        },
        env,
      );

      expect(publishResponse.status).toBe(303);
      expect(publishResponse.headers.get("Location")).toContain(
        "published=1",
      );
      expect(publishedDetailResponse.status).toBe(200);
      expect(await publishedDetailResponse.text()).not.toContain(
        "Edit assignment",
      );
      expect(publishedUpdateResponse.status).toBe(400);
    });
  });

  test("an instructor edits scheduling on a published assignment", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "settings-teacher@example.test");
      const outsider = await login(env, "settings-outsider@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { dueAt: "2999-01-01T00:00:00.000Z" },
      );
      const assignmentId = draft.assignment.id;

      await publish(env, instructor, courseId, assignmentId);

      const detailPath = `/courses/${courseId}/instructor/assignments/${assignmentId}`;
      const settingsPath = `${detailPath}/settings`;

      // The edit page for a published assignment serves the settings form,
      // which omits the frozen content and assessment-mode fields.
      const editResponse = await appRequest(
        createTestApp(),
        `${detailPath}/edit`,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );
      const editHtml = await editResponse.text();

      expect(editResponse.status).toBe(200);
      expect(editHtml).toContain("Published settings");
      expect(editHtml).toContain("Save settings");
      expect(editHtml).not.toContain('name="contentRevisionId"');
      expect(editHtml).not.toContain('name="assessmentMode"');

      // The due date and max attempts can be changed after publishing.
      const update = await appRequest(
        createTestApp(),
        settingsPath,
        jsonRequest(
          {
            dueAt: "2030-06-01T00:00:00.000Z",
            maxAttempts: 3,
            title: "Homework 1",
          },
          instructor,
        ),
        env,
      );
      const updated = (await update.json()) as AssignmentResponse;

      expect(update.status).toBe(200);
      expect(updated.assignment.state).toBe("published");
      expect(updated.assignment.dueAt).toBe("2030-06-01T00:00:00.000Z");
      expect(updated.assignment.maxAttempts).toBe(3);

      // A non-instructor cannot change published settings.
      const denied = await appRequest(
        createTestApp(),
        settingsPath,
        jsonRequest(
          { dueAt: "2031-01-01T00:00:00.000Z", title: "No" },
          outsider,
        ),
        env,
      );

      expect(denied.status).toBe(403);
    });
  });

  test("the assignment form's Cancel goes back where the form was opened", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "cancel-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      const headers = {
        Accept: "text/html",
        Cookie: instructor.cookieHeader,
      };
      const detailPath = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;

      const createPage = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/new`,
        { headers },
        env,
      );
      const editPage = await appRequest(
        createTestApp(),
        `${detailPath}/edit`,
        { headers },
        env,
      );

      // Nothing exists yet, so giving up on a new assignment returns to the
      // course; giving up on an edit returns to the assignment itself. A single
      // default for both would send one of them somewhere it never came from.
      expect(await createPage.text()).toContain(
        `href="/courses/${courseId}">Cancel</a>`,
      );
      expect(await editPage.text()).toContain(
        `href="${detailPath}">Cancel</a>`,
      );
    });
  });

  test("assignment routes render compiled content, not markdown source", async () => {
    await withStorage(async ({ db }, env) => {
      const instructor = await login(env, "compiled-teacher@example.test");
      const student = await login(env, "compiled-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("compiled_question", "Compiled prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      await db
        .prepare("UPDATE content_revisions SET source_text = ? WHERE id = ?")
        .bind("::::unsupported\n::::", revision.revision.id)
        .run();
      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);
      await startAttempt(env, student, courseId, draft.assignment.id);

      const response = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const detail = (await response.json()) as AssignmentResponse;

      expect(response.status).toBe(200);
      expect(detail.renderedHtml).toContain("compiled_question");
      expect(detail.renderedHtml).not.toContain("unsupported");
    });
  });

  test("graded content is withheld until an attempt is active", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "gated-teacher@example.test");
      const student = await login(env, "gated-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("secret_question", "Secret prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const beforeResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const before = (await beforeResponse.json()) as AssignmentResponse;

      await startAttempt(env, student, courseId, draft.assignment.id);

      const afterResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const after = (await afterResponse.json()) as AssignmentResponse;

      // Before an attempt the questions are absent from the JSON entirely, not
      // just hidden in the HTML view.
      expect(beforeResponse.status).toBe(200);
      expect(before.renderedHtml).not.toContain("secret_question");
      expect(before.renderedHtml).not.toContain("Secret prompt.");
      expect(before.requiredComponents).toEqual([]);
      expect(after.renderedHtml).toContain("secret_question");
    });
  });

  test("timestamps render as machine-readable time elements", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "time-teacher@example.test");
      const student = await login(env, "time-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("time_question", "Prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { dueAt: "2026-07-20T23:59:00.000Z" },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const pageResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${draft.assignment.id}`,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const html = await pageResponse.text();

      // The due date on the pre-attempt briefing is a <time> element carrying
      // the ISO instant, with the instant in UTC, zone named, as its text until
      // a client script rewrites it in the reader's clock, weekday first.
      expect(html).toContain(
        `<time data-weekday="" datetime="2026-07-20T23:59:00.000Z">${utcTimestampText(
          "2026-07-20T23:59:00.000Z",
          "en",
        )}</time>`,
      );
      expect(html).toContain("UTC</time>");
    });
  });
});

describe("content documents", () => {
  const styledSource = `:::style{src="https://styles.example.test/theme.css"}
h1 { color: maroon; }
:::

${source("styled_q", "Styled prompt.")}`;

  test("graded documents withhold content and styles until an attempt begins", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "doc-teacher@example.test");
      const student = await login(env, "doc-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(env, instructor, styledSource);
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const pageUrl = `/courses/${courseId}/assignments/${draft.assignment.id}`;
      const documentUrl = `${pageUrl}/content`;
      const gateUrl = `${pageUrl}/start`;
      const before = await appRequest(
        createTestApp(),
        documentUrl,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const beforePage = await appRequest(
        createTestApp(),
        pageUrl,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const beforeGate = await appRequest(
        createTestApp(),
        gateUrl,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const beforeGateHtml = await beforeGate.text();

      // Pre-attempt there is no content to serve — the artifact is withheld —
      // so the document sends the reader to the gate that starts the attempt.
      expect(before.status).toBe(302);
      expect(before.headers.get("Location")).toBe(gateUrl);
      expect(await beforePage.text()).not.toContain("<iframe");
      // And the gate leaks neither the content nor the author's stylesheet
      // (whose content: rules could carry answers).
      expect(beforeGate.status).toBe(200);
      expect(beforeGateHtml).not.toContain("Intro prose.");
      expect(beforeGateHtml).not.toContain("maroon");
      expect(beforeGateHtml).not.toContain("styles.example.test");

      await startAttempt(env, student, courseId, draft.assignment.id);

      const after = await appRequest(
        createTestApp(),
        documentUrl,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const afterHtml = await after.text();
      const page = await appRequest(
        createTestApp(),
        pageUrl,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const pageHtml = await page.text();

      expect(after.status).toBe(200);
      expect(afterHtml).toContain("Intro prose.");
      // The author stylesheet is a separate style element after the defaults,
      // which the document links rather than carries — so the link is what the
      // author's rules have to come after to win a tie.
      expect(afterHtml).toContain("maroon");
      expect(afterHtml.indexOf("maroon")).toBeGreaterThan(
        afterHtml.indexOf(CONTENT_STYLE_SHEET.href),
      );
      expect(afterHtml).toContain(
        '<link href="https://styles.example.test/theme.css" rel="stylesheet"',
      );
      expect(afterHtml).toContain('name="csrfToken"');
      expect(afterHtml).toContain(CONTENT_SCRIPT_ASSET.href);
      // The page hosts the iframe; the fullscreen link opens the same URL. The
      // frame's copy carries the marker that tells the document its links have
      // our chrome to escape — the fullscreen link's, opening a tab of its own,
      // does not.
      expect(page.status).toBe(200);
      expect(pageHtml).toContain(`src="${documentUrl}?appframe=1"`);
      expect(pageHtml).toContain(`href="${documentUrl}"`);
      expect(pageHtml).toContain('target="_blank"');
    });
  });

  test("a style reset drops the default document styles", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "reset-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        `:::style{reset}
body { background: black; }
p::after { content: "</style><script>alert(1)</script>"; }
:::

Plain reading prose.`,
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { assessmentMode: "none" },
      );

      await publish(env, instructor, courseId, draft.assignment.id);

      const response = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${draft.assignment.id}/content`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(200);
      expect(html).toContain("Plain reading prose.");
      expect(html).toContain("background: black;");
      // Reset: no default stylesheet, no font links.
      expect(html).not.toContain(".exercise-prompt");
      expect(html).not.toContain("fonts.googleapis.com");
      // The escaped stylesheet cannot close its own style element.
      expect(html).not.toContain("</style><script>");
      expect(html).toContain("\\3c ");
    });
  });

  test("the new-assignment page is the instructor's alone", async () => {
    // The page reads nothing an outsider could not guess, but it names the
    // course — and it used to do so for anyone signed in, because it was the
    // one instructor page with no service call in front of it.
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "new-page-teacher@example.test");
      const student = await login(env, "new-page-student@example.test");
      const outsider = await login(env, "new-page-outsider@example.test");
      const courseId = await createCourse(env, instructor);
      await enrollStudent(env, instructor, student, courseId);

      const url = `/courses/${courseId}/instructor/assignments/new`;
      const statusFor = async (cookie: string): Promise<number> =>
        (
          await appRequest(
            createTestApp(),
            url,
            { headers: { Accept: "text/html", Cookie: cookie } },
            env,
          )
        ).status;

      expect(await statusFor(instructor.cookieHeader)).toBe(200);
      expect(await statusFor(student.cookieHeader)).toBe(403);
      expect(await statusFor(outsider.cookieHeader)).toBe(403);
    });
  });

  test("content documents enforce course access", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "access-teacher@example.test");
      const student = await login(env, "access-student@example.test");
      const outsider = await login(env, "access-outsider@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("access_q", "Access prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const studentUrl = `/courses/${courseId}/assignments/${draft.assignment.id}/content`;
      const instructorUrl = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}/content`;
      const outsiderResponse = await appRequest(
        createTestApp(),
        studentUrl,
        { headers: { Cookie: outsider.cookieHeader } },
        env,
      );
      const studentOnInstructor = await appRequest(
        createTestApp(),
        instructorUrl,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const unauthenticated = await appRequest(
        createTestApp(),
        studentUrl,
        {},
        env,
      );

      expect(outsiderResponse.status).toBe(403);
      expect(studentOnInstructor.status).toBe(403);
      expect(unauthenticated.status).toBe(302);
      expect(unauthenticated.headers.get("Location")).toContain("/login");
    });
  });
});

describe("the attempt gate", () => {
  test("starting from the gate returns to the content, without chrome", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "gate-teacher@example.test");
      const student = await login(env, "gate-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("gate_q", "Gate prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { title: "Gated homework" },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const base = `/courses/${courseId}/assignments/${draft.assignment.id}`;
      const gate = await appRequest(
        createTestApp(),
        `${base}/start`,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const gateHtml = await gate.text();
      const started = await appRequest(
        createTestApp(),
        `${base}/start`,
        {
          body: new URLSearchParams({ csrfToken: student.csrfToken }),
          headers: {
            Accept: "text/html",
            Cookie: student.cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        },
        env,
      );
      const afterStart = await appRequest(
        createTestApp(),
        `${base}/content`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const afterStartHtml = await afterStart.text();

      // The gate is the briefing with the navigation taken away: no navbar, no
      // breadcrumb, no footer — nothing inviting a student to leave the one
      // resource their LMS launch named.
      expect(gate.status).toBe(200);
      expect(gateHtml).toContain("Gated homework");
      expect(gateHtml).toContain(`action="${base}/start"`);
      expect(gateHtml).not.toContain("app-header");
      expect(gateHtml).not.toContain("app-footer");
      expect(gateHtml).not.toContain("breadcrumb");
      // Starting comes back to the content, not to the full assignment page,
      // which inside an LMS frame would be our navbar under theirs.
      expect(started.status).toBe(303);
      expect(started.headers.get("Location")).toBe(`${base}/content`);
      expect(afterStart.status).toBe(200);
      expect(afterStartHtml).toContain("Gate prompt.");
    });
  });

  test("the gate stands aside when there is nothing to gate", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "gate2-teacher@example.test");
      const student = await login(env, "gate2-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("gate2_q", "Reading prompt."),
      );
      const reading = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { assessmentMode: "none", title: "Reading" },
      );
      const graded = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { title: "Graded" },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, reading.assignment.id);
      await publish(env, instructor, courseId, graded.assignment.id);
      await startAttempt(env, student, courseId, graded.assignment.id);

      const readingBase = `/courses/${courseId}/assignments/${reading.assignment.id}`;
      const gradedBase = `/courses/${courseId}/assignments/${graded.assignment.id}`;
      const onReading = await appRequest(
        createTestApp(),
        `${readingBase}/start`,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const onOpenAttempt = await appRequest(
        createTestApp(),
        `${gradedBase}/start`,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );

      // An ungraded assignment is interactive on sight, and a graded one with
      // an attempt already open has been through here: both are the content.
      expect(onReading.status).toBe(302);
      expect(onReading.headers.get("Location")).toBe(
        `${readingBase}/content`,
      );
      expect(onOpenAttempt.status).toBe(302);
      expect(onOpenAttempt.headers.get("Location")).toBe(
        `${gradedBase}/content`,
      );
    });
  });
});

describe("the briefing before an attempt", () => {
  test("says how big the work is, what lateness costs, and when scores arrive", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "brief-teacher@example.test");
      const student = await login(env, "brief-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        `# Lesson

::::multiple-choice{#brief_a points="1"}
Choose yes.

- [x] yes | Yes
- [ ] no | No
::::

::::multiple-choice{#brief_b points="3"}
Choose yes again.

- [x] yes | Yes
- [ ] no | No
::::`,
      );
      // Untimed, due in the future, scores held for a manual release.
      const untimed = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { dueAt: "2999-01-01T00:00:00.000Z", title: "Untimed" },
      );
      // Timed, and its scores out the moment they are recorded.
      const timed = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          gradesVisibility: "immediate",
          timeLimitMinutes: 20,
          title: "Timed",
        },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, untimed.assignment.id);
      await publish(env, instructor, courseId, timed.assignment.id);

      const policy = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${untimed.assignment.id}/late-policy`,
        jsonRequest(
          {
            graceMinutes: 15,
            kind: "percent_per_day",
            maxPercentPenalty: 50,
            percentPenalty: 10,
          },
          instructor,
        ),
        env,
      );

      expect(policy.status).toBe(200);

      const briefing = async (assignmentId: string) => {
        const page = await appRequest(
          createTestApp(),
          `/courses/${courseId}/assignments/${assignmentId}`,
          { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
          env,
        );

        expect(page.status).toBe(200);

        return await page.text();
      };
      const untimedHtml = await briefing(untimed.assignment.id);
      const timedHtml = await briefing(timed.assignment.id);

      // Counted from the content the page still withholds.
      expect(untimedHtml).toContain("<dt>Questions</dt><dd>2</dd>");
      expect(untimedHtml).toContain("<dt>Points</dt><dd>4</dd>");
      expect(untimedHtml).not.toContain("Choose yes");
      // No "Time limit: None" tile; the sentence says what that means.
      expect(untimedHtml).not.toContain("<dt>Time limit</dt>");
      expect(untimedHtml).toContain(
        "No time limit: you can leave and come back.",
      );
      expect(untimedHtml).toContain(
        "Late work loses 10% for each day it is late, up to 50%. Work within 15 minutes of the due date is not late.",
      );
      expect(untimedHtml).toContain(
        "Scores appear when your instructor releases them.",
      );

      // Timed, with no due date and its scores already out: the tile, and
      // none of the three sentences.
      expect(timedHtml).toContain("<dt>Time limit</dt><dd>20 min</dd>");
      expect(timedHtml).not.toContain("No time limit");
      expect(timedHtml).not.toContain("Late work");
      expect(timedHtml).not.toContain("Scores appear");
    });
  });
});

describe("a student the instructor has overridden", () => {
  test("the briefing states that student's own allowance, not the assignment's", async () => {
    await withStorage(async (storage, env) => {
      const instructor = await login(env, "over-teacher@example.test");
      const student = await login(env, "over-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("over_q", "Prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { maxAttempts: 3, timeLimitMinutes: 1, title: "Overridden" },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);
      await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${draft.assignment.id}/overrides`,
        jsonRequest({ maxAttempts: 1, userId: student.actorId }, instructor),
        env,
      );
      await startAttempt(env, student, courseId, draft.assignment.id);
      // Time the attempt out, as the clock would have. The next request the
      // student makes reaps it, leaving one used attempt and none open — which
      // is one more than this student is allowed.
      await storage.db
        .prepare("UPDATE attempts SET expires_at = ? WHERE assignment_id = ?")
        .bind("2020-01-01T00:00:00.000Z", draft.assignment.id)
        .run();

      const base = `/courses/${courseId}/assignments/${draft.assignment.id}`;
      const page = await appRequest(
        createTestApp(),
        base,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const html = await page.text();
      const denied = await appRequest(
        createTestApp(),
        `${base}/attempts`,
        {
          headers: {
            Cookie: student.cookieHeader,
            "X-CSRF-Token": student.csrfToken,
          },
          method: "POST",
        },
        env,
      );

      expect(page.status).toBe(200);
      // The allowance the student is held to, counted against, rather than the
      // assignment's own 3 — which they would have compared against nothing.
      expect(html).toContain("<dt>Attempts</dt><dd>1 of 1</dd>");
      expect(html).not.toContain("of 3");
      // And no button that cannot work: the server would refuse it, so the
      // page says what the refusal would have said.
      expect(html).not.toContain("Start attempt");
      expect(html).toContain("You have used all of your attempts");
      expect(denied.status).toBe(403);

      // Clearing the override hands the student the assignment's own three
      // back. Only an instructor may, and a second clear finds nothing.
      const clearPath = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}/overrides/clear`;
      const byStudent = await appRequest(
        createTestApp(),
        clearPath,
        jsonRequest({ userId: student.actorId }, student),
        env,
      );
      const cleared = await appRequest(
        createTestApp(),
        clearPath,
        jsonRequest({ userId: student.actorId }, instructor),
        env,
      );
      const again = await appRequest(
        createTestApp(),
        clearPath,
        jsonRequest({ userId: student.actorId }, instructor),
        env,
      );
      const restored = await (
        await appRequest(
          createTestApp(),
          base,
          { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
          env,
        )
      ).text();
      const roster = await (
        await appRequest(
          createTestApp(),
          `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`,
          {
            headers: { Accept: "text/html", Cookie: instructor.cookieHeader },
          },
          env,
        )
      ).text();

      expect(byStudent.status).toBe(403);
      expect(cleared.status).toBe(200);
      expect((await cleared.json()) as unknown).toEqual({ cleared: true });
      expect((await again.json()) as unknown).toEqual({ cleared: false });
      expect(restored).toContain("<dt>Attempts</dt><dd>1 of 3</dd>");
      expect(restored).toContain("Start attempt");
      // Only students with an override are listed, so a cleared one leaves
      // the list, and the sheet says no one is on a schedule of their own.
      expect(roster).toContain("No student has an override.");
      expect(roster).not.toContain("/overrides/clear");
    });
  });

  test("an instructor adds an override by the student's address, and only for a student", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "pick-teacher@example.test");
      const student = await login(env, "pick-student@example.test");
      // An account, signed in once, that belongs to no course: the address
      // resolves, and the refusal is for its not being a student here.
      await login(env, "pick-bystander@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("pick_q", "Prompt."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { maxAttempts: 3, title: "Picked" },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const pagePath = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;
      const readPage = async (): Promise<string> =>
        await (
          await appRequest(
            createTestApp(),
            pagePath,
            {
              headers: {
                Accept: "text/html",
                Cookie: instructor.cookieHeader,
              },
            },
            env,
          )
        ).text();
      // The page's form, as a browser posts it: the student named by the
      // address the picker fills in, in whatever case it was typed.
      const addByEmail = async (email: string): Promise<Response> =>
        await appRequest(
          createTestApp(),
          `${pagePath}/overrides`,
          {
            body: new URLSearchParams({
              csrfToken: instructor.csrfToken,
              maxAttempts: "4",
              student: email,
            }).toString(),
            headers: {
              ...authHeaders(instructor),
              Accept: "text/html",
              "Content-Type": "application/x-www-form-urlencoded",
            },
            method: "POST",
          },
          env,
        );

      const before = await readPage();
      const added = await addByEmail(" Pick-Student@Example.test ");
      const after = await readPage();
      const stranger = await addByEmail("pick-bystander@example.test");
      const unknown = await addByEmail("nobody@example.test");
      // The JSON route names a student by id, and is held to the same rule:
      // an override is a student's schedule, not a staff member's.
      const staff = await appRequest(
        createTestApp(),
        `${pagePath}/overrides`,
        jsonRequest(
          { maxAttempts: 9, userId: instructor.actorId },
          instructor,
        ),
        env,
      );

      // No roster of defaults: the sheet lists exceptions, and offers the
      // students who have none as the picker's suggestions.
      expect(before).toContain("No student has an override.");
      expect(before).not.toContain("Course default");
      expect(before).toContain('<option value="pick-student@example.test">');
      expect(added.status).toBe(303);
      expect(after).not.toContain("No student has an override.");
      expect(after).toContain("4 attempts");
      expect(after).toContain(
        "Edit the override for pick-student@example.test",
      );
      // Nobody is left to add, so the picker goes with its suggestions.
      expect(after).not.toContain(
        '<option value="pick-student@example.test">',
      );
      expect(after).not.toContain("Add override");
      expect(stranger.status).toBe(404);
      expect(await stranger.text()).toContain(
        "That person is not a student in this course.",
      );
      expect(unknown.status).toBe(404);
      expect(await unknown.text()).toContain(
        "No student in this course has that email address.",
      );
      expect(staff.status).toBe(404);
    });
  });

  test("an instructor clears an accommodation from the course page", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "acc-teacher@example.test");
      const student = await login(env, "acc-student@example.test");
      const courseId = await createCourse(env, instructor);

      await enrollStudent(env, instructor, student, courseId);
      await appRequest(
        createTestApp(),
        `/courses/${courseId}/accommodations`,
        jsonRequest(
          { dueAtExtensionMinutes: 60, userId: student.actorId },
          instructor,
        ),
        env,
      );

      const coursePage = async () =>
        (
          await appRequest(
            createTestApp(),
            `/courses/${courseId}`,
            {
              headers: {
                Accept: "text/html",
                Cookie: instructor.cookieHeader,
              },
            },
            env,
          )
        ).text();
      const badge = 'status-badge-ok">Accommodations</span>';
      const recorded = await coursePage();
      // The browser path: a form post that lands back on the course page.
      const cleared = await appRequest(
        createTestApp(),
        `/courses/${courseId}/accommodations/clear`,
        {
          body: new URLSearchParams({
            csrfToken: instructor.csrfToken,
            userId: student.actorId,
          }),
          headers: {
            Accept: "text/html",
            "Content-Type": "application/x-www-form-urlencoded",
            Cookie: instructor.cookieHeader,
          },
          method: "POST",
        },
        env,
      );
      const after = await coursePage();

      expect(recorded).toContain(badge);
      expect(recorded).toContain("/accommodations/clear");
      expect(cleared.status).toBe(303);
      expect(cleared.headers.get("Location")).toBe(
        `/courses/${courseId}?accommodationCleared=1`,
      );
      // A cleared member reads as one who never had any.
      expect(after).not.toContain(badge);
      expect(after).not.toContain("/accommodations/clear");
    });
  });
});

describe("item link resolution", () => {
  test("item links land on the course assignment for each role", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "link-teacher@example.test");
      const student = await login(env, "link-student@example.test");
      const courseId = await createCourse(env, instructor);
      const target = await createContentItem(env, instructor);
      const targetRevision = await createRevisionForItem(
        env,
        instructor,
        target.item.id,
        "Chapter 2 prose.",
      );
      const linkingRevision = await createRevision(
        env,
        instructor,
        `Continue with [Chapter 2](item:${target.item.id}).`,
      );
      const targetDraft = await createDraft(
        env,
        instructor,
        courseId,
        targetRevision.revision.id,
        { assessmentMode: "none", title: "Chapter 2" },
      );
      const linkingDraft = await createDraft(
        env,
        instructor,
        courseId,
        linkingRevision.revision.id,
        { assessmentMode: "none", title: "Chapter 1" },
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, targetDraft.assignment.id);
      await publish(env, instructor, courseId, linkingDraft.assignment.id);

      const documentResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${linkingDraft.assignment.id}/content`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const documentHtml = await documentResponse.text();

      // The compiled link is course-agnostic; the document URL supplies the
      // course when the browser resolves it to /courses/:courseId/go/:itemId.
      expect(documentHtml).toContain(
        `<a href="../../go/${target.item.id}">Chapter 2</a>`,
      );
      // Fetched as itself rather than as our frame's body, so a followed link
      // navigates in place — see the frame marker below.
      expect(documentHtml).not.toContain("<base");

      const studentGo = await appRequest(
        createTestApp(),
        `/courses/${courseId}/go/${target.item.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const instructorGo = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/go/${target.item.id}`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const linkingDocumentUrl = `http://localhost/courses/${courseId}/assignments/${linkingDraft.assignment.id}/content`;
      const fromStandalone = await appRequest(
        createTestApp(),
        `/courses/${courseId}/go/${target.item.id}`,
        {
          headers: {
            Cookie: student.cookieHeader,
            Referer: linkingDocumentUrl,
          },
        },
        env,
      );
      const fromOurFrame = await appRequest(
        createTestApp(),
        `/courses/${courseId}/go/${target.item.id}`,
        {
          headers: {
            Cookie: student.cookieHeader,
            Referer: `${linkingDocumentUrl}?appframe=1`,
          },
        },
        env,
      );
      const unauthenticated = await appRequest(
        createTestApp(),
        `/courses/${courseId}/go/${target.item.id}`,
        {},
        env,
      );

      expect(studentGo.status).toBe(302);
      expect(studentGo.headers.get("Location")).toBe(
        `/courses/${courseId}/assignments/${targetDraft.assignment.id}`,
      );
      // Followed from a document standing on its own — a fullscreen tab, or a
      // lesson framed by an LMS — the next item is the next document: there is
      // no page around this one to go back to.
      expect(fromStandalone.headers.get("Location")).toBe(
        `/courses/${courseId}/assignments/${targetDraft.assignment.id}/content`,
      );
      // Followed from a document inside one of our frames, the link is on its
      // way out to `_top`, which is the page the reader is already looking at.
      expect(fromOurFrame.headers.get("Location")).toBe(
        `/courses/${courseId}/assignments/${targetDraft.assignment.id}`,
      );
      expect(instructorGo.status).toBe(302);
      expect(instructorGo.headers.get("Location")).toBe(
        `/courses/${courseId}/instructor/assignments/${targetDraft.assignment.id}`,
      );
      expect(unauthenticated.status).toBe(302);
      expect(unauthenticated.headers.get("Location")).toContain("/login");
    });
  });

  test("unpublished items resolve for staff and 404 kindly for students", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "draft-link-teacher@example.test");
      const student = await login(env, "draft-link-student@example.test");
      const courseId = await createCourse(env, instructor);
      const target = await createContentItem(env, instructor);
      const targetRevision = await createRevisionForItem(
        env,
        instructor,
        target.item.id,
        "Draft chapter prose.",
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        targetRevision.revision.id,
      );

      await enrollStudent(env, instructor, student, courseId);

      const studentGo = await appRequest(
        createTestApp(),
        `/courses/${courseId}/go/${target.item.id}`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );
      const studentHtml = await studentGo.text();
      const instructorGo = await appRequest(
        createTestApp(),
        `/courses/${courseId}/go/${target.item.id}`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const missingGo = await appRequest(
        createTestApp(),
        `/courses/${courseId}/go/not-a-real-item`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );

      // A draft is invisible to students: a friendly page, not a JSON envelope.
      expect(studentGo.status).toBe(404);
      expect(studentHtml).toContain("not available in this course");
      expect(instructorGo.status).toBe(302);
      expect(instructorGo.headers.get("Location")).toBe(
        `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`,
      );
      expect(missingGo.status).toBe(404);
    });
  });

  test("the library go route redirects to the item page", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "library-link@example.test");
      const item = await createContentItem(env, author);
      const response = await appRequest(
        createTestApp(),
        `/content/go/${item.item.id}`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );

      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe(
        `/content/${item.item.id}`,
      );
    });
  });
});

async function unpublish(
  env: Env,
  actor: LoginResult,
  courseId: string,
  assignmentId: string,
): Promise<Response> {
  return appRequest(
    createTestApp(),
    `/courses/${courseId}/instructor/assignments/${assignmentId}/unpublish`,
    {
      headers: {
        Cookie: actor.cookieHeader,
        "X-CSRF-Token": actor.csrfToken,
      },
      method: "POST",
    },
    env,
  );
}

describe("assignment unpublish", () => {
  test("an instructor can unpublish a published assignment with no attempts", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await publish(env, instructor, courseId, draft.assignment.id);

      const response = await unpublish(
        env,
        instructor,
        courseId,
        draft.assignment.id,
      );
      const body = (await response.json()) as AssignmentResponse;

      expect(response.status).toBe(200);
      expect(body.assignment.state).toBe("draft");
    });
  });

  test("editing an unpublished assignment answers with the versions it kept", async () => {
    // Unpublishing flips the state and nothing else, so the draft still has
    // the content version its publish recorded. The edit reply used to be a
    // literal with empty lists where a read of the same draft listed it.
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await publish(env, instructor, courseId, draft.assignment.id);
      await unpublish(env, instructor, courseId, draft.assignment.id);

      const path = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;
      const edited = await appRequest(
        createTestApp(),
        path,
        jsonRequest(
          {
            contentRevisionId: revision.revision.id,
            description: "Read the lesson and answer the question.",
            title: "Homework 1, revised",
          },
          instructor,
        ),
        env,
      );
      const editedBody = (await edited.json()) as AssignmentResponse;
      const read = await appRequest(
        createTestApp(),
        path,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const readBody = (await read.json()) as AssignmentResponse;

      expect(edited.status).toBe(200);
      expect(editedBody.assignment.title).toBe("Homework 1, revised");
      expect(editedBody.contentVersions.length).toBeGreaterThan(0);
      expect(editedBody.contentVersions).toEqual(readBody.contentVersions);
    });
  });

  test("unpublish is blocked once a student has an attempt", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const student = await login(env, "student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);
      await startAttempt(env, student, courseId, draft.assignment.id);

      const response = await unpublish(
        env,
        instructor,
        courseId,
        draft.assignment.id,
      );
      const body = (await response.json()) as {
        readonly error: { readonly code: string };
      };

      expect(response.status).toBe(400);
      expect(body.error.code).toBe("assignment_has_attempts");
    });
  });

  test("a reset attempt does not hold up unpublishing, but keeps the draft from deletion", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const student = await login(env, "student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);
      const attemptId = await startAttempt(
        env,
        student,
        courseId,
        draft.assignment.id,
      );
      const reset = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${draft.assignment.id}/attempts/${attemptId}/reset`,
        { headers: authHeaders(instructor), method: "POST" },
        env,
      );

      expect(reset.status).toBe(200);

      const response = await unpublish(
        env,
        instructor,
        courseId,
        draft.assignment.id,
      );
      const body = (await response.json()) as AssignmentResponse;

      expect(response.status).toBe(200);
      expect(body.assignment.state).toBe("draft");

      // The voided attempt is still the record of what was reset, and
      // deleting the draft would take it and its work along.
      const deleted = await deleteDraft(
        env,
        instructor,
        courseId,
        draft.assignment.id,
      );
      const deletedBody = (await deleted.json()) as {
        readonly error: { readonly code: string };
      };

      expect(deleted.status).toBe(400);
      expect(deletedBody.error.code).toBe("assignment_has_attempts");
    });
  });

  test("a reset attempt stays on record: asked first, signed, told to the student, and reachable from the draft", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const student = await login(env, "student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);
      const attemptId = await startAttempt(
        env,
        student,
        courseId,
        draft.assignment.id,
      );
      const path = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;
      const html = async (as: LoginResult, url: string) =>
        (
          await appRequest(
            createTestApp(),
            url,
            { headers: { Accept: "text/html", Cookie: as.cookieHeader } },
            env,
          )
        ).text();

      // The row's Reset asks first, naming the attempt and its student.
      const before = await html(instructor, `${path}/attempts`);

      expect(before).toContain(
        `data-confirm-dialog="confirm-reset-attempt-${attemptId}"`,
      );
      expect(before).toContain(
        `data-confirm-submit="reset-attempt-${attemptId}"`,
      );
      expect(before).toContain(
        "Resetting attempt 1 by student@example.test keeps their work on file",
      );

      const reset = await appRequest(
        createTestApp(),
        `${path}/attempts/${attemptId}/reset`,
        { headers: authHeaders(instructor), method: "POST" },
        env,
      );

      expect(reset.status).toBe(200);

      // The ledger says who reset it, and offers no second Reset.
      const after = await html(instructor, `${path}/attempts`);

      expect(after).toContain("Reset by teacher@example.test");
      expect(after).not.toContain("data-confirm-dialog=");

      // The student is told, rather than finding their attempt gone, and is
      // not told they never submitted anything.
      const results = await html(
        student,
        `/courses/${courseId}/assignments/${draft.assignment.id}/results`,
      );

      expect(results).toContain("Attempt 1 was reset on <time");
      expect(results).toContain(
        "Its work no longer counts toward your grade.",
      );
      expect(results).not.toContain("You have not submitted any work");

      // Unpublished, the draft still leads to the record of the reset, but
      // not to a gradebook that counts none of it.
      expect(
        (await unpublish(env, instructor, courseId, draft.assignment.id))
          .status,
      ).toBe(200);

      const record = await html(instructor, path);

      expect(record).toContain(`href="${path}/attempts"`);
      expect(record).not.toContain(`href="${path}/gradebook"`);
    });
  });

  test("a draft no student has worked offers no attempt ledger", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      const path = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;
      const record = await (
        await appRequest(
          createTestApp(),
          path,
          {
            headers: { Accept: "text/html", Cookie: instructor.cookieHeader },
          },
          env,
        )
      ).text();

      expect(record).not.toContain(`href="${path}/attempts"`);
    });
  });

  test("a refused unpublish form leads back to the assignment, for its staff alone", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const student = await login(env, "student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);
      await startAttempt(env, student, courseId, draft.assignment.id);

      const path = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;
      const postForm = (actor: LoginResult) =>
        appRequest(
          createTestApp(),
          `${path}/unpublish`,
          {
            body: new URLSearchParams({ csrfToken: actor.csrfToken }),
            headers: {
              Accept: "text/html",
              Cookie: actor.cookieHeader,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            method: "POST",
          },
          env,
        );

      const refused = await postForm(instructor);
      const html = await refused.text();

      expect(refused.status).toBe(400);
      expect(html).toContain("reset attempts first");
      expect(html).toContain(
        `class="breadcrumb-link" href="/courses/${courseId}">Intro Logic</a>`,
      );
      expect(html).toContain(
        `class="breadcrumb-link" href="${path}">Homework 1</a>`,
      );

      // A student's refusal names neither the course nor the assignment.
      const forbidden = await postForm(student);
      const forbiddenHtml = await forbidden.text();

      expect(forbidden.status).toBe(403);
      expect(forbiddenHtml).toContain(
        'class="breadcrumb-link" href="/courses"',
      );
      expect(forbiddenHtml).not.toContain("Intro Logic");
      expect(forbiddenHtml).not.toContain("Homework 1");
    });
  });

  test("an unpublish can reset every live attempt on the way, practice ones too", async () => {
    await withStorage(async (storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const student = await login(env, "student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      await enrollStudent(env, instructor, student, courseId);

      // Viewing a practice set opens its attempt, and the single-attempt reset
      // takes graded work only, so this is the one way such a set comes back.
      const practice = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { assessmentMode: "practice", title: "Practice set" },
      );
      await publish(env, instructor, courseId, practice.assignment.id);
      await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${practice.assignment.id}/content`,
        { headers: { Cookie: student.cookieHeader } },
        env,
      );

      const blocked = await unpublish(
        env,
        instructor,
        courseId,
        practice.assignment.id,
      );

      expect(blocked.status).toBe(400);

      const response = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${practice.assignment.id}/unpublish`,
        jsonRequest({ resetAttempts: true }, instructor),
        env,
      );
      const body = (await response.json()) as AssignmentResponse;

      expect(response.status).toBe(200);
      expect(body.assignment.state).toBe("draft");

      const attempts =
        await storage.stores.assessment.listAttemptsForAssignment(
          practice.assignment.id,
        );

      expect(attempts.length).toBe(1);
      expect(attempts.every((attempt) => attempt.status === "voided")).toBe(
        true,
      );
    });
  });

  test("the Unpublish button asks first while students hold attempts", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const student = await login(env, "student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const path = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;
      const page = async () =>
        (
          await appRequest(
            createTestApp(),
            path,
            {
              headers: {
                Accept: "text/html",
                Cookie: instructor.cookieHeader,
              },
            },
            env,
          )
        ).text();

      // Nothing to reset: the button posts straight through.
      expect(await page()).not.toContain(
        'data-confirm-dialog="confirm-unpublish"',
      );

      await startAttempt(env, student, courseId, draft.assignment.id);

      const html = await page();

      expect(html).toContain('data-confirm-dialog="confirm-unpublish"');
      expect(html).toContain(
        '<dialog aria-labelledby="confirm-unpublish-title"',
      );
      expect(html).toContain("1 student has an attempt on this assignment.");
      expect(html).toContain('name="resetAttempts" type="hidden" value="1"');
      // No LMS line item, so nothing to say about one.
      expect(html).not.toContain("sent to the LMS");

      const confirmed = await appRequest(
        createTestApp(),
        `${path}/unpublish`,
        {
          body: new URLSearchParams({
            csrfToken: instructor.csrfToken,
            resetAttempts: "1",
          }),
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        },
        env,
      );

      expect(confirmed.status).toBe(303);
      expect(confirmed.headers.get("Location")).toBe(`${path}?unpublished=1`);
    });
  });

  test("unpublishing a draft assignment is rejected", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      const response = await unpublish(
        env,
        instructor,
        courseId,
        draft.assignment.id,
      );
      const body = (await response.json()) as {
        readonly error: { readonly code: string };
      };

      expect(response.status).toBe(400);
      expect(body.error.code).toBe("assignment_not_published");
    });
  });

  test("a non-instructor cannot unpublish an assignment", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const student = await login(env, "student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, draft.assignment.id);

      const response = await unpublish(
        env,
        student,
        courseId,
        draft.assignment.id,
      );

      expect(response.status).toBe(403);
    });
  });
});

async function deleteDraft(
  env: Env,
  actor: LoginResult,
  courseId: string,
  assignmentId: string,
): Promise<Response> {
  return appRequest(
    createTestApp(),
    `/courses/${courseId}/instructor/assignments/${assignmentId}/delete`,
    {
      headers: {
        Cookie: actor.cookieHeader,
        "X-CSRF-Token": actor.csrfToken,
      },
      method: "POST",
    },
    env,
  );
}

describe("assignment delete", () => {
  test("an instructor can delete a draft assignment", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      const response = await deleteDraft(
        env,
        instructor,
        courseId,
        draft.assignment.id,
      );
      const body = (await response.json()) as { readonly deleted: boolean };

      expect(response.status).toBe(200);
      expect(body.deleted).toBe(true);

      // The draft is gone: a second delete finds nothing.
      const again = await deleteDraft(
        env,
        instructor,
        courseId,
        draft.assignment.id,
      );
      expect(again.status).toBe(404);
    });
  });

  test("deleting a published assignment is rejected", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await publish(env, instructor, courseId, draft.assignment.id);

      const response = await deleteDraft(
        env,
        instructor,
        courseId,
        draft.assignment.id,
      );
      const body = (await response.json()) as {
        readonly error: { readonly code: string };
      };

      expect(response.status).toBe(400);
      expect(body.error.code).toBe("assignment_not_draft");
    });
  });

  test("a non-instructor cannot delete a draft assignment", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "teacher@example.test");
      const student = await login(env, "student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q1", "Choose yes."),
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );
      await enrollStudent(env, instructor, student, courseId);

      const response = await deleteDraft(
        env,
        student,
        courseId,
        draft.assignment.id,
      );

      expect(response.status).toBe(403);
    });
  });
});

/**
 * The failure task #182 was filed about: a revision whose `compiled` column is
 * not an artifact. Written with raw SQL because that is how it happens — the
 * original was a hand-inserted row holding `{"blocks":[],"exercises":[]}`, and
 * nothing that goes through the compiler can produce it.
 */
async function corruptArtifact(
  storage: TestStorage,
  revisionId: string,
  compiled: unknown = { blocks: [] },
): Promise<void> {
  await storage.db
    .prepare("UPDATE content_revisions SET compiled_json = ? WHERE id = ?")
    .bind(JSON.stringify(compiled), revisionId)
    .run();
}

describe("an assignment whose content cannot be read", () => {
  test("the instructor keeps the page that can repair it", async () => {
    await withStorage(async (storage, env) => {
      const instructor = await login(env, "unreadable-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const item = await createContentItem(env, instructor);
      const revision = await createRevisionForItem(
        env,
        instructor,
        item.item.id,
        "A lesson that will stop compiling to anything.",
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      await publish(env, instructor, courseId, draft.assignment.id);
      await corruptArtifact(storage, revision.revision.id);

      const base = `/courses/${courseId}/instructor/assignments/${draft.assignment.id}`;
      const page = await appRequest(
        createTestApp(),
        base,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );
      const html = await page.text();

      expect(page.status).toBe(200);
      // The record, and the diagnosis where the content would have been.
      expect(html).toContain("Assignment record");
      expect(html).toContain("This content could not be read");
      expect(html).toContain(revision.revision.id);
      expect(html).toContain("`document.nodes`");
      // And the way out: the correction form, which is the entire reason this
      // page degrades rather than failing.
      expect(html).toContain(`${base}/content-revision`);
      // No frame, because an empty document would read as "this lesson is
      // blank" rather than "this lesson is broken".
      expect(html).not.toContain(`src="${base}/content?`);
    });
  });

  test("everything that is not that page still fails, and says why", async () => {
    await withStorage(async (storage, env) => {
      const instructor = await login(env, "unreadable-strict@example.test");
      const student = await login(env, "unreadable-student@example.test");
      const courseId = await createCourse(env, instructor);
      const item = await createContentItem(env, instructor);
      const revision = await createRevisionForItem(
        env,
        instructor,
        item.item.id,
        "A lesson that will stop compiling to anything.",
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
      );

      await publish(env, instructor, courseId, draft.assignment.id);
      await enrollStudent(env, instructor, student, courseId);
      await corruptArtifact(storage, revision.revision.id);

      const base = `/courses/${courseId}`;
      const instructorJson = await appRequest(
        createTestApp(),
        `${base}/instructor/assignments/${draft.assignment.id}`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const instructorContent = await appRequest(
        createTestApp(),
        `${base}/instructor/assignments/${draft.assignment.id}/content`,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );
      const studentPage = await appRequest(
        createTestApp(),
        `${base}/assignments/${draft.assignment.id}`,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const envelope = (await instructorJson.json()) as {
        readonly error: { readonly code: string; readonly message: string };
      };

      expect(instructorJson.status).toBe(500);
      expect(envelope.error.code).toBe("invalid_content_artifact");
      // The revision id in the English message is what makes a log line or a
      // bug report point at a row somebody can fix.
      expect(envelope.error.message).toContain(revision.revision.id);
      // A student is shown prose, and no identifiers.
      expect(studentPage.status).toBe(500);
      expect(await studentPage.text()).not.toContain(revision.revision.id);
      // The bare content document has no repair control on it, so degrading
      // there would only serve a blank page that looks deliberate.
      expect(instructorContent.status).toBe(500);
    });
  });

  test("a revision that cannot be read is refused before an assignment is pointed at it", async () => {
    await withStorage(async (storage, env) => {
      const instructor = await login(env, "unreadable-picker@example.test");
      const courseId = await createCourse(env, instructor);
      const item = await createContentItem(env, instructor);
      const good = await createRevisionForItem(
        env,
        instructor,
        item.item.id,
        "The revision that still reads.",
      );
      const bad = await createRevisionForItem(
        env,
        instructor,
        item.item.id,
        "The revision that will not.",
      );
      const published = await createDraft(
        env,
        instructor,
        courseId,
        good.revision.id,
      );
      const draft = await createDraft(
        env,
        instructor,
        courseId,
        good.revision.id,
        { title: "Homework 2" },
      );

      await publish(env, instructor, courseId, published.assignment.id);
      await corruptArtifact(storage, bad.revision.id);

      const base = `/courses/${courseId}/instructor/assignments`;
      const form = new FormData();

      form.set("csrfToken", instructor.csrfToken);
      form.set("contentRevisionId", bad.revision.id);
      form.set("note", "Pointing at the broken one.");

      // The correction form: refused, with the diagnosis on the error page
      // rather than a 500 after the write.
      const correction = await appRequest(
        createTestApp(),
        `${base}/${published.assignment.id}/content-revision`,
        {
          body: form,
          headers: { Cookie: instructor.cookieHeader },
          method: "POST",
        },
        env,
      );
      const correctionHtml = await correction.text();
      // The draft editor, over JSON: the same refusal, in the envelope.
      const update = await appRequest(
        createTestApp(),
        `${base}/${draft.assignment.id}`,
        jsonRequest(
          {
            contentRevisionId: bad.revision.id,
            description: "Read the lesson and answer the question.",
            title: "Homework 2",
          },
          instructor,
        ),
        env,
      );
      const envelope = (await update.json()) as {
        readonly error: { readonly code: string };
      };
      const readBack = async (detail: AssignmentResponse) => {
        const response = await appRequest(
          createTestApp(),
          `${base}/${detail.assignment.id}`,
          { headers: { Cookie: instructor.cookieHeader } },
          env,
        );

        return (await response.json()) as AssignmentResponse;
      };
      const publishedNow = await readBack(published);
      const draftNow = await readBack(draft);

      expect(correction.status).toBe(500);
      expect(correctionHtml).toContain("Assignment not updated");
      expect(correctionHtml).toContain("This content could not be read");
      expect(update.status).toBe(500);
      expect(envelope.error.code).toBe("invalid_content_artifact");
      // Neither assignment moved: the refusal came before anything was written,
      // which is what keeps a working assignment working.
      expect(publishedNow.assignment.contentRevisionId).toBe(
        good.revision.id,
      );
      expect(draftNow.assignment.contentRevisionId).toBe(good.revision.id);

      // The picker still names the revision — a revision that vanishes from it
      // reads as one that was never saved — and no longer reads its artifact
      // to grey it out: that check cost every artifact in the author's
      // library per form, and the refusal above is the one that holds.
      const page = await appRequest(
        createTestApp(),
        `${base}/${published.assignment.id}`,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );
      const html = await page.text();
      const options = [...html.matchAll(/<option[^>]*>/g)].map((m) => m[0]);
      const badOption = options.find((tag) => tag.includes(bad.revision.id));

      expect(page.status).toBe(200);
      expect(badOption).toBeDefined();
      expect(badOption).not.toContain("disabled");
    });
  });
});

describe("grade visibility", () => {
  test("an author says when grades appear, and never has to guess", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "visibility-teacher@example.test");
      const student = await login(env, "visibility-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q_visibility", "Choose yes."),
      );
      const open = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { gradesVisibility: "immediate", title: "Homework, open" },
      );
      const held = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { gradesVisibility: "manual", title: "Exam, held" },
      );
      const timed = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          gradesVisibleAt: "2030-01-01T00:00:00.000Z",
          gradesVisibility: "scheduled",
          title: "Quiz, timed",
        },
      );

      expect(open.assignment.gradesVisibleAt).not.toBeNull();
      expect(held.assignment.gradesVisibleAt).toBeNull();
      expect(timed.assignment.gradesVisibleAt).toBe(
        "2030-01-01T00:00:00.000Z",
      );

      await enrollStudent(env, instructor, student, courseId);
      await publish(env, instructor, courseId, open.assignment.id);
      await publish(env, instructor, courseId, held.assignment.id);

      // The point of the whole control: the student can see how they did on the
      // open one without the instructor going back to release anything.
      const score = async (assignmentId: string) =>
        appRequest(
          createTestApp(),
          `/courses/${courseId}/assignments/${assignmentId}/score`,
          { headers: { Cookie: student.cookieHeader } },
          env,
        );

      expect((await score(open.assignment.id)).status).toBe(200);
      expect((await score(held.assignment.id)).status).toBe(403);
    });
  });

  test("releasing on an open assignment says what that does", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "warn-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q_warn", "Choose yes."),
      );
      const open = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { gradesVisibility: "manual", title: "Exam, still open" },
      );
      const closed = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          availableUntil: "2026-01-01T00:00:00.000Z",
          gradesVisibility: "manual",
          title: "Exam, closed",
        },
      );

      await publish(env, instructor, courseId, open.assignment.id);
      await publish(env, instructor, courseId, closed.assignment.id);

      const page = async (assignmentId: string): Promise<string> =>
        (
          await appRequest(
            createTestApp(),
            `/courses/${courseId}/instructor/assignments/${assignmentId}`,
            {
              headers: {
                Accept: "text/html",
                Cookie: instructor.cookieHeader,
              },
            },
            env,
          )
        ).text();

      // Releasing is also the moment the assignment stops being an exam, so
      // anyone still working gets an easier run at it than the ones who sat it.
      expect(await page(open.assignment.id)).toContain(
        "Submissions are still open",
      );
      // Nobody can submit, so there is nothing to warn about.
      expect(await page(closed.assignment.id)).not.toContain(
        "Submissions are still open",
      );
    });
  });

  test("scheduling grades with no time to schedule is refused", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "unscheduled-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q_unscheduled", "Choose yes."),
      );
      const response = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        jsonRequest(
          {
            contentRevisionId: revision.revision.id,
            gradesVisibility: "scheduled",
            title: "Quiz with no date",
          },
          instructor,
        ),
        env,
      );

      expect(response.status).toBe(400);
      expect((await response.json()) as unknown).toMatchObject({
        error: { code: "invalid_assignment_grades_visibility" },
      });
    });
  });

  test("a bare timestamp still means what it always meant", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "legacy-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q_legacy", "Choose yes."),
      );
      // No `gradesVisibility` at all: the shape every API caller has sent since
      // before the choice existed, where the timestamp — or its absence — is the
      // whole answer.
      const scheduled = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { gradesVisibleAt: "2031-05-05T00:00:00.000Z" },
      );
      const silent = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { title: "Homework 2" },
      );

      expect(scheduled.assignment.gradesVisibleAt).toBe(
        "2031-05-05T00:00:00.000Z",
      );
      expect(silent.assignment.gradesVisibleAt).toBeNull();
    });
  });

  test("practice has a release of its own, and a reading has none", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "practice-release@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q_practice_release", "Choose yes."),
      );
      // Practice showed its scores at once for as long as it had no release,
      // so a caller who names nothing still gets that.
      const silent = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { assessmentMode: "practice", title: "Practice, silent" },
      );
      const held = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          assessmentMode: "practice",
          gradesVisibility: "manual",
          title: "Practice test, held",
        },
      );
      const reading = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          assessmentMode: "none",
          gradesVisibility: "immediate",
          title: "Reading",
        },
      );

      expect(silent.assignment.gradesVisibleAt).not.toBeNull();
      expect(held.assignment.gradesVisibleAt).toBeNull();
      expect(reading.assignment.gradesVisibleAt).toBeNull();

      await publish(env, instructor, courseId, held.assignment.id);
      await publish(env, instructor, courseId, reading.assignment.id);

      const page = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${held.assignment.id}`,
        {
          headers: { Accept: "text/html", Cookie: instructor.cookieHeader },
        },
        env,
      );
      const html = await page.text();

      expect(html).toContain("Release grades");
      // Nothing rides on practice, so releasing it while open is no warning.
      expect(html).not.toContain("Submissions are still open");

      const release = async (assignmentId: string) =>
        appRequest(
          createTestApp(),
          `/courses/${courseId}/instructor/assignments/${assignmentId}/grade-visibility`,
          jsonRequest({ release: true }, instructor),
          env,
        );
      const released = await release(held.assignment.id);

      expect(released.status).toBe(200);
      expect(
        ((await released.json()) as AssignmentResponse).assignment
          .gradesVisibleAt,
      ).not.toBeNull();

      const refused = await release(reading.assignment.id);

      expect(refused.status).toBe(400);
      expect((await refused.json()) as unknown).toMatchObject({
        error: { code: "assignment_not_graded" },
      });
    });
  });

  test("the form asks the question, and preselects the open answer", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "form-visibility@example.test");
      const courseId = await createCourse(env, instructor);
      await createRevision(
        env,
        instructor,
        source("q_form_visibility", "Choose yes."),
      );

      const page = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/new`,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );
      const html = await page.text();
      const select = html.match(
        /<select[^>]*name="gradesVisibility"[\s\S]*?<\/select>/,
      )?.[0];

      expect(page.status).toBe(200);
      expect(select).toBeDefined();
      expect(select).toContain("As soon as work is checked");
      expect(select).toContain("When I release them");
      // Selected, and only it: an unattended form must not produce grades that
      // never appear.
      expect(select).toMatch(
        /<option selected="" value="immediate">|<option selected value="immediate">/,
      );
      expect((select ?? "").match(/selected/g)?.length).toBe(1);
    });
  });

  test("the edit form reads a past release back as immediate, and a future one as scheduled", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "form-readback@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q_form_readback", "Choose yes."),
      );
      const editForm = async (assignmentId: string) => {
        const html = await (
          await appRequest(
            createTestApp(),
            `/courses/${courseId}/instructor/assignments/${assignmentId}/edit`,
            {
              headers: {
                Accept: "text/html",
                Cookie: instructor.cookieHeader,
              },
            },
            env,
          )
        ).text();

        return {
          at: html.match(/<input[^>]*name="gradesVisibleAt"[^>]*>/)?.[0],
          select: html.match(
            /<select[^>]*name="gradesVisibility"[\s\S]*?<\/select>/,
          )?.[0],
        };
      };
      const immediate = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { gradesVisibility: "immediate", title: "Homework" },
      );
      const scheduled = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        {
          gradesVisibility: "scheduled",
          gradesVisibleAt: "2031-05-05T00:00:00.000Z",
          title: "Exam",
        },
      );

      const open = await editForm(immediate.assignment.id);
      const later = await editForm(scheduled.assignment.id);

      // Stored as the moment it was created, but shown as the choice that
      // wrote it, with no stale time waiting behind "At the time below".
      expect(open.select).toMatch(
        /<option selected(="")? value="immediate">/,
      );
      expect(open.at).toBeDefined();
      expect(open.at).not.toMatch(/value="[^"]+"/);
      expect(later.select).toMatch(
        /<option selected(="")? value="scheduled">/,
      );
      expect(later.at).toMatch(/value="[^"]+"/);
    });
  });

  test("the form asks when submitted work shows, and keeps asking once published", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "form-work@example.test");
      const courseId = await createCourse(env, instructor);
      const revision = await createRevision(
        env,
        instructor,
        source("q_form_work", "Choose yes."),
      );
      const headers = {
        Accept: "text/html",
        Cookie: instructor.cookieHeader,
      };
      const workSelect = (html: string) =>
        html.match(
          /<select[^>]*name="workVisibility"[\s\S]*?<\/select>/,
        )?.[0];

      const newPage = await (
        await appRequest(
          createTestApp(),
          `/courses/${courseId}/instructor/assignments/new`,
          { headers },
          env,
        )
      ).text();
      const blank = workSelect(newPage);

      expect(blank).toContain('data-gates-field="workVisibleAt"');
      expect(blank).toContain("With the grades");
      expect(blank).toContain("Never");
      expect(blank).toMatch(/<option selected(="")? value="with_grades">/);
      expect((blank ?? "").match(/selected/g)?.length).toBe(1);
      expect(newPage).toContain('name="workVisibleAt"');

      const draft = await createDraft(
        env,
        instructor,
        courseId,
        revision.revision.id,
        { workVisibility: "never" },
      );

      await publish(env, instructor, courseId, draft.assignment.id);

      const editPage = await (
        await appRequest(
          createTestApp(),
          `/courses/${courseId}/instructor/assignments/${draft.assignment.id}/edit`,
          { headers },
          env,
        )
      ).text();

      // Grades have their release buttons once published; the work does not,
      // so its choice stays in the form, holding what was saved.
      expect(editPage).not.toContain('name="gradesVisibility"');
      expect(workSelect(editPage)).toMatch(
        /<option selected(="")? value="never">/,
      );
    });
  });

  test("quick create takes the same default the form shows", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "quick-visibility@example.test");
      const courseId = await createCourse(env, instructor);
      await createRevision(
        env,
        instructor,
        source("q_quick_visibility", "Choose yes."),
      );

      const created = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        {
          body: new URLSearchParams({
            csrfToken: instructor.csrfToken,
            quickCreate: "1",
            title: "Quick homework",
          }),
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          method: "POST",
        },
        env,
      );
      const assignmentId =
        (created.headers.get("Location") ?? "").match(
          /assignments\/([^/?]+)/,
        )?.[1] ?? "";
      const detail = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );

      expect(created.status).toBe(303);
      expect(
        ((await detail.json()) as AssignmentResponse).assignment
          .gradesVisibleAt,
      ).not.toBeNull();
    });
  });
});
