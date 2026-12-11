import type { ExerciseCapabilities } from "../../domain/exercises";
import type { Translator } from "../../i18n/translator";

export interface FreeResponsePrivateData {
  /** Present when any answer but a blank one earns full credit by itself. */
  readonly giveCredit?: typeof GIVE_CREDIT_ON_SUBMISSION;
  readonly rubricHtml?: string;
}

/** The one value `give-credit=` takes, spelled as the old Carnap spells it. */
export const GIVE_CREDIT_ON_SUBMISSION = "onSubmission";

export const FREE_RESPONSE_KIND = "free-response@1";
export const FREE_RESPONSE_SCHEMA_VERSION = 1;
export const FREE_RESPONSE_ANSWER_KIND = "free-response-answer@1";
export const FREE_RESPONSE_COMPONENT_METADATA = {
  assetId: "carnap-free-response-v1",
  clientModule: false,
  component: "carnap-free-response",
  componentVersion: "1",
} as const;

/**
 * What grading can do for this type. An exercise that gives credit on
 * submission is graded automatically as well; its manifest item says so.
 */
export const FREE_RESPONSE_CAPABILITIES: ExerciseCapabilities = {
  supportsAutomaticEvaluation: false,
  supportsManualReview: true,
};

/** The generic group name for an untitled exercise of this type. */
export function freeResponseName(i18n: Translator): string {
  return i18n.t("Free-response question");
}

/** What a student does (`ExerciseType.instructions`). */
export function freeResponseInstructions(
  i18n: Translator,
): Readonly<Record<"answer", string>> {
  return { answer: i18n.t("Write your answer.") };
}
