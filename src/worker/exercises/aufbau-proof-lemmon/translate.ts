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
import { readLemmonLine } from "./lines";

/** The structural problems this translator can report. */
export type LemmonDiagnosticCode =
  | "assumption_dependencies"
  | "bad_reference"
  | "dependency_discharged"
  | "dependency_extra"
  | "dependency_missing"
  | "dependency_not_assumption"
  | "missing_justification"
  | "missing_rule"
  | "not_a_premise"
  | "not_an_assumption"
  | "unknown_reference"
  | "wrong_citation_count"
  | "wrong_line_number";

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
  /** The line that brings in the goal's premises, which is not the student's. */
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
  /** The rule that adds to what a line depends on, if the theory has one. */
  readonly weakeningRule: string | null;
}

/** What a proof is read with, off the theory and the goal. */
export interface LemmonReaders {
  readonly citationShapes: ReadonlyMap<string, RuleCitationShape>;
  /** The goal's premises in engine text; `null` in a playground. */
  readonly premises: readonly string[] | null;
  readonly readFormula: ProofFormulaReader;
  readonly readRule: ProofRuleReader;
}

/** The engine's admission of a line unproved, whose dependencies are whatever
 *  the student says. */
const ADMITTED_RULE = "sorry!";

/** A line read and numbered, with its formula in engine text. */
interface Step {
  readonly dependencies: readonly number[];
  readonly formula: string;
  readonly isAssumption: boolean;
  readonly sourceLine: number;
  readonly variables: readonly ProofVariable[] | null;
}

/** A problem not yet put on its line. */
type Problem = Omit<LemmonDiagnostic, "sourceLine">;

/** A line's citations, worked out. */
interface Cited {
  readonly problems: readonly Problem[];
  /** The steps that supply the rule's premises, in its order. */
  readonly premises: readonly number[];
  /** What the line should depend on and what its rule discharges; `null`
   *  where the citations are not in order, so there is no saying. */
  readonly dependencies: {
    readonly discharged: ReadonlySet<number>;
    readonly inherited: ReadonlySet<number>;
  } | null;
}

