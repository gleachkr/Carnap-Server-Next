/**
 * Compiling an `mm0` content revision: what "save" means for a theory an
 * instructor hosts, rather than for a lesson.
 *
 * A lesson compiles to a document. A theory compiles to a *verdict* plus a
 * summary — there is nothing to render, and the text a lesson eventually uses
 * is the source itself, frozen into that lesson's systems table
 * (`artifact.systems[name]`) when an `aufbau-mm0` block names this revision's
 * URL. So the job here is to refuse a file that
 * will not read, at the moment its author can still fix it, instead of letting
 * the failure surface days later inside somebody's proof exercise.
 *
 * **The check is `parseSpec`, and that is a real bound but not the engine's.**
 * The library reads the MM0 statement grammar and validates that the file is
 * coherent — notation tokens that conflict, dangling term names, elab rules
 * that cannot invert. What it does not do is prove anything: whether an axiom
 * is well typed, and whether the theory is consistent, are the Aufbau
 * compiler's business, and the compiler runs in the *browser* (see
 * `src/client/proof-compiler.ts`) rather than in the Worker. A file that
 * parses here and fails there reports at the proof widget — which is exactly
 * what already happens to MM0 written inline in an `aufbau-mm0` body, so this
 * adds no new class of surprise.
 *
 * Shares the markdown compiler's result shape and its diagnostic type on
 * purpose: `ContentService.createRevision` picks a branch and everything past
 * it — the failed-save error, the editor's list, the gutter markers — is the
 * one path that already exists. DOM-free and translator-free for the same
 * reason that compiler is: this module is bundled into the author's browser
 * for the live preview.
 */

import type { Binder, Diagnostic, MathString } from "@aufbau/syntax";
import { parseSpec, type Spec, SurfaceLanguage } from "@aufbau/syntax";
import type { CompiledSystemOrigins } from "../../domain/content";
import { sentenceSort } from "../../logic/specs/roles";
import type { TheoryResolver } from "../../logic/theories";
import { type JoinedTheory, locate } from "../../logic/theories/join";
import { type CompilerDiagnostic, diagnostic } from "./diagnostics";
import {
  joinedDiagnostics,
  lineAt,
  loadTheory,
  missingImports,
  theoryOrigins,
} from "./theory-imports";

/**
 * What a saved MM0 revision knows about itself.
 *
 * Deliberately a summary and not a re-encoding of the spec: the artifact is
 * what the revision page shows its author and what a later reader can ask
 * cheap questions of, while the authority on what the file *says* stays the
 * source text, which is what a lesson compiles against. Storing a parsed spec
 * would be storing a second copy that a library upgrade could silently make
 * disagree with the first.
 */
/**
 * What one file of a theory declares itself, each kind in declaration order.
 * A summary, not a re-encoding: the names, which is what an author looks for
 * and what a proof or a formula writes.
 */
export interface TheoryFileContents {
  /**
   * The rules a proof can cite. The most useful single thing to show an
   * author, because it is precisely what their students will type.
   */
  readonly axioms: readonly string[];
  /** `def`s, which a formula writes as it writes a term. */
  readonly definitions: readonly string[];
  readonly sorts: readonly string[];
  readonly terms: readonly string[];
}

/**
 * What a saved MM0 revision knows about itself: what the file declares, and
 * what each file it imports brings.
 *
 * Deliberately a summary and not a re-encoding of the spec: the artifact is
 * what the revision page shows its author and what a later reader can ask
 * cheap questions of, while the authority on what the file *says* stays the
 * source text, which is what a lesson compiles against. Storing a parsed spec
 * would be storing a second copy that a library upgrade could silently make
 * disagree with the first.
 */
