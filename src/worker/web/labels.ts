import type { PlatformCapability } from "../domain/admin";
import {
  type AttemptStatus,
  type EvaluatorKind,
  submissionNeedsReview,
  type ViewerEvaluation,
} from "../domain/assessment";
import type {
  AssessmentMode,
  AssignmentState,
  GradesVisibility,
  LatePolicyKind,
  WorkVisibility,
} from "../domain/assignments";
import {
  COURSE_ROLES,
  type CourseRole,
  MEMBERSHIP_STATUSES,
  type MembershipStatus,
} from "../domain/courses";
import type { LtiGradeFailureReason, LtiResourceLink } from "../domain/lti";
import type { NativeRegistration } from "../domain/site-settings";
import type { ExternalIdentityProvider } from "../domain/users";
import type { Translator } from "../i18n/translator";

/**
 * Prose for the domain enums that more than one page renders.
 *
 * These used to be spelled out at each use site — four copies of the
 * assessment-mode names, two of Published/Draft, two lists of the course roles —
 * and several places rendered the raw enum value (`graded`, `lti`, `site_admin`)
 * straight into the page. Translating that per file would have multiplied the
 * inconsistency by every locale, so the words live here once.
 *
 * An enum may legitimately be worded twice, in two registers: a badge beside the
 * thing it describes can say "Graded", while a `<select>` an author reads cold
 * needs "Graded assignment". Both wordings still belong here, derived from the
 * same member list, so neither can go missing.
 *
 * A `switch` rather than a record so a new enum member is a type error at the
 * one place that has to answer for it — and every picker is built by mapping an
 * order tuple over such a `switch`, never by hand-writing `<option>`s, so the
 * error is raised for the pickers too.
 */
export function assignmentStateLabel(
  i18n: Translator,
  state: AssignmentState,
): string {
  switch (state) {
    case "draft":
      return i18n.t("Draft");
    case "published":
      return i18n.t("Published");
  }
}

/** Student-facing names for the assessment modes (the assignment "type"). */
export function assessmentModeLabel(
  i18n: Translator,
  mode: AssessmentMode,
): string {
  switch (mode) {
    case "graded":
      return i18n.t("Graded");
    case "none":
      return i18n.t("Reading");
    case "practice":
      return i18n.t("Practice");
  }
}

/**
 * The same modes as an author picking one sees them: a whole noun phrase rather
 * than {@link assessmentModeLabel}'s one word, because a `<select>` option has
 * no assignment beside it to make "Reading" mean anything.
 */
function assessmentModeOptionLabel(
  i18n: Translator,
  mode: AssessmentMode,
): string {
  switch (mode) {
    case "graded":
      return i18n.t("Graded assignment");
    case "none":
      return i18n.t("Reading / resource");
    case "practice":
      return i18n.t("Practice activity");
  }
}

/**
 * The three ways of answering "when do students see their grades?", worded for
 * the author choosing between them.
 *
 * They are phrased as answers to that question rather than as settings, because
 * the thing they replaced — one optional timestamp — left the common case
 * (weekly homework, students should see how they did) looking like the field an
 * instructor could safely skip. Blank meant "never, until I come back", which no
 * label said out loud.
 */
function gradesVisibilityLabel(
  i18n: Translator,
  visibility: GradesVisibility,
): string {
  switch (visibility) {
    case "immediate":
      return i18n.t("As soon as work is checked");
    case "manual":
      return i18n.t("When I release them");
    case "scheduled":
      return i18n.t("At the time below");
  }
}

/**
 * The answers to "when can students read back their submitted work?" — the
 * prompts, their answers, and comments, after the attempt. Scores are not the
 * question here; they go out with the grades whatever is chosen.
 */
export function workVisibilityLabel(
  i18n: Translator,
  visibility: WorkVisibility,
): string {
  switch (visibility) {
    case "with_grades":
      return i18n.t("With the grades");
    case "immediate":
      return i18n.t("As soon as it is submitted");
    case "never":
      return i18n.t("Never");
    case "scheduled":
      return i18n.t("At the time below");
  }
}

export function courseRoleLabel(i18n: Translator, role: CourseRole): string {
  switch (role) {
    case "instructor":
      return i18n.t("Instructor");
    case "student":
      return i18n.t("Student");
    case "teacher_assistant":
      return i18n.t("Teaching assistant");
  }
}