export function lemmonToAuf(
  text: string,
  goalName: string,
  notations: LemmonNotations,
  readers: LemmonReaders,
): TranslatedLemmonProof {
  const { citationShapes, premises, readFormula, readRule } = readers;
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

  /** The formulas of the lines a step depends on: its sequent's context. */
  const contextOf = (step: Step): readonly string[] => [
    ...new Set(
      step.dependencies.flatMap((number) => steps[number - 1]?.formula ?? []),
    ),
  ];

  for (const { raw, sourceLine } of indentedLines(text.split("\n")).lines) {
    const number = steps.length + 1;
    const line = readLemmonLine(raw, readRule);
    const { dependencies, justification } = line;
    const report = (problem: Problem): void => {
      diagnostics.push({ ...problem, sourceLine });
    };

    const { formula, variables } = readLineFormula(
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
      justification?.references ?? [],
      citationShapes.get(rule),
      name,
      steps,
    );
    cited.problems.forEach(report);

    const step: Step = {
      dependencies,
      formula,
      isAssumption: assumptionRules.has(rule),
      sourceLine,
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

    if (step.isAssumption) {
      if (dependencies.length !== 1 || dependencies[0] !== number) {
        report({
          code: "assumption_dependencies",
          params: { number: `${number}` },
        });
      }
    } else if (rule === ADMITTED_RULE) {
      for (const each of dependencies) {
        if (steps[each - 1]?.isAssumption !== true) {
          report({
            code: "dependency_not_assumption",
            params: { token: `${each}` },
          });
        }
      }
    } else if (rule !== "" && resolved !== null) {
      dependencyProblems(dependencies, cited).forEach(report);
    }

    body.push(
      proofLineText(
        `l${number}`,
        sequentText(contextOf(step), formula, notations),
        rule,
        rule === ADMITTED_RULE && cited.premises.length === 0
          ? null
          : cited.premises.map((premise) => `l${premise}`),
      ),
    );
    owners.push({ sourceLine });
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

  if (
    premises !== null &&
    premises.length > 0 &&
    notations.weakeningRule !== null
  ) {
    body.push(
      proofLineText(
        `l${steps.length + 1}`,
        sequentText([...context, ...premises], last.formula, notations),
        notations.weakeningRule,
        [`l${steps.length}`],
      ),
    );
    owners.push({ quiet: true, sourceLine: last.sourceLine });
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
 * Work out a line's citations: the steps that supply its rule's premises, and
 * what the line then depends on. A rule whose signature says nothing of
 * discharge takes its citations as they stand, and how many it needs is the
 * engine's to say; where it does discharge, the engine is handed fewer lines
 * than the student cites, so the count is checked here.
 */
function readCitations(
  references: readonly string[],
  shape: RuleCitationShape | undefined,
  rule: string,
  steps: readonly Step[],
): Cited {
  const problems: Problem[] = [];
  const cited: number[] = [];

  for (const token of references) {
    const number = /^\d+$/.test(token) ? Number(token) : null;

    if (number === null) {
      problems.push({ code: "bad_reference", params: { token } });
    } else if (number < 1 || number > steps.length) {
      problems.push({ code: "unknown_reference", params: { token } });
    } else {
      cited.push(number);
    }
  }

  const dependenciesOf = (number: number): readonly number[] =>
    steps[number - 1]?.dependencies ?? [];

  if (problems.length > 0) {
    return { dependencies: null, premises: cited, problems };
  }

  if (
    shape === undefined ||
    shape.slots.every((slot) => slot.kind === "line")
  ) {
    return {
      dependencies: {
        discharged: new Set(),
        inherited: new Set(cited.flatMap(dependenciesOf)),
      },
      premises: cited,
      problems,
    };
  }

  const discharging = shape.slots.filter((slot) => slot.kind === "range");
  const wanted = shape.premiseCount + discharging.length;

  if (cited.length !== wanted) {
    return {
      dependencies: null,
      premises: cited,
      problems: [
        {
          code: "wrong_citation_count",
          params: { lines: `${wanted}`, rule },
        },
      ],
    };
  }

  const premises: number[] = [];
  const discharged = new Set<number>();
  const inherited = new Set<number>();
  const rest = cited.values();
  const next = (): number => rest.next().value ?? 0;

  for (const slot of shape.slots) {
    const assumption = slot.kind === "range" ? next() : null;

    if (assumption !== null) {
      discharged.add(assumption);

      if (steps[assumption - 1]?.isAssumption !== true) {
        problems.push({
          code: "not_an_assumption",
          params: { rule, token: `${assumption}` },
        });
      }
    }

    for (const premise of slot.premises) {
      const number = next();
      premises[premise] = number;

      for (const dependency of dependenciesOf(number)) {
        if (dependency !== assumption) {
          inherited.add(dependency);
        }
      }
    }
  }

  return {
    dependencies: problems.length > 0 ? null : { discharged, inherited },
    premises,
    problems,
  };
}

/** What is wrong with the column a line is written with, given its citations. */
function dependencyProblems(
  written: readonly number[],
  { dependencies }: Cited,
): readonly Problem[] {
  if (dependencies === null) {
    return [];
  }

  const { discharged, inherited } = dependencies;
  const about = (number: number) => ({ token: `${number}` });

  return [
    ...[...inherited]
      .filter((number) => !written.includes(number))
      .map((number) => ({
        code: "dependency_missing" as const,
        params: about(number),
      })),
    ...written
      .filter((number) => !inherited.has(number))
      .map((number) => ({
        code: discharged.has(number)
          ? ("dependency_discharged" as const)
          : ("dependency_extra" as const),
        params: about(number),
      })),
  ];
}
