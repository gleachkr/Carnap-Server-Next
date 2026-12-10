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
import { lemmonToAuf } from "./translate";
import type { AufbauProofLemmonPublicData } from "./types";
import {
  AUFBAU_PROOF_LEMMON_ANSWER_KIND,
  AUFBAU_PROOF_LEMMON_CAPABILITIES,
  AUFBAU_PROOF_LEMMON_COMPONENT_METADATA,
  AUFBAU_PROOF_LEMMON_KIND,
  AUFBAU_PROOF_LEMMON_SCHEMA_VERSION,
} from "./types";

/** What `:::aufbau-proof-lemmon{…}` accepts beyond the shared exercise set. */
const AUFBAU_PROOF_LEMMON_ATTRIBUTES = [
  ...COMMON_EXERCISE_ATTRIBUTES,
  "allow-sorry",
  "options",
  "playground",
  "system",
] as const;

/**
 * Compile an `:::aufbau-proof-lemmon` exercise: the Fitch directive's shape
 * and attributes (prose, a `theorem <name>: $ Γ ⊢ φ $` goal, `----`, a starter
 * proof; or `playground` with no goal), set in a theory that names its
 * assumption rule, turnstile and context join by role, as Fitch's must. Two
 * more rules are frozen beside them where the theory names them:
 * `@syntax role premise`, whose lines must state premises of the goal, and
 * `@syntax role weakening`, which lets a proof leave a premise unused.
 */
export async function compileAufbauProofLemmon(
  block: DirectiveBlock,
  context: ExerciseCompileContext,
): Promise<CompiledExercise | null> {
  const { diagnostics, renderOptions } = context;
  const read = readProofDirective(
    block,
    context,
    AUFBAU_PROOF_LEMMON_ATTRIBUTES,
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
  const weakeningRule = theory.notations?.weakeningRule ?? null;
  const goal = readProofGoal(block, directive, diagnostics, {
    sequent: true,
  });

  if (goal === null) {
    return null;
  }

  // A starter the language refuses is warned of, not refused (gh #44), and
  // read through the translator so the author's warning and the student's
  // squiggle come from one walk.
  if (starter.starterBody.length > 0) {
    const translated = lemmonToAuf(
      starter.starterBody,
      scope.goalName,
      {
        assumptionRule,
        contextSymbol,
        premiseRule,
        sequentSymbol,
        weakeningRule,
      },
      {
        citationShapes: ruleCitationShapes(
          theoryLanguageSource(theory, scope.theoremDecl),
        ),
        premises: null,
        readFormula: starterFormulaReader(theory, scope, "sentence"),
        readRule: starterRuleReader(theory, scope),
      },
    );

    diagnostics.push(...lineStarterWarnings(block, starter, translated));
  }

  const publicData: AufbauProofLemmonPublicData = {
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
    ...(weakeningRule === null ? {} : { weakeningRule }),
  };

  return buildCompiledExercise({
    ...directive.exercise,
    answerKind: AUFBAU_PROOF_LEMMON_ANSWER_KIND,
    capabilities: AUFBAU_PROOF_LEMMON_CAPABILITIES,
    id: directive.id,
    kind: AUFBAU_PROOF_LEMMON_KIND,
    privateData: {},
    publicData,
    render: AUFBAU_PROOF_LEMMON_COMPONENT_METADATA,
    schemaVersion: AUFBAU_PROOF_LEMMON_SCHEMA_VERSION,
  });
}
