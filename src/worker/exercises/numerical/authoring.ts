import {
  type CompilerDiagnostic,
  diagnostic,
} from "../../application/content/diagnostics";
import { renderMarkdownChildren } from "../../application/content/markdown";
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
import type { TextExercisePublicData } from "../../exercise-kit/text-exercise";
import type { ExerciseCompileContext } from "../../exercise-kit/type";
import { parseNumber } from "./number";
import type { NumericalPrivateData } from "./types";
import {
  NUMERICAL_ANSWER_KIND,
  NUMERICAL_CAPABILITIES,
  NUMERICAL_COMPONENT_METADATA,
  NUMERICAL_KIND,
  NUMERICAL_SCHEMA_VERSION,
} from "./types";

/** What `::::numerical{…}` accepts beyond the shared exercise set. */
const NUMERICAL_ATTRIBUTES = [
  ...COMMON_EXERCISE_ATTRIBUTES,
  "answer",
  "tolerance",
] as const;

function checkNumbers(
  block: DirectiveBlock,
  answer: string | null,
  tolerance: string | undefined,
  diagnostics: CompilerDiagnostic[],
): void {
  if (answer !== null && parseNumber(answer) === null) {
    diagnostics.push(
      diagnostic(
        block.line,
        "invalid_answer_key",
        "The answer must be a number, such as 3, 0.5 or 2/3.",
      ),
    );
  }

  if (tolerance === undefined) {
    return;
  }

  const size = parseNumber(tolerance);

  if (size === null || size.numerator < 0n) {
    diagnostics.push(
      diagnostic(
        block.line,
        "invalid_tolerance",
        "The tolerance must be a number that is not negative, such as 0.01.",
      ),
    );
  }
}

export async function compileNumerical(
  block: DirectiveBlock,
  context: ExerciseCompileContext,
): Promise<CompiledExercise | null> {
  const { diagnostics, renderOptions } = context;
  validateAttributes(block, NUMERICAL_ATTRIBUTES, diagnostics);

  const id = requireAttribute(block, "id", diagnostics);
  const points = parsePoints(block.attrs.points, block.line, diagnostics);
  const title = block.attrs.title?.trim();
  const answer = requireAttribute(block, "answer", diagnostics);
  const tolerance = block.attrs.tolerance;
  checkNumbers(block, answer, tolerance, diagnostics);
  const exam = parseExamAttribute(block.attrs.exam, block.line, diagnostics);
  const feedback = parseFeedbackAttribute(block, diagnostics);

  if (id === null || answer === null) {
    return null;
  }

  validateExerciseId(block, id, diagnostics);

  const publicData: TextExercisePublicData = {
    promptHtml: await renderMarkdownChildren(block.children, renderOptions),
  };
  const privateData: NumericalPrivateData = {
    answer,
    ...(tolerance === undefined ? {} : { tolerance }),
  };

  return buildCompiledExercise({
    answerKind: NUMERICAL_ANSWER_KIND,
    capabilities: NUMERICAL_CAPABILITIES,
    exam,
    feedback,
    id,
    kind: NUMERICAL_KIND,
    nominalPoints: points,
    privateData,
    publicData,
    render: NUMERICAL_COMPONENT_METADATA,
    schemaVersion: NUMERICAL_SCHEMA_VERSION,
    title,
  });
}
