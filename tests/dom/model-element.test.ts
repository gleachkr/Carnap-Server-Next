import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { compileCarnapMarkdown } from "../../src/worker/application/content/compiler";
import { exerciseHydrationForArtifact } from "../../src/worker/application/content/renderer";
import type { ExerciseManifestItem } from "../../src/worker/domain/content";
import { exerciseActionsHtml } from "../../src/worker/exercise-kit/actions";
import { CORRECTNESS_MARK_CLASS } from "../../src/worker/exercise-kit/correctness-mark";
import { renderModelElement } from "../../src/worker/exercises/model/read-only-view";
import type {
  ModelAnswerData,
  ModelPublicData,
} from "../../src/worker/exercises/model/types";
import { i18nFor } from "../../src/worker/i18n";
import { adoptShadowRoots, dom, domDocument } from "../helpers/dom";
import { FIXED_ARITY_SPEC_SOURCE } from "../helpers/fixed-arity-language";
import {
  checkStatus,
  compileExercise,
  type MountedExercise as Mounted,
  markState,
  mountExercise,
  statusText,
} from "./mount-exercise";

/**
 * `<carnap-model>`'s side of the widget: that it enables the fields, keeps the
 * constant and function controls in step with the domain, warns about a field it
 * cannot read, mirrors the model into the form, and grades it locally.
 *
 * This is the one test that holds the *duplication* the design accepts: the
 * server renders each field's markup as a string and the element rebuilds two of
 * them with DOM calls, so a class or `data-` name changing on one side and not
 * the other is a real failure mode. Nothing else would catch it.
 */

// After `helpers/dom` has installed the globals, so `extends HTMLElement`
// resolves and `register` lands in the window the fixtures are built in.
await import("../../src/client/components/carnap-model-v1");

function modelExercise(body: string, attrs = "#m1") {
  return compileExercise(`::::model{${attrs}}\n${body}\n::::`);
}

function rowFor(root: ShadowRoot, key: string): HTMLElement {
  const row = root.querySelector<HTMLElement>(
    `.model-row[data-field="${key}"]`,
  );

  if (row === null) {
    throw new Error(`No row for field ${key}.`);
  }

  return row;
}

function valueControl(
  root: ShadowRoot,
  key: string,
): HTMLInputElement | HTMLSelectElement {
  const control = rowFor(root, key).querySelector<
    HTMLInputElement | HTMLSelectElement
  >('[data-role="value"]');

  if (control === null) {
    throw new Error(`No control for field ${key}.`);
  }

  return control;
}

/** Type into a text field, the way an edit reaches the element. */
function type(control: HTMLInputElement | HTMLSelectElement, value: string) {
  control.value = value;
  control.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
}

function choose(control: HTMLSelectElement, value: string) {
  control.value = value;
  control.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
}

function answerOf(mounted: Mounted): ModelAnswerData {
  return JSON.parse(mounted.answerData.value) as ModelAnswerData;
}

function clickCheck(mounted: Mounted): void {
  const button = mounted.element.querySelector<HTMLButtonElement>(
    "button.model-check",
  );

  if (button === null) {
    throw new Error("No Check button.");
  }

  button.click();
}

describe("upgrading", () => {
  test("the fields come alive and the busy flag goes", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x), G(a)"));

    expect(mounted.element.dataset.enhanced).toBe("true");
    expect(
      mounted.root.querySelector("fieldset")?.hasAttribute("aria-busy"),
    ).toBe(false);
    expect(valueControl(mounted.root, "domain").disabled).toBe(false);
    expect(valueControl(mounted.root, "relation F/1").disabled).toBe(false);
  });

  test("the answer is mirrored into the form on connect", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x)"));

    // Carnap seeds the domain with `0`, so an untouched exercise already has a
    // model in it — a one-element domain and an empty extension.
    expect(answerOf(mounted)).toEqual({
      domain: "0",
      fields: { "relation F/1": "" },
    });
  });

  test("a locked given stays inert", async () => {
    const mounted = mountExercise(
      await modelExercise(
        "- AxF(x)\n| Domain : 0,1",
        '#m1 options="strictGivens"',
      ),
    );

    expect(valueControl(mounted.root, "domain").disabled).toBe(true);
    expect(valueControl(mounted.root, "relation F/1").disabled).toBe(false);
  });
});

