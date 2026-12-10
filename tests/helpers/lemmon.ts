/**
 * One Lemmon exercise over a built-in system, as the authoring compiler would
 * freeze it and the widget would read it: {@link montagueExercise}, whose
 * format reads most of the same things off a theory, and Lemmon's own.
 */

import { ruleCitationShapes } from "../../src/worker/exercise-kit/proof/citation-shapes";
import { goalPremiseTexts } from "../../src/worker/exercise-kit/proof/formulas";
import {
  lemmonToAuf,
  type TranslatedLemmonProof,
} from "../../src/worker/exercises/aufbau-proof-lemmon/translate";
import { languageById } from "../../src/worker/logic/specs";
import { roleIndex } from "../../src/worker/logic/specs/roles";
import { THEORY_SOURCES } from "../../src/worker/logic/theories";
import { montagueExercise } from "./montague";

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
  const language = languageById(system);

  return {
    mm0,
    translate: (text, playground = false) =>
      lemmonToAuf(
        text,
        goalName,
        {
          ...notations,
          weakeningRule:
            language === null
              ? null
              : roleIndex(language).ruleFor("weakening"),
        },
        {
          citationShapes: ruleCitationShapes(source),
          premises: playground ? null : goalPremiseTexts(source, goalName),
          readFormula: readers.readFormula,
          readRule: readers.readRule,
        },
      ),
  };
}