export function membershipStatusLabel(
  i18n: Translator,
  status: MembershipStatus,
): string {
  switch (status) {
    case "active":
      return i18n.t("Active");
    case "dropped":
      return i18n.t("Dropped");
    case "suspended":
      return i18n.t("Suspended");
  }
}

export function attemptStatusLabel(
  i18n: Translator,
  status: AttemptStatus,
): string {
  switch (status) {
    case "active":
      return i18n.t(
        "Active (attempt)",
        {},
        {
          comment:
            "Disambiguating id; only the word Active is shown. An attempt still in progress.",
          message: "Active",
        },
      );
    case "expired":
      return i18n.t("Expired");
    case "submitted":
      return i18n.t("Submitted");
    case "voided":
      return i18n.t("Voided");
  }
}

/** Who produced a score: the autograder, or a person. */
export function evaluatorKindLabel(
  i18n: Translator,
  kind: EvaluatorKind,
): string {
  switch (kind) {
    case "automatic":
      return i18n.t("automatic", undefined, {
        comment:
          "Lowercase, mid-line: the tail of a line like 12/15 · automatic. The score came from the autograder.",
      });
    case "manual":
      return i18n.t("manual", undefined, {
        comment:
          "Lowercase, mid-line: the tail of a line like 12/15 · manual. A person set the score.",
      });
  }
}

/**
 * A submission's review state as a value rather than a word.
 *
 * Not a domain enum but a view of one — how the assignment page's review queue
 * classifies an `Evaluation`. It is here rather than beside the queue because
 * the queue's enhancement script needs the same words: that script counts the
 * cards still awaiting review and drops the ones that no longer are, and it used
 * to do so by comparing a card's rendered label against the literal "Needs
 * review" — which works only while the page is in English, and fails silently in
 * every other language, freezing the count and stranding reviewed cards. The
 * state travels in a `data-review-state` attribute instead, and both sides look
 * the prose up from it here.
 *
 * `reset` outranks the grading states: once an attempt is reset its work is a
 * record, and whether it was reviewed no longer matters to anyone. So does
 * `not-counted`, for a try the score does not take its points from: what it
 * was graded is beside the point while another try is the grade.
 */
export type ReviewState =
  | "auto-graded"
  | "needs-review"
  | "not-counted"
  | "reset"
  | "reviewed";

/**
 * Which review state a submission is in. One function for the queue's render
 * and for the reply to a grade, which tells the queue's script the new state of
 * every try the grade may have moved — so the script never re-derives a state
 * the server would word differently.
 */
export function reviewStateOf(entry: {
  readonly attemptVoided: boolean;
  readonly counts: boolean;
  readonly evaluation: Pick<
    ViewerEvaluation,
    "evaluatorKind" | "maxScore" | "score"
  > | null;
}): ReviewState {
  const evaluation = entry.evaluation;

  if (entry.attemptVoided) {
    return "reset";
  }

  if (!entry.counts) {
    return "not-counted";
  }

  if (submissionNeedsReview(evaluation)) {
    return "needs-review";
  }

  if (evaluation !== null && evaluation.evaluatorKind === "manual") {
    return "reviewed";
  }

  return "auto-graded";
}

export function reviewStateLabel(
  i18n: Translator,
  state: ReviewState,
): string {
  switch (state) {
    case "auto-graded":
      return i18n.t("Auto-graded");
    case "needs-review":
      return i18n.t("Unreviewed");
    case "not-counted":
      return i18n.t("Does not count");
    case "reset":
      return i18n.t(
        "Reset (review state)",
        {},
        {
          comment:
            "Disambiguating id; only the word Reset is shown. A submission whose attempt staff reset: past participle, not the Reset button.",
          message: "Reset",
        },
      );
    case "reviewed":
      return i18n.t("Reviewed");
  }
}

export function capabilityLabel(
  i18n: Translator,
  capability: PlatformCapability,
): string {
  switch (capability) {
    case "content_author":
      return i18n.t("Content author");
    case "course_creator":
      return i18n.t("Course creator");
    case "site_admin":
      return i18n.t("Site administrator");
    case "support_operator":
      return i18n.t("Support operator");
  }
}

/**
 * An admin audit action in words. The codes are written by the admin and LTI
 * admin services; `action` is a plain string in storage, so a code this build
 * does not know (one written by a later build, say) answers null and the page
 * shows the code alone.
 */
