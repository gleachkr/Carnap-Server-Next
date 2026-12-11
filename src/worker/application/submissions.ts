import {
  type AttemptStatus,
  type Evaluation,
  effectiveEvaluation,
  evaluationVerdict,
  type Submission,
  type ViewerEvaluation,
} from "../domain/assessment";
import { type Assignment, workReleased } from "../domain/assignments";
import type {
  AnswerEnvelope,
  AutomaticEvaluationStatus,
  CompiledContentArtifact,
  ExerciseAnswerReview,
  ExerciseManifestItem,
  ExerciseReviewAudience,
  NormalizedAnswer,
} from "../domain/content";
import {
  exerciseScoreVisible,
  gradesWithheld,
  resolveExerciseExam,
  studentEvaluation,
  verdictSealed,
  viewerEvaluation,
} from "../domain/feedback";
import type { AppId } from "../domain/ids";
import { createAppId } from "../domain/ids";
import { assertJsonValue, type JsonValue } from "../domain/json";
import type { RandomBlock } from "../domain/random-blocks";
import { type Timestamp, timestampNow } from "../domain/time";
import { exercisePromptHtml } from "../exercise-kit/assessment";
import { deferred } from "../i18n/deferred";
import type { Translator } from "../i18n/translator";
import {
  assignmentInCourse,
  effectiveAssignmentForUser,
} from "./assignment-lookup";
import type { AuthenticatedActor } from "./auth";
import { requireCourseRole, requireCourseStaff } from "./authorization";
import {
  contentArtifactFromRevision,
  manifestPointsOf,
} from "./content/artifact";
import {
  createDefaultExerciseRegistry,
  type ExerciseRegistry,
} from "./content/registry";
import {
  AppHttpError,
  attemptNotFound,
  badRequest,
  contentRevisionNotFound,
} from "./errors";
import { GradebookService, groupBy } from "./gradebook";
import { effectiveSubmissionPolicy, isActiveAttempt } from "./policies";
import { undrawnExercises } from "./random-blocks";
import type { AppStores } from "./stores";

export interface SubmissionServiceOptions {
  readonly exerciseRegistry?: ExerciseRegistry;
  readonly now?: () => Date;
  readonly stores: AppStores;
}

export interface SubmitAnswerCommand {
  readonly answer: AnswerEnvelope;
  readonly exerciseId: string;
  readonly idempotencyKey: string | null;
}

export interface SubmissionResult {
  readonly evaluation: ViewerEvaluation | null;
  readonly idempotent: boolean;
  readonly policy: ReturnType<typeof effectiveSubmissionPolicy>;
  readonly recorded: true;
  readonly submission: Submission;
}

/**
 * The outcome of an autograded answer that was checked but not stored:
 * outside exam exercises, only fully correct work is recorded, so the
 * student is free to keep working until the checker accepts it.
 */
export interface SubmissionCheckResult {
  /**
   * What the checker made of the work it then threw away — absent where the
   * exercise says nothing, since the refusal is the whole message there.
   *
   * The numbers travel with the same seal as a recorded evaluation's: they are
   * a grade whichever branch produced them, and this branch used to be reached
   * only when nothing was being withheld, so it had never had to be careful.
   */
  readonly check?: {
    readonly maxScore: number | null;
    readonly score: number | null;
    readonly status: AutomaticEvaluationStatus;
  };
  readonly policy: ReturnType<typeof effectiveSubmissionPolicy>;
  readonly recorded: false;
}

export type SubmitAnswerResult = SubmissionResult | SubmissionCheckResult;

export interface SubmissionHistoryEntry {
  readonly attemptId: AppId;
  readonly answerReview: ExerciseAnswerReview | null;
  readonly evaluation: ViewerEvaluation | null;
  /**
   * What the exercise is worth, as its author declared it — what a hand grade
   * is out of unless the grader says otherwise. Null where the exercise is no
   * longer in the assignment's content, which is the one case nothing can
   * answer it.
   */
  readonly nominalPoints: number | null;
  /**
   * The exercise's title, as its author wrote it — what a student knows it by,
   * where the id is only what the grader keys on. Null for an untitled
   * exercise, and for one no longer in the assignment's content.
   */
  readonly exerciseTitle: string | null;
  /**
   * The exercise's prompt, rendered HTML, so a result reads with the question
   * it answers. Null for an exercise without one, and for one no longer in the
   * assignment's content.
   */
  readonly exercisePromptHtml: string | null;
  readonly submission: Submission;
}

