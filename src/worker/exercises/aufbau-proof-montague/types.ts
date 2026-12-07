import type { ExerciseCapabilities } from "../../domain/exercises";
import { isObject } from "../../exercise-kit/assessment";
import { hasTheoryText } from "../../exercise-kit/proof/formulas";
import type { AufbauProofOptions } from "../../exercise-kit/proof/options";
import { isAufbauProofOptions } from "../../exercise-kit/proof/options";
import type { PlaygroundGoal } from "../../exercise-kit/proof/playground";
import { isPlaygroundGoal } from "../../exercise-kit/proof/playground";
import type { Translator } from "../../i18n/translator";

/**
 * Constants and data shapes for the *Montague* proof exercise type: the
 * Kalish–Montague layout of Show lines, boxes and closing lines, over the same
 * sequent engine as the Fitch type. DOM-free; the authoring compiler, the
 * translator, assessment, the read-only view and the client editor share it.
 *
 * The student edits the proof as text, `translate.ts` turns it into the linear
 * `.auf` the compiler consumes, and the browser compiles that to an MMB
 * certificate against the frozen theory. The worker verifies the certificate
 * against `publicData.mm0`, never the student's text.
 */

export const AUFBAU_PROOF_MONTAGUE_KIND = "aufbau-proof-montague@1";
export const AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION = 1;
export const AUFBAU_PROOF_MONTAGUE_ANSWER_KIND =
  "aufbau-proof-montague-answer@1";
export const AUFBAU_PROOF_MONTAGUE_COMPONENT_METADATA = {
  assetId: "carnap-aufbau-proof-montague-v1",
  clientModule: true,
  component: "carnap-aufbau-proof-montague",
  componentVersion: "1",
} as const;

/** What grading can do for this type; declared once, copied onto each manifest item. */
export const AUFBAU_PROOF_MONTAGUE_CAPABILITIES: ExerciseCapabilities = {
  supportsAutomaticEvaluation: true,
  supportsManualReview: true,
};

/** The generic group name for an untitled exercise of this type. */
export function aufbauProofMontagueName(i18n: Translator): string {
  return i18n.t("Montague proof");
}

/**
 * Everything the widget and grader need, frozen at authoring time. The fields
 * are the Fitch type's (see `AufbauProofFitchPublicData`), with two
 * differences. The theory's notations are required, since this type was born
 * after every theory had to declare them. And `premiseRule` names the rule
 * that cites a premise of the problem (`@syntax role premise`, the Carnap
 * book's `PR`), absent where the theory has none.
 *
 * The goal's premises are not frozen separately: the widget reads them off
 * the goal declaration in `source` (`goalContextText`).
 */
export interface AufbauProofMontaguePublicData {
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
}

/**
 * The answer as stored: the student's text and the `.auf` it translated to,
 * shown on review and restored into the editor, neither trusted for grading.
 * The submitted envelope carries `mmb` beside them, verified and not kept.
 */
export interface AufbauProofMontagueAnswerData {
  /** A playground's derived goal — what its certificate is verified against. */
  readonly goal?: PlaygroundGoal;
  readonly montagueText: string;
  /** The `.auf`, with any side condition's `exact?` filled by the search
   *  once a check has run, so the compiler alone can compile it again. */
  readonly proofText: string;
}

export function isAufbauProofMontaguePublicData(
  value: unknown,
): value is AufbauProofMontaguePublicData {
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
    isAufbauProofOptions(value.options)
  );
}

export function isAufbauProofMontagueAnswerData(
  value: unknown,
): value is AufbauProofMontagueAnswerData {
  return (
    isObject(value) &&
    typeof value.montagueText === "string" &&
    typeof value.proofText === "string" &&
    (value.goal === undefined || isPlaygroundGoal(value.goal))
  );
}
