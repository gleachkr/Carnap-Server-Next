/**
 * The pure half of talking to the Aufbau language server: the shapes of its
 * code actions, and applying the edit of one that fills a placeholder. The
 * browser's search (`src/client/proof-search.ts`) and the Bun tests share it.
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