/** A review-queue entry: a history entry, and the attempt it came from. */
export interface InstructorSubmissionEntry extends SubmissionHistoryEntry {
  readonly attemptOrdinal: number;
  /**
   * The attempt was reset. Its work stays on file, but counts toward no grade,
   * so there is nothing to review and nothing to grade.
   */
  readonly attemptVoided: boolean;
  /**
   * The submission bears on the student's score: it is the try the score
   * takes this exercise's points from, or the latest try, still waiting for a
   * grade. False for every other try, and for a reset attempt's work.
   */
  readonly counts: boolean;
}

/** An exercise of the review queue's lesson, as the lesson names it. */
export interface QueueExercise {
  /** The random block the exercise is one of; null for one on its own. */
  readonly block: Pick<RandomBlock, "id" | "title"> | null;
  readonly id: string;
  /** The author's title; null for an untitled exercise. */
  readonly title: string | null;
}

export interface InstructorSubmissionQueue {
  readonly entries: readonly InstructorSubmissionEntry[];
  /** The assignment's exercises, in the order the lesson asks them. */
  readonly exercises: readonly QueueExercise[];
}

export interface StudentAttemptResult {
  readonly entries: readonly SubmissionHistoryEntry[];
  readonly ordinal: number;
  readonly status: AttemptStatus;
}

/**
 * An attempt staff reset: the student is told it happened and when, and shown
 * none of its work, which no longer counts.
 */
export interface StudentResetAttempt {
  readonly ordinal: number;
  readonly resetAt: Timestamp;
}

export interface StudentAssignmentResults {
  readonly attempts: readonly StudentAttemptResult[];
  readonly resetAttempts: readonly StudentResetAttempt[];
  readonly released: boolean;
  /**
   * Whether the entries carry the work: prompts, answers, and comments. When
   * false they carry only each exercise's name and verdict — the assignment's
   * work visibility is holding the rest back (see `workReleased`).
   */
  readonly workReleased: boolean;
  /**
   * Whether withheld work is due to be shown later — with the grades, or at a
   * scheduled time — which is what the page says out loud. Under `never` it
   * says nothing: a standing notice that the work is being kept back reads as
   * something gone wrong, or a promise, when it is simply how this assignment
   * is run.
   */
  readonly workToCome: boolean;
}

/**
 * A history entry with the work taken out, for a student whose assignment is
 * withholding it: the exercise's name and its verdict stay, numbers included
 * once grades are out, and everything that would let the work be passed on —
 * the prompt, the answer and its review, the evaluation's result with any
 * instructor comment in it — goes.
 */
function withoutWork(entry: SubmissionHistoryEntry): SubmissionHistoryEntry {
  return {
    ...entry,
    answerReview: null,
    evaluation:
      entry.evaluation === null
        ? null
        : { ...entry.evaluation, result: null },
    exercisePromptHtml: null,
    submission: { ...entry.submission, answer: null },
  };
}

function exerciseNotFound(): AppHttpError {
  return new AppHttpError(
    404,
    "exercise_not_found",
    deferred.i18n.t("The exercise was not found in this assignment."),
  );
}

/**
 * An answer to an exercise of a random block that the attempt was not given:
 * one a correction to the lesson has since taken from it, or was never shown.
 */
function exerciseNotDrawn(): AppHttpError {
  return new AppHttpError(
    400,
    "exercise_not_drawn",
    deferred.i18n.t(
      "This assignment has been updated since you began this attempt. Please reload the page to see the changes.",
    ),
  );
}

function submitDenied(reason: string): AppHttpError {
  return new AppHttpError(
    403,
    reason,
    deferred.i18n.t("A submission cannot be accepted for this attempt."),
  );
}

