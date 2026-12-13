/**
 * Translate a *Lemmon-style* proof into the linear `.auf` proof text the
 * Aufbau compiler consumes. Pure and DOM-free, so the editor (which compiles
 * the result) and the server tests share it, as they share `fitchToAuf`.
 *
 * A Lemmon proof has no subproofs. Each line lists, in a column at its left,
 * the numbers of the assumptions it depends on, and so states a sequent: those
 * assumptions' formulas ⊢ its own. That sequent is what is emitted. How a line
 * is written is `lines.ts`'s; this module knows no rule, and reads which lines
 * are assumptions from the theory's roles.
 *
 *  - **Discharge** is read from the rule's own signature
 *    (`exercise-kit/proof/citation-shapes.ts`). Where a rule discharges an
 *    assumption, the citation names the assumption's line and then the line
 *    for each premise resting on it: CP cites `1,5`, ∨E `1,2,3,4,5`. Only the
 *    conclusions reach the `.auf`; the engine's rule wants no more.
 *  - **The column** is checked here. An assumption depends on itself alone,
 *    and any other line on what the lines it cites depend on, less what its
 *    rule discharges. The cited lines' columns are taken as they are written,
 *    so one wrong column is reported once and not on every line below it. The
 *    engine would not refuse a column that is too big (its contexts are
 *    slack), and refuses one too small in terms that do not mention columns.
 *  - **Premises.** A premise is an assumption like any other. A line by the
 *    theory's `@syntax role premise` rule, if it has one, must state a premise
 *    of the goal.
 *  - **Unused premises.** A proof of `P, Q ⊢ P ∨ Q` need not use `Q`, but its
 *    last line then states less than the goal, `P ⊢ P ∨ Q`. Where the theory
 *    names a rule of weakening by role, a line the student does not see
 *    (`quiet`) brings in the goal's premises.
 *  - **Truth-functional consequence**, Goldfarb's TF, is a decision rather than
 *    a rule, and cites any number of lines (the theory's `cites-any` rule).
 *    Its line is written twice over: first on the cited lines' sentences, by
 *    the rule with its search's placeholder (`[auto?]`), then once for each
 *    cited line by the theory's `cut`, which swaps that line's sentence for
 *    what the line depends on. All but the last are quiet. The search fills
 *    the placeholder before the proof is compiled (`fill.ts`); this module
 *    only writes it.
 *  - **Flagged lines**, Goldfarb's EII, take `∃x φ` to φ for a variable the
 *    justification flags, and are a premise that only EIE discharges. The
 *    line depends on what the existential does and on itself. What its number
 *    stands for in a column is not its formula but `∃xφ → φ`, which makes the
 *    discharge sound whatever happens to the existential in between (as in
 *    Kalish and Montague's EI). The engine keeps the variable out of where it
 *    may not be; that it is new, and the one flagged, is checked here.
 *
 * Formulas are read in the theory's language (`readFormula`) and rule names
 * resolved through its aliases (`readRule`), exactly as for Fitch; see that
 * translator for what each reader does with a refusal.
 */

import type { RuleCitationShape } from "../../exercise-kit/proof/citation-shapes";
import type {
  LineFormulaProblem,
  ProofFormulaReader,
  ProofRuleReader,
  ProofVariable,
} from "../../exercise-kit/proof/formulas";
import {
  readLineFormula,
  unionVariables,
} from "../../exercise-kit/proof/formulas";
import { indentedLines } from "../../exercise-kit/proof/indented-lines";
import type { ProofStatement } from "../../exercise-kit/proof/playground";
import type { ProofLineSpan } from "../../exercise-kit/proof/proof-text";
import {
  assembleProofText,
  proofLineText,
  type SequentSymbols,
  sequentText,
} from "../../exercise-kit/proof/proof-text";
import type {
  CitedLine,
  LemmonCitationCode,
  LemmonCitations,
} from "./citations";
import { readCitations } from "./citations";
import { readLemmonLine } from "./lines";
import type { LemmonRules } from "./rules";

/** A sequent, its formulas in engine text. */
interface Sequent {
  readonly context: readonly string[];
  readonly formula: string;
}

