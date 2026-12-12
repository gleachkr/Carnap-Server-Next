/**
 * One Montague exercise over a built-in system, as the authoring compiler
 * would freeze it and the widget would read it: the engine text a certificate
 * is checked against, the readers for its lines, the goal's premises, and the
 * notations the theory names by role. Going through the systems join, as
 * `forallxExercise` does, so a test cannot exercise a path no author can reach.
 */

import {
  goalContextText,
  goalEngineDeclaration,
  proofFormulaReader,
  proofRuleReader,
  proofText,
  proofTheoryText,
} from "../../src/worker/exercise-kit/proof/formulas";
import { withSystemText } from "../../src/worker/exercise-kit/systems/join";
import { montagueBoxRules } from "../../src/worker/exercises/aufbau-proof-montague/box-rules";
import type {
  MontagueNotations,
  MontagueReaders,
} from "../../src/worker/exercises/aufbau-proof-montague/translate";
import { languageFromSource } from "../../src/worker/logic/specs";
import { roleIndex } from "../../src/worker/logic/specs/roles";
import { THEORY_SOURCES } from "../../src/worker/logic/theories";

export function montagueExercise(
  goalName: string,
  theoremDecl: string,
  system = "carnap-book-prop",
  /** The system's text, where a test varies a built-in's. */
  source: string | undefined = THEORY_SOURCES[`${system}.mm0`],
): {
  readonly mm0: string;
  readonly notations: MontagueNotations;
  readonly readers: Required<MontagueReaders>;
} {
  if (source === undefined) {
    throw new Error(`no ${system} theory is registered`);
  }

  const goal = goalEngineDeclaration(
    proofText(source, theoremDecl),
    goalName,
  );

  if (goal === null || !goal.ok) {
    throw new Error(`the goal of ${goalName} does not read`);
  }

  const frozen = withSystemText(
    { goalDecl: theoremDecl, goalEngineDecl: goal.declaration, system },
    { [system]: source },
  );
  const resolved = proofTheoryText(frozen as { readonly source?: string });
  const language = languageFromSource(source);

  if (language === null) {
    throw new Error(`${system} does not read as a language`);
  }

  const roles = roleIndex(language);

  return {
    mm0: resolved.mm0,
    notations: {
      assumptionRule: roles.ruleFor("assumption") ?? "",
      contextSymbol: roles.spellingFor("context-join") ?? ",",
      premiseRule: roles.ruleFor("premise"),
      sequentSymbol: roles.spellingFor("turnstile") ?? "⊢",
    },
    readers: {
      boxRules: montagueBoxRules(resolved.source),
      premises: goalContextText(resolved.source, goalName),
      readFormula: proofFormulaReader(resolved.source, "sentence", goalName),
      readRule: proofRuleReader(resolved.source),
    },
  };
}
