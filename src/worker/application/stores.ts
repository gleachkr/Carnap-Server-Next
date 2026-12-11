import type {
  AdminAuditEvent,
  AdminGlobalStats,
  PlatformCapability,
  PlatformCapabilityGrant,
} from "../domain/admin";
import type {
  Attempt,
  Evaluation,
  EvaluationForScoring,
  Submission,
  SubmissionForScoring,
} from "../domain/assessment";
import type {
  Assignment,
  AssignmentContentVersion,
  AssignmentExerciseExcuse,
  AssignmentLatePolicy,
  AssignmentOverride,
  WorkVisibility,
} from "../domain/assignments";
import type { AuthSession, NativeLoginChallenge } from "../domain/auth";
import type {
  CompiledSystemOrigins,
  ContentItem,
  ContentRevision,
  ContentRevisionSummary,
} from "../domain/content";
import type {
  Course,
  CourseAccommodation,
  CourseEnrollmentLink,
  CourseMembership,
} from "../domain/courses";
import type { AssignmentScore } from "../domain/grades";
import type { AppId } from "../domain/ids";
import type { JsonValue } from "../domain/json";
import type {
  LtiContext,
  LtiDeepLinkRequest,
  LtiDeployment,
  LtiGradeFailureReason,
  LtiGradeJob,
  LtiGradeJobStatus,
  LtiLinkChallenge,
  LtiLoginState,
  LtiPlatform,
  LtiResourceLink,
} from "../domain/lti";
import type { CompiledProse } from "../domain/prose";
import type {
  SetAboutPageInput,
  SetNativeRegistrationInput,
  SiteSettings,
} from "../domain/site-settings";
import type { Timestamp } from "../domain/time";
import type {
  EmailChangeToken,
  EmailSource,
  ExternalIdentity,
  User,
} from "../domain/users";

export interface CreateUserInput {
  readonly id: AppId;
  readonly email: string;
  /** Omitted or null means the address has not been proven (LTI-asserted). */
  readonly emailVerifiedAt?: Timestamp | null;
  /**
   * Who owns the address. Omitted means `user` — a native sign-in, whose
   * address its holder typed; a launch says `lti` and names its platform.
   */
  readonly emailSource?: EmailSource;
  readonly emailSourcePlatformId?: AppId | null;
  readonly name: string | null;
  /**
   * The institution's identifier for this student, when the launch creating the
   * account asserted one. Optional because only the LTI path has any, and the
   * native path should not have to say `null` about a field it can never fill.
   */
  readonly studentId?: string | null;
  readonly createdAt: Timestamp;
}

export interface UpdateUserProfileInput {
  /**
   * The interface language this user wants Carnap in, or null to go on
   * following the request's own — its cookie, its `Accept-Language`, an LTI
   * launch's platform locale.
   */
  readonly locale: string | null;
  readonly name: string | null;
  readonly singleKeyShortcuts: boolean;
}

export interface CreateExternalIdentityInput {
  readonly id: AppId;
  readonly userId: AppId;
  readonly provider: ExternalIdentity["provider"];
  readonly providerSubject: string;
  /** The address the launch creating an LTI identity asserted, if any. */
  readonly assertedEmail?: string | null;
  readonly createdAt: Timestamp;
}

/** One move of an account's address, from whichever source makes it. */
export interface EmailChange {
  /** The address the caller read; the change is refused if it has moved since. */
  readonly from: string;
  readonly to: string;
  readonly source: EmailSource;
  /** The platform an `lti` change came from; null for the other sources. */
  readonly sourcePlatformId: AppId | null;
  /**
   * When the change itself proved the new mailbox — a confirmed link sent to
   * it. Null leaves the new address unverified.
   */
  readonly verifiedAt: Timestamp | null;
  readonly updatedAt: Timestamp;
  /**
   * What becomes of the undo link an earlier change left pending. `carry`
   * moves it onto the new address, so that it still puts back the address the
   * earliest change took away: a second change, by whoever made the first,
   * must not take the old mailbox's way back from it. Moving the account back
   * to that address itself uses the link up. `cancel` uses it up whatever the
   * change: for an administrator's change, which is how an account is
   * recovered from a mailbox, and for an undo.
   */
  readonly pendingUndo: "carry" | "cancel";
}

export interface SearchUsersInput {
  readonly limit: number;
  readonly query: string;
}

export interface UserStore {
  create(input: CreateUserInput): Promise<User>;
  disable(id: AppId, disabledAt: Timestamp): Promise<User | null>;
  enable(id: AppId, updatedAt: Timestamp): Promise<User | null>;
  getByEmail(email: string): Promise<User | null>;
  getById(id: AppId): Promise<User | null>;
  /**
   * The users behind a list of ids, in no particular order: an id that names
   * nobody is simply absent, and a repeated id comes back once. A list of any
   * length is one call — the store slices it under the parameter cap.
   */
  listByIds(ids: readonly AppId[]): Promise<User[]>;
  /**
   * Record proof of address ownership. Only ever sets a null
   * email_verified_at; returns null when the user is missing or the address
   * was already verified.
   */
  markEmailVerified(id: AppId, verifiedAt: Timestamp): Promise<User | null>;
  /**
   * Fill in a name the account is missing. Only ever writes over a blank —
   * null or whitespace — because a name the owner chose is theirs, and no
   * launch gets to replace it; returns null when the user is missing or
   * already has one.
   *
   * The blank test belongs in the statement rather than in the caller because
   * the owner may save their profile between a launch's read and its write —
   * a read-then-write would hand their just-chosen name to the platform.
   */
  adoptName(
    id: AppId,
    name: string,
    updatedAt: Timestamp,
  ): Promise<User | null>;
  /**
   * Record the institution's identifier for this person. The latest assertion
   * wins: unlike {@link adoptName}, this writes over a differing stored value,
   * because the value is the institution's fact and the platform speaking for
   * the institution is the fresher source. Returns null when the user is
   * missing or already carries exactly this value.
   *
   * The comparison belongs in the statement (`IS NOT`, so a null column
   * matches too) rather than in the caller because two launches for the same
   * person can be in flight at once — an LMS that opens several activities in
   * one page does exactly that — and it spares a no-op row write on the
   * common launch whose ID is already current.
   */
  adoptStudentId(
    id: AppId,
    studentId: string,
    updatedAt: Timestamp,
  ): Promise<User | null>;
  /**
   * Move an account to a new address and record who moved it — only while the
   * account still holds `change.from`, and only if no other account holds
   * `change.to`. Other things go with the old address, in the same batch and
   * only if the swap takes: the native sign-in keyed on it, since native
   * identities are keyed by address and leaving that row would let the old
   * mailbox keep signing in; any login link still outstanding for it, which
   * would otherwise make the old mailbox a fresh account; and the account's
   * pending confirmation links, which name it as their starting point and
   * would come back to life if an undo put it back. The account's pending
   * undo link is carried or cancelled as `change.pendingUndo` says.
   *
   * The batch runs those statements first and the swap last, each under the
   * swap's own condition, so that they happen exactly when the swap does — a
   * test of the state after it ("the account now holds `to`") would also pass
   * for a request that lost the race to an identical one.
   *
   * Returns null when the swap did not happen: the user is missing, their
   * address has changed since the caller read it, or the new one is taken —
   * by another account, or held for one by a pending undo link.
   *
   * Both conditions belong in the statement. The first is a compare-and-swap,
   * so of two changes in flight at once, the one that read a stale address
   * does not write over the other's. The second keeps a collision a quiet
   * no-op rather than a unique-index failure in the middle of someone's
   * launch.
   */
  changeEmail(id: AppId, change: EmailChange): Promise<User | null>;
  /**
   * Record the address an LTI platform has just asserted for an identity, and
   * say whether it differs from the last one recorded — the platform's own
   * change, which is the only thing a launch may carry over to an account. A
   * first recording counts as a change.
   *
   * A compare-and-set in one statement, so that of two launches carrying the
   * same new address at once, exactly one is told it is new.
   */
  recordAssertedEmail(identityId: AppId, email: string): Promise<boolean>;
  /**
   * Forget a recorded assertion, while it is still `email`, so that the next
   * launch carrying it counts it as new: for an address a launch could not
   * take only because a pending undo held it for a while.
   */
  forgetAssertedEmail(identityId: AppId, email: string): Promise<void>;
  /**
   * Rewrite the fields a user controls about themselves — name and language —
   * as one row update, because they are saved as one form.
   */
  updateProfile(
    id: AppId,
    input: UpdateUserProfileInput,
    updatedAt: Timestamp,
  ): Promise<User | null>;
  listExternalIdentitiesForUser(userId: AppId): Promise<ExternalIdentity[]>;
  search(input: SearchUsersInput): Promise<User[]>;
  createExternalIdentity(
    input: CreateExternalIdentityInput,
  ): Promise<ExternalIdentity>;
  deleteExternalIdentity(id: AppId): Promise<boolean>;
  getExternalIdentity(
    provider: ExternalIdentity["provider"],
    providerSubject: string,
  ): Promise<ExternalIdentity | null>;
  /**
   * The user's LTI subject (`sub` claim) on one platform, or null when the
   * account holds no identity there. The stored `providerSubject` is
   * `ltiProviderSubject(platformId, sub)`; this returns the `sub` half.
   *
   * An account with several identities there answers with the one linked
   * last: where an LMS recreated someone's user, that is the user it still
   * has.
   */
  getLtiSubject(userId: AppId, platformId: AppId): Promise<string | null>;
  /**
   * {@link getLtiSubject} for many users on one platform at once, keyed by
   * user id; a user with no identity there has no entry.
   */
  listLtiSubjects(
    userIds: readonly AppId[],
    platformId: AppId,
  ): Promise<Map<AppId, string>>;
}

