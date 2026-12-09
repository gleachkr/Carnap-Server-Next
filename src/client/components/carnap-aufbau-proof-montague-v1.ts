/**
 * `<carnap-aufbau-proof-montague>` — the interactive Montague-style proof
 * editor: Show lines, the boxes indented under them, and the closing lines
 * that end them.
 *
 * The Fitch editor's sibling, and built the same way: the server renders
 * inert chrome into a Declarative Shadow Root, and on connect this element
 * mounts a CodeMirror editor that draws each box, translates the text to
 * linear `.auf` as the student types (`montagueToAuf`), compiles it against
 * the frozen theory, and mirrors `{ montagueText, proofText, mmb }` into the
 * form's `answerData`. The worker re-verifies the certificate; nothing here is
 * trusted.
 *
 * What differs from Fitch is the drawing and the keyboard. A box is a bar
 * from its Show line down; once a closing line or a dedent ends it, the bar
 * turns under its last line and runs through "Show" at the top — the book's
 * cancelled Show — whether or not it closed correctly, which the squiggles
 * say. A box the end of the text left open is drawn closed only once the
 * proof is certified (`completeField`). And Enter keeps the line's
 * indentation, indenting one step further after a Show line, since the line
 * after a Show line opens its box.
 *
 * The debounce, the compile, the certificate and the submit gate are
 * `./proof-element.ts`; the chrome and lint helpers are `./proof-editor.ts`.
 */

