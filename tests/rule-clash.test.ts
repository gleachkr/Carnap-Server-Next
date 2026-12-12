import { describe, expect, test } from "bun:test";

import { stripSyntaxAnnotations } from "@aufbau/syntax";
import {
  isRuleMisfit,
  readCompileResult,
} from "../src/client/proof-compiler";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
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

/**
 * A quantifier rule's instance is found by `@recover`, so a line the rule
 * does not give fails there rather than in matching, and under its own
 * codes. Both must read as the rule not fitting, or the line gets neither
 * the rule's shape nor a message in the student's terms.
 */
describe("a quantifier instance the rule does not give", () => {
  const calgary = stripSyntaxAnnotations(
    THEORY_SOURCES["forallx-calgary.mm0"] ?? "",
  );

  async function misfits(goal: string, line: string) {
    const { problems } = readCompileResult(
      (await engine()).compile(
        `${calgary}\n${goal}\n`,
        ["t", "----", line, ""].join("\n"),
      ),
    );
    return problems
      .filter(isRuleMisfit)
      .map(({ error, rule }) => ({ error, rule }));
  }

  test("no instance at all", async () => {
    expect(
      await misfits(
        "theorem t {x: var} {a: name}: $ emp ⊢ ∀ x P (x) $ > $ emp ; emp ⊢ Q (a) $;",
        "l1: $ emp ; emp ⊢ Q (a) $ by all_elim [#1]",
      ),
    ).toEqual([{ error: "RecoverHoleNotFound", rule: "all_elim" }]);
  });

  test("an instance that disagrees with itself", async () => {
    expect(
      await misfits(
        "theorem t {x: var} {a b: name}: $ emp ⊢ ∀ x R (x , x) $ > $ emp ; emp ⊢ R (a , b) $;",
        "l1: $ emp ; emp ⊢ R (a , b) $ by all_elim [#1]",
      ),
    ).toEqual([{ error: "RecoverConflict", rule: "all_elim" }]);
  });
});