export interface CreateEmailChangeTokenInput extends EmailChangeToken {
  readonly tokenHash: string;
}

/** The single-use links behind an address change; see {@link EmailChangeToken}. */
export interface EmailChangeStore {
  /**
   * Store a new link, and sweep expired rows of every kind on the way. A
   * confirmation link cancels the account's earlier pending ones: only the
   * latest request to move stays live. An undo link is stored only if the
   * account has none pending, and null is returned otherwise: that one,
   * carried forward by the change (see {@link EmailChange.pendingUndo}),
   * already puts back the address the earliest change took away. A unique
   * index keeps it to one per account.
   */
  create(
    input: CreateEmailChangeTokenInput,
  ): Promise<EmailChangeToken | null>;
  /** A pending link, without using it up: what its page describes. */
  get(
    tokenHash: string,
    kind: EmailChangeToken["kind"],
    now: Timestamp,
  ): Promise<EmailChangeToken | null>;
  /** Use a pending link up, once: of two clicks at once, one gets the row. */
  consume(
    tokenHash: string,
    kind: EmailChangeToken["kind"],
    now: Timestamp,
  ): Promise<EmailChangeToken | null>;
  /** Withdraw a link whose email could not be sent. */
  delete(tokenHash: string): Promise<void>;
  /**
   * The pending undo link holding `email` for the account that left it, if
   * any. There is at most one: the hold keeps every other account off the
   * address, and the account has at most one pending undo.
   */
  findPendingUndo(
    email: string,
    now: Timestamp,
  ): Promise<EmailChangeToken | null>;
  /**
   * Give the pending undo link holding `email` — the one
   * {@link findPendingUndo} returns — a new token, keeping its expiry, and
   * return it; null when there is none. For a sign-in with the
   * held address, which leads to the undo rather than to a new account.
   */
  reissueUndo(
    email: string,
    tokenHash: string,
    now: Timestamp,
  ): Promise<EmailChangeToken | null>;
}

export interface CreateNativeLoginChallengeInput {
  readonly id: AppId;
  readonly email: string;
  readonly tokenHash: string;
  readonly createdAt: Timestamp;
  readonly expiresAt: Timestamp;
}

export interface CreateAuthSessionInput {
  readonly tokenHash: string;
  readonly userId: AppId;
  readonly csrfTokenHash: string;
  readonly createdAt: Timestamp;
  readonly expiresAt: Timestamp;
  /** See `AuthSession.frameAncestorOrigin`. Absent is the ordinary case. */
  readonly frameAncestorOrigin?: string | null;
}

export interface RecordLoginRateLimitHitInput {
  readonly id: AppId;
  /** A scope tag plus a hash, never a raw address — see `loginRateLimitHits`. */
  readonly bucket: string;
  readonly createdAt: Timestamp;
}

export interface LoginRateLimitBucketCount {
  readonly hits: number;
  readonly oldest: Timestamp;
}

export interface AuthStore {
  createNativeLoginChallenge(
    input: CreateNativeLoginChallengeInput,
  ): Promise<NativeLoginChallenge>;
  /** The live, unconsumed challenge with this hash, without consuming it. */
  getNativeLoginChallenge(
    tokenHash: string,
    now: Timestamp,
  ): Promise<NativeLoginChallenge | null>;
  consumeNativeLoginChallenge(
    tokenHash: string,
    consumedAt: Timestamp,
  ): Promise<NativeLoginChallenge | null>;
  createSession(input: CreateAuthSessionInput): Promise<AuthSession>;
  getValidSession(
    tokenHash: string,
    now: Timestamp,
  ): Promise<AuthSession | null>;
  revokeSession(
    tokenHash: string,
    revokedAt: Timestamp,
  ): Promise<AuthSession | null>;
  /**
   * Sign an account out everywhere: revoke every session it holds. For an
   * undone address change, whose whole point may be that someone else got in.
   */
  revokeSessionsForUser(userId: AppId, revokedAt: Timestamp): Promise<void>;
  /**
   * How many hits each of `buckets` has taken at or after `since`, and when the
   * oldest of them was — the hit whose ageing out frees the next slot. Buckets
   * with none are absent from the result rather than present at zero.
   */
  countLoginRateLimitHits(
    buckets: readonly string[],
    since: Timestamp,
  ): Promise<Record<string, LoginRateLimitBucketCount>>;
  /**
   * Charge one hit to each bucket, and drop every hit that fell out of the
   * window. The prune rides along with the write because this is the only
   * traffic the table has: there is no scheduled job to hang it off, and doing
   * it here means the counter is pruned exactly as often as it grows.
   */
  recordLoginRateLimitHits(
    hits: readonly RecordLoginRateLimitHitInput[],
    expiredBefore: Timestamp,
  ): Promise<void>;
}

