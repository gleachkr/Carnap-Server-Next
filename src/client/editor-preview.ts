/**
 * Live preview for the revision editor. This bundle runs the *same* compiler,
 * exercise renderer, and content-document builder the server uses, so what
 * the author sees while typing is byte-for-byte what a saved revision's
 * document route will serve. Edits recompile after a short pause and replace
 * the preview iframe's srcdoc; diagnostics render under the textarea.
 *
 * On narrow viewports the two columns are two views of the page rather than
 * two columns, and the shared split-view switch (set up here, because this is
 * the bundle the editor loads) is what moves between them.
 */

import type { CompileResult } from "@aufbau/compiler";
import type { EditorView } from "@codemirror/view";
import { raw } from "hono/html";
import type { CompileMarkdownResult } from "../worker/application/content/compiler";
import { compileCarnapMarkdown } from "../worker/application/content/compiler";
import type { CompilerDiagnostic } from "../worker/application/content/diagnostics";
import { compileTheorySource } from "../worker/application/content/mm0";
import { compileProse } from "../worker/application/content/prose";
import {
  componentAssetsForArtifact,
  exerciseHydrationForArtifact,
  renderCompiledContent,
} from "../worker/application/content/renderer";
import type { CompiledContentArtifact } from "../worker/domain/content";
import { proofTheoryText } from "../worker/exercise-kit/proof/formulas";
import { proofTextOf } from "../worker/exercise-kit/proof/proof-text";
import {
  AUFBAU_PROOF_KIND,
  type AufbauProofPublicData,
  isAufbauProofPublicData,
} from "../worker/exercises/aufbau-proof/types";
import {
  AUFBAU_PROOF_FITCH_KIND,
  isAufbauProofFitchPublicData,
} from "../worker/exercises/aufbau-proof-fitch/types";
import {
  AUFBAU_PROOF_LEMMON_KIND,
  isAufbauProofLemmonPublicData,
} from "../worker/exercises/aufbau-proof-lemmon/types";
import {
  AUFBAU_PROOF_MONTAGUE_KIND,
  isAufbauProofMontaguePublicData,
} from "../worker/exercises/aufbau-proof-montague/types";
import {
  AUFBAU_PROOF_PRAWITZ_KIND,
  isAufbauProofPrawitzPublicData,
} from "../worker/exercises/aufbau-proof-prawitz/types";
import {
  AUFBAU_PROOF_TREE_KIND,
  isAufbauProofTreePublicData,
} from "../worker/exercises/aufbau-proof-tree/types";
import {
  formatMessage,
  resolveMessage,
  splitAtValue,
  stringsResolver,
  type Translator,
  VALUE,
} from "../worker/i18n/translator";
import { hostedTheoryRevisionId } from "../worker/logic/theories";
import {
  artifactDocumentProps,
  contentDocumentHtml,
} from "../worker/web/content-document";
import {
  EDITOR_UI_STRINGS_ATTRIBUTE,
  type EditorUiStrings,
  payloadTranslator,
} from "../worker/web/ui-strings";
import { singleKeyShortcutsOn } from "./components/shortcut-keys";
import { createMarkdownEditor, showDiagnostics } from "./markdown-editor";
import { loadProofCompiler, readCompileResult } from "./proof-compiler";
import { setUpSplitView } from "./split-view";
import { warnBeforeDiscarding } from "./unsaved-changes";

const DEBOUNCE_MS = 250;

/**
 * The engine's complaint about a proof with no lines. Since 0.0.10 the engine
 * goes on to name the theorem and the phase; `readCompileResult` keeps only
 * the headline, and this is it. Benign at authoring time — the student
 * supplies the proof — so a check whose only complaint is this has nothing
 * to say.
 */
const EMPTY_PROOF_MESSAGE = "proof block is empty";

/**
 * The first problem a compile reports, read the way the widgets read it — so
 * the engine's warnings, which a clean compile now carries too, cannot stand
 * in for the error an author needs to see.
 *
 * An undeclared token is named. The engine's headline, "unknown token in math
 * string", is the same whichever token it was, and the usual one is a
 * variable the theorem forgot to bind: `tv` in `∀ tv` wants `{tv: var}`, and
 * nothing short of the engine can know `tv` was meant as a variable at all.
 */
