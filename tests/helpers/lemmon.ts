/**
 * One Lemmon exercise over a built-in system, as the authoring compiler would
 * freeze it and the widget would read it: {@link montagueExercise}, whose
 * format reads most of the same things off a theory, and Lemmon's own.
 */

import { ruleCitationShapes } from "../../src/worker/exercise-kit/proof/citation-shapes";
import {
  goalPremiseTexts,
  proofText,
} from "../../src/worker/exercise-kit/proof/formulas";
import { verifyMmb } from "../../src/worker/exercise-kit/proof/verifier";
import { lemmonRules } from "../../src/worker/exercises/aufbau-proof-lemmon/rules";
import {
  lemmonToAuf,
  type TranslatedLemmonProof,
} from "../../src/worker/exercises/aufbau-proof-lemmon/translate";
import { THEORY_SOURCES } from "../../src/worker/logic/theories";
import { engine } from "./engine";
import { montagueExercise } from "./montague";

/**
 * Whether the engine certifies `text` as a proof of `decl`, and the verifier
 * its certificate. Throws where the format refuses it first, since then
 * neither has been asked.
 */
export async function certifiesLemmon(
  decl: string,
  text: string,
  system?: string,
): Promise<boolean> {
  const name = /^theorem (\w+)/.exec(decl)?.[1] ?? "";
  const { mm0, translate } = lemmonExercise(name, `${decl};`, system);
  const { diagnostics, formulaProblems, proofText, ruleProblems } =
    translate(text);
  const problems = [...diagnostics, ...formulaProblems, ...ruleProblems];

  if (problems.length > 0) {
    throw new Error(`${name}: ${JSON.stringify(problems)}`);
  }

  const { mmbBytes, ok } = (await engine()).compile(mm0, proofText);

  return (
    ok === true &&
    mmbBytes !== undefined &&
    (await verifyMmb(mm0, mmbBytes)).ok
  );
}

export interface LemmonExercise {
  readonly mm0: string;
  readonly translate: (
    text: string,
    /** Whether there is no goal, and so no premises. */
    playground?: boolean,
  ) => TranslatedLemmonProof;
}

export function lemmonExercise(
  goalName: string,
  theoremDecl: string,
  system = "lemmon",
): LemmonExercise {
  const { mm0, notations, readers } = montagueExercise(
    goalName,
    theoremDecl,
    system,
  );
  const source = `${THEORY_SOURCES[`${system}.mm0`]}\n${theoremDecl}`;

  const rules = lemmonRules(proofText(source), goalName);

  return {
    mm0,
    translate: (text, playground = false) =>
      lemmonToAuf(text, goalName, notations, {
        citationShapes: ruleCitationShapes(proofText(source)),
        premises: playground
          ? null
          : goalPremiseTexts(proofText(source), goalName),
        readFormula: readers.readFormula,
        readRule: readers.readRule,
        rules,
      }),
  };
}