export interface CreateCourseInput {
  readonly id: AppId;
  readonly title: string;
  readonly createdById: AppId;
  readonly createdAt: Timestamp;
  /** A clone's copy of its source's; a new course has none. */
  readonly description?: CompiledProse | null;
}

export interface SetCourseDescriptionInput {
  readonly id: AppId;
  readonly description: CompiledProse | null;
  readonly updatedAt: Timestamp;
}

export interface UpdateCourseInfoInput {
  readonly id: AppId;
  readonly title: string;
  readonly updatedAt: Timestamp;
}

export interface SetCourseArchivedInput {
  readonly id: AppId;
  readonly archivedAt: Timestamp | null;
  readonly updatedAt: Timestamp;
}

export interface AddCourseMembershipInput {
  readonly id: AppId;
  readonly courseId: AppId;
  readonly userId: AppId;
  readonly role: CourseMembership["role"];
  readonly status: CourseMembership["status"];
  readonly createdAt: Timestamp;
}

export interface UpdateCourseMembershipStatusInput {
  readonly courseId: AppId;
  readonly membershipId: AppId;
  readonly status: CourseMembership["status"];
  readonly updatedAt: Timestamp;
}

export interface UpdateCourseMembershipRoleInput {
  readonly courseId: AppId;
  readonly membershipId: AppId;
  readonly role: CourseMembership["role"];
  readonly updatedAt: Timestamp;
}

export interface UpsertCourseMembershipInput {
  readonly courseId: AppId;
  readonly createdAt: Timestamp;
  readonly id: AppId;
  readonly role: CourseMembership["role"];
  readonly status: CourseMembership["status"];
  readonly updatedAt: Timestamp;
  readonly userId: AppId;
}

export interface CourseListEntry {
  readonly course: Course;
  readonly membership: CourseMembership;
}

export interface CreateEnrollmentLinkInput {
  readonly id: AppId;
  readonly courseId: AppId;
  readonly tokenHash: string;
  readonly createdById: AppId;
  readonly createdAt: Timestamp;
  readonly expiresAt: Timestamp;
}

export interface RevokeEnrollmentLinkInput {
  readonly courseId: AppId;
  readonly linkId: AppId;
  readonly revokedAt: Timestamp;
}

export interface AddCourseAccommodationInput {
  readonly id: AppId;
  readonly courseId: AppId;
  readonly userId: AppId;
  readonly extraAttempts: number;
  readonly timeLimitMultiplier: number;
  readonly dueAtExtensionMinutes: number;
  readonly availableUntilExtensionMinutes: number;
  readonly createdById: AppId;
  readonly now: Timestamp;
}

export interface CourseStore {
  create(input: CreateCourseInput): Promise<Course>;
  getById(id: AppId): Promise<Course | null>;
  /** The courses among `ids` that exist, once each, in no particular order. */
  listByIds(ids: readonly AppId[]): Promise<Course[]>;
  updateInfo(input: UpdateCourseInfoInput): Promise<Course | null>;
  setDescription(input: SetCourseDescriptionInput): Promise<Course | null>;
  setArchived(input: SetCourseArchivedInput): Promise<Course | null>;
  addMembership(input: AddCourseMembershipInput): Promise<CourseMembership>;
  /**
   * Removes a member's accommodation, putting them back on the course
   * defaults. False when there was none to remove.
   */
  deleteAccommodation(courseId: AppId, userId: AppId): Promise<boolean>;
  getAccommodation(
    courseId: AppId,
    userId: AppId,
  ): Promise<CourseAccommodation | null>;
  listAccommodationsForCourse(
    courseId: AppId,
  ): Promise<CourseAccommodation[]>;
  getMembership(
    courseId: AppId,
    userId: AppId,
  ): Promise<CourseMembership | null>;
  getMembershipById(
    courseId: AppId,
    membershipId: AppId,
  ): Promise<CourseMembership | null>;
  listForUser(userId: AppId): Promise<CourseListEntry[]>;
  /**
   * Whether the user actively staffs any course at all — instructor,
   * or teaching assistant. Asked of every signed-in request, so
   * it answers with a boolean rather than making the caller sift a list of
   * memberships it does not otherwise want.
   */
  hasStaffMembership(userId: AppId): Promise<boolean>;
  listAll(): Promise<Course[]>;
  listMembershipsForCourse(courseId: AppId): Promise<CourseMembership[]>;
  updateMembershipStatus(
    input: UpdateCourseMembershipStatusInput,
  ): Promise<CourseMembership | null>;
  updateMembershipRole(
    input: UpdateCourseMembershipRoleInput,
  ): Promise<CourseMembership | null>;
  upsertMembership(
    input: UpsertCourseMembershipInput,
  ): Promise<CourseMembership>;
  createEnrollmentLink(
    input: CreateEnrollmentLinkInput,
  ): Promise<CourseEnrollmentLink>;
  getValidEnrollmentLink(
    tokenHash: string,
    now: Timestamp,
  ): Promise<CourseEnrollmentLink | null>;
  listEnrollmentLinksForCourse(
    courseId: AppId,
  ): Promise<CourseEnrollmentLink[]>;
  revokeEnrollmentLink(
    input: RevokeEnrollmentLinkInput,
  ): Promise<CourseEnrollmentLink | null>;
  upsertAccommodation(
    input: AddCourseAccommodationInput,
  ): Promise<CourseAccommodation>;
}

export interface CreateContentItemInput {
  readonly id: AppId;
  readonly ownerUserId: AppId;
  readonly title: string;
  /** Fixed here and for good: every revision of the item inherits it. */
  readonly sourceFormat: ContentItem["sourceFormat"];
  readonly createdAt: Timestamp;
}

export interface CreateContentRevisionInput {
  readonly id: AppId;
  readonly itemId: AppId;
  readonly revisionNumber: number;
  /** Required, not optional-with-a-default: the column defaults to `''`, and a
   * caller that forgets the field should have to say so rather than inherit it. */
  readonly details: string;
  readonly sourceFormat: ContentRevision["sourceFormat"];
  readonly sourceText: string;
  readonly contentHash: string;
  readonly compiled: JsonValue;
  readonly systemOrigins: CompiledSystemOrigins;
  readonly createdById: AppId;
  readonly createdAt: Timestamp;
}

export interface SetContentItemArchivedInput {
  readonly id: AppId;
  readonly archivedAt: Timestamp | null;
}

export interface SetContentItemTitleInput {
  readonly id: AppId;
  readonly title: string;
}

export interface UpdateContentRevisionSharingInput {
  readonly id: AppId;
  readonly sharing: ContentRevision["sharing"];
  readonly shareSource: boolean;
}

export interface UpdateContentRevisionDetailsInput {
  readonly id: AppId;
  readonly details: string;
}

export interface DeleteUnusedRevisionInput {
  readonly id: AppId;
  /**
   * For a theory: the address it is hosted at, and the owner whose lessons
   * may have frozen it. The delete is then refused while any of that owner's
   * revisions records the address among its system origins. Null for a
   * lesson, which nothing can name by address.
   */
  readonly hostedAt: {
    readonly ownerUserId: AppId;
    readonly path: string;
  } | null;
}

