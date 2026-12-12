import { describe, expect, test } from "bun:test";
import { compileCarnapMarkdown } from "../src/worker/application/content/compiler";
import type {
  ExerciseManifestItem,
  NormalizedAnswer,
} from "../src/worker/domain/content";
import {
  goalContextText,
  proofFormulaReader,
  proofRuleReader,
  proofText,
  proofTheoryText,
} from "../src/worker/exercise-kit/proof/formulas";
import { withSystemText } from "../src/worker/exercise-kit/systems/join";
import { AUFBAU_PROOF_MONTAGUE_EXERCISE } from "../src/worker/exercises/aufbau-proof-montague";
import {
  montagueBoxRules,
  unknownMontagueRoles,
} from "../src/worker/exercises/aufbau-proof-montague/box-rules";
import { montagueToAuf } from "../src/worker/exercises/aufbau-proof-montague/translate";
import {
  AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
  AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
  type AufbauProofMontaguePublicData,
  isAufbauProofMontaguePublicData,
} from "../src/worker/exercises/aufbau-proof-montague/types";
import { passthroughTranslator } from "../src/worker/i18n/translator";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
import { engine } from "./helpers/engine";

/**
 * The `:::aufbau-proof-montague` directive end to end on the worker: what it
 * freezes, what it warns of, and that grading is the certificate — one the
 * real compiler made from the translated text scores, and a proof the engine
 * refuses produces none to score. The element's half is
 * `tests/dom/montague-element.test.ts`; the translation's,
 * `montague-translate.test.ts` and `montague-verify.test.ts`.
 */

const type = AUFBAU_PROOF_MONTAGUE_EXERCISE;

const PROOF = [
  "Show: P->R",
  "    P      :AS",
  "    P->Q   :PR",
  "    Q->R   :PR",
  "    Q      :MP 3,2",
  "    R      :MP 4,5",
  ":CD 6",
].join("\n");

function directive(body: string, attributes = ""): string {
  return `:::aufbau-proof-montague{system="carnap-book-prop" id="hs" points="2"${attributes}}\nDerive P → R.\n\n${body}\n:::`;
}

const GOAL = "theorem hs: $ P->Q, Q->R ⊢ P->R $";

async function declarationFor(source: string): Promise<{
  readonly item: ExerciseManifestItem;
  readonly publicData: AufbauProofMontaguePublicData;
}> {
  const compiled = await compileCarnapMarkdown(source);
  if (!compiled.ok) {
    throw new Error(
      `compile failed: ${compiled.diagnostics.map((d) => d.code).join(", ")}`,
    );
  }
  const item = compiled.artifact.manifest.find((entry) => entry.id === "hs");
  if (item === undefined) {
    throw new Error("no hs exercise");
  }
  // The manifest carries the system by name; the join fills in its text, as
  // reading a stored artifact does.
  const joined = {
    ...item,
    publicData: withSystemText(item.publicData, compiled.artifact.systems),
  } as ExerciseManifestItem;
  if (!isAufbauProofMontaguePublicData(joined.publicData)) {
    throw new Error("not Montague public data");
  }
  return { item: joined, publicData: joined.publicData };
}

/** What the editor would hand the grader for `text`: the translation, and
 *  the certificate the real compiler made of it, if it made one. */
async function submission(
  publicData: AufbauProofMontaguePublicData,
  text: string,
): Promise<{
  readonly answer: NormalizedAnswer;
  readonly certificate: Uint8Array | null;
}> {
  const theory = proofTheoryText(publicData);
  const translated = montagueToAuf(
    text,
    publicData.goalName,
    {
      assumptionRule: publicData.assumptionRule,
      contextSymbol: publicData.contextSymbol,
      premiseRule: publicData.premiseRule ?? null,
      sequentSymbol: publicData.sequentSymbol,
    },
    {
      boxRules: montagueBoxRules(theory.source),
      premises: goalContextText(theory.source, publicData.goalName),
      readFormula: proofFormulaReader(
        theory.source,
        "sentence",
        publicData.goalName,
      ),
      readRule: proofRuleReader(theory.source),
    },
  );
  const result = (await engine()).compile(theory.mm0, translated.proofText);

  return {
    answer: {
      data: {
        montagueText: text,
        proofText: translated.proofText,
      } as unknown as NormalizedAnswer["data"],
      kind: AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
      schemaVersion: AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
    },
    certificate: result.ok === true ? (result.mmbBytes ?? null) : null,
  };
}

