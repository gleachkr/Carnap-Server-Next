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
 *  - **Justification**: after a colon, the last on the line, the rule and the
 *    lines it cites, in either order. Without a colon, as in the old Carnap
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
 * a formula. Square brackets hold at least one number, since `[]P` may be a
 * box; and bare dependencies with no line number after them are separated by
 * commas and end at a space, since Calgary's `3x F(x)` is `∃x F(x)`.
 */
const HEADS: readonly RegExp[] = [
  // In brackets, and then the line's number if it has one: `{1,2} (3)`.
  /^\s*\{(?<dependencies>[\d\s,]*)\}\s*(?:\(?(?<number>\d+)[).])?/,
  /^\s*\[(?<dependencies>[\d\s,]*\d[\d\s,]*)\]\s*(?:\(?(?<number>\d+)[).])?/,
  // Bare, and then the line's number: `1,2 (3)`, or `1,2 3.`.
  /^\s*(?<dependencies>\d+(?:[\s,]+\d+)*)?[\s,]*\((?<number>\d+)\)/,
  /^\s*(?:(?<dependencies>\d+(?:[\s,]+\d+)*)[\s,]+)?(?<number>\d+)\./,
  // Bare alone.
  /^\s*(?<dependencies>\d+(?:\s*,\s*\d+)*),?(?=\s|$)/,
];

/** Numbers as a citation without a colon writes them: `1,2` or `1,`. */
const NUMBERS = /^,?\d+(?:,\d+)*,?$/;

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
    const tokens = tokensOf(line, colon + 1, /[^\s,]+/g);
    // Everything that does not begin like a line number: the rule, and then
    // whatever else is there, which is no reference.
    const named = tokens.filter(({ text }) => !/^\d/.test(text));
    const rule = named[0] ?? null;

    return {
      formulaEnd: colon,
      justification: {
        references: tokens
          .filter((token) => token !== rule)
          .map(({ text }) => text),
        rule,
        span: trimmedSpan(line, colon + 1, line.length),
      },
    };
  }

  const tokens = tokensOf(line, start, /\S+/g);
  const isNumbers = (token: Token | undefined) =>
    token !== undefined && NUMBERS.test(token.text);
  const isRule = (token: Token | undefined): token is Token =>
    token !== undefined && !isNumbers(token) && readRule(token.text) !== null;

  // The rule last, with its citations before it, or the other way round.
  let rule = tokens.length - 1;
  const ruleLast = isRule(tokens[rule]);
  if (!ruleLast) {
    while (isNumbers(tokens[rule])) {
      rule -= 1;
    }
  }
  const named = tokens[rule];
  let first = rule;
  if (ruleLast) {
    while (isNumbers(tokens[first - 1])) {
      first -= 1;
    }
  }
  const opening = tokens[first];

  // With no formula before it, a rule's name is more likely the formula: the
  // sentence letter `A` is Lemmon's rule of assumptions too.
  if (!isRule(named) || opening === undefined || first === 0) {
    return { formulaEnd: line.length, justification: null };
  }

  return {
    formulaEnd: opening.at,
    justification: {
      references: tokens
        .slice(first)
        .filter((token) => token !== named)
        .flatMap(({ text }) => text.match(/\d+/g) ?? []),
      rule: named,
      span: trimmedSpan(line, opening.at, line.length),
    },
  };
}

function tokensOf(line: string, from: number, pattern: RegExp): Token[] {
  return [...line.slice(from).matchAll(pattern)].map((match) => ({
    at: from + match.index,
    text: match[0],
  }));
}
