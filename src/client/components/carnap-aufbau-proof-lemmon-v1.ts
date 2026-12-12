/**
 * `<carnap-aufbau-proof-lemmon>` — the interactive Lemmon-style proof editor,
 * where each line lists the assumptions it depends on.
 *
 * The Fitch editor's sibling, and built the same way: the server renders
 * inert chrome into a Declarative Shadow Root, and on connect this element
 * mounts a CodeMirror editor, translates the text to linear `.auf` as the
 * student types (`lemmonToAuf`), compiles it against the frozen theory, and
 * mirrors `{ lemmonText, proofText, mmb }` into the form's `answerData`. The
 * worker re-verifies the certificate; nothing here is trusted.
 *
 * The proof has no structure to draw beyond its text. What every line-by-line
 * proof editor does is `./line-proof-element.ts`.
 */

import { ruleCitationShapes } from "../../worker/exercise-kit/proof/citation-shapes";
import type { ProofText } from "../../worker/exercise-kit/proof/formulas";
import { goalPremiseTexts } from "../../worker/exercise-kit/proof/formulas";
import { LEMMON_DIAGNOSTIC_MESSAGES } from "../../worker/exercises/aufbau-proof-lemmon/diagnostic-messages";
import { readLemmonLine } from "../../worker/exercises/aufbau-proof-lemmon/lines";
import { lemmonRules } from "../../worker/exercises/aufbau-proof-lemmon/rules";
import type { AufbauProofLemmonStringId } from "../../worker/exercises/aufbau-proof-lemmon/strings";
import {
  type LemmonDiagnostic,
  type LemmonNotations,
  type LemmonReaders,
  lemmonToAuf,
  type TranslatedLemmonProof,
} from "../../worker/exercises/aufbau-proof-lemmon/translate";
import {
  type AufbauProofLemmonPublicData,
  isAufbauProofLemmonPublicData,
} from "../../worker/exercises/aufbau-proof-lemmon/types";
import { register } from "./base";
import { LineProofElement } from "./line-proof-element";

class AufbauProofLemmon extends LineProofElement<
  AufbauProofLemmonStringId,
  AufbauProofLemmonPublicData,
  TranslatedLemmonProof
> {
  protected readonly answerField = "lemmonText";
  protected readonly styles = "";
  private notations: LemmonNotations = {
    assumptionRule: "",
    contextSymbol: ",",
    premiseRule: null,
    sequentSymbol: "⊢",
  };
  private proof: Pick<
    LemmonReaders,
    "citationShapes" | "premises" | "rules"
  > = {
    citationShapes: new Map(),
    premises: null,
    rules: { consequence: null, flagged: null, weakening: null },
  };

  protected readData(data: unknown): AufbauProofLemmonPublicData | null {
    return isAufbauProofLemmonPublicData(data) ? data : null;
  }

  protected prepare(
    data: AufbauProofLemmonPublicData,
    source: ProofText | null,
  ): void {
    // A rule's discharged assumption is drawn in brackets, as Prawitz has it.
    this.readRules(source, "prawitz");
    this.notations = {
      assumptionRule: data.assumptionRule,
      contextSymbol: data.contextSymbol,
      premiseRule: data.premiseRule ?? null,
      sequentSymbol: data.sequentSymbol,
    };
    this.proof = {
      citationShapes: ruleCitationShapes(source),
      premises: this.playground
        ? null
        : goalPremiseTexts(source, data.goalName),
      rules: lemmonRules(source, data.goalName),
    };
  }

  protected translateProof(text: string): TranslatedLemmonProof {
    return lemmonToAuf(text, this.goalName, this.notations, {
      ...this.proof,
      readFormula: this.readFormula,
      readRule: this.readRule,
    });
  }

  protected formulaSpan(line: string) {
    return readLemmonLine(line, this.readRule).formula;
  }

  protected structuralMessage({ code, params }: LemmonDiagnostic): string {
    return this.t(LEMMON_DIAGNOSTIC_MESSAGES[code], params);
  }

  protected editorLabel(): string {
    return this.t("Lemmon proof editor");
  }

  protected editorHelp() {
    return {
      intro: [
        this.t(
          "Write one step per line: the numbers of the assumptions it depends on, the formula, a colon, then the lines it cites and the rule, as in 1,2 Q :1,2 →E.",
        ),
        this.t(
          "An assumption depends on itself. Any other line depends on whatever the lines it cites depend on. To discharge an assumption, cite it in square brackets or just before the line proved from it, and leave it out of the numbers at the start.",
        ),
      ],
      title: this.t("Using the Lemmon proof editor"),
    };
  }
}

register("carnap-aufbau-proof-lemmon", AufbauProofLemmon);
