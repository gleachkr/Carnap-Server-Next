import {
  renderTextExercise,
  textInput,
} from "../../exercise-kit/text-exercise";
import type {
  ExerciseNode,
  ExerciseRenderContext,
} from "../../exercise-kit/type";
import {
  SHORT_ANSWER_KIND,
  shortAnswerInstructions,
  shortAnswerName,
} from "./types";

export function renderShortAnswer(
  node: ExerciseNode,
  context: ExerciseRenderContext,
): string {
  return renderTextExercise(node, context, {
    field: textInput,
    instruction: shortAnswerInstructions(context.i18n).answer,
    kind: SHORT_ANSWER_KIND,
    name: shortAnswerName(context.i18n),
  });
}
