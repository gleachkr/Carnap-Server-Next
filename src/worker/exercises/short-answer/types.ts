import type { ExerciseCapabilities } from "../../domain/exercises";
import type { Translator } from "../../i18n/translator";

export interface ShortAnswerPrivateData {
  readonly acceptedAnswers: readonly string[];
  readonly caseSensitive: boolean;
}

export const SHORT_ANSWER_KIND = "short-answer@1";
export const SHORT_ANSWER_SCHEMA_VERSION = 1;
export const SHORT_ANSWER_ANSWER_KIND = "short-answer-answer@1";
export const SHORT_ANSWER_COMPONENT_METADATA = {
  assetId: "carnap-short-answer-v1",
  clientModule: false,
  component: "carnap-short-answer",
  componentVersion: "1",
} as const;

/** What grading can do for this type; declared once, copied onto each manifest item. */
export const SHORT_ANSWER_CAPABILITIES: ExerciseCapabilities = {
  supportsAutomaticEvaluation: true,
  supportsManualReview: true,
};

/** The generic group name for an untitled exercise of this type. */
export function shortAnswerName(i18n: Translator): string {
  return i18n.t("Short-answer question");
}

/** What a student does (`ExerciseType.instructions`). */
export function shortAnswerInstructions(
  i18n: Translator,
): Readonly<Record<"answer", string>> {
  return { answer: i18n.t("Type your answer.") };
}