describe("the domain drives the other fields", () => {
  test("a constant's options follow the domain", async () => {
    const mounted = mountExercise(await modelExercise("- F(a)"));
    const constant = valueControl(
      mounted.root,
      "constant a/0",
    ) as unknown as HTMLSelectElement;

    expect(constant.options.length).toBe(1);

    type(valueControl(mounted.root, "domain"), "0,1,2");

    expect(Array.from(constant.options).map((o) => o.value)).toEqual([
      "0",
      "1",
      "2",
    ]);
  });

  test("a chosen constant survives a widening of the domain", async () => {
    const mounted = mountExercise(await modelExercise("- F(a)"));

    type(valueControl(mounted.root, "domain"), "0,1,2");
    choose(
      valueControl(mounted.root, "constant a/0") as HTMLSelectElement,
      "2",
    );
    type(valueControl(mounted.root, "domain"), "0,1,2,3");

    expect(answerOf(mounted).fields["constant a/0"]).toBe("2");
  });

  test("a constant outside a narrowed domain falls back inside it", async () => {
    const mounted = mountExercise(await modelExercise("- F(a)"));

    type(valueControl(mounted.root, "domain"), "0,1,2");
    choose(
      valueControl(mounted.root, "constant a/0") as HTMLSelectElement,
      "2",
    );
    type(valueControl(mounted.root, "domain"), "0,1");

    // Never a value the model could not interpret.
    expect(answerOf(mounted).fields["constant a/0"]).toBe("0");
  });

  test("a function gets one control per argument tuple", async () => {
    const mounted = mountExercise(await modelExercise("- Axf(x) = x"));
    const table = () =>
      rowFor(mounted.root, "function f/1").querySelectorAll(
        "select[data-argument]",
      );

    expect(table().length).toBe(1);

    type(valueControl(mounted.root, "domain"), "0,1,2");

    expect(table().length).toBe(3);
    expect(
      Array.from(table()).map(
        (s) => (s as HTMLSelectElement).dataset.argument,
      ),
    ).toEqual(["0", "1", "2"]);
  });

  test("a binary function's table is the whole square", async () => {
    const mounted = mountExercise(
      await modelExercise("- AxAyf(x,y) = f(y,x)"),
    );

    type(valueControl(mounted.root, "domain"), "0,1");

    const args = Array.from(
      rowFor(
        mounted.root,
        "function f/2",
      ).querySelectorAll<HTMLSelectElement>("select[data-argument]"),
    ).map((select) => select.dataset.argument);

    expect(args).toEqual(["0,0", "0,1", "1,0", "1,1"]);
  });

  test("a rebuilt binary table is the same square the server renders", async () => {
    const mounted = mountExercise(
      await modelExercise("- AxAyf(x,y) = f(y,x)"),
    );

    type(valueControl(mounted.root, "domain"), "0,1");

    const table = rowFor(mounted.root, "function f/2").querySelector("table");

    expect(
      Array.from(
        table?.querySelectorAll<HTMLElement>('th[scope="col"]') ?? [],
      ).map((th) => th.textContent),
    ).toEqual(["0", "1"]);
    expect(
      Array.from(
        table?.querySelectorAll<HTMLElement>('th[scope="row"]') ?? [],
      ).map((th) => th.textContent),
    ).toEqual(["0,_", "1,_"]);
    // One cell per column, and the argument each stands for is the pair its
    // axes name.
    expect(
      Array.from(
        table?.querySelectorAll<HTMLTableRowElement>("tbody tr") ?? [],
      ).map((tr) =>
        Array.from(tr.querySelectorAll<HTMLSelectElement>("td select")).map(
          (select) => select.dataset.argument,
        ),
      ),
    ).toEqual([
      ["0,0", "0,1"],
      ["1,0", "1,1"],
    ]);
  });

  test("a rebuilt unary table has no header column either", async () => {
    const mounted = mountExercise(await modelExercise("- Axf(x) = x"));

    type(valueControl(mounted.root, "domain"), "0,1,2");

    const table = rowFor(mounted.root, "function f/1").querySelector("table");

    expect(
      Array.from(
        table?.querySelectorAll<HTMLElement>('th[scope="col"]') ?? [],
      ).map((th) => th.textContent),
    ).toEqual(["0", "1", "2"]);
    expect(table?.querySelectorAll('th[scope="row"]').length).toBe(0);
    // The corner cell goes with the header column, or the values would sit one
    // place to the right of the arguments they answer to.
    expect(table?.querySelectorAll("thead td").length).toBe(0);
  });

  test("a function serializes to the spelling Carnap stores", async () => {
    const mounted = mountExercise(await modelExercise("- Axf(x) = x"));

    type(valueControl(mounted.root, "domain"), "0,1");

    const selects = Array.from(
      rowFor(
        mounted.root,
        "function f/1",
      ).querySelectorAll<HTMLSelectElement>("select[data-argument]"),
    );

    choose(selects[0] as HTMLSelectElement, "1");
    choose(selects[1] as HTMLSelectElement, "0");

    // The value table is an editor over this string, not a different format —
    // which is what lets an author write the same thing in a given.
    expect(answerOf(mounted).fields["function f/1"]).toBe("[0;1],[1;0]");
  });

  test("choices already made survive a function's rebuild", async () => {
    const mounted = mountExercise(await modelExercise("- Axf(x) = x"));

    type(valueControl(mounted.root, "domain"), "0,1");

    const first = rowFor(
      mounted.root,
      "function f/1",
    ).querySelector<HTMLSelectElement>('select[data-argument="0"]');

    choose(first as HTMLSelectElement, "1");
    type(valueControl(mounted.root, "domain"), "0,1,2");

    expect(answerOf(mounted).fields["function f/1"]).toContain("[0;1]");
  });

  test("a seeded function row is what the answer carries, and survives a rebuild", async () => {
    const mounted = mountExercise(
      await modelExercise("- Axf(x) = x\n| Domain : 0,1\n| f(_) : [0;1]"),
    );

    // The given is the model the exercise starts from: an untouched widget
    // records it, rather than a table of first elements.
    expect(answerOf(mounted).fields["function f/1"]).toBe("[0;1],[1;0]");

    type(valueControl(mounted.root, "domain"), "0,1,2");

    expect(answerOf(mounted).fields["function f/1"]).toBe(
      "[0;1],[1;0],[2;0]",
    );
  });

  test("strictGivens locks the rows a function's given names, and no others", async () => {
    const mounted = mountExercise(
      await modelExercise(
        "- Axf(x) = x\n| Domain : 0,1\n| f(_) : [0;1]",
        '#m2 options="strictGivens"',
      ),
    );
    const cells = () =>
      Array.from(
        rowFor(
          mounted.root,
          "function f/1",
        ).querySelectorAll<HTMLSelectElement>("select[data-argument]"),
      );

    expect(cells().map((select) => select.disabled)).toEqual([true, false]);

    // The lock has to survive the rebuild the domain drives, or widening the
    // domain would hand the student the row the exercise fixed.
    type(valueControl(mounted.root, "domain"), "0,1,2");

    expect(cells().map((select) => select.disabled)).toEqual([
      true,
      false,
      false,
    ]);
    expect(cells()[0]?.value).toBe("1");
  });

  test("an unreadable domain leaves the dependent controls alone", async () => {
    const mounted = mountExercise(await modelExercise("- F(a)"));

    type(valueControl(mounted.root, "domain"), "0,1,2");
    type(valueControl(mounted.root, "domain"), "0,x");

    // Rebuilding against a domain that does not parse would empty the select.
    expect(
      (
        valueControl(
          mounted.root,
          "constant a/0",
        ) as unknown as HTMLSelectElement
      ).options.length,
    ).toBe(3);
  });
});

