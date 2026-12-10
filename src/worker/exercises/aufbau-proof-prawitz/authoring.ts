import {
  type CompilerDiagnostic,
  diagnostic,
  diagnosticFrom,
} from "../../application/content/diagnostics";
import { renderMarkdownSource } from "../../application/content/markdown";
import {
  buildCompiledExercise,
  COMMON_EXERCISE_ATTRIBUTES,
  type CompiledExercise,
  type DirectiveBlock,
} from "../../exercise-kit/authoring";
import {
  completeProofDirective,
  optionalStarterBody,
  proofDirectiveData,
  readProofDirective,
  readProofGoal,
  requireGoalFormula,
  requireProofNotations,
  starterFormulaReader,
  starterLine,
  starterRuleReader,
  unknownStarterRule,
  unreadableStarterFormula,
} from "../../exercise-kit/proof/authoring";
import type { ExerciseCompileContext } from "../../exercise-kit/type";
import { parsePrawitzStarter } from "./parse";
import type { PrawitzDiagnosticCode } from "./translate";
import { prawitzToAuf } from "./translate";
import type { AufbauProofPrawitzPublicData, PrawitzProofNode } from "./types";
import {
  AUFBAU_PROOF_PRAWITZ_ANSWER_KIND,
  AUFBAU_PROOF_PRAWITZ_CAPABILITIES,
  AUFBAU_PROOF_PRAWITZ_COMPONENT_METADATA,
  AUFBAU_PROOF_PRAWITZ_KIND,
  AUFBAU_PROOF_PRAWITZ_SCHEMA_VERSION,
} from "./types";

/**
 * Word one of the translator's structural diagnostics for the author — `{line}`
 * is the starter line's label, filled from the node id (the parser keeps them
 * identical). A `switch` rather than a message map because `diagnostic()`
 * types each message's params from its placeholders.
 */
function starterStructuralDiagnostic(
  problem: {
    code: PrawitzDiagnosticCode;
    nodeId: string;
    params?: Readonly<Record<string, string>>;
  },
  line: number,
): CompilerDiagnostic {
  const label = problem.params?.label ?? "";
  switch (problem.code) {
    case "assumption_with_premises":
      return diagnostic(
        line,
        problem.code,
        "In the starter, assumption line “{line}” can't have premises.",
        { params: { line: problem.nodeId } },
      );
    case "discharge_formula_mismatch":
      return diagnostic(
        line,
        problem.code,
        "In the starter, the assumptions discharged by mark “{label}” on line “{line}” must share one formula.",
        { params: { label, line: problem.nodeId } },
      );
    case "discharge_without_leaf":
      return diagnostic(
        line,
        problem.code,
        "In the starter, the discharge mark “{label}” on line “{line}” doesn't match any assumption above it.",
        { params: { label, line: problem.nodeId } },
      );
  }
}

/** What `::::aufbau-proof-prawitz{…}` accepts beyond the shared exercise set. */
const AUFBAU_PROOF_PRAWITZ_ATTRIBUTES = [
  ...COMMON_EXERCISE_ATTRIBUTES,
  "options",
  "playground",
  "system",
] as const;

/**
 * Compile an `:::aufbau-proof-prawitz` exercise. Like its siblings it names
 * the system its `system=` resolves to and keeps the goal declaration beside
 * it, so the join (`exercise-kit/systems/join.ts`) can hand the widget and
 * the grader `publicData.mm0` — theory plus declaration, the sole verification
 * input. Its body is prose + a `theorem …` header,
 * and — optionally — a `----` underline followed by starter lines in the tree
 * type's linear form, extended two ways: each line is a full sequent whose
 * context (left of the sequent symbol) is discarded — the labels re-derive
 * it — and discharge labels ride as trailing `-- label:n` comments
 * ({@link ./parse parsePrawitzStarter}). When
 * present, the starter seeds the editor instead of a blank canvas; its
 * structure is also run through the translator here so a discharge mark that
 * binds to nothing fails the compile rather than greeting the student as an
 * error.
 *
 * Which axiom an assumption leaf is emitted through, and how a sequent is
 * spelled — the turnstile (also stripped from pasted starter lines) and the
 * separator between a context's formulas — are read off the theory's
 * `@syntax role` annotations ({@link requireProofNotations}). Grading is
 * identical to the sibling proof types: the translated tree compiles to
 * `.auf` in the browser, and the resulting MMB certificate is verified
 * against this frozen mm0.
 *
 * With `playground`, the body has no goal line: nothing is frozen beside the
 * theory, and the goal is whatever the submitted tree's root says, dependency
 * context included (`exercise-kit/proof/playground.ts`).
 */
