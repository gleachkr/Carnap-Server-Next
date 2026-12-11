import { escapeHtml } from "../../application/content/render-support";
import {
  renderTextExercise,
  textInput,
} from "../../exercise-kit/text-exercise";
import type {
  ExerciseNode,
  ExerciseRenderContext,
} from "../../exercise-kit/type";
import { NUMBER_MAX_LENGTH, numberPattern } from "./number";
import {
  NUMERICAL_KIND,
  numericalInstructions,
  numericalName,
} from "./types";

export function renderNumerical(
  node: ExerciseNode,
  context: ExerciseRenderContext,
): string {
  const instruction = numericalInstructions(context.i18n).answer;
  // The browser holds back an answer that is not a number, and says the title
  // when it does: a typing slip is not a wrong answer, so it should not go in
  // as one.
  const numeric = `autocomplete="off" maxlength="${NUMBER_MAX_LENGTH}" pattern="${escapeHtml(numberPattern(context.i18n.locale))}" required title="${escapeHtml(instruction)}"`;

  return renderTextExercise(node, context, {
    field: (attributes, text) => textInput(`${attributes} ${numeric}`, text),
    instruction,
    kind: NUMERICAL_KIND,
    name: numericalName(context.i18n),
  });
}
