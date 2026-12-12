/**
 * Reading a proof's formulas as *surface* text.
 *
 * A proof widget emits `.auf`, and the Aufbau compiler's math parser reads
 * engine text: every token whitespace-separated, every compound operand
 * parenthesized, one canonical spelling per constructor. Left to itself that
 * is what the student has to type — `∀ x (F(x) → G(x))` with the space after
 * the quantifier, no `Ax`, no `~`, no `/\` — while a model or translation
 * exercise set from the very same artifact takes the tight textbook form. The
 * two disagreed about the *layer* long after #241 stopped them disagreeing
 * about the language.
 *
 * This module closes that: parse what the student wrote against the theory's
 * own spec, print the result back in engine mode, and hand *that* to the
 * translator. Two things fall out beyond the notation. A formula that will not
 * read is caught here, with a caret at the character that broke it, instead of
 * arriving as a compiler unification failure about a line the student cannot
 * connect to what they typed. And the spec's lints — forallx's bracket
 * discipline, its refusal of open sentences — start applying to proofs, having
 * previously applied only to the exercise types that parse.
 *
 * **One condition: the theory must name a sort to read this shape at.** For a
 * Fitch or Prawitz line that is the sort carrying `@syntax role sentence`; for
 * a tree node it is the sort the turnstile yields, falling back to the sentence
 * sort. A file naming neither — `gentzen-lk`, which declares no `@syntax` at
 * all — reads as it always did.
 *
 * Note what that condition is *not* (#274). `gentzen-lk` parses as a spec, and
 * the `SurfaceLanguage` built from it reads that file's own formulas quite
 * happily, off the ordinary MM0 notations it declares. It is a language; it
 * simply never says which sort a student's line is in, and nothing here will
 * guess one. The gate is on the sort, asked where the sort is needed.
 *
 * There used to be a second condition, and getting rid of it is what #253 was
 * (see {@link goalBinderScope}). A goal that binds metavariables —
 * `theorem mp (a b: wff): $ (a → b) ; a ⊢ b $`, which is how a textbook states
 * a rule, and how 12 of the 19 forallx rule cases are written — shadows the
 * theory's own lexicon for the length of that theorem. A parse that does not
 * know the binders reads them as the lexicon's letters instead, and does it
 * *quietly*: `P` becomes the predicate letter `P (snil)`, and no proof of that
 * goal can close. #250 dealt with this by refusing to read such a goal at all;
 * the scope deals with it by telling the parser what the engine already knows,
 * which reads those 12 rather than declining them.
 *
 * DOM-free and catalog-free: the client editor compiles the `.auf` it submits,
 * so the browser runs this too, and its complaints travel as unfilled English
 * templates plus values (see `logic/specs/diagnostics.ts`) for the widget's
 * string map to word.
 */

import type {
  AssertStatement,
  BinderShadow,
  Diagnostic,
  MathString,
  Scope,
  Statement,
  SurfaceLanguage,
  Term,
} from "@aufbau/syntax";
import {
  binderShadows,
  freeVariables,
  parseStatements,
  printTerm,
  statementScope,
  stripSyntaxAnnotations,
  UnprintableTermError,
} from "@aufbau/syntax";
import type { SpecFormulaError } from "../../logic/specs/diagnostics";
import { formulaParseErrors } from "../../logic/specs/diagnostics";
import { languageFromSource } from "../../logic/specs/read";
import {
  roleIndex,
  sentenceSort,
  sortYieldedBy,
} from "../../logic/specs/roles";
import { tidyFormula } from "../../logic/specs/tidy";

/**
 * What a proof's formulas *are*, which differs by input modality.
 *
 * Fitch and Prawitz lines carry a bare formula and the translator builds the
 * sequent around it, so they read at the sentence sort. A tree node states its
 * whole sequent — `flattenProofTree` copies the text through untouched — so it
 * reads at the sort the turnstile yields.
 */
export type ProofFormulaShape = "sentence" | "sequent";

/**
 * One variable a reading met: a token from the sort's `@vars` pool, or a goal
 * binder shadowing one. What a playground exercise (`playground.ts`) binds in
 * the theorem it derives from the proof, since a statement's variables need
 * declaring where a proof line's are bound for it.
 */
export interface ProofVariable {
  readonly name: string;
  readonly sort: string;
  /**
   * How the student writes the variable, where that is not its name: what an
   * `@syntax elab` prints it as (Hardegree's world `12` is the variable
   * `w12`). Absent where the two agree.
   */
  readonly display?: string;
}

/**
 * Surface text read to engine text. `variables` is every variable the term
 * holds, deduplicated in first-occurrence order, and `free` the names of
 * those occurring free — both absent from a reading that never parsed, which
 * is {@link ENGINE_TEXT}'s: text passed through holds whatever variables it
 * holds, and nothing here has looked.
 */
export type ProofFormulaReading =
  | {
      readonly ok: true;
      readonly text: string;
      readonly variables?: readonly ProofVariable[];
      readonly free?: readonly string[];
    }
  | { readonly ok: false; readonly errors: readonly SpecFormulaError[] };

/** Surface text in, engine text out. */
export type ProofFormulaReader = (text: string) => ProofFormulaReading;

/**
 * A proof exercise's theory and its goal declaration, kept apart.
 *
 * The engine wants the two as one text — a certificate is verified against
 * the theory with the theorem appended — but reading the theory as a language
 * does not: a theorem declares no syntax, and the goal is needed only for the
 * binders its proof's lines are read in the scope of. Joining them for the
 * reader made every exercise's text a different cache key, so each one parsed
 * the whole theory again and kept the result: a few milliseconds and over half
 * a megabyte per distinct exercise on forallx, never released. Kept apart,
 * the theory is parsed once however many exercises are set in it, and the
 * goal, one statement, is read on its own.
 *
 * `goalDecl` is empty where there is no goal yet — a playground before its
 * proof states anything.
 */
export interface ProofText {
  readonly goalDecl: string;
  readonly theory: string;
}

/** A theory read as a language, and the sort it calls a sentence if it says. */
interface ProofLanguage {
  readonly language: SurfaceLanguage;
  /** `undefined` where the spec carries no `@syntax role sentence`. */
  readonly sentence: string | undefined;
}

