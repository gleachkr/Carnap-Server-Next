import { renderMarkdownSource } from "../../application/content/markdown";
import {
  buildCompiledExercise,
  COMMON_EXERCISE_ATTRIBUTES,
  type CompiledExercise,
  type DirectiveBlock,
} from "../../exercise-kit/authoring";
import {
  completeProofDirective,
  proofDirectiveData,
  readProofDirective,
  requireStarterBody,
} from "../../exercise-kit/proof/authoring";
import type { ExerciseCompileContext } from "../../exercise-kit/type";
import type { CompiledAufbauProofPublicData } from "./types";
import {
  AUFBAU_PROOF_ANSWER_KIND,
  AUFBAU_PROOF_CAPABILITIES,
  AUFBAU_PROOF_COMPONENT_METADATA,
  AUFBAU_PROOF_KIND,
  AUFBAU_PROOF_SCHEMA_VERSION,
} from "./types";

/** What `::::aufbau-proof{…}` accepts beyond the shared exercise set. */
const AUFBAU_PROOF_ATTRIBUTES = [
  ...COMMON_EXERCISE_ATTRIBUTES,
  "allow-sorry",
  "options",
  "playground",
  "system",
] as const;

/**
 * Compile an `:::aufbau-proof` exercise. Names the referenced theory and keeps
 * the goal declaration beside it, so the join (`exercise-kit/systems/join.ts`) can hand
 * the widget and the grader `publicData.mm0` — the theory plus the declaration —
 * and the worker can verify a submitted MMB against it independently of
 * anything the student sends.
 */
export async function compileAufbauProof(
  block: DirectiveBlock,
  context: ExerciseCompileContext,
): Promise<CompiledExercise | null> {
  const { diagnostics, renderOptions } = context;
  const read = readProofDirective(block, context, AUFBAU_PROOF_ATTRIBUTES);
  const starter = requireStarterBody(block, read, diagnostics);
  const directive = completeProofDirective(block, read, diagnostics);

  if (directive === null || starter === null) {
    return null;
  }

  // A playground freezes no declaration: the join appends nothing, and the
  // goal is whatever the submitted proof's last line says (`exercise-kit/proof/playground.ts`).
  const publicData: CompiledAufbauProofPublicData = {
    ...proofDirectiveData(directive),
    promptHtml: await renderMarkdownSource(directive.promptLines.join("\n"), {
      ...renderOptions,
      lineOffset: block.bodyStartLine - 1,
    }),
    starterBody: starter.starterBody,
  };

  return buildCompiledExercise({
    ...directive.exercise,
    answerKind: AUFBAU_PROOF_ANSWER_KIND,
    capabilities: AUFBAU_PROOF_CAPABILITIES,
    id: directive.id,
    kind: AUFBAU_PROOF_KIND,
    privateData: {},
    publicData,
    render: AUFBAU_PROOF_COMPONENT_METADATA,
    schemaVersion: AUFBAU_PROOF_SCHEMA_VERSION,
  });
}
