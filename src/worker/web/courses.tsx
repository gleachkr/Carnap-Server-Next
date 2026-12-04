import type { Context } from "hono";
import { raw } from "hono/html";
import type { Child, FC } from "hono/jsx";

import type { CompilerDiagnostic } from "../application/content/diagnostics";
import type { ListedCourse } from "../application/courses";
import type { GradeSyncFailure } from "../application/grade-passback";
import type { StudentCourseScorecard } from "../application/gradebook";
import type { UserDirectory } from "../application/users";
import type { Assignment } from "../domain/assignments";
import {
  type Course,
  type CourseAccommodation,
  type CourseEnrollmentLink,
  type CourseMembership,
  type CourseRole,
  type CourseStaffTier,
  coursesSharingTitles,
} from "../domain/courses";
import type { LtiResourceLink } from "../domain/lti";
import type { Timestamp } from "../domain/time";
import type { AppBindings } from "../http";
import { splitAtValue, type Translator, VALUE } from "../i18n/translator";
import {
  AssignmentCreateBar,
  AssignmentsTable,
  GradingTable,
} from "./assignments";
import { courseCrumb, coursesCrumb } from "./breadcrumbs";
import {
  ArchiveToggle,
  BarField,
  BrowserTimezoneInput,
  ChoiceNotes,
  ContentSplit,
  CopyField,
  type CourseView,
  CourseViewSwitch,
  CreateBar,
  CsrfInput,
  EmptyState,
  ErrorSummary,
  LinkStrip,
  ModalDialog,
  Notice,
  Sheet,
  StatusBadge,
  shortCreateLabel,
  TableFilter,
  TableFilterControl,
  TableScroll,
  Time,
  TimestampInput,
  tableFiltered,
} from "./components";
import { enrollmentPath } from "./html";
import {
  AccessibilityIcon,
  CopyIcon,
  PenIcon,
  ShieldUserIcon,
} from "./icons";
import {
  COURSE_ROLE_ORDER,
  courseRoleLabel,
  gradeFailureReasonLabel,
  ltiResourceLinkLabel,
  MEMBERSHIP_STATUS_ORDER,
  membershipStatusLabel,
  membershipStatusOptions,
} from "./labels";
import { type PageStatus, renderShell, useI18n } from "./layout";
import { ProseEditor } from "./prose-editor";
import { StudentAssignmentsTable } from "./student-course";
import { SortHeader } from "./table-sort";
import { UserLabel, userDetail, userDisplayName } from "./users";

const DEFAULT_TIMEZONE = "UTC";
const FALLBACK_TIMEZONES = [
  "UTC",
  "Africa/Cairo",
  "Africa/Johannesburg",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/New_York",
  "America/Phoenix",
  "America/Sao_Paulo",
  "America/Toronto",
  "Asia/Dubai",
  "Asia/Hong_Kong",
  "Asia/Jerusalem",
  "Asia/Kolkata",
  "Asia/Seoul",
  "Asia/Shanghai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Melbourne",
  "Australia/Sydney",
  "Europe/Amsterdam",
  "Europe/Berlin",
  "Europe/London",
  "Europe/Madrid",
  "Europe/Paris",
] as const;

interface IntlWithSupportedValues {
  supportedValuesOf?: (key: "timeZone") => string[];
}

function supportedTimezones(): readonly string[] {
  const intl = Intl as IntlWithSupportedValues;
  const timezones = intl.supportedValuesOf?.("timeZone") ?? [];

  if (timezones.length === 0) {
    return FALLBACK_TIMEZONES;
  }

  return timezones.includes(DEFAULT_TIMEZONE)
    ? timezones
    : [DEFAULT_TIMEZONE, ...timezones];
}

const MEMBERSHIP_STATUS_TONES: Record<
  Exclude<CourseMembership["status"], "active">,
  "danger" | "neutral"
> = {
  dropped: "neutral",
  suspended: "danger",
};

/**
 * A membership's status, shown beside its role only when it is not the usual
 * one. Nearly every row is active, and a column saying so on each of them
 * buried the suspended or dropped member it was there to point out.
 */
const MembershipStatusBadge: FC<{
  readonly status: CourseMembership["status"];
}> = ({ status }) => {
  const i18n = useI18n();

  return status === "active" ? null : (
    <>
      {" "}
      <StatusBadge
        label={membershipStatusLabel(i18n, status)}
        tone={MEMBERSHIP_STATUS_TONES[status]}
      />
    </>
  );
};

/**
 * The role cell's sort value: the role's rank, then the status's, so sorting
 * the column gathers each role together with its exceptions after it.
 */
function membershipSortValue(membership: CourseMembership): string {
  const role = COURSE_ROLE_ORDER.indexOf(membership.role);
  const status = MEMBERSHIP_STATUS_ORDER.indexOf(membership.status);

  return String(role * 10 + status);
}

const TimezoneSelect: FC<{
  readonly form?: string;
  readonly id: string;
  readonly selected?: string;
}> = ({ form, id, selected }) => {
  const i18n = useI18n();
  const normalized =
    selected === undefined || selected.length === 0
      ? DEFAULT_TIMEZONE
      : selected;
  const timezones = supportedTimezones();
  const options = timezones.includes(normalized)
    ? timezones
    : [normalized, ...timezones];

  return (
    <select
      aria-label={i18n.t("Timezone")}
      id={id}
      {...(form === undefined ? {} : { form })}
      name="timezone"
    >
      {options.map((timezone) => (
        <option selected={timezone === normalized} value={timezone}>
          {timezone}
        </option>
      ))}
    </select>
  );
};

export const CreateCourseForm: FC<{
  readonly context: Context<AppBindings>;
  readonly title?: string;
}> = ({ context, title }) => {
  const i18n = useI18n();

  return (
    <form action="/courses" method="post">
      <CsrfInput context={context} />
      <label>
        {i18n.t("Title")}
        <br />
        <input name="title" required value={title ?? ""} />
      </label>
      <BrowserTimezoneInput name="timezone" />
      <button type="submit">{i18n.t("Create course")}</button>
    </form>
  );
};

/**
 * A course's name, linked — and under it, only where another course in the
 * same table has the same title, the LMS it is linked to, which is what tells
 * two launches into same-named courses apart (gh #74). Their dates are in the
 * Created column; the LMS is said only where the title leaves a question,
 * since on every linked row it would be one more line to read past.
 */