export async function compileAufbauProofPrawitz(
  block: DirectiveBlock,
  context: ExerciseCompileContext,
): Promise<CompiledExercise | null> {
  const { diagnostics, renderOptions } = context;
  const read = readProofDirective(
    block,
    context,
    AUFBAU_PROOF_PRAWITZ_ATTRIBUTES,
  );
  const notations = requireProofNotations(block, read.theory, diagnostics);
  const goalStated = requireGoalFormula(block, read.header, diagnostics);
  const directive = completeProofDirective(block, read, diagnostics);

  if (directive === null || notations === null || !goalStated) {
    return null;
  }

  const { header, playgroundBody, scope, theory } = directive;
  const { assumptionRule, contextSymbol, sequentSpellings, sequentSymbol } =
    notations;
  const goal = readProofGoal(block, directive, diagnostics, {
    sequent: true,
  });

  if (goal === null) {
    return null;
  }

  // An optional `----` + starter body pre-populates the editor. A starter that
  // fails to parse — or whose discharge structure the translator rejects —
  // fails the compile with author feedback, not the student's error banner.
  let starterTree: PrawitzProofNode | undefined;
  const starter = optionalStarterBody(block, header, playgroundBody);
  if (starter !== null && starter.starterBody.length > 0) {
    const lineFor = (bodyLine: number | null | undefined): number =>
      starterLine(block, starter, bodyLine);

    const readRule = starterRuleReader(theory, scope);
    const parsed = parsePrawitzStarter(
      starter.starterBody,
      assumptionRule,
      sequentSpellings,
      readRule,
    );
    if (!parsed.ok) {
      diagnostics.push(
        diagnosticFrom(
          lineFor(parsed.issue.bodyLine),
          parsed.issue.code,
          parsed.issue,
        ),
      );
      return null;
    }

    const translated = prawitzToAuf(
      parsed.tree,
      scope.goalName,
      assumptionRule,
      sequentSymbol,
      contextSymbol,
      starterFormulaReader(theory, scope, "sentence"),
      readRule,
    );

    // A node the theory's language refuses is a canvas the student is handed
    // already broken — which may be the exercise (gh #44), so the author is
    // warned, not stopped. A starter the editor could not lay out as a tree
    // is another matter, and still refused below.
    for (const problem of translated.formulaProblems) {
      diagnostics.push(
        unreadableStarterFormula(
          lineFor(parsed.bodyLineByLabel.get(problem.nodeId)),
          problem.formula,
          problem.error,
        ),
      );
    }

    for (const problem of translated.ruleProblems) {
      diagnostics.push(
        unknownStarterRule(
          lineFor(parsed.bodyLineByLabel.get(problem.nodeId)),
          problem.rule,
        ),
      );
    }

    const structural = translated.diagnostics;
    if (structural.length > 0) {
      for (const problem of structural) {
        diagnostics.push(
          starterStructuralDiagnostic(
            problem,
            lineFor(parsed.bodyLineByLabel.get(problem.nodeId)),
          ),
        );
      }
      return null;
    }

    starterTree = parsed.tree;
  }

  const publicData: AufbauProofPrawitzPublicData = {
    assumptionRule,
    contextSymbol,
    ...proofDirectiveData(directive),
    ...goal,
    goalFormula: header?.goalFormula ?? "",
    promptHtml: await renderMarkdownSource(directive.promptLines.join("\n"), {
      ...renderOptions,
      lineOffset: block.bodyStartLine - 1,
    }),
    sequentSymbol,
    ...(starterTree === undefined ? {} : { starterTree }),
  };

  return buildCompiledExercise({
    ...directive.exercise,
    answerKind: AUFBAU_PROOF_PRAWITZ_ANSWER_KIND,
    capabilities: AUFBAU_PROOF_PRAWITZ_CAPABILITIES,
    id: directive.id,
    kind: AUFBAU_PROOF_PRAWITZ_KIND,
    privateData: {},
    publicData,
    render: AUFBAU_PROOF_PRAWITZ_COMPONENT_METADATA,
    schemaVersion: AUFBAU_PROOF_PRAWITZ_SCHEMA_VERSION,
  });
}