/** The structural problems this translator can report. */
export type LemmonDiagnosticCode =
  | "assumption_dependencies"
  | "consequence_undecided"
  | "dependency_discharged"
  | "dependency_extra"
  | "dependency_missing"
  | "dependency_not_assumption"
  | "flag_absent"
  | "flag_missing"
  | "flag_not_new"
  | "missing_justification"
  | "missing_rule"
  | "not_a_consequence"
  | "not_a_premise"
  | "own_dependency_missing"
  | "wrong_line_number"
  | LemmonCitationCode;

/**
 * A structural problem, keyed to its source line: a code and its values, worded
 * by the widget's string map, as for Fitch (`FitchDiagnostic`).
 */
export interface LemmonDiagnostic {
  readonly code: LemmonDiagnosticCode;
  readonly params?: Readonly<Record<string, string>>;
  /** Zero-based index into the source text split on newlines. */
  readonly sourceLine: number;
}

/** A line citing a rule the theory does not have, by the name it cited. */
export interface LemmonRuleProblem {
  /** Character offset of the cited name within its line. */
  readonly column: number;
  readonly rule: string;
  readonly sourceLine: number;
}

/** Where a generated `.auf` line sits, and which source line produced it. */
export interface LemmonLineSpan extends ProofLineSpan {
  /** A line that is not the student's. */
  readonly quiet?: true;
  readonly sourceLine: number;
}

export interface TranslatedLemmonProof {
  readonly diagnostics: readonly LemmonDiagnostic[];
  /** Lines whose formula the theory's language refused, worded by the parser. */
  readonly formulaProblems: readonly LineFormulaProblem[];
  readonly lineSpans: readonly LemmonLineSpan[];
  /** `${goalName}\n----\n${body}` — the full text handed to `compile`. */
  readonly proofText: string;
  readonly ruleProblems: readonly LemmonRuleProblem[];
  /** What the student's last line asserts; `null` for a proof with no lines. */
  readonly statement: ProofStatement | null;
}

/** What the theory says, by role, that a Lemmon proof needs to know. */
export interface LemmonNotations extends SequentSymbols {
  /** The rule of assumptions (`A`). */
  readonly assumptionRule: string;
  /** The rule that states a premise of the problem (`Pr`), if the theory has
   *  one apart from assuming. Such a line depends on itself all the same, but
   *  must state one. */
  readonly premiseRule: string | null;
}

/** What a proof is read with, off the theory and the goal. */
export interface LemmonReaders {
  readonly citationShapes: ReadonlyMap<string, RuleCitationShape>;
  /** The goal's premises in engine text; `null` in a playground. */
  readonly premises: readonly string[] | null;
  readonly readFormula: ProofFormulaReader;
  readonly readRule: ProofRuleReader;
  readonly rules: LemmonRules;
}

/** The engine's admission of a line unproved, whose dependencies are whatever
 *  the student says. */
const ADMITTED_RULE = "sorry!";

/** A line read and numbered, with its formula in engine text. */
interface Step extends CitedLine {
  /** What its number stands for in a column: its formula, but for a flagged
   *  line. */
  readonly assumes: string;
  readonly formula: string;
  /** The names free in it; `null` where it did not read. */
  readonly free: readonly string[] | null;
  readonly variables: readonly ProofVariable[] | null;
}

/** A problem not yet put on its line. */
type Problem = Omit<LemmonDiagnostic, "sourceLine">;

