import { describe, expect, test } from "bun:test";
import { JSDOM, VirtualConsole } from "jsdom";

import { DOWNLOAD_ZONE_PARAM } from "../../src/worker/web/download";
import { TIMEZONE_SCRIPT } from "../../src/worker/web/layout-scripts";

/**
 * The shell's timezone script: the reader's zone, sent with the requests whose
 * answer names a time the server writes — a login email's subject, through a
 * hidden field, and a download's filename, through the link's query string.
 */
function render(body: string): Document {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><body>${body}</body></html>`,
    {
      runScripts: "outside-only",
      url: "https://carnap.test/courses/c1",
      virtualConsole: new VirtualConsole(),
    },
  );

  (dom.window as unknown as { eval(code: string): void }).eval(
    TIMEZONE_SCRIPT,
  );

  return dom.window.document;
}

const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

describe("timezone script", () => {
  test("fills a marked field with the browser's zone", () => {
    const document = render(
      '<input data-timezone-local="" name="timezone" type="hidden" value=""/>',
    );

    expect(document.querySelector("input")?.value).toBe(zone);
  });

  test("adds the zone to a marked link, keeping its own query", () => {
    const document = render(
      '<a data-timezone-local="" href="/courses/c1/instructor/grades.csv?x=1">CSV</a><a href="/courses/c1">Course</a>',
    );
    const [marked, plain] = [...document.querySelectorAll("a")];
    const url = new URL(marked?.href ?? "");

    expect(url.pathname).toBe("/courses/c1/instructor/grades.csv");
    expect(url.searchParams.get("x")).toBe("1");
    expect(url.searchParams.get(DOWNLOAD_ZONE_PARAM)).toBe(zone);
    expect(plain?.getAttribute("href")).toBe("/courses/c1");
  });
});
