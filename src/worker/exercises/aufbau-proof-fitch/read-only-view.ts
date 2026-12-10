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
import { buildAufbauProofFitchStrings } from "./strings";
import type { AufbauProofFitchPublicData } from "./types";
import {
  AUFBAU_PROOF_FITCH_COMPONENT_METADATA,
  AUFBAU_PROOF_FITCH_KIND,
  aufbauProofFitchName,
  isAufbauProofFitchPublicData,
} from "./types";

/**
 * The client component bundle, loaded on review/results pages so the read-only
 * `<carnap-aufbau-proof-fitch>` upgrade can mount a *read-only* CodeMirror that draws
 * the subproof scope-lines — the same rendering the interactive editor uses.
 * Deduped by URL, so many reviews on a page load it once; without it the review
 * degrades gracefully to the inert `<pre>` of source text.
 */
const FITCH_ASSET_URL = `/assets/components/${AUFBAU_PROOF_FITCH_COMPONENT_METADATA.assetId}.js`;

const AUFBAU_PROOF_FITCH_SHADOW_STYLES = styleSheet(
  EXERCISE_GROUP_SHADOW_STYLES,
  shadowStyles,
);

/** A review draws the goal row itself; the editor brings its own copy. */
const AUFBAU_PROOF_FITCH_REVIEW_STYLES = styleSheet(
  AUFBAU_PROOF_FITCH_SHADOW_STYLES,
  goalStyles,
);

interface AufbauProofFitchElementMeta extends ExerciseElementMeta {
  readonly i18n: Translator;
  /** The author's title, or null for the hidden generic group name. */
  readonly heading: ExerciseHeading;
  readonly title: string | null;
}

/**
 * The Fitch proof custom element with its Declarative Shadow Root. The SSR markup
 * is inert (the starter Fitch source shown read-only, `aria-busy`) and styled
 * with no JS. On the interactive path the element upgrades in place — mounting a
 * CodeMirror editor with subproof scope-lines, translating to `.auf` and
 * compiling as the student types, and mirroring `{ fitchText, proofText, mmb }`
 * into the form's `answerData`. The preview paths reuse this markup and upgrade
 * it too — no form to mirror into, so the editor works but has nothing to
 * submit.
 */
export function renderAufbauProofFitchElement(
  publicData: AufbauProofFitchPublicData,
  meta: AufbauProofFitchElementMeta,
  actions = "",
): string {
  const description = exerciseGroupDescription(
    promptSlot(publicData.promptHtml),
    proofInstructions(meta.i18n)[
      publicData.playground === true ? "playground" : "proof"
    ],
  );

  return `<carnap-aufbau-proof-fitch${exerciseRootAttributes(meta)}>
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_FITCH_SHADOW_STYLES}</style>
          <fieldset aria-busy="true" class="exercise-group proof"${description.describedBy}>
            ${exerciseLegendHtml(exerciseGroupLabel(aufbauProofFitchName(meta.i18n), meta))}
            ${description.html}
            <pre class="proof-source">${escapeHtml(publicData.starterBody)}</pre>
            <slot name="exercise-actions"></slot>
          </fieldset>
        </template>
        <div class="exercise-prompt" slot="prompt">${publicData.promptHtml}</div>
        ${actions}
      </carnap-aufbau-proof-fitch>`;
}

/**
 * The Fitch proof element in `review` mode: the submitted Fitch source, drawn
 * read-only under the goal row the editor showed above it. The Declarative Shadow Root attaches at parse time, so the inert
 * `<pre>` of source text renders inline on the review and results pages with no
 * JS. The appended module then upgrades the element in place, replacing that
 * `<pre>` with a read-only CodeMirror that draws the subproof scope-lines — the
 * same rendering the interactive editor uses; without JS it stays the `<pre>`.
 * The `data-assumption-rule` seeds the scope walk (which lines open a subproof),
 * and `data-assumption-spellings` lists every name the theory lets a line cite
 * it by, since the theory itself is not on this page; the correctness verdict
 * comes from the recorded evaluation, not re-verifying.
 *
 * The embedded hydration payload is what tells the element to take that
 * read-only path — `data-review` is a marker for styling and tests, not the
 * signal — and carries the widget's text in the viewer's language, since this is
 * the one review that runs client code today.
 */
export function renderAufbauProofFitchReview(
  review: {
    readonly assumptionRule: string;
    /** The assumption rule's canonical name and aliases, whichever it is. */
    readonly assumptionSpellings: readonly string[];
    readonly exerciseId: string;
    readonly fitchText: string;
    readonly goal: ProofGoalRow | null;
  },
  i18n: Translator,
): string {
  const hydration = reviewHydrationScript(buildAufbauProofFitchStrings(i18n));

  return `<carnap-aufbau-proof-fitch data-exercise-id="${escapeHtml(review.exerciseId)}" data-review data-assumption-rule="${escapeHtml(review.assumptionRule)}" data-assumption-spellings="${escapeHtml(review.assumptionSpellings.join(" "))}">
        <template shadowrootmode="open">
          <style>${AUFBAU_PROOF_FITCH_REVIEW_STYLES}</style>
          ${proofGoalRowHtml(review.goal)}
          <pre class="proof-source">${escapeHtml(review.fitchText)}</pre>
        </template>
        ${hydration}
      </carnap-aufbau-proof-fitch><script type="module" src="${FITCH_ASSET_URL}"></script>`;
}

export function renderAufbauProofFitch(
  node: Extract<ContentNode, { readonly kind: "exercise" }>,
  context: ExerciseRenderContext,
): string {
  if (
    node.exerciseKind !== AUFBAU_PROOF_FITCH_KIND ||
    !isAufbauProofFitchPublicData(node.publicData)
  ) {
    return `<div data-component="${escapeHtml(node.render.component)}" data-exercise-id="${escapeHtml(node.exerciseId)}"></div>`;
  }

  return renderAufbauProofFitchElement(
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
