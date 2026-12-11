import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Root } from "mdast";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import {
  CONTENT_SANITIZE_SCHEMA,
  compileCarnapMarkdown,
} from "../src/worker/application/content/compiler";
import { compileTheorySource } from "../src/worker/application/content/mm0";
import { createDefaultExerciseRegistry } from "../src/worker/application/content/registry";
import { renderCompiledContent } from "../src/worker/application/content/renderer";
import type {
  CompiledContentArtifact,
  ExerciseManifestItem,
} from "../src/worker/domain/content";
import type { Env } from "../src/worker/env";
import {
  FREE_RESPONSE_ANSWER_KIND,
  FREE_RESPONSE_KIND,
} from "../src/worker/exercises/free-response/types";
import { MULTIPLE_CHOICE_EXERCISE } from "../src/worker/exercises/multiple-choice";
import { MULTIPLE_CHOICE_ANSWER_KIND } from "../src/worker/exercises/multiple-choice/types";
import {
  SHORT_ANSWER_ANSWER_KIND,
  SHORT_ANSWER_KIND,
} from "../src/worker/exercises/short-answer/types";
import { i18nFor } from "../src/worker/i18n";
import { passthroughTranslator } from "../src/worker/i18n/translator";
import { sampleSource as starterTemplate } from "../src/worker/web/content";
import { CONTENT_STYLE_SHEET } from "../src/worker/web/style-assets";
import { grantTestContentAuthor } from "./helpers/admin";
import { appRequest, createTestApp } from "./helpers/app";
import { FORALLX_THEORY_BLOCK } from "./helpers/forallx-theory";
import {
  jsonRequest,
  type LoginResult,
  login as signIn,
  withStorage,
} from "./helpers/http";

setDefaultTimeout(30_000);

interface ContentItemResponse {
  readonly item: {
    readonly id: string;
    readonly title: string;
  };
}

interface ContentRevisionResponse {
  readonly revision: {
    readonly compiled: CompiledContentArtifact;
    readonly contentHash: string;
    readonly createdAt: string;
    readonly details: string;
    readonly id: string;
    readonly revisionNumber: number;
    readonly sourceText: string;
  };
}

/** An item's listing names its revisions; the text is behind each id. */
interface ContentDetailResponse {
  readonly revisions: readonly {
    readonly details: string;
    readonly id: string;
    readonly revisionNumber: number;
    readonly sourceText?: undefined;
  }[];
}

interface ErrorEnvelope {
  readonly error: {
    readonly code: string;
  };
}

async function createContent(
  env: Env,
  loginResult: LoginResult,
): Promise<ContentItemResponse> {
  const response = await appRequest(
    createTestApp(),
    "/content",
    jsonRequest({ title: "Truth tables" }, loginResult),
    env,
  );

  expect(response.status).toBe(201);

  return (await response.json()) as ContentItemResponse;
}

function sampleSource(id = "truth_table_1"): string {
  return `# Truth tables

Choose the tautology.

::::multiple-choice{#${id} title="Tautology" points="2"}
Which sentence is a tautology?

- [x] excluded_middle | P or not P
- [ ] contradiction | P and not P
::::

Good work.`;
}

function findExercise(
  artifact: CompiledContentArtifact,
  id = "truth_table_1",
): ExerciseManifestItem {
  const item = artifact.manifest.find((entry) => entry.id === id);

  if (item === undefined) {
    throw new Error("Missing exercise manifest item.");
  }

  return item;
}

async function listedIds(
  env: Env,
  loginResult: LoginResult,
): Promise<readonly string[]> {
  const response = await appRequest(
    createTestApp(),
    "/content",
    { headers: { Cookie: loginResult.cookieHeader } },
    env,
  );

  expect(response.status).toBe(200);

  const body = (await response.json()) as {
    readonly items: readonly ContentItemResponse["item"][];
  };

  return body.items.map((item) => item.id);
}

/** Signed in and allowed to write content, which nobody is by default. */
async function login(env: Env, email: string): Promise<LoginResult> {
  const result = await signIn(env, email);

  await grantTestContentAuthor(env, result.actorId);

  return result;
}

