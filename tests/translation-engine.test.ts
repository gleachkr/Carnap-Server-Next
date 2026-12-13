/**
 * The regression battery for translation-equivalence checking, run against the
 * real engines: `auto?` proof search in `@aufbau/lsp`, certificate production
 * in `@aufbau/compiler`, and independent re-verification in
 * `@aufbau/verifier`. This is the net that makes the calculus in
 * `translation/logic/theories.ts` safe to change — a rule change that breaks a
 * known equivalence, or lets a known non-equivalence through, fails here.
 *
 * The LSP protocol loop mirrors Aufbau's own web editor: sync the sibling
 * `current.mm0` / `current.auf` pair (mm0 first), request
 * `textDocument/codeAction` at the `auto?` placeholder, apply the returned
 * edits, and compile the expanded proof. `lsp.process()` returns JSON
 * *strings*, not objects.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { LoadedCompiler } from "@aufbau/compiler";
import { loadCompiler } from "@aufbau/compiler";
import type { LspServer } from "@aufbau/lsp";
import { loadLspServer } from "@aufbau/lsp";
import type { SurfaceLanguage } from "@aufbau/syntax";
import type { LoadedVerifier } from "@aufbau/verifier";
import { loadVerifier } from "@aufbau/verifier";
import { compileCarnapMarkdown } from "../src/worker/application/content/compiler";
import type { ExerciseManifestItem } from "../src/worker/domain/content";
import type { Formula } from "../src/worker/exercise-kit/formula";
import {
  DEFAULT_LANGUAGE_ID,
  firstOrderLanguageFor,
  parseFormula,
} from "../src/worker/exercise-kit/formula";
import {
  applyEdits,
  type LspCodeAction,
  type LspDiagnostic,
  proofEdits,
  searchExhausted,
} from "../src/worker/exercise-kit/proof/lsp-edits";
import { TRANSLATION_EXERCISE } from "../src/worker/exercises/translation";
import { buildEquivalenceCheck } from "../src/worker/exercises/translation/logic/mm0";
import {
  TRANSLATION_ANSWER_KIND,
  TRANSLATION_SCHEMA_VERSION,
} from "../src/worker/exercises/translation/types";
import type { BinaryConnective } from "../src/worker/logic/specs/connectives";

function wasmBytes(packagePath: string): Uint8Array {
  return readFileSync(
    new URL(`../node_modules/${packagePath}`, import.meta.url),
  );
}

let compiler: LoadedCompiler;
let verifier: LoadedVerifier;
let lsp: LspServer;
let requestId = 0;
let documentVersion = 0;

const MM0_URI = "file:///translation-battery/current.mm0";
const AUF_URI = "file:///translation-battery/current.auf";

/** The diagnostics last published for the proof document: where the server
 * says how a search ended. */
let proofDiagnostics: readonly LspDiagnostic[] = [];

function lspProcess(message: object): unknown[] {
  const out = lsp
    .process({ jsonrpc: "2.0", ...message })
    .map((reply) =>
      typeof reply === "string" ? (JSON.parse(reply) as unknown) : reply,
    );
  for (const reply of out) {
    const params = (
      reply as {
        params?: { uri?: string; diagnostics?: readonly LspDiagnostic[] };
      }
    ).params;
    if (params?.uri === AUF_URI && params.diagnostics !== undefined) {
      proofDiagnostics = params.diagnostics;
    }
  }
  return out;
}

function lspRequest(method: string, params: unknown): unknown {
  requestId += 1;
  const out = lspProcess({ id: requestId, method, params });
  const response = out.find(
    (message) =>
      typeof message === "object" &&
      message !== null &&
      (message as { id?: number }).id === requestId,
  ) as { error?: unknown; result?: unknown } | undefined;
  if (response?.error !== undefined) {
    throw new Error(`${method}: ${JSON.stringify(response.error)}`);
  }
  return response?.result;
}

