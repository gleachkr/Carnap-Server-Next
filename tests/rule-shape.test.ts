import { describe, expect, test } from "bun:test";
import { proofText } from "../src/worker/exercise-kit/proof/formulas";

import {
  type RuleMismatch,
  type RuleNaming,
  type RuleShapeStyle,
  ruleShapeReader,
  ruleShapeText,
} from "../src/worker/exercise-kit/proof/rule-shape";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
import { FORALLX_THEORY_SOURCE } from "./helpers/forallx-theory";
import { MAGNUS_THEORY_SOURCE } from "./helpers/magnus-theory";

/**
 * The rule a proof line did not fit, printed from its own axiom in each
 * widget's idiom (gh #36): sequents for the tree and linear widgets, a
 * subproof for Fitch, a discharge for Prawitz. The metavariables are the
 * letters the theory's `@syntax metavariables` give their sorts — Calgary's
 * 𝒜, Γ, 𝑐 — and otherwise the axiom's binder names (Magnus's contexts,
 * which its book never names: `ga ⊢ ∀𝑥𝒜`). Read here
 * as text, which is how F8 says it; how it is drawn is the widgets' (the
 * Fitch DOM test).
 */

const shapeOf = (
  source: string | null | undefined,
  style: RuleShapeStyle,
  rule: string,
  naming?: RuleNaming,
): string | null => {
  const shape = ruleShapeReader(proofText(source), style, naming)(rule);
  return shape === null ? null : ruleShapeText(shape);
};

