import type {
  CompiledContentArtifact,
  ContentRevision,
} from "../../domain/content";
import type { AppId } from "../../domain/ids";
import type { JsonValue } from "../../domain/json";
import {
  type ManifestEntry,
  manifestEntry,
} from "../../domain/random-blocks";
import { withSystemSources } from "../../exercise-kit/systems/join";
import { deferred } from "../../i18n/deferred";
import type { Translator } from "../../i18n/translator";
import { AppHttpError } from "../errors";
import type { ManifestPointsRow } from "../stores";
import type { CompiledTheoryArtifact } from "./mm0";

/**
 * A stored artifact that cannot be read, with the diagnosis attached.
 *
 * The two messages say different things on purpose, and this is the one error
 * class where that difference is the point. `Error.message` — what the JSON
 * envelope and the log line carry — names the revision and the defect, because
 * the only people who can act on this are the author who can save the source
 * again and the operator reading the log, and neither can act on "something
 * went wrong". {@link localize} is a sentence for whoever happened to open the
 * page, in their language, with no identifiers in it.
 *
 * That is why the diagnosis is a plain literal rather than a {@link deferred}
 * message, and so why this class is absent from the constructor table in
 * `tests/error-messages.test.ts`: the literal is not prose a reader is shown.
 * The prose a reader is shown is the override, and that test pins it.
 */
export class ContentArtifactError extends AppHttpError {
  constructor(
    readonly revisionId: string,
    /** English, for an operator: what about the artifact could not be read. */
    readonly defect: string,
  ) {
    super(
      500,
      "invalid_content_artifact",
      `Content revision ${revisionId} holds an unreadable artifact: ${defect}`,
    );
    this.name = "ContentArtifactError";
  }

  override localize(i18n: Translator): string {
    return i18n.t(
      "This content could not be read. Its saved form does not match what the compiler produces — saving the source again should repair it.",
    );
  }
}

