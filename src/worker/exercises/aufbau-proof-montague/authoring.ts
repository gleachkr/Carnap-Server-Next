import { diagnostic } from "../../application/content/diagnostics";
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
import { theoryLanguageSource } from "../../exercise-kit/proof/formulas";
import type { ExerciseCompileContext } from "../../exercise-kit/type";
import { montagueBoxRules, unknownMontagueRoles } from "./box-rules";
import { montagueToAuf } from "./translate";
import type { AufbauProofMontaguePublicData } from "./types";
import {
  AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
  AUFBAU_PROOF_MONTAGUE_CAPABILITIES,
  AUFBAU_PROOF_MONTAGUE_COMPONENT_METADATA,
  AUFBAU_PROOF_MONTAGUE_KIND,
  AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
} from "./types";

/** What `:::aufbau-proof-montague{…}` accepts beyond the shared exercise set. */
const AUFBAU_PROOF_MONTAGUE_ATTRIBUTES = [
  ...COMMON_EXERCISE_ATTRIBUTES,
  "allow-sorry",
  "options",
  "playground",
  "system",
] as const;

/**
 * Compile an `:::aufbau-proof-montague` exercise: the Fitch directive's shape
 * and attributes (prose, a `theorem <name>: $ Γ ⊢ φ $` goal, `----`, a starter
 * proof; or `playground` with no goal), set in a theory that names its
 * assumption rule, turnstile and context join by role, as Fitch's must. The
 * theory's `@syntax role premise` rule, if it has one, is frozen beside them:
 * it is how the translator tells a cited premise from an assumption.
 */
export async function compileAufbauProofMontague(
  block: DirectiveBlock,
  context: ExerciseCompileContext,
): Promise<CompiledExercise | null> {
  const { diagnostics, renderOptions } = context;
  const read = readProofDirective(
    block,
    context,
    AUFBAU_PROOF_MONTAGUE_ATTRIBUTES,
  );
  const notations = requireProofNotations(block, read.theory, diagnostics);
  const starter = requireStarterBody(block, read, diagnostics);
  const directive = completeProofDirective(block, read, diagnostics);

  if (directive === null || notations === null || starter === null) {
    return null;
  }

  const { scope, theory } = directive;
  const { assumptionRule, contextSymbol, sequentSymbol } = notations;
  const premiseRule = theory.notations?.premiseRule ?? null;
  const goal = readProofGoal(block, directive, diagnostics, {
    sequent: true,
  });

  if (goal === null) {
    return null;
  }

  // A mistyped `montague.*` role would quietly change the layout.
  for (const { name, role } of unknownMontagueRoles(
    theoryLanguageSource(theory, ""),
  )) {
    diagnostics.push(
      diagnostic(
        block.line,
        "unknown_montague_role",
        "This system gives “{name}” the role “{role}”, which the Montague format does not read there. It has no effect.",
        { params: { name, role }, severity: "warning" },
      ),
    );
  }

  // A starter the language refuses is warned of, not refused (gh #44), and
  // read through the translator so the author's warning and the student's
  // squiggle come from one walk.
  if (starter.starterBody.length > 0) {
    const translated = montagueToAuf(
      starter.starterBody,
      scope.goalName,
      { assumptionRule, contextSymbol, premiseRule, sequentSymbol },
      {
        boxRules: montagueBoxRules(
          theoryLanguageSource(theory, scope.theoremDecl),
        ),
        readFormula: starterFormulaReader(theory, scope, "sentence"),
        readRule: starterRuleReader(theory, scope),
      },
    );

    diagnostics.push(...lineStarterWarnings(block, starter, translated));
  }

  const publicData: AufbauProofMontaguePublicData = {
    assumptionRule,
    contextSymbol,
    ...proofDirectiveData(directive),
    ...goal,
    ...(premiseRule === null ? {} : { premiseRule }),
    promptHtml: await renderMarkdownSource(directive.promptLines.join("\n"), {
      ...renderOptions,
      lineOffset: block.bodyStartLine - 1,
    }),
    sequentSymbol,
    starterBody: starter.starterBody,
  };

  return buildCompiledExercise({
    ...directive.exercise,
    answerKind: AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
    capabilities: AUFBAU_PROOF_MONTAGUE_CAPABILITIES,
    id: directive.id,
    kind: AUFBAU_PROOF_MONTAGUE_KIND,
    privateData: {},
    publicData,
    render: AUFBAU_PROOF_MONTAGUE_COMPONENT_METADATA,
    schemaVersion: AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
  });
}