describe("aufbau-proof-montague box rules", () => {
  test("a theory opts into case boxes with a role on the sort its turnstile yields", () => {
    expect(
      montagueBoxRules(proofText(THEORY_SOURCES["hardegree-sl.mm0"]))
        ?.caseBoxes,
    ).toBe(true);
    for (const system of ["carnap-book-prop", "bonevac-sl"]) {
      expect(
        montagueBoxRules(proofText(THEORY_SOURCES[`${system}.mm0`]))
          ?.caseBoxes,
      ).toBe(false);
    }
  });

  test("a theory naming one closing style takes only that one; both or neither, both", () => {
    const styles = (system: string) => {
      const rules = montagueBoxRules(
        proofText(THEORY_SOURCES[`${system}.mm0`]),
      );
      return [rules?.closingLines, rules?.ruleOnShow];
    };
    for (const system of [
      "carnap-book-prop",
      "kalish-montague-sc",
      "carnap-book-fol",
    ]) {
      expect(styles(system)).toEqual([true, false]);
    }
    expect(styles("hardegree-sl")).toEqual([false, true]);
    expect(styles("bonevac-sl")).toEqual([true, true]);

    const both = THEORY_SOURCES["bonevac-sl.mm0"]?.replace(
      "provable sort judgement;",
      "--| @syntax role montague.closing-lines\n--| @syntax role montague.rule-on-show\nprovable sort judgement;",
    );
    const rules = montagueBoxRules(proofText(both));
    expect([rules?.closingLines, rules?.ruleOnShow]).toEqual([true, true]);
  });

  test("each built-in declares the rules that close its boxes, and only Hardegree lets any rule close one", () => {
    const of = (system: string) =>
      montagueBoxRules(proofText(THEORY_SOURCES[`${system}.mm0`]));
    // By axiom: `cd` is the one CD names, `id_1` the one ID names.
    expect([...(of("carnap-book-prop")?.closers ?? [])].sort()).toEqual([
      "DD",
      "cd",
      "id_1",
    ]);
    expect(of("kalish-montague-sc")?.closers.has("id_nc_1")).toBe(true);
    expect(of("carnap-book-fol")?.closers).toEqual(
      new Set(["cd", "DD", "ed", "UD", "id_1"]),
    );
    expect(of("bonevac-sl")?.closers).toEqual(
      new Set(["CP", "DP", "ip_neg"]),
    );
    expect(of("hardegree-sl")?.closers.has("REP")).toBe(false);
    for (const system of [
      "carnap-book-prop",
      "kalish-montague-sc",
      "carnap-book-fol",
      "bonevac-sl",
    ]) {
      expect(of(system)?.anyRuleCloses).toBe(false);
    }
    expect(of("hardegree-sl")?.anyRuleCloses).toBe(true);
  });

  test("only Bonevac keeps premise lines at the top of a proof", () => {
    for (const system of [
      "carnap-book-prop",
      "kalish-montague-sc",
      "carnap-book-fol",
      "hardegree-sl",
    ]) {
      expect(
        montagueBoxRules(proofText(THEORY_SOURCES[`${system}.mm0`]))
          ?.premisesAtTop,
      ).toBe(false);
    }
    expect(
      montagueBoxRules(proofText(THEORY_SOURCES["bonevac-sl.mm0"]))
        ?.premisesAtTop,
    ).toBe(true);
  });
});