function syncDocument(uri: string, languageId: string, text: string): void {
  documentVersion += 1;
  const opened = documentVersion > 2;
  lspProcess(
    opened
      ? {
          method: "textDocument/didChange",
          params: {
            contentChanges: [{ text }],
            textDocument: { uri, version: documentVersion },
          },
        }
      : {
          method: "textDocument/didOpen",
          params: {
            textDocument: { languageId, text, uri, version: 1 },
          },
        },
  );
}

/** The forallx spec, resolved once — a language is tables, not data. */
function calgary(): SurfaceLanguage {
  const found = firstOrderLanguageFor({ dialect: DEFAULT_LANGUAGE_ID });

  if (found === null) {
    throw new Error(`no first-order language under ${DEFAULT_LANGUAGE_ID}`);
  }

  return found;
}

const CALGARY = calgary();

function parse(source: string): Formula {
  const result = parseFormula(source, CALGARY);
  if (!result.ok) {
    throw new Error(`parse failed for ${source}`);
  }
  return result.formula;
}

/** The client's half: search for a proof, expand the edit, compile, and hand
 * back the certificate — or null when the search comes up empty. */
function findCertificate(
  student: Formula,
  solution: Formula,
): Uint8Array | null {
  const sources = buildEquivalenceCheck(student, solution);

  syncDocument(MM0_URI, "mm0", sources.mm0);
  syncDocument(AUF_URI, "aufbau", sources.auf);
  const actions = lspRequest("textDocument/codeAction", {
    context: { diagnostics: [] },
    range: { end: sources.placeholder, start: sources.placeholder },
    textDocument: { uri: AUF_URI },
  }) as readonly LspCodeAction[] | null | undefined;

  const edits = proofEdits(actions ?? [], "auto?");
  if (edits.length === 0) {
    return null;
  }

  const expanded = applyEdits(sources.auf, edits);
  const compiled = compiler.compile(sources.mm0, expanded);
  expect(compiled.ok).toBe(true);
  const mmb = compiled.mmbBytes ?? new Uint8Array();
  expect(mmb.length).toBeGreaterThan(0);
  return mmb;
}

/** The full client-then-worker path: search, expand, compile, and verify the
 * certificate against an independently rebuilt mm0. */
function checkEquivalentFormulas(
  student: Formula,
  solution: Formula,
): boolean {
  const mmb = findCertificate(student, solution);

  if (mmb === null) {
    return false;
  }

  // The worker's half: rebuild the mm0 from a fresh emission (which must be
  // deterministic for the trust boundary to hold) and verify the certificate.
  const rebuilt = buildEquivalenceCheck(student, solution);
  const verdict = verifier.verifyPair(rebuilt.mm0, mmb);
  expect(verdict.ok).toBe(true);
  return true;
}

function checkEquivalent(
  studentSource: string,
  solutionSource: string,
): boolean {
  return checkEquivalentFormulas(parse(studentSource), parse(solutionSource));
}

/** What the widget says of a pair the search finds no proof for: `refuted`
 * when the search ran out of alternatives, `undecided` when a limit stopped
 * it. A refusal the widget words as "not equivalent" has to be the first. */
function refusal(
  studentSource: string,
  solutionSource: string,
): "refuted" | "undecided" {
  const student = parse(studentSource);
  const solution = parse(solutionSource);

  expect(findCertificate(student, solution)).toBeNull();

  return searchExhausted(
    proofDiagnostics,
    buildEquivalenceCheck(student, solution).placeholder,
  )
    ? "refuted"
    : "undecided";
}

describe("propositional equivalences the calculus must certify", () => {
  const CASES: readonly [string, string, string][] = [
    ["commutativity", "P/\\Q", "Q/\\P"],
    ["material conditional", "P->Q", "~P\\/Q"],
    ["De Morgan", "~(P/\\Q)", "~P\\/~Q"],
    ["distribution", "P/\\(Q\\/R)", "(P/\\Q)\\/(P/\\R)"],
    ["contraposition", "P->Q", "~Q->~P"],
    ["absorption", "P", "P/\\(P\\/Q)"],
    ["exportation", "(P/\\Q)->R", "P->(Q->R)"],
    ["biconditional commutativity", "P<->Q", "Q<->P"],
    ["negated biconditional", "~(P<->Q)", "P<->~Q"],
    ["biconditional expansion", "P<->Q", "(P/\\Q)\\/(~P/\\~Q)"],
    ["excluded middle", "⊤", "P\\/~P"],
    ["contradiction", "⊥", "P/\\~P"],
  ];
  for (const [name, left, right] of CASES) {
    test(name, () => {
      expect(checkEquivalent(left, right)).toBe(true);
    });
  }
});

