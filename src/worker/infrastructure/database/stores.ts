import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNull,
  like,
  lt,
  lte,
  min,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import type {
  AddCourseAccommodationInput,
  AddCourseMembershipInput,
  AdminAuditStore,
  AdminStatsStore,
  AppendEvaluationInput,
  AppendSubmissionInput,
  AppStores,
  AssessmentStore,
  AssignmentScoreLedgerWrite,
  AssignmentStore,
  AuthStore,
  BeginAttemptInput,
  CalendarFeed,
  CalendarFeedStore,
  ContentStore,
  CoursePlatformName,
  CourseStore,
  CreateAdminAuditEventInput,
  CreateAssignmentInput,
  CreateAuthSessionInput,
  CreateContentItemInput,
  CreateContentRevisionInput,
  CreateCourseInput,
  CreateEmailChangeTokenInput,
  CreateEnrollmentLinkInput,
  CreateExternalIdentityInput,
  CreateLtiContextInput,
  CreateLtiDeepLinkRequestInput,
  CreateLtiDeploymentInput,
  CreateLtiLinkChallengeInput,
  CreateLtiLoginStateInput,
  CreateLtiPlatformInput,
  CreateNativeLoginChallengeInput,
  CreateUserInput,
  DeleteAssignmentInput,
  DeleteUnusedRevisionInput,
  EmailChange,
  EmailChangeStore,
  EnqueueLtiGradeJobInput,
  ExcuseAssignmentExerciseInput,
  FailLtiGradeJobInput,
  GrantPlatformCapabilityInput,
  LoginRateLimitBucketCount,
  LtiStore,
  ManifestPointsRow,
  NextRevisionSlot,
  PlatformCapabilityStore,
  PublishAssignmentInput,
  RecordLoginRateLimitHitInput,
  ReplaceCalendarFeedInput,
  RepointPublishedAssignmentInput,
  RevokeEnrollmentLinkInput,
  RevokePlatformCapabilityInput,
  ScoreStore,
  ScoringScope,
  SetContentItemArchivedInput,
  SetContentItemTitleInput,
  SetCourseArchivedInput,
  SetCourseDescriptionInput,
  SetGradesVisibleAtInput,
  SiteSettingsStore,
  UnpublishAssignmentInput,
  UnpublishedAssignment,
  UpdateAssignmentInput,
  UpdateContentRevisionDetailsInput,
  UpdateContentRevisionSharingInput,
  UpdateCourseInfoInput,
  UpdateCourseMembershipRoleInput,
  UpdateCourseMembershipStatusInput,
  UpdateLtiPlatformInput,
  UpdatePublishedSettingsInput,
  UpdateUserProfileInput,
  UpsertAssignmentOverrideInput,
  UpsertAssignmentScoreInput,
  UpsertCourseMembershipInput,
  UpsertLatePolicyInput,
  UpsertLtiResourceLinkInput,
  UserStore,
  VoidAttemptInput,
  WithdrawExerciseExcuseInput,
} from "../../application/stores";
import type {
  AdminAuditEvent,
  AdminGlobalStats,
  PlatformCapabilityGrant,
} from "../../domain/admin";
import type {
  Attempt,
  Evaluation,
  EvaluationForScoring,
  Submission,
  SubmissionForScoring,
} from "../../domain/assessment";
import type {
  Assignment,
  AssignmentContentVersion,
  AssignmentExerciseExcuse,
  AssignmentLatePolicy,
  AssignmentOverride,
} from "../../domain/assignments";
import type { AuthSession, NativeLoginChallenge } from "../../domain/auth";
import {
  type CompiledSystemOrigins,
  type ContentItem,
  type ContentRevision,
  type ContentRevisionSummary,
  isSystemOrigins,
} from "../../domain/content";
import type {
  Course,
  CourseAccommodation,
  CourseEnrollmentLink,
  CourseMembership,
} from "../../domain/courses";
import type { AssignmentScore } from "../../domain/grades";
import type { AppId } from "../../domain/ids";
import { assertJsonValue } from "../../domain/json";
import {
  type LtiContext,
  type LtiDeepLinkRequest,
  type LtiDeployment,
  type LtiGradeJob,
  type LtiGradeJobStatus,
  type LtiLinkChallenge,
  type LtiLoginState,
  type LtiPlatform,
  type LtiResourceLink,
  ltiProviderSubject,
} from "../../domain/lti";
import type { CompiledProse } from "../../domain/prose";
import {
  type AboutPage,
  DEFAULT_SITE_SETTINGS,
  isNativeRegistration,
  type NativeRegistration,
  type SetAboutPageInput,
  type SetNativeRegistrationInput,
  type SiteSettings,
} from "../../domain/site-settings";
import type {
  EmailChangeToken,
  ExternalIdentity,
  User,
} from "../../domain/users";
import type { AppDatabase } from "./database";
import {
  adminAuditEvents,
  assignmentContentVersions,
  assignmentExerciseExcuses,
  assignmentLatePolicies,
  assignmentOverrides,
  assignmentScores,
  assignments,
  attempts,
  authSessions,
  calendarFeeds,
  contentItems,
  contentRevisions,
  courseAccommodations,
  courseEnrollmentLinks,
  courseMemberships,
  courses,
  emailChangeTokens,
  evaluations,
  externalIdentities,
  loginRateLimitHits,
  ltiContexts,
  ltiDeepLinkRequests,
  ltiDeployments,
  ltiGradeJobs,
  ltiLinkChallenges,
  ltiLoginStates,
  ltiPlatforms,
  ltiResourceLinks,
  nativeLoginChallenges,
  platformCapabilityGrants,
  siteSettings,
  submissions,
  users,
} from "./schema";

function single<T>(rows: readonly T[]): T {
  const row = rows[0];

  if (row === undefined) {
    throw new Error("Expected database mutation to return one row.");
  }

  return row;
}

function nullableSingle<T>(rows: readonly T[]): T | null {
  return rows[0] ?? null;
}

/**
 * How many ids an `IN (...)` list may carry per statement. D1 caps a statement
 * at 100 bound parameters; half that leaves room for the scope's other
 * parameters and for any statement that binds the list twice.
 */
const IN_LIST_SLICE = 50;

/** An id list once each, so a slice never spends a parameter on a repeat. */
function unique(ids: readonly AppId[]): AppId[] {
  return [...new Set(ids)];
}

/**
 * Run a statement once per slice of an id list and hand back one result, so
 * a caller with a course's worth of assignment ids never has to know the
 * cap exists. An empty list runs nothing — `inArray` over nothing is not a
 * query either driver will take.
 */
async function overSlices<T>(
  ids: readonly AppId[],
  run: (slice: readonly AppId[]) => Promise<T[]>,
): Promise<T[]> {
  const rows: T[] = [];

  for (const slice of chunked(ids, IN_LIST_SLICE)) {
    rows.push(...(await run(slice)));
  }

  return rows;
}

/**
 * How many bound parameters a multi-row write may spend per statement, under
 * the same 100-parameter cap as the reads. A row's worth of parameters is its
 * column count — Drizzle binds every value, constants and nulls included — so
 * the rows per statement follow from the table.
 */
const WRITE_PARAMS_PER_STATEMENT = 90;

/**
 * Rows per transaction when a change writes many at once: enough that a
 * large course is a few batches, few enough that each batch stays a handful
 * of statements.
 */
const WRITE_ROWS_PER_BATCH = 60;

function chunked<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];

  for (let at = 0; at < items.length; at += size) {
    chunks.push(items.slice(at, at + size));
  }

  return chunks;
}

/**
 * A revision's origins table, checked at the boundary like every JSON column:
 * the outdated-theory check compares these strings with today's theories, and
 * a malformed entry would make it warn, or stay silent, for no reason anyone
 * could see.
 */
function revisionSystemOrigins(
  revisionId: AppId,
  value: unknown,
): CompiledSystemOrigins {
  if (!isSystemOrigins(value)) {
    throw new Error(
      `Content revision ${revisionId} has a malformed system_origins_json`,
    );
  }

  return value;
}

/** Every column but the source and the artifact, the two that grow. */
const revisionSummaryColumns = {
  id: contentRevisions.id,
  itemId: contentRevisions.itemId,
  revisionNumber: contentRevisions.revisionNumber,
  details: contentRevisions.details,
  sharing: contentRevisions.sharing,
  shareSource: contentRevisions.shareSource,
  sourceFormat: contentRevisions.sourceFormat,
  contentHash: contentRevisions.contentHash,
  systemOriginsJson: contentRevisions.systemOriginsJson,
  createdById: contentRevisions.createdById,
  createdAt: contentRevisions.createdAt,
};

function mapContentRevisionSummary(row: {
  readonly id: AppId;
  readonly itemId: AppId;
  readonly revisionNumber: number;
  readonly details: string;
  readonly sharing: ContentRevision["sharing"];
  readonly shareSource: boolean;
  readonly sourceFormat: ContentRevision["sourceFormat"];
  readonly contentHash: string;
  readonly systemOriginsJson: unknown;
  readonly createdById: AppId;
  readonly createdAt: string;
}): ContentRevisionSummary {
  return {
    id: row.id,
    itemId: row.itemId,
    revisionNumber: row.revisionNumber,
    details: row.details,
    sharing: row.sharing,
    shareSource: row.shareSource,
    sourceFormat: row.sourceFormat,
    contentHash: row.contentHash,
    systemOrigins: revisionSystemOrigins(row.id, row.systemOriginsJson),
    createdById: row.createdById,
    createdAt: row.createdAt,
  };
}

function mapContentRevision(row: typeof contentRevisions.$inferSelect) {
  const compiled = row.compiledJson;

  assertJsonValue(compiled);

  return {
    id: row.id,
    itemId: row.itemId,
    revisionNumber: row.revisionNumber,
    details: row.details,
    sharing: row.sharing,
    shareSource: row.shareSource,
    sourceFormat: row.sourceFormat,
    sourceText: row.sourceText,
    contentHash: row.contentHash,
    compiled,
    systemOrigins: revisionSystemOrigins(row.id, row.systemOriginsJson),
    createdById: row.createdById,
    createdAt: row.createdAt,
  } satisfies ContentRevision;
}

function mapSubmission(row: typeof submissions.$inferSelect) {
  const answer = row.answerJson;

  assertJsonValue(answer);

  return {
    id: row.id,
    attemptId: row.attemptId,
    userId: row.userId,
    contentRevisionId: row.contentRevisionId,
    exerciseId: row.exerciseId,
    declarationHash: row.declarationHash,
    answerKind: row.answerKind,
    idempotencyKey: row.idempotencyKey,
    answer,
    submittedAt: row.submittedAt,
  } satisfies Submission;
}

function mapAttempt(row: typeof attempts.$inferSelect): Attempt {
  return {
    id: row.id,
    assignmentId: row.assignmentId,
    userId: row.userId,
    ordinal: row.ordinal,
    status: row.status,
    openedAt: row.openedAt,
    expiresAt: row.expiresAt,
    submittedAt: row.submittedAt,
    voidedAt: row.voidedAt,
    voidedById: row.voidedById,
    voidReason: row.voidReason,
    createdFrom: row.createdFrom,
  };
}

/**
 * A row from a hand-written `RETURNING *`, translated into the shape the
 * schema describes. Only the query builder maps columns to properties; a
 * statement run through `db.all(sql`…`)` comes back exactly as the driver
 * returned it, under the database's own column names. Deriving the
 * translation from the table keeps it honest — rename a column in
 * `schema.ts` and this follows, where a hand-written twin of the row mapper
 * would quietly rot instead.
 */
function fromReturningRow<T extends SQLiteTable>(
  table: T,
  row: Record<string, unknown>,
): T["$inferSelect"] {
  const mapped: Record<string, unknown> = {};

  for (const [property, column] of Object.entries(getTableColumns(table))) {
    mapped[property] = row[column.name] ?? null;
  }

  return mapped as T["$inferSelect"];
}

function mapRawAttempt(row: Record<string, unknown>): Attempt {
  return mapAttempt(fromReturningRow(attempts, row));
}

/**
 * The single write shape for the grade-passback outbox: insert the row, or —
 * whatever state the existing row is in — re-point it at the newest score as
 * a fresh pending send. Resetting a mid-flight `sending` row is deliberate:
 * the in-flight delivery's completion update is guarded on the claim stamp,
 * so it cannot bury this newer score. The `setWhere` guard is the reverse
 * protection: a refresh that raced a newer one and lost writes nothing, so a
 * fresher queued score is never re-pointed at a stale one.
 */
/** Columns a grade-job row binds, and so how many rows fit one statement. */
const GRADE_JOB_ROWS_PER_STATEMENT = Math.floor(
  WRITE_PARAMS_PER_STATEMENT / 13,
);

/**
 * One statement upserting up to {@link GRADE_JOB_ROWS_PER_STATEMENT} jobs.
 * The conflict clause reads the row's own values back out of `excluded`, so
 * it says the same thing for one row as for many.
 */
function gradeJobUpsertQuery(
  db: AppDatabase,
  inputs: readonly EnqueueLtiGradeJobInput[],
) {
  return db
    .insert(ltiGradeJobs)
    .values(
      inputs.map((input) => ({
        id: input.id,
        resourceLinkId: input.resourceLinkId,
        userId: input.userId,
        score: input.score,
        maxScore: input.maxScore,
        scoreTimestamp: input.scoreTimestamp,
        status: "pending" as const,
        attemptCount: 0,
        nextAttemptAt: input.now,
        lastFailureReason: null,
        lastErrorDetail: null,
        createdAt: input.now,
        updatedAt: input.now,
      })),
    )
    .onConflictDoUpdate({
      target: [ltiGradeJobs.resourceLinkId, ltiGradeJobs.userId],
      set: {
        score: sql`excluded.score`,
        maxScore: sql`excluded.max_score`,
        scoreTimestamp: sql`excluded.score_timestamp`,
        status: "pending",
        attemptCount: 0,
        nextAttemptAt: sql`excluded.next_attempt_at`,
        lastFailureReason: null,
        lastErrorDetail: null,
        updatedAt: sql`excluded.updated_at`,
      },
      setWhere: sql`excluded.score_timestamp >= ${ltiGradeJobs.scoreTimestamp}`,
    })
    .returning();
}

function mapEvaluation(row: typeof evaluations.$inferSelect) {
  const result = row.resultJson;

  assertJsonValue(result);

  return {
    id: row.id,
    submissionId: row.submissionId,
    evaluatorKind: row.evaluatorKind,
    checkerVersion: row.checkerVersion,
    result,
    score: row.score,
    maxScore: row.maxScore,
    createdAt: row.createdAt,
    voidedAt: row.voidedAt,
  } satisfies Evaluation;
}

