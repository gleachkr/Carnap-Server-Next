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
 * proof editor does is `./line-proof-element.ts`. What this one adds is TF's
 * search: a line by TF is written with a placeholder for the engine's search
 * to fill (`aufbau-proof-lemmon/fill.ts`) before the proof is compiled. The
 * page's language server starts loading as the editor opens, where the
 * theory has TF at all, so the first TF line does not wait on it.
 */

import { ruleCitationShapes } from "../../worker/exercise-kit/proof/citation-shapes";
import type { ProofText } from "../../worker/exercise-kit/proof/formulas";
import { goalPremiseTexts } from "../../worker/exercise-kit/proof/formulas";
import { LEMMON_DIAGNOSTIC_MESSAGES } from "../../worker/exercises/aufbau-proof-lemmon/diagnostic-messages";
import {
  type FilledLemmonProof,
  fillLemmonSlots,
  lineAlone,
} from "../../worker/exercises/aufbau-proof-lemmon/fill";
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
import { fillPlaceholder, preloadProofSearch } from "../proof-search";
import { register } from "./base";
import { type LineCheck, LineProofElement } from "./line-proof-element";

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
  /** The page's search, one TF line at a time, remembering its answers. */
  private readonly search = lineAlone(fillPlaceholder);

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
      rules: lemmonRules(source),
    };
    if (this.proof.rules.consequence !== null) {
      preloadProofSearch();
    }
  }

  protected translateProof(text: string): TranslatedLemmonProof {
    return lemmonToAuf(text, this.goalName, this.notations, {
      ...this.proof,
      readFormula: this.readFormula,
      readRule: this.readRule,
    });
  }

  /**
   * Fill TF's slots, then compile. A slot the search left empty is said on
   * its line — not a consequence, or too complicated to check — in place of
   * what the compiler makes of the placeholder still standing there. An edit
   * during the search drops the run, as one during the compile does.
   */
  protected override async checkProof(
    mm0: string,
    translation: TranslatedLemmonProof,
  ): Promise<LineCheck | null> {
    const current = this.currentRun();
    let filled: FilledLemmonProof;
    try {
      filled = await fillLemmonSlots(this.search, mm0, translation);
    } catch {
      return current()
        ? { place: () => [], run: { kind: "unavailable" } }
        : null;
    }
    if (!current()) {
      return null;
    }

    const checked = await super.checkProof(mm0, {
      ...translation,
      proofText: filled.proofText,
    });
    if (checked === null) {
      return null;
    }
    // The answer keeps the text the certificate was compiled from.
    this.proofText = filled.proofText;
    if (filled.diagnostics.length === 0) {
      return checked;
    }

    const said = this.structuralDiagnostics({
      ...translation,
      diagnostics: filled.diagnostics,
      formulaProblems: [],
      ruleProblems: [],
    });
    const lines = new Set(said.map((problem) => problem.from));
    return {
      ...checked,
      place: (problems) => [
        ...checked
          .place(problems)
          .filter((problem) => !lines.has(problem.from)),
        ...said,
      ],
    };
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
