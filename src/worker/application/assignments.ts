import type { Attempt } from "../domain/assessment";
import type {
  AssessmentMode,
  Assignment,
  AssignmentContentVersion,
  AssignmentExerciseExcuse,
  AssignmentLatePolicy,
  AssignmentOverride,
  GradesVisibility,
  WorkVisibility,
} from "../domain/assignments";
import { gradesReleased, hasGradeRelease } from "../domain/assignments";
import type {
  CompiledContentArtifact,
  ContentItem,
  ContentRevision,
} from "../domain/content";
import type { CourseRole } from "../domain/courses";
import { roundPoints } from "../domain/grades";
import type { AppId } from "../domain/ids";
import { createAppId } from "../domain/ids";
import type { LtiResourceLink } from "../domain/lti";
import {
  type CountedExercise,
  countedExercises,
  manifestEntry,
} from "../domain/random-blocks";
import type { Timestamp } from "../domain/time";
import { isTimestamp, timestampNow } from "../domain/time";
import { deferred } from "../i18n/deferred";
import type { TranslatableMessage } from "../i18n/translator";
import {
  adjustmentsForUser,
  assignmentInCourse,
  assignmentsAsAppliedTo,
} from "./assignment-lookup";
import type { AuthenticatedActor } from "./auth";
import {
  requireCourseRole,
  requireCourseStaff,
  requireInstructor,
} from "./authorization";
import {
  ContentArtifactError,
  contentArtifactFromRevision,
} from "./content/artifact";
import {
  AppHttpError,
  assignmentNotFound,
  badRequest,
  contentRevisionNotFound,
} from "./errors";
import { GradebookService } from "./gradebook";
import {
  assignmentAsAppliedTo,
  attemptActivity,
  effectiveAssignmentPolicy,
} from "./policies";
import { studentArtifact, undrawnExercises } from "./random-blocks";
import type { AppStores } from "./stores";

const ASSIGNMENT_TITLE_MAX_LENGTH = 200;
const ASSIGNMENT_DESCRIPTION_MAX_LENGTH = 4000;
const ASSIGNMENT_MAX_ATTEMPTS_LIMIT = 100;
const ASSIGNMENT_TIME_LIMIT_MINUTES_LIMIT = 7 * 24 * 60;
const ASSIGNMENT_CORRECTION_NOTE_MAX_LENGTH = 2000;
const ASSIGNMENT_EXERCISE_ID_MAX_LENGTH = 200;

export interface AssignmentServiceOptions {
  readonly now?: () => Date;
  readonly stores: AppStores;
}

export interface CreateAssignmentCommand {
  readonly availableFrom?: string | null;
  readonly availableUntil?: string | null;
  readonly assessmentMode?: Assignment["assessmentMode"] | null;
  readonly contentRevisionId: AppId;
  readonly description?: string | null;
  readonly displayOrder?: number | null;
  readonly dueAt?: string | null;
  /**
   * The timestamp itself. Read directly when no {@link CreateAssignmentCommand.gradesVisibility}
   * accompanies it — that is the shape the API has always accepted, where a
   * missing value means "not released" — and read as the time to schedule when
   * one does.
   */
  readonly gradesVisibleAt?: string | null;
  readonly gradesVisibility?: string | null;
  readonly listed?: boolean | null;
  readonly maxAttempts?: number | null;
  readonly timeLimitMinutes?: number | null;
  readonly title: string;
  /**
   * One of {@link WorkVisibility}. Omitted, a new assignment takes
   * `with_grades` and an edit keeps what the assignment has — an API caller
   * that predates the setting must not reset it by saving something else.
   */
  readonly workVisibility?: string | null;
  /** The time to open the work at; read only under `scheduled`. */
  readonly workVisibleAt?: string | null;
}

export type UpdateAssignmentCommand = CreateAssignmentCommand;

/**
 * The subset of assignment properties an instructor may change after the
 * assignment is published: scheduling, presentation, and when students may
 * read back their work. Content (`contentRevisionId`) has its own controlled
 * path (repointing), grade visibility has the release control, and the
 * assessment mode stays frozen — changing any of those on a live assignment
 * would invalidate existing work. Work visibility touches no score and no
 * passback, so it stays open: "never" is often a choice to revisit once every
 * section has sat the exam.
 */
export type UpdatePublishedSettingsCommand = Pick<
  CreateAssignmentCommand,
  | "availableFrom"
  | "availableUntil"
  | "description"
  | "displayOrder"
  | "dueAt"
  | "listed"
  | "maxAttempts"
  | "timeLimitMinutes"
  | "title"
  | "workVisibility"
  | "workVisibleAt"
>;

export interface RepointPublishedAssignmentCommand {
  readonly contentRevisionId: AppId;
  readonly note?: string | null;
}

export interface ExcuseAssignmentExerciseCommand {
  readonly exerciseId: string;
  readonly reason?: string | null;
}

export interface LatePolicyCommand {
  readonly graceMinutes?: number | null;
  readonly kind: AssignmentLatePolicy["kind"];
  readonly maxPercentPenalty?: number | null;
  readonly percentPenalty?: number | null;
}

export interface AssignmentOverrideCommand {
  readonly availableFrom?: string | null;
  readonly availableUntil?: string | null;
  readonly dueAt?: string | null;
  readonly maxAttempts?: number | null;
  readonly timeLimitMinutes?: number | null;
  readonly userId: AppId;
}

/**
 * What the instructor's page shows beside the assignment itself: the
 * corrections in force and whether any grade already stands on the work.
 */
export interface AssignmentCorrections {
  /**
   * Whether any evaluation already stands on a student's work — what the
   * correction form's advisory is about, read from the evaluations themselves
   * rather than from the passback ledger, which records only what an LMS was
   * last told. A draft has none.
   */
  readonly gradedWorkExists: boolean;
  readonly latePolicy: AssignmentLatePolicy | null;
  /** Every student's override on this assignment, at most one each. */
  readonly overrides: readonly AssignmentOverride[];
  /**
   * How many students hold an attempt that is not voided — those an
   * unpublish would have to reset. A draft has none.
   */
  readonly studentsWithLiveAttempts: number;
  /**
   * Whether any attempt exists, voided ones included. A draft can hold
   * attempts once an unpublish has reset them, and their record stays
   * reachable from the page.
   */
  readonly attemptsExist: boolean;
  /** The LMS activities that open this assignment, oldest first. */
  readonly lmsActivities: readonly LtiResourceLink[];
  /**
   * Whether a reset here can reach an LMS gradebook: a graded assignment
   * with a line item to send its scores to.
   */
  readonly syncsToLms: boolean;
}

