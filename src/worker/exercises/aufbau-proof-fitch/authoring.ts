import { renderMarkdownSource } from "../../application/content/markdown";
import {
  buildCompiledExercise,
  COMMON_EXERCISE_ATTRIBUTES,
  type CompiledExercise,
  type DirectiveBlock,
} from "../../exercise-kit/authoring";
import {
  completeProofDirective,
  lineStarterWarnings,
  proofDirectiveData,
  readProofDirective,
  readProofGoal,
  requireProofNotations,
  requireStarterBody,
  starterFormulaReader,
  starterRuleReader,
} from "../../exercise-kit/proof/authoring";
import { ruleCitationShapes } from "../../exercise-kit/proof/citation-shapes";
import { theoryLanguageSource } from "../../exercise-kit/proof/formulas";
import type { ExerciseCompileContext } from "../../exercise-kit/type";
import { fitchToAuf } from "./translate";
import type { AufbauProofFitchPublicData } from "./types";
import {
  AUFBAU_PROOF_FITCH_ANSWER_KIND,
  AUFBAU_PROOF_FITCH_CAPABILITIES,
  AUFBAU_PROOF_FITCH_COMPONENT_METADATA,
  AUFBAU_PROOF_FITCH_KIND,
  AUFBAU_PROOF_FITCH_SCHEMA_VERSION,
} from "./types";

/** What `::::aufbau-proof-fitch{…}` accepts beyond the shared exercise set. */
const AUFBAU_PROOF_FITCH_ATTRIBUTES = [
  ...COMMON_EXERCISE_ATTRIBUTES,
  "allow-sorry",
  "options",
  "playground",
  "system",
] as const;

/**
 * Compile an `:::aufbau-proof-fitch` exercise. Like `:::aufbau-proof` it names
 * the system its `system=` resolves to and keeps the goal declaration beside
 * it, so the join (`exercise-kit/systems/join.ts`) can hand the widget and
 * the grader `publicData.mm0` — theory plus declaration, the sole verification
 * input; its body reads prose (the prompt), a `theorem <name>: $ Γ ⊢ φ $` goal
 * line, a `----` underline, then a starter *Fitch* proof the editor opens
 * with. Which axiom opens a hypothesis, and how a sequent
 * is spelled — the turnstile, and the separator between a context's formulas
 * (`;` in a theory that is also a language and has spent the comma on
 * `R(a,b)`) — are read off the theory's `@syntax role` annotations
 * ({@link requireProofNotations}); the translator writes both symbols into
 * every emitted sequent, and the student's Fitch source never spells either.
 * Grading is identical to the linear type: the translated Fitch text compiles
 * to `.auf`, and the worker verifies the MMB against that joined mm0.
 *
 * With `playground`, the body has no goal line: prose, then optionally the
 * underline and a starter. Nothing is frozen beside the theory, and the goal
 * is whatever the submitted proof's last line says (`exercise-kit/proof/playground.ts`).
 */
export async function compileAufbauProofFitch(
  block: DirectiveBlock,
  context: ExerciseCompileContext,
): Promise<CompiledExercise | null> {
  const { diagnostics, renderOptions } = context;
  const read = readProofDirective(
    block,
    context,
    AUFBAU_PROOF_FITCH_ATTRIBUTES,
  );
  const notations = requireProofNotations(block, read.theory, diagnostics);
  const starter = requireStarterBody(block, read, diagnostics);
  const directive = completeProofDirective(block, read, diagnostics);

  if (directive === null || notations === null || starter === null) {
    return null;
  }

  const { scope, theory } = directive;
  const { assumptionRule, contextSymbol, sequentSymbol } = notations;
  const goal = readProofGoal(block, directive, diagnostics, {
    sequent: true,
  });

  if (goal === null) {
    return null;
  }

  // The starter is the text the editor opens with, so a line the theory's
  // language refuses is a proof the student is handed already broken — which
  // may be the exercise (gh #44), so the author is warned, not stopped. Read
  // it through the translator rather than line by line here, so the author's
  // warning and the student's squiggle come from one walk of the source.
  if (starter.starterBody.length > 0) {
    const translated = fitchToAuf(
      starter.starterBody,
      scope.goalName,
      assumptionRule,
      sequentSymbol,
      contextSymbol,
      starterFormulaReader(theory, scope, "sentence"),
      ruleCitationShapes(theoryLanguageSource(theory, scope.theoremDecl)),
      starterRuleReader(theory, scope),
    );

    diagnostics.push(...lineStarterWarnings(block, starter, translated));
  }

  const publicData: AufbauProofFitchPublicData = {
    assumptionRule,
    contextSymbol,
    ...proofDirectiveData(directive),
    ...goal,
    promptHtml: await renderMarkdownSource(directive.promptLines.join("\n"), {
      ...renderOptions,
      lineOffset: block.bodyStartLine - 1,
    }),
    sequentSymbol,
    starterBody: starter.starterBody,
  };

  return buildCompiledExercise({
    ...directive.exercise,
    answerKind: AUFBAU_PROOF_FITCH_ANSWER_KIND,
    capabilities: AUFBAU_PROOF_FITCH_CAPABILITIES,
    id: directive.id,
    kind: AUFBAU_PROOF_FITCH_KIND,
    privateData: {},
    publicData,
    render: AUFBAU_PROOF_FITCH_COMPONENT_METADATA,
    schemaVersion: AUFBAU_PROOF_FITCH_SCHEMA_VERSION,
  });
}
