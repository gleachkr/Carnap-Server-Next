/**
 * Translate a *Montague-style* proof — the Kalish–Montague layout the Carnap
 * book teaches — into the linear `.auf` proof text the Aufbau compiler
 * consumes. Pure and DOM-free, so the editor (which compiles the result) and
 * the server tests share it, as they share `fitchToAuf`.
 *
 * The student writes one step per line, and three kinds of line:
 *
 *  - a **Show line**, `Show: φ` (also `show`, `SHOW`, the colon optional),
 *    which announces what the lines indented under it — its *box* — will
 *    establish;
 *  - an ordinary line, `φ :RULE refs`, as in Fitch, the justification
 *    introduced by the *last* colon;
 *  - a **closing line**, `:RULE refs`, at the Show line's own indentation,
 *    which closes the innermost open box and says how its lines establish the
 *    Show line's formula.
 *
 * Every line is a numbered step, closing lines included (the book numbers them
 * too), and citations are step numbers, separated by spaces or commas
 * (`MP 2,3`).
 *
 * The translation is the Fitch translator's scope machinery with a different
 * parser. The format knows no rule: which rules exist, which of them assume
 * and which discharge, is the theory's, read through roles and the engine.
 *
 *  - A Show line opens a scope. An **assumption** line — one citing the
 *    theory's `@syntax role assumption` rule — adds its formula to the scope it
 *    sits in, and every line carries its **ambient** context: the assumptions
 *    of every box still open around it, outermost first. The theory's slack
 *    context variables absorb what a cited line's smaller context lacks, as
 *    they do for Fitch.
 *  - A Show line emits nothing where it stands. Its **closing line** emits the
 *    Show line's step, `l<show>: $ Γ ⊢ φ $ by RULE [refs]`, in the context
 *    *outside* the box, so the box's assumptions are gone from it and the
 *    rule (CD, ID, …) must account for them. The step keeps the Show line's
 *    label, which is what later lines cite.
 *  - Where the theory says so (`MontagueBoxRules.caseBoxes`), an assumption
 *    line with lines indented deeper under it opens a **case box** instead
 *    (indentation is scope, as in Fitch): a box with no Show line, whose
 *    scope holds that assumption alone, so cases written one after another
 *    do not stack. It emits nothing of its own; a box rule cites it as one
 *    item (`boxItems`), its last line or its assumption.
 *  - The theory's `@syntax role premise` rule (the book's `PR`) is not an
 *    assumption. Its formula is a premise of the problem, available to every
 *    line wherever it is written, so every line's context starts from the
 *    goal's own premises (`premises`, the goal's context in engine text) and
 *    the engine checks that a `PR` line states one of them. A playground has
 *    no goal; there each `PR` line's formula joins the outermost context.
 *
 * Citations follow the old Carnap's discipline: a cited line must lie in a
 * box still open at the citing line; a Show line may be cited only once its
 * box has closed; a closing line is never cited. A closing line sees its own
 * box, so it may cite the lines inside it.
 *
 * Structure: a box ends at the first line indented no deeper than its Show
 * line. If that line is a closing line at the Show line's indentation, the box
 * closes. Otherwise it closes without one if it has a rule to close by: the
 * rule written on its Show line (Hardegree, `Show φ :CD`), or the theory's for
 * a box opened as this one was (Bonevac, through `box-rules.ts`), citing the
 * box's own lines by the rule's shape; its step is emitted after the box's
 * last line. With neither, the Show line is **unclosed**, an error on that
 * line (the old Carnap's "open subproof").
 *
 * The end of the text is not something the student wrote, so it never makes a
 * claim: a box still open there is work in progress and nothing about it is
 * reported. Where the end closes it by rule, the closing is still tried, so a
 * finished proof is certified, but its line is listed in `quietLines` for the
 * editor to keep the compiler's verdict on it to itself; `endsInBox` lets the
 * editor drop the engine's "the last line is not the goal" too.
 *
 * Formulas are read in the theory's language (`readFormula`) and rule names
 * resolved through its aliases (`readRule`), exactly as for Fitch; see that
 * translator for what each reader does with a refusal.
 */

import type {
  ProofFormulaReader,
  ProofRuleReader,
  ProofVariable,
} from "../../exercise-kit/proof/formulas";
import {
  ENGINE_RULE,
  ENGINE_TEXT,
  unionVariables,
} from "../../exercise-kit/proof/formulas";
import type { ProofStatement } from "../../exercise-kit/proof/playground";
import type { ProofLineSpan } from "../../exercise-kit/proof/proof-text";
import { assembleProofText } from "../../exercise-kit/proof/proof-text";
import type { SpecFormulaError } from "../../logic/specs/diagnostics";

/** The structural problems this translator can report. */
export type MontagueDiagnosticCode =
  | "bad_reference"
  | "box_needs_assumptions"
  | "box_too_short"
  | "case_needs_assumption"
  | "closing_line_cited"
  | "closing_line_not_taken"
  | "closing_rule_on_line"
  | "inaccessible_reference"
  | "inconsistent_indentation"
  | "missing_justification"
  | "missing_rule"
  | "missing_show_formula"
  | "open_show_cited"
  | "premise_not_at_top"
  | "rule_does_not_close"
  | "rule_on_show_not_taken"
  | "show_needs_rule"
  | "too_many_citations"
  | "unclosed_show"
  | "unknown_reference"
  | "unmatched_closing";

/**
 * A structural problem, keyed to its source line: a code and its values, worded
 * by the widget's string map, as for Fitch (`FitchDiagnostic`).
 */
