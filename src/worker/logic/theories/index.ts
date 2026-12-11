/**
 * Carnap's built-in proof theories: one `.mm0` file per system a course can set
 * proofs in, and the one place their text lives.
 *
 * A theory is an ordinary MM0 theory — sorts, terms, notations, and the axioms
 * that are the system's rules — which the Aufbau compiler and verifier read
 * directly. An `:::aufbau-mm0` block names one by its path instead of carrying
 * three hundred lines of MM0 in the lesson source.
 *
 * **A theory may also be a language.** Both forallx files —
 * `forallx-calgary.mm0` and `forallx-magnus.mm0` — carry
 * `@syntax` annotations and are registered by `../specs` under the language id
 * of the same stem, so `system=` on a model or translation exercise and `src=`
 * on a proof exercise's theory block name the same bytes and cannot disagree
 * about what `A` means. Two things follow for anyone reading these files. The
 * annotations are *not* the engine's — the systems join
 * (`exercise-kit/systems/join.ts`) strips them where an exercise's frozen
 * text is read back, and anything else handing this text to the compiler
 * must too. And a
 * file that plays both roles cannot spell its context separator `,`, because
 * the comma is the student's argument separator; it says so itself with
 * `@syntax role context-join`, which is what the proof types read.
 *
 * **Everything is named by a URL.** These paths are real: the route at
 * {@link THEORY_ROUTE_PREFIX} serves this same text, so an author can open one
 * and read the rule names and the commentary that ships with them. The
 * compiler, though, never goes over the wire for a built-in — it answers from
 * the module graph below. Same address, same bytes, no network, which is what
 * lets a theory resolve identically in the worker, in the browser preview
 * (`src/client/editor-preview.ts` runs this compiler too), and in tests that
 * call `compileCarnapMarkdown` with no server anywhere.
 *
 * That is the seam the rest of the namespace grew into. **There are two
 * backings now.** A built-in answers from the module graph above; an
 * instructor-hosted theory is a URL under `/content/` (see
 * {@link hostedTheoryPath}) answered by a store read in the Worker and by a
 * same-origin fetch in the author's browser — which is how one address means
 * one thing in both places. A foreign origin is the branch after that, and is
 * still refused. What a path *means* did not change when the second backing
 * was added, and that is the property the namespace exists for.
 *
 * **Why `.mm0` files rather than string constants** is the argument in
 * `../specs/index.ts`, and the shape is the same: the import attribute costs no
 * loader configuration under workerd, `bun build`, or `bun test` alike (see
 * `src/text-modules.d.ts`). Unlike a spec, a theory is not parsed here — it is
 * text handed to the engine — so there is nothing for this module to validate.
 * What proves these good is that `scripts/forallx-verify.ts`,
 * `scripts/magnus-verify.ts` and `scripts/gentzen-verify.ts` compile real
 * proofs against them through the real compiler and verifier.
 */