import {
  defaultKeymap,
  deleteCharBackwardStrict,
  history,
  historyKeymap,
} from "@codemirror/commands";
import type { Diagnostic } from "@codemirror/lint";
import {
  EditorSelection,
  EditorState,
  Facet,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  lineNumbers,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import type {
  ProofFormulaReader,
  ProofRuleReader,
} from "../../worker/exercise-kit/proof/formulas";
import {
  ENGINE_RULE,
  ENGINE_TEXT,
  goalContextText,
  proofFormulaReader,
  proofFormulaTidier,
  proofRuleReader,
  proofTheoryText,
} from "../../worker/exercise-kit/proof/formulas";
import goalStyles from "../../worker/exercise-kit/proof/goal.css" with {
  type: "text",
};
import { goalText } from "../../worker/exercise-kit/proof/goal-row";
import type { PlaygroundGoal } from "../../worker/exercise-kit/proof/playground";
import {
  playgroundGoal,
  playgroundTheoryText,
} from "../../worker/exercise-kit/proof/playground";
import { PROOF_HEADER_SEPARATOR } from "../../worker/exercise-kit/proof/proof-text";
import { montagueBoxRules } from "../../worker/exercises/aufbau-proof-montague/box-rules";
import {
  checkMontague,
  type DiagnosisEngine,
  type MontagueCheck,
  type MontagueDiagnosis,
  whileCurrent,
} from "../../worker/exercises/aufbau-proof-montague/diagnose";
import {
  MONTAGUE_DIAGNOSTIC_MESSAGES,
  SIDE_CONDITION_UNMET,
} from "../../worker/exercises/aufbau-proof-montague/diagnostic-messages";
import type { AufbauProofMontagueStringId } from "../../worker/exercises/aufbau-proof-montague/strings";
import {
  isShowLine,
  type MontagueBoxRules,
  type MontagueLineSpan,
  type MontagueNotations,
  montagueBoxGeometry,
  montagueFormulaSpan,
  montagueToAuf,
} from "../../worker/exercises/aufbau-proof-montague/translate";
import { isAufbauProofMontaguePublicData } from "../../worker/exercises/aufbau-proof-montague/types";
import { pageDiagnosisEngine } from "../montague-diagnosis";
import {
  byteToCharIndex,
  type CompileDiagnostic,
  isUnfinished,
} from "../proof-compiler";
import { register } from "./base";
import shadowStyles from "./carnap-aufbau-proof-montague-v1.css" with {
  type: "text",
};
import {
  clamp,
  mountProofEditor,
  mountProofEditorHelp,
  type ProofDiagnostic,
  type ProofEditorChrome,
  problemKeys,
  showCompileFailure,
  showDiagnostics,
  tidyFormulaLines,
} from "./proof-editor";
import editorStyles from "./proof-editor.css" with { type: "text" };
import { type CompileRun, ProofExerciseElement } from "./proof-element";
import { problemText } from "./proof-problem";

/** Left padding (CSS px) of every line, room for the outermost box's bar. */
const BOX_BASE = 8;
/** How far (px) a box's bar sits left of its Show line's first character. */
const BOX_INSET = 4;
const BOX_MAX_DEPTH = 8;
/** A box's closing rule runs this many characters past the widest line. */
const RULE_OVERHANG_CHARS = 3;
/** One step of indentation: what Enter adds after a Show line. */
const INDENT_STEP = "    ";

/** The exercise token for structural ink, as the Fitch editor uses it. */
const BOX_COLOR = "var(--_scope-line)";
/** The characters a struck-out Show line's strike runs through: "Show". */
const SHOW_KEYWORD_WIDTH = 4;

type Translation = ReturnType<typeof montagueToAuf>;

function unreadable(translation: Translation): boolean {
  return (
    translation.diagnostics.length > 0 ||
    translation.formulaProblems.length > 0 ||
    translation.ruleProblems.length > 0
  );
}

/** Code-point length — so a formula's astral glyphs count as one cell. */
function cellWidth(text: string): number {
  return Array.from(text).length;
}

/** The x (px, from the line's left) of the bar of a box whose Show line
 *  starts at `column`. */
function barX(column: number, charWidth: number): number {
  return Math.max(0, Math.round(BOX_BASE + column * charWidth - BOX_INSET));
}

/**
 * One line's boxes as gradient layers: a full-height bar for each box running
 * through it; on a Show line, the lower half of its own box's bar, and once
 * the box has ended, the strike through "Show" that joins it; and for
 * each box ending on this line, its bar and the rule under the line, out to
 * `ruleRight`.
 */
function lineBoxStyle(
  bars: readonly number[],
  opens: number | null,
  closes: readonly number[],
  struck: boolean,
  ruleRight: number,
  charWidth: number,
): string {
  const layers: string[] = [];
  const sizes: string[] = [];
  const positions: string[] = [];
  const add = (size: string, position: string): void => {
    layers.push(`linear-gradient(${BOX_COLOR} 0 0)`);
    sizes.push(size);
    positions.push(position);
  };

  for (const column of bars.slice(0, BOX_MAX_DEPTH)) {
    add("1px 100%", `${barX(column, charWidth)}px 0`);
  }

  if (opens !== null) {
    const x = barX(opens, charWidth);
    add("1px 50%", `${x}px 100%`);
    // The book's struck-out "Show", drawn in the box's own line from its
    // bar through the word, so the strike is the box's top edge: ┌Show.
    if (struck) {
      const end = BOX_BASE + (opens + SHOW_KEYWORD_WIDTH) * charWidth;
      add(`${Math.max(0, Math.round(end - x))}px 1px`, `${x}px 50%`);
    }
  }

  for (const column of closes) {
    const x = barX(column, charWidth);
    add("1px 100%", `${x}px 0`);
    add(`${Math.max(0, Math.round(ruleRight - x))}px 1px`, `${x}px 100%`);
  }

  return `padding-left:${BOX_BASE}px;background-image:${layers.join(",")};background-size:${sizes.join(",")};background-position:${positions.join(",")};background-repeat:no-repeat;`;
}

/**
 * Whether the proof is certified, as the correctness mark shows it: the one
 * thing the drawing takes from the checker, because boxes still open at the
 * end of the text closed there only if the proof is finished. Set by each
 * compile, and kept across the edits in between, as the mark is.
 */
const setComplete = StateEffect.define<boolean>();
const completeField = StateField.define<boolean>({
  create: () => false,
  update(complete, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setComplete)) {
        return effect.value;
      }
    }
    return complete;
  },
});

