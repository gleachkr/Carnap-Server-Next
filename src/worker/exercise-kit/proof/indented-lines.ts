/**
 * Reading a proof the student lays out by indentation (Fitch's subproofs,
 * Montague's boxes): the lines that are steps, and the indentation they all
 * share. DOM-free: the editors draw from the same reading.
 */

/** A non-blank line of the student's text, and where it stands in it. */
export interface IndentedLine {
  readonly raw: string;
  /** 0-based, counting blank lines. */
  readonly sourceLine: number;
}

/** The count of leading space and tab characters: a line's indentation. */
export function leadingWidth(line: string): number {
  const match = /^[ \t]*/.exec(line);
  return match === null ? 0 : match[0].length;
}

/**
 * The non-blank lines of `rawLines`, which are the proof's steps (blanks
 * neither number nor emit), and the indentation the shallowest of them has.
 * Measured from that, the shallowest lines sit at depth 0 however the whole
 * proof is indented in its host document.
 */
export function indentedLines(rawLines: readonly string[]): {
  readonly baseIndent: number;
  readonly lines: readonly IndentedLine[];
} {
  const lines = rawLines
    .map((raw, sourceLine) => ({ raw, sourceLine }))
    .filter((line) => line.raw.trim().length > 0);
  const least = lines.reduce(
    (min, line) => Math.min(min, leadingWidth(line.raw)),
    Number.POSITIVE_INFINITY,
  );
  return { baseIndent: Number.isFinite(least) ? least : 0, lines };
}

/** Where a line's formula sits in it, as offsets into the line's text. */
export interface LineFormulaSpan {
  readonly from: number;
  readonly to: number;
}

/**
 * `line` from `from` to `to` with the space at either end left out, or `null`
 * where nothing but space is left: how each format says where a line's
 * formula is, once it has found the stretch that holds it.
 */
export function trimmedSpan(
  line: string,
  from: number,
  to: number,
): LineFormulaSpan | null {
  let start = from;
  let end = to;

  while (start < end && /\s/u.test(line[start] ?? "")) {
    start += 1;
  }
  while (end > start && /\s/u.test(line[end - 1] ?? "")) {
    end -= 1;
  }

  return start === end ? null : { from: start, to: end };
}

/** An edit to one line, as offsets into the line's text. */
export interface LineEdit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

/** Columns a stretch of text takes: one per character, `→` and `P` alike. */
function columns(text: string): number {
  return [...text].length;
}

/**
 * The edit that puts `formula` where `span` marks the line's formula, and
 * keeps what follows it — a justification's colon — in its column. A proof
 * laid out with its justifications aligned stays aligned when its formulas
 * are rewritten to a different length (`->` is two columns, `→` one): the
 * space before the colon grows or shrinks by the difference. Where the new
 * formula would run into it, one space is kept, as long as there was one;
 * that colon moves right, and only that one. A formula with nothing after it
 * is simply replaced. A tab in the gap counts as one column, which is all a
 * tab-aligned line can be promised.
 */
export function formulaReplacement(
  line: string,
  span: LineFormulaSpan,
  formula: string,
): LineEdit {
  let gapEnd = span.to;
  while (gapEnd < line.length && /[ \t]/u.test(line[gapEnd] ?? "")) {
    gapEnd += 1;
  }

  if (gapEnd === line.length) {
    return { from: span.from, insert: formula, to: span.to };
  }

  const gap = gapEnd - span.to;
  const shift = columns(line.slice(span.from, span.to)) - columns(formula);
  const padding = Math.max(gap === 0 ? 0 : 1, gap + shift);

  return {
    from: span.from,
    insert: `${formula}${" ".repeat(padding)}`,
    to: gapEnd,
  };
}
