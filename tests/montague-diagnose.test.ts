import { describe, expect, test } from "bun:test";
import {
  type DiagnosisEngine,
  fillSlots,
  Superseded,
  whileCurrent,
} from "../src/worker/exercises/aufbau-proof-montague/diagnose";

/**
 * The pass's own plumbing, without an engine: a run an edit has overtaken
 * stops before its next search or compile, and never queues ahead of the
 * run that replaced it.
 */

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
    async fill(_mm0, proof) {
      calls.push("fill");
      return proof.replace("exact?", "l1");
    },
  };
}

describe("whileCurrent", () => {
  test("passes work through while the run is current", async () => {
    const engine = counting();
    const filled = await fillSlots(
      whileCurrent(engine, () => true),
      "",
      "l2: $ _ ⊢ P $ by r [exact?, exact?]",
    );
    expect(filled).toBe("l2: $ _ ⊢ P $ by r [l1, l1]");
    expect(engine.calls).toEqual(["fill", "fill"]);
  });

  test("starts nothing once the run is overtaken", async () => {
    const engine = counting();
    let current = true;
    const guarded = whileCurrent(
      {
        ...engine,
        fill: async (mm0, proof, at) => {
          const result = await engine.fill(mm0, proof, at);
          current = false; // an edit arrives during the first search
          return result;
        },
      },
      () => current,
    );
    await expect(
      fillSlots(guarded, "", "l2: $ _ ⊢ P $ by r [exact?, exact?]"),
    ).rejects.toBeInstanceOf(Superseded);
    expect(engine.calls).toEqual(["fill"]);
    await expect(guarded.compile("", "")).rejects.toBeInstanceOf(Superseded);
    expect(engine.calls).toEqual(["fill"]);
  });
});
