import {
  escapeHtml,
  exerciseRootAttributes,
} from "../application/content/render-support";
import type { JsonValue } from "../domain/json";
import { previewExerciseActionsHtml } from "./actions";
import { isObject, recordedText } from "./assessment";
import {
  exerciseGroupDescription,
  exerciseGroupLabel,
  exerciseLegendHtml,
} from "./group";
import type { ExerciseNode, ExerciseRenderContext } from "./type";

/**
 * The exercises answered in an ordinary form field: free response, short
 * answer, numerical. They have no element and no client bundle. The server
 * renders the field, and the runtime reads it as it would an element's
 * answer. (Not a no-JS path: answers are posted as JSON by the runtime alone,
 * `submitAnswer` in `routes/assignments.ts`.)
 */

/** All a text exercise's public data holds: what the author asked. */
export interface TextExercisePublicData {
  readonly promptHtml: string;
}

function isTextExercisePublicData(
  value: JsonValue,
): value is JsonValue & TextExercisePublicData {
  return isObject(value) && typeof value.promptHtml === "string";
}

interface TextExercise {
  /**
   * The answer's control, given the attributes every one of them carries and
   * the text to start it with, which is not yet escaped.
   */
  readonly field: (attributes: string, text: string) => string;
  /** What the student does, for the group's description. */
  readonly instruction: string;
  readonly kind: string;
  /** The group's name when the author gave it no title. */
  readonly name: string;
}

export function renderTextExercise(
  node: ExerciseNode,
  context: ExerciseRenderContext,
  type: TextExercise,
): string {
  if (
    node.exerciseKind !== type.kind ||
    !isTextExercisePublicData(node.publicData)
  ) {
    return `<div data-component="${escapeHtml(node.render.component)}" data-exercise-id="${escapeHtml(node.exerciseId)}"></div>`;
  }

  const rootAttributes = exerciseRootAttributes({
    component: node.render.component,
    componentVersion: node.render.componentVersion,
    contentRevisionId: context.contentRevisionId,
    exerciseId: node.exerciseId,
    exerciseKind: node.exerciseKind,
  });
  // Spelled as a local named `i18n` because Lingui's extractor matches the
  // receiver's *name*; `context.i18n.t("Answer")` would render fine in English
  // and never reach a catalog.
  const i18n = context.i18n;
  const legend = exerciseLegendHtml(exerciseGroupLabel(type.name, context));
  // Unique per document, and safe as an id: `EXERCISE_ID_PATTERN` admits
  // anything HTML admits as an id, which is what `for` matches against —
  // exactly, with no escaping — and refuses the whitespace that would keep the
  // two from ever pairing. Associated by `for`/`id` rather than by nesting, so
  // the label and the control are siblings the layout can place independently
  // — and so the field's accessible name never depends on what else the label
  // wraps.
  const fieldId = `${node.exerciseId}-answer`;
  // The group's description: the prompt, or the instruction when there is
  // none. In the light DOM the id is the page's, so it is the exercise's own.
  const promptHtml = node.publicData.promptHtml;
  const description = exerciseGroupDescription(
    promptHtml.trim() === ""
      ? null
      : `<div class="exercise-prompt">${promptHtml}</div>`,
    type.instruction,
    `${node.exerciseId}-description`,
  );
  // With an action bar this is a student's form, and the field is the answer
  // the runtime reads (`name="text"`, the one native field it knows). Without
  // one it is a preview or a saved revision, and the field is inert: there is
  // no attempt behind it to record an answer against. Either way the closing
  // row sits unslotted — a text exercise has no shadow card to project into.
  // The field holds the viewer's recorded answer, if any: with no element to
  // hydrate, this is the only way a reload gets their text back.
  const live = context.actions === undefined ? "disabled" : 'name="text"';
  const field = type.field(
    `${live} id="${escapeHtml(fieldId)}"`,
    recordedText(context.priorAnswer),
  );

  return `<section${rootAttributes}>
        <fieldset class="exercise-group"${description.describedBy}>
          ${legend}
          ${description.html}
          <label for="${escapeHtml(fieldId)}">${escapeHtml(i18n.t("Answer"))}</label>
          ${field}
        </fieldset>
        ${context.actions ?? previewExerciseActionsHtml(i18n, false)}
      </section>`;
}

/** A one-line answer field. `attributes` as {@link TextExercise.field} has them. */
export function textInput(attributes: string, text: string): string {
  const value = text === "" ? "" : ` value="${escapeHtml(text)}"`;

  return `<input ${attributes}${value}>`;
}
