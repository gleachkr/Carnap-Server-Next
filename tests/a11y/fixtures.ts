import { compileCarnapMarkdown } from "../../src/worker/application/content/compiler";
import { createDefaultExerciseRegistry } from "../../src/worker/application/content/registry";
import type { AppStores } from "../../src/worker/application/stores";
import type { Env } from "../../src/worker/env";
import type { Fetcher } from "../../src/worker/infrastructure/fetch";
import { appRequest, createTestApp } from "../helpers/app";
import { BLOCKS_SPEC_SOURCE } from "../helpers/blocks-language";
import {
  authHeaders,
  jsonRequest,
  type LoginResult,
  login,
} from "../helpers/http";
import {
  createLtiTestApp,
  fakeTokenEndpoint,
  INSTRUCTOR_ROLE,
  performLaunch,
  registerTestPlatform,
  TEST_ISSUER,
  testToolKeyPair,
} from "../helpers/lti";
import { createTestStorage } from "../helpers/storage";

/**
 * Fixtures for the Tier 1 accessibility gate and the i18n pseudolocale gate:
 * render one representative sample of every distinct page template (and the
 * standalone exercise content document) to an HTML string via the in-memory app
 * harness — no browser, no server. `axe-runner.ts` audits these strings;
 * `a11y.test.ts` ratchets the result against `baseline.json`, and
 * `tests/i18n-pseudo.test.ts` re-renders the same set under `en-XA` to catch
 * hard-coded English.
 *
 * This is a *curated* set, not a crawl — but the curation is per *template
 * state*, not per route. A page whose one rendered state is covered still hides
 * every other branch from both gates, and the i18n gate can only see a message
 * that some fixture actually renders, so the states worth distinguishing are
 * the ones that swap out whole blocks of copy: draft vs. published, released vs.
 * withheld grades, the empty and the populated table, the error page. Query
 * parameters that only add a flash notice are folded into one "all notices at
 * once" request rather than a fixture each.
 */

export interface Fixture {
  /** Stable id used in the baseline fingerprint — keep these constant. */
  readonly name: string;
  /** The rendered HTML document (a page shell, or a content document). */
  readonly html: string;
}

/**
 * A lesson exercising every exercise kind plus prose, so the assignment page and
 * content document cover every server-rendered exercise template. The theory
 * block precedes the proofs that cite it, and carries `show` so its disclosure
 * panel is audited too — a theory declared without it renders nothing.
 *
 * The two text kinds are here for the same reason as the interactive ones: their
 * templates render a control of their own, and a kind no fixture instantiates is
 * a kind both this gate and the pseudolocale gate cannot see. The short-answer
 * one carries a `title` and the free-response one does not, so the titled and
 * untitled group-label branches are both covered.
 *
 * "Every" is checked against the registry below (`assertEveryKind`), because
 * this lesson once said so while three kinds were missing from it. The model,
 * translation and Fitch exercises are set over the shipped forallx system —
 * the first two by default, the Fitch one by name — rather than the local
 * `prop` block, which declares no quantifiers for them to read.
 */
// The world exercises write their object lines shape first ("triangle small"):
// "small triangle" is also a message id, and this source is shown on the revision
// pages the pseudolocale test reads.
const LESSON_SOURCE = `# Accessibility fixture lesson

A short prose paragraph so the page has flowing content too.

::::multiple-choice{#mc points="1"}
Choose yes.

- [x] yes | Yes
- [ ] no | No
::::

::::short-answer{#sa title="Name the rule" answer="modus ponens" points="1"}
Name the rule used in this inference.
::::

::::numerical{#nm answer="1/2" points="1"}
How likely is a fair coin to land heads?
::::

::::free-response{#fr points="1"}
Explain why the argument is valid.
::::

::::truth-table{#tt points="1"}
Is this a tautology?

- P -> P
::::

:::::random{id="rb" title="One of two"}
::::short-answer{id="rb1" answer="modus tollens"}
Name the other rule.
::::

::::short-answer{id="rb2" answer="disjunctive syllogism"}
Name the third rule.
::::
:::::

## Proofs

Under a section heading, so the exercises below rank one deeper.

:::aufbau-mm0{name="prop" show}
provable sort wff;
sort ctx;
term top: wff;
--| @syntax role context-join
term join (g h: ctx): ctx;
infixl join: $,$ prec 5;
term hyp (a: wff): ctx;
coercion hyp: wff > ctx;
--| @syntax role turnstile
term nd (g: ctx) (a: wff): wff;
infixl nd: $⊢$ prec 0;
--| @syntax role assumption
axiom ax (g: ctx) (a: wff): $ g , a ⊢ a $;
axiom top_i: $ top $;
:::

:::aufbau-proof{system="prop" id="pf" points="1"}
Prove top.

theorem thm_top: $ top $
----
l1: $ top $ by top_i []
:::

:::aufbau-proof-tree{system="prop" id="tr" points="1"}
Build a proof of top.

theorem thm_tree: $ top $
:::

:::aufbau-proof-prawitz{system="prop" id="pz" points="1"}
Build a Prawitz tree for top.

theorem thm_prawitz: $ top ⊢ top $
:::

:::aufbau-proof-fitch{system="forallx-calgary" id="fi" points="1"}
Prove P from P.

theorem fitch_id: $ P ⊢ P $
----
P :AS
:::

:::aufbau-proof-montague{system="carnap-book-prop" id="mo" points="1"}
Prove P from P.

theorem montague_id: $ P ⊢ P $
----
Show: P
    P :PR
:DD 2
:::

:::aufbau-proof-lemmon{system="lemmon" id="le" points="1"}
Prove P from P.

theorem lemmon_id: $ P ⊢ P $
----
1 P :A
:::

::::model{#md points="1"}
Build a model in which this is true.

- ExF(x)
::::

::::model{#mp playground points="1"}
Write a sentence, then build a model that makes it true.
::::

::::translation{#tl points="1"}
Symbolize *it rains and it pours* with \`P\` for rain and \`Q\` for pour.

- P /\\ Q
::::

:::aufbau-mm0{name="blocks"}
${BLOCKS_SPEC_SOURCE}:::

::::world{#wd system="blocks" budget="1" points="1"}
Make the sentence true.

- ∃x(Square(x) ∧ LeftOf(x, a))
- false: ∃x Large(x)

| law : ∀x∀y(SameRow(x,y) → x = y)
| pinned block : triangle small at 3,1 named a
| block : pentagon medium at 5,4
::::

::::world{#wv system="blocks" variant="evaluate" points="1"}
Say whether the sentence holds.

- Triangle(a)

| block : triangle small at 3,1 named a
::::

::::world{#wg system="blocks" variant="game" points="1"}
Defend a claim about the sentence.

- ∃x Triangle(x)

| block : triangle small at 3,1 named a
::::

::::world{#wx system="blocks" variant="distinguish" points="1"}
Tell the worlds apart.

| A block : square small at 2,2
| B block : square large at 2,2
::::

::::truth-tree{#tv points="1"}
Decide the argument from P ∨ Q and ¬P to Q with a tree.

- P ∨ Q
- ¬P
- ¬Q
::::

::::truth-tree{#tf points="1"}
Decide whether these sentences are consistent.

- ∃xFx
- ∀x¬Fx
::::

::::syntax-tree{#sx points="1"}
Find each sentence's main connective.

- P /\\ (R -> ~Q)
::::

::::syntax-tree{#sy system="forallx-calgary" depth="terms" scoring="partial" points="1"}
- ∀x(F(x) → ∃y G(y))
::::`;

