import { describe, expect, test } from "bun:test";
import { type DOMWindow, JSDOM, VirtualConsole } from "jsdom";

import { CLIPBOARD_SCRIPT } from "../../src/worker/web/layout-scripts";

/**
 * The shell's copy buttons: a copy field's button copies its input and says
 * so in its own label; an icon action carries its text and says so beside the
 * glyph, which a label swap would have erased. Both are announced.
 */
function render(body: string, writeText: (text: string) => Promise<void>) {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><body>${body}</body></html>`,
    {
      runScripts: "outside-only",
      url: "https://carnap.test/content",
      virtualConsole: new VirtualConsole(),
    },
  );

  Object.defineProperty(dom.window.navigator, "clipboard", {
    value: { writeText },
  });
  (dom.window as unknown as { eval(code: string): void }).eval(
    CLIPBOARD_SCRIPT,
  );

  return dom.window;
}

async function click(window: DOMWindow, selector: string): Promise<void> {
  window.document
    .querySelector(selector)
    ?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  // The handler awaits the clipboard before it reports.
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const ICON =
  '<button aria-label="Copy a link" class="icon-button" data-copy-text="[Logic](item:abc)" type="button"><svg></svg></button>';
const FIELD =
  '<div class="copy-field"><input id="f" readonly value="https://carnap.test/x"/><button class="secondary" data-copy-target="f" type="button">Copy</button></div>';

describe("clipboard script", () => {
  test("an icon action copies its own text and keeps its glyph", async () => {
    const copied: string[] = [];
    const window = render(ICON, async (text) => {
      copied.push(text);
    });

    await click(window, "button");

    const button = window.document.querySelector("button");

    expect(copied).toEqual(["[Logic](item:abc)"]);
    expect(button?.querySelector("svg")).not.toBeNull();
    expect(button?.getAttribute("data-copy-feedback")).toBe("Copied");
    expect(
      window.document.querySelector('[role="status"]')?.textContent,
    ).toBe("Copied");
  });

  test("a copy field's button copies the input and says so in its label", async () => {
    const copied: string[] = [];
    const window = render(FIELD, async (text) => {
      copied.push(text);
    });

    await click(window, "button");

    expect(copied).toEqual(["https://carnap.test/x"]);
    expect(window.document.querySelector("button")?.textContent).toBe(
      "Copied",
    );
  });

  test("a copy button in a dialog speaks from the dialog, not the inert page", async () => {
    const window = render(`<dialog open>${FIELD}</dialog>`, async () => {});

    await click(window, "button");

    expect(
      window.document.querySelector('dialog [role="status"]')?.textContent,
    ).toBe("Copied");
    // The page keeps its own region, silent this time.
    expect(
      window.document.querySelector('body > [role="status"]')?.textContent,
    ).toBe("");
  });

  test("a refused clipboard is reported, not claimed", async () => {
    const window = render(ICON, async () => {
      throw new Error("denied");
    });

    // jsdom has no execCommand, so the fallback fails too.
    (
      window.document as unknown as { execCommand: () => boolean }
    ).execCommand = () => false;
    await click(window, "button");

    expect(
      window.document
        .querySelector("button")
        ?.getAttribute("data-copy-feedback"),
    ).toBe("Copy failed");
  });

  test("a page with nothing to copy gets no status region", () => {
    const window = render("<p>Nothing here</p>", async () => {});

    expect(window.document.querySelector('[role="status"]')).toBeNull();
  });
});