describe("connectives the calculus grows rules for", () => {
  // A course declares the Sheffer stroke in its own `aufbau-mm0` block, and
  // the generated theory answers with a `nand` term and its two Tait rules —
  // present exactly when the formulas contain one, the way the quantifier
  // rules are. The stroke reaches the search as a stroke, and the equivalences
  // that make it a stroke are proved rather than assumed.
  const binary =
    (type: BinaryConnective) =>
    (left: Formula, right: Formula): Formula => ({ left, right, type });

  const nand = binary("nand");
  const nor = binary("nor");
  const leftProjection = binary("left-projection");

  // Each of the twelve against its paraphrase in the connectives the theory
  // always declares. The rules are hand-written, one pair per connective, so
  // this is the table that catches the one that is wrong. The positive half
  // alone would not: a rule that proves *too much* certifies the paraphrase
  // and its negation alike, which is what the refusal rules out.
  const PARAPHRASES: readonly [BinaryConnective, string][] = [
    ["nand", "~(P/\\Q)"],
    ["nor", "~(P\\/Q)"],
    ["xor", "~(P<->Q)"],
    ["converse-conditional", "Q->P"],
    ["non-conditional", "~(P->Q)"],
    ["converse-non-conditional", "~(Q->P)"],
    ["left-projection", "P"],
    ["right-projection", "Q"],
    ["negated-left-projection", "~P"],
    ["negated-right-projection", "~Q"],
    ["binary-verum", "⊤"],
    ["binary-falsum", "⊥"],
  ];
  for (const [type, paraphrase] of PARAPHRASES) {
    test(`${type} is ${paraphrase}, and is not its negation`, () => {
      const formula = binary(type)(parse("P"), parse("Q"));
      expect(checkEquivalentFormulas(formula, parse(paraphrase))).toBe(true);
      expect(
        checkEquivalentFormulas(formula, {
          operand: parse(paraphrase),
          type: "not",
        }),
      ).toBe(false);
    });
  }

  test("De Morgan reaches the stroke's operands", () => {
    expect(
      checkEquivalentFormulas(nand(parse("P"), parse("Q")), parse("~P\\/~Q")),
    ).toBe(true);
  });

  test("two exotic connectives are related to each other", () => {
    // `P ↑ Q` is `¬(¬P ↓ ¬Q)`. Neither side reduces to the other by a rule
    // about one of them, so the search has to take both apart — which is only
    // possible because both are in the theory at once.
    expect(
      checkEquivalentFormulas(nand(parse("P"), parse("Q")), {
        operand: nor(
          { operand: parse("P"), type: "not" },
          { operand: parse("Q"), type: "not" },
        ),
        type: "not",
      }),
    ).toBe(true);
  });

  test("its operands are still reached by the quantifier rules", () => {
    // `AxF(x) ↑ AxF(x)` is `~AxF(x)`, which is `Ex~F(x)` — so the stroke's
    // rules have to hand the quantifier half of the calculus something it can
    // work on, and the substitution case has to push `[x/t]` past a `nand`.
    expect(
      checkEquivalentFormulas(
        nand(parse("AxF(x)"), parse("AxF(x)")),
        parse("Ex~F(x)"),
      ),
    ).toBe(true);
  });

  test("a projection over a quantifier keeps its discarded operand", () => {
    // The discarded operand is still an argument of the term, so its symbols
    // are declared and its binder is quantified in the theorem statement —
    // which is what the old desugaring could not do.
    const sources = buildEquivalenceCheck(
      leftProjection(parse("AxF(x)"), parse("EyG(y)")),
      parse("AzF(z)"),
    );
    expect(sources.mm0).toContain(
      "(lproj (∀ v0 (p_F_1 v0)) (∃ v1 (p_G_1 v1)))",
    );
    expect(sources.mm0).toContain("theorem check {v0 v1 v2: obj}:");
  });

  test("only the connectives present get rules", () => {
    const stroke = buildEquivalenceCheck(
      nand(parse("P"), parse("Q")),
      parse("~(P/\\Q)"),
    );
    expect(stroke.mm0).toContain("term nand (a b: form): form;");
    expect(stroke.mm0).toContain("axiom rdm_nand ");
    expect(stroke.mm0).not.toContain("term nor ");

    // And a pair that names none of them is emitted exactly as it was before
    // the twelve existed — the property that keeps stored certificates valid.
    const plain = buildEquivalenceCheck(parse("P/\\Q"), parse("Q/\\P"));
    expect(plain.mm0).not.toContain("nand");
    expect(plain.mm0).not.toContain("lproj");
  });
});

