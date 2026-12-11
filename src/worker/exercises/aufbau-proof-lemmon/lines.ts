/**
 * Read one line of a Lemmon proof into its parts: the column of assumptions it
 * depends on, its number, its formula, and its justification. What the parts
 * mean is the translator's (`translate.ts`); the editor and the review read
 * lines here too, for where a formula is and what to draw in each column.
 *
 *     1,2 (3) -P :1,2 MTT
 *
 *  - **Dependencies**: numbers, bare or in `{…}` or `[…]`, or nothing.
 *  - **Number**: `(3)` or `3.`. It need not be written, since the editor's
 *    margin numbers the lines; a proof copied from a book may have it.
 *  - **Justification**: after a colon, the last on the line, the rule and what
 *    it cites, in either order. Line numbers may stand in parentheses. Those
 *    in square brackets or braces are discharged, as Goldfarb writes it
 *    (`[3](10) D`), and a letter by itself is the variable his EII flags
 *    (`(4)b EII`). Without a colon, as in the old Carnap
 *    (`1,2 (3) -P 1,2 MTT`), it is the end of the line, if that names a rule
 *    the theory has.
 */

import type { ProofRuleReader } from "../../exercise-kit/proof/formulas";
import {
  type LineFormulaSpan,
  trimmedSpan,
} from "../../exercise-kit/proof/indented-lines";

/** A piece of a line, and where in the line it starts. */
interface Token {
  readonly at: number;
  readonly text: string;
}

export interface LemmonJustification {
  /** The lines put in brackets, to be discharged, as written. */
  readonly discharged: readonly string[];
  /** The variable flagged, if one is. */
  readonly flag: string | null;
  /** The name cited; `null` where a colon stands with no rule after it. */
  readonly rule: Token | null;
  /** What is cited, as written: a line number, if it is well formed. */
  readonly references: readonly string[];
  /** Where it is in the line, the colon left out. */
  readonly span: LineFormulaSpan | null;
}

export interface LemmonLine {
  /** The lines it says it depends on, each once, in the order written. */
  readonly dependencies: readonly number[];
  readonly formula: LineFormulaSpan | null;
  /** `null` for a line with none yet. */
  readonly justification: LemmonJustification | null;
  /** The number written on the line; `null` where it is left out. */
  readonly number: number | null;
}

/**
 * The ways a line may begin, tried in turn. Two of them keep off what may be
 * a formula. Empty square brackets have a space after them, since `[]P` may be
 * a box; and bare dependencies with no line number after them are separated by
 * commas and end at a space, since Calgary's `3x F(x)` is `∃x F(x)`.
 */
const HEADS: readonly RegExp[] = [
  // In brackets, and then the line's number if it has one: `{1,2} (3)`.
  /^\s*\{(?<dependencies>[\d\s,]*)\}\s*(?:\(?(?<number>\d+)[).])?/,
  /^\s*\[(?<dependencies>\s*(?=\]\s)|[\d\s,]*\d[\d\s,]*)\]\s*(?:\(?(?<number>\d+)[).])?/,
  // Bare, and then the line's number: `1,2 (3)`, or `1,2 3.`.
  /^\s*(?<dependencies>\d+(?:[\s,]+\d+)*)?[\s,]*\((?<number>\d+)\)/,
  /^\s*(?:(?<dependencies>\d+(?:[\s,]+\d+)*)[\s,]+)?(?<number>\d+)\./,
  // Bare alone.
  /^\s*(?<dependencies>\d+(?:\s*,\s*\d+)*),?(?=\s|$)/,
];

export function readLemmonLine(
  line: string,
  readRule: ProofRuleReader,
): LemmonLine {
  const head = HEADS.map((pattern) => pattern.exec(line)).find(
    (match) => match !== null,
  );
  const start = head?.[0].length ?? 0;
  const { dependencies, number } = head?.groups ?? {};
  const { justification, formulaEnd } = readJustification(
    line,
    start,
    readRule,
  );

  return {
    dependencies: [...new Set(numbers(dependencies ?? ""))],
    formula: trimmedSpan(line, start, formulaEnd),
    justification,
    number: number === undefined ? null : Number(number),
  };
}

function numbers(text: string): number[] {
  return (text.match(/\d+/g) ?? []).map(Number);
}

/** The justification of a line whose formula starts at `start`, and where the
 *  formula stops. */