/** The sentence sort, once per language object. */
const sentences = new WeakMap<SurfaceLanguage, ProofLanguage>();

/**
 * The theory read as a language, or `null` where the text will not read at all.
 *
 * Every MM0 file that parses is a language here. `new SurfaceLanguage(spec)`
 * asks for no `@syntax`, and one built from a file that declares none still
 * reads that file's own notations — `gentzen-lk`'s `infixl seq: $==>$` is a
 * notation like any other. What such a file lacks is a lexicon, delimiters and
 * roles, and among the roles the one that says which sort a student's formula
 * is in. That question is asked at the point of use ({@link sortFor}) and not
 * here, because it is a different question and its answer differs by shape.
 *
 * So `null` means one of two things, neither of them "not a language": the text
 * does not read as a spec, or the caller had no source to offer (a pre-#250
 * artifact, which froze only the stripped engine text).
 */
function proofLanguage(
  source: ProofText | null | undefined,
): ProofLanguage | null {
  const language =
    source === null || source === undefined
      ? null
      : languageFromSource(source.theory);

  if (language === null) {
    return null;
  }

  let read = sentences.get(language);

  if (read === undefined) {
    read = { language, sentence: sentenceSort(language) };
    sentences.set(language, read);
  }

  return read;
}

/**
 * The sort a shape reads at, or `undefined` where the theory names none — the
 * whole of the condition on reading a formula rather than passing it through.
 *
 * A `sequent` falls back to the sentence sort when the theory declares no
 * turnstile: a tree over a theory whose nodes are bare formulas is a coherent
 * thing to build, and it is the sentence sort that such a node holds. The
 * preference runs the other way too, and that is the shape's whole point: a
 * theory naming a turnstile but no sentence has tree nodes that read and Fitch
 * lines that do not, which is exactly what it has said about itself.
 */
function sortFor(
  read: ProofLanguage,
  shape: ProofFormulaShape,
): string | undefined {
  if (shape === "sentence") {
    return read.sentence;
  }

  return sortYieldedBy(read.language, "turnstile") ?? read.sentence;
}

/** Passes text through untouched — the reader for a proof that stays engine text. */
export const ENGINE_TEXT: ProofFormulaReader = (text) => ({ ok: true, text });

/**
 * The reader for a proof exercise's frozen theory text, or {@link ENGINE_TEXT}
 * when that text names no sort to read this shape at.
 *
 * `source` is the artifact as *written* — `@syntax` annotations intact, since
 * they are what carries the lexicon, the delimiters and the elab rules. The
 * engine input is derived from it by stripping (see {@link proofTheoryText});
 * a caller holding only the stripped text holds no language, and passes
 * `null`.
 *
 * `goalName` names the theorem the lines belong to, whose binders they are
 * read in the scope of (see {@link goalBinderScope}). It is required rather
 * than optional because forgetting it is not a failure anyone would notice:
 * the parse still succeeds, against the wrong vocabulary.
 */
export function proofFormulaReader(
  source: ProofText | null | undefined,
  shape: ProofFormulaShape,
  goalName: string,
): ProofFormulaReader {
  const read = proofLanguage(source);
  const sort = read === null ? undefined : sortFor(read, shape);

  if (read === null || sort === undefined) {
    return ENGINE_TEXT;
  }

  const { language } = read;
  const scope = goalBinderScope(source, goalName);

  return (text) => {
    const result = language.parse(text, { scope, sort });

    if (!result.ok) {
      return { errors: formulaParseErrors(result.diagnostics), ok: false };
    }

    return {
      free: [...freeVariables(result.term)],
      ok: true,
      text: printTerm(language, result.term, "engine"),
      variables: termVariables(language, result.term),
    };
  };
}

/**
 * The rewriting of a proof formula as display text (gh #1, Shift-Alt-F), or
 * `null` where the theory names no sort to read this shape at — the theory
 * whose lines {@link proofFormulaReader} passes through as engine text, and
 * which a widget offers no key for. The function itself answers `null` for
 * text with nothing to write: blank, or not reading.
 *
 * Read exactly where the reader reads it, in the goal's binder scope and at
 * the shape's sort, so what comes back is what the line already meant; a
 * sequent is set out as the proof views set it, its context listed.
 */
export function proofFormulaTidier(
  source: ProofText | null | undefined,
  shape: ProofFormulaShape,
  goalName: string,
): ((text: string) => string | null) | null {
  const read = proofLanguage(source);
  const sort = read === null ? undefined : sortFor(read, shape);

  if (read === null || sort === undefined) {
    return null;
  }

  const { language } = read;
  const scope = goalBinderScope(source, goalName);

  return (text) =>
    tidyFormula(language, text, {
      print: (term) => displayStatement(language, term),
      scope,
      sort,
    });
}

/**
 * The variables a term holds, deduplicated in first-occurrence order. A
 * variable a printing `@syntax elab` writes (the world `012` is
 * `0 . w1 . w12` to the engine) has no spelling of its own, so its `display`
 * is the smallest subterm around it that prints without it: `01` for `w1`.
 */
function termVariables(
  language: SurfaceLanguage,
  term: Term,
): readonly ProofVariable[] {
  const seen = new Map<string, ProofVariable>();
  const print = (node: Term) => printTerm(language, node, "display");
  const elabbed = new Set(
    language.spec.elabRules
      .filter((rule) => !rule.inputOnly)
      .flatMap((rule) =>
        rule.template.flatMap((part) =>
          part.kind === "literal" ? [part.token] : [],
        ),
      ),
  );
  // Whether `name` stands in `text` as a whole word, not inside a longer one.
  const shows = (text: string, name: string) =>
    text.split(/[^\p{L}\p{N}_]+/u).some((word) => word === name);

  const visit = (node: Term, around: readonly Term[]): void => {
    if (node.kind === "variable") {
      if (seen.has(node.name)) {
        return;
      }
      let display = print(node);
      if (elabbed.has(node.name)) {
        for (const outer of around) {
          if (!shows(display, node.name)) {
            break;
          }
          display = print(outer);
        }
      }
      seen.set(
        node.name,
        display === node.name
          ? { name: node.name, sort: node.sort }
          : { display, name: node.name, sort: node.sort },
      );
      return;
    }
    if (node.kind === "app") {
      for (const arg of node.args) {
        visit(arg, [node, ...around]);
      }
    }
  };
  visit(term, []);

  return [...seen.values()];
}