export interface MontagueDiagnostic {
  readonly code: MontagueDiagnosticCode;
  readonly params?: Readonly<Record<string, string>>;
  /** Zero-based index into the source text split on newlines. */
  readonly sourceLine: number;
}

/** A line whose formula the theory's language refused, worded by the parser. */
export interface MontagueFormulaProblem {
  /** Character offset of the formula's first character within its line. */
  readonly column: number;
  readonly error: SpecFormulaError;
  readonly formula: string;
  readonly sourceLine: number;
}

/** A line citing a rule the theory does not have, by the name it cited. */
export interface MontagueRuleProblem {
  /** Character offset of the cited name within its line. */
  readonly column: number;
  readonly rule: string;
  readonly sourceLine: number;
}

/** Where a generated `.auf` line sits, and which source line produced it. */
export interface MontagueLineSpan extends ProofLineSpan {
  /** The line the compiler's complaint belongs on: an ordinary line, or the
   *  closing line that justifies a Show line's step. */
  readonly sourceLine: number;
}

export interface TranslatedMontagueProof {
  readonly diagnostics: readonly MontagueDiagnostic[];
  /**
   * Whether the text ends inside a box: the proof is unfinished by its own
   * shape, so that its last line is not the goal is not news. The editor
   * drops the engine's final-line complaint while this holds.
   */
  readonly endsInBox: boolean;
  readonly formulaProblems: readonly MontagueFormulaProblem[];
  readonly lineSpans: readonly MontagueLineSpan[];
  /** `${goalName}\n----\n${body}` — the full text handed to `compile`. */
  readonly proofText: string;
  /**
   * Show lines whose boxes the end of the text closed, by source line. Their
   * closing steps are tried, so a finished proof is certified, but a compiler
   * problem with one is not the student's to see yet: they have not left the
   * box. The editor drops compiler problems on these lines.
   */
  readonly quietLines: readonly number[];
  readonly ruleProblems: readonly MontagueRuleProblem[];
  /** What the last emitted step asserts; `null` when nothing was emitted. */
  readonly statement: ProofStatement | null;
}

/** What the theory says, by role, that a Montague proof needs to know. */
export interface MontagueNotations {
  /** The rule that assumes a formula in its box (`AS`). */
  readonly assumptionRule: string;
  /** Between a context's formulas (`,`). */
  readonly contextSymbol: string;
  /** The rule that cites a premise of the problem (`PR`), if the theory
   *  names one; without it, such a line is an ordinary rule line. */
  readonly premiseRule: string | null;
  /** The turnstile (`⊢`). */
  readonly sequentSymbol: string;
}

/**
 * How many of a rule's premises a box supplies, and how: what a box that
 * closes without a closing line cites (see {@link montagueToAuf}). Read off
 * the rule's own signature by `box-rules.ts`; nothing here is declared.
 */
export interface BoxRuleShape {
  /** Leading premises that cite an assumption line, `Γ ; φ ⊢ φ`. */
  readonly assumptions: number;
  readonly premises: number;
}

/** What a theory says about boxes that close without a closing line. */
export interface MontagueBoxRules {
  /**
   * Whether any rule may close a box, citing the box's last lines as a
   * closing rule would (`montague.any-rule-closes` on the turnstile's sort:
   * Hardegree, as the old Carnap reads him). Closing rules still keep off
   * ordinary lines.
   */
  readonly anyRuleCloses: boolean;
  /** Every rule with `@syntax role assumption`: more than one may open a box. */
  readonly assumptions: ReadonlySet<string>;
  /**
   * Whether a line with lines indented under it opens a case box
   * (`@syntax role montague.case-boxes` on the turnstile's sort); otherwise
   * such a line is an indentation error, as in the Carnap book.
   */
  readonly caseBoxes: boolean;
  /**
   * Whether a box may close by a closing line (`:CD 4`), and whether by a
   * rule on its Show line (`Show P → Q :CD`): `montague.closing-lines` and
   * `montague.rule-on-show` on the turnstile's sort. Both, unless the theory
   * names exactly one. The other is reported where it is written, and the
   * line still closes its box, so the structure and drawing are unchanged.
   */
  readonly closingLines: boolean;
  readonly ruleOnShow: boolean;
  /**
   * A typed assumption's closing rule, by the assumption rule's name — the
   * `montague.closed-by.<rule>` role (Bonevac's ACP and AIP).
   */
  readonly closedBy: ReadonlyMap<string, string>;
  /**
   * The rules that close a box (`@syntax role montague.closes-box`): only
   * these may close one, unless `anyRuleCloses`, and none of them may
   * justify an ordinary line. Declared, not read off signatures, since a rule
   * that closes a box can have the very signature of one that does not
   * (Hardegree's DD and REP).
   */
  readonly closers: ReadonlySet<string>;
  /** The rule a rule-less box closes with otherwise (`montague.default-closing`). */
  readonly defaultClosing: string | null;
  /**
   * Each rule's `@fallback`, by name. A box closing without a closing line
   * is cited by the first rule along its rule's chain whose shape the box
   * can supply, so a chain may join rules of different shapes, the most
   * demanding first (Hardegree's unnumbered `∨D`: `or_d6`, …, `or_d2`).
   */
  readonly fallbacks: ReadonlyMap<string, string>;
  /**
   * Whether premise lines (the `premise` role's rule) must open the proof,
   * before any other line (`montague.premises-at-top` on the turnstile's
   * sort: Bonevac, as the old Carnap reads him). Otherwise a premise line may
   * stand anywhere.
   */
  readonly premisesAtTop: boolean;
  readonly shapes: ReadonlyMap<string, BoxRuleShape>;
}

