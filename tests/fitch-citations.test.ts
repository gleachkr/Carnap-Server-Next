import { describe, expect, test } from "bun:test";
import { ruleCitationShapes } from "../src/worker/exercise-kit/proof/citation-shapes";
import { proofText } from "../src/worker/exercise-kit/proof/formulas";
import { fitchToAuf } from "../src/worker/exercises/aufbau-proof-fitch/translate";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
import { FORALLX_THEORY_SOURCE } from "./helpers/forallx-theory";
import { MAGNUS_THEORY_SOURCE } from "./helpers/magnus-theory";

/**
 * Citation shapes inferred from rule signatures — the table Carnap's Haskell
 * declared by hand as `indirectInference`, derived here from each rule's own
 * premises (see `exercise-kit/proof/citation-shapes.ts`).
 *
 * The first half pins the *classification* over the shipped theories: it must
 * reproduce Carnap's hand table exactly, which for these systems means
 * `PolyProof` shapes everywhere except Magnus's reductios (`TypedProof 1 2` —
 * one range whose subproof ends with both premises) and the two `∃E`s
 * (`TypedProof 1 1`). The second half pins what the translator *does* with a
 * multi-premise slot, including every way of citing it wrongly, and the third
 * what any citation must name.
 */

const slotsOf = (source: string, rule: string) => {
  const shape = ruleCitationShapes(proofText(source)).get(rule);

  return shape === undefined
    ? undefined
    : {
        premiseCount: shape.premiseCount,
        slots: shape.slots.map(
          (slot) => `${slot.kind}[${slot.premises.join(",")}]`,
        ),
      };
};

describe("ruleCitationShapes — classification", () => {
  test("Magnus's reductios draw both premises from one subproof", () => {
    for (const rule of ["neg_intro", "neg_elim"]) {
      expect(slotsOf(MAGNUS_THEORY_SOURCE, rule), rule).toEqual({
        premiseCount: 2,
        slots: ["range[0,1]"],
      });
    }
  });

  test("premises assuming different formulas are separate subproofs", () => {
    // ↔I assumes φ in one premise and ψ in the other: two ranges, exactly the
    // citation the exercise has always taken, engaged nowhere (slot count
    // equals premise count, so the plain lowering keeps handling it).
    expect(slotsOf(MAGNUS_THEORY_SOURCE, "iff_intro")).toEqual({
      premiseCount: 2,
      slots: ["range[0]", "range[1]"],
    });
  });

  test("a premise assuming nothing is an ordinary line", () => {
    expect(slotsOf(MAGNUS_THEORY_SOURCE, "imp_elim")).toEqual({
      premiseCount: 2,
      slots: ["line[0]", "line[1]"],
    });
    // ∀I restricts its context but assumes nothing — a line, not a box.
    expect(slotsOf(MAGNUS_THEORY_SOURCE, "all_intro")).toEqual({
      premiseCount: 1,
      slots: ["line[0]"],
    });
  });

  test("∃E mixes a line and a subproof, in premise order", () => {
    for (const source of [MAGNUS_THEORY_SOURCE, FORALLX_THEORY_SOURCE]) {
      expect(slotsOf(source, "ex_elim")).toEqual({
        premiseCount: 2,
        slots: ["line[0]", "range[1]"],
      });
    }
  });

  test("Calgary's ∨E is a line and two subproofs; its ¬I is one box to ⊥", () => {
    expect(slotsOf(FORALLX_THEORY_SOURCE, "or_elim")).toEqual({
      premiseCount: 3,
      slots: ["line[0]", "range[1]", "range[2]"],
    });
    expect(slotsOf(FORALLX_THEORY_SOURCE, "neg_intro")).toEqual({
      premiseCount: 1,
      slots: ["range[0]"],
    });
  });

  test("a theory that names no sequent structure gets the empty table", () => {
    // gentzen-lk declares no @syntax at all, so it names no turnstile role and
    // no rule classifies — which is the safe answer: every citation keeps the
    // plain lowering it has today. Its rule *statements* are read like any
    // other theory's; what is missing is the role that says which term is the
    // turnstile, so the walk has nothing to walk (#274).
    expect(
      ruleCitationShapes(proofText(THEORY_SOURCES["gentzen-lk.mm0"])).size,
    ).toBe(0);
    expect(ruleCitationShapes(null).size).toBe(0);
  });
});

