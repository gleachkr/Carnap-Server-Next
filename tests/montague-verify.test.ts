import { describe, expect, test } from "bun:test";
import { verifyMmb } from "../src/worker/exercise-kit/proof/verifier";
import { montagueToAuf } from "../src/worker/exercises/aufbau-proof-montague/translate";
import { engine } from "./helpers/engine";
import { montagueExercise } from "./helpers/montague";
import {
  MONTAGUE_BONEVAC_CASES,
  MONTAGUE_BOOK_CASES,
  MONTAGUE_CLASSICAL_CASES,
  MONTAGUE_FOL_CASES,
  MONTAGUE_HARDEGREE_CASES,
  MONTAGUE_PROBLEM_CASES,
  type MontagueCase,
} from "./helpers/montague-corpus";

/**
 * The Carnap book's derivations, translated and compiled by the real engine
 * against `carnap-book-prop`: what passes in the book passes here, and the
 * book's own mistakes fail; and every certificate that compiles is checked
 * again by the verifier, the trust boundary grading uses. The engine is the
 * judge of every rule — the translator knows none — so a case here exercises
 * the theory as much as the format.
 */
async function check(testCase: MontagueCase): Promise<void> {
  const { mm0, notations, readers } = montagueExercise(
    "t",
    testCase.goal,
    testCase.system,
  );
  const translated = montagueToAuf(testCase.proof, "t", notations, readers);

  if (testCase.expect.kind === "formula") {
    expect(translated.formulaProblems.length, testCase.name).toBeGreaterThan(
      0,
    );
    return;
  }

  expect(translated.formulaProblems, testCase.name).toEqual([]);
  expect(translated.ruleProblems, testCase.name).toEqual([]);

  if (testCase.expect.kind === "diagnostic") {
    expect(
      translated.diagnostics.map((one) => one.code),
      testCase.name,
    ).toContain(testCase.expect.code);
    return;
  }

  expect(translated.diagnostics, testCase.name).toEqual([]);

  const result = (await engine()).compile(mm0, translated.proofText);

  expect(
    { name: testCase.name, ok: result.ok },
    `${translated.proofText}\n${JSON.stringify(result.diagnostics)}`,
  ).toEqual({ name: testCase.name, ok: testCase.expect.kind === "verifies" });

  if (result.ok && result.mmbBytes !== undefined) {
    expect(await verifyMmb(mm0, result.mmbBytes), testCase.name).toEqual({
      errored: false,
      ok: true,
    });
  }
}

describe("Montague proofs over the Carnap book's Prop", () => {
  describe("the book's worked derivations", () => {
    for (const testCase of MONTAGUE_BOOK_CASES) {
      test(testCase.name, () => check(testCase));
    }
  });

  describe("solutions to its problems", () => {
    for (const testCase of MONTAGUE_PROBLEM_CASES) {
      test(testCase.name, () => check(testCase));
    }
  });
});

describe("Kalish and Montague's SC, the same rules with ID classical", () => {
  for (const testCase of MONTAGUE_CLASSICAL_CASES) {
    test(testCase.name, () => check(testCase));
  }
});

describe("the Carnap book's FirstOrder", () => {
  for (const testCase of MONTAGUE_FOL_CASES) {
    test(testCase.name, () => check(testCase));
  }
});

describe("Hardegree's SL, the rule on the Show line", () => {
  for (const testCase of MONTAGUE_HARDEGREE_CASES) {
    test(testCase.name, () => check(testCase));
  }
});

describe("Bonevac's SL, the box closed by its first line", () => {
  for (const testCase of MONTAGUE_BONEVAC_CASES) {
    test(testCase.name, () => check(testCase));
  }
});
