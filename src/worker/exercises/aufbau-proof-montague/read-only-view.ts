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
import { reviewHydrationScript } from "../../exercise-kit/hydration";
import goalStyles from "../../exercise-kit/proof/goal.css" with {
  type: "text",
};
import {
  type ProofGoalRow,
  proofGoalRowHtml,
} from "../../exercise-kit/proof/goal-row";
import { proofInstructions } from "../../exercise-kit/proof/instructions";
import { styleSheet } from "../../exercise-kit/style-sheet";
import type { ExerciseRenderContext } from "../../exercise-kit/type";
import type { Translator } from "../../i18n/translator";
import shadowStyles from "./shadow.css" with { type: "text" };
import { buildAufbauProofMontagueStrings } from "./strings";
import type { AufbauProofMontaguePublicData } from "./types";
import {
  AUFBAU_PROOF_MONTAGUE_COMPONENT_METADATA,
  AUFBAU_PROOF_MONTAGUE_KIND,
  aufbauProofMontagueName,
  isAufbauProofMontaguePublicData,
} from "./types";

/**
 * The client bundle, loaded on review pages so the read-only element can draw
 * the Show boxes as the editor does; without it the review stays the inert
 * `<pre>`. Deduped by URL, so many reviews on a page load it once.
 */
const MONTAGUE_ASSET_URL = `/assets/components/${AUFBAU_PROOF_MONTAGUE_COMPONENT_METADATA.assetId}.js`;

const AUFBAU_PROOF_MONTAGUE_SHADOW_STYLES = styleSheet(
  EXERCISE_GROUP_SHADOW_STYLES,
  shadowStyles,
);

/** A review draws the goal row itself; the editor brings its own copy. */
const AUFBAU_PROOF_MONTAGUE_REVIEW_STYLES = styleSheet(
  AUFBAU_PROOF_MONTAGUE_SHADOW_STYLES,
  goalStyles,
);

interface AufbauProofMontagueElementMeta extends ExerciseElementMeta {
  readonly heading: ExerciseHeading;
  readonly i18n: Translator;
  readonly title: string | null;
}

/**
 * The Montague proof element with its Declarative Shadow Root: inert (the
 * starter shown as text, `aria-busy`) until the client element upgrades it
 * into the editor, as the Fitch element does.
 */
export function renderAufbauProofMontagueElement(
  publicData: AufbauProofMontaguePublicData,
  meta: AufbauProofMontagueElementMeta,
  actions = "",
): string {
  const description = exerciseGroupDescription(
    promptSlot(publicData.promptHtml),
    proofInstructions(meta.i18n)[
      publicData.playground === true ? "playground" : "proof"
    ],
  );

  return `<carnap-aufbau-proof-montague${exerciseRootAttributes(meta)}>
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_MONTAGUE_SHADOW_STYLES}</style>
          <fieldset aria-busy="true" class="exercise-group proof"${description.describedBy}>
            ${exerciseLegendHtml(exerciseGroupLabel(aufbauProofMontagueName(meta.i18n), meta))}
            ${description.html}
            <pre class="proof-source">${escapeHtml(publicData.starterBody)}</pre>
            <slot name="exercise-actions"></slot>
          </fieldset>
        </template>
        <div class="exercise-prompt" slot="prompt">${publicData.promptHtml}</div>
        ${actions}
      </carnap-aufbau-proof-montague>`;
}

/**
 * The element in `review` mode: the submitted text under the goal row, inert
 * until the module upgrades it to a read-only editor drawing the boxes. The
 * boxes need one fact from the theory, whether it has case boxes, so that is
 * all of it on the page; the verdict is the recorded evaluation's. `complete`
 * — the automatic check accepted it, and the reader may be told — draws the
 * boxes the end of the text closed as closed, as the editor does beside its ✓.
 */
export function renderAufbauProofMontagueReview(
  review: {
    readonly caseBoxes: boolean;
    readonly complete: boolean;
    readonly exerciseId: string;
    readonly goal: ProofGoalRow | null;
    readonly montagueText: string;
  },
  i18n: Translator,
): string {
  const hydration = reviewHydrationScript(
    buildAufbauProofMontagueStrings(i18n),
  );

  return `<carnap-aufbau-proof-montague data-exercise-id="${escapeHtml(review.exerciseId)}" data-review${review.complete ? " data-complete" : ""}${review.caseBoxes ? " data-case-boxes" : ""}>
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_MONTAGUE_REVIEW_STYLES}</style>
          ${proofGoalRowHtml(review.goal)}
          <pre class="proof-source">${escapeHtml(review.montagueText)}</pre>
        </template>
        ${hydration}
      </carnap-aufbau-proof-montague><script type="module" src="${MONTAGUE_ASSET_URL}"></script>`;
}

export function renderAufbauProofMontague(
  node: Extract<ContentNode, { readonly kind: "exercise" }>,
  context: ExerciseRenderContext,
): string {
  if (
    node.exerciseKind !== AUFBAU_PROOF_MONTAGUE_KIND ||
    !isAufbauProofMontaguePublicData(node.publicData)
  ) {
    return `<div data-component="${escapeHtml(node.render.component)}" data-exercise-id="${escapeHtml(node.exerciseId)}"></div>`;
  }

  return renderAufbauProofMontagueElement(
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
