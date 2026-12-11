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
  diagnostic,
  isObject,
  normalizeTextAnswer,
  recordedText,
  textAnswerReview,
} from "../../exercise-kit/assessment";
import type { ExerciseAssessment } from "../../exercise-kit/type";
import { parseAnswer, parseNumber, within, ZERO } from "./number";
import type { NumericalPrivateData } from "./types";
import { NUMERICAL_ANSWER_KIND, NUMERICAL_SCHEMA_VERSION } from "./types";

const NUMERICAL_EVALUATOR_VERSION = "numerical-evaluator@1";

function isNumericalPrivateData(
  value: JsonValue,
): value is JsonValue & NumericalPrivateData {
  return (
    isObject(value) &&
    typeof value.answer === "string" &&
    (value.tolerance === undefined || typeof value.tolerance === "string")
  );
}

/** The right answer and how far off one may be, or null if unreadable. */
function answerKey(declaration: ExerciseManifestItem) {
  const data = declaration.privateData;

  if (!isNumericalPrivateData(data)) {
    return null;
  }

  const answer = parseNumber(data.answer);
  const tolerance =
    data.tolerance === undefined ? ZERO : parseNumber(data.tolerance);

  return answer === null || tolerance === null ? null : { answer, tolerance };
}

export const NUMERICAL_ASSESSMENT = {
  normalizeAnswer(envelope: AnswerEnvelope): AnswerNormalizationResult {
    const result = normalizeTextAnswer(
      envelope,
      {
        kind: NUMERICAL_ANSWER_KIND,
        schemaVersion: NUMERICAL_SCHEMA_VERSION,
      },
      (text) => text.trim(),
    );

    if (result.ok && parseAnswer(recordedText(result.answer.data)) === null) {
      return {
        diagnostics: [
          diagnostic("not_a_number", "The answer is not a number.", [
            "data",
            "text",
          ]),
        ],
        ok: false,
        reason: "schema-invalid",
      };
    }

    return result;
  },

  async evaluate(
    answer: NormalizedAnswer,
    declaration: ExerciseManifestItem,
  ): Promise<AutomaticEvaluation> {
    const key = answerKey(declaration);
    const given = parseAnswer(recordedText(answer.data));
    const base = {
      declarationHash: declaration.declarationHash,
      evaluatorVersion: NUMERICAL_EVALUATOR_VERSION,
      kind: "automatic",
      nominalMaxScore: declaration.nominalPoints,
    } as const;

    if (key === null) {
      return {
        ...base,
        awardedScore: 0,
        feedback: {
          diagnostics: [{ code: "invalid_declaration_private_data" }],
        },
        status: "error",
      };
    }

    const correct =
      given !== null && within(given, key.answer, key.tolerance);

    return {
      ...base,
      awardedScore: correct ? declaration.nominalPoints : 0,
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
