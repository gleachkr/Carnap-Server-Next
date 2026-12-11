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

import bonevacSl_language from "./bonevac-sl/language.mm0" with {
  type: "text",
};
import bonevacSl_rules from "./bonevac-sl/rules.mm0" with { type: "text" };
import bonevacSl from "./bonevac-sl.mm0" with { type: "text" };
import { CALGARY_FILES } from "./calgary";
import carnapBookFol from "./carnap-book-fol.mm0" with { type: "text" };
import carnapBookProp from "./carnap-book-prop.mm0" with { type: "text" };
import carnapProp from "./carnap-prop.mm0" with { type: "text" };
import forallxCalgaryPlus from "./forallx-calgary-plus.mm0" with {
  type: "text",
};
import forallxMagnus_language from "./forallx-magnus/language.mm0" with {
  type: "text",
};
import forallxMagnus_letters from "./forallx-magnus/letters.mm0" with {
  type: "text",
};
import forallxMagnus_names from "./forallx-magnus/names.mm0" with {
  type: "text",
};
import forallxMagnus_rules from "./forallx-magnus/rules.mm0" with {
  type: "text",
};
import forallxMagnus from "./forallx-magnus.mm0" with { type: "text" };
import forallxMagnusPlus from "./forallx-magnus-plus.mm0" with {
  type: "text",
};
import forallxUbc_language from "./forallx-ubc/language.mm0" with {
  type: "text",
};
import forallxUbc_rules from "./forallx-ubc/rules.mm0" with { type: "text" };
import forallxUbc from "./forallx-ubc.mm0" with { type: "text" };
import gentzenLk_language from "./gentzen-lk/language.mm0" with {
  type: "text",
};
import gentzenLk_rules from "./gentzen-lk/rules.mm0" with { type: "text" };
import gentzenLk from "./gentzen-lk.mm0" with { type: "text" };
import goldfarb from "./goldfarb.mm0" with { type: "text" };
import goldfarbPlus from "./goldfarb-plus.mm0" with { type: "text" };
import goldfarbProp_language from "./goldfarb-prop/language.mm0" with {
  type: "text",
};
import goldfarbProp_rules from "./goldfarb-prop/rules.mm0" with {
  type: "text",
};
import goldfarbProp from "./goldfarb-prop.mm0" with { type: "text" };
import hardegree4 from "./hardegree-4.mm0" with { type: "text" };
import hardegree5 from "./hardegree-5.mm0" with { type: "text" };
import hardegreeB from "./hardegree-b.mm0" with { type: "text" };
import hardegreeD from "./hardegree-d.mm0" with { type: "text" };
import hardegreeK_language from "./hardegree-k/language.mm0" with {
  type: "text",
};
import hardegreeK_rules from "./hardegree-k/rules.mm0" with { type: "text" };
import hardegreeK from "./hardegree-k.mm0" with { type: "text" };
import hardegreeL_language from "./hardegree-l/language.mm0" with {
  type: "text",
};
import hardegreeL_rules from "./hardegree-l/rules.mm0" with { type: "text" };
import hardegreeL from "./hardegree-l.mm0" with { type: "text" };
import hardegreeMpl_language from "./hardegree-mpl/language.mm0" with {
  type: "text",
};
import hardegreeMpl_rules from "./hardegree-mpl/rules.mm0" with {
  type: "text",
};
import hardegreeMpl from "./hardegree-mpl.mm0" with { type: "text" };
import hardegreePl_language from "./hardegree-pl/language.mm0" with {
  type: "text",
};
import hardegreePl_rules from "./hardegree-pl/rules.mm0" with {
  type: "text",
};
import hardegreePl from "./hardegree-pl.mm0" with { type: "text" };
import hardegreeS4 from "./hardegree-s4.mm0" with { type: "text" };
import hardegreeS5 from "./hardegree-s5.mm0" with { type: "text" };
import hardegreeSl_language from "./hardegree-sl/language.mm0" with {
  type: "text",
};
import hardegreeSl_rules from "./hardegree-sl/rules.mm0" with {
  type: "text",
};
import hardegreeSl from "./hardegree-sl.mm0" with { type: "text" };
import hardegreeT from "./hardegree-t.mm0" with { type: "text" };
import hardegreeWtl_language from "./hardegree-wtl/language.mm0" with {
  type: "text",
};
import hardegreeWtl_rules from "./hardegree-wtl/rules.mm0" with {
  type: "text",
};
import hardegreeWtl from "./hardegree-wtl.mm0" with { type: "text" };
import { type JoinedTheory, joinTheory } from "./join";
import kalishMontagueQc from "./kalish-montague-qc.mm0" with { type: "text" };
import kalishMontagueSc from "./kalish-montague-sc.mm0" with { type: "text" };
import lande from "./lande.mm0" with { type: "text" };
import lemmon_core from "./lemmon/core.mm0" with { type: "text" };
import lemmon_goldfarbHead from "./lemmon/goldfarb-head.mm0" with {
  type: "text",
};
import lemmon_goldfarbPlus from "./lemmon/goldfarb-plus.mm0" with {
  type: "text",
};
import lemmon_goldfarbRules from "./lemmon/goldfarb-rules.mm0" with {
  type: "text",
};
import lemmon_identity from "./lemmon/identity.mm0" with { type: "text" };
import lemmon_landeHead from "./lemmon/lande-head.mm0" with { type: "text" };
import lemmon_landeRules from "./lemmon/lande-rules.mm0" with {
  type: "text",
};
import lemmon_lemmonHead from "./lemmon/lemmon-head.mm0" with {
  type: "text",
};
import lemmon_lemmonRules from "./lemmon/lemmon-rules.mm0" with {
  type: "text",
};
import lemmon_lettersAe from "./lemmon/letters-ae.mm0" with { type: "text" };
import lemmon_rewriting from "./lemmon/rewriting.mm0" with { type: "text" };
import lemmon_rewritingQuantifiers from "./lemmon/rewriting-quantifiers.mm0" with {
  type: "text",
};
import lemmon_tomassiHead from "./lemmon/tomassi-head.mm0" with {
  type: "text",
};
import lemmon_tomassiRules from "./lemmon/tomassi-rules.mm0" with {
  type: "text",
};
import lemmon_truthFunctional from "./lemmon/truth-functional.mm0" with {
  type: "text",
};
import lemmon from "./lemmon.mm0" with { type: "text" };
import montague_carnapBookFolHead from "./montague/carnap-book-fol-head.mm0" with {
  type: "text",
};
import montague_carnapPropCore from "./montague/carnap-prop-core.mm0" with {
  type: "text",
};
import montague_folBook from "./montague/fol-book.mm0" with { type: "text" };
import montague_folCore from "./montague/fol-core.mm0" with { type: "text" };
import montague_folKm from "./montague/fol-km.mm0" with { type: "text" };
import montague_hardegree4 from "./montague/hardegree-4.mm0" with {
  type: "text",
};
import montague_hardegree5 from "./montague/hardegree-5.mm0" with {
  type: "text",
};
import montague_hardegreeB from "./montague/hardegree-b.mm0" with {
  type: "text",
};
import montague_hardegreeD from "./montague/hardegree-d.mm0" with {
  type: "text",
};
import montague_hardegreeT from "./montague/hardegree-t.mm0" with {
  type: "text",
};
import montague_kalishMontagueQcHead from "./montague/kalish-montague-qc-head.mm0" with {
  type: "text",
};
import montague_propBook from "./montague/prop-book.mm0" with {
  type: "text",
};
import montague_propKm from "./montague/prop-km.mm0" with { type: "text" };
import openLogicIntuitionistic_language from "./open-logic-intuitionistic/language.mm0" with {
  type: "text",
};
import openLogicIntuitionistic_rules from "./open-logic-intuitionistic/rules.mm0" with {
  type: "text",
};
import openLogicIntuitionistic from "./open-logic-intuitionistic.mm0" with {
  type: "text",
};
import openLogicModal_4 from "./open-logic-modal/4.mm0" with { type: "text" };
import openLogicModal_4r from "./open-logic-modal/4r.mm0" with {
  type: "text",
};
import openLogicModal_b from "./open-logic-modal/b.mm0" with { type: "text" };
import openLogicModal_d from "./open-logic-modal/d.mm0" with { type: "text" };
import openLogicModal_t from "./open-logic-modal/t.mm0" with { type: "text" };
import openLogicModalB from "./open-logic-modal-b.mm0" with { type: "text" };
import openLogicModalD from "./open-logic-modal-d.mm0" with { type: "text" };
import openLogicModalK_language from "./open-logic-modal-k/language.mm0" with {
  type: "text",
};
import openLogicModalK_rules from "./open-logic-modal-k/rules.mm0" with {
  type: "text",
};
import openLogicModalK from "./open-logic-modal-k.mm0" with { type: "text" };
import openLogicModalK4 from "./open-logic-modal-k4.mm0" with {
  type: "text",
};
import openLogicModalS4 from "./open-logic-modal-s4.mm0" with {
  type: "text",
};
import openLogicModalS5 from "./open-logic-modal-s5.mm0" with {
  type: "text",
};
import openLogicModalT from "./open-logic-modal-t.mm0" with { type: "text" };
import openLogicSimpleS5_language from "./open-logic-simple-s5/language.mm0" with {
  type: "text",
};
import openLogicSimpleS5_rules from "./open-logic-simple-s5/rules.mm0" with {
  type: "text",
};
import openLogicSimpleS5 from "./open-logic-simple-s5.mm0" with {
  type: "text",
};
import openLogicTableaux_language from "./open-logic-tableaux/language.mm0" with {
  type: "text",
};
import openLogicTableaux_rules from "./open-logic-tableaux/rules.mm0" with {
  type: "text",
};
import openLogicTableaux from "./open-logic-tableaux.mm0" with {
  type: "text",
};
import tomassi from "./tomassi.mm0" with { type: "text" };

