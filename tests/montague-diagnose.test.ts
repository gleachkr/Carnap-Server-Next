import { describe, expect, test } from "bun:test";
import { placeholderFill } from "../src/worker/exercise-kit/proof/lsp-edits";
import {
  checkMontague,
  type DiagnosedProof,
  type DiagnosisEngine,
  diagnoseMontague,
  fillSlots,
  Superseded,
  whileCurrent,
} from "../src/worker/exercises/aufbau-proof-montague/diagnose";
import type { MontagueStep } from "../src/worker/exercises/aufbau-proof-montague/translate";

/**
 * The pass's own plumbing, without an engine: a run an edit has overtaken
 * stops before its next search or compile, and never queues ahead of the
 * run that replaced it; and whose `sorry!` it answers for.
 */

const WRITING = {
  goalName: "t",
  notations: { contextSymbol: ",", sequentSymbol: "⊢" },
};

function step(
  label: string,
  rule: string,
  citations: readonly string[] = [],
  context: readonly string[] = [],
): MontagueStep {
  return { citations, context, formula: "P", label, rule };
}

function counting(): DiagnosisEngine<{ severity: string }> & {
  readonly calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    async compile() {
      calls.push("compile");
      return [];
    },
    async fill() {
      calls.push("fill");
      return { exhausted: false, fill: "l1" };
    },
  };
}

describe("whileCurrent", () => {
  test("passes work through while the run is current", async () => {
    const engine = counting();
    const filled = await fillSlots(
      whileCurrent(engine, () => true),
      "",
      WRITING,
      [step("l2", "r", ["exact?", "exact?"])],
    );
    expect(filled.map((one) => one.citations)).toEqual([["l1", "l1"]]);
    expect(engine.calls).toEqual(["fill", "fill"]);
  });

  test("starts nothing once the run is overtaken", async () => {
    const engine = counting();
    let current = true;
    const guarded = whileCurrent(
      {
        ...engine,
        fill: async (mm0, proof, at, marker) => {
          const result = await engine.fill(mm0, proof, at, marker);
          current = false; // an edit arrives during the first search
          return result;
        },
      },
      () => current,
    );
    await expect(
      fillSlots(guarded, "", WRITING, [
        step("l2", "r", ["exact?", "exact?"]),
      ]),
    ).rejects.toBeInstanceOf(Superseded);
    expect(engine.calls).toEqual(["fill"]);
    await expect(guarded.compile("", "")).rejects.toBeInstanceOf(Superseded);
    expect(engine.calls).toEqual(["fill"]);
  });
});

describe("fillSlots", () => {
  test("asks the search at each slot, and writes its citation into the step", async () => {
    const asked: string[] = [];
    const engine: DiagnosisEngine<{ severity: string }> = {
      async compile() {
        return [];
      },
      async fill(_mm0, proof, at) {
        const line = proof.split("\n")[at.line] ?? "";
        asked.push(
          `${line.slice(0, line.indexOf(":"))} ${line.slice(at.character, at.character + 6)}`,
        );
        return {
          exhausted: false,
          fill: line.startsWith("l3") ? "l1" : null,
        };
      },
    };
    const filled = await fillSlots(engine, "", WRITING, [
      step("l1", "PR"),
      step("l2", "r", ["l1", "exact?"], ["A", "B"]),
      step("l3", "r", ["exact?"]),
    ]);

    // l2's slot is asked again once l3's is filled; nothing more after.
    expect(asked).toEqual(["l2 exact?", "l3 exact?", "l2 exact?"]);
    expect(filled.map((one) => one.citations)).toEqual([
      [],
      ["l1", "exact?"],
      ["l1"],
    ]);
  });
});

describe("checkMontague", () => {
  // The search finds nothing; the pass's own compile breaks.
  const breaking: DiagnosisEngine<Problem> = {
    async compile() {
      throw new Error("the engine broke");
    },
    async fill() {
      return { exhausted: true, fill: null };
    },
  };
  const proof: DiagnosedProof = {
    steps: [step("l1", "PR"), step("l2", "box_o", ["l1", "exact?"])],
    unknowns: [],
  };
  const check = (strict?: boolean) =>
    checkMontague(
      breaking,
      "",
      WRITING,
      proof,
      async (proofText) => ({
        problems: [{ lineLabel: "l2", severity: "error" }] as Problem[],
        proofText,
      }),
      (compiled) => compiled.problems,
      strict === undefined ? {} : { strict },
    );

  test("a pass that fails leaves the compile's word standing", async () => {
    const checked = await check();
    expect(checked.diagnosis).toBeNull();
    expect(checked.compiled.proofText).toContain("by box_o [l1, exact?]");
  });

  test("a strict caller hears of it", async () => {
    await expect(check(true)).rejects.toThrow("the engine broke");
  });
});

