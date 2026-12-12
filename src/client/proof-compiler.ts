import type { CompileResult, LoadedCompiler } from "@aufbau/compiler";
import type { RuleClash } from "../worker/exercise-kit/proof/rule-shape";

/**
 * The one Aufbau compiler a page gets, and the one place its language is chosen.
 *
 * Six callers want a compiler — the four proof widgets, the translation
 * widget's equivalence check and the author preview — and they all want the
 * *same* one. The wasm is ~5 MB; the browser caches the
 * download, but a page holding a linear proof and a Fitch proof used to
 * instantiate two modules because each widget memoized its own.
 *
 * Sharing it is also what makes the locale answerable. `set_locale` is a
 * property of the instance rather than of a compile, so two holders wanting
 * different languages would leave whichever loaded first in charge; with one
 * instance the question has one answer.
 */

const COMPILER_WASM_URL = "/assets/aufbau-compiler.wasm";

let compilerPromise: Promise<LoadedCompiler> | null = null;

/**
 * The language the engine words its diagnostics in: the document's own, which
 * the server set from the viewer's locale — `layout.tsx` for app pages,
 * `content-document.tsx` for the frame an exercise renders inside.
 *
 * Read off the document rather than out of an exercise's hydration payload
 * because the instance is per page and the payload is per exercise: two
 * exercises on one page must not be able to disagree about this, and reading the
 * document is what makes that unrepresentable rather than merely unlikely.
 *
 * A tag the engine has no catalog for leaves it in English rather than failing —
 * upstream's rule, not ours, and the one that decides what our `en-XA`
 * pseudolocale gets. That is the right answer for a pseudolocale: its job is to
 * show which text we have not translated, and the compiler's prose is not ours.
 *
 * Exported so a test can check the answer without instantiating five megabytes
 * of wasm to read one string back out of it.
 */
export function proofCompilerLocale(): string | undefined {
  const lang = document.documentElement.lang.trim();

  return lang === "" ? undefined : lang;
}

/**
 * Load the compiler, instantiating it at most once per page.
 *
 * A failed load is deliberately *not* remembered: the import is lazy, so the
 * first attempt happens on the first edit, and a network blip there would
 * otherwise leave the widget unable to compile for the rest of the session.
 * Callers report the failure to the reader and try again on the next edit.
 */
export function loadProofCompiler(): Promise<LoadedCompiler> {
  if (compilerPromise === null) {
    const locale = proofCompilerLocale();

    compilerPromise = import("@aufbau/compiler")
      .then((module) =>
        // Spread rather than `locale: proofCompilerLocale()`, because under
        // `exactOptionalPropertyTypes` an explicit `undefined` is not the same
        // as an absent key — and absent is what "let the engine keep its
        // default" means here.
        module.loadCompiler({
          ...(locale === undefined ? {} : { locale }),
          wasmUrl: COMPILER_WASM_URL,
        }),
      )
      .catch((error: unknown) => {
        compilerPromise = null;

        throw error;
      });
  }

  return compilerPromise;
}

/**
 * One diagnostic of a compile, as the widgets read it: the engine's record
 * with the fields they use typed, and everything else left where it was.
 */
export interface CompileDiagnostic {
  /** The engine's own code for the diagnostic (`SorryLine`, `MissingBinder`…). */
  readonly error?: string;
  /** The engine's headline for it, and only that: see {@link headline}. */
  readonly message?: string;
  /** The rule a problem is about: one a line cited and does not fit (see
   *  {@link isRuleMisfit}), so the widget can show the rule's shape
   *  (`exercise-kit/proof/rule-shape.ts`), or one whose restriction a name
   *  breaks (`DepViolation`). The engine's own name for it, the axiom, not
   *  the alias the student wrote. */
  readonly rule?: string;
  /** Where the match against `rule` broke, on a line it does not fit: the
   *  rule's conclusion, or its hypothesis at this 0-based position (see
   *  `clashOf`). */
  readonly clash?: RuleClash;
  /** The name a rule's restriction is about (`DepViolation`, or
   *  `AlphaRewriteSearchFailed` where the rule may rename): ∀I's
   *  eigenvariable, say, which occurs where the rule forbids it. The engine's
   *  text for the term the rule's bound variable was given. */
  readonly name?: string;
  readonly severity: "error" | "info" | "warning";
  /** The label of the proof line it is about, where it is about one. */
  readonly lineLabel?: string;
  /** UTF-8 byte offsets into the proof text the engine was handed. */
  readonly spanEnd?: number;
  readonly spanStart?: number;
  /** The token a math string held that nothing declares, where the engine
   *  says which (`UnknownMathToken`): an undeclared name, or a variable its
   *  theorem forgot to bind. Carried apart from `message`, which keeps only
   *  the headline and so loses it. */
  readonly token?: string;
}