const CourseNameCell: FC<{
  readonly ambiguous: boolean;
  readonly entry: ListedCourse;
}> = ({ ambiguous, entry }) => {
  const i18n = useI18n();
  const platforms = ambiguous ? (entry.lmsPlatforms ?? []) : [];

  return (
    <td data-sort-value={entry.course.title}>
      <a href={`/courses/${entry.course.id}`}>{entry.course.title}</a>
      {platforms.length === 0 ? null : (
        <>
          <br />
          <span class="small">
            {i18n.t("Linked to {lms}", {
              lms: new Intl.ListFormat(i18n.locale, {
                type: "conjunction",
              }).format(platforms),
            })}
          </span>
        </>
      )}
    </td>
  );
};

/**
 * When the course was created: the one fact that orders an instructor's
 * terms of the same course, whatever they were named. Labelled on a phone,
 * where it joins the line under the name and the heading is gone.
 */
const CourseCreatedCell: FC<{ readonly course: Course }> = ({ course }) => {
  const i18n = useI18n();

  return (
    <td data-sort-value={course.createdAt}>
      <PhoneLabelled
        parts={splitAtValue(i18n.t("Created {when}", { when: VALUE }))}
      >
        <Time day value={course.createdAt} />
      </PhoneLabelled>
    </td>
  );
};

/**
 * Whether a course table gets a Role column: not for a reader who holds one
 * role everywhere — a student's list said "Student" on every row. It stays
 * while any membership is not active, since the cell is where that exception
 * is marked.
 */
function showRoleColumn(courses: readonly ListedCourse[]): boolean {
  return (
    new Set(courses.map((entry) => entry.membership.role)).size > 1 ||
    courses.some((entry) => entry.membership.status !== "active")
  );
}

const CourseRoleCell: FC<{ readonly membership: CourseMembership }> = ({
  membership,
}) => {
  const i18n = useI18n();

  return (
    <td data-sort-value={membershipSortValue(membership)}>
      {courseRoleLabel(i18n, membership.role)}
      <MembershipStatusBadge status={membership.status} />
    </td>
  );
};

const CourseRow: FC<{
  readonly ambiguous: boolean;
  readonly context: Context<AppBindings>;
  readonly entry: ListedCourse;
  readonly showActions: boolean;
  readonly showRole: boolean;
}> = ({ ambiguous, context, entry, showActions, showRole }) => (
  <tr>
    <CourseNameCell ambiguous={ambiguous} entry={entry} />
    {showRole ? <CourseRoleCell membership={entry.membership} /> : null}
    <CourseCreatedCell course={entry.course} />
    {showActions ? (
      <td>
        {managesCourse(entry.membership) ? (
          <>
            <CourseEditControl context={context} course={entry.course} />
            <CourseCloneControl context={context} course={entry.course} />
            {/* One click, no confirmation, as in the content library: the
                  course keeps everything, and the drawer below takes it back
                  out in another. */}
            <ArchiveToggle
              archived={false}
              context={context}
              name={entry.course.title}
              path={`/courses/${entry.course.id}`}
            />
          </>
        ) : null}
      </td>
    ) : null}
  </tr>
);

const CoursesCreateBar: FC<{ readonly context: Context<AppBindings> }> = ({
  context,
}) => {
  const i18n = useI18n();

  return (
    <CreateBar
      action="/courses"
      context={context}
      submitLabel={i18n.t("Create course")}
    >
      <BarField label={i18n.t("Course title")}>
        <input name="title" required />
      </BarField>
      {/* Not a picker: the browser knows the reader's zone, and the course
          record's form is where the rare disagreement gets settled. */}
      <BrowserTimezoneInput name="timezone" />
    </CreateBar>
  );
};

