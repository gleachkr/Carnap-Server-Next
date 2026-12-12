/**
 * Truth-functional consequence: Goldfarb's TF, which takes any lines of a proof
 * to anything that follows from them by truth functions alone. No rule of a
 * theory says that, so where a line cites one that stands for it, the steps
 * between are found here and written for the engine to check.
 *
 * What the steps may be is the theory's, by role
 * (`logic/theories/lemmon/truth-functional.mm0`):
 *
 *  - `truth-functional.consequence`, the rule a proof cites: from
 *    `Γ ; ¬φ ⊢ ⋕` to `Γ ⊢ φ`;
 *  - `truth-functional.premise`: from `Γ ⊢ φ` and `Δ ; φ ⊢ ⋕` to `Γ ; Δ ⊢ ⋕`;
 *  - `truth-functional.step`, each rule of a truth tree read upward: from
 *    `Γ ; φ ; ψ ⊢ ⋕` to `Γ ; φ ∧ ψ ⊢ ⋕`, say, or with no premises where a
 *    branch closes.
 *
 * This module knows no connective. It matches the steps' statements against
 * the sentences in hand, and takes the first that fits. It never takes one
 * back, which is right only if each step is invertible and leaves simpler
 * sentences: the theory's obligation. Then a branch no step fits is open, and
 * the conclusion does not follow.
 *
 * DOM-free: the editor finds the steps as the student types, and the worker
 * verifies what the engine made of them.
 */

import type { SurfaceLanguage, Term } from "@aufbau/syntax";
import { printTerm, substitute } from "@aufbau/syntax";
import type { ProofText } from "./formulas";
import { goalBinderScope } from "./formulas";
import type { RuleSignature } from "./rule-signatures";
import { ruleSignatures } from "./rule-signatures";

/** A sequent, its formulas in engine text. */
export interface Sequent {
  readonly context: readonly string[];
  readonly formula: string;
}

/** One line of the derivation. */
export interface ConsequenceStep extends Sequent {
  /** What supplies the rule's premises, in order: a cited sequent by its
   *  place among them, or an earlier step by its own. */
  readonly premises: readonly {
    readonly at: number;
    readonly of: "cited" | "steps";
  }[];
  readonly rule: string;
}

export interface ConsequenceProver {
  /** The rule a proof cites. */
  readonly rule: string;
  /**
   * The steps from `cited` to `formula`, the last of them the conclusion
   * itself on everything the cited sequents assume. `"open"` where it does not
   * follow (or a formula does not read), and `"long"` where it takes too many
   * steps to say.
   */
  readonly derive: (
    cited: readonly Sequent[],
    formula: string,
  ) => readonly ConsequenceStep[] | "long" | "open";
}

/** A derivation longer than this is refused: the engine checks every step. */
const MAX_STEPS = 600;

class TooLong extends Error {}

/** The sentences on a branch, by engine text. */
type Branch = ReadonlyMap<string, Term>;

/** The theory's prover for a proof of `goalName`, or `null` where it states
 *  no such rule. */
export function consequenceProver(
  source: ProofText | null | undefined,
  goalName: string,
): ConsequenceProver | null {
  const signatures = ruleSignatures(source);

  if (signatures === null) {
    return null;
  }

  const { language, rules } = signatures;
  const withRole = (role: string): RuleSignature[] =>
    [...rules.values()].filter(
      ({ name }) =>
        language.spec.rules.get(name)?.roles.includes(role) === true,
    );
  const consequence = withRole("truth-functional.consequence")[0];
  const premise = withRole("truth-functional.premise")[0];
  // The fewest premises first: a branch closes before it grows, and grows
  // before it splits.
  const steps = withRole("truth-functional.step").sort(
    (left, right) => left.premises.length - right.premises.length,
  );
  const opened = consequence?.premises[0]?.sequent;
  const denial = opened?.assumptions[0]?.term;
  const concluded = consequence?.conclusion.consequent;

  if (
    consequence === undefined ||
    premise === undefined ||
    opened === undefined ||
    denial === undefined ||
    concluded?.kind !== "variable"
  ) {
    return null;
  }

  const print = (term: Term): string => printTerm(language, term, "engine");
  const closed = print(opened.consequent);
  const scope = goalBinderScope(source, goalName);
  const read = (text: string): Term | null => {
    const result = language.parse(text, {
      lints: false,
      mode: "engine",
      scope,
      sort: concluded.sort,
    });
    return result.ok ? result.term : null;
  };

  const derive: ConsequenceProver["derive"] = (cited, formula) => {
    const terms = cited.map((sequent) => read(sequent.formula));
    const conclusion = read(formula);

    if (conclusion === null || terms.includes(null)) {
      return "open";
    }

    const found: ConsequenceStep[] = [];
    const add = (step: ConsequenceStep): number => {
      if (found.length >= MAX_STEPS) {
        throw new TooLong();
      }
      return found.push(step) - 1;
    };
    const denied = substitute(
      denial,
      new Map([[concluded.name, conclusion]]),
    );

    let at: number | null;
    try {
      at = close(
        steps,
        branchOf(
          [...terms.filter((term) => term !== null), denied],
          language,
        ),
        closed,
        language,
        add,
        new Map(),
      );
    } catch (error) {
      if (error instanceof TooLong) {
        return "long";
      }
      throw error;
    }

    if (at === null) {
      return "open";
    }

    // The tree assumes the cited sentences. Each in turn is put in terms of
    // what its line assumes, so that the conclusion is too.
    const assumed = new Set(cited.flatMap(({ context }) => context));
    let context = [
      ...new Set([...cited.map((each) => each.formula), print(denied)]),
    ];
    for (const [index, sequent] of cited.entries()) {
      const kept = new Set([
        ...assumed,
        ...cited.slice(index + 1).map((each) => each.formula),
      ]);
      context = [
        ...new Set([
          ...sequent.context,
          ...context.filter(
            (each) => each !== sequent.formula || kept.has(each),
          ),
        ]),
      ];
      at = add({
        context,
        formula: closed,
        premises: [
          { at: index, of: "cited" },
          { at, of: "steps" },
        ],
        rule: premise.name,
      });
    }

    add({
      context: [...assumed],
      formula,
      premises: [{ at, of: "steps" }],
      rule: consequence.name,
    });

    return found;
  };

  // The proof is translated on every keystroke, and most lines of it have not
  // changed.
  const memo = new Map<string, ReturnType<typeof derive>>();

  return {
    derive: (cited, formula) => {
      const key = JSON.stringify([cited, formula]);
      let derived = memo.get(key);
      if (derived === undefined) {
        derived = derive(cited, formula);
        memo.set(key, derived);
      }
      return derived;
    },
    rule: consequence.name,
  };
}