describe("aufbau-proof-montague role lint", () => {
  test("no built-in theory carries a montague role the format does not read", () => {
    for (const [file, source] of Object.entries(THEORY_SOURCES)) {
      expect({
        file,
        unknown: unknownMontagueRoles(proofText(source)),
      }).toEqual({
        file,
        unknown: [],
      });
    }
  });

  test("a misspelt role, or one on the wrong kind of declaration, is named", () => {
    const source = `${THEORY_SOURCES["hardegree-sl.mm0"]}
--| @syntax role montague.case-box
sort extra;
--| @syntax role montague.closes-box
sort other;
`;
    expect(unknownMontagueRoles(proofText(source))).toEqual([
      { name: "extra", role: "montague.case-box" },
      { name: "other", role: "montague.closes-box" },
    ]);
  });

  test("the directive warns of one", async () => {
    const theory = `:::aufbau-mm0{name="ours" src="/theories/hardegree-sl.mm0"}
--| @syntax role montague.case-box
sort extra;
:::`;
    const compiled = await compileCarnapMarkdown(
      `${theory}\n\n:::aufbau-proof-montague{system="ours" id="hs"}\nProve it.\n\ntheorem hs: $ P ⊢ P $\n----\nShow P\n:::`,
    );
    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.map((one) => one.code)).toContain(
      "unknown_montague_role",
    );
  });
});

describe("aufbau-proof-montague authoring", () => {
  test("freezes the goal, the starter, and the notations the theory names by role", async () => {
    const { publicData } = await declarationFor(
      directive(`${GOAL}\n----\nShow: P->R`),
    );

    expect(publicData).toMatchObject({
      assumptionRule: "AS",
      contextSymbol: ",",
      goalDecl: "theorem hs: $ P->Q, Q->R ⊢ P->R $;",
      goalName: "hs",
      premiseRule: "PR",
      sequentSymbol: "⊢",
      starterBody: "Show: P->R",
      system: "carnap-book-prop",
    });
    expect(publicData.goalEngineDecl).toBe(
      "theorem hs: $ (((P → Q) , (Q → R)) ⊢ (P → R)) $;",
    );
  });

  test("a theory with no premise role freezes none, and still compiles", async () => {
    const compiled = await compileCarnapMarkdown(
      `:::aufbau-proof-montague{system="forallx-calgary" id="hs"}\nProve it.\n\ntheorem hs: $ P ⊢ P $\n----\nShow: P\n:::`,
    );
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) {
      return;
    }
    const publicData = compiled.artifact.manifest[0]?.publicData as unknown as
      | AufbauProofMontaguePublicData
      | undefined;
    expect(publicData?.premiseRule).toBeUndefined();
  });

  test("a starter line the language refuses, or citing no rule the theory has, is a warning", async () => {
    const compiled = await compileCarnapMarkdown(
      directive(`${GOAL}\n----\nShow: P->\n    P :XX`),
    );

    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.map((one) => one.code).sort()).toEqual([
      "invalid_formula",
      "unknown_rule",
    ]);
  });

  test("a playground needs no goal", async () => {
    const compiled = await compileCarnapMarkdown(
      `:::aufbau-proof-montague{system="carnap-book-prop" id="pg" playground points="1"}\nProve anything.\n:::`,
    );
    expect(compiled.ok).toBe(true);
  });
});

