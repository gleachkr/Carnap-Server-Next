import { describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { compileCarnapMarkdown } from "../src/worker/application/content/compiler";
import { createDefaultExerciseRegistry } from "../src/worker/application/content/registry";
import { renderCompiledContent } from "../src/worker/application/content/renderer";
import {
  numberPattern,
  parseAnswer,
  parseNumber,
} from "../src/worker/exercises/numerical/number";
import { NUMERICAL_ANSWER_KIND } from "../src/worker/exercises/numerical/types";
import { i18nFor } from "../src/worker/i18n";

async function compile(attributes: string) {
  return compileCarnapMarkdown(`::::numerical{#n points="2" ${attributes}}
How likely?
::::`);
}

/** The status an answer earns, or `null` when it is not a number at all. */
async function grade(
  attributes: string,
  text: string,
): Promise<string | null> {
  const compiled = await compile(attributes);

  if (!compiled.ok) {
    throw new Error(JSON.stringify(compiled.diagnostics));
  }

  const item = compiled.artifact.manifest[0];

  if (item === undefined) {
    throw new Error("no exercise");
  }

  const registry = createDefaultExerciseRegistry();
  const normalized = registry.normalizeAnswer(item, {
    data: { text },
    kind: NUMERICAL_ANSWER_KIND,
    schemaVersion: 1,
  });

  if (!normalized.ok) {
    expect(normalized.reason).toBe("schema-invalid");
    return null;
  }

  const result = await registry.evaluateAutomatic(item, normalized.answer, {
    now: "2026-01-01T00:00:00.000Z",
  });

  expect(result?.awardedScore).toBe(result?.status === "correct" ? 2 : 0);

  return result?.status ?? null;
}

const NUMBERS = [
  "3",
  "-3",
  "−3",
  "+3",
  " 007 ",
  ".5",
  "0.5",
  "1 / 3",
  "-2/4",
  "6/02",
];

const WITH_COMMAS = ["0,5", ",5", "-0,125", "12,5", "1,024"];

const NOT_NUMBERS = [
  "",
  " ",
  "half",
  "1/0",
  "1/00",
  "1/-2",
  "0.5/2",
  "0,5/2",
  "1.",
  ".",
  ",",
  "--3",
  "1e3",
  "1.2.3",
  "1 000",
  "1,024,000",
  "1,024.5",
  "50%",
];

describe("reading a number", () => {
  test("reads whole numbers, decimals and fractions, and nothing else", () => {
    const unread = (texts: string[], read: (text: string) => unknown) =>
      texts.filter((text) => read(text) === null);

    expect(unread(NUMBERS, parseNumber)).toEqual([]);
    expect(unread(WITH_COMMAS, parseNumber)).toEqual(WITH_COMMAS);
    expect(unread(NOT_NUMBERS, parseNumber)).toEqual(NOT_NUMBERS);
    expect(unread([...NUMBERS, ...WITH_COMMAS], parseAnswer)).toEqual([]);
    expect(unread(NOT_NUMBERS, parseAnswer)).toEqual(NOT_NUMBERS);
    expect(parseNumber("1".repeat(65))).toBeNull();
  });

  test("the answer field takes a decimal comma only in a language that has one", () => {
    const accepts = (locale: string) => {
      // As a browser compiles it.
      const pattern = new RegExp(`^(?:${numberPattern(locale)})$`, "v");

      return [...NUMBERS, ...WITH_COMMAS, ...NOT_NUMBERS].filter((text) =>
        pattern.test(text),
      );
    };

    expect(accepts("en")).toEqual(NUMBERS);
    expect(accepts("en-XA")).toEqual(NUMBERS);
    expect(accepts("de")).toEqual([...NUMBERS, ...WITH_COMMAS]);
  });
});

describe("numerical questions", () => {
  test("compares numbers, not text", async () => {
    for (const text of ["0.5", ".50", "0,5", "1/2", "2/4", " 1 / 2 "]) {
      expect(await grade('answer="1/2"', text), text).toBe("correct");
    }

    expect(await grade('answer="-3"', "−3.0")).toBe("correct");
    expect(await grade('answer="-3"', "3")).toBe("incorrect");
    expect(await grade('answer="1/3"', "0.333")).toBe("incorrect");
    expect(await grade('answer="1/2"', "half")).toBeNull();
  });

  test("a tolerance includes its limits, with no rounding error at them", async () => {
    const tenth = 'answer="0.3" tolerance="0.1"';

    expect(await grade(tenth, "0.4")).toBe("correct");
    expect(await grade(tenth, "0.2")).toBe("correct");
    expect(await grade(tenth, "0.41")).toBe("incorrect");
    expect(await grade(tenth, "-0.3")).toBe("incorrect");
    expect(await grade('answer="1/3" tolerance="0.01"', "0.33")).toBe(
      "correct",
    );
  });

  test("the author's numbers have to be numbers", async () => {
    const codes = async (attributes: string) =>
      (await compile(attributes)).diagnostics.map((entry) => entry.code);

    expect(await codes("")).toEqual(["missing_answer"]);
    expect(await codes('answer="a third"')).toEqual(["invalid_answer_key"]);
    expect(await codes('answer="1,024"')).toEqual(["invalid_answer_key"]);
    expect(await codes('answer="1" tolerance="-0.1"')).toEqual([
      "invalid_tolerance",
    ]);
    expect(await codes('answer="1" tolerance=""')).toEqual([
      "invalid_tolerance",
    ]);
  });

  test("the page asks for a number and does not give the answer away", async () => {
    const compiled = await compile('answer="31/47" tolerance="0.0123"');

    if (!compiled.ok) {
      throw new Error("compile failed");
    }

    const html = renderCompiledContent(compiled.artifact, i18nFor("de"));
    const field = new JSDOM(html).window.document.querySelector("input");

    expect(field?.pattern).toBe(numberPattern("de"));
    expect(field?.required).toBe(true);
    expect(field?.title).toBe(
      "Geben Sie eine Zahl ein, zum Beispiel 3, 0,5 oder 2/3.",
    );
    expect(html).not.toContain("31/47");
    expect(html).not.toContain("0.0123");
    expect(JSON.stringify(compiled.artifact.document)).not.toContain("31/47");
  });
});