/**
 * The sort a whole *statement* — a proof line's `$ … $`, context and all —
 * reads at: the sequent shape's sort, or, for a theory that names no role at
 * all, the one sort it marks `provable`. `undefined` where even that is
 * ambiguous.
 *
 * Reaching past the roles is deliberate and narrow. A theory that declares no
 * `@syntax` — `gentzen-lk` — has lines nothing reads (#274), and a playground
 * over it still has to learn which of a statement's tokens are variables so
 * as to bind them; a file with exactly one provable sort has said which sort
 * its statements are in, in MM0's own terms, and asking it that much is
 * asking nothing it has not answered.
 */
function statementSort(read: ProofLanguage): string | undefined {
  const bySequent = sortFor(read, "sequent");

  if (bySequent !== undefined) {
    return bySequent;
  }

  const provable = [...read.language.spec.sorts.values()].filter((sort) =>
    sort.modifiers.includes("provable"),
  );

  return provable.length === 1 ? provable[0]?.name : undefined;
}

/**
 * The union of several formulas' variables, first occurrence first, or `null`
 * if any formula's are unknown — one unread formula is enough to make the
 * whole statement's set unknowable. What a translator hands the playground
 * for a line built from several formulas (a context and a conclusion).
 */
export function unionVariables(
  perFormula: readonly (readonly ProofVariable[] | null)[],
): readonly ProofVariable[] | null {
  const seen = new Map<string, ProofVariable>();

  for (const variables of perFormula) {
    if (variables === null) {
      return null;
    }
    for (const variable of variables) {
      if (!seen.has(variable.name)) {
        seen.set(variable.name, variable);
      }
    }
  }

  return [...seen.values()];
}

/**
 * The theory's `@vars` pools, sort to tokens — the whole of what a playground
 * goal may bind — or `null` where the text will not read as a spec.
 */
export function theoryVarsPools(
  source: ProofText | null | undefined,
): ReadonlyMap<string, ReadonlySet<string>> | null {
  const read = proofLanguage(source);

  if (read === null) {
    return null;
  }

  const pools = new Map<string, ReadonlySet<string>>();

  for (const sort of read.language.spec.sorts.values()) {
    pools.set(sort.name, new Set(sort.vars));
  }

  return pools;
}

/**
 * The variables a statement in *engine text* holds, or `null` where the
 * theory cannot say.
 *
 * The fallback for a statement nobody read on the way in: a theory whose
 * lines pass through as engine text ({@link ENGINE_TEXT}) hands the
 * playground a last line it knows nothing about, and this reads that line
 * once, at the statement's sort, with no goal in scope — so the only
 * variables it can find are the `@vars` tokens, which is exactly the set a
 * playground may bind. Read without the lints, since engine text is fully
 * parenthesized by construction.
 *
 * Read in the library's *engine* mode — under the theory's own delimiters,
 * the counterpart of `printTerm`'s engine mode — since that is the text this
 * is handed: the surface delimiters would split what the engine keeps whole
 * (Magnus's `P (snil)` into four names). Not the primary route even so: a
 * statement that *was* read is answered from the reading that produced it,
 * and this is asked only where there was none.
 */
export function statementVariables(
  source: ProofText | null | undefined,
  statement: string,
): readonly ProofVariable[] | null {
  const read = proofLanguage(source);
  const sort = read === null ? undefined : statementSort(read);

  if (read === null || sort === undefined) {
    return null;
  }

  const result = read.language.parse(statement, {
    lints: false,
    mode: "engine",
    scope: new Map(),
    sort,
  });

  return result.ok ? termVariables(read.language, result.term) : null;
}

/**
 * A statement in engine text, shown the way the theory's language would
 * write it — or `null` where the language cannot read it back.
 *
 * What a playground shows above the proof and what its review names as the
 * goal. The statement is engine text, so it is read in engine mode, at its
 * sort, with `binders` in scope (a goal's own binders are what make its
 * variables legible), and printed in display mode: the textbook's spellings,
 * `¬P` for `(¬ (P (snil)))`. A sequent is
 * split at its turnstile and its context at its join, so the pieces get the
 * spacing a reader expects around `⊢` and `,` — the printer sets a
 * judgement tight, having no convention for one — and the empty context is
 * shown as nothing rather than as `_`.
 *
 * Only where the theory names a sort to read the shape at ({@link sortFor}):
 * a theory with no roles has no display conventions either, and its
 * statement — engine text the student typed — is better shown as typed
 * than re-set by a printer with nothing to go on.
 */
export function statementDisplayText(
  source: ProofText | null | undefined,
  statement: string,
  binders: readonly ProofVariable[],
): string | null {
  const read = proofLanguage(source);
  const sort = read === null ? undefined : sortFor(read, "sequent");

  if (read === null || sort === undefined) {
    return null;
  }

  const { language } = read;
  const result = language.parse(statement, {
    lints: false,
    mode: "engine",
    scope: new Map(binders.map((binder) => [binder.name, binder.sort])),
    sort,
  });

  if (!result.ok) {
    return null;
  }

  // Engine text can spell an elided term where display text has no way
  // to write it (`F (snil , a)`); such a statement is shown as typed.
  try {
    return displayStatement(language, result.term);
  } catch (error) {
    if (error instanceof UnprintableTermError) {
      return null;
    }

    throw error;
  }
}

/** A sequent's context, split at the theory's join; `[]` for the empty one. */
function contextMembers(
  language: SurfaceLanguage,
  context: Term,
): readonly Term[] {
  if (context.kind === "app") {
    if (context.term === roleIndex(language).termFor("context-join")) {
      return context.args.flatMap((part) => contextMembers(language, part));
    }

    // A nullary constructor at the context's own sort is the empty context.
    if (context.args.length === 0) {
      return [];
    }
  }

  return [context];
}