/**
 * A reading records nothing — no attempts, no submissions, no evaluations, no
 * scores. Its exercises are still fully interactive and still check themselves
 * locally; they simply have nowhere to submit to.
 *
 * The route already withholds the form (there is no attempt to address it to),
 * so this guards the pipeline itself: an attempt id left over from before the
 * item was a reading must not become a way to write work into one.
 */
function assignmentNotAssessed(): AppHttpError {
  return new AppHttpError(
    403,
    "assignment_not_assessed",
    deferred.i18n.t("This item does not record work."),
  );
}

function normalizeIdempotencyKey(value: string | null): string | null {
  if (value === null) {
    return null;
  }

  const normalized = value.trim();

  if (normalized.length === 0) {
    return null;
  }

  if (normalized.length > 200) {
    throw badRequest(
      "invalid_idempotency_key",
      deferred.i18n.t("Idempotency keys must be 200 characters or fewer."),
    );
  }

  return normalized;
}

function automaticResult(value: unknown): JsonValue {
  assertJsonValue(value);

  return value;
}

export class SubmissionService {
  private readonly exerciseRegistry: ExerciseRegistry;

  constructor(private readonly options: SubmissionServiceOptions) {
    this.exerciseRegistry =
      options.exerciseRegistry ?? createDefaultExerciseRegistry();
  }

