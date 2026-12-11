import { buildLineProofStrings } from "../../exercise-kit/proof/line-strings";
import { placeholders, type Translator } from "../../i18n/translator";

/**
 * Interface text for the Lemmon proof widget: what every line-by-line editor
 * says, and prose for every structural problem the translator can report,
 * which itself carries only a code. As in the Fitch strings, a placeholder is
 * never wrapped in ASCII apostrophes, which ICU would read as an escape.
 */
export function buildAufbauProofLemmonStrings(i18n: Translator) {
  return {
    ...buildLineProofStrings(i18n),
    ...buildLemmonDiagnosticStrings(i18n),
    /** Accessible name of the editor. */
    "Lemmon proof editor": i18n.t("Lemmon proof editor"),
    /** Help: the dialog's heading, and its accessible name. */
    "Using the Lemmon proof editor": i18n.t("Using the Lemmon proof editor"),
    /** Help: the first orientation paragraph — what a line looks like. */
    "Write one step per line: the numbers of the assumptions it depends on, the formula, a colon, then the lines it cites and the rule, as in 1,2 Q :1,2 →E.":
      i18n.t(
        "Write one step per line: the numbers of the assumptions it depends on, the formula, a colon, then the lines it cites and the rule, as in 1,2 Q :1,2 →E.",
      ),
    /** Help: the second orientation paragraph — keeping the column. */
    "An assumption depends on itself. Any other line depends on whatever the lines it cites depend on. To discharge an assumption, cite it in square brackets or just before the line proved from it, and leave it out of the numbers at the start.":
      i18n.t(
        "An assumption depends on itself. Any other line depends on whatever the lines it cites depend on. To discharge an assumption, cite it in square brackets or just before the line proved from it, and leave it out of the numbers at the start.",
      ),
  };
}

/** The structural half, whose keys alone `LEMMON_DIAGNOSTIC_MESSAGES` may name. */
function buildLemmonDiagnosticStrings(i18n: Translator) {
  return {
    "An assumption depends only on itself: write {number} at the start of this line, and nothing else.":
      i18n.t(
        "An assumption depends only on itself: write {number} at the start of this line, and nothing else.",
        placeholders("number"),
      ),
    "“{token}” is not a line number.": i18n.t(
      "“{token}” is not a line number.",
      placeholders("token"),
    ),
    "This line still lists {token}, which its rule discharges.": i18n.t(
      "This line still lists {token}, which its rule discharges.",
      placeholders("token"),
    ),
    "This line lists {token}, but nothing it cites depends on it.": i18n.t(
      "This line lists {token}, but nothing it cites depends on it.",
      placeholders("token"),
    ),
    "This line should list {token} too, since something it cites depends on it.":
      i18n.t(
        "This line should list {token} too, since something it cites depends on it.",
        placeholders("token"),
      ),
    "This line lists {token}, which is not an earlier assumption.": i18n.t(
      "This line lists {token}, which is not an earlier assumption.",
      placeholders("token"),
    ),
    "This is too complicated to check as one step. Take it in smaller ones.":
      i18n.t(
        "This is too complicated to check as one step. Take it in smaller ones.",
      ),
    "{rule} flags {name}, but {name} is not free in this line.": i18n.t(
      "{rule} flags {name}, but {name} is not free in this line.",
      placeholders("rule", "name"),
    ),
    "{rule} needs the variable it flags: write it after the line cited, as in (1)a {rule}.":
      i18n.t(
        "{rule} needs the variable it flags: write it after the line cited, as in (1)a {rule}.",
        placeholders("rule"),
      ),
    "{rule} must flag a new variable, and {name} is free on line {line}.":
      i18n.t(
        "{rule} must flag a new variable, and {name} is free on line {line}.",
        placeholders("rule", "name", "line"),
      ),
    "This is not a truth-functional consequence of the lines cited.": i18n.t(
      "This is not a truth-functional consequence of the lines cited.",
    ),
    "{rule} discharges a line with a flagged variable, and line {token} is not one.":
      i18n.t(
        "{rule} discharges a line with a flagged variable, and line {token} is not one.",
        placeholders("rule", "token"),
      ),
    "{rule} discharges nothing, so it takes no line in brackets.": i18n.t(
      "{rule} discharges nothing, so it takes no line in brackets.",
      placeholders("rule"),
    ),
    "This line depends on itself too, so it should list {token}.": i18n.t(
      "This line depends on itself too, so it should list {token}.",
      placeholders("token"),
    ),
    "{rule} takes {discharged} in brackets, to discharge, and {lines} outside them.":
      i18n.t(
        "{rule} takes {discharged} in brackets, to discharge, and {lines} outside them.",
        placeholders("rule", "discharged", "lines"),
      ),
    "Every line needs a justification: a colon, then the rule and the lines it cites.":
      i18n.t(
        "Every line needs a justification: a colon, then the rule and the lines it cites.",
      ),
    "The justification after the colon must name a rule.": i18n.t(
      "The justification after the colon must name a rule.",
    ),
    "{rule} states a premise of the problem, and this is not one.": i18n.t(
      "{rule} states a premise of the problem, and this is not one.",
      placeholders("rule"),
    ),
    "{rule} discharges an assumption, and line {token} is not one.": i18n.t(
      "{rule} discharges an assumption, and line {token} is not one.",
      placeholders("rule", "token"),
    ),
    "Line {token} is not an earlier line of the proof.": i18n.t(
      "Line {token} is not an earlier line of the proof.",
      placeholders("token"),
    ),
    "{rule} cites {lines} lines: each assumption it discharges is cited too, in brackets or just before the line proved from it.":
      i18n.t(
        "{rule} cites {lines} lines: each assumption it discharges is cited too, in brackets or just before the line proved from it.",
        placeholders("rule", "lines"),
      ),
    "This line is numbered {token}, but it is line {number} of the proof.":
      i18n.t(
        "This line is numbered {token}, but it is line {number} of the proof.",
        placeholders("token", "number"),
      ),
  };
}

export type AufbauProofLemmonStringId = keyof ReturnType<
  typeof buildAufbauProofLemmonStrings
>;

/** The sentences a structural diagnostic may read as. */
export type LemmonDiagnosticStringId = keyof ReturnType<
  typeof buildLemmonDiagnosticStrings
>;
