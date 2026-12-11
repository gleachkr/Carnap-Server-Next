import { type Context, Hono } from "hono";

import {
  type AssignmentGradebook,
  assignmentGradebookCsv,
  type CourseGradebook,
  courseGradebookCsv,
  GradebookService,
} from "../application/gradebook";
import { SubmissionService } from "../application/submissions";
import type { Assignment } from "../domain/assignments";
import type { AssignmentScore } from "../domain/grades";
import { type AppBindings, requireAuthenticated } from "../http";
import { storesForContext } from "../stores";
import { csvDownloadHeaders, DOWNLOAD_ZONE_PARAM } from "../web/download";
import {
  renderAssignmentGradebook,
  renderCourseGradebook,
  renderStudentAssignmentResults,
} from "../web/gradebook";
import { redirect, wantsHtml } from "../web/html";
import {
  courseTitleFor,
  requiredParam,
  staffTierFor,
  webActorOrLogin,
} from "./support";

function gradebookService(context: Context<AppBindings>): GradebookService {
  return new GradebookService({ stores: storesForContext(context) });
}

function submissionService(context: Context<AppBindings>): SubmissionService {
  return new SubmissionService({ stores: storesForContext(context) });
}

/**
 * The tier of a staff member the service has already admitted — so a null
 * here is unreachable, and treated as an instructor rather than as a state
 * the page could mean anything by.
 */

function publicAssignment(assignment: Assignment) {
  return {
    dueAt: assignment.dueAt,
    gradesVisibleAt: assignment.gradesVisibleAt,
    id: assignment.id,
    title: assignment.title,
  };
}

function publicScore(score: AssignmentScore) {
  return {
    assignmentId: score.assignmentId,
    calculatedAt: score.calculatedAt,
    maxScore: score.maxScore,
    score: score.score,
    status: score.status,
    userId: score.userId,
  };
}

function assignmentGradebookJson(gradebook: AssignmentGradebook) {
  return {
    assignment: publicAssignment(gradebook.assignment),
    // The exercises the score is out of, and each row's points against them by
    // the same position — the shape the CSV export writes as columns.
    exercises: gradebook.exercises.map(({ id, points, title }) => ({
      id,
      points,
      title,
    })),
    rows: gradebook.rows.map((row) => ({
      exerciseScores: row.exerciseScores,
      score: publicScore(row.score),
      user: {
        email: row.user.email,
        id: row.user.id,
        name: row.user.name,
      },
    })),
  };
}

function courseGradebookJson(gradebook: CourseGradebook) {
  return {
    assignments: gradebook.assignments.map(publicAssignment),
    rows: gradebook.rows.map((row) => ({
      scores: row.scores.map((score) =>
        score === null ? null : publicScore(score),
      ),
      user: {
        email: row.user.email,
        id: row.user.id,
        name: row.user.name,
      },
    })),
  };
}

async function courseGradebook(context: Context<AppBindings>) {
  const loginRedirect = webActorOrLogin(context);

  if (wantsHtml(context) && loginRedirect !== null) {
    return loginRedirect;
  }

  const actor = requireAuthenticated(context);
  const courseId = requiredParam(context, "courseId");
  const gradebook = await gradebookService(context).getCourseGradebook(
    actor,
    courseId,
  );

  if (wantsHtml(context)) {
    return renderCourseGradebook(
      context,
      courseId,
      await courseTitleFor(context, courseId),
      gradebook,
    );
  }

  return context.json(courseGradebookJson(gradebook));
}

async function assignmentGradebook(context: Context<AppBindings>) {
  const loginRedirect = webActorOrLogin(context);

  if (wantsHtml(context) && loginRedirect !== null) {
    return loginRedirect;
  }

  const actor = requireAuthenticated(context);
  const courseId = requiredParam(context, "courseId");
  const gradebook = await gradebookService(context).getAssignmentGradebook(
    actor,
    courseId,
    requiredParam(context, "assignmentId"),
  );

  if (wantsHtml(context)) {
    return renderAssignmentGradebook(
      context,
      courseId,
      await courseTitleFor(context, courseId),
      gradebook,
      await staffTierFor(context, actor, courseId),
    );
  }

  return context.json(assignmentGradebookJson(gradebook));
}