/**
 * The lesson instantiates every registered kind, or this throws before a
 * fixture is collected: a kind missing here is a kind neither gate can see.
 */
async function assertEveryKind(): Promise<void> {
  const compiled = await compileCarnapMarkdown(LESSON_SOURCE);

  if (!compiled.ok) {
    throw new Error(
      `the fixture lesson does not compile: ${compiled.diagnostics.map((one) => one.code).join(", ")}`,
    );
  }

  const kinds = new Set(compiled.artifact.manifest.map((item) => item.kind));
  const missing = createDefaultExerciseRegistry()
    .types()
    .filter((type) => !kinds.has(type.kind))
    .map((type) => type.kind);

  if (missing.length > 0) {
    throw new Error(
      `the fixture lesson has no exercise of kind ${missing.join(", ")}`,
    );
  }
}

/**
 * A lesson that fails to compile, several ways at once. The revision editor's
 * diagnostic list is the only place a compiler message is ever shown to anyone,
 * so without a fixture that provokes one the entire diagnostic catalogue is
 * invisible to both gates. One source with many faults beats one fixture per
 * fault: the compiler reports them all together.
 */
const BROKEN_LESSON_SOURCE = `# Broken fixture lesson

<div>Raw HTML is rejected by this dialect.</div>

::::multiple-choice{#mc points="-1"}
Only one option, and negative points.

- [x] yes | Yes
::::

::::truth-table{#tt variant="nonsense"}
No formulas at all.
::::

:::aufbau-mm0{name="prop"}
:::

:::aufbau-mm0{name="prop"}
provable sort wff;
:::`;

/**
 * A lesson whose theories have changed since it was saved, and a draft
 * assignment on it; see the call site.
 */
async function outdatedLessonFixture(
  env: Env,
  instructor: LoginResult,
  courseId: string,
): Promise<{ readonly assignmentId: string; readonly itemId: string }> {
  const post = async (path: string, body: unknown) => {
    const response = await appRequest(
      createTestApp(),
      path,
      jsonRequest(body, instructor),
      env,
    );

    if (response.status !== 201) {
      throw new Error(`${path}: ${response.status} ${await response.text()}`);
    }

    return (await response.json()) as Record<string, { id: string }>;
  };
  const theory = `delimiter $ ( ) $;
provable sort wff;
term im (a b: wff): wff;
infixr im: $->$ prec 25;
axiom ax_k (a b: wff): $ a -> b -> a $;
`;
  const theoryId = (
    await post("/content", { sourceFormat: "mm0", title: "Implication" })
  ).item?.id;
  const v1 = (
    await post(`/content/${theoryId}/revisions`, { sourceText: theory })
  ).revision?.id;
  const itemId = (await post("/content", { title: "Outdated lesson" })).item
    ?.id;
  const revisionId = (
    await post(`/content/${itemId}/revisions`, {
      sourceText: `:::aufbau-mm0{name="hosted" src="/content/revisions/${v1}/theory.mm0"}
:::

::::aufbau-proof{system="hosted" id="k"}
Prove it.

theorem thm_k (a b: wff): $ a -> b -> a $
----
l1: $ a -> b -> a $ by ax_k []
::::

::::model{id="m" system="forallx-calgary"}
Make it true.

- ExF(x)
::::`,
    })
  ).revision?.id;

  await post(`/content/${theoryId}/revisions`, {
    sourceText: `${theory}axiom ax_i (a: wff): $ a -> a $;\n`,
  });

  const db = env.DB;

  if (db === undefined || itemId === undefined || revisionId === undefined) {
    throw new Error("outdatedLessonFixture needs a D1 binding and a lesson.");
  }

  const row = await db
    .prepare("SELECT system_origins_json FROM content_revisions WHERE id = ?")
    .bind(revisionId)
    .first<{ system_origins_json: string }>();
  const origins = JSON.parse(row?.system_origins_json ?? "{}") as Record<
    string,
    { hash: string; src: string }
  >;
  const calgary = origins["forallx-calgary"];

  if (calgary !== undefined) {
    calgary.hash = "sha256:older";
  }

  await db
    .prepare(
      "UPDATE content_revisions SET system_origins_json = ? WHERE id = ?",
    )
    .bind(JSON.stringify(origins), revisionId)
    .run();

  const assignmentId = (
    await post(`/courses/${courseId}/assignments`, {
      contentRevisionId: revisionId,
      title: "Homework on an older theory",
    })
  ).assignment?.id;

  if (assignmentId === undefined) {
    throw new Error("outdatedLessonFixture made no assignment.");
  }

  return { assignmentId, itemId };
}

async function grantCapability(
  env: Env,
  userId: string,
  capability: "course_creator" | "site_admin",
): Promise<void> {
  const now = new Date().toISOString();
  const db = env.DB;

  if (db === undefined) {
    throw new Error("grantCapability needs a D1 binding.");
  }

  await db
    .prepare(
      `INSERT INTO platform_capability_grants
       (id, user_id, capability, granted_by_id, granted_at, revoked_at)
     VALUES (?, ?, ?, NULL, ?, NULL)`,
    )
    .bind(`a11y_${capability}_${userId}`, userId, capability, now)
    .run();
}

export interface CollectFixturesOptions {
  /**
   * Extra request headers applied to every fixture GET. The i18n pseudolocale
   * check uses this to render the whole set under `Accept-Language: en-XA`.
   */
  readonly headers?: Readonly<Record<string, string>>;
}

