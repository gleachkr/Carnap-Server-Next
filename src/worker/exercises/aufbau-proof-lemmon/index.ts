import { proofInstructions } from "../../exercise-kit/proof/instructions";
import type { ExerciseType } from "../../exercise-kit/type";
import { AUFBAU_PROOF_LEMMON_ASSESSMENT } from "./assessment";
import { compileAufbauProofLemmon } from "./authoring";
import { renderAufbauProofLemmon } from "./read-only-view";
import { buildAufbauProofLemmonStrings } from "./strings";
import {
  AUFBAU_PROOF_LEMMON_ANSWER_KIND,
  AUFBAU_PROOF_LEMMON_CAPABILITIES,
  AUFBAU_PROOF_LEMMON_COMPONENT_METADATA,
  AUFBAU_PROOF_LEMMON_KIND,
  AUFBAU_PROOF_LEMMON_SCHEMA_VERSION,
  aufbauProofLemmonName,
} from "./types";

/** The `:::aufbau-proof-lemmon` exercise type, as `src/worker/exercises/index.ts` lists it. */
export const AUFBAU_PROOF_LEMMON_EXERCISE = {
  ...AUFBAU_PROOF_LEMMON_ASSESSMENT,
  answerKind: AUFBAU_PROOF_LEMMON_ANSWER_KIND,
  compile: compileAufbauProofLemmon,
  component: {
    ...AUFBAU_PROOF_LEMMON_COMPONENT_METADATA,
    capabilities: AUFBAU_PROOF_LEMMON_CAPABILITIES,
  },
  directiveName: "aufbau-proof-lemmon",
  instructions: proofInstructions,
  kind: AUFBAU_PROOF_LEMMON_KIND,
  name: aufbauProofLemmonName,
  // The starter body is proof text, not markdown; see `ExerciseType.rawBody`.
  rawBody: true,
  render: renderAufbauProofLemmon,
  schemaVersion: AUFBAU_PROOF_LEMMON_SCHEMA_VERSION,
  strings: buildAufbauProofLemmonStrings,
} satisfies ExerciseType;
