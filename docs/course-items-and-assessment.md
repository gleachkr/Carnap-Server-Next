# Course items and assessment modes

A course item publishes an immutable content revision into a course. It can
be a reading, a practice activity, or a graded assignment. The publication
stores the course-specific title, order, availability, and assessment mode;
the source material remains in the content library.

The code and database call all three kinds `Assignment`. There is no separate
`CourseItem` record or store. This guide describes the current implementation
first, then the proposed course-organization model.

## Content and publication

- A **content item** is a reusable library entry.
- A **content revision** contains saved source and its compiled artifact.
  Revisions are immutable. A revision note describes the change to readers.
  A revision nothing depends on can be deleted from the item page, as the
  undo for a wrong upload. It must be private and must not be the item's
  only revision. No assignment may place it, no correction-ledger entry may
  record it, and no submission may have been made against it. A theory also
  stays while any of its owner's lessons froze it.
- An **assignment** places one revision in a course. Several assignments can
  use the same revision with different assessment settings.

Saving a new content revision does not update existing assignments. Use the
published-assignment correction workflow to change their revision. That
workflow records the change in the content-version ledger and recalculates
scores. See [Grading model](./grading-model.md) for the effect of point
changes.

## Assessment modes

`Assignment.assessmentMode` is one of `none`, `practice`, or `graded`. The UI
calls these **Reading / resource**, **Practice activity**, and **Graded
assignment**. Do not infer the mode from a due date, attempt count, or prior
submissions.

### Reading / resource (`none`)

Use this mode for syllabi, readings, reference pages, and link collections.

- Students can open the content when course and availability policy allow it.
- Viewing does not create an attempt or record completion.
- Embedded exercises can be used locally, as in an authoring preview, but
  their answers are not recorded.
- The submission service rejects submissions for this mode.
- There is no assignment gradebook, course-total contribution, or LTI grade
  passback.

### Practice activity (`practice`)

Use this mode to record exercise work without counting it toward a grade.

- Opening an available activity creates or reuses an open, untimed attempt.
- Students can retry without the graded attempt-limit workflow.
- Submissions use the normal normalization and evaluation services.
- Course staff can review work and add manual evaluations.
- Practice scores use the same calculation as graded scores: select the best
  result for each exercise and sum them.
- Students see practice progress on the course page, and their scores once
  the activity's grades are released. Course staff can use the activity's
  gradebook and CSV export.
- Practice scores do not appear as course-gradebook columns, count toward
  the course total, or produce LTI passback.

