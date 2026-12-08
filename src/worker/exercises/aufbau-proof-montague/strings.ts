import { buildProofEditorStrings } from "../../exercise-kit/proof/editor-strings";
import {
  buildProofEngineStrings,
  buildRuleCitationStrings,
} from "../../exercise-kit/proof/engine-strings";
import { placeholders, type Translator } from "../../i18n/translator";
import { buildFormulaParserStrings } from "../../logic/specs/strings";

/**
 * Interface text for the Montague proof widget: the shared proof-engine and
 * editor sets, the formula parser's complaints, and prose for every structural
 * problem the translator can report, which itself carries only a code. As in
 * the Fitch strings, a placeholder is never wrapped in ASCII apostrophes,
 * which ICU would read as an escape; the student's text is quoted
 * typographically.
 */
export function buildAufbauProofMontagueStrings(i18n: Translator) {
  return {
    ...buildProofEngineStrings(i18n),
    ...buildRuleCitationStrings(i18n),
    ...buildProofEditorStrings(i18n),
    ...buildMontagueDiagnosticStrings(i18n),
    ...buildFormulaParserStrings(i18n),
    /** Accessible name of the editor. */
    "Montague proof editor": i18n.t("Montague proof editor"),
    /** Fallback when a compiler diagnostic arrives with no readable message. */
    "Error in the proof.": i18n.t("Error in the proof."),
    /** Label on the goal row, before the sequent the student must derive. */
    Prove: i18n.t("Prove"),
    /** Accessible name of the read-only editor a marked proof is shown in. */
    "Submitted proof": i18n.t("Submitted proof"),
    /** Help: the dialog's heading, and its accessible name. */
    "Using the Montague proof editor": i18n.t(
      "Using the Montague proof editor",
    ),
    /** Help: the first orientation paragraph — Show lines and their boxes. */
    "Begin with a Show line, as in Show: P → Q, and indent the lines that establish it under it. Each is a formula, a colon, then the rule and the lines it cites, as in Q :MP 2 3.":
      i18n.t(
        "Begin with a Show line, as in Show: P → Q, and indent the lines that establish it under it. Each is a formula, a colon, then the rule and the lines it cites, as in Q :MP 2 3.",
      ),
    /** Help: the second orientation paragraph — closing a box. */
    "Close the box with a line at the Show line's indentation that has only a colon, the rule and the lines it cites, as in :CD 4. Once closed, the Show line can be cited like any other.":
      i18n.t(
        "Close the box with a line at the Show line's indentation that has only a colon, the rule and the lines it cites, as in :CD 4. Once closed, the Show line can be cited like any other.",
      ),
  };
}

