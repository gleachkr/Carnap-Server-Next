/**
 * A formula as the language writes it back: what Shift-Alt-F puts in place of
 * what a student typed (gh #1).
 *
 * A student types `(P -> Q) & ~R` because those are the keys there are; the
 * book writes `(P → Q) ∧ ¬R`, and so does every view of the work Carnap draws
 * afterwards. Reprinting the formula by the display printer — the same one the
 * read-only views and the problem messages use — turns the one into the other,
 * and shows the student how what they typed was read: the book's glyph for
 * each symbol, and the brackets Carnap's convention puts round every binary
 * compound. A screen reader then reads `→` as "right arrow", not as "dash
 * greater than".
 *
 * The whole formula is reprinted rather than its symbols swapped one by one,
 * because only a parse says which `>` is a conditional, which `A` is Calgary's
 * ASCII `∀` and which is a predicate letter, and where an elab rule's input
 * ends. So a formula that does not read is left exactly as typed.
 *
 * DOM-free: each widget's own key handling (`client/components/tidy-formula.ts`)
 * decides which text is a formula and what to read it at.
 */

import type { Scope, SurfaceLanguage, Term } from "@aufbau/syntax";
import { printTerm, UnprintableTermError } from "@aufbau/syntax";
import { sentenceSort } from "./roles";

/** What a formula is read at, and how its tree is written back. */
export interface TidyOptions {
  /** The sort to read at: the language's sentence sort where absent, and
   *  the parser's own default where the language names none. */
  readonly sort?: string | undefined;
  /** Names in scope that the lexicon does not declare (a goal's binders). */
  readonly scope?: Scope | undefined;
  /**
   * The tree as display text, for a caller whose shape the plain printer
   * does not set out — a sequent, whose context the proof views list rather
   * than print as nested joins. The display printer where absent.
   */
  readonly print?: ((term: Term) => string) | undefined;
}

/**
 * `text` read in `language` and written back as display text, or `null` where
 * there is nothing to write: blank text, text that does not read, and a tree
 * display text cannot spell (an elided term outside its place). Leading and
 * trailing space is not kept; the caller puts the result where the formula
 * was.
 */
export function tidyFormula(
  language: SurfaceLanguage,
  text: string,
  options: TidyOptions = {},
): string | null {
  const trimmed = text.trim();

  if (trimmed === "") {
    return null;
  }

  const sort = options.sort ?? sentenceSort(language);
  const parsed = language.parse(trimmed, {
    ...(sort === undefined ? {} : { sort }),
    ...(options.scope === undefined ? {} : { scope: options.scope }),
  });

  if (!parsed.ok) {
    return null;
  }

  try {
    return options.print === undefined
      ? printTerm(language, parsed.term, "display")
      : options.print(parsed.term);
  } catch (error) {
    if (error instanceof UnprintableTermError) {
      return null;
    }

    throw error;
  }
}