export interface AssignmentDetail {
  readonly artifact: CompiledContentArtifact;
  /**
   * Set only when the stored artifact could not be read, and only on the
   * instructor's own page — the English diagnosis from
   * {@link ContentArtifactError}, so the page can say what is wrong where the
   * content would have been. When it is set, `artifact` is an empty stand-in
   * and means nothing; when it is absent, `artifact` is the real thing.
   */
  readonly artifactDefect?: string;
  readonly assignment: Assignment;
  readonly contentItem: ContentItem;
  readonly contentRevision: ContentRevision;
  readonly contentVersions: readonly AssignmentContentVersion[];
  readonly exerciseExcuses: readonly AssignmentExerciseExcuse[];
}

/**
 * What a student sees before a graded attempt begins, beyond the assignment's
 * own dates and limits: how big it is and what lateness costs. Read before
 * the content is withheld, so the size of the work can be said without
 * showing any of it.
 */
export interface AssignmentBriefing {
  /**
   * The exercises that count: the manifest's, less the excused ones. Their
   * number is the briefing's question count, and the open attempt's line
   * counts its answers among them.
   */
  readonly exercises: readonly CountedExercise[];
  /** What those exercises are worth together. */
  readonly points: number;
  /** Whether scores are out already (`gradesReleased`), as of the read. */
  readonly gradesReleased: boolean;
  readonly latePolicy: AssignmentLatePolicy | null;
}

/** {@link AssignmentDetail} for a student, with the briefing's facts. */
export interface StudentAssignmentDetail extends AssignmentDetail {
  readonly briefing: AssignmentBriefing;
}

function briefingSize(
  detail: AssignmentDetail,
): Pick<AssignmentBriefing, "exercises" | "points"> {
  const excused = new Set(
    detail.exerciseExcuses
      .filter((excuse) => excuse.status === "excused")
      .map((excuse) => excuse.exerciseId),
  );
  const exercises = countedExercises(
    detail.artifact.manifest.map(manifestEntry),
  ).filter((exercise) => !excused.has(exercise.id));

  return {
    exercises,
    points: roundPoints(
      exercises.reduce((total, exercise) => total + exercise.points, 0),
    ),
  };
}

function normalizeTitle(title: string): string {
  return title.trim();
}

function normalizeDescription(
  description: string | null | undefined,
): string {
  return description?.trim() ?? "";
}

function normalizeCorrectionNote(note: string | null | undefined): string {
  const normalized = note?.trim() ?? "";

  if (normalized.length > ASSIGNMENT_CORRECTION_NOTE_MAX_LENGTH) {
    throw badRequest(
      "invalid_assignment_correction_note",
      deferred.i18n.t("Correction notes must be 2000 characters or fewer."),
    );
  }

  return normalized;
}

function normalizeExerciseId(value: string): string {
  const normalized = value.trim();

  if (
    normalized.length === 0 ||
    normalized.length > ASSIGNMENT_EXERCISE_ID_MAX_LENGTH
  ) {
    throw badRequest(
      "invalid_exercise_id",
      deferred.i18n.t("Exercise IDs must be between 1 and 200 characters."),
    );
  }

  return normalized;
}

function normalizeTimestamp(
  value: string | null | undefined,
  fieldName: string,
): Timestamp | null {
  if (value === undefined || value === null || value.trim().length === 0) {
    return null;
  }

  const normalized = value.trim();

  if (!isTimestamp(normalized)) {
    throw badRequest(
      `invalid_assignment_${fieldName}`,
      deferred.i18n.t("Assignment timestamps must be ISO UTC timestamps."),
    );
  }

  return normalized;
}

function assertTitle(title: string): void {
  if (title.length === 0 || title.length > ASSIGNMENT_TITLE_MAX_LENGTH) {
    throw badRequest(
      "invalid_assignment_title",
      deferred.i18n.t(
        "Assignment title must be between 1 and 200 characters.",
      ),
    );
  }
}

function assertDescription(description: string): void {
  if (description.length > ASSIGNMENT_DESCRIPTION_MAX_LENGTH) {
    throw badRequest(
      "invalid_assignment_description",
      deferred.i18n.t(
        "Assignment description must be 4000 characters or less.",
      ),
    );
  }
}

function assertTimestampOrder(
  availableFrom: Timestamp | null,
  dueAt: Timestamp | null,
  availableUntil: Timestamp | null,
): void {
  if (availableFrom !== null && availableUntil !== null) {
    if (availableFrom >= availableUntil) {
      throw badRequest(
        "invalid_assignment_availability",
        deferred.i18n.t("Available-from must be before available-until."),
      );
    }
  }

  if (dueAt !== null && availableUntil !== null && dueAt > availableUntil) {
    throw badRequest(
      "invalid_assignment_due_at",
      deferred.i18n.t("Due time cannot be after available-until."),
    );
  }
}

function contentItemNotFound(): AppHttpError {
  return new AppHttpError(
    404,
    "content_item_not_found",
    deferred.i18n.t("The content item was not found."),
  );
}

/**
 * A structurally valid artifact stripped of its content: no document nodes and
 * an empty exercise manifest. Used to withhold the questions of a graded
 * assignment until the student has an active attempt, so they can't be read
 * ahead of time through either the rendered page or the JSON endpoint (both
 * derive everything they expose from the artifact).
 */
function withheldContentArtifact(
  artifact: CompiledContentArtifact,
): CompiledContentArtifact {
  // Built field-by-field rather than spread so authored material can never
  // ride along: the `css` stylesheet in particular can carry authored text
  // in `content:` rules.
  return {
    componentRegistryVersion: artifact.componentRegistryVersion,
    document: { ...artifact.document, nodes: [] },
    manifest: [],
    manifestVersion: artifact.manifestVersion,
    sourceProfile: artifact.sourceProfile,
  };
}

/**
 * The stand-in for an artifact that could not be read at all: structurally
 * valid, and empty. It exists so the instructor's page can render everything
 * that is not the content — the record, the schedule, and above all the control
 * that repoints the assignment at a different revision.
 *
 * That control is the whole point. Reading an assignment renders its artifact,
 * so before this an instructor whose assignment held a bad artifact could not
 * open the one page that could repair it: they were locked out by the defect,
 * with a 500 that named neither the assignment nor the revision.
 */
function unreadableContentArtifact(): CompiledContentArtifact {
  return {
    componentRegistryVersion: "",
    document: { nodes: [], profile: "carnap-markdown-v1" },
    manifest: [],
    manifestVersion: 1,
    sourceProfile: "carnap-markdown-v1",
  };
}

function normalizeAssessmentMode(
  value: Assignment["assessmentMode"] | null | undefined,
): Assignment["assessmentMode"] {
  if (value === undefined || value === null) {
    return "graded";
  }

  if (value !== "none" && value !== "practice" && value !== "graded") {
    throw badRequest(
      "invalid_assessment_mode",
      deferred.i18n.t("Assessment mode must be none, practice, or graded."),
    );
  }

  return value;
}

