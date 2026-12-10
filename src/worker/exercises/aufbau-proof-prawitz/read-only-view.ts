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
import { buildAufbauProofPrawitzStrings } from "./strings";
import type { AufbauProofPrawitzPublicData, PrawitzProofNode } from "./types";
import {
  AUFBAU_PROOF_PRAWITZ_COMPONENT_METADATA,
  AUFBAU_PROOF_PRAWITZ_KIND,
  aufbauProofPrawitzName,
  isAufbauProofPrawitzPublicData,
} from "./types";

/**
 * The client component bundle, loaded on review/results pages purely for its
 * side effect of registering the vendored ProofML elements so the read-only
 * tree lays out with inference lines. The bundle also defines
 * `<carnap-aufbau-proof-prawitz>`, but that upgrade is a no-op once the element
 * reads `review` from its payload. Deduped by URL, so many reviews on a page
 * load it once; without it the tree still renders, just as nested text.
 */
const PRAWITZ_ASSET_URL = `/assets/components/${AUFBAU_PROOF_PRAWITZ_COMPONENT_METADATA.assetId}.js`;

const AUFBAU_PROOF_PRAWITZ_SHADOW_STYLES = styleSheet(
  EXERCISE_GROUP_SHADOW_STYLES,
  shadowStyles,
);

/** A review draws the goal row itself; the editor brings its own copy. */
const AUFBAU_PROOF_PRAWITZ_REVIEW_STYLES = styleSheet(
  AUFBAU_PROOF_PRAWITZ_SHADOW_STYLES,
  goalStyles,
);

interface AufbauProofPrawitzElementMeta extends ExerciseElementMeta {
  readonly i18n: Translator;
  /** The author's title, or null for the hidden generic group name. */
  readonly heading: ExerciseHeading;
  readonly title: string | null;
}

/**
 * Render a Prawitz tree to nested ProofML markup in the textbook notation: a
 * labeled assumption leaf is bracketed with its superscript label (`[A]¹`), an
 * unlabeled leaf is a bare standing premise, and a discharging inference shows
 * its rule with the discharged labels superscripted beside it. Assumption
 * leaves stay forest-less — an assumption has no inference line above it —
 * while every derived node keeps a `<proof-forest>` even when empty, which is
 * what makes ProofML draw (and restyle) the line for zero-premise rules. Used
 * for the read-only review; the client editor draws its own.
 */
export function prawitzTreeMarkup(
  node: PrawitzProofNode,
  assumptionRule: string,
): string {
  if (node.rule === assumptionRule) {
    const label = node.label?.trim() ?? "";
    const proposition =
      label.length > 0
        ? `[${escapeHtml(node.formula)}]<sup>${escapeHtml(label)}</sup>`
        : escapeHtml(node.formula);
    return `<proof-tree><proof-proposition>${proposition}</proof-proposition></proof-tree>`;
  }

  const forest = `<proof-forest>${node.premises
    .map((premise) => prawitzTreeMarkup(premise, assumptionRule))
    .join("")}</proof-forest>`;
  const marks = (node.discharge ?? [])
    .map((mark) => mark.trim())
    .filter((mark) => mark.length > 0);
  const markup =
    marks.length > 0 ? `<sup>${escapeHtml(marks.join(","))}</sup>` : "";
  const inference =
    node.rule.length > 0
      ? `<proof-inference>${escapeHtml(node.rule)}${markup}</proof-inference>`
      : "";

  return `<proof-tree>${forest}<proof-proposition>${escapeHtml(node.formula)}</proof-proposition>${inference}</proof-tree>`;
}

/**
 * The Prawitz proof custom element with its Declarative Shadow Root. The SSR
 * markup is inert: a single ProofML node showing the goal, styled with no JS.
 * On the interactive path the client adopts this shadow root and rebuilds the
 * workspace with editing controls, compiling as the student works and
 * mirroring `{ mmb, proofText, tree }` into the form's `answerData`. The
 * preview paths reuse this markup and upgrade it too — no form to mirror into,
 * so the tree is editable but unsubmittable.
 */
export function renderAufbauProofPrawitzElement(
  publicData: AufbauProofPrawitzPublicData,
  meta: AufbauProofPrawitzElementMeta,
  actions = "",
): string {
  const seed = `<proof-tree><proof-proposition>${escapeHtml(publicData.goalFormula)}</proof-proposition></proof-tree>`;

  const description = exerciseGroupDescription(
    promptSlot(publicData.promptHtml),
    proofInstructions(meta.i18n)[
      publicData.playground === true ? "playground" : "proof"
    ],
  );

  return `<carnap-aufbau-proof-prawitz${exerciseRootAttributes(meta)}>
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_PRAWITZ_SHADOW_STYLES}</style>
          <fieldset aria-busy="true" class="exercise-group proof-prawitz"${description.describedBy}>
            ${exerciseLegendHtml(exerciseGroupLabel(aufbauProofPrawitzName(meta.i18n), meta))}
            ${description.html}
            <div class="prawitz-canvas">${seed}</div>
            <slot name="exercise-actions"></slot>
          </fieldset>
        </template>
        <div class="exercise-prompt" slot="prompt">${publicData.promptHtml}</div>
        ${actions}
      </carnap-aufbau-proof-prawitz>`;
}

/**
 * The Prawitz proof element in `review` mode: the submitted tree drawn
 * read-only in textbook notation, under the goal row the editor showed above
 * it. The Declarative Shadow Root attaches at
 * parse time, so it renders inline on the review and results pages; those
 * pages load the component module so the ProofML layout resolves (without it
 * the tree degrades to nested text). The correctness verdict comes from the
 * recorded evaluation, not from re-verifying.
 */
export function renderAufbauProofPrawitzReview(
  review: {
    readonly assumptionRule: string;
    readonly exerciseId: string;
    readonly goal: ProofGoalRow | null;
    readonly tree: PrawitzProofNode;
  },
  i18n: Translator,
): string {
  const hydration = reviewHydrationScript(
    buildAufbauProofPrawitzStrings(i18n),
  );

  return `<carnap-aufbau-proof-prawitz data-exercise-id="${escapeHtml(review.exerciseId)}" data-review>
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_PRAWITZ_REVIEW_STYLES}</style>
          ${proofGoalRowHtml(review.goal)}
          <div class="prawitz-canvas">${prawitzTreeMarkup(review.tree, review.assumptionRule)}</div>
        </template>
        ${hydration}
      </carnap-aufbau-proof-prawitz><script type="module" src="${PRAWITZ_ASSET_URL}"></script>`;
}

export function renderAufbauProofPrawitz(
  node: Extract<ContentNode, { readonly kind: "exercise" }>,
  context: ExerciseRenderContext,
): string {
  if (
    node.exerciseKind !== AUFBAU_PROOF_PRAWITZ_KIND ||
    !isAufbauProofPrawitzPublicData(node.publicData)
  ) {
    return `<div data-component="${escapeHtml(node.render.component)}" data-exercise-id="${escapeHtml(node.exerciseId)}"></div>`;
  }

  return renderAufbauProofPrawitzElement(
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
