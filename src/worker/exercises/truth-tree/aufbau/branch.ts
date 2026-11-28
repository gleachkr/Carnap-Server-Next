/**
 * What Carnap reads off a branch's rows itself, by the language's roles
 * (gh #46): which rows close it, which are literals (atomic or negated
 * atomic), which say `t = t`.
 *
 * Whether a branch marked open is complete is the engine's to say
 * (`./ok.ts`). That it is not closed is not: a certificate proves what holds,
 * and no theorem says a closure rule fails, so the rows that would close it
 * are found here, on the browser and on the server alike.
 *
 * DOM-free and free of i18n.
 */

import type { SurfaceLanguage, Term } from "@aufbau/syntax";
import {
  printTerm,
  RewriteLimitError,
  sameTerm,
  substitute,
} from "@aufbau/syntax";
import { roleIndex, sentenceSort } from "../../../logic/specs/roles";
import type { TreeDevelopment } from "./criteria";
import type { Bindings, RulePatterns } from "./patterns";
import { ruleMatches, termKey } from "./patterns";
import type { RowSortReader } from "./rows";
import { branchText, readEngine } from "./rows";

/** A row on a branch, read. */
export interface ReadRow {
  readonly id: string;
  readonly term: Term;
}

/**
 * A row's sentence: the row, where rows are sentences, or the argument at the
 * sentence sort of a signed row (`𝕋 A`). Null where it has none.
 */
function sentenceIn(language: SurfaceLanguage, row: Term): Term | null {
  const sort = sentenceSort(language);

  if (row.sort === sort) {
    return row;
  }

  return row.kind === "app"
    ? (row.args.find((argument) => argument.sort === sort) ?? null)
    : null;
}

/**
 * Whether a row's sentence is atomic or a negated atomic one. A sentence is
 * atomic when no part of it is a sentence (`Fa`, `a = b`, `⊥`, but not `□A`);
 * a negation is one by its role.
 */
export function isLiteral(language: SurfaceLanguage, row: Term): boolean {
  const roles = roleIndex(language);
  const sort = sentenceSort(language);
  const atomic = (term: Term | undefined): boolean =>
    term !== undefined &&
    (term.kind !== "app" || term.args.every((arg) => arg.sort !== sort));
  const sentence = sentenceIn(language, row);

  return (
    sentence !== null &&
    (atomic(sentence) ||
      (sentence.kind === "app" &&
        roles.roleOf(sentence.term) === "negation" &&
        atomic(sentence.args[0])))
  );
}

/**
 * Whether a row says `t = t`, by the identity role: the sentence itself, or
 * a row asserting it (`𝕋 t = t`, by `tree.assert`). Denied, it closes the
 * branch instead.
 */
export function isSelfIdentity(
  language: SurfaceLanguage,
  row: Term,
): boolean {
  const roles = roleIndex(language);
  const sentence =
    row.sort === sentenceSort(language)
      ? row
      : row.kind === "app" && row.term === roles.termFor("tree.assert")
        ? sentenceIn(language, row)
        : null;
  const [left, right] = sentence?.kind === "app" ? sentence.args : [];

  return (
    sentence?.kind === "app" &&
    roles.roleOf(sentence.term) === "identity" &&
    left !== undefined &&
    right !== undefined &&
    termKey(language, left) === termKey(language, right)
  );
}

/** How a closure rule closes a branch: the statement, and what it binds. */
export interface Closure {
  readonly patterns: RulePatterns;
  readonly bindings: Bindings;
}

/**
 * How a closure rule closes a branch on these rows, in any order: the first
 * statement of its chain, and the first of its matches that the engine takes
 * for these rows when given every binding, as `./emit.ts` writes a closure
 * (`sameTerm`, the engine's own identity). Null where none does.
 *
 * The match is on the rows' canonical forms (`./patterns.ts`), which finds
 * every closure there is where the closure rule's rows are rigid; that the
 * engine agrees is what makes a closure found here one it accepts.
 */
export function closureOn(
  language: SurfaceLanguage,
  development: TreeDevelopment,
  terms: readonly Term[],
): Closure | null {
  const { theory } = development;
  const join = (rows: readonly Term[]): Term | null =>
    readEngine(
      language,
      branchText(
        theory,
        rows.map((row) => printTerm(language, row, "engine")),
      ),
      theory.branchSort,
    );
  // Joined only once a closure rule matches: most pairs of rows match none.
  let stated: Term | null | undefined;

  for (const patterns of development.closure) {
    for (const bindings of ruleMatches(language, patterns, terms, [])) {
      stated ??= join(terms);

      if (stated === null) {
        return null;
      }

      const derived = join(
        patterns.focus.map((pattern) => substitute(pattern, bindings)),
      );

      if (derived !== null && converts(language, derived, stated)) {
        return { bindings, patterns };
      }
    }
  }

  return null;
}

/**
 * Whether the engine takes `derived` for `stated`; not where its rewrites do
 * not terminate, where it refuses the line.
 */
function converts(
  language: SurfaceLanguage,
  derived: Term,
  stated: Term,
): boolean {
  try {
    return sameTerm(language, derived, stated);
  } catch (error) {
    if (error instanceof RewriteLimitError) {
      return false;
    }

    throw error;
  }
}

/** Whether a closure rule closes a branch on these rows, in any order. */
function closesOn(
  language: SurfaceLanguage,
  development: TreeDevelopment,
  terms: readonly Term[],
): boolean {
  return closureOn(language, development, terms) !== null;
}

/**
 * How many rows each closure rule cites, fewest first: `[1, 2]` for UBC,
 * whose `×` cites a sentence and its negation, or `a≠a` alone.
 */
export function closureArities(
  development: TreeDevelopment,
): readonly number[] {
  return [
    ...new Set(development.closure.map((patterns) => patterns.focus.length)),
  ].sort((a, b) => a - b);
}

/**
 * The first rows, in branch order, that a closure rule closes the branch on:
 * as many as the rule cites, in any order. The first is the set whose last
 * row comes earliest, and of those the one a rule citing fewer rows closes.
 */
export function closing(
  language: SurfaceLanguage,
  development: TreeDevelopment,
  rows: readonly ReadRow[],
): readonly string[] | null {
  const arities = closureArities(development);
  // The rows before `before` taken `count` at a time, in branch order.
  const choose = function* (
    before: number,
    count: number,
  ): Generator<readonly ReadRow[]> {
    if (count === 0) {
      yield [];
      return;
    }

    for (let at = count - 1; at < before; at += 1) {
      for (const chosen of choose(at, count - 1)) {
        yield [...chosen, rows[at] as ReadRow];
      }
    }
  };

  for (const [at, row] of rows.entries()) {
    for (const arity of arities) {
      for (const earlier of choose(at, arity - 1)) {
        const chosen = [...earlier, row];

        if (
          closesOn(
            language,
            development,
            chosen.map((each) => each.term),
          )
        ) {
          return chosen.map((each) => each.id);
        }
      }
    }
  }

  return null;
}

/**
 * Whether these rows, as typed, close a branch by a closure rule, in any
 * order: a sentence and its negation, or `a≠a` alone, under UBC.
 */
export function closesBranch(
  development: TreeDevelopment,
  reader: RowSortReader,
  texts: readonly string[],
): boolean {
  const terms: Term[] = [];

  for (const text of texts) {
    const read = reader.read(text);

    if (!read.ok) {
      return false;
    }

    terms.push(read.term);
  }

  return closesOn(reader.language, development, terms);
}
