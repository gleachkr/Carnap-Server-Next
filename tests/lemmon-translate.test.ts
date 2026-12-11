import { describe, expect, test } from "bun:test";
import { readLemmonLine } from "../src/worker/exercises/aufbau-proof-lemmon/lines";
import { lemmonExercise } from "./helpers/lemmon";

/**
 * The Lemmon translator: how a line is read, the sequents it emits, and what
 * it says of a column that is not what the line's citations make it. That the
 * emitted proofs verify is `lemmon-verify.test.ts`'s.
 */

const RULES = new Set(["A", "CP", "MTT", "Df.↔", "P", "D", "TF", "EII"]);

/** A line's parts as text, in the order the page shows them. */
function read(line: string): unknown[] {
  const { dependencies, formula, justification, number } = readLemmonLine(
    line,
    (rule) => (RULES.has(rule) ? rule : null),
  );
  return [
    dependencies,
    number,
    formula === null ? null : line.slice(formula.from, formula.to),
    justification === null
      ? null
      : [
          justification.rule?.text ?? null,
          justification.references,
          ...(justification.discharged.length === 0 &&
          justification.flag === null
            ? []
            : [justification.discharged, justification.flag]),
        ],
  ];
}

describe("a line", () => {
  test("has its dependencies, number, formula and justification", () => {
    const whole = [[1, 2], 3, "-P", ["MTT", ["1", "2"]]];
    expect(read("1,2 (3) -P :1,2 MTT")).toEqual(whole);
    expect(read("1, 2 (3) -P : MTT 1 2")).toEqual(whole);
    expect(read("1 2 (3) -P :1, 2 MTT")).toEqual(whole);
    expect(read("1,2 3. -P :1,2 MTT")).toEqual(whole);
    expect(read("  {1,2}(3)-P:1,2 MTT")).toEqual(whole);
    expect(read("[1, 2] 3. -P :MTT 1,2")).toEqual(whole);
  });

  test("needs no number, and may depend on nothing", () => {
    expect(read("1,2 -P :1,2 MTT")).toEqual([
      [1, 2],
      null,
      "-P",
      ["MTT", ["1", "2"]],
    ]);
    expect(read("(3) -P :CP")).toEqual([[], 3, "-P", ["CP", []]]);
    expect(read("3. -P :CP")).toEqual([[], 3, "-P", ["CP", []]]);
    expect(read("{} -P :CP")).toEqual([[], null, "-P", ["CP", []]]);
    expect(read("-P :CP")).toEqual([[], null, "-P", ["CP", []]]);
  });

  test("needs no colon where it ends by naming a rule, as in the old Carnap", () => {
    expect(read("1,2 (3) -P 1,2 MTT")).toEqual([
      [1, 2],
      3,
      "-P",
      ["MTT", ["1", "2"]],
    ]);
    expect(read("1 (2) P -> Q 1, Df.↔")).toEqual([
      [1],
      2,
      "P -> Q",
      ["Df.↔", ["1"]],
    ]);
    expect(read("1 (2) P -> Q CP 1 3")).toEqual([
      [1],
      2,
      "P -> Q",
      ["CP", ["1", "3"]],
    ]);
    expect(read("1 (1) P A")).toEqual([[1], 1, "P", ["A", []]]);
  });

  test("may be cited as Goldfarb does, in parentheses, with brackets and a flag", () => {
    const discharge = [[1, 2], null, "Fa", ["D", ["10"], ["3"], null]];
    expect(read("[1,2] Fa [3](10) D")).toEqual(discharge);
    expect(read("[1,2] Fa :[3](10) D")).toEqual(discharge);
    expect(read("[1,2] Fa D[3](10)")).toEqual(discharge);
    expect(read("[1,2] Fa D (10)[3]")).toEqual(discharge);
    expect(read("{1,2} Fa {3} 10 D")).toEqual(discharge);

    const flagged = [[2, 5], null, "Kab", ["EII", ["4"], [], "b"]];
    expect(read("[2,5] Kab (4)b EII")).toEqual(flagged);
    expect(read("[2,5] Kab EII(4)b")).toEqual(flagged);
    expect(read("[2,5] Kab :EII 4 b")).toEqual(flagged);

    for (const cited of ["(5) (6) TF", "(5)(6) TF", "TF(5,6)", "5,6TF"]) {
      expect(read(`[1] Kab -> Fab ${cited}`)).toEqual([
        [1],
        null,
        "Kab -> Fab",
        ["TF", ["5", "6"]],
      ]);
    }
    expect(read("[1]  (Ax)(Fx . Gx) P")).toEqual([
      [1],
      null,
      "(Ax)(Fx . Gx)",
      ["P", []],
    ]);
    expect(read("[] P P")).toEqual([[], null, "P", ["P", []]]);
  });

  test("that names no rule has no justification yet", () => {
    expect(read("1 (1) P & Q")).toEqual([[1], 1, "P & Q", null]);
    // The sentence letter, not Lemmon's rule of assumptions.
    expect(read("1 (1) A")).toEqual([[1], 1, "A", null]);
    expect(read("1 (1) A :A")).toEqual([[1], 1, "A", ["A", []]]);
    expect(read("1 P :")).toEqual([[1], null, "P", [null, []]]);
    expect(read("1")).toEqual([[1], null, null, null]);
  });

  test("keeps a formula that opens like a column", () => {
    expect(read("3x F(x) :CP")[2]).toBe("3x F(x)");
    expect(read("1 3x F(x) :CP").slice(0, 3)).toEqual([[1], null, "3x F(x)"]);
    expect(read("[]P :CP")[2]).toBe("[]P");
    expect(read("[P & Q] v R :CP")[2]).toBe("[P & Q] v R");
  });
});

