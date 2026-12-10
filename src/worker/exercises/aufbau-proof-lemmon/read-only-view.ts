import {
  type ExerciseElementMeta,
  escapeHtml,
  exerciseRootAttributes,
} from "../../application/content/render-support";
import type { ContentNode } from "../../domain/content";
import { previewExerciseActionsHtml } from "../../exercise-kit/actions";
import {
  EXERCISE_GROUP_SHADOW_STYLES,
  type ExerciseHeading,
  exerciseGroupDescription,
  exerciseGroupLabel,
  exerciseLegendHtml,
  promptSlot,
} from "../../exercise-kit/group";
import type { ProofRuleReader } from "../../exercise-kit/proof/formulas";
import goalStyles from "../../exercise-kit/proof/goal.css" with {
  type: "text",
};
import {
  type ProofGoalRow,
  proofGoalRowHtml,
} from "../../exercise-kit/proof/goal-row";
import {
  indentedLines,
  type LineFormulaSpan,
} from "../../exercise-kit/proof/indented-lines";
import { proofInstructions } from "../../exercise-kit/proof/instructions";
import { styleSheet } from "../../exercise-kit/style-sheet";
import type { ExerciseRenderContext } from "../../exercise-kit/type";
import type { Translator } from "../../i18n/translator";
import { readLemmonLine } from "./lines";
import shadowStyles from "./shadow.css" with { type: "text" };
import type { AufbauProofLemmonPublicData } from "./types";
import {
  AUFBAU_PROOF_LEMMON_KIND,
  aufbauProofLemmonName,
  isAufbauProofLemmonPublicData,
} from "./types";

const AUFBAU_PROOF_LEMMON_SHADOW_STYLES = styleSheet(
  EXERCISE_GROUP_SHADOW_STYLES,
  shadowStyles,
);

/** A review is drawn whole on the server, goal row and all. */
const AUFBAU_PROOF_LEMMON_REVIEW_STYLES = styleSheet(
  AUFBAU_PROOF_LEMMON_SHADOW_STYLES,
  goalStyles,
);

interface AufbauProofLemmonElementMeta extends ExerciseElementMeta {
  readonly heading: ExerciseHeading;
  readonly i18n: Translator;
  readonly title: string | null;
}

/**
 * The Lemmon proof element with its Declarative Shadow Root: inert (the
 * starter shown as text, `aria-busy`) until the client element upgrades it
 * into the editor, as the Fitch element does.
 */
export function renderAufbauProofLemmonElement(
  publicData: AufbauProofLemmonPublicData,
  meta: AufbauProofLemmonElementMeta,
  actions = "",
): string {
  const description = exerciseGroupDescription(
    promptSlot(publicData.promptHtml),
    proofInstructions(meta.i18n)[
      publicData.playground === true ? "playground" : "proof"
    ],
  );

  return `<carnap-aufbau-proof-lemmon${exerciseRootAttributes(meta)}>
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_LEMMON_SHADOW_STYLES}</style>
          <fieldset aria-busy="true" class="exercise-group proof"${description.describedBy}>
            ${exerciseLegendHtml(exerciseGroupLabel(aufbauProofLemmonName(meta.i18n), meta))}
            ${description.html}
            <pre class="proof-source">${escapeHtml(publicData.starterBody)}</pre>
            <slot name="exercise-actions"></slot>
          </fieldset>
        </template>
        <div class="exercise-prompt" slot="prompt">${publicData.promptHtml}</div>
        ${actions}
      </carnap-aufbau-proof-lemmon>`;
}

/**
 * The element in `review` mode: the submitted proof under the goal row, set
 * out as the book does, with a column each for what a line depends on, its
 * number, its formula and its justification. The server draws all of it, so
 * no script is loaded. The verdict is the recorded evaluation's.
 */
export function renderAufbauProofLemmonReview(
  review: {
    readonly exerciseId: string;
    readonly goal: ProofGoalRow | null;
    readonly lemmonText: string;
    /** The theory's rule names, which say where a formula with no colon after
     *  it ends. */
    readonly readRule: ProofRuleReader;
  },
  i18n: Translator,
): string {
  const rows = indentedLines(review.lemmonText.split("\n"))
    .lines.map(({ raw }, index) => {
      const { dependencies, formula, justification } = readLemmonLine(
        raw,
        review.readRule,
      );
      const text = (span: LineFormulaSpan | null | undefined): string =>
        span === null || span === undefined
          ? ""
          : escapeHtml(raw.slice(span.from, span.to));

      return `<tr><td class="dependencies">${dependencies.join(", ")}</td><td class="number">(${index + 1})</td><td class="formula">${text(formula)}</td><td class="justification">${text(justification?.span)}</td></tr>`;
    })
    .join("");
  const heading = (text: string): string =>
    `<th scope="col"><span class="visually-hidden">${escapeHtml(text)}</span></th>`;

  return `<carnap-aufbau-proof-lemmon data-exercise-id="${escapeHtml(review.exerciseId)}" data-review>
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_LEMMON_REVIEW_STYLES}</style>
          ${proofGoalRowHtml(review.goal)}
          <div class="proof-source"><table aria-label="${escapeHtml(i18n.t("Submitted proof"))}" class="proof-lines"><thead><tr>${heading(i18n.t("Depends on"))}${heading(i18n.t("Line"))}${heading(i18n.t("Formula"))}${heading(i18n.t("Justification"))}</tr></thead><tbody>${rows}</tbody></table></div>
        </template>
      </carnap-aufbau-proof-lemmon>`;
}

export function renderAufbauProofLemmon(
  node: Extract<ContentNode, { readonly kind: "exercise" }>,
  context: ExerciseRenderContext,
): string {
  if (
    node.exerciseKind !== AUFBAU_PROOF_LEMMON_KIND ||
    !isAufbauProofLemmonPublicData(node.publicData)
  ) {
    return `<div data-component="${escapeHtml(node.render.component)}" data-exercise-id="${escapeHtml(node.exerciseId)}"></div>`;
  }

  return renderAufbauProofLemmonElement(
    node.publicData,
    {
      component: node.render.component,
      componentVersion: node.render.componentVersion,
      contentRevisionId: context.contentRevisionId,
      exerciseId: node.exerciseId,
      exerciseKind: node.exerciseKind,
      heading: context.heading,
      i18n: context.i18n,
      title: context.title ?? null,
    },
    context.actions ?? previewExerciseActionsHtml(context.i18n, true),
  );
}