import bonevacSl from "./bonevac-sl.mm0" with { type: "text" };
import { CALGARY_FILES } from "./calgary";
import carnapProp from "./carnap-prop.mm0" with { type: "text" };
import forallxCalgaryDerived from "./derived/forallx-calgary.mm0" with {
  type: "text",
};
import forallxMagnusDerived from "./derived/forallx-magnus.mm0" with {
  type: "text",
};
import forallxMagnus from "./forallx-magnus.mm0" with { type: "text" };
import forallxUbc from "./forallx-ubc.mm0" with { type: "text" };
import gentzenLk from "./gentzen-lk.mm0" with { type: "text" };
import goldfarbProp from "./goldfarb-prop.mm0" with { type: "text" };
import hardegreeK from "./hardegree-k.mm0" with { type: "text" };
import hardegreeL from "./hardegree-l.mm0" with { type: "text" };
import hardegreeMpl from "./hardegree-mpl.mm0" with { type: "text" };
import hardegreePl from "./hardegree-pl.mm0" with { type: "text" };
import hardegreeSl from "./hardegree-sl.mm0" with { type: "text" };
import hardegreeWtl from "./hardegree-wtl.mm0" with { type: "text" };
import { type JoinedTheory, joinTheory } from "./join";
import lemmonCore from "./lemmon/core.mm0" with { type: "text" };
import goldfarbHead from "./lemmon/goldfarb-head.mm0" with { type: "text" };
import goldfarbPlus from "./lemmon/goldfarb-plus.mm0" with { type: "text" };
import goldfarbRules from "./lemmon/goldfarb-rules.mm0" with { type: "text" };
import lemmonIdentity from "./lemmon/identity.mm0" with { type: "text" };
import landeHead from "./lemmon/lande-head.mm0" with { type: "text" };
import landeRules from "./lemmon/lande-rules.mm0" with { type: "text" };
import lemmonHead from "./lemmon/lemmon-head.mm0" with { type: "text" };
import lemmonRules from "./lemmon/lemmon-rules.mm0" with { type: "text" };
import lemmonLettersAe from "./lemmon/letters-ae.mm0" with { type: "text" };
import lemmonRewriting from "./lemmon/rewriting.mm0" with { type: "text" };
import lemmonRewritingQuantifiers from "./lemmon/rewriting-quantifiers.mm0" with {
  type: "text",
};
import tomassiHead from "./lemmon/tomassi-head.mm0" with { type: "text" };
import tomassiRules from "./lemmon/tomassi-rules.mm0" with { type: "text" };
import truthFunctional from "./lemmon/truth-functional.mm0" with {
  type: "text",
};
import modal4 from "./modal/4.mm0" with { type: "text" };
import modal4r from "./modal/4r.mm0" with { type: "text" };
import modalB from "./modal/b.mm0" with { type: "text" };
import modalD from "./modal/d.mm0" with { type: "text" };
import modalT from "./modal/t.mm0" with { type: "text" };
import carnapBookFolHead from "./montague/carnap-book-fol-head.mm0" with {
  type: "text",
};
import montaguePropCore from "./montague/carnap-prop-core.mm0" with {
  type: "text",
};
import folBook from "./montague/fol-book.mm0" with { type: "text" };
import folCore from "./montague/fol-core.mm0" with { type: "text" };
import folKm from "./montague/fol-km.mm0" with { type: "text" };
import hardegree4 from "./montague/hardegree-4.mm0" with { type: "text" };
import hardegree5 from "./montague/hardegree-5.mm0" with { type: "text" };
import hardegreeB from "./montague/hardegree-b.mm0" with { type: "text" };
import hardegreeD from "./montague/hardegree-d.mm0" with { type: "text" };
import hardegreeT from "./montague/hardegree-t.mm0" with { type: "text" };
import kalishMontagueQcHead from "./montague/kalish-montague-qc-head.mm0" with {
  type: "text",
};
import propBook from "./montague/prop-book.mm0" with { type: "text" };
import propKm from "./montague/prop-km.mm0" with { type: "text" };
import openLogicIntuitionistic from "./open-logic-intuitionistic.mm0" with {
  type: "text",
};
import openLogicModalK from "./open-logic-modal-k.mm0" with { type: "text" };
import openLogicSimpleS5 from "./open-logic-simple-s5.mm0" with {
  type: "text",
};
import openLogicTableaux from "./open-logic-tableaux.mm0" with {
  type: "text",
};

/** Every built-in artifact's URL begins here, which is what the route matches on. */
export const THEORY_ROUTE_PREFIX = "/theories/";

/**
 * A `-plus` system: a book's basic system with its derived rules after it.
 *
 * Both forallx editions ship twice, because a course wants both — the basic
 * rules alone while those are what is being taught, the book's derived rules
 * once it is past that chapter — and every derived rule is a theorem of the
 * basic set, so the second is the first with axioms appended. The appended
 * text lives in `derived/`, one fragment per base file, and is not a theory on
 * its own: it names sorts and terms the base declares, so `derived/` is not
 * registered and the route does not serve it. The composition is exactly how
 * an `:::aufbau-mm0` block with a `src=` and a body composes, so what an author
 * reads at the `-plus` address is one file, the base header first.
 *
 * Old Carnap draws the same line, as `…FOL2019` against `…FOLPlus2019`.
 */
