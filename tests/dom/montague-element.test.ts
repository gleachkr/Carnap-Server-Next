import { afterAll, describe, expect, mock, test } from "bun:test";
import { forEachDiagnostic } from "@codemirror/lint";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import type { SlotSearch } from "../../src/worker/exercise-kit/proof/search-slots";
import { dom } from "../helpers/dom";
import {
  compileExercise,
  type MountedExercise,
  markState,
  mountExercise,
  until,
} from "./mount-exercise";
import { compilesFine, mockProofCompiler } from "./proof-compiler-mock";

/**
 * `<carnap-aufbau-proof-montague>` under jsdom: it upgrades into a CodeMirror
 * seeded with the starter, mirrors `{montagueText, proofText, mmb}` into the
 * form, hands the compiler the translation (each Show line's step emitted at
 * its closing line, every line's context starting from the goal's premises),
 * draws a box from each Show line to its closing line, indents the line after
 * a Show line, and underlines the translator's own problems without
 * compiling. The compiler is mocked; that the translations verify for real is
 * `tests/montague-verify.test.ts`'s.
 */

const compile = await mockProofCompiler();

// The page's proof search, which fills a side condition's `exact?`: finds
// nothing unless a test says otherwise. Put back after the file, as the
// compiler's loader is.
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

await import("../../src/client/components/carnap-aufbau-proof-montague-v1");

const GOAL = "theorem hs: $ P->Q, Q->R ⊢ P->R $";
const PROOF = [
  "Show: P->R",
  "    P      :AS",
  "    P->Q   :PR",
  "    Q->R   :PR",
  "    Q      :MP 3,2",
  "    R      :MP 4,5",
  ":CD 6",
].join("\n");
const STARTER = PROOF.split("\n").slice(0, 2).join("\n");

