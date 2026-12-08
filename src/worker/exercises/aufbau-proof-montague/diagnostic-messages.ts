import type { MontagueDiagnosticStringId } from "./strings";
import type { MontagueDiagnosticCode } from "./translate";

/**
 * Which sentence each structural diagnostic reads as, by its string id (the
 * English text); see `FITCH_DIAGNOSTIC_MESSAGES`, the Fitch type's twin.
 *
 * Its own module, importing nothing at run time, because the editor needs
 * this map and nothing else of `strings.ts`. Reaching the string builders from
 * the browser bundle drew the server-only builders into chunks that tree
 * shaking then emptied, and two empty chunks share a content hash: Bun
 * 1.3.13's split build refuses to write both ("Multiple files share the same
 * output path").
 */
export const MONTAGUE_DIAGNOSTIC_MESSAGES: Readonly<
  Record<MontagueDiagnosticCode, MontagueDiagnosticStringId>
> = {
  bad_reference: "“{token}” is not a line number.",
  box_needs_assumptions:
    "This rule takes the first {lines} lines of its box as assumptions, and they are not all assumptions.",
  box_too_short:
    "This rule needs {lines} lines from its box, and the box has fewer.",
  case_needs_assumption:
    "Lines indented under this one open a box of their own, which only an assumption can head.",
  closing_line_cited:
    "Line {token} closes a box and cannot be cited; cite its Show line instead.",
  closing_line_not_taken:
    "This system writes a box's rule on its Show line, not on a closing line.",
  closing_rule_on_line:
    "{rule} closes a box, so it belongs where a box closes, not on an ordinary line.",
  inaccessible_reference:
    "Line {token} is inside a box that has already closed.",
  inconsistent_indentation:
    "This line's indentation does not match the other lines of its box.",
  missing_justification:
    "Every line needs a justification: a colon, then the rule and the lines it cites.",
  missing_rule: "The justification after the colon must name a rule.",
  missing_show_formula: "A Show line needs the formula it will show.",
  open_show_cited:
    "Show line {token} can be cited only once its box has closed.",
  instance_not_new:
    "{rule} must instantiate to a name or variable that occurs on no earlier line.",
  name_old:
    "{rule} needs {name} to be new, but it occurs on line {line}, which is neither boxed nor cancelled.",
  premise_not_at_top:
    "{rule} lines may stand only at the top of the proof, before any other line.",
  rule_does_not_close:
    "{rule} does not close a box; it justifies ordinary lines only.",
  rule_on_show_not_taken:
    "This system closes a box with a closing line, not a rule on its Show line.",
  show_needs_rule:
    "This Show line's box ends without a rule to close it. Write the rule at the end of the Show line, after a colon, as in Show P → Q :CD.",
  too_many_citations:
    "The Show line cites more lines than this rule has premises ({premises}).",
  unclosed_show:
    "This Show line's box ends without being closed. Close it with a line at this indentation: a colon, the rule, and the lines it cites.",
  unknown_reference: "Line {token} is not an earlier line of the proof.",
  unmatched_closing:
    "There is no open Show line at this indentation for this line to close.",
  variable_not_arbitrary:
    "{rule} cannot generalize on {variable}: it occurs free on line {line}, which is available from this box's Show line.",
};

/**
 * What an unmet side condition reads as: a warning the diagnosis pass
 * (`diagnose.ts`) raises, not a structural problem of the translator's.
 */
export const SIDE_CONDITION_UNMET: MontagueDiagnosticStringId =
  "{rule} also needs a line you do not cite, and none in reach fits yet. Fix any error above this line, or finish the box it is in.";