const SWAP = "theorem swap: $ P → (Q → R) ⊢ Q → (P → R) $;";
const SWAPPED = [
  "1     P → (Q → R) :AS",
  "2     Q           :AS",
  "3     P           :AS",
  "1,3   Q → R       :1,3 →E",
  "1,2,3 R           :4,2 →E",
  "1,2   P → R       :3,5 →I",
  "1     Q → (P → R) :2,6 →I",
];

const swap = lemmonExercise("swap", SWAP, "forallx-calgary");

/** A proof's lines, a sentence letter's empty argument list left out. */
function linesOf(proofText: string): string[] {
  return proofText
    .replaceAll(/\((\w) \(snil\)\)|(\w) \(snil\)/g, "$1$2")
    .split("\n")
    .slice(2);
}

/** The problems of a proof, each as its 1-based line, code and values. */
function problems(lines: readonly string[], exercise = swap) {
  return exercise
    .translate(lines.join("\n"))
    .diagnostics.map(({ code, params, sourceLine }) => [
      sourceLine + 1,
      code,
      ...Object.values(params ?? {}),
    ]);
}

/** `SWAPPED` with the line numbered `line` (from 1) written as `text`. */
function swapped(line: number, text: string): string[] {
  return SWAPPED.map((each, index) => (index + 1 === line ? text : each));
}

describe("the translation", () => {
  test("a line's context is the formulas of the lines it depends on", () => {
    const { diagnostics, proofText, statement } = swap.translate(
      SWAPPED.join("\n"),
    );
    expect(diagnostics).toEqual([]);
    expect(linesOf(proofText)).toEqual([
      "l1: $ (P → (Q → R)) ⊢ (P → (Q → R)) $ by AS []",
      "l2: $ Q ⊢ Q $ by AS []",
      "l3: $ P ⊢ P $ by AS []",
      "l4: $ (P → (Q → R)) ; P ⊢ (Q → R) $ by imp_elim [l1, l3]",
      "l5: $ (P → (Q → R)) ; Q ; P ⊢ R $ by imp_elim [l4, l2]",
      // What CP discharges is checked here, and the engine is handed only
      // the line proved from it.
      "l6: $ (P → (Q → R)) ; Q ⊢ (P → R) $ by imp_intro [l5]",
      "l7: $ (P → (Q → R)) ⊢ (Q → (P → R)) $ by imp_intro [l6]",
    ]);
    expect(linesOf(`\n\n${statement?.text}`)).toEqual([
      "(P → (Q → R)) ⊢ (Q → (P → R))",
    ]);
  });

  test("blank lines are not steps, and spans lead back to the source", () => {
    const { lineSpans } = swap.translate(`${SWAPPED[0]}\n\n${SWAPPED[1]}\n`);
    expect(lineSpans.map(({ sourceLine }) => sourceLine)).toEqual([0, 2]);
    expect(problems([SWAPPED[0] ?? "", "", SWAPPED[1] ?? ""])).toEqual([]);
  });

  test("a hidden last line brings in the premises, where the theory has weakening", () => {
    const last = (system: string, assume: string, playground = false) => {
      const translated = lemmonExercise(
        "w",
        "theorem w: $ P ; Q ⊢ P \\/ Q $;",
        system,
      ).translate(`1 P :${assume}\n1 P \\/ Q :1 \\/I`, playground);
      return [
        linesOf(translated.proofText).at(-1),
        translated.lineSpans.at(-1)?.quiet,
      ];
    };
    const own = ["l2: $ P ⊢ (P ∨ Q) $ by or_intro_r [l1]", undefined];
    expect(last("forallx-calgary", "AS")).toEqual(own);
    expect(last("lemmon", "A")).toEqual([
      "l3: $ P ; P ; Q ⊢ (P ∨ Q) $ by weaken [l2]",
      true,
    ]);
    expect(last("lemmon", "A", true)).toEqual(own);
  });

  test("a premise line states a premise of the goal, however it is spelled", () => {
    const { translate } = lemmonExercise(
      "g",
      "theorem g {x: var}: $ (x)(Fx -> Gx) ; P & Q ⊢ P $;",
    );
    const codes = (line: string, playground = false) =>
      translate(line, playground).diagnostics.map(({ code }) => code);
    expect(codes("1 (x)[Fx → Gx] :Pr")).toEqual([]);
    expect(codes("1 P ∧ Q :Pr")).toEqual([]);
    expect(codes("1 P :Pr")).toEqual(["not_a_premise"]);
    expect(codes("1 P :A")).toEqual([]);
    expect(codes("1 P :Pr", true)).toEqual([]);
    // Like any assumption, it depends on itself.
    expect(codes("P & Q :Pr")).toEqual(["assumption_dependencies"]);
  });

  test("a rule the theory does not have is reported where it stands", () => {
    const { ruleProblems } = swap.translate("1 P :AS\n1 Q :1 MPP");
    expect(ruleProblems).toEqual([{ column: 7, rule: "MPP", sourceLine: 1 }]);
  });
});