function firstProblem(
  result: CompileResult,
  strings: ProofCheckStrings,
): string | null {
  const [first] = readCompileResult(result).problems;

  if (first?.token !== undefined) {
    return formatMessage(strings.unknownToken, { token: first.token });
  }

  return first?.message ?? null;
}

/**
 * Wording for the author-only engine checks, from this page's strings payload
 * with English fallbacks — the same `?? "English"` discipline the inline
 * enhancement scripts use, so a page cached from before the payload existed
 * still reads sensibly.
 */
type ProofCheckStrings = EditorUiStrings["proofChecks"];

function proofCheckStrings(): ProofCheckStrings {
  const fromPage = editorStrings().proofChecks;

  return {
    notVerified: fromPage?.notVerified || "not verified",
    result: fromPage?.result || "line {line}: {id} — {status}",
    unreadableStarter:
      fromPage?.unreadableStarter ||
      "the proof engine could not read this starter",
    unreadableTheory:
      fromPage?.unreadableTheory ||
      "the proof engine could not read this theory or goal",
    unknownToken:
      fromPage?.unknownToken ||
      "“{token}” is not declared — if it is a variable or a name, bind it in the theorem",
  };
}

/**
 * One thing an engine check found worth saying about an exercise. A check
 * that passes says nothing, as the compiler's own diagnostics do: an empty
 * list is the all-clear.
 */
interface ProofCheck {
  readonly id: string;
  /** Where the exercise's directive opens, so the author can find it. */
  readonly line: number | undefined;
  readonly message: string;
}

/**
 * Run the Aufbau engine over each linear proof exercise's frozen theory +
 * starter, exactly as a student's browser would — so an author sees a
 * malformed theory or a starter that does not yet verify while writing. A
 * partial starter may fail on purpose, so this warns and never refuses the
 * save; an empty one is the usual case and passes.
 *
 * A playground has no goal to verify against: its theory carries no
 * `theorem playground`, and the goal is derived from whatever the student
 * proves. Checked here, the engine would answer "extra proof block with no
 * matching theorem" against every one of them.
 */
async function proofChecksFor(
  artifact: CompiledContentArtifact,
  lines: ReadonlyMap<string, number>,
  strings: ProofCheckStrings,
): Promise<ProofCheck[]> {
  const proofs = artifact.manifest.filter(
    (item): item is typeof item & { publicData: AufbauProofPublicData } =>
      item.kind === AUFBAU_PROOF_KIND &&
      isAufbauProofPublicData(item.publicData) &&
      item.publicData.playground !== true,
  );

  if (proofs.length === 0) {
    return [];
  }

  const compiler = await loadProofCompiler();

  return proofs.flatMap((proof) => {
    const { goalName, mm0, starterBody } = proof.publicData;
    const line = lines.get(proof.id);
    try {
      const result = compiler.compile(
        mm0,
        proofTextOf(goalName, starterBody),
      );

      if (readCompileResult(result).certificate !== null) {
        return [];
      }

      const message = firstProblem(result, strings) ?? strings.notVerified;

      return message === EMPTY_PROOF_MESSAGE
        ? []
        : [{ id: proof.id, line, message }];
    } catch {
      // Malformed source can make the compiler throw instead of reporting a
      // diagnostic; keep the preview alive with a generic note.
      return [{ id: proof.id, line, message: strings.unreadableStarter }];
    }
  });
}

/** What the goal check reads off any of the three structured proof kinds. */
interface GoalCheckData {
  readonly goalName: string;
  readonly mm0?: string;
  readonly playground?: boolean;
  readonly source?: string;
}

/**
 * Author-check each tree, Fitch, Montague, Lemmon and Prawitz proof exercise.
 * None has an engine-text starter to verify (a line-by-line starter is
 * surface text in the widget's own shape), so we confirm the frozen theory +
 * goal *declare cleanly*: compile an empty body and treat the benign "proof
 * block is empty" as success (the theory and goal parsed; the student
 * supplies the proof). Any other diagnostic is a real theory or goal problem
 * the author should see. A playground declares no goal and is left out, as above.
 */