describe("placeholderFill", () => {
  const TEXT = "t\n----\nl2: $ _ ⊢ P $ by r [l1, exact?]";
  const AT = { character: 24, line: 2 };
  const edit = (from: number, to: number, newText: string, line = 2) => ({
    newText,
    range: {
      end: { character: to, line },
      start: { character: from, line },
    },
  });

  test("reads what an edit puts in the placeholder's place", () => {
    expect(placeholderFill(TEXT, [edit(24, 30, "l1")], AT, "exact?")).toBe(
      "l1",
    );
    // A whole-line edit that changes only the placeholder is the same fill.
    expect(
      placeholderFill(
        TEXT,
        [edit(0, 31, "l2: $ _ ⊢ P $ by r [l1, REP [l1]]")],
        AT,
        "exact?",
      ),
    ).toBe("REP [l1]");
  });

  test("refuses an edit that reaches past the placeholder", () => {
    expect(
      placeholderFill(
        TEXT,
        [edit(0, 31, "l2: $ _ ⊢ Q $ by r [l1, l1]")],
        AT,
        "exact?",
      ),
    ).toBeNull();
    expect(
      placeholderFill(
        TEXT,
        [edit(0, 0, "x")],
        { ...AT, character: 3 },
        "exact?",
      ),
    ).toBeNull();
  });
});

interface Problem {
  readonly lineLabel?: string;
  readonly severity: string;
}

/**
 * An exercise without `allow-sorry`, as the page's engine reads one: every
 * `sorry!` line is an error, the pass's own included. The search finds
 * nothing.
 */
const refusingSorry: DiagnosisEngine<Problem> = {
  async compile(_mm0, proof) {
    return proof
      .split("\n")
      .filter((line) => line.includes("by sorry!"))
      .map((line) => ({
        lineLabel: line.slice(0, line.indexOf(":")),
        severity: "error",
      }));
  },
  async fill() {
    return { exhausted: true, fill: null };
  },
};

describe("what the pass reports", () => {
  test("a student's own sorry! stays an error; the pass's copies do not count", async () => {
    const proof: DiagnosedProof = {
      steps: [
        step("l1", "PR"),
        step("l2", "sorry!"),
        step("l3", "box_o", ["l1", "exact?"]),
      ],
      unknowns: [],
    };
    const first: readonly Problem[] = [
      { lineLabel: "l2", severity: "error" },
      { lineLabel: "l3", severity: "error" },
    ];
    const diagnosis = await diagnoseMontague(
      refusingSorry,
      "",
      WRITING,
      proof,
      { problems: first, steps: proof.steps },
    );

    expect([...diagnosis.errors.keys()]).toEqual(["l2"]);
    expect([...diagnosis.unmet]).toEqual(["l3"]);
  });

  test("a line the pass admits for an unknown out of play is not an error", async () => {
    // ND's box (`l1`) assumes `?k1`, whose hidden line failed: the pass
    // admits the box's closing step by `sorry!`, which is its doing.
    const proof: DiagnosedProof = {
      steps: [
        step("l1h0", "as_", [], ["?k1"]),
        step("l2", "r", [], ["?k1"]),
        step("l1", "nd_", ["l2", "exact?"]),
      ],
      unknowns: [
        {
          closers: [],
          filler: "l1",
          hiddenLine: "l1h0",
          name: "?k1",
          signal: "l1h0",
          world: true,
        },
      ],
    };
    const diagnosis = await diagnoseMontague(
      refusingSorry,
      "",
      WRITING,
      proof,
      {
        problems: [{ lineLabel: "l1h0", severity: "error" }],
        steps: proof.steps,
      },
    );

    expect([...diagnosis.errors.keys()]).toEqual([]);
  });
});
