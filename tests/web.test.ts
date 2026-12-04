import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { LOGIN_TTL_SECONDS } from "../src/worker/application/auth";
import { LOGIN_RATE_LIMIT_PER_EMAIL } from "../src/worker/application/login-rate-limit";
import { LTI_LINK_TTL_SECONDS } from "../src/worker/application/lti";
import type { Env } from "../src/worker/env";
import { i18nFor } from "../src/worker/i18n";
import { ResendLoginEmailSender } from "../src/worker/infrastructure/email/resend";
import {
  CHROME_STYLE_SHEET,
  CONTENT_STYLE_SHEET,
} from "../src/worker/web/style-assets";
import {
  grantTestContentAuthor,
  grantTestCourseCreator,
} from "./helpers/admin";
import { appRequest, createTestApp } from "./helpers/app";
import { capturingEmail, EMAIL_ENV } from "./helpers/email";
import {
  cookieHeader,
  jsonRequest,
  type LoginResult,
  withStorage,
} from "./helpers/http";

setDefaultTimeout(30_000);

interface MeResponse {
  readonly actor: { readonly id: string };
}

interface ContentItemResponse {
  readonly item: { readonly id: string };
}

interface ContentRevisionResponse {
  readonly revision: { readonly id: string };
}

interface CourseResponse {
  readonly course: { readonly id: string };
}

interface AssignmentResponse {
  readonly assignment: { readonly id: string };
}

/** The course list's actions column heading, present only where a row has one. */
const ACTIONS_HEADING =
  '<th class="course-actions-column" scope="col">Actions</th>';

function htmlHeaders(cookieHeader?: string): HeadersInit {
  return {
    Accept: "text/html",
    ...(cookieHeader === undefined ? {} : { Cookie: cookieHeader }),
  };
}

function formRequest(
  body: Record<string, string>,
  cookieHeader?: string,
): RequestInit {
  return {
    body: new URLSearchParams(body),
    headers: {
      ...htmlHeaders(cookieHeader),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  };
}

/** A fresh login link's token, as a local instance discloses it. */
async function startedLoginToken(env: Env, email: string): Promise<string> {
  const started = await appRequest(
    createTestApp(),
    "/auth/login/start",
    jsonRequest({ email }),
    env,
  );
  const body = (await started.json()) as {
    readonly login: { readonly loginToken: string };
  };

  return body.login.loginToken;
}

function csrfTokenFromCookies(cookies: string): string {
  const token = cookies
    .split(";")
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith("carnap_csrf="))
    ?.split("=")[1];

  if (token === undefined) {
    throw new Error("Missing CSRF cookie.");
  }

  return token;
}

function expectLocation(response: Response): string {
  const location = response.headers.get("Location");

  if (location === null) {
    throw new Error("Missing redirect Location header.");
  }

  return location;
}

function extractLoginPath(html: string): string {
  const match = html.match(/href="(http:\/\/[^"]+\/login\/confirm[^"]+)"/);

  if (match?.[1] === undefined) {
    throw new Error("Missing local login link.");
  }

  const url = new URL(match[1]);

  return `${url.pathname}${url.search}`;
}

/**
 * Open a login link's page, which only asks, then press its button, which
 * signs in: the POST carries the token and destination the page holds.
 */
async function followLoginLink(env: Env, path: string): Promise<Response> {
  const page = await appRequest(
    createTestApp(),
    path,
    { headers: htmlHeaders() },
    env,
  );

  expect(page.status).toBe(200);

  const params = new URL(path, "http://x").searchParams;

  return appRequest(
    createTestApp(),
    "/login/confirm",
    formRequest({
      next: params.get("next") ?? "",
      token: params.get("token") ?? "",
    }),
    env,
  );
}

async function webLogin(env: Env, email: string): Promise<LoginResult> {
  const start = await appRequest(
    createTestApp(),
    "/login",
    formRequest({ email }),
    env,
  );
  const confirmPath = extractLoginPath(await start.text());
  const confirm = await followLoginLink(env, confirmPath);
  const cookies = cookieHeader(confirm);
  const me = await appRequest(
    createTestApp(),
    "/auth/me",
    { headers: { Cookie: cookies } },
    env,
  );
  const meBody = (await me.json()) as MeResponse;

  expect(start.status).toBe(200);
  expect(confirm.status).toBe(303);
  expect(me.status).toBe(200);
  expect(expectLocation(confirm)).toBe("/courses");

  return {
    actorId: meBody.actor.id,
    cookieHeader: cookies,
    csrfToken: csrfTokenFromCookies(cookies),
  };
}