async function goalChecksFor(
  artifact: CompiledContentArtifact,
  lines: ReadonlyMap<string, number>,
  strings: ProofCheckStrings,
): Promise<ProofCheck[]> {
  const goals = artifact.manifest.filter(
    (item): item is typeof item & { publicData: GoalCheckData } =>
      ((item.kind === AUFBAU_PROOF_TREE_KIND &&
        isAufbauProofTreePublicData(item.publicData)) ||
        (item.kind === AUFBAU_PROOF_FITCH_KIND &&
          isAufbauProofFitchPublicData(item.publicData)) ||
        (item.kind === AUFBAU_PROOF_MONTAGUE_KIND &&
          isAufbauProofMontaguePublicData(item.publicData)) ||
        (item.kind === AUFBAU_PROOF_LEMMON_KIND &&
          isAufbauProofLemmonPublicData(item.publicData)) ||
        (item.kind === AUFBAU_PROOF_PRAWITZ_KIND &&
          isAufbauProofPrawitzPublicData(item.publicData))) &&
      item.publicData.playground !== true,
  );

  if (goals.length === 0) {
    return [];
  }

  const compiler = await loadProofCompiler();

  return goals.flatMap((goal) => {
    const { goalName } = goal.publicData;
    const { mm0 } = proofTheoryText(goal.publicData);
    const line = lines.get(goal.id);
    try {
      const result = compiler.compile(mm0, proofTextOf(goalName, ""));
      const message = firstProblem(result, strings);

      return result.ok === true ||
        message === null ||
        message === EMPTY_PROOF_MESSAGE
        ? []
        : [{ id: goal.id, line, message }];
    } catch {
      return [{ id: goal.id, line, message: strings.unreadableTheory }];
    }
  });
}

function renderProofChecks(
  host: HTMLElement,
  checks: readonly ProofCheck[],
  strings: ProofCheckStrings,
): void {
  host.querySelector(".proof-checks")?.remove();

  if (checks.length === 0) {
    return;
  }

  const list = document.createElement("ul");
  list.className = "proof-checks";

  for (const check of checks) {
    const entry = document.createElement("li");
    const code = document.createElement("code");
    code.textContent = check.id;
    // Whole sentence, split around the id, so the dash and the word order are
    // the translator's to place — see the diagnostics list below.
    const [before, after] = splitAtValue(
      formatMessage(strings.result, {
        id: VALUE,
        // The compile that made the artifact placed every exercise in it; the
        // "?" only answers the map lookup's type.
        line: check.line ?? "?",
        status: check.message,
      }),
    );
    entry.append(before, code, after);
    list.append(entry);
  }

  host.append(list);
}

function renderDiagnostics(
  host: HTMLElement,
  diagnostics: readonly CompilerDiagnostic[],
): void {
  host.replaceChildren();

  if (diagnostics.length === 0) {
    return;
  }

  const list = document.createElement("ul");
  list.className = "diagnostics";
  const strings = editorStrings();
  const template = strings.diagnostic ?? "{code} line {line}: {message}";
  // Each diagnostic's own sentence is looked up in the payload the server
  // resolved for this page; a miss leaves the English the compiler emitted.
  const resolve = stringsResolver(strings.diagnostics ?? {});

  for (const item of diagnostics) {
    const entry = document.createElement("li");
    // Errors are unclassed: red is the list's own colour, so only the
    // exception needs saying.
    if (item.severity === "warning") {
      entry.className = "warning";
    }
    const code = document.createElement("code");
    code.textContent = item.code;
    // The same whole sentence the server-rendered list uses, split around the
    // element that shows the code — so both halves of the editor agree and a
    // translator can put the code wherever the sentence needs it.
    const [before, after] = splitAtValue(
      formatMessage(template, {
        code: VALUE,
        line: item.line,
        message: resolveMessage(item, resolve),
      }),
    );
    entry.append(before, code, after);
    list.append(entry);
  }

  host.append(list);
}