function normalizeGradesVisibility(
  value: string | null | undefined,
): GradesVisibility | null {
  if (value === undefined || value === null || value.trim().length === 0) {
    return null;
  }

  const normalized = value.trim();

  if (
    normalized !== "immediate" &&
    normalized !== "manual" &&
    normalized !== "scheduled"
  ) {
    throw badRequest(
      "invalid_assignment_grades_visibility",
      deferred.i18n.t(
        "Grade visibility must be immediate, manual, or scheduled.",
      ),
    );
  }

  return normalized;
}

/**
 * When this assignment's grades become visible, as a stored timestamp.
 *
 * Three named choices collapse to one nullable column, which is why the choice
 * is resolved here rather than in the form: `immediate` needs the clock, and
 * only the service has one. A command that names no choice keeps the older
 * reading — whatever timestamp it carries — so an API caller that has always
 * sent `gradesVisibleAt` alone is unaffected. Sending neither means "manual" on
 * a graded assignment, as it always has, and "immediate" on practice, which
 * showed its scores at once for as long as it had no release of its own. A
 * reading has no grades, and stores no release.
 *
 * `scheduled` with nothing to schedule is refused rather than quietly demoted to
 * "never", which is the mistake the whole control exists to stop.
 */
function resolveGradesVisibleAt(
  command: Pick<
    CreateAssignmentCommand,
    "gradesVisibleAt" | "gradesVisibility"
  >,
  mode: AssessmentMode,
  now: Timestamp,
): Timestamp | null {
  if (!hasGradeRelease(mode)) {
    return null;
  }

  const at = normalizeTimestamp(command.gradesVisibleAt, "grades_visible_at");
  const visibility =
    normalizeGradesVisibility(command.gradesVisibility) ??
    (at === null && mode === "practice" ? "immediate" : null);

  switch (visibility) {
    case "immediate":
      return now;
    case "manual":
      return null;
    case "scheduled":
      if (at === null) {
        throw badRequest(
          "invalid_assignment_grades_visibility",
          deferred.i18n.t(
            "Give the time when grades become visible, or choose another option.",
          ),
        );
      }

      return at;
    case null:
      return at;
  }
}

const DEFAULT_WORK_VISIBILITY: Pick<
  Assignment,
  "workVisibility" | "workVisibleAt"
> = { workVisibility: "with_grades", workVisibleAt: null };

function normalizeWorkVisibility(
  value: string | null | undefined,
): WorkVisibility | null {
  if (value === undefined || value === null || value.trim().length === 0) {
    return null;
  }

  const normalized = value.trim();

  if (
    normalized !== "immediate" &&
    normalized !== "never" &&
    normalized !== "scheduled" &&
    normalized !== "with_grades"
  ) {
    throw badRequest(
      "invalid_assignment_work_visibility",
      deferred.i18n.t(
        "Submitted work visibility must be with_grades, immediate, never, or scheduled.",
      ),
    );
  }

  return normalized;
}

/**
 * The work-visibility pair to store, or `current` when the command names no
 * choice. A time is kept only under `scheduled`, which refuses to go without
 * one, as the grade schedule does.
 */
function resolveWorkVisibility(
  command: Pick<CreateAssignmentCommand, "workVisibility" | "workVisibleAt">,
  current: Pick<Assignment, "workVisibility" | "workVisibleAt">,
): Pick<Assignment, "workVisibility" | "workVisibleAt"> {
  const visibility = normalizeWorkVisibility(command.workVisibility);

  if (visibility === null) {
    return {
      workVisibility: current.workVisibility,
      workVisibleAt: current.workVisibleAt,
    };
  }

  if (visibility !== "scheduled") {
    return { workVisibility: visibility, workVisibleAt: null };
  }

  const at = normalizeTimestamp(command.workVisibleAt, "work_visible_at");

  if (at === null) {
    throw badRequest(
      "invalid_assignment_work_visibility",
      deferred.i18n.t(
        "Give the time when submitted work becomes visible, or choose another option.",
      ),
    );
  }

  return { workVisibility: visibility, workVisibleAt: at };
}

function normalizeDisplayOrder(value: number | null | undefined): number {
  if (value === undefined || value === null) {
    return 0;
  }

  if (!Number.isInteger(value) || value < 0) {
    throw badRequest(
      "invalid_display_order",
      deferred.i18n.t("Display order must be a non-negative integer."),
    );
  }

  return value;
}

/**
 * The whole sentence comes from the caller, not an English noun phrase spliced
 * into a template here: a fragment like "Late policy" would reach the catalog on
 * its own, with this sentence's English word order already baked in.
 */
function gradedOnly(
  assignment: Assignment,
  message: TranslatableMessage,
): void {
  if (assignment.assessmentMode === "graded") {
    return;
  }

  throw badRequest("assignment_not_graded", message);
}

function normalizeMaxAttempts(value: number | null | undefined): number {
  if (value === undefined || value === null) {
    return 1;
  }

  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > ASSIGNMENT_MAX_ATTEMPTS_LIMIT
  ) {
    throw badRequest(
      "invalid_assignment_max_attempts",
      deferred.i18n.t("Max attempts must be an integer between 1 and 100."),
    );
  }

  return value;
}

function normalizeTimeLimitMinutes(
  value: number | null | undefined,
): number | null {
  if (value === undefined || value === null) {
    return null;
  }

  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > ASSIGNMENT_TIME_LIMIT_MINUTES_LIMIT
  ) {
    throw badRequest(
      "invalid_assignment_time_limit_minutes",
      deferred.i18n.t(
        "Time limit must be an integer between 1 and 10080 minutes.",
      ),
    );
  }

  return value;
}

function normalizePercent(value: number | null | undefined): number {
  if (value === undefined || value === null) {
    return 0;
  }

  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw badRequest(
      "invalid_late_policy_percent",
      deferred.i18n.t("Late policy percentages must be between 0 and 100."),
    );
  }

  return value;
}

function normalizeNonNegativeInteger(
  value: number | null | undefined,
  code: string,
): number | null {
  if (value === undefined || value === null) {
    return null;
  }

  if (!Number.isInteger(value) || value < 0) {
    throw badRequest(
      code,
      deferred.i18n.t("Value must be a non-negative integer."),
    );
  }

  return value;
}

function normalizeLatePolicyKind(
  value: string,
): AssignmentLatePolicy["kind"] {
  if (
    value !== "none" &&
    value !== "percent_once_after_due" &&
    value !== "percent_per_day"
  ) {
    throw badRequest(
      "invalid_late_policy_kind",
      deferred.i18n.t("Late policy kind is not supported."),
    );
  }

  return value;
}