export function auditActionLabel(
  i18n: Translator,
  action: string,
): string | null {
  switch (action) {
    case "admin.bootstrap_site_admin":
      return i18n.t("First site administrator created");
    case "admin.change_native_registration":
      return i18n.t("Account registration changed");
    case "admin.change_about_page":
      return i18n.t("About page changed");
    case "admin.change_course_membership":
      return i18n.t("Course membership changed");
    case "admin.grant_platform_capability":
      return i18n.t("Capability granted");
    case "admin.revoke_platform_capability":
      return i18n.t("Capability revoked");
    case "admin.add_user":
      return i18n.t("Account added");
    case "admin.suspend_user":
      return i18n.t("Account suspended");
    case "admin.reactivate_user":
      return i18n.t("Account reactivated");
    case "admin.change_user_email":
      return i18n.t("Email address changed");
    case "admin.remove_lti_identity":
      return i18n.t("LMS link removed");
    case "admin.lti_platform_registered":
      return i18n.t("LTI platform registered");
    case "admin.lti_platform_updated":
      return i18n.t("LTI platform updated");
    case "admin.lti_platform_enabled":
      return i18n.t("LTI platform enabled");
    case "admin.lti_platform_disabled":
      return i18n.t("LTI platform disabled");
    case "admin.lti_deployment_added":
      return i18n.t("LTI deployment added");
    case "admin.lti_deployment_removed":
      return i18n.t("LTI deployment removed");
    case "course.membership_role_changed":
      return i18n.t("Course role changed");
    case "course.membership_status_changed":
      return i18n.t("Course membership status changed");
    case "course.staff_added":
      return i18n.t("Course staff added");
    case "lti.course_created":
      return i18n.t("Course created from the LMS");
    default:
      return null;
  }
}

/**
 * Who may create an account by email sign-in, as the admin page names it:
 * short, because the select sits in a bar beside its Save and the note under
 * it (`nativeRegistrationHint`) says what each choice does.
 */
export function nativeRegistrationLabel(
  i18n: Translator,
  mode: NativeRegistration,
): string {
  switch (mode) {
    case "public":
      return i18n.t("Anyone");
    case "link_only":
      return i18n.t("Enrollment links only");
    case "lms_only":
      return i18n.t("LMS only");
  }
}

/** What each registration setting means, for the note under its select. */
export function nativeRegistrationHint(
  i18n: Translator,
  mode: NativeRegistration,
): string {
  switch (mode) {
    case "public":
      return i18n.t(
        "The first email sign-in from a new address creates an account.",
      );
    case "link_only":
      return i18n.t(
        "A new address gets an account only when its owner signs in from a valid enrollment link. Anyone holding a link can create an account with it.",
      );
    case "lms_only":
      return i18n.t(
        "Email sign-in never creates an account. Accounts are created when someone opens Carnap from an LMS course.",
      );
  }
}

/**
 * The late-policy kinds as the instructor's form offers them: what happens to
 * work that arrives after the due date.
 */
export function latePolicyKindLabel(
  i18n: Translator,
  kind: LatePolicyKind,
): string {
  switch (kind) {
    case "none":
      return i18n.t("No late penalty");
    case "percent_once_after_due":
      return i18n.t("Percent once after due");
    case "percent_per_day":
      return i18n.t("Percent per day late");
  }
}

export function identityProviderLabel(
  i18n: Translator,
  provider: ExternalIdentityProvider,
): string {
  switch (provider) {
    case "native":
      return i18n.t("Email");
    case "lti":
      return i18n.t("LMS (LTI)");
  }
}

/**
 * The order the modes, roles and statuses appear in a `<select>`: the default
 * mode first, then least to most privileged, then active to inactive. Kept next
 * to the labels so a new member of any of these enums shows up in the pickers
 * without a second edit.
 */
export const ASSESSMENT_MODE_ORDER: readonly AssessmentMode[] = [
  "graded",
  "practice",
  "none",
];

/** Live work before drafts, on the same "most current first" principle. */
export const ASSIGNMENT_STATE_ORDER: readonly AssignmentState[] = [
  "published",
  "draft",
];

export const GRADES_VISIBILITY_ORDER: readonly GradesVisibility[] = [
  "immediate",
  "manual",
  "scheduled",
];

/** First is the default a blank form preselects. */
export const WORK_VISIBILITY_ORDER: readonly WorkVisibility[] = [
  "with_grades",
  "immediate",
  "never",
  "scheduled",
];