/**
 * The editor's server-resolved strings, from the payload the revision-editor page
 * emits next to this bundle's `<script>`. Missing or unparsable means English
 * fallbacks, never a broken list.
 */
function editorStrings(): Partial<EditorUiStrings> {
  const element = document.querySelector(`[${EDITOR_UI_STRINGS_ATTRIBUTE}]`);

  if (element === null) {
    return {};
  }

  try {
    return JSON.parse(
      element.textContent || "{}",
    ) as Partial<EditorUiStrings>;
  } catch (_error) {
    return {};
  }
}

/**
 * The translator this bundle renders the preview document with — the words and
 * the language, both out of the one payload the server sent.
 *
 * This is the whole reason the payload carries a locale. The rebuild used to
 * word itself with `passthroughTranslator` (source English) while taking its
 * `lang` from `document.documentElement`, so a German author's first keystroke
 * turned the preview English underneath an unchanged `lang="de"`. Carrying both
 * on one object makes that state unrepresentable: no strings means no locale
 * either, and English prose correctly declares itself English.
 *
 * Resolved once — the payload is inert, and the rebuild runs on every edit.
 */
let preview: Translator | null = null;

function previewTranslator(): Translator {
  if (preview === null) {
    const strings = editorStrings().preview;

    preview = payloadTranslator(
      strings?.strings ?? {},
      // No payload at all (a page cached from before one existed) means no
      // translations, and what the widgets and the document fall back to is
      // their English source text.
      strings?.locale ?? "en",
    );
  }

  return preview;
}

/**
 * Swap the form's textarea for a CodeMirror view. The textarea stays — hidden,
 * still named `sourceText`, still what the form submits — and this writes the
 * document through to it on every edit, so the save path is untouched and the
 * page without JS is the page it always was.
 */
function mountEditor(
  source: HTMLTextAreaElement,
  onChange: () => void,
): EditorView | null {
  const label = source.labels?.[0] ?? null;

  if (label === null || label.id.length === 0) {
    // No label to point CodeMirror's content at means no accessible name for
    // it; the textarea, which has one, is the better editor of the two.
    return null;
  }

  const host = document.createElement("div");
  host.className = "markdown-source editor-source";
  source.after(host);
  source.hidden = true;

  const view = createMarkdownEditor({
    // A page cached from before this payload carried them falls back to the
    // English the strings were written in, as every other lookup here does.
    foldLabels: editorStrings().fold ?? {
      fold: "Fold this block",
      unfold: "Unfold this block",
    },
    labelledBy: label.id,
    onChange: (value) => {
      source.value = value;
      onChange();
    },
    parent: host,
    value: source.value,
  });

  return view;
}

/**
 * A theory this site hosts, fetched from the same address the lesson names it
 * by.
 *
 * The Worker resolves one of these with a database read; the browser has no
 * database, so it asks the route — which is the point of the theory namespace
 * being addresses rather than ids. Same-origin, so the page's CSP
 * (`connect-src 'self'`) already permits it, and the author's own session is
 * the ownership check: the route serves nobody else's theory.
 *
 * Every failure is `null`, the miss the compiler's diagnostic is written for.
 * Two are worth naming. A signed-out tab gets a *redirect to the login page*,
 * which `fetch` follows and reports as `ok`, so the content type rather than
 * the status is what tells a theory from an HTML page. And a network error
 * throws, which would otherwise take down the whole preview compile for a
 * lesson whose other blocks are fine.
 */
async function fetchHostedTheory(path: string): Promise<string | null> {
  if (hostedTheoryRevisionId(path) === null) {
    return null;
  }

  try {
    const response = await fetch(path, {
      credentials: "same-origin",
      headers: { Accept: "text/plain" },
    });

    if (
      !response.ok ||
      !(response.headers.get("content-type") ?? "").startsWith("text/plain")
    ) {
      return null;
    }

    return await response.text();
  } catch {
    return null;
  }
}