describe("content compiler", () => {
  /**
   * The starter text a fresh content item opens with, from the editor page
   * itself — not the `sampleSource` fixture above, which merely shares its name.
   *
   * Nothing used to compile the real one, and it silently rotted: the directive
   * it names was spelled `aufbau-multiple-choice` and then
   * `carnap-multiple-choice`, and both survived the renames that made them
   * invalid, so an author's first sight of the format was a template that would
   * not compile. It is the one piece of Carnap Markdown the app ships, and the
   * only one no author can be blamed for.
   */
  test("the editor's starter template compiles", async () => {
    const compiled = await compileCarnapMarkdown(starterTemplate("markdown"));

    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.ok).toBe(true);
  });

  /**
   * The same guarantee for a theory item, whose editor used to open on the
   * Markdown starter — a file its own save could only refuse.
   */
  test("the editor's MM0 starter compiles as a language with a rule", async () => {
    const compiled = await compileTheorySource(starterTemplate("mm0"));

    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      return;
    }

    // Both halves of what the comments in it promise: `system=` will take it,
    // and a proof over it has something to cite.
    expect(compiled.artifact.sentenceSort).toBe("wff");
    expect(compiled.artifact.axioms).toEqual(["ax_k"]);
  });

  test("compiles interleaved prose and multiple-choice directives", async () => {
    const compiled = await compileCarnapMarkdown(sampleSource());

    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(compiled.artifact.document.nodes.map((node) => node.kind)).toEqual(
      ["markdown", "exercise", "markdown"],
    );
    expect(compiled.artifact.manifest).toHaveLength(1);
    expect(compiled.artifact.manifest[0]?.id).toBe("truth_table_1");
    expect(JSON.stringify(compiled.artifact.document)).not.toContain(
      "correctOptionIds",
    );
    expect(compiled.artifact.manifest[0]?.privateData).toEqual({
      correctOptionIds: ["excluded_middle"],
    });
    expect(compiled.artifact.manifest[0]?.nominalPoints).toBe(2);
    expect(compiled.artifact.manifest[0]?.schemaVersion).toBe(1);
    expect(compiled.artifact.manifest[0]?.answerKind).toBe(
      MULTIPLE_CHOICE_ANSWER_KIND,
    );
  });

  test("renders Markdown through remark", async () => {
    const compiled = await compileCarnapMarkdown(`# Lesson

A [safe link](https://example.test) has **emphasis**.

::::multiple-choice{#markdown_bits title="Markdown" points="1"}
Pick **one**.

- [x] yes | **Yes**
- [ ] no | [No](https://example.test/no)
::::`);

    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const prose = compiled.artifact.document.nodes[0];
    const serialized = JSON.stringify(
      findExercise(compiled.artifact, "markdown_bits"),
    );

    expect(prose?.kind).toBe("markdown");

    if (prose?.kind !== "markdown") {
      throw new Error("Expected a Markdown node.");
    }

    expect(prose.html).toContain(
      '<a href="https://example.test">safe link</a>',
    );
    expect(prose.html).toContain("<strong>emphasis</strong>");
    expect(serialized).toContain("<p>Pick <strong>one</strong>.</p>");
    expect(serialized).toContain("<strong>Yes</strong>");
  });

  test("compiles pipe tables, alignment and all", async () => {
    const compiled = await compileCarnapMarkdown(`| symbol | ascii | reads |
| :----- | :---: | ----: |
| \`∧\` | \`/\\\` | and |
| \`∨\` | \`\\/\` | or |
`);

    expect(compiled.diagnostics).toEqual([]);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const prose = compiled.artifact.document.nodes[0];

    if (prose?.kind !== "markdown") {
      throw new Error("Expected a Markdown node.");
    }

    // The alignment row survives sanitization: it is the `align` attribute
    // that carries `:---:` to the page, and the default schema is strict
    // about which attributes it keeps.
    expect(prose.html).toContain('<th align="left">symbol</th>');
    expect(prose.html).toContain('<th align="center">ascii</th>');
    expect(prose.html).toContain('<th align="right">reads</th>');
    expect(prose.html).toContain('<td align="center"><code>/\\</code></td>');
  });

  /**
   * Task lists are the reason the dialect takes the table and footnote
   * extensions one by one instead of all of GFM: an option line opens with
   * `[x]`, which GFM would read as a checkbox and eat.
   */
  test("a multiple-choice option keeps its literal [x]", async () => {
    const compiled = await compileCarnapMarkdown(`::::multiple-choice{#q1}
Pick one.

- [x] yes | Yes
- [ ] no | No
::::`);

    expect(compiled.diagnostics).toEqual([]);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(compiled.artifact.manifest[0]?.publicData).toEqual({
      options: [
        { html: "Yes", id: "yes" },
        { html: "No", id: "no" },
      ],
      promptHtml: "<p>Pick one.</p>",
      variant: "single",
    });
  });

  test("a multiple-choice variant is single or multiple, and nothing else", async () => {
    const source = (attrs: string) => `::::multiple-choice{#q1 ${attrs}}
Pick.

- [x] yes | Yes
- [x] no | No
::::`;
    const multiple = await compileCarnapMarkdown(
      source('variant="multiple"'),
    );

    expect(multiple.diagnostics).toEqual([]);

    const bad = await compileCarnapMarkdown(source('variant="several"'));

    expect(bad.ok).toBe(false);
    expect(bad.diagnostics.map((item) => item.code)).toContain(
      "unsupported_multiple_choice_variant",
    );

    // The old spelling is not read as the new one.
    const old = await compileCarnapMarkdown(source('mode="multiple"'));

    expect(old.ok).toBe(false);
    expect(old.diagnostics.map((item) => item.code)).toContain(
      "unknown_attribute",
    );
  });

  test("compiles footnotes into linked notes at the foot", async () => {
    const compiled = await compileCarnapMarkdown(`Frege said so.[^sinn]

[^sinn]: *Über Sinn und Bedeutung*, page 25.
`);

    expect(compiled.diagnostics).toEqual([]);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const prose = compiled.artifact.document.nodes[0];

    if (prose?.kind !== "markdown") {
      throw new Error("Expected a Markdown node.");
    }

    // The marker is numbered by position and points at the note; the note
    // points back. Both halves of each pair must agree, which is what the
    // sanitizer's own id-namespacing used to break: it rewrote the ids and
    // left the hrefs alone.
    expect(prose.html).toContain('href="#user-content-n1-fn-sinn"');
    expect(prose.html).toContain('<li id="user-content-n1-fn-sinn"');
    expect(prose.html).toContain('id="user-content-n1-fnref-sinn"');
    expect(prose.html).toContain('href="#user-content-n1-fnref-sinn"');
    expect(prose.html).toContain(
      '<section data-footnotes class="footnotes">',
    );
    // The section's heading names it for a screen reader and must stay out of
    // sight, which takes this site's utility class rather than GitHub's.
    expect(prose.html).toContain('<h2 class="visually-hidden"');
    expect(prose.html).toContain("<em>Über Sinn und Bedeutung</em>");
  });

  /**
   * The idiom is to collect footnote definitions at the foot of the source —
   * which, in a lesson, is past every exercise directive and so past the point
   * where the prose that cites them became its own node. Each node is rendered
   * on its own, so without hoisting the marker would link to a note that is
   * never emitted.
   */
  test("a footnote defined below an exercise still reaches its prose", async () => {
    const compiled = await compileCarnapMarkdown(`Intro with a note.[^one]

::::multiple-choice{#q1}
Pick.

- [x] a | A
- [ ] b | B
::::

Later prose, another note.[^two]

[^one]: The first note.

[^two]: The second note.
`);

    expect(compiled.diagnostics).toEqual([]);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const [intro, , later] = compiled.artifact.document.nodes;

    if (intro?.kind !== "markdown" || later?.kind !== "markdown") {
      throw new Error("Expected prose on both sides of the exercise.");
    }

    expect(intro.html).toContain("The first note.");
    expect(intro.html).not.toContain("The second note.");
    expect(later.html).toContain("The second note.");
    // Every id is namespaced by the count the block starts from, so the second
    // marker on the page cannot jump to the first block's note — and the two
    // hidden "Footnotes" headings are not the same id twice.
    expect(intro.html).toContain('id="user-content-n1-footnote-label"');
    expect(later.html).toContain('id="user-content-n2-footnote-label"');
  });

  /**
   * Each block renders on its own, and `mdast-util-to-hast` numbers the notes of
   * every tree it is handed from 1 — so without a shared count a lesson shows
   * one note numbered 1 before an exercise and another numbered 1 after it.
   */
  test("footnote numbering runs on through a document", async () => {
    const compiled = await compileCarnapMarkdown(`Opening claim.[^one]

::::short-answer{#q1 answer="x"}
A prompt with its own note.[^two]

[^two]: Cited from inside the prompt.
::::

Closing claim[^three] and one more.[^four]

[^one]: The first note.
[^three]: The third note.
[^four]: The fourth note.
`);

    expect(compiled.diagnostics).toEqual([]);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const [intro, exercise, closing] = compiled.artifact.document.nodes;

    if (
      intro?.kind !== "markdown" ||
      exercise?.kind !== "exercise" ||
      closing?.kind !== "markdown"
    ) {
      throw new Error("Expected prose on both sides of the exercise.");
    }

    const prompt = (exercise.publicData as { readonly promptHtml: string })
      .promptHtml;
    const markers = (html: string): string[] =>
      [...html.matchAll(/data-footnote-ref[^>]*>(\d+)</g)].map(
        (match) => match[1] as string,
      );

    // The prompt's note continues the prose's count rather than restarting it,
    // and the run after the exercise carries on from the prompt.
    expect(markers(intro.html)).toEqual(["1"]);
    expect(markers(prompt)).toEqual(["2"]);
    expect(markers(closing.html)).toEqual(["3", "4"]);
    // The notes themselves are an ordered list, so it has to start where its
    // block's numbering does or the list would count 1, 1, 1 down the page.
    expect(intro.html).toContain("<ol>");
    expect(prompt).toContain('<ol start="2">');
    expect(closing.html).toContain('<ol start="3">');
    // The back-links name the reference they return to, which is the number the
    // reader can see.
    expect(closing.html).toContain('aria-label="Back to reference 4"');
  });

  test("two prompts may use the same footnote label", async () => {
    const compiled =
      await compileCarnapMarkdown(`::::short-answer{#q1 answer="x"}
Name it.[^1]

[^1]: A note.
::::

::::short-answer{#q2 answer="y"}
Name it again.[^1]

[^1]: A different note.
::::`);

    expect(compiled.diagnostics).toEqual([]);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const prompts = compiled.artifact.manifest.map(
      (item) =>
        (item.publicData as { readonly promptHtml: string }).promptHtml,
    );

    // Ids are built from the label the author wrote, so two prompts that both
    // use `[^1]` would mint the same one; the count each block starts from is
    // what keeps them apart.
    expect(prompts[0]).toContain('<li id="user-content-n1-fn-1"');
    expect(prompts[1]).toContain('<li id="user-content-n2-fn-1"');
  });

  test("an undefined footnote marker stays literal text", async () => {
    const compiled = await compileCarnapMarkdown("See here.[^nope] Done.\n");

    expect(compiled.diagnostics).toEqual([]);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const prose = compiled.artifact.document.nodes[0];

    if (prose?.kind !== "markdown") {
      throw new Error("Expected a Markdown node.");
    }

    expect(prose.html).toBe("<p>See here.[^nope] Done.</p>");
  });

  test("each note gets a hidden sidenote copy beside its first marker", async () => {
    const compiled =
      await compileCarnapMarkdown(`Frege said so.[^sinn] Russell
disagreed[^long] and said so again.[^sinn]

[^sinn]: *Über Sinn und Bedeutung*, page 25.[^long]
[^long]: A note of two paragraphs.

    The second one.
`);

    expect(compiled.diagnostics).toEqual([]);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const prose = compiled.artifact.document.nodes[0];

    if (prose?.kind !== "markdown") {
      throw new Error("Expected a Markdown node.");
    }

    // The copy follows the marker, carries its number, and drops the
    // back-links and every id: the note at the foot keeps those.
    expect(prose.html).toContain(
      'id="user-content-n1-fnref-sinn" data-footnote-ref aria-describedby="user-content-n1-footnote-label">1</a></sup><span class="sidenote" hidden><span class="sidenote-number">1</span> <em>Über Sinn und Bedeutung</em>, page 25.<sup><a href="#user-content-n1-fn-long" data-footnote-ref aria-describedby="user-content-n1-footnote-label">2</a></sup></span> Russell',
    );
    // One copy per note, however often it is cited, and none for a note that
    // is more than one paragraph: a block cannot sit inside the paragraph that
    // cites it.
    expect(prose.html.match(/class="sidenote"/g)).toHaveLength(1);
    // At the foot, the note that was copied is marked and the other is not.
    expect(prose.html).toContain(
      '<li id="user-content-n1-fn-sinn" class="has-sidenote">',
    );
    // It also states its number. A stylesheet that hides the note before it
    // takes that note out of the list's count too.
    expect(prose.html).toContain(
      '<li id="user-content-n1-fn-long" value="2">',
    );
    expect(prose.html).toContain("<p>The second one.");
  });

  test("compiles free-response and short-answer directives", async () => {
    const compiled = await compileCarnapMarkdown(`# Lesson

::::free-response{#essay_1 title="Explain" points="5" rubric="Mention truth preservation."}
Explain why the argument is valid.
::::

::::short-answer{#term_1 answer="modus ponens" points="2"}
Name the rule.
::::`);

    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(compiled.artifact.manifest.map((item) => item.kind)).toEqual([
      FREE_RESPONSE_KIND,
      SHORT_ANSWER_KIND,
    ]);
    expect(compiled.artifact.manifest[0]?.answerKind).toBe(
      FREE_RESPONSE_ANSWER_KIND,
    );
    expect(compiled.artifact.manifest[0]?.capabilities).toEqual({
      supportsAutomaticEvaluation: false,
      supportsManualReview: true,
    });
    expect(compiled.artifact.manifest[0]?.privateData).toEqual({
      rubricHtml: "Mention truth preservation.",
    });
    expect(compiled.artifact.manifest[1]?.answerKind).toBe(
      SHORT_ANSWER_ANSWER_KIND,
    );
    expect(JSON.stringify(compiled.artifact.document)).not.toContain(
      "Mention truth preservation",
    );
    expect(JSON.stringify(compiled.artifact.document)).not.toContain(
      "modus ponens",
    );
    expect(compiled.artifact.manifest[1]?.privateData).toEqual({
      acceptedAnswers: ["modus ponens"],
      caseSensitive: false,
    });
  });

  test("the exam attribute lands in the manifest only when set", async () => {
    const exam = await compileCarnapMarkdown(`::::multiple-choice{#q1 exam}
Choose yes.

- [x] yes | Yes
- [ ] no | No
::::

::::short-answer{#term_1 answer="modus ponens" exam="true"}
Name the rule.
::::

::::short-answer{#term_2 answer="modus ponens" exam="false"}
Name the rule again.
::::`);

    expect(exam.ok).toBe(true);

    if (!exam.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(exam.artifact.manifest[0]?.exam).toBe(true);
    expect(exam.artifact.manifest[1]?.exam).toBe(true);
    // The written `false` is carried. It used to compile away, which made it
    // indistinguishable from silence — and the two are now different
    // instructions, since silence defers to the assignment and this does not.
    expect(exam.artifact.manifest[2]?.exam).toBe(false);

    const plain = await compileCarnapMarkdown(sampleSource());

    if (!plain.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(plain.artifact.manifest[0]?.exam).toBeUndefined();

    const invalid =
      await compileCarnapMarkdown(`::::multiple-choice{#q1 exam="banana"}
Choose yes.

- [x] yes | Yes
::::`);

    expect(invalid.ok).toBe(false);

    if (invalid.ok) {
      throw new Error("Expected compilation to fail.");
    }

    expect(
      invalid.diagnostics.map((diagnosticEntry) => diagnosticEntry.code),
    ).toContain("invalid_exam");
  });

  test("short-answer normalization and evaluation are registry based", async () => {
    const compiled =
      await compileCarnapMarkdown(`::::short-answer{#term_1 answers="modus ponens|MP" points="2"}
Name the rule.
::::`);
    const registry = createDefaultExerciseRegistry();

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const item = findExercise(compiled.artifact, "term_1");
    const correct = registry.normalizeAnswer(item, {
      data: { text: " mp " },
      kind: SHORT_ANSWER_ANSWER_KIND,
      schemaVersion: 1,
    });

    expect(correct.ok).toBe(true);

    if (!correct.ok) {
      throw new Error("Unexpected normalization result.");
    }

    await expect(
      registry.evaluateAutomatic(item, correct.answer, {
        now: "2026-01-01T00:00:00.000Z",
      }),
    ).resolves.toMatchObject({ awardedScore: 2, status: "correct" });
    expect(
      registry.reviewAnswer(item, correct.answer, {
        audience: "student",
        i18n: passthroughTranslator,
      }),
    ).toMatchObject({
      summary: "mp",
    });
  });

  test("free-response answers normalize without automatic evaluation", async () => {
    const compiled =
      await compileCarnapMarkdown(`::::free-response{#essay_1 points="5" rubric="Check for a cited rule."}
Explain the proof.
::::`);
    const registry = createDefaultExerciseRegistry();

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const item = findExercise(compiled.artifact, "essay_1");
    const normalized = registry.normalizeAnswer(item, {
      data: { text: "Because the rule preserves truth." },
      kind: FREE_RESPONSE_ANSWER_KIND,
      schemaVersion: 1,
    });

    expect(normalized.ok).toBe(true);

    if (!normalized.ok) {
      throw new Error("Unexpected normalization result.");
    }

    await expect(
      registry.evaluateAutomatic(item, normalized.answer, {
        now: "2026-01-01T00:00:00.000Z",
      }),
    ).resolves.toBeNull();
    expect(
      registry.reviewAnswer(item, normalized.answer, {
        audience: "instructor",
        i18n: passthroughTranslator,
      }),
    ).toMatchObject({
      rubricHtml: "Check for a cited rule.",
      summary: "Because the rule preserves truth.",
    });
    expect(
      registry.reviewAnswer(item, normalized.answer, {
        audience: "student",
        i18n: passthroughTranslator,
      }),
    ).not.toHaveProperty("rubricHtml");
  });

  test("a free response that gives credit on submission grades anything but a blank", async () => {
    const compiled =
      await compileCarnapMarkdown(`::::free-response{#essay_1 points="5" give-credit="onSubmission"}
What was hardest?
::::`);
    const registry = createDefaultExerciseRegistry();

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const item = findExercise(compiled.artifact, "essay_1");

    expect(item.capabilities).toEqual({
      supportsAutomaticEvaluation: true,
      supportsManualReview: true,
    });

    const statusOf = async (text: string) => {
      const normalized = registry.normalizeAnswer(item, {
        data: { text },
        kind: FREE_RESPONSE_ANSWER_KIND,
        schemaVersion: 1,
      });

      if (!normalized.ok) {
        throw new Error("Unexpected normalization result.");
      }

      return registry.evaluateAutomatic(item, normalized.answer, {
        now: "2026-01-01T00:00:00.000Z",
      });
    };

    expect(await statusOf("The quantifiers.")).toMatchObject({
      awardedScore: 5,
      status: "correct",
    });
    expect(await statusOf(" \n ")).toMatchObject({
      awardedScore: 0,
      status: "incorrect",
    });
  });

  test("give-credit takes only the old Carnap's value", async () => {
    for (const value of ["true", "onsubmission", ""]) {
      const compiled =
        await compileCarnapMarkdown(`::::free-response{#essay_1 give-credit="${value}"}
What was hardest?
::::`);

      expect(compiled.ok).toBe(false);
      expect(compiled.diagnostics.map((entry) => entry.code)).toEqual([
        "invalid_give_credit",
      ]);
    }
  });

  test("exercise IDs stay stable when prose is reordered", async () => {
    const first = await compileCarnapMarkdown(sampleSource("stable_id"));
    const second = await compileCarnapMarkdown(
      `${sampleSource("stable_id")}\n\nA later paragraph.`,
    );

    if (!first.ok || !second.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(first.artifact.manifest[0]?.id).toBe("stable_id");
    expect(second.artifact.manifest[0]?.id).toBe("stable_id");
    expect(first.artifact.manifest[0]?.declarationHash).toBe(
      second.artifact.manifest[0]?.declarationHash,
    );
  });

  test("the compile says which line each exercise opens on, outside the artifact", async () => {
    const compiled = await compileCarnapMarkdown(`# Lesson

::::free-response{#essay_1 points="5"}
Explain why the argument is valid.
::::

Some prose.

::::short-answer{#term_1 answer="modus ponens" points="2"}
Name the rule.
::::`);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect([...compiled.exerciseLines]).toEqual([
      ["essay_1", 3],
      ["term_1", 9],
    ]);
    expect(JSON.stringify(compiled.artifact)).not.toContain("exerciseLines");
  });

  test("unsupported syntax produces useful diagnostics", async () => {
    const compiled = await compileCarnapMarkdown(`Unsafe <script></script>

::::unknown{#bad}
Body
::::`);

    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics.map((item) => item.code)).toContain(
      "unsafe_raw_html",
    );
    expect(compiled.diagnostics.map((item) => item.code)).toContain(
      "unsupported_directive",
    );
  });

  test("a colon in prose is text, not a text directive", async () => {
    // micromark reads `:30` in `10:30` as a text directive named "30".
    const compiled = await compileCarnapMarkdown(
      "Office hours 10:30–11:45, a ratio of 3:2, and x:y.",
    );

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const prose = compiled.artifact.document.nodes[0];

    if (prose?.kind !== "markdown") {
      throw new Error("Expected a Markdown node.");
    }

    expect(prose.html).toBe(
      "<p>Office hours 10:30–11:45, a ratio of 3:2, and x:y.</p>",
    );

    // One with a label or attributes was meant as a directive.
    const labelled = await compileCarnapMarkdown(
      "An :abbr[HTML]{title=x} element.",
    );

    expect(labelled.ok).toBe(false);
    expect(labelled.diagnostics.map((item) => item.code)).toEqual([
      "unsupported_directive",
    ]);
  });

  test("legacy directive syntax is rejected", async () => {
    const compiled = await compileCarnapMarkdown(`::::multiple-choice id="old"
Question?

- [x] yes | Yes
- [ ] no | No
::::`);

    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics.map((item) => item.code)).toContain(
      "invalid_directive_attributes",
    );
  });

  test("missing and duplicate exercise IDs are rejected", async () => {
    const missing = await compileCarnapMarkdown(`::::multiple-choice
Question?

- [x] yes | Yes
- [ ] no | No
::::`);
    const duplicate = await compileCarnapMarkdown(`${sampleSource("dup")}

::::multiple-choice{#dup}
Another?

- [x] yes | Yes
- [ ] no | No
::::`);

    expect(missing.ok).toBe(false);
    expect(missing.diagnostics.map((item) => item.code)).toContain(
      "missing_id",
    );
    expect(duplicate.ok).toBe(false);
    expect(duplicate.diagnostics.map((item) => item.code)).toContain(
      "duplicate_exercise_id",
    );
  });

  test("an exercise ID may be anything HTML would take as an id", async () => {
    // A textbook numbers its problems "1.2", and refusing that spelling bought
    // nothing: an ID reaches the page as `data-exercise-id="…"`, which an
    // attribute selector matches with the dot and all. What is still refused is
    // what HTML itself refuses — a space — and what would make two IDs
    // indistinguishable on screen.
    const cases = [
      { attrs: 'id="ex1.2"', id: "ex1.2" },
      { attrs: 'id="1.2"', id: "1.2" },
      { attrs: 'id="σ1"', id: "σ1" },
      { attrs: 'id="ex#2"', id: "ex#2" },
    ];

    for (const { attrs, id } of cases) {
      const compiled = await compileCarnapMarkdown(
        `::::multiple-choice{${attrs}}\nQuestion?\n\n- [x] yes | Yes\n- [ ] no | No\n::::`,
      );

      expect(compiled.diagnostics).toEqual([]);

      if (!compiled.ok) {
        throw new Error("Expected successful compilation.");
      }

      expect(compiled.artifact.manifest.map((item) => item.id)).toEqual([id]);
    }

    // A space; the non-breaking space that would look like none, written as
    // an escape because in source it would look like the line above; and one
    // character past the limit.
    for (const attrs of [
      'id="ex 2"',
      'id="ex\u00a02"',
      `id="${"x".repeat(65)}"`,
    ]) {
      const compiled = await compileCarnapMarkdown(
        `::::multiple-choice{${attrs}}\nQuestion?\n\n- [x] yes | Yes\n- [ ] no | No\n::::`,
      );

      expect(compiled.diagnostics.map((item) => item.code)).toContain(
        "invalid_exercise_id",
      );
    }
  });

  test("a dotted ID written with the # shorthand is caught, not silently truncated", async () => {
    // `.2` is a class there, as it is in HTML — so the ID would quietly become
    // `ex1`. It does not, because a directive's attributes are a closed list:
    // the stray class is what fails, and the author is told to write `id=`.
    const compiled = await compileCarnapMarkdown(
      `::::multiple-choice{#ex1.2}\nQuestion?\n\n- [x] yes | Yes\n- [ ] no | No\n::::`,
    );

    expect(compiled.ok).toBe(false);
    expect(
      compiled.diagnostics.find((item) => item.code === "unknown_attribute")
        ?.params,
    ).toEqual({
      accepted: "exam, feedback, id, points, title, variant",
      name: "class",
    });
  });

  test("an attribute the directive does not know is refused, by name", async () => {
    const compiled =
      await compileCarnapMarkdown(`::::multiple-choice{#m1 exm="true"}
Question?

- [x] yes | Yes
- [ ] no | No
::::`);

    expect(compiled.ok).toBe(false);

    const unknown = compiled.diagnostics.find(
      (item) => item.code === "unknown_attribute",
    );

    // Naming the accepted set is the point: `exm` is a typo of `exam`, and
    // `exam` is what decides whether a wrong answer is recorded at all. Told
    // only "unknown attribute", an author is left guessing at the spelling.
    expect(unknown?.params).toEqual({
      accepted: "exam, feedback, id, points, title, variant",
      name: "exm",
    });
  });

  test("every exercise directive refuses an attribute it does not know", async () => {
    const registry = createDefaultExerciseRegistry();
    const names = registry.directiveNames();

    expect(names.length).toBe(16);

    // The bodies are nonsense, so every one of these compiles to a pile of
    // diagnostics — which is fine, because the attribute check runs before any
    // of them. What is being tested is that a tenth type cannot quietly skip
    // `validateAttributes` and go back to discarding what its author wrote.
    for (const name of names) {
      const compiled = await compileCarnapMarkdown(
        `::::${name}{#x1 nonesuch="1"}\nBody\n::::`,
      );

      expect(compiled.ok).toBe(false);
      expect(
        compiled.diagnostics.filter(
          (item) =>
            item.code === "unknown_attribute" &&
            item.params?.name === "nonesuch",
        ).length,
        `${name} should refuse an unknown attribute`,
      ).toBe(1);
    }
  });

  test("feedback is recorded only when the author asks for it", async () => {
    const silent = await compileCarnapMarkdown(sampleSource("q1"));
    const asked = await compileCarnapMarkdown(
      sampleSource("q1").replace("{#q1", '{#q1 feedback="terse"'),
    );

    if (!silent.ok || !asked.ok) {
      throw new Error("Expected successful compilation.");
    }

    // Absent, not defaulted: the default depends on the assignment the exercise
    // is used in, and one artifact serves many. Absence also keeps the
    // declaration hash of everything compiled before `feedback` existed.
    expect(silent.artifact.manifest[0]?.feedback).toBeUndefined();
    expect(asked.artifact.manifest[0]?.feedback).toBe("terse");
    expect(asked.artifact.manifest[0]?.declarationHash).not.toBe(
      silent.artifact.manifest[0]?.declarationHash,
    );
  });

  test("a feedback value nobody knows is refused", async () => {
    const compiled = await compileCarnapMarkdown(
      sampleSource("q1").replace("{#q1", '{#q1 feedback="quiet"'),
    );

    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics.map((item) => item.code)).toContain(
      "invalid_feedback",
    );
  });

  test('feedback="none" and exam="false" compiles, and both survive', async () => {
    const compiled = await compileCarnapMarkdown(
      sampleSource("q1").replace("{#q1", '{#q1 feedback="none" exam="false"'),
    );

    // This used to be refused as a contradiction, on the reasoning that
    // withholding the verdict while discarding the work leaves a student unable
    // to submit and unable to learn why. It does not: the runtime says the
    // submission was not recorded, so pressing Submit and watching whether it
    // sticks is the feedback. An author asking for that is asking the student
    // to commit before they learn anything, without holding a wrong try against
    // them.
    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(compiled.artifact.manifest[0]).toMatchObject({
      exam: false,
      feedback: "none",
    });
  });

  test("an exam attribute nobody wrote is absent, not false", async () => {
    // The distinction the declaration has to carry: `false` is an instruction
    // ("let them retry, whatever the assignment says") and absence is not, so
    // collapsing them would put the attribute back to being a no-op.
    const silent = await compileCarnapMarkdown(sampleSource("q1"));
    const written = await compileCarnapMarkdown(
      sampleSource("q1").replace("{#q1", '{#q1 exam="false"'),
    );

    if (!silent.ok || !written.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(silent.artifact.manifest[0]).not.toHaveProperty("exam");
    expect(written.artifact.manifest[0]?.exam).toBe(false);
    // And it is in the hashed declaration, not just the manifest, so the
    // instruction cannot be lost between compiling and recording.
    expect(silent.artifact.manifest[0]?.declarationHash).not.toBe(
      written.artifact.manifest[0]?.declarationHash,
    );
  });

  test("a theory block refuses exercise attributes", async () => {
    const compiled =
      await compileCarnapMarkdown(`:::aufbau-mm0{name="t" points="2"}
term wff: sort;
:::`);

    expect(compiled.ok).toBe(false);
    expect(
      compiled.diagnostics.some(
        (item) =>
          item.code === "unknown_attribute" && item.params?.name === "points",
      ),
    ).toBe(true);
  });

  test("multiple-choice normalization and evaluation are registry based", async () => {
    const compiled = await compileCarnapMarkdown(sampleSource());
    const registry = createDefaultExerciseRegistry();

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const item = findExercise(compiled.artifact);
    const correct = registry.normalizeAnswer(item, {
      data: { selectedOptionIds: ["excluded_middle"] },
      kind: MULTIPLE_CHOICE_ANSWER_KIND,
      schemaVersion: 1,
    });
    const incorrect = registry.normalizeAnswer(item, {
      data: { selectedOptionIds: ["contradiction"] },
      kind: MULTIPLE_CHOICE_ANSWER_KIND,
      schemaVersion: 1,
    });
    const malformed = registry.normalizeAnswer(item, {
      data: { selectedOptionIds: ["missing"] },
      kind: MULTIPLE_CHOICE_ANSWER_KIND,
      schemaVersion: 1,
    });

    expect(correct.ok).toBe(true);
    expect(incorrect.ok).toBe(true);
    expect(malformed.ok).toBe(false);

    if (!correct.ok || !incorrect.ok || malformed.ok) {
      throw new Error("Unexpected normalization result.");
    }

    await expect(
      registry.evaluateAutomatic(item, correct.answer, {
        now: "2026-01-01T00:00:00.000Z",
      }),
    ).resolves.toMatchObject({ awardedScore: 2, status: "correct" });
    await expect(
      registry.evaluateAutomatic(item, incorrect.answer, {
        now: "2026-01-01T00:00:00.000Z",
      }),
    ).resolves.toMatchObject({ awardedScore: 0, status: "incorrect" });
    expect(malformed.reason).toBe("schema-invalid");
  });

  test("preview rendering uses registered components", async () => {
    const compiled = await compileCarnapMarkdown(sampleSource());
    const handler = MULTIPLE_CHOICE_EXERCISE;

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const html = renderCompiledContent(compiled.artifact, i18nFor("en"));

    expect(handler.component.assetId).toBe("carnap-multiple-choice-v1");
    expect(html).toContain('data-component="carnap-multiple-choice"');
    expect(html).toContain("Truth tables");
  });

  test("style directives are extracted, not rendered", async () => {
    const compiled = await compileCarnapMarkdown(`Before the styles.

:::style
h1 { color: maroon; }
:::

After the styles.`);

    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(compiled.artifact.css).toBe("h1 { color: maroon; }");
    expect(compiled.artifact.cssReset).toBeUndefined();
    expect(
      renderCompiledContent(compiled.artifact, i18nFor("en")),
    ).not.toContain("maroon");
    // No flush around the style block: the surrounding prose stays one node.
    expect(compiled.artifact.document.nodes.map((node) => node.kind)).toEqual(
      ["markdown"],
    );
  });

  test("css code fences stay code samples", async () => {
    const compiled = await compileCarnapMarkdown(`A sample:

\`\`\`css
h1 { color: maroon; }
\`\`\``);

    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(compiled.artifact.css).toBeUndefined();
    expect(renderCompiledContent(compiled.artifact, i18nFor("en"))).toContain(
      "maroon",
    );
  });

  test("style directives concatenate and reset clears defaults", async () => {
    const compiled = await compileCarnapMarkdown(`:::style{reset}
body { font-family: serif; }
:::

Prose.

:::style
h1 { color: maroon; }
:::`);

    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(compiled.artifact.css).toBe(
      "body { font-family: serif; }\n\nh1 { color: maroon; }",
    );
    expect(compiled.artifact.cssReset).toBe(true);
  });

  test("an empty reset block clears defaults without adding css", async () => {
    const compiled = await compileCarnapMarkdown(`:::style{reset}
:::

Prose.`);

    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(compiled.artifact.css).toBeUndefined();
    expect(compiled.artifact.cssReset).toBe(true);
  });

  test("style bodies are exempt from the raw-HTML scan", async () => {
    const inStyle = await compileCarnapMarkdown(`:::style
p::before { content: "<b>"; }
:::`);
    const inProse = await compileCarnapMarkdown(`The tag <b> is bold.`);

    expect(inStyle.ok).toBe(true);

    if (!inStyle.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(inStyle.artifact.css).toContain('content: "<b>";');
    expect(inProse.ok).toBe(false);
    expect(inProse.diagnostics.map((item) => item.code)).toContain(
      "unsafe_raw_html",
    );
  });

  test("a tag in inline code or a fenced listing is code, not raw HTML", async () => {
    const compiled =
      await compileCarnapMarkdown(`Served at \`/theories/<id>.mm0\`, typed \`List<string>\`.

\`\`\`html
<b>x</b>
\`\`\``);

    expect(compiled.diagnostics).toEqual([]);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const html = compiled.artifact.document.nodes
      .map((node) => (node.kind === "markdown" ? node.html : ""))
      .join("");

    expect(html).toContain("<code>/theories/&#x3C;id>.mm0</code>");
    expect(html).toContain("&#x3C;b>x&#x3C;/b>");
  });

  test("raw HTML is reported once per line it is on, prompts included", async () => {
    const compiled = await compileCarnapMarkdown(`Plain line.

Some <em>stressed</em> and <strong>bold</strong> text.

::::free-response{#essay}
Explain <kbd>this</kbd>.
::::`);

    expect(compiled.ok).toBe(false);
    expect(
      compiled.diagnostics
        .filter((item) => item.code === "unsafe_raw_html")
        .map((item) => item.line),
    ).toEqual([3, 6]);
  });

  test("style directives reject unknown attributes and nesting", async () => {
    const unknownAttribute = await compileCarnapMarkdown(`:::style{scope=all}
h1 { color: maroon; }
:::`);
    const nested = await compileCarnapMarkdown(`::::free-response{#essay_1}
Explain.

:::style
h1 { color: maroon; }
:::
::::`);

    expect(unknownAttribute.ok).toBe(false);
    expect(unknownAttribute.diagnostics.map((item) => item.code)).toContain(
      "invalid_style_attributes",
    );
    expect(nested.ok).toBe(false);
    expect(nested.diagnostics.map((item) => item.code)).toContain(
      "unsupported_directive",
    );
  });

  test("style directives link external stylesheets via src", async () => {
    const compiled =
      await compileCarnapMarkdown(`:::style{src="https://styles.example.test/theme.css"}
:::

:::style{reset src="/styles/slate.css"}
h1 { color: maroon; }
:::`);

    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    expect(compiled.artifact.cssHrefs).toEqual([
      "https://styles.example.test/theme.css",
      "/styles/slate.css",
    ]);
    expect(compiled.artifact.css).toBe("h1 { color: maroon; }");
    expect(compiled.artifact.cssReset).toBe(true);
  });

  test("style src accepts only https URLs and site-relative paths", async () => {
    const rejected = [
      "http://styles.example.test/theme.css",
      "//styles.example.test/theme.css",
      "javascript:alert(1)",
      "theme.css",
      "",
    ];

    for (const src of rejected) {
      const compiled = await compileCarnapMarkdown(`:::style{src="${src}"}
:::`);

      expect(compiled.ok).toBe(false);

      if (compiled.ok) {
        throw new Error(`Expected ${src} to be rejected.`);
      }

      expect(compiled.diagnostics.map((item) => item.code)).toContain(
        "invalid_style_src",
      );
    }
  });

  test("item links compile to relative resolver URLs everywhere", async () => {
    const compiled =
      await compileCarnapMarkdown(`Read [Chapter 2](item:chapter-2-id) and [the site](https://example.test).

::::multiple-choice{id="q1"}
Pick per [the rules](item:rules-id).

- [x] a | yes, see [notes](item:notes-id)
- [ ] b | no
::::`);

    expect(compiled.ok).toBe(true);

    if (!compiled.ok) {
      throw new Error("Expected successful compilation.");
    }

    const prose = compiled.artifact.document.nodes[0];
    const publicData = compiled.artifact.manifest[0]?.publicData as {
      options: readonly { html: string }[];
      promptHtml: string;
    };

    expect(prose?.kind === "markdown" ? prose.html : "").toContain(
      '<a href="../../go/chapter-2-id">Chapter 2</a>',
    );
    expect(prose?.kind === "markdown" ? prose.html : "").toContain(
      '<a href="https://example.test">the site</a>',
    );
    expect(publicData.promptHtml).toContain(
      '<a href="../../go/rules-id">the rules</a>',
    );
    expect(publicData.options[0]?.html).toContain(
      '<a href="../../go/notes-id">notes</a>',
    );
  });

  test("malformed item links are rejected", async () => {
    for (const target of ["item:", "item:!bang", "item:-leading-dash"]) {
      const compiled = await compileCarnapMarkdown(
        `A [broken](${target}) link.`,
      );

      expect(compiled.ok).toBe(false);

      if (compiled.ok) {
        throw new Error(`Expected ${target} to be rejected.`);
      }

      expect(compiled.diagnostics.map((item) => item.code)).toContain(
        "invalid_item_link",
      );
    }
  });

  test("item-link syntax inside a style body stays inert CSS", async () => {
    const compiled = await compileCarnapMarkdown(`:::style
a::after { content: "[x](item:!bang)"; }
:::`);

    expect(compiled.ok).toBe(true);
  });

  test("the sanitize schema keeps class attributes and nothing else new", async () => {
    // What emits classes today (GFM footnotes, the MathML post-pass) emits a
    // fixed set, so exercise the schema directly: inject hast properties on a
    // parsed paragraph the way a class-bearing construct would.
    const render = unified()
      .use(remarkParse)
      .use(() => (tree: Root) => {
        const paragraph = tree.children[0];

        if (paragraph !== undefined) {
          paragraph.data = {
            hProperties: {
              className: ["theorem", "numbered"],
              onClick: "alert(1)",
              style: "color: red",
            },
          };
        }
      })
      .use(remarkRehype)
      .use(rehypeSanitize, CONTENT_SANITIZE_SCHEMA)
      .use(rehypeStringify);
    const html = String(await render.process("A classed paragraph."));

    expect(html).toBe('<p class="theorem numbered">A classed paragraph.</p>');
  });
});