export class AssignmentService {
  constructor(private readonly options: AssignmentServiceOptions) {}

  async createDraft(
    actor: AuthenticatedActor,
    courseId: AppId,
    command: CreateAssignmentCommand,
  ): Promise<AssignmentDetail> {
    await requireInstructor(this.options.stores, actor, courseId);

    const nowDate = this.options.now?.() ?? new Date();
    const now = timestampNow(nowDate);
    const title = normalizeTitle(command.title);
    const description = normalizeDescription(command.description);
    const assessmentMode = normalizeAssessmentMode(command.assessmentMode);
    const displayOrder = normalizeDisplayOrder(command.displayOrder);
    const availableFrom = normalizeTimestamp(
      command.availableFrom,
      "available_from",
    );
    const dueAt =
      assessmentMode === "graded"
        ? normalizeTimestamp(command.dueAt, "due_at")
        : null;
    const availableUntil = normalizeTimestamp(
      command.availableUntil,
      "available_until",
    );
    const gradesVisibleAt = resolveGradesVisibleAt(
      command,
      assessmentMode,
      now,
    );
    const workVisibility =
      assessmentMode === "graded"
        ? resolveWorkVisibility(command, DEFAULT_WORK_VISIBILITY)
        : DEFAULT_WORK_VISIBILITY;
    const maxAttempts =
      assessmentMode === "graded"
        ? normalizeMaxAttempts(command.maxAttempts)
        : 1;
    const timeLimitMinutes =
      assessmentMode === "graded"
        ? normalizeTimeLimitMinutes(command.timeLimitMinutes)
        : null;

    assertTitle(title);
    assertDescription(description);
    assertTimestampOrder(availableFrom, dueAt, availableUntil);

    const revision = await this.options.stores.content.getRevision(
      command.contentRevisionId,
    );

    if (revision === null) {
      throw contentRevisionNotFound();
    }

    const { artifact, item } = await this.requireAssignableLesson(
      actor,
      revision,
    );

    const assignment = await this.options.stores.assignments.create({
      assessmentMode,
      displayOrder,
      availableFrom,
      availableUntil,
      contentRevisionId: revision.id,
      courseId,
      createdAt: now,
      createdById: actor.user.id,
      description,
      dueAt,
      gradesVisibleAt,
      id: createAppId(nowDate.getTime()),
      listed: command.listed ?? true,
      maxAttempts,
      timeLimitMinutes,
      title,
      ...workVisibility,
    });

    return {
      artifact,
      assignment,
      contentItem: item,
      contentRevision: revision,
      contentVersions: [],
      exerciseExcuses: [],
    };
  }

  async updateDraft(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    command: UpdateAssignmentCommand,
  ): Promise<AssignmentDetail> {
    await requireInstructor(this.options.stores, actor, courseId);

    const existing = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    if (existing.state !== "draft") {
      throw badRequest(
        "assignment_not_draft",
        deferred.i18n.t("Only draft assignments can be edited."),
      );
    }

    const updatedAt = timestampNow(this.options.now?.() ?? new Date());
    const title = normalizeTitle(command.title);
    const description = normalizeDescription(command.description);
    const assessmentMode = normalizeAssessmentMode(command.assessmentMode);
    const displayOrder = normalizeDisplayOrder(command.displayOrder);
    const availableFrom = normalizeTimestamp(
      command.availableFrom,
      "available_from",
    );
    const dueAt =
      assessmentMode === "graded"
        ? normalizeTimestamp(command.dueAt, "due_at")
        : null;
    const availableUntil = normalizeTimestamp(
      command.availableUntil,
      "available_until",
    );
    // A draft has no work recorded against it, so "immediate" on an edit means
    // the same thing it meant at creation: visible from the moment it is live.
    const gradesVisibleAt = resolveGradesVisibleAt(
      command,
      assessmentMode,
      updatedAt,
    );
    const workVisibility =
      assessmentMode === "graded"
        ? resolveWorkVisibility(command, existing)
        : DEFAULT_WORK_VISIBILITY;
    const maxAttempts =
      assessmentMode === "graded"
        ? normalizeMaxAttempts(command.maxAttempts)
        : 1;
    const timeLimitMinutes =
      assessmentMode === "graded"
        ? normalizeTimeLimitMinutes(command.timeLimitMinutes)
        : null;

    assertTitle(title);
    assertDescription(description);
    assertTimestampOrder(availableFrom, dueAt, availableUntil);

    const revision = await this.options.stores.content.getRevision(
      command.contentRevisionId,
    );

    if (revision === null) {
      throw contentRevisionNotFound();
    }

    await this.requireAssignableLesson(actor, revision);

    const updated = await this.options.stores.assignments.updateDraft({
      assessmentMode,
      displayOrder,
      availableFrom,
      availableUntil,
      contentRevisionId: revision.id,
      description,
      dueAt,
      gradesVisibleAt,
      id: existing.id,
      listed: command.listed ?? true,
      maxAttempts,
      timeLimitMinutes,
      title,
      updatedAt,
      ...workVisibility,
    });

    if (updated === null) {
      throw badRequest(
        "assignment_not_draft",
        deferred.i18n.t("Only draft assignments can be edited."),
      );
    }

    // The same detail a read gives, not a literal with empty lists: a draft
    // can be an unpublished assignment, whose versions and excuses survive
    // the unpublish, and PUT and GET on it must agree.
    return this.detailForAssignment(updated);
  }

  async publish(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
  ): Promise<AssignmentDetail> {
    await requireInstructor(this.options.stores, actor, courseId);

    const existing = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    if (existing.state !== "draft") {
      throw badRequest(
        "assignment_already_published",
        deferred.i18n.t("Only draft assignments can be published."),
      );
    }

    const nowDate = this.options.now?.() ?? new Date();
    const published = await this.options.stores.assignments.publish({
      actorId: actor.user.id,
      contentRevisionId: existing.contentRevisionId,
      id: existing.id,
      publishedAt: timestampNow(nowDate),
      versionId: createAppId(nowDate.getTime()),
    });

    if (published === null) {
      throw assignmentNotFound();
    }

    return this.detailForAssignment(published);
  }