/** Every built-in artifact's URL begins here, which is what the route matches on. */
export const THEORY_ROUTE_PREFIX = "/theories/";

/**
 * Every file that ships, as it is written and served, by what its URL ends
 * with. Keyed with the extension because that is what both the route parameter
 * and the tail of an authored `src=` hand back — one string to compare, no
 * stem to reconstruct.
 *
 * A file at the top is a theory a course can name; one in a folder is a part,
 * for a theory to import, and no theory by itself. A theory made of parts is a
 * file of `import` lines, so what an author reads at its address says how it
 * is put together: forallx's two editions in four parts each, the Lemmon and
 * Montague formats' systems from their shared texts, the modal logics as K
 * with each one's rules after it, and a `-plus` system as its base with the
 * book's derived rules after that.
 */
export const THEORY_FILES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    Object.entries(CALGARY_FILES).map(([src, text]) => [
      src.slice(THEORY_ROUTE_PREFIX.length),
      text,
    ]),
  ),
  "bonevac-sl.mm0": bonevacSl,
  "bonevac-sl/language.mm0": bonevacSl_language,
  "bonevac-sl/rules.mm0": bonevacSl_rules,
  "carnap-book-fol.mm0": carnapBookFol,
  "carnap-book-prop.mm0": carnapBookProp,
  "carnap-prop.mm0": carnapProp,
  "forallx-calgary-plus.mm0": forallxCalgaryPlus,
  "forallx-magnus-plus.mm0": forallxMagnusPlus,
  "forallx-magnus.mm0": forallxMagnus,
  "forallx-magnus/language.mm0": forallxMagnus_language,
  "forallx-magnus/letters.mm0": forallxMagnus_letters,
  "forallx-magnus/names.mm0": forallxMagnus_names,
  "forallx-magnus/rules.mm0": forallxMagnus_rules,
  "forallx-ubc.mm0": forallxUbc,
  "forallx-ubc/language.mm0": forallxUbc_language,
  "forallx-ubc/rules.mm0": forallxUbc_rules,
  "gentzen-lk.mm0": gentzenLk,
  "gentzen-lk/language.mm0": gentzenLk_language,
  "gentzen-lk/rules.mm0": gentzenLk_rules,
  "goldfarb-plus.mm0": goldfarbPlus,
  "goldfarb-prop.mm0": goldfarbProp,
  "goldfarb-prop/language.mm0": goldfarbProp_language,
  "goldfarb-prop/rules.mm0": goldfarbProp_rules,
  "goldfarb.mm0": goldfarb,
  "hardegree-4.mm0": hardegree4,
  "hardegree-5.mm0": hardegree5,
  "hardegree-b.mm0": hardegreeB,
  "hardegree-d.mm0": hardegreeD,
  "hardegree-k.mm0": hardegreeK,
  "hardegree-k/language.mm0": hardegreeK_language,
  "hardegree-k/rules.mm0": hardegreeK_rules,
  "hardegree-l.mm0": hardegreeL,
  "hardegree-l/language.mm0": hardegreeL_language,
  "hardegree-l/rules.mm0": hardegreeL_rules,
  "hardegree-mpl.mm0": hardegreeMpl,
  "hardegree-mpl/language.mm0": hardegreeMpl_language,
  "hardegree-mpl/rules.mm0": hardegreeMpl_rules,
  "hardegree-pl.mm0": hardegreePl,
  "hardegree-pl/language.mm0": hardegreePl_language,
  "hardegree-pl/rules.mm0": hardegreePl_rules,
  "hardegree-s4.mm0": hardegreeS4,
  "hardegree-s5.mm0": hardegreeS5,
  "hardegree-sl.mm0": hardegreeSl,
  "hardegree-sl/language.mm0": hardegreeSl_language,
  "hardegree-sl/rules.mm0": hardegreeSl_rules,
  "hardegree-t.mm0": hardegreeT,
  "hardegree-wtl.mm0": hardegreeWtl,
  "hardegree-wtl/language.mm0": hardegreeWtl_language,
  "hardegree-wtl/rules.mm0": hardegreeWtl_rules,
  "kalish-montague-qc.mm0": kalishMontagueQc,
  "kalish-montague-sc.mm0": kalishMontagueSc,
  "lande.mm0": lande,
  "lemmon.mm0": lemmon,
  "lemmon/core.mm0": lemmon_core,
  "lemmon/goldfarb-head.mm0": lemmon_goldfarbHead,
  "lemmon/goldfarb-plus.mm0": lemmon_goldfarbPlus,
  "lemmon/goldfarb-rules.mm0": lemmon_goldfarbRules,
  "lemmon/identity.mm0": lemmon_identity,
  "lemmon/lande-head.mm0": lemmon_landeHead,
  "lemmon/lande-rules.mm0": lemmon_landeRules,
  "lemmon/lemmon-head.mm0": lemmon_lemmonHead,
  "lemmon/lemmon-rules.mm0": lemmon_lemmonRules,
  "lemmon/letters-ae.mm0": lemmon_lettersAe,
  "lemmon/rewriting-quantifiers.mm0": lemmon_rewritingQuantifiers,
  "lemmon/rewriting.mm0": lemmon_rewriting,
  "lemmon/tomassi-head.mm0": lemmon_tomassiHead,
  "lemmon/tomassi-rules.mm0": lemmon_tomassiRules,
  "lemmon/truth-functional.mm0": lemmon_truthFunctional,
  "montague/carnap-book-fol-head.mm0": montague_carnapBookFolHead,
  "montague/carnap-prop-core.mm0": montague_carnapPropCore,
  "montague/fol-book.mm0": montague_folBook,
  "montague/fol-core.mm0": montague_folCore,
  "montague/fol-km.mm0": montague_folKm,
  "montague/hardegree-4.mm0": montague_hardegree4,
  "montague/hardegree-5.mm0": montague_hardegree5,
  "montague/hardegree-b.mm0": montague_hardegreeB,
  "montague/hardegree-d.mm0": montague_hardegreeD,
  "montague/hardegree-t.mm0": montague_hardegreeT,
  "montague/kalish-montague-qc-head.mm0": montague_kalishMontagueQcHead,
  "montague/prop-book.mm0": montague_propBook,
  "montague/prop-km.mm0": montague_propKm,
  "open-logic-intuitionistic.mm0": openLogicIntuitionistic,
  "open-logic-intuitionistic/language.mm0": openLogicIntuitionistic_language,
  "open-logic-intuitionistic/rules.mm0": openLogicIntuitionistic_rules,
  "open-logic-modal-b.mm0": openLogicModalB,
  "open-logic-modal-d.mm0": openLogicModalD,
  "open-logic-modal-k.mm0": openLogicModalK,
  "open-logic-modal-k/language.mm0": openLogicModalK_language,
  "open-logic-modal-k/rules.mm0": openLogicModalK_rules,
  "open-logic-modal-k4.mm0": openLogicModalK4,
  "open-logic-modal-s4.mm0": openLogicModalS4,
  "open-logic-modal-s5.mm0": openLogicModalS5,
  "open-logic-modal-t.mm0": openLogicModalT,
  "open-logic-modal/4.mm0": openLogicModal_4,
  "open-logic-modal/4r.mm0": openLogicModal_4r,
  "open-logic-modal/b.mm0": openLogicModal_b,
  "open-logic-modal/d.mm0": openLogicModal_d,
  "open-logic-modal/t.mm0": openLogicModal_t,
  "open-logic-simple-s5.mm0": openLogicSimpleS5,
  "open-logic-simple-s5/language.mm0": openLogicSimpleS5_language,
  "open-logic-simple-s5/rules.mm0": openLogicSimpleS5_rules,
  "open-logic-tableaux.mm0": openLogicTableaux,
  "open-logic-tableaux/language.mm0": openLogicTableaux_language,
  "open-logic-tableaux/rules.mm0": openLogicTableaux_rules,
  "tomassi.mm0": tomassi,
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