/** A statement's tree in display text, split at its turnstile and join. */
export function displayStatement(
  language: SurfaceLanguage,
  term: Term,
): string {
  const index = roleIndex(language);
  const turnstile = index.termFor("turnstile");

  if (
    turnstile === null ||
    term.kind !== "app" ||
    term.term !== turnstile ||
    term.args.length !== 2
  ) {
    return printTerm(language, term, "display");
  }

  const [context, conclusion] = term.args as readonly [Term, Term];
  const contextText = contextMembers(language, context)
    .map((member) => printTerm(language, member, "display"))
    .join(`${index.spellingFor("context-join") ?? ","} `);
  const turnstileText = index.spellingFor("turnstile") ?? "⊢";
  const conclusionText = printTerm(language, conclusion, "display");

  return contextText.length === 0
    ? `${turnstileText} ${conclusionText}`
    : `${contextText} ${turnstileText} ${conclusionText}`;
}

/**
 * Maps a cited rule name to the one the engine declares: an alias to its rule,
 * a rule's own name to itself. `null` for a name the theory has no rule by,
 * which the translator reports in the student's terms and never sends on
 * (gh #53): what the engine says about one depends on how the name happens to
 * start — "expected identifier" for `\/Intro`, which is no MM0 identifier,
 * "unknown rule" for `orIntro` — and names neither the rule nor the problem.
 */
export type ProofRuleReader = (cited: string) => string | null;

/**
 * Passes every rule name through — the reader where no theory says otherwise,
 * and so where there is nothing to check a name against.
 */
export const ENGINE_RULE: ProofRuleReader = (cited) => cited;

/**
 * The engine's own justification for admitting a line unproved. Not a rule
 * any theory declares, so a reader lets it through by name: whether a proof
 * may use it is the exercise's `allow-sorry`, decided after the compile.
 */
const ADMIT_RULE = "sorry!";

/**
 * The rule reader for a proof exercise's frozen theory text: what its
 * `@syntax alias` lines say a proof may cite each rule as. MM0 identifiers are
 * ASCII, so a textbook's `∧I` is never an axiom's own name; the alias is the
 * surface name for the rule, and it is resolved here, once, at the seam where
 * a translator writes `by <rule>` — nowhere else needs to know an alias
 * exists. {@link ENGINE_RULE} where there is no source or it will not read.
 */
export function proofRuleReader(
  source: ProofText | null | undefined,
): ProofRuleReader {
  const read = proofLanguage(source);

  return read === null ? ENGINE_RULE : languageRuleReader(read.language);
}

/** {@link proofRuleReader} for a language already read. */
export function languageRuleReader(
  language: SurfaceLanguage,
): ProofRuleReader {
  const { ruleAliases, rules } = language.spec;

  return (cited) =>
    ruleAliases.get(cited) ??
    (rules.has(cited) || cited === ADMIT_RULE ? cited : null);
}

/**
 * A node that cites a rule the theory does not have, by the name it was cited
 * as. Kept apart from the translators' structural diagnostics because, like an
 * unreadable formula, it stops the proof reaching the compiler, and in a
 * starter it is the author's to hear about as a warning rather than a refusal.
 */
export interface NodeRuleProblem {
  readonly nodeId: string;
  readonly rule: string;
}

/**
 * The justification a step with none yet is sent with: the engine's open goal
 * (engine 0.0.20), a step still to be proved. The compile goes on past it and
 * checks the rest, where an empty citation would stop it at a parse error, and
 * the editors read the open goal back as unfinished work rather than a
 * mistake (#551).
 */
export const OPEN_STEP = "?";

/**
 * Reads a proof tree's citations, each node's once: the engine's name for its
 * rule, or the name as cited where the theory has none — recorded in
 * `problems`, once per node however often the translator asks. An empty
 * citation is a node not yet justified, sent as {@link OPEN_STEP} and not
 * reported: an unfinished node is not a mistake.
 */
export function nodeRuleReader(readRule: ProofRuleReader): {
  readonly problems: readonly NodeRuleProblem[];
  readonly rule: (node: {
    readonly id: string;
    readonly rule: string;
  }) => string;
} {
  const problems: NodeRuleProblem[] = [];
  const read = new Map<string, string>();

  return {
    problems,
    rule: (node) => {
      const known = read.get(node.id);

      if (known !== undefined) {
        return known;
      }

      const resolved =
        node.rule.trim().length === 0 ? OPEN_STEP : readRule(node.rule);

      if (resolved === null) {
        problems.push({ nodeId: node.id, rule: node.rule });
      }

      const rule = resolved ?? node.rule;
      read.set(node.id, rule);
      return rule;
    },
  };
}

/**
 * Every spelling the theory gives `rule`: the name it resolves to and each
 * alias of that name, the given spelling among them. What a reader that has
 * the theory's text no longer at hand — the review page's read-only widget —
 * needs in order to recognize the assumption rule however a proof cited it.
 */
export function proofRuleSpellings(
  source: ProofText | null | undefined,
  rule: string,
): readonly string[] {
  const read = proofLanguage(source);
  const spec = read?.language.spec;
  const name = spec?.ruleAliases.get(rule) ?? rule;
  const aliases = spec?.rules.get(name)?.aliases ?? [];

  return [...new Set([rule, name, ...aliases])];
}

/**
 * The texts a proof exercise's `publicData` holds, resolved: what the engine
 * reads, and what the language readers read.
 *
 * `mm0` is what a certificate is verified against — the theory with the goal
 * appended, `@syntax` lines stripped, since the engine rejects an annotation
 * that is not its own. The join builds it with the goal in engine text
 * (`goalEngineDecl`); a payload without one is an artifact frozen before the
 * table, whose text was engine text throughout, and stripping its `source`
 * gives the same answer because `stripSyntaxAnnotations` drops whole lines.
 *
 * `source` is the theory as written and the goal as written, kept apart (see
 * {@link ProofText}): the readers parse the theory once and read the goal on
 * its own. `null` is the honest state of an artifact compiled before `source`
 * existed, which froze the stripped text and nothing else; there is no
 * language to read it in and it goes on as engine text.
 */