describe("warnings", () => {
  test("a field that will not read is marked, and unmarked when fixed", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x)"));
    const warning = () =>
      rowFor(mounted.root, "relation F/1").querySelector<HTMLElement>(
        '[data-role="warning"]',
      );

    expect(warning()?.textContent).toBe("");

    type(valueControl(mounted.root, "relation F/1"), "[0,1]");

    // A 2-tuple in a one-place extension.
    expect(warning()?.textContent).toBe("⚠");
    expect(warning()?.getAttribute("title")).toBe(
      "This value cannot be read.",
    );

    type(valueControl(mounted.root, "relation F/1"), "0");

    expect(warning()?.textContent).toBe("");
    expect(warning()?.hasAttribute("title")).toBe(false);
  });

  test("an empty extension is not a warning", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x)"));

    // The empty relation is a perfectly good interpretation.
    expect(
      rowFor(mounted.root, "relation F/1").querySelector<HTMLElement>(
        '[data-role="warning"]',
      )?.textContent,
    ).toBe("");
  });
});

describe("the local Check", () => {
  test("agrees with the server on a model that works", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x), ExG(x)"));

    type(valueControl(mounted.root, "domain"), "0,1");
    type(valueControl(mounted.root, "relation F/1"), "0,1");
    type(valueControl(mounted.root, "relation G/1"), "1");
    clickCheck(mounted);

    expect(statusText(mounted)).toBe(
      "This model does everything the exercise asks.",
    );
    expect(checkStatus(mounted)?.dataset.state).toBe("correct");
  });

  test("names the formulas that came out wrong", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x)"));

    type(valueControl(mounted.root, "domain"), "0,1");
    type(valueControl(mounted.root, "relation F/1"), "0");
    clickCheck(mounted);

    expect(statusText(mounted)).toBe(
      "Not all formulas are true in this model. Take another look at: ∀xF(x).",
    );
  });

  test("reports an unreadable model rather than judging it", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x)"));

    type(valueControl(mounted.root, "domain"), "");
    clickCheck(mounted);

    expect(statusText(mounted)).toBe("The domain cannot be empty.");
  });

  test("an edit clears the last verdict", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x)"));

    clickCheck(mounted);
    expect(statusText(mounted)).not.toBe("");

    type(valueControl(mounted.root, "relation F/1"), "0");

    expect(statusText(mounted)).toBe("");
  });

  test("check=off offers no button", async () => {
    const mounted = mountExercise(
      await modelExercise("- AxF(x)", '#m1 check="off"'),
    );

    expect(mounted.element.querySelector("button.model-check")).toBeNull();
  });

  test('feedback="none" takes the button and refuses the mark', async () => {
    const answer = { domain: "0", fields: { "relation F/1": "0" } };
    // A correct model, so the mark would go green if anything let it.
    const withFeedback = mountExercise(await modelExercise("- AxF(x)"), {
      priorAnswer: answer,
    });
    const sealed = mountExercise(await modelExercise("- AxF(x)"), {
      options: {
        feedback: "none",
      },
      priorAnswer: answer,
    });

    clickCheck(withFeedback);
    expect(markState(withFeedback)).toBe("ok");

    expect(sealed.element.querySelector("button.model-check")).toBeNull();
    expect(markState(sealed)).toBe("idle");
  });

  /**
   * The reported bug, in miniature. The server correctly withheld an exam's
   * evaluation and the widget then wrote `ok` over the same element — one mark
   * in the light DOM, and the widget touched it last. So the refusal lives in
   * the base class, where a widget cannot route around it by forgetting.
   */
  test("a widget that asks for a green check under none still does not get one", async () => {
    const sealed = mountExercise(await modelExercise("- AxF(x)"), {
      options: {
        feedback: "none",
      },
    });
    const element = sealed.element as unknown as {
      setMark(state: string, title?: string): void;
    };

    element.setMark("ok");
    expect(markState(sealed)).toBe("idle");

    element.setMark("working");
    expect(markState(sealed)).toBe("idle");

    // Not a verdict: a proof engine that will not load is a malfunction, and a
    // student staring at a dead widget should still be told.
    element.setMark("error", "Could not load the proof engine.");
    expect(markState(sealed)).toBe("error");
  });

  /**
   * The same refusal on the preview path, which reaches the widget by the other
   * channel: a document-scoped hydration table rather than a payload inside the
   * form. It used to carry no `feedback` at all, so an author who wrote
   * `feedback="none"` was handed a green tick by the very page they were
   * checking the setting on.
   */
  test("a preview honours the authored feedback", async () => {
    const compiled = await compileCarnapMarkdown(
      '::::model{#m1 feedback="none"}\n- AxF(x)\n::::',
    );

    if (!compiled.ok) {
      throw new Error("compile failed");
    }

    const i18n = i18nFor("en");
    const item = compiled.artifact.manifest[0] as ExerciseManifestItem;
    // The server's own table, not a hand-written stand-in: the point of the test
    // is that what the preview page emits carries the setting.
    const table = domDocument.createElement("script");

    table.setAttribute("data-exercise-hydration-map", "");
    table.type = "application/json";
    table.textContent = JSON.stringify(
      exerciseHydrationForArtifact(compiled.artifact, i18n),
    );
    domDocument.body.append(table);

    const host = domDocument.createElement("div");

    host.innerHTML = renderModelElement(
      item.publicData as unknown as ModelPublicData,
      {
        component: "carnap-model",
        componentVersion: "1",
        exerciseId: "m1",
        exerciseKind: "model@1",
        heading: { level: 2, number: 1 },
        i18n,
        title: null,
      },
      // A preview has no form and so no per-element payload — the table above is
      // the only thing telling this widget anything.
      exerciseActionsHtml(i18n, { slotted: true }),
    );
    adoptShadowRoots(host);
    domDocument.body.append(host);

    const element = host.querySelector("carnap-model") as unknown as {
      setMark(state: string): void;
    };

    element.setMark("ok");

    expect(
      host.querySelector<HTMLElement>(`.${CORRECTNESS_MARK_CLASS}`)?.dataset
        .state,
    ).toBe("idle");

    table.remove();
    host.remove();
  });
});

