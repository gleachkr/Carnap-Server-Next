import { describe, expect, test } from "bun:test";

import { SCORE_SHAPES_SCRIPT } from "../../src/worker/web/layout-scripts";
import { dom, domDocument } from "../helpers/dom";

/**
 * The charts at the head of a gradebook. The server ships them as pictures;
 * a bar that shows only its own students exists once the script has run, so
 * it is the shell's own source, evaluated here in jsdom as a page evaluates
 * it.
 */
interface Fixture {
  readonly bars: readonly SVGElement[];
  readonly clear: HTMLButtonElement;
  readonly count: HTMLElement;
  readonly key: (bar: SVGElement | undefined, key: string) => void;
  readonly press: (target: Element | undefined) => void;
  readonly shown: () => readonly string[];
}

function bar(from: string, below: string): string {
  return `<g data-score-bar="" data-from="${from}" data-below="${below}"><title>…</title></g>`;
}

function fixture(): Fixture {
  // Only this file's fixture is cleared: the document is shared, and another
  // file's markup may be sitting in the body.
  for (const stale of domDocument.querySelectorAll("[data-shapes-fixture]")) {
    stale.remove();
  }

  const host = domDocument.createElement("div");
  const scores = [
    ["Ada", "1"],
    ["Ben", "0.8"],
    ["Chidi", "0.7999"],
    ["Dana", ""],
    ["Elif", "1.1"],
  ];

  host.setAttribute("data-shapes-fixture", "");
  host.innerHTML =
    '<table><thead><tr><th>Student</th><th>Midterm</th></tr><tr data-score-shapes="">' +
    '<th><span data-score-shapes-count="">5 students</span>' +
    '<button data-score-shapes-clear="" hidden type="button">Show everyone</button></th>' +
    `<td><svg data-score-shape="">${bar("", "")}${bar("0.7", "0.8")}${bar("0.8", "0.9")}${bar("0.9", "")}</svg></td>` +
    "</tr></thead><tbody>" +
    scores
      .map(
        ([name, score]) =>
          `<tr><td>${name}</td><td data-sort-value="${score}">…</td></tr>`,
      )
      .join("") +
    "</tbody></table>";
  domDocument.body.appendChild(host);

  new Function(SCORE_SHAPES_SCRIPT)();

  return {
    bars: Array.from(
      host.querySelectorAll("[data-score-bar]"),
    ) as unknown as readonly SVGElement[],
    clear: host.querySelector("button") as unknown as HTMLButtonElement,
    count: host.querySelector(
      "[data-score-shapes-count]",
    ) as unknown as HTMLElement,
    key: (target, key) => {
      target?.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { key }) as unknown as Event,
      );
    },
    press: (target) => {
      target?.dispatchEvent(
        new dom.window.MouseEvent("click") as unknown as Event,
      );
    },
    shown: () =>
      Array.from(host.querySelectorAll("tbody tr"))
        .filter((row) => !(row as unknown as HTMLElement).hidden)
        .map((row) => row.querySelector("td")?.textContent ?? ""),
  };
}

describe("score shapes", () => {
  test("a bar shows the students it counts, up to the next bar's edge", () => {
    const page = fixture();

    page.press(page.bars[1]);
    expect(page.shown()).toEqual(["Chidi"]);
    page.press(page.bars[2]);
    expect(page.shown()).toEqual(["Ben"]);
  });

  test("the highest bar takes extra credit with it", () => {
    const page = fixture();

    page.press(page.bars[3]);
    expect(page.shown()).toEqual(["Ada", "Elif"]);
  });

  test("the bar for nothing submitted shows those with no score", () => {
    const page = fixture();

    page.press(page.bars[0]);
    expect(page.shown()).toEqual(["Dana"]);
  });

  test("a second press, or Show everyone, brings the rest back", () => {
    const page = fixture();

    expect(page.clear.hidden).toBe(true);
    page.press(page.bars[0]);
    expect(page.bars[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(page.clear.hidden).toBe(false);
    expect(page.count.hidden).toBe(true);
    page.press(page.bars[0]);
    expect(page.shown()).toHaveLength(5);
    expect(page.bars[0]?.getAttribute("aria-pressed")).toBe("false");

    page.press(page.bars[1]);
    page.press(page.clear);
    expect(page.shown()).toHaveLength(5);
    expect(page.clear.hidden).toBe(true);
    expect(page.count.hidden).toBe(false);
    // The button has gone, so the keyboard is put back on the bar.
    expect(domDocument.activeElement as unknown).toBe(page.bars[1]);
  });

  test("pressing a bar stands the keyboard's pointer down until it moves", () => {
    const page = fixture();
    const standing = () =>
      page.bars.map((each) => each.hasAttribute("data-just-pressed"));

    page.bars[1]?.focus();
    page.key(page.bars[1], "Enter");
    expect(standing()).toEqual([false, true, false, false]);

    // Moving off it, and back.
    page.key(page.bars[1], "ArrowRight");
    page.key(page.bars[2], "ArrowLeft");
    expect(standing()).toEqual([false, false, false, false]);

    // Clearing the filter leaves no other mark on the bar.
    page.key(page.bars[1], "Enter");
    page.key(page.bars[1], "Enter");
    expect(page.shown()).toEqual(["Chidi"]);
    expect(standing()).toEqual([false, true, false, false]);
    page.key(page.bars[1], "Enter");
    expect(page.shown()).toHaveLength(5);
    expect(standing()).toEqual([false, false, false, false]);

    // With nowhere to move to, an arrow still asks where the keyboard is.
    page.bars[0]?.focus();
    page.key(page.bars[0], " ");
    page.key(page.bars[0], "ArrowLeft");
    expect(standing()).toEqual([false, false, false, false]);
  });

  test("a chart is one tab stop, and the arrows move along its bars", () => {
    const page = fixture();
    const stops = () =>
      page.bars.map((each) => each.getAttribute("tabindex"));

    expect(page.bars[0]?.getAttribute("role")).toBe("button");
    expect(stops()).toEqual(["0", "-1", "-1", "-1"]);
    page.bars[0]?.focus();
    page.key(page.bars[0], "ArrowRight");
    expect(stops()).toEqual(["-1", "0", "-1", "-1"]);
    page.key(page.bars[1], "Enter");
    expect(page.shown()).toEqual(["Chidi"]);
    page.key(page.bars[1], "ArrowLeft");
    page.key(page.bars[0], "ArrowLeft");
    expect(stops()).toEqual(["0", "-1", "-1", "-1"]);
  });
});
