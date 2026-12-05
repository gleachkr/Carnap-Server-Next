import { proofInstructions } from "../../exercise-kit/proof/instructions";
import type { ExerciseType } from "../../exercise-kit/type";
import { AUFBAU_PROOF_MONTAGUE_ASSESSMENT } from "./assessment";
import { compileAufbauProofMontague } from "./authoring";
import { renderAufbauProofMontague } from "./read-only-view";
import { buildAufbauProofMontagueStrings } from "./strings";
import {
  AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
  AUFBAU_PROOF_MONTAGUE_CAPABILITIES,
  AUFBAU_PROOF_MONTAGUE_COMPONENT_METADATA,
  AUFBAU_PROOF_MONTAGUE_KIND,
  AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
  aufbauProofMontagueName,
} from "./types";

/** The `:::aufbau-proof-montague` exercise type, as `src/worker/exercises/index.ts` lists it. */
export const AUFBAU_PROOF_MONTAGUE_EXERCISE = {
  ...AUFBAU_PROOF_MONTAGUE_ASSESSMENT,
  answerKind: AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
  compile: compileAufbauProofMontague,
  component: {
    ...AUFBAU_PROOF_MONTAGUE_COMPONENT_METADATA,
    capabilities: AUFBAU_PROOF_MONTAGUE_CAPABILITIES,
  },
  directiveName: "aufbau-proof-montague",
  instructions: proofInstructions,
  kind: AUFBAU_PROOF_MONTAGUE_KIND,
  name: aufbauProofMontagueName,
  // The starter body is proof text, not markdown; see `ExerciseType.rawBody`.
  rawBody: true,
  render: renderAufbauProofMontague,
  schemaVersion: AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
  strings: buildAufbauProofMontagueStrings,
} satisfies ExerciseType;
