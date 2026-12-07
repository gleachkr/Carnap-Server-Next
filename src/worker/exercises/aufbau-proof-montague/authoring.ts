import { diagnostic } from "../../application/content/diagnostics";
import { renderMarkdownSource } from "../../application/content/markdown";
import {
  buildCompiledExercise,
  COMMON_EXERCISE_ATTRIBUTES,
  type CompiledExercise,
  type DirectiveBlock,
  parseExamAttribute,
  parseFeedbackAttribute,
  parsePoints,
  requireAttribute,
  validateAttributes,
  validateExerciseId,
} from "../../exercise-kit/authoring";
import {
  goalBinderWarnings,
  PLAYGROUND_HEADER,
  parseAllowSorryAttribute,
  parsePlaygroundAttribute,
  parsePlaygroundBody,
  parseProofOptions,
  parseTheoremHeader,
  readGoalDeclaration,
  requireFreeGoalName,
  requireProofNotations,
  requireStarterBody,
  starterFormulaReader,
  starterLine,
  starterRuleReader,
  unknownStarterRule,
  unreadableStarterFormula,
} from "../../exercise-kit/proof/authoring";
import { theoryLanguageSource } from "../../exercise-kit/proof/formulas";
import { requireSystem } from "../../exercise-kit/systems/theory";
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
  const { diagnostics, renderOptions, resolveSystem } = context;
  validateAttributes(block, AUFBAU_PROOF_MONTAGUE_ATTRIBUTES, diagnostics);

  const id = requireAttribute(block, "id", diagnostics);
  const theory =
    requireSystem(block, resolveSystem, diagnostics) ?? undefined;
  const points = parsePoints(block.attrs.points, block.line, diagnostics);
  const exam = parseExamAttribute(block.attrs.exam, block.line, diagnostics);
  const feedback = parseFeedbackAttribute(block, diagnostics);
  const options = parseProofOptions(
    block.attrs.options,
    block.line,
    diagnostics,
  );
  const title = block.attrs.title?.trim();
  const notations = requireProofNotations(block, theory, diagnostics);
  const playground = parsePlaygroundAttribute(block, diagnostics);
  const allowSorry = parseAllowSorryAttribute(block, diagnostics);
  const header = playground ? null : parseTheoremHeader(block, diagnostics);
  const playgroundBody = playground
    ? parsePlaygroundBody(block, diagnostics)
    : null;

  if (id !== null) {
    validateExerciseId(block, id, diagnostics);
  }

  const starter =
    header !== null
      ? requireStarterBody(block, header, diagnostics)
      : (playgroundBody?.starter ?? null);

  if (header !== null && starter === null) {
    return null;
  }

  if (
    id === null ||
    theory === undefined ||
    notations === null ||
    (header === null && playgroundBody === null) ||
    !requireFreeGoalName(block, theory, header, diagnostics)
  ) {
    return null;
  }

  const { assumptionRule, contextSymbol, sequentSymbol } = notations;
  const premiseRule = theory.notations?.premiseRule ?? null;
  const promptLines =
    header?.promptLines ?? playgroundBody?.promptLines ?? [];
  const scope = header ?? PLAYGROUND_HEADER;
  let goal: { readonly goalEngineDecl?: string } = {};

  if (header !== null) {
    const goalLine = block.bodyStartLine + header.headerIndex;

    diagnostics.push(...goalBinderWarnings(theory, header, goalLine));

    const read = readGoalDeclaration(theory, header, goalLine, diagnostics, {
      sequent: true,
    });

    if (read === null) {
      return null;
    }

    goal = read;
  }

  // A mistyped `montague.*` role would quietly change the layout.
  for (const { name, role } of unknownMontagueRoles(theory.source)) {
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
  if (starter !== null && starter.starterBody.length > 0) {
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

    for (const problem of translated.formulaProblems) {
      diagnostics.push(
        unreadableStarterFormula(
          starterLine(block, starter, problem.sourceLine),
          problem.formula,
          problem.error,
        ),
      );
    }

    for (const problem of translated.ruleProblems) {
      diagnostics.push(
        unknownStarterRule(
          starterLine(block, starter, problem.sourceLine),
          problem.rule,
        ),
      );
    }
  }

  const publicData: AufbauProofMontaguePublicData = {
    assumptionRule,
    contextSymbol,
    ...goal,
    ...(header === null
      ? { playground: true }
      : { goalDecl: header.theoremDecl }),
    ...(allowSorry ? { allowSorry: true } : {}),
    ...(premiseRule === null ? {} : { premiseRule }),
    goalName: scope.goalName,
    options,
    promptHtml: await renderMarkdownSource(promptLines.join("\n"), {
      ...renderOptions,
      lineOffset: block.bodyStartLine - 1,
    }),
    sequentSymbol,
    starterBody: starter?.starterBody ?? "",
    system: theory.name,
  };

  return buildCompiledExercise({
    answerKind: AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
    capabilities: AUFBAU_PROOF_MONTAGUE_CAPABILITIES,
    exam,
    feedback,
    id,
    kind: AUFBAU_PROOF_MONTAGUE_KIND,
    nominalPoints: points,
    privateData: {},
    publicData,
    render: AUFBAU_PROOF_MONTAGUE_COMPONENT_METADATA,
    schemaVersion: AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
    title,
  });
}
