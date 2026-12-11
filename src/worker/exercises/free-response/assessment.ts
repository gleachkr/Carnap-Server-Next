import type {
  AnswerEnvelope,
  AnswerNormalizationResult,
  AutomaticEvaluation,
  ExerciseAnswerReview,
  ExerciseManifestItem,
  ExerciseReviewContext,
  NormalizedAnswer,
} from "../../domain/content";
import type { JsonValue } from "../../domain/json";
import {
  isObject,
  normalizeTextAnswer,
  recordedText,
  textAnswerReview,
} from "../../exercise-kit/assessment";
import type { ExerciseAssessment } from "../../exercise-kit/type";
import type { FreeResponsePrivateData } from "./types";
import {
  FREE_RESPONSE_ANSWER_KIND,
  FREE_RESPONSE_SCHEMA_VERSION,
  GIVE_CREDIT_ON_SUBMISSION,
} from "./types";

const FREE_RESPONSE_EVALUATOR_VERSION = "free-response-evaluator@1";

function isFreeResponsePrivateData(
  value: JsonValue,
): value is JsonValue & FreeResponsePrivateData {
  if (!isObject(value)) {
    return false;
  }

  return (
    (value.giveCredit === undefined ||
      value.giveCredit === GIVE_CREDIT_ON_SUBMISSION) &&
    (value.rubricHtml === undefined || typeof value.rubricHtml === "string")
  );
}

export const FREE_RESPONSE_ASSESSMENT = {
  normalizeAnswer(envelope: AnswerEnvelope): AnswerNormalizationResult {
    return normalizeTextAnswer(envelope, {
      kind: FREE_RESPONSE_ANSWER_KIND,
      schemaVersion: FREE_RESPONSE_SCHEMA_VERSION,
    });
  },

  async evaluate(
    answer: NormalizedAnswer,
    declaration: ExerciseManifestItem,
  ): Promise<AutomaticEvaluation | null> {
    if (
      !isFreeResponsePrivateData(declaration.privateData) ||
      declaration.privateData.giveCredit === undefined
    ) {
      return null;
    }

    const answered = recordedText(answer.data).trim() !== "";

    return {
      awardedScore: answered ? declaration.nominalPoints : 0,
      declarationHash: declaration.declarationHash,
      evaluatorVersion: FREE_RESPONSE_EVALUATOR_VERSION,
      kind: "automatic",
      nominalMaxScore: declaration.nominalPoints,
      status: answered ? "correct" : "incorrect",
    };
  },

  reviewAnswer(
    answer: NormalizedAnswer,
    declaration: ExerciseManifestItem,
    context: ExerciseReviewContext,
  ): ExerciseAnswerReview {
    const review = textAnswerReview(answer, context.i18n);

    if (context.audience !== "instructor") {
      return review;
    }

    if (!isFreeResponsePrivateData(declaration.privateData)) {
      return review;
    }

    const rubricHtml = declaration.privateData.rubricHtml;

    if (rubricHtml === undefined) {
      return review;
    }

    return { ...review, rubricHtml };
  },
} satisfies ExerciseAssessment;
