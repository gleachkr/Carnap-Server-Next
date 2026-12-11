/**
 * A theory read together with the files it imports: finding them, joining
 * them (`logic/theories/join.ts`), and saying what went wrong at a line the
 * author wrote. Shared by an `aufbau-mm0` block and a saved theory.
 */

import type { Diagnostic } from "@aufbau/syntax";
import type {
  CompiledSystemOrigins,
  SystemOrigin,
} from "../../domain/content";
import type { TheoryResolver } from "../../logic/theories";
import { BUILT_IN_THEORY_PATHS, theoryByPath } from "../../logic/theories";
import {
  importsOf,
  type JoinedFile,
  type JoinedTheory,
  joinTheory,
  locate,
} from "../../logic/theories/join";
import { type CompilerDiagnostic, diagnostic } from "./diagnostics";
import { builtInTheoryHash, mm0TextHash } from "./hash";

/**
 * The 1-based line an offset falls on. The library spans in UTF-16 offsets
 * because it parses formulas out of the middle of things; the editor's gutter
 * counts lines, and this is the whole of the conversion.
 */
export function lineAt(source: string, offset: number): number {
  let line = 1;

  for (let at = 0; at < offset && at < source.length; at += 1) {
    if (source[at] === "\n") {
      line += 1;
    }
  }

  return line;
}

/**
 * One library complaint, as an author sees it — shared with the `aufbau-mm0`
 * block inside a lesson, which reads its composed source the same way and
 * reports at the author's own line.
 *
 * The library's own sentence is quoted rather than translated, which is the
 * one place this path is worse than the markdown compiler's. Carnap adopted
 * the library's *formula* sentences into its catalog because a student reads
 * those; a spec-validation sentence is read by the instructor writing the
 * spec, there are dozens of them, and they name MM0 machinery ("notation",
 * "precedence", "coercion") that has no plainer wording to be translated
 * into. The frame around it is translated, so the reader at least knows what
 * they are being told and where.
 *
 * **One id is worded rather than quoted.** `delimiter_unreachable_name` is
 * what an author gets for declaring an ordinary multi-character predicate —
 * `term Cube (sq: seq): wff;` against forallx, whose lexicon letters are all
 * delimiters — and the library cannot name the repair, because whether `Cube`
 * was meant to be one word is a fact about this spec rather than about MM0.
 * Carnap can say it, so it does: the whole complaint is otherwise a true
 * statement about segmentation that leaves the reader nowhere to go.
 */
export function libraryDiagnostic(
  line: number,
  one: Diagnostic,
  file: string | null = null,
): CompilerDiagnostic {
  // In a file the author imported, so the address is the first thing to say.
  if (file !== null) {
    return diagnostic(
      line,
      `mm0_${one.id}`,
      "“{file}” does not read here: {reason}",
      { params: { file, reason: one.message }, severity: one.severity },
    );
  }

  if (one.id === "delimiter_unreachable_name") {
    return diagnostic(
      line,
      `mm0_${one.id}`,
      "This MM0 does not read: the delimiters split “{name}” into {chunks}, so nothing anyone types can be read as it. Declare it whole by adding a line reading: --| @syntax delimiter $ {name} $",
      {
        params: {
          chunks: one.params.chunks ?? "",
          name: one.params.name ?? "",
        },
        severity: one.severity,
      },
    );
  }

  return diagnostic(
    line,
    `mm0_${one.id}`,
    "This MM0 does not read: {reason}",
    {
      params: { reason: one.message },
      severity: one.severity,
    },
  );
}

/** An address that is anything but a path on this site: a scheme, or `//host`. */
const ELSEWHERE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** How many files one theory may pull in, each a database read or a fetch. */
const MAX_IMPORTED_FILES = 64;