/**
 * Where an item's next revision goes: the number it takes, and whether the
 * source about to be saved is already there under this item.
 */
export interface NextRevisionSlot {
  readonly revisionNumber: number;
  /** True when a revision of the item already carries the hash asked about. */
  readonly sourceAlreadySaved: boolean;
}

/**
 * Which work a bulk scoring read covers: these assignments, for one student or
 * for every student. A student's scorecard is (their course's assignments,
 * them); a gradebook is (its assignments, everyone). Every scoring read takes
 * the same scope, so the attempts, submissions and evaluations it returns are
 * the rows of one another and the arithmetic can join them in memory.
 *
 * The assignment list is the one unbounded input — a course may have a
 * hundred — and D1 caps a statement at 100 bound parameters, so a store slices
 * the list and runs the statement per slice. Callers see one list.
 */
export interface ScoringScope {
  readonly assignmentIds: readonly AppId[];
  /** One student, or every student when absent. */
  readonly userId?: AppId | undefined;
}

/**
 * One manifest entry's worth, read out of a stored artifact by SQL without
 * the rest of the artifact around it.
 *
 * The values come back as the database typed them and are deliberately
 * `unknown`: this is a second way of reading `compiled_json` beside the
 * validating parse in `application/content/artifact.ts`, and the checks that
 * make the parse trustworthy are applied there (`parseManifestPoints`), not
 * duplicated in a driver. A revision comes back as one row per manifest item,
 * or as a single row with a null `position` when its manifest is empty or is
 * not an array at all (`manifestType` says which); a revision that does not
 * exist comes back as no rows.
 */
export interface ManifestPointsRow {
  readonly revisionId: AppId;
  /** SQLite's `json_type` of the manifest — `"array"` when there is one. */
  readonly manifestType: string | null;
  /** Index in the manifest, or null for the placeholder row of an empty one. */
  readonly position: number | null;
  /** The exercise's random block, or null for one on its own. */
  readonly blockId: unknown;
  readonly blockTitle: unknown;
  readonly exerciseId: unknown;
  readonly nominalPoints: unknown;
  readonly title: unknown;
}

export interface ContentStore {
  createItem(input: CreateContentItemInput): Promise<ContentItem>;
  getItem(id: AppId): Promise<ContentItem | null>;

  listItemsForOwner(ownerUserId: AppId): Promise<ContentItem[]>;
  /**
   * Retire an item from its owner's library, or return it. Null for an id
   * that names nothing.
   *
   * Like `updateRevisionSharing`, this leaves `updatedAt` alone: that column
   * says when the *content* last changed and orders the library by it, and
   * folding an item away is not writing to it. An unarchived item comes back
   * where it was in the list, not at the top as though it had been edited.
   */
  setItemArchived(
    input: SetContentItemArchivedInput,
  ): Promise<ContentItem | null>;
  /**
   * Rename an item. Null for an id that names nothing.
   *
   * The title names the item and is no part of any revision, so this changes
   * no revision's source, artifact or hash, and — as `setItemArchived` does —
   * leaves `updatedAt` alone: renaming is not writing content, and the item
   * keeps its place in the library.
   */
  setItemTitle(input: SetContentItemTitleInput): Promise<ContentItem | null>;
  createRevision(input: CreateContentRevisionInput): Promise<ContentRevision>;
  getRevision(id: AppId): Promise<ContentRevision | null>;
  /**
   * The manifest's id, points and title for each of these revisions, without
   * reading the artifacts themselves — a course's worth of lessons can run to
   * a megabyte, and a gradebook needs three fields of it. See
   * {@link ManifestPointsRow} for the shape and where it is validated.
   */
  listManifestPoints(
    revisionIds: readonly AppId[],
  ): Promise<ManifestPointsRow[]>;
  /**
   * Set who may read a revision. Both fields together, because they are one
   * decision made on one form and a partial update would let the pair drift.
   *
   * A revision is otherwise immutable, and this does not touch what it says:
   * the source, the artifact and the hash are exactly what they were. Nor does
   * it touch the item's `updatedAt`, which says when the content last changed
   * and orders the library — sharing a revision is not writing one.
   */
  updateRevisionSharing(
    input: UpdateContentRevisionSharingInput,
  ): Promise<ContentRevision>;
  /**
   * Rewrite a revision's note. The note describes the revision rather than
   * being part of it — it is not in the source, the artifact or the hash, and
   * no student reads it — so it is the one thing about a saved revision that
   * can change. Like `updateRevisionSharing`, this leaves the item's
   * `updatedAt` alone: rewording a note is not writing content.
   */
  updateRevisionDetails(
    input: UpdateContentRevisionDetailsInput,
  ): Promise<ContentRevision>;
  /**
   * Which of these revisions something refers to: an assignment that places
   * it, a correction-ledger entry that once did, or a submission made against
   * it. A revision absent from the answer is one those three cannot stop
   * being deleted. Theory pins (see {@link DeleteUnusedRevisionInput}) are
   * not asked about here: answering for them reads every lesson's artifact
   * row, which a page load should not do.
   */
  listReferencedRevisionIds(revisionIds: readonly AppId[]): Promise<AppId[]>;
  /**
   * Delete a revision that nothing depends on, as one statement: it must be
   * private, must not be its item's only revision, and must be named by no
   * assignment, ledger entry or submission — nor, for a theory, by the
   * system origins of any of its owner's revisions. True when it was
   * deleted; false when it is not there or any of that holds, so a
   * reference made after the caller looked still wins.
   */
  deleteUnusedRevision(input: DeleteUnusedRevisionInput): Promise<boolean>;
  /**
   * Newest first. A revision list is a history, and the revision anyone is
   * looking for is nearly always the last one saved — so it reads the way a
   * history reads, and every picker's default option is the current text
   * rather than the first draft. Callers that want the latest take `[0]`,
   * and read it by id when they want its text: the list carries none, for
   * the reason {@link ContentRevisionSummary} gives.
   */
  listRevisionsForItem(itemId: AppId): Promise<ContentRevisionSummary[]>;
  /** The items with these ids, in no particular order; a miss is absent. */
  listItemsByIds(ids: readonly AppId[]): Promise<ContentItem[]>;
  /** The revisions with these ids, as summaries; a miss is absent. */
  listRevisionSummaries(
    ids: readonly AppId[],
  ): Promise<ContentRevisionSummary[]>;
  /**
   * Every revision of each of these items, as summaries, newest first within
   * an item. What the outdated-theory check reads to find the latest revision
   * of a hosted theory that a given reader may read.
   */
  listRevisionsForItems(
    itemIds: readonly AppId[],
  ): Promise<ContentRevisionSummary[]>;
  /**
   * Each of these items' latest revision, as a summary; an item with none is
   * absent. One row per item, for a listing that asks about every item's
   * latest revision at once.
   */
  latestRevisionsForItems(
    itemIds: readonly AppId[],
  ): Promise<ContentRevisionSummary[]>;
  /**
   * The two facts a save needs, as one aggregate over the item's revisions
   * rather than the revisions themselves — an item edited a few hundred times
   * would otherwise load its whole history to be saved once more. The number
   * is one past the highest so far (1 for an item with none); the hash check
   * is what lets a resave be refused in words before the unique index refuses
   * it as a 500.
   */
  nextRevisionSlot(
    itemId: AppId,
    contentHash: string,
  ): Promise<NextRevisionSlot>;
}

