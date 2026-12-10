import type { Translator } from "../../i18n/translator";
import { buildFormulaParserStrings } from "../../logic/specs/strings";
import { buildProofEditorStrings } from "./editor-strings";
import {
  buildProofEngineStrings,
  buildRuleCitationStrings,
} from "./engine-strings";

/**
 * The text every line-by-line proof widget has to be able to say (the Fitch
 * and Montague editors, the client's `components/line-proof-element.ts`): the
 * proof engine's set, the CodeMirror editors' help and problem keys, the
 * theory's complaints about a rule name or a formula, and the few words here.
 * Each widget's `strings.ts` adds its own help and its structural problems.
 * Ids are the English text.
 */
export function buildLineProofStrings(i18n: Translator) {
  return {
    ...buildProofEngineStrings(i18n),
    ...buildRuleCitationStrings(i18n),
    ...buildProofEditorStrings(i18n),
    // A line's formula is read in the theory's language before it reaches the
    // compiler, so the parser's complaints are the widget's to say.
    ...buildFormulaParserStrings(i18n),
    /** Fallback when a compiler diagnostic arrives with no readable message. */
    "Error in the proof.": i18n.t("Error in the proof."),
    /** Label on the goal row, before the sequent the student must derive. */
    Prove: i18n.t("Prove"),
    /**
     * Accessible name of the read-only editor a marked proof is shown in. A
     * CodeMirror view has role `textbox` and no name of its own, so without
     * this a reviewer meets an unlabelled text box.
     */
    "Submitted proof": i18n.t("Submitted proof"),
  };
}

/** What every line-by-line proof widget can say. */
export type LineProofStringId = keyof ReturnType<
  typeof buildLineProofStrings
>;