describe("propositional non-equivalences the search must refuse", () => {
  const CASES: readonly [string, string, string][] = [
    ["converse", "P->Q", "Q->P"],
    ["connective swap", "P/\\Q", "P\\/Q"],
    ["distinct letters", "P", "Q"],
    ["a letter is not a truth value", "P", "⊤"],
    ["the truth values are distinct", "⊤", "⊥"],
  ];
  for (const [name, left, right] of CASES) {
    test(name, () => {
      expect(refusal(left, right)).toBe("refuted");
    });
  }
});

describe("first-order equivalences the calculus must certify", () => {
  const CASES: readonly [string, string, string][] = [
    ["quantifier De Morgan", "~Ex~F(x)", "AxF(x)"],
    ["negation passage", "~AxF(x)", "Ex~F(x)"],
    ["quantifier swap within a block", "AxAyH(x,y)", "AyAxH(y,x)"],
    ["existential swap", "ExEyH(x,y)", "EyExH(y,x)"],
    ["universal over conjunction", "Ax(F(x)/\\G(x))", "AxF(x)/\\AxG(x)"],
    ["existential over disjunction", "Ex(F(x)\\/G(x))", "ExF(x)\\/ExG(x)"],
    ["antecedent passage", "Ax(F(x)->P)", "ExF(x)->P"],
    ["consequent passage", "Ax(P->F(x))", "P->AxF(x)"],
    ["identity rides along as an atom", "a=b/\\F(a)", "F(a)/\\a=b"],
    ["nested mixed prefix", "~Ax(F(x)->EyG(y))", "Ex(F(x)/\\Ay~G(y))"],

    // A witness nothing in the branch determines: the operand that closes it
    // does not mention the bound variable, so *any* object serves and the
    // engine has to invent one from the `@vars` pool. These fail wholesale if
    // that pool overlaps the goal's binders — see SPARE_VARS in theories.ts.
    ["conjunction with a sentence", "Ax(F(x)/\\P)", "AxF(x)/\\P"],
    ["conjunction with a closed atom", "Ax(F(x)/\\G(a))", "AxF(x)/\\G(a)"],
    ["disjunction with a sentence", "Ex(F(x)\\/P)", "ExF(x)\\/P"],
    // Vacuous: the instance is the same formula for every witness, so there
    // is nothing to invent *over* and nothing to read back from the closing
    // branch. The engine has to pick an arbitrary witness on its own.
    ["vacuous universal", "AxP", "P"],
    ["vacuous existential", "ExP", "P"],

    // Cross-shape prenexing: a chain that has to *nest* two quantifiers that
    // started in parallel positions, or the reverse. This is the family the
    // earlier rewrite-based (`conversion?`) design could not reach at all —
    // the nominal egraph wanted contradictory binder names for the two shapes.
    // Here the binders are ordinary rule binders and the proofs go through.
    ["parallel versus nested", "AxF(x)/\\AyG(y)", "AxAy(F(x)/\\G(y))"],
    ["deep prenexing", "(ExF(x)\\/P)->AyG(y)", "AxAy((F(x)\\/P)->G(y))"],
  ];
  for (const [name, left, right] of CASES) {
    test(name, () => {
      expect(checkEquivalent(left, right)).toBe(true);
    });
  }
});

