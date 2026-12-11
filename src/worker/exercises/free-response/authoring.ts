import {
  type CompilerDiagnostic,
  diagnostic,
} from "../../application/content/diagnostics";
import {
  renderInlineMarkdown,
  renderMarkdownChildren,
} from "../../application/content/markdown";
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
import type { FreeResponsePrivateData } from "./types";
import {
  FREE_RESPONSE_ANSWER_KIND,
  FREE_RESPONSE_CAPABILITIES,
  FREE_RESPONSE_COMPONENT_METADATA,
  FREE_RESPONSE_KIND,
  FREE_RESPONSE_SCHEMA_VERSION,
  GIVE_CREDIT_ON_SUBMISSION,
} from "./types";

/** What `::::free-response{…}` accepts beyond the shared exercise set. */
const FREE_RESPONSE_ATTRIBUTES = [
  ...COMMON_EXERCISE_ATTRIBUTES,
  "give-credit",
  "rubric",
] as const;

/** Whether the author asked for `give-credit="onSubmission"`. */
function parseGiveCredit(
  block: DirectiveBlock,
  diagnostics: CompilerDiagnostic[],
): boolean {
  const value = block.attrs["give-credit"];

  if (value === undefined) {
    return false;
  }

  if (value !== GIVE_CREDIT_ON_SUBMISSION) {
    diagnostics.push(
      diagnostic(
        block.line,
        "invalid_give_credit",
        "The give-credit attribute must be onSubmission.",
      ),
    );
  }

  return true;
}

export async function compileFreeResponse(
  block: DirectiveBlock,
  context: ExerciseCompileContext,
): Promise<CompiledExercise | null> {
  const { diagnostics, renderOptions } = context;
  validateAttributes(block, FREE_RESPONSE_ATTRIBUTES, diagnostics);

  const id = requireAttribute(block, "id", diagnostics);
  const points = parsePoints(block.attrs.points, block.line, diagnostics);
  const title = block.attrs.title?.trim();
  const rubric = block.attrs.rubric?.trim();
  const giveCredit = parseGiveCredit(block, diagnostics);
  const exam = parseExamAttribute(block.attrs.exam, block.line, diagnostics);
  const feedback = parseFeedbackAttribute(block, diagnostics);

  if (id === null) {
    return null;
  }

  validateExerciseId(block, id, diagnostics);

  const publicData: TextExercisePublicData = {
    promptHtml: await renderMarkdownChildren(block.children, renderOptions),
  };
  const privateData: FreeResponsePrivateData = {
    ...(giveCredit ? { giveCredit: GIVE_CREDIT_ON_SUBMISSION } : {}),
    ...(rubric === undefined || rubric.length === 0
      ? {}
      : {
          // The rubric is an attribute, so anything wrong with it — a formula
          // that will not parse, say — is wrong on the directive's own line.
          rubricHtml: await renderInlineMarkdown(rubric, {
            ...renderOptions,
            lineOffset: block.line - 1,
          }),
        }),
  };

  return buildCompiledExercise({
    answerKind: FREE_RESPONSE_ANSWER_KIND,
    capabilities: {
      ...FREE_RESPONSE_CAPABILITIES,
      supportsAutomaticEvaluation: giveCredit,
    },
    exam,
    feedback,
    id,
    kind: FREE_RESPONSE_KIND,
    nominalPoints: points,
    privateData,
    publicData,
    render: FREE_RESPONSE_COMPONENT_METADATA,
    schemaVersion: FREE_RESPONSE_SCHEMA_VERSION,
    title,
  });
}
