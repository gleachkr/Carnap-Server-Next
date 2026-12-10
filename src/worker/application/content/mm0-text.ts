/**
 * MM0's file level, as `@aufbau/syntax` reads it: a comment or annotation to
 * the end of its line, a math string, or a word. A `--` inside a math string
 * is not a comment.
 */
const LEXEME = /--[^\n]*|\$[^$]*\$?|(?:(?!--)[^\s$])+/g;

/** A `--` comment; a `--|` line is an annotation, which the readers need. */
function isComment(lexeme: string): boolean {
  return lexeme.startsWith("--") && !lexeme.startsWith("--|");
}

/**
 * MM0 text without its comments, still laid out in lines — annotations are
 * read by the line. What a page carries of a theory: the comments are for
 * whoever reads the file, and are near half of a built-in one (gh #69).
 */
export function mm0WithoutComments(text: string): string {
  return text
    .replace(LEXEME, (lexeme) => (isComment(lexeme) ? "" : lexeme))
    .replace(/\n\s*\n/g, "\n")
    .trim();
}

/**
 * MM0 text without what only a reader of the file sees: its comments and the
 * layout between lexemes. `--|` lines stay, whole, since they are annotations
 * the language and the engine read; math strings stay verbatim.
 */
export function mm0Meaning(text: string): string {
  return (text.match(LEXEME) ?? [])
    .filter((lexeme) => !isComment(lexeme))
    .map((lexeme) =>
      // Ended by its newline, so an annotation cannot run into the next word.
      lexeme.startsWith("--|") ? `--| ${lexeme.slice(3).trim()}\n` : lexeme,
    )
    .join(" ");
}
