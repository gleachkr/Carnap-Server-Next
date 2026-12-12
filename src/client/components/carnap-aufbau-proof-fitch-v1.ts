/**
 * `<carnap-aufbau-proof-fitch>` — the interactive Fitch-style proof editor.
 *
 * The server renders inert chrome into a Declarative Shadow Root (see the
 * worker-side `renderAufbauProofFitchElement`): the prompt and the starting
 * Fitch source, styled with no JS. On connect this element replaces the static
 * source with a CodeMirror editor that draws the subproof scope-lines, shows the
 * theorem to prove, and gives live feedback: as the student types (debounced) it
 * translates the Fitch text to linear `.auf` (`fitchToAuf`), compiles that
 * against the frozen theory with the lazily-loaded `@aufbau/compiler`, and
 * reports whether it verifies.
 *
 * The answer mirrored into the form's hidden `answerData` is `{ fitchText,
 * proofText, mmb }` — the MMB is the compiled certificate, and the worker
 * re-verifies it against the same frozen mm0 (the compiler here is an untrusted
 * convenience; the server-side verifier is the arbiter).
 *
 * What every line-by-line proof editor does is `./line-proof-element.ts`; the
 * translation, the scope-lines, and the words are here.
 */

import { type Extension, Facet, RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  type KeyBinding,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import {
  type RuleCitationShape,
  ruleCitationShapes,
} from "../../worker/exercise-kit/proof/citation-shapes";
import type {
  ProofRuleReader,
  ProofText,
} from "../../worker/exercise-kit/proof/formulas";
import { ENGINE_RULE } from "../../worker/exercise-kit/proof/formulas";
import {
  type AufbauProofFitchStringId,
  FITCH_DIAGNOSTIC_MESSAGES,
} from "../../worker/exercises/aufbau-proof-fitch/strings";
import {
  type FitchDiagnostic,
  fitchFormulaSpan,
  fitchScopeGeometry,
  fitchToAuf,
  type TranslatedFitchProof,
} from "../../worker/exercises/aufbau-proof-fitch/translate";
import {
  type AufbauProofFitchPublicData,
  DEFAULT_ASSUMPTION_RULE,
  DEFAULT_CONTEXT_SYMBOL,
  DEFAULT_SEQUENT_SYMBOL,
  isAufbauProofFitchPublicData,
} from "../../worker/exercises/aufbau-proof-fitch/types";
import { register } from "./base";
import fitchStyles from "./carnap-aufbau-proof-fitch-v1.css" with {
  type: "text",
};
import { EXACT_BACKSPACE, LineProofElement } from "./line-proof-element";

/** Left gutter (CSS px) before the outermost scope-line; the bars themselves
 * sit at the student's own indentation columns, not at a fixed per-depth step. */
const SCOPE_BASE = 8;
/** How far (characters) a scope-line sits left of its subproof's content, so the
 * bar hugs the text regardless of how many spaces the student indents. */
const SCOPE_GAP_CHARS = 1;
const SCOPE_MAX_DEPTH = 8;
/** The assumption rule runs this many characters past the proof's widest line. */
const TICK_OVERHANG_CHARS = 3;

/**
 * Colour of the Fitch scope-lines: the exercise token for them, which defaults
 * to the editor's own text colour at a slight fade so the bars read as
 * structural ink, only slightly lighter than the formulas — not the faint
 * divider tone. An author's `:::style` sets `--exercise-scope-line`.
 */
const SCOPE_COLOR = "var(--_scope-line)";

/** Code-point length — so a formula's astral glyphs count as one monospace cell. */
function cellWidth(text: string): number {
  return Array.from(text).length;
}

/** The x (px, from the line's left) of the bar for a subproof whose content sits
 * at indentation `column` — a small fixed gap left of that content. */
function columnX(column: number, charWidth: number): number {
  const gapped = Math.max(0, column - SCOPE_GAP_CHARS);
  return Math.round(SCOPE_BASE + gapped * charWidth);
}

/**
 * The inline `background` drawing one line's scope-lines as gradient layers: a
 * vertical bar a hair left of each enclosing subproof's content `column` — so the
 * bars hug the text and sit in the whitespace the student typed, adding no
 * indentation of their own — plus, for the bars this line freshly opens (index
 * `openFrom` and beyond), the horizontal assumption rule under each.
 *
 * A freshly-opened bar is drawn as `╷` (its lower half only) so the strut starts
 * below the assumption instead of butting against the line above; enclosing bars
 * run the full height so same-depth lines join into continuous struts. A *sibling*
 * subproof (∨E, ↔I) reopens the innermost bar at the same indentation, so its `╷`
 * leaves a seam above — the visible break between the two boxes. Each rule runs
 * from its bar to `tickRight` — a shared right edge a few characters past the
 * proof's widest line — meeting the strut below at a clean junction.
 */
function lineScopeStyle(
  columns: readonly number[],
  openFrom: number,
  tickRight: number,
  charWidth: number,
): string {
  const bars = columns.slice(0, SCOPE_MAX_DEPTH);
  const layers: string[] = [];
  const sizes: string[] = [];
  const positions: string[] = [];

  bars.forEach((column, index) => {
    const x = columnX(column, charWidth);
    layers.push(`linear-gradient(${SCOPE_COLOR} 0 0)`);
    if (index >= openFrom) {
      // Opened at this line: lower half only (`╷`), leaving a gap up top.
      sizes.push("1px 50%");
      positions.push(`${x}px 100%`);
    } else {
      sizes.push("1px 100%");
      positions.push(`${x}px 0`);
    }
  });

  for (let index = openFrom; index < bars.length; index += 1) {
    const x = columnX(bars[index] ?? 0, charWidth);
    const width = Math.max(0, Math.round(tickRight - x));
    layers.push(`linear-gradient(${SCOPE_COLOR} 0 0)`);
    sizes.push(`${width}px 1px`);
    positions.push(`${x}px 100%`);
  }

  return `padding-left:${SCOPE_BASE}px;background-image:${layers.join(",")};background-size:${sizes.join(",")};background-position:${positions.join(",")};background-repeat:no-repeat;`;
}

/**
 * Draw the Fitch scope-lines: each line gets one vertical bar per enclosing
 * subproof, drawn at the indentation {@link fitchScopeGeometry column} where that
 * subproof opened. Adjacent lines in the same scope stack their bars into
 * continuous struts — the "superimposed subproof lines". A line that *opens* a
 * subproof — a deeper indent, or a sibling box at the same indentation (∨E, ↔I) —
 * gets a seam above its innermost bar and the horizontal assumption rule under it,
 * so sibling subproofs read as separate boxes. The rules share a right edge {@link
 * TICK_OVERHANG_CHARS} characters past the widest line, measured from the editor's
 * monospace character width. The `openFrom` split point comes from the same walk
 * that assigns the sequent contexts (via the theory's assumption rule, read from
 * {@link assumptionRuleFacet}), so the boxes never disagree with the proof.
 * Recomputed on every edit and on geometry changes (font load); presentational.
 */
function buildScopeDecorations(view: EditorView): DecorationSet {
  const doc = view.state.doc;
  const assumptionRule = view.state.facet(assumptionRuleFacet);
  const readRule = view.state.facet(ruleReaderFacet);
  const geometryByLine = fitchScopeGeometry(
    doc.toString(),
    assumptionRule,
    readRule,
  );
  const charWidth = view.defaultCharacterWidth || 8;

  // The shared right edge of the assumption rules: a few characters past the
  // proof's widest rendered line.
  let widest = 0;
  for (const [index, line] of geometryByLine.entries()) {
    if (line === null || index + 1 > doc.lines) {
      continue;
    }
    const right =
      SCOPE_BASE + cellWidth(doc.line(index + 1).text) * charWidth;
    widest = Math.max(widest, right);
  }
  const tickRight = widest + TICK_OVERHANG_CHARS * charWidth;

  const builder = new RangeSetBuilder<Decoration>();
  for (const [index, line] of geometryByLine.entries()) {
    if (line === null) {
      // Blank line: no strut.
      continue;
    }
    if (line.columns.length > 0 && index + 1 <= doc.lines) {
      const docLine = doc.line(index + 1);
      builder.add(
        docLine.from,
        docLine.from,
        Decoration.line({
          attributes: {
            style: lineScopeStyle(
              line.columns,
              line.openFrom,
              tickRight,
              charWidth,
            ),
          },
        }),
      );
    }
  }
  return builder.finish();
}

/** The theory's assumption-axiom name, handed to the scope-bar ViewPlugin so it
 * can tell which lines open sibling subproofs (only assumptions split a box). */
const assumptionRuleFacet = Facet.define<string, string>({
  combine: (values) => values[0] ?? "ax",
});

/** The theory's rule reader, alongside: what each cited name resolves to, so a
 * line citing the assumption rule by alias still opens a box. */
const ruleReaderFacet = Facet.define<ProofRuleReader, ProofRuleReader>({
  combine: (values) => values[0] ?? ENGINE_RULE,
});

const scopeGuides = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildScopeDecorations(view);
    }

    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.geometryChanged
      ) {
        this.decorations = buildScopeDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

class AufbauProofFitch extends LineProofElement<
  AufbauProofFitchStringId,
  AufbauProofFitchPublicData,
  TranslatedFitchProof
> {
  protected readonly answerField = "fitchText";
  protected readonly styles = fitchStyles;
  /** How each rule's citation names its premises, derived from the theory's
   *  own rule signatures. See `exercise-kit/proof/citation-shapes.ts`. */
  private citationShapes: ReadonlyMap<string, RuleCitationShape> = new Map();
  private assumptionRule = DEFAULT_ASSUMPTION_RULE;
  /** The theory's turnstile; artifacts compiled before `sequent=` existed have
   *  no `sequentSymbol`, so this default stands in for them. */
  private sequentSymbol = DEFAULT_SEQUENT_SYMBOL;
  /** The theory's context separator, on the same terms as `sequentSymbol`. */
  private contextSymbol = DEFAULT_CONTEXT_SYMBOL;

  protected readData(data: unknown): AufbauProofFitchPublicData | null {
    return isAufbauProofFitchPublicData(data) ? data : null;
  }

  protected prepare(
    data: AufbauProofFitchPublicData,
    source: ProofText | null,
  ): void {
    this.citationShapes = ruleCitationShapes(source);
    this.readRules(source, "fitch");
    this.assumptionRule = data.assumptionRule;
    this.sequentSymbol = data.sequentSymbol || DEFAULT_SEQUENT_SYMBOL;
    this.contextSymbol = data.contextSymbol || DEFAULT_CONTEXT_SYMBOL;
  }

  protected translateProof(text: string): TranslatedFitchProof {
    return fitchToAuf(
      text,
      this.goalName,
      this.assumptionRule,
      this.sequentSymbol,
      this.contextSymbol,
      this.readFormula,
      this.citationShapes,
      this.readRule,
    );
  }

  protected formulaSpan(line: string) {
    return fitchFormulaSpan(line);
  }

  protected structuralMessage({ code, params }: FitchDiagnostic): string {
    return this.t(FITCH_DIAGNOSTIC_MESSAGES[code], params);
  }

  protected editorLabel(): string {
    return this.t("Fitch proof editor");
  }

  protected editorHelp() {
    return {
      intro: [
        this.t(
          "Write one step per line: the formula, a colon, then the rule and the lines it cites, as in Q :→E 1 2. Cite a subproof by its range of lines, as in 2-4.",
        ),
        this.t(
          "Indent an assumption to open a subproof. The lines indented with it are inside it; the first line further out closes it, and can cite it.",
        ),
      ],
      title: this.t("Using the Fitch proof editor"),
    };
  }

  protected override editorKeys(): readonly KeyBinding[] {
    return [EXACT_BACKSPACE];
  }

  protected override editorDrawing(): Extension {
    return scopeLines(this.assumptionRule, this.readRule);
  }

  /**
   * The scope-lines, from what the server left on the element: the theory is
   * not on a review's page, and what the boxes need from it is the assumption
   * rule and which spellings mean it, so they split where the live editor's
   * would.
   */
  protected override reviewDrawing(): Extension {
    const assumptionRule =
      this.getAttribute("data-assumption-rule") || DEFAULT_ASSUMPTION_RULE;
    const spellings = new Set(
      (this.getAttribute("data-assumption-spellings") ?? "")
        .split(/\s+/)
        .filter((one) => one.length > 0),
    );
    return scopeLines(assumptionRule, (cited) =>
      spellings.has(cited) ? assumptionRule : cited,
    );
  }
}

function scopeLines(
  assumptionRule: string,
  readRule: ProofRuleReader,
): Extension {
  return [
    assumptionRuleFacet.of(assumptionRule),
    ruleReaderFacet.of(readRule),
    scopeGuides,
  ];
}

register("carnap-aufbau-proof-fitch", AufbauProofFitch);