/**
 * Whether lines indented under a line are a case box of their own: the one
 * fact the drawing takes from the theory (`MontagueBoxRules.caseBoxes`), read
 * from it in the editor and from `data-case-boxes` on a review.
 */
const caseBoxesFacet = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

/**
 * Draw every box from the same walk the translator makes, so the boxes the
 * student sees are the ones the compiler checks. Recomputed on every edit, on
 * each compile's verdict, and on geometry changes (font load); presentational.
 */
function buildBoxDecorations(view: EditorView): DecorationSet {
  const doc = view.state.doc;
  const geometry = montagueBoxGeometry(
    doc.toString(),
    view.state.field(completeField, false) ?? false,
    view.state.facet(caseBoxesFacet),
  );
  const charWidth = view.defaultCharacterWidth || 8;

  let widest = 0;
  for (const [index, line] of geometry.entries()) {
    if (line !== null && index + 1 <= doc.lines) {
      widest = Math.max(
        widest,
        BOX_BASE + cellWidth(doc.line(index + 1).text) * charWidth,
      );
    }
  }
  const ruleRight = widest + RULE_OVERHANG_CHARS * charWidth;

  const builder = new RangeSetBuilder<Decoration>();
  for (const [index, line] of geometry.entries()) {
    if (
      line === null ||
      index + 1 > doc.lines ||
      (line.bars.length === 0 &&
        line.opens === null &&
        line.closes.length === 0)
    ) {
      continue;
    }
    const docLine = doc.line(index + 1);
    builder.add(
      docLine.from,
      docLine.from,
      Decoration.line({
        attributes: {
          style: lineBoxStyle(
            line.bars,
            line.opens,
            line.closes,
            line.struck,
            ruleRight,
            charWidth,
          ),
        },
      }),
    );
  }
  return builder.finish();
}