/**
 * What a compile established, read the way a proof exercise needs to read it.
 *
 * `certificate` is the MMB when — and only when — it proves the goal: a
 * compile that admits a line with `sorry!` still returns `ok` and an MMB, but
 * that MMB carries a `Sorry` instruction the verifier refuses, so handing it to
 * the server would only turn a green mark here into a red one there. A student
 * proof never scores with an admitted line, whatever the exercise allows.
 *
 * What the student is *told* about one is the exercise's call. By default an
 * admitted line is a problem at that line, and the engine's warning is
 * promoted to say so; `admitted` stays false, because to that exercise the
 * line is an error like any other and gets an error's treatment. With
 * `allowSorry` the warning stays a warning, listed in `problems` with its
 * severity intact, and `admitted` says the proof is one of those: every line
 * checks except the ones the student has admitted. Since
 * `@aufbau/compiler@0.0.17` a compile checks past a failed line, so an
 * admission can come back beside real errors; that proof is not one whose
 * other lines check, and `admitted` stays false for it.
 *
 * Every other warning is dropped. Since `@aufbau/compiler@0.0.9` a clean
 * compile carries its warnings, and the ones the engine has are not about the
 * student's proof: `AmbiguousAcuiMatch` says the hidden context binders of a
 * slack sequent rule could be split more than one way (they can; any split
 * proves the line), and the `Unused…`/`Unknown…` family is about the theory
 * and goal, which the instructor wrote. Underlining a correct line for either
 * is noise the student cannot act on.
 */
export interface CompileVerdict {
  /** Whether the proof stands only by admitting lines with `sorry!`, where
   *  the exercise allows it. */
  readonly admitted: boolean;
  readonly certificate: Uint8Array | null;
  /** The diagnostics a student should see, errors first as the engine lists them. */
  readonly problems: readonly CompileDiagnostic[];
}

export interface CompileReadOptions {
  /** The exercise's `allow-sorry`: an admitted line is a warning, not an error. */
  readonly allowSorry?: boolean;
}

const ADMITTED_LINE = "SorryLine";

/**
 * A step written `?` (engine 0.0.20): a goal still to be proved. The engine
 * reports it as a warning and writes no MMB, so dropped like the others it
 * would leave a failed compile with nothing to say why; it is shown as the
 * line's error instead.
 */
const OPEN_GOAL = "OpenGoal";

/**
 * The engine's codes for work that is not done, as against work that is wrong:
 * a proof with no steps, one whose last step is not the goal, and a step still
 * to be proved. None is drawn as an error on a line (#551). The text ending
 * where the student stopped is not a claim that it is finished, so a squiggle
 * there would be marking them down for the proof being half-written, which is
 * what every proof is on its way to being right. The correctness mark says it
 * instead, as `unfinished`.
 */
const UNFINISHED_CODES: ReadonlySet<string | undefined> = new Set([
  "EmptyProofBlock",
  "FinalLineMismatch",
  OPEN_GOAL,
]);

/** Whether `problem` says the proof is unfinished rather than wrong. */
export function isUnfinished(problem: CompileDiagnostic): boolean {
  return UNFINISHED_CODES.has(problem.error);
}

/**
 * The certificate as the answer carries it. The MMB is bytes; the answer is
 * JSON, and the worker's verifier decodes this before it verifies.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function utf8Length(codePoint: number): number {
  if (codePoint < 0x80) {
    return 1;
  }
  if (codePoint < 0x800) {
    return 2;
  }
  if (codePoint < 0x10000) {
    return 3;
  }
  return 4;
}

/**
 * A UTF-8 byte offset into `text`, as the engine reports its spans, as the
 * index of the same position in the JS string — which counts UTF-16 units,
 * so a `∀` is three of the one and one of the other.
 */
export function byteToCharIndex(text: string, byteOffset: number): number {
  let bytes = 0;
  let index = 0;
  for (const char of text) {
    if (bytes >= byteOffset) {
      break;
    }
    bytes += utf8Length(char.codePointAt(0) ?? 0);
    index += char.length;
  }
  return index;
}

/**
 * The first line of an engine message. The engine prints its diagnostic's
 * context under the headline — `theorem: g`, `line: l4`, `rule: and_intro`,
 * `phase: …`, and for a failed match the solver's path and its first unsolved
 * binder — each a copy of a structured field on the same record, and each in
 * the engine's own terms: the goal's internal name, a label the tree and Fitch
 * translators invented, the axiom behind the student's `∧I`. None of it is a
 * student's to read, so none of it reaches a widget.
 */
function headline(message: string): string {
  const end = message.indexOf("\n");
  return end === -1 ? message : message.slice(0, end);
}

/**
 * The engine's codes for a line its cited rule does not fit. `@recover`
 * failing is two of them: a quantifier rule's instance is matched that way,
 * so a line ∀E or ∃I does not give reports finding no instance
 * (`RecoverHoleNotFound`), or one that disagrees with itself, as `R(a, b)`
 * from `∀x R(x, x)` (`RecoverConflict`), rather than `UnifyMismatch`.
 */
const RULE_MISFITS: ReadonlySet<unknown> = new Set([
  "RecoverConflict",
  "RecoverHoleNotFound",
  "RefCountMismatch",
  "UnifyMismatch",
]);

/**
 * The engine's codes for a name a rule's restriction forbids where it is: at
 * once, or after it could not rename the name out of the way (`@freshen`).
 */
