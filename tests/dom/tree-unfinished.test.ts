import { describe, expect, test } from "bun:test";
import { markState, mountExercise, typeInto, until } from "./mount-exercise";
import { mockProofCompiler } from "./proof-compiler-mock";
import {
  toolbarButton,
  treeExercise,
  treeRootField,
  treeRootRule,
} from "./tree-widget";

/**
 * A tree mid-edit in `<carnap-aufbau-proof-tree>` (#551), standing in for the
 * five proof widgets, which share the mark's decision. A node with no rule is
 * sent as the engine's open step and a node with no formula is left out, so
 * what the compile says is "not done", and the mark says it: `unfinished`
 * once something is justified, `idle` while nothing is. Nothing is underlined
 * for being unwritten.
 *
 * The compiler is mocked at the module seam: each `by ?` comes back as the
 * engine's `OpenGoal` warning, with no certificate, as the real engine does
 * (`tests/proof-unfinished.test.ts`); anything else compiles.
 */

const compile = await mockProofCompiler((_mm0: string, proof: string) => {
  const open = [...proof.matchAll(/by \?/g)].map((match) => {
    const spanStart = Buffer.byteLength(proof.slice(0, match.index));
    return {
      error: "OpenGoal",
      message: "open goal: this step is still to be proved",
      severity: "warning",
      spanEnd: spanStart + 4,
      spanStart,
    };
  });
  return open.length > 0
    ? { diagnostics: open, ok: false }
    : { diagnostics: [], mmbBytes: new Uint8Array([1, 2, 3]), ok: true };
});

await import("../../src/client/components/carnap-aufbau-proof-tree-v1");

const MINI = [
  ':::aufbau-mm0{name="mini"}',
  "provable sort wff;",
  "term imp (a b: wff): wff; infixr imp: $->$ prec 25;",
  "axiom mp (a b: wff): $ a $ > $ a -> b $ > $ b $;",
  ":::",
].join("\n");

const TREE = `:::aufbau-proof-tree{system="mini" id="t1"}\nProve it.\n\ntheorem goal (p q: wff): $ p $\n:::`;

/** The text the compiler was last handed. */
function lastProof(): string {
  const call = compile.mock.calls.at(-1) as [string, string] | undefined;
  return call?.[1] ?? "";
}

describe("an unfinished tree", () => {
  test("is idle until something is justified, then unfinished, and never underlined", async () => {
    const mounted = mountExercise(await treeExercise(TREE, MINI));
    expect(treeRootField(mounted)).not.toBeNull();

    // Just the goal, no rule: not started.
    await until(() => lastProof().includes("by ?"));
    await until(() => markState(mounted) === "idle");

    // A premise with nothing in it yet is left out; the root stays open.
    toolbarButton(mounted, "Add premise").click();
    const premise = mounted.root.querySelector(
      '[role="treeitem"] .tree-edit',
    ) as HTMLElement;
    await until(() => compile.mock.calls.length > 1);
    expect(lastProof()).not.toContain("$  $");

    // A premise written, and the root justified by it: a step is done, the
    // premise is still to be proved.
    typeInto(premise, "q");
    typeInto(treeRootRule(mounted), "mp");
    await until(() => markState(mounted) === "unfinished");
    expect(lastProof()).toContain("by mp [l1]");
    expect(lastProof()).toContain("$ q $ by ? []");
    expect(
      mounted.root.querySelectorAll('[aria-invalid="true"]').length,
    ).toBe(0);
  });
});
