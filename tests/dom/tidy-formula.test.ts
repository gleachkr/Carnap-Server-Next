import { describe, expect, test } from "bun:test";
import { EditorView } from "@codemirror/view";
import { dom, domDocument } from "../helpers/dom";
import {
  compileExercise,
  mountExercise,
  typeInto,
  until,
} from "./mount-exercise";
import { mockProofCompiler } from "./proof-compiler-mock";
import { toolbarButton } from "./tree-widget";

/**
 * Shift-Alt-F (gh #1): the formula being typed, rewritten as Carnap reads it.
 * The host-level key is tested on a bare host, for an input and a
 * contenteditable field alike; the line editors' key through the Fitch
 * editor, over Calgary, whose ASCII spellings are what the key is for.
 */

await mockProofCompiler();

const { FORMULA_FIELD_ATTRIBUTE, mountTidyFormula } = await import(
  "../../src/client/components/tidy-formula"
);
await import("../../src/client/components/carnap-aufbau-proof-fitch-v1");
await import("../../src/client/components/carnap-aufbau-proof-tree-v1");

interface Press {
  readonly altKey?: boolean;
  readonly code?: string;
  readonly ctrlKey?: boolean;
  readonly key: string;
  readonly shiftKey?: boolean;
}

const TIDY: Press = { altKey: true, code: "KeyF", key: "F", shiftKey: true };

function press(target: Element, init: Press): KeyboardEvent {
  const event = new dom.window.KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

/** A shadow host holding one field, the key mounted over it. */
function host(field: HTMLElement) {
  const element = domDocument.createElement("div");
  domDocument.body.appendChild(element);
  const root = element.attachShadow({ mode: "open" });
  root.appendChild(field);
  const inputs: string[] = [];
  field.addEventListener("input", () => {
    inputs.push(
      field instanceof dom.window.HTMLInputElement
        ? (field as HTMLInputElement).value
        : (field.textContent ?? ""),
    );
  });
  mountTidyFormula(element, (text) =>
    text.includes("->") ? text.replaceAll("->", "→").trim() : null,
  );
  return { inputs };
}

function formulaInput(value: string): HTMLInputElement {
  const input = domDocument.createElement("input");
  input.setAttribute(FORMULA_FIELD_ATTRIBUTE, "");
  input.value = value;
  return input;
}

describe("mountTidyFormula", () => {
  test("rewrites a formula field's text as a typed edit, and keeps the key", () => {
    const input = formulaInput("P -> Q ");
    const { inputs } = host(input);
    let reached = false;
    input.addEventListener("keydown", () => {
      reached = true;
    });

    const event = press(input, TIDY);

    expect(input.value).toBe("P → Q");
    expect(inputs).toEqual(["P → Q"]);
    expect(event.defaultPrevented).toBe(true);
    expect(reached).toBe(false);
  });

  test("rewrites a contenteditable field the same way", () => {
    const span = domDocument.createElement("span");
    span.setAttribute(FORMULA_FIELD_ATTRIBUTE, "");
    span.setAttribute("contenteditable", "true");
    span.textContent = "a -> b";
    const { inputs } = host(span);

    press(span, TIDY);

    expect(span.textContent).toBe("a → b");
    expect(inputs).toEqual(["a → b"]);
  });

  test("reads the letter off the physical key where Option types another", () => {
    const input = formulaInput("P -> Q");
    host(input);

    press(input, { ...TIDY, key: "Ï" });

    expect(input.value).toBe("P → Q");
  });

  test("leaves a formula that does not read as it was, and still takes the key", () => {
    const input = formulaInput("P &");
    const { inputs } = host(input);

    const event = press(input, TIDY);

    expect(input.value).toBe("P &");
    expect(inputs).toEqual([]);
    expect(event.defaultPrevented).toBe(true);
  });

  test("lets the key by in a field that holds no formula, and other chords anywhere", () => {
    const plain = domDocument.createElement("input");
    plain.value = "P -> Q";
    host(plain);
    expect(press(plain, TIDY).defaultPrevented).toBe(false);
    expect(plain.value).toBe("P -> Q");

    const input = formulaInput("P -> Q");
    host(input);
    // Alt-F alone, and AltGr's Ctrl-Alt.
    expect(press(input, { ...TIDY, shiftKey: false }).defaultPrevented).toBe(
      false,
    );
    expect(press(input, { ...TIDY, ctrlKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(input.value).toBe("P -> Q");
  });
});

describe("Shift-Alt-F in the Fitch editor", () => {
  const STARTER = ["P -> Q   :AS", "P   :AS", "Q   :->E 1 2"].join("\n");

  async function mounted() {
    const fixture = await compileExercise(
      `:::aufbau-proof-fitch{system="forallx-calgary" id="t1"}\nProve it.\n\ntheorem g: $ P -> Q ; P ⊢ Q $\n----\n${STARTER}\n:::`,
    );
    const exercise = mountExercise(fixture);
    await until(() => exercise.root.querySelector(".cm-editor") !== null);
    const view = EditorView.findFromDOM(
      exercise.root.querySelector(".cm-editor") as HTMLElement,
    );
    if (view === null) {
      throw new Error("no editor");
    }
    return view;
  }

  test("rewrites the formula on the caret's line, and leaves its justification", async () => {
    const view = await mounted();
    view.dispatch({ selection: { anchor: 2 } });

    press(view.contentDOM, TIDY);

    expect(view.state.doc.toString()).toBe(
      // The justification keeps its column.
      ["P → Q    :AS", "P   :AS", "Q   :->E 1 2"].join("\n"),
    );
  });

  test("rewrites every line the selection touches, in one undoable step", async () => {
    const view = await mounted();
    view.dispatch({
      changes: { from: 0, insert: "~~P -> Q", to: "P -> Q".length },
      selection: { anchor: 0, head: view.state.doc.length },
    });

    press(view.contentDOM, TIDY);

    expect(view.state.doc.line(1).text).toBe("¬¬P → Q    :AS");
    expect(view.state.doc.line(3).text).toBe("Q   :->E 1 2");
  });
});

describe("Shift-Alt-F in the proof tree editor", () => {
  test("rewrites a node's sequent, and the goal's fixed field takes no key", async () => {
    const fixture = await compileExercise(
      `:::aufbau-proof-tree{system="forallx-calgary" id="t2"}\nProve it.\n\ntheorem g: $ P -> Q ; P ⊢ Q $\n:::`,
    );
    const exercise = mountExercise(fixture);
    await until(
      () => exercise.root.querySelector('[role="treeitem"]') !== null,
    );

    toolbarButton(exercise, "Add premise").click();
    const premise = exercise.root.querySelector(
      `[${FORMULA_FIELD_ATTRIBUTE}]`,
    ) as HTMLElement;
    typeInto(premise, "P; P -> Q :|-: P -> Q");

    press(premise, TIDY);

    expect(premise.textContent).toBe("P; P → Q ⊢ P → Q");
    // Only the premise is a formula field: the goal is fixed.
    expect(
      exercise.root.querySelectorAll(`[${FORMULA_FIELD_ATTRIBUTE}]`),
    ).toHaveLength(1);
  });
});