export interface MontagueReaders {
  /** The theory's box rules; without them a box closes only by a closing
   *  line or a rule written on its Show line, and cites one line. */
  readonly boxRules?: MontagueBoxRules | null;
  /**
   * The goal's context — its premises — in engine text (see
   * `goalContextText`): `""` for none, and `null` for a playground, whose
   * premises are whatever its `PR` lines state.
   */
  readonly premises?: string | null;
  readonly readFormula?: ProofFormulaReader;
  readonly readRule?: ProofRuleReader;
}

type LineKind = "closing" | "line" | "show";

/** One numbered step, as the walk leaves it. */
export interface MontagueLine {
  /** Absolute indentation columns of the Show lines whose boxes enclose this
   *  line, outermost first — where the editor draws each box's bar. */
  readonly bars: readonly number[];
  /** For a closing line, the step of the Show line it closes. */
  readonly closes: number | null;
  /** The line's own indentation column, common indent included. */
  readonly column: number;
  /** Engine text, for a Show or ordinary line; `""` for a closing line. */
  readonly formula: string;
  /** An ordinary line citing an assumption rule, which opens nothing but
   *  adds its formula to its box's context. */
  readonly isAssumption: boolean;
  readonly kind: LineKind;
  /**
   * An ordinary line with lines indented deeper under it, which opens a box
   * of its own — a *case box* with no Show line — as indentation opens a
   * subproof in Fitch. Its formula, if it is an assumption, is assumed in
   * that box alone, so cases written one after another do not stack.
   */
  readonly opensCase: boolean;
  readonly refs: readonly number[];
  readonly rule: string;
  /**
   * Scope ids from the outermost in. For a Show line, the scope it sits in;
   * for a closing line, the box it closes, whose lines it may cite. A Show
   * line's `rule` and `refs` are the ones written on it (Hardegree), and its
   * refs are checked from where it stands.
   */
  readonly scopePath: readonly number[];
  readonly sourceLine: number;
  readonly step: number;
  readonly variables: readonly ProofVariable[] | null;
}

interface Frame {
  /** A case box, opened by an ordinary line: it has no Show line and no
   *  closing of its own (its `showStep` is the line that opened it). */
  readonly case: boolean;
  /** The indentation of the box's lines, fixed by its first. */
  contentWidth: number | null;
  /** The rule the box's first line cites (`""` for none), once it has one. */
  firstRule: string | null;
  /** Explicit citations on the Show line (Hardegree), checked as its own. */
  readonly refs: readonly number[];
  /** The rule written on the Show line, or `""` for none. */
  readonly rule: string;
  readonly scopeId: number;
  readonly scopePath: readonly number[];
  readonly showStep: number;
  readonly sourceLine: number;
  readonly width: number;
}

/**
 * A box that closes without a closing line — at the first line indented no
 * deeper than its Show line, or at the end — under a rule that comes from the
 * Show line (Hardegree) or from the theory (Bonevac). Its step is emitted
 * right after the box's last line.
 */
interface ImplicitClosing {
  /** The box's last step; its own step follows it. */
  readonly afterStep: number;
  /**
   * Ended by the end of the text, not by a line: the closing is tried, so a
   * finished proof is certified, but the student has not said the box is done,
   * so nothing about it is reported.
   */
  readonly atEnd: boolean;
  readonly boxPath: readonly number[];
  /** Explicit citations, which follow the ones the box implies. */
  readonly refs: readonly number[];
  readonly rule: string;
  readonly showStep: number;
  readonly sourceLine: number;
}

const SHOW = /^(?:show|Show|SHOW)(?=$|[\s:])/;

/**
 * Whether a line is a Show line: `Show`, `show` or `SHOW` first, then a colon,
 * a space or nothing. The editor asks too, to indent the line after one.
 */
export function isShowLine(line: string): boolean {
  return SHOW.test(line.trim());
}
const STEP = /^\d+$/;

function leadingWidth(line: string): number {
  const match = /^[ \t]*/.exec(line);
  return match === null ? 0 : match[0].length;
}

/** The rule name and citations after a justification's colon. */
function readJustification(
  justification: string,
  sourceLine: number,
  diagnostics: MontagueDiagnostic[],
): { readonly at: number; readonly cited: string; readonly refs: number[] } {
  const tokens = justification
    .trim()
    .split(/[\s,]+/)
    .filter((token) => token.length > 0);
  const cited = tokens[0] ?? "";
  const refs: number[] = [];

  if (cited.length === 0) {
    diagnostics.push({ code: "missing_rule", sourceLine });
  }

  for (const token of tokens.slice(1)) {
    if (!STEP.test(token)) {
      diagnostics.push({
        code: "bad_reference",
        params: { token },
        sourceLine,
      });
      continue;
    }

    refs.push(Number(token));
  }

  return { at: justification.search(/\S/), cited, refs };
}

/** A box something ended: a closing line, a dedent, or the end of the text. */
export interface MontagueBoxEnd {
  /** Ended by the end of the text rather than by a line the student wrote. */
  readonly atEnd: boolean;
  /** The Show line's column, where the box's bar runs. */
  readonly column: number;
  /** The source line the box's corner goes under: its closing line, or its
   *  last line where nothing closed it. */
  readonly lastLine: number;
  readonly showLine: number;
}

/**
 * Walk the source once, giving every step its kind, scope path and bars. The
 * one walk behind {@link montagueToAuf} and {@link montagueBoxGeometry}, so the
 * boxes the student sees are the contexts the compiler checks.
 */
