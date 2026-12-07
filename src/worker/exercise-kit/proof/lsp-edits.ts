/**
 * The pure half of talking to the Aufbau language server: the shapes of its
 * code actions, applying the edit of one that fills a placeholder, and
 * reading off what it put in the placeholder's place. The browser's search
 * (`src/client/proof-search.ts`) and the Bun tests share it.
 */

export interface LspPosition {
  readonly character: number;
  readonly line: number;
}

export interface LspTextEdit {
  readonly newText: string;
  readonly range: { readonly end: LspPosition; readonly start: LspPosition };
}

export interface LspCodeAction {
  readonly edit?: { readonly changes?: Record<string, LspTextEdit[]> };
}

/** Apply LSP text edits to a document, bottom-up so positions stay valid. */
export function applyEdits(
  text: string,
  edits: readonly LspTextEdit[],
): string {
  let lines = text.split("\n");
  const sorted = [...edits].sort(
    (a, b) =>
      b.range.start.line - a.range.start.line ||
      b.range.start.character - a.range.start.character,
  );
  for (const edit of sorted) {
    const { start, end } = edit.range;
    const startLine = lines[start.line] ?? "";
    const endLine = lines[end.line] ?? "";
    const before =
      lines.slice(0, start.line).join("\n") +
      (start.line > 0 ? "\n" : "") +
      startLine.slice(0, start.character);
    const after =
      endLine.slice(end.character) +
      (end.line < lines.length - 1
        ? `\n${lines.slice(end.line + 1).join("\n")}`
        : "");
    lines = (before + edit.newText + after).split("\n");
  }
  return lines.join("\n");
}

/**
 * The edits of the first action that replaces the placeholder `marker` with
 * a proof. A miss cut short by a search limit comes back as a "Retry with …"
 * action instead, whose edit is the placeholder again with larger limits:
 * not a proof, so it is no edit of ours.
 */
export function proofEdits(
  actions: readonly LspCodeAction[],
  marker: string,
): LspTextEdit[] {
  for (const action of actions) {
    const edits = action.edit?.changes
      ? Object.values(action.edit.changes).flat()
      : [];
    if (
      edits.length > 0 &&
      !edits.some((edit) => edit.newText.includes(marker))
    ) {
      return edits;
    }
  }
  return [];
}

/**
 * What `edits` put in place of the placeholder `marker` at `at` in `text`,
 * or `null` if they change anything else. However the server shapes its
 * edit, the text before the placeholder and after it must come through
 * untouched, so a caller that keeps its proof as data can take the fill
 * without reading the text back.
 */
export function placeholderFill(
  text: string,
  edits: readonly LspTextEdit[],
  at: LspPosition,
  marker: string,
): string | null {
  const lines = text.split("\n");
  const start =
    lines.slice(0, at.line).reduce((sum, line) => sum + line.length + 1, 0) +
    at.character;
  if (text.slice(start, start + marker.length) !== marker) {
    return null;
  }
  const before = text.slice(0, start);
  const after = text.slice(start + marker.length);
  const filled = applyEdits(text, edits);
  return filled.length >= before.length + after.length &&
    filled.startsWith(before) &&
    filled.endsWith(after)
    ? filled.slice(before.length, filled.length - after.length)
    : null;
}
