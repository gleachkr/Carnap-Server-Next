import type {
  AnswerEnvelope,
  EvaluationContext,
  ExerciseAnswerReview,
  ExerciseManifestItem,
  ExerciseReviewContext,
  NormalizedAnswer,
} from "../../domain/content";
import type { ProofAnswerShape } from "../../exercise-kit/proof/assessment";
import {
  evaluateProofCertificate,
  MAX_PROOF_TEXT_LENGTH,
  normalizeProofAnswer,
} from "../../exercise-kit/proof/assessment";
import {
  proofRuleReader,
  proofTheoryText,
} from "../../exercise-kit/proof/formulas";
import { goalText, reviewGoalRow } from "../../exercise-kit/proof/goal-row";
import type { ExerciseAssessment } from "../../exercise-kit/type";
import { renderAufbauProofLemmonReview } from "./read-only-view";
import type { AufbauProofLemmonAnswerData } from "./types";
import {
  AUFBAU_PROOF_LEMMON_ANSWER_KIND,
  AUFBAU_PROOF_LEMMON_SCHEMA_VERSION,
  aufbauProofLemmonName,
  isAufbauProofLemmonAnswerData,
  isAufbauProofLemmonPublicData,
} from "./types";

const SHAPE: ProofAnswerShape<AufbauProofLemmonAnswerData> = {
  answerKind: AUFBAU_PROOF_LEMMON_ANSWER_KIND,
  evaluatorVersion: "aufbau-proof-lemmon-verifier@1",
  isAnswerData: isAufbauProofLemmonAnswerData,
  isPublicData: isAufbauProofLemmonPublicData,
  needs:
    "A Lemmon proof answer needs a base64 mmb, a proofText, and a lemmonText.",
  own: (data) => ({
    fields: { lemmonText: data.lemmonText },
    withinCaps: data.lemmonText.length <= MAX_PROOF_TEXT_LENGTH,
  }),
  schemaVersion: AUFBAU_PROOF_LEMMON_SCHEMA_VERSION,
};

/** Grading is the shared certificate check; the review draws the columns. */
export const AUFBAU_PROOF_LEMMON_ASSESSMENT = {
  normalizeAnswer(
    envelope: AnswerEnvelope,
    declaration: ExerciseManifestItem,
  ) {
    return normalizeProofAnswer(SHAPE, envelope, declaration);
  },

  evaluate(
    answer: NormalizedAnswer,
    declaration: ExerciseManifestItem,
    context: EvaluationContext,
  ) {
    return evaluateProofCertificate(SHAPE, answer, declaration, context);
  },

  reviewAnswer(
    answer: NormalizedAnswer,
    declaration: ExerciseManifestItem,
    context: ExerciseReviewContext,
  ): ExerciseAnswerReview {
    const data = answer.data as unknown as AufbauProofLemmonAnswerData;
    const publicData = isAufbauProofLemmonPublicData(declaration.publicData)
      ? declaration.publicData
      : null;
    const goal =
      publicData === null
        ? null
        : reviewGoalRow(
            context.i18n,
            publicData,
            data.goal,
            proofTheoryText(publicData),
            goalText(proofTheoryText(publicData), publicData.goalName),
          );
    return {
      details: [
        {
          label: context.i18n.t("Goal"),
          value: goal?.statement ?? declaration.id,
        },
      ],
      elementHtml: renderAufbauProofLemmonReview(
        {
          exerciseId: declaration.id,
          goal,
          lemmonText: data.lemmonText,
          readRule: proofRuleReader(
            publicData === null ? null : proofTheoryText(publicData).source,
          ),
        },
        context.i18n,
      ),
      summary: aufbauProofLemmonName(context.i18n),
    };
  },
} satisfies ExerciseAssessment;
