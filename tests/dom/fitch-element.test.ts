import { describe, expect, test } from "bun:test";
import { diagnosticCount, forEachDiagnostic } from "@codemirror/lint";
import { EditorView } from "@codemirror/view";
import { FITCH_THEORY_BLOCK } from "../helpers/fitch-theory";
import {
  compileExercise,
  type MountedExercise,
  markState,
  mountExercise,
  until,
} from "./mount-exercise";
import { mockProofCompiler } from "./proof-compiler-mock";

/**
 * `<carnap-aufbau-proof-fitch>` under jsdom: that it upgrades into a
 * CodeMirror seeded with the starter's Fitch text, mirrors `{fitchText,
 * proofText, mmb}` into the form, translates the Fitch shape to the `.auf`
 * the compiler is handed, and turns the verdict into the mark and the
 * certificate. Two kinds of problem reach the editor as squiggles: the
 * translator's own (a citation of a line that does not exist — no compile
 * is run for those) and the compiler's, mapped back from the generated line
 * onto the source line that produced it. Both are withheld under terse
 * feedback. The compiler is mocked at the module seam
 * (`./proof-compiler-mock`); that the translation compiles and verifies
 * for real is `tests/fitch-verify.test.ts`'s.
 *
 * Driven through CodeMirror's API, as `linear-element.test.ts` is.
 */

const compile = await mockProofCompiler();

await import("../../src/client/components/carnap-aufbau-proof-fitch-v1");

const GOAL = "theorem mp (a b: wff): $ (a → b) , a ⊢ b $";
const STARTER = ["a → b   :ax", "a       :ax"].join("\n");
const PROOF = `${STARTER}\nb       :imp_elim 1 2`;