function withDerivedRules(base: string, derived: string): string {
  return `${base}\n${derived}`;
}

/**
 * The normal modal logics past K: the Open Logic Project's K tableaux with
 * the rules for each one's accessibility relation after them (`more-rules`,
 * its table of logics), by file name, one fragment per rule pair from
 * `modal/`. As with `derived/`, a fragment names what the K file declares and
 * is not served alone; a logic is one file at its address, K's header first.
 * Each is its own system so that K, and every logic short of S5, still
 * refuses the rules it lacks.
 */
export const MODAL_LOGICS: Readonly<Record<string, readonly string[]>> = {
  "open-logic-modal-b.mm0": [modalT, modalB],
  "open-logic-modal-d.mm0": [modalD],
  "open-logic-modal-k4.mm0": [modal4],
  "open-logic-modal-s4.mm0": [modalT, modal4],
  "open-logic-modal-s5.mm0": [modalT, modal4, modal4r],
  "open-logic-modal-t.mm0": [modalT],
};

/**
 * The systems the Montague proof format ships with, each composed from
 * `montague/` the way a modal logic is from `modal/`: the Carnap book's `Prop`
 * and Kalish and Montague's `SC` share their language and every rule but ID
 * and repetition, so they share one file, and each ends it with its own
 * (`prop-book.mm0`, `prop-km.mm0`): the head of the ID chain (see the shared
 * file's header for why the head cannot be added from outside), and for
 * Kalish and Montague the R the old Carnap left out.
 * The first-order pair, the book's `FirstOrder` and Kalish and Montague's
 * `QC`, share `fol-core.mm0` between a header of their own (the sentence
 * sort differs: `QC`'s carries the implicit-box hypothesis) and an ending of
 * their own (ID, the quantifier rules, and Kalish and Montague's R). Hardegree's modal systems past K are `hardegree-k.mm0` with each one's
 * rules after it, as the old Carnap composes them: B includes T's rules, S4
 * is T and 4, S5 is T, B and 5.
 */
export const MONTAGUE_SYSTEMS: Readonly<Record<string, readonly string[]>> = {
  "carnap-book-fol.mm0": [carnapBookFolHead, folCore, folBook],
  "carnap-book-prop.mm0": [montaguePropCore, propBook],
  "hardegree-4.mm0": [hardegreeK, hardegree4],
  "hardegree-5.mm0": [hardegreeK, hardegree5],
  "hardegree-b.mm0": [hardegreeK, hardegreeT, hardegreeB],
  "hardegree-d.mm0": [hardegreeK, hardegreeD],
  "hardegree-s4.mm0": [hardegreeK, hardegreeT, hardegree4],
  "hardegree-s5.mm0": [hardegreeK, hardegreeT, hardegreeB, hardegree5],
  "hardegree-t.mm0": [hardegreeK, hardegreeT],
  "kalish-montague-qc.mm0": [kalishMontagueQcHead, folCore, folKm],
  "kalish-montague-sc.mm0": [montaguePropCore, propKm],
};

/**
 * The systems the Lemmon proof format ships with, composed from `lemmon/` the
 * way the Montague ones are from `montague/`. Each is a header of its own
 * (its language), the first-order text they share, and its rules; between
 * them, identity, the predicate letters `A` and `E` where those are not its
 * quantifiers, and rewriting inside a sentence or truth-functional
 * consequence where its rules need it. Goldfarb's propositional system has a
 * language of its own, and a file of its own.
 */
