import { describe, expect, test } from "bun:test";

import {
  isUnfinished,
  readCompileResult,
} from "../src/client/proof-compiler";
import { prawitzToAuf } from "../src/worker/exercises/aufbau-proof-prawitz/translate";
import type { PrawitzProofNode } from "../src/worker/exercises/aufbau-proof-prawitz/types";
import { flattenProofTree } from "../src/worker/exercises/aufbau-proof-tree/flatten";
import type { ProofTreeNode } from "../src/worker/exercises/aufbau-proof-tree/types";
import { engine } from "./helpers/engine";
import { FITCH_THEORY_MM0 } from "./helpers/fitch-theory";

/**
 * Work not yet done, in the two tree formats (#551). A node with no rule is
 * sent as the engine's open step, `by ?`, and a node with no formula is left
 * out with what it hangs from sent the same way. The point is the compile
 * going on past the gap: a mistake elsewhere is still found, where an empty
 * citation used to stop the whole compile at "expected identifier".
 *
 * Checked against the real engine, since what `?` does is the engine's.
 */

/** How many steps the compile found still to be proved (`?`). */
function openSteps(problems: readonly { readonly error?: string }[]): number {
  return problems.filter((problem) => problem.error === "OpenGoal").length;
}

const GOAL = "theorem g (a b: wff): $ a → b , a ⊢ b ∧ a $;";
const MM0 = `${FITCH_THEORY_MM0}\n${GOAL}`;

async function compiled(proofText: string) {
  return readCompileResult((await engine()).compile(MM0, proofText));
}

function treeNode(
  id: string,
  formula: string,
  rule = "",
  premises: ProofTreeNode[] = [],
): ProofTreeNode {
  return { formula, id, premises, rule };
}

function prawitzNode(
  id: string,
  formula: string,
  rule = "",
  premises: PrawitzProofNode[] = [],
  extra: Partial<PrawitzProofNode> = {},
): PrawitzProofNode {
  return { formula, id, premises, rule, ...extra };
}

describe("a tree of sequents mid-edit", () => {
  test("a node with no rule is an open step, and the rest is still checked", async () => {
    const flat = flattenProofTree(
      treeNode("r", "a → b , a ⊢ b ∧ a", "and_intro", [
        treeNode("x", "a → b , a ⊢ b"),
        // Wrong: `ax` gives the last of the context, `a`.
        treeNode("y", "a → b , a ⊢ b", "ax"),
      ]),
      "g",
    );

    expect(flat.proofText).toContain("$ a → b , a ⊢ b $ by ? []");

    const verdict = await compiled(flat.proofText);
    const wrong = verdict.problems.filter(
      (problem) => !isUnfinished(problem),
    );

    expect(verdict.certificate).toBeNull();
    expect(openSteps(verdict.problems)).toBe(1);
    // The mistake is found and pinned to its own node, not swallowed by the
    // gap beside it.
    expect(wrong.map((problem) => problem.error)).toContain("UnifyMismatch");
    const ys = flat.lineSpans.find((span) => span.nodeId === "y");
    expect(
      wrong.some(
        (problem) =>
          problem.spanStart !== undefined &&
          ys !== undefined &&
          Buffer.byteLength(flat.proofText.slice(0, ys.from)) <=
            problem.spanStart &&
          problem.spanStart <=
            Buffer.byteLength(flat.proofText.slice(0, ys.to)),
      ),
    ).toBe(true);
  });

  test("a node with no formula is left out, and its parent is the open step", async () => {
    const flat = flattenProofTree(
      treeNode("r", "a → b , a ⊢ b ∧ a", "and_intro", [
        treeNode("x", "   ", "ax"),
        treeNode("y", "a → b , a ⊢ a", "ax"),
      ]),
      "g",
    );

    expect(flat.formulaProblems).toEqual([]);
    expect(flat.lineSpans.map((span) => span.nodeId)).toEqual(["y", "r"]);
    expect(flat.proofText).toContain("$ a → b , a ⊢ b ∧ a $ by ? [l1]");

    const verdict = await compiled(flat.proofText);

    expect(verdict.problems.every(isUnfinished)).toBe(true);
    expect(openSteps(verdict.problems)).toBe(1);
  });

  test("a hypothesis leaf has no formula of its own, and is not a gap", () => {
    const flat = flattenProofTree(
      treeNode("r", "a → b , a ⊢ a", "reit", [
        { formula: "", hyp: 1, id: "h", premises: [], rule: "" },
      ]),
      "g",
    );

    expect(flat.proofText).toContain("by reit [#1]");
  });
});

describe("a Prawitz derivation mid-edit", () => {
  test("a line with no rule is an open step, and its context is still inferred", async () => {
    const translated = prawitzToAuf(
      prawitzNode("r", "b ∧ a", "", [
        prawitzNode("p", "a → b", "ax"),
        prawitzNode("q", "a", "ax"),
      ]),
      "g",
      "ax",
      "⊢",
    );

    expect(translated.proofText).toContain("$ a → b , a ⊢ b ∧ a $ by ? [");

    const verdict = await compiled(translated.proofText);

    expect(verdict.problems.every(isUnfinished)).toBe(true);
  });

  test("an assumption not yet written opens every line it would reach, and its mark waits for it", async () => {
    const translated = prawitzToAuf(
      prawitzNode(
        "r",
        "a → b",
        "imp_intro",
        [
          prawitzNode("m", "b", "imp_elim", [
            prawitzNode("p", "a → b", "ax"),
            prawitzNode("q", "", "ax", [], { label: "1" }),
          ]),
        ],
        { discharge: ["1"] },
      ),
      "g",
      "ax",
      "⊢",
    );

    // Not a discharge of nothing: the assumption is there, unwritten.
    expect(translated.diagnostics).toEqual([]);
    expect(translated.formulaProblems).toEqual([]);
    // The line it hangs from, and the one that discharges it, are both open:
    // without the assumption neither could be checked fairly.
    expect(translated.proofText).not.toContain("imp_elim");
    expect(translated.proofText).not.toContain("imp_intro");

    const verdict = await compiled(translated.proofText);

    expect(
      verdict.problems.filter((problem) => !isUnfinished(problem)),
    ).toEqual([]);
  });
});

describe("a Prawitz derivation with a conclusion not yet written", () => {
  test("a labelled assumption above it is left out with it, and its mark waits", () => {
    const translated = prawitzToAuf(
      prawitzNode(
        "r",
        "a → b",
        "imp_intro",
        [
          // The ∧I's conclusion is still blank, so everything above it is
          // left out, a written assumption labelled 1 among them.
          prawitzNode("m", "", "and_intro", [
            prawitzNode("q", "a", "ax", [], { label: "1" }),
            prawitzNode("p", "a → b", "ax"),
          ]),
        ],
        { discharge: ["1"] },
      ),
      "g",
      "ax",
      "⊢",
    );

    expect(translated.diagnostics).toEqual([]);
    expect(translated.formulaProblems).toEqual([]);
  });
});