describe("content authoring permission", () => {
  test("a signed-in reader with no permission cannot create an item", async () => {
    await withStorage(async (_storage, env) => {
      const reader = await signIn(env, "reader@example.test");
      const response = await appRequest(
        createTestApp(),
        "/content",
        jsonRequest({ title: "Homework" }, reader),
        env,
      );
      const body = (await response.json()) as ErrorEnvelope;

      expect(response.status).toBe(403);
      expect(body.error.code).toBe("content_author_required");
    });
  });

  test("a reader with no permission cannot upload a revision", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "owner@example.test");
      const item = await createContent(env, author);
      const reader = await signIn(env, "uploader@example.test");
      const form = new FormData();

      form.set("csrfToken", reader.csrfToken);
      form.set(
        "sourceFile",
        new File([sampleSource()], "lesson.md", { type: "text/markdown" }),
      );

      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        {
          body: form,
          headers: { Cookie: reader.cookieHeader },
          method: "POST",
        },
        env,
      );

      // Refused for the permission, not for the ownership: the upload never
      // reaches the question of whose item it is.
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain("content_owner_required");
    });
  });

  test("the library offers no create bar to a reader who cannot write", async () => {
    await withStorage(async (_storage, env) => {
      const reader = await signIn(env, "browsing@example.test");
      const response = await appRequest(
        createTestApp(),
        "/content",
        { headers: { Accept: "text/html", Cookie: reader.cookieHeader } },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(200);
      expect(html).toContain("You do not have permission to write content.");
      expect(html).not.toContain("Create content item");
      // Nor a nav item pointing back at a library they cannot fill.
      expect(html).not.toContain('href="/content">Content');
    });
  });

  test("course staff may author with no capability granted", async () => {
    await withStorage(async (storage, env) => {
      // The arm that keeps an LTI-launched instructor working: their LMS hands
      // them a course, and no administrator ever visits the grants screen.
      const instructor = await signIn(env, "lti-instructor@example.test");
      const now = new Date().toISOString();

      await storage.stores.courses.create({
        createdAt: now,
        createdById: instructor.actorId,
        id: "course-staffed-by-launch",
        title: "Logic",
      });
      await storage.stores.courses.addMembership({
        courseId: "course-staffed-by-launch",
        createdAt: now,
        id: "membership-staffed-by-launch",
        role: "instructor",
        status: "active",
        userId: instructor.actorId,
      });

      const response = await appRequest(
        createTestApp(),
        "/content",
        jsonRequest({ title: "Week one" }, instructor),
        env,
      );

      expect(response.status).toBe(201);
    });
  });

  test("a student membership confers nothing", async () => {
    await withStorage(async (storage, env) => {
      const student = await signIn(env, "enrolled@example.test");
      const now = new Date().toISOString();

      await storage.stores.courses.create({
        createdAt: now,
        createdById: student.actorId,
        id: "course-with-a-student",
        title: "Logic",
      });
      await storage.stores.courses.addMembership({
        courseId: "course-with-a-student",
        createdAt: now,
        id: "membership-of-a-student",
        role: "student",
        status: "active",
        userId: student.actorId,
      });

      const response = await appRequest(
        createTestApp(),
        "/content",
        jsonRequest({ title: "Week one" }, student),
        env,
      );

      expect(response.status).toBe(403);
    });
  });
});