export function walkMontague(
  text: string,
  notations: Pick<MontagueNotations, "assumptionRule" | "premiseRule">,
  readFormula: ProofFormulaReader = ENGINE_TEXT,
  readRule: ProofRuleReader = ENGINE_RULE,
  boxRules: MontagueBoxRules | null = null,
  caseBoxes: boolean = boxRules?.caseBoxes ?? false,
): {
  readonly diagnostics: MontagueDiagnostic[];
  readonly formulaProblems: MontagueFormulaProblem[];
  readonly lines: MontagueLine[];
  readonly rawLineCount: number;
  readonly ruleProblems: MontagueRuleProblem[];
  /** The formulas each scope assumes, by scope id; scope 0 is outermost. */
  readonly scopeAssumptions: ReadonlyMap<number, readonly string[]>;
  /** The scopes that are case boxes. */
  readonly caseScopes: ReadonlySet<number>;
  /** Where each Show line's box closed, by the Show line's step. */
  readonly closedAt: ReadonlyMap<number, number>;
  /** Boxes that closed without a closing line, innermost first per step. */
  readonly implicitClosings: readonly ImplicitClosing[];
  /** Every box something ended, in the order they ended. */
  readonly boxEnds: readonly MontagueBoxEnd[];
} {
  const rawLines = text.split("\n");
  const diagnostics: MontagueDiagnostic[] = [];
  const formulaProblems: MontagueFormulaProblem[] = [];
  const ruleProblems: MontagueRuleProblem[] = [];
  const assumptions = new Set([
    readRule(notations.assumptionRule) ?? notations.assumptionRule,
    ...(boxRules?.assumptions ?? []),
  ]);
  const premise =
    notations.premiseRule === null
      ? null
      : (readRule(notations.premiseRule) ?? notations.premiseRule);

  const proofLines = rawLines
    .map((raw, sourceLine) => ({ raw, sourceLine }))
    .filter((line) => line.raw.trim().length > 0);
  const minIndent = proofLines.reduce(
    (least, line) => Math.min(least, leadingWidth(line.raw)),
    Number.POSITIVE_INFINITY,
  );
  const baseIndent = Number.isFinite(minIndent) ? minIndent : 0;

  const frames: Frame[] = [];
  const lines: MontagueLine[] = [];
  const scopeAssumptions = new Map<number, string[]>([[0, []]]);
  const closedAt = new Map<number, number>();
  const implicitClosings: ImplicitClosing[] = [];
  const boxEnds: MontagueBoxEnd[] = [];
  const caseScopes = new Set<number>();
  const closingLines = boxRules?.closingLines ?? true;
  const ruleOnShow = boxRules?.ruleOnShow ?? true;
  let nextScopeId = 1;

  const markEnd = (step: number, frame: Frame, atEnd: boolean): void => {
    const last = lines[step - 1];
    if (last !== undefined) {
      boxEnds.push({
        atEnd,
        column: frame.width + baseIndent,
        lastLine: last.sourceLine,
        showLine: frame.sourceLine,
      });
    }
  };

  /**
   * A box ends without a closing line, its last line being `lastStep`. It
   * closes if it has a rule to close by — its Show line's, or the theory's
   * for a box that opened as this one did — and is otherwise unclosed: an
   * error where a later line ended it, work in progress at the end.
   */
  const endBox = (frame: Frame, lastStep: number, atEnd: boolean): void => {
    markEnd(lastStep, frame, atEnd);
    if (frame.case) {
      return;
    }
    const rule =
      frame.rule !== ""
        ? frame.rule
        : ((frame.firstRule === null
            ? undefined
            : boxRules?.closedBy.get(frame.firstRule)) ??
          boxRules?.defaultClosing ??
          null);

    if (rule === null) {
      if (!atEnd) {
        diagnostics.push({
          // Advise the way of closing the theory takes.
          code: closingLines ? "unclosed_show" : "show_needs_rule",
          sourceLine: frame.sourceLine,
        });
      }
      return;
    }

    closedAt.set(frame.showStep, lastStep);
    implicitClosings.push({
      afterStep: lastStep,
      atEnd,
      boxPath: [...frame.scopePath, frame.scopeId],
      refs: frame.refs,
      rule,
      showStep: frame.showStep,
      sourceLine: frame.sourceLine,
    });
  };

  const read = (
    formulaText: string,
    column: number,
    sourceLine: number,
  ): { formula: string; variables: readonly ProofVariable[] | null } => {
    const reading = readFormula(formulaText);

    if (reading.ok) {
      return { formula: reading.text, variables: reading.variables ?? null };
    }

    for (const error of reading.errors) {
      formulaProblems.push({
        column,
        error,
        formula: formulaText,
        sourceLine,
      });
    }

    return { formula: formulaText, variables: null };
  };

  /**
   * The rule `cited` names, recording a name the theory does not have. A
   * known rule is checked against where it is written: one that closes a box
   * only where a box closes (`closing`), and every other rule only elsewhere.
   */
  const resolve = (
    cited: string,
    column: number,
    sourceLine: number,
    closing: boolean,
  ): string => {
    if (cited.length === 0) {
      return "";
    }

    const resolved = readRule(cited);

    if (resolved === null) {
      ruleProblems.push({ column, rule: cited, sourceLine });
      return cited;
    }

    const closer = boxRules?.closers.has(resolved);
    const misplaced = closing
      ? closer === false && boxRules?.anyRuleCloses === false
      : closer === true;

    if (misplaced) {
      diagnostics.push({
        code: closing ? "rule_does_not_close" : "closing_rule_on_line",
        params: { rule: cited },
        sourceLine,
      });
    }

    return resolved;
  };

  for (const [index, line] of proofLines.entries()) {
    const step = index + 1;
    const indent = leadingWidth(line.raw);
    const width = indent - baseIndent;
    const content = line.raw.trim();
    const kind: LineKind = content.startsWith(":")
      ? "closing"
      : isShowLine(content)
        ? "show"
        : "line";

    if (kind === "closing") {
      // Boxes indented deeper than this line end here without it.
      while ((frames.at(-1)?.width ?? -1) > width) {
        const frame = frames.pop();
        if (frame !== undefined) {
          endBox(frame, step - 1, false);
        }
      }

      const frame = frames.at(-1)?.width === width ? frames.pop() : undefined;
      const justification = readJustification(
        content.slice(1),
        line.sourceLine,
        diagnostics,
      );
      const rule = resolve(
        justification.cited,
        indent + 1 + justification.at,
        line.sourceLine,
        true,
      );

      if (frame === undefined) {
        diagnostics.push({
          code: "unmatched_closing",
          sourceLine: line.sourceLine,
        });
      } else {
        if (!closingLines) {
          diagnostics.push({
            code: "closing_line_not_taken",
            sourceLine: line.sourceLine,
          });
        }
        closedAt.set(frame.showStep, step);
        boxEnds.push({
          atEnd: false,
          column: frame.width + baseIndent,
          lastLine: line.sourceLine,
          showLine: frame.sourceLine,
        });
      }

      lines.push({
        bars: frames.map((open) => open.width + baseIndent),
        closes: frame?.showStep ?? null,
        column: indent,
        formula: "",
        isAssumption: false,
        kind,
        opensCase: false,
        refs: justification.refs,
        rule,
        scopePath:
          frame === undefined
            ? [0, ...frames.map((open) => open.scopeId)]
            : [...frame.scopePath, frame.scopeId],
        sourceLine: line.sourceLine,
        step,
        variables: [],
      });
      continue;
    }

    // A Show or ordinary line belongs to the innermost box indented less
    // than it; every box at or past its indentation has ended.
    while (frames.length > 0 && width <= (frames.at(-1)?.width ?? -1)) {
      const frame = frames.pop();
      if (frame !== undefined) {
        endBox(frame, step - 1, false);
      }
    }

    const box = frames.at(-1);

    if (box === undefined) {
      if (width !== 0) {
        diagnostics.push({
          code: "inconsistent_indentation",
          sourceLine: line.sourceLine,
        });
      }
    } else if (box.contentWidth === null) {
      box.contentWidth = width;
    } else if (box.contentWidth !== width) {
      diagnostics.push({
        code: "inconsistent_indentation",
        sourceLine: line.sourceLine,
      });
    }

    const scopePath = [0, ...frames.map((open) => open.scopeId)];
    const bars = frames.map((open) => open.width + baseIndent);

    if (kind === "show") {
      const rest = content.slice(4);
      const afterColon = rest.startsWith(":") ? rest.slice(1) : rest;
      // A rule may follow the formula after a further colon (Hardegree's
      // `Show P → Q :CD`); an empty one (Bonevac's `Show P :`) is no rule.
      const ruleColon = afterColon.lastIndexOf(":");
      const formulaPart =
        ruleColon === -1 ? afterColon : afterColon.slice(0, ruleColon);
      const formulaText = formulaPart.trim();
      const column = indent + content.length - afterColon.trimStart().length;
      const justification =
        ruleColon === -1 || afterColon.slice(ruleColon + 1).trim() === ""
          ? { at: 0, cited: "", refs: [] }
          : readJustification(
              afterColon.slice(ruleColon + 1),
              line.sourceLine,
              diagnostics,
            );
      const rule = resolve(
        justification.cited,
        indent +
          (content.length - afterColon.length) +
          ruleColon +
          1 +
          justification.at,
        line.sourceLine,
        true,
      );

      if (rule !== "" && !ruleOnShow) {
        diagnostics.push({
          code: "rule_on_show_not_taken",
          sourceLine: line.sourceLine,
        });
      }

      if (formulaText.length === 0) {
        diagnostics.push({
          code: "missing_show_formula",
          sourceLine: line.sourceLine,
        });
      }

      const { formula, variables } = read(
        formulaText,
        column,
        line.sourceLine,
      );
      // A box opening with a Show line opens with no typed assumption.
      noteFirstRule(frames, "");
      const scopeId = nextScopeId;
      nextScopeId += 1;
      scopeAssumptions.set(scopeId, []);
      frames.push({
        case: false,
        contentWidth: null,
        firstRule: null,
        refs: justification.refs,
        rule,
        scopeId,
        scopePath,
        showStep: step,
        sourceLine: line.sourceLine,
        width,
      });
      lines.push({
        bars,
        closes: null,
        column: indent,
        formula,
        isAssumption: false,
        kind,
        opensCase: false,
        refs: justification.refs,
        rule,
        scopePath,
        sourceLine: line.sourceLine,
        step,
        variables,
      });
      continue;
    }

    const colon = content.lastIndexOf(":");

    if (colon === -1) {
      diagnostics.push({
        code: "missing_justification",
        sourceLine: line.sourceLine,
      });
    }

    const formulaText = (
      colon === -1 ? content : content.slice(0, colon)
    ).trim();
    const justification =
      colon === -1
        ? { at: 0, cited: "", refs: [] }
        : readJustification(
            content.slice(colon + 1),
            line.sourceLine,
            diagnostics,
          );
    const rule = resolve(
      justification.cited,
      indent + colon + 1 + justification.at,
      line.sourceLine,
      false,
    );
    const { formula, variables } = read(formulaText, indent, line.sourceLine);

    const isAssumption = rule.length > 0 && assumptions.has(rule);
    // A line with deeper lines under it opens a case box, which holds the
    // line itself: its assumption is the box's, not the enclosing box's.
    const next = proofLines[index + 1];
    const opensCase =
      caseBoxes &&
      next !== undefined &&
      !next.raw.trim().startsWith(":") &&
      leadingWidth(next.raw) > indent;
    let linePath = scopePath;

    noteFirstRule(frames, rule);

    if (opensCase) {
      const scopeId = nextScopeId;
      nextScopeId += 1;
      scopeAssumptions.set(scopeId, []);
      caseScopes.add(scopeId);
      linePath = [...scopePath, scopeId];
      frames.push({
        case: true,
        contentWidth: null,
        firstRule: null,
        refs: [],
        rule: "",
        scopeId,
        scopePath,
        showStep: step,
        sourceLine: line.sourceLine,
        width,
      });

      if (!isAssumption) {
        diagnostics.push({
          code: "case_needs_assumption",
          sourceLine: line.sourceLine,
        });
      }
    }

    if (isAssumption) {
      scopeAssumptions.get(linePath.at(-1) ?? 0)?.push(formula);
    } else if (rule.length > 0 && rule === premise) {
      scopeAssumptions.get(0)?.push(formula);

      if (
        boxRules?.premisesAtTop === true &&
        !lines.every((earlier) => earlier.rule === premise)
      ) {
        diagnostics.push({
          code: "premise_not_at_top",
          params: { rule: justification.cited },
          sourceLine: line.sourceLine,
        });
      }
    }

    lines.push({
      bars,
      closes: null,
      column: indent,
      formula,
      isAssumption,
      kind,
      opensCase,
      refs: justification.refs,
      rule,
      scopePath: linePath,
      sourceLine: line.sourceLine,
      step,
      variables,
    });
  }

  // What is still open at the end ends there.
  while (frames.length > 0) {
    const frame = frames.pop();
    if (frame !== undefined) {
      endBox(frame, lines.length, true);
    }
  }

  return {
    boxEnds,
    caseScopes,
    closedAt,
    diagnostics,
    formulaProblems,
    implicitClosings,
    lines,
    rawLineCount: rawLines.length,
    ruleProblems,
    scopeAssumptions,
  };
}

