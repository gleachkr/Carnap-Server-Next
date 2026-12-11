import { describe, expect, setDefaultTimeout, test } from "bun:test";

import {
  contentArtifactFromRevision,
  parseManifestPoints,
} from "../src/worker/application/content/artifact";
import { roundPoints } from "../src/worker/domain/grades";
import { manifestEntry } from "../src/worker/domain/random-blocks";
import { timestampNow } from "../src/worker/domain/time";
import type { Env } from "../src/worker/env";
import { downloadFilename } from "../src/worker/web/download";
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
import { SHOWCASE_DEMO_SOURCE } from "./helpers/showcase-demo";

setDefaultTimeout(30_000);

interface ContentItemResponse {
  readonly item: { readonly id: string };
}

interface ContentRevisionResponse {
  readonly revision: { readonly id: string };
}

interface AssignmentResponse {
  readonly assignment: { readonly id: string };
}

interface BeginAttemptResponse {
  readonly attempt: { readonly id: string };
}

interface GradebookResponse {
  readonly rows: readonly {
    readonly score: {
      readonly maxScore: number;
      readonly score: number;
      readonly status: string;
    };
    readonly user: { readonly email: string };
  }[];
}

interface AssignmentGradebookResponse {
  readonly exercises: readonly {
    readonly id: string;
    readonly points: number;
    readonly title: string | null;
  }[];
  readonly rows: readonly {
    readonly exerciseScores: readonly (number | null)[];
  }[];
}

/** Both halves of a row at once: the total, and the cells it was summed from. */
interface FullGradebookResponse {
  readonly rows: readonly {
    readonly exerciseScores: readonly (number | null)[];
    readonly score: {
      readonly maxScore: number;
      readonly score: number;
      readonly status: string;
    };
  }[];
}

interface CourseGradebookResponse {
  readonly rows: readonly {
    readonly scores: readonly {
      readonly maxScore: number;
      readonly score: number;
      readonly status: string;
    }[];
    readonly user: { readonly email: string };
  }[];
}

interface StudentScoreResponse {
  readonly released: boolean;
  readonly score: {
    readonly maxScore: number;
    readonly score: number;
    readonly status: string;
  };
}

/** One exam question worth `points`, answered correctly by picking "yes". */
function question(id: string, points: number, title?: string): string {
  const titleAttribute = title === undefined ? "" : ` title="${title}"`;

  return `::::multiple-choice{#${id}${titleAttribute} points="${points}" exam="true"}
Choose yes.

- [x] yes | Yes
- [ ] no | No
::::`;
}

async function createRevision(
  env: Env,
  author: LoginResult,
  sourceText = `# Lesson\n\n${question("q1", 2)}`,
) {
  const itemResponse = await appRequest(
    createTestApp(),
    "/content",
    jsonRequest({ title: "Lesson" }, author),
    env,
  );
  const item = (await itemResponse.json()) as ContentItemResponse;
  const revisionResponse = await appRequest(
    createTestApp(),
    `/content/${item.item.id}/revisions`,
    jsonRequest({ sourceText }, author),
    env,
  );
  const revision = (await revisionResponse.json()) as ContentRevisionResponse;

  if (revisionResponse.status !== 201) {
    throw new Error(`Revision not created: ${JSON.stringify(revision)}`);
  }

  return revision.revision.id;
}

async function createPublishedAssignment(
  env: Env,
  instructor: LoginResult,
  courseId: string,
  revisionId: string,
  extra: Record<string, unknown> = {},
) {
  const draftResponse = await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments`,
    jsonRequest(
      {
        contentRevisionId: revisionId,
        description: "Gradebook practice.",
        gradesVisibleAt: "2999-01-01T00:00:00.000Z",
        title: "Homework",
        ...extra,
      },
      instructor,
    ),
    env,
  );
  const draft = (await draftResponse.json()) as AssignmentResponse;

  expect(draftResponse.status).toBe(201);

  const publishResponse = await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments/${draft.assignment.id}/publish`,
    {
      headers: authHeaders(instructor),
      method: "POST",
    },
    env,
  );

  expect(publishResponse.status).toBe(200);

  return draft.assignment.id;
}

async function beginAttempt(
  env: Env,
  student: LoginResult,
  courseId: string,
  assignmentId: string,
) {
  const response = await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments/${assignmentId}/attempts`,
    {
      headers: authHeaders(student),
      method: "POST",
    },
    env,
  );
  const body = (await response.json()) as BeginAttemptResponse;

  expect(response.status).toBe(201);

  return body.attempt.id;
}

/**
 * The attempt a practice set collects work into. There is no begin-attempt call
 * for one — opening the assignment is what creates the single perpetual attempt
 * — so this does what a student's browser does, and reads the id back off the
 * exercise forms the content view renders.
 */
async function ensurePracticeAttempt(
  env: Env,
  student: LoginResult,
  courseId: string,
  assignmentId: string,
) {
  const path = `/courses/${courseId}/assignments/${assignmentId}`;
  const headers = { Accept: "text/html", Cookie: student.cookieHeader };

  await appRequest(createTestApp(), path, { headers }, env);

  const contentResponse = await appRequest(
    createTestApp(),
    `${path}/content`,
    { headers },
    env,
  );
  const found = (await contentResponse.text()).match(
    /\/attempts\/([^/"]+)\/submissions/,
  );

  expect(contentResponse.status).toBe(200);
  expect(found).not.toBeNull();

  return found?.[1] ?? "";
}

function answer(selectedOptionIds: readonly string[], exerciseId: string) {
  return {
    answer: {
      data: { selectedOptionIds },
      kind: "multiple-choice-answer@1",
      schemaVersion: 1,
    },
    exerciseId,
  };
}

async function submitAnswer(
  env: Env,
  student: LoginResult,
  courseId: string,
  assignmentId: string,
  attemptId: string,
  selectedOptionIds: readonly string[],
  exerciseId = "q1",
) {
  return appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments/${assignmentId}` +
      `/attempts/${attemptId}/submissions`,
    jsonRequest(answer(selectedOptionIds, exerciseId), student),
    env,
  );
}