describe("native web workflow", () => {
  test("an instructor creates a course and a student enrolls", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await webLogin(env, "instructor@example.test");
      const student = await webLogin(env, "student@example.test");

      await grantTestCourseCreator(env, instructor.actorId);

      const createCourse = await appRequest(
        createTestApp(),
        "/courses",
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            timezone: "America/New_York",
            title: "Intro Logic",
          },
          instructor.cookieHeader,
        ),
        env,
      );
      const coursePath = expectLocation(createCourse).split("?")[0] ?? "";
      const courseId = coursePath.split("/").at(-1) ?? "";
      const coursePage = await appRequest(
        createTestApp(),
        coursePath,
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );
      const contentResponse = await appRequest(
        createTestApp(),
        "/content",
        jsonRequest({ title: "Inline homework source" }, instructor),
        env,
      );
      const content = (await contentResponse.json()) as ContentItemResponse;
      const revisionResponse = await appRequest(
        createTestApp(),
        `/content/${content.item.id}/revisions`,
        jsonRequest(
          {
            sourceText:
              '# Work\n\n::::multiple-choice{#q1 points="1"}\nQ?\n\n- [x] A | A\n- [ ] B | B\n::::',
          },
          instructor,
        ),
        env,
      );
      const revision =
        (await revisionResponse.json()) as ContentRevisionResponse;
      const assignmentResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        jsonRequest(
          {
            contentRevisionId: revision.revision.id,
            title: "Inline homework",
          },
          instructor,
        ),
        env,
      );
      const assignment =
        (await assignmentResponse.json()) as AssignmentResponse;
      const publishResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments/${assignment.assignment.id}` +
          "/publish",
        jsonRequest({}, instructor),
        env,
      );
      // A second row that is exceptional twice over: an unpublished draft,
      // and one kept off the students' list.
      const draftResponse = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        jsonRequest(
          {
            contentRevisionId: revision.revision.id,
            listed: false,
            title: "Draft homework",
          },
          instructor,
        ),
        env,
      );
      const instructorCoursePage = await appRequest(
        createTestApp(),
        coursePath,
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );
      const linkResponse = await appRequest(
        createTestApp(),
        `${coursePath}/enrollment-links`,
        formRequest(
          { csrfToken: instructor.csrfToken },
          instructor.cookieHeader,
        ),
        env,
      );
      const linkLocation = expectLocation(linkResponse);
      const enrollToken = new URL(
        linkLocation,
        "http://localhost",
      ).searchParams.get("enrollToken");

      expect(createCourse.status).toBe(303);
      expect(coursePage.status).toBe(200);
      expect(await coursePage.text()).toContain("Intro Logic");
      expect(contentResponse.status).toBe(201);
      expect(revisionResponse.status).toBe(201);
      expect(assignmentResponse.status).toBe(201);
      expect(publishResponse.status).toBe(200);
      expect(draftResponse.status).toBe(201);
      expect(instructorCoursePage.status).toBe(200);
      expect(linkResponse.status).toBe(303);
      expect(enrollToken).toStartWith("aenr_");

      const enrollmentPage = await appRequest(
        createTestApp(),
        `/enrollments/${enrollToken}`,
        { headers: htmlHeaders(student.cookieHeader) },
        env,
      );
      const accepted = await appRequest(
        createTestApp(),
        `/enrollments/${enrollToken}`,
        formRequest({ csrfToken: student.csrfToken }, student.cookieHeader),
        env,
      );
      const studentCoursePage = await appRequest(
        createTestApp(),
        expectLocation(accepted).split("?")[0] ?? "",
        { headers: htmlHeaders(student.cookieHeader) },
        env,
      );

      const instructorCourseHtml = await instructorCoursePage.text();
      const studentCourseHtml = await studentCoursePage.text();

      expect(instructorCourseHtml).toContain("Assignment management");
      expect(instructorCourseHtml).toContain("Inline homework");
      expect(instructorCourseHtml).toContain(
        '<span class="bar-field-label">New assignment title</span>',
      );
      // The course's scores and one assignment's scores are two destinations
      // sitting on the same page, so they carry two names: the strip's
      // "Gradebook" goes to the course gradebook, the row in the table goes
      // to that assignment's "Grades".
      expect(instructorCourseHtml).toContain(
        `<a class="link-strip-item" ` +
          `href="/courses/${courseId}/instructor/gradebook">` +
          `<span class="link-strip-label">Gradebook`,
      );
      expect(instructorCourseHtml).toContain(
        `<a href="/courses/${courseId}/instructor/assignments/` +
          `${assignment.assignment.id}/gradebook">Grades</a>`,
      );
      expect(instructorCourseHtml).not.toContain("Manage assignments");
      // The column is the assignment's type, which every row has, as plain
      // text; a badge appears only on a row that is out of the ordinary.
      expect(instructorCourseHtml).toContain(
        '<th data-sort="" scope="col">Type</th>',
      );
      expect(instructorCourseHtml).not.toContain(
        '<th data-sort="" scope="col">Status</th>',
      );
      expect(instructorCourseHtml).toContain(
        '<td data-sort-value="0">Graded</td>',
      );
      expect(instructorCourseHtml).toContain(
        '<td data-sort-value="11">Graded <span class="status-badge ' +
          'status-badge-warn">Draft</span> <span class="status-badge ' +
          'status-badge-warn">Hidden</span></td>',
      );
      // The enrollment bar's expiry is a bar field, named by the label shown
      // over it — and the same shape as the labelled fields elsewhere: no
      // `step`, and a hidden sibling holding the instant.
      expect(instructorCourseHtml).toContain(
        '<label class="bar-field"><span class="bar-field-label">' +
          "Expires at, optional</span><input " +
          'data-timestamp-local="expiresAt" type="datetime-local"/>',
      );
      expect(instructorCourseHtml).toContain(
        '<input data-timestamp-hidden="expiresAt" name="expiresAt" ' +
          'type="hidden" value=""/>',
      );
      expect(enrollmentPage.status).toBe(200);
      expect(await enrollmentPage.text()).toContain("Join course");
      expect(accepted.status).toBe(303);
      expect(studentCourseHtml).toContain("Intro Logic");
      expect(studentCourseHtml).toContain("Assignments");
      expect(studentCourseHtml).toContain("Inline homework");
      expect(studentCourseHtml).toContain('<th scope="col">Type</th>');
      expect(studentCourseHtml).toContain(">Graded<");
      // An open assignment is the ordinary case and says nothing about it.
      expect(studentCourseHtml).not.toContain("Availability");
      expect(studentCourseHtml).not.toContain("status-badge");
      // The description's card is the staff side's: a student's page opens
      // with the text itself, where there is any.
      expect(instructorCourseHtml).toContain("<h2>Course description</h2>");
      expect(studentCourseHtml).not.toContain("Course description");
      expect(studentCourseHtml).not.toContain("Assignment management");
      expect(studentCourseHtml).not.toContain(
        '<span class="bar-field-label">New assignment title</span>',
      );
      expect(studentCourseHtml).not.toContain("View student assignments");
    });
  });

  test("archiving a course changes the status its page shows", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await webLogin(env, "instructor@example.test");

      await grantTestCourseCreator(env, instructor.actorId);

      const createCourse = await appRequest(
        createTestApp(),
        "/courses",
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            timezone: "America/New_York",
            title: "Modal Logic",
          },
          instructor.cookieHeader,
        ),
        env,
      );
      const coursePath = expectLocation(createCourse).split("?")[0] ?? "";
      const readCoursePage = async (): Promise<string> => {
        const page = await appRequest(
          createTestApp(),
          coursePath,
          { headers: htmlHeaders(instructor.cookieHeader) },
          env,
        );

        expect(page.status).toBe(200);

        return await page.text();
      };
      const post = async (action: string): Promise<Response> =>
        await appRequest(
          createTestApp(),
          `${coursePath}/${action}`,
          formRequest(
            { csrfToken: instructor.csrfToken },
            instructor.cookieHeader,
          ),
          env,
        );

      const readCourseList = async (): Promise<string> => {
        const page = await appRequest(
          createTestApp(),
          "/courses",
          { headers: htmlHeaders(instructor.cookieHeader) },
          env,
        );

        expect(page.status).toBe(200);

        return await page.text();
      };

      const beforeHtml = await readCoursePage();
      const beforeListHtml = await readCourseList();
      const archive = await post("archive");
      const archivedHtml = await readCoursePage();
      const archivedListHtml = await readCourseList();
      const unarchive = await post("unarchive");
      const unarchivedHtml = await readCoursePage();

      expect(archive.status).toBe(303);
      expect(unarchive.status).toBe(303);
      // Both controls are on the list — archive on the row, unarchive in the
      // drawer — so both return there, with a notice.
      expect(expectLocation(archive)).toBe("/courses?archived=1");
      expect(expectLocation(unarchive)).toBe("/courses?unarchived=1");

      // The status is the course's, named as such, and named once it says
      // something: an active course is the ordinary case. Neither the
      // reader's own membership status nor their role is shown: only an
      // active member reaches the page, and the page itself says which side
      // they are on.
      expect(beforeHtml).not.toContain("This course is archived.");
      expect(beforeHtml).toContain("0 students, 1 staff.");
      expect(archivedHtml).toContain("This course is archived.");
      expect(unarchivedHtml).not.toContain("This course is archived.");
      expect(archivedHtml).not.toContain("Your status");
      expect(beforeHtml).not.toContain("Your role");

      // The list has no status column to be misread that way: an active
      // membership goes unsaid, and only an exception is badged beside the
      // role. Nor a timezone column, which told nobody which course was
      // which — nor, for a reader who holds the same role in every course, a
      // Role column saying it on each row; the title, when the course was
      // made, and its actions. The archived drawer only exists once something
      // is in it — with the count on the summary, so a closed drawer still says
      // where the course went.
      expect(beforeListHtml).toContain(
        '<th data-sort="" scope="col">Course</th><th class="course-created-column" data-sort="" scope="col">Created</th><th class="course-actions-column" scope="col">Actions</th></tr>',
      );
      expect(beforeListHtml).not.toContain("America/New_York</td>");
      expect(beforeListHtml).not.toContain('<span class="status-badge');
      // The element, not the class: the page's inlined stylesheet names the
      // class whether or not anything wears it.
      expect(beforeListHtml).not.toContain(
        '<details class="sheet archived-sheet">',
      );
      expect(archivedListHtml).toContain(
        '<summary class="sheet-header"><h2>Archived courses (1)</h2></summary>',
      );
      expect(archivedListHtml).toContain("Modal Logic");
      // Staff can act on their own archived course, so the column is there.
      expect(archivedListHtml).toContain(ACTIONS_HEADING);
      expect(archivedListHtml).toContain(
        'aria-label="Unarchive Modal Logic"',
      );
    });
  });

  test("the members roster ships what its columns sort by", async () => {
    await withStorage(async (storage, env) => {
      const instructor = await webLogin(env, "instructor@example.test");
      // Two students and a promotion, so every column below has more than one
      // value in it.
      const zoe = await webLogin(env, "zoe@example.test");
      const aaron = await webLogin(env, "aaron@example.test");

      await grantTestCourseCreator(env, instructor.actorId);

      const createCourse = await appRequest(
        createTestApp(),
        "/courses",
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            timezone: "UTC",
            title: "Set Theory",
          },
          instructor.cookieHeader,
        ),
        env,
      );
      const coursePath = expectLocation(createCourse).split("?")[0] ?? "";
      const linkResponse = await appRequest(
        createTestApp(),
        `${coursePath}/enrollment-links`,
        formRequest(
          { csrfToken: instructor.csrfToken },
          instructor.cookieHeader,
        ),
        env,
      );
      const enrollToken = new URL(
        expectLocation(linkResponse),
        "http://localhost",
      ).searchParams.get("enrollToken");

      for (const student of [zoe, aaron]) {
        const accepted = await appRequest(
          createTestApp(),
          `/enrollments/${enrollToken}`,
          formRequest({ csrfToken: student.csrfToken }, student.cookieHeader),
          env,
        );

        expect(accepted.status).toBe(303);
      }

      const promoted = await appRequest(
        createTestApp(),
        `${coursePath}/staff`,
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            email: "zoe@example.test",
            role: "teacher_assistant",
          },
          instructor.cookieHeader,
        ),
        env,
      );

      expect(promoted.status).toBe(303);

      // And one exception, so the roster has a status worth saying.
      const courseId = coursePath.split("/").at(-1) ?? "";
      const aaronMembership = (
        await storage.stores.courses.listMembershipsForCourse(courseId)
      ).find((membership) => membership.userId === aaron.actorId);
      const suspended = await appRequest(
        createTestApp(),
        `${coursePath}/memberships/${aaronMembership?.id}`,
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            role: "student",
            status: "suspended",
          },
          instructor.cookieHeader,
        ),
        env,
      );

      expect(suspended.status).toBe(303);

      const page = await appRequest(
        createTestApp(),
        coursePath,
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );

      expect(page.status).toBe(200);

      // Read the roster's own table: the navbar prints the signed-in
      // instructor's email above everything else.
      const html = await page.text();
      const start = html.indexOf("<h2>Members</h2>");
      const roster = html.slice(start, html.indexOf("</table>", start));

      expect(start).toBeGreaterThan(-1);

      // Two of the three headings are sortable; the actions column has
      // nothing in it to sort by. The browser turns these into buttons — a
      // reader with no script sees no control, because there is none.
      expect(roster.match(/<th data-sort="" scope="col">/g)?.length).toBe(2);
      expect(roster).toContain('<th scope="col">Actions</th>');
      expect(roster).not.toContain("aria-sort");

      // What the columns sort by travels with the cells. The user column
      // carries the one name a reader looks a member up under, since the cell
      // itself holds two lines.
      expect(roster).toContain(
        '<td class="member-user" data-sort-value="zoe@example.test">',
      );
      // Roles carry their rank, not their words: sorting the labels would
      // order the roster differently in every language. The status's rank
      // rides underneath, and active is first among them, so an active member
      // sorts at the head of their role and carries no badge.
      // The instructor who made the course is its owner, and the role says
      // so in a word, ranked with the instructors.
      expect(roster).toContain('<td data-sort-value="20">Owner</td>');
      expect(roster).toContain(
        '<td data-sort-value="10">Teaching assistant</td>',
      );
      // There is no status column. The one member who is not active says so
      // beside their role, and sorts after the active members of that role.
      expect(roster).not.toContain('scope="col">Status</th>');
      expect(roster).toContain(
        '<td data-sort-value="1">Student <span class="status-badge ' +
          'status-badge-danger">Suspended</span></td>',
      );
      expect(roster.match(/<span class="status-badge/g)?.length).toBe(1);
    });
  });

  test("the course create bar takes its timezone from the browser", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await webLogin(env, "instructor@example.test");

      await grantTestCourseCreator(env, instructor.actorId);

      const coursesIndex = await appRequest(
        createTestApp(),
        "/courses",
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );
      const listHtml = await coursesIndex.text();

      // The hidden field the layout's script fills, and no picker beside it.
      expect(listHtml).toContain(
        '<input data-timezone-local="" name="timezone" type="hidden" value=""/>',
      );
      expect(listHtml).not.toContain('aria-label="Timezone"');

      // A reader with no script posts the field empty, so empty must create the
      // course under the server's default rather than fail validation on "".
      const created = await appRequest(
        createTestApp(),
        "/courses",
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            timezone: "",
            title: "No Script",
          },
          instructor.cookieHeader,
        ),
        env,
      );

      expect(created.status).toBe(303);

      // The row's Edit dialog shows the zone the course was given.
      const listed = await appRequest(
        createTestApp(),
        "/courses",
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );

      expect(await listed.text()).toContain(
        '<option selected="" value="UTC">UTC</option>',
      );
    });
  });

  test("a student keeps an archived course, read-only", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await webLogin(env, "instructor@example.test");
      const student = await webLogin(env, "student@example.test");

      await grantTestCourseCreator(env, instructor.actorId);

      const createCourse = await appRequest(
        createTestApp(),
        "/courses",
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            timezone: "UTC",
            title: "Set Theory",
          },
          instructor.cookieHeader,
        ),
        env,
      );
      const coursePath = expectLocation(createCourse).split("?")[0] ?? "";
      const linkResponse = await appRequest(
        createTestApp(),
        `${coursePath}/enrollment-links`,
        formRequest(
          { csrfToken: instructor.csrfToken },
          instructor.cookieHeader,
        ),
        env,
      );
      const enrollToken = new URL(
        expectLocation(linkResponse),
        "http://localhost",
      ).searchParams.get("enrollToken");
      const accepted = await appRequest(
        createTestApp(),
        `/enrollments/${enrollToken}`,
        formRequest({ csrfToken: student.csrfToken }, student.cookieHeader),
        env,
      );
      const activeListHtml = await (
        await appRequest(
          createTestApp(),
          "/courses",
          { headers: htmlHeaders(student.cookieHeader) },
          env,
        )
      ).text();
      const archive = await appRequest(
        createTestApp(),
        `${coursePath}/archive`,
        formRequest(
          { csrfToken: instructor.csrfToken },
          instructor.cookieHeader,
        ),
        env,
      );
      const studentList = await appRequest(
        createTestApp(),
        "/courses",
        { headers: htmlHeaders(student.cookieHeader) },
        env,
      );
      const studentListHtml = await studentList.text();

      expect(accepted.status).toBe(303);
      expect(archive.status).toBe(303);

      // A student can neither edit nor clone, so the active table has no
      // actions column either.
      expect(activeListHtml).toContain("Set Theory");
      expect(activeListHtml).not.toContain(ACTIONS_HEADING);

      // The archived course is still theirs, in the same drawer staff get —
      // it is the only route back to the work they did in it.
      expect(studentListHtml).toContain(
        '<summary class="sheet-header"><h2>Archived courses (1)</h2></summary>',
      );
      expect(studentListHtml).toContain("Set Theory");
      // Read-only, and the actions column goes with the actions rather than
      // standing empty beside the row.
      expect(studentListHtml).not.toContain("Unarchive");
      expect(studentListHtml).not.toContain(ACTIONS_HEADING);
      // And the active table must not call a student with an archived course
      // unenrolled, on a page that has just promised them their historical
      // memberships.
      expect(studentListHtml).toContain(
        "Every course you are enrolled in has been archived.",
      );
      expect(studentListHtml).not.toContain(
        "You are not enrolled in any courses yet.",
      );
    });
  });

  test("course tools are reachable from course pages", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await webLogin(env, "instructor@example.test");
      const student = await webLogin(env, "student@example.test");

      await grantTestCourseCreator(env, instructor.actorId);

      const coursesIndex = await appRequest(
        createTestApp(),
        "/courses",
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );
      const coursesIndexHtml = await coursesIndex.text();

      expect(coursesIndex.status).toBe(200);
      expect(coursesIndexHtml).toContain(
        '<span class="bar-field-label">Course title</span>',
      );
      expect(coursesIndexHtml).toContain("Create course");

      const courseResponse = await appRequest(
        createTestApp(),
        "/courses",
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            timezone: "UTC",
            title: "Parity Course",
          },
          instructor.cookieHeader,
        ),
        env,
      );
      const coursePath = expectLocation(courseResponse).split("?")[0] ?? "";
      const coursePage = await appRequest(
        createTestApp(),
        coursePath,
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );
      const html = await coursePage.text();

      expect(coursePage.status).toBe(200);
      expect(html).toContain("Create enrollment link");
      // The course's creator is named in the Role column, as its owner.
      expect(html).toContain('<td data-sort-value="20">Owner</td>');
      expect(html).toContain("Accommodations for");
      expect(html).toContain('data-dialog-target="accommodations-');
      expect(html).toContain('/accommodations" method="post"');
      expect(html).toContain('data-dialog-target="membership-');
      expect(html).toContain("Update membership");
      expect(html).toContain("<dialog");
      // Editing and cloning the course are the list's, not the course page's.
      expect(html).not.toContain("Clone course");
      expect(html).not.toContain("Edit course");

      const listHtml = await (
        await appRequest(
          createTestApp(),
          "/courses",
          { headers: htmlHeaders(instructor.cookieHeader) },
          env,
        )
      ).text();

      expect(listHtml).toContain(
        `data-dialog-target="course-edit-${coursePath.split("/").pop()}"`,
      );
      expect(listHtml).toContain('aria-label="Clone Parity Course"');
      expect(listHtml).toContain(`action="${coursePath}/clone"`);
      expect(listHtml).toContain('placeholder="Parity Course copy"');
      expect(listHtml).toContain(`action="${coursePath}/archive"`);
      expect(listHtml).toContain('aria-label="Archive Parity Course"');

      const accommodationResponse = await appRequest(
        createTestApp(),
        `${coursePath}/accommodations`,
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            dueAtExtensionMinutes: "60",
            extraAttempts: "1",
            timeLimitMultiplier: "1.5",
            userId: student.actorId,
          },
          instructor.cookieHeader,
        ),
        env,
      );
      const cloneResponse = await appRequest(
        createTestApp(),
        `${coursePath}/clone`,
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            title: "Parity Course Copy",
          },
          instructor.cookieHeader,
        ),
        env,
      );

      expect(accommodationResponse.status).toBe(303);
      expect(cloneResponse.status).toBe(303);
      expect(expectLocation(accommodationResponse)).toContain(
        "accommodationSaved=1",
      );
      expect(expectLocation(cloneResponse)).toContain("cloned=1");
    });
  });

  test("manual grading controls are reachable on assignments", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await webLogin(env, "instructor@example.test");

      await grantTestCourseCreator(env, instructor.actorId);
      // Creating a course would confer this too, but the item comes first here.
      await grantTestContentAuthor(env, instructor.actorId);

      const contentResponse = await appRequest(
        createTestApp(),
        "/content",
        jsonRequest({ title: "Homework source" }, instructor),
        env,
      );
      const content = (await contentResponse.json()) as ContentItemResponse;
      const revisionResponse = await appRequest(
        createTestApp(),
        `/content/${content.item.id}/revisions`,
        jsonRequest(
          {
            sourceText:
              '# Work\n\n::::multiple-choice{#q1 points="1"}\nQ?\n\n- [x] A | A\n- [ ] B | B\n::::',
          },
          instructor,
        ),
        env,
      );
      const revision =
        (await revisionResponse.json()) as ContentRevisionResponse;
      const courseResponse = await appRequest(
        createTestApp(),
        "/courses",
        jsonRequest({ timezone: "UTC", title: "Grading" }, instructor),
        env,
      );
      const course = (await courseResponse.json()) as CourseResponse;
      const assignmentResponse = await appRequest(
        createTestApp(),
        `/courses/${course.course.id}/assignments`,
        jsonRequest(
          {
            contentRevisionId: revision.revision.id,
            title: "Manual grading homework",
          },
          instructor,
        ),
        env,
      );
      const assignment =
        (await assignmentResponse.json()) as AssignmentResponse;
      // Overrides and the late policy are settings the server accepts on any
      // graded assignment, so the sheet carrying them is on the page while the
      // assignment is still a draft — an instructor sets up a due-date
      // exception before the assignment goes live, not after. Only the two
      // destinations that report on student work wait for publication.
      const draftPageResponse = await appRequest(
        createTestApp(),
        `/courses/${course.course.id}/instructor/assignments/` +
          assignment.assignment.id,
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );
      const draftHtml = await draftPageResponse.text();

      expect(draftPageResponse.status).toBe(200);
      expect(draftHtml).toContain("Student overrides");
      expect(draftHtml).toContain("Save late policy");
      expect(draftHtml).not.toContain("link-strip");

      await appRequest(
        createTestApp(),
        `/courses/${course.course.id}/assignments/${assignment.assignment.id}` +
          "/publish",
        jsonRequest({}, instructor),
        env,
      );
      const pageResponse = await appRequest(
        createTestApp(),
        `/courses/${course.course.id}/instructor/assignments/` +
          assignment.assignment.id,
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );
      const html = await pageResponse.text();

      expect(pageResponse.status).toBe(200);
      expect(html).toContain("Student overrides");
      // The gradebook and attempts destinations close the record, in the link
      // strip under its settings, where every page keeps its strip; grade
      // export and submission review live on the gradebook page itself.
      expect(html).toContain("link-strip");
      expect(html.indexOf("link-strip")).toBeGreaterThan(
        html.indexOf('class="fact-list"'),
      );
      expect(html).toContain(
        `/instructor/assignments/${assignment.assignment.id}/gradebook`,
      );
      expect(html).toContain(
        `/instructor/assignments/${assignment.assignment.id}/attempts`,
      );
      expect(html).toContain("Save late policy");
      expect(html).toContain("No students are enrolled in this course yet.");
      // The administrative sheets share a rail, with the content document in
      // its own column beside them on wide screens.
      expect(html).toContain('class="content-split"');
      expect(html.indexOf('class="content-split-doc"')).toBeGreaterThan(
        html.indexOf('class="content-split-rail"'),
      );

      // Saving replaces the whole policy, so the form has to come back holding
      // the one in force: a form that reset to its own defaults would report
      // "No late penalty" for an assignment that has one, and erase the penalty
      // the next time any other field on it was saved.
      const savedResponse = await appRequest(
        createTestApp(),
        `/courses/${course.course.id}/instructor/assignments/` +
          `${assignment.assignment.id}/late-policy`,
        formRequest(
          {
            csrfToken: instructor.csrfToken,
            graceMinutes: "30",
            kind: "percent_per_day",
            maxPercentPenalty: "75",
            percentPenalty: "25",
          },
          instructor.cookieHeader,
        ),
        env,
      );
      const reopened = await appRequest(
        createTestApp(),
        `/courses/${course.course.id}/instructor/assignments/` +
          assignment.assignment.id,
        { headers: htmlHeaders(instructor.cookieHeader) },
        env,
      );
      const reopenedHtml = await reopened.text();

      expect(savedResponse.status).toBe(303);
      expect(reopenedHtml).toContain('selected="" value="percent_per_day"');
      expect(reopenedHtml).toContain(
        'name="graceMinutes" type="number" value="30"',
      );
      expect(reopenedHtml).toContain(
        'name="percentPenalty" type="number" value="25"',
      );
      expect(reopenedHtml).toContain(
        'name="maxPercentPenalty" type="number" value="75"',
      );
      expect(reopenedHtml).not.toContain('selected="" value="none"');
    });
  });

  test("browser forms require CSRF once a user is signed in", async () => {
    await withStorage(async (_storage, env) => {
      const instructor = await webLogin(env, "instructor@example.test");
      const response = await appRequest(
        createTestApp(),
        "/courses",
        formRequest(
          { timezone: "UTC", title: "No CSRF" },
          instructor.cookieHeader,
        ),
        env,
      );

      expect(response.status).toBe(403);
    });
  });

  test("an expired login link offers to send another one", async () => {
    await withStorage(async (_storage, env) => {
      const response = await appRequest(
        createTestApp(),
        "/login/confirm?token=alt_expired&next=%2Fcourses",
        { headers: htmlHeaders() },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(401);
      expect(html).not.toContain("invalid_login_token");
      expect(html).toContain("That login link has expired");
      // The way out is the form itself, with the destination still attached.
      expect(html).toContain('action="/login"');
      expect(html).toContain('name="next" type="hidden" value="/courses"');
    });
  });

  test("a login link's page only asks, and its button signs in", async () => {
    await withStorage(async (_storage, env) => {
      const loginToken = await startedLoginToken(env, "scanned@example.test");
      const path = `/login/confirm?token=${loginToken}&next=%2Fprofile`;

      // A mail scanner opens the link before the reader does. Opening it
      // twice proves the first open spent nothing.
      for (let open = 0; open < 2; open += 1) {
        const page = await appRequest(
          createTestApp(),
          path,
          { headers: htmlHeaders() },
          env,
        );
        const html = await page.text();

        expect(page.status).toBe(200);
        expect(page.headers.get("Set-Cookie")).toBeNull();
        expect(html).toContain("scanned@example.test");
        expect(html).toContain('action="/login/confirm"');
        expect(html).toContain('name="next" type="hidden" value="/profile"');
      }

      const confirmed = await appRequest(
        createTestApp(),
        "/login/confirm",
        formRequest({ next: "/profile", token: loginToken }),
        env,
      );

      expect(confirmed.status).toBe(303);
      expect(confirmed.headers.get("Location")).toBe("/profile");
      expect(confirmed.headers.get("Set-Cookie")).toContain(
        "carnap_session=",
      );

      // Now the link is spent, and its page says so.
      const spent = await appRequest(
        createTestApp(),
        path,
        { headers: htmlHeaders() },
        env,
      );

      expect(spent.status).toBe(401);
      expect(await spent.text()).toContain("That login link has expired");
    });
  });

  test("a login link's button refuses a post from another site", async () => {
    await withStorage(async (_storage, env) => {
      const loginToken = await startedLoginToken(env, "forged@example.test");
      const request = formRequest({ token: loginToken });
      const crossSite = await appRequest(
        createTestApp(),
        "/login/confirm",
        {
          ...request,
          headers: { ...request.headers, "Sec-Fetch-Site": "cross-site" },
        },
        env,
      );

      expect(crossSite.status).toBe(403);
      expect(crossSite.headers.get("Set-Cookie")).toBeNull();

      // The refusal spent nothing: the reader's own click still works.
      const confirmed = await appRequest(
        createTestApp(),
        "/login/confirm",
        formRequest({ token: loginToken }),
        env,
      );

      expect(confirmed.status).toBe(303);
    });
  });

  test("a browser gets an error page where a client gets the envelope", async () => {
    await withStorage(async (_storage, env) => {
      const page = await appRequest(
        createTestApp(),
        "/no-such-page",
        { headers: htmlHeaders() },
        env,
      );
      const envelope = await appRequest(
        createTestApp(),
        "/no-such-page",
        // What every scripted client sends, and the reason the error page is
        // keyed on an explicit `text/html` rather than on `wantsHtml`.
        { headers: { Accept: "*/*" } },
        env,
      );
      const html = await page.text();

      expect(page.status).toBe(404);
      expect(page.headers.get("Content-Type")).toContain("text/html");
      expect(html).toContain("Page not found");
      expect(html).toContain("We could not find that page");
      expect(html).toContain('href="/login"');
      // The 404 is set as a page of its own, not the generic error sheet.
      expect(html).toContain('class="status-page"');
      expect(html).toContain(
        "Whereof one cannot speak, thereof one must be silent.",
      );
      expect(html).toContain(
        'href="https://people.umass.edu/klement/tlp/tlp.html#p7"',
      );

      expect(envelope.status).toBe(404);
      expect(envelope.headers.get("Content-Type")).toContain(
        "application/json",
      );
      expect(await envelope.json()).toMatchObject({
        error: { code: "not_found" },
      });
    });
  });

  test("a rejected browser action explains itself in the page", async () => {
    await withStorage(async (_storage, env) => {
      const student = await webLogin(env, "student@example.test");
      const response = await appRequest(
        createTestApp(),
        "/admin",
        { headers: htmlHeaders(student.cookieHeader) },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(403);
      expect(response.headers.get("Content-Type")).toContain("text/html");
      expect(html).toContain("Not allowed");
      expect(html).toContain("You are not allowed to do that.");
      // Signed in, so the way onward is their own courses.
      expect(html).toContain('href="/courses"');
      // A dead end, set like the 404 with its own epigraph.
      expect(html).toContain('class="status-page"');
      expect(html).toContain(
        "The limits of my language mean the limits of my world.",
      );
      expect(html).toContain(
        'href="https://people.umass.edu/klement/tlp/tlp.html#p5.6"',
      );
    });
  });

  test("the tab icon is served, and the .ico convention points at it", async () => {
    await withStorage(async (_storage, env) => {
      const icon = await appRequest(
        createTestApp(),
        "/favicon.svg",
        { headers: htmlHeaders() },
        env,
      );
      const legacy = await appRequest(
        createTestApp(),
        "/favicon.ico",
        { headers: htmlHeaders() },
        env,
      );

      expect(icon.status).toBe(200);
      expect(icon.headers.get("Content-Type")).toContain("image/svg+xml");
      expect(await icon.text()).toContain("<svg");
      expect(legacy.status).toBe(302);
      expect(legacy.headers.get("Location")).toBe("/favicon.svg");
    });
  });

  // Asking for a name here let an unauthenticated request choose the name a new
  // account was created under, and told every returning user their name mattered
  // when it was discarded — it only ever applied at creation. The address is now
  // the whole form.
  test("the login form asks for an address and nothing else", async () => {
    await withStorage(async (_storage, env) => {
      const page = await appRequest(
        createTestApp(),
        "/login",
        { headers: htmlHeaders() },
        env,
      );
      const html = await page.text();

      expect(page.status).toBe(200);
      expect(html).toContain('<input name="email" required="" type="email"');
      expect(html).not.toContain('name="name"');
    });
  });

  // Signed out there is no Courses link, no Content, no Admin and no profile,
  // so the header was a bar holding the brand and nothing else — a link to "/",
  // which sends a signed-out visitor back to the page they were already on. The
  // footer keeps that brand link, so no page loses its way in.
  test("a page with nothing to navigate to has no navbar", async () => {
    await withStorage(async (_storage, env) => {
      const form = await appRequest(
        createTestApp(),
        "/login",
        { headers: htmlHeaders() },
        env,
      );
      const sent = await appRequest(
        createTestApp(),
        "/login",
        formRequest({ email: "no-navbar@example.test" }),
        env,
      );
      const formHtml = await form.text();
      const sentHtml = await sent.text();

      expect(formHtml).not.toContain("app-header");
      expect(sentHtml).toContain("Check your email");
      expect(sentHtml).not.toContain("app-header");

      // Both keep the footer, which is where the brand link survives.
      expect(formHtml).toContain("app-footer");
      expect(sentHtml).toContain("app-footer");
      expect(formHtml).toContain('class="brand" href="/"');

      // And the rule is about having somewhere to go, not about these two
      // pages: signing in puts the navbar back — and takes the footer's copy
      // of the brand away, since one link home per page is enough.
      const login = await webLogin(env, "no-navbar@example.test");
      const courses = await appRequest(
        createTestApp(),
        "/courses",
        { headers: htmlHeaders(login.cookieHeader) },
        env,
      );
      const coursesHtml = await courses.text();

      expect(coursesHtml).toContain("app-header");
      expect(coursesHtml).toContain("app-footer");
      expect(coursesHtml).toContain("Donate to charity");
      expect(coursesHtml.match(/class="brand" href="\/"/g)).toHaveLength(1);
      expect(coursesHtml.indexOf('class="brand"')).toBeLessThan(
        coursesHtml.indexOf("app-nav"),
      );
    });
  });

  test("a top-level page has no breadcrumb, only a page with ancestors", async () => {
    await withStorage(async (_storage, env) => {
      const login = await webLogin(env, "no-trail@example.test");
      const headers = htmlHeaders(login.cookieHeader);
      const courses = await appRequest(
        createTestApp(),
        "/courses",
        { headers },
        env,
      );
      const profile = await appRequest(
        createTestApp(),
        "/profile",
        { headers },
        env,
      );

      // A trail of one crumb would only be the page title over again: the
      // list of courses is where the trail starts, not somewhere on it.
      // Its h1 is still there, for assistive technology alone.
      const [coursesHtml, profileHtml] = [
        await courses.text(),
        await profile.text(),
      ];
      for (const html of [coursesHtml, profileHtml]) {
        expect(html).not.toContain("page-header");
        expect(html).not.toContain('class="breadcrumb"');
      }
      expect(coursesHtml).toContain(
        '<h1 class="page-title visually-hidden">Courses</h1>',
      );

      // A page under one of them has somewhere to go back to, and says so.
      await grantTestCourseCreator(env, login.actorId);

      const created = await appRequest(
        createTestApp(),
        "/courses",
        formRequest(
          { csrfToken: login.csrfToken, timezone: "UTC", title: "Trail 101" },
          login.cookieHeader,
        ),
        env,
      );
      const course = await appRequest(
        createTestApp(),
        expectLocation(created).split("?")[0] ?? "",
        { headers },
        env,
      );
      const courseHtml = await course.text();

      expect(courseHtml).toContain('class="breadcrumb"');
      expect(courseHtml).toContain('class="breadcrumb-link" href="/courses"');
      // The trail's last step is the page's h1, after the nav landmark
      // rather than inside it.
      expect(courseHtml).toContain(
        '</nav><h1 class="page-title breadcrumb-current">Trail 101</h1>',
      );
    });
  });

  test("a name posted to the login route does not reach the account", async () => {
    await withStorage(async (storage, env) => {
      const start = await appRequest(
        createTestApp(),
        "/login",
        formRequest({
          email: "mallory@example.test",
          name: "<xsl:value-of select=\"php:function('exec','id')\"/>",
        }),
        env,
      );
      const confirm = await followLoginLink(
        env,
        extractLoginPath(await start.text()),
      );

      expect(confirm.status).toBe(303);

      const user = await storage.stores.users.getByEmail(
        "mallory@example.test",
      );

      expect(user).not.toBeNull();
      expect(user?.name).toBeNull();
    });
  });

  test("a throttled login form says how long to wait, and sends Retry-After", async () => {
    await withStorage(async (_storage, env) => {
      const post = () =>
        appRequest(
          createTestApp(),
          "/login",
          formRequest({ email: "ada@example.test" }),
          env,
        );

      for (let attempt = 0; attempt < LOGIN_RATE_LIMIT_PER_EMAIL; attempt++) {
        await post();
      }

      const refused = await post();
      const html = await refused.text();

      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect(html).toMatch(/try again in (\d+ minutes|a minute)\./);
    });
  });

  test("the stylesheets are served to be kept, and a page links them", async () => {
    await withStorage(async (_storage, env) => {
      const page = await appRequest(
        createTestApp(),
        "/login",
        { headers: htmlHeaders() },
        env,
      );
      const html = await page.text();

      // A signed-out page is the one nobody has a warm cache for, so it is the
      // one that must not carry the bytes: the rules go over as their own
      // documents or the split has bought nothing.
      expect(html).toContain(`<link href="${CONTENT_STYLE_SHEET.href}"`);
      expect(html).toContain(`<link href="${CHROME_STYLE_SHEET.href}"`);
      expect(html).not.toContain("<style>");

      // And nothing in the head reaches for another origin. The fonts came from
      // Google until one of their URLs was withdrawn under a stylesheet readers
      // had already cached; they are ours now (`web/ui-fonts.ts`), and a
      // `preconnect` creeping back in would undo that quietly.
      expect(html).not.toContain("fonts.googleapis.com");
      expect(html).not.toContain("fonts.gstatic.com");

      const sheet = await appRequest(
        createTestApp(),
        CONTENT_STYLE_SHEET.href,
        {},
        env,
      );

      expect(sheet.status).toBe(200);
      expect(sheet.headers.get("Content-Type")).toContain("text/css");
      expect(sheet.headers.get("Cache-Control")).toContain("immutable");
      expect(await sheet.text()).toBe(CONTENT_STYLE_SHEET.css);

      // Markup stored from an earlier deploy still asks for its old name. It
      // gets today's rules — an unstyled page would be the worse answer — but
      // may not keep them, since the name no longer describes what came back.
      const superseded = await appRequest(
        createTestApp(),
        "/styles/content.000000.css",
        {},
        env,
      );

      expect(superseded.status).toBe(200);
      expect(await superseded.text()).toBe(CONTENT_STYLE_SHEET.css);
      expect(superseded.headers.get("Cache-Control")).not.toContain(
        "immutable",
      );

      const missing = await appRequest(
        createTestApp(),
        "/styles/nonesuch.000000.css",
        {},
        env,
      );

      expect(missing.status).toBe(404);
    });
  });

  test("a stylesheet is answered without asking who is asking", async () => {
    // A database that fails any use at all. The stylesheets are the same bytes
    // for every reader and they block the first paint, so the route is mounted
    // ahead of the middleware and must resolve no session to serve one — with
    // a session cookie present, which is exactly what would provoke the query.
    const hostile = new Proxy({} as D1Database, {
      get() {
        throw new Error("the stylesheet route reached for the database");
      },
    });
    const env = { CARNAP_ENV: "local", DB: hostile } as unknown as Env;
    const cookie = { Cookie: "carnap_session=ast_whatever" };

    const sheet = await appRequest(
      createTestApp(),
      CONTENT_STYLE_SHEET.href,
      { headers: cookie },
      env,
    );

    expect(sheet.status).toBe(200);
    expect(await sheet.text()).toBe(CONTENT_STYLE_SHEET.css);
    // The request id is stamped by the first middleware in the chain, so its
    // absence here is the chain itself reporting that it never ran. A page
    // asked for under the same conditions shows what the difference is.
    expect(sheet.headers.get("X-Request-Id")).toBeNull();

    const page = await appRequest(
      createTestApp(),
      "/login",
      { headers: { ...cookie, Accept: "text/html" } },
      env,
    );

    expect(page.headers.get("X-Request-Id")).not.toBeNull();
  });

  test("signed-out pages declare the tab icon", async () => {
    await withStorage(async (_storage, env) => {
      const response = await appRequest(
        createTestApp(),
        "/login",
        { headers: htmlHeaders() },
        env,
      );

      expect(await response.text()).toContain('href="/favicon.svg"');
    });
  });

  test("preview login fails clearly when email is not configured", async () => {
    await withStorage(async (_storage, env) => {
      const response = await appRequest(
        createTestApp(),
        "/login",
        formRequest({ email: "preview@example.test" }),
        { ...env, CARNAP_ENV: "preview" },
      );
      const body = await response.text();

      expect(response.status).toBe(500);
      expect(body).toContain("Login email delivery is not configured");
    });
  });

  test("the Resend sender posts a login email", async () => {
    const requests: Request[] = [];
    const sender = new ResendLoginEmailSender({
      apiKey: "test-api-key",
      fetcher: async (input, init) => {
        requests.push(new Request(input, init));

        return Response.json({ id: "email-1" });
      },
      from: "Carnap <login@example.test>",
    });

    await sender.send({
      confirmationUrl: "http://localhost:8787/login/confirm?token=alt_1",
      email: "local@example.test",
      expiresInSeconds: LOGIN_TTL_SECONDS,
      i18n: i18nFor("en"),
      locale: "en",
      requestedAt: new Date(),
      timeZone: null,
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("https://api.resend.com/emails");
    expect(requests[0]?.headers.get("Authorization")).toBe(
      "Bearer test-api-key",
    );
    expect(await requests[0]?.text()).toContain("local@example.test");
  });

  /**
   * An email cannot know the clock it is read by — a Worker has no timezone of
   * its own, and the reader may not be where the asking browser was — so the
   * body says the lifetime as a duration and names no timezone at all (the
   * subject's request time is only a label). The number tracks the TTL rather than
   * being written into the copy, so shortening the token cannot leave the email
   * promising ten minutes that the reader does not have.
   */
  test("the login email says how long the link lives, not when it dies", async () => {
    const requests: Request[] = [];
    const sender = new ResendLoginEmailSender({
      apiKey: "test-api-key",
      fetcher: async (input, init) => {
        requests.push(new Request(input, init));

        return Response.json({ id: "email-1" });
      },
      from: "Carnap <login@example.test>",
    });

    await sender.send({
      confirmationUrl: "http://localhost:8787/login/confirm?token=alt_1",
      email: "local@example.test",
      expiresInSeconds: LOGIN_TTL_SECONDS,
      i18n: i18nFor("en"),
      locale: "en",
      requestedAt: new Date(),
      timeZone: null,
    });

    const body = (await requests[0]?.json()) as {
      readonly html: string;
      readonly text: string;
    };

    expect(body.text).toContain("expires 10 minutes after it was sent");
    expect(body.html).toContain("expires 10 minutes after it was sent");
    expect(body.text).not.toContain("UTC");
  });

  /**
   * Every login email used to share one subject, and mail clients thread by
   * subject, so the newest link sat in a conversation of spent ones (gh #57).
   * The subject names the server and the time the link was asked for, in the
   * asking browser's zone — or UTC, said as such, when it named none.
   */
  test("the login email's subject names the server and when it was asked for", async () => {
    const subjects: string[] = [];
    const sender = new ResendLoginEmailSender({
      apiKey: "test-api-key",
      fetcher: async (input, init) => {
        const body = (await new Request(input, init).json()) as {
          readonly subject: string;
        };

        subjects.push(body.subject.replace(/\s/gu, " "));

        return Response.json({ id: "email-1" });
      },
      from: "Carnap <login@example.test>",
    });
    const send = (
      timeZone: string | null,
      locale: "de" | "en",
    ): Promise<void> =>
      sender.send({
        confirmationUrl:
          "https://carnap.example.test/login/confirm?token=alt_1",
        email: "local@example.test",
        expiresInSeconds: LOGIN_TTL_SECONDS,
        i18n: i18nFor(locale),
        locale,
        requestedAt: new Date("2026-11-26T16:42:00.000Z"),
        timeZone,
      });

    await send("America/Edmonton", "en");
    await send(null, "en");
    await send("Europe/Berlin", "de");

    expect(subjects).toEqual([
      "Your Carnap login link (carnap.example.test, 9:42 AM MST)",
      "Your Carnap login link (carnap.example.test, 4:42 PM UTC)",
      "Ihr Carnap-Anmeldelink (carnap.example.test, 17:42 MEZ)",
    ]);
  });

  /**
   * The zone comes from the login form, which the layout script fills from the
   * browser's `Intl`; a value `Intl` does not know is dropped for UTC rather
   * than refused, since nothing about signing in depends on it.
   */
  test("the login form sends the browser's time zone to the email subject", async () => {
    await withStorage(async (_storage, env) => {
      const page = await appRequest(createTestApp(), "/login", {}, env);

      expect(await page.text()).toContain(
        '<input data-timezone-local="" name="timezone" type="hidden" value=""/>',
      );

      await capturingEmail(async (sent) => {
        for (const timezone of ["America/Edmonton", "Not/AZone"]) {
          await appRequest(
            createTestApp(),
            "/login",
            {
              body: new URLSearchParams({
                email: "zone@example.test",
                timezone,
              }),
              headers: {
                Accept: "text/html",
                "Accept-Language": "en",
                "Content-Type": "application/x-www-form-urlencoded",
              },
              method: "POST",
            },
            env,
          );
        }

        expect(sent).toHaveLength(2);
        expect(sent[0]?.subject).toMatch(
          /^Your Carnap login link \(localhost, \d{1,2}:\d{2}\s[AP]M M[SD]T\)$/u,
        );
        expect(sent[1]?.subject).toMatch(/\d{2}\s[AP]M UTC\)$/u);
      });
    }, EMAIL_ENV);
  });

  /**
   * The account-link email's token lives a day, so the same sentence has to
   * carry an hours-long lifetime as readably as a minutes-long one — and carry
   * it in the recipient's language, which `Intl` declines the unit for.
   */
  test("a day-long link is said in hours, in the reader's language", async () => {
    const requests: Request[] = [];
    const sender = new ResendLoginEmailSender({
      apiKey: "test-api-key",
      fetcher: async (input, init) => {
        requests.push(new Request(input, init));

        return Response.json({ id: "email-1" });
      },
      from: "Carnap <login@example.test>",
    });

    await sender.send({
      confirmationUrl: "http://localhost:8787/lti/link/confirm?token=llt_1",
      email: "local@example.test",
      expiresInSeconds: LTI_LINK_TTL_SECONDS,
      i18n: i18nFor("de"),
      locale: "de",
      requestedAt: new Date(),
      timeZone: null,
    });

    const body = (await requests[0]?.json()) as { readonly text: string };

    expect(body.text).toContain("24 Stunden");
  });
});

describe("course staff and student views", () => {
  /**
   * An instructor, a teaching assistant and a student in one course with one
   * published assignment, for the pages below: the three see three course
   * pages, and the two staff members can cross to the student's.
   */
  async function staffedCourse(env: Env) {
    const instructor = await webLogin(env, "lead@example.test");
    const assistant = await webLogin(env, "ta@example.test");
    const student = await webLogin(env, "pupil@example.test");

    await grantTestCourseCreator(env, instructor.actorId);

    const createCourse = await appRequest(
      createTestApp(),
      "/courses",
      formRequest(
        {
          csrfToken: instructor.csrfToken,
          timezone: "UTC",
          title: "Modal Logic",
        },
        instructor.cookieHeader,
      ),
      env,
    );
    const coursePath = expectLocation(createCourse).split("?")[0] ?? "";
    const courseId = coursePath.split("/").at(-1) ?? "";
    const contentResponse = await appRequest(
      createTestApp(),
      "/content",
      jsonRequest({ title: "Week one" }, instructor),
      env,
    );
    const content = (await contentResponse.json()) as ContentItemResponse;
    const revisionResponse = await appRequest(
      createTestApp(),
      `/content/${content.item.id}/revisions`,
      jsonRequest(
        {
          sourceText:
            '# Work\n\n::::multiple-choice{#q1 points="1"}\nQ?\n\n- [x] A | A\n- [ ] B | B\n::::',
        },
        instructor,
      ),
      env,
    );
    const revision =
      (await revisionResponse.json()) as ContentRevisionResponse;
    const assignmentResponse = await appRequest(
      createTestApp(),
      `/courses/${courseId}/assignments`,
      jsonRequest(
        {
          contentRevisionId: revision.revision.id,
          gradesVisibleAt: "2026-01-01T00:00:00.000Z",
          title: "Week one homework",
        },
        instructor,
      ),
      env,
    );
    const assignment =
      (await assignmentResponse.json()) as AssignmentResponse;
    const assignmentId = assignment.assignment.id;
    const publishResponse = await appRequest(
      createTestApp(),
      `/courses/${courseId}/assignments/${assignmentId}/publish`,
      jsonRequest({}, instructor),
      env,
    );

    expect(publishResponse.status).toBe(200);

    const linkResponse = await appRequest(
      createTestApp(),
      `${coursePath}/enrollment-links`,
      formRequest(
        { csrfToken: instructor.csrfToken },
        instructor.cookieHeader,
      ),
      env,
    );
    const enrollToken = new URL(
      expectLocation(linkResponse),
      "http://localhost",
    ).searchParams.get("enrollToken");

    for (const member of [assistant, student]) {
      const accepted = await appRequest(
        createTestApp(),
        `/enrollments/${enrollToken}`,
        formRequest({ csrfToken: member.csrfToken }, member.cookieHeader),
        env,
      );

      expect(accepted.status).toBe(303);
    }

    const promoted = await appRequest(
      createTestApp(),
      `${coursePath}/staff`,
      formRequest(
        {
          csrfToken: instructor.csrfToken,
          email: "ta@example.test",
          role: "teacher_assistant",
        },
        instructor.cookieHeader,
      ),
      env,
    );

    expect(promoted.status).toBe(303);

    const page = async (
      login: LoginResult,
      path: string,
    ): Promise<{ html: string; status: number }> => {
      const response = await appRequest(
        createTestApp(),
        path,
        { headers: htmlHeaders(login.cookieHeader) },
        env,
      );

      return { html: await response.text(), status: response.status };
    };

    return { assignmentId, assistant, coursePath, instructor, page, student };
  }

  const switchMarkup = (current: "staff" | "student", coursePath: string) =>
    `<nav aria-label="View this course as" class="segmented course-view-switch">` +
    `<a href="${coursePath}"${current === "staff" ? ' aria-current="page"' : ""}>Staff</a>` +
    `<a href="${coursePath}?view=student"${current === "student" ? ' aria-current="page"' : ""}>Student</a></nav>`;

  test("each role gets its own course page, and staff can cross to the student's", async () => {
    await withStorage(async (_storage, env) => {
      const {
        assignmentId,
        assistant,
        coursePath,
        instructor,
        page,
        student,
      } = await staffedCourse(env);
      const reviewPath = `${coursePath}/instructor/assignments/${assignmentId}/submissions`;

      // The instructor's console, with the switch pressed to Staff.
      const console_ = await page(instructor, coursePath);

      expect(console_.status).toBe(200);
      expect(console_.html).toContain("<h2>Members</h2>");
      expect(console_.html).toContain("<h2>Assignment management</h2>");
      expect(console_.html).toContain(switchMarkup("staff", coursePath));

      // The assistant's grading page: the assignments as things to grade,
      // and none of the instructor's controls.
      const grading = await page(assistant, coursePath);

      expect(grading.status).toBe(200);
      expect(grading.html).toContain("<h2>Grading</h2>");
      expect(grading.html).toContain(`<td>Week one homework</td>`);
      expect(grading.html).toContain(
        `<a href="${reviewPath}">Review submissions</a>`,
      );
      expect(grading.html).toContain(
        `<a href="${coursePath}/instructor/assignments/${assignmentId}/gradebook">Grades</a>`,
      );
      expect(grading.html).toContain(
        `href="${coursePath}/instructor/gradebook"`,
      );
      expect(grading.html).toContain(switchMarkup("staff", coursePath));
      expect(grading.html).not.toContain("<h2>Members</h2>");
      expect(grading.html).not.toContain("Create assignment");
      expect(grading.html).not.toContain("<h2>Enrollment links</h2>");
      expect(grading.html).not.toContain("Edit course");

      // Through the switch, both see the student page as it is — the same
      // sheet the student gets, with the switch now pressed to Student.
      const studentPage = await page(student, coursePath);

      expect(studentPage.status).toBe(200);
      expect(studentPage.html).toContain(
        "Published assignments available to you in this course.",
      );
      expect(studentPage.html).not.toContain("course-view-switch");

      for (const staff of [instructor, assistant]) {
        const asStudent = await page(staff, `${coursePath}?view=student`);

        expect(asStudent.status).toBe(200);
        expect(asStudent.html).toContain(
          "Published assignments available to you in this course.",
        );
        expect(asStudent.html).toContain(
          `<a href="${coursePath}/assignments/${assignmentId}">Week one homework</a>`,
        );
        expect(asStudent.html).toContain(switchMarkup("student", coursePath));
        expect(asStudent.html).not.toContain("<h2>Grading</h2>");
        expect(asStudent.html).not.toContain("<h2>Members</h2>");
      }

      // A student asking for the student view gets the page they always get.
      const studentAsking = await page(student, `${coursePath}?view=student`);

      expect(studentAsking.html).not.toContain("course-view-switch");
    });
  });

  test("the assignment pages carry the switch, each tier to its own page", async () => {
    await withStorage(async (_storage, env) => {
      const { assignmentId, assistant, coursePath, instructor, page } =
        await staffedCourse(env);
      const studentPath = `${coursePath}/assignments/${assignmentId}`;
      const staffPath = `${coursePath}/instructor/assignments/${assignmentId}`;
      const reviewPath = `${staffPath}/submissions`;

      // The instructor's record page and the student page, back to back.
      const record = await page(instructor, staffPath);

      expect(record.status).toBe(200);
      expect(record.html).toContain(
        `<a href="${staffPath}" aria-current="page">Staff</a><a href="${studentPath}">Student</a>`,
      );

      const instructorAsStudent = await page(instructor, studentPath);

      expect(instructorAsStudent.status).toBe(200);
      expect(instructorAsStudent.html).toContain(
        `<a href="${staffPath}">Staff</a><a href="${studentPath}" aria-current="page">Student</a>`,
      );

      // An assistant's staff page for an assignment is the review queue,
      // whose crumb names the assignment without linking to a page they
      // cannot open.
      const review = await page(assistant, reviewPath);

      expect(review.status).toBe(200);
      expect(review.html).toContain(
        `<a href="${reviewPath}" aria-current="page">Staff</a><a href="${studentPath}">Student</a>`,
      );
      expect(review.html).toContain(
        '<span class="breadcrumb-current">Week one homework</span>',
      );
      expect(review.html).not.toContain(`href="${staffPath}"`);

      // An instructor's review queue hangs off the record page, which has
      // the switch; a second one here would cross over and come back to the
      // record page instead. So it carries none.
      const instructorReview = await page(instructor, reviewPath);

      expect(instructorReview.status).toBe(200);
      expect(instructorReview.html).not.toContain("course-view-switch");
      expect(instructorReview.html).toContain(
        `<a class="breadcrumb-link" href="${staffPath}">Week one homework</a>`,
      );

      const assistantAsStudent = await page(assistant, studentPath);

      expect(assistantAsStudent.status).toBe(200);
      expect(assistantAsStudent.html).toContain(
        `<a href="${reviewPath}">Staff</a><a href="${studentPath}" aria-current="page">Student</a>`,
      );

      // The grade table crumbs to the review queue for an assistant and to
      // the record page for an instructor.
      const assistantGrades = await page(assistant, `${staffPath}/gradebook`);
      const instructorGrades = await page(
        instructor,
        `${staffPath}/gradebook`,
      );

      expect(assistantGrades.status).toBe(200);
      expect(assistantGrades.html).toContain(
        `<a class="breadcrumb-link" href="${reviewPath}">Week one homework</a>`,
      );
      expect(instructorGrades.html).toContain(
        `<a class="breadcrumb-link" href="${staffPath}">Week one homework</a>`,
      );
    });
  });
});