describe("fitchToAuf — grouped range lowering", () => {
  const shapes = ruleCitationShapes(proofText(MAGNUS_THEORY_SOURCE));

  const translate = (lines: readonly string[]) =>
    fitchToAuf(lines.join("\n"), "g", "AS", "⊢", ";", undefined, shapes);

  test("one range supplies a reductio's last two lines, in premise order", () => {
    const { proofText, diagnostics } = translate([
      "p           :AS",
      "    ~p      :AS",
      "    p       :reit 1",
      "    ~p      :reit 2",
      "~~p         :neg_intro 2-4",
    ]);

    expect(diagnostics).toEqual([]);
    expect(proofText).toContain("by neg_intro [l3, l4]");
  });

  test("a subproof too short for the pair says so", () => {
    const { diagnostics } = translate([
      "p           :AS",
      "    ~p      :AS",
      "    p       :reit 1",
      "~~p         :neg_intro 2-3",
    ]);

    expect(diagnostics.map((d) => d.code)).toContain("range_too_short");
    expect(
      diagnostics.find((d) => d.code === "range_too_short")?.params,
    ).toEqual({ lines: "2" });
  });

  test("a line ref where the rule wants a subproof says so", () => {
    const { diagnostics } = translate([
      "p           :AS",
      "    ~p      :AS",
      "    p       :reit 1",
      "    ~p      :reit 2",
      "~~p         :neg_intro 4",
    ]);

    expect(diagnostics.map((d) => d.code)).toContain("range_expected");
  });

  test("the pair must end the cited box itself, not a nested one", () => {
    // The second-to-last line of the cited range sits in a nested box, so the
    // subproof does not end with two lines of its own — only its last one.
    const { diagnostics } = translate([
      "p            :AS",
      "    ~p       :AS",
      "        q    :AS",
      "        q    :reit 3",
      "    ~p       :reit 2",
      "~~p          :neg_intro 2-5",
    ]);

    expect(diagnostics.map((d) => d.code)).toContain(
      "range_tail_depth_mismatch",
    );
  });

  test("a ref count matching neither spelling stays the compiler's complaint", () => {
    const { proofText, diagnostics } = translate([
      "p           :AS",
      "    ~p      :AS",
      "    p       :reit 1",
      "    ~p      :reit 2",
      "~~p         :neg_intro 2-3 2-4 2-4",
    ]);

    // No structural diagnostic: three refs lower ref-per-ref as they always
    // did, and the engine's arity check owns the refusal.
    expect(diagnostics).toEqual([]);
    expect(proofText).toContain("by neg_intro [l3, l4, l4]");
  });

  test("rules without a multi-premise slot are untouched by the table", () => {
    // ↔I with two ranges and →E with two lines lower exactly as they would
    // with no table at all.
    const lines = [
      "    p            :AS",
      "    p            :reit 1",
      "p -> p           :imp_intro 1-2",
      "p                :AS",
      "p                :imp_elim 3 4",
    ];
    const bare = fitchToAuf(lines.join("\n"), "g", "AS", "⊢", ";");
    const shaped = translate(lines);

    expect(shaped.proofText).toBe(bare.proofText);
    expect(shaped.diagnostics).toEqual([]);
  });
});

/**
 * What a citation names, checked whatever the engine would make of it. Most of
 * these the engine accepts: the formula the rule would discharge is a premise,
 * so it is in every line's context.
 */