  async submit(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    attemptId: AppId,
    command: SubmitAnswerCommand,
  ): Promise<SubmitAnswerResult> {
    await requireCourseRole(this.options.stores, actor, courseId, ["member"]);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    if (assignment.assessmentMode === "none") {
      throw assignmentNotAssessed();
    }

    const nowDate = this.options.now?.() ?? new Date();
    const now = timestampNow(nowDate);

    await this.options.stores.assessment.expireOpenAttempts(
      assignment.id,
      actor.user.id,
      now,
    );

    const attempt =
      await this.options.stores.assessment.getAttempt(attemptId);

    if (
      attempt === null ||
      attempt.assignmentId !== assignment.id ||
      attempt.userId !== actor.user.id
    ) {
      throw attemptNotFound();
    }

    const idempotencyKey = normalizeIdempotencyKey(command.idempotencyKey);
    const existing = await this.findIdempotentSubmission(
      attempt.id,
      idempotencyKey,
    );
    const policy = effectiveSubmissionPolicy(
      await effectiveAssignmentForUser(
        this.options.stores,
        assignment,
        actor.user.id,
      ),
      attempt,
      now,
    );

    if (existing !== null) {
      const artifact = await this.artifactForAssignment(assignment);

      await this.refreshScore(assignment, actor.user.id, artifact);

      const replayedDeclaration =
        existing.submission.exerciseId === null || artifact === null
          ? undefined
          : artifact.manifest.find(
              (item) => item.id === existing.submission.exerciseId,
            );

      return {
        ...existing,
        evaluation: studentEvaluation(
          existing.evaluation,
          replayedDeclaration,
          assignment,
          now,
        ),
        idempotent: true,
        policy,
        recorded: true,
      };
    }

    if (!policy.canSubmit) {
      throw submitDenied(policy.reasons[0] ?? "submission_denied");
    }

    const revision = await this.options.stores.content.getRevision(
      assignment.contentRevisionId,
    );

    if (revision === null) {
      throw contentRevisionNotFound();
    }

    const artifact = contentArtifactFromRevision(revision);
    const declaration = artifact.manifest.find(
      (item) => item.id === command.exerciseId,
    );

    if (declaration === undefined) {
      throw exerciseNotFound();
    }

    if (declaration.randomBlock !== undefined) {
      const answers =
        await this.options.stores.assessment.listSubmissionsForAttempt(
          attempt.id,
        );
      const undrawn = await undrawnExercises(artifact.manifest, {
        answered: answers.flatMap(({ exerciseId }) => exerciseId ?? []),
        assignmentId: assignment.id,
        ordinal: attempt.ordinal,
        userId: actor.user.id,
      });

      if (undrawn.has(declaration.id)) {
        throw exerciseNotDrawn();
      }
    }

    const normalized = this.exerciseRegistry.normalizeAnswer(
      declaration,
      command.answer,
    );

    if (!normalized.ok) {
      throw normalized.reason === "too-large"
        ? badRequest(
            "answer_too_large",
            deferred.i18n.t("This answer is too large to check."),
          )
        : badRequest(
            "invalid_answer",
            deferred.i18n.t("The answer is invalid."),
          );
    }

    // The certificate a proof or translation answer carries is verified here
    // and not stored: what the row keeps is the answer and the verdict.
    const automatic = await this.exerciseRegistry.evaluateAutomatic(
      declaration,
      normalized.answer,
      {
        actorId: actor.user.id,
        now,
        ...(normalized.certificate === undefined
          ? {}
          : { certificate: normalized.certificate }),
      },
    );

    // Outside exam exercises, autograded work only counts once it is fully
    // correct: anything less is checked and refused, never stored, so students
    // keep working and instructors never review wrong tries. Manual-review
    // kinds (automatic === null) always record — there is nothing to check
    // them against.
    //
    // One condition, and it is `exam`. This used to also record whenever the
    // verdict was sealed, on the reasoning that refusing the work *and* saying
    // nothing leaves a student with no signal at all. It does not: the refusal
    // is itself the signal, and the runtime says so in as many words. Keeping
    // the extra condition meant a sealed exercise recorded whatever `exam`
    // said, which is a default quietly overruling something an author wrote.
    if (
      automatic !== null &&
      automatic.status !== "correct" &&
      !resolveExerciseExam(declaration, assignment, now)
    ) {
      const numbers = exerciseScoreVisible(declaration, assignment, now);

      return {
        // Sealed, the refusal travels alone: `recorded: false` is the only
        // thing a student is owed here, and the runtime says it in words.
        ...(this.evaluationSealed(assignment, declaration, now)
          ? {}
          : {
              check: {
                maxScore: numbers ? automatic.nominalMaxScore : null,
                score: numbers ? automatic.awardedScore : null,
                status: automatic.status,
              },
            }),
        policy,
        recorded: false,
      };
    }

    const submissionId = createAppId(nowDate.getTime());
    const submissionInput = {
      answer: normalized.answer.data,
      answerKind: normalized.answer.kind,
      attemptId: attempt.id,
      contentRevisionId: revision.id,
      declarationHash: declaration.declarationHash,
      exerciseId: declaration.id,
      id: submissionId,
      idempotencyKey,
      submittedAt: now,
      userId: actor.user.id,
    };

    if (automatic === null) {
      const submission =
        await this.options.stores.assessment.appendSubmission(
          submissionInput,
        );

      await this.refreshScore(assignment, actor.user.id, artifact);

      return {
        evaluation: null,
        idempotent: false,
        policy,
        recorded: true,
        submission,
      };
    }

    const evaluationId = createAppId(nowDate.getTime());
    const result = automaticResult({
      ...automatic,
      answerKind: normalized.answer.kind,
      contentRevisionId: revision.id,
      exerciseId: declaration.id,
    });
    const created =
      await this.options.stores.assessment.appendSubmissionWithEvaluation(
        submissionInput,
        {
          checkerVersion: automatic.evaluatorVersion,
          createdAt: now,
          evaluatorKind: "automatic",
          id: evaluationId,
          maxScore: automatic.nominalMaxScore,
          result,
          score: automatic.awardedScore,
          submissionId,
        },
      );

    await this.refreshScore(assignment, actor.user.id, artifact);

    return {
      ...created,
      evaluation: studentEvaluation(
        created.evaluation,
        declaration,
        assignment,
        now,
      ),
      idempotent: false,
      policy,
      recorded: true,
    };
  }