/** The innermost open box's first line, if this is it, cites `rule`. */
function noteFirstRule(frames: readonly Frame[], rule: string): void {
  const box = frames.at(-1);
  if (box !== undefined && box.firstRule === null) {
    box.firstRule = rule;
  }
}

/**
 * One thing a box rule can cite from a box: a line directly in it, or a case
 * box directly in it. A case box stands for its last line, `Γ , φ ⊢ χ` with
 * its assumption still open, where the rule wants a conclusion, and for its
 * first line, the assumption, where the rule wants an assumption.
 */
interface BoxItem {
  /** Whether the item can stand for an assumption: an assumption line, or a
   *  case box headed by one. */
  readonly isAssumption: boolean;
  /** What a conclusion premise cites: the line, or the case box's last. */
  readonly step: number;
  /** What an assumption premise cites: the line, or the case box's first. */
  readonly top: number;
  readonly isCase: boolean;
}

/** A box's own items, in order (see {@link BoxItem}). */
function boxItems(
  lines: readonly MontagueLine[],
  caseScopes: ReadonlySet<number>,
  boxPath: readonly number[],
  after: number,
  through: number,
): BoxItem[] {
  const items: BoxItem[] = [];
  const caseItems = new Map<number, number>();
  const within = (path: readonly number[]): boolean =>
    boxPath.every((scope, i) => path[i] === scope);

  for (const line of lines) {
    if (
      line.kind === "closing" ||
      line.step <= after ||
      line.step > through ||
      !within(line.scopePath)
    ) {
      continue;
    }

    if (line.scopePath.length === boxPath.length) {
      items.push({
        isAssumption: line.isAssumption,
        isCase: false,
        step: line.step,
        top: line.step,
      });
      continue;
    }

    const scope = line.scopePath[boxPath.length] ?? -1;
    if (
      line.scopePath.length === boxPath.length + 1 &&
      caseScopes.has(scope)
    ) {
      const index = caseItems.get(scope);
      const item = index === undefined ? undefined : items[index];
      if (index === undefined || item === undefined) {
        // The case box's first line is the one that opened it.
        caseItems.set(scope, items.length);
        items.push({
          isAssumption: line.isAssumption,
          isCase: true,
          step: line.step,
          top: line.step,
        });
      } else {
        items[index] = { ...item, step: line.step };
      }
    }
  }

  return items;
}