describe("content routes", () => {
  test("an author can create content and immutable revisions", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");
      const item = await createContent(env, author);
      const first = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource("q1") }, author),
        env,
      );
      const second = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource("q2") }, author),
        env,
      );
      const firstBody = (await first.json()) as ContentRevisionResponse;
      const secondBody = (await second.json()) as ContentRevisionResponse;

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(firstBody.revision.revisionNumber).toBe(1);
      expect(secondBody.revision.revisionNumber).toBe(2);
      expect(firstBody.revision.sourceText).toContain("q1");
      expect(secondBody.revision.sourceText).toContain("q2");
      expect(firstBody.revision.contentHash).not.toBe(
        secondBody.revision.contentHash,
      );
    });
  });

  test("the library lists the most recently changed item first", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "library-order@example.test");
      const older = await createContent(env, author);

      // Timestamps are milliseconds; keep each step on its own tick.
      await Bun.sleep(5);
      const newer = await createContent(env, author);

      expect(await listedIds(env, author)).toEqual([
        newer.item.id,
        older.item.id,
      ]);

      await Bun.sleep(5);
      const saved = await appRequest(
        createTestApp(),
        `/content/${older.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource() }, author),
        env,
      );

      expect(saved.status).toBe(201);
      // Saving is what counts as a change, so the edited item comes back up.
      expect(await listedIds(env, author)).toEqual([
        older.item.id,
        newer.item.id,
      ]);
    });
  });

  test("an author can upload a markdown file as a revision", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "upload-author@example.test");
      const item = await createContent(env, author);
      const form = new FormData();

      form.set("csrfToken", author.csrfToken);
      form.set(
        "sourceFile",
        new File([sampleSource("uploaded_q")], "lesson.md", {
          type: "text/markdown",
        }),
      );

      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        {
          body: form,
          headers: { Cookie: author.cookieHeader },
          method: "POST",
        },
        env,
      );
      const detailResponse = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );
      const detail = (await detailResponse.json()) as ContentDetailResponse;

      expect(response.status).toBe(303);
      expect(response.headers.get("Location")).toBe(
        `/content/${item.item.id}?revisionCreated=1`,
      );
      expect(detail.revisions).toHaveLength(1);

      // The listing names the revision; the uploaded text is read at its own
      // address, which is what keeps a listing from carrying every draft.
      const uploaded = await appRequest(
        createTestApp(),
        `/content/revisions/${detail.revisions[0]?.id}`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );
      const uploadedBody = (await uploaded.json()) as ContentRevisionResponse;

      expect(detail.revisions[0]?.sourceText).toBeUndefined();
      expect(uploadedBody.revision.sourceText).toContain("uploaded_q");
    });
  });

  test("an upload that does not compile opens the editor on it (gh #15)", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "broken-upload@example.test");
      const item = await createContent(env, author);
      const form = new FormData();
      const broken = [
        "# Broken",
        "",
        "::::multiple-choice{#q}",
        "Pick.",
        "",
        "- [x] a | A",
        "::::",
        "",
        ":::truth-table{#t}",
        "- P &&& Q",
        ":::",
      ].join("\n");

      form.set("csrfToken", author.csrfToken);
      form.set("details", "From my editor");
      form.set(
        "sourceFile",
        new File([broken], "lesson.md", { type: "text/markdown" }),
      );

      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        {
          body: form,
          headers: { Accept: "text/html", Cookie: author.cookieHeader },
          method: "POST",
        },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(400);
      // The file is in the editor, ready to fix, with the note it came with —
      expect(html).toContain('name="sourceText"');
      expect(html).toContain("- P &amp;&amp;&amp; Q");
      expect(html).toContain('value="From my editor"');
      // and every complaint is listed by line, not just the first.
      expect(html).toContain("<code>not_enough_options</code> line 3:");
      expect(html).toContain("<code>invalid_formula</code> line 10:");
    });
  });

  describe("creating an item from a file (gh #40)", () => {
    async function uploadItem(
      env: Env,
      author: LoginResult,
      file: File,
      title?: string,
    ): Promise<Response> {
      const form = new FormData();

      form.set("csrfToken", author.csrfToken);
      form.set("sourceFile", file);

      if (title !== undefined) {
        form.set("title", title);
      }

      return appRequest(
        createTestApp(),
        "/content",
        {
          body: form,
          headers: { Accept: "text/html", Cookie: author.cookieHeader },
          method: "POST",
        },
        env,
      );
    }

    test("a lesson file becomes an item named for it, with the file as its first revision", async () => {
      await withStorage(async (storage, env) => {
        const author = await login(env, "file-lesson@example.test");
        const response = await uploadItem(
          env,
          author,
          new File([sampleSource("from_file")], "Week 3 Truth tables.md", {
            type: "text/markdown",
          }),
        );
        const [item] = await storage.stores.content.listItemsForOwner(
          author.actorId,
        );

        expect(response.status).toBe(303);
        expect(response.headers.get("Location")).toBe(
          `/content/${item?.id}?created=1`,
        );
        expect(item?.title).toBe("Week 3 Truth tables");
        expect(item?.sourceFormat).toBe("markdown");

        const revisions = await storage.stores.content.listRevisionsForItem(
          item?.id ?? "",
        );

        expect(revisions).toHaveLength(1);
      });
    });

    test("an .mm0 file that only leaves things undeclared becomes a fragment", async () => {
      await withStorage(async (storage, env) => {
        const author = await login(env, "file-fragment@example.test");
        const upload = async (text: string): Promise<string | undefined> => {
          await uploadItem(env, author, new File([text], "rules.mm0"));

          const [item] = await storage.stores.content.listItemsForOwner(
            author.actorId,
          );

          return item?.sourceFormat;
        };

        expect(await upload("axiom k (p: wff): $ p $;\n")).toBe(
          "mm0-fragment",
        );
        // Wrong either way, so it is the theory it was most likely meant as.
        expect(await upload("axiom k (p: wff) $ p $;\n")).toBe("mm0");
      });
    });

    test("an .mm0 file becomes a theory, and a title typed in the form wins", async () => {
      await withStorage(async (storage, env) => {
        const author = await login(env, "file-theory@example.test");
        const theory = [
          "delimiter $ ( ) $;",
          "provable sort wff;",
          "term im (a b: wff): wff;",
          "infixr im: $->$ prec 25;",
          "axiom ax_k (a b: wff): $ a -> b -> a $;",
          "",
        ].join("\n");
        const response = await uploadItem(
          env,
          author,
          new File([theory], "implication.mm0", { type: "text/plain" }),
          "  Implication  ",
        );
        const [item] = await storage.stores.content.listItemsForOwner(
          author.actorId,
        );

        expect(response.status).toBe(303);
        expect(item?.title).toBe("Implication");
        expect(item?.sourceFormat).toBe("mm0");
      });
    });

    test("a file that does not compile opens the new item's editor on it", async () => {
      await withStorage(async (storage, env) => {
        const author = await login(env, "file-broken@example.test");
        const response = await uploadItem(
          env,
          author,
          new File([":::truth-table{#t}\n- P &&& Q\n:::\n"], "broken.md", {
            type: "text/markdown",
          }),
        );
        const html = await response.text();
        const [item] = await storage.stores.content.listItemsForOwner(
          author.actorId,
        );

        expect(response.status).toBe(400);
        // The item is made, as the create bar would make it, and empty —
        expect(item?.title).toBe("broken");
        expect(
          await storage.stores.content.listRevisionsForItem(item?.id ?? ""),
        ).toHaveLength(0);
        // and the file waits in its editor with the error by line.
        expect(html).toContain(`action="/content/${item?.id}/revisions/new"`);
        expect(html).toContain("- P &amp;&amp;&amp; Q");
        expect(html).toContain("<code>invalid_formula</code> line 2:");
      });
    });

    test("an empty file is refused before any item is made", async () => {
      await withStorage(async (storage, env) => {
        const author = await login(env, "file-empty@example.test");
        const response = await uploadItem(
          env,
          author,
          new File([], "empty.md", { type: "text/markdown" }),
        );
        const html = await response.text();

        expect(response.status).toBe(400);
        expect(html).toContain("The file you chose is empty.");
        expect(html).not.toContain("Content title must be");
        expect(
          await storage.stores.content.listItemsForOwner(author.actorId),
        ).toHaveLength(0);
      });
    });

    test("the library offers the upload beside the create bar", async () => {
      await withStorage(async (_storage, env) => {
        const author = await login(env, "file-library@example.test");
        const response = await appRequest(
          createTestApp(),
          "/content",
          { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
          env,
        );
        const html = await response.text();

        expect(html).toContain('data-dialog-target="content-upload-dialog"');
        expect(html).toContain('enctype="multipart/form-data"');
        expect(html).toContain('name="sourceFile"');
      });
    });
  });

  test("a revision carries the note the author saved with it", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "noting-author@example.test");
      const item = await createContent(env, author);
      const created = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest(
          {
            details: "Replaced the tautology example.",
            sourceText: sampleSource("noted_q"),
          },
          author,
        ),
        env,
      );
      const createdBody = (await created.json()) as ContentRevisionResponse;
      const page = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const pageHtml = await page.text();
      const revisionPage = await appRequest(
        createTestApp(),
        `/content/revisions/${createdBody.revision.id}`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const revisionHtml = await revisionPage.text();

      expect(created.status).toBe(201);
      expect(createdBody.revision.details).toBe(
        "Replaced the tautology example.",
      );
      // The note is how the list names the revision; the ordinal it used to
      // print is gone from the table entirely.
      expect(pageHtml).toContain("<th>Details</th>");
      expect(pageHtml).not.toContain("<th>Revision</th>");
      expect(pageHtml).toContain("Replaced the tautology example.");
      expect(revisionHtml).toContain("Replaced the tautology example.");
    });
  });

  test("the revisions table reads newest first", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "ordering-author@example.test");
      const item = await createContent(env, author);

      for (const [index, note] of [
        "The older note.",
        "The newer note.",
      ].entries()) {
        await appRequest(
          createTestApp(),
          `/content/${item.item.id}/revisions`,
          jsonRequest(
            { details: note, sourceText: sampleSource(`rev_${index}`) },
            author,
          ),
          env,
        );
      }

      const page = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const html = await page.text();

      // The revision anyone is looking for is nearly always the last one
      // saved, so it is the first row rather than the one at the bottom of a
      // list that only grows.
      expect(html.indexOf("The newer note.")).toBeGreaterThan(-1);
      expect(html.indexOf("The newer note.")).toBeLessThan(
        html.indexOf("The older note."),
      );
    });
  });

  test("a revision saved without a note says so rather than showing nothing", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "quiet-author@example.test");
      const item = await createContent(env, author);
      const created = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource("unnoted_q") }, author),
        env,
      );
      const createdBody = (await created.json()) as ContentRevisionResponse;
      const page = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const pageHtml = await page.text();

      expect(created.status).toBe(201);
      expect(createdBody.revision.details).toBe("");
      // A row still has to be clickable, so the empty case is worded.
      expect(pageHtml).toContain("No details given");
    });
  });

  test("an uploaded revision takes its note from the form", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "upload-noter@example.test");
      const item = await createContent(env, author);
      const form = new FormData();

      form.set("csrfToken", author.csrfToken);
      form.set("details", "  Imported from the shared drive.  ");
      form.set(
        "sourceFile",
        new File([sampleSource("upload_noted_q")], "lesson.md", {
          type: "text/markdown",
        }),
      );

      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        {
          body: form,
          headers: { Cookie: author.cookieHeader },
          method: "POST",
        },
        env,
      );
      const detailResponse = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );
      const detail = (await detailResponse.json()) as ContentDetailResponse;

      expect(response.status).toBe(303);
      // Stored trimmed: surrounding space in a note is never meaningful, and it
      // would make an empty-looking field a non-empty one.
      expect(detail.revisions[0]?.details).toBe(
        "Imported from the shared drive.",
      );
    });
  });

  test("the editor hands a typed note back when the source will not compile", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "retry-author@example.test");
      const item = await createContent(env, author);
      const form = new FormData();

      form.set("csrfToken", author.csrfToken);
      form.set("details", "Second attempt at the ID.");
      form.set(
        "sourceText",
        `::::multiple-choice{title="No id"}
Which sentence is a tautology?

- [x] excluded_middle | P or not P
::::`,
      );

      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions/new`,
        {
          body: form,
          headers: { Cookie: author.cookieHeader },
          method: "POST",
        },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(400);
      expect(html).toContain('value="Second attempt at the ID."');
    });
  });

  test("a note longer than the cap is refused", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "verbose-author@example.test");
      const item = await createContent(env, author);
      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest(
          {
            details: "x".repeat(501),
            sourceText: sampleSource("long_note_q"),
          },
          author,
        ),
        env,
      );
      const body = (await response.json()) as ErrorEnvelope;

      expect(response.status).toBe(400);
      expect(body.error.code).toBe("invalid_content_details");
    });
  });

  test("a revision's note can be reworded from its row", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "rewording-author@example.test");
      const item = await createContent(env, author);
      const created = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest(
          { details: "Frist draft.", sourceText: sampleSource("reworded_q") },
          author,
        ),
        env,
      );
      const revision = ((await created.json()) as ContentRevisionResponse)
        .revision;
      const before = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const beforeHtml = await before.text();

      // The row's edit control opens a dialog that posts the note back,
      // prefilled with what is there now.
      expect(beforeHtml).toContain(
        `data-dialog-target="details-${revision.id}"`,
      );
      expect(beforeHtml).toContain(
        `action="/content/revisions/${revision.id}/details"`,
      );
      expect(beforeHtml).toContain('value="Frist draft."');

      const form = new FormData();

      form.set("csrfToken", author.csrfToken);
      form.set("details", "  First draft.  ");

      const response = await appRequest(
        createTestApp(),
        `/content/revisions/${revision.id}/details`,
        {
          body: form,
          headers: { Cookie: author.cookieHeader },
          method: "POST",
        },
        env,
      );

      expect(response.status).toBe(303);
      expect(response.headers.get("Location")).toBe(
        `/content/${item.item.id}?detailsUpdated=1`,
      );

      const after = await appRequest(
        createTestApp(),
        `/content/revisions/${revision.id}`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );
      const afterBody = (await after.json()) as ContentRevisionResponse;

      // Trimmed as a new revision's note is, and nothing else moves: the
      // revision is the same text under the same hash.
      expect(afterBody.revision.details).toBe("First draft.");
      expect(afterBody.revision.contentHash).toBe(revision.contentHash);
      expect(afterBody.revision.sourceText).toBe(revision.sourceText);
    });
  });

  test("a reworded note is checked as a new one is", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "long-rewording@example.test");
      const item = await createContent(env, author);
      const created = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource("long_reword_q") }, author),
        env,
      );
      const { revision } = (await created.json()) as ContentRevisionResponse;

      for (const details of ["x".repeat(501), 42]) {
        const response = await appRequest(
          createTestApp(),
          `/content/revisions/${revision.id}/details`,
          jsonRequest({ details }, author),
          env,
        );
        const body = (await response.json()) as ErrorEnvelope;

        expect(response.status).toBe(400);
        expect(body.error.code).toBe("invalid_content_details");
      }
    });
  });

  test("a revision's note is its owner's alone to reword", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "note-owner@example.test");
      const other = await login(env, "note-stranger@example.test");
      const item = await createContent(env, author);
      const created = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest(
          { details: "Mine.", sourceText: sampleSource("owned_note_q") },
          author,
        ),
        env,
      );
      const { revision } = (await created.json()) as ContentRevisionResponse;
      const response = await appRequest(
        createTestApp(),
        `/content/revisions/${revision.id}/details`,
        jsonRequest({ details: "Yours now." }, other),
        env,
      );
      const body = (await response.json()) as ErrorEnvelope;

      // The miss an id that names nothing gets, as for sharing.
      expect(response.status).toBe(404);
      expect(body.error.code).toBe("content_revision_not_found");
    });
  });

  test("an item can be renamed from its library row", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "renaming-author@example.test");
      const item = await createContent(env, author);
      const before = await appRequest(
        createTestApp(),
        "/content",
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const beforeHtml = await before.text();

      // The row's pen opens a dialog that posts the title back, prefilled
      // with what is there now.
      expect(beforeHtml).toContain(
        `data-dialog-target="title-${item.item.id}"`,
      );
      expect(beforeHtml).toContain(`action="/content/${item.item.id}/title"`);
      expect(beforeHtml).toContain('value="Truth tables"');

      const form = new FormData();

      form.set("csrfToken", author.csrfToken);
      form.set("title", "  Truth tables, week 2  ");

      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/title`,
        {
          body: form,
          headers: { Cookie: author.cookieHeader },
          method: "POST",
        },
        env,
      );

      expect(response.status).toBe(303);
      expect(response.headers.get("Location")).toBe("/content?renamed=1");

      const after = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );

      // Trimmed as a new item's title is.
      expect(((await after.json()) as ContentItemResponse).item.title).toBe(
        "Truth tables, week 2",
      );

      const library = await appRequest(
        createTestApp(),
        "/content?renamed=1",
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );

      expect(await library.text()).toContain("Content item renamed.");
    });
  });

  test("a lesson's library row copies a link the compiler reads as the item", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "link-copier@example.test");
      const lessonResponse = await appRequest(
        createTestApp(),
        "/content",
        jsonRequest({ title: "Logic [draft] \\ two" }, author),
        env,
      );
      const lesson = (await lessonResponse.json()) as ContentItemResponse;

      await appRequest(
        createTestApp(),
        "/content",
        jsonRequest({ sourceFormat: "mm0", title: "Implication" }, author),
        env,
      );

      const library = await appRequest(
        createTestApp(),
        "/content",
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const html = await library.text();
      // The title is the link text, with the brackets and backslash that would
      // end or escape it early escaped.
      const copied = `[Logic \\[draft\\] \\\\ two](item:${lesson.item.id})`;

      expect(html).toContain(`data-copy-text="${copied}"`);
      expect(html).toContain(
        'aria-label="Copy a link to Logic [draft] \\ two for a lesson"',
      );
      // A theory is named by a revision's address, not an item link, so its
      // row offers none.
      expect(html.match(/data-copy-text=/g)).toHaveLength(1);

      // Pasted into a lesson, it is the item link, reading as the title.
      const compiled = await compileCarnapMarkdown(`See ${copied}.`);

      if (!compiled.ok) {
        throw new Error("Expected successful compilation.");
      }

      const prose = compiled.artifact.document.nodes[0];

      expect(prose?.kind === "markdown" ? prose.html : "").toContain(
        `<a href="../../go/${lesson.item.id}">Logic [draft] \\ two</a>`,
      );
    });
  });

  test("a new title is checked as a new item's is", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "long-renaming@example.test");
      const item = await createContent(env, author);

      for (const title of ["   ", "x".repeat(201), 42]) {
        const response = await appRequest(
          createTestApp(),
          `/content/${item.item.id}/title`,
          jsonRequest({ title }, author),
          env,
        );
        const body = (await response.json()) as ErrorEnvelope;

        expect(response.status).toBe(400);
        expect(body.error.code).toBe("invalid_content_title");
      }
    });
  });

  test("an item is its owner's alone to rename", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "title-owner@example.test");
      const other = await login(env, "title-stranger@example.test");
      const item = await createContent(env, author);
      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/title`,
        jsonRequest({ title: "Yours now" }, other),
        env,
      );
      const body = (await response.json()) as ErrorEnvelope;

      // The miss an id that names nothing gets, as for archiving.
      expect(response.status).toBe(404);
      expect(body.error.code).toBe("content_item_not_found");
    });
  });

  test("the same source cannot be saved a second time under one item", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "repeat-author@example.test");
      const item = await createContent(env, author);
      const first = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource("repeat_q") }, author),
        env,
      );
      // Same text, different note. The (item, hash) index refuses this, and
      // before the check it refused it as an unhandled 500.
      const second = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest(
          {
            details: "Only the note is new.",
            sourceText: sampleSource("repeat_q"),
          },
          author,
        ),
        env,
      );
      const secondBody = (await second.json()) as ErrorEnvelope;

      expect(first.status).toBe(201);
      expect(second.status).toBe(400);
      expect(secondBody.error.code).toBe("duplicate_content_revision");
    });
  });

  test("content libraries are owner scoped", async () => {
    await withStorage(async (_storage, env) => {
      const firstAuthor = await login(env, "first@example.test");
      const secondAuthor = await login(env, "second@example.test");
      const item = await createContent(env, firstAuthor);
      const blocked = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Cookie: secondAuthor.cookieHeader } },
        env,
      );

      // Not yours is not there: an author holding somebody else's id learns
      // nothing from asking, which is the same answer a lesson's src= gets.
      expect(blocked.status).toBe(404);
    });
  });

  test("revision pages embed the compiled document with author styles", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "styled-author@example.test");
      const stranger = await login(env, "stranger@example.test");
      const item = await createContent(env, author);
      const revisionResponse = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest(
          {
            sourceText: `:::style
h1 { color: maroon; }
:::

${sampleSource("styled_doc")}`,
          },
          author,
        ),
        env,
      );
      const revision =
        (await revisionResponse.json()) as ContentRevisionResponse;
      const documentUrl = `/content/revisions/${revision.revision.id}/document`;
      const page = await appRequest(
        createTestApp(),
        `/content/revisions/${revision.revision.id}`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const pageHtml = await page.text();
      const documentResponse = await appRequest(
        createTestApp(),
        documentUrl,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );
      const documentHtml = await documentResponse.text();
      const blocked = await appRequest(
        createTestApp(),
        documentUrl,
        { headers: { Cookie: stranger.cookieHeader } },
        env,
      );

      expect(revisionResponse.status).toBe(201);
      // The page hosts the iframe; the fullscreen link opens the same URL,
      // without the marker that tells the document it sits in a frame of ours.
      expect(page.status).toBe(200);
      expect(pageHtml).toContain(`src="${documentUrl}?appframe=1"`);
      expect(pageHtml).toContain(`href="${documentUrl}"`);
      expect(pageHtml).toContain('target="_blank"');
      // The document carries the compiled markup and the author stylesheet
      // as a separate style element after the defaults, which it links rather
      // than carries — so the link is what the author's rules come after.
      expect(documentResponse.status).toBe(200);
      expect(documentHtml).toContain(
        'data-component="carnap-multiple-choice"',
      );
      expect(documentHtml).toContain("maroon");
      expect(documentHtml.indexOf("maroon")).toBeGreaterThan(
        documentHtml.indexOf(CONTENT_STYLE_SHEET.href),
      );
      expect(blocked.status).toBe(404);
    });
  });

  // gh #8: the served document carries its reader's setting, since the
  // widgets inside it read it from their own document's root.
  test("a served document carries its reader's single-key setting", async () => {
    await withStorage(async ({ stores }, env) => {
      const author = await login(env, "keys-author@example.test");
      const item = await createContent(env, author);
      const revision = (await (
        await appRequest(
          createTestApp(),
          `/content/${item.item.id}/revisions`,
          jsonRequest({ sourceText: sampleSource("keys_doc") }, author),
          env,
        )
      ).json()) as ContentRevisionResponse;
      const documentHtml = async () =>
        (
          await appRequest(
            createTestApp(),
            `/content/revisions/${revision.revision.id}/document`,
            { headers: { Cookie: author.cookieHeader } },
            env,
          )
        ).text();

      expect(await documentHtml()).not.toContain("data-single-key-shortcuts");

      await stores.users.updateProfile(
        author.actorId,
        { locale: null, name: null, singleKeyShortcuts: false },
        "2026-01-04T00:00:00.000Z",
      );

      expect(await documentHtml()).toContain(
        'data-single-key-shortcuts="off"',
      );
    });
  });

  test("a revision page is its document and its source, named by its note", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "noting-author@example.test");
      const item = await createContent(env, author);
      const noted = (await (
        await appRequest(
          createTestApp(),
          `/content/${item.item.id}/revisions`,
          jsonRequest(
            {
              details: "Rewrote the second exercise.",
              sourceText: sampleSource("noted_rev"),
            },
            author,
          ),
          env,
        )
      ).json()) as ContentRevisionResponse;
      const unnoted = (await (
        await appRequest(
          createTestApp(),
          `/content/${item.item.id}/revisions`,
          jsonRequest({ sourceText: sampleSource("unnoted_rev") }, author),
          env,
        )
      ).json()) as ContentRevisionResponse;
      const notedPage = await appRequest(
        createTestApp(),
        `/content/revisions/${noted.revision.id}`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const html = await notedPage.text();
      const unnotedPage = await appRequest(
        createTestApp(),
        `/content/revisions/${unnoted.revision.id}`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const unnotedHtml = await unnotedPage.text();

      expect(notedPage.status).toBe(200);
      // The author's note names the page — in the trail and in the tab. It is
      // what tells two revisions apart; "Content revision" is only what every
      // page here is, and so is what a revision saved without a note falls
      // back to.
      expect(html).toContain("Rewrote the second exercise.");
      expect(html).toContain(
        "<title>Rewrote the second exercise. · Carnap</title>",
      );
      expect(html).not.toContain("Content revision");
      expect(unnotedHtml).toContain(
        "<title>Content revision · Carnap</title>",
      );
      // Two views of one revision rather than a record card above a pair of
      // columns: the switch rides in the shell's header row. The page opens
      // showing both, and where there is room for only one it is the compiled
      // document — what the revision is for — that shows.
      expect(html).not.toContain("Revision record");
      expect(html).toContain("data-split-switch");
      expect(html).toContain('data-mode="split"');
      expect(html).toContain('data-narrow-view="content"');
      expect(html.indexOf("data-split-switch")).toBeLessThan(
        html.indexOf("data-split-view"),
      );
    });
  });

  function editorForm(login: LoginResult, fields: Record<string, string>) {
    return {
      body: new URLSearchParams({ csrfToken: login.csrfToken, ...fields }),
      headers: {
        Accept: "text/html",
        Cookie: login.cookieHeader,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      method: "POST",
    } satisfies RequestInit;
  }

  test("the editor marks a warning as one before the browser's compile runs", async () => {
    // The list's own colour is red. A warning used to arrive unclassed from
    // the server and stay red until the preview bundle recompiled the source
    // and repainted it — a flash of the wrong colour, and the wrong colour
    // for good with scripts off.
    await withStorage(async (_storage, env) => {
      const author = await login(env, "warned-author@example.test");
      const item = await createContent(env, author);
      // A goal binder that shadows the language: told, not stopped.
      const sourceText = `${FORALLX_THEORY_BLOCK}\n\n:::aufbau-proof-fitch{system="forallx" id="g1" points="1"}\nProve it.\n\ntheorem mp (a b: wff): $ a ⊢ a $;\n----\na → a    :ax\n:::\n`;
      const saved = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText }, author),
        env,
      );

      expect(saved.status).toBe(201);

      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions/new`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(200);
      expect(html).toContain('<li class="warning">');
      expect(html).toContain("goal_binder_shadows_variable");
    });
  });

  test("the editor pairs the source field with a compiled preview", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "editor@example.test");
      const item = await createContent(env, author);
      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions/new`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(200);
      expect(html).toContain('name="sourceText"');
      expect(html).toContain("Create revision");
      // The sample source arrives already compiled inside the preview
      // iframe's srcdoc, attribute-escaped by the JSX encoder; from there
      // the preview bundle keeps it current as the author types.
      expect(html).toContain("srcdoc=");
      expect(html).toContain(
        "data-component=&quot;carnap-multiple-choice&quot;",
      );
      expect(html).toContain('src="/assets/editor-preview.js"');
      // The view switch ships in the markup, opened on both columns (its
      // bundle reveals it); where there is room for only one it is the
      // editor — the column this page is for — that shows.
      expect(html).toContain("data-split-switch");
      expect(html).toContain('data-mode="split"');
      expect(html).toContain('data-narrow-view="rail"');
      // And it rides in the shell's header row, ahead of the split: below the
      // breakpoint the split hides whichever column is not showing, so a
      // switch inside either column would take itself off screen the moment
      // it was used.
      expect(html).toContain('<div class="page-header">');
      expect(html.indexOf("data-split-switch")).toBeLessThan(
        html.indexOf("data-split-view"),
      );
    });
  });

  test("the editor offers a way out that does not save", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "editor@example.test");
      const item = await createContent(env, author);
      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions/new`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const html = await response.text();

      // Back to the item the revision would have joined — the same place the
      // breadcrumb goes, and never the POST route the form saves through.
      expect(html).toContain(
        `<a class="button ghost" href="/content/${item.item.id}">Cancel</a>`,
      );
    });
  });

  test("the editor starts from the latest revision's source", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "editor@example.test");
      const item = await createContent(env, author);
      await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource("first_rev") }, author),
        env,
      );
      await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource("second_rev") }, author),
        env,
      );
      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions/new`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(200);
      expect(html).toContain("second_rev");
      expect(html).not.toContain("first_rev");
    });
  });

  test("saving invalid source reports diagnostics without saving", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "editor@example.test");
      const item = await createContent(env, author);
      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions/new`,
        editorForm(author, { sourceText: "<strong>unsafe</strong>" }),
        env,
      );
      const html = await response.text();

      // The re-rendered editor compiles the rejected source server-side, so
      // the diagnostics show even before the preview bundle loads.
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(html).toContain("unsafe_raw_html");
      expect(html).toContain('name="sourceText"');

      const detailResponse = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );
      const detail = (await detailResponse.json()) as ContentDetailResponse;

      expect(detail.revisions).toHaveLength(0);
    });
  });

  test("the editor creates a revision and redirects to the item", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "editor@example.test");
      const item = await createContent(env, author);
      const response = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions/new`,
        editorForm(author, { sourceText: sampleSource() }),
        env,
      );

      expect(response.status).toBe(303);
      expect(response.headers.get("Location")).toBe(
        `/content/${item.item.id}?revisionCreated=1`,
      );

      const detailResponse = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );
      const detail = (await detailResponse.json()) as ContentDetailResponse;

      expect(detail.revisions).toHaveLength(1);
    });
  });
});

