import { describe, expect, test } from "bun:test";
import {
  type MontagueBoxRules,
  montagueBoxGeometry,
  montagueToAuf,
} from "../src/worker/exercises/aufbau-proof-montague/translate";

/**
 * The Montague translator's structure, over engine text and with no theory:
 * what it emits, and every structural problem it names. Whether the emitted
 * proofs verify is `montague-verify.test.ts`.
 */
const NOTATIONS = {
  assumptionRule: "AS",
  contextSymbol: ",",
  premiseRule: "PR",
  sequentSymbol: "⊢",
} as const;

/** A theory that says `montague.case-boxes`, and which rules close a box,
 *  and nothing else about boxes. */
const CASE_BOXES: MontagueBoxRules = {
  anyRuleCloses: false,
  assumptions: new Set<string>(),
  caseBoxes: true,
  closedBy: new Map<string, string>(),
  closers: new Set(["CD", "DD", "SC2"]),
  closingLines: true,
  defaultClosing: null,
  fallbacks: new Map<string, string>(),
  implicitBoxes: new Map<string, string>(),
  newInstance: new Set<string>(),
  arbitrary: new Set<string>(),
  oldUnlessBoxedOrCancelled: false,
  ruleText: new Map<string, string>(),
  premisesAtTop: false,
  ruleOnShow: true,
  shapes: new Map(),
  hypothesisPrefix: null,
  hiddenAssumptions: new Map<string, number>(),
  sideConditions: new Map<string, readonly number[]>(),
  eigenRules: new Set<string>(),
};

function translate(
  text: string,
  premises: string | null = "",
  boxRules: MontagueBoxRules | null = null,
) {
  return montagueToAuf(text, "t", NOTATIONS, { boxRules, premises });
}

function codes(
  text: string,
  premises: string | null = "",
  boxRules: MontagueBoxRules | null = null,
): string[] {
  return translate(text, premises, boxRules).diagnostics.map(
    (one) => `${one.sourceLine}:${one.code}`,
  );
}

function body(
  text: string,
  premises: string | null = "",
  boxRules: MontagueBoxRules | null = null,
): string[] {
  return translate(text, premises, boxRules).proofText.split("\n").slice(2);
}

