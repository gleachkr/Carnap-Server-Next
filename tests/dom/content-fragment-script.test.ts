import { describe, expect, test } from "bun:test";
import { type DOMWindow, JSDOM, VirtualConsole } from "jsdom";

import { CONTENT_FRAGMENT_SCRIPT } from "../../src/worker/web/content-document-scripts";

const LESSON = `<!doctype html><html lang="en"><head><base target="_top"></head><body>
  <p>A claim.<sup><a data-footnote-ref href="#fn-1" id="fnref-1">1</a></sup></p>
  <p><a class="lost" href="#nowhere">Nowhere</a> <a class="away" href="/other#fn-1">Away</a></p>
  <ol><li id="fn-1">The note. <a data-footnote-backref href="#fnref-1">↩</a></li></ol>
</body></html>`;

/** The lesson, in a frame or on its own, with the ids it has scrolled to. */
function lesson(where: "framed" | "standalone"): {
  readonly scrolled: string[];
  readonly window: DOMWindow;
} {
  const options = {
    runScripts: "outside-only",
    url: "https://carnap.test/lesson",
    virtualConsole: new VirtualConsole(),
  } as const;
  const dom = new JSDOM(LESSON, options);
  const scrolled: string[] = [];

  if (where === "framed") {
    Object.defineProperty(dom.window, "parent", {
      value: new JSDOM("", options).window,
    });
  }

  dom.window.Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.id);
  };
  (dom.window as unknown as { eval(code: string): void }).eval(
    CONTENT_FRAGMENT_SCRIPT,
  );

  return { scrolled, window: dom.window };
}

/** Click, and say whether the browser was left to follow the link itself. */
function click(
  window: DOMWindow,
  selector: string,
  init: MouseEventInit = {},
): boolean {
  const link = window.document.querySelector(selector);

  if (link === null) {
    throw new Error(`No ${selector}`);
  }

  return link.dispatchEvent(
    new window.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
}

describe("links within a framed lesson", () => {
  test("a footnote's marker goes to its note, and the note back again", () => {
    const { scrolled, window } = lesson("framed");

    expect(click(window, "[data-footnote-ref]")).toBe(false);
    expect(window.document.activeElement?.id).toBe("fn-1");

    expect(click(window, "[data-footnote-backref]")).toBe(false);
    expect(window.document.activeElement?.id).toBe("fnref-1");

    expect(scrolled).toEqual(["fn-1", "fnref-1"]);
  });

  test("every other link is the browser's to follow", () => {
    const { scrolled, window } = lesson("framed");

    expect(click(window, ".away")).toBe(true);
    expect(click(window, ".lost")).toBe(true);
    expect(click(window, "[data-footnote-ref]", { ctrlKey: true })).toBe(
      true,
    );
    expect(scrolled).toEqual([]);
  });

  test("a lesson on its own needs no help", () => {
    const { scrolled, window } = lesson("standalone");

    expect(click(window, "[data-footnote-ref]")).toBe(true);
    expect(scrolled).toEqual([]);
  });
});