export function proofTheoryText(data: {
  readonly goalDecl?: unknown;
  readonly mm0?: string;
  readonly source?: string;
}): { readonly mm0: string; readonly source: ProofText | null } {
  if (data.source !== undefined) {
    return {
      mm0: data.mm0 ?? stripSyntaxAnnotations(data.source),
      source: {
        goalDecl: typeof data.goalDecl === "string" ? data.goalDecl : "",
        theory: data.source,
      },
    };
  }

  return { mm0: data.mm0 ?? "", source: null };
}

/** A formula on a line of a text proof (Fitch, Montague) that will not read. */
export interface LineFormulaProblem {
  /** Character offset of the formula's first character within its line. */
  readonly column: number;
  readonly error: SpecFormulaError;
  /** The text that would not read, for a caller with no source to slice. */
  readonly formula: string;
  /** Zero-based index into the proof text split on newlines. */
  readonly sourceLine: number;
}

/**
 * Read one formula a student wrote on a line of a text proof: its engine
 * text and variables, or, where it will not read, the text untouched, with
 * one problem per error pushed onto `problems`. Passing it through lets the
 * proof still assemble and its spans still line up; the compiler remains the
 * authority on what it means.
 */
export function readLineFormula(
  readFormula: ProofFormulaReader,
  text: string,
  at: { readonly column: number; readonly sourceLine: number },
  problems: LineFormulaProblem[],
): {
  readonly formula: string;
  /** The names occurring free, or `null` where nothing has looked. */
  readonly free: readonly string[] | null;
  readonly variables: readonly ProofVariable[] | null;
} {
  const reading = readFormula(text);

  if (reading.ok) {
    return {
      formula: reading.text,
      free: reading.free ?? null,
      variables: reading.variables ?? null,
    };
  }

  for (const error of reading.errors) {
    problems.push({ ...at, error, formula: text });
  }

  return { formula: text, free: null, variables: null };
}

/** A node whose formula would not read, named by the node that carries it. */
export interface NodeFormulaProblem {
  readonly error: SpecFormulaError;
  /** The text that would not read, for a caller with no node to look it up in. */
  readonly formula: string;
  readonly nodeId: string;
}

/**
 * Read every formula in a proof *tree*, giving back the same tree in engine
 * text.
 *
 * The two tree-shaped types translate from a structure rather than from text,
 * so unlike the Fitch translator they can be handed an already-read tree —
 * and want to be. The Prawitz translator decides which assumption leaves a
 * discharge mark answers to by comparing their formulas as *strings*, so
 * reading first is what makes `~P` and `¬P` under one mark the same
 * assumption rather than a `discharge_formula_mismatch`.
 *
 * `shouldRead` skips nodes that carry no formula worth reading: a tree leaf
 * standing for the goal's n-th hypothesis has a `hyp` and contributes `#n`,
 * and whatever text it happens to hold never reaches the `.auf`. A blank
 * formula is not read either: it is a node the student has not written yet,
 * which is unfinished rather than wrong, and the translators leave it out
 * ({@link withoutBlankPremises}).
 */
export function readNodeFormulas<
  Node extends {
    readonly formula: string;
    readonly id: string;
    readonly premises: readonly Node[];
  },
>(
  root: Node,
  readFormula: ProofFormulaReader,
  shouldRead: (node: Node) => boolean = () => true,
): {
  readonly problems: readonly NodeFormulaProblem[];
  readonly root: Node;
  /** The variables each read node's formula holds, by node id; `null` where
   *  nothing read it. What a playground's statement is bound from. */
  readonly variables: ReadonlyMap<string, readonly ProofVariable[] | null>;
} {
  const problems: NodeFormulaProblem[] = [];
  const variables = new Map<string, readonly ProofVariable[] | null>();

  const visit = (node: Node): Node => {
    const reading =
      shouldRead(node) && !isBlankFormula(node)
        ? readFormula(node.formula)
        : ({ ok: true, text: node.formula } as const);

    variables.set(node.id, reading.ok ? (reading.variables ?? null) : null);

    if (!reading.ok) {
      for (const error of reading.errors) {
        problems.push({ error, formula: node.formula, nodeId: node.id });
      }
    }

    // Spreading a generic and replacing two of its fields widens the result
    // past `Node` as far as `tsc` can tell. Every other field is carried
    // through untouched and both replacements have the field's own type.
    return {
      ...node,
      formula: reading.ok ? reading.text : node.formula,
      premises: node.premises.map(visit),
    } as Node;
  };

  const read = visit(root);

  return { problems, root: read, variables };
}

/** Whether a node's formula is still to be written. */
export function isBlankFormula(node: { readonly formula: string }): boolean {
  return node.formula.trim().length === 0;
}

/**
 * The tree without the premises not yet written (#551): each node whose
 * formula is blank is left out, with everything above it, and what it hung
 * from is sent as a step still to be proved — its rule cleared, which the
 * rule reader sends as {@link OPEN_STEP}. The rest of the tree still compiles,
 * so a mistake elsewhere is reported while the student is mid-edit.
 *
 * `reach` is how far down the gap is felt. In a tree of sequents only the
 * parent's inference cites the missing node, so only the `parent` is opened.
 * Where contexts are inferred from the leaves above (Prawitz), a missing
 * assumption changes every line below it until it is discharged, and the line
 * that discharges it too, so every one of the `ancestors` is opened, or each
 * would fail for want of an assumption the student is still typing.
 *
 * `isBlank` says which nodes count as unwritten; a tree leaf that stands for a
 * hypothesis has no formula of its own and is never one.
 */
export function withoutBlankPremises<
  Node extends {
    readonly formula: string;
    readonly premises: readonly Node[];
    readonly rule: string;
  },
>(
  root: Node,
  reach: "parent" | "ancestors",
  isBlank: (node: Node) => boolean = isBlankFormula,
): Node {
  const visit = (
    node: Node,
  ): { readonly node: Node; readonly gap: boolean } => {
    const kept = node.premises.filter((premise) => !isBlank(premise));
    const above = kept.map(visit);
    const gapHere = kept.length < node.premises.length;
    const gapAbove = above.some((premise) => premise.gap);
    const open = gapHere || (reach === "ancestors" && gapAbove);

    // As in `readNodeFormulas`: two fields replaced, the rest carried through.
    return {
      gap: gapHere || gapAbove,
      node: {
        ...node,
        premises: above.map((premise) => premise.node),
        rule: open ? "" : node.rule,
      } as Node,
    };
  };

  return visit(root).node;
}