function montague(body = `${GOAL}\n----\n${STARTER}`): string {
  return `:::aufbau-proof-montague{system="carnap-book-prop" id="m1"}\nProve it.\n\n${body}\n:::`;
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

function textOf(mounted: MountedExercise): string {
  return editorOf(mounted).state.doc.toString();
}

function replaceText(mounted: MountedExercise, text: string): void {
  const view = editorOf(mounted);
  view.dispatch({
    changes: { from: 0, insert: text, to: view.state.doc.length },
  });
}

interface MontagueAnswer {
  readonly mmb: string;
  readonly montagueText: string;
  readonly proofText: string;
}

function answerOf(mounted: MountedExercise): MontagueAnswer {
  return JSON.parse(mounted.answerData.value) as MontagueAnswer;
}

function squiggles(mounted: MountedExercise): [string, string][] {
  const found: [string, string][] = [];
  const text = textOf(mounted);
  forEachDiagnostic(editorOf(mounted).state, (diagnostic, from, to) => {
    found.push([diagnostic.message, text.slice(from, to)]);
  });
  return found;
}

/** Lines drawn with a struck-out Show: a layer positioned halfway down. */
function struck(mounted: MountedExercise): number {
  return [...mounted.root.querySelectorAll(".cm-line")].filter((line) =>
    /background-position:[^;]*\d+px 50%/.test(
      line.getAttribute("style") ?? "",
    ),
  ).length;
}

describe("upgrading", () => {
  test("the editor holds the starter, and the translation is mirrored and compiled", async () => {
    const mounted = mountExercise(await compileExercise(montague()));

    expect(mounted.element.dataset.enhanced).toBe("true");
    expect(textOf(mounted)).toBe(STARTER);
    expect(
      mounted.root.querySelector(".cm-content")?.getAttribute("aria-label"),
    ).toBe("Montague proof editor");
    expect(
      mounted.root.querySelector("dialog.help-dialog h2")?.textContent,
    ).toBe("Using the Montague proof editor");
    expect(answerOf(mounted).montagueText).toBe(STARTER);

    await until(() => markState(mounted) === "ok");
    expect(answerOf(mounted).mmb).toBe("AQID");
  });

  test("a closed box's step reaches the compiler in the goal's premises", async () => {
    const mounted = mountExercise(
      await compileExercise(montague(`${GOAL}\n----\n${PROOF}`)),
    );
    await until(() => markState(mounted) === "ok");

    const [, proof] = compile.mock.calls.at(-1) as [string, string];
    const lines = proof.split("\n").slice(2);
    expect(lines[0]).toBe("l2: $ ((P → Q) , (Q → R)) , P ⊢ P $ by AS []");
    expect(lines.at(-1)).toBe(
      "l1: $ ((P → Q) , (Q → R)) ⊢ (P → R) $ by cd [l6]",
    );
  });

  test("a prior answer restores its text, not its translation", async () => {
    const mounted = mountExercise(await compileExercise(montague()), {
      priorAnswer: { mmb: "", montagueText: PROOF, proofText: "stale" },
    });

    expect(textOf(mounted)).toBe(PROOF);
    expect(answerOf(mounted).proofText).not.toBe("stale");
  });
});

describe("the boxes", () => {
  test("every line of a box carries its bar, and the closing line its rule", async () => {
    const mounted = mountExercise(
      await compileExercise(montague(`${GOAL}\n----\n${PROOF}`)),
    );
    const styles = [...mounted.root.querySelectorAll(".cm-line")].map(
      (line) => line.getAttribute("style") ?? "",
    );

    expect(styles).toHaveLength(7);
    // The Show line opens its bar halfway down; the box's lines run it full
    // height; the closing line adds the rule along its foot.
    expect(styles[0]).toContain("1px 50%");
    for (const style of styles.slice(1, 6)) {
      expect(style).toContain("1px 100%");
    }
    expect(styles[6]).toContain("1px 100%");
    expect(styles[6]).toMatch(/\d+px 1px/);
  });

  test("a box its closing line ends has its Show struck out", async () => {
    const mounted = mountExercise(
      await compileExercise(montague(`${GOAL}\n----\n${PROOF}`)),
    );
    // Its compile, settled here so it cannot take the next test's mock.
    await until(() => markState(mounted) === "ok");
    expect(struck(mounted)).toBe(1);
  });

  test("a box still open at the end is drawn open until the proof is complete", async () => {
    // The unfinished starter, refused: no corner, Show not struck.
    const before = compile.mock.calls.length;
    compile.mockImplementationOnce(() => ({ diagnostics: [], ok: false }));
    const mounted = mountExercise(await compileExercise(montague()));
    await until(() => compile.mock.calls.length > before);
    await until(() => markState(mounted) === "unfinished");
    const corners = () =>
      // A rule along a line's foot; the strike is a rule halfway up.
      [...mounted.root.querySelectorAll(".cm-line")].filter((line) => {
        const style = line.getAttribute("style") ?? "";
        return (
          /\d+px 1px/.test(style) &&
          !/background-position:[^;]*\d+px 50%/.test(style)
        );
      }).length;
    expect(corners()).toBe(0);
    expect(struck(mounted)).toBe(0);

    // Certified, as a finished Hardegree or Bonevac proof would be: the box
    // the end of the text closed is drawn closed, beside the ✓.
    replaceText(mounted, `${STARTER}\n    P->Q   :PR`);
    await until(() => markState(mounted) === "ok");
    await until(() => corners() === 1);
    expect(struck(mounted)).toBe(1);
  });

  test("a proof whose last line misses the goal is unfinished, not wrong (#551)", async () => {
    const finalLine = () => ({
      diagnostics: [
        {
          error: "FinalLineMismatch",
          message: "last proof line does not prove the theorem conclusion",
          severity: "error",
        },
      ],
      ok: false,
    });
    const before = compile.mock.calls.length;
    compile.mockImplementationOnce(finalLine);
    const open = mountExercise(await compileExercise(montague()));
    await until(() => compile.mock.calls.length > before);
    await until(() => markState(open) === "unfinished");
    expect(squiggles(open)).toEqual([]);

    // With the box closed it is the same: every format says the proof does
    // not reach its goal with the mark, and only with the mark.
    const closed = compile.mock.calls.length;
    compile.mockImplementationOnce(finalLine);
    const done = mountExercise(
      await compileExercise(montague(`${GOAL}\n----\n${PROOF}`)),
    );
    await until(() => compile.mock.calls.length > closed);
    await until(() => markState(done) === "unfinished");
    expect(squiggles(done)).toEqual([]);
  });

  test("Enter after a Show line opens its box one step in", async () => {
    const mounted = mountExercise(
      await compileExercise(montague(`${GOAL}\n----\nShow: P->R`)),
    );
    const view = editorOf(mounted);
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    runScopeHandlers(
      view,
      new dom.window.KeyboardEvent("keydown", { key: "Enter" }),
      "editor",
    );

    expect(textOf(mounted)).toBe("Show: P->R\n    ");
  });
});

describe("the translator's own problems", () => {
  test("a citation of a box's Show line from inside it is underlined, and nothing is compiled", async () => {
    const mounted = mountExercise(await compileExercise(montague()));
    await until(() => markState(mounted) === "ok");
    const calls = compile.mock.calls.length;

    replaceText(mounted, `${STARTER}\n    P->R   :DNE 1`);
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(squiggles(mounted)).toEqual([
      [
        "Show line 1 can be cited only once its box has closed.",
        "    P->R   :DNE 1",
      ],
    ]);
    expect(markState(mounted)).toBe("unfinished");
    expect(compile.mock.calls.length).toBe(calls);
  });
});

describe("case boxes", () => {
  /** Lines a box opens on: the lower half of a bar from mid-line. */
  function opening(mounted: MountedExercise): number {
    return [...mounted.root.querySelectorAll(".cm-line")].filter((line) =>
      /background-size:[^;]*1px 50%/.test(line.getAttribute("style") ?? ""),
    ).length;
  }

  const CASES = [
    "Show R :SC2 1",
    "    P :AS",
    "        R :PR",
    "    Q :AS",
    "        R :PR",
  ].join("\n");

  test("a theory with the case-box role opens a box under each case's assumption", async () => {
    const mounted = mountExercise(
      await compileExercise(
        `:::aufbau-proof-montague{system="hardegree-sl" id="m1"}\nProve it.\n\ntheorem t: $ P ∨ Q , R ⊢ R $\n----\n${CASES}\n:::`,
      ),
    );
    expect(opening(mounted)).toBe(3);
  });

  test("a theory without it opens none", async () => {
    const mounted = mountExercise(
      await compileExercise(montague(`${GOAL}\n----\n${CASES}`)),
    );
    expect(opening(mounted)).toBe(1);
  });
});

describe("review", () => {
  test("the submitted text is drawn read-only, boxes and all", async () => {
    const mounted = mountExercise(
      await compileExercise(montague(`${GOAL}\n----\n${PROOF}`)),
      { mode: "review" },
    );

    expect(mounted.element.dataset.enhanced).toBe("true");
    expect(struck(mounted)).toBe(1);
  });
});

describe("side conditions (Hardegree K)", () => {
  const K_GOAL = "theorem t: $ □P/0 ⊢ ◇P/0 $";
  // □P ⊢ ◇P, the book's counterfeit: □O to a world no line shows.
  const K_PROOF = [
    "□P/0 :PR",
    "Show ◇P/0 :DD",
    "    P/01 :□O 1",
    "    ◇P/0 :◇I 3",
  ].join("\n");
  const k = (body: string) =>
    `:::aufbau-proof-montague{system="hardegree-k" id="m1"}\nProve it.\n\n${body}\n:::`;

  test("the search starts loading as the editor opens, where the theory has side conditions", async () => {
    const before = preload.mock.calls.length;
    const plain = mountExercise(
      await compileExercise(
        `:::aufbau-proof-montague{system="hardegree-sl" id="m1"}\nProve it.\n\ntheorem t: $ P ⊢ P $\n----\n:::`,
      ),
    );
    expect(preload.mock.calls.length).toBe(before);

    const modal = mountExercise(
      await compileExercise(k(`${K_GOAL}\n----\n`)),
    );
    expect(preload.mock.calls.length).toBe(before + 1);
    // Let both finish checking, so their compiles are not the next test's.
    await until(
      () => markState(plain) !== "working" && markState(modal) !== "working",
    );
  });

  test("the search fills a side condition before the proof is compiled", async () => {
    fill.mockImplementationOnce(async () => ({
      exhausted: false,
      fill: "l1",
    }));
    const before = compile.mock.calls.length;
    const mounted = mountExercise(
      await compileExercise(k(`${K_GOAL}\n----\n${K_PROOF}`)),
    );
    await until(() => compile.mock.calls.length > before);

    const [, proof] = compile.mock.calls[before] as [string, string];
    expect(proof).not.toContain("exact?");
    expect(proof).toContain("by box_o [l1, l1]");
    await until(() => markState(mounted) === "ok");
    // The answer keeps the text the certificate came from.
    expect(answerOf(mounted).proofText).toBe(proof);
  });

  test("an edit during a search stops the run before its next one", async () => {
    // Two □O lines, two slots; the first search waits until released.
    const TWO = [
      "□P/0 :PR",
      "Show ◇P/0 :DD",
      "    P/01 :□O 1",
      "    P/01 :□O 1",
      "    ◇P/0 :◇I 3",
    ].join("\n");
    let release = (): void => {};
    const before = fill.mock.calls.length;
    fill.mockImplementationOnce(
      () =>
        new Promise<SlotSearch>((resolve) => {
          release = () => resolve({ exhausted: false, fill: "l1" });
        }),
    );
    const mounted = mountExercise(
      await compileExercise(k(`${K_GOAL}\n----\n${TWO}`)),
    );
    await until(() => fill.mock.calls.length > before);

    // A text with no side condition: the newer run searches nothing.
    replaceText(mounted, "□P/0 :PR");
    release();
    await until(() => markState(mounted) !== "working");
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(fill.mock.calls.length).toBe(before + 1);
  });

  test("an edit during the diagnosis pass drops the overtaken run's marks", async () => {
    // The first compile fails at the unfilled slot, so the pass runs; its
    // second search (step 3) waits until released, and an edit lands first.
    compile.mockImplementation((mm0, proof) =>
      proof.includes("exact?")
        ? {
            diagnostics: [
              {
                error: "HoleInProof",
                lineLabel: "l3",
                message: "a hole",
                severity: "error",
              },
            ],
            ok: false,
          }
        : compilesFine(mm0, proof),
    );
    let release = (): void => {};
    const before = fill.mock.calls.length;
    fill
      .mockImplementationOnce(async () => ({ exhausted: true, fill: null }))
      .mockImplementationOnce(
        () =>
          new Promise<SlotSearch>((resolve) => {
            release = () => resolve({ exhausted: true, fill: null });
          }),
      );
    try {
      const mounted = mountExercise(
        await compileExercise(k(`${K_GOAL}\n----\n${K_PROOF}`)),
      );
      await until(() => fill.mock.calls.length > before + 1);

      // The overtaken pass would warn of an unmet side condition on line 3.
      replaceText(mounted, "□P/0 :PR");
      await until(() => markState(mounted) === "ok");
      release();
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(fill.mock.calls.length).toBe(before + 2);
      expect(squiggles(mounted)).toEqual([]);
      expect(markState(mounted)).toBe("ok");
    } finally {
      compile.mockImplementation(compilesFine);
    }
  });

  test("a side condition nothing in reach meets is a warning on its line", async () => {
    // The first compile fails at the unfilled slot; the diagnosis pass's
    // compile, with the slot granted, finds nothing else wrong.
    compile.mockImplementation((_mm0, proof) =>
      proof.includes("sorry!")
        ? { diagnostics: [], ok: true }
        : {
            diagnostics: [
              {
                error: "HoleInProof",
                lineLabel: "l3",
                message: "a hole",
                severity: "error",
              },
            ],
            ok: false,
          },
    );
    try {
      const mounted = mountExercise(
        await compileExercise(k(`${K_GOAL}\n----\n${K_PROOF}`)),
      );
      await until(() => squiggles(mounted).length > 0);

      expect(squiggles(mounted)).toEqual([
        [
          "□O also needs a line you do not cite, and none in reach fits yet. Fix any error above this line, or finish the box it is in.",
          "    P/01 :□O 1",
        ],
      ]);
      expect(markState(mounted)).toBe("unfinished");
    } finally {
      compile.mockImplementation(compilesFine);
    }
  });
});