function readJustification(
  line: string,
  start: number,
  readRule: ProofRuleReader,
): {
  readonly formulaEnd: number;
  readonly justification: LemmonJustification | null;
} {
  const colon = line.lastIndexOf(":");

  if (colon >= start) {
    const span = trimmedSpan(line, colon + 1, line.length);
    return {
      formulaEnd: colon,
      justification: {
        ...sortPieces(piecesOf(line, colon + 1, readRule), readRule),
        span,
      },
    };
  }

  // With no colon it is the longest end of the line that is a justification
  // and nothing else. With no formula before it, a rule's name is more likely
  // the formula: the sentence letter `A` is Lemmon's rule of assumptions too.
  for (let at = start + 1; at < line.length; at += 1) {
    if (
      (/[\s)\]}]/.test(line[at - 1] ?? "") || /[([{]/.test(line[at] ?? "")) &&
      /\S/.test(line[at] ?? "") &&
      line.slice(start, at).trim() !== ""
    ) {
      const pieces = piecesOf(line, at, readRule);

      if (isJustification(pieces, readRule)) {
        return {
          formulaEnd: at,
          justification: {
            ...sortPieces(pieces, readRule),
            span: trimmedSpan(line, at, line.length),
          },
        };
      }
    }
  }

  return { formulaEnd: line.length, justification: null };
}

/** A part of a justification: numbers of lines, or a word. */
type Piece =
  | { readonly kind: "cited" | "discharged"; readonly numbers: string[] }
  | ({ readonly kind: "word" } & Token);

/** The parts of a justification that starts at `from`. A part need not be set
 *  off by spaces: `TF(5,6)`, `(4)b`. */
function piecesOf(
  line: string,
  from: number,
  readRule: ProofRuleReader,
): Piece[] {
  const pieces: Piece[] = [];
  let at = from;
  const take = (pattern: RegExp): string | null => {
    const match = new RegExp(pattern, "y");
    match.lastIndex = at;
    const text = match.exec(line)?.[0] ?? null;
    at += text?.length ?? 0;
    return text;
  };
  const numerals = (text: string): string[] => text.match(/\d+/g) ?? [];

  while (at < line.length) {
    if (take(/[\s,]+/) !== null) {
      continue;
    }

    const here = at;
    const whole = /[^\s,]+/y;
    whole.lastIndex = at;
    const chunk = whole.exec(line)?.[0] ?? "";

    // A rule's own name may have anything in it.
    if (!/^\d/.test(chunk) && readRule(chunk) !== null) {
      at += chunk.length;
      pieces.push({ at: here, kind: "word", text: chunk });
      continue;
    }

    const discharged = take(/\[[\d\s,]*\]|\{[\d\s,]*\}/);
    if (discharged !== null) {
      pieces.push({ kind: "discharged", numbers: numerals(discharged) });
      continue;
    }

    const cited = take(/\([\d\s,]*\)|\d+(?![-–.\d])/);
    if (cited !== null) {
      pieces.push({ kind: "cited", numbers: numerals(cited) });
      continue;
    }

    const text = take(/[^\s,()[\]{}]+/) ?? take(/\S/) ?? "";
    pieces.push({ at: here, kind: "word", text });
  }

  return pieces;
}

/** A variable a rule flags: a letter. */
const FLAG = /^\p{L}$/u;

/** Whether these are a justification written without a colon: one rule, and
 *  nothing else but numbers, and a flag after some. */
function isJustification(
  pieces: readonly Piece[],
  readRule: ProofRuleReader,
): boolean {
  let rules = 0;

  for (const [index, piece] of pieces.entries()) {
    if (piece.kind !== "word") {
      continue;
    }
    if (readRule(piece.text) !== null) {
      rules += 1;
    } else if (
      !FLAG.test(piece.text) ||
      (pieces[index - 1]?.kind ?? "word") === "word"
    ) {
      return false;
    }
  }

  return rules === 1;
}

/** The pieces, each to its part. A word that is neither the rule nor a flag is
 *  a reference, and not a good one. */
function sortPieces(
  pieces: readonly Piece[],
  readRule: ProofRuleReader,
): Omit<LemmonJustification, "span"> {
  const words = pieces.filter(
    (piece): piece is Extract<Piece, { kind: "word" }> =>
      piece.kind === "word",
  );
  const names = words.filter(({ text }) => !/^\d/.test(text));
  const rule =
    names.find(({ text }) => readRule(text) !== null) ??
    names.find(({ text }) => !FLAG.test(text)) ??
    names[0] ??
    null;
  const flag = names.find((word) => word !== rule && FLAG.test(word.text));

  return {
    discharged: pieces.flatMap((piece) =>
      piece.kind === "discharged" ? piece.numbers : [],
    ),
    flag: flag?.text ?? null,
    references: pieces.flatMap((piece) =>
      piece.kind === "cited"
        ? piece.numbers
        : piece.kind === "word" && piece !== rule && piece !== flag
          ? [piece.text]
          : [],
    ),
    rule: rule === null ? null : { at: rule.at, text: rule.text },
  };
}
