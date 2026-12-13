import type { LemmonDiagnosticStringId } from "./strings";
import type { LemmonDiagnosticCode } from "./translate";

/**
 * Which sentence each structural diagnostic reads as, by its string id (the
 * English text). Apart from `strings.ts` for the Montague type's reason: the
 * editor needs this map, and a string builder in the browser bundle breaks
 * the build.
 */
export const LEMMON_DIAGNOSTIC_MESSAGES: Readonly<
  Record<LemmonDiagnosticCode, LemmonDiagnosticStringId>
> = {
  assumption_dependencies:
    "An assumption depends only on itself: write {number} at the start of this line, and nothing else.",
  bad_reference: "“{token}” is not a line number.",
  consequence_undecided:
    "This is too complicated to check as one step. Take it in smaller ones.",
  dependency_discharged:
    "This line still lists {token}, which its rule discharges.",
  dependency_extra:
    "This line lists {token}, but nothing it cites depends on it.",
  dependency_missing:
    "This line should list {token} too, since something it cites depends on it.",
  dependency_not_assumption:
    "This line lists {token}, which is not an earlier assumption.",
  flag_absent: "{rule} flags {name}, but {name} is not free in this line.",
  flag_missing:
    "{rule} needs the variable it flags: write it after the line cited, as in (1)a {rule}.",
  flag_not_new:
    "{rule} must flag a new variable, and {name} is free on line {line}.",
  missing_justification:
    "Every line needs a justification: a colon, then the rule and the lines it cites.",
  missing_rule: "The justification after the colon must name a rule.",
  not_a_consequence:
    "This is not a truth-functional consequence of the lines cited.",
  not_a_premise:
    "{rule} states a premise of the problem, and this is not one.",
  not_an_assumption:
    "{rule} discharges an assumption, and line {token} is not one.",
  not_flagged:
    "{rule} discharges a line with a flagged variable, and line {token} is not one.",
  nothing_to_discharge:
    "{rule} discharges nothing, so it takes no line in brackets.",
  own_dependency_missing:
    "This line depends on itself too, so it should list {token}.",
  unknown_reference: "Line {token} is not an earlier line of the proof.",
  wrong_citation_count:
    "{rule} cites {lines} lines: each assumption it discharges is cited too, in brackets or just before the line proved from it.",
  wrong_discharge_count:
    "{rule} takes {discharged} in brackets, to discharge, and {lines} outside them.",
  wrong_line_number:
    "This line is numbered {token}, but it is line {number} of the proof.",
};