export interface CompiledTheoryArtifact extends TheoryFileContents {
  readonly artifactVersion: 1;
  /**
   * Other names a proof may cite a rule by (`@syntax alias`), for the rules
   * that have them, here or imported: the textbook's `→I` for `imp_intro`.
   */
  readonly aliases?: Readonly<Record<string, readonly string[]>>;
  /**
   * The files it imports, in the order they were joined, each with what it
   * declares. Absent when it imports nothing.
   */
  readonly imported?: readonly (TheoryFileContents & {
    readonly src: string;
  })[];
  readonly kind: "mm0";
  /**
   * How a formula writes a term or definition, for those with a notation,
   * here or imported: `→` for `imp`, `{ x / te } ph` for a substitution.
   */
  readonly notations?: Readonly<Record<string, readonly string[]>>;
  /**
   * Each term's, definition's and rule's declaration as its file writes it,
   * annotations and comments aside — a term's with its notations under it —
   * for an author asking what a name takes and gives. Here or imported.
   */
  readonly signatures?: Readonly<Record<string, string>>;
  /**
   * The sort student formulas are read at, when this file is also a *language*
   * — `@syntax role sentence`. Null means it is a proof theory only: usable as
   * a `src=`, but not something a formula can be written in.
   */
  readonly sentenceSort: string | null;
  /**
   * What a fragment mentions and does not declare, left for whatever imports
   * it. Absent when there is nothing, as in every theory.
   */
  readonly undeclared?: readonly string[];
}

export type CompileTheoryResult =
  | {
      readonly artifact: CompiledTheoryArtifact;
      readonly diagnostics: readonly CompilerDiagnostic[];
      readonly ok: true;
      /** The files it imports, as a lesson records the theories it read. */
      readonly systemOrigins: CompiledSystemOrigins;
    }
  | {
      readonly diagnostics: readonly CompilerDiagnostic[];
      readonly ok: false;
    };

interface FileContents {
  readonly axioms: string[];
  readonly definitions: string[];
  readonly sorts: string[];
  readonly terms: string[];
}

function noContents(): FileContents {
  return { axioms: [], definitions: [], sorts: [], terms: [] };
}

/** A table of names that is left out when it is empty. */
function table(
  key: "aliases" | "notations" | "signatures",
  entries: Record<string, unknown>,
): Partial<CompiledTheoryArtifact> {
  return Object.keys(entries).length === 0 ? {} : { [key]: entries };
}

/**
 * A statement as its file writes it, without the comment and annotation
 * lines its span starts with: the library counts an annotation as part of
 * the statement it annotates.
 */
function statementText(text: string, span: { start: number; end: number }) {
  const lines = text.slice(span.start, span.end).split("\n");
  const first = lines.findIndex((line) => !line.trimStart().startsWith("--"));

  return lines.slice(Math.max(first, 0)).join("\n").trim();
}

/** What each file declares, in the order it declares it. */
function summarize(
  joined: JoinedTheory,
  spec: Spec,
  sentence: string | null,
  undeclared: readonly string[],
): CompiledTheoryArtifact {
  const own = noContents();
  const imported = new Map<string, FileContents>(
    joined.files.map((file) => [file.src, noContents()]),
  );
  const aliases: Record<string, readonly string[]> = {};
  const notations: Record<string, string[]> = {};
  const signatures: Record<string, string> = {};
  const sign = (
    name: string,
    statement: { readonly span: { start: number; end: number } },
  ) => {
    const text = statementText(joined.text, statement.span);
    const before = signatures[name];

    signatures[name] = before === undefined ? text : `${before}\n${text}`;
  };
  const contentsAt = (offset: number): FileContents | undefined => {
    const { file } = locate(joined, offset);

    return file === null ? own : imported.get(file);
  };

  for (const statement of spec.statements) {
    const contents = contentsAt(statement.span.start);

    switch (statement.kind) {
      case "sort":
        contents?.sorts.push(statement.name);
        break;
      case "term":
        contents?.terms.push(statement.name);
        sign(statement.name, statement);
        break;
      case "def":
        contents?.definitions.push(statement.name);
        sign(statement.name, statement);
        break;
      case "simple-notation":
      case "notation":
        sign(statement.term, statement);
        break;
      case "coercion":
        sign(statement.name, statement);
        break;
      case "axiom": {
        contents?.axioms.push(statement.name);
        sign(statement.name, statement);
        const other = spec.rules.get(statement.name)?.aliases ?? [];

        if (other.length > 0) {
          aliases[statement.name] = other;
        }
        break;
      }
      default:
        break;
    }
  }

  for (const notation of spec.notations) {
    const spelled =
      notation.form === "simple"
        ? notation.token
        : notation.literals
            .map((literal) =>
              literal.kind === "constant" ? literal.token : literal.name,
            )
            .join(" ");

    notations[notation.term] = [...(notations[notation.term] ?? []), spelled];
  }

  return {
    artifactVersion: 1,
    ...table("aliases", aliases),
    ...own,
    ...(imported.size === 0
      ? {}
      : {
          imported: [...imported].map(([src, contents]) => ({
            ...contents,
            src,
          })),
        }),
    kind: "mm0",
    ...table("notations", notations),
    ...table("signatures", signatures),
    sentenceSort: sentence,
    ...(undeclared.length === 0 ? {} : { undeclared }),
  };
}