export interface CreateAssignmentInput {
  readonly id: AppId;
  readonly courseId: AppId;
  readonly contentRevisionId: AppId;
  readonly title: string;
  readonly description: string;
  readonly assessmentMode: Assignment["assessmentMode"];
  readonly displayOrder: number;
  readonly availableFrom: Timestamp | null;
  readonly dueAt: Timestamp | null;
  readonly availableUntil: Timestamp | null;
  readonly gradesVisibleAt: Timestamp | null;
  readonly workVisibility: WorkVisibility;
  readonly workVisibleAt: Timestamp | null;
  readonly listed: boolean;
  readonly maxAttempts: number;
  readonly timeLimitMinutes: number | null;
  readonly createdById: AppId;
  readonly createdAt: Timestamp;
}

export interface UpdateAssignmentInput {
  readonly id: AppId;
  readonly contentRevisionId: AppId;
  readonly title: string;
  readonly description: string;
  readonly assessmentMode: Assignment["assessmentMode"];
  readonly displayOrder: number;
  readonly availableFrom: Timestamp | null;
  readonly dueAt: Timestamp | null;
  readonly availableUntil: Timestamp | null;
  readonly gradesVisibleAt: Timestamp | null;
  readonly workVisibility: WorkVisibility;
  readonly workVisibleAt: Timestamp | null;
  readonly listed: boolean;
  readonly maxAttempts: number;
  readonly timeLimitMinutes: number | null;
  readonly updatedAt: Timestamp;
}

export interface PublishAssignmentInput {
  readonly actorId: AppId;
  readonly contentRevisionId: AppId;
  readonly id: AppId;
  readonly publishedAt: Timestamp;
  readonly versionId: AppId;
}

export interface UnpublishAssignmentInput {
  readonly id: AppId;
  /**
   * Void every live attempt in the same write, as the reset a student's own
   * attempt gets; null to refuse while any is live instead.
   */
  readonly resetAttempts: {
    readonly voidedAt: Timestamp;
    readonly voidedById: AppId;
  } | null;
  readonly updatedAt: Timestamp;
}

/** An unpublished assignment, and the attempts its unpublish voided. */
export interface UnpublishedAssignment {
  readonly assignment: Assignment;
  readonly voidedAttempts: readonly Attempt[];
}

export interface DeleteAssignmentInput {
  readonly id: AppId;
}

export interface RepointPublishedAssignmentInput {
  readonly actorId: AppId;
  readonly assignmentId: AppId;
  readonly contentRevisionId: AppId;
  readonly effectiveAt: Timestamp;
  readonly note: string;
  readonly versionId: AppId;
}

export interface ExcuseAssignmentExerciseInput {
  readonly actorId: AppId;
  readonly assignmentId: AppId;
  readonly createdAt: Timestamp;
  readonly exerciseId: string;
  readonly id: AppId;
  readonly reason: string;
}

export interface WithdrawExerciseExcuseInput {
  readonly actorId: AppId;
  readonly assignmentId: AppId;
  readonly excuseId: AppId;
  readonly withdrawnAt: Timestamp;
}

export interface UpsertLatePolicyInput {
  readonly assignmentId: AppId;
  readonly kind: AssignmentLatePolicy["kind"];
  readonly percentPenalty: number;
  readonly maxPercentPenalty: number;
  readonly graceMinutes: number;
  readonly createdById: AppId;
  readonly now: Timestamp;
}

export interface UpsertAssignmentOverrideInput {
  readonly id: AppId;
  readonly assignmentId: AppId;
  readonly userId: AppId;
  readonly availableFrom: Timestamp | null;
  readonly dueAt: Timestamp | null;
  readonly availableUntil: Timestamp | null;
  readonly maxAttempts: number | null;
  readonly timeLimitMinutes: number | null;
  readonly createdById: AppId;
  readonly now: Timestamp;
}

export interface SetGradesVisibleAtInput {
  readonly assignmentId: AppId;
  readonly gradesVisibleAt: Timestamp | null;
  readonly updatedAt: Timestamp;
}

export interface UpdatePublishedSettingsInput {
  readonly assignmentId: AppId;
  readonly availableFrom: Timestamp | null;
  readonly availableUntil: Timestamp | null;
  readonly description: string;
  readonly displayOrder: number;
  readonly dueAt: Timestamp | null;
  readonly listed: boolean;
  readonly maxAttempts: number;
  readonly timeLimitMinutes: number | null;
  readonly title: string;
  readonly updatedAt: Timestamp;
  readonly workVisibility: WorkVisibility;
  readonly workVisibleAt: Timestamp | null;
}

export interface AssignmentStore {
  create(input: CreateAssignmentInput): Promise<Assignment>;
  excuseExercise(
    input: ExcuseAssignmentExerciseInput,
  ): Promise<AssignmentExerciseExcuse>;
  /**
   * Withdraws an excuse still in force, counting its exercise again. Null when
   * this assignment has no such excuse in force: none by that id, or one
   * already withdrawn, so two reinstatements racing withdraw it once.
   */
  withdrawExerciseExcuse(
    input: WithdrawExerciseExcuseInput,
  ): Promise<AssignmentExerciseExcuse | null>;
  getById(id: AppId): Promise<Assignment | null>;
  listContentVersions(
    assignmentId: AppId,
  ): Promise<AssignmentContentVersion[]>;
  /**
   * Removes a student's override, putting them back on the assignment's own
   * schedule. False when there was none to remove.
   */
  deleteOverride(assignmentId: AppId, userId: AppId): Promise<boolean>;
  getLatePolicy(assignmentId: AppId): Promise<AssignmentLatePolicy | null>;
  getOverrideForAssignmentUser(
    assignmentId: AppId,
    userId: AppId,
  ): Promise<AssignmentOverride | null>;
  /**
   * Every override one student has anywhere in one course, so a course-wide
   * listing can show each assignment as it applies to them without a query per
   * row.
   */
  listOverridesForCourseUser(
    courseId: AppId,
    userId: AppId,
  ): Promise<AssignmentOverride[]>;
  /** Withdrawn excuses included, oldest first: the ledger reads them all. */
  listExerciseExcuses(
    assignmentId: AppId,
  ): Promise<AssignmentExerciseExcuse[]>;
  /** The same over several assignments, in the same order within each. */
  listExerciseExcusesForAssignments(
    assignmentIds: readonly AppId[],
  ): Promise<AssignmentExerciseExcuse[]>;
  /**
   * In course order: soonest due first, then the undated. Display order
   * breaks a tie and orders the undated, so it only needs setting there.
   */
  listForCourse(courseId: AppId): Promise<Assignment[]>;
  /** Every late policy any of these assignments has. */
  listLatePolicies(
    assignmentIds: readonly AppId[],
  ): Promise<AssignmentLatePolicy[]>;
  /** Every override in a scoring scope: these assignments, one or all users. */
  listOverridesForScoring(scope: ScoringScope): Promise<AssignmentOverride[]>;
  upsertLatePolicy(
    input: UpsertLatePolicyInput,
  ): Promise<AssignmentLatePolicy>;
  upsertOverride(
    input: UpsertAssignmentOverrideInput,
  ): Promise<AssignmentOverride>;
  publish(input: PublishAssignmentInput): Promise<Assignment | null>;
  /**
   * Return a published assignment to draft, unless a student holds an attempt
   * on it that is not voided; null when it is not published or one does. A
   * voided attempt stays as the record of what was reset and does not block.
   * With `resetAttempts`, the live ones are voided first, atomically with the
   * state change, so none can begin between the two.
   */
  unpublish(
    input: UnpublishAssignmentInput,
  ): Promise<UnpublishedAssignment | null>;
  /**
   * Delete a draft that no attempt was ever made on, voided or not; null
   * otherwise. Deleting cascades to the attempts and their submissions, so a
   * draft that was published and worked on keeps them by staying.
   */
  delete(input: DeleteAssignmentInput): Promise<Assignment | null>;
  repointPublished(
    input: RepointPublishedAssignmentInput,
  ): Promise<Assignment | null>;
  setGradesVisibleAt(
    input: SetGradesVisibleAtInput,
  ): Promise<Assignment | null>;
  updateDraft(input: UpdateAssignmentInput): Promise<Assignment | null>;
  updatePublishedSettings(
    input: UpdatePublishedSettingsInput,
  ): Promise<Assignment | null>;
}

