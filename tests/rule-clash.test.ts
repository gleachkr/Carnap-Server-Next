import { describe, expect, test } from "bun:test";

import { readCompileResult } from "../src/client/proof-compiler";
import { engine } from "./helpers/engine";
import { FITCH_THEORY_MM0 } from "./helpers/fitch-theory";

/**
 * Where a line stopped matching the rule it cited (#407), read off the
 * engine's notes: they say so by kind, as data, so nothing here reads the
 * engine's prose. Checked against the real engine, since which part it
 * blames is the engine's: it matches the premises in order, then the
 * conclusion, and blames the first part that clashes with what came before.
 */

const MM0 = `${FITCH_THEORY_MM0}\ntheorem g (a b: wff): $ a → b , a ⊢ b ∧ a $;`;

async function clashes(lines: readonly string[]) {
  const proof = ["g", "----", ...lines, ""].join("\n");
  const { problems } = readCompileResult(
    (await engine()).compile(MM0, proof),
  );
  return problems
    .filter((problem) => problem.error === "UnifyMismatch")
    .map(({ clash, rule }) => ({ clash, rule }));
}

describe("where a rule's match broke", () => {
  test("a premise of the wrong form, by its 0-based position", async () => {
    expect(
      await clashes([
        "l1: $ a → b , a ⊢ a $ by ax []",
        "l2: $ a → b , a ⊢ b $ by imp_elim [l1, l1]",
      ]),
    ).toEqual([{ clash: 0, rule: "imp_elim" }]);
  });

  test("a premise that disagrees with the one before it", async () => {
    // The first fixes `a → b`, so the second must state `a`.
    expect(
      await clashes([
        "l1: $ a → b , a ⊢ a → b $ by ax []",
        "l2: $ a → b , a ⊢ b $ by imp_elim [l1, l1]",
      ]),
    ).toEqual([{ clash: 1, rule: "imp_elim" }]);
  });

  test("a conclusion the premises do not give", async () => {
    expect(
      await clashes([
        "l1: $ a → b , a ⊢ a $ by ax []",
        "l2: $ a → b , a ⊢ b → b $ by imp_intro [l1]",
      ]),
    ).toEqual([{ clash: "conclusion", rule: "imp_intro" }]);
  });
});
