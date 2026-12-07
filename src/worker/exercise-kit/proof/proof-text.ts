/**
 * The `.auf` text a proof exercise compiles: the goal's name, a `----`
 * underline, then the proof body, one line per step, each a sequent and the
 * rule that proves it. The linear widget's
 * student writes the body by hand; the Fitch, tree and Prawitz translators
 * emit it, and map each emitted line back to what produced it so the
 * compiler's byte-span diagnostics can land on the student's own line or
 * node. DOM-free: the browser assembles this too.
 */

/** What a sequent is written with: the theory's `context-join` and
 *  `turnstile` spellings. */
export interface SequentSymbols {
  readonly contextSymbol: string;
  readonly sequentSymbol: string;
}

/**
 * A sequent as the engine reads it: the context's formulas joined by the
 * theory's join, `_` (the engine's hole, which the empty context fills) for
 * none, then the turnstile and the formula.
 */
export function sequentText(
  context: readonly string[],
  formula: string,
  symbols: SequentSymbols,
): string {
  const contextText =
    context.length === 0 ? "_" : context.join(` ${symbols.contextSymbol} `);
  return `${contextText} ${symbols.sequentSymbol} ${formula}`;
}

/**
 * One line of a proof body: `label: $ statement $ by rule [citations]`.
 * `null` citations write no list at all, which only `sorry!` takes.
 */
export function proofLineText(
  label: string,
  statement: string,
  rule: string,
  citations: readonly string[] | null,
): string {
  const list = citations === null ? "" : ` [${citations.join(", ")}]`;
  return `${label}: $ ${statement} $ by ${rule}${list}`;
}

/** Between the goal name and the body. */
export const PROOF_HEADER_SEPARATOR = "\n----\n";

/** `${goalName}\n----\n${body}` — the whole text handed to `compile`. */
export function proofTextOf(goalName: string, body: string): string {
  return `${goalName}${PROOF_HEADER_SEPARATOR}${body}`;
}

/** Where one emitted line sits in the assembled text. */
export interface ProofLineSpan {
  /** Character offset of the line start within `proofText`. */
  readonly from: number;
  /** Character offset of the line end (exclusive) within `proofText`. */
  readonly to: number;
}

/**
 * Assemble emitted body lines under the goal header, and locate each in the
 * result. `owners[i]` is what produced `lines[i]` — a `{ nodeId }` or a
 * `{ sourceLine }` — and comes back spread into that line's span.
 */
export function assembleProofText<Owner extends object>(
  goalName: string,
  lines: readonly string[],
  owners: readonly Owner[],
): {
  readonly lineSpans: readonly (Owner & ProofLineSpan)[];
  readonly proofText: string;
} {
  const lineSpans: (Owner & ProofLineSpan)[] = [];
  let offset = goalName.length + PROOF_HEADER_SEPARATOR.length;

  for (const [index, line] of lines.entries()) {
    lineSpans.push({
      ...(owners[index] as Owner),
      from: offset,
      to: offset + line.length,
    });
    // + 1 for the newline joining this line to the next.
    offset += line.length + 1;
  }

  return { lineSpans, proofText: proofTextOf(goalName, lines.join("\n")) };
}