export const LEMMON_SYSTEMS: Readonly<Record<string, readonly string[]>> = {
  "goldfarb.mm0": [goldfarbHead, lemmonCore, truthFunctional, goldfarbRules],
  "goldfarb-plus.mm0": [
    goldfarbHead,
    lemmonCore,
    truthFunctional,
    goldfarbRules,
    goldfarbPlus,
  ],
  "lande.mm0": [
    landeHead,
    lemmonCore,
    lemmonLettersAe,
    lemmonIdentity,
    lemmonRewriting,
    lemmonRewritingQuantifiers,
    landeRules,
  ],
  "lemmon.mm0": [
    lemmonHead,
    lemmonCore,
    lemmonLettersAe,
    lemmonIdentity,
    lemmonRewriting,
    lemmonRewritingQuantifiers,
    lemmonRules,
  ],
  "tomassi.mm0": [tomassiHead, lemmonCore, lemmonIdentity, tomassiRules],
};

/**
 * Every file that ships, as it is written and served, by what its URL ends
 * with. Keyed with the extension because that is what both the route parameter
 * and the tail of an authored `src=` hand back — one string to compare, no
 * stem to reconstruct. One with a directory in its name is a part, for a
 * theory to import, and no theory by itself.
 */
export const THEORY_FILES: Readonly<Record<string, string>> = {
  "bonevac-sl.mm0": bonevacSl,
  "carnap-prop.mm0": carnapProp,
  ...Object.fromEntries(
    Object.entries(CALGARY_FILES).map(([src, text]) => [
      src.slice(THEORY_ROUTE_PREFIX.length),
      text,
    ]),
  ),
  "forallx-calgary-plus.mm0": withDerivedRules(
    'import "/theories/forallx-calgary.mm0";',
    forallxCalgaryDerived,
  ),
  "forallx-magnus.mm0": forallxMagnus,
  "forallx-magnus-plus.mm0": withDerivedRules(
    forallxMagnus,
    forallxMagnusDerived,
  ),
  "forallx-ubc.mm0": forallxUbc,
  "gentzen-lk.mm0": gentzenLk,
  "goldfarb-prop.mm0": goldfarbProp,
  "hardegree-k.mm0": hardegreeK,
  "hardegree-l.mm0": hardegreeL,
  "hardegree-mpl.mm0": hardegreeMpl,
  "hardegree-pl.mm0": hardegreePl,
  "hardegree-wtl.mm0": hardegreeWtl,
  "hardegree-sl.mm0": hardegreeSl,
  "open-logic-intuitionistic.mm0": openLogicIntuitionistic,
  "open-logic-modal-k.mm0": openLogicModalK,
  ...Object.fromEntries(
    Object.entries(MODAL_LOGICS).map(([name, fragments]) => [
      name,
      [openLogicModalK, ...fragments].join("\n"),
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(MONTAGUE_SYSTEMS).map(([name, parts]) => [
      name,
      parts.join("\n"),
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(LEMMON_SYSTEMS).map(([name, parts]) => [
      name,
      parts.join("\n"),
    ]),
  ),
  "open-logic-simple-s5.mm0": openLogicSimpleS5,
  "open-logic-tableaux.mm0": openLogicTableaux,
};

/** A shipped file with everything it imports, which is all shipped too. */
export function builtInTheory(asWritten: string): JoinedTheory {
  return joinTheory(asWritten, theoryByPath);
}

/**
 * Every theory that ships, whole: its file with what it imports in place.
 */
export const THEORY_SOURCES: Readonly<Record<string, string>> =
  Object.fromEntries(
    Object.entries(THEORY_FILES)
      .filter(([name]) => !name.includes("/"))
      .map(([name, text]) => [name, builtInTheory(text).text]),
  );

/**
 * Every built-in path, in the form an author writes. What a diagnostic lists
 * when the one they wrote names nothing.
 */
export const BUILT_IN_THEORY_PATHS: readonly string[] = Object.keys(
  THEORY_FILES,
)
  .map((fileName) => `${THEORY_ROUTE_PREFIX}${fileName}`)
  .sort();

/**
 * The same artifacts by the *id* an exercise's `system=` names them with, which
 * is each file's stem.
 *
 * Two ways of naming one thing, and deliberately so. `src=` on a theory block
 * takes an address, because an address is a thing this site serves and a person
 * can open; `system=` on an exercise takes a name in scope, and the names in
 * scope are the blocks a document declares plus these. Keeping the id equal to
 * the stem is what stops those being two vocabularies for the same file — the
 * point `../specs` has made since it was written.
 */
export const BUILT_IN_SYSTEM_IDS: readonly string[] = Object.keys(
  THEORY_SOURCES,
)
  .map((fileName) => fileName.replace(/\.mm0$/, ""))
  .sort();

/**
 * How a caller answers for the paths this module cannot: an instructor-hosted
 * theory, whose bytes live in the database rather than in the module graph.
 *
 * `null` is the only failure, and that is a decision rather than a shortcut.
 * "No such revision", "that revision belongs to somebody else" and "that item
 * is a lesson, not a theory" are one miss, because telling them apart would
 * make `src=` an oracle for the existence of other people's revision ids.
 *
 * Async because one implementation reads a database and the other fetches;
 * built-ins never go through it, so the common lesson still compiles with no
 * server anywhere.
 */
export type TheoryResolver = (path: string) => Promise<string | null>;

/**
 * The other backing: where a theory an instructor *hosts* lives.
 *
 * A revision, never an item, and that is the whole safety property. A lesson
 * freezes the theory text when it compiles, so what a `src=` names has to stay
 * the thing that was frozen — an author revising their theory must not silently
 * repoint somebody's saved lesson at rules it was never checked against. A
 * revision is immutable, so naming one is immutable by construction rather than
 * by anybody remembering. There is deliberately no "latest" spelling.
 *
 * These two functions are the only place the shape of that path is written
 * down. Three readers have to agree on it — the route that serves the bytes,
 * the Worker resolver that reads them out of the database at compile time, and
 * the author's browser, which fetches the same URL to compile the live preview.
 */
export const HOSTED_THEORY_PREFIX = "/content/revisions/";

/**
 * Ends in `.mm0` so the address says what it is, and so it reads like the
 * built-in paths beside it in an authored line.
 */
export const HOSTED_THEORY_SUFFIX = "/theory.mm0";

/** Where the MM0 of a given content revision is served. */
export function hostedTheoryPath(revisionId: string): string {
  return `${HOSTED_THEORY_PREFIX}${revisionId}${HOSTED_THEORY_SUFFIX}`;
}

/**
 * The revision a hosted-theory path names, or `null` when the path is not one.
 *
 * Rejects an empty id and one carrying a `/` of its own, so that a resolver
 * cannot be talked into reading some other route's parameter as a revision id.
 */
export function hostedTheoryRevisionId(path: string): string | null {
  if (
    !path.startsWith(HOSTED_THEORY_PREFIX) ||
    !path.endsWith(HOSTED_THEORY_SUFFIX)
  ) {
    return null;
  }

  const id = path.slice(
    HOSTED_THEORY_PREFIX.length,
    path.length - HOSTED_THEORY_SUFFIX.length,
  );

  return id.length === 0 || id.includes("/") ? null : id;
}

/** The whole theory a file name stands for, or `null`; a part is not one. */
export function theorySourceByFileName(fileName: string): string | null {
  return THEORY_SOURCES[fileName] ?? null;
}

/**
 * The file an author's path names, as it is written, or `null` when no built-in answers to it —
 * including when the path is not under {@link THEORY_ROUTE_PREFIX} at all, since
 * to this resolver those are the same miss. Callers distinguish a remote URL
 * from a mistyped path before asking; see the `aufbau-mm0` compiler.
 */
export function theoryByPath(path: string): string | null {
  if (!path.startsWith(THEORY_ROUTE_PREFIX)) {
    return null;
  }

  return THEORY_FILES[path.slice(THEORY_ROUTE_PREFIX.length)] ?? null;
}