  /**
   * The attempt's submissions, one entry each, for the student who made them.
   *
   * `i18n` is what each entry's `answerReview` is rendered in; `null` renders
   * none (every `answerReview` is null). A review is an element built per
   * submission, and the attempt page, which wants only the verdicts to seed
   * its runtime, was building one per exercise on every load to throw away.
   */
  async listForStudentAttempt(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    attemptId: AppId,
    i18n: Translator | null,
  ): Promise<SubmissionHistoryEntry[]> {
    await requireCourseRole(this.options.stores, actor, courseId, ["member"]);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    const attempt =
      await this.options.stores.assessment.getAttempt(attemptId);

    if (
      attempt === null ||
      attempt.assignmentId !== assignment.id ||
      attempt.userId !== actor.user.id
    ) {
      throw attemptNotFound();
    }

    // An attempt still in progress shows its work regardless — the lesson is
    // open in front of the student, restoring their answers from here.
    const now = timestampNow(this.options.now?.() ?? new Date());
    const work = await this.workForAssignment(assignment, actor.user.id);

    if (workReleased(assignment, now) || isActiveAttempt(attempt, now)) {
      return this.historyForAttempt(
        attempt.id,
        assignment,
        work,
        "student",
        i18n,
      );
    }

    return this.historyForAttempt(
      attempt.id,
      assignment,
      work,
      "student",
      null,
    ).map(withoutWork);
  }

  async listResultsForStudent(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    i18n: Translator,
  ): Promise<StudentAssignmentResults> {
    await requireCourseRole(this.options.stores, actor, courseId, ["member"]);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );

    const now = timestampNow(this.options.now?.() ?? new Date());

    // The page used to be empty until grades were released, which meant a
    // student could be getting live feedback in the widget and find nothing at
    // all in their own history. What release holds is the numbers, and
    // `historyForAttempt` withholds those per exercise; the work itself has
    // its own setting, so an instructor can put the scores out while answers
    // that could pass to another section stay in. `released` is what the view
    // uses to say the grades are still to come.
    const released = !gradesWithheld(assignment, now);
    const workShown = workReleased(assignment, now);

    const [userAttempts, work] = await Promise.all([
      this.options.stores.assessment.listAttemptsForAssignmentUser(
        assignment.id,
        actor.user.id,
      ),
      this.workForAssignment(assignment, actor.user.id),
    ]);
    const allAttempts = userAttempts.sort(
      (left, right) => left.ordinal - right.ordinal,
    );
    const attempts = allAttempts.filter(
      (attempt) => attempt.status !== "voided",
    );
    // A reset attempt's work stays on file but out of the student's view; a
    // line saying it was reset keeps it from simply vanishing.
    const resetAttempts = allAttempts.flatMap((attempt) =>
      attempt.status === "voided" && attempt.voidedAt !== null
        ? [{ ordinal: attempt.ordinal, resetAt: attempt.voidedAt }]
        : [],
    );

    const results = attempts.map((attempt) => {
      const entries = this.historyForAttempt(
        attempt.id,
        assignment,
        work,
        "student",
        workShown ? i18n : null,
        true,
      );

      return {
        entries: workShown ? entries : entries.map(withoutWork),
        ordinal: attempt.ordinal,
        status: attempt.status,
      };
    });