/**
 * Draw a compiled lesson into the preview column — the `draw` half of
 * {@link setUpEditor} for a markdown item.
 *
 * A theory has no counterpart: its page has no preview column at all. What an
 * author writing MM0 wants while typing is the complaint, which the shared
 * half already gives them; what the file declares is on the revision page,
 * beside the address a lesson names it by, once there is a saved revision to
 * declare anything.
 */
function drawPreview(
  split: HTMLElement,
  frame: HTMLIFrameElement,
  diagnosticsHost: HTMLElement,
) {
  return async (
    compiled: CompileMarkdownResult,
    stale: () => boolean,
  ): Promise<void> => {
    // On failure the last good preview stays up, dimmed as stale.
    split.classList.toggle("preview-stale", !compiled.ok);

    if (!compiled.ok) {
      renderProofChecks(diagnosticsHost, [], proofCheckStrings());

      return;
    }

    // The rebuild has no request and no catalog — an i18n module import here
    // would ship `@lingui/core` and every locale in this bundle. It words
    // itself from the strings the server resolved for this page instead, so
    // the preview stays in the author's language across edits.
    const i18n = previewTranslator();

    // Before the srcdoc, not after: the class is what un-hides the frame,
    // and a document that loads into a `display: none` iframe measures
    // itself against no layout, so the height it reports back is useless.
    // Once a preview exists it is never empty again — a later failure keeps
    // it and dims it.
    split.classList.remove("preview-empty");

    const artifact = compiled.artifact;

    // No `escapeFrame` here, unlike the frames that hold a saved document: a
    // link followed out of the preview would replace this editor, and the
    // source in it is unsaved by definition.
    frame.srcdoc = contentDocumentHtml({
      body: raw(renderCompiledContent(artifact, i18n)),
      componentAssets: componentAssetsForArtifact(artifact),
      exerciseHydration: exerciseHydrationForArtifact(artifact, i18n),
      i18n,
      locale: i18n.locale,
      // The author's own setting, which the server stamped on this page.
      singleKeyShortcuts: singleKeyShortcutsOn(),
      ...artifactDocumentProps(artifact),
      // The frame's own title, which the server already resolved for this
      // page's language.
      title: frame.title || "Preview",
    });

    // Engine-check any proof exercises (async: loads the compiler wasm) —
    // linear starters verify; the other formats' goals
    // declare cleanly.
    const checkStrings = proofCheckStrings();
    const checks = [
      ...(await proofChecksFor(
        artifact,
        compiled.exerciseLines,
        checkStrings,
      )),
      ...(await goalChecksFor(
        artifact,
        compiled.exerciseLines,
        checkStrings,
      )),
    ];

    if (!stale()) {
      renderProofChecks(diagnosticsHost, checks, checkStrings);
    }
  };
}

/**
 * The editor's live loop, over whichever compiler the item's format calls for.
 *
 * `compile` and `draw` are separate because the two formats agree about the
 * first half and not the second: both recompile on a typing pause and both
 * report diagnostics under the field and on the lines, but only a lesson has a
 * document to draw. A theory's `draw` does nothing, and its page has no preview
 * column for it to draw into — what an author needs while writing MM0 is the
 * complaint, and what the file declares is on the revision page once saved.
 *
 * `stale` is handed to `draw` rather than checked for it: drawing a lesson
 * loads the proof compiler's wasm, so a later edit can overtake it *inside*
 * the draw, and only the draw knows where its own await points are.
 */
function setUpEditor<
  Result extends {
    readonly diagnostics: readonly CompilerDiagnostic[];
    readonly ok: boolean;
  },