export interface BeginAttemptInput {
  readonly id: AppId;
  readonly assignmentId: AppId;
  readonly userId: AppId;
  readonly openedAt: Timestamp;
  readonly expiresAt: Timestamp | null;
  readonly createdFrom: Attempt["createdFrom"];
  readonly maxAttempts: number | null;
}

export interface VoidAttemptInput {
  readonly attemptId: AppId;
  readonly assignmentId: AppId;
  readonly userId: AppId;
  readonly voidedAt: Timestamp;
  readonly voidedById: AppId;
}

export interface AppendSubmissionInput {
  readonly id: AppId;
  readonly attemptId: AppId;
  readonly userId: AppId;
  readonly contentRevisionId?: AppId;
  readonly exerciseId?: string;
  readonly declarationHash?: string;
  readonly answerKind?: string;
  readonly idempotencyKey: string | null;
  readonly answer: JsonValue;
  readonly submittedAt: Timestamp;
}

export interface AppendEvaluationInput {
  readonly id: AppId;
  readonly submissionId: AppId;
  readonly evaluatorKind: Evaluation["evaluatorKind"];
  readonly checkerVersion: string | null;
  readonly result: JsonValue;
  readonly score: number;
  readonly maxScore: number;
  readonly createdAt: Timestamp;
}

export interface UpsertAssignmentScoreInput {
  readonly assignmentId: AppId;
  readonly userId: AppId;
  readonly score: number;
  readonly maxScore: number;
  readonly status: AssignmentScore["status"];
  readonly calculatedAt: Timestamp;
}

/**
 * The grade-passback ledger — not the scores anyone is shown.
 *
 * Every displayed score is computed from the live rows at read time
 * (`GradebookService`). This table records what each student's score last
 * *evaluated to*, so that a change can be told from a repeat before an LMS
 * is sent anything, and so that deliveries order by `calculatedAt`. It is
 * written by the paths that change a score and read by grade passback; a
 * page never writes it, and a write path that missed it would delay an LMS
 * sync, not misreport a grade. See `docs/grading-model.md`, "Displayed scores
 * and the passback ledger".
 */
export interface ScoreStore {
  getAssignmentScore(
    assignmentId: AppId,
    userId: AppId,
  ): Promise<AssignmentScore | null>;
  listAssignmentScores(assignmentId: AppId): Promise<AssignmentScore[]>;
  /** The ledger rows in a {@link ScoringScope}, in no particular order. */
  listAssignmentScoresInScope(
    scope: ScoringScope,
  ): Promise<AssignmentScore[]>;
  /**
   * Write the score and its outbound grade-passback jobs in one transaction,
   * so a grade can never change without the LMS send being queued.
   * There is no job-less write: a change that owes nothing passes `[]`, and
   * the planner is the one that decides that.
   */
  upsertAssignmentScoreWithGradeJobs(
    input: UpsertAssignmentScoreInput,
    jobs: readonly EnqueueLtiGradeJobInput[],
  ): Promise<AssignmentScore>;
  /**
   * The same for many rows at once — what an instructor's change to an
   * assignment writes, one entry per student with a ledger row. Rows are
   * written several to a statement and several statements to a transaction,
   * so the statement count grows with the class in small steps rather than
   * one per student; each entry's jobs commit with its score, never apart.
   * The per-row race guard applies to every row exactly as it does to one.
   */
  upsertAssignmentScoresWithGradeJobs(
    entries: readonly AssignmentScoreLedgerWrite[],
  ): Promise<void>;
}

/** One ledger row to write, with the passback rows the change owes. */
export interface AssignmentScoreLedgerWrite {
  readonly jobs: readonly EnqueueLtiGradeJobInput[];
  readonly score: UpsertAssignmentScoreInput;
}

export interface AssessmentStore {
  beginAttempt(input: BeginAttemptInput): Promise<Attempt | null>;
  expireOpenAttempts(
    assignmentId: AppId,
    userId: AppId,
    now: Timestamp,
  ): Promise<Attempt[]>;
  getAttempt(id: AppId): Promise<Attempt | null>;
  getSubmission(id: AppId): Promise<Submission | null>;
  listAttemptsForAssignment(assignmentId: AppId): Promise<Attempt[]>;
  listAttemptsForAssignmentUser(
    assignmentId: AppId,
    userId: AppId,
  ): Promise<Attempt[]>;
  /**
   * The three bulk reads a score is summed from, over one {@link ScoringScope}:
   * every attempt in it (voided ones included — the arithmetic drops them,
   * and it is the arithmetic that says what a void means), every submission
   * of those attempts, and every evaluation of those submissions. None of
   * the three is ordered: the arithmetic groups and sorts what it reads
   * (attempts by ordinal, submissions by (submittedAt, id), evaluations by
   * (createdAt, id)), a scope wider than one statement comes back a slice at
   * a time anyway, and a sort the reader repeats is a temp b-tree the
   * database can skip.
   */
  listAttemptsForScoring(scope: ScoringScope): Promise<Attempt[]>;
  listSubmissionsForScoring(
    scope: ScoringScope,
  ): Promise<SubmissionForScoring[]>;
  listEvaluationsForScoring(
    scope: ScoringScope,
  ): Promise<EvaluationForScoring[]>;
  /**
   * Whether any live evaluation stands on any live attempt of the assignment
   * — the cheapest true answer to "has anyone's work been graded yet".
   */
  hasEvaluatedWork(assignmentId: AppId): Promise<boolean>;
  voidAttempt(input: VoidAttemptInput): Promise<Attempt | null>;
  appendSubmission(input: AppendSubmissionInput): Promise<Submission>;
  listSubmissionsForAttempt(attemptId: AppId): Promise<Submission[]>;
  appendEvaluation(input: AppendEvaluationInput): Promise<Evaluation>;
  listEvaluationsForSubmission(submissionId: AppId): Promise<Evaluation[]>;
  /**
   * Every submission of an assignment's attempts, voided attempts included,
   * for one student or for all of them; and every evaluation of those
   * submissions. Whole rows, for the pages that show the work, one statement
   * each however many attempts there are. Ordered as the per-attempt and
   * per-submission reads are, so a group taken from them keeps that order.
   */
  listSubmissionsForAssignment(
    assignmentId: AppId,
    userId?: AppId,
  ): Promise<Submission[]>;
  listEvaluationsForAssignment(
    assignmentId: AppId,
    userId?: AppId,
  ): Promise<Evaluation[]>;
  appendSubmissionWithEvaluation(
    submission: AppendSubmissionInput,
    evaluation: AppendEvaluationInput,
  ): Promise<{
    readonly evaluation: Evaluation;
    readonly submission: Submission;
  }>;
}