/**
 * Read a theory with everything it imports.
 *
 * Built-ins answer first, from the module graph, so a lesson on shipped
 * theories compiles with no server anywhere. `resolve` answers for the rest
 * as whoever is asking, however deep the import: a shared theory that
 * imports a private one does not let anyone read it.
 */
export async function loadTheory(
  source: string,
  resolve: TheoryResolver | undefined,
  src?: string,
): Promise<JoinedTheory> {
  const found = new Map<string, string | null>();
  let wanted = [
    ...(src === undefined ? [] : [src]),
    ...importsOf(source).map((one) => one.path),
  ];

  while (wanted.length > 0 && found.size < MAX_IMPORTED_FILES) {
    const asked = [...new Set(wanted)].filter((path) => !found.has(path));
    const texts = await Promise.all(
      asked
        .slice(0, MAX_IMPORTED_FILES - found.size)
        .map(
          async (path): Promise<[string, string | null]> => [
            path,
            ELSEWHERE.test(path)
              ? null
              : (theoryByPath(path) ?? (await resolve?.(path)) ?? null),
          ],
        ),
    );

    for (const [path, text] of texts) {
      found.set(path, text);
    }

    wanted = texts.flatMap(([, text]) =>
      text === null ? [] : importsOf(text).map((one) => one.path),
    );
  }

  return joinTheory(source, (path) => found.get(path) ?? null, src);
}

/** What to tell the author about the files a theory could not find. */
export function missingImports(
  joined: JoinedTheory,
  lineOf: (rootOffset: number) => number,
): CompilerDiagnostic[] {
  // Past the limit every file left is missing, and naming each would bury it.
  if (joined.files.length + joined.missing.length >= MAX_IMPORTED_FILES) {
    return [
      diagnostic(
        lineOf(joined.missing[0]?.rootOffset ?? 0),
        "too_many_imports",
        "This theory imports too many files.",
      ),
    ];
  }

  return joined.missing.map(({ rootOffset, src, via }) => {
    const line = lineOf(rootOffset);

    if (ELSEWHERE.test(src)) {
      return diagnostic(
        line,
        "remote_theory_src",
        "“{path}” is not a path this site serves. A theory kept somewhere else is not supported yet.",
        { params: { path: src } },
      );
    }

    return via === null
      ? diagnostic(
          line,
          "unknown_theory_src",
          "No theory is served at “{path}”. This site ships: {available}. A theory of your own is at the address on its revision page.",
          {
            params: {
              available: BUILT_IN_THEORY_PATHS.join(", "),
              path: src,
            },
          },
        )
      : diagnostic(
          line,
          "unreadable_import",
          "“{file}” imports “{path}”, which is not a theory you can read.",
          { params: { file: via, path: src } },
        );
  });
}

/**
 * The library's complaints about a joined text, each at the author's own
 * line: for one inside an imported file, the import that brought it. An
 * imported file's warnings are not for whoever imports it.
 */
export function joinedDiagnostics(
  joined: JoinedTheory,
  complaints: readonly Diagnostic[],
  lineOf: (rootOffset: number) => number,
): CompilerDiagnostic[] {
  return complaints.flatMap((one) => {
    const { file, rootOffset } = locate(joined, one.span.start);

    return file !== null && one.severity === "warning"
      ? []
      : [libraryDiagnostic(lineOf(rootOffset), one, file)];
  });
}

/**
 * The addresses a theory was read from, as a revision records them. One
 * reached both ways counts as named by the author, who can then change it.
 */
export async function theoryOrigins(
  files: readonly JoinedFile[],
): Promise<CompiledSystemOrigins> {
  const origins: Record<string, SystemOrigin> = {};

  for (const { src, text, via } of files) {
    if (origins[src] !== undefined && via !== null) {
      continue;
    }

    origins[src] = {
      hash:
        theoryByPath(src) === null
          ? await mm0TextHash(text)
          : await builtInTheoryHash(src, text),
      src,
      ...(via === null ? {} : { via }),
    };
  }

  return origins;
}
