import type { ExerciseType } from "../../exercise-kit/type";
import { NUMERICAL_ASSESSMENT } from "./assessment";
import { compileNumerical } from "./authoring";
import { renderNumerical } from "./read-only-view";
import {
  NUMERICAL_ANSWER_KIND,
  NUMERICAL_CAPABILITIES,
  NUMERICAL_COMPONENT_METADATA,
  NUMERICAL_KIND,
  NUMERICAL_SCHEMA_VERSION,
  numericalInstructions,
  numericalName,
} from "./types";

/** The `:::numerical` exercise type, as `src/worker/exercises/index.ts` lists it. */
export const NUMERICAL_EXERCISE = {
  ...NUMERICAL_ASSESSMENT,
  answerKind: NUMERICAL_ANSWER_KIND,
  compile: compileNumerical,
  component: {
    ...NUMERICAL_COMPONENT_METADATA,
    capabilities: NUMERICAL_CAPABILITIES,
  },
  directiveName: "numerical",
  instructions: numericalInstructions,
  kind: NUMERICAL_KIND,
  name: numericalName,
  render: renderNumerical,
  schemaVersion: NUMERICAL_SCHEMA_VERSION,
} satisfies ExerciseType;