describe("fitchToAuf — citations name the subproofs their rules want", () => {
  const shapes = ruleCitationShapes(proofText(FORALLX_THEORY_SOURCE));

  const problems = (...lines: readonly string[]) =>
    fitchToAuf(
      lines.join("\n"),
      "g",
      "AS",
      "⊢",
      ";",
      undefined,
      shapes,
    ).diagnostics.map(({ code, params, sourceLine }) =>
      [code, params?.token, sourceLine].filter((part) => part !== undefined),
    );

  test("a rule that discharges is refused a bare line", () => {
    expect(problems("p  :AS", "q  :AS", "q -> p  :imp_intro 1")).toEqual([
      ["range_expected", "1", 2],
    ]);
    // Inside a closed subproof, the range is what the line should have been.
    expect(
      problems(
        "p  :AS",
        "    q  :AS",
        "    p  :reit 1",
        "q -> p  :imp_intro 3",
      ),
    ).toEqual([["range_expected", "3", 3]]);
  });

  test("a rule taking lines and subproofs is held to each in its place", () => {
    const proof = (refs: string) => [
      "p | q  :AS",
      "r      :AS",
      "    p  :AS",
      "    r  :reit 2",
      "    q  :AS",
      "    r  :reit 2",
      `r      :or_elim ${refs}`,
    ];

    expect(problems(...proof("1 3-4 5-6"))).toEqual([]);
    expect(problems(...proof("1 2 5-6"))).toEqual([
      ["range_expected", "2", 6],
    ]);
    expect(problems(...proof("1 2 2"))).toEqual([
      ["range_expected", "2", 6],
      ["range_expected", "2", 6],
    ]);
    // The line's place is first: the same three out of order name neither.
    expect(problems(...proof("3-4 1 5-6"))).toEqual([
      ["range_expected", "1", 6],
    ]);
  });

  test("one ref per premise is held to its premise's kind", () => {
    const magnus = ruleCitationShapes(proofText(MAGNUS_THEORY_SOURCE));
    const translate = (refs: string) =>
      fitchToAuf(
        ["p  :AS", "~p  :AS", `~p  :neg_intro ${refs}`].join("\n"),
        "g",
        "AS",
        "⊢",
        ";",
        undefined,
        magnus,
      ).diagnostics.map((d) => d.code);

    expect(translate("1 2")).toEqual(["range_expected", "range_expected"]);
  });

  test("a range is refused where it names no subproof", () => {
    const premises = ["p  :AS", "q  :AS", "p  :reit 1"];

    // Over the premises, for a rule that wants a subproof and one that does not.
    expect(problems(...premises, "q -> p  :imp_intro 2-3")).toEqual([
      ["range_not_subproof", "2-3", 3],
    ]);
    expect(problems(...premises, "p & q  :and_intro 1-1 2")).toEqual([
      ["range_not_subproof", "1-1", 3],
    ]);
  });

  test("a range is refused that starts partway into a subproof, or spans two", () => {
    const boxes = [
      "p      :AS",
      "    q  :AS",
      "    p  :reit 1",
      "    r  :AS",
      "    p  :reit 1",
    ];

    expect(problems(...boxes, "q -> p  :imp_intro 2-3")).toEqual([]);
    expect(problems(...boxes, "r -> p  :imp_intro 4-5")).toEqual([]);
    // A subproof of one line is its assumption.
    expect(problems(...boxes, "q -> q  :imp_intro 2-2")).toEqual([]);
    expect(problems(...boxes, "q -> p  :imp_intro 3-3")).toEqual([
      ["range_not_subproof", "3-3", 5],
    ]);
    expect(problems(...boxes, "q -> p  :imp_intro 2-5")).toEqual([
      ["range_not_subproof", "2-5", 5],
    ]);
  });

  test("a range is refused while its subproof is still open", () => {
    expect(
      problems(
        "    p  :AS",
        "    p  :reit 1",
        "    p -> p  :imp_intro 1-2",
        "p  :reit 2",
      ),
    ).toEqual([
      ["range_not_subproof", "1-2", 2],
      ["inaccessible_reference", "2", 3],
    ]);
  });
});
