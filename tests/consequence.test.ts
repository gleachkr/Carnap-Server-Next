import { describe, expect, test } from "bun:test";
import { stripSyntaxAnnotations } from "@aufbau/syntax";
import { consequenceProver } from "../src/worker/exercise-kit/proof/consequence";
import {
  proofFormulaReader,
  proofText,
  proofTheoryText,
} from "../src/worker/exercise-kit/proof/formulas";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
import { engine } from "./helpers/engine";

/**
 * Truth-functional consequence, over Goldfarb's rules for it: what
 * `consequence.ts` says follows is what truth tables say does, and what it
 * derives the engine checks (the derivations in whole proofs are
 * `lemmon-systems.test.ts`'s).
 */

const SOURCE = THEORY_SOURCES["goldfarb.mm0"] ?? "";

const prover = consequenceProver(proofText(SOURCE), "none");
const reader = proofFormulaReader(
  proofTheoryText({ mm0: "", source: SOURCE }).source,
  "sentence",
  "none",
);

/** A sentence as the engine reads it. */
function read(text: string): string {
  const reading = reader(text);
  if (!reading.ok) {
    throw new Error(`${text} does not read`);
  }
  return reading.text;
}

/** What the prover says of premises, each of its own line. */
function derive(premises: readonly string[], conclusion: string) {
  return prover?.derive(
    premises.map((premise) => ({
      context: [read(premise)],
      formula: read(premise),
    })),
    read(conclusion),
  );
}

type Sentence =
  | { readonly letter: string }
  | { readonly op: string; readonly parts: readonly Sentence[] };

const LETTERS = ["P", "Q", "R"];

/** The same numbers every run. */
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}

function sentence(next: (below: number) => number, depth: number): Sentence {
  if (depth === 0 || next(5) === 0) {
    return { letter: LETTERS[next(LETTERS.length)] ?? "P" };
  }
  const op = ["-", "∧", "∨", "→", "↔"][next(5)] ?? "-";
  return {
    op,
    parts: Array.from({ length: op === "-" ? 1 : 2 }, () =>
      sentence(next, depth - 1),
    ),
  };
}

function write(of: Sentence): string {
  return "letter" in of
    ? of.letter
    : of.op === "-"
      ? `-${write(of.parts[0] as Sentence)}`
      : `(${of.parts.map(write).join(` ${of.op} `)})`;
}

function holds(of: Sentence, row: ReadonlyMap<string, boolean>): boolean {
  if ("letter" in of) {
    return row.get(of.letter) ?? false;
  }
  const [left, right] = of.parts.map((part) => holds(part, row));
  switch (of.op) {
    case "-":
      return !left;
    case "∧":
      return left === true && right === true;
    case "∨":
      return left === true || right === true;
    case "→":
      return left !== true || right === true;
    default:
      return left === right;
  }
}

function follows(premises: readonly Sentence[], from: Sentence): boolean {
  return Array.from({ length: 2 ** LETTERS.length }, (_, index) => {
    return new Map(
      LETTERS.map((letter, at) => [letter, ((index >> at) & 1) === 1]),
    );
  }).every(
    (row) => !premises.every((each) => holds(each, row)) || holds(from, row),
  );
}

describe("truth-functional consequence", () => {
  test("is what truth tables say it is", () => {
    const next = numbers(1);
    let valid = 0;

    for (let round = 0; round < 600; round += 1) {
      const premises = Array.from({ length: next(4) }, () =>
        sentence(next, 2),
      );
      const conclusion = sentence(next, 2);
      const expected = follows(premises, conclusion);
      const derived = derive(premises.map(write), write(conclusion));

      expect(
        Array.isArray(derived),
        `${premises.map(write).join(", ")} ⊢ ${write(conclusion)}`,
      ).toBe(expected);
      valid += expected ? 1 : 0;
    }

    // Neither answer is the rare one.
    expect(valid).toBeGreaterThan(150);
    expect(valid).toBeLessThan(450);
  });

  test("is checked by the engine, step by step", async () => {
    const next = numbers(2);
    const compiler = await engine();
    let checked = 0;

    while (checked < 40) {
      const premises = Array.from({ length: next(4) }, () =>
        sentence(next, 2),
      );
      const conclusion = sentence(next, 2);
      const texts = premises.map((each) => read(write(each)));
      const steps = derive(premises.map(write), write(conclusion));

      if (steps === undefined || typeof steps === "string") {
        continue;
      }
      const context = (of: readonly string[]) =>
        of.length === 0 ? "_" : of.join(" ; ");
      const statement = `${context([...new Set(texts)])} ⊢ ${read(write(conclusion))}`;
      const proof = [
        ...texts.map(
          (text, at) => `c${at}: $ ${text} ⊢ ${text} $ by assume []`,
        ),
        ...steps.map(
          (step, at) =>
            `s${at}: $ ${context(step.context)} ⊢ ${step.formula} $ by ${step.rule} [${step.premises
              .map(
                ({ at: from, of }) => `${of === "cited" ? "c" : "s"}${from}`,
              )
              .join(", ")}]`,
        ),
      ].join("\n");
      const result = compiler.compile(
        `${stripSyntaxAnnotations(SOURCE)}\ntheorem t: $ ${statement} $;`,
        `t\n----\n${proof}`,
      );

      expect(result.ok, `${statement}\n${proof}`).toBe(true);
      checked += 1;
    }
  });

  test("takes a quantified sentence for a letter", () => {
    expect(
      Array.isArray(derive(["(Ax)Fx", "(Ax)Fx > (Ex)Gx"], "(Ex)Gx")),
    ).toBe(true);
    expect(derive(["(Ax)Fx"], "Fa")).toBe("open");
    // So a difference of bound variable is a difference.
    expect(derive(["(Ax)Fx"], "(Ay)Fy")).toBe("open");
  });

  test("says when there are too many steps to take", () => {
    const letters = "BCDFGHIJKLMNOPQ".split("");
    const chain = letters.map((letter) => `(${letter}a <-> ${letter}b)`);
    const joined = chain.reduce((left, right) => `(${left} <-> ${right})`);
    expect(derive([], `${joined} > ${joined.replace("Ba", "Bc")}`)).toBe(
      "long",
    );
  });

  test("is nothing where the theory has no rules for it", () => {
    expect(
      consequenceProver(proofText(THEORY_SOURCES["lemmon.mm0"]), "g"),
    ).toBeNull();
    expect(consequenceProver(null, "g")).toBeNull();
  });
});