function branchOf(terms: readonly Term[], language: SurfaceLanguage): Branch {
  return new Map(
    terms.map((term) => [printTerm(language, term, "engine"), term]),
  );
}

/**
 * Close a branch: the step that does, by its place among those added, or
 * `null` where a branch stays open. A branch met before is not closed twice.
 */
function close(
  rules: readonly RuleSignature[],
  branch: Branch,
  closed: string,
  language: SurfaceLanguage,
  add: (step: ConsequenceStep) => number,
  done: Map<string, number>,
): number | null {
  const key = [...branch.keys()].sort().join("\n");
  const before = done.get(key);

  if (before !== undefined) {
    return before;
  }

  for (const rule of rules) {
    const fit = fitting(
      rule.conclusion.assumptions.map(({ term }) => term),
      branch,
      new Map(),
      language,
    );

    if (fit === null) {
      continue;
    }

    const rest = [...branch].filter(([text]) => !fit.used.includes(text));
    const premises: number[] = [];

    for (const { sequent } of rule.premises) {
      const at = close(
        rules,
        new Map([
          ...rest,
          ...branchOf(
            sequent.assumptions.map(({ term }) =>
              substitute(term, fit.bindings),
            ),
            language,
          ),
        ]),
        closed,
        language,
        add,
        done,
      );

      if (at === null) {
        return null;
      }
      premises.push(at);
    }

    const at = add({
      context: [...branch.keys()],
      formula: closed,
      premises: premises.map((premise) => ({ at: premise, of: "steps" })),
      rule: rule.name,
    });
    done.set(key, at);
    return at;
  }

  return null;
}

/** How a rule's sentences fit some on the branch. */
interface Fit {
  readonly bindings: ReadonlyMap<string, Term>;
  /** The sentences they fit. */
  readonly used: readonly string[];
}

function fitting(
  patterns: readonly Term[],
  branch: Branch,
  bindings: ReadonlyMap<string, Term>,
  language: SurfaceLanguage,
): Fit | null {
  const [pattern, ...others] = patterns;

  if (pattern === undefined) {
    return { bindings, used: [] };
  }

  for (const [text, term] of branch) {
    const bound = match(pattern, term, bindings, language);
    const fit =
      bound === null ? null : fitting(others, branch, bound, language);

    if (fit !== null) {
      return { ...fit, used: [text, ...fit.used] };
    }
  }

  return null;
}

/** `term` as an instance of `pattern`, whose variables are the rule's. */
function match(
  pattern: Term,
  term: Term,
  bindings: ReadonlyMap<string, Term>,
  language: SurfaceLanguage,
): ReadonlyMap<string, Term> | null {
  if (pattern.kind === "variable") {
    const bound = bindings.get(pattern.name);

    if (bound === undefined) {
      return pattern.sort === term.sort
        ? new Map([...bindings, [pattern.name, term]])
        : null;
    }
    return printTerm(language, bound, "engine") ===
      printTerm(language, term, "engine")
      ? bindings
      : null;
  }

  if (
    pattern.kind !== "app" ||
    term.kind !== "app" ||
    pattern.term !== term.term ||
    pattern.args.length !== term.args.length
  ) {
    return null;
  }

  let bound: ReadonlyMap<string, Term> | null = bindings;
  for (const [index, argument] of pattern.args.entries()) {
    const against = term.args[index];
    bound =
      bound === null || against === undefined
        ? null
        : match(argument, against, bound, language);
  }
  return bound;
}