const DEPENDENCY_VIOLATIONS: ReadonlySet<unknown> = new Set([
  "AlphaRewriteSearchFailed",
  "DepViolation",
]);

/** Whether the line `problem` is about does not fit the rule it cited. */
export function isRuleMisfit(problem: CompileDiagnostic): boolean {
  return RULE_MISFITS.has(problem.error);
}

/**
 * The name a `dep_violation` detail says the rule restricts, as a field to
 * spread, or nothing. Of the two binders it names, the bound one is the
 * restricted variable; the other is what may not mention it.
 */
function restrictedName(detail: unknown): { readonly name?: string } {
  if (typeof detail !== "object" || detail === null) {
    return {};
  }
  const record = detail as {
    readonly firstAssigned?: unknown;
    readonly firstBound?: unknown;
    readonly kind?: unknown;
    readonly secondAssigned?: unknown;
    readonly secondBound?: unknown;
  };
  if (record.kind !== "dep_violation") {
    return {};
  }
  const name =
    record.firstBound === true
      ? record.firstAssigned
      : record.secondBound === true
        ? record.secondAssigned
        : undefined;

  return typeof name === "string" ? { name } : {};
}

/**
 * Where the engine says a failed match broke, as a field to spread, or
 * nothing. It says so in a note's kind, which is data, not in the note's
 * prose: `premise_hypothesis_mismatch` with the hypothesis's 1-based
 * `number`, or `conclusion_replay_mismatch`. The match runs through the
 * premises in order and then the conclusion, so this is where the clash
 * showed given what the parts before it fixed — not always the part the
 * student got wrong. A cited `∧I` whose first premise is wrong but has the
 * form the rule wants breaks at the conclusion.
 */
function clashOf(notes: unknown): { readonly clash?: RuleClash } {
  if (!Array.isArray(notes)) {
    return {};
  }
  for (const note of notes) {
    if (typeof note !== "object" || note === null) {
      continue;
    }
    const { kind, number } = note as {
      readonly kind?: unknown;
      readonly number?: unknown;
    };
    if (kind === "conclusion_replay_mismatch") {
      return { clash: "conclusion" };
    }
    if (
      kind === "premise_hypothesis_mismatch" &&
      typeof number === "number" &&
      Number.isInteger(number) &&
      number >= 1
    ) {
      return { clash: number - 1 };
    }
  }
  return {};
}

/** The undeclared token an `unknown_math_token` detail names, as a field to
 *  spread, or nothing. */
function unknownToken(detail: unknown): { readonly token?: string } {
  if (typeof detail !== "object" || detail === null) {
    return {};
  }
  const { kind, token } = detail as {
    readonly kind?: unknown;
    readonly token?: unknown;
  };
  return kind === "unknown_math_token" && typeof token === "string"
    ? { token }
    : {};
}

export function readCompileResult(
  result: CompileResult,
  options: CompileReadOptions = {},
): CompileVerdict {
  const problems: CompileDiagnostic[] = [];
  let admitted = false;
  let failed = false;

  if (Array.isArray(result.diagnostics)) {
    for (const item of result.diagnostics) {
      if (typeof item !== "object" || item === null) {
        continue;
      }
      const record = item as {
        readonly error?: unknown;
        readonly lineLabel?: unknown;
        readonly message?: unknown;
        readonly notes?: unknown;
        readonly rule?: unknown;
        readonly severity?: unknown;
        readonly spanEnd?: unknown;
        readonly spanStart?: unknown;
        readonly detail?: unknown;
      };
      const isAdmission = record.error === ADMITTED_LINE;

      if (
        record.severity === "warning" &&
        !isAdmission &&
        record.error !== OPEN_GOAL
      ) {
        continue;
      }
      let severity: CompileDiagnostic["severity"] = "error";
      if (isAdmission) {
        admitted = true;
        severity = options.allowSorry === true ? "warning" : "error";
      } else if (record.severity === "info") {
        severity = "info";
      } else {
        failed = true;
      }

      problems.push({
        ...(typeof record.error === "string" ? { error: record.error } : {}),
        ...(typeof record.message === "string"
          ? { message: headline(record.message) }
          : {}),
        ...((RULE_MISFITS.has(record.error) ||
          DEPENDENCY_VIOLATIONS.has(record.error)) &&
        typeof record.rule === "string"
          ? { rule: record.rule }
          : {}),
        ...(RULE_MISFITS.has(record.error) && typeof record.rule === "string"
          ? clashOf(record.notes)
          : {}),
        severity,
        ...(typeof record.lineLabel === "string"
          ? { lineLabel: record.lineLabel }
          : {}),
        ...(typeof record.spanEnd === "number"
          ? { spanEnd: record.spanEnd }
          : {}),
        ...(typeof record.spanStart === "number"
          ? { spanStart: record.spanStart }
          : {}),
        ...unknownToken(record.detail),
        ...restrictedName(record.detail),
      });
    }
  }

  const certificate =
    result.ok === true && result.mmbBytes !== undefined && !admitted
      ? result.mmbBytes
      : null;

  return {
    admitted: admitted && !failed && options.allowSorry === true,
    certificate,
    problems,
  };
}