/** The structural half, whose keys alone `MONTAGUE_DIAGNOSTIC_MESSAGES` may name. */
function buildMontagueDiagnosticStrings(i18n: Translator) {
  return {
    "“{token}” is not a line number.": i18n.t(
      "“{token}” is not a line number.",
      placeholders("token"),
    ),
    "This rule takes the first {lines} lines of its box as assumptions, and they are not all assumptions.":
      i18n.t(
        "This rule takes the first {lines} lines of its box as assumptions, and they are not all assumptions.",
        placeholders("lines"),
      ),
    "This rule needs {lines} lines from its box, and the box has fewer.":
      i18n.t(
        "This rule needs {lines} lines from its box, and the box has fewer.",
        placeholders("lines"),
      ),
    "Lines indented under this one open a box of their own, which only an assumption can head.":
      i18n.t(
        "Lines indented under this one open a box of their own, which only an assumption can head.",
      ),
    "This system writes a box's rule on its Show line, not on a closing line.":
      i18n.t(
        "This system writes a box's rule on its Show line, not on a closing line.",
      ),
    "{rule} closes a box, so it belongs where a box closes, not on an ordinary line.":
      i18n.t(
        "{rule} closes a box, so it belongs where a box closes, not on an ordinary line.",
        placeholders("rule"),
      ),
    "{rule} must instantiate to a name or variable that occurs on no earlier line.":
      i18n.t(
        "{rule} must instantiate to a name or variable that occurs on no earlier line.",
        placeholders("rule"),
      ),
    "{rule} cannot generalize on {variable}: it occurs free on line {line}, which is available from this box's Show line.":
      i18n.t(
        "{rule} cannot generalize on {variable}: it occurs free on line {line}, which is available from this box's Show line.",
        placeholders("rule", "variable", "line"),
      ),
    "{rule} needs {name} to be new, but it occurs on line {line}, which is neither boxed nor cancelled.":
      i18n.t(
        "{rule} needs {name} to be new, but it occurs on line {line}, which is neither boxed nor cancelled.",
        placeholders("rule", "name", "line"),
      ),
    "{rule} lines may stand only at the top of the proof, before any other line.":
      i18n.t(
        "{rule} lines may stand only at the top of the proof, before any other line.",
        placeholders("rule"),
      ),
    "{rule} does not close a box; it justifies ordinary lines only.": i18n.t(
      "{rule} does not close a box; it justifies ordinary lines only.",
      placeholders("rule"),
    ),
    "This system closes a box with a closing line, not a rule on its Show line.":
      i18n.t(
        "This system closes a box with a closing line, not a rule on its Show line.",
      ),
    "This Show line's box ends without a rule to close it. Write the rule at the end of the Show line, after a colon, as in Show P → Q :CD.":
      i18n.t(
        "This Show line's box ends without a rule to close it. Write the rule at the end of the Show line, after a colon, as in Show P → Q :CD.",
      ),
    "The Show line cites more lines than this rule has premises ({premises}).":
      i18n.t(
        "The Show line cites more lines than this rule has premises ({premises}).",
        placeholders("premises"),
      ),
    "Line {token} closes a box and cannot be cited; cite its Show line instead.":
      i18n.t(
        "Line {token} closes a box and cannot be cited; cite its Show line instead.",
        placeholders("token"),
      ),
    "Line {token} is inside a box that has already closed.": i18n.t(
      "Line {token} is inside a box that has already closed.",
      placeholders("token"),
    ),
    "This line's indentation does not match the other lines of its box.":
      i18n.t(
        "This line's indentation does not match the other lines of its box.",
      ),
    "Every line needs a justification: a colon, then the rule and the lines it cites.":
      i18n.t(
        "Every line needs a justification: a colon, then the rule and the lines it cites.",
      ),
    "The justification after the colon must name a rule.": i18n.t(
      "The justification after the colon must name a rule.",
    ),
    "A Show line needs the formula it will show.": i18n.t(
      "A Show line needs the formula it will show.",
    ),
    "Show line {token} can be cited only once its box has closed.": i18n.t(
      "Show line {token} can be cited only once its box has closed.",
      placeholders("token"),
    ),
    "This Show line's box ends without being closed. Close it with a line at this indentation: a colon, the rule, and the lines it cites.":
      i18n.t(
        "This Show line's box ends without being closed. Close it with a line at this indentation: a colon, the rule, and the lines it cites.",
      ),
    "Line {token} is not an earlier line of the proof.": i18n.t(
      "Line {token} is not an earlier line of the proof.",
      placeholders("token"),
    ),
    "There is no open Show line at this indentation for this line to close.":
      i18n.t(
        "There is no open Show line at this indentation for this line to close.",
      ),
    /** A warning: the rule rests on a line the student does not cite (a
     *  side condition, such as Hardegree's old world), and the search found
     *  none in reach. */
    "{rule} also needs a line you do not cite, and none in reach fits yet. Fix any error above this line, or finish the box it is in.":
      i18n.t(
        "{rule} also needs a line you do not cite, and none in reach fits yet. Fix any error above this line, or finish the box it is in.",
        placeholders("rule"),
      ),
  };
}

export type AufbauProofMontagueStrings = ReturnType<
  typeof buildAufbauProofMontagueStrings
>;

export type AufbauProofMontagueStringId = keyof AufbauProofMontagueStrings;

/** The sentences a structural diagnostic may read as. */
export type MontagueDiagnosticStringId = keyof ReturnType<
  typeof buildMontagueDiagnosticStrings
>;
