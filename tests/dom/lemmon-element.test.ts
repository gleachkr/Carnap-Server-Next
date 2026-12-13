import { afterAll, describe, expect, mock, test } from "bun:test";
import { forEachDiagnostic } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import type { SlotSearch } from "../../src/worker/exercise-kit/proof/search-slots";
import {
  compileExercise,
  type MountedExercise,
  markState,
  mountExercise,
  until,
} from "./mount-exercise";
import { compilesFine, mockProofCompiler } from "./proof-compiler-mock";

/**
 * `<carnap-aufbau-proof-lemmon>` under jsdom: it upgrades into a CodeMirror
 * seeded with the starter, mirrors `{lemmonText, proofText, mmb}` into the
 * form, hands the compiler the translation, and underlines what is wrong with
 * a line's column without compiling. The compiler is mocked; that the
 * translations verify is `tests/lemmon-verify.test.ts`'s.
 */

const compile = await mockProofCompiler();

// The page's proof search, which fills a TF line's `auto?`: refutes it
// unless a test says otherwise. Put back after the file.
const SEARCH = "../../src/client/proof-search";
const realSearch = { ...(await import(SEARCH)) };
const fill = mock(
  async (
    _mm0: string,
    _proof: string,
    _at: unknown,
    _marker: string,
  ): Promise<SlotSearch> => ({ exhausted: true, fill: null }),
);
const preload = mock(() => {});
mock.module(SEARCH, () => ({
  ...realSearch,
  fillPlaceholder: fill,
  preloadProofSearch: preload,
}));
afterAll(() => {
  mock.module(SEARCH, () => ({ ...realSearch }));
});

await import("../../src/client/components/carnap-aufbau-proof-lemmon-v1");

const STARTER = "1 P & Q :A\n1 P :1 &E";

function lemmon(starter = STARTER): string {
  return `:::aufbau-proof-lemmon{system="lemmon" id="l1"}\nProve it.\n\ntheorem left: $ P & Q ⊢ P $\n----\n${starter}\n:::`;
}

function editorOf(mounted: MountedExercise): EditorView {
  const view = EditorView.findFromDOM(
    mounted.root.querySelector(".cm-editor") as HTMLElement,
  );
  if (view === null) {
    throw new Error("no editor");
  }
  return view;
}

function replaceText(mounted: MountedExercise, text: string): void {
  const view = editorOf(mounted);
  view.dispatch({
    changes: { from: 0, insert: text, to: view.state.doc.length },
  });
}

function answerOf(mounted: MountedExercise): Record<string, string> {
  return JSON.parse(mounted.answerData.value) as Record<string, string>;
}

function squiggles(mounted: MountedExercise): [string, string][] {
  const found: [string, string][] = [];
  const { state } = editorOf(mounted);
  forEachDiagnostic(state, (diagnostic, from, to) => {
    found.push([diagnostic.message, state.sliceDoc(from, to)]);
  });
  return found;
}

/** The numbers down the editor's margin, top to bottom. CodeMirror's first
 *  is a hidden one it measures the margin's width with. */
function margin(mounted: MountedExercise): (string | null)[] {
  return [
    ...mounted.root.querySelectorAll(".cm-lineNumbers .cm-gutterElement"),
  ]
    .slice(1)
    .map((element) => element.textContent);
}

describe("the Lemmon editor", () => {
  test("holds the starter, and mirrors and compiles its translation", async () => {
    const mounted = mountExercise(await compileExercise(lemmon()));

    expect(mounted.element.dataset.enhanced).toBe("true");
    expect(editorOf(mounted).state.doc.toString()).toBe(STARTER);
    expect(
      mounted.root.querySelector(".cm-content")?.getAttribute("aria-label"),
    ).toBe("Lemmon proof editor");
    expect(
      mounted.root.querySelector("dialog.help-dialog h2")?.textContent,
    ).toBe("Using the Lemmon proof editor");

    await until(() => markState(mounted) === "ok");
    expect(answerOf(mounted)).toMatchObject({
      lemmonText: STARTER,
      mmb: "AQID",
    });
    const [, proof] = compile.mock.calls.at(-1) as [string, string];
    expect(proof).toBe(answerOf(mounted).proofText ?? "");
    expect(proof.split("\n").slice(-2)).toEqual([
      expect.stringMatching(/ by and_elim_r \[l1\]$/),
      expect.stringMatching(/ by weaken \[l2\]$/),
    ]);
  });

  test("a prior answer restores its text, not its translation", async () => {
    const mounted = mountExercise(await compileExercise(lemmon()), {
      priorAnswer: { lemmonText: "1 P & Q :A", mmb: "", proofText: "stale" },
    });

    expect(editorOf(mounted).state.doc.toString()).toBe("1 P & Q :A");
    expect(answerOf(mounted).proofText).not.toBe("stale");
  });

  test("a wrong column is underlined, and nothing is compiled", async () => {
    const mounted = mountExercise(await compileExercise(lemmon()));
    await until(() => markState(mounted) === "ok");
    const before = compile.mock.calls.length;

    replaceText(mounted, "1 P & Q :A\nP :1 &E");
    expect(squiggles(mounted)).toEqual([
      [
        "This line should list 1 too, since something it cites depends on it.",
        "P :1 &E",
      ],
    ]);
    expect(markState(mounted)).toBe("unfinished");
    expect(answerOf(mounted).mmb).toBe("");
    expect(compile.mock.calls.length).toBe(before);
  });

  test("a problem with the hidden last line is kept from the student", async () => {
    // Every line of the proof fails, the one that brings in the premises too.
    compile.mockImplementation((_mm0, proof) => ({
      diagnostics: [...proof.matchAll(/^l\d+:/gm)].map(({ index }) => ({
        message: "refused",
        severity: "error",
        spanEnd: Buffer.byteLength(proof.slice(0, index)) + 1,
        spanStart: Buffer.byteLength(proof.slice(0, index)),
      })),
      ok: false,
    }));
    const mounted = mountExercise(await compileExercise(lemmon()));
    await until(() => squiggles(mounted).length > 0);
    compile.mockImplementation(compilesFine);

    const [, proof] = compile.mock.calls.at(-1) as [string, string];
    expect(proof.split("\n").at(-1)).toEndWith("by weaken [l2]");
    expect(squiggles(mounted)).toEqual(
      STARTER.split("\n").map((line) => ["refused", line]),
    );
  });

  test("the margin numbers the steps, and so skips a blank line", async () => {
    const mounted = mountExercise(
      await compileExercise(lemmon("1 P & Q :A\n\n1 P :1 &E")),
    );
    await until(() => markState(mounted) === "ok");
    expect(margin(mounted)).toEqual(["1", "", "2"]);
  });
});

