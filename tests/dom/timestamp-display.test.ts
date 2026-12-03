import { describe, expect, test } from "bun:test";
import { JSDOM, VirtualConsole } from "jsdom";

import { TIMESTAMP_DISPLAY_SCRIPT } from "../../src/worker/web/layout-scripts";
import {
  LOCAL_TIMESTAMP_FIELDS,
  THIS_YEAR_DAY_FIELDS,
  THIS_YEAR_TIMESTAMP_FIELDS,
  TODAY_TIMESTAMP_FIELDS,
} from "../../src/worker/web/timestamp-formats";

/**
 * The shell's `<time>` text: short of what the reader already knows, by the
 * rule the exercise status line uses, with the full form kept as a tooltip and
 * a table column keeping the year for all its rows when one row needs it.
 *
 * Dates are built in the local zone, the zone the script reads them in, so
 * "today" here is the script's today.
 */
const now = new Date();
const today = new Date(
  now.getFullYear(),
  now.getMonth(),
  now.getDate(),
  // Earlier than now, unless the suite runs in the first minute of the day.
  Math.max(0, now.getHours() - 1),
);
// Another day of this year: New Year's Day, unless that is today.
const thisYear =
  now.getMonth() === 0 && now.getDate() === 1
    ? new Date(now.getFullYear(), 11, 31, 12)
    : new Date(now.getFullYear(), 0, 1, 12);
const lastYear = new Date(now.getFullYear() - 1, 5, 1, 12);

const written = (fields: Intl.DateTimeFormatOptions, date: Date) =>
  new Intl.DateTimeFormat(undefined, fields).format(date);
const full = (date: Date) => written(LOCAL_TIMESTAMP_FIELDS, date);

function render(body: string): Document {
  // jsdom has no canvas, so the width fitting stops at getContext; the forms
  // it starts from are what is under test here.
  const virtualConsole = new VirtualConsole();
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><body>${body}</body></html>`,
    { runScripts: "outside-only", virtualConsole },
  );

  (dom.window as unknown as { eval(code: string): void }).eval(
    TIMESTAMP_DISPLAY_SCRIPT,
  );

  return dom.window.document;
}

const time = (date: Date, attributes = "") =>
  `<time ${attributes} datetime="${date.toISOString()}"></time>`;

function shown(body: string): { text: string; title: string }[] {
  return [...render(body).querySelectorAll("time")].map((element) => ({
    text: element.textContent ?? "",
    title: element.getAttribute("title") ?? "",
  }));
}

describe("a timestamp outside a table", () => {
  test("drops the date for an instant in today, keeping it as a tooltip", () => {
    expect(shown(time(today))).toEqual([
      { text: written(TODAY_TIMESTAMP_FIELDS, today), title: full(today) },
    ]);
  });

  test("drops the year for one in this year", () => {
    expect(shown(time(thisYear))).toEqual([
      {
        text: written(THIS_YEAR_TIMESTAMP_FIELDS, thisYear),
        title: full(thisYear),
      },
    ]);
  });

  test("is written in full, with no tooltip, for one in another year", () => {
    expect(shown(time(lastYear))).toEqual([
      { text: full(lastYear), title: "" },
    ]);
  });

  test("a day-only one drops the year this year, but never the date", () => {
    const fullDay = (date: Date) => written({ dateStyle: "medium" }, date);

    expect(
      shown(
        `${time(today, "data-day")}${time(thisYear, "data-day")}${time(lastYear, "data-day")}`,
      ),
    ).toEqual([
      { text: written(THIS_YEAR_DAY_FIELDS, today), title: fullDay(today) },
      {
        text: written(THIS_YEAR_DAY_FIELDS, thisYear),
        title: fullDay(thisYear),
      },
      { text: fullDay(lastYear), title: "" },
    ]);
  });
});

describe("a timestamp in a table column", () => {
  const table = (...rows: Date[]) =>
    `<table><tbody>${rows
      .map((date) => `<tr><td>Item</td><td>${time(date)}</td></tr>`)
      .join("")}</tbody></table>`;

  test("is trimmed row by row while every row is from this year", () => {
    expect(shown(table(today, thisYear)).map(({ text }) => text)).toEqual([
      written(TODAY_TIMESTAMP_FIELDS, today),
      written(THIS_YEAR_TIMESTAMP_FIELDS, thisYear),
    ]);
  });

  test("keeps the year in every row when one row is from another year", () => {
    expect(
      shown(table(today, thisYear, lastYear)).map(({ text }) => text),
    ).toEqual([full(today), full(thisYear), full(lastYear)]);
  });

  test("leaves another column, and another table, to their own rows", () => {
    const body = `<table><tbody>
        <tr><td>${time(lastYear)}</td><td>${time(thisYear)}</td></tr>
      </tbody></table>${table(thisYear)}`;

    expect(shown(body).map(({ text }) => text)).toEqual([
      full(lastYear),
      written(THIS_YEAR_TIMESTAMP_FIELDS, thisYear),
      written(THIS_YEAR_TIMESTAMP_FIELDS, thisYear),
    ]);
  });
});