describe("gradebook", () => {
  test("scores, release visibility, and CSV export work", async () => {
    await withStorage(async ({ db }, env) => {
      const instructor = await login(env, "grade-teacher@example.test");
      const correct = await login(env, "a-correct@example.test");
      const incorrect = await login(env, "b-incorrect@example.test");
      const missing = await login(env, "c-missing@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(env, instructor);

      await enrollStudent(env, instructor, correct, courseId);
      await enrollStudent(env, instructor, incorrect, courseId);
      await enrollStudent(env, instructor, missing, courseId);

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );
      const correctAttempt = await beginAttempt(
        env,
        correct,
        courseId,
        assignmentId,
      );
      const incorrectAttempt = await beginAttempt(
        env,
        incorrect,
        courseId,
        assignmentId,
      );

      expect(
        (
          await submitAnswer(
            env,
            correct,
            courseId,
            assignmentId,
            correctAttempt,
            ["yes"],
          )
        ).status,
      ).toBe(201);
      expect(
        (
          await submitAnswer(
            env,
            incorrect,
            courseId,
            assignmentId,
            incorrectAttempt,
            ["no"],
          )
        ).status,
      ).toBe(201);

      const hiddenResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${assignmentId}/score`,
        { headers: { Cookie: correct.cookieHeader } },
        env,
      );

      expect(hiddenResponse.status).toBe(403);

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
      const coursePage = await coursePageResponse.text();

      expect(coursePageResponse.status).toBe(200);
      expect(coursePage).toContain(
        `/courses/${courseId}/instructor/gradebook`,
      );

      expect(coursePage).toContain("<h2>Assignments</h2>");
      expect(coursePage).toContain(
        `/courses/${courseId}/instructor/assignments/${assignmentId}/gradebook`,
      );

      const assignmentPageResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}`,
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );
      const assignmentPage = await assignmentPageResponse.text();

      expect(assignmentPageResponse.status).toBe(200);
      expect(assignmentPage).toContain(
        `/courses/${courseId}/instructor/assignments/${assignmentId}/gradebook`,
      );

      // Grade export and submission review live on the gradebook page, not the
      // assignment record page.
      const assignmentGradebookResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/gradebook`,
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );
      const assignmentGradebook = await assignmentGradebookResponse.text();

      expect(assignmentGradebookResponse.status).toBe(200);
      expect(assignmentGradebook).toContain(
        `/courses/${courseId}/instructor/assignments/${assignmentId}/grades.csv`,
      );
      expect(assignmentGradebook).toContain(
        `/courses/${courseId}/instructor/assignments/${assignmentId}/submissions`,
      );

      const courseGradebookResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/gradebook`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const courseGradebook =
        (await courseGradebookResponse.json()) as CourseGradebookResponse;

      expect(courseGradebookResponse.status).toBe(200);
      expect(courseGradebook.rows.map((row) => row.user.email)).toEqual([
        "a-correct@example.test",
        "b-incorrect@example.test",
        "c-missing@example.test",
      ]);
      expect(courseGradebook.rows.map((row) => row.scores[0]?.score)).toEqual(
        [2, 0, 0],
      );
      expect(
        courseGradebook.rows.map((row) => row.scores[0]?.status),
      ).toEqual(["complete", "partial", "not-started"]);

      // The passback ledger holds a row per student who has submitted — the
      // submission wrote it — and a gradebook view adds nothing: the student
      // who never started has no row, and the pages just read did not make
      // one. What the pages showed for that student came from the live rows.
      const ledgerQuery =
        "SELECT user_id, score, status, calculated_at FROM assignment_scores " +
        "ORDER BY user_id";
      const ledgerBefore = await db.prepare(ledgerQuery).all();

      expect(ledgerBefore.results).toHaveLength(2);

      const firstGradebookResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/gradebook`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const firstGradebook =
        (await firstGradebookResponse.json()) as GradebookResponse;

      expect(firstGradebookResponse.status).toBe(200);
      expect(firstGradebook.rows.map((row) => row.user.email)).toEqual([
        "a-correct@example.test",
        "b-incorrect@example.test",
        "c-missing@example.test",
      ]);
      expect(firstGradebook.rows.map((row) => row.score.score)).toEqual([
        2, 0, 0,
      ]);
      expect(firstGradebook.rows.map((row) => row.score.maxScore)).toEqual([
        2, 2, 2,
      ]);
      expect(firstGradebook.rows.map((row) => row.score.status)).toEqual([
        "complete",
        "partial",
        "not-started",
      ]);

      await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/gradebook`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );

      // Not even a re-stamp: reading is not writing.
      await expect(db.prepare(ledgerQuery).all()).resolves.toMatchObject({
        results: ledgerBefore.results,
      });

      await db
        .prepare("UPDATE assignments SET grades_visible_at = ? WHERE id = ?")
        .bind("2000-01-01T00:00:00.000Z", assignmentId)
        .run();

      const scoreResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${assignmentId}/score`,
        { headers: { Cookie: correct.cookieHeader } },
        env,
      );
      const score = (await scoreResponse.json()) as StudentScoreResponse;

      expect(scoreResponse.status).toBe(200);
      expect(score.released).toBe(true);
      expect(score.score.score).toBe(2);
      expect(score.score.maxScore).toBe(2);

      const csvResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/grades.csv`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const csv = await csvResponse.text();

      expect(csvResponse.status).toBe(200);
      // Named for what it holds, not for the ids that identify it to us.
      expect(csvResponse.headers.get("Content-Disposition")).toMatch(
        /^attachment; filename="Intro Logic - Homework - \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.csv"; filename\*=UTF-8''/,
      );
      // Who, the parts, the total — and nothing worked out from them.
      expect(csv.split("\n")[0]).toMatch(
        /^student_name,student_email,student_id,user_id,.* \/2,total$/,
      );
      expect(csv.indexOf("a-correct@example.test")).toBeLessThan(
        csv.indexOf("b-incorrect@example.test"),
      );
      expect(csv.indexOf("b-incorrect@example.test")).toBeLessThan(
        csv.indexOf("c-missing@example.test"),
      );

      const courseCsvResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/grades.csv`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const courseCsv = await courseCsvResponse.text();

      expect(courseCsvResponse.status).toBe(200);
      expect(courseCsvResponse.headers.get("Content-Type")).toBe(
        "text/csv; charset=utf-8",
      );
      expect(courseCsvResponse.headers.get("Content-Disposition")).toMatch(
        /^attachment; filename="Intro Logic - All grades - \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.csv"/,
      );

      // The stamp is in the downloader's clock: the page's links carry the
      // browser's zone, filled in by the layout script, and the route reads it.
      expect(coursePage).toContain(
        `data-timezone-local="" href="/courses/${courseId}/instructor/grades.csv"`,
      );

      const zone = "Asia/Kathmandu";
      const before = new Date();
      const zonedResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/grades.csv?zone=${encodeURIComponent(zone)}`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const after = new Date();
      // Either side of the request, in case the minute turned during it.
      const zonedNames = [before, after].map((at) =>
        downloadFilename(
          { at, parts: ["Intro Logic", "All grades"], timeZone: zone },
          "csv",
        ),
      );

      expect(zonedNames).toContain(
        decodeURIComponent(
          /filename\*=UTF-8''(.*)$/.exec(
            zonedResponse.headers.get("Content-Disposition") ?? "",
          )?.[1] ?? "",
        ),
      );

      const [courseHeader, ...courseRows] = courseCsv.trimEnd().split("\n");

      // One row per student, the student first, one column per assignment
      // headed with what it is out of, then the total.
      expect(courseHeader).toBe(
        "student_name,student_email,student_id,user_id,Homework /2,total",
      );
      // In the gradebook's row order. The student who never started is a
      // zero, as the total counts them, not a blank an LMS would skip.
      expect(courseRows).toHaveLength(3);
      expect(courseRows[0]).toContain("a-correct@example.test");
      expect(courseRows[0]).toEndWith(",2,2");
      expect(courseRows[1]).toContain("b-incorrect@example.test");
      expect(courseRows[1]).toEndWith(",0,0");
      expect(courseRows[2]).toContain("c-missing@example.test");
      expect(courseRows[2]).toEndWith(",0,0");
    });
  });

  test("the assignment export breaks the total down by problem", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "breakdown-teacher@example.test");
      const student = await login(env, "breakdown-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(
        env,
        instructor,
        [
          "# Lesson",
          question("q1", 2, "Modus ponens"),
          question("q2", 1),
          question("q3", 1),
        ].join("\n\n"),
      );

      await enrollStudent(env, instructor, student, courseId);

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );

      // Excused, so it counts for nobody — and so has no column to be read as a
      // problem everyone failed to answer.
      const excuseResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/excuses`,
        jsonRequest({ exerciseId: "q3", reason: "Ambiguous" }, instructor),
        env,
      );

      expect(excuseResponse.status).toBe(201);

      const attemptId = await beginAttempt(
        env,
        student,
        courseId,
        assignmentId,
      );

      // Right, wrong, and never answered — the three things a cell has to be
      // able to say apart.
      await submitAnswer(
        env,
        student,
        courseId,
        assignmentId,
        attemptId,
        ["yes"],
        "q1",
      );
      await submitAnswer(
        env,
        student,
        courseId,
        assignmentId,
        attemptId,
        ["no"],
        "q2",
      );

      const csvResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/grades.csv`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const [header = "", row = ""] = (await csvResponse.text()).split("\n");

      expect(csvResponse.status).toBe(200);
      // Titled by its author where there is a title, by the id either way, and
      // always with what it is worth: a bare "1" is unreadable out of nothing.
      expect(header).toBe(
        "student_name,student_email,student_id,user_id," +
          "Modus ponens (q1) /2,q2 /1,total",
      );
      expect(header).not.toContain("q3");
      // Two of two on the first, zero of one on the second, and the earned
      // columns sum to the total beside them.
      expect(row.endsWith(",2,0,2")).toBe(true);

      const gradebookResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/gradebook`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const gradebook =
        (await gradebookResponse.json()) as AssignmentGradebookResponse;

      expect(gradebook.exercises).toEqual([
        { id: "q1", points: 2, title: "Modus ponens" },
        { id: "q2", points: 1, title: null },
      ]);
      expect(gradebook.rows.map((entry) => entry.exerciseScores)).toEqual([
        [2, 0],
      ]);
    });
  });

  test("reinstating an excused exercise brings back the scores already recorded on it", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "reinstate-teacher@example.test");
      const student = await login(env, "reinstate-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(
        env,
        instructor,
        ["# Lesson", question("q1", 2), question("q2", 1)].join("\n\n"),
      );

      await enrollStudent(env, instructor, student, courseId);

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );
      const attemptId = await beginAttempt(
        env,
        student,
        courseId,
        assignmentId,
      );

      for (const exerciseId of ["q1", "q2"]) {
        await submitAnswer(
          env,
          student,
          courseId,
          assignmentId,
          attemptId,
          ["yes"],
          exerciseId,
        );
      }

      const gradebook = async () => {
        const response = await appRequest(
          createTestApp(),
          `/courses/${courseId}/instructor/assignments/${assignmentId}/gradebook`,
          { headers: { Cookie: instructor.cookieHeader } },
          env,
        );
        const body: unknown = await response.json();

        return {
          exercises: (body as AssignmentGradebookResponse).exercises.map(
            (exercise) => exercise.id,
          ),
          scores: (body as FullGradebookResponse).rows.map((row) => [
            row.score.score,
            row.score.maxScore,
          ]),
        };
      };
      const excuseResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/excuses`,
        jsonRequest({ exerciseId: "q2" }, instructor),
        env,
      );
      const { exerciseExcuse } = (await excuseResponse.json()) as {
        readonly exerciseExcuse: { readonly id: string };
      };

      expect(await gradebook()).toEqual({
        exercises: ["q1"],
        scores: [[2, 2]],
      });

      const reinstate = () =>
        appRequest(
          createTestApp(),
          `/courses/${courseId}/instructor/assignments/${assignmentId}` +
            `/excuses/${exerciseExcuse.id}/reinstate`,
          jsonRequest({}, instructor),
          env,
        );
      const reinstated = await reinstate();

      expect(reinstated.status).toBe(200);
      expect(
        ((await reinstated.json()) as { exerciseExcuse: { status: string } })
          .exerciseExcuse.status,
      ).toBe("withdrawn");
      // Nothing was set aside, so the answer to q2 counts again as it stood.
      expect(await gradebook()).toEqual({
        exercises: ["q1", "q2"],
        scores: [[3, 3]],
      });

      // A second click on a stale page changes nothing.
      const again = await reinstate();

      expect(again.status).toBe(200);
      expect(
        ((await again.json()) as { exerciseExcuse: unknown }).exerciseExcuse,
      ).toBeNull();
    });
  });

  test("an exercise column carrying a comma is quoted, not spilled", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "quoting-teacher@example.test");
      const student = await login(env, "quoting-student@example.test");
      const courseId = await createCourse(env, instructor);
      // Both halves of the column name are the author's: the title is free
      // text, and an ID may hold a comma too. Unquoted, either would shift
      // every column to its right — in the one row that says what the numbers
      // are.
      const revisionId = await createRevision(
        env,
        instructor,
        [
          "# Lesson",
          `::::multiple-choice{id="q1.a" title="Modus ponens, twice" points="2" exam="true"}
Choose yes.

- [x] yes | Yes
- [ ] no | No
::::`,
        ].join("\n\n"),
      );

      await enrollStudent(env, instructor, student, courseId);

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );
      const csvResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/grades.csv`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const [header = ""] = (await csvResponse.text()).split("\n");

      expect(csvResponse.status).toBe(200);
      expect(header).toBe(
        "student_name,student_email,student_id,user_id," +
          '"Modus ponens, twice (q1.a) /2",total',
      );
    });
  });

  test("a cell that opens like a formula is defused, not exported live", async () => {
    await withStorage(async (storage, env) => {
      const instructor = await login(env, "defuse-teacher@example.test");
      const student = await login(env, "defuse-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(
        env,
        instructor,
        ["# Lesson", question("q1", 1)].join("\n\n"),
      );

      await enrollStudent(env, instructor, student, courseId);

      // A display name is the student's own text, and this one is what a
      // spreadsheet would run the moment the instructor opened the export.
      await storage.stores.users.updateProfile(
        student.actorId,
        {
          locale: null,
          name: '=HYPERLINK("https://evil.example","2,4")',
          singleKeyShortcuts: true,
        },
        timestampNow(),
      );

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );
      const csvResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/grades.csv`,
        { headers: { Cookie: instructor.cookieHeader } },
        env,
      );
      const csv = await csvResponse.text();

      expect(csvResponse.status).toBe(200);
      // The apostrophe goes on before the quoting decision, because quoting
      // alone does not stop a spreadsheet from evaluating a leading =.
      expect(csv).toContain(
        `"'=HYPERLINK(""https://evil.example"",""2,4"")"`,
      );
      // The name is the row's first cell: had the prefix been skipped, the
      // formula would sit right after a newline, bare or freshly quoted.
      expect(csv).not.toContain("\n=");
      expect(csv).not.toContain('\n"=');

      // The course export leads its rows with the same name, through the
      // same cell writer.
      const courseCsv = await (
        await appRequest(
          createTestApp(),
          `/courses/${courseId}/instructor/grades.csv`,
          { headers: { Cookie: instructor.cookieHeader } },
          env,
        )
      ).text();

      expect(courseCsv).toContain(
        `"'=HYPERLINK(""https://evil.example"",""2,4"")"`,
      );
      expect(courseCsv).not.toContain("\n=");
      expect(courseCsv).not.toContain('\n"=');
    });
  });

  test("a practice test held until release is an exam until then", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(
        env,
        "held-practice-teacher@example.test",
      );
      const student = await login(env, "held-practice-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(
        env,
        instructor,
        [question("q1", 2), question("q2", 3)].join("\n\n"),
      );

      await enrollStudent(env, instructor, student, courseId);

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
        { assessmentMode: "practice", gradesVisibility: "manual" },
      );
      const attemptId = await ensurePracticeAttempt(
        env,
        student,
        courseId,
        assignmentId,
      );
      const wrong = await submitAnswer(
        env,
        student,
        courseId,
        assignmentId,
        attemptId,
        ["no"],
        "q1",
      );

      // Withheld grades make an exam: the wrong answer is kept, and the
      // student is not told it is wrong.
      expect(wrong.status).toBe(201);
      expect(
        ((await wrong.json()) as { readonly evaluation: unknown }).evaluation,
      ).toBeNull();

      const coursePage = async () =>
        (
          await appRequest(
            createTestApp(),
            `/courses/${courseId}`,
            {
              headers: { Accept: "text/html", Cookie: student.cookieHeader },
            },
            env,
          )
        ).text();
      const held = await coursePage();

      expect(held).toContain("Score not released yet");
      expect(held).not.toContain("0/5</a>");

      const release = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/grade-visibility`,
        jsonRequest({ release: true }, instructor),
        env,
      );

      expect(release.status).toBe(200);

      const released = await coursePage();

      expect(released).toContain("0/5</a>");
      expect(released).not.toContain("Score not released yet");
    });
  });

  test("a practice set records points, and the instructor can read them", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "practice-teacher@example.test");
      const student = await login(env, "practice-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(
        env,
        instructor,
        [question("q1", 2, "Modus ponens"), question("q2", 3)].join("\n\n"),
      );

      await enrollStudent(env, instructor, student, courseId);

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
        { assessmentMode: "practice" },
      );
      const attemptId = await ensurePracticeAttempt(
        env,
        student,
        courseId,
        assignmentId,
      );

      await submitAnswer(
        env,
        student,
        courseId,
        assignmentId,
        attemptId,
        ["yes"],
        "q1",
      );
      await submitAnswer(
        env,
        student,
        courseId,
        assignmentId,
        attemptId,
        ["no"],
        "q2",
      );

      const gradingBase = `/courses/${courseId}/instructor/assignments/${assignmentId}`;
      const asInstructor = { headers: { Cookie: instructor.cookieHeader } };
      const gradebookResponse = await appRequest(
        createTestApp(),
        `${gradingBase}/gradebook`,
        asInstructor,
        env,
      );
      const gradebook =
        (await gradebookResponse.json()) as FullGradebookResponse;

      // The same table a graded assignment gets: the total, and where it came
      // from. This used to be a 403.
      expect(gradebookResponse.status).toBe(200);
      expect(gradebook.rows[0]?.score).toMatchObject({
        maxScore: 5,
        score: 2,
        status: "partial",
      });
      expect(gradebook.rows.map((row) => row.exerciseScores)).toEqual([
        [2, 0],
      ]);

      const csvResponse = await appRequest(
        createTestApp(),
        `${gradingBase}/grades.csv`,
        asInstructor,
        env,
      );
      const csv = await csvResponse.text();

      expect(csvResponse.status).toBe(200);
      expect(csv).toContain("practice-student@example.test");
      expect(csv).toContain(",2,0,2\n");

      const reviewResponse = await appRequest(
        createTestApp(),
        `${gradingBase}/submissions`,
        asInstructor,
        env,
      );
      const review = (await reviewResponse.json()) as {
        readonly submissions: readonly unknown[];
      };

      // Both answers are listed. The empty list this used to return read as
      // "nobody has done this" while the work sat in the database.
      expect(review.submissions).toHaveLength(2);

      const reviewPage = await appRequest(
        createTestApp(),
        `${gradingBase}/submissions`,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );
      const reviewHtml = await reviewPage.text();

      // The same interface a graded assignment gets, queue and all: the page
      // opens on the submission short of full marks and leaves out the one that
      // earned them. Practice collects real answers — a free response, a proof
      // an autograder scored zero on a technicality — and an instructor reading
      // them has the same reasons to write back and to correct a score.
      // Matched on the attribute, not on the bare id: a page carries hashed
      // asset URLs and a fresh CSRF token, and a two-character needle finds
      // itself inside one of them sooner or later. (It did — a stylesheet
      // edit moved `content.<hash>.css` onto a hash spelling `q1`.)
      expect(reviewHtml).toContain('data-exercise-id="q2"');
      expect(reviewHtml).not.toContain('data-exercise-id="q1"');
      expect(reviewHtml).toContain('class="manual-evaluation-form"');
      expect(reviewHtml).toContain("review-state-label");

      // …and the grade an instructor writes by hand lands on the practice
      // score, as the autograded one does.
      const secondSubmissionId = (
        review.submissions[1] as {
          readonly submission: { readonly id: string };
        }
      ).submission.id;
      const manualResponse = await appRequest(
        createTestApp(),
        `${gradingBase}/submissions/${secondSubmissionId}/evaluations`,
        jsonRequest(
          {
            feedback: "Right idea, wrong connective.",
            score: 2,
          },
          instructor,
        ),
        env,
      );

      expect(manualResponse.status).toBe(201);

      const regraded = (await (
        await appRequest(
          createTestApp(),
          `${gradingBase}/gradebook`,
          asInstructor,
          env,
        )
      ).json()) as FullGradebookResponse;

      expect(regraded.rows[0]?.score).toMatchObject({
        maxScore: 5,
        score: 4,
      });
      expect(regraded.rows.map((row) => row.exerciseScores)).toEqual([
        [2, 2],
      ]);

      // Bonus marks reach the total as given. The denominator is the manifest's
      // own points — five, whatever any evaluation says — so five out of a
      // three-point exercise carries the row past what the set is worth rather
      // than being clipped back to it. That is what makes an extra mark here
      // offset a lost one elsewhere.
      const bonusResponse = await appRequest(
        createTestApp(),
        `${gradingBase}/submissions/${secondSubmissionId}/evaluations`,
        jsonRequest({ score: 5 }, instructor),
        env,
      );

      expect(bonusResponse.status).toBe(201);

      const withBonus = (await (
        await appRequest(
          createTestApp(),
          `${gradingBase}/gradebook`,
          asInstructor,
          env,
        )
      ).json()) as FullGradebookResponse;

      expect(withBonus.rows[0]?.score).toMatchObject({
        maxScore: 5,
        score: 7,
      });

      const gradebookPage = await appRequest(
        createTestApp(),
        `${gradingBase}/gradebook`,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );
      const gradebookHtml = await gradebookPage.text();

      expect(gradebookHtml).toContain("do not count toward the course total");
      // Named for what it holds. "Grades" over a table of points that reach
      // no course total is the confusing half of this.
      expect(gradebookHtml).toContain("<h2>Scores</h2>");
      expect(gradebookHtml).not.toContain("<h2>Grades</h2>");

      const assignmentPage = await appRequest(
        createTestApp(),
        gradingBase,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );

      // …and a way to get there that is not typing the URL.
      expect(await assignmentPage.text()).toContain(
        `${gradingBase}/gradebook`,
      );

      const courseGradebookResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/gradebook`,
        asInstructor,
        env,
      );
      const courseGradebook =
        (await courseGradebookResponse.json()) as CourseGradebookResponse;

      // Deliberately absent from the course table: every column there is summed
      // into a total, and a practice column has no way to say it does not count.
      expect(courseGradebook.rows[0]?.scores).toEqual([]);

      const readingId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
        { assessmentMode: "none", title: "Reading" },
      );
      const readingGradebook = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${readingId}/gradebook`,
        asInstructor,
        env,
      );

      // A reading takes no submissions at all, so its gradebook would be a
      // table of zeros no reader could tell from work nobody did.
      expect(readingGradebook.status).toBe(403);
      expect(await readingGradebook.text()).toContain(
        "assignment_not_scored",
      );
    });
  });

  test("students see assignment worth, and earned work only once released", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "results-teacher@example.test");
      const student = await login(env, "results-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(
        env,
        instructor,
        `# Lesson\n\n${question("q1", 2, "Say yes")}`,
      );

      await enrollStudent(env, instructor, student, courseId);

      // Work shown immediately, which is what every assignment did before the
      // setting existed; withholding it is the next test's.
      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
        { workVisibility: "immediate" },
      );
      const attemptId = await beginAttempt(
        env,
        student,
        courseId,
        assignmentId,
      );

      expect(
        (
          await submitAnswer(
            env,
            student,
            courseId,
            assignmentId,
            attemptId,
            ["yes"],
          )
        ).status,
      ).toBe(201);

      const resultsPath = `/courses/${courseId}/assignments/${assignmentId}/results`;

      // Before release: the assignment's worth is shown, but the earned score
      // and the results page are withheld.
      const hiddenCoursePage = await appRequest(
        createTestApp(),
        `/courses/${courseId}`,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );

      expect(hiddenCoursePage.status).toBe(200);

      const hiddenCourseHtml = await hiddenCoursePage.text();

      expect(hiddenCourseHtml).toContain(
        '<th class="numeric" scope="col">Score</th>',
      );
      // The worth with the points held back, and the dash said once, under
      // the table, as well as in each cell's own words.
      expect(hiddenCourseHtml).toContain(
        '<span class="visually-hidden">Score not released yet</span>/2',
      );
      expect(hiddenCourseHtml).toContain(
        '<span class="score-legend-mark">—</span> Score not released yet',
      );
      expect(hiddenCourseHtml).not.toContain(resultsPath);

      const hiddenResults = await appRequest(
        createTestApp(),
        resultsPath,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );

      expect(hiddenResults.status).toBe(200);

      const hiddenResultsHtml = await hiddenResults.text();

      expect(hiddenResultsHtml).toContain("have not been released");
      // The page used to stop there, which left a student who was getting live
      // feedback in the widget staring at an empty history. What release holds
      // is the numbers; the work is theirs to read back either way.
      expect(hiddenResultsHtml).toContain("Attempt 1");
      // Named by the title the student met it under, not the source id.
      expect(hiddenResultsHtml).toContain("<strong>Say yes</strong>");
      expect(hiddenResultsHtml).not.toContain("<strong>q1</strong>");
      // With the question it answers, as the lesson asked it.
      expect(hiddenResultsHtml).toContain(
        '<div class="result-exercise-prompt"><p>Choose yes.</p>',
      );
      expect(hiddenResultsHtml).not.toContain("2/2");
      // Headed by the course page's own figure — its worth, the earned
      // points held back — and a way back to the assignment.
      expect(hiddenResultsHtml).toContain("<dt>Score</dt><dd>—/2</dd>");
      expect(hiddenResultsHtml).toContain("<dt>Attempts</dt><dd>1</dd>");
      expect(hiddenResultsHtml).toContain("<dt>Last answer</dt>");
      expect(hiddenResultsHtml).toContain(
        `<a class="link-strip-item" href="/courses/${courseId}/assignments/${assignmentId}">`,
      );

      // The grader's card carries the same question, folded away: a queue is
      // many answers to the same few exercises.
      const reviewPage = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/submissions?review=all`,
        { headers: { Accept: "text/html", Cookie: instructor.cookieHeader } },
        env,
      );

      expect(reviewPage.status).toBe(200);
      expect(await reviewPage.text()).toContain(
        '<details class="submission-review-prompt"><summary>Prompt</summary><div class="result-exercise-prompt"><p>Choose yes.</p>',
      );

      const releasePath = `/courses/${courseId}/instructor/assignments/${assignmentId}/grade-visibility`;

      // A student cannot release grades.
      const studentRelease = await appRequest(
        createTestApp(),
        releasePath,
        jsonRequest({ release: true }, student),
        env,
      );

      expect(studentRelease.status).toBe(403);

      // The instructor releases grades with one action.
      const instructorRelease = await appRequest(
        createTestApp(),
        releasePath,
        jsonRequest({ release: true }, instructor),
        env,
      );

      expect(instructorRelease.status).toBe(200);

      // After release: the earned score links through to the results page,
      // which shows the graded attempt.
      const releasedCoursePage = await appRequest(
        createTestApp(),
        `/courses/${courseId}`,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );
      const releasedCourseHtml = await releasedCoursePage.text();

      expect(releasedCourseHtml).toContain(resultsPath);
      expect(releasedCourseHtml).toContain("2/2");

      const releasedResults = await appRequest(
        createTestApp(),
        resultsPath,
        { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
        env,
      );

      expect(releasedResults.status).toBe(200);

      const releasedResultsHtml = await releasedResults.text();

      expect(releasedResultsHtml).toContain("Attempt 1");
      expect(releasedResultsHtml).toContain("<strong>Say yes</strong>");
      expect(releasedResultsHtml).toContain("<dt>Score</dt><dd>2/2</dd>");
    });
  });

  test("scores can be released while the submitted work stays in", async () => {
    await withStorage(async ({ stores }, env) => {
      const instructor = await login(env, "withhold-teacher@example.test");
      const student = await login(env, "withhold-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(
        env,
        instructor,
        `# Lesson\n\n${question("q1", 2, "Say yes")}`,
      );

      await enrollStudent(env, instructor, student, courseId);

      // The default is to show the work with the grades.
      const defaultDraft = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        jsonRequest(
          { contentRevisionId: revisionId, title: "Defaulted" },
          instructor,
        ),
        env,
      );

      expect(defaultDraft.status).toBe(201);
      expect(
        ((await defaultDraft.json()) as AssignmentResponse).assignment,
      ).toMatchObject({ workVisibility: "with_grades", workVisibleAt: null });

      // A schedule with nothing to schedule is refused, as for grades.
      const unscheduled = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        jsonRequest(
          {
            contentRevisionId: revisionId,
            title: "Unscheduled",
            workVisibility: "scheduled",
          },
          instructor,
        ),
        env,
      );

      expect(unscheduled.status).toBe(400);
      expect(await unscheduled.text()).toContain(
        "invalid_assignment_work_visibility",
      );

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
        { timeLimitMinutes: 30, workVisibility: "never" },
      );
      const attemptId = await beginAttempt(
        env,
        student,
        courseId,
        assignmentId,
      );

      expect(
        (
          await submitAnswer(
            env,
            student,
            courseId,
            assignmentId,
            attemptId,
            ["yes"],
          )
        ).status,
      ).toBe(201);

      const submissionsPath = `/courses/${courseId}/assignments/${assignmentId}/attempts/${attemptId}/submissions`;
      const submissionsJson = async () => {
        const response = await appRequest(
          createTestApp(),
          submissionsPath,
          { headers: authHeaders(student) },
          env,
        );

        expect(response.status).toBe(200);

        return (
          (await response.json()) as {
            readonly submissions: readonly {
              readonly answerReview: unknown;
              readonly submission: { readonly answer: unknown };
            }[];
          }
        ).submissions;
      };

      // While the attempt is open the lesson restores the answer from here,
      // so the work is the student's whatever the setting says.
      expect((await submissionsJson())[0]?.submission.answer).not.toBeNull();

      // The attempt runs out, and the instructor releases the scores.
      await stores.assessment.expireOpenAttempts(
        assignmentId,
        student.actorId,
        "2999-01-01T00:00:00.000Z",
      );
      expect(
        (
          await appRequest(
            createTestApp(),
            `/courses/${courseId}/instructor/assignments/${assignmentId}/grade-visibility`,
            jsonRequest({ release: true }, instructor),
            env,
          )
        ).status,
      ).toBe(200);

      const resultsPath = `/courses/${courseId}/assignments/${assignmentId}/results`;
      const resultsHtml = async () => {
        const response = await appRequest(
          createTestApp(),
          resultsPath,
          { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
          env,
        );

        expect(response.status).toBe(200);

        return response.text();
      };
      const withheld = await resultsHtml();

      // The score and the exercise's name, and nothing that could be passed on.
      expect(withheld).toContain("<strong>Say yes</strong>");
      expect(withheld).toContain("2/2");
      expect(withheld).not.toContain("Choose yes.");
      // And no notice: under "never" withholding is how the assignment is
      // run, not something to explain or promise an end to.
      expect(withheld).not.toContain(
        "will be shown here once your instructor releases them",
      );
      expect(withheld).not.toContain('class="notice"');

      const [withheldEntry] = await submissionsJson();

      expect(withheldEntry?.submission.answer).toBeNull();
      expect(withheldEntry?.answerReview).toBeNull();

      // Work that is coming, at a set time, is said to be held back.
      const schedule = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/settings`,
        jsonRequest(
          {
            timeLimitMinutes: 30,
            title: "Homework",
            workVisibility: "scheduled",
            workVisibleAt: "2999-01-01T00:00:00.000Z",
          },
          instructor,
        ),
        env,
      );

      expect(schedule.status).toBe(200);

      const scheduled = await resultsHtml();

      expect(scheduled).toContain(
        "will be shown here once your instructor releases them",
      );
      expect(scheduled).not.toContain("Choose yes.");

      // Settings stay editable after publishing; opening the work shows it.
      const reopen = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/settings`,
        jsonRequest(
          {
            timeLimitMinutes: 30,
            title: "Homework",
            workVisibility: "immediate",
          },
          instructor,
        ),
        env,
      );

      expect(reopen.status).toBe(200);

      const shown = await resultsHtml();

      expect(shown).toContain(
        '<div class="result-exercise-prompt"><p>Choose yes.</p>',
      );
      expect(shown).not.toContain(
        "will be shown here once your instructor releases them",
      );
      expect((await submissionsJson())[0]?.submission.answer).not.toBeNull();
    });
  });

  test("a student's page reads a fixed number of statements, however much work", async () => {
    await withStorage(async ({ db, stores }, env) => {
      const instructor = await login(env, "count-teacher@example.test");
      const student = await login(env, "count-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(
        env,
        instructor,
        `# Lesson\n\n${question("q1", 2)}\n\n${question("q2", 3)}`,
      );

      await enrollStudent(env, instructor, student, courseId);

      // The same database, counting every statement the page runs.
      let statements = 0;
      const counting = new Proxy(db, {
        get(target, property) {
          const value: unknown = Reflect.get(target, property, target);

          if (property === "prepare") {
            return (...args: unknown[]) => {
              statements += 1;

              return (value as (...args: unknown[]) => unknown).apply(
                target,
                args,
              );
            };
          }

          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as D1Database;
      const countingEnv: Env = { CARNAP_ENV: "local", DB: counting };
      const studentPage = async () => {
        statements = 0;

        const response = await appRequest(
          createTestApp(),
          `/courses/${courseId}`,
          { headers: { Accept: "text/html", Cookie: student.cookieHeader } },
          countingEnv,
        );

        expect(response.status).toBe(200);

        return statements;
      };
      const ledger = () =>
        db
          .prepare(
            "SELECT assignment_id, user_id, score, status, calculated_at " +
              "FROM assignment_scores ORDER BY assignment_id, user_id",
          )
          .all();

      const first = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );
      const firstAttempt = await beginAttempt(env, student, courseId, first);

      await submitAnswer(env, student, courseId, first, firstAttempt, [
        "yes",
      ]);

      const baseline = await studentPage();
      const ledgerBefore = await ledger();

      // Two more submissions, and a second assignment with an attempt and a
      // submission of its own. The walk this replaced cost a statement per
      // attempt and three per submission.
      await submitAnswer(env, student, courseId, first, firstAttempt, ["no"]);
      await submitAnswer(
        env,
        student,
        courseId,
        first,
        firstAttempt,
        ["yes"],
        "q2",
      );

      const second = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );
      const attempt = await beginAttempt(env, student, courseId, second);

      await submitAnswer(env, student, courseId, second, attempt, ["yes"]);

      const ledgerAfterWork = await ledger();

      expect(ledgerAfterWork.results).toHaveLength(2);
      expect(ledgerAfterWork.results).not.toEqual(ledgerBefore.results);

      // The count is the property; the exact figure is pinned so a query
      // slipping back into a per-row loop shows up as a number, not a
      // feeling. The page as a whole is a little over a dozen statements —
      // session, user, course, membership, the assignment list, the
      // student's adjustments, and the eight reads of the scorecard.
      expect(await studentPage()).toBe(baseline);
      expect(baseline).toBeLessThanOrEqual(24);

      // And a page view is a read: the ledger is exactly as the submissions
      // left it.
      await expect(ledger()).resolves.toMatchObject({
        results: ledgerAfterWork.results,
      });

      // The instructor's course gradebook, same property.
      const gradebook = async () => {
        statements = 0;

        const response = await appRequest(
          createTestApp(),
          `/courses/${courseId}/instructor/gradebook`,
          { headers: { Cookie: instructor.cookieHeader } },
          countingEnv,
        );

        expect(response.status).toBe(200);

        return statements;
      };
      const gradebookBaseline = await gradebook();

      await submitAnswer(env, student, courseId, second, attempt, ["no"]);
      await submitAnswer(env, student, courseId, first, firstAttempt, [
        "yes",
      ]);

      expect(await gradebook()).toBe(gradebookBaseline);
      expect(await stores.scores.listAssignmentScores(first)).toHaveLength(1);

      // The gradebook reads the course a column at a time, so its count moves
      // with the assignments — three statements each — and not with the class.
      const newcomer = await login(env, "count-newcomer@example.test");

      await enrollStudent(env, instructor, newcomer, courseId);

      expect(await gradebook()).toBe(gradebookBaseline);

      await createPublishedAssignment(env, instructor, courseId, revisionId);

      expect(await gradebook()).toBe(gradebookBaseline + 3);
    });
  });

  test("a submission runs a fixed number of statements, however much work", async () => {
    await withStorage(async ({ db }, env) => {
      const instructor = await login(
        env,
        "submit-count-teacher@example.test",
      );
      const student = await login(env, "submit-count-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(
        env,
        instructor,
        `# Lesson\n\n${question("q1", 2)}\n\n${question("q2", 3)}`,
      );

      await enrollStudent(env, instructor, student, courseId);

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );
      const attemptId = await beginAttempt(
        env,
        student,
        courseId,
        assignmentId,
      );
      let statements = 0;
      const counting = new Proxy(db, {
        get(target, property) {
          const value: unknown = Reflect.get(target, property, target);

          if (property === "prepare") {
            return (...args: unknown[]) => {
              statements += 1;

              return (value as (...args: unknown[]) => unknown).apply(
                target,
                args,
              );
            };
          }

          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as D1Database;
      const countingEnv: Env = { CARNAP_ENV: "local", DB: counting };
      // As the exercise runtime sends it: with an idempotency key, which is
      // one more read than the bare request.
      const submit = async (exerciseId: string, choice: string) => {
        statements = 0;

        const response = await appRequest(
          createTestApp(),
          `/courses/${courseId}/assignments/${assignmentId}` +
            `/attempts/${attemptId}/submissions`,
          {
            ...jsonRequest(answer([choice], exerciseId), student),
            headers: {
              ...authHeaders(student),
              "Content-Type": "application/json",
              "Idempotency-Key": crypto.randomUUID(),
            },
          },
          countingEnv,
        );

        expect(response.status).toBe(201);

        return statements;
      };

      const first = await submit("q1", "yes");

      // The count is the property: a later submission, with more attempts
      // and submissions behind it, costs what the first did. The figure is
      // pinned because the database is the one thing that does not scale
      // out — every submission on the instance queues through it — so a
      // statement creeping in shows up here as a number. Today's two dozen
      // are: the actor (session, user, capabilities, staff membership), the
      // course membership, the assignment, the attempt expiry and read, the
      // idempotency lookup, the accommodation and override, the revision,
      // the two inserts (one batch), and the ledger refresh's eleven — its
      // excuses, late policy, override and accommodation again, attempts,
      // submissions, evaluations, the previous ledger row, the resource
      // links, and the upsert. The manifest is not re-read: the submit path
      // hands over the one it just parsed.
      expect(await submit("q2", "yes")).toBe(first);
      expect(await submit("q1", "no")).toBe(first);
      expect(first).toBeLessThanOrEqual(24);
    });
  });

  test("an instructor's change rewrites the ledger in a bounded number of statements", async () => {
    await withStorage(async ({ db, stores }, env) => {
      const instructor = await login(env, "bulk-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(env, instructor);
      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );
      const enrollAndSubmit = async (email: string) => {
        const student = await login(env, email);

        await enrollStudent(env, instructor, student, courseId);

        const attemptId = await beginAttempt(
          env,
          student,
          courseId,
          assignmentId,
        );

        expect(
          (
            await submitAnswer(
              env,
              student,
              courseId,
              assignmentId,
              attemptId,
              ["yes"],
            )
          ).status,
        ).toBe(201);
      };

      let statements = 0;
      const counting = new Proxy(db, {
        get(target, property) {
          const value: unknown = Reflect.get(target, property, target);

          if (property === "prepare") {
            return (...args: unknown[]) => {
              statements += 1;

              return (value as (...args: unknown[]) => unknown).apply(
                target,
                args,
              );
            };
          }

          return typeof value === "function" ? value.bind(target) : value;
        },
      }) as D1Database;
      const countingEnv: Env = { CARNAP_ENV: "local", DB: counting };
      const setLatePolicy = async (percentPenalty: number) => {
        statements = 0;

        const response = await appRequest(
          createTestApp(),
          `/courses/${courseId}/instructor/assignments/${assignmentId}/late-policy`,
          jsonRequest(
            {
              graceMinutes: 0,
              kind: "percent_once_after_due",
              maxPercentPenalty: 50,
              percentPenalty,
            },
            instructor,
          ),
          countingEnv,
        );

        expect(response.status).toBe(200);

        return statements;
      };

      await enrollAndSubmit("bulk-student-1@example.test");
      await enrollAndSubmit("bulk-student-2@example.test");

      const baseline = await setLatePolicy(10);

      // Three more students with ledger rows. The refresh this replaced cost
      // three statements per student; now the class's rows are read once and
      // written a dozen to a statement, so five students cost what two did.
      await enrollAndSubmit("bulk-student-3@example.test");
      await enrollAndSubmit("bulk-student-4@example.test");
      await enrollAndSubmit("bulk-student-5@example.test");

      expect(await setLatePolicy(20)).toBe(baseline);
      expect(baseline).toBeLessThanOrEqual(24);
      await expect(
        stores.scores.listAssignmentScores(assignmentId),
      ).resolves.toHaveLength(5);
    });
  });

  test("the points projected out of an artifact are the points its parse reads", async () => {
    await withStorage(async ({ stores }, env) => {
      const instructor = await login(env, "points-teacher@example.test");

      await createCourse(env, instructor);

      const revisionIds = [
        await createRevision(env, instructor),
        await createRevision(
          env,
          instructor,
          `# Titled\n\n${question("q1", 1.5, "A comma, in the title")}`,
        ),
        await createRevision(
          env,
          instructor,
          `:::::random{id="pool" points="3" title="A pool"}\n${question("q1", 1).replace(' points="1"', "")}\n:::::`,
        ),
        await createRevision(env, instructor, SHOWCASE_DEMO_SOURCE),
      ];
      const projected = parseManifestPoints(
        await stores.content.listManifestPoints(revisionIds),
      );

      for (const revisionId of revisionIds) {
        const revision = await stores.content.getRevision(revisionId);

        if (revision === null) {
          throw new Error("Expected the revision to exist.");
        }

        const parsed =
          contentArtifactFromRevision(revision).manifest.map(manifestEntry);

        expect(parsed.length).toBeGreaterThan(0);
        expect(projected.get(revisionId)).toEqual(parsed);
      }
    });
  });

  test("an accommodation rewrites the ledger, like any other change to a score", async () => {
    await withStorage(async ({ stores }, env) => {
      const instructor = await login(env, "extend-teacher@example.test");
      const student = await login(env, "extend-student@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(env, instructor);

      await enrollStudent(env, instructor, student, courseId);

      // Due an hour ago, with a flat late penalty: the submission below
      // lands late and scores half.
      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
        { dueAt: new Date(Date.now() - 3_600_000).toISOString() },
      );
      const policyResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/late-policy`,
        jsonRequest(
          {
            graceMinutes: 0,
            kind: "percent_once_after_due",
            maxPercentPenalty: 50,
            percentPenalty: 50,
          },
          instructor,
        ),
        env,
      );

      expect(policyResponse.status).toBe(200);

      const attemptId = await beginAttempt(
        env,
        student,
        courseId,
        assignmentId,
      );

      expect(
        (
          await submitAnswer(
            env,
            student,
            courseId,
            assignmentId,
            attemptId,
            ["yes"],
          )
        ).status,
      ).toBe(201);
      await expect(
        stores.scores.getAssignmentScore(assignmentId, student.actorId),
      ).resolves.toMatchObject({ maxScore: 2, score: 1 });

      // A day's extension puts the submission back inside the due date. The
      // ledger row is recomputed by the accommodation itself — the LMS is
      // owed the corrected score now, not when someone next opens a page.
      const accommodationResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/accommodations`,
        jsonRequest(
          { dueAtExtensionMinutes: 24 * 60, userId: student.actorId },
          instructor,
        ),
        env,
      );

      expect(accommodationResponse.status).toBe(200);
      await expect(
        stores.scores.getAssignmentScore(assignmentId, student.actorId),
      ).resolves.toMatchObject({ maxScore: 2, score: 2 });

      // Clearing it takes the extension away again, and the ledger with it.
      const clearResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/accommodations/clear`,
        jsonRequest({ userId: student.actorId }, instructor),
        env,
      );

      expect(clearResponse.status).toBe(200);
      await expect(
        stores.scores.getAssignmentScore(assignmentId, student.actorId),
      ).resolves.toMatchObject({ maxScore: 2, score: 1 });
    });
  });

  test("points round to the hundredth the way their decimal spelling reads", () => {
    expect(roundPoints(0.1 + 0.2)).toBe(0.3);
    expect(roundPoints(2.3000000000000003)).toBe(2.3);
    // 1.005 is stored as 1.00499999999999989…, and 1.005 * 100 as
    // 100.49999999999999; a bare Math.round would give 1.
    expect(roundPoints(1.005)).toBe(1.01);
    expect(roundPoints(0.004)).toBe(0);
    expect(roundPoints(1000)).toBe(1000);
  });

  test("a fractional score is kept to the hundredth on every page, export and ledger row", async () => {
    await withStorage(async ({ stores }, env) => {
      const instructor = await login(env, "round-teacher@example.test");
      const student = await login(env, "round-student@example.test");
      const courseId = await createCourse(env, instructor);
      // In binary floating point 0.1 + 0.2 is 0.30000000000000004, and 30%
      // off 0.1 and 0.2 is 0.06999999999999999 and 0.13999999999999999.
      const revisionId = await createRevision(
        env,
        instructor,
        `# Lesson\n\n${question("q1", 0.1)}\n\n${question("q2", 0.2)}`,
      );

      await enrollStudent(env, instructor, student, courseId);

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
        { dueAt: new Date(Date.now() - 3_600_000).toISOString() },
      );
      const gradingBase = `/courses/${courseId}/instructor/assignments/${assignmentId}`;
      const asInstructor = { headers: { Cookie: instructor.cookieHeader } };

      expect(
        (
          await appRequest(
            createTestApp(),
            `${gradingBase}/late-policy`,
            jsonRequest(
              {
                graceMinutes: 0,
                kind: "percent_once_after_due",
                maxPercentPenalty: 30,
                percentPenalty: 30,
              },
              instructor,
            ),
            env,
          )
        ).status,
      ).toBe(200);

      const attemptId = await beginAttempt(
        env,
        student,
        courseId,
        assignmentId,
      );
      const first = await submitAnswer(
        env,
        student,
        courseId,
        assignmentId,
        attemptId,
        ["yes"],
        "q1",
      );

      expect(first.status).toBe(201);
      expect(
        (
          await submitAnswer(
            env,
            student,
            courseId,
            assignmentId,
            attemptId,
            ["yes"],
            "q2",
          )
        ).status,
      ).toBe(201);

      const read = async () => ({
        assignmentCsv: await (
          await appRequest(
            createTestApp(),
            `${gradingBase}/grades.csv`,
            asInstructor,
            env,
          )
        ).text(),
        courseCsv: await (
          await appRequest(
            createTestApp(),
            `/courses/${courseId}/instructor/grades.csv`,
            asInstructor,
            env,
          )
        ).text(),
        gradebook: (await (
          await appRequest(
            createTestApp(),
            `${gradingBase}/gradebook`,
            asInstructor,
            env,
          )
        ).json()) as FullGradebookResponse,
        ledger: await stores.scores.getAssignmentScore(
          assignmentId,
          student.actorId,
        ),
      });
      const late = await read();

      expect(late.gradebook.rows[0]?.score).toMatchObject({
        maxScore: 0.3,
        score: 0.21,
      });
      expect(late.gradebook.rows[0]?.exerciseScores).toEqual([0.07, 0.14]);
      expect(late.ledger).toMatchObject({ maxScore: 0.3, score: 0.21 });
      expect(late.assignmentCsv).toContain(",0.07,0.14,0.21\n");
      expect(late.courseCsv.split("\n")[0]).toEndWith(",Homework /0.3,total");
      expect(late.courseCsv).toContain(",0.21,0.21\n");

      // A hand grade finer than the form's step is kept to the hundredth too,
      // before the penalty: 0.123 is recorded as 0.12, and 30% off is 0.084.
      const submissionId = (
        (await first.json()) as {
          readonly submission: { readonly id: string };
        }
      ).submission.id;

      expect(
        (
          await appRequest(
            createTestApp(),
            `${gradingBase}/submissions/${submissionId}/evaluations`,
            jsonRequest({ score: 0.123 }, instructor),
            env,
          )
        ).status,
      ).toBe(201);

      const graded = await read();

      expect(graded.gradebook.rows[0]?.exerciseScores).toEqual([0.08, 0.14]);
      expect(graded.ledger).toMatchObject({ maxScore: 0.3, score: 0.22 });
      expect(graded.courseCsv).toContain(",0.22,0.22\n");
    });
  });

  test("a signed-out JSON caller is told 401, not sent to the login page", async () => {
    // The login redirect is for a browser. The three gradebook routes that
    // also answer JSON used to send every signed-out caller there, where
    // every sibling route answers a JSON caller with the 401 envelope.
    await withStorage(async (_storage, env) => {
      const instructor = await login(env, "json-teacher@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(env, instructor);
      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );

      for (const path of [
        `/courses/${courseId}/instructor/gradebook`,
        `/courses/${courseId}/instructor/assignments/${assignmentId}/gradebook`,
        `/courses/${courseId}/assignments/${assignmentId}/score`,
      ]) {
        const asJson = await appRequest(
          createTestApp(),
          path,
          { headers: { Accept: "application/json" } },
          env,
        );
        const asHtml = await appRequest(
          createTestApp(),
          path,
          { headers: { Accept: "text/html" } },
          env,
        );

        expect(asJson.status).toBe(401);
        expect(asHtml.status).toBe(302);
        expect(asHtml.headers.get("Location")).toContain("/login");
      }
    });
  });

  test("the course gradebook hands its columns what they sort by", async () => {
    await withStorage(async (storage, env) => {
      const instructor = await login(env, "sort-teacher@example.test");
      const first = await login(env, "a-scored@example.test");
      const second = await login(env, "b-zero@example.test");
      const third = await login(env, "c-untouched@example.test");
      const courseId = await createCourse(env, instructor);
      const revisionId = await createRevision(env, instructor);

      await enrollStudent(env, instructor, first, courseId);
      await enrollStudent(env, instructor, second, courseId);
      await enrollStudent(env, instructor, third, courseId);
      await storage.stores.users.updateProfile(
        first.actorId,
        { locale: null, name: "Ada Scored", singleKeyShortcuts: true },
        timestampNow(),
      );

      const assignmentId = await createPublishedAssignment(
        env,
        instructor,
        courseId,
        revisionId,
      );

      for (const [student, answer] of [
        [first, "yes"],
        [second, "no"],
      ] as const) {
        const attemptId = await beginAttempt(
          env,
          student,
          courseId,
          assignmentId,
        );

        expect(
          (
            await submitAnswer(
              env,
              student,
              courseId,
              assignmentId,
              attemptId,
              [answer],
            )
          ).status,
        ).toBe(201);
      }

      const page = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/gradebook`,
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );

      expect(page.status).toBe(200);

      const html = await page.text();

      // Every assignment is a column a reader can order by — "who has not done
      // problem set 3" is the question this table exists to answer.
      expect(html.match(/<th[^>]* data-sort="" scope="col">/g)?.length).toBe(
        3,
      );
      expect(html).toContain('<th data-sort="" scope="col">Student</th>');
      // The name and the total stay put while the assignments scroll.
      expect(html).toContain('<table class="sticky-lead">');
      // Figures are set right, heading and cells alike, so they line up, and
      // what a column is out of is said once, under its heading.
      expect(html).toContain(
        '<th class="numeric" data-sort="" scope="col">Homework<span class="column-detail">out of 2</span></th>',
      );
      expect(html).toContain(
        '<th class="numeric" data-sort="" scope="col">Total<span class="column-detail">out of 2</span></th>',
      );
      // A named student is sorted by name, with the email quietly under it.
      expect(html).toContain(
        '<td data-sort-value="Ada Scored">Ada Scored<br/><span class="small">a-scored@example.test</span></td>',
      );
      // A student with no name is listed, and sorted, by email: no blank cell.
      expect(html).toContain(
        '<td data-sort-value="c-untouched@example.test">c-untouched@example.test</td>',
      );

      // The charts above them count the same three students: one who earned
      // everything, one who earned nothing, and one who sent nothing in.
      const shapes =
        /<tr class="score-shapes".*?<\/tr>/.exec(html)?.[0] ?? "";

      expect(shapes).toContain("3 students");
      expect(
        [...shapes.matchAll(/<title>(.*?)<\/title>/g)].map(
          ([, words]) => words,
        ),
      ).toEqual([
        "2 students have 0–9% of the course total",
        "1 student has 90% or more of the course total",
        "1 student has submitted nothing for Homework",
        "1 student scored 0–9% on Homework",
        "1 student scored 90% or more on Homework",
      ]);

      const work = (userId: string) =>
        `/courses/${courseId}/instructor/assignments/${assignmentId}/submissions?review=active&amp;student=${userId}`;

      // Scores sort on the fraction earned, not the printed points, and open
      // the student's work — a zero included, since it was earned.
      expect(html).toContain(
        `<td class="numeric" data-sort-value="1"><a class="score-link" href="${work(first.actorId)}">2</a></td>`,
      );
      expect(html).toContain(
        `<td class="numeric" data-sort-value="0"><a class="score-link" href="${work(second.actorId)}">0</a></td>`,
      );
      // Work nobody started is not a zero: it carries no sort value at all,
      // which is what puts it after every real score and, reversed, on top.
      // It links nowhere, there being nothing to open, and says what it is.
      expect(html).toContain(
        '<td class="numeric" data-sort-value=""><span aria-hidden="true">—</span><span class="visually-hidden">Not started</span></td>',
      );
      // The mark is explained under the table; the one not on it is not.
      expect(html).toContain('class="small score-legend"');
      expect(html).not.toContain("Started, nothing submitted");

      const assignmentPage = await appRequest(
        createTestApp(),
        `/courses/${courseId}/instructor/assignments/${assignmentId}/gradebook`,
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
          },
        },
        env,
      );
      const assignmentHtml = await assignmentPage.text();

      expect(assignmentPage.status).toBe(200);
      // One column per exercise, by id where it has no title, out of its own
      // points; each score opens the work on that exercise alone.
      expect(assignmentHtml).toContain(
        '<th class="numeric" data-sort="" scope="col">q1<span class="column-detail">out of 2</span></th>',
      );
      expect(assignmentHtml).toContain(
        `<a class="score-link" href="/courses/${courseId}/instructor/assignments/${assignmentId}/submissions?review=active&amp;exercise=q1&amp;student=${first.actorId}">2</a>`,
      );
      // An exercise with nothing graded is a dash, not a blank, and the legend
      // gives the dash that broader reading, which a not-started row shares.
      expect(assignmentHtml).toContain(
        '<td class="numeric" data-sort-value=""><span aria-hidden="true">—</span><span class="visually-hidden">Nothing graded</span></td>',
      );
      expect(assignmentHtml).toContain(
        '<span class="score-legend-mark">—</span> Nothing graded',
      );
      expect(assignmentHtml).not.toContain(
        '<span class="score-legend-mark">—</span> Not started',
      );
    });
  });
});