Grade release works as it does for graded assignments (see
[Grade release, recording, and feedback](#grade-release-recording-and-feedback)).
With manual or scheduled release, a practice activity runs under exam
conditions until its release, which makes it a practice test. Its attempt
stays open, so after release a student who returns sees their saved answers
marked with full feedback and can keep working on them.

Due dates, late penalties, per-student overrides, attempt resets, and
submitted-work visibility are graded-only features. Practice does not have
separate `recordProgress` or `serverChecked` settings.

### Graded assignment (`graded`)

Use this mode for homework, quizzes, and exams.

- Students must explicitly begin an attempt before viewing its content.
- The policy service applies availability, attempt limits, time limits,
  accommodations, overrides, expirations, and resets.
- A timed attempt counts down to when answers stop being accepted: its
  expiry or the assignment's close, whichever is first. The count ends the
  attempt line on the assignment page and heads the content document when
  that stands on its own (an LMS launch, the fullscreen link). The student
  can pin it to the top of the window or hide it; ten, five and one minute
  before the end a polite status announces the time left.
- Server evaluation produces the recorded grade evidence.
- Scores appear in the course gradebook and contribute to course totals.
- Released scores can be sent to an LMS when an AGS line item is mapped.

Grade release and exercise feedback are separate settings. In particular,
releasing grades does not remove the requirement to begin an attempt.

### Changing modes

The assignment update workflow does not change assessment mode. To use the
same material in a different mode, create a new publication pointing at the
same revision. Existing student work remains attached to the original item.

## Grade release, recording, and feedback

Graded and practice assignments offer three release choices:

- **Immediate**: store the creation time in `gradesVisibleAt`.
- **Manual**: store `null` until the instructor releases grades.
- **Scheduled**: store the supplied release timestamp.

The creation form defaults to immediate release. API commands that omit
`gradesVisibility` retain the older timestamp-only behavior: a missing
`gradesVisibleAt` means manual release for a graded assignment and immediate
release for practice, which had no release setting before. A reading has no
grades and stores no release. A published assignment releases or hides its
grades with the buttons on its instructor page.

Each exercise also accepts `exam` and `feedback` attributes. If the author
omits them, their values depend on the assignment:

| Context | Default `exam` | Default `feedback` |
| --- | --- | --- |
| Graded or practice, grades withheld | `true` | `none` |
| Graded or practice, grades released | `false` | `full` |
| Reading or preview | `false` | `full` |

`exam="true"` records incorrect as well as correct answers. With
`exam="false"`, automatically evaluated answers are recorded only when fully
correct, and exercises that check themselves in the browser keep Submit
unavailable until their correctness mark shows a check (see
[Submit follows the correctness mark](./exercise-runtime-api.md#submit-follows-the-correctness-mark)).
Free responses are always recorded because they await manual grading, unless
they give credit on submission.
Readings and previews record nothing regardless of these attributes.

`feedback` controls the displayed verdict and detail. An explicit value always
wins over the assignment default, including after grade release.

A student can see an exercise's numeric score only when grades are released
and that exercise's feedback is not `none`. The assignment total requires
release alone. A hidden exercise score may therefore be inferred from the
total by subtraction.

Feedback is a display setting, not protection against inspecting browser data
or running a local checker. See
[Recording and feedback](./carnap-markdown-v1.md#recording-and-feedback).

Releasing grades while submissions remain open also changes the defaults for
future submissions. The instructor page warns about this for a graded
assignment. It does not warn for practice, where releasing to students still
working is usually the intent.

## Submitted-work visibility

A graded assignment also says when a student may read back their own work
after an attempt: each exercise's prompt, their answer, and any instructor
comment, on the results page and in the attempt's submission JSON. Scores are
not part of it; they follow grade release. The setting exists so an instructor
can release scores while keeping worked answers from passing between sections
that sit the same exam at different times.

- **With the grades** (`with_grades`): visible once grades are released,
  following `gradesVisibleAt` wherever the release control moves it. The
  default for new assignments.
- **Immediately** (`immediate`): always visible. Assignments created before
  the setting existed were migrated to this, which is what they already did.
- **Never** (`never`): not visible.
- **Scheduled** (`scheduled`): visible from `workVisibleAt`.

`workVisibility` and `workVisibleAt` are stored on the assignment. Unlike
grade visibility, the setting stays editable after publication, because it
changes no score and sends nothing to the LMS. API commands that omit
`workVisibility` keep the current value. An attempt still in progress always
shows its own work, since the lesson is open and restores it. Practice
assignments and readings ignore the setting.

## Policy and route boundaries

Routes parse requests and call application services. They must not duplicate
availability or assessment checks from `application/policies.ts`.

The canonical implementation still uses `/assignments` routes:

```text
GET  /courses/:courseId/assignments
GET  /courses/:courseId/assignments/:assignmentId
POST /courses/:courseId/assignments/:assignmentId/attempts
```

Submissions are JSON POSTs to the following suffix under an assignment:

```text
/attempts/:attemptId/submissions
```

`/courses/:courseId/items` supports listing and creation, and
`/courses/:courseId/items/:assignmentId` supports viewing. These are partial
aliases over the same model, not a complete replacement route hierarchy.

A read request has mode-specific effects: it creates no assessment records
for a reading, ensures an attempt for practice, and does not begin a graded
attempt. Do not assume that every item GET is free of database writes.

## Course staff

A course has two staff roles, and `courseStaffTier` in `domain/courses.ts`
is the one place that says what each may do:

- **Instructor** manages the course: roster, enrollment links, assignments
  and their settings, grade release, LTI plumbing. A course can have several;
  its creator is marked by `createdById`, not by a distinct role.
- **Teaching assistant** (`teacher_assistant`) grades and authors. The review
  queue, manual grading, the assignment gradebooks and their CSV exports, and
  the attempt list and reset are open to every staff member
  (`requireCourseStaff`); TAs also get the content library, so they can write
  lessons and share them for an instructor to adopt. Nothing that changes
  what the course *is* — its roster, its assignments — is theirs.

LTI launches map Instructor and Administrator to instructor and
TeachingAssistant and ContentDeveloper to teaching assistant; a later launch
never rewrites a role set inside Carnap, so an instructor can promote a
member from the members table.

The course URL renders a different page per role: the instructor console,
the TA grading page (published assignments with their review and gradebook
links, no roster or settings), or the student page. Every staff member has a
**Staff | Student** switch under the navbar; `?view=student` renders exactly
what a student sees, with nothing added, and the same switch pairs each
staff-side assignment page with its student side. Staff can work through
assignments themselves, but their submissions are excluded from gradebooks
and from the review queue.

## Gradebooks and LTI

The course gradebook includes only graded assignments. Practice has its own
assignment gradebook and CSV export; a reading's gradebook is rejected rather
than rendered as an empty table.

The course gradebook's first row charts the class's scores on each assignment
and in total, with the students who submitted nothing as a separate grey bar.
Pressing a bar lists only the students it counts. The bars are drawn from the
same values the columns sort by (`web/score-shapes.tsx`).

Displayed scores are calculated from current evidence when read. The
`assignment_scores` table tracks score changes for passback; it is not the
source of numbers displayed by gradebooks.

LTI resource links and Deep Linking may refer to non-graded items. AGS line
items and grade passback are graded-only. Keep this check in the LTI adapter
as well as in score-delivery code.

## Calendar feed

Each user can make one private calendar feed from their profile:
`/calendar.ics?token=…`, an iCalendar document a calendar app subscribes to.
It holds every dated item, of any mode, in the active courses the user is an
active member of, with the dates as applied to them (accommodations and
overrides included), exactly as their course page lists them: published and
listed only. Each due date is a zero-length event.

The token is the only credential, since a calendar app sends no session.
Only its hash is stored (`calendar_feeds`), so the profile shows the link
once, when made. Making a new link replaces the old one, and turning the
feed off deletes it; either way the old address answers 404, as does an
unknown token or a disabled account. The token travels in the query, which
the error log leaves out. The feed is written in the owner's stored
language, falling back to the request's.

## Proposed course organization

Sections are not implemented. The proposed model is a one-level outline:

```text
Course
  Week 1
    Syllabus
    Reading: Arguments
    Practice: Validity
  Week 2
    Reading: Truth tables
    Homework 1
```

The intended design is:

- A course owns zero or more sections.
- Each section has a title, optional description, and display order.
- Each item belongs to one section or an unsectioned group.
- Items have an order within that group.
- Reordering updates sibling positions using dense integers.
- Course cloning preserves sections and item order.
- Availability remains an item-level policy; sections have no assessment or
  LTI settings of their own.

Implement creation, ordering, item placement, and cloning together. A previous
schema-only section stub was removed because it had no usable workflow.

A future schema may rename `assignments` to `course_items` and separate
mode-specific assessment settings. Those are design options, not tables or
interfaces callers can use today. Avoid adding nullable fields whose values
implicitly choose an assessment mode.

Reading completion, section availability, nested modules, and additional
practice analytics are separate future features.

## Tests and source references

When changing this model, cover:

- Reading views create no attempts; reading submissions are rejected.
- Practice views reuse an untimed attempt.
- Practice manual grades affect its own score, but no course total or LMS.
- Graded attempt, timing, release, and submission behavior remains intact.
- Availability applies to every mode, and unlisted items stay out of lists.
- Non-graded items cannot produce grade passback.
- New publication modes do not reinterpret existing student work.

Start with `src/worker/domain/assignments.ts` and the application services
`assignments.ts`, `attempts.ts`, `submissions.ts`, and `gradebook.ts`.
Integration coverage includes `tests/assignments.test.ts`,
`tests/submissions.test.ts`, and the gradebook and LTI suites.
