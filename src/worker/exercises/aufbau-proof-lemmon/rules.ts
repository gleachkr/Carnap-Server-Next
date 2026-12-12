/**
 * What a theory says of its rules, by role, that a Lemmon proof is translated
 * by. All of it is optional: a theory that says none of it is one whose rules
 * are all ordinary.
 */

import type { ConsequenceProver } from "../../exercise-kit/proof/consequence";
import { consequenceProver } from "../../exercise-kit/proof/consequence";
import type { ProofText } from "../../exercise-kit/proof/formulas";
import { theoryLanguage } from "../../exercise-kit/proof/formulas";
import { roleIndex } from "../../logic/specs/roles";

/** Goldfarb's EII and EIE. */
export interface FlaggedRules {
  /** The rule whose line is a premise about a variable it flags
   *  (`@syntax role lemmon.flagged`). */
  readonly rule: string;
  /** The rule that discharges one (`@syntax role lemmon.unflags`). */
  readonly discharge: string;
  /** How the theory writes a conditional, which is what the premise is. */
  readonly conditional: string;
}

export interface LemmonRules {
  /** Finds the steps of a truth-functional consequence. */
  readonly consequence: ConsequenceProver | null;
  readonly flagged: FlaggedRules | null;
  /** The rule that adds to what a line depends on
   *  (`@syntax role weakening`). */
  readonly weakening: string | null;
}

/** `source` as {@link consequenceProver} takes it: the goal's declaration and
 *  all. */
export function lemmonRules(
  source: ProofText | null | undefined,
  goalName: string,
): LemmonRules {
  const language = theoryLanguage(source);

  if (language === null) {
    return { consequence: null, flagged: null, weakening: null };
  }

  const roles = roleIndex(language);
  const rule = roles.ruleFor("lemmon.flagged");
  const discharge = roles.ruleFor("lemmon.unflags");
  const conditional = roles.spellingFor("conditional");

  return {
    consequence: consequenceProver(source, goalName),
    flagged:
      rule === null || discharge === null || conditional === null
        ? null
        : { conditional, discharge, rule },
    weakening: roles.ruleFor("weakening"),
  };
}