async function assignmentCsv(context: Context<AppBindings>) {
  const actor = requireAuthenticated(context);
  const courseId = requiredParam(context, "courseId");
  const gradebook = await gradebookService(context).getAssignmentGradebook(
    actor,
    courseId,
    requiredParam(context, "assignmentId"),
  );
  const courseTitle = await courseTitleFor(context, courseId);

  return new Response(assignmentGradebookCsv(gradebook), {
    headers: csvDownloadHeaders({
      at: new Date(),
      parts: [courseTitle, gradebook.assignment.title],
      timeZone: context.req.query(DOWNLOAD_ZONE_PARAM),
    }),
  });
}

async function courseCsv(context: Context<AppBindings>) {
  const actor = requireAuthenticated(context);
  const courseId = requiredParam(context, "courseId");
  const gradebook = await gradebookService(context).getCourseGradebook(
    actor,
    courseId,
  );
  const courseTitle = await courseTitleFor(context, courseId);
  const i18n = context.get("i18n");

  return new Response(courseGradebookCsv(gradebook), {
    headers: csvDownloadHeaders({
      at: new Date(),
      // Where the per-assignment export names its assignment. Two files from
      // the same course an hour apart are told apart by the stamp; this is what
      // tells them apart from each other.
      parts: [courseTitle, i18n.t("All grades")],
      timeZone: context.req.query(DOWNLOAD_ZONE_PARAM),
    }),
  });
}

async function studentScore(context: Context<AppBindings>) {
  const loginRedirect = webActorOrLogin(context);

  if (wantsHtml(context) && loginRedirect !== null) {
    return loginRedirect;
  }

  const actor = requireAuthenticated(context);
  const courseId = requiredParam(context, "courseId");
  const assignmentId = requiredParam(context, "assignmentId");

  if (wantsHtml(context)) {
    return redirect(
      `/courses/${courseId}/assignments/${assignmentId}/results`,
    );
  }

  const result = await gradebookService(context).getStudentAssignmentScore(
    actor,
    courseId,
    assignmentId,
  );

  return context.json({
    released: result.released,
    score: publicScore(result.score),
  });
}

async function studentResults(context: Context<AppBindings>) {
  const loginRedirect = webActorOrLogin(context);

  if (loginRedirect !== null) {
    return loginRedirect;
  }

  const actor = requireAuthenticated(context);
  const courseId = requiredParam(context, "courseId");
  const assignmentId = requiredParam(context, "assignmentId");
  const i18n = context.get("i18n");
  const [results, score] = await Promise.all([
    submissionService(context).listResultsForStudent(
      actor,
      courseId,
      assignmentId,
      i18n,
    ),
    gradebookService(context).getStudentScorecardEntry(
      actor,
      courseId,
      assignmentId,
    ),
  ]);
  const assignment =
    await storesForContext(context).assignments.getById(assignmentId);

  return renderStudentAssignmentResults(context, {
    assignmentId,
    assignmentTitle: assignment?.title ?? i18n.t("Assignment"),
    courseId,
    courseTitle: await courseTitleFor(context, courseId),
    results,
    score,
  });
}

export const gradebookRoutes = new Hono<AppBindings>();

gradebookRoutes.get("/:courseId/instructor/gradebook", (context) =>
  courseGradebook(context),
);

gradebookRoutes.get("/:courseId/instructor/grades.csv", (context) =>
  courseCsv(context),
);

gradebookRoutes.get(
  "/:courseId/instructor/assignments/:assignmentId/gradebook",
  (context) => assignmentGradebook(context),
);

gradebookRoutes.get(
  "/:courseId/instructor/assignments/:assignmentId/grades.csv",
  (context) => assignmentCsv(context),
);

gradebookRoutes.get("/:courseId/assignments/:assignmentId/score", (context) =>
  studentScore(context),
);

gradebookRoutes.get(
  "/:courseId/assignments/:assignmentId/results",
  (context) => studentResults(context),
);