  /**
   * Return a published assignment to draft so it can be edited again. Blocked
   * while any student has an attempt that is not voided, since reverting would
   * strand their work and scores; the instructor resets those first, or asks
   * for `resetAttempts`, which voids them all in the same write. A voided
   * attempt already counts for nothing, so it does not block.
   *
   * The reset is a reset of every one, practice attempts included: those carry
   * no score anywhere but would block the unpublish all the same, and the
   * single-attempt reset is for graded work only.
   */
  async unpublish(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    options: { readonly resetAttempts?: boolean } = {},
  ): Promise<AssignmentDetail> {
    await requireInstructor(this.options.stores, actor, courseId);

    const existing = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    if (existing.state !== "published") {
      throw badRequest(
        "assignment_not_published",
        deferred.i18n.t("Only published assignments can be unpublished."),
      );
    }

    // The store refuses while a live attempt exists, in the same statement
    // that flips the state, so a student beginning one meanwhile cannot slip
    // between a check and the write. A refusal is re-read to say which.
    const now = timestampNow(this.options.now?.() ?? new Date());
    const unpublished = await this.options.stores.assignments.unpublish({
      id: existing.id,
      resetAttempts:
        options.resetAttempts === true
          ? { voidedAt: now, voidedById: actor.user.id }
          : null,
      updatedAt: now,
    });

    if (unpublished === null) {
      const current = await assignmentInCourse(
        this.options.stores,
        courseId,
        assignmentId,
      );

      if (current.state !== "published") {
        throw badRequest(
          "assignment_not_published",
          deferred.i18n.t("Only published assignments can be unpublished."),
        );
      }

      throw badRequest(
        "assignment_has_attempts",
        deferred.i18n.t(
          "Unpublish is blocked once a student has an attempt; reset attempts first.",
        ),
      );
    }

    // As after any reset: the voided work no longer counts, so each student's
    // ledger row is recomputed and any LMS told. Only graded work has one.
    if (unpublished.assignment.assessmentMode === "graded") {
      await this.gradebook().refreshAssignmentScoresForUsers(
        unpublished.assignment,
        [
          ...new Set(
            unpublished.voidedAttempts.map((attempt) => attempt.userId),
          ),
        ],
      );
    }

    return this.detailForAssignment(unpublished.assignment);
  }

  /**
   * Permanently discard a draft assignment. Restricted to drafts no student
   * has made an attempt on: one that was published and unpublished may hold
   * voided attempts, and deleting it would take their submissions with it.
   * Published assignments stay as permanent records and must be unpublished
   * first (which is itself attempt-guarded).
   */
  async deleteDraft(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
  ): Promise<void> {
    await requireInstructor(this.options.stores, actor, courseId);

    const existing = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    if (existing.state !== "draft") {
      throw badRequest(
        "assignment_not_draft",
        deferred.i18n.t("Only draft assignments can be deleted."),
      );
    }

    const deleted = await this.options.stores.assignments.delete({
      id: existing.id,
    });

    if (deleted === null) {
      const current = await assignmentInCourse(
        this.options.stores,
        courseId,
        assignmentId,
      );

      if (current.state !== "draft") {
        throw badRequest(
          "assignment_not_draft",
          deferred.i18n.t("Only draft assignments can be deleted."),
        );
      }

      throw badRequest(
        "assignment_has_attempts",
        deferred.i18n.t(
          "Students made attempts on this assignment while it was published. They are kept, reset ones included, so it cannot be deleted.",
        ),
      );
    }
  }

  async repointPublishedContent(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    command: RepointPublishedAssignmentCommand,
  ): Promise<AssignmentDetail> {
    await requireInstructor(this.options.stores, actor, courseId);

    const existing = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    if (existing.state !== "published") {
      throw badRequest(
        "assignment_not_published",
        deferred.i18n.t("Only published assignments can be repointed."),
      );
    }

    const currentRevision = await this.options.stores.content.getRevision(
      existing.contentRevisionId,
    );

    if (currentRevision === null) {
      throw contentRevisionNotFound();
    }

    const revision = await this.options.stores.content.getRevision(
      command.contentRevisionId,
    );

    if (revision === null) {
      throw contentRevisionNotFound();
    }

    if (revision.itemId !== currentRevision.itemId) {
      throw badRequest(
        "assignment_revision_item_mismatch",
        deferred.i18n.t(
          "Published assignments can only be repointed to a revision of the same content item.",
        ),
      );
    }

    await this.requireAssignableLesson(actor, revision);

    const nowDate = this.options.now?.() ?? new Date();
    const updated = await this.options.stores.assignments.repointPublished({
      actorId: actor.user.id,
      assignmentId: existing.id,
      contentRevisionId: revision.id,
      effectiveAt: timestampNow(nowDate),
      note: normalizeCorrectionNote(command.note),
      versionId: createAppId(nowDate.getTime()),
    });

    if (updated === null) {
      throw assignmentNotFound();
    }

    // The new revision may score the same work differently.
    await this.gradebook().refreshAfterInstructorChange(updated);

    return this.detailForAssignment(updated);
  }

  async updatePublishedSettings(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    command: UpdatePublishedSettingsCommand,
  ): Promise<AssignmentDetail> {
    await requireInstructor(this.options.stores, actor, courseId);

    const existing = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    if (existing.state !== "published") {
      throw badRequest(
        "assignment_not_published",
        deferred.i18n.t(
          "Only published assignments can have their settings edited.",
        ),
      );
    }

    const graded = existing.assessmentMode === "graded";
    const title = normalizeTitle(command.title);
    const description = normalizeDescription(command.description);
    const displayOrder = normalizeDisplayOrder(command.displayOrder);
    const availableFrom = normalizeTimestamp(
      command.availableFrom,
      "available_from",
    );
    const availableUntil = normalizeTimestamp(
      command.availableUntil,
      "available_until",
    );
    const dueAt = graded
      ? normalizeTimestamp(command.dueAt, "due_at")
      : existing.dueAt;
    const maxAttempts = graded
      ? normalizeMaxAttempts(command.maxAttempts)
      : existing.maxAttempts;
    const timeLimitMinutes = graded
      ? normalizeTimeLimitMinutes(command.timeLimitMinutes)
      : existing.timeLimitMinutes;
    const workVisibility = graded
      ? resolveWorkVisibility(command, existing)
      : existing;

    assertTitle(title);
    assertDescription(description);
    assertTimestampOrder(availableFrom, dueAt, availableUntil);

    const updatedAt = timestampNow(this.options.now?.() ?? new Date());
    const updated =
      await this.options.stores.assignments.updatePublishedSettings({
        assignmentId: existing.id,
        availableFrom,
        availableUntil,
        description,
        displayOrder,
        dueAt,
        listed: command.listed ?? true,
        maxAttempts,
        timeLimitMinutes,
        title,
        updatedAt,
        workVisibility: workVisibility.workVisibility,
        workVisibleAt: workVisibility.workVisibleAt,
      });

    if (updated === null) {
      throw badRequest(
        "assignment_not_published",
        deferred.i18n.t(
          "Only published assignments can have their settings edited.",
        ),
      );
    }

    // Due dates feed late penalties and the release date anchors deferred
    // deliveries, so a settings change resyncs the ledger like any other
    // edit and re-anchors what is parked.
    const gradebook = this.gradebook();

    await gradebook.refreshAfterInstructorChange(updated);
    await gradebook.rescheduleDeliveries(updated.id);

    return this.detailForAssignment(updated);
  }