describe("restoring a prior answer", () => {
  test("text fields and the domain come back", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x)"), {
      priorAnswer: {
        domain: "0,1,2",
        fields: { "relation F/1": "0,1,2" },
      },
    });

    expect(valueControl(mounted.root, "domain").value).toBe("0,1,2");
    expect(valueControl(mounted.root, "relation F/1").value).toBe("0,1,2");
    expect(answerOf(mounted)).toEqual({
      domain: "0,1,2",
      fields: { "relation F/1": "0,1,2" },
    });
  });

  test("a function's table comes back from its serialized form", async () => {
    const mounted = mountExercise(await modelExercise("- Axf(x) = x"), {
      priorAnswer: {
        domain: "0,1",
        fields: { "function f/1": "[0;1],[1;0]" },
      },
    });

    // The table has to be rebuilt for the restored domain first, or there is
    // nowhere to put the second row's value.
    expect(answerOf(mounted).fields["function f/1"]).toBe("[0;1],[1;0]");
  });

  test("a constant's choice comes back", async () => {
    const mounted = mountExercise(await modelExercise("- F(a)"), {
      priorAnswer: {
        domain: "0,1,2",
        fields: { "constant a/0": "2", "relation F/1": "" },
      },
    });

    expect(answerOf(mounted).fields["constant a/0"]).toBe("2");
  });
});