function unreadable(revisionId: string, defect: string): never {
  throw new ContentArtifactError(revisionId, defect);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The checks on a manifest item that a score depends on, in one place so
 * that the two ways of reading a manifest — the whole-artifact parse below
 * and the SQL projection {@link parseManifestPoints} reads — cannot come to
 * accept different items. `at` is the item's index, for the diagnosis.
 */
function manifestPoints(
  revisionId: string,
  at: number,
  item: {
    readonly blockId: unknown;
    readonly blockTitle: unknown;
    readonly id: unknown;
    readonly nominalPoints: unknown;
    readonly title: unknown;
  },
): ManifestEntry {
  if (typeof item.id !== "string") {
    unreadable(revisionId, `manifest item ${at} has no string \`id\``);
  }

  // Not decoration: this number is summed into the `scoreMaximum` of the
  // gradebook column an LMS creates from a deep link, and into the
  // denominator every score is reported against. A missing one read as zero
  // for a while, which is indistinguishable from an ungraded exercise.
  if (
    typeof item.nominalPoints !== "number" ||
    !Number.isFinite(item.nominalPoints)
  ) {
    unreadable(
      revisionId,
      `manifest item "${item.id}" has no numeric \`nominalPoints\``,
    );
  }

  return {
    block:
      typeof item.blockId !== "string"
        ? null
        : {
            id: item.blockId,
            ...(typeof item.blockTitle === "string"
              ? { title: item.blockTitle }
              : {}),
          },
    id: item.id,
    nominalPoints: item.nominalPoints,
    title: typeof item.title === "string" ? item.title : null,
  };
}

/**
 * The manifest points of an artifact already in hand — what a caller that
 * has just parsed the revision can give the gradebook instead of letting it
 * project the same column again (`GradebookService.refreshStudentAssignmentScore`).
 * The items passed {@link manifestPoints} in the parse, so this only reshapes.
 */
export function manifestPointsOf(
  artifact: CompiledContentArtifact,
): ManifestEntry[] {
  return artifact.manifest.map(manifestEntry);
}

/**
 * Each revision's manifest points, from the rows `ContentStore.listManifestPoints`
 * projects out of the stored artifacts — keyed by revision id, in manifest
 * order. A revision the store returned no rows for is absent, and it is the
 * caller's to say whether that is a missing revision.
 *
 * This is the one read of `compiled_json` that does not go through
 * {@link parseContentArtifact}, and it exists because a gradebook needs three
 * fields of every lesson in a course and the artifacts run to a megabyte. It
 * is held to the parse's standard the same way: the manifest must be an array
 * and every item must pass {@link manifestPoints}, or the revision is reported
 * unreadable by name, exactly as the parse would report it.
 */
export function parseManifestPoints(
  rows: readonly ManifestPointsRow[],
): Map<AppId, ManifestEntry[]> {
  const byRevision = new Map<AppId, { at: number; item: ManifestEntry }[]>();

  for (const row of rows) {
    if (row.manifestType !== "array") {
      unreadable(row.revisionId, "`manifest` is missing or is not an array");
    }

    const items = byRevision.get(row.revisionId) ?? [];

    byRevision.set(row.revisionId, items);

    // The placeholder row of an empty manifest: the revision exists and has
    // no exercises, which is a lesson of prose and a legitimate thing to be.
    if (row.position === null) {
      continue;
    }

    items.push({
      at: row.position,
      item: manifestPoints(row.revisionId, row.position, {
        blockId: row.blockId,
        blockTitle: row.blockTitle,
        id: row.exerciseId,
        nominalPoints: row.nominalPoints,
        title: row.title,
      }),
    });
  }

  return new Map(
    [...byRevision].map(([revisionId, items]) => [
      revisionId,
      items.sort((left, right) => left.at - right.at).map(({ item }) => item),
    ]),
  );
}

function describe(value: unknown): string {
  if (Array.isArray(value)) {
    return "an array";
  }

  return value === null ? "null" : `a ${typeof value}`;
}

/**
 * Read a stored artifact, or say what is wrong with it.
 *
 * Every path that takes a `compiled` column out of the database and treats it
 * as a {@link CompiledContentArtifact} comes through here. Before this there
 * were four converters — two bare `as unknown as` casts and two that checked
 * only that `manifest` was an array — so one bad row was a silent cast on one
 * route, an anonymous 500 on another, and an unhandled `TypeError` on a third,
 * none of them naming the revision.
 *
 * What it checks is not the compiler's schema; it is the set of invariants
 * whose violation is a failure someone has actually had. Being stricter than
 * that would start rejecting artifacts that render perfectly well, which is a
 * migration decision and does not belong at a read boundary.
 */
export function parseContentArtifact(
  compiled: JsonValue,
  revisionId: string,
): CompiledContentArtifact {
  if (!isObject(compiled)) {
    unreadable(revisionId, `the artifact is ${describe(compiled)}`);
  }

  const document = compiled.document;

  if (!isObject(document) || !Array.isArray(document.nodes)) {
    unreadable(revisionId, "`document.nodes` is missing or is not an array");
  }

  const manifest = compiled.manifest;

  if (!Array.isArray(manifest)) {
    unreadable(revisionId, "`manifest` is missing or is not an array");
  }

  const declared = new Set<string>();

  for (const [at, item] of manifest.entries()) {
    if (!isObject(item)) {
      unreadable(revisionId, `manifest item ${at} has no string \`id\``);
    }

    const block = isObject(item.randomBlock) ? item.randomBlock : {};

    declared.add(
      manifestPoints(revisionId, at, {
        blockId: block.id,
        blockTitle: block.title,
        id: item.id,
        nominalPoints: item.nominalPoints,
        title: item.title,
      }).id,
    );
  }

  for (const [at, node] of document.nodes.entries()) {
    if (!isObject(node) || typeof node.kind !== "string") {
      unreadable(revisionId, `document node ${at} has no string \`kind\``);
    }

    if (node.kind !== "exercise") {
      continue;
    }

    if (typeof node.exerciseId !== "string") {
      unreadable(
        revisionId,
        `exercise node ${at} has no string \`exerciseId\``,
      );
    }

    if (!isObject(node.render) || typeof node.render.assetId !== "string") {
      unreadable(revisionId, `exercise node ${at} has no \`render.assetId\``);
    }

    // The invariant that fails silently, and the reason this parse exists at
    // all rather than a `manifest`-is-an-array check. An exercise the manifest
    // does not declare still renders — the document node carries its own
    // markup — but nothing downstream knows it is there: it is worth no
    // points, and it asks for no client bundle, so the custom element never
    // upgrades and its inputs stay disabled. A reader gets a question they
    // cannot answer, with no error in the browser or the log. The compiler
    // emits the node and its manifest item together, so an artifact where the
    // two disagree was not written by the compiler.
    if (!declared.has(node.exerciseId)) {
      unreadable(
        revisionId,
        `exercise "${node.exerciseId}" is in the document but not in the manifest`,
      );
    }
  }

  if (compiled.css !== undefined && typeof compiled.css !== "string") {
    unreadable(revisionId, "`css` is present but is not a string");
  }

  if (
    compiled.cssHrefs !== undefined &&
    (!Array.isArray(compiled.cssHrefs) ||
      compiled.cssHrefs.some((href) => typeof href !== "string"))
  ) {
    unreadable(
      revisionId,
      "`cssHrefs` is present but is not an array of strings",
    );
  }

  if (
    compiled.cssReset !== undefined &&
    typeof compiled.cssReset !== "boolean"
  ) {
    unreadable(revisionId, "`cssReset` is present but is not a boolean");
  }

  // Checked because the join below reads it, and an entry that is not the
  // shape it expects would leave a widget silently textless — the same class
  // of failure as the manifest check above, which is what this parse is for.
  if (compiled.systems !== undefined) {
    if (!isObject(compiled.systems)) {
      unreadable(
        revisionId,
        `\`systems\` is present but is ${describe(compiled.systems)}`,
      );
    }

    for (const [name, system] of Object.entries(compiled.systems)) {
      if (typeof system !== "string") {
        unreadable(revisionId, `system "${name}" is not MM0 text`);
      }
    }
  }

  // The one place a stored artifact becomes a usable one: the table holds a
  // single copy of each system's text, and every consumer downstream — grading,
  // review, the server renderers — reads a `publicData` that already has its
  // own copy spliced in. See `exercise-kit/systems/join.ts`.
  return withSystemSources(compiled as unknown as CompiledContentArtifact);
}

/** {@link parseContentArtifact} over a revision, which knows its own id. */
export function contentArtifactFromRevision(
  revision: ContentRevision,
): CompiledContentArtifact {
  return parseContentArtifact(revision.compiled, revision.id);
}

function isStringArray(value: unknown): boolean {
  return (
    Array.isArray(value) && value.every((one) => typeof one === "string")
  );
}

/** What each file of a theory lists, here and in `imported`. */
const THEORY_FILE_FIELDS = [
  "axioms",
  "definitions",
  "sorts",
  "terms",
] as const;

/**
 * The same boundary for the other kind of artifact: what an `mm0` revision
 * stored about itself when it was saved.
 *
 * Separate from {@link parseContentArtifact} rather than a branch inside it,
 * because the two answer different questions and every caller already knows
 * which one it is asking — a document route wants a document, and a theory
 * summary is not a degenerate one. What they share is the failure: an
 * unreadable row names itself in the log and apologizes in prose, and the
 * repair is the same, saving the source again.
 */
export function parseTheoryArtifact(
  compiled: JsonValue,
  revisionId: string,
): CompiledTheoryArtifact {
  if (!isObject(compiled)) {
    unreadable(revisionId, `the artifact is ${describe(compiled)}`);
  }

  if (compiled.kind !== "mm0") {
    unreadable(
      revisionId,
      `\`kind\` is ${describe(compiled.kind)}, not "mm0"`,
    );
  }

  for (const field of THEORY_FILE_FIELDS) {
    if (!isStringArray(compiled[field])) {
      unreadable(revisionId, `\`${field}\` is not an array of strings`);
    }
  }

  if (
    compiled.imported !== undefined &&
    !(
      Array.isArray(compiled.imported) &&
      compiled.imported.every(
        (file) =>
          isObject(file) &&
          typeof file.src === "string" &&
          THEORY_FILE_FIELDS.every((field) => isStringArray(file[field])),
      )
    )
  ) {
    unreadable(revisionId, "`imported` is not a list of files and rules");
  }

  if (
    compiled.signatures !== undefined &&
    !(
      isObject(compiled.signatures) &&
      Object.values(compiled.signatures).every(
        (text) => typeof text === "string",
      )
    )
  ) {
    unreadable(revisionId, "`signatures` is not a table of declarations");
  }

  for (const field of ["aliases", "notations"] as const) {
    const names = compiled[field];

    if (
      names !== undefined &&
      !(isObject(names) && Object.values(names).every(isStringArray))
    ) {
      unreadable(revisionId, `\`${field}\` is not a table of names`);
    }
  }

  if (
    compiled.undeclared !== undefined &&
    !isStringArray(compiled.undeclared)
  ) {
    unreadable(revisionId, "`undeclared` is not an array of strings");
  }

  if (
    compiled.sentenceSort !== null &&
    typeof compiled.sentenceSort !== "string"
  ) {
    unreadable(revisionId, "`sentenceSort` is neither a string nor null");
  }

  return compiled as unknown as CompiledTheoryArtifact;
}

/** {@link parseTheoryArtifact} over a revision, which knows its own id. */
export function theoryArtifactFromRevision(
  revision: ContentRevision,
): CompiledTheoryArtifact {
  return parseTheoryArtifact(revision.compiled, revision.id);
}
