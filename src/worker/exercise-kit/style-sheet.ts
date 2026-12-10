/** A CSS string, kept, or a comment. */
const STRING_OR_COMMENT =
  /("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')|\/\*[\s\S]*?\*\//g;

/**
 * Stylesheets as one sheet to serve: joined in order, without their comments
 * (gh #69). More than half of every `.css` file here is commentary, and a
 * widget's sheet goes out inside its shadow root, once per exercise and again
 * on every load — so what a sheet says to whoever edits it stays in the file.
 */
export function styleSheet(...parts: readonly string[]): string {
  return parts
    .join("\n")
    .replace(STRING_OR_COMMENT, "$1")
    .replace(/\n\s*\n/g, "\n")
    .trim();
}