describe("a free variable", () => {
  /** A document-local language whose formulas may have free variables. */
  function openExercise(body: string) {
    const language = FIXED_ARITY_SPEC_SOURCE.replace(
      "--| @syntax lint closed-sentences\n",
      "",
    );

    return compileExercise(
      `:::aufbau-mm0{name="open"}\n${language}:::\n\n::::model{#fv system="open"}\n${body}\n::::`,
    );
  }

  test("its options follow the domain, as a constant's do", async () => {
    const mounted = mountExercise(await openExercise("- Red(x)"));
    const variable = valueControl(
      mounted.root,
      "variable x/0",
    ) as unknown as HTMLSelectElement;

    type(valueControl(mounted.root, "domain"), "0,1,2");
    choose(variable, "2");

    expect(Array.from(variable.options).map((o) => o.value)).toEqual([
      "0",
      "1",
      "2",
    ]);
    expect(answerOf(mounted).fields["variable x/0"]).toBe("2");
  });

  test("the local Check evaluates at the chosen value", async () => {
    const mounted = mountExercise(await openExercise("- Red(x)"));

    type(valueControl(mounted.root, "domain"), "0,1");
    type(valueControl(mounted.root, "relation Red/1"), "1");
    choose(
      valueControl(mounted.root, "variable x/0") as HTMLSelectElement,
      "0",
    );
    clickCheck(mounted);

    expect(checkStatus(mounted)?.dataset.state).not.toBe("correct");

    choose(
      valueControl(mounted.root, "variable x/0") as HTMLSelectElement,
      "1",
    );
    clickCheck(mounted);

    expect(checkStatus(mounted)?.dataset.state).toBe("correct");
  });
});

