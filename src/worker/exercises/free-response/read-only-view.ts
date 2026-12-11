import { escapeHtml } from "../../application/content/render-support";
import { renderTextExercise } from "../../exercise-kit/text-exercise";
import type {
  ExerciseNode,
  ExerciseRenderContext,
} from "../../exercise-kit/type";
import {
  FREE_RESPONSE_KIND,
  freeResponseInstructions,
  freeResponseName,
} from "./types";

/**
 * A textarea's content, escaped. The HTML parser drops one newline directly
 * after `<textarea>`, so an answer that opens with a blank line gets a spare
 * one to lose rather than losing its own.
 */
function textareaBody(text: string): string {
  return escapeHtml(text.startsWith("\n") ? `\n${text}` : text);
}

export function renderFreeResponse(
  node: ExerciseNode,
  context: ExerciseRenderContext,
): string {
  return renderTextExercise(node, context, {
    field: (attributes, text) =>
      `<textarea ${attributes} rows="8">${textareaBody(text)}</textarea>`,
    instruction: freeResponseInstructions(context.i18n).answer,
    kind: FREE_RESPONSE_KIND,
    name: freeResponseName(context.i18n),
  });
}