/** Whether every scope of `cited` is still open on `citing`. */
function onOpenPath(
  cited: readonly number[],
  citing: readonly number[],
): boolean {
  return (
    cited.length <= citing.length &&
    cited.every((scope, index) => citing[index] === scope)
  );
}

/**
 * Translate Montague source `text` into `.auf` for `goalName`, writing each
 * sequent in the theory's own notations. Structural problems come back as
 * diagnostics beside a best-effort `proofText`, as `fitchToAuf`'s do.
 */
export function montagueToAuf(
  text: string,
  goalName: string,
  notations: MontagueNotations,
  readers: MontagueReaders = {},
): TranslatedMontagueProof {
  const premises = readers.premises ?? null;
  const boxRules = readers.boxRules ?? null;
  const walk = walkMontague(
    text,
    notations,
    readers.readFormula ?? ENGINE_TEXT,
    readers.readRule ?? ENGINE_RULE,
    boxRules,
  );
  const { closedAt, diagnostics, implicitClosings, lines, scopeAssumptions } =
    walk;

  // Citations. Each is checked from where its line stands: an ordinary line
  // from its own scope, a closing line from inside the box it closes.
  for (const line of lines) {
    for (const ref of line.refs) {
      const token = `${ref}`;
      const cited = ref >= 1 && ref < line.step ? lines[ref - 1] : undefined;

      if (cited === undefined) {
        diagnostics.push({
          code: "unknown_reference",
          params: { token },
          sourceLine: line.sourceLine,
        });
      } else if (cited.kind === "closing") {
        diagnostics.push({
          code: "closing_line_cited",
          params: { token },
          sourceLine: line.sourceLine,
        });
      } else if (
        cited.kind === "show" &&
        (closedAt.get(cited.step) ?? Number.POSITIVE_INFINITY) >= line.step
      ) {
        diagnostics.push({
          code: "open_show_cited",
          params: { token },
          sourceLine: line.sourceLine,
        });
      } else if (!onOpenPath(cited.scopePath, line.scopePath)) {
        diagnostics.push({
          code: "inaccessible_reference",
          params: { token },
          sourceLine: line.sourceLine,
        });
      }
    }
  }

  // The outermost context: the goal's premises, or — with no goal — the
  // premises the proof's own `PR` lines state.
  const outermost =
    premises === null
      ? [...(scopeAssumptions.get(0) ?? [])]
      : premises.length === 0
        ? []
        : [premises];

  const contextOf = (scopePath: readonly number[]): string[] => {
    const seen = new Set<string>();
    const formulas: string[] = [];

    for (const [depth, scope] of scopePath.entries()) {
      for (const formula of depth === 0
        ? outermost
        : (scopeAssumptions.get(scope) ?? [])) {
        if (!seen.has(formula)) {
          seen.add(formula);
          formulas.push(formula);
        }
      }
    }

    return formulas;
  };

  const variablesOf = new Map<string, readonly ProofVariable[] | null>();
  for (const line of lines) {
    if (line.kind !== "closing") {
      variablesOf.set(line.formula, line.variables);
    }
  }

  const bodyLines: string[] = [];
  const owners: { sourceLine: number }[] = [];
  let statement: ProofStatement | null = null;

  const emit = (
    label: number,
    scopePath: readonly number[],
    formula: string,
    rule: string,
    refs: readonly number[],
    sourceLine: number,
  ): void => {
    const formulas = contextOf(scopePath);
    const context =
      formulas.length === 0
        ? "_"
        : formulas.join(` ${notations.contextSymbol} `);
    const sequent = `${context} ${notations.sequentSymbol} ${formula}`;
    const citations = refs.map((ref) => `l${ref}`).join(", ");

    bodyLines.push(`l${label}: $ ${sequent} $ by ${rule} [${citations}]`);
    owners.push({ sourceLine });
    statement = {
      text: sequent,
      variables: unionVariables(
        [...formulas, formula].map((one) => variablesOf.get(one) ?? null),
      ),
    };
  };

  // A box closing without a closing line cites what its rule's shape says
  // the box supplies: its first assumption lines and its last lines, then
  // whatever its Show line cites explicitly.
  const closingsAfter = new Map<number, ImplicitClosing[]>();
  for (const closing of implicitClosings) {
    const after = closingsAfter.get(closing.afterStep) ?? [];
    after.push(closing);
    closingsAfter.set(closing.afterStep, after);
  }

  /**
   * How the box `items` supplies `rule`'s premises: its first assumption
   * lines and its last lines, then whatever its Show line cites explicitly.
   * A problem says why the box does not fit the rule's shape; the
   * citations are what the line cites all the same.
   */
  const citeBox = (
    items: readonly BoxItem[],
    rule: string,
    closing: ImplicitClosing,
  ): { problem: MontagueDiagnostic | null; refs: number[] } => {
    const shape = boxRules?.shapes.get(rule) ?? {
      assumptions: 0,
      premises: closing.refs.length + 1,
    };
    const fromBox = shape.premises - closing.refs.length;
    const leading = Math.min(shape.assumptions, Math.max(fromBox, 0));
    const trailing = fromBox - leading;

    if (fromBox < 0) {
      return {
        problem: {
          code: "too_many_citations",
          params: { premises: `${shape.premises}` },
          sourceLine: closing.sourceLine,
        },
        refs: [],
      };
    }

    // The first items stand for the rule's assumptions and the last for its
    // conclusions. A case box may be both, its top line the assumption and
    // its last the conclusion (CD written as a case box), so the two ends may
    // share items only where those items are case boxes.
    const shared = Math.max(0, fromBox - items.length);
    const fits =
      shared === 0 ||
      (shared <= Math.min(leading, trailing) &&
        items.slice(leading - shared, leading).every((item) => item.isCase));

    if (!fits) {
      return {
        problem: {
          code: "box_too_short",
          params: { lines: `${fromBox}` },
          sourceLine: closing.sourceLine,
        },
        refs: [],
      };
    }

    const first = items.slice(0, leading);

    return {
      problem: first.every((line) => line.isAssumption)
        ? null
        : {
            code: "box_needs_assumptions",
            params: { lines: `${leading}` },
            sourceLine: closing.sourceLine,
          },
      refs: [
        ...first.map((item) => item.top),
        ...items.slice(items.length - trailing).map((item) => item.step),
      ],
    };
  };

  /**
   * The rule a box closing without a closing line is cited by, and its
   * citations: the first rule along the closing rule's `@fallback` chain
   * whose shape the box supplies, or else the closing rule itself, with the
   * reason it does not fit. A box the end of the text closed is still being
   * written: one too short for its rule, or not yet opened by its
   * assumptions, is not tried (`null`).
   */
  const impliedCitations = (
    closing: ImplicitClosing,
  ): { refs: number[]; rule: string } | null => {
    const items = boxItems(
      lines,
      walk.caseScopes,
      closing.boxPath,
      closing.showStep,
      closing.afterStep,
    );
    const head = citeBox(items, closing.rule, closing);

    for (
      let rule = boxRules?.fallbacks.get(closing.rule);
      head.problem !== null && rule !== undefined;
      rule = boxRules?.fallbacks.get(rule)
    ) {
      const tried = citeBox(items, rule, closing);
      if (tried.problem === null) {
        return { refs: tried.refs, rule };
      }
    }

    if (head.problem !== null) {
      if (closing.atEnd && head.problem.code !== "too_many_citations") {
        return null;
      }
      diagnostics.push(head.problem);
    }

    return { refs: head.refs, rule: closing.rule };
  };

  const quietLines: number[] = [];
  const emitClosingsAfter = (step: number): void => {
    for (const closing of closingsAfter.get(step) ?? []) {
      const show = lines[closing.showStep - 1];
      const implied = impliedCitations(closing);
      if (show !== undefined && implied !== null) {
        if (closing.atEnd) {
          quietLines.push(closing.sourceLine);
        }
        emit(
          show.step,
          show.scopePath,
          show.formula,
          implied.rule,
          [...implied.refs, ...closing.refs],
          closing.sourceLine,
        );
      }
    }
  };

  for (const line of lines) {
    if (line.kind === "line") {
      emit(
        line.step,
        line.scopePath,
        line.formula,
        line.rule,
        line.refs,
        line.sourceLine,
      );
    } else if (line.kind === "closing" && line.closes !== null) {
      const show = lines[line.closes - 1];

      if (show !== undefined) {
        emit(
          show.step,
          show.scopePath,
          show.formula,
          line.rule,
          line.refs,
          line.sourceLine,
        );
      }
    }

    emitClosingsAfter(line.step);
  }

  return {
    ...assembleProofText(goalName, bodyLines, owners),
    diagnostics,
    endsInBox: walk.boxEnds.some((end) => end.atEnd),
    formulaProblems: walk.formulaProblems,
    quietLines,
    ruleProblems: walk.ruleProblems,
    statement,
  };
}