function fitch(attributes = "", body = `${GOAL}\n----\n${STARTER}`): string {
  return `${FITCH_THEORY_BLOCK}\n\n:::aufbau-proof-fitch{system="prop" id="f1"${attributes}}\nProve it.\n\n${body}\n:::`;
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

interface FitchAnswer {
  readonly fitchText: string;
  readonly mmb: string;
  readonly proofText: string;
}

function answerOf(mounted: MountedExercise): FitchAnswer {
  return JSON.parse(mounted.answerData.value) as FitchAnswer;
}

/** Every squiggle as `[message, underlined text]`. */
function squiggles(mounted: MountedExercise): [string, string][] {
  const found: [string, string][] = [];
  const text = textOf(mounted);
  forEachDiagnostic(editorOf(mounted).state, (diagnostic, from, to) => {
    found.push([diagnostic.message, text.slice(from, to)]);
  });
  return found;
}

describe("upgrading", () => {
  test("the editor holds the starter, and the translated proof is mirrored and compiled", async () => {
    const mounted = mountExercise(await compileExercise(fitch()));

    expect(mounted.element.dataset.enhanced).toBe("true");
    expect(mounted.root.querySelector(".proof-goal")?.textContent).toBe(
      "Prove (a → b) , a ⊢ b",
    );
    expect(textOf(mounted)).toBe(STARTER);
    expect(
      mounted.root.querySelector(".cm-content")?.getAttribute("aria-label"),
    ).toBe("Fitch proof editor");
    // A (?) for the usage instructions, as the tree editors have: what they
    // list is shared with the linear editor and tested there
    // (`problem-keys.test.ts`).
    expect(
      mounted.root.querySelector("dialog.help-dialog h2")?.textContent,
    ).toBe("Using the Fitch proof editor");

    // Both texts are in the form before any compile: the Fitch source the
    // student wrote, and the `.auf` it translates to, one line per line.
    const answer = answerOf(mounted);
    expect(answer.mmb).toBe("");
    expect(answer.fitchText).toBe(STARTER);
    expect(answer.proofText).toStartWith("mp\n----\n");
    expect(answer.proofText.split("\n")).toHaveLength(2 + 2);
    expect(markState(mounted)).toBe("working");

    await until(() => markState(mounted) === "ok");

    const [mm0, proof] = compile.mock.calls.at(-1) as [string, string];
    // The frozen theory with the goal in its engine form (`goalEngineDecl`),
    // which is what the certificate is verified against server-side too.
    expect(mm0).toEndWith("theorem mp (a b: wff): $ (((a → b) , a) ⊢ b) $;");
    expect(proof).toBe(answerOf(mounted).proofText);
    expect(answerOf(mounted).mmb).toBe("AQID");
  });

  test("a prior answer restores its Fitch text, not its translation", async () => {
    const mounted = mountExercise(await compileExercise(fitch()), {
      priorAnswer: { fitchText: PROOF, mmb: "", proofText: "stale" },
    });

    expect(textOf(mounted)).toBe(PROOF);
    expect(answerOf(mounted).proofText).not.toBe("stale");
  });
});

describe("editing", () => {
  test("an edit drops the certificate at once and compiles the new translation", async () => {
    const mounted = mountExercise(await compileExercise(fitch()));
    await until(() => markState(mounted) === "ok");
    const calls = compile.mock.calls.length;

    replaceText(mounted, PROOF);

    expect(answerOf(mounted).mmb).toBe("");
    expect(answerOf(mounted).fitchText).toBe(PROOF);
    expect(markState(mounted)).toBe("working");

    await until(() => compile.mock.calls.length > calls);
    const [, proof] = compile.mock.calls.at(-1) as [string, string];
    expect(proof.split("\n")).toHaveLength(2 + 3);
    expect(proof).toContain("imp_elim");
    await until(() => markState(mounted) === "ok");
    expect(answerOf(mounted).mmb).toBe("AQID");
  });
});

describe("the translator's own problems", () => {
  test("a citation of a line that is not there is underlined, and nothing is compiled", async () => {
    const mounted = mountExercise(await compileExercise(fitch()));
    await until(() => markState(mounted) === "ok");
    const calls = compile.mock.calls.length;

    replaceText(mounted, `${STARTER}\nb       :imp_elim 1 9`);
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(squiggles(mounted)).toEqual([
      [
        "Reference “9” is not an earlier proof step.",
        "b       :imp_elim 1 9",
      ],
    ]);
    expect(markState(mounted)).toBe("unfinished");
    expect(answerOf(mounted).mmb).toBe("");
    expect(compile.mock.calls.length).toBe(calls);
  });

  test("terse feedback withholds the underline", async () => {
    const mounted = mountExercise(await compileExercise(fitch()), {
      options: { feedback: "terse" },
    });
    await until(() => markState(mounted) === "ok");

    replaceText(mounted, `${STARTER}\nb       :imp_elim 1 9`);
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(markState(mounted)).toBe("unfinished");
    expect(diagnosticCount(editorOf(mounted).state)).toBe(0);
  });
});

describe("the compiler's verdict", () => {
  /** A compile that fails on the generated proof's last line. */
  function failsOnLastLine(_mm0: string, proof: string): unknown {
    const at = proof.lastIndexOf("\n") + 1;
    return {
      diagnostics: [
        {
          error: "TypeError",
          message: "the rule does not apply",
          severity: "error",
          spanEnd: Buffer.byteLength(proof),
          spanStart: Buffer.byteLength(proof.slice(0, at)),
        },
      ],
      ok: false,
    };
  }

  test("a diagnostic on a generated line underlines the source line that made it", async () => {
    compile.mockImplementationOnce(failsOnLastLine);
    const mounted = mountExercise(await compileExercise(fitch()));

    await until(() => squiggles(mounted).length > 0);

    expect(squiggles(mounted)).toEqual([
      ["the rule does not apply", "a       :ax"],
    ]);
    expect(markState(mounted)).toBe("unfinished");
    expect(answerOf(mounted).mmb).toBe("");
  });

  test("a line that does not fit its rule shows the rule's shape (gh #36)", async () => {
    compile.mockImplementationOnce((mm0: string, proof: string) => {
      const failed = failsOnLastLine(mm0, proof) as {
        readonly diagnostics: readonly object[];
      };
      return {
        diagnostics: failed.diagnostics.map((diagnostic) => ({
          ...diagnostic,
          error: "UnifyMismatch",
          message:
            "the statement and cited premises could not be matched against this rule\nrule: imp_elim",
          rule: "imp_elim",
        })),
        ok: false,
      };
    });
    const mounted = mountExercise(await compileExercise(fitch()));

    await until(() => squiggles(mounted).length > 0);

    // Fitch's idiom: the formulas alone, the contexts left to the layout.
    // (This theory keeps outer brackets; forallx's display drops them.)
    expect(squiggles(mounted)).toEqual([
      [
        "This does not follow by imp_elim.\nimp_elim: (a → b), a ∴ b",
        "a       :ax",
      ],
    ]);

    // Drawn, each premise is its own box, and the separators a reader of the
    // text needs are there, hidden: the drawing reads as the text does.
    const view = editorOf(mounted);
    const drawn: HTMLElement[] = [];
    forEachDiagnostic(view.state, (diagnostic) => {
      const rendered = diagnostic.renderMessage?.(view);
      if (rendered instanceof HTMLElement) {
        drawn.push(rendered);
      }
    });
    const premises = drawn[0]?.querySelectorAll(".rule-shape-premise") ?? [];
    expect(Array.from(premises, (premise) => premise.textContent)).toEqual([
      "(a → b)",
      "a",
    ]);
    expect(
      drawn[0]?.querySelector(".rule-shape-conclusion")?.textContent,
    ).toBe("b");
    expect(drawn[0]?.querySelector(".rule-shape")?.textContent).toBe(
      "\nimp_elim: (a → b), a ∴ b",
    );
  });

  test("the engine's errors are worded by their code, and the rest keep the engine's (#394)", async () => {
    const said = async (diagnostic: object): Promise<string | undefined> => {
      compile.mockImplementationOnce((mm0: string, proof: string) => {
        const failed = failsOnLastLine(mm0, proof) as {
          readonly diagnostics: readonly object[];
        };
        return {
          diagnostics: failed.diagnostics.map((one) => ({
            ...one,
            ...diagnostic,
          })),
          ok: false,
        };
      });
      const mounted = mountExercise(await compileExercise(fitch()));
      await until(() => squiggles(mounted).length > 0);
      return squiggles(mounted)[0]?.[0].split("\n")[0];
    };

    expect(
      await said({
        error: "RefCountMismatch",
        message: "wrong number of references for rule application",
        rule: "imp_elim",
      }),
    ).toBe("imp_elim takes a different number of premises.");
    // ∃I's misfit, which the engine reports from inside `@recover`.
    expect(
      await said({
        error: "RecoverHoleNotFound",
        message:
          "@recover could not find the hole binder in the pattern expr",
        rule: "imp_elim",
      }),
    ).toBe("This does not follow by imp_elim.");
    // An instance that disagrees with itself, as `R(a, b)` from `∀x R(x, x)`.
    expect(
      await said({
        error: "RecoverConflict",
        message:
          "@recover found inconsistent candidates for the target binder",
        rule: "imp_elim",
      }),
    ).toBe("This does not follow by imp_elim.");
    expect(
      await said({
        error: "SorryLine",
        message: "proof line is admitted with sorry!",
        severity: "warning",
      }),
    ).toBe("This exercise does not allow sorry!.");
    expect(
      await said({
        error: "SomethingNew",
        message: "the engine's own words",
      }),
    ).toBe("the engine's own words");
  });

  test("work not yet done is the mark's to say, not a line's (#551)", async () => {
    /** The compile of a proof whose last line is not yet the goal, beside
     *  whatever else `extra` adds. */
    const unfinished =
      (...extra: readonly object[]) =>
      (mm0: string, proof: string) => ({
        diagnostics: [
          {
            error: "FinalLineMismatch",
            message: "last proof line does not prove the theorem conclusion",
            severity: "error",
            spanStart: Buffer.byteLength(proof.slice(0, proof.indexOf("\n"))),
          },
          ...(
            failsOnLastLine(mm0, proof) as {
              readonly diagnostics: readonly object[];
            }
          ).diagnostics.filter(() => extra.length > 0),
        ],
        ok: false,
      });

    compile.mockImplementationOnce(unfinished());
    const half = mountExercise(await compileExercise(fitch()));
    await until(() => markState(half) === "unfinished");
    expect(squiggles(half)).toEqual([]);

    // Beside a real mistake the mistake is shown on its line, and the mark
    // stays as it was: it says the proof is begun and not right, and does
    // not flicker as mistakes come and go.
    compile.mockImplementationOnce(unfinished({}));
    const wrong = mountExercise(await compileExercise(fitch()));
    await until(() => squiggles(wrong).length > 0);
    expect(markState(wrong)).toBe("unfinished");
    expect(squiggles(wrong)).toEqual([
      ["the rule does not apply", "a       :ax"],
    ]);

    // Saying nothing about correctness, it stands under terse feedback too.
    compile.mockImplementationOnce(unfinished());
    const terse = mountExercise(await compileExercise(fitch()), {
      options: { feedback: "terse" },
    });
    await until(() => markState(terse) === "unfinished");

    // An untouched proof is idle, as every untouched exercise is.
    compile.mockImplementationOnce(() => ({
      diagnostics: [
        {
          error: "EmptyProofBlock",
          message: "proof block is empty",
          severity: "error",
        },
      ],
      ok: false,
    }));
    const empty = mountExercise(
      await compileExercise(fitch("", `${GOAL}\n----\n`)),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(markState(empty)).toBe("idle");
  });

  test("a rule's restriction names the name, in code type (#394)", async () => {
    compile.mockImplementationOnce((mm0: string, proof: string) => {
      const failed = failsOnLastLine(mm0, proof) as {
        readonly diagnostics: readonly object[];
      };
      return {
        diagnostics: failed.diagnostics.map((one) => ({
          ...one,
          detail: {
            firstAssigned: "a",
            firstBound: true,
            kind: "dep_violation",
            secondAssigned: "F a",
            secondBound: false,
          },
          error: "DepViolation",
          message:
            "binder assignments violate the rule's dependency constraints",
          rule: "imp_elim",
        })),
        ok: false,
      };
    });
    const mounted = mountExercise(await compileExercise(fitch()));

    await until(() => squiggles(mounted).length > 0);

    expect(squiggles(mounted)).toEqual([
      ["The name a does not meet imp_elim's restriction.", "a       :ax"],
    ]);
    // No rule shape: the line fits the rule, and breaks its condition.
    const view = editorOf(mounted);
    const drawn: HTMLElement[] = [];
    forEachDiagnostic(view.state, (diagnostic) => {
      const rendered = diagnostic.renderMessage?.(view);
      if (rendered instanceof HTMLElement) {
        drawn.push(rendered);
      }
    });
    expect(drawn[0]?.querySelector("code.problem-name")?.textContent).toBe(
      "a",
    );
    expect(drawn[0]?.querySelector(".rule-shape")).toBeNull();
  });

  test("terse feedback withholds the underline, not the verdict", async () => {
    compile.mockImplementationOnce(failsOnLastLine);
    const calls = compile.mock.calls.length;
    const mounted = mountExercise(await compileExercise(fitch()), {
      options: { feedback: "terse" },
    });

    await until(() => compile.mock.calls.length > calls);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(markState(mounted)).toBe("unfinished");
    expect(diagnosticCount(editorOf(mounted).state)).toBe(0);
  });

  test("a compiler that throws is reported at the top of the text", async () => {
    compile.mockImplementationOnce(() => {
      throw new Error("wasm trap");
    });
    const mounted = mountExercise(await compileExercise(fitch()));

    await until(() => squiggles(mounted).length > 0);

    expect(squiggles(mounted).map(([message]) => message)).toEqual([
      "The proof engine couldn't read this proof — check for unexpected characters.",
    ]);
    expect(markState(mounted)).toBe("unfinished");
  });
});
