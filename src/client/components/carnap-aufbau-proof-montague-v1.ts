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
 * What every line-by-line proof editor does is `./line-proof-element.ts`.
 */

import {
  EditorSelection,
  type Extension,
  Facet,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  type KeyBinding,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import type { ProofText } from "../../worker/exercise-kit/proof/formulas";
import { goalContextText } from "../../worker/exercise-kit/proof/formulas";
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
  type MontagueDiagnostic,
  type MontagueLineSpan,
  type MontagueNotations,
  montagueBoxGeometry,
  montagueFormulaSpan,
  montagueToAuf,
  type TranslatedMontagueProof,
} from "../../worker/exercises/aufbau-proof-montague/translate";
import {
  type AufbauProofMontaguePublicData,
  isAufbauProofMontaguePublicData,
} from "../../worker/exercises/aufbau-proof-montague/types";
import { pageDiagnosisEngine } from "../montague-diagnosis";
import {
  byteToCharIndex,
  type CompileDiagnostic,
  isUnfinished,
} from "../proof-compiler";
import { preloadProofSearch } from "../proof-search";
import { register } from "./base";
import montagueStyles from "./carnap-aufbau-proof-montague-v1.css" with {
  type: "text",
};
import {
  EXACT_BACKSPACE,
  type LineCheck,
  LineProofElement,
} from "./line-proof-element";
import type { ProofDiagnostic } from "./proof-editor";
import type { CompileRun } from "./proof-element";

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

class AufbauProofMontague extends LineProofElement<
  AufbauProofMontagueStringId,
  AufbauProofMontaguePublicData,
  TranslatedMontagueProof
> {
  protected readonly answerField = "montagueText";
  protected readonly styles = montagueStyles;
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

  protected readData(data: unknown): AufbauProofMontaguePublicData | null {
    return isAufbauProofMontaguePublicData(data) ? data : null;
  }

  protected prepare(
    data: AufbauProofMontaguePublicData,
    source: ProofText | null,
  ): void {
    this.readRules(source, "sequent");
    this.boxRules = montagueBoxRules(source);
    // Side conditions are filled by the page's search: start it loading now,
    // not on the first line that has one.
    if ((this.boxRules?.sideConditions.size ?? 0) > 0) {
      preloadProofSearch();
    }
    this.premises = this.playground
      ? null
      : goalContextText(source, data.goalName);
    this.notations = {
      assumptionRule: data.assumptionRule,
      contextSymbol: data.contextSymbol,
      premiseRule: data.premiseRule ?? null,
      sequentSymbol: data.sequentSymbol,
    };
  }

  protected translateProof(text: string): TranslatedMontagueProof {
    return montagueToAuf(text, this.goalName, this.notations, {
      boxRules: this.boxRules,
      premises: this.premises,
      readFormula: this.readFormula,
      readRule: this.readRule,
    });
  }

  protected formulaSpan(line: string) {
    return montagueFormulaSpan(line);
  }

  protected structuralMessage({ code, params }: MontagueDiagnostic): string {
    return this.t(MONTAGUE_DIAGNOSTIC_MESSAGES[code], params);
  }

  protected editorLabel(): string {
    return this.t("Montague proof editor");
  }

  protected editorHelp() {
    return {
      intro: [
        this.t(
          "Begin with a Show line, as in Show: P → Q, and indent the lines that establish it under it. Each is a formula, a colon, then the rule and the lines it cites, as in Q :MP 2 3.",
        ),
        this.t(
          "Close the box with a line at the Show line's indentation that has only a colon, the rule and the lines it cites, as in :CD 4. Once closed, the Show line can be cited like any other.",
        ),
      ],
      title: this.t("Using the Montague proof editor"),
    };
  }

  protected override editorKeys(): readonly KeyBinding[] {
    return [{ key: "Enter", run: newlineInBox }, EXACT_BACKSPACE];
  }

  protected override editorDrawing(): Extension {
    return [
      completeField,
      caseBoxesFacet.of(this.boxRules?.caseBoxes ?? false),
      boxGuides,
    ];
  }

  protected override reviewDrawing(): Extension {
    return [
      // The recorded verdict, where the reader may be told it.
      completeField.init(() => this.hasAttribute("data-complete")),
      caseBoxesFacet.of(this.hasAttribute("data-case-boxes")),
      boxGuides,
    ];
  }

  /**
   * Compile in up to two passes. A side condition's slots are filled by the
   * search before the compile, and where the compile hides errors behind an
   * unsolved unknown or an empty slot, the diagnosis pass looks again, for
   * the marks only (`diagnose.ts`). With neither, nothing loads. An edit
   * stops the run between steps, so it does not queue searches ahead of the
   * newer run's; the compile starts a run of its own, so the check is taken
   * again then.
   */
  protected override async checkProof(
    mm0: string,
    translation: TranslatedMontagueProof,
  ): Promise<LineCheck | null> {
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
      return current()
        ? { place: () => [], run: { kind: "unavailable" } }
        : null;
    }

    const { compiled: run, diagnosis, proofText } = checked;

    return run === null || !current()
      ? null
      : {
          place: (problems) =>
            this.montagueDiagnostics(
              problems,
              translation,
              proofText,
              diagnosis,
            ),
          run,
        };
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
  protected override showComplete(complete: boolean): void {
    const value = complete && this.feedback !== "none";
    if (
      this.editor !== null &&
      this.editor.state.field(completeField, false) !== value
    ) {
      this.editor.dispatch({ effects: setComplete.of(value) });
    }
  }

  /**
   * The compiler's problems, mapped back to the line that produced them — a
   * Show line's step to its closing line — by the label of the `.auf` line
   * they are about, or else by where they sit in `compiled`, the text the
   * engine was handed. With a diagnosis, its errors stand in for the
   * compile's line errors, and its unmet side conditions are warnings.
   */
  private montagueDiagnostics(
    problems: readonly CompileDiagnostic[],
    translation: TranslatedMontagueProof,
    compiled: string,
    diagnosis: MontagueDiagnosis<CompileDiagnostic> | null,
  ): readonly ProofDiagnostic[] {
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
      if (problem.severity === "error") {
        errorLines.add(span.sourceLine);
      }
      diagnostics.push(this.compilerDiagnostic(problem, span.sourceLine));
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
      diagnostics.push(
        this.lineDiagnostic(
          span.sourceLine,
          this.t(SIDE_CONDITION_UNMET, { rule: this.ruleName(step.rule) }),
          "warning",
        ),
      );
    }

    return diagnostics;
  }
}

/** The lines before a proof's body: the goal's name and its underline. */
const PROOF_HEADER_LINES = PROOF_HEADER_SEPARATOR.split("\n").length - 1;

register("carnap-aufbau-proof-montague", AufbauProofMontague);