/**
 * One line's box geometry, for the editor's guides. A box is drawn as a bar
 * at its Show line's column, from the Show line down, turning into a rule
 * under the line it ends on: the old Carnap's `guides="montague"`, with the
 * corner the book draws, and the book's struck-out "Show" on a box that has
 * ended.
 */
export interface MontagueBoxLine {
  /** Columns of the boxes running through this line, outermost first. */
  readonly bars: readonly number[];
  /**
   * The boxes drawn closed under this line, by their Show lines' columns: the
   * one a closing line closes, or every box ended on this line.
   */
  readonly closes: readonly number[];
  /** A Show line's own box, which starts here, by its column. */
  readonly opens: number | null;
  /** A Show line whose box is drawn closed: its "Show" is struck out. */
  readonly struck: boolean;
}

/**
 * The box geometry of every raw line — `null` for a blank line — from the same
 * walk as {@link montagueToAuf}, so the boxes drawn are the boxes checked.
 *
 * The drawing is structural, and says nothing about whether a box is right;
 * the squiggles do that. A box is drawn closed — a corner under it, its "Show"
 * struck out — once the student has ended it: with a closing line, or with a
 * line indented no deeper than its Show line, which in a Hardegree or Bonevac
 * proof closes it and in the Carnap book's is an error on the Show line.
 * Either way the student has left the box. No theory is needed for that, so
 * a review page needs none, beyond whether it has case boxes (below).
 *
 * The one exception is the end of the text, which the student has not
 * written: boxes still open there are drawn open, unless `complete` says the
 * whole proof is certified, in which case they closed by the end (a finished
 * Hardegree or Bonevac proof never dedents out of its outermost box). That
 * repeats the correctness mark, so pass it only where the mark may be shown.
 *
 * `caseBoxes` is the one thing taken from the theory (see
 * `MontagueBoxRules.caseBoxes`): whether lines indented under a line are a
 * box of their own.
 */
export function montagueBoxGeometry(
  text: string,
  complete = false,
  caseBoxes = false,
): (MontagueBoxLine | null)[] {
  const walk = walkMontague(
    text,
    { assumptionRule: "", premiseRule: null },
    ENGINE_TEXT,
    ENGINE_RULE,
    null,
    caseBoxes,
  );
  const geometry: (MontagueBoxLine | null)[] = Array.from(
    { length: walk.rawLineCount },
    () => null,
  );
  const drawn = walk.boxEnds.filter((end) => complete || !end.atEnd);
  const struck = new Set(drawn.map((end) => end.showLine));

  for (const line of walk.lines) {
    // A box's own last line still runs its bar; only a closing line, which
    // sits outside the box it closes, does not.
    geometry[line.sourceLine] = {
      bars: line.bars,
      closes: drawn
        .filter((end) => end.lastLine === line.sourceLine)
        .map((end) => end.column),
      opens: line.kind === "show" || line.opensCase ? line.column : null,
      struck: line.kind === "show" && struck.has(line.sourceLine),
    };
  }

  return geometry;
}