describe("ruleShapeReader", () => {
  test("gh #36: ∨E shows both subproofs ending in the conclusion", () => {
    expect(shapeOf(FORALLX_THEORY_SOURCE, "fitch", "or_elim")).toBe(
      "∨E: 𝒜 ∨ ℬ, 𝒜 … 𝒞, ℬ … 𝒞 ∴ 𝒞",
    );
    expect(shapeOf(FORALLX_THEORY_SOURCE, "prawitz", "or_elim")).toBe(
      "∨E: 𝒜 ∨ ℬ, [𝒜] … 𝒞, [ℬ] … 𝒞 ∴ 𝒞",
    );
    expect(shapeOf(FORALLX_THEORY_SOURCE, "sequent", "or_elim")).toBe(
      "∨E: Γ ⊢ 𝒜 ∨ ℬ, Δ; 𝒜 ⊢ 𝒞, Σ; ℬ ⊢ 𝒞 ∴ Γ; Δ; Σ; Π ⊢ 𝒞",
    );
  });

  test("a @fallback pair shows both sides, in declaration order", () => {
    // The engine reports the axiom carrying the alias and the fallback.
    expect(shapeOf(FORALLX_THEORY_SOURCE, "fitch", "and_elim_r")).toBe(
      "∧E: 𝒜 ∧ ℬ ∴ 𝒜\n∧E: 𝒜 ∧ ℬ ∴ ℬ",
    );
  });

  test("a chain through rules with names of their own shows only the named rule's part", () => {
    const hardegree = THEORY_SOURCES["hardegree-sl.mm0"];
    const labels = (rule: string) =>
      ruleShapeReader(
        proofText(hardegree),
        "sequent",
      )(rule)?.map(({ label }) => label);
    // SC4 falls back to its conditional form, then on to SC3, which has a
    // name of its own: the shape is SC4's two forms.
    expect(labels("sc4")).toEqual(["SC4", "SC4"]);
    expect(labels("or_d4")).toEqual(["∨D4"]);
    // An unnamed rule goes by the name of the rule falling back to it.
    expect(labels("sc4_cond")).toEqual(["SC4"]);
  });

  test("no built-in shows an axiom's own name for a rule cited by another", () => {
    // A `@fallback` chain is one rule to the student, named by its alias; a
    // chain with none would print each axiom's own name (`mp_swap` under MP).
    const unnamed = Object.entries(THEORY_SOURCES).flatMap(
      ([name, source]) => {
        const read = ruleShapeReader(proofText(source), "sequent");
        return [...source.matchAll(/^axiom\s+(\S+?)[\s({]/gm)].flatMap(
          ([, rule = ""]) =>
            (read(rule) ?? [])
              .filter((_line, _index, lines) => lines.length > 1)
              .filter(
                (line) => line.label === line.rule && line.rule !== rule,
              )
              .map((line) => `${name}: ${rule} shows ${line.label}`),
        );
      },
    );
    expect(unnamed).toEqual([]);
  });

  test("each binder takes its sort's next letter, in the order the rule meets them", () => {
    // Two sorts sharing letters: a letter the rule has used is skipped, and a
    // binder past the end of its list keeps its own name.
    // Calgary's contexts given a short list that shares 𝒜 with its sentences.
    const source = FORALLX_THEORY_SOURCE.replace(
      "--| @syntax metavariables $ Γ Δ Σ Π $",
      "--| @syntax metavariables $ 𝒜 Γ $",
    ).replace("Γ Δ Σ Π 𝑐 𝑑 𝑒 $", "Γ 𝑐 𝑑 𝑒 $");
    expect(source).not.toBe(FORALLX_THEORY_SOURCE);
    expect(shapeOf(source, "sequent", "or_elim")).toBe(
      "∨E: 𝒜 ⊢ ℬ ∨ 𝒞, Γ; ℬ ⊢ 𝒟, si; 𝒞 ⊢ 𝒟 ∴ 𝒜; Γ; si; ta ⊢ 𝒟",
    );
  });

  test("a {x: s} binder takes its sort's bound letters, a (t: s) binder its regular ones", () => {
    // ∀I's eigen-name `{a: name}` binds and its `(ph: wff x)` does not;
    // each sort given two lists shows which list each binder drew from.
    const source = FORALLX_THEORY_SOURCE.replace(
      "--| @syntax metavariables $ 𝑐 𝑑 𝑒 $\nsort name;",
      "--| @syntax metavariables $ 𝑒 $ $ 𝑐 𝑑 $\nsort name;",
    ).replace(
      "--| @syntax metavariables $ 𝒜 ℬ 𝒞 𝒟 ℰ $",
      "--| @syntax metavariables $ 𝒳 $ $ 𝒜 ℬ 𝒞 𝒟 ℰ $",
    );
    expect(source).not.toContain("$ 𝑐 𝑑 𝑒 $\nsort name;");
    expect(source).toContain("$ 𝒳 $ $ 𝒜");
    expect(shapeOf(source, "sequent", "all_intro")).toBe(
      "∀I: Γ ⊢ {𝑥/𝑒}𝒜 ∴ Γ; Δ ⊢ ∀𝑥𝒜",
    );
  });

  test("each built-in whose book's letters are known prints its rules in them", () => {
    // The letters the books' own rule statements use; where a book has none
    // for a sort (Magnus's contexts, the Carnap Book's second term), the
    // binder keeps its name. Where that name would sit inside a notation the
    // letters set tight, the theory leaves its letters off the delimiters and
    // prints loose throughout (the Carnap Book's `∀𝑥 φ`).
    const shown = (theory: string, style: RuleShapeStyle, rule: string) =>
      shapeOf(THEORY_SOURCES[`${theory}.mm0`], style, rule);
    expect(shown("forallx-magnus", "fitch", "eq_replace")).toBe(
      "=E: 𝑐 = 𝑑, {𝑥/𝑐}𝒜 ∴ {𝑥/𝑑}𝒜",
    );
    expect(shown("forallx-magnus", "sequent", "all_elim")).toBe(
      "∀E: ga ⊢ ∀𝑥𝒜 ∴ ga; de ⊢ {𝑥/𝑐}𝒜",
    );
    expect(shown("carnap-book-fol", "sequent", "UI")).toBe(
      "UI: ga ⊢ ∀𝑥 φ ∴ ga; de ⊢ {𝑥 / 𝑐}φ",
    );
    expect(shown("kalish-montague-qc", "sequent", "UI")).toBe(
      "UI: ga ⊢ ∀αφ ∴ ga; de ⊢ {α/ζ}φ",
    );
    expect(shown("kalish-montague-sc", "sequent", "mp")).toBe(
      "MP: de ⊢ φ, ga ⊢ φ → ψ ∴ ga, de, si ⊢ ψ\nMP: ga ⊢ φ → ψ, de ⊢ φ ∴ ga, de, si ⊢ ψ",
    );
    expect(shown("hardegree-pl", "sequent", "all_o")).toBe(
      "∀O: ga ⊢ ∀𝘃𝒜 ∴ ga; de ⊢ {𝘃/𝗮}𝒜",
    );
    expect(shown("hardegree-k", "sequent", "box_o")).toBe(
      "□O: ga ⊢ □𝒜 / 𝑖, de ⊢ ℬ / 𝑖.𝑚 ∴ ga, de, si ⊢ 𝒜 / 𝑖.𝑚",
    );
    expect(shown("hardegree-mpl", "sequent", "all_o")).toBe(
      "∀O: ga ⊢ ∀ν𝒜 / 𝑖 ∴ ga, de ⊢ ⟦ν:=𝑎⟧𝒜 / 𝑖",
    );
    expect(shown("hardegree-wtl", "sequent", "all_o")).toBe(
      "∀O: ga ⊢ ∀x 𝒜 ∴ ga, de ⊢ ⟦x := 𝑖⟧𝒜",
    );
    expect(shown("goldfarb", "sequent", "ug")).toBe(
      "UG: ga ⊢ 𝑅 ∴ ga ⊢ ∀𝑢𝑅\nUG: ga ⊢ ⟦𝑢/𝑣⟧𝑅 ∴ ga ⊢ ∀𝑢𝑅",
    );
  });

  test("a linear proof names each axiom as it cites it", () => {
    expect(
      shapeOf(FORALLX_THEORY_SOURCE, "sequent", "and_elim_r", "axiom"),
    ).toBe(
      "and_elim_l: Γ ⊢ 𝒜 ∧ ℬ ∴ Γ; Δ ⊢ 𝒜\nand_elim_r: Γ ⊢ 𝒜 ∧ ℬ ∴ Γ; Δ ⊢ ℬ",
    );
  });

  test("one Fitch subproof supplies every premise that assumes its formula", () => {
    // Magnus's ¬I cites one range whose last two lines are ψ and ¬ψ; Prawitz
    // cites each premise on its own.
    expect(shapeOf(MAGNUS_THEORY_SOURCE, "fitch", "neg_intro")).toBe(
      "¬I: 𝒜 … ℬ … ¬ℬ ∴ ¬𝒜",
    );
    expect(shapeOf(MAGNUS_THEORY_SOURCE, "prawitz", "neg_intro")).toBe(
      "¬I: [𝒜] … ℬ, [𝒜] … ¬ℬ ∴ ¬𝒜",
    );
  });

  test("a Fitch subproof is marked as one, to be drawn as the editor's box", () => {
    const [line] =
      ruleShapeReader(proofText(FORALLX_THEORY_SOURCE), "fitch")("or_elim") ??
      [];
    expect(line?.premises).toEqual([
      { hypotheses: [0], subproof: false, text: "𝒜 ∨ ℬ" },
      { hypotheses: [1], subproof: true, text: "𝒜 … 𝒞" },
      { hypotheses: [2], subproof: true, text: "ℬ … 𝒞" },
    ]);
  });

  test("a rule with no premises is its conclusion alone", () => {
    expect(shapeOf(FORALLX_THEORY_SOURCE, "fitch", "eq_intro_nd")).toBe(
      "=I: 𝑐 = 𝑐",
    );
  });

  test("nothing where the theory cannot say", () => {
    expect(shapeOf(FORALLX_THEORY_SOURCE, "fitch", "no_such_rule")).toBe(
      null,
    );
    // gentzen-lk declares no turnstile or context-join role.
    expect(shapeOf(THEORY_SOURCES["gentzen-lk.mm0"], "sequent", "cut")).toBe(
      null,
    );
    expect(shapeOf(null, "fitch", "or_elim")).toBe(null);
  });
});

/**
 * The part of the rule a line stopped matching at (#407), as the engine
 * reports it: the conclusion, or a hypothesis by position. Its note follows
 * that part in the text, as it follows the marked box in the drawing.
 */
describe("a rule's shape, marked where the match broke", () => {
  const marked = (
    source: string,
    style: RuleShapeStyle,
    rule: string,
    mismatch: RuleMismatch,
  ): string =>
    ruleShapeText(ruleShapeReader(proofText(source), style)(rule) ?? [], {
      ...mismatch,
      note: "(here)",
    });

  test("a premise by its hypothesis, and the conclusion", () => {
    expect(
      marked(FORALLX_THEORY_SOURCE, "fitch", "or_elim", {
        at: 2,
        rule: "or_elim",
      }),
    ).toBe("∨E: 𝒜 ∨ ℬ, 𝒜 … 𝒞, ℬ … 𝒞 (here) ∴ 𝒞");
    expect(
      marked(FORALLX_THEORY_SOURCE, "prawitz", "or_elim", {
        at: "conclusion",
        rule: "or_elim",
      }),
    ).toBe("∨E: 𝒜 ∨ ℬ, [𝒜] … 𝒞, [ℬ] … 𝒞 ∴ 𝒞 (here)");
  });

  test("a Fitch subproof is marked for any premise it supplies", () => {
    for (const at of [0, 1]) {
      expect(
        marked(MAGNUS_THEORY_SOURCE, "fitch", "neg_intro", {
          at,
          rule: "neg_intro",
        }),
      ).toBe("¬I: 𝒜 … ℬ … ¬ℬ (here) ∴ ¬𝒜");
    }
  });

  test("only the side of a @fallback pair the engine matched against", () => {
    expect(
      marked(FORALLX_THEORY_SOURCE, "sequent", "and_elim_r", {
        at: "conclusion",
        rule: "and_elim_r",
      }),
    ).toBe("∧E: Γ ⊢ 𝒜 ∧ ℬ ∴ Γ; Δ ⊢ 𝒜\n∧E: Γ ⊢ 𝒜 ∧ ℬ ∴ Γ; Δ ⊢ ℬ (here)");
  });

  test("nothing marked for a position the rule does not have", () => {
    expect(
      marked(FORALLX_THEORY_SOURCE, "fitch", "or_elim", {
        at: 5,
        rule: "or_elim",
      }),
    ).toBe("∨E: 𝒜 ∨ ℬ, 𝒜 … 𝒞, ℬ … 𝒞 ∴ 𝒞");
  });
});