/**
 * The theory as a language object, for machinery that reads the theory's *own
 * statements* rather than a student's formulas — the Fitch citation-shape
 * classifier walks the rule signatures this way. Shares the
 * {@link proofLanguage} cache, so a widget already reading lines from the same
 * source pays for no second parse. `null` only where there is no text or it
 * will not read as a spec: a theory that names no sentence sort still declares
 * the rules this walks, and refusing it here would be answering a question
 * nobody asked.
 */
export function theoryLanguage(
  source: ProofText | null | undefined,
): SurfaceLanguage | null {
  const read = proofLanguage(source);

  return read === null ? null : read.language;
}

/**
 * The theory and one exercise's goal declaration — what the compiler reads,
 * having the theory and the declaration in hand and no table yet to join
 * against. The same pair {@link proofTheoryText} hands the widget later, so
 * an author's diagnostic and the student's squiggle come from one reading.
 * A playground's declaration is empty until its proof states something.
 */
export function theoryLanguageSource(
  theory: { readonly source: string },
  theoremDecl: string,
): ProofText {
  return proofText(theory.source, theoremDecl);
}

/**
 * A {@link ProofText}: a theory, and the goal declared over it if any. No
 * theory, no text — `null`, which every reader takes as "no language".
 */
export function proofText(theory: string, goalDecl?: string): ProofText;
export function proofText(
  theory: string | null | undefined,
  goalDecl?: string,
): ProofText | null;
export function proofText(
  theory: string | null | undefined,
  goalDecl = "",
): ProofText | null {
  return theory === null || theory === undefined
    ? null
    : { goalDecl, theory };
}

/**
 * Whether a `publicData` carries a theory at all, in either of its two shapes.
 *
 * The three shaped types' `publicData` guards, and the loose structural guard
 * each of their widgets keeps over the payload it hydrates from, all have to
 * ask this question; asking it in several places is how the tree and Prawitz
 * widgets came to go on demanding `mm0` after the compiler had started
 * freezing `source` instead, which left every concrete forallx exercise
 * unhydrated with the inert server view standing in silence and nothing
 * anywhere saying why. One predicate, so a third shape — if there ever is one
 * — cannot reach some of them and miss the rest.
 */
export function hasTheoryText(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const data = value as { readonly mm0?: unknown; readonly source?: unknown };

  return typeof data.mm0 === "string" || typeof data.source === "string";
}

/**
 * The goal's binders that displace a meaning the theory's language already
 * gave their name — what an author is warned about. The library's lint
 * decides it (`binderShadows`): a notation token or elab literal outranks a
 * term, and a binder of the sort its name's `@vars` pool already has
 * displaces nothing, since every first-order goal must bind the variables
 * it quantifies over.
 */
export function goalBinderShadows(
  source: ProofText | null | undefined,
  goalName: string,
): readonly BinderShadow[] {
  const read = proofLanguage(source);

  return read === null
    ? []
    : binderShadows(read.language, goalBinderScope(source, goalName));
}

/**
 * The goal theorem's binders, name to sort — the scope its proof's lines are
 * read in.
 *
 * A theorem's binders shadow the file's declarations for the length of that
 * theorem, in the engine's math parser and so in the student's line too. The
 * binders come from the declaration read as an MM0 statement (see
 * {@link goalIn}), which is more honest than a regular expression over the
 * same text — it splits `(a b: wff)` into two binders, takes the head of a
 * dependent sort (`(ph: wff x)`), strips a dummy's dot (`{.y: var}`), and
 * leaves a hypothesis binder (`(h: $ … $)`, which carries a formula rather
 * than a type, and introduces no vocabulary) alone.
 */
export function goalBinderScope(
  source: ProofText | null | undefined,
  goalName: string,
): Scope {
  const read = proofLanguage(source);
  const goal = read === null ? null : goalIn(source, read, goalName);

  return goal === null ? new Map() : statementScope(goal);
}

/**
 * The goal named `goalName`: from the exercise's own declaration where that
 * declares it, else from the theory, which is where a goal stated in a theory
 * block lives. The declaration wins because it is the one the exercise wrote;
 * the theory may declare the same name for something else.
 */
function goalIn(
  source: ProofText | null | undefined,
  read: ProofLanguage,
  goalName: string,
): AssertStatement | null {
  return goalWithText(source, read, goalName)?.goal ?? null;
}

/**
 * {@link goalIn}, with the text the goal was read from — the declaration or
 * the theory — which its spans index into.
 */
function goalWithText(
  source: ProofText | null | undefined,
  read: ProofLanguage,
  goalName: string,
): { readonly goal: AssertStatement; readonly text: string } | null {
  if (source === null || source === undefined) {
    return null;
  }

  const declared = findGoal(goalStatements(source.goalDecl), goalName);

  if (declared !== null) {
    return { goal: declared, text: source.goalDecl };
  }

  const inTheory = findGoal(read.language.spec.statements, goalName);

  return inTheory === null ? null : { goal: inTheory, text: source.theory };
}

/** One goal declaration read as statements; MM0's grammar, so no language. */
function goalStatements(goalDecl: string): readonly Statement[] {
  return goalDecl.length === 0 ? [] : parseStatements(goalDecl).statements;
}

/**
 * The last statement declaring `goalName` — last, because a later declaration
 * of a name shadows an earlier one.
 */
function findGoal(
  statements: readonly Statement[],
  goalName: string,
): AssertStatement | null {
  let goal: AssertStatement | null = null;

  for (const statement of statements) {
    if (
      (statement.kind === "theorem" || statement.kind === "axiom") &&
      statement.name === goalName
    ) {
      goal = statement;
    }
  }

  return goal;
}