/** GET `path` as `login`, asserting the status; returns the body. */
async function page(
  env: Env,
  path: string,
  login?: LoginResult,
  extraHeaders: Readonly<Record<string, string>> = {},
  expectedStatus = 200,
): Promise<string> {
  const response = await appRequest(
    createTestApp(),
    path,
    {
      headers: {
        Accept: "text/html",
        ...(login === undefined ? {} : { Cookie: login.cookieHeader }),
        ...extraHeaders,
      },
    },
    env,
  );
  const body = await response.text();
  if (response.status !== expectedStatus) {
    throw new Error(
      `fixture GET ${path} → ${response.status}\n${body.slice(0, 400)}`,
    );
  }
  return body;
}

/**
 * POST `fields` to `path` as a browser form would. Error pages are only ever
 * reached this way — a rejected form re-renders in place rather than
 * redirecting — so the fixtures for them have to submit, not fetch.
 */
async function formPost(
  env: Env,
  path: string,
  fields: Readonly<Record<string, string>>,
  login?: LoginResult,
  extraHeaders: Readonly<Record<string, string>> = {},
): Promise<Response> {
  return appRequest(
    createTestApp(),
    path,
    {
      body: new URLSearchParams(fields).toString(),
      headers: {
        Accept: "text/html",
        "Content-Type": "application/x-www-form-urlencoded",
        ...(login === undefined
          ? {}
          : {
              Cookie: login.cookieHeader,
              "X-CSRF-Token": login.csrfToken,
            }),
        ...extraHeaders,
      },
      method: "POST",
    },
    env,
  );
}

/**
 * The pages an address change leads through, on an account of their own so
 * that moving its address disturbs no other fixture: the profile once a link
 * is out (with the local link a mail-less instance shows), the confirmation,
 * the undo — reached as the old address's holder reaches it by signing in —
 * and a link that no longer works.
 */
async function emailChangeFixtures(
  env: Env,
  headers: Readonly<Record<string, string>>,
  fixtures: Fixture[],
): Promise<void> {
  const mover = await login(env, "a11y-mover@example.test");
  const requested = await formPost(
    env,
    "/profile/email",
    { email: "a11y-moved@example.test" },
    mover,
    headers,
  );
  const sentHtml = await requested.text();
  const token = /\/profile\/email\/confirm\?token=([^"&]+)/.exec(
    sentHtml,
  )?.[1];

  if (requested.status !== 200 || token === undefined) {
    throw new Error(`fixture email change → ${requested.status}`);
  }

  fixtures.push({ html: sentHtml, name: "profile-email-sent" });
  fixtures.push({
    html: await page(
      env,
      `/profile/email/confirm?token=${token}`,
      undefined,
      headers,
    ),
    name: "email-change-confirm",
  });
  fixtures.push({
    html: await page(
      env,
      "/profile/email/confirm?token=spent",
      undefined,
      headers,
      400,
    ),
    name: "email-link-failure",
  });
  await formPost(
    env,
    "/profile/email/confirm",
    { token },
    undefined,
    headers,
  );

  // Signing in with the address the account left leads to the undo.
  const start = await appRequest(
    createTestApp(),
    "/auth/login/start",
    jsonRequest({ email: "a11y-mover@example.test" }),
    env,
  );
  const { login: challenge } = (await start.json()) as {
    readonly login: { readonly loginToken: string };
  };
  // The link's own page first: it only asks, and the button signs in.
  fixtures.push({
    html: await page(
      env,
      `/login/confirm?token=${challenge.loginToken}`,
      undefined,
      headers,
    ),
    name: "login-confirm",
  });
  const confirmed = await formPost(
    env,
    "/login/confirm",
    { token: challenge.loginToken },
    undefined,
    headers,
  );
  const undoPath = confirmed.headers.get("Location");

  if (undoPath === null || !undoPath.startsWith("/profile/email/undo")) {
    throw new Error(`fixture email undo → ${confirmed.status}`);
  }

  fixtures.push({
    html: await page(env, undoPath, undefined, headers),
    name: "email-undo",
  });
}

/** `?a=1&b=1&…` for every flash-notice parameter a page understands. */
/**
 * An instance's own About text, in the shapes an Impressum takes: a heading, a
 * list, a link. Not catalog text, so the pseudolocale run leaves it alone.
 */
const ABOUT_FIXTURE_SOURCE = [
  "## Impressum",
  "",
  "- Logiklabor, Universitätsstraße 7",
  "- [logiklabor.example](https://logiklabor.example)",
].join("\n");

/** A course description with the parts one has: a heading, a list, a link. */
const COURSE_DESCRIPTION_FIXTURE_SOURCE = [
  "## Office hours",
  "",
  "- Tuesdays, 2–4 pm, room 214",
  "- [Syllabus](https://logiklabor.example/syllabus)",
].join("\n");

function noticeQuery(...params: readonly string[]): string {
  return `?${params.map((param) => `${param}=1`).join("&")}`;
}

const DEEP_LINK_SETTINGS_CLAIM =
  "https://purl.imsglobal.org/spec/lti-dl/claim/deep_linking_settings";

/** Cookies from an LTI launch, reusable as a `LoginResult`. */
function launchLogin(result: {
  readonly cookieHeader: string | null;
  readonly csrfToken: string | null;
}): LoginResult {
  return {
    actorId: "",
    cookieHeader: result.cookieHeader ?? "",
    csrfToken: result.csrfToken ?? "",
  };
}

/** The single-use selection token the Deep Linking picker carries. */
function selectionToken(html: string): string {
  const match = html.match(/name="token" type="hidden" value="(ldl_[^"]+)"/);

  if (match?.[1] === undefined) {
    throw new Error("The Deep Linking picker carried no selection token.");
  }

  return match[1];
}

/**
 * Seed one course (all exercise kinds), publish it, enrol a student, open an
 * attempt, and render every representative template. Returns the fixtures.
 */
