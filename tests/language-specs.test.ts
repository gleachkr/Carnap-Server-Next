import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { parseSpec, printTerm, type SurfaceLanguage } from "@aufbau/syntax";
import {
  LANGUAGE_SPEC_SOURCES,
  languageById,
  languageFromSource,
} from "../src/worker/logic/specs";
import {
  argumentListSort,
  individualSorts,
  sentenceSort,
} from "../src/worker/logic/specs/roles";
import { THEORY_SOURCES } from "../src/worker/logic/theories";

/**
 * The specs `languageById` serves are build-time artifacts of ours, so every
 * one of them has to read clean — it throws rather than degrading, and this is
 * what keeps that throw unreachable.
 *
 * None of them are files in `src/worker/logic/specs`: every MM0 artifact lives
 * in `logic/theories`, whether it is a proof system, a language, or — as
 * forallx: Calgary is — both. That is the whole point of the convergence, since
 * it is what makes `system=` and a proof block's `src=` resolve to the same
 * bytes, so the pairing is asserted here directly.
 *
 * The behavioral cases below are not a re-test of `@aufbau/syntax`, which has
 * its own corpus. They pin that *these copies* are still the languages the
 * incumbent parsers speak, so a later edit to a spec cannot quietly change
 * what a student may write.
 */

const SPECS_DIR = resolve(import.meta.dir, "../src/worker/logic/specs");

function language(id: string): SurfaceLanguage {
  const found = languageById(id);

  if (found === null) {
    throw new Error(`no spec ships under the id ${id}`);
  }

  return found;
}

function display(id: string, source: string): string {
  const lang = language(id);
  const result = lang.parse(source);

  if (!result.ok) {
    throw new Error(
      `expected '${source}' to parse under ${id}: ${result.diagnostics
        .map((one) => one.id)
        .join(", ")}`,
    );
  }

  return printTerm(lang, result.term, "display");
}

function refusal(id: string, source: string): readonly string[] {
  const lang = language(id);
  const result = lang.parse(source);

  if (result.ok) {
    throw new Error(
      `expected '${source}' to be refused under ${id}, got ${printTerm(
        lang,
        result.term,
        "display",
      )}`,
    );
  }

  return result.diagnostics.map((one) => one.id);
}

