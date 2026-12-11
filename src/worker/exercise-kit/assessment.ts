import type {
  AnswerEnvelope,
  AnswerNormalizationResult,
  ExerciseAnswerReview,
  ExerciseDiagnostic,
  NormalizedAnswer,
} from "../domain/content";
import type { JsonValue } from "../domain/json";
import type { Translator } from "../i18n/translator";

/**
 * Shared, DOM-free assessment helpers used by the per-type exercise classes in
 * `src/worker/exercises/<type>/assessment.ts`. A leaf module: it must not
 * depend on the registry or any per-type class — the kit rule, and also what
 * lets it be imported before the registry is built.
 */

export function diagnostic(
  code: string,
  message: string,
  path?: readonly (number | string)[],
): ExerciseDiagnostic {
  if (path === undefined) {
    return { code, message };
  }

  return { code, message, path };
}

export function sameSet(
  first: readonly string[],
  second: readonly string[],
): boolean {
  if (first.length !== second.length) {
    return false;
  }

  const values = new Set(first);

  return second.every((value) => values.has(value));
}

/**
 * A plain object, not an array. The `JsonValue` overload is for the answer
 * guards, whose envelope data is already JSON; the `unknown` one is for the
 * `publicData` guards, which read what a stored artifact or a hydration
 * payload happens to carry.
 */
export function isObject(
  value: JsonValue,
): value is Record<string, JsonValue>;
export function isObject(value: unknown): value is Record<string, unknown>;
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The exercise's prompt as its author wrote it, rendered and sanitized at
 * compile time. Every type keeps it in its public data as `promptHtml` (a
 * contract test pins that), so pages that show an exercise outside its
 * lesson, like the student results page, can read it without asking the type.
 * Null where stored public data has no prompt, or an empty one.
 */
export function exercisePromptHtml(publicData: JsonValue): string | null {
  if (!isObject(publicData)) {
    return null;
  }

  const prompt = publicData.promptHtml;

  return typeof prompt === "string" && prompt.trim().length > 0
    ? prompt
    : null;
}

export function isStringArray(value: JsonValue): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

export function isTextAnswerData(
  value: JsonValue,
): value is { text: string } {
  return isObject(value) && typeof value.text === "string";
}

/**
 * The text a text type puts back in its field: the recorded answer's, or none
 * where there is no answer or it is not a text answer's shape.
 */
export function recordedText(answer: JsonValue | null | undefined): string {
  return answer !== undefined && isTextAnswerData(answer) ? answer.text : "";
}

export function normalizeText(value: string): string {
  return value.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

/**
 * Read a text type's answer, its line endings made one kind and then `clean`ed
 * however the type likes before it is stored.
 */
export function normalizeTextAnswer(
  envelope: AnswerEnvelope,
  expected: { readonly kind: string; readonly schemaVersion: number },
  clean: (text: string) => string = (text) => text,
): AnswerNormalizationResult {
  if (envelope.kind !== expected.kind) {
    return {
      diagnostics: [
        diagnostic(
          "wrong_answer_kind",
          `Expected answer kind ${expected.kind}.`,
          ["kind"],
        ),
      ],
      ok: false,
      reason: "wrong-kind",
    };
  }

  if (envelope.schemaVersion !== expected.schemaVersion) {
    return {
      diagnostics: [
        diagnostic(
          "unsupported_answer_schema_version",
          "The answer schema version is not supported.",
          ["schemaVersion"],
        ),
      ],
      ok: false,
      reason: "schema-invalid",
    };
  }

  if (!isTextAnswerData(envelope.data)) {
    return {
      diagnostics: [
        diagnostic("invalid_answer_text", "A text answer is required.", [
          "data",
          "text",
        ]),
      ],
      ok: false,
      reason: "schema-invalid",
    };
  }

  return {
    answer: {
      data: { text: clean(normalizeText(envelope.data.text)) },
      kind: expected.kind,
      schemaVersion: expected.schemaVersion,
    },
    ok: true,
  };
}

export function textAnswerReview(
  answer: NormalizedAnswer,
  i18n: Translator,
): ExerciseAnswerReview {
  const data = answer.data;
  const text = isTextAnswerData(data) ? data.text : "";

  return {
    details: [{ label: i18n.t("Response"), value: text }],
    summary: text.length === 0 ? i18n.t("Empty response") : text,
  };
}

export function htmlToText(value: string): string {
  return value
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replaceAll(/\s+/g, " ")
    .trim();
}