/**
 * The goal as a *statement* — what the student was asked to prove — or `null`
 * where the text declares no such goal to read.
 *
 * A goal is stored as an MM0 declaration, and a declaration says more than the
 * question does. `theorem unimp {x: var} {a: name}: $ ∀ x (F(x) → G(x)) ; F(a)
 * ⊢ G(a) $` names the theorem, binds its schematic letters and its bound
 * variable, and wraps the statement in `$ … $` — and none of that is the
 * exercise. The name is the engine's handle on the goal, and is not even the
 * id the student meets in a gradebook; `{x: var}` is what makes `∀ x` legal at
 * all. So what comes back is the `>`-chain alone, which is the tree and
 * Prawitz editors' `goalFormula` for every goal that has no `>` in it.
 *
 * Reading the parsed statement rather than cutting the declaration text at its
 * first `$` is what keeps a hypothesis binder (`(h: $ … $)`) from being taken
 * for the statement. What the theory declares about *reading* does not come
 * into it: splitting a declaration is MM0's own grammar, so a theory naming no
 * sentence sort has a statement to show like any other. The formulas inside
 * stay whatever they were, engine text or surface, and only the bookkeeping
 * around them comes off.
 */
export function goalStatementText(
  source: ProofText | null | undefined,
  goalName: string,
): string | null {
  const read = proofLanguage(source);
  const goal = read === null ? null : goalIn(source, read, goalName);

  if (goal === null) {
    return null;
  }

  return [...goal.hypotheses, goal.conclusion]
    .map((part) => ("text" in part ? part.text.trim() : part.sort))
    .join(" > ");
}

/**
 * The goal's hypotheses in citation order — what `#1`, `#2`, … name in a
 * proof over it — as the author wrote them; empty where the text declares no
 * such goal, or the goal has none.
 *
 * The engine numbers hypotheses "in the order they appear in the header":
 * the `(h: $ … $)` binders first, then the `>`-chain, with the conclusion
 * never among them. A binder that names a sort (`{x: var}`, `(a: wff)`)
 * is not a hypothesis and is skipped without taking a number. Read from the
 * parsed declaration for the same reason {@link goalStatementText} is:
 * cutting the text at its dollar signs would take the binders for the
 * statement, or the statement for a binder.
 *
 * The tree editor draws a hypothesis leaf from this list rather than from
 * anything the student typed — the leaf is a citation, and its text is
 * whatever the citation names.
 */
export function goalHypothesisTexts(
  source: ProofText | null | undefined,
  goalName: string,
): readonly string[] {
  const read = proofLanguage(source);
  const goal = read === null ? null : goalIn(source, read, goalName);

  if (goal === null) {
    return [];
  }

  const texts: string[] = [];

  for (const binder of goal.binders) {
    if ("text" in binder.type) {
      texts.push(binder.type.text.trim());
    }
  }

  for (const hypothesis of goal.hypotheses) {
    if ("text" in hypothesis) {
      texts.push(hypothesis.text.trim());
    }
  }

  return texts;
}

/**
 * The context of a sequent goal — its premises, left of the turnstile — in
 * engine text, ready to stand at the head of every sequent a proof of it
 * emits; `""` for a goal with no premises, and `null` where the text declares
 * no such goal or its conclusion is not a sequent in the theory's turnstile.
 *
 * Printed whole rather than split into formulas, so whatever the author put
 * there — a premise, a context metavariable — reaches the engine as it is.
 * The Montague translator needs it because a premise there is *cited*, not
 * assumed: its `PR` lines name formulas the goal already supplies, so every
 * line's context starts from the goal's and the engine checks a `PR` line
 * against it.
 */
export function goalContextText(
  source: ProofText | null | undefined,
  goalName: string,
): string | null {
  const goal = goalContext(source, goalName);

  return goal === null
    ? null
    : contextMembers(goal.language, goal.context).length === 0
      ? ""
      : printTerm(goal.language, goal.context, "engine");
}

/**
 * The same premises one by one, each as a {@link ProofFormulaReader} reads a
 * line stating it; `[]` for a goal with none.
 */
export function goalPremiseTexts(
  source: ProofText | null | undefined,
  goalName: string,
): readonly string[] | null {
  const goal = goalContext(source, goalName);

  return goal === null
    ? null
    : contextMembers(goal.language, goal.context).map((premise) =>
        printTerm(goal.language, premise, "engine"),
      );
}

/** A sequent goal's context, read; `null` where it is not a sequent. */
function goalContext(
  source: ProofText | null | undefined,
  goalName: string,
): { readonly context: Term; readonly language: SurfaceLanguage } | null {
  const read = proofLanguage(source);
  const goal = read === null ? null : goalIn(source, read, goalName);
  const judgement = read === null ? undefined : sortFor(read, "sequent");

  if (read === null || goal === null || judgement === undefined) {
    return null;
  }

  const { language } = read;
  const roles = roleIndex(language);
  const turnstile = roles.termFor("turnstile");
  const contextSort = sortYieldedBy(language, "context-join");
  const result = language.parse(goal.conclusion.text, {
    lints: false,
    scope: statementScope(goal),
    sort: judgement,
  });

  if (
    !result.ok ||
    contextSort === undefined ||
    result.term.kind !== "app" ||
    result.term.term !== turnstile
  ) {
    return null;
  }

  const context = result.term.args.find(
    (argument) => argument.sort === contextSort,
  );

  return context === undefined ? null : { context, language };
}

/** One `$ … $` of a goal declaration that the theory's language refused. */
export interface GoalFormulaProblem {
  readonly error: SpecFormulaError;
  /** The text that would not read, as the author wrote it. */
  readonly formula: string;
}

/**
 * A goal that will not go to the engine: the formulas its language refused,
 * and the variables it uses without binding them (see
 * {@link goalEngineDeclaration}). Either list may be empty, not both.
 */
export type GoalDeclarationReading =
  | {
      readonly ok: true;
      readonly declaration: string;
      /** Whether the conclusion is a sequent: its head is the theory's
       *  turnstile. Always false for a theory that names none. */
      readonly sequent: boolean;
    }
  | {
      readonly ok: false;
      readonly problems: readonly GoalFormulaProblem[];
      readonly unbound: readonly ProofVariable[];
    };