describe("first-order non-equivalences the search must refuse", () => {
  // Most are refuted outright. The quantifier swap is not: the search can
  // instantiate its way down forever, and stops at its budget — which is why
  // the widget says it could not decide rather than "not equivalent". A case
  // moving from undecided to refuted is an improvement; the other way is not.
  const CASES: readonly [string, string, string, "refuted" | "undecided"][] =
    [
      ["quantifier strength", "AxF(x)", "ExF(x)", "refuted"],
      [
        "quantifier order across kinds",
        "AxEyH(x,y)",
        "EyAxH(x,y)",
        "undecided",
      ],
      ["identity is syntactic", "a=b/\\F(a)", "a=b/\\F(b)", "refuted"],
      ["distinct constants", "F(a)", "F(b)", "refuted"],
      ["crossed arguments", "F(a)/\\G(b)", "F(b)/\\G(a)", "refuted"],
      [
        "distribution that does not hold",
        "Ax(F(x)->G(x))",
        "AxF(x)->AxG(x)",
        "refuted",
      ],
      ["identity is not a tautology", "a=a", "⊤", "refuted"],
    ];
  for (const [name, left, right, outcome] of CASES) {
    test(name, () => {
      expect(refusal(left, right)).toBe(outcome);
    });
  }
});

describe("emission", () => {
  test("alpha variants emit identically", () => {
    const a = buildEquivalenceCheck(parse("AxF(x)"), parse("P"));
    const b = buildEquivalenceCheck(parse("AyF(y)"), parse("P"));
    expect(a.mm0).toBe(b.mm0);
  });

  test("each quantifier occurrence gets its own binder", () => {
    const sources = buildEquivalenceCheck(
      parse("AxAyH(x,y)"),
      parse("AzF(z)"),
    );
    expect(sources.mm0).toContain("(∀ v0 (∀ v1 (p_H_2 v0 v1)))");
    expect(sources.mm0).toContain("(∀ v2 (p_F_1 v2))");
    expect(sources.mm0).toContain("theorem check {v0 v1 v2: obj}:");
  });

  test("mixed prefixes keep their written order", () => {
    const sources = buildEquivalenceCheck(parse("AxEyH(x,y)"), parse("P"));
    expect(sources.mm0).toContain("(∀ v0 (∃ v1 (p_H_2 v0 v1)))");
  });

  test("one letter at two arities mangles apart", () => {
    // Keying by arity is what keeps these from colliding: `F` one-place and
    // `F` two-place are different symbols, and a pair using both is simply
    // inequivalent over them rather than invalid MM0.
    const sources = buildEquivalenceCheck(
      parse("F(a)/\\F(a,b)"),
      parse("G(b)"),
    );
    expect(sources.mm0).toContain("term p_F_1 (a0: obj): form;");
    expect(sources.mm0).toContain("term p_F_2 (a0 a1: obj): form;");
    expect(sources.mm0).toContain("term p_G_1 (a0: obj): form;");
    expect(sources.mm0).toContain("term c_a: obj;");
    expect(sources.mm0).toContain("term c_b: obj;");
  });

  test("a name with an underscore of its own goes in raw", () => {
    // The mangling used to rewrite `_` to `s`, folding `F_2` onto `Fs2`.
    // Nothing decodes a mangled name, and the prefix and arity sit at fixed
    // ends, so the raw name is unambiguous — and distinct names stay distinct.
    const atom = (name: string): Formula => ({
      args: [{ name: "a", type: "constant" }],
      name,
      type: "predicate",
    });
    const sources = buildEquivalenceCheck(
      { left: atom("F_2"), right: atom("Fs2"), type: "and" },
      atom("Fs2"),
    );
    expect(sources.mm0).toContain("term p_F_2_1 (a0: obj): form;");
    expect(sources.mm0).toContain("term p_Fs2_1 (a0: obj): form;");
  });

  test("a purely propositional pair gets no first-order machinery", () => {
    const sources = buildEquivalenceCheck(parse("P/\\Q"), parse("Q/\\P"));
    expect(sources.mm0).not.toContain("sort obj;");
    expect(sources.mm0).not.toContain("axiom rall ");
    expect(sources.mm0).toContain("axiom rand ");
  });

  test("the placeholder points at auto?", () => {
    const sources = buildEquivalenceCheck(parse("P"), parse("Q"));
    const line = sources.auf.split("\n")[sources.placeholder.line] ?? "";
    expect(
      line.slice(
        sources.placeholder.character,
        sources.placeholder.character + "auto?".length,
      ),
    ).toBe("auto?");
  });
});