export interface GrantPlatformCapabilityInput {
  readonly capability: PlatformCapability;
  readonly grantedAt: Timestamp;
  readonly grantedById: AppId | null;
  readonly id: AppId;
  readonly userId: AppId;
}

export interface RevokePlatformCapabilityInput {
  readonly capability: PlatformCapability;
  readonly revokedAt: Timestamp;
  readonly userId: AppId;
}

export interface PlatformCapabilityStore {
  grant(
    input: GrantPlatformCapabilityInput,
  ): Promise<PlatformCapabilityGrant>;
  hasAnyActiveSiteAdmin(): Promise<boolean>;
  listActiveForUser(userId: AppId): Promise<PlatformCapabilityGrant[]>;
  revoke(
    input: RevokePlatformCapabilityInput,
  ): Promise<PlatformCapabilityGrant | null>;
}

export interface CreateLtiPlatformInput {
  readonly id: AppId;
  readonly name: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  /** Absent or null: the token endpoint is the audience. */
  readonly tokenAudience?: string | null;
  readonly jwksUri: string;
  readonly createdAt: Timestamp;
}

/**
 * What an administrator may change about a registered platform. Not its issuer
 * or client ID: those say which LMS it is, and every identity launched from it
 * is stored under its row.
 */
export interface UpdateLtiPlatformInput {
  readonly id: AppId;
  readonly name: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly tokenAudience: string | null;
  readonly jwksUri: string;
  readonly updatedAt: Timestamp;
}

export interface CreateLtiDeploymentInput {
  readonly id: AppId;
  readonly platformId: AppId;
  readonly deploymentId: string;
  readonly name: string;
  readonly createdAt: Timestamp;
}

export interface CreateLtiContextInput {
  readonly id: AppId;
  readonly deploymentId: AppId;
  readonly contextId: string;
  readonly courseId: AppId;
  readonly createdAt: Timestamp;
}

export interface UpsertLtiResourceLinkInput {
  readonly id: AppId;
  readonly contextId: AppId;
  readonly resourceLinkId: string;
  readonly title: string;
  readonly agsLineItemUrl: string | null;
  readonly now: Timestamp;
}

export interface CreateLtiDeepLinkRequestInput {
  readonly tokenHash: string;
  readonly platformId: AppId;
  readonly deploymentId: AppId;
  readonly courseId: AppId;
  readonly userId: AppId;
  readonly returnUrl: string;
  readonly data: string | null;
  readonly createdAt: Timestamp;
  readonly expiresAt: Timestamp;
}

export interface EnqueueLtiGradeJobInput {
  /** Used only when no row exists yet for (resourceLinkId, userId). */
  readonly id: AppId;
  readonly resourceLinkId: AppId;
  readonly userId: AppId;
  /** Null to clear the student's score in the LMS; see `LtiGradeJob.score`. */
  readonly score: number | null;
  readonly maxScore: number;
  readonly scoreTimestamp: Timestamp;
  readonly now: Timestamp;
}

export interface FailLtiGradeJobInput {
  readonly id: AppId;
  /**
   * The `updatedAt` the claim stamped on the row. The failure only lands if
   * the row still carries it — any other value means another claimant (or a
   * re-pointing enqueue) owns the row now.
   */
  readonly claimedAt: Timestamp;
  readonly attemptCount: number;
  readonly reason: LtiGradeFailureReason;
  /** The platform's own words, when it had any; null otherwise. */
  readonly detail: string | null;
  /** Null marks the job permanently failed instead of scheduling a retry. */
  readonly nextAttemptAt: Timestamp | null;
  readonly now: Timestamp;
}

export interface CreateLtiLoginStateInput {
  readonly stateHash: string;
  readonly nonceHash: string;
  readonly platformId: AppId;
  readonly createdAt: Timestamp;
  readonly expiresAt: Timestamp;
}

export interface CreateLtiLinkChallengeInput {
  readonly tokenHash: string;
  readonly platformId: AppId;
  readonly subject: string;
  readonly email: string;
  readonly name: string | null;
  readonly userId: AppId;
  readonly createdAt: Timestamp;
  readonly expiresAt: Timestamp;
}

export interface CoursePlatformName {
  readonly courseId: AppId;
  readonly platformName: string;
}