/**
 * What a library complaint says is undeclared, where that is the complaint:
 * the parameter each of these names it by. A fragment may have these.
 */
const UNDECLARED_PARAMS: Readonly<Record<string, string>> = {
  acui_unit: "unit",
  delimiter_unknown: "token",
  unknown_token: "name",
  fallback_unknown: "rule",
  unknown_sort: "name",
  unknown_term: "name",
};

/**
 * The sorts a theory's rules mention and nothing declares, each where it is
 * first mentioned. The library reads a rule's statement as opaque, so the
 * engine would be the first to say, in a student's proof.
 */
export function undeclaredRuleSorts(spec: Spec): Diagnostic[] {
  const found = new Map<string, Diagnostic>();

  for (const statement of spec.statements) {
    if (statement.kind !== "axiom" && statement.kind !== "theorem") {
      continue;
    }

    for (const { type } of statement.binders) {
      if (
        "sort" in type &&
        !spec.sorts.has(type.sort) &&
        !found.has(type.sort)
      ) {
        found.set(type.sort, {
          id: "unknown_sort",
          message: `sort ${type.sort} is not declared`,
          params: { name: type.sort },
          severity: "error",
          span: type.span,
        });
      }
    }
  }

  return [...found.values()];
}

/** A formula a statement holds, with the sort it is to be read at. */
interface RuleFormula {
  readonly binders: readonly Binder[];
  /** Where `text` starts in the file. */
  readonly offset: number;
  readonly rule: string;
  /** Null: whichever sort the file marks provable. */
  readonly sort: string | null;
  readonly text: string;
}

/**
 * Every formula the file's statements hold: a rule's hypotheses and
 * conclusion, and a definition's body. A math string's span covers its
 * dollars; its text starts after the first.
 */
function ruleFormulas(spec: Spec): RuleFormula[] {
  const formulas: RuleFormula[] = [];
  const add = (
    statement: { readonly binders: readonly Binder[]; readonly name: string },
    math: MathString,
    sort: string | null,
  ) => {
    formulas.push({
      binders: statement.binders,
      offset: math.span.start + 1,
      rule: statement.name,
      sort,
      text: math.text,
    });
  };

  for (const statement of spec.statements) {
    if (statement.kind === "axiom" || statement.kind === "theorem") {
      for (const binder of statement.binders) {
        if ("text" in binder.type) {
          add(statement, binder.type, null);
        }
      }

      for (const hypothesis of statement.hypotheses) {
        if ("text" in hypothesis) {
          add(statement, hypothesis, null);
        }
      }

      add(statement, statement.conclusion, null);
    } else if (statement.kind === "def" && statement.definiens !== null) {
      add(
        statement,
        statement.definiens,
        statement.returnChain.at(-1)?.sort ?? null,
      );
    }
  }

  return formulas;
}