describe("Montague translation", () => {
  test("a Show line's step is emitted at its closing line, outside the box", () => {
    expect(
      body(
        ["Show: p → q", "    p :AS", "    q :PR", ":CD 3"].join("\n"),
        "q",
      ),
    ).toEqual([
      "l2: $ q , p ⊢ p $ by AS []",
      "l3: $ q , p ⊢ q $ by PR []",
      "l1: $ q ⊢ p → q $ by CD [l3]",
    ]);
  });

  test("the compiler's complaint about a Show line's step lands on its closing line", () => {
    const { lineSpans } = translate(
      ["Show: p → p", "    p :AS", ":CD 2"].join("\n"),
    );
    expect(lineSpans.map((span) => span.sourceLine)).toEqual([1, 2]);
  });

  test("citations may be separated by commas, with or without spaces", () => {
    const text = [
      "Show: r",
      "    p :PR",
      "    q :PR",
      "    r :MP 2,3",
      "    r :MP 2, 3",
      ":DD 4",
    ].join("\n");
    expect(codes(text)).toEqual([]);
    expect(body(text)[2]).toEndWith("by MP [l2, l3]");
  });

  test("show, Show and SHOW all open a box, with or without the colon", () => {
    for (const keyword of ["show", "Show", "SHOW", "Show:", "show:"]) {
      expect(
        codes([`${keyword} p`, "    p :PR", ":DD 2"].join("\n")),
        keyword,
      ).toEqual([]);
    }
  });

  test("a closing line at a deeper indentation closes the nested box only", () => {
    const text = [
      "Show: p → (q → p)",
      "    p :AS",
      "    Show: q → p",
      "        q :AS",
      "        p :DD 2",
      "    :CD 5",
      ":CD 3",
    ].join("\n");
    expect(codes(text)).toEqual([]);
    expect(body(text)).toEqual([
      "l2: $ p ⊢ p $ by AS []",
      "l4: $ p , q ⊢ q $ by AS []",
      "l5: $ p , q ⊢ p $ by DD [l2]",
      "l3: $ p ⊢ q → p $ by CD [l5]",
      "l1: $ _ ⊢ p → (q → p) $ by CD [l3]",
    ]);
  });

  test("a box that ends without its closing line is an error on its Show line", () => {
    const text = [
      "Show: p → p",
      "    Show: p",
      "        p :AS",
      "    p :DD 3",
      ":CD 4",
    ].join("\n");
    expect(codes(text)).toContain("1:unclosed_show");
  });

  test("a box still open at the end is work in progress, not an error", () => {
    const text = [
      "Show: p → q",
      "    p :AS",
      "    Show: q",
      "        q :PR",
    ].join("\n");
    expect(codes(text, "q")).toEqual([]);
    expect(body(text, "q")).toEqual([
      "l2: $ q , p ⊢ p $ by AS []",
      "l4: $ q , p ⊢ q $ by PR []",
    ]);
  });

  test("a closing line with no Show line at its indentation is named", () => {
    expect(
      codes(["Show: p", "    p :PR", "    :DD 2"].join("\n"), "p"),
    ).toEqual(["2:unmatched_closing"]);
  });

  test("a Show line cannot be cited until its box has closed", () => {
    const text = ["Show: p", "    p :DD 1", ":DD 2"].join("\n");
    expect(codes(text)).toEqual(["1:open_show_cited"]);
  });

  test("a closing line cannot close its box by citing its own Show line", () => {
    expect(codes(["Show: p", "    p :PR", ":DD 1"].join("\n"))).toEqual([
      "2:open_show_cited",
    ]);
  });

  test("a closing line is never cited", () => {
    const text = [
      "Show: p → p",
      "    Show: p → p",
      "        p :AS",
      "    :CD 3",
      "    p → p :DD 4",
      ":DD 3",
    ].join("\n");
    expect(codes(text)).toContain("4:closing_line_cited");
  });

  test("a line inside a closed box is out of reach; its Show line is not", () => {
    const text = [
      "Show: p → p",
      "    Show: p → p",
      "        p :AS",
      "    :CD 3",
      "    p → p :DD 2",
      "    p → p :DD 3",
      ":DD 5",
    ].join("\n");
    expect(codes(text)).toEqual(["5:inaccessible_reference"]);
  });

  test("references must be earlier step numbers", () => {
    expect(
      codes(
        [
          "Show: p",
          "    p :DD 3",
          "    p :DD x",
          "    p :DD 2-3",
          ":DD 2",
        ].join("\n"),
      ),
    ).toEqual(["2:bad_reference", "3:bad_reference", "1:unknown_reference"]);
  });

  test("a line needs a justification, a Show line a formula", () => {
    expect(codes(["Show:", "    p", "    q :", ":DD 3"].join("\n"))).toEqual([
      "0:missing_show_formula",
      "1:missing_justification",
      "2:missing_rule",
    ]);
  });

  test("lines of one box share an indentation", () => {
    expect(
      codes(["Show: p", "    p :PR", "  p :DD 2", ":DD 3"].join("\n"), "p"),
    ).toEqual(["2:inconsistent_indentation"]);
  });

  test("without the theory's case-box role, lines indented under a line are an indentation error", () => {
    expect(
      codes(
        ["Show: q", "    p :AS", "        q :PR", ":DD 3"].join("\n"),
        "q",
      ),
    ).toEqual(["2:inconsistent_indentation"]);
  });

  test("lines indented under an assumption are a case box holding it alone", () => {
    // Each case's assumption is its own: case 2 does not carry p.
    expect(
      body(
        [
          "Show: r",
          "    p :AS",
          "        r :PR",
          "    q :AS",
          "        r :PR",
          ":SC2 3 5",
        ].join("\n"),
        "r",
        CASE_BOXES,
      ),
    ).toEqual([
      "l2: $ r , p ⊢ p $ by AS []",
      "l3: $ r , p ⊢ r $ by PR []",
      "l4: $ r , q ⊢ q $ by AS []",
      "l5: $ r , q ⊢ r $ by PR []",
      "l1: $ r ⊢ r $ by SC2 [l3, l5]",
    ]);
  });

  test("a case box is closed to the lines after it, and only an assumption heads one", () => {
    expect(
      codes(
        [
          "Show: q",
          "    p :AS",
          "        q :PR",
          "    q :PR 3",
          ":DD 4",
        ].join("\n"),
        "q",
        CASE_BOXES,
      ),
    ).toEqual(["3:inaccessible_reference"]);
    expect(
      codes(
        ["Show: q", "    p :PR", "        q :PR", ":DD 3"].join("\n"),
        "p , q",
        CASE_BOXES,
      ),
    ).toEqual(["1:case_needs_assumption", "3:inaccessible_reference"]);
  });

  test("a premise line is checked against the goal, not assumed in its box", () => {
    // The goal supplies `q`; the PR line's formula joins no context of its own.
    expect(
      body(
        ["Show: p → q", "    p :AS", "    r :PR", ":CD 3"].join("\n"),
        "q",
      ),
    ).toEqual([
      "l2: $ q , p ⊢ p $ by AS []",
      "l3: $ q , p ⊢ r $ by PR []",
      "l1: $ q ⊢ p → q $ by CD [l3]",
    ]);
  });

  test("in a playground, the premise lines are the premises", () => {
    const translated = translate(
      [
        "Show: q",
        "    p :PR",
        "    p → q :PR",
        "    q :MP 3 2",
        ":DD 4",
      ].join("\n"),
      null,
    );
    expect(translated.statement?.text).toBe("p , p → q ⊢ q");
  });

  test("the box geometry draws each box from its Show line to its closing line", () => {
    expect(
      montagueBoxGeometry(
        [
          "Show: p → (q → p)",
          "    p :AS",
          "    Show: q → p",
          "",
          "        p :DD 2",
          "    :CD 5",
          ":CD 3",
        ].join("\n"),
      ),
    ).toEqual([
      { bars: [], closes: [], opens: 0, struck: true },
      { bars: [0], closes: [], opens: null, struck: false },
      { bars: [0], closes: [], opens: 4, struck: true },
      null,
      { bars: [0, 4], closes: [], opens: null, struck: false },
      { bars: [0], closes: [4], opens: null, struck: false },
      { bars: [], closes: [0], opens: null, struck: false },
    ]);
  });

  test("the translation says whether the text ends inside a box", () => {
    const ends = (text: string) =>
      montagueToAuf(text, "t", NOTATIONS, { premises: "" }).endsInBox;
    expect(ends(["Show: p", "    p :PR"].join("\n"))).toBe(true);
    expect(ends(["Show: p", "    p :PR", ":DD 2"].join("\n"))).toBe(false);
    expect(ends("p :PR")).toBe(false);
  });

  test("a box nothing has ended yet is drawn open, its Show not struck", () => {
    const text = ["Show: p → q", "    p :AS", "    q :PR"].join("\n");
    expect(montagueBoxGeometry(text)).toEqual([
      { bars: [], closes: [], opens: 0, struck: false },
      { bars: [0], closes: [], opens: null, struck: false },
      { bars: [0], closes: [], opens: null, struck: false },
    ]);
  });

  test("a dedent ends a box, drawn closed whether or not it closes", () => {
    // In the Carnap book this is an unclosed Show line, reported as such; the
    // drawing says only that the student has left the box.
    expect(
      montagueBoxGeometry(["Show: q", "    q :PR", "r :PR"].join("\n")),
    ).toEqual([
      { bars: [], closes: [], opens: 0, struck: true },
      { bars: [0], closes: [0], opens: null, struck: false },
      { bars: [], closes: [], opens: null, struck: false },
    ]);
  });

  describe("boxes that close without a closing line", () => {
    /** CD takes an assumption line then a conclusion; SC2 two lines and a
     *  cited disjunction; ACP's boxes close by CD; anything else by DD. */
    const boxRules = {
      anyRuleCloses: false,
      assumptions: new Set(["AS", "ACP"]),
      caseBoxes: true,
      closedBy: new Map([["ACP", "CD"]]),
      closers: new Set(["CD", "DD", "SC2"]),
      closingLines: true,
      defaultClosing: "DD",
      fallbacks: new Map<string, string>(),
      implicitBoxes: new Map<string, string>(),
      newInstance: new Set<string>(),
      arbitrary: new Set<string>(),
      oldUnlessBoxedOrCancelled: false,
      ruleText: new Map<string, string>(),
      premisesAtTop: false,
      ruleOnShow: true,
      shapes: new Map([
        ["CD", { assumptions: 1, premises: 2 }],
        ["DD", { assumptions: 0, premises: 1 }],
        ["SC2", { assumptions: 0, premises: 3 }],
      ]),
      hypothesisPrefix: null,
      hiddenAssumptions: new Map<string, number>(),
      sideConditions: new Map<string, readonly number[]>(),
      eigenRules: new Set<string>(),
    };

    function closing(text: string) {
      return montagueToAuf(text, "t", NOTATIONS, { boxRules, premises: "" });
    }

    test("a rule on the Show line closes its box at the dedent, citing the box", () => {
      const translated = closing(
        ["Show: p → q :CD", "    p :AS", "    q :R 2", "r :R 1"].join("\n"),
      );
      expect(translated.diagnostics).toEqual([]);
      expect(translated.proofText.split("\n").slice(2)).toEqual([
        "l2: $ p ⊢ p $ by AS []",
        "l3: $ p ⊢ q $ by R [l2]",
        "l1: $ _ ⊢ p → q $ by CD [l2, l3]",
        "l4: $ _ ⊢ r $ by R [l1]",
      ]);
    });

    test("a rule that closes a box is refused on an ordinary line", () => {
      const translated = closing(
        ["Show q :DD", "    q :PR", "r :DD 1"].join("\n"),
      );
      expect(translated.diagnostics).toEqual([
        {
          code: "closing_rule_on_line",
          params: { rule: "DD" },
          sourceLine: 2,
        },
      ]);
    });

    test("only a rule that closes a box may close one, on a Show or closing line", () => {
      const codes = (text: string) =>
        closing(text).diagnostics.map(
          (one) => `${one.sourceLine}:${one.code}:${one.params?.rule}`,
        );
      expect(codes(["Show q :R", "    q :PR"].join("\n"))).toEqual([
        "0:rule_does_not_close:R",
      ]);
      expect(codes(["Show q", "    q :PR", ":R 2"].join("\n"))).toEqual([
        "2:rule_does_not_close:R",
      ]);
    });

    test("a Show line's rule is cited by the first rule along its fallback chain the box fits", () => {
      // OR3 takes three denials then the box's last line; it falls back to
      // OR2, which takes two.
      const chained = (text: string) =>
        montagueToAuf(text, "t", NOTATIONS, {
          boxRules: {
            ...boxRules,
            closers: new Set([...boxRules.closers, "OR2", "OR3"]),
            fallbacks: new Map([["OR3", "OR2"]]),
            shapes: new Map([
              ...boxRules.shapes,
              ["OR2", { assumptions: 2, premises: 3 }],
              ["OR3", { assumptions: 3, premises: 4 }],
            ]),
          },
          premises: "",
        });
      const last = (text: string) => {
        const translated = chained(text);
        expect(translated.diagnostics).toEqual([]);
        return translated.proofText.split("\n").at(-1);
      };
      expect(
        last(
          [
            "Show r :OR3",
            "    p :AS",
            "    q :AS",
            "    s :AS",
            "    r :R 4",
          ].join("\n"),
        ),
      ).toEndWith("by OR3 [l2, l3, l4, l5]");
      expect(
        last(
          ["Show r :OR3", "    p :AS", "    q :AS", "    r :R 3"].join("\n"),
        ),
      ).toEndWith("by OR2 [l2, l3, l4]");
      // Nothing along the chain fits: the problem is the named rule's.
      expect(
        chained(
          ["Show r :OR3", "    p :AS", "    r :R 2", "q :R 1"].join("\n"),
        ).diagnostics.map((one) => one.code),
      ).toEqual(["box_too_short"]);
    });

    test("premise lines may stand anywhere unless the theory keeps them at the top", () => {
      const text = ["q :PR", "Show q", "    q :PR", ":DD 3", "r :PR"].join(
        "\n",
      );
      const codes = (premisesAtTop: boolean) =>
        montagueToAuf(text, "t", NOTATIONS, {
          boxRules: { ...boxRules, premisesAtTop },
          premises: "",
        }).diagnostics.map(
          (one) => `${one.sourceLine}:${one.code}:${one.params?.rule}`,
        );
      expect(codes(false)).toEqual([]);
      expect(codes(true)).toEqual([
        "2:premise_not_at_top:PR",
        "4:premise_not_at_top:PR",
      ]);
    });

    test("in a theory where any rule closes a box, closing rules still keep off ordinary lines", () => {
      const anyRule = (text: string) =>
        montagueToAuf(text, "t", NOTATIONS, {
          boxRules: { ...boxRules, anyRuleCloses: true },
          premises: "",
        });
      const closed = anyRule(["Show q :R", "    q :PR"].join("\n"));
      expect(closed.diagnostics).toEqual([]);
      expect(closed.proofText).toEndWith("l1: $ _ ⊢ q $ by R [l2]");
      expect(
        anyRule(
          ["Show q :DD", "    q :PR", "r :DD 1"].join("\n"),
        ).diagnostics.map((one) => one.code),
      ).toEqual(["closing_rule_on_line"]);
    });

    test("the lines a Show line cites itself follow the ones its box supplies", () => {
      const translated = closing(
        ["p :PR", "Show r :SC2 1", "    s :PR", "    t :PR"].join("\n"),
      );
      expect(translated.proofText).toEndWith("by SC2 [l3, l4, l1]");
    });

    test("a Show line's own citations must be earlier and in reach", () => {
      expect(
        closing(
          ["Show r :SC2 3", "    s :PR", "    t :PR"].join("\n"),
        ).diagnostics.map((one) => one.code),
      ).toEqual(["unknown_reference"]);
    });

    test("a box with no rule closes by its first line's typed assumption, or by default", () => {
      const typed = closing(
        ["Show p → q", "    p :ACP", "    q :PR"].join("\n"),
      );
      expect(typed.proofText).toEndWith("by CD [l2, l3]");

      const plain = closing(["Show q", "    q :PR"].join("\n"));
      expect(plain.proofText).toEndWith("by DD [l2]");
    });

    test("a closing line still closes a box in a theory that has a default", () => {
      expect(
        closing(["Show q", "    q :PR", ":DD 2"].join("\n")).proofText,
      ).toEndWith("l1: $ _ ⊢ q $ by DD [l2]");
    });

    test("a theory taking one closing style names the other where it is written", () => {
      const only = (style: "closingLines" | "ruleOnShow") => (text: string) =>
        montagueToAuf(text, "t", NOTATIONS, {
          boxRules: {
            ...boxRules,
            closingLines: style === "closingLines",
            defaultClosing: null,
            ruleOnShow: style === "ruleOnShow",
          },
          premises: "",
        }).diagnostics.map((one) => `${one.sourceLine}:${one.code}`);

      // The rule on the Show line, where only closing lines are taken; the
      // box still closes by it, so nothing else is said.
      expect(
        only("closingLines")(["Show p :DD", "    p :PR", "q :PR"].join("\n")),
      ).toEqual(["0:rule_on_show_not_taken"]);
      // A closing line, where only rules on Show lines are taken.
      expect(
        only("ruleOnShow")(["Show p", "    p :PR", ":DD 2"].join("\n")),
      ).toEqual(["2:closing_line_not_taken"]);
      // A box with neither is told how this theory closes one.
      expect(
        only("ruleOnShow")(["Show p", "    p :PR", "q :PR"].join("\n")),
      ).toEqual(["0:show_needs_rule"]);
      expect(
        only("closingLines")(["Show p", "    p :PR", "q :PR"].join("\n")),
      ).toEqual(["0:unclosed_show"]);
    });

    test("a box ended too short for its rule, or missing its assumption, is named", () => {
      expect(
        closing(
          ["Show p → q :CD", "    q :PR", "r :PR"].join("\n"),
        ).diagnostics.map((one) => one.code),
      ).toEqual(["box_too_short"]);
      expect(
        closing(
          ["Show p → q :CD", "    q :PR", "    q :R 2", "r :PR"].join("\n"),
        ).diagnostics.map((one) => one.code),
      ).toEqual(["box_needs_assumptions"]);
    });

    test("a box rule cites each case box by its last line", () => {
      const translated = closing(
        [
          "p :PR",
          "Show r :SC2 1",
          "    s :AS",
          "        r :PR",
          "    t :AS",
          "        u :PR",
          "        r :PR",
        ].join("\n"),
      );
      expect(translated.diagnostics).toEqual([]);
      expect(translated.proofText).toEndWith("by SC2 [l4, l7, l1]");
    });

    test("a case box can be both a rule's assumption and its conclusion", () => {
      const translated = closing(
        ["Show p → q :CD", "    p :AS", "        q :PR", "r :PR"].join("\n"),
      );
      expect(translated.diagnostics).toEqual([]);
      expect(translated.proofText).toContain("by CD [l2, l3]");
    });

    test("a case box is drawn from its assumption, with no Show to strike", () => {
      expect(
        montagueBoxGeometry(
          ["Show r :SC2", "    p :AS", "        r :PR", "    q :AS"].join(
            "\n",
          ),
          false,
          true,
        ),
      ).toEqual([
        { bars: [], closes: [], opens: 0, struck: false },
        { bars: [0], closes: [], opens: 4, struck: false },
        { bars: [0, 4], closes: [4], opens: null, struck: false },
        { bars: [0], closes: [], opens: null, struck: false },
      ]);
    });

    test("a box is drawn closed under its last line, nested boxes together", () => {
      expect(
        montagueBoxGeometry(
          ["Show p :DD", "    Show p :DD", "        p :PR", "q :PR"].join(
            "\n",
          ),
        ),
      ).toEqual([
        { bars: [], closes: [], opens: 0, struck: true },
        { bars: [0], closes: [], opens: 4, struck: true },
        { bars: [0, 4], closes: [4, 0], opens: null, struck: false },
        { bars: [], closes: [], opens: null, struck: false },
      ]);
    });

    test("boxes still open at the end are drawn closed only once the proof is complete", () => {
      const text = ["Show p :DD", "    Show p :DD", "        p :PR"].join(
        "\n",
      );
      expect(montagueBoxGeometry(text)[2]).toEqual({
        bars: [0, 4],
        closes: [],
        opens: null,
        struck: false,
      });
      expect(montagueBoxGeometry(text, true)).toEqual([
        { bars: [], closes: [], opens: 0, struck: true },
        { bars: [0], closes: [], opens: 4, struck: true },
        { bars: [0, 4], closes: [4, 0], opens: null, struck: false },
      ]);
    });

    test("a box the end of the text closes reports nothing, and is tried only once it could close", () => {
      // Too short for CD: not tried, not reported.
      const short = closing(["Show p → q :CD", "    p :AS"].join("\n"));
      expect(short.diagnostics).toEqual([]);
      expect(short.quietLines).toEqual([]);
      expect(short.proofText).not.toContain("by CD");

      // Long enough: tried, so a finished proof certifies, but its line is
      // quiet — the editor drops what the compiler says about it.
      const tried = closing(
        ["Show p → q :CD", "    p :AS", "    q :PR"].join("\n"),
      );
      expect(tried.diagnostics).toEqual([]);
      expect(tried.quietLines).toEqual([0]);
      expect(tried.proofText).toEndWith("by CD [l2, l3]");

      // The same box ended by a line is the student's claim, and is reported.
      expect(
        closing(
          ["Show p → q :CD", "    p :AS", "r :PR"].join("\n"),
        ).diagnostics.map((one) => one.code),
      ).toEqual(["box_too_short"]);
    });
  });

  describe("implicit boxes", () => {
    /** EI opens an implicit box closed by EIc; UD discharges a name of its
     *  own (an eigen rule), DD does not. */
    const boxRules: MontagueBoxRules = {
      ...CASE_BOXES,
      caseBoxes: false,
      closers: new Set(["DD", "UD"]),
      eigenRules: new Set(["UD"]),
      hypothesisPrefix: "?",
      implicitBoxes: new Map([["EI", "EIc"]]),
    };

    test("discharged just before a closing that binds a name of its own", () => {
      expect(
        body(
          ["Show: q", "    p :PR", "    r :EI 2", "    q :R 3", ":UD 4"].join(
            "\n",
          ),
          "",
          boxRules,
        ),
      ).toEqual([
        "l2: $ _ ⊢ p $ by PR []",
        "l3: $ ?h3 ⊢ r $ by EI [l2]",
        "l4o: $ ?h3 ⊢ q $ by R [l3]",
        "l4: $ _ ⊢ q $ by EIc [l4o]",
        "l1: $ _ ⊢ q $ by UD [l4]",
      ]);
    });

    test("discharged just after any other closing, inside the box around it", () => {
      expect(
        body(
          [
            "Show: s",
            "    Show: q",
            "        p :PR",
            "        r :EI 3",
            "        q :R 4",
            "    :DD 5",
            "    s :R 2",
            ":DD 7",
          ].join("\n"),
          "",
          boxRules,
        ),
      ).toEqual([
        "l3: $ _ ⊢ p $ by PR []",
        "l4: $ ?h4 ⊢ r $ by EI [l3]",
        "l5: $ ?h4 ⊢ q $ by R [l4]",
        "l2o: $ ?h4 ⊢ q $ by DD [l5]",
        "l2: $ _ ⊢ q $ by EIc [l2o]",
        "l7: $ _ ⊢ s $ by R [l2]",
        "l1: $ _ ⊢ s $ by DD [l7]",
      ]);
    });

    test("discharged at the end while its box is still open", () => {
      expect(
        body(
          ["Show: s", "    p :PR", "    r :EI 2", "    s :R 3"].join("\n"),
          "",
          boxRules,
        ),
      ).toEqual([
        "l2: $ _ ⊢ p $ by PR []",
        "l3: $ ?h3 ⊢ r $ by EI [l2]",
        "l4: $ ?h3 ⊢ s $ by R [l3]",
        "l3w: $ _ ⊢ s $ by EIc [l4]",
      ]);
    });
  });
});