function mapAssignment(row: typeof assignments.$inferSelect): Assignment {
  return {
    id: row.id,
    courseId: row.courseId,
    contentRevisionId: row.contentRevisionId,
    title: row.title,
    description: row.description,
    state: row.state,
    assessmentMode: row.assessmentMode,
    displayOrder: row.displayOrder,
    availableFrom: row.availableFrom,
    dueAt: row.dueAt,
    availableUntil: row.availableUntil,
    gradesVisibleAt: row.gradesVisibleAt,
    workVisibility: row.workVisibility,
    workVisibleAt: row.workVisibleAt,
    listed: row.listed,
    maxAttempts: row.maxAttempts,
    timeLimitMinutes: row.timeLimitMinutes,
    createdById: row.createdById,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAssignmentContentVersion(
  row: typeof assignmentContentVersions.$inferSelect,
): AssignmentContentVersion {
  return {
    id: row.id,
    assignmentId: row.assignmentId,
    contentRevisionId: row.contentRevisionId,
    effectiveAt: row.effectiveAt,
    actorId: row.actorId,
    note: row.note,
  };
}

function mapAssignmentExerciseExcuse(
  row: typeof assignmentExerciseExcuses.$inferSelect,
): AssignmentExerciseExcuse {
  return {
    id: row.id,
    assignmentId: row.assignmentId,
    exerciseId: row.exerciseId,
    status: row.status,
    actorId: row.actorId,
    createdAt: row.createdAt,
    reason: row.reason,
    withdrawnAt: row.withdrawnAt,
    withdrawnById: row.withdrawnById,
  };
}

function mapAssignmentLatePolicy(
  row: typeof assignmentLatePolicies.$inferSelect,
): AssignmentLatePolicy {
  return {
    assignmentId: row.assignmentId,
    kind: row.kind,
    percentPenalty: row.percentPenalty,
    maxPercentPenalty: row.maxPercentPenalty,
    graceMinutes: row.graceMinutes,
    createdById: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAssignmentOverride(
  row: typeof assignmentOverrides.$inferSelect,
): AssignmentOverride {
  return {
    id: row.id,
    assignmentId: row.assignmentId,
    userId: row.userId,
    availableFrom: row.availableFrom,
    dueAt: row.dueAt,
    availableUntil: row.availableUntil,
    maxAttempts: row.maxAttempts,
    timeLimitMinutes: row.timeLimitMinutes,
    createdById: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * A course row as the domain reads it: the description's two columns as one
 * value, present only when both are (they are written together, by
 * {@link descriptionColumns}).
 */
function mapCourse(row: typeof courses.$inferSelect): Course {
  const { descriptionHtml, descriptionSource, ...course } = row;

  return {
    ...course,
    description:
      descriptionHtml === null || descriptionSource === null
        ? null
        : { html: descriptionHtml, source: descriptionSource },
  };
}

function descriptionColumns(description: CompiledProse | null) {
  return {
    descriptionHtml: description?.html ?? null,
    descriptionSource: description?.source ?? null,
  };
}

function mapCourseAccommodation(
  row: typeof courseAccommodations.$inferSelect,
): CourseAccommodation {
  return {
    id: row.id,
    courseId: row.courseId,
    userId: row.userId,
    extraAttempts: row.extraAttempts,
    timeLimitMultiplier: row.timeLimitMultiplier,
    dueAtExtensionMinutes: row.dueAtExtensionMinutes,
    availableUntilExtensionMinutes: row.availableUntilExtensionMinutes,
    createdById: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAssignmentScore(
  row: typeof assignmentScores.$inferSelect,
): AssignmentScore {
  return {
    assignmentId: row.assignmentId,
    userId: row.userId,
    score: row.score,
    maxScore: row.maxScore,
    status: row.status,
    calculatedAt: row.calculatedAt,
  };
}

function mapPlatformCapabilityGrant(
  row: typeof platformCapabilityGrants.$inferSelect,
): PlatformCapabilityGrant {
  return {
    capability: row.capability,
    grantedAt: row.grantedAt,
    grantedById: row.grantedById,
    id: row.id,
    revokedAt: row.revokedAt,
    userId: row.userId,
  };
}

function mapAdminAuditEvent(
  row: typeof adminAuditEvents.$inferSelect,
): AdminAuditEvent {
  const metadata = row.metadataJson;

  assertJsonValue(metadata);

  return {
    action: row.action,
    actorUserId: row.actorUserId,
    createdAt: row.createdAt,
    id: row.id,
    metadata,
    requestId: row.requestId,
    targetCourseId: row.targetCourseId,
    targetUserId: row.targetUserId,
  };
}

class SqliteUserStore implements UserStore {
  constructor(private readonly db: AppDatabase) {}

  async create(input: CreateUserInput): Promise<User> {
    return single(
      await this.db
        .insert(users)
        .values({
          id: input.id,
          email: input.email,
          emailVerifiedAt: input.emailVerifiedAt ?? null,
          emailSource: input.emailSource ?? "user",
          emailSourcePlatformId: input.emailSourcePlatformId ?? null,
          name: input.name,
          studentId: input.studentId ?? null,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        })
        .returning(),
    );
  }

  async markEmailVerified(
    id: AppId,
    verifiedAt: string,
  ): Promise<User | null> {
    return nullableSingle(
      await this.db
        .update(users)
        .set({ emailVerifiedAt: verifiedAt, updatedAt: verifiedAt })
        .where(and(eq(users.id, id), isNull(users.emailVerifiedAt)))
        .returning(),
    );
  }

  async adoptName(
    id: AppId,
    name: string,
    updatedAt: string,
  ): Promise<User | null> {
    return nullableSingle(
      await this.db
        .update(users)
        .set({ name, updatedAt })
        .where(
          and(
            eq(users.id, id),
            or(isNull(users.name), sql`trim(${users.name}) = ''`),
          ),
        )
        .returning(),
    );
  }

  async adoptStudentId(
    id: AppId,
    studentId: string,
    updatedAt: string,
  ): Promise<User | null> {
    return nullableSingle(
      await this.db
        .update(users)
        .set({ studentId, updatedAt })
        // `IS NOT`, not `!=`: the fill-a-null case must match too.
        .where(
          and(eq(users.id, id), sql`${users.studentId} is not ${studentId}`),
        )
        .returning(),
    );
  }

  async changeEmail(id: AppId, change: EmailChange): Promise<User | null> {
    const { from, to, updatedAt } = change;
    const free = and(
      sql`not exists (select 1 from users as other where other.email = ${to})`,
      // Held for the account a pending undo would return it to.
      sql`not exists (select 1 from email_change_tokens as held where held.kind = 'undo' and held.from_email = ${to} and held.user_id <> ${id} and held.consumed_at is null and held.expires_at > ${updatedAt})`,
    );
    // The swap's own condition, for the statements that go with it. None of
    // them touches what it reads — the account's address, other accounts'
    // addresses, other accounts' undo links — so it reads the same in each,
    // and they all happen or none does.
    const swaps = and(
      sql`exists (select 1 from users as owner where owner.id = ${id} and owner.email = ${from})`,
      free,
    );
    const retire = this.db
      .delete(externalIdentities)
      .where(
        and(
          eq(externalIdentities.userId, id),
          eq(externalIdentities.provider, "native"),
          eq(externalIdentities.providerSubject, from),
          swaps,
        ),
      );
    const cancelLogins = this.db
      .update(nativeLoginChallenges)
      .set({ consumedAt: updatedAt })
      .where(
        and(
          eq(nativeLoginChallenges.email, from),
          isNull(nativeLoginChallenges.consumedAt),
          swaps,
        ),
      );
    const cancelConfirms = this.db
      .update(emailChangeTokens)
      .set({ consumedAt: updatedAt })
      .where(
        and(
          eq(emailChangeTokens.userId, id),
          eq(emailChangeTokens.kind, "confirm"),
          isNull(emailChangeTokens.consumedAt),
          swaps,
        ),
      );
    // Used up when cancelling, or when the change itself goes back to the
    // address the undo would restore; otherwise carried to the new address.
    const pendingUndo = and(
      eq(emailChangeTokens.userId, id),
      eq(emailChangeTokens.kind, "undo"),
      isNull(emailChangeTokens.consumedAt),
      swaps,
    );
    const spendUndo = this.db
      .update(emailChangeTokens)
      .set({ consumedAt: updatedAt })
      .where(
        change.pendingUndo === "cancel"
          ? pendingUndo
          : and(pendingUndo, eq(emailChangeTokens.fromEmail, to)),
      );
    const carryUndo = this.db
      .update(emailChangeTokens)
      .set({ toEmail: to })
      .where(pendingUndo);
    const swap = this.db
      .update(users)
      .set({
        email: to,
        emailSource: change.source,
        emailSourcePlatformId: change.sourcePlatformId,
        emailVerifiedAt: change.verifiedAt,
        updatedAt,
      })
      .where(and(eq(users.id, id), eq(users.email, from), free))
      .returning();
    const [, , , , , changed] = await this.db.batch([
      retire,
      cancelLogins,
      cancelConfirms,
      spendUndo,
      carryUndo,
      swap,
    ]);

    return nullableSingle(changed);
  }

  async recordAssertedEmail(
    identityId: AppId,
    email: string,
  ): Promise<boolean> {
    const recorded = await this.db
      .update(externalIdentities)
      .set({ assertedEmail: email })
      // `IS NOT`, not `!=`: the first recording, over a null, must match too.
      .where(
        and(
          eq(externalIdentities.id, identityId),
          sql`${externalIdentities.assertedEmail} is not ${email}`,
        ),
      )
      .returning({ id: externalIdentities.id });

    return recorded.length > 0;
  }

  async forgetAssertedEmail(identityId: AppId, email: string): Promise<void> {
    await this.db
      .update(externalIdentities)
      .set({ assertedEmail: null })
      .where(
        and(
          eq(externalIdentities.id, identityId),
          eq(externalIdentities.assertedEmail, email),
        ),
      );
  }

  async disable(id: AppId, disabledAt: string): Promise<User | null> {
    return nullableSingle(
      await this.db
        .update(users)
        .set({ disabledAt, updatedAt: disabledAt })
        .where(eq(users.id, id))
        .returning(),
    );
  }

  async enable(id: AppId, updatedAt: string): Promise<User | null> {
    return nullableSingle(
      await this.db
        .update(users)
        .set({ disabledAt: null, updatedAt })
        .where(eq(users.id, id))
        .returning(),
    );
  }

  async updateProfile(
    id: AppId,
    input: UpdateUserProfileInput,
    updatedAt: string,
  ): Promise<User | null> {
    return nullableSingle(
      await this.db
        .update(users)
        .set({
          locale: input.locale,
          name: input.name,
          singleKeyShortcuts: input.singleKeyShortcuts,
          updatedAt,
        })
        .where(eq(users.id, id))
        .returning(),
    );
  }

  async getByEmail(email: string): Promise<User | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1),
    );
  }

  async getById(id: AppId): Promise<User | null> {
    return nullableSingle(
      await this.db.select().from(users).where(eq(users.id, id)).limit(1),
    );
  }

  async listByIds(ids: readonly AppId[]): Promise<User[]> {
    return overSlices(unique(ids), (slice) =>
      this.db.select().from(users).where(inArray(users.id, slice)),
    );
  }

  async listExternalIdentitiesForUser(
    userId: AppId,
  ): Promise<ExternalIdentity[]> {
    return this.db
      .select()
      .from(externalIdentities)
      .where(eq(externalIdentities.userId, userId))
      .orderBy(asc(externalIdentities.createdAt), asc(externalIdentities.id));
  }

  async deleteExternalIdentity(id: AppId): Promise<boolean> {
    const deleted = await this.db
      .delete(externalIdentities)
      .where(eq(externalIdentities.id, id))
      .returning();

    return deleted.length > 0;
  }

  async search(input: {
    readonly limit: number;
    readonly query: string;
  }): Promise<User[]> {
    const query = input.query.trim();
    const limit = Math.min(Math.max(input.limit, 1), 50);

    if (query.length === 0) {
      return this.db
        .select()
        .from(users)
        .orderBy(asc(users.email), asc(users.id))
        .limit(limit);
    }

    const pattern = `%${query.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
    const identityRows = await this.db
      .select({ user: users })
      .from(externalIdentities)
      .innerJoin(users, eq(externalIdentities.userId, users.id))
      .where(like(externalIdentities.providerSubject, pattern))
      .orderBy(asc(users.email), asc(users.id))
      .limit(limit);
    const directRows = await this.db
      .select()
      .from(users)
      .where(
        or(
          eq(users.id, query),
          like(users.email, pattern),
          like(users.name, pattern),
        ),
      )
      .orderBy(asc(users.email), asc(users.id))
      .limit(limit);
    const byId = new Map<string, User>();

    for (const user of directRows) {
      byId.set(user.id, user);
    }

    for (const row of identityRows) {
      byId.set(row.user.id, row.user);
    }

    return [...byId.values()].slice(0, limit);
  }

  async createExternalIdentity(
    input: CreateExternalIdentityInput,
  ): Promise<ExternalIdentity> {
    return single(
      await this.db.insert(externalIdentities).values(input).returning(),
    );
  }

  async getExternalIdentity(
    provider: ExternalIdentity["provider"],
    providerSubject: string,
  ): Promise<ExternalIdentity | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(externalIdentities)
        .where(
          and(
            eq(externalIdentities.provider, provider),
            eq(externalIdentities.providerSubject, providerSubject),
          ),
        )
        .limit(1),
    );
  }

  async getLtiSubject(
    userId: AppId,
    platformId: AppId,
  ): Promise<string | null> {
    const subjects = await this.listLtiSubjects([userId], platformId);

    return subjects.get(userId) ?? null;
  }

  async listLtiSubjects(
    userIds: readonly AppId[],
    platformId: AppId,
  ): Promise<Map<AppId, string>> {
    const prefix = ltiProviderSubject(platformId, "");
    const rows = await overSlices(unique(userIds), (slice) =>
      this.db
        .select({
          providerSubject: externalIdentities.providerSubject,
          userId: externalIdentities.userId,
        })
        .from(externalIdentities)
        .where(
          and(
            inArray(externalIdentities.userId, slice),
            eq(externalIdentities.provider, "lti"),
            like(externalIdentities.providerSubject, `${prefix}%`),
          ),
        )
        .orderBy(
          asc(externalIdentities.createdAt),
          asc(externalIdentities.id),
        ),
    );
    const subjects = new Map<AppId, string>();

    // Oldest first, so the latest linked is the one that stays.
    for (const row of rows) {
      subjects.set(row.userId, row.providerSubject.slice(prefix.length));
    }

    return subjects;
  }
}

class SqliteAuthStore implements AuthStore {
  constructor(private readonly db: AppDatabase) {}

  async createNativeLoginChallenge(
    input: CreateNativeLoginChallengeInput,
  ): Promise<NativeLoginChallenge> {
    // One row per login email sent, and consuming one only marks it, so each
    // new challenge sweeps the rows whose expiry has passed — consumed or not.
    // The same bargain every other expiring table here makes on its `create`.
    await this.db
      .delete(nativeLoginChallenges)
      .where(lte(nativeLoginChallenges.expiresAt, input.createdAt));

    return single(
      await this.db.insert(nativeLoginChallenges).values(input).returning(),
    );
  }

  async getNativeLoginChallenge(
    tokenHash: string,
    now: string,
  ): Promise<NativeLoginChallenge | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(nativeLoginChallenges)
        .where(
          and(
            eq(nativeLoginChallenges.tokenHash, tokenHash),
            isNull(nativeLoginChallenges.consumedAt),
            gt(nativeLoginChallenges.expiresAt, now),
          ),
        )
        .limit(1),
    );
  }

  async consumeNativeLoginChallenge(
    tokenHash: string,
    consumedAt: string,
  ): Promise<NativeLoginChallenge | null> {
    return nullableSingle(
      await this.db
        .update(nativeLoginChallenges)
        .set({ consumedAt })
        .where(
          and(
            eq(nativeLoginChallenges.tokenHash, tokenHash),
            isNull(nativeLoginChallenges.consumedAt),
            gt(nativeLoginChallenges.expiresAt, consumedAt),
          ),
        )
        .returning(),
    );
  }

  async createSession(input: CreateAuthSessionInput): Promise<AuthSession> {
    // Reads filter expired rows out but nothing ever deletes them, so each
    // sign-in sweeps the expired ones — the login-state bargain. Revoked rows
    // keep their seat until their expiry passes; every row has one.
    await this.db
      .delete(authSessions)
      .where(lte(authSessions.expiresAt, input.createdAt));

    return single(
      await this.db.insert(authSessions).values(input).returning(),
    );
  }

  async getValidSession(
    tokenHash: string,
    now: string,
  ): Promise<AuthSession | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(authSessions)
        .where(
          and(
            eq(authSessions.tokenHash, tokenHash),
            isNull(authSessions.revokedAt),
            gt(authSessions.expiresAt, now),
          ),
        )
        .limit(1),
    );
  }

  async revokeSession(
    tokenHash: string,
    revokedAt: string,
  ): Promise<AuthSession | null> {
    return nullableSingle(
      await this.db
        .update(authSessions)
        .set({ revokedAt })
        .where(
          and(
            eq(authSessions.tokenHash, tokenHash),
            isNull(authSessions.revokedAt),
          ),
        )
        .returning(),
    );
  }

  async revokeSessionsForUser(
    userId: AppId,
    revokedAt: string,
  ): Promise<void> {
    await this.db
      .update(authSessions)
      .set({ revokedAt })
      .where(
        and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)),
      );
  }

  async countLoginRateLimitHits(
    buckets: readonly string[],
    since: string,
  ): Promise<Record<string, LoginRateLimitBucketCount>> {
    if (buckets.length === 0) {
      return {};
    }

    const rows = await this.db
      .select({
        bucket: loginRateLimitHits.bucket,
        hits: count(),
        oldest: min(loginRateLimitHits.createdAt),
      })
      .from(loginRateLimitHits)
      .where(
        and(
          inArray(loginRateLimitHits.bucket, [...buckets]),
          gte(loginRateLimitHits.createdAt, since),
        ),
      )
      .groupBy(loginRateLimitHits.bucket);

    // A group exists only because it has a row, so its minimum is never null.
    return Object.fromEntries(
      rows.map((row) => [
        row.bucket,
        { hits: row.hits, oldest: row.oldest ?? since },
      ]),
    );
  }

  async recordLoginRateLimitHits(
    hits: readonly RecordLoginRateLimitHitInput[],
    expiredBefore: string,
  ): Promise<void> {
    const prune = this.db
      .delete(loginRateLimitHits)
      .where(lt(loginRateLimitHits.createdAt, expiredBefore));

    if (hits.length === 0) {
      await prune;

      return;
    }

    // One batch, so a request that is charged for its hits is also the request
    // that pays for the pruning — neither half can land without the other.
    await this.db.batch([
      this.db.insert(loginRateLimitHits).values([...hits]),
      prune,
    ]);
  }
}

function mapEmailChangeToken(
  row: typeof emailChangeTokens.$inferSelect,
): EmailChangeToken {
  return {
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    fromEmail: row.fromEmail,
    kind: row.kind,
    restorePlatformId: row.restorePlatformId,
    restoreSource: row.restoreSource,
    toEmail: row.toEmail,
    userId: row.userId,
  };
}

class SqliteEmailChangeStore implements EmailChangeStore {
  constructor(private readonly db: AppDatabase) {}

  /** The conditions every live link meets. */
  private pending(kind: EmailChangeToken["kind"], now: string) {
    return and(
      eq(emailChangeTokens.kind, kind),
      isNull(emailChangeTokens.consumedAt),
      gt(emailChangeTokens.expiresAt, now),
    );
  }

  async create(
    input: CreateEmailChangeTokenInput,
  ): Promise<EmailChangeToken | null> {
    const [, , inserted] = await this.db.batch([
      this.db
        .delete(emailChangeTokens)
        .where(lte(emailChangeTokens.expiresAt, input.createdAt)),
      // Only a confirmation replaces its predecessor. A pending undo stays,
      // and the pending-undo unique index turns the insert into a no-op.
      this.db
        .update(emailChangeTokens)
        .set({ consumedAt: input.createdAt })
        .where(
          and(
            eq(emailChangeTokens.userId, input.userId),
            eq(emailChangeTokens.kind, "confirm"),
            isNull(emailChangeTokens.consumedAt),
            sql`${input.kind} = 'confirm'`,
          ),
        ),
      this.db
        .insert(emailChangeTokens)
        .values(input)
        .onConflictDoNothing()
        .returning(),
    ]);
    const row = nullableSingle(inserted);

    return row === null ? null : mapEmailChangeToken(row);
  }

  async get(
    tokenHash: string,
    kind: EmailChangeToken["kind"],
    now: string,
  ): Promise<EmailChangeToken | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(emailChangeTokens)
        .where(
          and(
            eq(emailChangeTokens.tokenHash, tokenHash),
            this.pending(kind, now),
          ),
        )
        .limit(1),
    );

    return row === null ? null : mapEmailChangeToken(row);
  }

  async consume(
    tokenHash: string,
    kind: EmailChangeToken["kind"],
    now: string,
  ): Promise<EmailChangeToken | null> {
    const row = nullableSingle(
      await this.db
        .update(emailChangeTokens)
        .set({ consumedAt: now })
        .where(
          and(
            eq(emailChangeTokens.tokenHash, tokenHash),
            this.pending(kind, now),
          ),
        )
        .returning(),
    );

    return row === null ? null : mapEmailChangeToken(row);
  }

  async delete(tokenHash: string): Promise<void> {
    await this.db
      .delete(emailChangeTokens)
      .where(eq(emailChangeTokens.tokenHash, tokenHash));
  }

  async findPendingUndo(
    email: string,
    now: string,
  ): Promise<EmailChangeToken | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(emailChangeTokens)
        .where(
          and(
            eq(emailChangeTokens.fromEmail, email),
            this.pending("undo", now),
          ),
        )
        .orderBy(desc(emailChangeTokens.createdAt))
        .limit(1),
    );

    return row === null ? null : mapEmailChangeToken(row);
  }

  async reissueUndo(
    email: string,
    tokenHash: string,
    now: string,
  ): Promise<EmailChangeToken | null> {
    // One row, the one `findPendingUndo` names: the new hash is a primary key,
    // and setting it on two rows would fail the sign-in it is part of.
    const newest = this.db
      .select({ tokenHash: emailChangeTokens.tokenHash })
      .from(emailChangeTokens)
      .where(
        and(
          eq(emailChangeTokens.fromEmail, email),
          this.pending("undo", now),
        ),
      )
      .orderBy(desc(emailChangeTokens.createdAt))
      .limit(1);
    const row = nullableSingle(
      await this.db
        .update(emailChangeTokens)
        .set({ tokenHash })
        .where(inArray(emailChangeTokens.tokenHash, newest))
        .returning(),
    );

    return row === null ? null : mapEmailChangeToken(row);
  }
}

class SqliteCourseStore implements CourseStore {
  constructor(private readonly db: AppDatabase) {}

  async create(input: CreateCourseInput): Promise<Course> {
    return mapCourse(
      single(
        await this.db
          .insert(courses)
          .values({
            id: input.id,
            title: input.title,
            createdById: input.createdById,
            createdAt: input.createdAt,
            updatedAt: input.createdAt,
            ...descriptionColumns(input.description ?? null),
          })
          .returning(),
      ),
    );
  }

  async getById(id: AppId): Promise<Course | null> {
    const row = nullableSingle(
      await this.db.select().from(courses).where(eq(courses.id, id)).limit(1),
    );

    return row === null ? null : mapCourse(row);
  }

  async listByIds(ids: readonly AppId[]): Promise<Course[]> {
    const rows = await overSlices(unique(ids), (slice) =>
      this.db.select().from(courses).where(inArray(courses.id, slice)),
    );

    return rows.map(mapCourse);
  }

  async updateInfo(input: UpdateCourseInfoInput): Promise<Course | null> {
    const row = nullableSingle(
      await this.db
        .update(courses)
        .set({
          title: input.title,
          updatedAt: input.updatedAt,
        })
        .where(eq(courses.id, input.id))
        .returning(),
    );

    return row === null ? null : mapCourse(row);
  }

  async setDescription(
    input: SetCourseDescriptionInput,
  ): Promise<Course | null> {
    const row = nullableSingle(
      await this.db
        .update(courses)
        .set({
          ...descriptionColumns(input.description),
          updatedAt: input.updatedAt,
        })
        .where(eq(courses.id, input.id))
        .returning(),
    );

    return row === null ? null : mapCourse(row);
  }

  async setArchived(input: SetCourseArchivedInput): Promise<Course | null> {
    const row = nullableSingle(
      await this.db
        .update(courses)
        .set({
          archivedAt: input.archivedAt,
          updatedAt: input.updatedAt,
        })
        .where(eq(courses.id, input.id))
        .returning(),
    );

    return row === null ? null : mapCourse(row);
  }

  async addMembership(
    input: AddCourseMembershipInput,
  ): Promise<CourseMembership> {
    return single(
      await this.db
        .insert(courseMemberships)
        .values({
          id: input.id,
          courseId: input.courseId,
          userId: input.userId,
          role: input.role,
          status: input.status,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        })
        .returning(),
    );
  }

  async deleteAccommodation(
    courseId: AppId,
    userId: AppId,
  ): Promise<boolean> {
    const deleted = await this.db
      .delete(courseAccommodations)
      .where(
        and(
          eq(courseAccommodations.courseId, courseId),
          eq(courseAccommodations.userId, userId),
        ),
      )
      .returning();

    return deleted.length > 0;
  }

  async getAccommodation(
    courseId: AppId,
    userId: AppId,
  ): Promise<CourseAccommodation | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(courseAccommodations)
        .where(
          and(
            eq(courseAccommodations.courseId, courseId),
            eq(courseAccommodations.userId, userId),
          ),
        )
        .limit(1),
    );

    return row === null ? null : mapCourseAccommodation(row);
  }

  async listAccommodationsForCourse(
    courseId: AppId,
  ): Promise<CourseAccommodation[]> {
    const rows = await this.db
      .select()
      .from(courseAccommodations)
      .where(eq(courseAccommodations.courseId, courseId))
      .orderBy(
        asc(courseAccommodations.createdAt),
        asc(courseAccommodations.id),
      );

    return rows.map(mapCourseAccommodation);
  }

  async getMembership(
    courseId: AppId,
    userId: AppId,
  ): Promise<CourseMembership | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(courseMemberships)
        .where(
          and(
            eq(courseMemberships.courseId, courseId),
            eq(courseMemberships.userId, userId),
          ),
        )
        .limit(1),
    );
  }

  async getMembershipById(
    courseId: AppId,
    membershipId: AppId,
  ): Promise<CourseMembership | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(courseMemberships)
        .where(
          and(
            eq(courseMemberships.courseId, courseId),
            eq(courseMemberships.id, membershipId),
          ),
        )
        .limit(1),
    );
  }

  async listForUser(userId: AppId) {
    const rows = await this.db
      .select({ course: courses, membership: courseMemberships })
      .from(courseMemberships)
      .innerJoin(courses, eq(courseMemberships.courseId, courses.id))
      .where(eq(courseMemberships.userId, userId))
      .orderBy(asc(courses.createdAt), asc(courses.id));

    return rows.map((row) => ({
      course: mapCourse(row.course),
      membership: row.membership,
    }));
  }

  async hasStaffMembership(userId: AppId): Promise<boolean> {
    // Archived courses count: somebody who taught last term is still an author,
    // and the term ending is not a reason to take their library away.
    const rows = await this.db
      .select({ id: courseMemberships.id })
      .from(courseMemberships)
      .where(
        and(
          eq(courseMemberships.userId, userId),
          eq(courseMemberships.status, "active"),
          inArray(courseMemberships.role, [
            "instructor",
            "teacher_assistant",
          ]),
        ),
      )
      .limit(1);

    return rows.length > 0;
  }

  async listAll(): Promise<Course[]> {
    const rows = await this.db
      .select()
      .from(courses)
      .orderBy(asc(courses.title), asc(courses.id));

    return rows.map(mapCourse);
  }

  async listMembershipsForCourse(
    courseId: AppId,
  ): Promise<CourseMembership[]> {
    return this.db
      .select()
      .from(courseMemberships)
      .where(eq(courseMemberships.courseId, courseId))
      .orderBy(asc(courseMemberships.createdAt), asc(courseMemberships.id));
  }

  async updateMembershipStatus(
    input: UpdateCourseMembershipStatusInput,
  ): Promise<CourseMembership | null> {
    return nullableSingle(
      await this.db
        .update(courseMemberships)
        .set({ status: input.status, updatedAt: input.updatedAt })
        .where(
          and(
            eq(courseMemberships.courseId, input.courseId),
            eq(courseMemberships.id, input.membershipId),
          ),
        )
        .returning(),
    );
  }

  async updateMembershipRole(
    input: UpdateCourseMembershipRoleInput,
  ): Promise<CourseMembership | null> {
    return nullableSingle(
      await this.db
        .update(courseMemberships)
        .set({ role: input.role, updatedAt: input.updatedAt })
        .where(
          and(
            eq(courseMemberships.courseId, input.courseId),
            eq(courseMemberships.id, input.membershipId),
          ),
        )
        .returning(),
    );
  }

  async upsertMembership(
    input: UpsertCourseMembershipInput,
  ): Promise<CourseMembership> {
    return single(
      await this.db
        .insert(courseMemberships)
        .values({
          courseId: input.courseId,
          createdAt: input.createdAt,
          id: input.id,
          role: input.role,
          status: input.status,
          updatedAt: input.updatedAt,
          userId: input.userId,
        })
        .onConflictDoUpdate({
          target: [courseMemberships.courseId, courseMemberships.userId],
          set: {
            role: input.role,
            status: input.status,
            updatedAt: input.updatedAt,
          },
        })
        .returning(),
    );
  }

  async createEnrollmentLink(
    input: CreateEnrollmentLinkInput,
  ): Promise<CourseEnrollmentLink> {
    return single(
      await this.db.insert(courseEnrollmentLinks).values(input).returning(),
    );
  }

  async getValidEnrollmentLink(
    tokenHash: string,
    now: string,
  ): Promise<CourseEnrollmentLink | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(courseEnrollmentLinks)
        .where(
          and(
            eq(courseEnrollmentLinks.tokenHash, tokenHash),
            isNull(courseEnrollmentLinks.revokedAt),
            gt(courseEnrollmentLinks.expiresAt, now),
          ),
        )
        .limit(1),
    );
  }

  async listEnrollmentLinksForCourse(
    courseId: AppId,
  ): Promise<CourseEnrollmentLink[]> {
    return this.db
      .select()
      .from(courseEnrollmentLinks)
      .where(eq(courseEnrollmentLinks.courseId, courseId))
      .orderBy(
        asc(courseEnrollmentLinks.createdAt),
        asc(courseEnrollmentLinks.id),
      );
  }

  async revokeEnrollmentLink(
    input: RevokeEnrollmentLinkInput,
  ): Promise<CourseEnrollmentLink | null> {
    return nullableSingle(
      await this.db
        .update(courseEnrollmentLinks)
        .set({ revokedAt: input.revokedAt })
        .where(
          and(
            eq(courseEnrollmentLinks.courseId, input.courseId),
            eq(courseEnrollmentLinks.id, input.linkId),
            isNull(courseEnrollmentLinks.revokedAt),
          ),
        )
        .returning(),
    );
  }

  async upsertAccommodation(
    input: AddCourseAccommodationInput,
  ): Promise<CourseAccommodation> {
    return mapCourseAccommodation(
      single(
        await this.db
          .insert(courseAccommodations)
          .values({
            id: input.id,
            courseId: input.courseId,
            userId: input.userId,
            extraAttempts: input.extraAttempts,
            timeLimitMultiplier: input.timeLimitMultiplier,
            dueAtExtensionMinutes: input.dueAtExtensionMinutes,
            availableUntilExtensionMinutes:
              input.availableUntilExtensionMinutes,
            createdById: input.createdById,
            createdAt: input.now,
            updatedAt: input.now,
          })
          .onConflictDoUpdate({
            target: [
              courseAccommodations.courseId,
              courseAccommodations.userId,
            ],
            set: {
              availableUntilExtensionMinutes:
                input.availableUntilExtensionMinutes,
              dueAtExtensionMinutes: input.dueAtExtensionMinutes,
              extraAttempts: input.extraAttempts,
              timeLimitMultiplier: input.timeLimitMultiplier,
              updatedAt: input.now,
            },
          })
          .returning(),
      ),
    );
  }
}

class SqliteContentStore implements ContentStore {
  constructor(private readonly db: AppDatabase) {}

  async createItem(input: CreateContentItemInput): Promise<ContentItem> {
    return single(
      await this.db
        .insert(contentItems)
        .values({
          id: input.id,
          ownerUserId: input.ownerUserId,
          title: input.title,
          sourceFormat: input.sourceFormat,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        })
        .returning(),
    );
  }

  async getItem(id: AppId): Promise<ContentItem | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(contentItems)
        .where(eq(contentItems.id, id))
        .limit(1),
    );
  }

  async listItemsForOwner(ownerUserId: AppId): Promise<ContentItem[]> {
    // Newest first: an author opens the library to get back to what they
    // were just working on.
    return this.db
      .select()
      .from(contentItems)
      .where(eq(contentItems.ownerUserId, ownerUserId))
      .orderBy(desc(contentItems.updatedAt), desc(contentItems.id));
  }

  async setItemArchived(
    input: SetContentItemArchivedInput,
  ): Promise<ContentItem | null> {
    return nullableSingle(
      await this.db
        .update(contentItems)
        .set({ archivedAt: input.archivedAt })
        .where(eq(contentItems.id, input.id))
        .returning(),
    );
  }

  async setItemTitle(
    input: SetContentItemTitleInput,
  ): Promise<ContentItem | null> {
    return nullableSingle(
      await this.db
        .update(contentItems)
        .set({ title: input.title })
        .where(eq(contentItems.id, input.id))
        .returning(),
    );
  }

  async createRevision(
    input: CreateContentRevisionInput,
  ): Promise<ContentRevision> {
    const insertRevision = this.db
      .insert(contentRevisions)
      .values({
        id: input.id,
        itemId: input.itemId,
        revisionNumber: input.revisionNumber,
        details: input.details,
        sourceFormat: input.sourceFormat,
        sourceText: input.sourceText,
        contentHash: input.contentHash,
        compiledJson: input.compiled,
        systemOriginsJson: input.systemOrigins,
        createdById: input.createdById,
        createdAt: input.createdAt,
      })
      .returning();
    const updateItem = this.db
      .update(contentItems)
      .set({ updatedAt: input.createdAt })
      .where(eq(contentItems.id, input.itemId))
      .returning();
    const [revisionRows] = await this.db.batch([insertRevision, updateItem]);

    return mapContentRevision(single(revisionRows));
  }

  async getRevision(id: AppId): Promise<ContentRevision | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(contentRevisions)
        .where(eq(contentRevisions.id, id))
        .limit(1),
    );

    return row === null ? null : mapContentRevision(row);
  }

  /**
   * Hand-written because the query builder has no table-valued functions:
   * `json_each` unrolls the manifest array inside the database, so what
   * crosses the wire is five fields per exercise rather than the artifact.
   * The LEFT JOIN is what keeps a revision with an empty manifest visible —
   * an inner join would make it indistinguishable from one that does not
   * exist — and `json_type` is what tells "empty" from "not an array".
   *
   * Its cost is the bytes of every artifact named, not the exercises in
   * them: SQLite parses each `compiled_json` whole to find `$.manifest`.
   * Measured in-process on the seed library (2026-09-12), that is about
   * 2 ms per megabyte, half of it just reading the row, and `jsonb()` first
   * saves 5%, not enough to be worth a version check. A course of thirty
   * lessons at the library's largest (400 KB) is ~25 ms on a student's
   * course page; the 2 MB row cap makes the worst case ~200 ms for fifty.
   * If that ever shows in the request timings, the fix is a column of the
   * manifest's points written at compile time — O(exercises), one
   * migration and a backfill — read through `parseManifestPoints` with the
   * same checks. Not before: it has not been seen on a real course.
   */
  async listManifestPoints(
    revisionIds: readonly AppId[],
  ): Promise<ManifestPointsRow[]> {
    return overSlices(revisionIds, async (slice) => {
      const rows = await this.db.all<Record<string, unknown>>(sql`
        SELECT
          r.id AS revision_id,
          json_type(r.compiled_json, '$.manifest') AS manifest_type,
          e.key AS position,
          json_extract(e.value, '$.id') AS exercise_id,
          json_extract(e.value, '$.nominalPoints') AS nominal_points,
          json_extract(e.value, '$.title') AS title,
          json_extract(e.value, '$.randomBlock.id') AS block_id,
          json_extract(e.value, '$.randomBlock.title') AS block_title
        FROM content_revisions r
        LEFT JOIN json_each(r.compiled_json, '$.manifest') e
        WHERE r.id IN (${sql.join(
          slice.map((id) => sql`${id}`),
          sql`, `,
        )})
        ORDER BY r.id, e.key`);

      return rows.map((row) => ({
        revisionId: String(row.revision_id),
        manifestType:
          row.manifest_type === null ? null : String(row.manifest_type),
        position: typeof row.position === "number" ? row.position : null,
        blockId: row.block_id,
        blockTitle: row.block_title,
        exerciseId: row.exercise_id,
        nominalPoints: row.nominal_points,
        title: row.title,
      }));
    });
  }

  async updateRevisionSharing(
    input: UpdateContentRevisionSharingInput,
  ): Promise<ContentRevision> {
    return mapContentRevision(
      single(
        await this.db
          .update(contentRevisions)
          .set({ sharing: input.sharing, shareSource: input.shareSource })
          .where(eq(contentRevisions.id, input.id))
          .returning(),
      ),
    );
  }

  async updateRevisionDetails(
    input: UpdateContentRevisionDetailsInput,
  ): Promise<ContentRevision> {
    return mapContentRevision(
      single(
        await this.db
          .update(contentRevisions)
          .set({ details: input.details })
          .where(eq(contentRevisions.id, input.id))
          .returning(),
      ),
    );
  }

  async listReferencedRevisionIds(
    revisionIds: readonly AppId[],
  ): Promise<AppId[]> {
    // One statement per slice, and per revision three `exists` probes that
    // each stop at the first index entry they find: the item page asks this
    // for every revision it lists, and a lesson with thousands of
    // submissions should cost the same one read as a lesson with one.
    const referenced = await overSlices(unique(revisionIds), (slice) =>
      this.db
        .select({ id: contentRevisions.id })
        .from(contentRevisions)
        .where(
          and(
            inArray(contentRevisions.id, [...slice]),
            or(
              exists(
                this.db
                  .select({ id: assignments.id })
                  .from(assignments)
                  .where(
                    eq(assignments.contentRevisionId, contentRevisions.id),
                  ),
              ),
              exists(
                this.db
                  .select({ id: assignmentContentVersions.id })
                  .from(assignmentContentVersions)
                  .where(
                    eq(
                      assignmentContentVersions.contentRevisionId,
                      contentRevisions.id,
                    ),
                  ),
              ),
              exists(
                this.db
                  .select({ id: submissions.id })
                  .from(submissions)
                  .where(
                    eq(submissions.contentRevisionId, contentRevisions.id),
                  ),
              ),
            ),
          ),
        ),
    );

    return referenced.map((row) => row.id);
  }

  async deleteUnusedRevision(
    input: DeleteUnusedRevisionInput,
  ): Promise<boolean> {
    const conditions = [
      eq(contentRevisions.id, input.id),
      eq(contentRevisions.sharing, "private"),
      sql`exists (select 1 from ${contentRevisions} as other where other.item_id = ${contentRevisions.itemId} and other.id <> ${contentRevisions.id})`,
      notExists(
        this.db
          .select({ id: assignments.id })
          .from(assignments)
          .where(eq(assignments.contentRevisionId, input.id)),
      ),
      notExists(
        this.db
          .select({ id: assignmentContentVersions.id })
          .from(assignmentContentVersions)
          .where(eq(assignmentContentVersions.contentRevisionId, input.id)),
      ),
      notExists(
        this.db
          .select({ id: submissions.id })
          .from(submissions)
          .where(eq(submissions.contentRevisionId, input.id)),
      ),
    ];

    if (input.hostedAt !== null) {
      // A lesson names a theory by its address, and keeps the address among
      // its origins; `instr` rather than `like`, so nothing in the address is
      // read as a wildcard. Only the owner's lessons are read: the revision
      // must be private to be deleted, and a lesson of anyone else's that
      // froze it while it was shared has its own copy of the text.
      conditions.push(
        sql`not exists (select 1 from ${contentRevisions} as pin join ${contentItems} as pin_item on pin_item.id = pin.item_id where pin_item.owner_user_id = ${input.hostedAt.ownerUserId} and instr(pin.system_origins_json, ${input.hostedAt.path}) > 0)`,
      );
    }

    const deleted = await this.db
      .delete(contentRevisions)
      .where(and(...conditions))
      .returning({ id: contentRevisions.id });

    return deleted.length > 0;
  }

  async listRevisionsForItem(
    itemId: AppId,
  ): Promise<ContentRevisionSummary[]> {
    // Every column but the source and the artifact: a history is read on
    // every save, every listing and every picker, and the text of a hundred
    // drafts is not what any of them is asking for.
    const rows = await this.db
      .select(revisionSummaryColumns)
      .from(contentRevisions)
      .where(eq(contentRevisions.itemId, itemId))
      .orderBy(desc(contentRevisions.revisionNumber));

    return rows.map(mapContentRevisionSummary);
  }

  async listItemsByIds(ids: readonly AppId[]): Promise<ContentItem[]> {
    return overSlices(unique(ids), (slice) =>
      this.db
        .select()
        .from(contentItems)
        .where(inArray(contentItems.id, [...slice])),
    );
  }

  async listRevisionSummaries(
    ids: readonly AppId[],
  ): Promise<ContentRevisionSummary[]> {
    const rows = await overSlices(unique(ids), (slice) =>
      this.db
        .select(revisionSummaryColumns)
        .from(contentRevisions)
        .where(inArray(contentRevisions.id, [...slice])),
    );

    return rows.map(mapContentRevisionSummary);
  }

  async listRevisionsForItems(
    itemIds: readonly AppId[],
  ): Promise<ContentRevisionSummary[]> {
    const rows = await overSlices(unique(itemIds), (slice) =>
      this.db
        .select(revisionSummaryColumns)
        .from(contentRevisions)
        .where(inArray(contentRevisions.itemId, [...slice]))
        .orderBy(
          asc(contentRevisions.itemId),
          desc(contentRevisions.revisionNumber),
        ),
    );

    return rows.map(mapContentRevisionSummary);
  }

  async latestRevisionsForItems(
    itemIds: readonly AppId[],
  ): Promise<ContentRevisionSummary[]> {
    // One row per item, chosen in the database: a library of fifty lessons
    // edited a hundred times each is fifty rows here, not five thousand.
    const rows = await overSlices(unique(itemIds), (slice) =>
      this.db
        .select(revisionSummaryColumns)
        .from(contentRevisions)
        .where(
          and(
            inArray(contentRevisions.itemId, [...slice]),
            sql`${contentRevisions.revisionNumber} = (select max(latest.revision_number) from ${contentRevisions} as latest where latest.item_id = ${contentRevisions.itemId})`,
          ),
        ),
    );

    return rows.map(mapContentRevisionSummary);
  }

  async nextRevisionSlot(
    itemId: AppId,
    contentHash: string,
  ): Promise<NextRevisionSlot> {
    // One statement, one row: an aggregate over the item's revisions is one
    // row whether the item has none or hundreds, and `max` of none is null.
    const row = single(
      await this.db
        .select({
          latest: sql<number | null>`max(${contentRevisions.revisionNumber})`,
          saved: sql<number>`exists(select 1 from ${contentRevisions} where ${contentRevisions.itemId} = ${itemId} and ${contentRevisions.contentHash} = ${contentHash})`,
        })
        .from(contentRevisions)
        .where(eq(contentRevisions.itemId, itemId)),
    );

    return {
      revisionNumber: (row.latest ?? 0) + 1,
      sourceAlreadySaved: Number(row.saved) === 1,
    };
  }
}

class SqliteAssignmentStore implements AssignmentStore {
  constructor(private readonly db: AppDatabase) {}

  async create(input: CreateAssignmentInput): Promise<Assignment> {
    return mapAssignment(
      single(
        await this.db
          .insert(assignments)
          .values({
            id: input.id,
            courseId: input.courseId,
            contentRevisionId: input.contentRevisionId,
            title: input.title,
            description: input.description,
            state: "draft",
            assessmentMode: input.assessmentMode,
            displayOrder: input.displayOrder,
            availableFrom: input.availableFrom,
            dueAt: input.dueAt,
            availableUntil: input.availableUntil,
            gradesVisibleAt: input.gradesVisibleAt,
            workVisibility: input.workVisibility,
            workVisibleAt: input.workVisibleAt,
            listed: input.listed,
            maxAttempts: input.maxAttempts,
            timeLimitMinutes: input.timeLimitMinutes,
            createdById: input.createdById,
            createdAt: input.createdAt,
            updatedAt: input.createdAt,
          })
          .returning(),
      ),
    );
  }

  async excuseExercise(input: ExcuseAssignmentExerciseInput) {
    return mapAssignmentExerciseExcuse(
      single(
        await this.db
          .insert(assignmentExerciseExcuses)
          .values({
            id: input.id,
            assignmentId: input.assignmentId,
            exerciseId: input.exerciseId,
            status: "excused",
            actorId: input.actorId,
            createdAt: input.createdAt,
            reason: input.reason,
          })
          .returning(),
      ),
    );
  }

  async withdrawExerciseExcuse(input: WithdrawExerciseExcuseInput) {
    const row = nullableSingle(
      await this.db
        .update(assignmentExerciseExcuses)
        .set({
          status: "withdrawn",
          withdrawnAt: input.withdrawnAt,
          withdrawnById: input.actorId,
        })
        .where(
          and(
            eq(assignmentExerciseExcuses.id, input.excuseId),
            eq(assignmentExerciseExcuses.assignmentId, input.assignmentId),
            eq(assignmentExerciseExcuses.status, "excused"),
          ),
        )
        .returning(),
    );

    return row === null ? null : mapAssignmentExerciseExcuse(row);
  }

  async getById(id: AppId): Promise<Assignment | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(assignments)
        .where(eq(assignments.id, id))
        .limit(1),
    );

    return row === null ? null : mapAssignment(row);
  }

  async listContentVersions(
    assignmentId: AppId,
  ): Promise<AssignmentContentVersion[]> {
    const rows = await this.db
      .select()
      .from(assignmentContentVersions)
      .where(eq(assignmentContentVersions.assignmentId, assignmentId))
      .orderBy(
        asc(assignmentContentVersions.effectiveAt),
        asc(assignmentContentVersions.id),
      );

    return rows.map(mapAssignmentContentVersion);
  }

  async getLatePolicy(
    assignmentId: AppId,
  ): Promise<AssignmentLatePolicy | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(assignmentLatePolicies)
        .where(eq(assignmentLatePolicies.assignmentId, assignmentId))
        .limit(1),
    );

    return row === null ? null : mapAssignmentLatePolicy(row);
  }

  async deleteOverride(assignmentId: AppId, userId: AppId): Promise<boolean> {
    const deleted = await this.db
      .delete(assignmentOverrides)
      .where(
        and(
          eq(assignmentOverrides.assignmentId, assignmentId),
          eq(assignmentOverrides.userId, userId),
        ),
      )
      .returning();

    return deleted.length > 0;
  }

  async getOverrideForAssignmentUser(
    assignmentId: AppId,
    userId: AppId,
  ): Promise<AssignmentOverride | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(assignmentOverrides)
        .where(
          and(
            eq(assignmentOverrides.assignmentId, assignmentId),
            eq(assignmentOverrides.userId, userId),
          ),
        )
        .limit(1),
    );

    return row === null ? null : mapAssignmentOverride(row);
  }

  async listOverridesForCourseUser(
    courseId: AppId,
    userId: AppId,
  ): Promise<AssignmentOverride[]> {
    const rows = await this.db
      .select({ override: assignmentOverrides })
      .from(assignmentOverrides)
      .innerJoin(
        assignments,
        eq(assignments.id, assignmentOverrides.assignmentId),
      )
      .where(
        and(
          eq(assignments.courseId, courseId),
          eq(assignmentOverrides.userId, userId),
        ),
      );

    return rows.map((row) => mapAssignmentOverride(row.override));
  }

  async listExerciseExcuses(
    assignmentId: AppId,
  ): Promise<AssignmentExerciseExcuse[]> {
    const rows = await this.db
      .select()
      .from(assignmentExerciseExcuses)
      .where(eq(assignmentExerciseExcuses.assignmentId, assignmentId))
      .orderBy(
        asc(assignmentExerciseExcuses.createdAt),
        asc(assignmentExerciseExcuses.id),
      );

    return rows.map(mapAssignmentExerciseExcuse);
  }

  async listExerciseExcusesForAssignments(
    assignmentIds: readonly AppId[],
  ): Promise<AssignmentExerciseExcuse[]> {
    return overSlices(assignmentIds, async (slice) => {
      const rows = await this.db
        .select()
        .from(assignmentExerciseExcuses)
        .where(inArray(assignmentExerciseExcuses.assignmentId, slice))
        .orderBy(
          asc(assignmentExerciseExcuses.assignmentId),
          asc(assignmentExerciseExcuses.createdAt),
          asc(assignmentExerciseExcuses.id),
        );

      return rows.map(mapAssignmentExerciseExcuse);
    });
  }

  async listLatePolicies(
    assignmentIds: readonly AppId[],
  ): Promise<AssignmentLatePolicy[]> {
    return overSlices(assignmentIds, async (slice) => {
      const rows = await this.db
        .select()
        .from(assignmentLatePolicies)
        .where(inArray(assignmentLatePolicies.assignmentId, slice))
        .orderBy(asc(assignmentLatePolicies.assignmentId));

      return rows.map(mapAssignmentLatePolicy);
    });
  }

  async listOverridesForScoring(
    scope: ScoringScope,
  ): Promise<AssignmentOverride[]> {
    return overSlices(scope.assignmentIds, async (slice) => {
      const rows = await this.db
        .select()
        .from(assignmentOverrides)
        .where(
          and(
            inArray(assignmentOverrides.assignmentId, slice),
            scope.userId === undefined
              ? undefined
              : eq(assignmentOverrides.userId, scope.userId),
          ),
        )
        .orderBy(
          asc(assignmentOverrides.assignmentId),
          asc(assignmentOverrides.userId),
        );

      return rows.map(mapAssignmentOverride);
    });
  }

  async listForCourse(courseId: AppId): Promise<Assignment[]> {
    const rows = await this.db
      .select()
      .from(assignments)
      .where(eq(assignments.courseId, courseId))
      .orderBy(
        asc(sql`${assignments.dueAt} is null`),
        asc(assignments.dueAt),
        asc(assignments.displayOrder),
        asc(assignments.createdAt),
        asc(assignments.id),
      );

    return rows.map(mapAssignment);
  }

  async upsertLatePolicy(
    input: UpsertLatePolicyInput,
  ): Promise<AssignmentLatePolicy> {
    return mapAssignmentLatePolicy(
      single(
        await this.db
          .insert(assignmentLatePolicies)
          .values({
            assignmentId: input.assignmentId,
            kind: input.kind,
            percentPenalty: input.percentPenalty,
            maxPercentPenalty: input.maxPercentPenalty,
            graceMinutes: input.graceMinutes,
            createdById: input.createdById,
            createdAt: input.now,
            updatedAt: input.now,
          })
          .onConflictDoUpdate({
            target: assignmentLatePolicies.assignmentId,
            set: {
              graceMinutes: input.graceMinutes,
              kind: input.kind,
              maxPercentPenalty: input.maxPercentPenalty,
              percentPenalty: input.percentPenalty,
              updatedAt: input.now,
            },
          })
          .returning(),
      ),
    );
  }

  async upsertOverride(
    input: UpsertAssignmentOverrideInput,
  ): Promise<AssignmentOverride> {
    return mapAssignmentOverride(
      single(
        await this.db
          .insert(assignmentOverrides)
          .values({
            id: input.id,
            assignmentId: input.assignmentId,
            userId: input.userId,
            availableFrom: input.availableFrom,
            dueAt: input.dueAt,
            availableUntil: input.availableUntil,
            maxAttempts: input.maxAttempts,
            timeLimitMinutes: input.timeLimitMinutes,
            createdById: input.createdById,
            createdAt: input.now,
            updatedAt: input.now,
          })
          .onConflictDoUpdate({
            target: [
              assignmentOverrides.assignmentId,
              assignmentOverrides.userId,
            ],
            set: {
              availableFrom: input.availableFrom,
              availableUntil: input.availableUntil,
              dueAt: input.dueAt,
              maxAttempts: input.maxAttempts,
              timeLimitMinutes: input.timeLimitMinutes,
              updatedAt: input.now,
            },
          })
          .returning(),
      ),
    );
  }

  async publish(input: PublishAssignmentInput): Promise<Assignment | null> {
    const assignmentQuery = this.db
      .update(assignments)
      .set({
        state: "published",
        publishedAt: input.publishedAt,
        updatedAt: input.publishedAt,
      })
      .where(
        and(eq(assignments.id, input.id), eq(assignments.state, "draft")),
      )
      .returning();
    const versionQuery = this.db
      .insert(assignmentContentVersions)
      .values({
        id: input.versionId,
        assignmentId: input.id,
        contentRevisionId: input.contentRevisionId,
        effectiveAt: input.publishedAt,
        actorId: input.actorId,
        // `note` is what an author wrote about a change, and nobody was asked
        // anything here. A sentence of ours in that column reads as their words,
        // and — being stored, not translated at render — reads as English to
        // every reader whatever their language. That this version is the
        // publication's own is said by where it sits in the ledger instead.
        note: "",
      })
      .returning();
    const [assignmentRows] = await this.db.batch([
      assignmentQuery,
      versionQuery,
    ]);
    const row = nullableSingle(assignmentRows);

    return row === null ? null : mapAssignment(row);
  }

  async unpublish(
    input: UnpublishAssignmentInput,
  ): Promise<UnpublishedAssignment | null> {
    const unpublishQuery = this.db
      .update(assignments)
      .set({
        state: "draft",
        publishedAt: null,
        updatedAt: input.updatedAt,
      })
      .where(
        and(
          eq(assignments.id, input.id),
          eq(assignments.state, "published"),
          notExists(
            this.db
              .select({ id: attempts.id })
              .from(attempts)
              .where(
                and(
                  eq(attempts.assignmentId, input.id),
                  ne(attempts.status, "voided"),
                ),
              ),
          ),
        ),
      )
      .returning();

    if (input.resetAttempts === null) {
      const row = nullableSingle(await unpublishQuery);

      return row === null
        ? null
        : { assignment: mapAssignment(row), voidedAttempts: [] };
    }

    // One batch, so one transaction: the voids land only on a published
    // assignment, and then nothing live is left for the state change to
    // refuse on.
    const voidQuery = this.db
      .update(attempts)
      .set({
        status: "voided",
        voidReason: "reset",
        voidedAt: input.resetAttempts.voidedAt,
        voidedById: input.resetAttempts.voidedById,
      })
      .where(
        and(
          eq(attempts.assignmentId, input.id),
          ne(attempts.status, "voided"),
          exists(
            this.db
              .select({ id: assignments.id })
              .from(assignments)
              .where(
                and(
                  eq(assignments.id, input.id),
                  eq(assignments.state, "published"),
                ),
              ),
          ),
        ),
      )
      .returning();
    const [voidedRows, assignmentRows] = await this.db.batch([
      voidQuery,
      unpublishQuery,
    ]);
    const row = nullableSingle(assignmentRows);

    return row === null
      ? null
      : {
          assignment: mapAssignment(row),
          voidedAttempts: voidedRows.map(mapAttempt),
        };
  }

  async delete(input: DeleteAssignmentInput): Promise<Assignment | null> {
    const row = nullableSingle(
      await this.db
        .delete(assignments)
        .where(
          and(
            eq(assignments.id, input.id),
            eq(assignments.state, "draft"),
            notExists(
              this.db
                .select({ id: attempts.id })
                .from(attempts)
                .where(eq(attempts.assignmentId, input.id)),
            ),
          ),
        )
        .returning(),
    );

    return row === null ? null : mapAssignment(row);
  }

  async repointPublished(
    input: RepointPublishedAssignmentInput,
  ): Promise<Assignment | null> {
    const assignmentQuery = this.db
      .update(assignments)
      .set({
        contentRevisionId: input.contentRevisionId,
        updatedAt: input.effectiveAt,
      })
      .where(
        and(
          eq(assignments.id, input.assignmentId),
          eq(assignments.state, "published"),
        ),
      )
      .returning();
    const versionQuery = this.db
      .insert(assignmentContentVersions)
      .values({
        id: input.versionId,
        assignmentId: input.assignmentId,
        contentRevisionId: input.contentRevisionId,
        effectiveAt: input.effectiveAt,
        actorId: input.actorId,
        note: input.note,
      })
      .returning();
    const [assignmentRows] = await this.db.batch([
      assignmentQuery,
      versionQuery,
    ]);
    const row = nullableSingle(assignmentRows);

    return row === null ? null : mapAssignment(row);
  }

  async setGradesVisibleAt(
    input: SetGradesVisibleAtInput,
  ): Promise<Assignment | null> {
    const row = nullableSingle(
      await this.db
        .update(assignments)
        .set({
          gradesVisibleAt: input.gradesVisibleAt,
          updatedAt: input.updatedAt,
        })
        .where(
          and(
            eq(assignments.id, input.assignmentId),
            eq(assignments.state, "published"),
          ),
        )
        .returning(),
    );

    return row === null ? null : mapAssignment(row);
  }

  async updatePublishedSettings(
    input: UpdatePublishedSettingsInput,
  ): Promise<Assignment | null> {
    const row = nullableSingle(
      await this.db
        .update(assignments)
        .set({
          availableFrom: input.availableFrom,
          availableUntil: input.availableUntil,
          description: input.description,
          displayOrder: input.displayOrder,
          dueAt: input.dueAt,
          listed: input.listed,
          maxAttempts: input.maxAttempts,
          timeLimitMinutes: input.timeLimitMinutes,
          title: input.title,
          updatedAt: input.updatedAt,
          workVisibility: input.workVisibility,
          workVisibleAt: input.workVisibleAt,
        })
        .where(
          and(
            eq(assignments.id, input.assignmentId),
            eq(assignments.state, "published"),
          ),
        )
        .returning(),
    );

    return row === null ? null : mapAssignment(row);
  }

  async updateDraft(
    input: UpdateAssignmentInput,
  ): Promise<Assignment | null> {
    const row = nullableSingle(
      await this.db
        .update(assignments)
        .set({
          assessmentMode: input.assessmentMode,
          displayOrder: input.displayOrder,
          availableFrom: input.availableFrom,
          availableUntil: input.availableUntil,
          gradesVisibleAt: input.gradesVisibleAt,
          workVisibility: input.workVisibility,
          workVisibleAt: input.workVisibleAt,
          contentRevisionId: input.contentRevisionId,
          description: input.description,
          dueAt: input.dueAt,
          listed: input.listed,
          maxAttempts: input.maxAttempts,
          timeLimitMinutes: input.timeLimitMinutes,
          title: input.title,
          updatedAt: input.updatedAt,
        })
        .where(
          and(eq(assignments.id, input.id), eq(assignments.state, "draft")),
        )
        .returning(),
    );

    return row === null ? null : mapAssignment(row);
  }
}

class SqliteAssessmentStore implements AssessmentStore {
  constructor(private readonly db: AppDatabase) {}

  /**
   * Allocating an attempt is one statement on purpose: the next ordinal and
   * the cap check both read `attempts` inside the same `INSERT ... SELECT`,
   * so two concurrent begins cannot each see the same count and both write.
   * The query builder cannot express that, so it stays hand-written SQL, run
   * through the same connection as every other read and write.
   */
  async beginAttempt(input: BeginAttemptInput): Promise<Attempt | null> {
    const rows = await this.db.all<Record<string, unknown>>(sql`
      INSERT INTO attempts (
        id,
        assignment_id,
        user_id,
        ordinal,
        opened_at,
        expires_at,
        created_from,
        status
      )
      SELECT
        ${input.id},
        ${input.assignmentId},
        ${input.userId},
        COALESCE((
          SELECT MAX(ordinal)
          FROM attempts
          WHERE assignment_id = ${input.assignmentId}
            AND user_id = ${input.userId}
        ), 0) + 1,
        ${input.openedAt},
        ${input.expiresAt},
        ${input.createdFrom},
        'active'
      WHERE ${input.maxAttempts} IS NULL OR (
        SELECT COUNT(1)
        FROM attempts
        WHERE assignment_id = ${input.assignmentId}
          AND user_id = ${input.userId}
          AND status <> 'voided'
      ) < ${input.maxAttempts}
      RETURNING *`);
    const row = nullableSingle(rows);

    return row === null ? null : mapRawAttempt(row);
  }

  async expireOpenAttempts(
    assignmentId: AppId,
    userId: AppId,
    now: string,
  ): Promise<Attempt[]> {
    const rows = await this.db
      .update(attempts)
      .set({ status: "expired" })
      .where(
        and(
          eq(attempts.assignmentId, assignmentId),
          eq(attempts.userId, userId),
          eq(attempts.status, "active"),
          lte(attempts.expiresAt, now),
        ),
      )
      .returning();

    return rows.map(mapAttempt);
  }

  async getAttempt(id: AppId): Promise<Attempt | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(attempts)
        .where(eq(attempts.id, id))
        .limit(1),
    );

    return row === null ? null : mapAttempt(row);
  }

  async getSubmission(id: AppId): Promise<Submission | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(submissions)
        .where(eq(submissions.id, id))
        .limit(1),
    );

    return row === null ? null : mapSubmission(row);
  }

  async listAttemptsForAssignment(assignmentId: AppId): Promise<Attempt[]> {
    const rows = await this.db
      .select()
      .from(attempts)
      .where(eq(attempts.assignmentId, assignmentId))
      .orderBy(asc(attempts.userId), asc(attempts.ordinal));

    return rows.map(mapAttempt);
  }

  async listAttemptsForAssignmentUser(
    assignmentId: AppId,
    userId: AppId,
  ): Promise<Attempt[]> {
    const rows = await this.db
      .select()
      .from(attempts)
      .where(
        and(
          eq(attempts.assignmentId, assignmentId),
          eq(attempts.userId, userId),
        ),
      )
      .orderBy(asc(attempts.ordinal));

    return rows.map(mapAttempt);
  }

  /**
   * Void an attempt, or return null when there is no such live attempt.
   *
   * The update is conditional on the attempt not being voided already, so of
   * two staff resetting the same attempt at once exactly one gets it back. No
   * replacement is opened: the student begins the next attempt themselves,
   * through the start page, as they began this one.
   */
  async voidAttempt(input: VoidAttemptInput): Promise<Attempt | null> {
    const rows = await this.db
      .update(attempts)
      .set({
        status: "voided",
        voidReason: "reset",
        voidedAt: input.voidedAt,
        voidedById: input.voidedById,
      })
      .where(
        and(
          eq(attempts.id, input.attemptId),
          eq(attempts.assignmentId, input.assignmentId),
          eq(attempts.userId, input.userId),
          ne(attempts.status, "voided"),
        ),
      )
      .returning();
    const row = nullableSingle(rows);

    return row === null ? null : mapAttempt(row);
  }

  async appendSubmission(input: AppendSubmissionInput): Promise<Submission> {
    return mapSubmission(
      single(
        await this.db
          .insert(submissions)
          .values({
            id: input.id,
            attemptId: input.attemptId,
            userId: input.userId,
            contentRevisionId: input.contentRevisionId ?? null,
            exerciseId: input.exerciseId ?? null,
            declarationHash: input.declarationHash ?? null,
            answerKind: input.answerKind ?? null,
            idempotencyKey: input.idempotencyKey,
            answerJson: input.answer,
            submittedAt: input.submittedAt,
          })
          .returning(),
      ),
    );
  }

  async listSubmissionsForAttempt(attemptId: AppId): Promise<Submission[]> {
    const rows = await this.db
      .select()
      .from(submissions)
      .where(eq(submissions.attemptId, attemptId))
      .orderBy(asc(submissions.submittedAt), asc(submissions.id));

    return rows.map(mapSubmission);
  }

  async appendEvaluation(input: AppendEvaluationInput): Promise<Evaluation> {
    return mapEvaluation(
      single(
        await this.db
          .insert(evaluations)
          .values({
            id: input.id,
            submissionId: input.submissionId,
            evaluatorKind: input.evaluatorKind,
            checkerVersion: input.checkerVersion,
            resultJson: input.result,
            score: input.score,
            maxScore: input.maxScore,
            createdAt: input.createdAt,
          })
          .returning(),
      ),
    );
  }

  async listEvaluationsForSubmission(
    submissionId: AppId,
  ): Promise<Evaluation[]> {
    const rows = await this.db
      .select()
      .from(evaluations)
      .where(eq(evaluations.submissionId, submissionId))
      .orderBy(asc(evaluations.createdAt), asc(evaluations.id));

    return rows.map(mapEvaluation);
  }

  async listSubmissionsForAssignment(
    assignmentId: AppId,
    userId?: AppId,
  ): Promise<Submission[]> {
    const rows = await this.db
      .select({ submission: submissions })
      .from(submissions)
      .innerJoin(attempts, eq(attempts.id, submissions.attemptId))
      .where(this.assignmentWorkFilter(assignmentId, userId))
      .orderBy(asc(submissions.submittedAt), asc(submissions.id));

    return rows.map((row) => mapSubmission(row.submission));
  }

  async listEvaluationsForAssignment(
    assignmentId: AppId,
    userId?: AppId,
  ): Promise<Evaluation[]> {
    const rows = await this.db
      .select({ evaluation: evaluations })
      .from(evaluations)
      .innerJoin(submissions, eq(submissions.id, evaluations.submissionId))
      .innerJoin(attempts, eq(attempts.id, submissions.attemptId))
      .where(this.assignmentWorkFilter(assignmentId, userId))
      .orderBy(asc(evaluations.createdAt), asc(evaluations.id));

    return rows.map((row) => mapEvaluation(row.evaluation));
  }

  private assignmentWorkFilter(assignmentId: AppId, userId?: AppId) {
    return and(
      eq(attempts.assignmentId, assignmentId),
      userId === undefined ? undefined : eq(attempts.userId, userId),
    );
  }

  /**
   * The scope's student filter, on the attempt: submissions and evaluations
   * reach it through their attempt, which is the row that says whose work
   * and for which assignment it is.
   */
  private scopeFilter(scope: ScoringScope, slice: readonly AppId[]) {
    return and(
      inArray(attempts.assignmentId, slice),
      scope.userId === undefined
        ? undefined
        : eq(attempts.userId, scope.userId),
    );
  }

  async listAttemptsForScoring(scope: ScoringScope): Promise<Attempt[]> {
    return overSlices(scope.assignmentIds, async (slice) => {
      const rows = await this.db
        .select()
        .from(attempts)
        .where(this.scopeFilter(scope, slice));

      return rows.map(mapAttempt);
    });
  }

  async listSubmissionsForScoring(
    scope: ScoringScope,
  ): Promise<SubmissionForScoring[]> {
    return overSlices(scope.assignmentIds, (slice) =>
      this.db
        .select({
          attemptId: submissions.attemptId,
          exerciseId: submissions.exerciseId,
          id: submissions.id,
          submittedAt: submissions.submittedAt,
          userId: submissions.userId,
        })
        .from(submissions)
        .innerJoin(attempts, eq(attempts.id, submissions.attemptId))
        .where(this.scopeFilter(scope, slice)),
    );
  }

  async listEvaluationsForScoring(
    scope: ScoringScope,
  ): Promise<EvaluationForScoring[]> {
    return overSlices(scope.assignmentIds, (slice) =>
      this.db
        .select({
          createdAt: evaluations.createdAt,
          evaluatorKind: evaluations.evaluatorKind,
          id: evaluations.id,
          score: evaluations.score,
          submissionId: evaluations.submissionId,
          voidedAt: evaluations.voidedAt,
        })
        .from(evaluations)
        .innerJoin(submissions, eq(submissions.id, evaluations.submissionId))
        .innerJoin(attempts, eq(attempts.id, submissions.attemptId))
        .where(this.scopeFilter(scope, slice)),
    );
  }

  async hasEvaluatedWork(assignmentId: AppId): Promise<boolean> {
    const rows = await this.db
      .select({ id: evaluations.id })
      .from(evaluations)
      .innerJoin(submissions, eq(submissions.id, evaluations.submissionId))
      .innerJoin(attempts, eq(attempts.id, submissions.attemptId))
      .where(
        and(
          eq(attempts.assignmentId, assignmentId),
          ne(attempts.status, "voided"),
          isNull(evaluations.voidedAt),
        ),
      )
      .limit(1);

    return rows.length > 0;
  }

  async appendSubmissionWithEvaluation(
    submission: AppendSubmissionInput,
    evaluation: AppendEvaluationInput,
  ): Promise<{
    readonly evaluation: Evaluation;
    readonly submission: Submission;
  }> {
    const submissionQuery = this.db
      .insert(submissions)
      .values({
        id: submission.id,
        attemptId: submission.attemptId,
        userId: submission.userId,
        contentRevisionId: submission.contentRevisionId ?? null,
        exerciseId: submission.exerciseId ?? null,
        declarationHash: submission.declarationHash ?? null,
        answerKind: submission.answerKind ?? null,
        idempotencyKey: submission.idempotencyKey,
        answerJson: submission.answer,
        submittedAt: submission.submittedAt,
      })
      .returning();
    const evaluationQuery = this.db
      .insert(evaluations)
      .values({
        id: evaluation.id,
        submissionId: evaluation.submissionId,
        evaluatorKind: evaluation.evaluatorKind,
        checkerVersion: evaluation.checkerVersion,
        resultJson: evaluation.result,
        score: evaluation.score,
        maxScore: evaluation.maxScore,
        createdAt: evaluation.createdAt,
      })
      .returning();
    const [submissionRows, evaluationRows] = await this.db.batch([
      submissionQuery,
      evaluationQuery,
    ]);

    return {
      submission: mapSubmission(single(submissionRows)),
      evaluation: mapEvaluation(single(evaluationRows)),
    };
  }
}

class SqlitePlatformCapabilityStore implements PlatformCapabilityStore {
  constructor(private readonly db: AppDatabase) {}

  async grant(
    input: GrantPlatformCapabilityInput,
  ): Promise<PlatformCapabilityGrant> {
    const existing = nullableSingle(
      await this.db
        .select()
        .from(platformCapabilityGrants)
        .where(
          and(
            eq(platformCapabilityGrants.userId, input.userId),
            eq(platformCapabilityGrants.capability, input.capability),
            isNull(platformCapabilityGrants.revokedAt),
          ),
        )
        .limit(1),
    );

    if (existing !== null) {
      return mapPlatformCapabilityGrant(existing);
    }

    return mapPlatformCapabilityGrant(
      single(
        await this.db
          .insert(platformCapabilityGrants)
          .values(input)
          .returning(),
      ),
    );
  }

  async hasAnyActiveSiteAdmin(): Promise<boolean> {
    const row = nullableSingle(
      await this.db
        .select({ id: platformCapabilityGrants.id })
        .from(platformCapabilityGrants)
        .where(
          and(
            eq(platformCapabilityGrants.capability, "site_admin"),
            isNull(platformCapabilityGrants.revokedAt),
          ),
        )
        .limit(1),
    );

    return row !== null;
  }

  async listActiveForUser(userId: AppId): Promise<PlatformCapabilityGrant[]> {
    const rows = await this.db
      .select()
      .from(platformCapabilityGrants)
      .where(
        and(
          eq(platformCapabilityGrants.userId, userId),
          isNull(platformCapabilityGrants.revokedAt),
        ),
      )
      .orderBy(
        asc(platformCapabilityGrants.capability),
        asc(platformCapabilityGrants.grantedAt),
      );

    return rows.map(mapPlatformCapabilityGrant);
  }

  async revoke(
    input: RevokePlatformCapabilityInput,
  ): Promise<PlatformCapabilityGrant | null> {
    const row = nullableSingle(
      await this.db
        .update(platformCapabilityGrants)
        .set({ revokedAt: input.revokedAt })
        .where(
          and(
            eq(platformCapabilityGrants.userId, input.userId),
            eq(platformCapabilityGrants.capability, input.capability),
            isNull(platformCapabilityGrants.revokedAt),
          ),
        )
        .returning(),
    );

    return row === null ? null : mapPlatformCapabilityGrant(row);
  }
}

class SqliteAdminAuditStore implements AdminAuditStore {
  constructor(private readonly db: AppDatabase) {}

  async append(input: CreateAdminAuditEventInput): Promise<AdminAuditEvent> {
    return mapAdminAuditEvent(
      single(
        await this.db
          .insert(adminAuditEvents)
          .values({
            action: input.action,
            actorUserId: input.actorUserId,
            createdAt: input.createdAt,
            id: input.id,
            metadataJson: input.metadata,
            requestId: input.requestId,
            targetCourseId: input.targetCourseId,
            targetUserId: input.targetUserId,
          })
          .returning(),
      ),
    );
  }

  async listRecent(limit: number): Promise<AdminAuditEvent[]> {
    const rows = await this.db
      .select()
      .from(adminAuditEvents)
      .orderBy(desc(adminAuditEvents.createdAt), desc(adminAuditEvents.id))
      .limit(Math.min(Math.max(limit, 1), 100));

    return rows.map(mapAdminAuditEvent);
  }
}

const NATIVE_REGISTRATION_KEY = "native_registration";
const ABOUT_PAGE_KEY = "about_page";

/*
 * A value this build cannot read is a database written by another version, not
 * a reason to fall back: a registration setting read as its default would open
 * registration, and an About page read as absent would drop what an operator
 * may be obliged to publish. Both refuse loudly instead.
 */

function nativeRegistrationFromRow(value: string): NativeRegistration {
  if (!isNativeRegistration(value)) {
    throw new Error(
      `Unknown native_registration setting: ${JSON.stringify(value)}.`,
    );
  }

  return value;
}

function aboutPageFromRow(value: string): AboutPage {
  const parsed: unknown = JSON.parse(value);

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as { html?: unknown }).html !== "string" ||
    typeof (parsed as { source?: unknown }).source !== "string"
  ) {
    throw new Error("Unreadable about_page setting.");
  }

  const page = parsed as AboutPage;

  return { html: page.html, source: page.source };
}

class SqliteCalendarFeedStore implements CalendarFeedStore {
  constructor(private readonly db: AppDatabase) {}

  async getForUser(userId: AppId): Promise<CalendarFeed | null> {
    const [row] = await this.db
      .select({
        createdAt: calendarFeeds.createdAt,
        userId: calendarFeeds.userId,
      })
      .from(calendarFeeds)
      .where(eq(calendarFeeds.userId, userId));

    return row ?? null;
  }

  async getByTokenHash(tokenHash: string): Promise<CalendarFeed | null> {
    const [row] = await this.db
      .select({
        createdAt: calendarFeeds.createdAt,
        userId: calendarFeeds.userId,
      })
      .from(calendarFeeds)
      .where(eq(calendarFeeds.tokenHash, tokenHash));

    return row ?? null;
  }

  async replace(input: ReplaceCalendarFeedInput): Promise<CalendarFeed> {
    await this.db
      .insert(calendarFeeds)
      .values(input)
      .onConflictDoUpdate({
        set: { createdAt: input.createdAt, tokenHash: input.tokenHash },
        target: calendarFeeds.userId,
      });

    return { createdAt: input.createdAt, userId: input.userId };
  }

  async delete(userId: AppId): Promise<void> {
    await this.db
      .delete(calendarFeeds)
      .where(eq(calendarFeeds.userId, userId));
  }
}

class SqliteSiteSettingsStore implements SiteSettingsStore {
  constructor(private readonly db: AppDatabase) {}

  async read(): Promise<SiteSettings> {
    const rows = await this.db.select().from(siteSettings);
    const stored = (key: string) =>
      rows.find((row) => row.key === key)?.value;
    const registration = stored(NATIVE_REGISTRATION_KEY);
    const about = stored(ABOUT_PAGE_KEY);

    return {
      about:
        about === undefined
          ? DEFAULT_SITE_SETTINGS.about
          : aboutPageFromRow(about),
      nativeRegistration:
        registration === undefined
          ? DEFAULT_SITE_SETTINGS.nativeRegistration
          : nativeRegistrationFromRow(registration),
    };
  }

  setNativeRegistration(input: SetNativeRegistrationInput): Promise<void> {
    return this.write(NATIVE_REGISTRATION_KEY, input, input.value);
  }

  // A cleared page is a missing row, as a fresh instance has, rather than a
  // stored null: then there is one way for an instance to have no page.
  async setAboutPage(input: SetAboutPageInput): Promise<void> {
    if (input.value === null) {
      await this.db
        .delete(siteSettings)
        .where(eq(siteSettings.key, ABOUT_PAGE_KEY));
      return;
    }

    await this.write(
      ABOUT_PAGE_KEY,
      input,
      JSON.stringify({ html: input.value.html, source: input.value.source }),
    );
  }

  private async write(
    key: string,
    by: { readonly updatedAt: string; readonly updatedById: AppId },
    value: string,
  ): Promise<void> {
    await this.db
      .insert(siteSettings)
      .values({
        key,
        updatedAt: by.updatedAt,
        updatedById: by.updatedById,
        value,
      })
      .onConflictDoUpdate({
        target: siteSettings.key,
        set: {
          updatedAt: by.updatedAt,
          updatedById: by.updatedById,
          value,
        },
      });
  }
}

class SqliteAdminStatsStore implements AdminStatsStore {
  constructor(private readonly db: AppDatabase) {}

  async getGlobalStats(): Promise<AdminGlobalStats> {
    const [
      usersRows,
      activeCoursesRows,
      assignmentsRows,
      submissionsRows,
      gradingWorkRows,
    ] = await this.db.batch([
      this.db.select({ count: count() }).from(users),
      this.db
        .select({ count: count() })
        .from(courses)
        .where(isNull(courses.archivedAt)),
      this.db.select({ count: count() }).from(assignments),
      this.db.select({ count: count() }).from(submissions),
      this.db
        .select({ count: count() })
        .from(evaluations)
        .where(eq(evaluations.evaluatorKind, "manual")),
    ]);

    return {
      activeCourses: single(activeCoursesRows).count,
      assignments: single(assignmentsRows).count,
      gradingWork: single(gradingWorkRows).count,
      submissions: single(submissionsRows).count,
      users: single(usersRows).count,
    };
  }
}

/** Columns a ledger row binds, and so how many rows fit one statement. */
const SCORE_ROWS_PER_STATEMENT = Math.floor(WRITE_PARAMS_PER_STATEMENT / 6);

class SqliteScoreStore implements ScoreStore {
  constructor(private readonly db: AppDatabase) {}

  async getAssignmentScore(
    assignmentId: AppId,
    userId: AppId,
  ): Promise<AssignmentScore | null> {
    const row = nullableSingle(
      await this.db
        .select()
        .from(assignmentScores)
        .where(
          and(
            eq(assignmentScores.assignmentId, assignmentId),
            eq(assignmentScores.userId, userId),
          ),
        )
        .limit(1),
    );

    return row === null ? null : mapAssignmentScore(row);
  }

  async listAssignmentScores(
    assignmentId: AppId,
  ): Promise<AssignmentScore[]> {
    const rows = await this.db
      .select()
      .from(assignmentScores)
      .where(eq(assignmentScores.assignmentId, assignmentId))
      .orderBy(asc(assignmentScores.userId));

    return rows.map(mapAssignmentScore);
  }

  async listAssignmentScoresInScope(
    scope: ScoringScope,
  ): Promise<AssignmentScore[]> {
    const rows = await overSlices(scope.assignmentIds, (slice) =>
      this.db
        .select()
        .from(assignmentScores)
        .where(
          and(
            inArray(assignmentScores.assignmentId, slice),
            scope.userId === undefined
              ? undefined
              : eq(assignmentScores.userId, scope.userId),
          ),
        ),
    );

    return rows.map(mapAssignmentScore);
  }

  async upsertAssignmentScoreWithGradeJobs(
    input: UpsertAssignmentScoreInput,
    jobs: readonly EnqueueLtiGradeJobInput[],
  ): Promise<AssignmentScore> {
    if (jobs.length === 0) {
      return this.upsertedScore(await this.scoreUpsertQuery([input]), input);
    }

    const [scoreRows] = await this.db.batch([
      this.scoreUpsertQuery([input]),
      ...chunked(jobs, GRADE_JOB_ROWS_PER_STATEMENT).map((chunk) =>
        gradeJobUpsertQuery(this.db, chunk),
      ),
    ]);

    return this.upsertedScore(scoreRows, input);
  }

  async upsertAssignmentScoresWithGradeJobs(
    entries: readonly AssignmentScoreLedgerWrite[],
  ): Promise<void> {
    // Each batch is one transaction holding whole entries — a score never
    // commits apart from the jobs it owes — and a few statements at most, so
    // a course's worth of entries is a handful of round trips whichever way
    // the platform counts a batch.
    for (const batch of chunked(entries, WRITE_ROWS_PER_BATCH)) {
      const scores = batch.map((entry) => entry.score);
      const jobs = batch.flatMap((entry) => entry.jobs);
      const [first, ...rest] = [
        ...chunked(scores, SCORE_ROWS_PER_STATEMENT).map((chunk) =>
          this.scoreUpsertQuery(chunk),
        ),
        ...chunked(jobs, GRADE_JOB_ROWS_PER_STATEMENT).map((chunk) =>
          gradeJobUpsertQuery(this.db, chunk),
        ),
      ];

      if (first !== undefined) {
        await this.db.batch([first, ...rest]);
      }
    }
  }

  /**
   * One statement upserting up to {@link SCORE_ROWS_PER_STATEMENT} scores.
   * The `setWhere` guard keeps a refresh that lost a race from regressing
   * the stored score: projections are stamped after their reads, so an
   * older `calculatedAt` means older data. The clause reads each row's own
   * values from `excluded`, so it holds row by row however many there are.
   */
  private scoreUpsertQuery(inputs: readonly UpsertAssignmentScoreInput[]) {
    return this.db
      .insert(assignmentScores)
      .values([...inputs])
      .onConflictDoUpdate({
        target: [assignmentScores.assignmentId, assignmentScores.userId],
        set: {
          calculatedAt: sql`excluded.calculated_at`,
          maxScore: sql`excluded.max_score`,
          score: sql`excluded.score`,
          status: sql`excluded.status`,
        },
        setWhere: sql`excluded.calculated_at >= ${assignmentScores.calculatedAt}`,
      })
      .returning();
  }

  /** An empty upsert result means a newer projection already won the row. */
  private async upsertedScore(
    rows: (typeof assignmentScores.$inferSelect)[],
    input: UpsertAssignmentScoreInput,
  ): Promise<AssignmentScore> {
    if (rows.length > 0) {
      return mapAssignmentScore(single(rows));
    }

    const current = await this.getAssignmentScore(
      input.assignmentId,
      input.userId,
    );

    if (current === null) {
      throw new Error("assignment score upsert wrote no row");
    }

    return current;
  }
}

class SqliteLtiStore implements LtiStore {
  constructor(private readonly db: AppDatabase) {}

  async createPlatform(input: CreateLtiPlatformInput): Promise<LtiPlatform> {
    return single(
      await this.db
        .insert(ltiPlatforms)
        .values({
          id: input.id,
          name: input.name,
          issuer: input.issuer,
          clientId: input.clientId,
          authorizationEndpoint: input.authorizationEndpoint,
          tokenEndpoint: input.tokenEndpoint,
          tokenAudience: input.tokenAudience ?? null,
          jwksUri: input.jwksUri,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        })
        .returning(),
    );
  }

  async updatePlatform(
    input: UpdateLtiPlatformInput,
  ): Promise<LtiPlatform | null> {
    const { id, ...changes } = input;

    return nullableSingle(
      await this.db
        .update(ltiPlatforms)
        .set(changes)
        .where(eq(ltiPlatforms.id, id))
        .returning(),
    );
  }

  async getPlatformById(id: AppId): Promise<LtiPlatform | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiPlatforms)
        .where(eq(ltiPlatforms.id, id))
        .limit(1),
    );
  }

  async getPlatformByIssuerClientId(
    issuer: string,
    clientId: string,
  ): Promise<LtiPlatform | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiPlatforms)
        .where(
          and(
            eq(ltiPlatforms.issuer, issuer),
            eq(ltiPlatforms.clientId, clientId),
          ),
        )
        .limit(1),
    );
  }

  async listPlatforms(): Promise<LtiPlatform[]> {
    return this.db
      .select()
      .from(ltiPlatforms)
      .orderBy(asc(ltiPlatforms.name), asc(ltiPlatforms.id));
  }

  async listPlatformsByIssuer(issuer: string): Promise<LtiPlatform[]> {
    return this.db
      .select()
      .from(ltiPlatforms)
      .where(eq(ltiPlatforms.issuer, issuer))
      .orderBy(asc(ltiPlatforms.id));
  }

  async setPlatformDisabled(
    id: AppId,
    disabledAt: string | null,
    updatedAt: string,
  ): Promise<LtiPlatform | null> {
    return nullableSingle(
      await this.db
        .update(ltiPlatforms)
        .set({ disabledAt, updatedAt })
        .where(eq(ltiPlatforms.id, id))
        .returning(),
    );
  }

  async createDeployment(
    input: CreateLtiDeploymentInput,
  ): Promise<LtiDeployment> {
    return single(
      await this.db.insert(ltiDeployments).values(input).returning(),
    );
  }

  async deleteDeployment(platformId: AppId, id: AppId): Promise<boolean> {
    const deleted = await this.db
      .delete(ltiDeployments)
      .where(
        and(
          eq(ltiDeployments.id, id),
          eq(ltiDeployments.platformId, platformId),
        ),
      )
      .returning();

    return deleted.length > 0;
  }

  async getDeployment(
    platformId: AppId,
    deploymentId: string,
  ): Promise<LtiDeployment | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiDeployments)
        .where(
          and(
            eq(ltiDeployments.platformId, platformId),
            eq(ltiDeployments.deploymentId, deploymentId),
          ),
        )
        .limit(1),
    );
  }

  async listDeploymentsForPlatform(
    platformId: AppId,
  ): Promise<LtiDeployment[]> {
    return this.db
      .select()
      .from(ltiDeployments)
      .where(eq(ltiDeployments.platformId, platformId))
      .orderBy(asc(ltiDeployments.createdAt), asc(ltiDeployments.id));
  }

  async createContext(input: CreateLtiContextInput): Promise<LtiContext> {
    return single(
      await this.db.insert(ltiContexts).values(input).returning(),
    );
  }

  async getContext(
    deploymentId: AppId,
    contextId: string,
  ): Promise<LtiContext | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiContexts)
        .where(
          and(
            eq(ltiContexts.deploymentId, deploymentId),
            eq(ltiContexts.contextId, contextId),
          ),
        )
        .limit(1),
    );
  }

  async getContextById(id: AppId): Promise<LtiContext | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiContexts)
        .where(eq(ltiContexts.id, id))
        .limit(1),
    );
  }

  async listPlatformNamesForCourses(
    courseIds: readonly AppId[],
  ): Promise<CoursePlatformName[]> {
    const rows = await overSlices(unique(courseIds), (slice) =>
      this.db
        .select({
          courseId: ltiContexts.courseId,
          linkedAt: ltiContexts.createdAt,
          platformName: ltiPlatforms.name,
        })
        .from(ltiContexts)
        .innerJoin(
          ltiDeployments,
          eq(ltiContexts.deploymentId, ltiDeployments.id),
        )
        .innerJoin(
          ltiPlatforms,
          eq(ltiDeployments.platformId, ltiPlatforms.id),
        )
        .where(inArray(ltiContexts.courseId, [...slice])),
    );
    // Sorted here rather than in SQL, since the slices each come back in
    // their own order; and one row per course and platform, since a course
    // can be linked from two contexts on the same LMS.
    const seen = new Set<string>();

    return rows
      .sort((left, right) => left.linkedAt.localeCompare(right.linkedAt))
      .filter((row) => {
        const key = JSON.stringify([row.courseId, row.platformName]);

        if (seen.has(key)) {
          return false;
        }

        seen.add(key);
        return true;
      })
      .map(({ courseId, platformName }) => ({ courseId, platformName }));
  }

  async getResourceLinkById(id: AppId): Promise<LtiResourceLink | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiResourceLinks)
        .where(eq(ltiResourceLinks.id, id))
        .limit(1),
    );
  }

  async listResourceLinksForCourse(
    courseId: AppId,
  ): Promise<LtiResourceLink[]> {
    const rows = await this.db
      .select({ link: ltiResourceLinks })
      .from(ltiResourceLinks)
      .innerJoin(ltiContexts, eq(ltiResourceLinks.contextId, ltiContexts.id))
      .where(eq(ltiContexts.courseId, courseId))
      .orderBy(asc(ltiResourceLinks.createdAt), asc(ltiResourceLinks.id));

    return rows.map((row) => row.link);
  }

  async getResourceLink(
    contextRowId: AppId,
    resourceLinkId: string,
  ): Promise<LtiResourceLink | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiResourceLinks)
        .where(
          and(
            eq(ltiResourceLinks.contextId, contextRowId),
            eq(ltiResourceLinks.resourceLinkId, resourceLinkId),
          ),
        )
        .limit(1),
    );
  }

  async setResourceLinkAssignment(
    id: AppId,
    assignmentId: AppId | null,
    updatedAt: string,
  ): Promise<LtiResourceLink | null> {
    return nullableSingle(
      await this.db
        .update(ltiResourceLinks)
        .set({ assignmentId, updatedAt })
        .where(eq(ltiResourceLinks.id, id))
        .returning(),
    );
  }

  async upsertResourceLink(
    input: UpsertLtiResourceLinkInput,
  ): Promise<LtiResourceLink> {
    // The launch refreshes the platform-owned fields (title, AGS line item)
    // but must never touch the Carnap-owned assignment mapping. Both claims
    // are optional per launch — an instructor preview often omits the AGS
    // endpoint — so an absent value never erases one captured earlier.
    const refresh: {
      updatedAt: string;
      title?: string;
      agsLineItemUrl?: string;
    } = { updatedAt: input.now };

    if (input.title !== "") {
      refresh.title = input.title;
    }

    if (input.agsLineItemUrl !== null) {
      refresh.agsLineItemUrl = input.agsLineItemUrl;
    }

    return single(
      await this.db
        .insert(ltiResourceLinks)
        .values({
          id: input.id,
          contextId: input.contextId,
          resourceLinkId: input.resourceLinkId,
          title: input.title,
          assignmentId: null,
          agsLineItemUrl: input.agsLineItemUrl,
          createdAt: input.now,
          updatedAt: input.now,
        })
        .onConflictDoUpdate({
          target: [
            ltiResourceLinks.contextId,
            ltiResourceLinks.resourceLinkId,
          ],
          set: refresh,
        })
        .returning(),
    );
  }

  async createLoginState(
    input: CreateLtiLoginStateInput,
  ): Promise<LtiLoginState> {
    // Nothing else ever deletes these rows, so each initiation sweeps out the
    // expired ones — one row per launch attempt would otherwise accumulate
    // forever.
    await this.db
      .delete(ltiLoginStates)
      .where(lte(ltiLoginStates.expiresAt, input.createdAt));

    return single(
      await this.db.insert(ltiLoginStates).values(input).returning(),
    );
  }

  async consumeLoginState(
    stateHash: string,
    now: string,
  ): Promise<LtiLoginState | null> {
    return nullableSingle(
      await this.db
        .update(ltiLoginStates)
        .set({ consumedAt: now })
        .where(
          and(
            eq(ltiLoginStates.stateHash, stateHash),
            isNull(ltiLoginStates.consumedAt),
            gt(ltiLoginStates.expiresAt, now),
          ),
        )
        .returning(),
    );
  }

  async createLinkChallenge(
    input: CreateLtiLinkChallengeInput,
  ): Promise<LtiLinkChallenge> {
    // Same sweep as login states: expired challenges have no readers.
    await this.db
      .delete(ltiLinkChallenges)
      .where(lte(ltiLinkChallenges.expiresAt, input.createdAt));

    return single(
      await this.db.insert(ltiLinkChallenges).values(input).returning(),
    );
  }

  async consumeLinkChallenge(
    tokenHash: string,
    now: string,
  ): Promise<LtiLinkChallenge | null> {
    return nullableSingle(
      await this.db
        .update(ltiLinkChallenges)
        .set({ consumedAt: now })
        .where(
          and(
            eq(ltiLinkChallenges.tokenHash, tokenHash),
            isNull(ltiLinkChallenges.consumedAt),
            gt(ltiLinkChallenges.expiresAt, now),
          ),
        )
        .returning(),
    );
  }

  async deleteLinkChallenge(tokenHash: string): Promise<void> {
    await this.db
      .delete(ltiLinkChallenges)
      .where(eq(ltiLinkChallenges.tokenHash, tokenHash));
  }

  async getLinkChallenge(
    tokenHash: string,
    now: string,
  ): Promise<LtiLinkChallenge | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiLinkChallenges)
        .where(
          and(
            eq(ltiLinkChallenges.tokenHash, tokenHash),
            isNull(ltiLinkChallenges.consumedAt),
            gt(ltiLinkChallenges.expiresAt, now),
          ),
        )
        .limit(1),
    );
  }

  async getPendingLinkChallenge(
    platformId: AppId,
    subject: string,
    userId: AppId,
    now: string,
  ): Promise<LtiLinkChallenge | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiLinkChallenges)
        .where(
          and(
            eq(ltiLinkChallenges.platformId, platformId),
            eq(ltiLinkChallenges.subject, subject),
            eq(ltiLinkChallenges.userId, userId),
            isNull(ltiLinkChallenges.consumedAt),
            gt(ltiLinkChallenges.expiresAt, now),
          ),
        )
        .limit(1),
    );
  }

  async getDeploymentById(id: AppId): Promise<LtiDeployment | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiDeployments)
        .where(eq(ltiDeployments.id, id))
        .limit(1),
    );
  }

  async listResourceLinksForAssignment(
    assignmentId: AppId,
  ): Promise<LtiResourceLink[]> {
    return this.db
      .select()
      .from(ltiResourceLinks)
      .where(eq(ltiResourceLinks.assignmentId, assignmentId))
      .orderBy(asc(ltiResourceLinks.createdAt), asc(ltiResourceLinks.id));
  }

  async createDeepLinkRequest(
    input: CreateLtiDeepLinkRequestInput,
  ): Promise<LtiDeepLinkRequest> {
    // Same sweep as login states: expired requests have no readers.
    await this.db
      .delete(ltiDeepLinkRequests)
      .where(lte(ltiDeepLinkRequests.expiresAt, input.createdAt));

    return single(
      await this.db.insert(ltiDeepLinkRequests).values(input).returning(),
    );
  }

  async getDeepLinkRequest(
    tokenHash: string,
    now: string,
  ): Promise<LtiDeepLinkRequest | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiDeepLinkRequests)
        .where(
          and(
            eq(ltiDeepLinkRequests.tokenHash, tokenHash),
            isNull(ltiDeepLinkRequests.consumedAt),
            gt(ltiDeepLinkRequests.expiresAt, now),
          ),
        )
        .limit(1),
    );
  }

  async consumeDeepLinkRequest(
    tokenHash: string,
    now: string,
  ): Promise<LtiDeepLinkRequest | null> {
    return nullableSingle(
      await this.db
        .update(ltiDeepLinkRequests)
        .set({ consumedAt: now })
        .where(
          and(
            eq(ltiDeepLinkRequests.tokenHash, tokenHash),
            isNull(ltiDeepLinkRequests.consumedAt),
            gt(ltiDeepLinkRequests.expiresAt, now),
          ),
        )
        .returning(),
    );
  }

  async enqueueGradeJob(
    input: EnqueueLtiGradeJobInput,
  ): Promise<LtiGradeJob | null> {
    return nullableSingle(await gradeJobUpsertQuery(this.db, [input]));
  }

  async enqueueGradeJobs(
    inputs: readonly EnqueueLtiGradeJobInput[],
  ): Promise<void> {
    for (const batch of chunked(inputs, WRITE_ROWS_PER_BATCH)) {
      const [first, ...rest] = chunked(
        batch,
        GRADE_JOB_ROWS_PER_STATEMENT,
      ).map((chunk) => gradeJobUpsertQuery(this.db, chunk));

      if (first !== undefined) {
        await this.db.batch([first, ...rest]);
      }
    }
  }

  async getGradeJob(
    resourceLinkId: AppId,
    userId: AppId,
  ): Promise<LtiGradeJob | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiGradeJobs)
        .where(
          and(
            eq(ltiGradeJobs.resourceLinkId, resourceLinkId),
            eq(ltiGradeJobs.userId, userId),
          ),
        )
        .limit(1),
    );
  }

  async claimDueGradeJobs(
    now: string,
    reclaimSendingBefore: string,
    limit: number,
  ): Promise<LtiGradeJob[]> {
    // One statement so concurrent processors can never claim the same job.
    // `sending` rows older than the reclaim horizon were abandoned by a
    // worker that died mid-delivery and go back into the batch. The stamped
    // `updatedAt` doubles as the claim's ownership token.
    const due = this.db
      .select({ id: ltiGradeJobs.id })
      .from(ltiGradeJobs)
      .where(
        or(
          and(
            eq(ltiGradeJobs.status, "pending"),
            lte(ltiGradeJobs.nextAttemptAt, now),
          ),
          and(
            eq(ltiGradeJobs.status, "sending"),
            lte(ltiGradeJobs.updatedAt, reclaimSendingBefore),
          ),
        ),
      )
      .orderBy(asc(ltiGradeJobs.nextAttemptAt))
      .limit(limit);

    return this.db
      .update(ltiGradeJobs)
      .set({ status: "sending", updatedAt: now })
      .where(inArray(ltiGradeJobs.id, due))
      .returning();
  }

  async completeGradeJob(
    id: AppId,
    claimedAt: string,
    now: string,
  ): Promise<LtiGradeJob | null> {
    // Guarded on the claim stamp: an enqueue that re-pointed the row at a
    // newer score mid-flight (or another claimant that took the row over)
    // rewrote `updatedAt`, and that state must survive this delivery.
    return nullableSingle(
      await this.db
        .update(ltiGradeJobs)
        .set({
          status: "complete",
          lastFailureReason: null,
          lastErrorDetail: null,
          updatedAt: now,
        })
        .where(this.claimGuard(id, claimedAt))
        .returning(),
    );
  }

  async failGradeJob(
    input: FailLtiGradeJobInput,
  ): Promise<LtiGradeJob | null> {
    // Same claim guard as completeGradeJob.
    return nullableSingle(
      await this.db
        .update(ltiGradeJobs)
        .set(
          input.nextAttemptAt === null
            ? {
                status: "failed",
                attemptCount: input.attemptCount,
                lastFailureReason: input.reason,
                lastErrorDetail: input.detail,
                updatedAt: input.now,
              }
            : {
                status: "pending",
                attemptCount: input.attemptCount,
                nextAttemptAt: input.nextAttemptAt,
                lastFailureReason: input.reason,
                lastErrorDetail: input.detail,
                updatedAt: input.now,
              },
        )
        .where(this.claimGuard(input.id, input.claimedAt))
        .returning(),
    );
  }

  async deferGradeJob(
    id: AppId,
    claimedAt: string,
    nextAttemptAt: string,
    now: string,
  ): Promise<LtiGradeJob | null> {
    return nullableSingle(
      await this.db
        .update(ltiGradeJobs)
        .set({ status: "pending", nextAttemptAt, updatedAt: now })
        .where(this.claimGuard(id, claimedAt))
        .returning(),
    );
  }

  private claimGuard(id: AppId, claimedAt: string) {
    return and(
      eq(ltiGradeJobs.id, id),
      eq(ltiGradeJobs.status, "sending"),
      eq(ltiGradeJobs.updatedAt, claimedAt),
    );
  }

  async deleteGradeJobsForResourceLink(resourceLinkId: AppId): Promise<void> {
    await this.db
      .delete(ltiGradeJobs)
      .where(eq(ltiGradeJobs.resourceLinkId, resourceLinkId));
  }

  async rescheduleGradeJobsForAssignment(
    assignmentId: AppId,
    now: string,
  ): Promise<void> {
    const links = this.db
      .select({ id: ltiResourceLinks.id })
      .from(ltiResourceLinks)
      .where(eq(ltiResourceLinks.assignmentId, assignmentId));

    await this.db
      .update(ltiGradeJobs)
      .set({ nextAttemptAt: now, updatedAt: now })
      .where(
        and(
          eq(ltiGradeJobs.status, "pending"),
          inArray(ltiGradeJobs.resourceLinkId, links),
        ),
      );
  }

  async retryGradeJob(id: AppId, now: string): Promise<LtiGradeJob | null> {
    return nullableSingle(
      await this.db
        .update(ltiGradeJobs)
        .set({
          status: "pending",
          attemptCount: 0,
          nextAttemptAt: now,
          updatedAt: now,
        })
        .where(
          and(eq(ltiGradeJobs.id, id), eq(ltiGradeJobs.status, "failed")),
        )
        .returning(),
    );
  }

  async getGradeJobById(id: AppId): Promise<LtiGradeJob | null> {
    return nullableSingle(
      await this.db
        .select()
        .from(ltiGradeJobs)
        .where(eq(ltiGradeJobs.id, id))
        .limit(1),
    );
  }

  async listGradeJobsForCourse(
    courseId: AppId,
    status: LtiGradeJobStatus,
  ): Promise<LtiGradeJob[]> {
    const rows = await this.db
      .select({ job: ltiGradeJobs })
      .from(ltiGradeJobs)
      .innerJoin(
        ltiResourceLinks,
        eq(ltiGradeJobs.resourceLinkId, ltiResourceLinks.id),
      )
      .innerJoin(ltiContexts, eq(ltiResourceLinks.contextId, ltiContexts.id))
      .where(
        and(
          eq(ltiContexts.courseId, courseId),
          eq(ltiGradeJobs.status, status),
        ),
      )
      .orderBy(asc(ltiGradeJobs.updatedAt), asc(ltiGradeJobs.id));

    return rows.map((row) => row.job);
  }
}

/**
 * Every store, over one database handle. The handle's provenance — a
 * Cloudflare D1 binding, a libsql file — is settled by the caller (`d1.ts`,
 * `libsql.ts`) and is not knowable from here, which is the point.
 */
export function createStores(db: AppDatabase): AppStores {
  return {
    adminAudit: new SqliteAdminAuditStore(db),
    adminStats: new SqliteAdminStatsStore(db),
    assignments: new SqliteAssignmentStore(db),
    assessment: new SqliteAssessmentStore(db),
    auth: new SqliteAuthStore(db),
    calendarFeeds: new SqliteCalendarFeedStore(db),
    content: new SqliteContentStore(db),
    courses: new SqliteCourseStore(db),
    emailChanges: new SqliteEmailChangeStore(db),
    lti: new SqliteLtiStore(db),
    platformCapabilities: new SqlitePlatformCapabilityStore(db),
    scores: new SqliteScoreStore(db),
    siteSettings: new SqliteSiteSettingsStore(db),
    users: new SqliteUserStore(db),
  };
}
