import type { CompiledSystemOrigins } from "../../domain/content";
import { mm0Meaning } from "./mm0-text";

const HASH_ALGORITHM = "SHA-256";

function hex(bytes: Uint8Array): string {
  return [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function stableValue(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map(stableValue).join(",")}]`;
  }

  const object = value as Record<string, unknown>;
  const entries = Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableValue(object[key])}`);

  return `{${entries.join(",")}}`;
}

export function stableJson(value: unknown): string {
  return stableValue(value);
}

export async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest(HASH_ALGORITHM, encoded);

  return hex(new Uint8Array(digest));
}

export async function sha256Id(value: string): Promise<string> {
  return `sha256:${await sha256Hex(value)}`;
}

/**
 * The hash of a piece of MM0 text: an MM0 revision's `contentHash`, and the
 * hash a lesson records for each hosted theory it froze. One function
 * so the two cannot disagree — a lesson's record of a hosted theory is checked
 * against that theory's later revisions by comparing exactly these strings.
 */
export function mm0TextHash(text: string): Promise<string> {
  return sha256Id(`mm0-v1\n${text}`);
}

/**
 * The hash a lesson records for a built-in theory it froze, once per isolate.
 * Of the file's {@link mm0Meaning}, not its text, so that rewording a comment
 * in a shipped theory does not call every lesson on it out of date; a hosted
 * theory keeps {@link mm0TextHash}, which is how its later revisions are found.
 *
 * The built-ins are in the module graph and cannot change while it runs, so
 * the compiler recording a lesson's origins and the outdated-theory check
 * comparing them hash each file once between them. Keyed by address, and for
 * built-ins only: a hosted theory's text is not the caller's to keep for the
 * isolate's life.
 */
const builtInHashes = new Map<string, Promise<string>>();

export function builtInTheoryHash(
  src: string,
  text: string,
): Promise<string> {
  let hash = builtInHashes.get(src);

  if (hash === undefined) {
    hash = sha256Id(`mm0-meaning-v1\n${mm0Meaning(text)}`);
    builtInHashes.set(src, hash);
  }

  return hash;
}

/**
 * The version of what saving a lesson produces from its source. Raise it when
 * a change to the compiler should reach lessons already saved — new markup
 * in the stored document, a changed manifest, a fixed diagnostic — and a
 * lesson saved before the change can then be saved again, unchanged, to take
 * it up. Without it the save is refused as a duplicate of the revision built
 * by the old compiler, and the author's only way through is a meaningless edit.
 *
 * Leave it alone for a change that reaches stored lessons without a re-save
 * (rendering, grading, anything read from the artifact at request time): a
 * raised version invites every author to make a new revision of every lesson,
 * which is only worth it when that revision would differ.
 */
export const LESSON_COMPILER_VERSION = 1;

/**
 * A lesson revision's `contentHash`: over its source, the compiler version
 * that built it, and the origins of the theories it froze when there are any.
 *
 * The source alone would refuse two saves that genuinely differ. The same
 * source compiled against a changed `forallx-calgary` is a different lesson —
 * its proofs are graded against other rules — and so is the same source
 * compiled by a compiler that now emits something new. Saving is how an author
 * takes up either change, so neither may be refused as a duplicate.
 */
export function lessonContentHash(
  sourceText: string,
  origins: CompiledSystemOrigins,
  compilerVersion: number = LESSON_COMPILER_VERSION,
): Promise<string> {
  const text = `carnap-markdown-v1\n${sourceText}\n\u0000compiler ${compilerVersion}`;

  return sha256Id(
    Object.keys(origins).length === 0
      ? text
      : `${text}\n\u0000${stableJson(origins)}`,
  );
}