const boxGuides = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildBoxDecorations(view);
    }

    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.geometryChanged ||
        update.startState.field(completeField, false) !==
          update.state.field(completeField, false)
      ) {
        this.decorations = buildBoxDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/**
 * Enter: a new line at this line's indentation, one step deeper after a Show
 * line — whose box the next line opens. Without a language, CodeMirror's own
 * Enter has no indentation to offer, and a box is all indentation.
 */
function newlineInBox(view: EditorView): boolean {
  const { state } = view;
  view.dispatch(
    state.update(
      state.changeByRange((range) => {
        const line = state.doc.lineAt(range.from);
        const indent = /^[ \t]*/.exec(line.text)?.[0] ?? "";
        const insert = `\n${indent}${isShowLine(line.text) ? INDENT_STEP : ""}`;
        return {
          changes: { from: range.from, insert, to: range.to },
          range: EditorSelection.cursor(range.from + insert.length),
        };
      }),
      { scrollIntoView: true, userEvent: "input" },
    ),
  );
  return true;
}

const SHADOW_STYLES = [editorStyles, shadowStyles, goalStyles].join("\n");

class AufbauProofMontague extends ProofExerciseElement<AufbauProofMontagueStringId> {
  private theory: { readonly mm0: string; readonly source: string | null } = {
    mm0: "",
    source: null,
  };
  private playground = false;
  private goal: PlaygroundGoal | null = null;
  private showGoal: ProofEditorChrome["showGoal"] | null = null;
  private readFormula: ProofFormulaReader = ENGINE_TEXT;
  private readRule: ProofRuleReader = ENGINE_RULE;
  /** The goal's premises in engine text; `null` in a playground. */
  private premises: string | null = null;
  /** How boxes close without a closing line, read off the theory. */
  private boxRules: MontagueBoxRules | null = null;
  private notations: MontagueNotations = {
    assumptionRule: "",
    contextSymbol: ",",
    premiseRule: null,
    sequentSymbol: "⊢",
  };
  private goalName = "";
  private editor: EditorView | null = null;
  private proofText = "";
  private montagueText = "";

  protected enhance(): void {
    const root = this.shadowRoot;
    const data = this.publicData;

    if (root === null) {
      return;
    }

    if (this.mode === "review") {
      this.enhanceReview(root);
      return;
    }

    if (!isAufbauProofMontaguePublicData(data)) {
      return;
    }

    const theory = proofTheoryText(data);
    this.theory = theory;
    this.playground = data.playground === true;
    this.allowSorry = data.allowSorry === true;
    this.goalName = data.goalName;
    this.readFormula = proofFormulaReader(
      theory.source,
      "sentence",
      data.goalName,
    );
    const tidy = proofFormulaTidier(theory.source, "sentence", data.goalName);
    this.readRule = proofRuleReader(theory.source);
    this.readRules(theory.source, "sequent");
    this.boxRules = montagueBoxRules(theory.source);
    this.premises = this.playground
      ? null
      : goalContextText(theory.source, data.goalName);
    this.notations = {
      assumptionRule: data.assumptionRule,
      contextSymbol: data.contextSymbol,
      premiseRule: data.premiseRule ?? null,
      sequentSymbol: data.sequentSymbol,
    };

    const chrome = mountProofEditor(
      root,
      SHADOW_STYLES,
      this.playground
        ? this.playgroundGoalRow(this.theory.source, null)
        : {
            label: this.t("Prove"),
            statement: goalText(theory, this.goalName),
          },
    );
    if (chrome === null) {
      return;
    }
    this.showGoal = chrome.showGoal;

    const prior = this.priorAnswer as { montagueText?: unknown } | null;
    const initialText =
      prior !== null && typeof prior.montagueText === "string"
        ? prior.montagueText
        : data.starterBody;

    this.editor = new EditorView({
      parent: chrome.host,
      root,
      state: EditorState.create({
        doc: initialText,
        extensions: [
          lineNumbers(),
          history(),
          keymap.of([
            { key: "Enter", run: newlineInBox },
            // One space at a time, as in the Fitch editor: indentation is
            // structure, and any column can be a box's.
            {
              key: "Backspace",
              run: deleteCharBackwardStrict,
              shift: deleteCharBackwardStrict,
            },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            "aria-label": this.t("Montague proof editor"),
          }),
          this.showsDetail
            ? problemKeys((id, values) => this.t(id, values), chrome.problems)
            : [],
          tidy === null ? [] : tidyFormulaLines(montagueFormulaSpan, tidy),
          completeField,
          caseBoxesFacet.of(this.boxRules?.caseBoxes ?? false),
          boxGuides,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              this.onDocChanged();
            }
          }),
        ],
      }),
    });

    this.montagueText = initialText;
    this.proofText = this.translateProof(initialText).proofText;
    mountProofEditorHelp(
      this,
      root,
      (id) => this.t(id),
      {
        intro: [
          this.t(
            "Begin with a Show line, as in Show: P → Q, and indent the lines that establish it under it. Each is a formula, a colon, then the rule and the lines it cites, as in Q :MP 2 3.",
          ),
          this.t(
            "Close the box with a line at the Show line's indentation that has only a colon, the rule and the lines it cites, as in :CD 4. Once closed, the Show line can be cited like any other.",
          ),
        ],
        tidy: tidy !== null,
        title: this.t("Using the Montague proof editor"),
      },
      this.showsDetail,
    );
    this.gateSubmit((event) => this.gate(event));
    chrome.container.removeAttribute("aria-busy");
    this.dataset.enhanced = "true";
    this.syncAnswer();
    this.setMark("working");
    this.scheduleCompile();
  }

  /** The submitted text, read-only, with its boxes drawn; no compile. */
  private enhanceReview(root: ShadowRoot): void {
    const source = root.querySelector<HTMLElement>(".proof-source");
    if (source === null) {
      return;
    }

    const style = document.createElement("style");
    style.textContent = SHADOW_STYLES;
    root.appendChild(style);

    const host = document.createElement("div");
    host.className = "proof-editor";
    source.replaceWith(host);

    new EditorView({
      parent: host,
      root,
      state: EditorState.create({
        doc: source.textContent ?? "",
        extensions: [
          lineNumbers(),
          EditorView.lineWrapping,
          EditorView.editable.of(false),
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({
            "aria-label": this.t("Submitted proof"),
          }),
          // The recorded verdict, where the reader may be told it.
          completeField.init(() => this.hasAttribute("data-complete")),
          caseBoxesFacet.of(this.hasAttribute("data-case-boxes")),
          boxGuides,
        ],
      }),
    });

    this.dataset.enhanced = "true";
  }

  protected getAnswer(): unknown {
    return {
      ...(this.goal === null ? {} : { goal: this.goal }),
      mmb: this.mmb,
      montagueText: this.montagueText,
      proofText: this.proofText,
    };
  }

  /** What this translation compiles against; see the Fitch element's. */
  private compileTheory(translation: Translation): string | null {
    if (!this.playground) {
      return this.theory.mm0;
    }

    const goal =
      translation.statement === null
        ? null
        : playgroundGoal(this.theory.source, translation.statement);
    this.goal = goal;
    this.showGoal?.(this.playgroundGoalRow(this.theory.source, goal));

    if (goal === null) {
      if (translation.statement !== null) {
        this.setMark(
          "error",
          this.t("Could not work out what the last line states."),
        );
      }
      return null;
    }

    return playgroundTheoryText(this.theory, goal).mm0;
  }

  protected override hasWrittenWork(): boolean {
    return this.currentText().trim().length > 0;
  }

  private currentText(): string {
    return this.editor?.state.doc.toString() ?? "";
  }

  private translateProof(text: string): Translation {
    return montagueToAuf(text, this.goalName, this.notations, {
      boxRules: this.boxRules,
      premises: this.premises,
      readFormula: this.readFormula,
      readRule: this.readRule,
    });
  }

  private onDocChanged(): void {
    this.montagueText = this.currentText();
    const translation = this.translateProof(this.montagueText);
    this.proofText = translation.proofText;
    this.forgetVerdict();
    this.syncAnswer();

    if (unreadable(translation)) {
      this.cancelCompile();
      this.setMark(this.notYetMark());
      this.applyStructuralDiagnostics(translation);
      // No compile follows to say the proof is no longer finished, so say it
      // here — after this update, since CodeMirror refuses a dispatch from
      // inside its update listener.
      queueMicrotask(() => this.setComplete(false));
      return;
    }

    this.setMark("working");
    this.scheduleCompile();
  }

  protected async compile(): Promise<void> {
    const text = this.currentText();
    const translation = this.translateProof(text);
    this.montagueText = text;
    this.proofText = translation.proofText;

    if (unreadable(translation)) {
      this.cancelCompile();
      this.mmb = "";
      this.setMark(this.notYetMark());
      this.setComplete(false);
      this.applyStructuralDiagnostics(translation);
      this.syncAnswer();
      return;
    }

    const mm0 = this.compileTheory(translation);

    if (mm0 === null) {
      this.cancelCompile();
      this.mmb = "";
      this.setComplete(false);
      if (translation.statement === null) {
        this.setMark("idle");
      }
      this.applyCompilerDiagnostics([], translation, translation.proofText);
      this.syncAnswer();
      return;
    }

    // A side condition's slots are filled by the search before the compile,
    // and where the compile hides errors behind an unsolved unknown or an
    // empty slot, the diagnosis pass looks again, for the marks only
    // (`diagnose.ts`). With neither, nothing loads. An edit stops the run
    // between steps, so it does not queue searches ahead of the newer run's;
    // the compile starts a run of its own, so the check is taken again then.
    let current = this.currentRun();
    let checked: MontagueCheck<CompileDiagnostic, CompileRun | null>;
    try {
      checked = await checkMontague(
        whileCurrent(this.diagnosisEngine(), () => current()),
        mm0,
        { goalName: this.goalName, notations: this.notations },
        translation,
        async (proofText) => {
          if (!current()) {
            return null;
          }
          // The answer keeps the text the certificate was compiled from,
          // which the compiler alone can compile again.
          this.proofText = proofText;
          const compiled = await this.runCompiler(mm0, proofText);
          current = compiled === null ? () => false : this.currentRun();
          return compiled;
        },
        (compiled) =>
          compiled?.kind === "verdict" &&
          compiled.verdict.certificate === null &&
          this.showsDetail
            ? compiled.verdict.problems
            : null,
      );
    } catch {
      if (current()) {
        this.setMark("error", this.t("Could not load the proof engine."));
      }
      return;
    }
    const run = checked.compiled;
    if (run === null || !current()) {
      return;
    }
    if (run.kind === "unavailable") {
      this.setMark("error", this.t("Could not load the proof engine."));
      return;
    }
    if (run.kind === "unreadable") {
      this.setMark(this.notYetMark());
      this.setComplete(false);
      if (this.editor !== null) {
        showCompileFailure(
          this.editor,
          this.showsDetail
            ? this.t(
                "The proof engine couldn't read this proof — check for unexpected characters.",
              )
            : null,
        );
      }
      this.syncAnswer();
      return;
    }

    const { diagnosis, proofText } = checked;
    this.setComplete(run.verdict.certificate !== null);
    this.setMark(this.verdictMark(run.verdict));
    this.applyCompilerDiagnostics(
      run.verdict.problems,
      translation,
      proofText,
      diagnosis,
    );
    this.setCheckStatus(this.admittedStatus());
    this.syncAnswer();
  }

  /** The page's search and compiler, reading `sorry!` as this exercise does. */
  private diagnosisEngine(): DiagnosisEngine<CompileDiagnostic> {
    return pageDiagnosisEngine({ allowSorry: this.allowSorry });
  }

  /**
   * Tell the drawing whether the proof is finished. Withheld under
   * `feedback: "none"`, where the mark is: boxes closing at the end would say
   * what the mark may not.
   */
  private setComplete(complete: boolean): void {
    const value = complete && this.feedback !== "none";
    if (
      this.editor !== null &&
      this.editor.state.field(completeField, false) !== value
    ) {
      this.editor.dispatch({ effects: setComplete.of(value) });
    }
  }

  private lineRange(sourceLine: number): { from: number; to: number } {
    const doc = this.editor?.state.doc;
    if (doc === undefined) {
      return { from: 0, to: 0 };
    }
    const line = doc.line(clamp(sourceLine + 1, 1, doc.lines));
    return { from: line.from, to: line.to };
  }

  /** The translator's problems, the language's and the rule names', as the
   *  Fitch editor shows them. */
  private applyStructuralDiagnostics(translation: Translation): void {
    const editor = this.editor;
    if (editor === null) {
      return;
    }
    if (!this.showsDetail) {
      showDiagnostics(editor, []);
      return;
    }

    const diagnostics: Diagnostic[] = translation.diagnostics.map(
      (problem) => {
        const range = this.lineRange(problem.sourceLine);
        return {
          from: range.from,
          message: this.t(
            MONTAGUE_DIAGNOSTIC_MESSAGES[problem.code],
            problem.params,
          ),
          severity: "error" as const,
          to: Math.max(range.to, range.from + 1),
        };
      },
    );

    for (const problem of translation.formulaProblems) {
      const range = this.lineRange(problem.sourceLine);
      const at = clamp(
        range.from + problem.column + problem.error.position,
        range.from,
        Math.max(range.to - 1, range.from),
      );
      diagnostics.push({
        from: at,
        message: this.t(problem.error.message, problem.error.params),
        severity: "error",
        to: Math.max(range.to, at + 1),
      });
    }

    for (const problem of translation.ruleProblems) {
      const range = this.lineRange(problem.sourceLine);
      const at = clamp(range.from + problem.column, range.from, range.to);
      diagnostics.push({
        from: at,
        message: this.t("There is no rule called “{rule}”.", {
          rule: problem.rule,
        }),
        severity: "error",
        to: Math.min(Math.max(at + problem.rule.length, at + 1), range.to),
      });
    }

    showDiagnostics(editor, diagnostics);
  }

  /**
   * The compiler's problems, mapped back to the line that produced them — a
   * Show line's step to its closing line — by the label of the `.auf` line
   * they are about, or else by where they sit in `compiled`, the text the
   * engine was handed. With a diagnosis, its errors stand in for the
   * compile's line errors, and its unmet side conditions are warnings.
   */
  private applyCompilerDiagnostics(
    problems: readonly CompileDiagnostic[],
    translation: Translation,
    compiled: string,
    diagnosis: MontagueDiagnosis<CompileDiagnostic> | null = null,
  ): void {
    const editor = this.editor;
    if (editor === null) {
      return;
    }
    if (!this.showsDetail) {
      showDiagnostics(editor, []);
      return;
    }

    const quiet = new Set(translation.quietLines);
    const byLabel = new Map(
      translation.steps.map((step, index) => [
        step.label,
        translation.lineSpans[index],
      ]),
    );
    /** The span a problem is about, or `null` for one kept to itself: a
     *  box the end of the text closed (tried, so a finished proof is
     *  certified, but the student has not left it), or an implicit box's
     *  hidden closer. */
    const spanOf = (
      problem: CompileDiagnostic,
    ): { sourceLine: number } | null => {
      let span: MontagueLineSpan | undefined;
      if (problem.lineLabel !== undefined) {
        span = byLabel.get(problem.lineLabel);
      } else if (problem.spanStart !== undefined) {
        const charStart = byteToCharIndex(compiled, problem.spanStart);
        const line = compiled.slice(0, charStart).split("\n").length - 1;
        span = translation.lineSpans[line - PROOF_HEADER_LINES];
      }
      if (span === undefined) {
        return { sourceLine: 0 };
      }
      return span.quiet === true || quiet.has(span.sourceLine) ? null : span;
    };

    // The diagnosis answers for the lines' errors; the rest of what the
    // compile said (an allowed `sorry!`, a problem with no line) stands.
    const shown =
      diagnosis === null
        ? problems
        : [
            ...problems.filter(
              (problem) =>
                problem.lineLabel === undefined ||
                problem.severity !== "error",
            ),
            ...[...diagnosis.errors.values()].flat(),
          ];

    const diagnostics: ProofDiagnostic[] = [];
    const errorLines = new Set<number>();
    for (const problem of shown) {
      // Work not yet done is the mark's to say, not a line's (#551).
      if (isUnfinished(problem)) {
        continue;
      }
      const span = spanOf(problem);
      if (span === null) {
        continue;
      }
      const said = this.problemOf(problem, this.t("Error in the proof."));
      const range = this.lineRange(span.sourceLine);
      if (problem.severity === "error") {
        errorLines.add(span.sourceLine);
      }
      diagnostics.push({
        from: range.from,
        message: problemText(said),
        problem: said,
        severity: problem.severity,
        to: Math.max(range.to, range.from + 1),
      });
    }

    // A side condition nothing in reach meets yet: a warning, on a line
    // with no error of its own.
    for (const label of diagnosis?.unmet ?? []) {
      const index = translation.steps.findIndex(
        (step) => step.label === label,
      );
      const step = translation.steps[index];
      const span = translation.lineSpans[index];
      if (
        step === undefined ||
        span === undefined ||
        span.quiet === true ||
        quiet.has(span.sourceLine) ||
        errorLines.has(span.sourceLine)
      ) {
        continue;
      }
      const range = this.lineRange(span.sourceLine);
      diagnostics.push({
        from: range.from,
        message: this.t(SIDE_CONDITION_UNMET, {
          rule: this.ruleName(step.rule),
        }),
        severity: "warning",
        to: Math.max(range.to, range.from + 1),
      });
    }

    showDiagnostics(editor, diagnostics);
  }
}

/** The lines before a proof's body: the goal's name and its underline. */
const PROOF_HEADER_LINES = PROOF_HEADER_SEPARATOR.split("\n").length - 1;

register("carnap-aufbau-proof-montague", AufbauProofMontague);
