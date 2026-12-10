import { diagnosticFrom } from "../../application/content/diagnostics";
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
  starterFormulaReader,
  starterLine,
  starterRuleReader,
  unknownStarterRule,
  unreadableStarterFormula,
} from "../../exercise-kit/proof/authoring";
import { parseProofTree } from "../../exercise-kit/proof/tree-parse";
import type { ExerciseCompileContext } from "../../exercise-kit/type";
import { flattenProofTree } from "./flatten";
import type { AufbauProofTreePublicData, ProofTreeNode } from "./types";
import {
  AUFBAU_PROOF_TREE_ANSWER_KIND,
  AUFBAU_PROOF_TREE_CAPABILITIES,
  AUFBAU_PROOF_TREE_COMPONENT_METADATA,
  AUFBAU_PROOF_TREE_KIND,
  AUFBAU_PROOF_TREE_SCHEMA_VERSION,
} from "./types";

/** What `::::aufbau-proof-tree{…}` accepts beyond the shared exercise set. */
const AUFBAU_PROOF_TREE_ATTRIBUTES = [
  ...COMMON_EXERCISE_ATTRIBUTES,
  "allow-sorry",
  "options",
  "playground",
  "system",
] as const;

/**
 * Compile an `:::aufbau-proof-tree` exercise. Like `:::aufbau-proof` it names
 * the system its `system=` resolves to and keeps the goal declaration beside
 * it, so the join (`exercise-kit/systems/join.ts`) can hand the widget and
 * the grader `publicData.mm0` — theory plus declaration, the sole verification
 * input. Its body is prose + a `theorem …` header, and — optionally — a `----`
 * underline followed by a starter proof written in the same linear `.auf` form
 * the tree flattens to. When present, that starter is parsed back into a tree
 * (`parseProofTree` in `exercise-kit/proof/tree-parse.ts`) and the editor
 * seeds from it instead of a bare goal root; a starter that is a graph rather
 * than a tree is reported as malformed. Grading is identical to the linear
 * type (a flattened tree compiles to the same `.auf`, verified against that
 * joined mm0).
 *
 * With `playground`, the body has no goal line and the root is the student's
 * to write: nothing is frozen beside the theory, and the goal is whatever the
 * submitted tree's root says (`exercise-kit/proof/playground.ts`).
 */
export async function compileAufbauProofTree(
  block: DirectiveBlock,
  context: ExerciseCompileContext,
): Promise<CompiledExercise | null> {
  const { diagnostics, renderOptions } = context;
  const read = readProofDirective(
    block,
    context,
    AUFBAU_PROOF_TREE_ATTRIBUTES,
  );
  const goalStated = requireGoalFormula(block, read.header, diagnostics);
  const directive = completeProofDirective(block, read, diagnostics);

  if (directive === null || !goalStated) {
    return null;
  }

  const { header, playgroundBody, scope, theory } = directive;
  const goal = readProofGoal(block, directive, diagnostics);

  if (goal === null) {
    return null;
  }

  // An optional `----` + `.auf` body pre-populates the tree. A body that parses
  // to a graph (or is otherwise malformed) fails the compile with author feedback.
  let starterTree: ProofTreeNode | undefined;
  const starter = optionalStarterBody(block, header, playgroundBody);
  if (starter !== null && starter.starterBody.length > 0) {
    const parsed = parseProofTree(starter.starterBody);
    if (parsed.ok) {
      // A node the theory's language refuses is a tree the student is handed
      // already broken — which may be the exercise (gh #44), so the author is
      // warned, not stopped. `flattenProofTree` is what the widget will run
      // over this same tree, so reading through it is what makes the author's
      // warning and the student's squiggle the same judgement.
      const { formulaProblems, ruleProblems } = flattenProofTree(
        parsed.tree,
        scope.goalName,
        starterFormulaReader(theory, scope, "sequent"),
        starterRuleReader(theory, scope),
      );

      for (const problem of formulaProblems) {
        diagnostics.push(
          unreadableStarterFormula(
            starterLine(
              block,
              starter,
              parsed.bodyLineByLabel.get(problem.nodeId),
            ),
            problem.formula,
            problem.error,
          ),
        );
      }

      for (const problem of ruleProblems) {
        diagnostics.push(
          unknownStarterRule(
            starterLine(
              block,
              starter,
              parsed.bodyLineByLabel.get(problem.nodeId),
            ),
            problem.rule,
          ),
        );
      }

      starterTree = parsed.tree;
    } else {
      diagnostics.push(
        diagnosticFrom(
          starterLine(block, starter, parsed.issue.bodyLine),
          parsed.issue.code,
          parsed.issue,
        ),
      );
      return null;
    }
  }

  const publicData: AufbauProofTreePublicData = {
    ...proofDirectiveData(directive),
    ...goal,
    goalFormula: header?.goalFormula ?? "",
    promptHtml: await renderMarkdownSource(directive.promptLines.join("\n"), {
      ...renderOptions,
      lineOffset: block.bodyStartLine - 1,
    }),
    ...(starterTree === undefined ? {} : { starterTree }),
  };

  return buildCompiledExercise({
    ...directive.exercise,
    answerKind: AUFBAU_PROOF_TREE_ANSWER_KIND,
    capabilities: AUFBAU_PROOF_TREE_CAPABILITIES,
    id: directive.id,
    kind: AUFBAU_PROOF_TREE_KIND,
    privateData: {},
    publicData,
    render: AUFBAU_PROOF_TREE_COMPONENT_METADATA,
    schemaVersion: AUFBAU_PROOF_TREE_SCHEMA_VERSION,
  });
}
