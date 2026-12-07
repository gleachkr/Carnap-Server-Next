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
