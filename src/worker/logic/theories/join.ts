/**
 * Joining a theory's files: each `import "/theories/….mm0";` replaced by the
 * text it names, which is how Aufbau reads one (`import` is not MM0).
 *
 * A file is joined where it is first reached, after its own imports, and not
 * again, so two files may import one language. Everything past a join (the
 * reader, the engine, the verifier, the systems table) takes one text and
 * never learns there were several.
 *
 * Pure, and apart from the registry beside it: a widget's bundle joins the
 * shipped languages it names without carrying every theory.
 */

import { type ImportStatement, parseStatements } from "@aufbau/syntax";

/** An address, and the text found there as it was written. */
export interface TheoryFile {
  readonly src: string;
  readonly text: string;
}

/** A file a join pulled in. */
export interface JoinedFile extends TheoryFile {
  /** The file whose import named it, or `null` where the root did too. */
  readonly via: string | null;
}

/** An import naming nothing the join could find. */
export interface MissingImport {
  readonly src: string;
  readonly via: string | null;
  /** See {@link locate}. */
  readonly rootOffset: number;
}

/** Where a stretch of the joined text came from. */
interface Segment {
  readonly file: string | null;
  readonly start: number;
  /** The stretch's start in the root, or the root import that brought it. */
  readonly rootStart: number;
}

export interface JoinedTheory {
  /** Every file pulled in, in the order they were joined. */
  readonly files: readonly JoinedFile[];
  readonly missing: readonly MissingImport[];
  readonly segments: readonly Segment[];
  readonly text: string;
}

/**
 * A file's `import` statements. The test for the word is only to skip the
 * reading: most files have none.
 */
export function importsOf(text: string): readonly ImportStatement[] {
  return text.includes("import")
    ? parseStatements(text).statements.filter((one) => one.kind === "import")
    : [];
}

/**
 * `root` with its imports, and theirs, replaced by what `find` answers.
 * `src` is a block's attribute: an import ahead of the root's first line.
 */
export function joinTheory(
  root: string,
  find: (src: string) => string | null,
  src?: string,
): JoinedTheory {
  const files: JoinedFile[] = [];
  const missing: MissingImport[] = [];
  const reached = new Set<string>();
  const segments: Segment[] = [];
  let out = "";

  const join = (
    text: string,
    file: string | null,
    importedAt: number,
  ): void => {
    const take = (from: number, to?: number): void => {
      segments.push({
        file,
        rootStart: file === null ? from : importedAt,
        start: out.length,
      });
      out += text.slice(from, to);
    };
    let from = 0;

    for (const { importSpan, path } of importsOf(text)) {
      const rootOffset = file === null ? importSpan.start : importedAt;

      take(from, importSpan.start);
      from = importSpan.end;

      if (reached.has(path)) {
        const at = files.findIndex((one) => one.src === path);
        const before = files[at];

        // Named by the root too, which is what `via` is asked about.
        if (file === null && before !== undefined) {
          files[at] = { ...before, via: null };
        }

        continue;
      }

      reached.add(path);

      const found = find(path);

      if (found === null) {
        missing.push({ rootOffset, src: path, via: file });
        continue;
      }

      // On lines of its own: an annotation is read by the line, and a file
      // may end in a comment with no newline after it.
      out += out === "" || out.endsWith("\n") ? "" : "\n";
      join(found, path, rootOffset);
      out += out.endsWith("\n") ? "" : "\n";
      files.push({ src: path, text: found, via: file });
    }

    take(from);
  };

  if (src !== undefined) {
    const found = find(src);

    reached.add(src);

    if (found === null) {
      missing.push({ rootOffset: -1, src, via: null });
    } else {
      join(found, src, -1);
      out += root === "" ? "" : "\n";
      files.push({ src, text: found, via: null });
    }
  }

  join(root, null, 0);

  return { files, missing, segments, text: out };
}

/**
 * The file an offset in the joined text lies in (`null` for the root), and
 * the offset in the root to report it at: its own, or that of the import
 * that brought the file in, which is -1 for a `src`.
 */
export function locate(
  joined: JoinedTheory,
  offset: number,
): { readonly file: string | null; readonly rootOffset: number } {
  let segment: Segment | undefined;

  for (const one of joined.segments) {
    if (one.start <= offset) {
      segment = one;
    }
  }

  if (segment === undefined) {
    return { file: null, rootOffset: 0 };
  }

  return {
    file: segment.file,
    rootOffset:
      segment.file === null
        ? segment.rootStart + (offset - segment.start)
        : segment.rootStart,
  };
}