describe("content source downloads", () => {
  test("a revision downloads as the Markdown it was saved from", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "downloading-author@example.test");
      const item = await createContent(env, author);
      const created = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest(
          {
            details: "Second question reworded",
            sourceText: sampleSource("downloaded_q"),
          },
          author,
        ),
        env,
      );
      const createdBody = (await created.json()) as ContentRevisionResponse;
      const response = await appRequest(
        createTestApp(),
        `/content/revisions/${createdBody.revision.id}/source`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );
      const disposition = response.headers.get("Content-Disposition") ?? "";

      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe(
        "text/markdown; charset=utf-8",
      );
      // The source itself, byte for byte: what comes back has to compile to the
      // revision it came from, so nothing may be rendered, wrapped, or trimmed
      // on the way out.
      expect(await response.text()).toBe(sampleSource("downloaded_q"));
      // Named for the item and the author's own note, and stamped with when the
      // revision was saved rather than when it was fetched.
      expect(disposition).toContain(
        `filename="Truth tables - Second question reworded - ${createdBody.revision.createdAt.slice(0, 10)} `,
      );
      expect(disposition).toContain('.md"');
    });
  });

  test("a revision of somebody else's item does not download, and does not admit it exists", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "owner-of-source@example.test");
      const item = await createContent(env, author);
      const created = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource("private_q") }, author),
        env,
      );
      const createdBody = (await created.json()) as ContentRevisionResponse;
      const stranger = await login(env, "stranger-to-source@example.test");
      const response = await appRequest(
        createTestApp(),
        `/content/revisions/${createdBody.revision.id}/source`,
        { headers: { Cookie: stranger.cookieHeader } },
        env,
      );
      const invented = await appRequest(
        createTestApp(),
        "/content/revisions/no-such-revision-at-all/source",
        { headers: { Cookie: stranger.cookieHeader } },
        env,
      );

      // The request id is the one thing that may differ between two answers:
      // it is minted per request and says nothing about what was asked for.
      const anonymized = (body: string): string =>
        body.replace(/"requestId":"[^"]*"/, '"requestId":"-"');
      const refused = anonymized(await response.text());

      // A miss rather than a refusal, and the *same* miss a made-up id gets:
      // a 403, or two 404s carrying different error codes, would confirm that
      // the id names something — one guess at a time. This is the answer a
      // lesson's src= has always had, now given to every way of asking.
      expect(response.status).toBe(404);
      expect(invented.status).toBe(404);
      expect(refused).toBe(anonymized(await invented.text()));
      expect(refused).not.toContain("Choose the tautology.");
    });
  });

  test("the library lists items without a download; the source is a revision's", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "library-downloader@example.test");
      const item = await createContent(env, author);
      await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest({ sourceText: sampleSource("newer_q") }, author),
        env,
      );

      const page = await appRequest(
        createTestApp(),
        "/content",
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const html = await page.text();

      expect(page.status).toBe(200);
      expect(html).toContain(`href="/content/${item.item.id}"`);
      // An item is a title over a history, and "its source" would have to
      // mean the newest revision by a rule the page could not show; the
      // downloads are on the item's page, one per revision.
      expect(html).not.toContain('/source"');
      expect(html).not.toContain("Download the source of");
    });
  });

  test("the item page offers every revision's source", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "revision-downloader@example.test");
      const item = await createContent(env, author);
      const first = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest(
          { details: "The older note", sourceText: sampleSource("rev_one") },
          author,
        ),
        env,
      );
      const second = await appRequest(
        createTestApp(),
        `/content/${item.item.id}/revisions`,
        jsonRequest(
          { details: "The newer note", sourceText: sampleSource("rev_two") },
          author,
        ),
        env,
      );
      const firstBody = (await first.json()) as ContentRevisionResponse;
      const secondBody = (await second.json()) as ContentRevisionResponse;
      const page = await appRequest(
        createTestApp(),
        `/content/${item.item.id}`,
        { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
        env,
      );
      const html = await page.text();

      // A history is downloadable revision by revision: an author reaching back
      // for the version before last is why the page lists them at all.
      expect(html).toContain(
        `href="/content/revisions/${firstBody.revision.id}/source"`,
      );
      expect(html).toContain(
        `href="/content/revisions/${secondBody.revision.id}/source"`,
      );
      // Each named by the note its row is named by, so the links are told apart
      // by a reader who cannot see which row they sit in.
      expect(html).toContain("Download the source of The newer note");
    });
  });
});