export function lemmonToAuf(
  text: string,
  goalName: string,
  notations: LemmonNotations,
  readers: LemmonReaders,
): TranslatedLemmonProof {
  const { citationShapes, premises, readFormula, readRule, rules } = readers;
  const { consequence, flagged } = rules;
  const diagnostics: LemmonDiagnostic[] = [];
  const formulaProblems: LineFormulaProblem[] = [];
  const ruleProblems: LemmonRuleProblem[] = [];
  const steps: Step[] = [];
  const body: string[] = [];
  const owners: Pick<LemmonLineSpan, "quiet" | "sourceLine">[] = [];

  const resolve = (rule: string): string => readRule(rule) ?? rule;
  const premiseRule =
    notations.premiseRule === null ? null : resolve(notations.premiseRule);
  const assumptionRules = new Set(
    [resolve(notations.assumptionRule), premiseRule].filter(
      (rule) => rule !== null,
    ),
  );

  /** What a step's column stands for: its sequent's context. */
  const contextOf = (step: Step): readonly string[] => [
    ...new Set(
      step.dependencies.flatMap((number) => steps[number - 1]?.assumes ?? []),
    ),
  ];
  const emit = (
    label: string,
    sequent: Sequent,
    rule: string,
    citations: readonly string[] | null,
    owner: Pick<LemmonLineSpan, "quiet" | "sourceLine">,
  ): void => {
    body.push(
      proofLineText(
        label,
        sequentText(sequent.context, sequent.formula, notations),
        rule,
        citations,
      ),
    );
    owners.push(owner);
  };

  /**
   * A line by the any-citations rule (TF), as `l<n>_1 … l<n>`: the rule on
   * the cited lines' sentences, with its search's placeholders, then a cut for
   * each cited line, which swaps the line's sentence for what it depends on.
   * The last is the student's line and sequent.
   */
  const emitConsequence = (
    number: number,
    sequent: Sequent,
    premises: readonly number[],
    owners: Record<
      "quiet" | "student",
      Pick<LemmonLineSpan, "quiet" | "sourceLine">
    >,
  ): void => {
    if (consequence === null) {
      return;
    }
    const cited = premises.flatMap((premise) => steps[premise - 1] ?? []);
    const labelOf = (at: number): string =>
      at === cited.length ? `l${number}` : `l${number}_${at + 1}`;
    const contextAt = (at: number): string[] => [
      ...new Set([
        ...cited.slice(0, at).flatMap(contextOf),
        ...cited.slice(at).map((each) => each.formula),
      ]),
    ];

    emit(
      labelOf(0),
      { context: contextAt(0), formula: sequent.formula },
      consequence.rule,
      consequence.slots,
      cited.length === 0 ? owners.student : owners.quiet,
    );
    for (const [at, premise] of premises.entries()) {
      const last = at + 1 === cited.length;
      emit(
        labelOf(at + 1),
        last
          ? sequent
          : { context: contextAt(at + 1), formula: sequent.formula },
        consequence.cut,
        [`l${premise}`, labelOf(at)],
        last ? owners.student : owners.quiet,
      );
    }
  };

  for (const { raw, sourceLine } of indentedLines(text.split("\n")).lines) {
    const number = steps.length + 1;
    const line = readLemmonLine(raw, readRule);
    const { dependencies, justification } = line;
    const report = (problem: Problem): void => {
      diagnostics.push({ ...problem, sourceLine });
    };

    const { formula, free, variables } = readLineFormula(
      readFormula,
      line.formula === null
        ? ""
        : raw.slice(line.formula.from, line.formula.to),
      { column: line.formula?.from ?? 0, sourceLine },
      formulaProblems,
    );

    const name = justification?.rule?.text ?? "";
    const resolved = name === "" ? "" : readRule(name);
    const rule = resolved ?? name;
    const isFlagged = flagged !== null && rule === flagged.rule;
    const isConsequence = consequence !== null && rule === consequence.rule;

    if (line.number !== null && line.number !== number) {
      report({
        code: "wrong_line_number",
        params: { number: `${number}`, token: `${line.number}` },
      });
    }

    if (justification === null) {
      report({ code: "missing_justification" });
    } else if (justification.rule === null) {
      report({ code: "missing_rule" });
    } else if (resolved === null) {
      ruleProblems.push({
        column: justification.rule.at,
        rule: name,
        sourceLine,
      });
    }

    const cited = readCitations(
      justification,
      {
        discharges: rule === flagged?.discharge ? "flagged" : "assumed",
        name,
        // What the engine has TF prove from is not what the student cites.
        shape: isConsequence ? undefined : citationShapes.get(rule),
      },
      steps,
    );
    cited.problems.forEach(report);

    if (isFlagged) {
      flagProblems(justification?.flag ?? null, name, free, steps).forEach(
        report,
      );
    } else if (justification !== null && justification.flag !== null) {
      report({
        code: "bad_reference",
        params: { token: justification.flag },
      });
    }

    const existential = steps[(cited.premises[0] ?? 0) - 1];
    const step: Step = {
      assumes:
        isFlagged && existential !== undefined
          ? `(${existential.formula} ${flagged.conditional} ${formula})`
          : formula,
      dependencies,
      formula,
      free,
      hypothesis: assumptionRules.has(rule)
        ? "assumed"
        : isFlagged
          ? "flagged"
          : null,
      variables,
    };
    steps.push(step);

    if (
      rule !== "" &&
      rule === premiseRule &&
      premises !== null &&
      variables !== null &&
      !premises.includes(formula)
    ) {
      report({ code: "not_a_premise", params: { rule: name } });
    }

    if (step.hypothesis === "assumed") {
      if (dependencies.length !== 1 || dependencies[0] !== number) {
        report({
          code: "assumption_dependencies",
          params: { number: `${number}` },
        });
      }
    } else if (rule === ADMITTED_RULE) {
      for (const each of dependencies) {
        if ((steps[each - 1]?.hypothesis ?? null) === null) {
          report({
            code: "dependency_not_assumption",
            params: { token: `${each}` },
          });
        }
      }
    } else if (rule !== "" && resolved !== null) {
      dependencyProblems(
        dependencies,
        cited,
        isFlagged ? number : null,
      ).forEach(report);
    }

    const labels = cited.premises.map((premise) => `l${premise}`);
    const sequent = { context: contextOf(step), formula };

    if (
      isConsequence &&
      cited.problems.length === 0 &&
      [step, ...cited.premises.map((premise) => steps[premise - 1])].every(
        (each) => each !== undefined && each.variables !== null,
      )
    ) {
      emitConsequence(number, sequent, [...new Set(cited.premises)], {
        quiet: { quiet: true, sourceLine },
        student: { sourceLine },
      });
      continue;
    }

    emit(
      `l${number}`,
      sequent,
      rule,
      rule === ADMITTED_RULE && labels.length === 0 ? null : labels,
      { sourceLine },
    );
  }

  const last = steps.at(-1);

  if (last === undefined) {
    return {
      ...assembleProofText(goalName, body, owners),
      diagnostics,
      formulaProblems,
      ruleProblems,
      statement: null,
    };
  }

  const context = contextOf(last);

  if (premises !== null && premises.length > 0 && rules.weakening !== null) {
    emit(
      `l${steps.length + 1}`,
      { context: [...context, ...premises], formula: last.formula },
      rules.weakening,
      [`l${steps.length}`],
      { quiet: true, sourceLine: owners.at(-1)?.sourceLine ?? 0 },
    );
  }

  return {
    ...assembleProofText(goalName, body, owners),
    diagnostics,
    formulaProblems,
    ruleProblems,
    statement: {
      text: sequentText(context, last.formula, notations),
      variables: unionVariables([
        last.variables,
        ...last.dependencies.flatMap((number) => {
          const step = steps[number - 1];
          return step === undefined ? [] : [step.variables];
        }),
      ]),
    },
  };
}

