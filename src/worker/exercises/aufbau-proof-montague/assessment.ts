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
import { proofTheoryText } from "../../exercise-kit/proof/formulas";
import { goalText, reviewGoalRow } from "../../exercise-kit/proof/goal-row";
import type { ExerciseAssessment } from "../../exercise-kit/type";
import { montagueBoxRules } from "./box-rules";
import { renderAufbauProofMontagueReview } from "./read-only-view";
import type { AufbauProofMontagueAnswerData } from "./types";
import {
  AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
  AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
  aufbauProofMontagueName,
  isAufbauProofMontagueAnswerData,
  isAufbauProofMontaguePublicData,
} from "./types";

const SHAPE: ProofAnswerShape<AufbauProofMontagueAnswerData> = {
  answerKind: AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
  evaluatorVersion: "aufbau-proof-montague-verifier@1",
  isAnswerData: isAufbauProofMontagueAnswerData,
  isPublicData: isAufbauProofMontaguePublicData,
  needs:
    "A Montague proof answer needs a base64 mmb, a proofText, and a montagueText.",
  own: (data) => ({
    fields: { montagueText: data.montagueText },
    withinCaps: data.montagueText.length <= MAX_PROOF_TEXT_LENGTH,
  }),
  schemaVersion: AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
};

/** Grading is the shared certificate check; the review draws the boxes. */
export const AUFBAU_PROOF_MONTAGUE_ASSESSMENT = {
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
    const data = answer.data as unknown as AufbauProofMontagueAnswerData;
    const publicData = isAufbauProofMontaguePublicData(declaration.publicData)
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
      elementHtml: renderAufbauProofMontagueReview(
        {
          caseBoxes:
            publicData !== null &&
            (montagueBoxRules(proofTheoryText(publicData).source)
              ?.caseBoxes ??
              false),
          complete: context.accepted === true,
          exerciseId: declaration.id,
          goal,
          montagueText: data.montagueText,
        },
        context.i18n,
      ),
      summary: aufbauProofMontagueName(context.i18n),
    };
  },
} satisfies ExerciseAssessment;