  async setGradeVisibility(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    release: boolean,
  ): Promise<AssignmentDetail> {
    await requireInstructor(this.options.stores, actor, courseId);

    const existing = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    if (existing.state !== "published") {
      throw badRequest(
        "assignment_not_published",
        deferred.i18n.t("Only published assignments can release grades."),
      );
    }

    if (!hasGradeRelease(existing.assessmentMode)) {
      throw badRequest(
        "assignment_not_graded",
        deferred.i18n.t("A reading has no grades to release."),
      );
    }

    const now = timestampNow(this.options.now?.() ?? new Date());
    const updated = await this.options.stores.assignments.setGradesVisibleAt({
      assignmentId: existing.id,
      gradesVisibleAt: release ? now : null,
      updatedAt: now,
    });

    if (updated === null) {
      throw assignmentNotFound();
    }

    // Nothing a score evaluates to changed, only whether it may be sent:
    // deliveries deferred while grades were withheld re-read the release.
    await this.gradebook().rescheduleDeliveries(updated.id);

    return this.detailForAssignment(updated);
  }

  async excuseExercise(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    command: ExcuseAssignmentExerciseCommand,
  ): Promise<AssignmentExerciseExcuse> {
    await requireInstructor(this.options.stores, actor, courseId);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    gradedOnly(
      assignment,
      deferred.i18n.t(
        "Excusing exercises is only available for graded assignments.",
      ),
    );

    if (assignment.state !== "published") {
      throw badRequest(
        "assignment_not_published",
        deferred.i18n.t(
          "Only published assignments can have excused exercises.",
        ),
      );
    }

    const exerciseId = normalizeExerciseId(command.exerciseId);
    const existing = (
      await this.options.stores.assignments.listExerciseExcuses(assignment.id)
    ).find(
      (excuse) =>
        excuse.exerciseId === exerciseId && excuse.status === "excused",
    );

    if (existing !== undefined) {
      return existing;
    }

    const nowDate = this.options.now?.() ?? new Date();
    const excuse = await this.options.stores.assignments.excuseExercise({
      actorId: actor.user.id,
      assignmentId: assignment.id,
      createdAt: timestampNow(nowDate),
      exerciseId,
      id: createAppId(nowDate.getTime()),
      reason: normalizeCorrectionNote(command.reason),
    });

    await this.gradebook().refreshAfterInstructorChange(assignment);

    return excuse;
  }

  /**
   * Counts an excused exercise again. Excusing set no student's work aside, so
   * the scores come back from the evidence already on file; the excuse stays
   * in the ledger, withdrawn.
   *
   * Idempotent, as clearing an override is: an excuse already withdrawn (a
   * second click on a stale page) changes nothing and reports null.
   */
  async reinstateExercise(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    excuseId: AppId,
  ): Promise<AssignmentExerciseExcuse | null> {
    await requireInstructor(this.options.stores, actor, courseId);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );
    const withdrawn =
      await this.options.stores.assignments.withdrawExerciseExcuse({
        actorId: actor.user.id,
        assignmentId: assignment.id,
        excuseId,
        withdrawnAt: timestampNow(this.options.now?.() ?? new Date()),
      });

    if (withdrawn !== null) {
      await this.gradebook().refreshAfterInstructorChange(assignment);
    }