describe("the exercise type grades a searched certificate", () => {
  async function manifestItem(source: string): Promise<ExerciseManifestItem> {
    const compiled = await compileCarnapMarkdown(source);
    if (!compiled.ok) {
      throw new Error("compile failed");
    }
    const item = compiled.artifact.manifest[0];
    if (item === undefined) {
      throw new Error("no manifest item");
    }
    return item;
  }

  async function grade(
    item: ExerciseManifestItem,
    text: string,
    mmb: Uint8Array | null,
  ): Promise<string> {
    const type = TRANSLATION_EXERCISE;
    const normalized = type.normalizeAnswer(
      {
        data: {
          text,
          ...(mmb === null
            ? {}
            : { mmb: Buffer.from(mmb).toString("base64"), solutionIndex: 0 }),
        } as never,
        kind: TRANSLATION_ANSWER_KIND,
        schemaVersion: TRANSLATION_SCHEMA_VERSION,
      },
      item,
    );
    if (!normalized.ok) {
      throw new Error("normalization failed");
    }
    // The stored answer names the solution the check matched and nothing of
    // the certificate, which goes to the evaluator and no further.
    expect(normalized.answer.data).toEqual({
      text,
      ...(mmb === null ? {} : { solutionIndex: 0 }),
    });
    expect(normalized.certificate).toEqual(mmb ?? undefined);
    const evaluation = await type.evaluate(normalized.answer, item, {
      now: "2026-07-18T00:00:00.000Z",
      ...(normalized.certificate === undefined
        ? {}
        : { certificate: normalized.certificate }),
    });
    return evaluation.status;
  }

  test("a certificate found by the search verifies and scores", async () => {
    const item =
      await manifestItem(`::::translation{#t1 variant="first-order"}
Everything is fine.

- AxF(x)
::::`);

    // The certificate targets the stored solution, read back from engine text.
    const mmb = findCertificate(parse("~Ex~F(x)"), parse("AxF(x)"));
    expect(mmb).not.toBeNull();
    expect(await grade(item, "~Ex~F(x)", mmb)).toBe("correct");
  });

  test("a certificate for a different statement does not transfer", async () => {
    const item =
      await manifestItem(`::::translation{#t1 variant="first-order"}
Everything is fine.

- AxF(x)
::::`);

    // Proves ~Ex~F(x) ↔ AxF(x); submitted with text AyG(y), whose rebuilt
    // mm0 states a different theorem entirely.
    const mmb = findCertificate(parse("~Ex~F(x)"), parse("AxF(x)"));
    expect(mmb).not.toBeNull();
    expect(await grade(item, "AyG(y)", mmb)).toBe("incorrect");
  });
});

beforeAll(async () => {
  compiler = await loadCompiler({
    wasmBytes: wasmBytes("@aufbau/compiler/compiler.wasm"),
  });
  verifier = await loadVerifier({
    wasmBytes: wasmBytes("@aufbau/verifier/verifier.wasm"),
  });
  lsp = await loadLspServer({
    wasmBytes: wasmBytes("@aufbau/lsp/lsp.wasm"),
  });
  lspRequest("initialize", { capabilities: {} });
  lsp.process({ jsonrpc: "2.0", method: "initialized", params: {} });
});
