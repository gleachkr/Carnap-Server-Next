import type { ExerciseCapabilities } from "../../domain/exercises";
import type { Translator } from "../../i18n/translator";

/** The numbers as the author wrote them; `parseNumber` reads them. */
export interface NumericalPrivateData {
  readonly answer: string;
  /** Absent when only the exact number will do. */
  readonly tolerance?: string;
}

export const NUMERICAL_KIND = "numerical@1";
export const NUMERICAL_SCHEMA_VERSION = 1;
export const NUMERICAL_ANSWER_KIND = "numerical-answer@1";
export const NUMERICAL_COMPONENT_METADATA = {
  assetId: "carnap-numerical-v1",
  clientModule: false,
  component: "carnap-numerical",
  componentVersion: "1",
} as const;

/** What grading can do for this type; declared once, copied onto each manifest item. */
export const NUMERICAL_CAPABILITIES: ExerciseCapabilities = {
  supportsAutomaticEvaluation: true,
  supportsManualReview: true,
};

/** The generic group name for an untitled exercise of this type. */
export function numericalName(i18n: Translator): string {
  return i18n.t("Numerical question");
}

/** What a student does (`ExerciseType.instructions`). */
export function numericalInstructions(
  i18n: Translator,
): Readonly<Record<"answer", string>> {
  return { answer: i18n.t("Type a number, such as 3, 0.5 or 2/3.") };
}