export interface LtiStore {
  createPlatform(input: CreateLtiPlatformInput): Promise<LtiPlatform>;
  updatePlatform(input: UpdateLtiPlatformInput): Promise<LtiPlatform | null>;
  getPlatformById(id: AppId): Promise<LtiPlatform | null>;
  getPlatformByIssuerClientId(
    issuer: string,
    clientId: string,
  ): Promise<LtiPlatform | null>;
  listPlatforms(): Promise<LtiPlatform[]>;
  listPlatformsByIssuer(issuer: string): Promise<LtiPlatform[]>;
  setPlatformDisabled(
    id: AppId,
    disabledAt: Timestamp | null,
    updatedAt: Timestamp,
  ): Promise<LtiPlatform | null>;
  createDeployment(input: CreateLtiDeploymentInput): Promise<LtiDeployment>;
  deleteDeployment(platformId: AppId, id: AppId): Promise<boolean>;
  getDeployment(
    platformId: AppId,
    deploymentId: string,
  ): Promise<LtiDeployment | null>;
  listDeploymentsForPlatform(platformId: AppId): Promise<LtiDeployment[]>;
  createContext(input: CreateLtiContextInput): Promise<LtiContext>;
  getContext(
    deploymentId: AppId,
    contextId: string,
  ): Promise<LtiContext | null>;
  getContextById(id: AppId): Promise<LtiContext | null>;
  /**
   * The name of each LMS platform that has launched into each of these
   * courses — one row per course and platform, earliest link first. What
   * tells two same-named courses apart in the course list.
   */
  listPlatformNamesForCourses(
    courseIds: readonly AppId[],
  ): Promise<CoursePlatformName[]>;
  getResourceLinkById(id: AppId): Promise<LtiResourceLink | null>;
  getResourceLink(
    contextRowId: AppId,
    resourceLinkId: string,
  ): Promise<LtiResourceLink | null>;
  /** Every LMS activity that has launched into the course, oldest first. */
  listResourceLinksForCourse(courseId: AppId): Promise<LtiResourceLink[]>;
  setResourceLinkAssignment(
    id: AppId,
    assignmentId: AppId | null,
    updatedAt: Timestamp,
  ): Promise<LtiResourceLink | null>;
  upsertResourceLink(
    input: UpsertLtiResourceLinkInput,
  ): Promise<LtiResourceLink>;
  createLoginState(input: CreateLtiLoginStateInput): Promise<LtiLoginState>;
  consumeLoginState(
    stateHash: string,
    now: Timestamp,
  ): Promise<LtiLoginState | null>;
  createLinkChallenge(
    input: CreateLtiLinkChallengeInput,
  ): Promise<LtiLinkChallenge>;
  consumeLinkChallenge(
    tokenHash: string,
    now: Timestamp,
  ): Promise<LtiLinkChallenge | null>;
  deleteLinkChallenge(tokenHash: string): Promise<void>;
  /** Look up a still-pending challenge by token without consuming it. */
  getLinkChallenge(
    tokenHash: string,
    now: Timestamp,
  ): Promise<LtiLinkChallenge | null>;
  getPendingLinkChallenge(
    platformId: AppId,
    subject: string,
    userId: AppId,
    now: Timestamp,
  ): Promise<LtiLinkChallenge | null>;
  getDeploymentById(id: AppId): Promise<LtiDeployment | null>;
  listResourceLinksForAssignment(
    assignmentId: AppId,
  ): Promise<LtiResourceLink[]>;
  createDeepLinkRequest(
    input: CreateLtiDeepLinkRequestInput,
  ): Promise<LtiDeepLinkRequest>;
  /** Look up a still-pending deep link request without consuming it. */
  getDeepLinkRequest(
    tokenHash: string,
    now: Timestamp,
  ): Promise<LtiDeepLinkRequest | null>;
  consumeDeepLinkRequest(
    tokenHash: string,
    now: Timestamp,
  ): Promise<LtiDeepLinkRequest | null>;
  /**
   * Queue (or re-point) the outbox row for one (resource link, user). An
   * existing row is reset to a fresh pending send carrying the new score,
   * whatever state it was in — including mid-flight `sending`, whose
   * completion update is guarded so the newer score wins. Returns null when
   * the existing row already carries a newer score than this one.
   */
  enqueueGradeJob(
    input: EnqueueLtiGradeJobInput,
  ): Promise<LtiGradeJob | null>;
  /**
   * {@link enqueueGradeJob} for many (resource link, user) rows at once —
   * what an association backfill uses, having planned a whole class's jobs
   * without a statement per student. Each row is written under the same
   * rule as a single enqueue, so one that already carries a newer score is
   * left alone while the rows beside it land. An empty list writes nothing.
   */
  enqueueGradeJobs(inputs: readonly EnqueueLtiGradeJobInput[]): Promise<void>;
  getGradeJob(
    resourceLinkId: AppId,
    userId: AppId,
  ): Promise<LtiGradeJob | null>;
  /**
   * Atomically move due pending jobs (and stale `sending` jobs abandoned by
   * a dead worker) to `sending` and return them for delivery. The claim
   * stamps `updatedAt`, which the completion updates below require back —
   * that is what makes a claim owned rather than shared.
   */
  claimDueGradeJobs(
    now: Timestamp,
    reclaimSendingBefore: Timestamp,
    limit: number,
  ): Promise<LtiGradeJob[]>;
  /** Returns null when the job was superseded or reclaimed while in flight. */
  completeGradeJob(
    id: AppId,
    claimedAt: Timestamp,
    now: Timestamp,
  ): Promise<LtiGradeJob | null>;
  /** Returns null when the job was superseded or reclaimed while in flight. */
  failGradeJob(input: FailLtiGradeJobInput): Promise<LtiGradeJob | null>;
  /**
   * Put a claimed job back in the queue for a later attempt without spending
   * retry budget — the delivery was withheld (e.g. grades not yet released),
   * not attempted. Returns null when the job was superseded while claimed.
   */
  deferGradeJob(
    id: AppId,
    claimedAt: Timestamp,
    nextAttemptAt: Timestamp,
    now: Timestamp,
  ): Promise<LtiGradeJob | null>;
  /** Reset a permanently failed job for another delivery attempt. */
  retryGradeJob(id: AppId, now: Timestamp): Promise<LtiGradeJob | null>;
  /**
   * Drop every outbox row for a resource link — for re-pointing the link at
   * a different assignment, where queued scores describe the old one.
   */
  deleteGradeJobsForResourceLink(resourceLinkId: AppId): Promise<void>;
  /** Make every pending job for an assignment's links due now. */
  rescheduleGradeJobsForAssignment(
    assignmentId: AppId,
    now: Timestamp,
  ): Promise<void>;
  getGradeJobById(id: AppId): Promise<LtiGradeJob | null>;
  listGradeJobsForCourse(
    courseId: AppId,
    status: LtiGradeJobStatus,
  ): Promise<LtiGradeJob[]>;
}

export interface CreateAdminAuditEventInput {
  readonly action: string;
  readonly actorUserId: AppId;
  readonly createdAt: Timestamp;
  readonly id: AppId;
  readonly metadata: JsonValue;
  readonly requestId: string;
  readonly targetCourseId: AppId | null;
  readonly targetUserId: AppId | null;
}

export interface AdminAuditStore {
  append(input: CreateAdminAuditEventInput): Promise<AdminAuditEvent>;
  listRecent(limit: number): Promise<AdminAuditEvent[]>;
}

export interface AdminStatsStore {
  getGlobalStats(): Promise<AdminGlobalStats>;
}

/**
 * The instance's runtime settings. `read` fills in the default for any
 * setting never changed, so callers always get a whole `SiteSettings`.
 */
export interface SiteSettingsStore {
  read(): Promise<SiteSettings>;
  setAboutPage(input: SetAboutPageInput): Promise<void>;
  setNativeRegistration(input: SetNativeRegistrationInput): Promise<void>;
}

/** A user's calendar feed, as far as anyone may know it: the token is not kept. */
export interface CalendarFeed {
  readonly userId: AppId;
  readonly createdAt: Timestamp;
}

export interface ReplaceCalendarFeedInput {
  readonly userId: AppId;
  readonly tokenHash: string;
  readonly createdAt: Timestamp;
}

/** Each user's one private calendar feed, by the hash of its token. */
export interface CalendarFeedStore {
  /** The user's feed, or null while it is off. */
  getForUser(userId: AppId): Promise<CalendarFeed | null>;
  /**
   * The feed a token's hash opens, or null: never issued, replaced by a newer
   * link, or turned off all answer alike.
   */
  getByTokenHash(tokenHash: string): Promise<CalendarFeed | null>;
  /**
   * Make the user's feed answer to this hash alone. One already on is
   * replaced in the same statement, so its old address stops answering.
   */
  replace(input: ReplaceCalendarFeedInput): Promise<CalendarFeed>;
  /** Turn the user's feed off. Nothing to do when it already is. */
  delete(userId: AppId): Promise<void>;
}

export interface AppStores {
  readonly adminAudit: AdminAuditStore;
  readonly adminStats: AdminStatsStore;
  readonly assignments: AssignmentStore;
  readonly assessment: AssessmentStore;
  readonly auth: AuthStore;
  readonly calendarFeeds: CalendarFeedStore;
  readonly content: ContentStore;
  readonly courses: CourseStore;
  readonly emailChanges: EmailChangeStore;
  readonly lti: LtiStore;
  readonly platformCapabilities: PlatformCapabilityStore;
  readonly scores: ScoreStore;
  readonly siteSettings: SiteSettingsStore;
  readonly users: UserStore;
}