/**
 * The rules whose formulas the theory's own language cannot read, each where
 * reading stopped: a connective nothing declares, a bracket left open. The
 * engine would say so too, but in a student's proof.
 *
 * A rule may be stated at any sort the file marks provable, so a formula that
 * reads at one of them reads; one that reads at none reports the attempt that
 * got furthest.
 */
export function unreadableRuleFormulas(
  language: SurfaceLanguage,
): Diagnostic[] {
  const provable = [...language.spec.sorts.values()]
    .filter((sort) => sort.modifiers.includes("provable"))
    .map((sort) => sort.name);
  const found: Diagnostic[] = [];

  for (const formula of ruleFormulas(language.spec)) {
    const scope = new Map<string, string>();

    for (const binder of formula.binders) {
      if ("sort" in binder.type) {
        scope.set(binder.name, binder.type.sort);
      }
    }

    let furthest: Diagnostic | undefined;

    for (const sort of formula.sort === null ? provable : [formula.sort]) {
      const read = language.parse(formula.text, {
        lints: false,
        mode: "engine",
        scope,
        sort,
      });

      if (read.ok) {
        furthest = undefined;
        break;
      }

      const first = read.diagnostics.find((one) => one.severity === "error");

      if (
        first !== undefined &&
        (furthest === undefined || first.span.start > furthest.span.start)
      ) {
        furthest = first;
      }
    }

    if (furthest !== undefined) {
      found.push({
        ...furthest,
        message: `in ${formula.rule}, ${furthest.message}`,
        span: {
          end: furthest.span.end + formula.offset,
          start: furthest.span.start + formula.offset,
        },
      });
    }
  }

  return found;
}

/** A letter, digit or underscore: what a name is spelled with. */
const WORD = /[\p{L}\p{N}_]/u;

/**
 * The tokens a fragment's formulas use and it does not declare, each where it
 * is first used: what its importer has to supply.
 *
 * Only roughly what the engine will see. Where one token ends and the next
 * begins in `(ph ∧ ps)` depends on the delimiters, and those are mostly the
 * importer's. So a formula is cut at whitespace, a run of letters and digits
 * is taken whole, and the rest is matched against what the fragment declares
 * — its notations, its terms, the rule's own variables — longest first; what
 * is left over, a run at a time, is undeclared.
 */
export function undeclaredRuleTokens(spec: Spec): Diagnostic[] {
  const declared = new Set<string>([...spec.terms.keys()]);

  for (const [open, close] of spec.groupingPairs) {
    declared.add(open);
    declared.add(close);
  }

  for (const notation of spec.notations) {
    if (notation.form === "simple") {
      declared.add(notation.token);
      continue;
    }

    for (const literal of notation.literals) {
      if (literal.kind === "constant") {
        declared.add(literal.token);
      }
    }
  }

  const found = new Map<string, Diagnostic>();
  const report = (name: string, start: number) => {
    if (!found.has(name)) {
      found.set(name, {
        id: "unknown_token",
        message: `“${name}” is not declared`,
        params: { name },
        severity: "error",
        span: { end: start + name.length, start },
      });
    }
  };

  for (const formula of ruleFormulas(spec)) {
    const known = new Set(declared);

    for (const binder of formula.binders) {
      known.add(binder.name);
    }

    for (const chunk of formula.text.matchAll(/\S+/gu)) {
      const text = chunk[0];
      // The chunk as atoms: a whole word, or one other character.
      const atoms = text.match(/[\p{L}\p{N}_]+|./gsu) ?? [];
      let at = (chunk.index ?? 0) + formula.offset;
      let unknown = "";
      let unknownAt = at;
      const flush = () => {
        if (unknown !== "") {
          report(unknown, unknownAt);
          unknown = "";
        }
      };

      for (let index = 0; index < atoms.length; ) {
        let taken = 0;
        let spelled = "";

        for (let end = index; end < atoms.length; end += 1) {
          spelled += atoms[end];

          if (known.has(spelled)) {
            taken = end - index + 1;
          }
        }

        if (taken > 0) {
          flush();
          const length = atoms
            .slice(index, index + taken)
            .reduce((sum, atom) => sum + atom.length, 0);
          at += length;
          index += taken;
          continue;
        }

        const atom = atoms[index] ?? "";

        // A word is a name of its own; symbols run together, as `<->` does.
        if (WORD.test(atom)) {
          flush();
          report(atom, at);
        } else {
          if (unknown === "") {
            unknownAt = at;
          }

          unknown += atom;
        }

        at += atom.length;
        index += 1;
      }

      flush();
    }
  }

  return [...found.values()];
}

