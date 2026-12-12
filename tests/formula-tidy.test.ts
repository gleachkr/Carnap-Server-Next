import { describe, expect, test } from "bun:test";
import {
  proofFormulaTidier,
  proofText,
} from "../src/worker/exercise-kit/proof/formulas";
import { formulaReplacement } from "../src/worker/exercise-kit/proof/indented-lines";
import { fitchFormulaSpan } from "../src/worker/exercises/aufbau-proof-fitch/translate";
import { readLemmonLine } from "../src/worker/exercises/aufbau-proof-lemmon/lines";
import { montagueFormulaSpan } from "../src/worker/exercises/aufbau-proof-montague/translate";
import { languageFromSource } from "../src/worker/logic/specs/read";
import { tidyFormula } from "../src/worker/logic/specs/tidy";
import { THEORY_SOURCES } from "../src/worker/logic/theories";

/**
 * Shift-Alt-F's rewriting (gh #1): a formula read in its language and written
 * back as display text, and where on a line the two line editors find the
 * formula to rewrite.
 */

const CALGARY = THEORY_SOURCES["forallx-calgary.mm0"] ?? "";
const GOAL = "theorem g (a b: wff): $ a ⊢ b $;";

describe("tidyFormula", () => {
  const language = languageFromSource(CALGARY);
  if (language === null) {
    throw new Error("Calgary does not read");
  }
  const tidy = (text: string) => tidyFormula(language, text);

  test("writes each ASCII spelling with the book's glyph", () => {
    expect(tidy("(P -> Q) & ~R")).toBe("(P → Q) ∧ ¬R");
    expect(tidy("P <-> (Q \\/ R)")).toBe("P ↔ (Q ∨ R)");
    expect(tidy("A x F(x)")).toBe("∀xF(x)");
  });

  test("brackets each binary compound as it was read", () => {
    expect(tidy("P /\\ Q /\\ R")).toBe("(P ∧ Q) ∧ R");
  });

  test("drops the space round the formula", () => {
    expect(tidy("  ~~P  ")).toBe("¬¬P");
  });

  test("leaves blank text and text that does not read alone", () => {
    expect(tidy("   ")).toBeNull();
    expect(tidy("P &")).toBeNull();
    // The language's own refusals hold: Calgary will not mix an unbracketed
    // biconditional with a disjunction.
    expect(tidy("P <-> Q \\/ R")).toBeNull();
  });

  test("is a fixed point on what it writes", () => {
    const once = tidy("(P -> Q) & ~R");
    expect(once === null ? null : tidy(once)).toBe(once);
  });
});

describe("proofFormulaTidier", () => {
  const source = `${CALGARY}\n${GOAL}`;

  test("reads a line in the goal's binder scope", () => {
    const tidy = proofFormulaTidier(proofText(source), "sentence", "g");
    expect(tidy?.("a -> b")).toBe("a → b");
  });

  test("sets a sequent out as the proof views do, its context listed", () => {
    const tidy = proofFormulaTidier(proofText(source), "sequent", "g");
    expect(tidy?.("P; P -> Q :|-: Q")).toBe("P; P → Q ⊢ Q");
  });

  test("is absent where the theory names no sort to read at", () => {
    const lk = THEORY_SOURCES["gentzen-lk.mm0"] ?? "";
    expect(proofFormulaTidier(proofText(lk), "sentence", "g")).toBeNull();
    expect(proofFormulaTidier(null, "sentence", "g")).toBeNull();
  });
});

describe("a line's formula", () => {
  const slice = (
    line: string,
    span: { from: number; to: number } | null,
  ): string | null => (span === null ? null : line.slice(span.from, span.to));

  test("in Fitch: after the indentation, up to the last colon", () => {
    const line = "   P -> Q   :->I 2-3";
    expect(slice(line, fitchFormulaSpan(line))).toBe("P -> Q");
    expect(slice("P & Q", fitchFormulaSpan("P & Q"))).toBe("P & Q");
    expect(fitchFormulaSpan("   :AS")).toBeNull();
    expect(fitchFormulaSpan("")).toBeNull();
  });

  test("in Montague: after Show, before a rule; before an ordinary line's colon", () => {
    const show = "  Show: P -> Q :CD";
    expect(slice(show, montagueFormulaSpan(show))).toBe("P -> Q");
    const bare = "Show P -> Q";
    expect(slice(bare, montagueFormulaSpan(bare))).toBe("P -> Q");
    const line = "    P & Q  :ADJ 1 2";
    expect(slice(line, montagueFormulaSpan(line))).toBe("P & Q");
    expect(montagueFormulaSpan("  :CD 3")).toBeNull();
  });

  test("in Lemmon: after the dependencies and number, before the justification", () => {
    const span = (line: string) =>
      readLemmonLine(line, (rule) => (rule === "MTT" ? rule : null)).formula;
    for (const line of ["1,2 (3) -P :1,2 MTT", "1,2 -P 1,2 MTT", "-P"]) {
      expect(slice(line, span(line))).toBe("-P");
    }
    expect(span("1 (1) :A")).toBeNull();
  });
});

describe("formulaReplacement", () => {
  /** `line` with its formula rewritten to `formula`, as the editor applies it. */
  const rewrite = (line: string, formula: string): string => {
    const span = fitchFormulaSpan(line);
    if (span === null) {
      throw new Error("no formula");
    }
    const edit = formulaReplacement(line, span, formula);
    return line.slice(0, edit.from) + edit.insert + line.slice(edit.to);
  };

  test("keeps an aligned justification in its column when the formula shortens", () => {
    const before = ["P -> Q   :AS", "~~P      :AS", "  P -> R :->E 1 2"];
    const after = [
      rewrite(before[0] ?? "", "P → Q"),
      rewrite(before[1] ?? "", "¬¬P"),
      rewrite(before[2] ?? "", "P → R"),
    ];

    expect(after).toEqual([
      "P → Q    :AS",
      "¬¬P      :AS",
      "  P → R  :->E 1 2",
    ]);
    expect(new Set(after.map((line) => line.indexOf(":")))).toEqual(
      new Set([9]),
    );
  });

  test("keeps one space where the formula grows past the column", () => {
    expect(rewrite("P/\\Q :AS", "P ∧ Q")).toBe("P ∧ Q :AS");
  });

  test("keeps a gap of none as none, and pads only to hold the column", () => {
    expect(rewrite("P->Q:AS", "P → Q")).toBe("P → Q:AS");
    expect(rewrite("~~P:AS", "¬¬P")).toBe("¬¬P:AS");
  });

  test("replaces a formula with nothing after it outright", () => {
    expect(rewrite("  P -> Q", "P → Q")).toBe("  P → Q");
  });
});
