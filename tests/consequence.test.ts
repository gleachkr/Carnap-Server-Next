import { describe, expect, test } from "bun:test";
import { stripSyntaxAnnotations } from "@aufbau/syntax";
import {
  proofFormulaReader,
  proofTheoryText,
} from "../src/worker/exercise-kit/proof/formulas";
import { fillTextSlots } from "../src/worker/exercise-kit/proof/search-slots";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
import { engine } from "./helpers/engine";
import { bunSearch } from "./helpers/lsp-search";

/**
 * Truth-functional consequence, over Goldfarb's rules for it
 * (`lemmon/truth-functional.mm0`): what the engine's search finds a closed
 * tree for is what truth tables say follows, what it finds the compiler
 * certifies, and what does not follow it refutes outright rather than giving
 * up. (TF in whole proofs is `lemmon-systems.test.ts`'s.)
 */

const SOURCE = THEORY_SOURCES["goldfarb.mm0"] ?? "";
const ENGINE_TEXT = stripSyntaxAnnotations(SOURCE);

const reader = proofFormulaReader(
  proofTheoryText({ mm0: "", source: SOURCE }).source,
  "sentence",
  "none",
);

/** A sentence as the engine reads it, and the variables it uses. */
function read(text: string): {
  readonly text: string;
  readonly variables: readonly { name: string; sort: string }[];
} {
  const reading = reader(text);
  if (!reading.ok) {
    throw new Error(`${text} does not read`);
  }
  return { text: reading.text, variables: reading.variables ?? [] };
}

/** What TF on `premises` to `conclusion` comes to: the filled proof, or
 *  why there is none. */
async function tf(
  premises: readonly string[],
  conclusion: string,
): Promise<
  | { readonly kind: "proof"; readonly mm0: string; readonly text: string }
  | { readonly kind: "refuted" | "undecided" }
> {
  const readings = [...premises, conclusion].map(read);
  const context = [...new Set(readings.slice(0, -1).map((one) => one.text))];
  const statement = `${context.length === 0 ? "_" : context.join(" ; ")} ⊢ ${readings.at(-1)?.text}`;
  const binders = new Map(
    readings
      .flatMap((one) => one.variables)
      .map((one) => [one.name, one.sort]),
  );
  const mm0 = `${ENGINE_TEXT}\ntheorem t${[...binders]
    .map(([name, sort]) => ` {${name}: ${sort}}`)
    .join("")}: $ ${statement} $;`;
  const { empty, text } = await fillTextSlots(
    bunSearch,
    mm0,
    `t\n----\nl1: $ ${statement} $ by truth_functional [auto?]`,
  );
  const [slot] = empty;
  return slot === undefined
    ? { kind: "proof", mm0, text }
    : { kind: slot.exhausted ? "refuted" : "undecided" };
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
  test("is what truth tables say it is, and is certified", async () => {
    const next = numbers(1);
    const compiler = await engine();
    let valid = 0;

    for (let round = 0; round < 600; round += 1) {
      const premises = Array.from({ length: next(4) }, () =>
        sentence(next, 2),
      );
      const conclusion = sentence(next, 2);
      const expected = follows(premises, conclusion);
      const found = await tf(premises.map(write), write(conclusion));
      const name = `${premises.map(write).join(", ")} ⊢ ${write(conclusion)}`;

      // What does not follow is refuted: the search ran out of trees.
      expect(found.kind, name).toBe(expected ? "proof" : "refuted");
      if (found.kind === "proof") {
        expect(compiler.compile(found.mm0, found.text).ok, name).toBe(true);
      }
      valid += expected ? 1 : 0;
    }

    // Neither answer is the rare one.
    expect(valid).toBeGreaterThan(150);
    expect(valid).toBeLessThan(450);
  }, 120_000);

  test("takes a quantified sentence for a letter", async () => {
    expect((await tf(["(Ax)Fx", "(Ax)Fx > (Ex)Gx"], "(Ex)Gx")).kind).toBe(
      "proof",
    );
    expect((await tf(["(Ax)Fx"], "Fa")).kind).toBe("refuted");
    // So a difference of bound variable is a difference.
    expect((await tf(["(Ax)Fx"], "(Ay)Fy")).kind).toBe("refuted");
  });

  test("says when it is too complicated to decide", async () => {
    const letters = "BCDFGHIJKLMNOPQ".split("");
    const chain = letters.map((letter) => `(${letter}a <-> ${letter}b)`);
    const joined = chain.reduce((left, right) => `(${left} <-> ${right})`);
    expect(
      (await tf([], `${joined} > ${joined.replace("Ba", "Bc")}`)).kind,
    ).toBe("undecided");
  }, 60_000);
});
