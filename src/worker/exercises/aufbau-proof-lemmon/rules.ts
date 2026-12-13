/**
 * What a theory says of its rules, by role, that a Lemmon proof is translated
 * by. All of it is optional: a theory that says none of it is one whose rules
 * are all ordinary.
 */

import type { ProofText } from "../../exercise-kit/proof/formulas";
import { theoryLanguage } from "../../exercise-kit/proof/formulas";
import {
  sideConditionsOf,
  slotMarker,
} from "../../exercise-kit/proof/search-slots";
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

/**
 * A rule that cites any number of lines, Goldfarb's TF. It derives the line
 * from the cited lines' sentences, by premises the search fills
 * (`side-condition.<n>.<tactic>`: TF's closed tree, by `auto?`); the cited
 * lines are then brought in one at a time by a cut, so that the line depends
 * on what they depend on.
 */
export interface CitesAnyRule {
  /** The rule a proof cites (`@syntax role cites-any`). */
  readonly rule: string;
  /** Its citations as written for the engine: each premise's placeholder. */
  readonly slots: readonly string[];
  /** The cut, from `Γ ⊢ φ` and `Δ ; φ ⊢ ψ` to `Γ ; Δ ⊢ ψ`
   *  (`@syntax role cut`). */
  readonly cut: string;
}

export interface LemmonRules {
  readonly consequence: CitesAnyRule | null;
  readonly flagged: FlaggedRules | null;
  /** The rule that adds to what a line depends on
   *  (`@syntax role weakening`). */
  readonly weakening: string | null;
}

export function lemmonRules(
  source: ProofText | null | undefined,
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
    consequence: citesAnyRule(
      roles.ruleFor("cites-any"),
      roles.ruleFor("cut"),
      (name) => language.spec.rules.get(name)?.roles ?? [],
    ),
    flagged:
      rule === null || discharge === null || conditional === null
        ? null
        : { conditional, discharge, rule },
    weakening: roles.ruleFor("weakening"),
  };
}

/** The any-citations rule, where the theory has one, a cut, and a premise
 *  for the search to fill. */
function citesAnyRule(
  rule: string | null,
  cut: string | null,
  rolesOf: (name: string) => readonly string[],
): CitesAnyRule | null {
  if (rule === null || cut === null) {
    return null;
  }

  const slots = sideConditionsOf(rolesOf(rule)).map((side) =>
    slotMarker(side.tactic),
  );

  return slots.length === 0 ? null : { cut, rule, slots };
}