    return {
      attempts: results,
      released,
      resetAttempts,
      workReleased: workShown,
      workToCome: !workShown && assignment.workVisibility !== "never",
    };
  }

  async listForInstructorAssignment(
    actor: AuthenticatedActor,
    courseId: AppId,
    assignmentId: AppId,
    i18n: Translator,
  ): Promise<InstructorSubmissionQueue> {
    await requireCourseStaff(this.options.stores, actor, courseId);

    const assignment = await assignmentInCourse(
      this.options.stores,
      courseId,
      assignmentId,
    );
    // Every mode that collects work is listed, practice included. A reading
    // takes no submissions, so it needs no guard of its own: the attempt query
    // finds nothing and the page says so, which is true rather than merely
    // empty. The graded-only rule that used to sit here made a practice set
    // read as "no submissions have been recorded" while its work sat in the
    // database.
    // Students' attempts only. Staff can open an assignment and work through
    // it — the student pages are any member's — and what that produces is a
    // dry run, not work for the queue: the gradebook already leaves it out,
    // and a queue that listed it would ask an instructor to grade their own
    // rehearsal. By role and not by status, since a student who has since
    // dropped may still have work waiting for a mark.
    const [attempts, memberships] = await Promise.all([
      this.options.stores.assessment.listAttemptsForAssignment(assignment.id),
      this.options.stores.courses.listMembershipsForCourse(courseId),
    ]);
    const students = new Set(
      memberships
        .filter((membership) => membership.role === "student")
        .map((membership) => membership.userId),
    );
    // Instructor review shows the effective grade (latest manual, else best
    // automatic) so the review queue and the gradebook agree, and so an
    // approved or overridden score reads correctly rather than the raw
    // autograde it replaced. Reset attempts are listed too, marked as such:
    // a reset keeps the work on file, and the queue is where it is read.
    //
    // Which try counts is the gradebook's answer, not a second copy of its
    // rule: the queue lists what the total is summed from.
    const studentAttempts = attempts.filter((attempt) =>
      students.has(attempt.userId),
    );
    const [work, counting] = await Promise.all([
      this.workForAssignment(assignment),
      new GradebookService({
        now: this.options.now,
        stores: this.options.stores,
      }).countingSubmissions(assignment, [
        ...new Set(studentAttempts.map((attempt) => attempt.userId)),
      ]),
    ]);

    return {
      entries: studentAttempts.flatMap((attempt) =>
        this.historyForAttempt(
          attempt.id,
          assignment,
          work,
          "instructor",
          i18n,
          true,
        ).map((entry) => ({
          ...entry,
          attemptOrdinal: attempt.ordinal,
          attemptVoided: attempt.status === "voided",
          counts: counting.has(entry.submission.id),
        })),
      ),
      // The manifest is in document order, and so is a map built from it.
      exercises: [...work.declarations.values()].map((declaration) => ({
        block: declaration.randomBlock ?? null,
        id: declaration.id,
        title: declaration.title ?? null,
      })),
    };
  }

  /**
   * Re-derive the ledger row this submission may have changed. The artifact
   * is the one just parsed for `assignment.contentRevisionId`; handing its
   * manifest over saves the refresh projecting the same column again.
   */
  private async refreshScore(
    assignment: Assignment,
    userId: AppId,
    artifact: CompiledContentArtifact | null,
  ): Promise<void> {
    await new GradebookService({
      now: this.options.now,
      stores: this.options.stores,
    }).refreshStudentAssignmentScore(
      assignment,
      userId,
      artifact === null
        ? {}
        : {
            manifests: new Map([
              [assignment.contentRevisionId, manifestPointsOf(artifact)],
            ]),
          },
    );
  }

  private async findIdempotentSubmission(
    attemptId: AppId,
    idempotencyKey: string | null,
  ): Promise<{
    readonly evaluation: Evaluation | null;
    readonly submission: Submission;
  } | null> {
    if (idempotencyKey === null) {
      return null;
    }

    const submissions =
      await this.options.stores.assessment.listSubmissionsForAttempt(
        attemptId,
      );
    const submission = submissions.find(
      (item) => item.idempotencyKey === idempotencyKey,
    );

    if (submission === undefined) {
      return null;
    }

    const evaluations =
      await this.options.stores.assessment.listEvaluationsForSubmission(
        submission.id,
      );
    return { evaluation: evaluations[0] ?? null, submission };
  }

  /**
   * What an assignment's histories are built from — its lesson's
   * declarations, and its attempts' submissions and their evaluations — read
   * once for every attempt on the page, for one student or for all of them.
   * A page of N attempts used to parse the lesson N times and ask for each
   * submission's evaluations on its own.
   */
  private async workForAssignment(
    assignment: Assignment,
    userId?: AppId,
  ): Promise<AssignmentWork> {
    const assessment = this.options.stores.assessment;
    const [declarations, submissions, evaluations] = await Promise.all([
      this.declarationsForAssignment(assignment),
      assessment.listSubmissionsForAssignment(assignment.id, userId),
      assessment.listEvaluationsForAssignment(assignment.id, userId),
    ]);

    return {
      declarations,
      evaluations: groupBy(evaluations, (row) => row.submissionId),
      submissions: groupBy(submissions, (row) => row.attemptId),
    };
  }

  /** One attempt's submissions, one entry each, from the work read for it. */
  private historyForAttempt(
    attemptId: AppId,
    assignment: Assignment,
    work: AssignmentWork,
    audience: ExerciseReviewAudience,
    i18n: Translator | null,
    preferEffective = false,
  ): SubmissionHistoryEntry[] {
    const { declarations } = work;
    const now = timestampNow(this.options.now?.() ?? new Date());

    return (work.submissions.get(attemptId) ?? []).map((submission) => {
      const evaluations = work.evaluations.get(submission.id) ?? [];
      const declaration =
        submission.exerciseId === null
          ? undefined
          : declarations.get(submission.exerciseId);
      const evaluation = preferEffective
        ? effectiveEvaluation(evaluations)
        : (evaluations[0] ?? null);
      // One condition, asked once, for the two things that have to agree: the
      // recorded verdict, and the review that would otherwise recompute it.
      const sealed =
        audience === "student" &&
        this.evaluationSealed(assignment, declaration, now);

      return {
        answerReview:
          i18n === null
            ? null
            : this.answerReviewForSubmission(
                submission,
                declarations,
                audience,
                i18n,
                !sealed,
                evaluations.some(
                  (one) =>
                    one.evaluatorKind === "automatic" &&
                    one.voidedAt === null &&
                    evaluationVerdict(one) === "correct",
                ),
              ),
        attemptId,
        evaluation:
          audience === "instructor"
            ? evaluation === null
              ? null
              : viewerEvaluation(evaluation)
            : studentEvaluation(evaluation, declaration, assignment, now),
        exercisePromptHtml:
          declaration === undefined
            ? null
            : exercisePromptHtml(declaration.publicData),
        exerciseTitle: declaration?.title ?? null,
        nominalPoints: declaration?.nominalPoints ?? null,
        submission,
      };
    });
  }

  /**
   * Whether a student must not see this exercise's verdict yet.
   *
   * This used to ask about `exam` directly. It now asks the shared feedback
   * setting, which defaults to silence on an assignment still holding its
   * grades back — committing to an answer means nothing if the checker's score
   * comes straight back — and honours an author who wrote `feedback` on their
   * own account, in either direction and whether or not grades are out.
   */
  private evaluationSealed(
    assignment: Assignment | null,
    declaration: ExerciseManifestItem | undefined,
    now: Timestamp,
  ): boolean {
    return verdictSealed(declaration, assignment, now);
  }

  private answerReviewForSubmission(
    submission: Submission,
    declarations: ReadonlyMap<string, ExerciseManifestItem>,
    audience: ExerciseReviewAudience,
    i18n: Translator,
    revealCorrectness: boolean,
    accepted: boolean,
  ): ExerciseAnswerReview | null {
    if (submission.exerciseId === null || submission.answerKind === null) {
      return null;
    }

    const declaration = declarations.get(submission.exerciseId);

    if (declaration === undefined) {
      return null;
    }

    const answer: NormalizedAnswer = {
      data: submission.answer,
      kind: submission.answerKind,
      schemaVersion: declaration.schemaVersion,
    };

    return this.exerciseRegistry.reviewAnswer(declaration, answer, {
      ...(revealCorrectness ? { accepted } : {}),
      audience,
      i18n,
      revealCorrectness,
    });
  }

  private async declarationsForAssignment(
    assignment: Assignment,
  ): Promise<Map<string, ExerciseManifestItem>> {
    const artifact = await this.artifactForAssignment(assignment);

    return new Map((artifact?.manifest ?? []).map((item) => [item.id, item]));
  }

  /** The assignment's lesson as stored, or null when its revision is gone. */
  private async artifactForAssignment(
    assignment: Assignment,
  ): Promise<CompiledContentArtifact | null> {
    const revision = await this.options.stores.content.getRevision(
      assignment.contentRevisionId,
    );

    return revision === null ? null : contentArtifactFromRevision(revision);
  }
}

/** An assignment's lesson and work, as {@link SubmissionService} reads them. */
interface AssignmentWork {
  readonly declarations: ReadonlyMap<string, ExerciseManifestItem>;
  /** Each submission's evaluations, oldest first. */
  readonly evaluations: ReadonlyMap<AppId, readonly Evaluation[]>;
  /** Each attempt's submissions, oldest first. */
  readonly submissions: ReadonlyMap<AppId, readonly Submission[]>;
}