>(
  source: HTMLTextAreaElement,
  diagnosticsHost: HTMLElement,
  compile: (text: string) => Promise<Result> | Result,
  draw: (result: Result, stale: () => boolean) => Promise<void> | void,
): void {
  let latest = 0;
  // Assigned below, once the debounce is in place for it to drive. Read only
  // from `render`, which nothing calls before then.
  let editor: EditorView | null = null;

  const render = async (): Promise<void> => {
    const sequence = ++latest;
    const compiled = await compile(source.value);

    // A newer edit finished compiling first; drop this stale result.
    if (sequence !== latest) {
      return;
    }

    renderDiagnostics(diagnosticsHost, compiled.diagnostics);

    if (editor !== null) {
      // The same sentences the list under the editor shows, on the lines they
      // are about. Resolved here rather than in the editor module so both
      // renderings of a diagnostic go through one translation path.
      const resolve = stringsResolver(editorStrings().diagnostics ?? {});

      showDiagnostics(
        editor,
        compiled.diagnostics.map((item) => ({
          line: item.line,
          message: resolveMessage(item, resolve),
          severity: item.severity,
        })),
      );
    }

    await draw(compiled, () => sequence !== latest);
  };

  let pending: number | undefined;

  const scheduleRender = (): void => {
    clearTimeout(pending);
    pending = setTimeout(() => void render(), DEBOUNCE_MS);
  };

  editor = mountEditor(source, scheduleRender);

  if (editor === null) {
    // The field tracks its content's height (CSS suppresses the drag handle
    // and scrollbar): collapse it, then take the scroll height it reports.
    const autosize = (): void => {
      source.style.height = "auto";
      source.style.height = `${String(source.scrollHeight + 2)}px`;
    };

    source.addEventListener("input", () => {
      autosize();
      scheduleRender();
    });

    autosize();
  } else {
    // The server already listed the diagnostics for the initial source; mirror
    // them onto the lines so a revision that arrives broken says so in place,
    // without waiting for the first keystroke.
    void render();
  }
}

const split = document.querySelector<HTMLElement>("[data-split-view]");
const source = document.querySelector<HTMLTextAreaElement>(
  "[data-editor-source]",
);
const frame = split?.querySelector<HTMLIFrameElement>("iframe.content-frame");
// What this page is editing, from the page itself. This was once inferred —
// an MM0 item was the editor with no preview column — and the two really are
// the same fact, but only for a bundle and a page that were built together: a
// stale bundle looking for a column hook the page had renamed found no split,
// concluded "theory", and listed every line of a Markdown lesson as an MM0
// error. Asking outright degrades the other way, to setting nothing up.
const sourceFormat = source?.dataset.sourceFormat;
const diagnosticsHost = document.querySelector<HTMLElement>(
  "[data-editor-diagnostics]",
);
// Independent of the preview: the switch moves between two columns the server
// already rendered, so it is worth having even on a page where compiling could
// not be set up. It does nothing where there is no split (a theory item).
setUpSplitView();

// Guarded on its own, ahead of the preview: a revision that is only ever saved
// once is exactly the thing worth not losing, and it is still worth not losing
// on a page where the preview could not be set up.
if (source?.form != null) {
  warnBeforeDiscarding(source.form);
}

// Prose for the site's chrome (the About text, a course description) has no
// preview column either: it is shown where it is read, a click away. Its
// compile is the one the save runs, which also refuses the blocks a lesson
// would accept.
if (source !== null && diagnosticsHost !== null && sourceFormat === "prose") {
  setUpEditor(source, diagnosticsHost, compileProse, () => undefined);
}

// An MM0 item has no preview column and no document to build: the editor and
// its diagnostics are the whole page.
if (
  source !== null &&
  diagnosticsHost !== null &&
  (sourceFormat === "mm0" || sourceFormat === "mm0-fragment")
) {
  setUpEditor(
    source,
    diagnosticsHost,
    (text) =>
      compileTheorySource(text, {
        fragment: sourceFormat === "mm0-fragment",
        resolveTheory: fetchHostedTheory,
      }),
    () => undefined,
  );
}

if (
  sourceFormat === "markdown" &&
  split !== null &&
  source !== null &&
  frame !== null &&
  frame !== undefined &&
  diagnosticsHost !== null
) {
  setUpEditor(
    source,
    diagnosticsHost,
    (text) =>
      compileCarnapMarkdown(text, { resolveTheory: fetchHostedTheory }),
    drawPreview(split, frame, diagnosticsHost),
  );
}
