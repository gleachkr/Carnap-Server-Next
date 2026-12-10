import { describe, expect, test } from "bun:test";
import { forEachDiagnostic } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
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