export async function collectFixtures(
  options: CollectFixturesOptions = {},
): Promise<Fixture[]> {
  const headers = options.headers ?? {};
  const storage = await createTestStorage();
  // The bootstrap token is set so the bootstrap fixture renders its form,
  // not the "not configured" paragraph.
  const env: Env = {
    ADMIN_BOOTSTRAP_TOKEN: "a11y-bootstrap-token",
    CARNAP_ENV: "local",
    DB: storage.db,
  };
  await assertEveryKind();
  const instructor = await login(env, "a11y-instructor@example.test");
  const student = await login(env, "a11y-student@example.test");
  const newcomer = await login(env, "a11y-newcomer@example.test");
  const assistant = await login(env, "a11y-assistant@example.test");
  await grantCapability(env, instructor.actorId, "course_creator");
  await grantCapability(env, instructor.actorId, "site_admin");

  // Course.
  const courseResponse = await appRequest(
    createTestApp(),
    "/courses",
    jsonRequest({ title: "Intro Logic" }, instructor),
    env,
  );
  const courseId = (
    (await courseResponse.json()) as { course: { id: string } }
  ).course.id;

  // A teaching assistant: the course page has a third shape for one (the
  // grading table, no console), and the staff pages carry the view switch.
  await appRequest(
    createTestApp(),
    `/courses/${courseId}/staff`,
    jsonRequest(
      { role: "teacher_assistant", userId: assistant.actorId },
      instructor,
    ),
    env,
  );

  // Content item + revision (every exercise kind).
  const itemResponse = await appRequest(
    createTestApp(),
    "/content",
    jsonRequest({ title: "Accessibility lesson" }, instructor),
    env,
  );
  const itemId = ((await itemResponse.json()) as { item: { id: string } })
    .item.id;
  const revisionResponse = await appRequest(
    createTestApp(),
    `/content/${itemId}/revisions`,
    jsonRequest({ sourceText: LESSON_SOURCE }, instructor),
    env,
  );
  const revisionId = (
    (await revisionResponse.json()) as { revision: { id: string } }
  ).revision.id;
  if (revisionResponse.status !== 201) {
    throw new Error(
      `lesson revision failed: ${revisionResponse.status}\n` +
        JSON.stringify(await revisionResponse.json()),
    );
  }

  // Assignment (draft → publish).
  const draftResponse = await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments`,
    jsonRequest(
      {
        contentRevisionId: revisionId,
        description: "Submission practice.",
        // Timed, so the open attempt's line carries the countdown.
        timeLimitMinutes: 60,
        title: "Homework",
      },
      instructor,
    ),
    env,
  );
  const assignmentId = (
    (await draftResponse.json()) as { assignment: { id: string } }
  ).assignment.id;
  await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments/${assignmentId}/publish`,
    { headers: authHeaders(instructor), method: "POST" },
    env,
  );

  // Enrolment link → student joins; keep the link for the newcomer view.
  const linkResponse = await appRequest(
    createTestApp(),
    `/courses/${courseId}/enrollment-links`,
    jsonRequest({}, instructor),
    env,
  );
  const enrollmentPath = (
    (await linkResponse.json()) as {
      enrollmentLink: { enrollmentPath: string };
    }
  ).enrollmentLink.enrollmentPath;
  await appRequest(
    createTestApp(),
    enrollmentPath,
    { headers: authHeaders(student), method: "POST" },
    env,
  );

  // A second assignment kept in draft: the instructor detail page and the
  // edit form both say something completely different before publication.
  const secondDraftResponse = await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments`,
    jsonRequest(
      {
        contentRevisionId: revisionId,
        description: "Not published yet.",
        title: "Homework draft",
      },
      instructor,
    ),
    env,
  );
  const draftAssignmentId = (
    (await secondDraftResponse.json()) as { assignment: { id: string } }
  ).assignment.id;

  // A lesson built on theories that have since changed: a hosted theory with
  // a newer revision, and a built-in whose recorded hash is made stale by
  // hand, since a test cannot change a file the site ships. Its own item and
  // draft, so the library mark and both pages' notices are rendered without
  // touching the main lesson's pages.
  const outdated = await outdatedLessonFixture(env, instructor, courseId);

  // A third, published-but-unattempted assignment, so the student page can be
  // captured in its "Before you start" briefing state as well as its
  // answering state — the two share no copy at all.
  const briefingResponse = await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments`,
    jsonRequest(
      {
        contentRevisionId: revisionId,
        description: "Read chapter 2 first.",
        // A due date, so the late policy set below has one to count from.
        dueAt: "2999-01-01T00:00:00.000Z",
        maxAttempts: 2,
        timeLimitMinutes: 30,
        title: "Homework briefing",
      },
      instructor,
    ),
    env,
  );
  const briefingAssignmentId = (
    (await briefingResponse.json()) as { assignment: { id: string } }
  ).assignment.id;
  await appRequest(
    createTestApp(),
    `/courses/${courseId}/assignments/${briefingAssignmentId}/publish`,
    { headers: authHeaders(instructor), method: "POST" },
    env,
  );
  // The longest of the briefing's late-policy sentences: per day, capped,
  // with a grace period.
  await appRequest(
    createTestApp(),
    `/courses/${courseId}/instructor/assignments/${briefingAssignmentId}/late-policy`,
    jsonRequest(
      {
        graceMinutes: 15,
        kind: "percent_per_day",
        maxPercentPenalty: 50,
        percentPenalty: 10,
      },
      instructor,
    ),
    env,
  );

  // One published assignment not yet open and one already closed: the
  // student's course list badges only these exceptions, beside the title.
  // And one still open long past its due date with nothing in, the status
  // the list colours red.
  for (const window of [
    { availableFrom: "2999-01-01T00:00:00.000Z", title: "Homework upcoming" },
    { availableUntil: "2000-01-01T00:00:00.000Z", title: "Homework closed" },
    { dueAt: "2000-01-01T00:00:00.000Z", title: "Homework missed" },
  ]) {
    const response = await appRequest(
      createTestApp(),
      `/courses/${courseId}/assignments`,
      jsonRequest({ contentRevisionId: revisionId, ...window }, instructor),
      env,
    );
    const { assignment } = (await response.json()) as {
      assignment: { id: string };
    };
    await appRequest(
      createTestApp(),
      `/courses/${courseId}/assignments/${assignment.id}/publish`,
      { headers: authHeaders(instructor), method: "POST" },
      env,
    );
  }

  const instructorBase = `/courses/${courseId}/instructor/assignments/${assignmentId}`;
  /** Answers the exercise, as the student, in an attempt they have open. */
  const answerIn = async (attemptId: string): Promise<void> => {
    await appRequest(
      createTestApp(),
      `/courses/${courseId}/assignments/${assignmentId}` +
        `/attempts/${attemptId}/submissions`,
      jsonRequest(
        {
          answer: {
            data: { selectedOptionIds: ["yes"] },
            kind: "multiple-choice-answer@1",
            schemaVersion: 1,
          },
          exerciseId: "mc",
        },
        student,
      ),
      env,
    );
  };
  /** Opens an attempt as the student and answers one exercise in it. */
  const attemptAndAnswer = async (): Promise<string> => {
    const attemptResponse = await appRequest(
      createTestApp(),
      `/courses/${courseId}/assignments/${assignmentId}/attempts`,
      { headers: authHeaders(student), method: "POST" },
      env,
    );
    const attemptId = (
      (await attemptResponse.json()) as { attempt: { id: string } }
    ).attempt.id;

    await answerIn(attemptId);

    return attemptId;
  };

  // The student works a first attempt, which the instructor resets, so the
  // attempt ledger has a reset row (with who reset it) and the results page
  // its note. The second attempt leaves the assignment page in its answering
  // state, and gives the review templates (instructor queue, student
  // results) a submission to render rather than an empty state. It is
  // answered twice, so the queue has a try that does not count beside the
  // one that does.
  const resetAttemptId = await attemptAndAnswer();
  await formPost(
    env,
    `${instructorBase}/attempts/${resetAttemptId}/reset`,
    {},
    instructor,
  );
  await answerIn(await attemptAndAnswer());

  // Grading policy the instructor page renders as a filled-in form, and a
  // per-student override so the roster table has a row with values in it.
  await formPost(
    env,
    `${instructorBase}/late-policy`,
    { graceMinutes: "15", kind: "percent", percentPenalty: "10" },
    instructor,
  );
  await formPost(
    env,
    `${instructorBase}/overrides`,
    { maxAttempts: "3", userId: student.actorId },
    instructor,
  );
  // Two excused exercises for the corrections ledger: one reinstated, so it
  // has a reinstatement row, and one still in force, so it has its Reinstate
  // button and the dialog that confirms it.
  const excuse = async (exerciseId: string): Promise<string> => {
    const response = await appRequest(
      createTestApp(),
      `${instructorBase}/excuses`,
      jsonRequest({ exerciseId, reason: "Ambiguous wording" }, instructor),
      env,
    );

    return ((await response.json()) as { exerciseExcuse: { id: string } })
      .exerciseExcuse.id;
  };
  const reinstatedExcuseId = await excuse("sa");

  await formPost(
    env,
    `${instructorBase}/excuses/${reinstatedExcuseId}/reinstate`,
    {},
    instructor,
  );
  await excuse("fr");
  // And a course accommodation, so the member's dialog carries its second
  // form, the one that clears it.
  await formPost(
    env,
    `/courses/${courseId}/accommodations`,
    { dueAtExtensionMinutes: "60", userId: student.actorId },
    instructor,
  );
  // Released grades: the student results page has two mutually exclusive
  // shapes, and the withheld one is captured before this runs. The work shows
  // with the grades by default, so that shape withholds both, with both
  // notices.
  const withheldResults = await page(
    env,
    `/courses/${courseId}/assignments/${assignmentId}/results`,
    student,
    headers,
  );
  await formPost(
    env,
    `${instructorBase}/grade-visibility`,
    { intent: "release" },
    instructor,
  );

  const assignmentPath = `/courses/${courseId}/assignments/${assignmentId}`;
  const fixtures: Fixture[] = [];
  /** GET `path` and record it under `name`. */
  const add = async (
    name: string,
    path: string,
    as?: LoginResult,
    expectedStatus = 200,
  ): Promise<void> => {
    fixtures.push({
      html: await page(env, path, as, headers, expectedStatus),
      name,
    });
  };
  /**
   * POST `fields` and record whatever it renders under `name`. The shared
   * `headers` go on every submission too: a page rendered in response to a
   * POST resolves its locale from that request, so omitting them here would
   * put an English page in the pseudolocale set and report the whole layout
   * as a leak.
   */
  const addPost = async (
    name: string,
    path: string,
    fields: Readonly<Record<string, string>>,
    as?: LoginResult,
    expectedStatus = 200,
  ): Promise<void> => {
    const response = await formPost(env, path, fields, as, headers);
    const html = await response.text();

    if (response.status !== expectedStatus) {
      throw new Error(
        `fixture POST ${path} → ${response.status}\n${html.slice(0, 400)}`,
      );
    }

    fixtures.push({ html, name });
  };

  await add("login", "/login");
  await add("donate", "/donate");
  // Before the instance has text of its own: the built-in part alone.
  await add("about-default", "/about");
  await add("courses-index", "/courses", instructor);
  // The list's own notices: its rows edit and archive, its drawer unarchives.
  await add(
    "courses-index-notices",
    `/courses${noticeQuery("courseUpdated", "archived", "unarchived")}`,
    instructor,
  );
  await add("course-detail-instructor", `/courses/${courseId}`, instructor);
  await add("course-detail-student", `/courses/${courseId}`, student);
  await add("course-detail-assistant", `/courses/${courseId}`, assistant);
  // The course description: refused (its text back, with diagnostics),
  // saved, and then read at the top of the student's page.
  await add(
    "course-description",
    `/courses/${courseId}/description`,
    instructor,
  );
  await addPost(
    "course-description-refused",
    `/courses/${courseId}/description`,
    { source: "Office hours\n\n:::style\np { color: red; }\n:::" },
    instructor,
  );
  const descriptionSaved = await formPost(
    env,
    `/courses/${courseId}/description`,
    { source: COURSE_DESCRIPTION_FIXTURE_SOURCE },
    instructor,
    headers,
  );

  if (descriptionSaved.status !== 303) {
    throw new Error(`fixture description save → ${descriptionSaved.status}`);
  }
  await add(
    "course-description-saved",
    `/courses/${courseId}/description${noticeQuery("saved")}`,
    instructor,
  );
  await add(
    "course-detail-instructor-described",
    `/courses/${courseId}`,
    instructor,
  );
  await add(
    "course-detail-student-described",
    `/courses/${courseId}`,
    student,
  );
  // The staff side's other half: what the Staff | Student switch shows an
  // instructor who presses it — the student page, with the switch kept.
  await add(
    "course-detail-student-view",
    `/courses/${courseId}?view=student`,
    instructor,
  );
  // Every course-detail flash notice at once: they are query-parameter
  // driven and mutually independent, so one request renders them all.
  await add(
    "course-detail-notices",
    `/courses/${courseId}${noticeQuery(
      "created",
      "cloned",
      "enrolled",
      "accommodationSaved",
      "accommodationCleared",
      "revoked",
      "membershipUpdated",
      "staffAdded",
      "assignmentDeleted",
      "ltiLinked",
      "ltiUnlinked",
      "gradeSyncRetried",
    )}`,
    instructor,
  );
  await add("enrollment", enrollmentPath, newcomer);
  // A second course, archived and never used: it puts the archived section on
  // the course list, the archived banner on the detail page, and the empty
  // states (no assignments, no enrollment links, no roster) beside it.
  const emptyCourseId = (
    (await (
      await appRequest(
        createTestApp(),
        "/courses",
        jsonRequest({ title: "Empty course" }, instructor),
        env,
      )
    ).json()) as { course: { id: string } }
  ).course.id;

  await add("course-detail-empty", `/courses/${emptyCourseId}`, instructor);
  await appRequest(
    createTestApp(),
    `/courses/${emptyCourseId}/archive`,
    { headers: authHeaders(instructor), method: "POST" },
    env,
  );
  await add(
    "course-detail-archived",
    `/courses/${emptyCourseId}`,
    instructor,
  );
  await add("courses-index-archived", "/courses", instructor);
  // Someone with neither a course nor permission to make one: the list page
  // says something entirely different to them.
  await add("courses-index-newcomer", "/courses", newcomer);

  await add("content-library", "/content", instructor);
  await add(
    "content-item",
    `/content/${itemId}${noticeQuery(
      "created",
      "revisionCreated",
      "sharingUpdated",
      "detailsUpdated",
    )}`,
    instructor,
  );
  // An item with an upload nothing uses yet, so its row draws the delete
  // control and its confirmation; and the same delete refused, for an item's
  // only revision, which comes back as the item page with the reason on it.
  const deletableItem = await appRequest(
    createTestApp(),
    "/content",
    jsonRequest({ title: "Week two" }, instructor),
    env,
  );
  const deletableItemId = (
    (await deletableItem.json()) as { item: { id: string } }
  ).item.id;
  const deletableRevisions: string[] = [];

  for (const sourceText of ["# Week two", "# Somebody else's notes"]) {
    const saved = await appRequest(
      createTestApp(),
      `/content/${deletableItemId}/revisions`,
      jsonRequest({ sourceText }, instructor),
      env,
    );

    deletableRevisions.push(
      ((await saved.json()) as { revision: { id: string } }).revision.id,
    );
  }

  await add(
    "content-item-deletable",
    `/content/${deletableItemId}${noticeQuery("revisionDeleted")}`,
    instructor,
  );
  await addPost(
    "content-item-delete-refused",
    `/content/revisions/${revisionId}/delete`,
    {},
    instructor,
    400,
  );
  await add(
    "content-revision",
    `/content/revisions/${revisionId}`,
    instructor,
  );
  // The library's own reader view of a revision, which is a different
  // template from the one an assignment serves — same lesson, no attempt,
  // no exercise state, its own chrome.
  await add(
    "content-revision-document",
    `/content/revisions/${revisionId}/document`,
    instructor,
  );
  // A theory's own page, in both kinds: a fragment, with the names it leaves
  // to its importer, and a theory importing it and Calgary's language, with
  // its imports folded under their addresses.
  const savedTheory = async (
    title: string,
    sourceFormat: string,
    sourceText: string,
  ): Promise<string> => {
    const created = await appRequest(
      createTestApp(),
      "/content",
      jsonRequest({ sourceFormat, title }, instructor),
      env,
    );
    const id = ((await created.json()) as { item: { id: string } }).item.id;
    const saved = await appRequest(
      createTestApp(),
      `/content/${id}/revisions`,
      jsonRequest({ sourceText }, instructor),
      env,
    );

    return ((await saved.json()) as { revision: { id: string } }).revision.id;
  };
  const fragmentId = await savedTheory(
    "Weakening",
    "mm0-fragment",
    "--| @syntax alias W\naxiom weaken (ga de: ctx) (ph: wff): $ ga ⊢ ph $ > $ ga ; de ⊢ ph $;\n",
  );
  const importingId = await savedTheory(
    "Calgary with weakening",
    "mm0",
    `import "/theories/forallx-calgary.mm0";\nimport "/content/revisions/${fragmentId}/theory.mm0";\n`,
  );
  await add(
    "content-revision-fragment",
    `/content/revisions/${fragmentId}`,
    instructor,
  );
  await add(
    "content-revision-theory-imports",
    `/content/revisions/${importingId}`,
    instructor,
  );
  await add(
    "revision-editor",
    `/content/${itemId}/revisions/new`,
    instructor,
  );
  // The editor's other half: a rejected save re-renders it with the compiler
  // diagnostics listed. Nothing else in the app displays a diagnostic.
  await addPost(
    "revision-editor-diagnostics",
    `/content/${itemId}/revisions/new`,
    { sourceText: BROKEN_LESSON_SOURCE },
    instructor,
    400,
  );
  await add("profile", "/profile", instructor);
  // The calendar section's other two states: the link shown once, as made,
  // and the feed on afterwards.
  await addPost("profile-calendar-made", "/profile/calendar", {}, instructor);
  await add("profile-calendar-on", "/profile", instructor);
  await emailChangeFixtures(env, headers, fixtures);

  await add("assignment-instructor", assignmentPath, instructor);
  await add("assignment-student", assignmentPath, student);
  await add(
    "assignment-student-briefing",
    `/courses/${courseId}/assignments/${briefingAssignmentId}`,
    student,
  );
  // The post-redirect notices, on the briefing assignment rather than the
  // answering one: the page suppresses all three while an attempt is open.
  await add(
    "assignment-student-notices",
    `/courses/${courseId}/assignments/${briefingAssignmentId}` +
      noticeQuery("submitted", "notRecorded", "attemptStarted"),
    student,
  );
  await add("content-document", `${assignmentPath}/content`, student);
  // The same briefing with the chrome taken away: what an LTI launch shows
  // before an attempt is open. Worth auditing on its own because it is the
  // one page with no header or footer landmark around its main.
  await add(
    "assignment-attempt-gate",
    `/courses/${courseId}/assignments/${briefingAssignmentId}/start`,
    student,
  );

  // The instructor half of assignment-detail.tsx: the published record with
  // its policy and correction sheets, the draft record with its publish and
  // delete actions, and the two forms and two review tables around them.
  await add(
    "assignment-instructor-detail",
    `${instructorBase}${noticeQuery(
      "created",
      "published",
      "updated",
      "repointed",
      "excused",
      "reinstated",
      "latePolicy",
      "override",
      "overrideCleared",
      "gradesReleased",
      "gradesHidden",
      "unpublished",
    )}`,
    instructor,
  );
  await add(
    "assignment-instructor-draft",
    `/courses/${courseId}/instructor/assignments/${draftAssignmentId}`,
    instructor,
  );
  await add(
    "assignment-instructor-outdated-theory",
    `/courses/${courseId}/instructor/assignments/${outdated.assignmentId}`,
    instructor,
  );
  await add(
    "content-item-outdated-theory",
    `/content/${outdated.itemId}`,
    instructor,
  );
  await add(
    "assignment-instructor-content",
    `${instructorBase}/content`,
    instructor,
  );
  // A published, graded, never-attempted assignment: grades still to release,
  // no override recorded, and the empty attempt and submission ledgers. None
  // of that copy exists on the assignment students have already worked.
  const briefingBase = `/courses/${courseId}/instructor/assignments/${briefingAssignmentId}`;

  await add("assignment-instructor-unreleased", briefingBase, instructor);
  await add(
    "instructor-submissions-empty",
    `${briefingBase}/submissions`,
    instructor,
  );
  await add(
    "instructor-attempts-empty",
    `${briefingBase}/attempts`,
    instructor,
  );
  await add(
    "assignment-new",
    `/courses/${courseId}/instructor/assignments/new`,
    instructor,
  );
  await add(
    "assignment-edit-draft",
    `/courses/${courseId}/instructor/assignments/${draftAssignmentId}/edit`,
    instructor,
  );
  await add(
    "assignment-edit-published",
    `${instructorBase}/edit`,
    instructor,
  );
  await add(
    "instructor-submissions",
    `${instructorBase}/submissions${noticeQuery("manualEvaluation")}&review=all`,
    instructor,
  );
  await add(
    "instructor-attempts",
    `${instructorBase}/attempts${noticeQuery("attemptReset")}`,
    instructor,
  );
  // Narrowed to the exercise and student the work is on: the funnel's panel
  // renders open, with Clear beside Apply and the tabs carrying the choice.
  await add(
    "instructor-submissions-narrowed",
    `${instructorBase}/submissions?review=active&exercise=mc&student=${student.actorId}`,
    instructor,
  );
  // The review page as an assistant's own: it carries the view switch in
  // its header, which the instructor's does not.
  await add(
    "instructor-submissions-assistant",
    `${instructorBase}/submissions`,
    assistant,
  );

  await add("student-results", `${assignmentPath}/results`, student);
  fixtures.push({
    html: withheldResults,
    name: "student-results-withheld",
  });

  await add(
    "course-gradebook",
    `/courses/${courseId}/instructor/gradebook`,
    instructor,
  );
  await add(
    "assignment-gradebook",
    `${instructorBase}/gradebook`,
    instructor,
  );

  await add("admin-dashboard", `/admin${noticeQuery("saved")}`, instructor);
  await add("admin-users", "/admin/users", instructor);
  await add(
    "admin-user-profile",
    `/admin/users/${student.actorId}${noticeQuery("saved")}`,
    instructor,
  );
  await add("admin-audit", "/admin/audit", instructor);
  await add("admin-bootstrap", "/admin/bootstrap", instructor);
  // A refused save re-renders the editor with its diagnostics, so it has to
  // be submitted to be seen; the saved text then shows on both pages.
  await addPost(
    "admin-about-refused",
    "/admin/about",
    { source: "## Impressum\n\n:::style\np { color: red; }\n:::" },
    instructor,
  );
  const aboutSaved = await formPost(
    env,
    "/admin/about",
    { source: ABOUT_FIXTURE_SOURCE },
    instructor,
    headers,
  );

  if (aboutSaved.status !== 303) {
    throw new Error(`fixture About save → ${aboutSaved.status}`);
  }
  await add("admin-about", `/admin/about${noticeQuery("saved")}`, instructor);
  await add("about", "/about");
  await add(
    "admin-lti",
    `/admin/lti${noticeQuery(
      "registered",
      "updated",
      "deploymentAdded",
      "deploymentRemoved",
      "disabled",
      "enabled",
    )}`,
    instructor,
  );

  // Error pages. None is reachable by GET-ing a happy path, and until they
  // had fixtures a whole batch of hard-coded English survived on them.
  // A course you may not see and one that does not exist are deliberately
  // indistinguishable, hence 403 where content answers a plain 404.
  await add("error-course", `/courses/${courseId}zzz`, instructor, 403);
  await add("error-content", `/content/${itemId}zzz`, instructor, 404);
  {
    // No route fails on purpose, so the 500 comes from one added here. Its
    // failure is logged as every 500 is; the log line is noise in a fixture.
    const logError = console.error;
    console.error = () => {};

    try {
      const response = await appRequest(
        createTestApp({
          configure(app) {
            app.get("/a11y-fixture-failure", () => {
              throw new Error("fixture failure");
            });
          },
        }),
        "/a11y-fixture-failure",
        {
          headers: {
            Accept: "text/html",
            Cookie: instructor.cookieHeader,
            ...headers,
          },
        },
        env,
      );

      if (response.status !== 500) {
        throw new Error(`fixture 500 page → ${response.status}`);
      }

      fixtures.push({ html: await response.text(), name: "error-server" });
    } finally {
      console.error = logError;
    }
  }
  await addPost(
    "error-login",
    "/login",
    { email: "not-an-email" },
    undefined,
    400,
  );
  await addPost("login-sent", "/login", {
    email: "a11y-newcomer@example.test",
  });
  // A percentage late policy with no percentage: rejected by the service, so
  // the generic form-error template renders in place of the redirect.
  await addPost(
    "error-form",
    `${instructorBase}/late-policy`,
    { kind: "percent" },
    instructor,
    400,
  );
  await addPost(
    "error-assignment-form",
    `/courses/${courseId}/assignments`,
    { contentRevisionId: "", title: "" },
    instructor,
    400,
  );
  await addPost(
    "error-content-create",
    "/content",
    { title: "" },
    instructor,
    400,
  );
  // The course list re-rendered around a rejected create, which is its own
  // template rather than the generic form error.
  //
  // Rejected on the *title*, which is the obvious way to provoke it. It could
  // not be, while `AppHttpError` messages were English literals: the title
  // validator says "Course title must be between…", which embeds the catalog
  // id "Course title", so an untranslated copy of that sentence tripped the
  // hard gate as though the label had been hard-coded a second time. Now that
  // service-layer messages are deferred (`deferred.i18n.t`), the sentence
  // pseudolocalizes with everything else and the embedded id goes with it —
  // which makes this fixture a test of that, too.
  await addPost(
    "error-course-create",
    "/courses",
    { title: "" },
    instructor,
    400,
  );
  await addPost(
    "error-admin-form",
    `/admin/users/${student.actorId}/capabilities`,
    { capability: "not-a-capability" },
    instructor,
    400,
  );
  await addPost(
    "error-admin-lti-form",
    "/admin/lti/platforms",
    { name: "" },
    instructor,
    400,
  );

  // Last, because the launches seed users and courses of their own: every
  // fixture above is already captured by the time they run.
  for (const fixture of await ltiFixtures(
    env,
    storage.stores,
    headers,
    instructor,
  )) {
    fixtures.push(fixture);
  }

  return fixtures;
}