/**
 * The goal's declaration with every `$ … $` in it read through the theory's
 * language and re-printed in engine text, or `null` where the theory names no
 * sort to read at — the same condition that leaves a proof's *lines* alone.
 *
 * A declaration is MM0, and MM0's own math strings are engine text: `∃x` is
 * one token to the engine, and a Calgary sentence letter `P` is a term
 * wanting its elided argument. (The operator spellings are not the problem:
 * `\/`, `->` and the rest are ordinary MM0 notations, and the engine reads
 * them once no delimiter splits them — which is why the forallx theories keep
 * `/` out of their engine delimiters.) So
 * an author writing the goal the way they write the lines — which is the
 * only way a student ever sees it — got a declaration the engine refused,
 * and the refusal surfaced as the widget's "extra proof block with no
 * matching theorem". Reading the goal the way the lines are read closes both
 * halves of that: the engine is handed what it can parse, and what it cannot
 * is an authoring diagnostic with the parser's own complaint.
 *
 * What is rewritten is the math strings alone — hypothesis binders,
 * `>`-chain hypotheses, the conclusion — spliced back into the declaration's
 * own text, so the name, the binders and the shape of the statement stay the
 * author's. Each reads at the sort a tree node reads at (the turnstile's, or
 * the sentence's where there is none); a goal stated as a bare sentence over
 * a theory that also has a turnstile falls back to the sentence sort, since
 * `⊢ P → P` and `P → P` are both things such a theory can be asked to prove.
 *
 * A variable the goal uses and does not bind is refused as well, in
 * `unbound` — a `@vars` token, which in the forallx systems is a name as
 * much as a variable. MM0 has no free variables: the `x` of `∀x F(x)` is a
 * token the engine knows only as one of the declaration's binders,
 * `{x: var}`, and the `a` of `F(a)` only as `{a: name}`. Without
 * that binder the goal reads here, quantifier and all, and then fails in the
 * engine as "unknown token in math string" — which names neither the token
 * nor the cure.
 *
 * Read without the lints. Bracket discipline, chain refusal and closed
 * sentences are the conventions a student's *line* is held to, and a goal is
 * not a student's line: `(∀ x F(x)) ∧ G(a)` is not the book's spelling, but it
 * is grammatical, it means what the engine will take it to mean, and it is
 * the author's to show. What is refused is what is not the language at all —
 * an explicit `snil`, or `F a` juxtaposed where the language spells `F(a)` —
 * since a goal the student could not type in any spelling is not a goal to
 * hand them. Fully parenthesized text, engine output included, reads. `aufbau-proof` never calls this, its
 * students typing engine text by definition.
 */
export function goalEngineDeclaration(
  source: ProofText | null | undefined,
  goalName: string,
): GoalDeclarationReading | null {
  const read = proofLanguage(source);
  const found = read === null ? null : goalWithText(source, read, goalName);
  const judgement = read === null ? undefined : sortFor(read, "sequent");

  if (read === null || found === null || judgement === undefined) {
    return null;
  }

  const { goal, text } = found;
  const { language } = read;
  const turnstile = roleIndex(language).termFor("turnstile");
  const scope = statementScope(goal);
  const sorts =
    read.sentence === undefined || read.sentence === judgement
      ? [judgement]
      : [judgement, read.sentence];
  const problems: GoalFormulaProblem[] = [];
  const unbound = new Map<string, ProofVariable>();
  let declaration = "";
  let cursor = goal.span.start;
  let sequent = false;

  for (const formula of goalFormulas(goal)) {
    const reading = readAtSorts(language, formula.text, scope, sorts);

    declaration += text.slice(cursor, formula.span.start);

    if (reading.ok) {
      declaration += `$ ${reading.text} $`;
      if (formula === goal.conclusion) {
        sequent =
          reading.term.kind === "app" && reading.term.term === turnstile;
      }
      for (const variable of reading.variables ?? []) {
        if (!scope.has(variable.name)) {
          unbound.set(variable.name, variable);
        }
      }
    } else {
      for (const error of reading.errors) {
        problems.push({ error, formula: formula.text.trim() });
      }
      declaration += text.slice(formula.span.start, formula.span.end);
    }

    cursor = formula.span.end;
  }

  declaration += text.slice(cursor, goal.span.end);

  return problems.length > 0 || unbound.size > 0
    ? { ok: false, problems, unbound: [...unbound.values()] }
    : { declaration, ok: true, sequent };
}

/** Every math string a goal declaration carries, in source order. */
function goalFormulas(goal: AssertStatement): readonly MathString[] {
  const formulas: MathString[] = [];

  for (const binder of goal.binders) {
    if ("text" in binder.type) {
      formulas.push(binder.type);
    }
  }

  for (const hypothesis of goal.hypotheses) {
    if ("text" in hypothesis) {
      formulas.push(hypothesis);
    }
  }

  formulas.push(goal.conclusion);

  return formulas.sort(
    (first, second) => first.span.start - second.span.start,
  );
}

/**
 * Read `text` at the first of `sorts` it reads at.
 *
 * A refusal that is *only* a sort mismatch means the text read as a term of
 * some other sort, which the next sort may be; anything else is the parser's
 * real complaint. When nothing reads, the complaint reported is the first
 * that was more than a mismatch, and the first attempt's otherwise.
 */
function readAtSorts(
  language: SurfaceLanguage,
  text: string,
  scope: Scope,
  sorts: readonly string[],
):
  | (ProofFormulaReading & { readonly ok: true; readonly term: Term })
  | (ProofFormulaReading & { readonly ok: false }) {
  const refusals: (readonly Diagnostic[])[] = [];

  for (const sort of sorts) {
    const result = language.parse(text, { lints: false, scope, sort });

    if (result.ok) {
      return {
        ok: true,
        term: result.term,
        text: printTerm(language, result.term, "engine"),
        variables: termVariables(language, result.term),
      };
    }

    refusals.push(result.diagnostics);
  }

  const refusal =
    refusals.find(
      (diagnostics) =>
        !diagnostics.every((one) => one.id === "term_not_sentence"),
    ) ??
    refusals[0] ??
    [];

  return { errors: formulaParseErrors(refusal), ok: false };
}