/**
 * Read one saved theory with the files it imports, and say what it is.
 *
 * A fragment may mention what it does not declare, since whatever imports it
 * is to declare that; a theory may not. Warnings do not fail the save — a
 * spec that only warns is usable, and the library says so itself — but they
 * travel back so the editor can show them.
 */
export async function compileTheorySource(
  source: string,
  options: {
    readonly fragment?: boolean;
    readonly resolveTheory?: TheoryResolver;
  } = {},
): Promise<CompileTheoryResult> {
  const lineOf = (offset: number): number => lineAt(source, offset);
  const joined = await loadTheory(source, options.resolveTheory);

  if (joined.missing.length > 0) {
    return { diagnostics: missingImports(joined, lineOf), ok: false };
  }

  const { spec, diagnostics } = parseSpec(joined.text);
  const complaints = [
    ...diagnostics,
    ...undeclaredRuleSorts(spec),
    ...(options.fragment === true ? undeclaredRuleTokens(spec) : []),
  ];
  const undeclared = new Set<string>();
  const problems = complaints.filter((one) => {
    if (options.fragment !== true) {
      return true;
    }

    // Every warning is about delimiters, and the importer has most of those.
    if (one.severity === "warning") {
      return false;
    }

    const name = one.params[UNDECLARED_PARAMS[one.id] ?? ""];

    if (name === undefined) {
      return true;
    }

    undeclared.add(name);

    return false;
  });
  const reported = joinedDiagnostics(joined, problems, lineOf);
  const failed = reported.some((one) => one.severity === "error");

  // A file that declares nothing is not a theory, and `parseSpec` has no
  // opinion about it: an empty file is trivially coherent. Refusing it here
  // keeps an author from saving a blank revision and then wondering why the
  // lesson naming it compiles to a proof exercise with no rules in it.
  if (!failed && spec.statements.length === 0) {
    reported.push(
      diagnostic(1, "empty_mm0", "An MM0 file must declare something."),
    );
  }

  if (reported.some((one) => one.severity === "error")) {
    return { diagnostics: reported, ok: false };
  }

  // Building the language is the last of the check rather than a convenience:
  // it is where the spec's tables are actually assembled, so a file that reads
  // as statements but cannot be turned into a parser fails here — with its
  // author present — instead of at `languageById`'s throw or in a widget. A
  // fragment with something missing is not a language yet; one with nothing
  // missing is checked as a theory is.
  let language: SurfaceLanguage | null = null;

  try {
    language = undeclared.size > 0 ? null : new SurfaceLanguage(spec);
  } catch (error) {
    reported.push(
      diagnostic(1, "unusable_mm0", "This MM0 does not read: {reason}", {
        params: {
          reason: error instanceof Error ? error.message : "unknown",
        },
      }),
    );

    return { diagnostics: reported, ok: false };
  }

  if (language !== null) {
    const unreadable = joinedDiagnostics(
      joined,
      unreadableRuleFormulas(language),
      lineOf,
    );

    if (unreadable.length > 0) {
      return { diagnostics: [...reported, ...unreadable], ok: false };
    }
  }

  return {
    artifact: summarize(
      joined,
      spec,
      language === null ? null : (sentenceSort(language) ?? null),
      [...undeclared],
    ),
    diagnostics: reported,
    ok: true,
    systemOrigins: await theoryOrigins(joined.files),
  };
}