describe("a playground", () => {
  const sentencesBox = (mounted: Mounted) => {
    const box = mounted.root.querySelector<HTMLInputElement>(
      '[data-role="sentences"]',
    );

    if (box === null) {
      throw new Error("No sentences box.");
    }

    return box;
  };
  const previewText = (mounted: Mounted) =>
    mounted.root.querySelector<HTMLElement>('[data-role="preview"]');
  const keys = (mounted: Mounted) =>
    Array.from(mounted.root.querySelectorAll<HTMLElement>(".model-row")).map(
      (row) => row.dataset.field,
    );

  test("the sentence box comes alive and the answer carries it", async () => {
    const mounted = mountExercise(
      await modelExercise("Make it so.", "#pg playground"),
    );

    expect(sentencesBox(mounted).disabled).toBe(false);
    expect(answerOf(mounted)).toEqual({
      domain: "0",
      fields: {},
      sentences: "",
    });
  });

  test("typing a sentence brings in the fields it needs, and drops them again", async () => {
    const mounted = mountExercise(
      await modelExercise("Make it so.", "#pg playground"),
    );

    expect(keys(mounted)).toEqual(["domain"]);

    type(sentencesBox(mounted), "ExG(x), H(a)");

    expect(keys(mounted)).toEqual([
      "domain",
      "relation G/1",
      "relation H/1",
      "constant a/0",
    ]);
    expect(answerOf(mounted).sentences).toBe("ExG(x), H(a)");
    expect(valueControl(mounted.root, "relation G/1").disabled).toBe(false);

    type(sentencesBox(mounted), "ExG(x)");

    expect(keys(mounted)).toEqual(["domain", "relation G/1"]);
  });

  test("a given's field is there before any sentence, and stays", async () => {
    const mounted = mountExercise(
      await modelExercise("Go.\n| F(_) : 1", "#pg playground"),
    );

    expect(keys(mounted)).toEqual(["domain", "relation F/1"]);
    expect(valueControl(mounted.root, "relation F/1").value).toBe("1");

    type(sentencesBox(mounted), "ExG(x)");
    type(sentencesBox(mounted), "");

    expect(keys(mounted)).toEqual(["domain", "relation F/1"]);
  });

  test("a new field's values survive another edit of the sentences", async () => {
    const mounted = mountExercise(
      await modelExercise("Make it so.", "#pg playground"),
    );

    type(sentencesBox(mounted), "ExG(x)");
    type(valueControl(mounted.root, "domain"), "0,1");
    type(valueControl(mounted.root, "relation G/1"), "1");
    type(sentencesBox(mounted), "ExG(x), H(a)");

    expect(answerOf(mounted).fields["relation G/1"]).toBe("1");
  });

  test("the preview reads the sentences back, and complains when it cannot", async () => {
    const mounted = mountExercise(
      await modelExercise("Make it so.", "#pg playground"),
    );
    const preview = () => previewText(mounted);

    expect(preview()?.textContent).toBe("");

    type(sentencesBox(mounted), "AxF(x)");

    expect(preview()?.textContent).toBe("Reads as ∀xF(x)");
    expect(preview()?.dataset.mood).toBeUndefined();

    type(sentencesBox(mounted), "AxF(x");

    expect(preview()?.dataset.mood).toBe("error");
    expect(preview()?.textContent).toContain("Could not read the sentence");
  });

  test("the rows are left alone while a sentence does not read", async () => {
    const mounted = mountExercise(
      await modelExercise("Make it so.", "#pg playground"),
    );

    type(sentencesBox(mounted), "ExG(x)");
    type(valueControl(mounted.root, "relation G/1"), "0");
    type(sentencesBox(mounted), "ExG(x");

    expect(keys(mounted)).toEqual(["domain", "relation G/1"]);
    expect(valueControl(mounted.root, "relation G/1").value).toBe("0");
  });

  test("Check judges the model against what was typed", async () => {
    const mounted = mountExercise(
      await modelExercise("Make it so.", "#pg playground"),
    );

    type(sentencesBox(mounted), "ExG(x)");
    clickCheck(mounted);

    expect(checkStatus(mounted)?.dataset.state).not.toBe("correct");

    type(valueControl(mounted.root, "relation G/1"), "0");
    clickCheck(mounted);

    expect(checkStatus(mounted)?.dataset.state).toBe("correct");
  });

  test("Check asks for a sentence when there is none", async () => {
    const mounted = mountExercise(
      await modelExercise("Make it so.", "#pg playground"),
    );

    clickCheck(mounted);

    expect(statusText(mounted)).toBe("Write at least one sentence.");
  });

  test("a prior answer restores the sentences and the fields they ask for", async () => {
    const mounted = mountExercise(
      await modelExercise("Make it so.", "#pg playground"),
      {
        priorAnswer: {
          domain: "0,1",
          fields: { "relation G/1": "1" },
          sentences: "ExG(x)",
        },
      },
    );

    expect(sentencesBox(mounted).value).toBe("ExG(x)");
    expect(valueControl(mounted.root, "relation G/1").value).toBe("1");
    expect(previewText(mounted)?.textContent).toBe("Reads as ∃xG(x)");
    expect(answerOf(mounted)).toEqual({
      domain: "0,1",
      fields: { "relation G/1": "1" },
      sentences: "ExG(x)",
    });
  });

  test("a locked playground refuses a symbol outside its vocabulary", async () => {
    const mounted = mountExercise(
      await modelExercise(
        "Go.\n| Domain : 0,1\n| F(_) : 0",
        '#pg playground options="strictGivens"',
      ),
    );

    type(sentencesBox(mounted), "ExG(x)");

    expect(previewText(mounted)?.dataset.mood).toBe("error");
    expect(previewText(mounted)?.textContent).toContain("G");
  });
});

