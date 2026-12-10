import { describe, expect, test } from "bun:test";
import { compileCarnapMarkdown } from "../src/worker/application/content/compiler";
import type {
  ExerciseManifestItem,
  NormalizedAnswer,
} from "../src/worker/domain/content";
import { withSystemText } from "../src/worker/exercise-kit/systems/join";
import { AUFBAU_PROOF_LEMMON_EXERCISE } from "../src/worker/exercises/aufbau-proof-lemmon";
import {
  AUFBAU_PROOF_LEMMON_ANSWER_KIND,
  AUFBAU_PROOF_LEMMON_SCHEMA_VERSION,
} from "../src/worker/exercises/aufbau-proof-lemmon/types";
import { passthroughTranslator } from "../src/worker/i18n/translator";
import { engine } from "./helpers/engine";
import { lemmonExercise } from "./helpers/lemmon";

/**
 * The `:::aufbau-proof-lemmon` directive end to end on the worker: what it
 * freezes, what it warns of, how it grades, and the review it draws. The
 * element's half is `tests/dom/lemmon-element.test.ts`.
 */

const type = AUFBAU_PROOF_LEMMON_EXERCISE;
const GOAL = "theorem left: $ P & Q ⊢ P $";
const BARE = `${GOAL}\n----`;
const PROOF = "1 P & Q :A\n\n1 (2) P 1 &E";

function directive(body: string, system = "lemmon"): string {
  return `:::aufbau-proof-lemmon{system="${system}" id="left" points="2"}\nDerive it.\n\n${body}\n:::`;
}

async function declarationFor(source: string): Promise<ExerciseManifestItem> {
  const compiled = await compileCarnapMarkdown(source);
  if (!compiled.ok) {
    throw new Error(compiled.diagnostics.map((d) => d.code).join(", "));
  }
  const item = compiled.artifact.manifest.find(({ id }) => id === "left");
  if (item === undefined) {
    throw new Error("no exercise");
  }
  return {
    ...item,
    publicData: withSystemText(item.publicData, compiled.artifact.systems),
  } as ExerciseManifestItem;
}

function answerOf(lemmonText: string) {
  return {
    data: { lemmonText, proofText: "" } as NormalizedAnswer["data"],
    kind: AUFBAU_PROOF_LEMMON_ANSWER_KIND,
    schemaVersion: AUFBAU_PROOF_LEMMON_SCHEMA_VERSION,
  };
}

describe("the directive", () => {
  test("freezes the goal, the starter and the theory's notations", async () => {
    const { publicData } = await declarationFor(
      directive(`${GOAL}\n----\n${PROOF}`),
    );
    expect(publicData).toMatchObject({
      assumptionRule: "assume",
      contextSymbol: ";",
      goalName: "left",
      premiseRule: "Pr",
      sequentSymbol: "⊢",
      starterBody: PROOF,
      weakeningRule: "weaken",
    });
  });

  test("freezes no rule of premises or weakening the theory does not name", async () => {
    const { publicData } = await declarationFor(
      directive(`${GOAL.replace("&", "∧")}\n----`, "forallx-calgary"),
    );
    expect(publicData).not.toHaveProperty("premiseRule");
    expect(publicData).not.toHaveProperty("weakeningRule");
  });

  test("warns of a starter line that will not read", async () => {
    const compiled = await compileCarnapMarkdown(
      directive(`${GOAL}\n----\n1 P & :A\n1 P :1 &&E`),
    );
    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.map(({ code }) => code)).toEqual([
      "invalid_formula",
      "unknown_rule",
    ]);
  });
});

describe("grading and review", () => {
  test("the certificate the compiler makes of the translation scores full marks", async () => {
    const declaration = await declarationFor(directive(BARE));
    const exercise = lemmonExercise("left", `${GOAL};`);
    const { proofText } = exercise.translate(PROOF);
    const { mmbBytes } = (await engine()).compile(exercise.mm0, proofText);

    const evaluation = await type.evaluate(answerOf(PROOF), declaration, {
      certificate: mmbBytes ?? new Uint8Array(),
      now: "1970-01-01T00:00:00.000Z",
    });
    expect(evaluation.status).toBe("correct");
    expect(evaluation.awardedScore).toBe(2);
  });

  test("an answer without its text is refused, and the certificate is not kept", async () => {
    const declaration = await declarationFor(directive(BARE));
    const normalized = (data: NormalizedAnswer["data"]) =>
      type.normalizeAnswer({ ...answerOf(PROOF), data }, declaration);

    expect(normalized({ mmb: "AQID", proofText: "" }).ok).toBe(false);
    const kept = normalized({
      lemmonText: PROOF,
      mmb: "AQID",
      proofText: "",
    });
    expect(kept.ok && kept.answer.data).toEqual({
      lemmonText: PROOF,
      proofText: "",
    });
  });

  test("a review sets the proof out in columns", async () => {
    const declaration = await declarationFor(directive(BARE));
    const { elementHtml } = type.reviewAnswer(answerOf(PROOF), declaration, {
      audience: "instructor",
      i18n: passthroughTranslator,
    });
    const cells = [
      ...(elementHtml ?? "").matchAll(/<td class="(\w+)">(.*?)<\/td>/g),
    ].map((match) => match[2]);
    expect(cells).toEqual([
      ...["1", "(1)", "P &amp; Q", "A"],
      ...["1", "(2)", "P", "1 &amp;E"],
    ]);
    // Nothing in it runs.
    expect(elementHtml).not.toContain("<script");
  });

  test("a review shows text that is no proof as it was written", async () => {
    const declaration = await declarationFor(directive(BARE));
    const { elementHtml } = type.reviewAnswer(
      answerOf("what is <this>?"),
      declaration,
      { audience: "instructor", i18n: passthroughTranslator },
    );
    expect(elementHtml).toContain(
      '<td class="formula">what is &lt;this&gt;?</td>',
    );
  });
});
