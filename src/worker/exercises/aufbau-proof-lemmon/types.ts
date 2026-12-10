import type { ExerciseCapabilities } from "../../domain/exercises";
import { isObject } from "../../exercise-kit/assessment";
import { hasTheoryText } from "../../exercise-kit/proof/formulas";
import type { AufbauProofOptions } from "../../exercise-kit/proof/options";
import { isAufbauProofOptions } from "../../exercise-kit/proof/options";
import type { PlaygroundGoal } from "../../exercise-kit/proof/playground";
import { isPlaygroundGoal } from "../../exercise-kit/proof/playground";
import type { Translator } from "../../i18n/translator";

/**
 * Constants and data shapes for the *Lemmon* proof exercise type: E. J.
 * Lemmon's layout, where each line lists the assumptions it depends on, over
 * the same sequent engine as the Fitch type. DOM-free; the authoring compiler,
 * the translator, assessment, the read-only view and the client editor share
 * it.
 *
 * The student edits the proof as text, `translate.ts` turns it into the linear
 * `.auf` the compiler consumes, and the browser compiles that to an MMB
 * certificate against the frozen theory. The worker verifies the certificate
 * against `publicData.mm0`, never the student's text.
 */

export const AUFBAU_PROOF_LEMMON_KIND = "aufbau-proof-lemmon@1";
export const AUFBAU_PROOF_LEMMON_SCHEMA_VERSION = 1;
export const AUFBAU_PROOF_LEMMON_ANSWER_KIND = "aufbau-proof-lemmon-answer@1";
export const AUFBAU_PROOF_LEMMON_COMPONENT_METADATA = {
  assetId: "carnap-aufbau-proof-lemmon-v1",
  clientModule: true,
  component: "carnap-aufbau-proof-lemmon",
  componentVersion: "1",
} as const;

/** What grading can do for this type; declared once, copied onto each manifest item. */
export const AUFBAU_PROOF_LEMMON_CAPABILITIES: ExerciseCapabilities = {
  supportsAutomaticEvaluation: true,
  supportsManualReview: true,
};

/** The generic group name for an untitled exercise of this type. */
export function aufbauProofLemmonName(i18n: Translator): string {
  return i18n.t("Lemmon proof");
}

/**
 * Everything the widget and grader need, frozen at authoring time: the
 * Montague type's fields (see `AufbauProofMontaguePublicData`), and
 * `weakeningRule`, the rule that lets a proof leave a premise unused
 * (`@syntax role weakening`), absent where the theory has none.
 */
export interface AufbauProofLemmonPublicData {
  readonly allowSorry?: boolean;
  readonly assumptionRule: string;
  readonly contextSymbol: string;
  readonly goalDecl?: string;
  readonly goalEngineDecl?: string;
  readonly goalName: string;
  readonly mm0?: string;
  readonly options: AufbauProofOptions;
  readonly playground?: boolean;
  readonly premiseRule?: string;
  readonly promptHtml: string;
  readonly sequentSymbol: string;
  readonly source?: string;
  readonly starterBody: string;
  readonly system?: string;
  readonly weakeningRule?: string;
}

/**
 * The answer as stored: the student's text and the `.auf` it translated to,
 * shown on review and restored into the editor, neither trusted for grading.
 * The submitted envelope carries `mmb` beside them, verified and not kept.
 */
export interface AufbauProofLemmonAnswerData {
  /** A playground's derived goal — what its certificate is verified against. */
  readonly goal?: PlaygroundGoal;
  readonly lemmonText: string;
  readonly proofText: string;
}

export function isAufbauProofLemmonPublicData(
  value: unknown,
): value is AufbauProofLemmonPublicData {
  return (
    isObject(value) &&
    typeof value.assumptionRule === "string" &&
    typeof value.contextSymbol === "string" &&
    typeof value.goalName === "string" &&
    hasTheoryText(value) &&
    typeof value.promptHtml === "string" &&
    typeof value.sequentSymbol === "string" &&
    typeof value.starterBody === "string" &&
    (value.premiseRule === undefined ||
      typeof value.premiseRule === "string") &&
    (value.weakeningRule === undefined ||
      typeof value.weakeningRule === "string") &&
    isAufbauProofOptions(value.options)
  );
}

export function isAufbauProofLemmonAnswerData(
  value: unknown,
): value is AufbauProofLemmonAnswerData {
  return (
    isObject(value) &&
    typeof value.lemmonText === "string" &&
    typeof value.proofText === "string" &&
    (value.goal === undefined || isPlaygroundGoal(value.goal))
  );
}