describe("aufbau-proof-montague assessment", () => {
  test("the certificate the compiler made of the translation scores full marks", async () => {
    const { item, publicData } = await declarationFor(
      directive(`${GOAL}\n----\nShow: P->R`),
    );
    const { answer, certificate } = await submission(publicData, PROOF);

    expect(certificate).not.toBeNull();
    const evaluation = await type.evaluate(answer, item, {
      certificate: certificate ?? new Uint8Array(),
      now: "1970-01-01T00:00:00.000Z",
    });
    expect(evaluation.status).toBe("correct");
    expect(evaluation.awardedScore).toBe(2);
  });

  test("a proof the engine refuses yields no certificate to grade", async () => {
    const { publicData } = await declarationFor(
      directive(`${GOAL}\n----\nShow: P->R`),
    );
    // R does not follow from Q→R and P by modus ponens.
    const { certificate } = await submission(
      publicData,
      PROOF.replace("R      :MP 4,5", "R      :MP 4,2"),
    );

    expect(certificate).toBeNull();
  });

  test("an answer without its text is refused; the stored answer keeps both texts and not the certificate", async () => {
    const { item, publicData } = await declarationFor(
      directive(`${GOAL}\n----\nShow: P->R`),
    );
    const envelope = (data: unknown) => ({
      data: data as NormalizedAnswer["data"],
      kind: AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
      schemaVersion: AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
    });

    expect(
      type.normalizeAnswer(envelope({ mmb: "AQID", proofText: "" }), item).ok,
    ).toBe(false);

    const { answer } = await submission(publicData, PROOF);
    const normalized = type.normalizeAnswer(
      envelope({
        ...(answer.data as Record<string, unknown>),
        mmb: "AQID",
      }),
      item,
    );
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(
        Object.keys(normalized.answer.data as Record<string, unknown>).sort(),
      ).toEqual(["montagueText", "proofText"]);
    }
  });

  test("the review draws the submitted text under the goal, and nothing else", async () => {
    const { item, publicData } = await declarationFor(
      directive(`${GOAL}\n----\nShow: P->R`),
    );
    const { answer } = await submission(publicData, PROOF);
    const review = type.reviewAnswer(answer, item, {
      audience: "student",
      i18n: passthroughTranslator,
    });

    expect(review.summary).toBe("Montague proof");
    expect(review.elementHtml).toContain("<carnap-aufbau-proof-montague");
    expect(review.elementHtml).toContain("Show: P-&gt;R");
    expect(review.elementHtml).not.toContain("mmb");
    expect(review.elementHtml).not.toContain("data-complete");
  });

  test("the review is told the work is complete only when an automatic check accepted it", async () => {
    const { item, publicData } = await declarationFor(
      directive(`${GOAL}\n----\nShow: P->R`),
    );
    const { answer } = await submission(publicData, PROOF);
    const review = (accepted: boolean | undefined) =>
      type.reviewAnswer(answer, item, {
        ...(accepted === undefined ? {} : { accepted }),
        audience: "student",
        i18n: passthroughTranslator,
      }).elementHtml ?? "";

    expect(review(true)).toContain("data-review data-complete>");
    expect(review(false)).not.toContain("data-complete");
    expect(review(undefined)).not.toContain("data-complete");
  });

  test("the review says whether the theory has case boxes, the one fact its drawing needs", async () => {
    const { item } = await declarationFor(
      `:::aufbau-proof-montague{system="hardegree-sl" id="hs"}\nDerive R.\n\ntheorem hs: $ P ∨ Q , P → R , Q → R ⊢ R $\n----\nShow R :SC2 1\n:::`,
    );
    const answer: NormalizedAnswer = {
      data: {
        montagueText: "Show R :SC2 1",
        proofText: "",
      } as unknown as NormalizedAnswer["data"],
      kind: AUFBAU_PROOF_MONTAGUE_ANSWER_KIND,
      schemaVersion: AUFBAU_PROOF_MONTAGUE_SCHEMA_VERSION,
    };
    const review = type.reviewAnswer(answer, item, {
      audience: "student",
      i18n: passthroughTranslator,
    });
    expect(review.elementHtml).toContain("data-review data-case-boxes>");

    const { item: book, publicData } = await declarationFor(
      directive(`${GOAL}\n----\nShow: P->R`),
    );
    const { answer: bookAnswer } = await submission(publicData, PROOF);
    expect(
      type.reviewAnswer(bookAnswer, book, {
        audience: "student",
        i18n: passthroughTranslator,
      }).elementHtml,
    ).not.toContain("data-case-boxes");
  });
});