    return withdrawn;
  }

  async listForInstructor(
    actor: AuthenticatedActor,
    courseId: AppId,
  ): Promise<Assignment[]> {
    await requireInstructor(this.options.stores, actor, courseId);

    return this.options.stores.assignments.listForCourse(courseId);
  }

  /**
   * The assignments a teaching assistant grades: everything published,
   * unlisted included, since an unlisted assignment still collects work. Not
   * the drafts — a draft has no submissions, and the settings page that
   * would explain it is an instructor's. Not the student list either, which
   * is the course as applied to one person: a grader's list carries the
   * course's own dates, the way the gradebook does.
   */
  async listForAssistant(
    actor: AuthenticatedActor,
    courseId: AppId,
  ): Promise<Assignment[]> {
    await requireCourseStaff(this.options.stores, actor, courseId);

    return (
      await this.options.stores.assignments.listForCourse(courseId)
    ).filter((assignment) => assignment.state === "published");
  }

  /**
   * `onUnreadableArtifact` is the caller's to choose because being an
   * instructor is not by itself a reason to be shown a broken page: the JSON
   * endpoint and the content document both want the error, and only the two
   * pages that can actually repair the assignment — its record page and its
   * settings editor, neither of which needs the artifact for anything else —
   * ask to be handed the diagnosis instead.
   */
  async getForInstructor(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    onUnreadableArtifact: "describe" | "throw" = "throw",
  ): Promise<AssignmentDetail> {
    await requireInstructor(this.options.stores, actor, courseId);

    return this.detailForAssignment(
      await assignmentInCourse(this.options.stores, courseId, assignmentId),
      onUnreadableArtifact,
    );
  }

  /**
   * Three reads, each over the whole assignment: the page used to ask for
   * each student's override one query at a time.
   */
  async correctionsForInstructor(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
  ): Promise<AssignmentCorrections> {
    await requireInstructor(this.options.stores, actor, courseId);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );
    const published = assignment.state === "published";
    const [overrides, latePolicy, gradedWorkExists, attempts, links] =
      await Promise.all([
        this.options.stores.assignments.listOverridesForScoring({
          assignmentIds: [assignment.id],
        }),
        this.options.stores.assignments.getLatePolicy(assignment.id),
        published
          ? this.options.stores.assessment.hasEvaluatedWork(assignment.id)
          : Promise.resolve(false),
        this.options.stores.assessment.listAttemptsForAssignment(
          assignment.id,
        ),
        this.options.stores.lti.listResourceLinksForAssignment(assignment.id),
      ]);
    const studentsWithLiveAttempts = new Set(
      attempts
        .filter((attempt) => attempt.status !== "voided")
        .map((attempt) => attempt.userId),
    ).size;

    return {
      attemptsExist: attempts.length > 0,
      gradedWorkExists,
      latePolicy,
      lmsActivities: links,
      overrides,
      studentsWithLiveAttempts,
      syncsToLms:
        assignment.assessmentMode === "graded" &&
        links.some((link) => link.agsLineItemUrl !== null),
    };
  }

  async listForStudent(
    actor: AuthenticatedActor,
    courseId: AppId,
  ): Promise<Assignment[]> {
    await requireCourseRole(this.options.stores, actor, courseId, ["member"]);

    // Closed ones included: the view labels each as upcoming, open or closed,
    // and closed ones linger for reference. Each row is the assignment as
    // applied to this student, so a row stays linked when an override keeps
    // their window open past the course's.
    return assignmentsAsAppliedTo(
      this.options.stores,
      courseId,
      actor.user.id,
    );
  }

  /**
   * Resolve a content item to the assignment publishing it in this course:
   * the target of an `item:` link followed from a content document.
   * Instructors can land on drafts (published still wins); everyone else — a
   * TA included, whose `listForAssistant` leaves drafts out for the same
   * reason — resolves published assignments only. When several assignments
   * publish revisions of the same item, listed ones win, then course order
   * (the `listForCourse` ordering: soonest due first, then display order)
   * decides. The returned role lets the route pick the instructor or student
   * assignment page.
   */
  async resolveContentItem(
    actor: AuthenticatedActor,
    courseId: AppId,
    contentItemId: AppId,
  ): Promise<{ assignment: Assignment; role: CourseRole }> {
    const membership = await requireCourseRole(
      this.options.stores,
      actor,
      courseId,
      ["member"],
    );
    const revisionIds = new Set(
      (
        await this.options.stores.content.listRevisionsForItem(contentItemId)
      ).map((revision) => revision.id),
    );
    const candidates = (
      await this.options.stores.assignments.listForCourse(courseId)
    ).filter((assignment) => revisionIds.has(assignment.contentRevisionId));
    const instructor = membership.role === "instructor";
    const pool = instructor
      ? candidates
      : candidates.filter((assignment) => assignment.state === "published");
    const resolved =
      pool.find(
        (assignment) => assignment.state === "published" && assignment.listed,
      ) ??
      pool.find((assignment) => assignment.state === "published") ??
      pool[0];

    if (resolved === undefined) {
      throw new AppHttpError(
        404,
        "content_not_available",
        deferred.i18n.t("This content is not available in this course."),
      );
    }

    return { assignment: resolved, role: membership.role };
  }

  async getForStudent(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
  ): Promise<StudentAssignmentDetail> {
    await requireCourseRole(this.options.stores, actor, courseId, ["member"]);

    const now = timestampNow(this.options.now?.() ?? new Date());
    const stored = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    // The student's own assignment, not the course's: an override that moves
    // their window has to govern whether they may open the page, not merely be
    // recorded next to a decision made without it. Everything downstream — the
    // briefing's dates, attempt allowance, and time limit — reads it from here.
    const [attempts, adjustments] = await Promise.all([
      this.options.stores.assessment.listAttemptsForAssignmentUser(
        stored.id,
        actor.user.id,
      ),
      adjustmentsForUser(this.options.stores, stored, actor.user.id),
    ]);
    const assignment = assignmentAsAppliedTo(stored, adjustments);
    const policy = effectiveAssignmentPolicy(assignment, attempts, now);

    if (!policy.canView) {
      throw assignmentNotFound();
    }

    const graded = assignment.assessmentMode === "graded";
    const [detail, latePolicy] = await Promise.all([
      this.detailForAssignment(assignment),
      // Only graded work is ever late.
      graded
        ? this.options.stores.assignments.getLatePolicy(assignment.id)
        : null,
    ]);
    const briefing = {
      ...briefingSize(detail),
      gradesReleased: gradesReleased(assignment, now),
      latePolicy,
    };
    const activity = attemptActivity(attempts, now);
    const contentReleased = !graded || activity.activeAttempt !== null;

    if (contentReleased) {
      return {
        ...detail,
        artifact: await this.artifactForStudent(
          assignment,
          detail.artifact,
          actor.user.id,
          attempts,
          activity.activeAttempt,
        ),
        briefing,
      };
    }

    return {
      ...detail,
      artifact: withheldContentArtifact(detail.artifact),
      briefing,
    };
  }

  /**
   * The lesson as one student is given it: of each random block, the exercise
   * their open attempt drew. Practice opens its attempt as the page is
   * viewed, so a student with none open is shown what the next will draw. A
   * reading has no attempts to draw for, and shows everything.
   */
  private async artifactForStudent(
    assignment: Assignment,
    artifact: CompiledContentArtifact,
    userId: AppId,
    attempts: readonly Attempt[],
    open: Attempt | null,
  ): Promise<CompiledContentArtifact> {
    if (artifact.manifest.every((item) => item.randomBlock === undefined)) {
      return artifact;
    }

    if (assignment.assessmentMode === "none") {
      return studentArtifact(artifact, new Set());
    }

    const submissions =
      open === null
        ? []
        : await this.options.stores.assessment.listSubmissionsForAttempt(
            open.id,
          );

    return studentArtifact(
      artifact,
      await undrawnExercises(artifact.manifest, {
        answered: submissions.flatMap(({ exerciseId }) => exerciseId ?? []),
        assignmentId: assignment.id,
        ordinal:
          open?.ordinal ??
          Math.max(0, ...attempts.map((attempt) => attempt.ordinal)) + 1,
        userId,
      }),
    );
  }

  async upsertLatePolicy(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    command: LatePolicyCommand,
  ): Promise<AssignmentLatePolicy> {
    await requireInstructor(this.options.stores, actor, courseId);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );
    gradedOnly(
      assignment,
      deferred.i18n.t(
        "Late policy is only available for graded assignments.",
      ),
    );

    const nowDate = this.options.now?.() ?? new Date();
    const now = timestampNow(nowDate);
    const percentPenalty = normalizePercent(command.percentPenalty);
    const maxPercentPenalty =
      command.maxPercentPenalty === undefined ||
      command.maxPercentPenalty === null
        ? 100
        : normalizePercent(command.maxPercentPenalty);

    const policy = await this.options.stores.assignments.upsertLatePolicy({
      assignmentId: assignment.id,
      createdById: actor.user.id,
      graceMinutes:
        normalizeNonNegativeInteger(
          command.graceMinutes,
          "invalid_late_policy_grace",
        ) ?? 0,
      kind: normalizeLatePolicyKind(command.kind),
      maxPercentPenalty,
      now,
      percentPenalty,
    });

    await this.gradebook().refreshAfterInstructorChange(assignment);

    return policy;
  }

  async upsertOverride(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    command: AssignmentOverrideCommand,
  ): Promise<AssignmentOverride> {
    await requireInstructor(this.options.stores, actor, courseId);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );
    gradedOnly(
      assignment,
      deferred.i18n.t("Overrides are only available for graded assignments."),
    );

    // An override is a student's own schedule, so it is set only for someone
    // the assignment is set for: a staff member's attempts follow no schedule,
    // and a row for a stranger would sit in the roster naming nobody.
    const membership = await this.options.stores.courses.getMembership(
      courseId,
      command.userId,
    );

    if (membership?.role !== "student") {
      throw new AppHttpError(
        404,
        "student_not_found",
        deferred.i18n.t("That person is not a student in this course."),
      );
    }

    const nowDate = this.options.now?.() ?? new Date();
    const now = timestampNow(nowDate);

    const override = await this.options.stores.assignments.upsertOverride({
      assignmentId: assignment.id,
      availableFrom: normalizeTimestamp(
        command.availableFrom,
        "override_available_from",
      ),
      availableUntil: normalizeTimestamp(
        command.availableUntil,
        "override_available_until",
      ),
      createdById: actor.user.id,
      dueAt: normalizeTimestamp(command.dueAt, "override_due_at"),
      id: createAppId(nowDate.getTime()),
      maxAttempts: normalizeNonNegativeInteger(
        command.maxAttempts,
        "invalid_override_max_attempts",
      ),
      now,
      timeLimitMinutes: normalizeNonNegativeInteger(
        command.timeLimitMinutes,
        "invalid_override_time_limit",
      ),
      userId: command.userId,
    });

    await this.gradebook().refreshAfterInstructorChange(
      assignment,
      override.userId,
    );

    return override;
  }

  /**
   * The same override as {@link upsertOverride}, with the student named the
   * way the page's picker names one: by the address on their account.
   */
  async upsertOverrideByEmail(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    command: Omit<AssignmentOverrideCommand, "userId"> & {
      readonly email: string;
    },
  ): Promise<AssignmentOverride> {
    await requireInstructor(this.options.stores, actor, courseId);

    const email = command.email.trim().toLowerCase();
    const user =
      email.length === 0
        ? null
        : await this.options.stores.users.getByEmail(email);

    if (user === null) {
      throw new AppHttpError(
        404,
        "student_not_found",
        deferred.i18n.t("No student in this course has that email address."),
      );
    }

    const { email: _email, ...fields } = command;

    return this.upsertOverride(actor, courseId, assignmentId, {
      ...fields,
      userId: user.id,
    });
  }

  /**
   * Puts a student back on the assignment's own schedule. Blanking every
   * field of an override does the same, but leaves a record the roster still
   * lists as an override; this removes it. Not limited to graded assignments
   * as setting one is: a record that exists should always be removable.
   *
   * Idempotent: clearing a student who has none changes nothing and reports
   * false, so a second click on a stale page is not an error.
   */
  async clearOverride(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    userId: AppId,
  ): Promise<boolean> {
    await requireInstructor(this.options.stores, actor, courseId);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );
    const cleared = await this.options.stores.assignments.deleteOverride(
      assignment.id,
      userId,
    );

    if (cleared) {
      await this.gradebook().refreshAfterInstructorChange(assignment, userId);
    }

    return cleared;
  }

  /**
   * The checks every path that points an assignment at a revision makes: the
   * item exists, the actor owns it, and it is a lesson.
   *
   * The last is why this is a method and not three copies of two lines. A
   * content item can also hold MM0 — a theory an instructor hosts for their
   * lessons to name — and a theory has no document to render, no manifest, and
   * no exercises. Pointing an assignment at one would not fail here; it would
   * fail much later and much worse, as a 500 from the artifact read boundary
   * on the attempt page, or as a gradebook column whose denominator is zero.
   * The pickers do not offer one, but the JSON API takes whatever id it is
   * given, so the refusal belongs where the id is resolved.
   *
   * The artifact is read here too, before anything is written, so a revision
   * whose stored form will not parse is refused rather than pointed at. The
   * pickers used to grey such a revision out, at the price of loading every
   * artifact in the author's library to draw a select; this is the same
   * promise — a working assignment is never handed a lesson nobody can open —
   * kept at the one place every path goes through, over one artifact.
   */
  private async requireAssignableLesson(
    actor: AuthenticatedActor,
    revision: ContentRevision,
  ): Promise<{ artifact: CompiledContentArtifact; item: ContentItem }> {
    const item = await this.options.stores.content.getItem(revision.itemId);

    // Somebody else's item is a miss here for the reason it is one in
    // `ContentService.getItem`: naming an id is not a capability, and a
    // refusal that distinguishes "not yours" from "no such thing" is an
    // existence oracle whether it is reached by reading or by writing.
    if (item === null || item.ownerUserId !== actor.user.id) {
      throw contentItemNotFound();
    }

    if (item.sourceFormat !== "markdown") {
      throw badRequest(
        "assignment_content_not_a_lesson",
        deferred.i18n.t(
          "That content item is a theory, not a lesson. An assignment can only be set on a lesson.",
        ),
      );
    }

    return { artifact: contentArtifactFromRevision(revision), item };
  }

  /**
   * The ledger writer the instructor's changes share. Built per call rather
   * than held, like the submission and manual-grading services do, so this
   * service stays a bag of stores and a clock.
   */
  private gradebook(): GradebookService {
    return new GradebookService({
      now: this.options.now,
      stores: this.options.stores,
    });
  }

  /**
   * `onUnreadableArtifact` decides what an artifact that will not parse means
   * here. It is `throw` everywhere by default, because a page that quietly
   * renders an empty lesson is worse than an error: a student sees an
   * assignment with nothing in it and no reason to doubt that, and grading
   * computed from an empty manifest is a wrong number rather than a failure.
   * The one caller that passes `describe` is the instructor's own page, where
   * the alternative is not seeing anything at all — see
   * {@link unreadableContentArtifact}.
   */
  private async detailForAssignment(
    assignment: Assignment,
    onUnreadableArtifact: "describe" | "throw" = "throw",
  ): Promise<AssignmentDetail> {
    const revision = await this.options.stores.content.getRevision(
      assignment.contentRevisionId,
    );

    if (revision === null) {
      throw contentRevisionNotFound();
    }

    const item = await this.options.stores.content.getItem(revision.itemId);

    if (item === null) {
      throw contentItemNotFound();
    }

    const [contentVersions, exerciseExcuses] = await Promise.all([
      this.options.stores.assignments.listContentVersions(assignment.id),
      this.options.stores.assignments.listExerciseExcuses(assignment.id),
    ]);

    const base = {
      assignment,
      contentItem: item,
      contentRevision: revision,
      contentVersions,
      exerciseExcuses,
    };

    try {
      return { ...base, artifact: contentArtifactFromRevision(revision) };
    } catch (error) {
      if (
        onUnreadableArtifact === "throw" ||
        !(error instanceof ContentArtifactError)
      ) {
        throw error;
      }

      return {
        ...base,
        artifact: unreadableContentArtifact(),
        artifactDefect: error.defect,
      };
    }
  }
}