/**
 * What is wrong with the variable a line flags. The rule is for one the proof
 * has not mentioned, or not freely; and since the existential it cites does
 * not, one free in the line is the one put for its variable.
 */
function flagProblems(
  flag: string | null,
  rule: string,
  free: readonly string[] | null,
  earlier: readonly Step[],
): readonly Problem[] {
  if (flag === null) {
    return [{ code: "flag_missing", params: { rule } }];
  }

  const line = earlier.findIndex(
    (step) => step.free?.includes(flag) === true,
  );

  if (line !== -1) {
    return [
      {
        code: "flag_not_new",
        params: { line: `${line + 1}`, name: flag, rule },
      },
    ];
  }

  return free === null || free.includes(flag)
    ? []
    : [{ code: "flag_absent", params: { name: flag, rule } }];
}

/**
 * What is wrong with the column a line is written with, given its citations
 * and, where the line is a premise itself, its `own` number.
 */
function dependencyProblems(
  written: readonly number[],
  { dependencies }: LemmonCitations,
  own: number | null,
): readonly Problem[] {
  if (dependencies === null) {
    return [];
  }

  const { discharged } = dependencies;
  const wanted = new Set(dependencies.inherited);
  if (own !== null) {
    wanted.add(own);
  }
  const about = (number: number) => ({ token: `${number}` });

  return [
    ...[...wanted]
      .filter((number) => !written.includes(number))
      .map((number) => ({
        code:
          number === own
            ? ("own_dependency_missing" as const)
            : ("dependency_missing" as const),
        params: about(number),
      })),
    ...written
      .filter((number) => !wanted.has(number))
      .map((number) => ({
        code: discharged.has(number)
          ? ("dependency_discharged" as const)
          : ("dependency_extra" as const),
        params: about(number),
      })),
  ];
}
