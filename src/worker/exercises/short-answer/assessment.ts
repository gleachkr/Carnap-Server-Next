import type {
  AnswerEnvelope,
  AnswerNormalizationResult,
  AutomaticEvaluation,
  EvaluationContext,
  ExerciseAnswerReview,
  ExerciseManifestItem,
  ExerciseReviewContext,
  NormalizedAnswer,
} from "../../domain/content";
import type { JsonValue } from "../../domain/json";
import {
  isObject,
  isStringArray,
  normalizeTextAnswer,
  recordedText,
  textAnswerReview,
} from "../../exercise-kit/assessment";
import type { ExerciseAssessment } from "../../exercise-kit/type";
import type { ShortAnswerPrivateData } from "./types";
import {
  SHORT_ANSWER_ANSWER_KIND,
  SHORT_ANSWER_SCHEMA_VERSION,
} from "./types";

const SHORT_ANSWER_EVALUATOR_VERSION = "short-answer-evaluator@1";

function isShortAnswerPrivateData(
  value: JsonValue,
): value is JsonValue & ShortAnswerPrivateData {
  if (!isObject(value)) {
    return false;
  }

  return (
    isStringArray(value.acceptedAnswers ?? null) &&
    typeof value.caseSensitive === "boolean"
  );
}

export const SHORT_ANSWER_ASSESSMENT = {
  normalizeAnswer(envelope: AnswerEnvelope): AnswerNormalizationResult {
    return normalizeTextAnswer(
      envelope,
      {
        kind: SHORT_ANSWER_ANSWER_KIND,
        schemaVersion: SHORT_ANSWER_SCHEMA_VERSION,
      },
      (text) => text.trim(),
    );
  },

  async evaluate(
    answer: NormalizedAnswer,
    declaration: ExerciseManifestItem,
    _context: EvaluationContext,
  ): Promise<AutomaticEvaluation> {
    if (!isShortAnswerPrivateData(declaration.privateData)) {
      return {
        awardedScore: 0,
        declarationHash: declaration.declarationHash,
        evaluatorVersion: SHORT_ANSWER_EVALUATOR_VERSION,
        feedback: {
          diagnostics: [
            {
              code: "invalid_declaration_private_data",
            },
          ],
        },
        kind: "automatic",
        nominalMaxScore: declaration.nominalPoints,
        status: "error",
      };
    }

    const privateData = declaration.privateData;
    const text = recordedText(answer.data);
    // Locale-invariant on purpose: `toLocaleLowerCase` folds by the *runtime's*
    // locale, so the same answer could be graded differently depending on where
    // the evaluator ran (Turkish folds "I" to "ı", not "i"). A grade must not
    // depend on that, and the author's accepted answers are compared against
    // the student's text under one fixed rule.
    const value = privateData.caseSensitive ? text : text.toLowerCase();
    const accepted = privateData.acceptedAnswers.map((item) =>
      privateData.caseSensitive ? item : item.toLowerCase(),
    );
    const correct = accepted.includes(value);

    return {
      awardedScore: correct ? declaration.nominalPoints : 0,
      declarationHash: declaration.declarationHash,
      evaluatorVersion: SHORT_ANSWER_EVALUATOR_VERSION,
      feedback: { text },
      kind: "automatic",
      nominalMaxScore: declaration.nominalPoints,
      status: correct ? "correct" : "incorrect",
    };
  },

  reviewAnswer(
    answer: NormalizedAnswer,
    _declaration: ExerciseManifestItem,
    context: ExerciseReviewContext,
  ): ExerciseAnswerReview {
    return textAnswerReview(answer, context.i18n);
  },
} satisfies ExerciseAssessment;