/** The domain's order is the select's: least to most privileged. */
export const COURSE_ROLE_ORDER: readonly CourseRole[] = COURSE_ROLES;

export const MEMBERSHIP_STATUS_ORDER: readonly MembershipStatus[] =
  MEMBERSHIP_STATUSES;

/** No penalty first — the form's default — then the two shapes of one. */
export const LATE_POLICY_KIND_ORDER: readonly LatePolicyKind[] = [
  "none",
  "percent_once_after_due",
  "percent_per_day",
];

/** Least to most sweeping, as with the course roles. */
export const PLATFORM_CAPABILITY_ORDER: readonly PlatformCapability[] = [
  "content_author",
  "course_creator",
  "support_operator",
  "site_admin",
];

export interface SelectOption {
  readonly label: string;
  readonly value: string;
}

export function assessmentModeOptions(
  i18n: Translator,
): readonly SelectOption[] {
  return ASSESSMENT_MODE_ORDER.map((mode) => ({
    label: assessmentModeOptionLabel(i18n, mode),
    value: mode,
  }));
}

export function gradesVisibilityOptions(
  i18n: Translator,
): readonly SelectOption[] {
  return GRADES_VISIBILITY_ORDER.map((visibility) => ({
    label: gradesVisibilityLabel(i18n, visibility),
    value: visibility,
  }));
}

export function workVisibilityOptions(
  i18n: Translator,
): readonly SelectOption[] {
  return WORK_VISIBILITY_ORDER.map((visibility) => ({
    label: workVisibilityLabel(i18n, visibility),
    value: visibility,
  }));
}

export function courseRoleOptions(i18n: Translator): readonly SelectOption[] {
  return COURSE_ROLE_ORDER.map((role) => ({
    label: courseRoleLabel(i18n, role),
    value: role,
  }));
}

export function membershipStatusOptions(
  i18n: Translator,
): readonly SelectOption[] {
  return MEMBERSHIP_STATUS_ORDER.map((status) => ({
    label: membershipStatusLabel(i18n, status),
    value: status,
  }));
}

export function latePolicyKindOptions(
  i18n: Translator,
): readonly SelectOption[] {
  return LATE_POLICY_KIND_ORDER.map((kind) => ({
    label: latePolicyKindLabel(i18n, kind),
    value: kind,
  }));
}

export function capabilityOptions(i18n: Translator): readonly SelectOption[] {
  return PLATFORM_CAPABILITY_ORDER.map((capability) => ({
    label: capabilityLabel(i18n, capability),
    value: capability,
  }));
}

/**
 * What an LMS activity is called on our pages: the title the LMS sent, or its
 * resource-link ID when it sent none.
 */
export function ltiResourceLinkLabel(link: LtiResourceLink): string {
  return link.title.length === 0 ? link.resourceLinkId : link.title;
}

/**
 * What a stored grade-delivery reason code means to an instructor, and to an
 * administrator checking the connection. The prose lives here, in the view,
 * rather than in the record: a failed job is read long after it was written, so
 * its explanation must be produced in the reader's language at render time.
 */
export function gradeFailureReasonLabel(
  i18n: Translator,
  reason: LtiGradeFailureReason,
): string {
  switch (reason) {
    case "assignment_missing":
      return i18n.t("The linked assignment no longer exists.");
    case "assignment_not_graded":
      return i18n.t("The linked assignment is no longer graded.");
    case "line_item_missing":
      return i18n.t(
        "The LMS activity has no gradebook column (no AGS line item).",
      );
    case "lms_rejected":
      return i18n.t("The LMS rejected the score.");
    case "lms_token_refused":
      return i18n.t("The LMS refused Carnap's request for an access token.");
    case "lms_token_unreadable":
      return i18n.t("The LMS returned an unreadable access token.");
    case "lms_unreachable":
      return i18n.t("Carnap could not reach the LMS.");
    case "platform_disabled":
      return i18n.t("The LMS connection is disabled.");
    case "platform_missing":
      return i18n.t(
        "The LMS registration for this activity no longer exists.",
      );
    case "resource_link_unlinked":
      return i18n.t("The LMS activity is no longer linked to an assignment.");
    case "student_unlinked":
      return i18n.t("The student is no longer linked to this LMS.");
    case "unexpected":
      return i18n.t("Unexpected delivery failure.");
  }
}