const CoursesTable: FC<{
  readonly canCreate: boolean;
  readonly context: Context<AppBindings>;
  readonly courses: readonly ListedCourse[];
  /** Whether the drawer below holds anything, which changes what empty means. */
  readonly hasArchived: boolean;
}> = ({ canCreate, context, courses, hasArchived }) => {
  const i18n = useI18n();

  if (courses.length === 0) {
    // Four whole sentences rather than one with a clause spliced in: "you have
    // none" and "the ones you have are all archived" are different facts, and
    // a reader whose every course sits in the drawer below must not be told
    // they have no courses — the sheet above has just promised them their
    // historical memberships.
    if (canCreate) {
      return (
        <EmptyState>
          {hasArchived
            ? i18n.t("All of your courses are archived.")
            : i18n.t("You have not created any courses yet.")}
        </EmptyState>
      );
    }

    return (
      <EmptyState>
        {hasArchived
          ? i18n.t("Every course you are enrolled in has been archived.")
          : i18n.t("You are not enrolled in any courses yet.")}
      </EmptyState>
    );
  }

  // As in the archived drawer: no column at all for a reader who teaches none
  // of these, rather than one standing empty beside every row.
  const showActions = courses.some((entry) =>
    managesCourse(entry.membership),
  );
  const showRole = showRoleColumn(courses);
  const ambiguous = coursesSharingTitles(
    courses.map((entry) => entry.course),
  );

  return (
    // Flat without the actions: the date is then the whole line under the
    // name, not a row's end.
    <TableScroll phoneList={showActions ? true : "flat"}>
      <thead>
        <tr>
          <SortHeader label={i18n.t("Course")} />
          {showRole ? (
            <SortHeader class="course-role-column" label={i18n.t("Role")} />
          ) : null}
          <SortHeader
            class="course-created-column"
            label={i18n.t("Created")}
          />
          {showActions ? (
            <th class="course-actions-column" scope="col">
              {i18n.t("Actions")}
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {courses.map((entry) => (
          <CourseRow
            ambiguous={ambiguous.has(entry.course.id)}
            context={context}
            entry={entry}
            showActions={showActions}
            showRole={showRole}
          />
        ))}
      </tbody>
    </TableScroll>
  );
};

const AccommodationDialog: FC<{
  readonly accommodation: CourseAccommodation | null;
  readonly context: Context<AppBindings>;
  readonly courseId: string;
  readonly dialogId: string;
  readonly directory: UserDirectory;
  readonly membership: CourseMembership;
}> = ({
  accommodation,
  context,
  courseId,
  dialogId,
  directory,
  membership,
}) => {
  const i18n = useI18n();
  const description =
    accommodation === null
      ? i18n.t("No accommodation is recorded for this member.")
      : i18n.t(
          "These values are currently recorded for this member. Clearing them returns the member to the course defaults.",
        );

  return (
    <ModalDialog
      id={dialogId}
      title={i18n.t("Accommodations for {name}", {
        name: userDisplayName(
          i18n,
          directory.get(membership.userId) ?? null,
          membership.userId,
        ),
      })}
    >
      <form action={`/courses/${courseId}/accommodations`} method="post">
        <CsrfInput context={context} />
        <p class="small">{description}</p>
        <input name="userId" type="hidden" value={membership.userId} />
        <div class="field-grid">
          <label>
            {i18n.t("Due extension minutes")}
            <br />
            <input
              min="0"
              name="dueAtExtensionMinutes"
              type="number"
              value={accommodation?.dueAtExtensionMinutes ?? 0}
            />
          </label>
          <label>
            {i18n.t("Available-until extension minutes")}
            <br />
            <input
              min="0"
              name="availableUntilExtensionMinutes"
              type="number"
              value={accommodation?.availableUntilExtensionMinutes ?? 0}
            />
          </label>
          <label>
            {i18n.t("Extra attempts")}
            <br />
            <input
              min="0"
              name="extraAttempts"
              type="number"
              value={accommodation?.extraAttempts ?? 0}
            />
          </label>
          <label>
            {i18n.t("Time-limit multiplier")}
            <br />
            <input
              min="0.1"
              name="timeLimitMultiplier"
              step="0.1"
              type="number"
              value={accommodation?.timeLimitMultiplier ?? 1}
            />
          </label>
        </div>
        {/* Clear sits at the far left, apart from Save in the corner, but
            belongs to the hidden form below: a button owned by another form
            is never this one's default, so Enter in a field still saves
            and the tab order can follow the eye. */}
        <div class="sheet-actions">
          {accommodation === null ? null : (
            <button class="danger" form={`${dialogId}-clear`} type="submit">
              {i18n.t("Clear")}
            </button>
          )}
          <button type="submit">{i18n.t("Save")}</button>
        </div>
      </form>
      {accommodation === null ? null : (
        <form
          action={`/courses/${courseId}/accommodations/clear`}
          hidden
          id={`${dialogId}-clear`}
          method="post"
        >
          <CsrfInput context={context} />
          <input name="userId" type="hidden" value={membership.userId} />
        </form>
      )}
    </ModalDialog>
  );
};

const AccommodationDialogControl: FC<{
  readonly accommodation: CourseAccommodation | null;
  readonly context: Context<AppBindings>;
  readonly courseId: string;
  readonly directory: UserDirectory;
  readonly membership: CourseMembership;
}> = ({ accommodation, context, courseId, directory, membership }) => {
  const i18n = useI18n();
  const dialogId = `accommodations-${membership.id}`;
  const label = i18n.t("Manage accommodations for {name}", {
    name: userDisplayName(
      i18n,
      directory.get(membership.userId) ?? null,
      membership.userId,
    ),
  });

  return (
    <>
      <button
        aria-label={label}
        class="icon-button"
        data-dialog-target={dialogId}
        title={label}
        type="button"
      >
        <AccessibilityIcon />
      </button>
      <AccommodationDialog
        accommodation={accommodation}
        context={context}
        courseId={courseId}
        dialogId={dialogId}
        directory={directory}
        membership={membership}
      />
    </>
  );
};

/**
 * A badge flagging that a member has custom accommodations, shown beside their
 * role. Members on the default accommodation carry no badge.
 */
const AccommodationBadge: FC<{
  readonly accommodation: CourseAccommodation | null;
}> = ({ accommodation }) => {
  const i18n = useI18n();

  return accommodation === null ? null : (
    <>
      {" "}
      <StatusBadge label={i18n.t("Accommodations")} tone="ok" />
    </>
  );
};

/**
 * The membership editor: a modal letting an instructor set a member's role
 * (promoting a student to teaching assistant or instructor, or the reverse)
 * and their status (active, suspended, dropped). It posts to the course's
 * membership route, which applies both changes and redirects back.
 */
const MemberManageDialog: FC<{
  readonly context: Context<AppBindings>;
  readonly courseId: string;
  readonly dialogId: string;
  readonly directory: UserDirectory;
  readonly membership: CourseMembership;
}> = ({ context, courseId, dialogId, directory, membership }) => {
  const i18n = useI18n();

  return (
    <ModalDialog
      id={dialogId}
      title={i18n.t("Membership for {name}", {
        name: userDisplayName(
          i18n,
          directory.get(membership.userId) ?? null,
          membership.userId,
        ),
      })}
    >
      <form
        action={`/courses/${courseId}/memberships/${membership.id}`}
        method="post"
      >
        <CsrfInput context={context} />
        <p class="small">
          {i18n.t(
            "Promote a member to course staff by raising their role. Suspending or dropping a member keeps their record but removes their active access.",
          )}
        </p>
        <label>
          {i18n.t("Role")}
          <br />
          <select data-choice-notes="role" name="role" required>
            {COURSE_ROLE_ORDER.map((role) => (
              <option selected={role === membership.role} value={role}>
                {courseRoleLabel(i18n, role)}
              </option>
            ))}
          </select>
        </label>
        <ChoiceNotes
          group="role"
          notes={COURSE_ROLE_ORDER.map((role) => ({
            note: courseRoleHint(i18n, role),
            value: role,
          }))}
          selected={membership.role}
        />
        <label>
          {i18n.t("Status")}
          <br />
          <select name="status" required>
            {membershipStatusOptions(i18n).map((option) => (
              <option
                selected={option.value === membership.status}
                value={option.value}
              >
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">{i18n.t("Update membership")}</button>
      </form>
    </ModalDialog>
  );
};

const MemberManageControl: FC<{
  readonly context: Context<AppBindings>;
  readonly courseId: string;
  readonly directory: UserDirectory;
  readonly membership: CourseMembership;
}> = ({ context, courseId, directory, membership }) => {
  const i18n = useI18n();
  const dialogId = `membership-${membership.id}`;
  const label = i18n.t("Manage membership for {name}", {
    name: userDisplayName(
      i18n,
      directory.get(membership.userId) ?? null,
      membership.userId,
    ),
  });

  return (
    <>
      <button
        aria-label={label}
        class="icon-button"
        data-dialog-target={dialogId}
        title={label}
        type="button"
      >
        <ShieldUserIcon />
      </button>
      <MemberManageDialog
        context={context}
        courseId={courseId}
        dialogId={dialogId}
        directory={directory}
        membership={membership}
      />
    </>
  );
};

const MembersTable: FC<{
  readonly accommodations: readonly CourseAccommodation[];
  readonly context: Context<AppBindings>;
  readonly course: Course;
  readonly directory: UserDirectory;
  /** The roster filter, for the User heading, when it has one. */
  readonly filter?: Child;
  readonly memberships: readonly CourseMembership[];
}> = ({
  accommodations,
  context,
  course,
  directory,
  filter,
  memberships,
}) => {
  const i18n = useI18n();

  if (memberships.length === 0) {
    return null;
  }

  const accommodationsByUserId = new Map(
    accommodations.map((accommodation) => [
      accommodation.userId,
      accommodation,
    ]),
  );
  // Sorted by the label the reader actually sees — a member with no name is
  // filed under their email, where the eye looking for it will be.
  const nameOf = (membership: CourseMembership): string =>
    userDisplayName(
      i18n,
      directory.get(membership.userId) ?? null,
      membership.userId,
    );
  return (
    <TableScroll phoneList>
      <thead>
        <tr>
          {/* Roles carry their rank as the sort value, not the word:
              "Instructor" outranking "Student" is a fact about the course,
              and sorting the labels would order the roster differently in
              every language. */}
          <SortHeader aside={filter} label={i18n.t("User")} />
          <SortHeader label={i18n.t("Role")} />
          <th scope="col">{i18n.t("Actions")}</th>
        </tr>
      </thead>
      <tbody>
        {memberships.map((membership) => {
          const detail = userDetail(
            i18n,
            directory.get(membership.userId) ?? null,
            membership.userId,
          );

          return (
            <tr>
              {/* Two lines in the cell; the one name a reader looks for it
                  under is what it sorts by. */}
              <td class="member-user" data-sort-value={nameOf(membership)}>
                <UserLabel directory={directory} userId={membership.userId} />
              </td>
              {/* The address again, for the phone list, which reads the role
                  and the address as one line under the name and can only put
                  a cell's contents there. Only one copy is ever displayed
                  (chrome.css), so a screen reader hears it once. */}
              <td data-sort-value={membershipSortValue(membership)}>
                {membership.userId === course.createdById &&
                membership.role === "instructor"
                  ? i18n.t("Owner", undefined, {
                      comment:
                        "In the members roster's Role column, for the instructor who created the course.",
                    })
                  : courseRoleLabel(i18n, membership.role)}
                <MembershipStatusBadge status={membership.status} />
                <AccommodationBadge
                  accommodation={
                    accommodationsByUserId.get(membership.userId) ?? null
                  }
                />
                {detail === null ? null : (
                  <span class="member-detail">{detail}</span>
                )}
              </td>
              <td>
                <AccommodationDialogControl
                  accommodation={
                    accommodationsByUserId.get(membership.userId) ?? null
                  }
                  context={context}
                  courseId={course.id}
                  directory={directory}
                  membership={membership}
                />
                <MemberManageControl
                  context={context}
                  courseId={course.id}
                  directory={directory}
                  membership={membership}
                />
              </td>
            </tr>
          );
        })}
      </tbody>
    </TableScroll>
  );
};

type StaffRole = "instructor" | "teacher_assistant";

/**
 * The staff roles, least to most privileged; a student is not staff. The
 * first is what the add-staff select opens on.
 */
const STAFF_ROLE_ORDER: readonly [StaffRole, ...StaffRole[]] = [
  "teacher_assistant",
  "instructor",
];

/**
 * What each role may do, said under a role select as the option changes: the
 * add-staff bar's, and the membership dialog's.
 */
function courseRoleHint(i18n: Translator, role: CourseRole): string {
  switch (role) {
    case "student":
      return i18n.t(
        "Students complete the course's assignments and see only their own work and grades.",
      );
    case "instructor":
      return i18n.t(
        "Instructors have full access to course controls, including assignments, members, grades and settings.",
      );
    case "teacher_assistant":
      return i18n.t(
        "Teaching assistants can grade submissions and author content, but not change the course or its assignments.",
      );
  }
}

/**
 * Add course staff by account email. A person who is already a member (for
 * example a student who joined via an enrollment link) is promoted in place;
 * the email must belong to an existing account.
 */
const AddStaffBar: FC<{
  readonly context: Context<AppBindings>;
  readonly courseId: string;
}> = ({ context, courseId }) => {
  const i18n = useI18n();

  return (
    <CreateBar
      action={`/courses/${courseId}/staff`}
      context={context}
      submitLabel={i18n.t("Add staff")}
    >
      <BarField label={i18n.t("Staff member email")}>
        <input
          name="email"
          placeholder={i18n.t("person@example.edu", undefined, {
            comment:
              "Example address in an email field. Translate the local " +
              "part; the example.edu domain is reserved for documentation.",
          })}
          required
          type="email"
        />
      </BarField>
      <BarField label={i18n.t("Staff role")}>
        <select data-choice-notes="role" name="role">
          {STAFF_ROLE_ORDER.map((role) => (
            <option value={role}>{courseRoleLabel(i18n, role)}</option>
          ))}
        </select>
      </BarField>
      <ChoiceNotes
        group="role"
        notes={STAFF_ROLE_ORDER.map((role) => ({
          note: courseRoleHint(i18n, role),
          value: role,
        }))}
        selected={STAFF_ROLE_ORDER[0]}
      />
    </CreateBar>
  );
};

const EnrollmentCreateBar: FC<{
  readonly context: Context<AppBindings>;
  readonly courseId: string;
}> = ({ context, courseId }) => {
  const i18n = useI18n();

  return (
    <CreateBar
      action={`/courses/${courseId}/enrollment-links`}
      context={context}
      shortLabel={shortCreateLabel(i18n)}
      submitLabel={i18n.t("Create enrollment link")}
    >
      <TimestampInput
        inBar
        label={i18n.t("Expires at, optional")}
        name="expiresAt"
      />
    </CreateBar>
  );
};

const EnrollmentLinksTable: FC<{
  readonly context: Context<AppBindings>;
  readonly courseId: string;
  readonly links: readonly CourseEnrollmentLink[];
}> = ({ context, courseId, links }) => {
  const i18n = useI18n();

  if (links.length === 0) {
    return (
      <EmptyState>
        {i18n.t("No enrollment links have been created yet.")}
      </EmptyState>
    );
  }

  // The Revoke buttons get a column only while a link is left to revoke; a
  // revoked link says so beside its date, the exception in a list of live
  // ones.
  const showRevoke = links.some((link) => link.revokedAt === null);
  const [revokedBefore, revokedAfter] = splitAtValue(
    i18n.t("Revoked {when}", { when: VALUE }),
  );
  // On a phone the list has no headings to say which date is which, so each
  // says so itself (see `PhoneLabelled`).
  const created = splitAtValue(i18n.t("Created {when}", { when: VALUE }));
  const expires = splitAtValue(i18n.t("Expires {when}", { when: VALUE }));

  // A phone list, since a revoked link's badge held the first column open
  // wider than a phone and pushed Revoke out of sight; with nothing left to
  // revoke, a row has no end, and its expiry is the whole line under it.
  return (
    <TableScroll phoneList={showRevoke ? true : "flat"}>
      <thead>
        <tr>
          <th>{i18n.t("Created")}</th>
          <th>{i18n.t("Expires")}</th>
          {showRevoke ? <th>{i18n.t("Actions")}</th> : null}
        </tr>
      </thead>
      <tbody>
        {links.map((link) => {
          const revoked =
            link.revokedAt === null ? null : (
              <StatusBadge
                label={
                  <>
                    {revokedBefore}
                    <Time value={link.revokedAt} />
                    {revokedAfter}
                  </>
                }
              />
            );

          return (
            <tr>
              <td>
                <PhoneLabelled parts={created}>
                  <Time value={link.createdAt} />
                </PhoneLabelled>
                {revoked === null ? null : (
                  <span class="wide-only"> {revoked}</span>
                )}
              </td>
              {/* The revoked badge again, for the phone list, which ends the
                  line under the date with a row's badges; one copy is ever
                  shown. */}
              <td>
                <PhoneLabelled parts={expires}>
                  <Time value={link.expiresAt} />
                </PhoneLabelled>
                {revoked === null ? null : (
                  <span class="phone-only">{revoked}</span>
                )}
              </td>
              {showRevoke ? (
                <td>
                  {link.revokedAt === null ? (
                    <form
                      action={`/courses/${courseId}/enrollment-links/${link.id}/revoke`}
                      method="post"
                    >
                      <CsrfInput context={context} />
                      <button class="danger" type="submit">
                        {i18n.t("Revoke")}
                      </button>
                    </form>
                  ) : null}
                </td>
              ) : null}
            </tr>
          );
        })}
      </tbody>
    </TableScroll>
  );
};

/**
 * A value with the words that name it — "Created" before a date — shown in a
 * phone list only, where the column headings that name it on a wider screen
 * are gone. `parts` is a sentence split at its value (`splitAtValue`).
 */
const PhoneLabelled: FC<{
  readonly children: Child;
  readonly parts: readonly [string, string];
}> = ({ children, parts: [before, after] }) => (
  // One inline box, so that inside the flex line under a row's name the
  // words keep their spaces and their place before the value.
  <span>
    {before.length === 0 ? null : <span class="phone-only">{before}</span>}
    {children}
    {after.length === 0 ? null : <span class="phone-only">{after}</span>}
  </span>
);

/**
 * One LMS activity that has launched into the course, with a picker for the
 * assignment it opens. "Not linked" detaches it: its launches land on the
 * course page, and its scores stop going to the LMS.
 */
const LtiLinkRow: FC<{
  readonly assignments: readonly Assignment[];
  readonly context: Context<AppBindings>;
  readonly courseId: string;
  readonly link: LtiResourceLink;
}> = ({ assignments, context, courseId, link }) => {
  const i18n = useI18n();

  return (
    <tr>
      <td>{ltiResourceLinkLabel(link)}</td>
      <td>
        <Time value={link.createdAt} />
      </td>
      <td>
        <form
          action={`/lti/resource-links/${link.id}/assignment`}
          class="create-bar"
          method="post"
        >
          <CsrfInput context={context} />
          <input name="courseId" type="hidden" value={courseId} />
          <select aria-label={i18n.t("Assignment")} name="assignmentId">
            <option selected={link.assignmentId === null} value="">
              {i18n.t("Not linked")}
            </option>
            {assignments.map((assignment) => (
              <option
                selected={assignment.id === link.assignmentId}
                value={assignment.id}
              >
                {assignment.title}
              </option>
            ))}
          </select>
          <button class="secondary" type="submit">
            {i18n.t("Save")}
          </button>
        </form>
      </td>
    </tr>
  );
};

const LtiLinksSheet: FC<{
  readonly assignments: readonly Assignment[];
  readonly context: Context<AppBindings>;
  readonly courseId: string;
  readonly links: readonly LtiResourceLink[];
}> = ({ assignments, context, courseId, links }) => {
  const i18n = useI18n();

  return (
    <Sheet
      description={i18n.t(
        "Activities in your LMS that have launched into this course, and the assignment each one opens. A launch of an activity that is not linked lands on this page, and its scores are not sent to the LMS.",
      )}
      id="lms-activities"
      title={i18n.t("LMS activity links")}
    >
      <TableScroll>
        <thead>
          <tr>
            <th>{i18n.t("LMS activity")}</th>
            <th>{i18n.t("First seen")}</th>
            <th>{i18n.t("Assignment")}</th>
          </tr>
        </thead>
        <tbody>
          {links.map((link) => (
            <LtiLinkRow
              assignments={assignments}
              context={context}
              courseId={courseId}
              link={link}
            />
          ))}
        </tbody>
      </TableScroll>
    </Sheet>
  );
};

/** The reason, plus whatever the LMS itself said about it. */
const GradeFailureReason: FC<{ readonly job: GradeSyncFailure["job"] }> = ({
  job,
}) => {
  const i18n = useI18n();

  return (
    <>
      {job.lastFailureReason === null
        ? i18n.t("Delivery failed.")
        : gradeFailureReasonLabel(i18n, job.lastFailureReason)}
      {job.lastErrorDetail === null ? null : (
        <>
          {" "}
          <span class="muted">{job.lastErrorDetail}</span>
        </>
      )}
    </>
  );
};

/**
 * Grade deliveries to the LMS that ran out of retries. Surfacing them here —
 * next to the LMS activity links they belong to — is how an instructor
 * learns a student's LMS gradebook is stale, and the retry re-queues the
 * delivery after the underlying problem is fixed.
 */
const GradeSyncSheet: FC<{
  readonly context: Context<AppBindings>;
  readonly courseId: string;
  readonly failures: readonly GradeSyncFailure[];
}> = ({ context, courseId, failures }) => {
  const i18n = useI18n();

  return (
    <Sheet
      description={i18n.t(
        "Grades Carnap could not deliver to your LMS. Retry once the problem described below is resolved; grades in Carnap itself are unaffected.",
      )}
      title={i18n.t("LMS grade sync problems")}
    >
      <TableScroll>
        <thead>
          <tr>
            <th>{i18n.t("Student")}</th>
            <th>{i18n.t("LMS activity")}</th>
            <th>{i18n.t("Problem")}</th>
            <th>{i18n.t("Last attempt")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {failures.map((failure) => (
            <tr>
              <td>
                {failure.student === null
                  ? i18n.t("Removed user")
                  : (failure.student.name ?? failure.student.email)}
              </td>
              <td>{failure.activityTitle}</td>
              <td>
                <GradeFailureReason job={failure.job} />
              </td>
              <td>
                <Time value={failure.job.updatedAt} />
              </td>
              <td>
                <form
                  action={`/lti/grade-jobs/${failure.job.id}/retry`}
                  method="post"
                >
                  <CsrfInput context={context} />
                  <input name="courseId" type="hidden" value={courseId} />
                  <button class="secondary" type="submit">
                    {i18n.t("Retry")}
                  </button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </TableScroll>
    </Sheet>
  );
};

/**
 * Whether the reader may edit, archive, unarchive or clone a course: its
 * instructors, whom the service checks for each of those. It decides both the
 * row's controls and whether a list draws its actions column at all.
 */
function managesCourse(membership: CourseMembership): boolean {
  return membership.role === "instructor";
}

/**
 * The course editor: a modal letting an instructor rename an active course or
 * change its timezone. It returns to the course list with a notice. Archiving
 * is the row's own control, beside this one's.
 */
const CourseEditDialog: FC<{
  readonly context: Context<AppBindings>;
  readonly course: Course;
  readonly dialogId: string;
}> = ({ context, course, dialogId }) => {
  const i18n = useI18n();

  return (
    <ModalDialog id={dialogId} title={i18n.t("Edit course")}>
      <form action={`/courses/${course.id}`} method="post">
        <CsrfInput context={context} />
        <label>
          {i18n.t("Title")}
          <br />
          <input name="title" required value={course.title} />
        </label>
        <label for={`${dialogId}-timezone`}>
          {i18n.t("Timezone")}
          <br />
          <TimezoneSelect
            id={`${dialogId}-timezone`}
            selected={course.timezone}
          />
        </label>
        <button type="submit">{i18n.t("Save changes")}</button>
      </form>
    </ModalDialog>
  );
};

const CourseEditControl: FC<{
  readonly context: Context<AppBindings>;
  readonly course: Course;
}> = ({ context, course }) => {
  const i18n = useI18n();
  const dialogId = `course-edit-${course.id}`;
  const label = i18n.t("Edit {title}", { title: course.title });

  return (
    <>
      <button
        aria-label={label}
        class="icon-button"
        data-dialog-target={dialogId}
        title={label}
        type="button"
      >
        <PenIcon />
      </button>
      <CourseEditDialog
        context={context}
        course={course}
        dialogId={dialogId}
      />
    </>
  );
};

/**
 * Clone a course: a new course, with the reader as its only instructor, holding
 * copies of this one's assignments. It lands on the new course, since the next
 * thing done with a clone is setting it up for its term.
 */
const CourseCloneControl: FC<{
  readonly context: Context<AppBindings>;
  readonly course: Course;
}> = ({ context, course }) => {
  const i18n = useI18n();
  const dialogId = `course-clone-${course.id}`;
  const fieldId = `${dialogId}-title`;
  const label = i18n.t("Clone {title}", { title: course.title });

  return (
    <>
      <button
        aria-label={label}
        class="icon-button"
        data-dialog-target={dialogId}
        title={label}
        type="button"
      >
        <CopyIcon />
      </button>
      <ModalDialog id={dialogId} title={i18n.t("Clone course")}>
        <form action={`/courses/${course.id}/clone`} method="post">
          <CsrfInput context={context} />
          <p class="small">
            {i18n.t(
              "The new course copies this course's assignments and their settings, dates included. Members, enrollment links and student work are not copied.",
            )}
          </p>
          <label for={fieldId}>
            {i18n.t("New course title")}
            <br />
            {/* A hint rather than a value: a prefilled input has to be
                cleared before it can be typed over. It is only a hint —
                `required`, and no server-side default, so the name a clone
                gets is always one somebody chose. */}
            <input
              id={fieldId}
              name="title"
              placeholder={i18n.t("{title} copy", { title: course.title })}
              required
            />
          </label>
          <button type="submit">{i18n.t("Clone course")}</button>
        </form>
      </ModalDialog>
    </>
  );
};

/**
 * Archived courses, listed inside the drawer below the active ones. A student
 * sees the same list read-only: it is the only route back to the work they did
 * in a course whose term is over, since nothing else on the site links to it.
 * The actions column is dropped entirely when the reader can unarchive none of
 * them, rather than standing empty beside every row.
 */
const ArchivedCoursesTable: FC<{
  readonly context: Context<AppBindings>;
  readonly courses: readonly ListedCourse[];
}> = ({ context, courses }) => {
  const i18n = useI18n();
  const showActions = courses.some((entry) =>
    managesCourse(entry.membership),
  );
  const showRole = showRoleColumn(courses);
  // Each table tells its own twins apart: a course archived last term beside
  // its clone in this term's list is told apart by which list it is in.
  const ambiguous = coursesSharingTitles(
    courses.map((entry) => entry.course),
  );
  return (
    <TableScroll phoneList={showActions ? true : "flat"}>
      <thead>
        <tr>
          <SortHeader label={i18n.t("Course")} />
          {showRole ? (
            <SortHeader class="course-role-column" label={i18n.t("Role")} />
          ) : null}
          <SortHeader
            class="course-created-column"
            label={i18n.t("Created")}
          />
          {showActions ? (
            <th class="course-actions-column" scope="col">
              {i18n.t("Actions")}
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {courses.map((entry) => (
          <tr>
            <CourseNameCell
              ambiguous={ambiguous.has(entry.course.id)}
              entry={entry}
            />
            {showRole ? (
              <CourseRoleCell membership={entry.membership} />
            ) : null}
            <CourseCreatedCell course={entry.course} />
            {showActions ? (
              <td>
                {managesCourse(entry.membership) ? (
                  <ArchiveToggle
                    archived
                    context={context}
                    name={entry.course.title}
                    path={`/courses/${entry.course.id}`}
                  />
                ) : null}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </TableScroll>
  );
};

export interface CourseListViewModel {
  readonly canCreate: boolean;
  readonly courses: readonly ListedCourse[];
  readonly notices: readonly string[];
}

export interface CourseDetailViewModel {
  readonly accommodations: readonly CourseAccommodation[];
  readonly assignments: readonly Assignment[];
  readonly course: Course;
  readonly directory: UserDirectory;
  readonly enrollmentLinks: readonly CourseEnrollmentLink[];
  readonly membership: CourseMembership;
  readonly memberships: readonly CourseMembership[];
  readonly newEnrollmentLinkUrl: string | null;
  readonly notices: readonly string[];
  readonly now: Timestamp;
  /** Which of the three pages this is; see {@link CourseDetailPage}. */
  readonly page: CourseDetailPage;
  /** The reader's own progress and scores; empty on the staff pages. */
  readonly scorecard: StudentCourseScorecard;
  /** The reader's staff tier, or null for a student — who gets no switch. */
  readonly staffTier: CourseStaffTier | null;
  /** Every LMS activity that launched into the course; empty for non-instructors. */
  readonly ltiLinks: readonly LtiResourceLink[];
  /** Which side of the switch is pressed; meaningless for a student. */
  readonly view: CourseView;
  readonly gradeSyncFailures: readonly GradeSyncFailure[];
}

/**
 * The three pages the course URL renders. Instructors get the management
 * console; teaching assistants a grading page; students the assignment list
 * as it applies to them. A staff member who flips the header switch to
 * "Student" gets that last page exactly — the same rendering, with nothing
 * added for their benefit, since the point of looking is to see what a
 * student sees.
 */
export type CourseDetailPage = CourseStaffTier | "student";

export function renderCourseList(
  context: Context<AppBindings>,
  model: CourseListViewModel,
): Response {
  const i18n = context.get("i18n");
  // Whole sentences per branch rather than a sentence with a sentence spliced
  // into it: the second half changes the first half's grammar in some
  // languages, and a translator cannot see the seam from inside a fragment.
  // A reader who cannot create courses is told nothing about it: for a
  // student that is the ordinary state of affairs, and "you do not have
  // permission" reads as though something has gone wrong with their account.
  const description = model.canCreate
    ? i18n.t(
        "Courses where you have an active or historical membership. Use the row below the table to create a new course.",
      )
    : i18n.t("Courses where you have an active or historical membership.");
  const activeCourses = model.courses.filter(
    (entry) => entry.course.archivedAt === null,
  );
  const archivedCourses = model.courses.filter(
    (entry) => entry.course.archivedAt !== null,
  );

  return renderShell(
    context,
    { title: i18n.t("Courses") },
    <>
      {model.notices.map((message) => (
        <Notice>{message}</Notice>
      ))}
      <Sheet
        description={description}
        footer={
          model.canCreate ? <CoursesCreateBar context={context} /> : undefined
        }
        title={i18n.t("Your courses")}
      >
        <CoursesTable
          canCreate={model.canCreate}
          context={context}
          courses={activeCourses}
          hasArchived={archivedCourses.length > 0}
        />
      </Sheet>
      {archivedCourses.length > 0 ? (
        // A drawer rather than a second full table: an archived course is
        // reference material, opened to unarchive something and otherwise in
        // the way — and on a list of thirty courses the expanded version was
        // simply another screenful nobody scrolled to. Closed, the count on
        // the summary is the answer to "where did that course go?".
        <details class="sheet archived-sheet">
          <summary class="sheet-header">
            <h2>
              {i18n.t("Archived courses ({count})", {
                count: archivedCourses.length,
              })}
            </h2>
          </summary>
          <div class="sheet-section">
            <p class="small">
              {/* Whether the reader archived any of these is the difference
                  between housekeeping they can undo and a term that has
                  ended. A reader who is staff on even one of them gets the
                  staff sentence; the table's actions column follows the same
                  rule. */}
              {archivedCourses.some((entry) =>
                managesCourse(entry.membership),
              )
                ? i18n.t(
                    "Courses you have archived. They keep all their data and can be returned to the active list at any time.",
                  )
                : i18n.t(
                    "Courses that have been archived. They keep all your work — open one to look back over it.",
                  )}
            </p>
            <ArchivedCoursesTable
              context={context}
              courses={archivedCourses}
            />
          </div>
        </details>
      ) : null}
    </>,
  );
}

export function renderCourseListError(
  context: Context<AppBindings>,
  options: {
    readonly message: string;
    readonly status: PageStatus;
    readonly title: string;
  },
): Response {
  // Hoisted, not `context.get("i18n").t(...)`: the extractor matches the
  // receiver by name, so a call expression there extracts nothing at all.
  const i18n = context.get("i18n");

  return renderShell(
    context,
    { status: options.status, title: i18n.t("Courses") },
    <>
      <ErrorSummary>{options.message}</ErrorSummary>
      <CreateCourseForm context={context} title={options.title} />
    </>,
  );
}

/** The way from a course's grading sheet to its gradebook and CSV. */
const GradebookLinks: FC<{ readonly courseId: string }> = ({ courseId }) => {
  const i18n = useI18n();

  return (
    <LinkStrip
      links={[
        {
          hint: i18n.t("Scores across every graded assignment"),
          href: `/courses/${courseId}/instructor/gradebook`,
          // Not "Course gradebook", which broke onto two lines on a phone:
          // the strip is the course's, and its hint says what it covers.
          label: i18n.t("Gradebook"),
        },
        {
          hint: i18n.t("CSV of the whole course's grades"),
          href: `/courses/${courseId}/instructor/grades.csv`,
          label: i18n.t("Download CSV"),
        },
      ]}
    />
  );
};

/**
 * The course description on the instructor's page: the text as students read
 * it, and the way to its editor. Last in the rail, since it is written once a
 * term and may be as long as a syllabus, and the assignments are what the page
 * is opened for.
 */
const CourseDescriptionSheet: FC<{ readonly course: Course }> = ({
  course,
}) => {
  const i18n = useI18n();
  const { description } = course;

  return (
    <Sheet
      description={i18n.t("Shown to students at the top of the course page.")}
      footer={
        <a class="button" href={`/courses/${course.id}/description`}>
          {description === null
            ? i18n.t("Write description")
            : i18n.t("Edit description")}
        </a>
      }
      title={i18n.t("Course description")}
    >
      {/* Compiled and sanitized on save; see `compileProse`. */}
      {description === null ? (
        <EmptyState>
          {i18n.t("No description has been written yet.")}
        </EmptyState>
      ) : (
        raw(description.html)
      )}
    </Sheet>
  );
};

/**
 * The active members by side, for the roster's one line. The roster itself
 * also lists those who dropped or were removed, each badged with it.
 */
function memberCounts(memberships: readonly CourseMembership[]): {
  readonly staff: number;
  readonly students: number;
} {
  const active = memberships.filter(({ status }) => status === "active");
  const students = active.filter(({ role }) => role === "student").length;

  return { staff: active.length - students, students };
}

/** The members roster's filter, which the User heading's funnel opens. */
const MEMBERS_FILTER_ID = "members-filter";

export function renderCourseDetail(
  context: Context<AppBindings>,
  model: CourseDetailViewModel,
): Response {
  const i18n = context.get("i18n");
  const courseHref = `/courses/${model.course.id}`;
  // The shell options every page shares. Staff get the switch beside the
  // breadcrumb, whichever side they are on; a student's row holds the
  // breadcrumb alone.
  const shell = {
    breadcrumb: [coursesCrumb(i18n)],
    headerAside:
      model.staffTier === null ? null : (
        <CourseViewSwitch
          current={model.view}
          staffHref={courseHref}
          studentHref={`${courseHref}?view=student`}
        />
      ),
    title: model.course.title,
  };
  const notices = model.notices.map((message) => <Notice>{message}</Notice>);
  // For staff, who may have come by a link or a bookmark rather than from the
  // course list's archived drawer: nothing else on the page says so.
  const archivedNotice =
    model.course.archivedAt === null ? null : (
      <Notice>{i18n.t("This course is archived.")}</Notice>
    );

  if (model.page === "student") {
    return renderShell(
      context,
      shell,
      <>
        {notices}
        {model.course.description === null ? null : (
          // Compiled and sanitized on save; see `compileProse`.
          <Sheet className="course-description">
            {raw(model.course.description.html)}
          </Sheet>
        )}
        <Sheet
          description={i18n.t(
            "Published assignments available to you in this course.",
          )}
          title={i18n.t("Assignments")}
        >
          <StudentAssignmentsTable
            assignments={model.assignments}
            courseId={model.course.id}
            now={model.now}
            progress={model.scorecard.progress}
            scores={model.scorecard.entries}
          />
        </Sheet>
      </>,
    );
  }

  if (model.page === "assistant") {
    // The grading page: what an assistant is here to do, and nothing they
    // are not. No roster, no enrollment links, no course settings — every
    // one of those is an instructor's, and a page of controls that answer
    // forbidden is worse than a page without them.
    return renderShell(
      context,
      shell,
      <>
        {notices}
        {archivedNotice}
        <Sheet
          description={i18n.t(
            "Published assignments in this course, with the submissions waiting for review and the scores recorded so far.",
          )}
          title={i18n.t("Grading")}
        >
          <GradingTable
            assignments={model.assignments}
            courseId={model.course.id}
          />
          <GradebookLinks courseId={model.course.id} />
        </Sheet>
      </>,
    );
  }

  // On wide screens the members roster moves into its own right-hand column
  // (the content split's "doc" slot), with every administrative sheet stacked
  // in the left rail beside it.
  return renderShell(
    context,
    shell,
    <>
      {notices}
      {archivedNotice}
      <ContentSplit
        className="course-split"
        content={
          <Sheet
            description={i18n.t(
              "{students, plural, one {# student} other {# students}}, {staff} staff.",
              memberCounts(model.memberships),
            )}
            footer={
              <AddStaffBar context={context} courseId={model.course.id} />
            }
            title={i18n.t("Members")}
          >
            <TableFilter
              empty={i18n.t("No member matches.")}
              id={MEMBERS_FILTER_ID}
              rows={model.memberships.length}
            >
              <MembersTable
                accommodations={model.accommodations}
                context={context}
                course={model.course}
                directory={model.directory}
                filter={
                  tableFiltered(model.memberships.length) ? (
                    <TableFilterControl
                      label={i18n.t("Filter members")}
                      target={MEMBERS_FILTER_ID}
                    />
                  ) : undefined
                }
                memberships={model.memberships}
              />
            </TableFilter>
          </Sheet>
        }
        rail={
          <>
            <Sheet
              description={i18n.t(
                "Draft and published assignment records for this course.",
              )}
              footer={
                <AssignmentCreateBar
                  context={context}
                  courseId={model.course.id}
                />
              }
              title={i18n.t("Assignment management")}
            >
              <AssignmentsTable
                assignments={model.assignments}
                courseId={model.course.id}
              />
              <GradebookLinks courseId={model.course.id} />
            </Sheet>
            {model.ltiLinks.length > 0 ? (
              <LtiLinksSheet
                assignments={model.assignments}
                context={context}
                courseId={model.course.id}
                links={model.ltiLinks}
              />
            ) : null}
            {model.gradeSyncFailures.length > 0 ? (
              <GradeSyncSheet
                context={context}
                courseId={model.course.id}
                failures={model.gradeSyncFailures}
              />
            ) : null}
            <Sheet
              description={i18n.t(
                "Create and revoke links students can use to join this course.",
              )}
              footer={
                <EnrollmentCreateBar
                  context={context}
                  courseId={model.course.id}
                />
              }
              title={i18n.t("Enrollment links")}
            >
              {model.newEnrollmentLinkUrl === null ? null : (
                <Notice>
                  <p>
                    {i18n.t(
                      "Enrollment link created. Copy it now — for security it is not stored and cannot be shown again.",
                    )}
                  </p>
                  <CopyField
                    id="new-enrollment-link"
                    value={model.newEnrollmentLinkUrl}
                  />
                </Notice>
              )}
              <EnrollmentLinksTable
                context={context}
                courseId={model.course.id}
                links={model.enrollmentLinks}
              />
            </Sheet>
            <CourseDescriptionSheet course={model.course} />
          </>
        }
      />
    </>,
  );
}

/**
 * The course description's editor, the instructor's (see `ProseEditor`): what
 * students read at the top of the course page, above what is due next.
 */
export function renderCourseDescriptionEditor(
  context: Context<AppBindings>,
  model: {
    readonly course: Course;
    readonly diagnostics: readonly CompilerDiagnostic[];
    readonly saved: boolean;
    readonly source: string;
  },
): Response {
  const i18n = context.get("i18n");
  const courseHref = `/courses/${model.course.id}`;

  return renderShell(
    context,
    {
      breadcrumb: [
        coursesCrumb(i18n),
        courseCrumb(model.course.id, model.course.title),
      ],
      title: i18n.t("Course description"),
    },
    <>
      {model.saved ? <Notice>{i18n.t("Change saved.")}</Notice> : null}
      <ProseEditor
        action={`${courseHref}/description`}
        context={context}
        description={i18n.t(
          "Shown to students at the top of the course page: a syllabus link, office hours, the textbook. Write it in Carnap Markdown, as a lesson's prose; leave it empty to show none.",
        )}
        diagnostics={model.diagnostics}
        footerLink={
          <a href={`${courseHref}?view=student`}>
            {i18n.t("View the course as a student")}
          </a>
        }
        source={model.source}
        title={i18n.t("Description")}
      />
    </>,
  );
}

export function renderCourseError(
  context: Context<AppBindings>,
  options: {
    readonly message: string;
    readonly status: PageStatus;
    readonly title: string;
  },
): Response {
  return renderShell(
    context,
    {
      breadcrumb: [coursesCrumb(context.get("i18n"))],
      status: options.status,
      title: options.title,
    },
    <ErrorSummary>{options.message}</ErrorSummary>,
  );
}

export function renderEnrollmentPage(
  context: Context<AppBindings>,
  token: string,
): Response {
  const i18n = context.get("i18n");

  return renderShell(
    context,
    { breadcrumb: [coursesCrumb(i18n)], title: i18n.t("Join course") },
    <>
      <p>
        {i18n.t("You are about to join a course with an enrollment link.")}
      </p>
      <form action={enrollmentPath(token)} method="post">
        <CsrfInput context={context} />
        <button type="submit">{i18n.t("Join course")}</button>
      </form>
    </>,
  );
}