describe("TF in the Lemmon editor", () => {
  const goldfarb = (proof: string): string =>
    `:::aufbau-proof-lemmon{system="goldfarb" id="g1"}\nProve it.\n\ntheorem mp: $ P > Q ; P ⊢ Q $\n----\n${proof}\n:::`;
  const PROOF = "[1] P > Q P\n[2] P P\n[1,2] Q (1)(2) TF";

  test("compiles the tree the search found, and keeps that text", async () => {
    fill.mockImplementationOnce(async (_mm0, _proof, _at, marker) => ({
      exhausted: false,
      fill: marker === "auto?" ? "tf_imp [tf_close [], tf_close []]" : null,
    }));
    const mounted = mountExercise(await compileExercise(goldfarb(PROOF)));
    await until(() => markState(mounted) === "ok");

    const [, proof] = compile.mock.calls.at(-1) as [string, string];
    expect(proof).toContain(
      "by truth_functional [tf_imp [tf_close [], tf_close []]]",
    );
    expect(proof).not.toContain("auto?");
    expect(answerOf(mounted).proofText).toBe(proof);
  });

  test("says why a TF line it could not fill fails, on that line alone", async () => {
    fill.mockImplementationOnce(async () => ({
      exhausted: true,
      fill: null,
    }));
    compile.mockImplementationOnce((_mm0, proof) => ({
      // The placeholder still stands: the compiler refuses its line.
      diagnostics: [...proof.matchAll(/^l3:/gm)].map(({ index }) => ({
        message: "placeholder",
        severity: "error",
        spanEnd: Buffer.byteLength(proof.slice(0, index)) + 1,
        spanStart: Buffer.byteLength(proof.slice(0, index)),
      })),
      ok: false,
    }));
    const mounted = mountExercise(await compileExercise(goldfarb(PROOF)));
    await until(() => squiggles(mounted).length > 0);

    expect(squiggles(mounted)).toEqual([
      [
        "This is not a truth-functional consequence of the lines cited.",
        "[1,2] Q (1)(2) TF",
      ],
    ]);
    expect(markState(mounted)).not.toBe("ok");
  });

  test("a search a limit stopped is too complicated, not wrong", async () => {
    fill.mockImplementationOnce(async () => ({
      exhausted: false,
      fill: null,
    }));
    compile.mockImplementationOnce(() => ({ diagnostics: [], ok: false }));
    const mounted = mountExercise(await compileExercise(goldfarb(PROOF)));
    await until(() => squiggles(mounted).length > 0);

    expect(squiggles(mounted)).toEqual([
      [
        "This is too complicated to check as one step. Take it in smaller ones.",
        "[1,2] Q (1)(2) TF",
      ],
    ]);
  });

  test("starts the search loading as it opens, where the theory has TF", async () => {
    const before = preload.mock.calls.length;
    const plain = mountExercise(await compileExercise(lemmon()));
    expect(preload.mock.calls.length).toBe(before);

    const tf = mountExercise(await compileExercise(goldfarb("")));
    expect(preload.mock.calls.length).toBe(before + 1);
    // Let both finish checking, so their compiles are not the next test's.
    await until(
      () => markState(plain) !== "working" && markState(tf) !== "working",
    );
  });

  test("a proof with no TF line never asks the search", async () => {
    const before = fill.mock.calls.length;
    const mounted = mountExercise(await compileExercise(lemmon()));
    await until(() => markState(mounted) === "ok");
    expect(fill.mock.calls.length).toBe(before);
  });
});
