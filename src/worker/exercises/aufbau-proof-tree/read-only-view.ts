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
import { buildAufbauProofTreeStrings } from "./strings";
import type { AufbauProofTreePublicData, ProofTreeNode } from "./types";
import {
  AUFBAU_PROOF_TREE_COMPONENT_METADATA,
  AUFBAU_PROOF_TREE_KIND,
  aufbauProofTreeName,
  isAufbauProofTreePublicData,
} from "./types";

/**
 * The client component bundle, loaded on review/results pages purely for its
 * side effect of registering the vendored ProofML elements so the read-only
 * tree lays out with fitch bars. The bundle also defines `<carnap-aufbau-proof-tree>`,
 * but that upgrade is a no-op once the element reads `review` from its payload.
 * Deduped by URL, so many reviews on a page load it once; without it the tree
 * still renders, just as nested text.
 */
const TREE_ASSET_URL = `/assets/components/${AUFBAU_PROOF_TREE_COMPONENT_METADATA.assetId}.js`;

const AUFBAU_PROOF_TREE_SHADOW_STYLES = styleSheet(
  EXERCISE_GROUP_SHADOW_STYLES,
  shadowStyles,
);

/** A review draws the goal row itself; the editor brings its own copy. */
const AUFBAU_PROOF_TREE_REVIEW_STYLES = styleSheet(
  AUFBAU_PROOF_TREE_SHADOW_STYLES,
  goalStyles,
);

interface AufbauProofTreeElementMeta extends ExerciseElementMeta {
  readonly i18n: Translator;
  /** The author's title, or null for the hidden generic group name. */
  readonly heading: ExerciseHeading;
  readonly title: string | null;
}

/**
 * Render a proof tree to the nested ProofML markup that lays out as a
 * fitch-style derivation. A derived node wraps its premises in a `<proof-forest>`
 * and labels itself with `<proof-inference>`; a `hyp` leaf shows the referenced
 * hypothesis index. Used for the read-only review and the inert SSR seed.
 */
export function proofTreeMarkup(node: ProofTreeNode): string {
  if (node.hyp !== undefined) {
    return `<proof-tree><proof-proposition>${escapeHtml(node.formula)}</proof-proposition><proof-inference>#${node.hyp}</proof-inference></proof-tree>`;
  }

  const forest =
    node.premises.length > 0
      ? `<proof-forest>${node.premises.map(proofTreeMarkup).join("")}</proof-forest>`
      : "";
  const inference =
    node.rule.length > 0
      ? `<proof-inference>${escapeHtml(node.rule)}</proof-inference>`
      : "";

  return `<proof-tree>${forest}<proof-proposition>${escapeHtml(node.formula)}</proof-proposition>${inference}</proof-tree>`;
}

/**
 * The tree proof custom element with its Declarative Shadow Root. The SSR markup
 * is inert: a single ProofML node showing the goal, styled with no JS. On the
 * interactive path the client adopts this shadow root and rebuilds the tree with
 * editing controls, compiling as the student works and mirroring `{ mmb,
 * proofText, tree }` into the form's `answerData`. The preview paths reuse this
 * markup and upgrade it too — no form to mirror into, so the tree is editable
 * but unsubmittable.
 */
export function renderAufbauProofTreeElement(
  publicData: AufbauProofTreePublicData,
  meta: AufbauProofTreeElementMeta,
  actions = "",
): string {
  const seed =
    publicData.starterTree === undefined
      ? `<proof-tree><proof-proposition>${escapeHtml(publicData.goalFormula)}</proof-proposition></proof-tree>`
      : proofTreeMarkup(publicData.starterTree);

  const description = exerciseGroupDescription(
    promptSlot(publicData.promptHtml),
    proofInstructions(meta.i18n)[
      publicData.playground === true ? "playground" : "proof"
    ],
  );

  return `<carnap-aufbau-proof-tree${exerciseRootAttributes(meta)}>
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_TREE_SHADOW_STYLES}</style>
          <fieldset aria-busy="true" class="exercise-group proof-tree"${description.describedBy}>
            ${exerciseLegendHtml(exerciseGroupLabel(aufbauProofTreeName(meta.i18n), meta))}
            ${description.html}
            <div class="proof-tree-canvas">${seed}</div>
            <slot name="exercise-actions"></slot>
          </fieldset>
        </template>
        <div class="exercise-prompt" slot="prompt">${publicData.promptHtml}</div>
        ${actions}
      </carnap-aufbau-proof-tree>`;
}

/**
 * The tree proof element in `review` mode: the submitted tree drawn read-only,
 * under the goal row only where the editor has one: in a playground, which
 * has no fixed root to say what is being proved. Elsewhere the goal is the
 * root, in view on the page as it was in the editor. The Declarative Shadow
 * Root attaches at parse time, so it renders inline on the review and results
 * pages; those pages load the vendored ProofML module so the fitch layout
 * resolves (without it the tree degrades to nested text). The correctness
 * verdict comes from the recorded evaluation, not from re-verifying.
 *
 * That module also defines `<carnap-aufbau-proof-tree>`, so the element does upgrade
 * here; the embedded hydration payload is what tells it this is `review` mode
 * and leaves the drawn tree alone. The `data-review` attribute is a marker for
 * styling and tests, not the signal.
 */
export function renderAufbauProofTreeReview(
  review: {
    readonly exerciseId: string;
    readonly goal: ProofGoalRow | null;
    readonly tree: ProofTreeNode;
  },
  i18n: Translator,
): string {
  const hydration = reviewHydrationScript(buildAufbauProofTreeStrings(i18n));

  return `<carnap-aufbau-proof-tree data-exercise-id="${escapeHtml(review.exerciseId)}" data-review>
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_TREE_REVIEW_STYLES}</style>
          ${proofGoalRowHtml(review.goal)}
          <div class="proof-tree-canvas">${proofTreeMarkup(review.tree)}</div>
        </template>
        ${hydration}
      </carnap-aufbau-proof-tree><script type="module" src="${TREE_ASSET_URL}"></script>`;
}

export function renderAufbauProofTree(
  node: Extract<ContentNode, { readonly kind: "exercise" }>,
  context: ExerciseRenderContext,
): string {
  if (
    node.exerciseKind !== AUFBAU_PROOF_TREE_KIND ||
    !isAufbauProofTreePublicData(node.publicData)
  ) {
    return `<div data-component="${escapeHtml(node.render.component)}" data-exercise-id="${escapeHtml(node.exerciseId)}"></div>`;
  }

  return renderAufbauProofTreeElement(
    node.publicData,
    {
      component: node.render.component,
      componentVersion: node.render.componentVersion,
      contentRevisionId: context.contentRevisionId,
      exerciseId: node.exerciseId,
      exerciseKind: node.exerciseKind,
      i18n: context.i18n,
      heading: context.heading,
      title: context.title ?? null,
    },
    // A preview has no attempt to submit to, but it gets the same closing row a
    // student's copy has, with the button disabled: the shape the author is
    // writing towards, and the row this widget's own controls land in.
    context.actions ?? previewExerciseActionsHtml(context.i18n, true),
  );
}