describe("the column", () => {
  test("an assumption depends on itself alone", () => {
    for (const column of ["", "1", "1,2"]) {
      expect(problems(swapped(2, `${column} Q :AS`))[0]).toEqual([
        2,
        "assumption_dependencies",
        "2",
      ]);
    }
  });

  test("a line lists everything its citations depend on, and nothing else", () => {
    expect(problems(swapped(4, "1 Q → R :1,3 →E"))[0]).toEqual([
      4,
      "dependency_missing",
      "3",
    ]);
    expect(problems(swapped(4, "1,2,3 Q → R :1,3 →E"))).toEqual([
      [4, "dependency_extra", "2"],
    ]);
  });

  test("a line does not list what its rule discharges", () => {
    expect(problems(swapped(7, "1,2 Q → (P → R) :2,6 →I"))).toEqual([
      [7, "dependency_discharged", "2"],
    ]);
  });

  test("a wrong column is reported once, not on the lines that rely on it", () => {
    const lines = [...SWAPPED];
    lines[3] = "1,2,3 Q → R :1,3 →E";
    lines[5] = "1,2 P → R :3,5 →I";
    expect(problems(lines)).toEqual([[4, "dependency_extra", "2"]]);
  });

  test("a line admitted with sorry! may list any earlier assumptions", () => {
    expect(problems([...SWAPPED.slice(0, 3), "1,2 R :sorry!"])).toEqual([]);
    expect(problems([...SWAPPED.slice(0, 4), "1,4 R :sorry!"])).toEqual([
      [5, "dependency_not_assumption", "4"],
    ]);
  });
});

describe("the citations", () => {
  test("may be in any order, so long as one makes sense", () => {
    const { diagnostics, proofText } = swap.translate(
      swapped(6, "1,2 P → R :5,3 →I").join("\n"),
    );
    expect(diagnostics).toEqual([]);
    expect(linesOf(proofText)[5]).toEndWith("by imp_intro [l5]");
  });

  test("may put what is discharged in brackets", () => {
    const { diagnostics, proofText } = swap.translate(
      swapped(6, "1,2 P → R :[3](5) →I").join("\n"),
    );
    expect(diagnostics).toEqual([]);
    expect(linesOf(proofText)[5]).toEndWith("by imp_intro [l5]");

    expect(problems(swapped(6, "1,2 P → R :[3,2](5) →I"))).toEqual([
      [6, "wrong_discharge_count", "1", "1", "→I"],
    ]);
    expect(problems(swapped(4, "1,3 Q → R :[2] 1,3 →E"))[0]).toEqual([
      4,
      "nothing_to_discharge",
      "→E",
    ]);
  });

  test("a discharged assumption is cited, and must be one", () => {
    expect(problems(swapped(6, "1,2 P → R :5 →I"))).toEqual([
      [6, "wrong_citation_count", "2", "→I"],
    ]);
    expect(problems(swapped(6, "1,2 P → R :4,5 →I"))[0]).toEqual([
      6,
      "not_an_assumption",
      "→I",
      "4",
    ]);
  });

  test("each must be an earlier line of the proof", () => {
    expect(problems(swapped(4, "1,3 Q → R :1,4 →E"))[0]).toEqual([
      4,
      "unknown_reference",
      "4",
    ]);
    expect(problems(swapped(4, "1,3 Q → R :1-3 →E"))[0]).toEqual([
      4,
      "bad_reference",
      "1-3",
    ]);
  });

  test("a written line number must be the line's own", () => {
    expect(problems(swapped(2, "2 (3) Q :AS"))).toEqual([
      [2, "wrong_line_number", "2", "3"],
    ]);
    expect(problems(swapped(2, "2 (2) Q :AS"))).toEqual([]);
  });

  test("every line needs a justification that names a rule", () => {
    expect(problems(["1 P"])).toEqual([[1, "missing_justification"]]);
    expect(problems(["1 P :"])).toEqual([[1, "missing_rule"]]);
  });
});
