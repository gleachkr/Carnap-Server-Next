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
import {
  fillLemmonSlots,
  lineAlone,
} from "../../src/worker/exercises/aufbau-proof-lemmon/fill";
import { lemmonRules } from "../../src/worker/exercises/aufbau-proof-lemmon/rules";
import {
  lemmonToAuf,
  type TranslatedLemmonProof,
} from "../../src/worker/exercises/aufbau-proof-lemmon/translate";
import { THEORY_SOURCES } from "../../src/worker/logic/theories";
import { engine } from "./engine";
import { bunSearch } from "./lsp-search";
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
  const { fill, mm0 } = lemmonExercise(name, `${decl};`, system);
  const { diagnostics, formulaProblems, proofText, ruleProblems } =
    await fill(text);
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
  /** {@link translate}, then the search's half as the editor does it:
   *  TF's slots filled, and the ones it could not, as diagnostics. A proof
   *  the format refuses is not searched, as the editor does not compile it. */
  readonly fill: (
    text: string,
    playground?: boolean,
  ) => Promise<TranslatedLemmonProof>;
  readonly mm0: string;
  readonly translate: (
    text: string,
    /** Whether there is no goal, and so no premises. */
    playground?: boolean,
  ) => TranslatedLemmonProof;
}

/** The page's search, as the editor wraps it. */
const search = lineAlone(bunSearch);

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

  const rules = lemmonRules(proofText(source));

  const translate = (text: string, playground = false) =>
    lemmonToAuf(text, goalName, notations, {
      citationShapes: ruleCitationShapes(proofText(source)),
      premises: playground
        ? null
        : goalPremiseTexts(proofText(source), goalName),
      readFormula: readers.readFormula,
      readRule: readers.readRule,
      rules,
    });

  return {
    fill: async (text, playground = false) => {
      const translated = translate(text, playground);
      if (
        translated.diagnostics.length > 0 ||
        translated.formulaProblems.length > 0 ||
        translated.ruleProblems.length > 0
      ) {
        return translated;
      }
      const filled = await fillLemmonSlots(search, mm0, translated);
      return {
        ...translated,
        diagnostics: filled.diagnostics,
        proofText: filled.proofText,
      };
    },
    mm0,
    translate,
  };
}