describe("language specs", () => {
  test("every shipped spec reads without an error", () => {
    const ids = Object.keys(LANGUAGE_SPEC_SOURCES);

    // Cheap proof this test is not vacuous.
    expect(ids.length).toBeGreaterThan(0);

    for (const id of ids) {
      const errors = parseSpec(LANGUAGE_SPEC_SOURCES[id] ?? "")
        .diagnostics.filter((one) => one.severity === "error")
        .map((one) => one.id);

      expect({ errors, id }).toEqual({ errors: [], id });
    }
  });

  /**
   * The one warning a spec is allowed, and only where it is the truth: a file
   * that is also a proof theory declares notations — the turnstile, the
   * equational layer, the substitution terms — that no student can type, so
   * they are not in the surface delimiter set and the reader says so. Pinning
   * the *tokens* rather than the count is what keeps this from becoming a
   * licence to leave a real one unread: a connective drifting into this list
   * would fail here.
   */
  test("a spec's only warnings name its engine-only notations", () => {
    // The proof-theory notations both forallx systems declare and neither
    // surfaces: the substitution layer and the judgement symbols. The
    // turnstile is not among them: a goal is typed with it, as `⊢` or `:|-:`,
    // so both spellings are delimiters.
    const PROOF_THEORY_NOTATIONS: readonly string[] = [
      "tsub",
      "/", // the substitution slash: an engine notation, and no delimiter
      "subst",
      "_",
      "⟺",
      "≐",
      "≗",
      "≜",
      "⟚",
    ];
    const OLP_MODAL_NOTATIONS = ["_", "≜", "⟚", "closes", "focus", "at"];
    const engineOnly: Readonly<Record<string, readonly string[]>> = {
      // The first-order Montague systems: the forallx proof layer, one core.
      "carnap-book-fol": PROOF_THEORY_NOTATIONS,
      "kalish-montague-qc": PROOF_THEORY_NOTATIONS,
      "carnap-book-prop": ["_", "⟺", "≜", "⟚"],
      "carnap-prop": [],
      "bonevac-sl": ["_", "⟺", "≜", "⟚"],
      "hardegree-sl": ["_", "⟺", "≜", "⟚"],
      // Hardegree's modal systems: the same layer over lines, not sentences.
      ...Object.fromEntries(
        ["4", "5", "b", "d", "k", "l", "s4", "s5", "t"].map((system) => [
          `hardegree-${system}`,
          // `0` too: it is no delimiter, so that `012` is one index.
          ["0", "_", "≜", "≋", "⟚"],
        ]),
      ),
      // Hardegree's PL is Magnus's first-order layer.
      "hardegree-pl": PROOF_THEORY_NOTATIONS,
      // World theory substitutes indices, with `⟦ x := i ⟧`, since `/` is a
      // connective there. Its brackets are delimiters, so a shown rule sets
      // them tight (`⟦x := 𝑖⟧𝒜`); `:=` is not.
      "hardegree-wtl": ["0", "isub", ":=", "_", "⟺", "≐", "≜", "⟚"],
      // MPL: PL's layer with that substitution spelling, over K's lines.
      "hardegree-mpl": [
        "tsub",
        ":=",
        "ssub",
        "⟦",
        "⟧",
        "0",
        "_",
        "≜",
        "⟺",
        "≐",
        "≗",
        "≑",
        "≋",
        "⟚",
      ],
      "kalish-montague-sc": ["_", "⟺", "≜", "⟚"],
      "forallx-calgary": PROOF_THEORY_NOTATIONS,
      "forallx-magnus": PROOF_THEORY_NOTATIONS,
      // The Lemmon-style systems: Magnus's layer, but for how it writes a
      // substitution.
      ...Object.fromEntries(
        ["goldfarb", "goldfarb-plus", "lande", "lemmon", "tomassi"].map(
          (system) => [
            system,
            [
              ...PROOF_THEORY_NOTATIONS.flatMap((token) =>
                token === "subst" ? [token, "⟦", "⟧"] : [token],
              ),
              // The falsum of Goldfarb's truth trees.
              ...(system.startsWith("goldfarb") ? ["⋕"] : []),
            ],
          ],
        ),
      ),
      "goldfarb-prop": ["_", "⟺", "≜", "⟚"],
      // The same layer, with `_` declared first, the tree judgements and the
      // check marks: a student types neither, so none is a delimiter.
      "forallx-ubc": [
        "_",
        ...PROOF_THEORY_NOTATIONS.filter((token) => token !== "_"),
        "closes",
        "focus",
        "at",
        "✓",
        "✓ᵢ",
        "↦",
      ],
      // K's, and the equations a prefix is a list by.
      "open-logic-intuitionistic": [...OLP_MODAL_NOTATIONS, "≐", "⇔", "≗"],
      // The tree plumbing only: K has no substitution and no equations
      // beyond the branch's and the judgement's. The logics past K are K's
      // file with rules after it.
      "open-logic-modal-b": OLP_MODAL_NOTATIONS,
      "open-logic-modal-d": OLP_MODAL_NOTATIONS,
      "open-logic-modal-k": OLP_MODAL_NOTATIONS,
      "open-logic-modal-k4": OLP_MODAL_NOTATIONS,
      "open-logic-modal-s4": OLP_MODAL_NOTATIONS,
      "open-logic-modal-s5": OLP_MODAL_NOTATIONS,
      "open-logic-modal-t": OLP_MODAL_NOTATIONS,
      // And the root's prefix `1`, which is not a delimiter so that `12` is
      // one prefix, not `1` then `2`.
      "open-logic-simple-s5": ["1", ...OLP_MODAL_NOTATIONS],
      // UBC's, with the signed-formula equation `⇔` among them.
      "open-logic-tableaux": [
        "_",
        "tsub",
        "/",
        "subst",
        "⟺",
        "≐",
        "≗",
        "⇔",
        "≜",
        "⟚",
        "closes",
        "focus",
        "at",
      ],
    };

    // Every registered spec, not every entry above: a spec this map does not
    // know is a spec whose warnings nobody has read, which is the one way a
    // real one goes unnoticed. Magnus went unread for a while this way.
    for (const [id, source] of Object.entries(LANGUAGE_SPEC_SOURCES)) {
      const tokens = engineOnly[id];

      expect(tokens, `${id} has no expected-warnings entry`).toBeDefined();

      const warnings = parseSpec(source).diagnostics;

      expect({
        id,
        seen: warnings.map((one) => [one.id, one.params.token]),
      }).toEqual({
        id,
        seen: (tokens ?? []).map((token) => [
          "delimiter_token_not_delimited",
          token,
        ]),
      });
    }
  });

  /**
   * The artifacts all live in one directory, so an id is a file's stem and its
   * text is that file's — no second copy, no second home, and nothing for a
   * language and the proof system built over it to disagree about. Asserting
   * it byte for byte is what keeps a well-meaning "just inline this one" from
   * reintroducing the split.
   */
  test("a language id is an artifact's stem, and its text is that file's", () => {
    for (const [id, source] of Object.entries(LANGUAGE_SPEC_SOURCES)) {
      expect({ id, source }).toEqual({
        id,
        source: THEORY_SOURCES[`${id}.mm0`] ?? "",
      });
    }
  });

  test("nothing but the reading end is left in `logic/specs`", async () => {
    expect(
      (await readdir(SPECS_DIR)).filter((name) => name.endsWith(".mm0")),
    ).toEqual([]);
  });

  test("an id no spec ships under is `null`, not a throw", () => {
    // `gentzen-lk` is the pointed case: a theory that ships, is named by the
    // same stem convention, and is *not* a language — it declares no `@syntax`
    // at all. Registering it would have to be deliberate.
    expect(languageById("gentzen-lk")).toBeNull();
  });

  test("a language is built once and shared", () => {
    expect(languageById("carnap-prop")).toBe(languageById("carnap-prop"));
  });

  describe("carnap-prop", () => {
    const id = "carnap-prop";

    test("atoms are single Roman letters of either case", () => {
      expect(display(id, "p/\\Z")).toBe("p /\\ Z");
      // The incumbent's bare-digit subscript is the documented casualty — of
      // the *shipped signature*, which declares 52 atoms and no `P0`. It is no
      // longer a casualty of segmentation: see the next test.
      expect(refusal(id, "P0")).toContain("unrecognized_chunk");
    });

    test("a course can add a word to the atoms, and tight input still reads", () => {
      // The letters are deliberately not in this spec's delimiter set
      // (2026-08-28). Nothing propositional needs them — `~` bounds its own
      // operand and every connective spelling self-delimits — and declaring
      // them cost the whole multi-character lexicon, a delimiter being a
      // property of a *string*: with `P` and `R` declared, `Rain` segments as
      // `R a i n` and the reader refuses the name outright.
      const extended = languageFromSource(
        `${LANGUAGE_SPEC_SOURCES[id] ?? ""}\nterm Rain: wff;\nterm P1: wff;\n`,
      );

      if (extended === null) {
        throw new Error("carnap-prop plus two atoms does not read");
      }

      const parsed = extended.parse("~Rain->P1");

      expect(parsed.ok).toBe(true);
      expect(parsed.ok && printTerm(extended, parsed.term, "display")).toBe(
        "~Rain -> P1",
      );
      // The half the letters were supposed to be buying, which they never were.
      expect(display(id, "~~P")).toBe("~~P");
    });

    test("five rungs: ~ over /\\ over \\/ over -> over <->", () => {
      expect(display(id, "P/\\Q\\/R")).toBe("(P /\\ Q) \\/ R");
      expect(display(id, "~P/\\Q")).toBe("~P /\\ Q");
      expect(display(id, "P\\/Q->R")).toBe("(P \\/ Q) -> R");
      expect(display(id, "P->Q<->R")).toBe("(P -> Q) <-> R");
    });

    test("every rung chains, and -> chains to the right", () => {
      expect(display(id, "P->Q->R")).toBe("P -> (Q -> R)");
      expect(display(id, "P<->Q<->R")).toBe("(P <-> Q) <-> R");
    });

    test("parentheses may enclose anything", () => {
      expect(display(id, "(P)")).toBe("P");
      expect(display(id, "(~P)")).toBe("~P");
    });

    test("connectives are ASCII only", () => {
      expect(refusal(id, "P ∧ Q")).toContain("unrecognized_chunk");
    });
    test("has no individuals and no argument lists: a letter takes nothing", () => {
      expect(individualSorts(language(id))).toEqual([]);
      expect(argumentListSort(language(id))).toBeUndefined();
    });
  });

  describe("forallx-calgary", () => {
    const id = "forallx-calgary";

    test("reads tight textbook notation and prints logical symbols", () => {
      expect(display(id, "AxEy~R(x,y)")).toBe("∀x∃y¬R(x,y)");
      expect(display(id, "Ax(F(x) -> G(f(x)))")).toBe("∀x(F(x) → G(f(x)))");
      expect(display(id, "a != b")).toBe("a ≠ b");
      expect(display(id, "!?")).toBe("⊥");
    });

    test("the dotted `Ax.` quantifies too, as it does in Magnus", () => {
      expect(display(id, "Ax.F(x)")).toBe("∀xF(x)");
      expect(display(id, "Ax.Ey.R(x,y)")).toBe("∀x∃yR(x,y)");
      expect(display(id, "Ax.A(x)")).toBe("∀xA(x)");
      // A separator, not a scope marker.
      expect(display(id, "Ax.F(x) -> G(a)")).toBe("∀xF(x) → G(a)");
    });

    test("predicates take parentheses; juxtaposition is the other edition", () => {
      expect(refusal(id, "Fab")).toContain("unexpected_token");
    });

    test("the conditional rung refuses to chain", () => {
      expect(refusal(id, "P -> Q -> R")).toContain("chain_refused");
    });

    test("a group may enclose only a binary compound", () => {
      expect(refusal(id, "(P)")).toContain("group_binary_only");
      expect(display(id, "[P /\\ Q] \\/ R")).toBe("(P ∧ Q) ∨ R");
    });

    test("every sentence is closed", () => {
      expect(refusal(id, "F(x)")).toContain("free_variable");
    });

    test("a quantifier may re-bind its variable, or bind nothing, as the book allows", () => {
      expect(display(id, "AxExF(x)")).toBe("∀x∃xF(x)");
      expect(display(id, "AxF(a)")).toBe("∀xF(a)");
    });

    /**
     * The whole reason one file can be both a language and a proof system. The
     * theory's judgements live in a sort of their own, student input is read
     * at the sort `@syntax role sentence` names, and so a sequent cannot be
     * built where a sentence belongs — checkable rather than merely intended.
     */
    test("a sequent is not a sentence, and the spec says which sort is", () => {
      const lang = language(id);

      expect(sentenceSort(lang)).toBe("wff");
      // Its letters are variadic over `seq`, and the spec says so.
      expect(argumentListSort(lang)).toBe("seq");
      // One domain: `tm`, which names and variables coerce into.
      expect(individualSorts(lang)).toEqual(["tm"]);
      expect(
        lang.parse("P ⊢ Q", { sort: "wff" }).ok ? "parsed" : "refused",
      ).toBe("refused");
      // A proof widget reading the same file at the judgement sort gets one.
      expect(lang.parse("P ; Q ⊢ P", { sort: "judgement" }).ok).toBe(true);
    });

    test("engine mode writes the elided argument sequence out", () => {
      const lang = language(id);
      const result = lang.parse("P /\\ F(a)");

      if (!result.ok) {
        throw new Error("expected 'P /\\ F(a)' to parse");
      }

      // `a` is a `@vars` token at the `name` sort, not a letter with an
      // argument sequence of its own, so it writes out bare — the constants
      // and the function letters part company at f.
      expect(printTerm(lang, result.term, "engine")).toBe(
        "((P (snil)) ∧ (F (a)))",
      );
      const applied = lang.parse("P /\\ F(f)");

      if (!applied.ok) {
        throw new Error("expected 'P /\\ F(f)' to parse");
      }

      expect(printTerm(lang, applied.term, "engine")).toBe(
        "((P (snil)) ∧ (F (f (snil))))",
      );
    });
  });

  describe("forallx-magnus", () => {
    const id = "forallx-magnus";

    test("atomic sentences are juxtaposed, and print that way", () => {
      expect(display(id, "Rab")).toBe("Rab");
      expect(display(id, "@x3yRxy")).toBe("∀x∃yRxy");
      // Parenthesised arguments are the *other* edition's spelling, but they
      // read here too — a group around a single argument, or around the
      // sequence — which is what lets a goal statement's engine text and a
      // student's line be the same string.
      expect(display(id, "F(a)")).toBe("Fa");
      expect(display(id, "R(a,b)")).toBe("Rab");
    });

    test("conjunction prints as `&`, this book's own glyph", () => {
      expect(display(id, "P /\\ Q")).toBe("P & Q");
      expect(display(id, "~Fa & ~Ga")).toBe("¬Fa & ¬Ga");
    });

    test("two rungs: ∧ and ∨ tighter than → and ↔, and neither pair chains", () => {
      expect(display(id, "P & Q \\/ R")).toBe("(P & Q) ∨ R");
      // The nesting Calgary refuses is exactly what a second rung is for.
      expect(display(id, "P & Q -> R")).toBe("(P & Q) → R");
      expect(refusal(id, "P -> Q -> R")).toContain("chain_refused");
      expect(refusal(id, "P -> Q <-> R")).toContain("mix_refused");
    });

    test("`A` stays a predicate letter and `v` stays a name", () => {
      // Carnap reads `AxFx` as `∀x Fx`, resolving the collision by parser
      // try-order. An MM0 math token has one meaning, so this file spells the
      // quantifiers `@`/`3` instead and an undotted `A` never means ∀. `v` is
      // one of the names a–w, so it cannot be a disjunction either.
      expect(refusal(id, "AxFx")).toContain("unexpected_token");
      expect(refusal(id, "AxAxx")).toContain("unexpected_token");
      expect(refusal(id, "Axx")).toContain("free_variable");
      expect(refusal(id, "P v Q")).toContain("unexpected_token");
      expect(display(id, "@xFx")).toBe("∀xFx");
    });

    test("a dot after the variable makes `A` and `E` quantifiers", () => {
      // No predicate is followed by a dot, so `Ax.` cannot be read as one.
      expect(display(id, "Ax.Fx")).toBe("∀xFx");
      expect(display(id, "Ax.Axx")).toBe("∀xAxx");
      expect(display(id, "Ax.Ey.(Axy -> Eyx)")).toBe("∀x∃y(Axy → Eyx)");
      expect(display(id, "~Ex.Fx")).toBe("¬∃xFx");
      // A separator, not a scope marker.
      expect(display(id, "Ax.Fx & Ga")).toBe("∀xFx & Ga");
    });

    test("every sentence is closed", () => {
      expect(refusal(id, "Fx")).toContain("free_variable");
    });

    test("a quantifier neither re-binds its variable nor binds nothing (rules 7–8)", () => {
      expect(refusal(id, "∀x∃xFx")).toContain("rebound_variable");
      expect(refusal(id, "∀x(Fx & ∃xGx)")).toEqual(["rebound_variable"]);
      expect(refusal(id, "∀xFa")).toEqual(["vacuous_binder"]);
      expect(display(id, "∀xFx & ∃xGx")).toBe("∀xFx & ∃xGx");
    });

    test("a sequent is not a sentence, and the spec says which sort is", () => {
      const lang = language(id);

      expect(sentenceSort(lang)).toBe("wff");
      // Its letters are variadic over `seq`, and the spec says so.
      expect(argumentListSort(lang)).toBe("seq");
      // One domain: `tm`, which names and variables coerce into.
      expect(individualSorts(lang)).toEqual(["tm"]);
      expect(
        lang.parse("P ⊢ Q", { sort: "wff" }).ok ? "parsed" : "refused",
      ).toBe("refused");
      expect(lang.parse("P ; Q ⊢ P", { sort: "judgement" }).ok).toBe(true);
    });

    test("engine mode writes the argument sequence out", () => {
      const lang = language(id);
      const result = lang.parse("P & Rab");

      if (!result.ok) {
        throw new Error("expected 'P & Rab' to parse");
      }

      // The elided empty sequence of a sentence letter, and the comma the
      // student never types — both are the engine's spelling, which is what
      // reaches the compiler.
      expect(printTerm(lang, result.term, "engine")).toBe(
        "((P (snil)) & (R (a , b)))",
      );
    });
  });

  describe("forallx-ubc", () => {
    const id = "forallx-ubc";

    test("the book's glyphs print", () => {
      expect(display(id, "P /\\ Q")).toBe("P & Q");
      expect(display(id, "P -> Q")).toBe("P ⊃ Q");
      expect(display(id, "P <-> Q")).toBe("P ≡ Q");
      expect(display(id, "~Fa | Ga")).toBe("¬Fa ∨ Ga");
      expect(display(id, "@x3yRxy")).toBe("∀x∃yRxy");
    });

    test("square brackets stand for round ones, and a pair must match", () => {
      expect(display(id, "[P & Q] ∨ R")).toBe("(P & Q) ∨ R");
      expect(refusal(id, "[P & Q) ∨ R").length).toBeGreaterThan(0);
    });

    test("a run of & or ∨ reads right-nested, and the two never mix", () => {
      expect(display(id, "A & B & C")).toBe("A & (B & C)");
      expect(display(id, "A ∨ B ∨ C")).toBe("A ∨ (B ∨ C)");
      expect(refusal(id, "P & Q ∨ R")).toContain("mix_refused");
    });

    test("⊃ and ≡ take no unbracketed binary operand", () => {
      // Magnus reads this one; the book does not.
      expect(refusal(id, "P & Q ⊃ R")).toContain("nest_refused");
      expect(refusal(id, "P ⊃ Q ⊃ R")).toContain("chain_refused");
      expect(refusal(id, "P ⊃ Q ≡ R")).toContain("mix_refused");
      expect(display(id, "(P & Q) ⊃ R")).toBe("(P & Q) ⊃ R");
    });

    test("brackets come only from the binary rules", () => {
      expect(refusal(id, "(¬A)").length).toBeGreaterThan(0);
      expect(refusal(id, "(Fa) & Gb").length).toBeGreaterThan(0);
      expect(refusal(id, "∀x(Fx)").length).toBeGreaterThan(0);
      expect(display(id, "∀x(Fx ⊃ Gx)")).toBe("∀x(Fx ⊃ Gx)");
    });

    test("≠ is a def over ¬a = b, and each prints as it was written", () => {
      expect(display(id, "a ≠ b")).toBe("a ≠ b");
      expect(display(id, "¬a = b")).toBe("¬a = b");
    });

    test("names take subscripts, typed either way", () => {
      expect(display(id, "Fa1 & Gb₂")).toBe("Fa₁ & Gb₂");
      expect(display(id, "∀x(Fx ⊃ Rxw9)")).toBe("∀x(Fx ⊃ Rxw₉)");
      // Variables do not, so the ASCII ∃ still reads after one.
      expect(display(id, "@x3yRxy")).toBe("∀x∃yRxy");

      const lang = language(id);
      const result = lang.parse("Fa₁");

      if (!result.ok) {
        throw new Error("expected 'Fa₁' to parse");
      }

      // The engine sees an ordinary MM0 identifier.
      expect(printTerm(lang, result.term, "engine")).toBe("F (a1)");
    });

    test("every sentence is closed", () => {
      expect(refusal(id, "Fx")).toContain("free_variable");
    });

    test("a quantifier does not re-bind its variable, but may bind nothing (§8 rules 7–8)", () => {
      expect(refusal(id, "∀x∃xFx")).toEqual(["rebound_variable"]);
      expect(refusal(id, "∀x(Fx & ∃xGx)")).toEqual(["rebound_variable"]);
      expect(display(id, "∀xFa")).toBe("∀xFa");
      expect(display(id, "∀xFx & ∃xGx")).toBe("∀xFx & ∃xGx");
    });

    test("the generated lexicon is current", () => {
      const run = Bun.spawnSync([
        "bun",
        resolve(import.meta.dir, "../scripts/forallx-ubc-lexicon.ts"),
        "--check",
      ]);

      expect(run.stderr.toString()).toBe("");
      expect(run.exitCode).toBe(0);
    });
  });
});