/**
 * The administrator's grade-access checks, which need a platform to ask, and
 * the six LTI page templates. Every template is mid-handshake — a launch
 * failure, an account-link challenge, the Deep Linking picker — so none can be
 * reached by GET-ing a URL, and all six were invisible to both gates until
 * this ran the handshakes for real.
 */
async function ltiFixtures(
  env: Env,
  stores: AppStores,
  headers: Readonly<Record<string, string>>,
  admin: LoginResult,
): Promise<Fixture[]> {
  const ltiEnv: Env = {
    ...env,
    LTI_TOOL_PRIVATE_KEY: (await testToolKeyPair()).privateJwkJson,
  };
  const app = await createLtiTestApp();
  const audience = "https://lms.example.test/audience";
  const { platform } = await registerTestPlatform(stores, {
    tokenAudience: audience,
  });

  const captured = async (
    response: Response,
    name: string,
    expectedStatus = 200,
  ): Promise<Fixture> => {
    const html = await response.text();

    if (response.status !== expectedStatus) {
      throw new Error(
        `LTI fixture ${name} → ${response.status}\n${html.slice(0, 400)}`,
      );
    }

    return { html, name };
  };
  const post = async (
    path: string,
    fields: Readonly<Record<string, string>>,
    cookie?: string,
  ): Promise<Response> =>
    app.request(
      path,
      {
        body: new URLSearchParams(fields).toString(),
        headers: {
          Accept: "text/html",
          "Content-Type": "application/x-www-form-urlencoded",
          ...headers,
          ...(cookie === undefined ? {} : { Cookie: cookie }),
        },
        method: "POST",
      },
      ltiEnv,
    );

  // The platform list once it has a platform, under each answer its
  // grade-access check can give.
  const checked = async (
    name: string,
    fetcher: Fetcher,
    checkEnv: Env = ltiEnv,
  ): Promise<Fixture> =>
    captured(
      await (await createLtiTestApp({ fetcher })).request(
        `/admin/lti/platforms/${platform.id}/check`,
        {
          body: new URLSearchParams({ csrfToken: admin.csrfToken }),
          headers: {
            Accept: "text/html",
            "Content-Type": "application/x-www-form-urlencoded",
            Cookie: admin.cookieHeader,
            ...headers,
          },
          method: "POST",
        },
        checkEnv,
      ),
      name,
    );
  const accessChecks = [
    await checked("admin-lti-granted", fakeTokenEndpoint({ audience })),
    await checked(
      "admin-lti-scope-withheld",
      fakeTokenEndpoint({ audience, scope: "openid" }),
    ),
    await checked(
      "admin-lti-refused",
      fakeTokenEndpoint({ audience: TEST_ISSUER }),
    ),
    await checked("admin-lti-no-key", fakeTokenEndpoint({ audience }), env),
  ];

  // A login initiation missing `iss` fails before any token is minted.
  const launchFailure = await captured(
    await app.request(
      "/lti/login?login_hint=someone",
      { headers: { Accept: "text/html", ...headers } },
      ltiEnv,
    ),
    "lti-error",
    400,
  );

  // An instructor launch creates the course the Deep Linking picker lists. Its
  // resource link arrives unassociated, which is what puts the "LMS activity
  // links" sheet — invisible to a course that was never launched into — on the
  // course page below.
  const instructorLaunch = await performLaunch(app, ltiEnv, {
    email: "lti-instructor@example.test",
    headers,
    name: "Ida Instructor",
    resourceLink: { id: "lms-resource-1", title: "Week 1" },
    roles: [INSTRUCTOR_ROLE],
    sub: "lms-instructor-1",
  });
  const courseId =
    (instructorLaunch.response.headers.get("Location") ?? "").split("/")[2] ??
    "";
  const launched = launchLogin(instructorLaunch);
  const lmsItemId = (
    (await (
      await appRequest(
        app,
        "/content",
        jsonRequest({ title: "LMS lesson" }, launched),
        ltiEnv,
      )
    ).json()) as { item: { id: string } }
  ).item.id;
  const lmsRevisionId = (
    (await (
      await appRequest(
        app,
        `/content/${lmsItemId}/revisions`,
        jsonRequest({ sourceText: "# LMS lesson" }, launched),
        ltiEnv,
      )
    ).json()) as { revision: { id: string } }
  ).revision.id;
  const lmsAssignmentId = (
    (await (
      await appRequest(
        app,
        `/courses/${courseId}/assignments`,
        jsonRequest(
          { contentRevisionId: lmsRevisionId, title: "LMS homework" },
          launched,
        ),
        ltiEnv,
      )
    ).json()) as { assignment: { id: string } }
  ).assignment.id;

  // Deep Linking: the picker, then the signed response handed back.
  const picker = await performLaunch(app, ltiEnv, {
    claims: {
      [DEEP_LINK_SETTINGS_CLAIM]: {
        accept_multiple: false,
        accept_types: ["ltiResourceLink"],
        data: "fixture-opaque-1",
        deep_link_return_url: "https://lms.example.test/deep-link-return",
      },
    },
    email: "lti-instructor@example.test",
    headers,
    messageType: "LtiDeepLinkingRequest",
    name: "Ida Instructor",
    roles: [INSTRUCTOR_ROLE],
    sub: "lms-instructor-1",
  });
  const pickerHtml = await picker.response.text();
  const deepLinkReturn = await captured(
    await post(
      "/lti/deep-link/respond",
      {
        assignmentId: lmsAssignmentId,
        csrfToken: picker.csrfToken ?? "",
        token: selectionToken(pickerHtml),
      },
      picker.cookieHeader ?? "",
    ),
    "lti-deep-link-return",
  );

  // Account linking: a launch asserting the email of an account that already
  // exists natively, then the confirmation page and the result of confirming.
  await login(ltiEnv, "lti-linked@example.test");

  const pending = await performLaunch(app, ltiEnv, {
    email: "lti-linked@example.test",
    headers,
    name: "Linked Learner",
    sub: "lms-learner-2",
  });
  const pendingHtml = await pending.response.text();
  const linkToken =
    pendingHtml.match(/\/lti\/link\/confirm\?token=([^"&]+)/)?.[1] ?? "";

  if (linkToken.length === 0) {
    throw new Error("The link-pending page carried no confirmation link.");
  }

  const confirm = await captured(
    await app.request(
      `/lti/link/confirm?token=${linkToken}`,
      { headers: { Accept: "text/html", ...headers } },
      ltiEnv,
    ),
    "lti-link-confirm",
  );
  const confirmed = await captured(
    await post("/lti/link/confirm", { token: linkToken }),
    "lti-link-confirmed",
  );

  const ltiCourse = await captured(
    await app.request(
      `/courses/${courseId}`,
      {
        headers: {
          Accept: "text/html",
          Cookie: launched.cookieHeader,
          ...headers,
        },
      },
      ltiEnv,
    ),
    "course-detail-lti",
  );

  return [
    ...accessChecks,
    launchFailure,
    { html: pickerHtml, name: "lti-deep-link-select" },
    deepLinkReturn,
    { html: pendingHtml, name: "lti-link-pending" },
    confirm,
    confirmed,
    ltiCourse,
  ];
}
