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
 * **Implicit boxes.** A line citing a rule the theory marks
 * `montague.implicit-box` (KM's EI) opens a box the student does not see: its
 * hypothesis joins the context of that line and every later one. The format
 * does not know what the hypothesis is. It writes a named unknown of the sort
 * the theory marks `montague.implicit-hypothesis` (`?h3`, from that sort's
 * `@unknown` prefix), and the opening
 * rule's own conclusion fills it (`∃xφ → φc` in KM); the engine solves a name
 * once for the whole proof. Each such box closes at the end of the proof,
 * newest first, by the hidden rule its `montague.closed-by.<rule>` names, which
 * may drop the hypothesis only where nothing else mentions its witness. That
 * is the whole-derivation condition the book states, checked by the engine:
 * one witness for two existentials, or a generalization over a witness, leaves
 * a hypothesis no closer can drop. The closers are tried but never reported
 * (`MontagueLineSpan.quiet`): while the proof is unfinished they fail for no
 * fault of the student's, and the empty mark says enough.
 *
 * The end of the text is not something the student wrote, so it never makes a
 * claim: a box still open there is work in progress and nothing about it is
 * reported. Where the end closes it by rule, the closing is still tried, so a
 * finished proof is certified, but its line is listed in `quietLines` for the
 * editor to keep the compiler's verdict on it to itself. That the last line
 * is not the goal is the editors' general rule for unfinished work, said by
 * the correctness mark rather than on a line (#551).
 *
 * Formulas are read in the theory's language (`readFormula`) and rule names
 * resolved through its aliases (`readRule`), exactly as for Fitch; see that
 * translator for what each reader does with a refusal.
 */

import type {
  LineFormulaProblem,
  ProofFormulaReader,
  ProofRuleReader,
  ProofVariable,
} from "../../exercise-kit/proof/formulas";
import {
  ENGINE_RULE,
  ENGINE_TEXT,
  readLineFormula,
  unionVariables,
} from "../../exercise-kit/proof/formulas";
import {
  indentedLines,
  type LineFormulaSpan,
  leadingWidth,
  trimmedSpan,
} from "../../exercise-kit/proof/indented-lines";
import type { ProofStatement } from "../../exercise-kit/proof/playground";
import type { ProofLineSpan } from "../../exercise-kit/proof/proof-text";
import {
  assembleProofText,
  proofLineText,
  type SequentSymbols,
  sequentText,
} from "../../exercise-kit/proof/proof-text";
import {
  type SideCondition,
  slotMarker,
} from "../../exercise-kit/proof/search-slots";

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
  | "instance_not_new"
  | "missing_justification"
  | "missing_rule"
  | "missing_show_formula"
  | "name_old"
  | "open_show_cited"
  | "premise_not_at_top"
  | "rule_does_not_close"
  | "rule_on_show_not_taken"
  | "show_needs_rule"
  | "too_many_citations"
  | "unclosed_show"
  | "unknown_reference"
  | "unmatched_closing"
  | "variable_not_arbitrary";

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
  /** An implicit box's hidden closer, whose compiler problems the editor does
   *  not report. */
  readonly quiet?: true;
}

export interface TranslatedMontagueProof {
  readonly diagnostics: readonly MontagueDiagnostic[];
  /** Lines whose formula the theory's language refused, worded by the
   *  parser. */
  readonly formulaProblems: readonly LineFormulaProblem[];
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
  /** The emitted steps, one per `.auf` line and in `lineSpans` order, as
   *  data: what `diagnose.ts` rewrites to find what to report. */
  readonly steps: readonly MontagueStep[];
  /** The named unknowns the steps hold, each with the line meant to solve
   *  it. */
  readonly unknowns: readonly MontagueUnknown[];
}

/** One emitted `.auf` line: `label: $ context ⊢ formula $ by rule [citations]`. */
export interface MontagueStep {
  readonly citations: readonly string[];
  /** Engine text of each context formula, named unknowns included. */
  readonly context: readonly string[];
  readonly formula: string;
  readonly label: string;
  readonly rule: string;
}

/**
 * A named unknown in the proof text: an implicit box's hypothesis (`?h3`)
 * or a box's hidden assumption (`?k5`, ND's new world). The engine solves it
 * from one line, `filler`; while that line fails it stays unsolved, and the
 * engine checks nothing that depends on it.
 */
export interface MontagueUnknown {
  /** The hidden closers that drop it from the context (an implicit box's);
   *  none for a hidden assumption, which its box's own closing drops. */
  readonly closers: readonly string[];
  /** The line whose statement fills it: the implicit box's opening line, or
   *  the closing step of the box that assumes it. */
  readonly filler: string;
  /** The quiet line stating a hidden assumption (`Γ, ?k ⊢ ?k`), which goes
   *  with it; `null` for an implicit box's hypothesis. */
  readonly hiddenLine: string | null;
  readonly name: string;
  /** The line whose error says it came back unsolved: the hidden line, or
   *  the opening line. */
  readonly signal: string;
  /** Whether it is a hidden assumption, which a side condition may rest on. */
  readonly world: boolean;
}

/** The `.auf` line a step is written as. */
export function montagueStepText(
  step: MontagueStep,
  notations: SequentSymbols,
): string {
  return proofLineText(
    step.label,
    sequentText(step.context, step.formula, notations),
    step.rule,
    step.rule === ADMITTED_RULE && step.citations.length === 0
      ? null
      : step.citations,
  );
}

/** The engine's admission, which `diagnose.ts` writes in a student's place. */
export const ADMITTED_RULE = "sorry!";

/** What the theory says, by role, that a Montague proof needs to know. */
export interface MontagueNotations extends SequentSymbols {
  /** The rule that assumes a formula in its box (`AS`). */
  readonly assumptionRule: string;
  /** The rule that cites a premise of the problem (`PR`), if the theory
   *  names one; without it, such a line is an ordinary rule line. */
  readonly premiseRule: string | null;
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
   * The rules whose lines open an implicit box (`montague.implicit-box`), each
   * with the hidden rule that closes it (`montague.closed-by.<rule>`).
   */
  readonly implicitBoxes: ReadonlyMap<string, string>;
  /**
   * The rules that must instantiate to a *new* name or variable
   * (`montague.new-instance`: KM's EI, Hardegree's ∃O and ◇O): one no earlier
   * line holds, free or bound — or, with `oldUnlessBoxedOrCancelled`, no old
   * line.
   */
  readonly newInstance: ReadonlySet<string>;
  /**
   * The box rules whose closing generalizes on an *arbitrary* name or
   * variable (`montague.arbitrary`: KM's UD, Hardegree's UD and ND): one free
   * on no line available from the box's Show line — or, with
   * `oldUnlessBoxedOrCancelled`, on no old line before it.
   */
  readonly arbitrary: ReadonlySet<string>;
  /**
   * Whether "old" means Hardegree's "occurs in a line that is neither boxed
   * nor cancelled" (`montague.old-unless-boxed-or-cancelled` on the
   * turnstile's sort; *Modal Logic*, ch. 4 §14 and ch. 6): an open Show line
   * makes a name old, a cancelled one does not, nor does a line in a closed
   * box. Otherwise `newInstance` counts every earlier line and `arbitrary`
   * the lines available from the Show line (Parsons' Kalish and Montague).
   */
  readonly oldUnlessBoxedOrCancelled: boolean;
  /**
   * How a rule is named to the student: its first `@syntax alias` (`◇O` for
   * `dia_o`), by axiom name. A rule without one is named as it is declared.
   */
  readonly ruleText: ReadonlyMap<string, string>;
  /**
   * Whether premise lines (the `premise` role's rule) must open the proof,
   * before any other line (`montague.premises-at-top` on the turnstile's
   * sort: Bonevac, as the old Carnap reads him). Otherwise a premise line may
   * stand anywhere.
   */
  readonly premisesAtTop: boolean;
  readonly shapes: ReadonlyMap<string, BoxRuleShape>;
  /**
   * The `@unknown` prefix of the sort marked `montague.implicit-hypothesis`: an implicit box's
   * hypothesis is written as a named unknown with it (`?h3`), for the opening
   * rule to fill. Without one, no implicit box opens.
   */
  readonly hypothesisPrefix: string | null;
  /**
   * The premises of each rule the student does not cite
   * (`@syntax role side-condition.<n>.<tactic>`; see
   * `exercise-kit/proof/search-slots.ts`): the format writes each as its
   * search's placeholder, filled before the proof is compiled. A rule's
   * shape leaves them out.
   */
  readonly sideConditions: ReadonlyMap<string, readonly SideCondition[]>;
  /**
   * The rules with a bound binder, which discharge a name of their own (ND's
   * new world, UD's variable). An implicit box inside a box such a rule
   * closes is discharged just before it, not after.
   */
  readonly eigenRules: ReadonlySet<string>;
  /**
   * Box rules whose box assumes something no line of it states
   * (`@syntax role montague.hidden-assumption`: ND's new world, `⊤ / i . n`),
   * with how many: each enters the box's context as a named unknown the
   * rule's own premise fills, as an implicit box's hypothesis does.
   */
  readonly hiddenAssumptions: ReadonlyMap<string, number>;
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
  /** The names of the variables occurring free in the formula; `null` where
   *  it would not read. */
  readonly free: readonly string[] | null;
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

/**
 * Where a line's formula is, as {@link walkMontague} reads it: a Show line's
 * after `Show` and its optional colon, up to a rule's colon (Hardegree's
 * `Show P → Q :CD`); an ordinary line's up to its justification's colon, the
 * last on the line; the space round it left out. `null` for a closing line,
 * which has no formula, and a blank one. What the editor's Shift-Alt-F
 * rewrites (gh #1).
 */
export function montagueFormulaSpan(line: string): LineFormulaSpan | null {
  const start = line.search(/\S/);

  if (start === -1 || line[start] === ":") {
    return null;
  }

  if (isShowLine(line)) {
    const afterShow = start + "show".length;
    const from = line[afterShow] === ":" ? afterShow + 1 : afterShow;
    const ruleColon = line.lastIndexOf(":");

    return trimmedSpan(
      line,
      from,
      ruleColon < from ? line.length : ruleColon,
    );
  }

  const colon = line.lastIndexOf(":");

  return trimmedSpan(line, start, colon === -1 ? line.length : colon);
}

const STEP = /^\d+$/;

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
  readonly formulaProblems: LineFormulaProblem[];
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
  const formulaProblems: LineFormulaProblem[] = [];
  const ruleProblems: MontagueRuleProblem[] = [];
  const assumptions = new Set([
    readRule(notations.assumptionRule) ?? notations.assumptionRule,
    ...(boxRules?.assumptions ?? []),
  ]);
  const premise =
    notations.premiseRule === null
      ? null
      : (readRule(notations.premiseRule) ?? notations.premiseRule);

  const { baseIndent, lines: proofLines } = indentedLines(rawLines);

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

  const read = (formulaText: string, column: number, sourceLine: number) =>
    readLineFormula(
      readFormula,
      formulaText,
      { column, sourceLine },
      formulaProblems,
    );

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
        free: [],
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

      const { formula, free, variables } = read(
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
        free,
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
    const { formula, free, variables } = read(
      formulaText,
      indent,
      line.sourceLine,
    );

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
      free,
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

  // Hardegree's old lines, as seen from `at`: an earlier line neither inside
  // a box closed by then nor a Show line cancelled by then. An open Show
  // line counts.
  const hardegreeOld = boxRules?.oldUnlessBoxedOrCancelled === true;
  const ruleText = (rule: string) => boxRules?.ruleText.get(rule) ?? rule;
  const old = (earlier: MontagueLine, at: MontagueLine) =>
    earlier.kind !== "closing" &&
    onOpenPath(earlier.scopePath, at.scopePath) &&
    (earlier.kind !== "show" ||
      (closedAt.get(earlier.step) ?? Number.POSITIVE_INFINITY) >= at.step);

  // A new instance: what the line holds beyond the line it cites must occur on
  // no earlier line, free or bound (the old Carnap's
  // `montagueNewExistentialConstraint`) — in Hardegree, on no old line; a
  // line adding nothing has instantiated to something already there. Only
  // refused, never relied on: the engine's own closer is what keeps a reused
  // witness from proving anything, so a forged certificate gains nothing by
  // skipping this.
  for (const line of lines) {
    if (
      line.kind !== "line" ||
      boxRules?.newInstance.has(line.rule) !== true ||
      line.variables === null
    ) {
      continue;
    }
    const cited =
      line.refs.length === 1 ? lines[(line.refs[0] ?? 0) - 1] : undefined;
    if (cited === undefined || cited.variables === null) {
      continue;
    }
    const before = new Set(cited.variables.map((one) => one.name));
    const added = new Set(
      line.variables
        .map((one) => one.name)
        .filter((name) => !before.has(name)),
    );
    const earlier = lines.slice(0, line.step - 1);
    if (hardegreeOld && added.size > 0) {
      for (const one of earlier) {
        const found = old(one, line)
          ? one.variables?.find((v) => added.has(v.name))
          : undefined;
        if (found !== undefined) {
          const name = found.display ?? found.name;
          diagnostics.push({
            code: "name_old",
            params: { line: `${one.step}`, name, rule: ruleText(line.rule) },
            sourceLine: line.sourceLine,
          });
          break;
        }
      }
    } else if (
      added.size === 0 ||
      earlier.some((one) => one.variables?.some((v) => added.has(v.name)))
    ) {
      diagnostics.push({
        code: "instance_not_new",
        params: { rule: ruleText(line.rule) },
        sourceLine: line.sourceLine,
      });
    }
  }

  // An arbitrary variable (`montague.arbitrary`: KM's UD, Hardegree's UD and
  // ND). What a closing generalizes on — free on the lines it cites, not on
  // its Show line (the quantifier's variable, the instance's name, ND's
  // world) — must occur free on no line *available* from the Show line: an
  // earlier line neither in a box closed by then nor a Show line still open
  // (Parsons' text, ch. 1 §8 and ch. 3 §7). In Hardegree it must be new where
  // the box opens: on no old line before the Show line. Only refused, never
  // relied on: the engine's eigenvariable proviso is what soundness needs,
  // and it sees only what the conclusion depends on, so it is the weaker of
  // the two. A box the end of the text closes reports nothing, as ever.
  const arbitrary = boxRules?.arbitrary ?? new Set<string>();
  const generalizing: {
    readonly cites: readonly number[];
    readonly rule: string;
    readonly show: number;
    readonly sourceLine: number;
  }[] = [];
  for (const line of lines) {
    if (
      line.kind === "closing" &&
      line.closes !== null &&
      arbitrary.has(line.rule)
    ) {
      generalizing.push({
        cites: line.refs,
        rule: line.rule,
        show: line.closes,
        sourceLine: line.sourceLine,
      });
    }
  }
  for (const closing of implicitClosings) {
    if (!closing.atEnd && arbitrary.has(closing.rule)) {
      // A box closing without a closing line cites its last line.
      generalizing.push({
        cites: [closing.afterStep, ...closing.refs],
        rule: closing.rule,
        show: closing.showStep,
        sourceLine: closing.sourceLine,
      });
    }
  }
  for (const closing of generalizing) {
    const show = lines[closing.show - 1];
    if (show?.free == null || show.variables === null) {
      continue;
    }
    const free = new Set(show.free);
    const generalized = new Set(
      closing.cites
        .flatMap((ref) => lines[ref - 1]?.free ?? [])
        .filter((name) => !free.has(name)),
    );
    const available = (earlier: MontagueLine) =>
      hardegreeOld
        ? old(earlier, show)
        : earlier.kind !== "closing" &&
          onOpenPath(earlier.scopePath, show.scopePath) &&
          (earlier.kind !== "show" ||
            (closedAt.get(earlier.step) ?? Number.POSITIVE_INFINITY) <
              show.step);
    for (const earlier of lines.slice(0, show.step - 1)) {
      const variable = available(earlier)
        ? earlier.free?.find((name) => generalized.has(name))
        : undefined;
      if (variable !== undefined) {
        const spelled =
          earlier.variables?.find((one) => one.name === variable)?.display ??
          variable;
        diagnostics.push(
          hardegreeOld
            ? {
                code: "name_old",
                params: {
                  line: `${earlier.step}`,
                  name: spelled,
                  rule: ruleText(closing.rule),
                },
                sourceLine: closing.sourceLine,
              }
            : {
                code: "variable_not_arbitrary",
                params: {
                  line: `${earlier.step}`,
                  rule: ruleText(closing.rule),
                  variable: spelled,
                },
                sourceLine: closing.sourceLine,
              },
        );
        break;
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

  // A box's hidden assumptions, by its scope: what its closing rule's premise
  // assumes that no line of the box states (ND's new world). Filled before
  // any line is written, from the box's closing (below).
  const hiddenByScope = new Map<number, readonly string[]>();

  const contextOf = (scopePath: readonly number[]): string[] => {
    const seen = new Set<string>();
    const formulas: string[] = [];

    for (const [depth, scope] of scopePath.entries()) {
      for (const formula of depth === 0
        ? outermost
        : [
            ...(scopeAssumptions.get(scope) ?? []),
            ...(hiddenByScope.get(scope) ?? []),
          ]) {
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

  // Implicit boxes, in the order they open: each line citing an implicit-box
  // rule, with the hypothesis it adds to its own context and every later one,
  // a named unknown its own rule fills.
  const hidden: {
    readonly closer: string;
    readonly hypothesis: string;
    readonly scopePath: readonly number[];
    readonly sourceLine: number;
    readonly step: number;
  }[] = [];
  const prefix = boxRules?.hypothesisPrefix ?? null;
  for (const line of lines) {
    const closer =
      line.kind === "line"
        ? boxRules?.implicitBoxes.get(line.rule)
        : undefined;
    if (closer !== undefined && prefix !== null) {
      hidden.push({
        closer,
        hypothesis: `${prefix}h${line.step}`,
        scopePath: line.scopePath,
        sourceLine: line.sourceLine,
        step: line.step,
      });
    }
  }

  const steps: MontagueStep[] = [];
  const owners: { quiet?: true; sourceLine: number }[] = [];
  let statement: ProofStatement | null = null;
  /** Every step `emit` wrote, with its context, for the closers at the end. */
  const emitted: {
    readonly formula: string;
    readonly formulas: readonly string[];
    readonly label: string;
  }[] = [];

  const write = (
    label: string,
    formulas: readonly string[],
    formula: string,
    rule: string,
    citations: readonly string[],
    owner: { quiet?: true; sourceLine: number },
  ): void => {
    steps.push({ citations, context: formulas, formula, label, rule });
    owners.push(owner);
    statement = {
      text: sequentText(formulas, formula, notations),
      variables: unionVariables(
        [...formulas, formula].map((one) => variablesOf.get(one) ?? null),
      ),
    };
  };

  /** The citations of a line by `rule`: the ones written, with its search's
   *  placeholder (`exact?`) at the place of each side condition, for the
   *  engine to fill before the proof is compiled. A slot goes in only where
   *  the written citations reach it, so a line citing too few is the
   *  engine's wrong number of citations, not a gap in the list. */
  const citationsOf = (rule: string, refs: readonly number[]): string[] => {
    const written = refs.map((ref) => `l${ref}`);
    const sides = new Map(
      (boxRules?.sideConditions.get(rule) ?? []).map((one) => [
        one.premise,
        slotMarker(one.tactic),
      ]),
    );
    const all: string[] = [];
    let next = 0;
    while (next < written.length || sides.has(all.length)) {
      const slot = sides.get(all.length);
      if (slot !== undefined) {
        all.push(slot);
      } else {
        all.push(written[next] ?? "");
        next += 1;
      }
    }
    return all;
  };

  /** The implicit boxes open where the walk has reached, oldest first: each
   *  opens at its line and is discharged where its explicit box closes. */
  const active: (typeof hidden)[number][] = [];

  /** Emit step `label`: its context is its scope's, and the hypotheses of the
   *  implicit boxes open at this point. */
  const emit = (
    label: number,
    scopePath: readonly number[],
    formula: string,
    rule: string,
    refs: readonly number[],
    sourceLine: number,
  ): void => {
    const formulas = [
      ...contextOf(scopePath),
      ...active.map((box) => box.hypothesis),
    ];

    emitted.push({ formula, formulas, label: `l${label}` });
    write(`l${label}`, formulas, formula, rule, citationsOf(rule, refs), {
      sourceLine,
    });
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

  // Each box's closing, read once: its rule and what it cites, before any
  // line is written, since a box's hidden assumptions follow from them.
  const impliedFor = new Map<
    ImplicitClosing,
    { refs: number[]; rule: string } | null
  >();
  for (const closing of implicitClosings) {
    impliedFor.set(closing, impliedCitations(closing));
  }
  // A box rule's hidden assumptions: named unknowns in the box's context,
  // which the rule's premise fills when the box closes.
  const boxes: { boxPath: readonly number[]; rule: string; show: number }[] =
    [];
  for (const line of lines) {
    if (line.kind === "closing" && line.closes !== null) {
      boxes.push({
        boxPath: line.scopePath,
        rule: line.rule,
        show: line.closes,
      });
    }
  }
  for (const closing of implicitClosings) {
    const read = impliedFor.get(closing);
    if (read !== null && read !== undefined) {
      boxes.push({
        boxPath: closing.boxPath,
        rule: read.rule,
        show: closing.showStep,
      });
    }
  }
  // Each is also written as a quiet assumption line at the top of its box,
  // which a side condition's `exact?` can then cite as it would any line.
  const hiddenLinesAt = new Map<
    number,
    { readonly boxPath: readonly number[]; readonly names: readonly string[] }
  >();
  for (const box of boxes) {
    const scope = box.boxPath.at(-1);
    const count = boxRules?.hiddenAssumptions.get(box.rule) ?? 0;
    if (scope !== undefined && count > 0 && prefix !== null) {
      const names = Array.from(
        { length: count },
        (_, index) =>
          `${prefix}k${box.show}${index === 0 ? "" : `x${index}`}`,
      );
      hiddenByScope.set(scope, names);
      hiddenLinesAt.set(box.show, { boxPath: box.boxPath, names });
    }
  }
  // A hidden assumption is stated by the theory's own assumption rule, as
  // the walk resolves it.
  const assumptionRule =
    (readers.readRule ?? ENGINE_RULE)(notations.assumptionRule) ??
    notations.assumptionRule;

  // Where each implicit box is discharged: at the closing of the innermost
  // explicit box around its line that has one (a case scope has none). The
  // Henkin closer cites only the line it closes over, so any point after its
  // last use is sound; this one keeps the hypothesis out of every closing
  // that discharges a name of its own (ND's world, UD's variable), which the
  // hypothesis may mention. A box left unread, and the outermost, discharge
  // at the end.
  const closingRuleOf = new Map<number, string>();
  for (const box of boxes) {
    const scope = box.boxPath.at(-1);
    if (scope !== undefined) {
      closingRuleOf.set(scope, box.rule);
    }
  }
  const dischargeAt = new Map<(typeof hidden)[number], number>();
  for (const box of hidden) {
    const scope = [...box.scopePath]
      .reverse()
      .find((one) => closingRuleOf.has(one));
    if (scope !== undefined) {
      dischargeAt.set(box, scope);
    }
  }

  /** Each implicit box's hidden closers, by its hypothesis. */
  const closersOf = new Map(
    hidden.map((box) => [box.hypothesis, [] as string[]]),
  );
  /** Lines `discharge` relabelled (`l7` → `l7o`), for the unknowns' fillers. */
  const renamed = new Map<string, string>();

  /** Drop `due` from the last line written, newest first, by their closers:
   *  the last closer takes the line's label, so what cites the line cites
   *  the line without them. */
  const discharge = (due: readonly (typeof hidden)[number][]): void => {
    const last = emitted.at(-1);
    const ordered = [...due]
      .reverse()
      .filter((box) => last?.formulas.includes(box.hypothesis));
    if (last === undefined || ordered.length === 0) {
      return;
    }
    const opened = `${last.label}o`;
    const index = steps.length - 1;
    const step = steps[index];
    if (step !== undefined) {
      steps[index] = { ...step, label: opened };
    }
    renamed.set(last.label, opened);
    let previous = opened;
    let formulas = last.formulas;
    for (const [index, box] of ordered.entries()) {
      formulas = formulas.filter((one) => one !== box.hypothesis);
      const label =
        index === ordered.length - 1 ? last.label : `l${box.step}w`;
      write(label, formulas, last.formula, box.closer, [previous], {
        quiet: true,
        sourceLine: box.sourceLine,
      });
      closersOf.get(box.hypothesis)?.push(label);
      previous = label;
    }
    emitted.push({ formula: last.formula, formulas, label: last.label });
  };

  /** Close the explicit box `scope` by `closeIt`, discharging the implicit
   *  boxes due there: before a closing whose rule binds a name of its own,
   *  on the box's last line; otherwise after, on the closing's line. */
  const closeBox = (
    scope: number | undefined,
    rule: string,
    closeIt: () => void,
  ): void => {
    const due = active.filter((box) => dischargeAt.get(box) === scope);
    const drop = (): void => {
      for (const box of due) {
        active.splice(active.indexOf(box), 1);
      }
    };
    if (boxRules?.eigenRules.has(rule) === true) {
      discharge(due);
      drop();
      closeIt();
    } else {
      closeIt();
      discharge(due);
      drop();
    }
  };

  const quietLines: number[] = [];
  const emitClosingsAfter = (step: number): void => {
    for (const closing of closingsAfter.get(step) ?? []) {
      const show = lines[closing.showStep - 1];
      const implied = impliedFor.get(closing) ?? null;
      if (show !== undefined && implied !== null) {
        if (closing.atEnd) {
          quietLines.push(closing.sourceLine);
        }
        closeBox(closing.boxPath.at(-1), implied.rule, () =>
          emit(
            show.step,
            show.scopePath,
            show.formula,
            implied.rule,
            [...implied.refs, ...closing.refs],
            closing.sourceLine,
          ),
        );
      }
    }
  };

  for (const line of lines) {
    const assumed = hiddenLinesAt.get(line.step);
    if (line.kind === "show" && assumed !== undefined) {
      for (const [index, name] of assumed.names.entries()) {
        write(
          `l${line.step}h${index}`,
          [
            ...contextOf(assumed.boxPath),
            ...active.map((box) => box.hypothesis),
          ],
          name,
          assumptionRule,
          [],
          { quiet: true, sourceLine: line.sourceLine },
        );
      }
    }
    if (line.kind === "line") {
      const opens = hidden.find((box) => box.step === line.step);
      if (opens !== undefined) {
        active.push(opens);
      }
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
        closeBox(line.scopePath.at(-1), line.rule, () =>
          emit(
            show.step,
            show.scopePath,
            show.formula,
            line.rule,
            line.refs,
            line.sourceLine,
          ),
        );
      }
    }

    emitClosingsAfter(line.step);
  }

  // The implicit boxes still open close at the end, newest first: a later
  // witness's hypothesis may mention an earlier witness, never the reverse.
  const final = emitted.at(-1);
  if (final !== undefined) {
    let previous = final.label;
    let formulas = final.formulas;
    for (const box of [...active].reverse()) {
      if (!formulas.includes(box.hypothesis)) {
        continue;
      }
      formulas = formulas.filter((one) => one !== box.hypothesis);
      const label = `l${box.step}w`;
      write(label, formulas, final.formula, box.closer, [previous], {
        quiet: true,
        sourceLine: box.sourceLine,
      });
      closersOf.get(box.hypothesis)?.push(label);
      previous = label;
    }
  }

  const labelOf = (label: string): string => renamed.get(label) ?? label;
  const unknowns: MontagueUnknown[] = [
    ...hidden.map((box) => ({
      closers: closersOf.get(box.hypothesis) ?? [],
      filler: labelOf(`l${box.step}`),
      hiddenLine: null,
      name: box.hypothesis,
      signal: labelOf(`l${box.step}`),
      world: false,
    })),
    ...[...hiddenLinesAt].flatMap(([show, { names }]) =>
      names.map((name, index) => ({
        closers: [],
        filler: labelOf(`l${show}`),
        hiddenLine: `l${show}h${index}`,
        name,
        signal: `l${show}h${index}`,
        world: true,
      })),
    ),
  ].filter((unknown) =>
    steps.some((step) => step.context.includes(unknown.name)),
  );

  return {
    ...assembleProofText(
      goalName,
      steps.map((step) => montagueStepText(step, notations)),
      owners,
    ),
    diagnostics,
    formulaProblems: walk.formulaProblems,
    quietLines,
    ruleProblems: walk.ruleProblems,
    statement,
    steps,
    unknowns,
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