describe("the (?) help", () => {
  // jsdom has the dialog element but not its modal methods.
  const proto = (
    dom.window as unknown as { HTMLDialogElement: typeof HTMLDialogElement }
  ).HTMLDialogElement.prototype;
  const saved = { showModal: proto.showModal };

  beforeAll(() => {
    proto.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  });

  afterAll(() => {
    Object.assign(proto, saved);
  });

  /** Open the panel the way a reader does, and read its paragraphs. */
  function openHelp(mounted: Mounted): string[] {
    const trigger = mounted.element.querySelector<HTMLButtonElement>(
      ".exercise-actions .help-trigger",
    );

    if (trigger === null) {
      throw new Error("No (?) button.");
    }

    trigger.click();

    const help = mounted.root.querySelector("dialog.help-dialog");

    expect(help?.hasAttribute("open")).toBe(true);
    // The model's one key is a playground's: Shift-Alt-F in its sentences.
    const playground =
      mounted.root.querySelector('[data-role="sentences"]') !== null;
    expect(
      [...(help?.querySelectorAll("kbd") ?? [])].map(
        (key) => key.textContent,
      ),
    ).toEqual(playground ? ["Shift-Alt-F"] : []);

    return [...(help?.querySelectorAll(".dialog-body > p") ?? [])].map(
      (paragraph) => paragraph.textContent ?? "",
    );
  }

  test("says how to fill in each kind of field the model has, and no other", async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x), G(a)"));

    expect(openHelp(mounted)).toEqual([
      "Type the domain as numbers separated by commas, such as 0,1,2.",
      "For a one-place predicate, type the elements it is true of in the same way, such as 0,2.",
      "Leave a predicate empty to make it true of nothing.",
      "Choose the element each name stands for.",
      "The lists and tables follow the domain as you change it.",
      "Check says whether the model does what the exercise asks, and if not, what is wrong.",
    ]);
  });

  test("a playground's help follows the fields its sentences bring in", async () => {
    const mounted = mountExercise(
      await modelExercise("Make it so.", "#pg playground"),
    );

    expect(openHelp(mounted)).toEqual([
      "Type your sentences first, separated by commas. A field appears below for each symbol they use.",
      "Type the domain as numbers separated by commas, such as 0,1,2.",
      "Check says whether the model does what the exercise asks, and if not, what is wrong.",
    ]);

    const box = mounted.root.querySelector<HTMLInputElement>(
      '[data-role="sentences"]',
    );
    if (box === null) {
      throw new Error("No sentences box.");
    }
    type(box, "ExG(x, a)");

    // The notation is shown on the model's own field, with a worked tuple.
    expect(openHelp(mounted)).toContain(
      "For a predicate of two or more places, type the tuples it is true of, each in brackets, with the elements in the order of its places. For example, [0,1] in G(_,_) makes it true of 0 in its first place and 1 in its second.",
    );
    // One panel, redrawn: not a second dialog beside the first.
    expect(mounted.root.querySelectorAll("dialog.help-dialog")).toHaveLength(
      1,
    );
  });

  test("reads a function's table on the model's own function", async () => {
    expect(
      openHelp(mountExercise(await modelExercise("- Axf(x) = x"))),
    ).toContain(
      "For a one-place function such as f(_), choose under each element the value it gives for that element.",
    );
    expect(
      openHelp(
        mountExercise(await modelExercise("- AxAyAzg(x,y,z) = g(z,y,x)")),
      ),
    ).toContain(
      "For a function of two or more places such as g(_,_,_), each row fixes the arguments before the last, and each column the last one. The cell in row 0,1,_ and column 2 is its value for 0,1,2.",
    );
  });

  test('says nothing of Check where feedback="none" offers none', async () => {
    const mounted = mountExercise(await modelExercise("- AxF(x)"), {
      options: { feedback: "none" },
    });

    expect(openHelp(mounted)).not.toContain(
      "Check says whether the model does what the exercise asks, and if not, what is wrong.",
    );
  });

  test("names the fields the exercise has filled in", async () => {
    const mounted = mountExercise(
      await modelExercise(
        "- AxF(x)\n| Domain : 0,1",
        '#m1 options="strictGivens"',
      ),
    );

    expect(openHelp(mounted)).toContain(
      "The exercise has filled in some fields for you, and those cannot be changed.",
    );
  });
});
