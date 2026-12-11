import { ATTEMPT_TIMER_SCRIPT } from "./assignment-scripts";
import { DOWNLOAD_ZONE_PARAM } from "./download";
import {
  LOCAL_TIMESTAMP_FIELDS,
  THIS_YEAR_DAY_FIELDS,
  THIS_YEAR_TIMESTAMP_FIELDS,
  TIMESTAMP_REACH_SOURCE,
  TODAY_TIMESTAMP_FIELDS,
  ZONED_TIMESTAMP_FIELDS,
} from "./timestamp-formats";
import {
  LAYOUT_UI_STRINGS_ATTRIBUTE,
  readStringsPrelude,
} from "./ui-strings";

/**
 * The app shell's progressive-enhancement scripts.
 *
 * They live here rather than beside the markup they enhance because
 * {@link ./script-assets} has to import them to build the served file, and the
 * layout has to import that file's URL — which through `layout.tsx` would be a
 * cycle. The same split `styles.ts` and `style-assets.ts` already make, and for
 * the same reason.
 *
 * Every one is an IIFE, which is what lets them be concatenated: each keeps its
 * own `S` binding from {@link readStringsPrelude}, so two scripts reading two
 * different payloads do not collide.
 *
 * None of them may assume they run during parse. They are loaded `defer`, so
 * the document — including the JSON payloads at the end of the body — is
 * complete before the first line executes.
 */

/**
 * `showModal`, holding the page behind the dialog still while it is open.
 *
 * A modal makes the page inert, not still: a wheel or a swipe over the
 * backdrop, or past the end of a tall dialog's own scroll, carries on and
 * scrolls the page underneath. Hiding the root's overflow holds it where it
 * was, and `scrollbar-gutter: stable` keeps a classic scrollbar's strip so the
 * page — fixed-position elements too — does not shift sideways into the room it
 * left. A page that does not scroll is left alone: there is nothing to hold,
 * and reserving a gutter it never had would shift it the other way.
 *
 * The exercises' help dialog does the same through the frames it sits in
 * (`holdPageStill` in `client/components/help-dialog.ts`). Interpolated into
 * each script that opens a modal, since each is its own IIFE.
 */
const SHOW_MODAL_HELD = `
  const showModalHeld = (dialog) => {
    dialog.showModal();

    const root = document.documentElement;
    const { overflowY } = getComputedStyle(root);

    if (
      overflowY === "hidden" ||
      overflowY === "clip" ||
      root.scrollHeight <= root.clientHeight
    ) {
      return;
    }

    const { overflow, scrollbarGutter } = root.style;
    root.style.overflow = "hidden";
    root.style.scrollbarGutter = "stable";

    dialog.addEventListener(
      "close",
      () => {
        root.style.overflow = overflow;
        root.style.scrollbarGutter = scrollbarGutter;
      },
      { once: true },
    );
  };`;

export const DIALOG_SCRIPT = `
(() => {
${SHOW_MODAL_HELD}

  // Click-outside-to-dismiss is not native to <dialog>. A modal paints its own
  // backdrop, so a click there targets the dialog element itself while a click
  // on the panel targets something inside it. The press has to have landed on
  // the backdrop too: a drag-select that starts in a field and ends past the
  // panel's edge reports the dialog as well, and closing on that would throw
  // away whatever had been typed into the form.
  let pressedOnBackdrop = false;

  document.addEventListener("pointerdown", (event) => {
    pressedOnBackdrop = event.target instanceof HTMLDialogElement;
  });

  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    if (event.target instanceof HTMLDialogElement) {
      if (pressedOnBackdrop) {
        event.target.close();
      }

      return;
    }

    const trigger = event.target.closest("[data-dialog-target]");

    if (!(trigger instanceof HTMLElement)) {
      return;
    }

    const targetId = trigger.dataset.dialogTarget;

    if (targetId === undefined) {
      return;
    }

    const dialog = document.getElementById(targetId);

    if (dialog instanceof HTMLDialogElement) {
      showModalHeld(dialog);
    }
  });
})();`;

export const CONFIRM_SUBMIT_SCRIPT = `
(() => {
${SHOW_MODAL_HELD}

  // A form naming a dialog in data-confirm-dialog does not submit on the
  // first attempt: the dialog opens in its place, and only its confirm
  // button — data-confirm-submit naming the form's id — sends the real
  // submission. Without JS the form posts directly, the same graceful
  // downgrade every enhancement here makes.
  document.addEventListener("submit", (event) => {
    const form = event.target;

    if (!(form instanceof HTMLFormElement)) {
      return;
    }

    const targetId = form.dataset.confirmDialog;

    if (targetId === undefined) {
      return;
    }

    const dialog = document.getElementById(targetId);

    if (!(dialog instanceof HTMLDialogElement)) {
      return;
    }

    event.preventDefault();
    showModalHeld(dialog);
  });

  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const button = event.target.closest("[data-confirm-submit]");

    if (!(button instanceof HTMLElement)) {
      return;
    }

    const form = document.getElementById(button.dataset.confirmSubmit || "");
    const dialog = button.closest("dialog");

    if (dialog instanceof HTMLDialogElement) {
      dialog.close();
    }

    if (form instanceof HTMLFormElement) {
      // submit(), not requestSubmit(): the interception above must not fire
      // a second time, and the browser already ran constraint validation
      // before the submit event this confirms was intercepted.
      form.submit();
    }
  });
})();`;

const CONTENT_FRAME_SCRIPT = `
(() => {
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin) {
      return;
    }

    const data = event.data;

    if (
      data === null ||
      typeof data !== "object" ||
      data.type !== "carnap:content-height"
    ) {
      return;
    }

    const height = Number(data.height);

    if (!Number.isFinite(height) || height <= 0 || height > 100000) {
      return;
    }

    // Matching event.source to the frame's window pins the message to the
    // frame that sent it: it disambiguates multiple content frames on one
    // page and ignores same-origin windows that are not ours.
    for (const frame of document.querySelectorAll("iframe.content-frame")) {
      if (
        frame instanceof HTMLIFrameElement &&
        frame.contentWindow === event.source
      ) {
        frame.style.height = Math.ceil(height) + "px";

        // The frame is now as tall as its document, so nothing inside it is
        // meant to scroll — but "as tall as" is an integer against a layout
        // that is not, and a sliver of scroll range is enough for the frame to
        // swallow a touch gesture that was meant for the page: on a phone the
        // first swipe in each direction spends itself inside the lesson and
        // the page under it does not move. Saying outright that the document
        // does not scroll costs nothing here, because this line only ever runs
        // on a frame that has just been sized to fit — there is never content
        // behind the edge it hides. It is also why this is done from script
        // rather than in the document's stylesheet: without JavaScript the
        // frame keeps its fallback height, and then scrolling inside it is the
        // only way to read past the first screen.
        const framed = frame.contentDocument;

        if (framed !== null) {
          framed.documentElement.style.overflow = "hidden";
        }
      }
    }
  });
})();`;

export const TIMESTAMP_DISPLAY_SCRIPT = `
(() => {
${readStringsPrelude(LAYOUT_UI_STRINGS_ATTRIBUTE)}

  // The page's language, not the browser's: once a reader has chosen a
  // language, the dates in front of them should be written in it. Undefined
  // falls back to the browser's own locale, which is the previous behaviour and
  // the right answer when no payload is present.
  const locale = S.locale || undefined;

  // A timestamp is written short of what the reader already knows, by their
  // own calendar (\`timestampReach\`): "3:19 PM" for an instant in today,
  // "Nov 28, 3:19 PM" for one in this year, and the full "Jul 6, 2026, 3:19 PM"
  // for any other. Whatever is left out stays reachable as a tooltip.
  //
  // Each form heads a ladder of shorter ones. A cell with a constrained width —
  // a stat cell in a summary strip (the display serif is large, so a long form
  // wraps and stretches the row), a record's value beside its label in a narrow
  // rail, a date column in a narrow table — is measured once fonts settle and
  // takes the longest rung that fits on one line, down to a bare numeric date.
  const now = new Date();
  const format = (fields) => new Intl.DateTimeFormat(locale, fields);
  const full = format(${JSON.stringify(LOCAL_TIMESTAMP_FIELDS)});
  const fullDay = format({ dateStyle: "medium" });
  const thisYearDay = [
    format(${JSON.stringify(THIS_YEAR_DAY_FIELDS)}),
    format({ day: "numeric", month: "numeric" }),
  ];
  // A day-only timestamp (\`Time\`'s \`day\`) is never cut to a bare time: the
  // date is the whole of it.
  const dayForms = {
    other: [
      fullDay,
      format({ day: "numeric", month: "short", year: "2-digit" }),
      format({ dateStyle: "short" }),
    ],
    thisYear: thisYearDay,
    today: thisYearDay,
  };
  const timedForms = {
    other: [full, ...dayForms.other],
    thisYear: [
      format(${JSON.stringify(THIS_YEAR_TIMESTAMP_FIELDS)}),
      ...thisYearDay,
    ],
    today: [format(${JSON.stringify(TODAY_TIMESTAMP_FIELDS)})],
  };
  // A weekday timestamp (\`Time\`'s \`weekday\`) leads with "Wed, Oct 28",
  // to the minute unless it is also day-only, and names the year only when it
  // is not this one. Pressed for room it gives up the weekday first and then
  // follows the plain ladder for its reach, so a due date keeps its hour as
  // long as the plain form would.
  const weekdayForm = (date, withTime) => {
    const fields = { day: "numeric", month: "short", weekday: "short" };

    if (date.getFullYear() !== now.getFullYear()) {
      fields.year = "numeric";
    }

    return format(
      withTime ? { ...fields, hour: "numeric", minute: "2-digit" } : fields,
    );
  };

  ${TIMESTAMP_REACH_SOURCE}

  const entries = [];

  for (const element of document.querySelectorAll("time[datetime]")) {
    const date = new Date(element.getAttribute("datetime"));

    if (Number.isNaN(date.getTime())) {
      continue;
    }

    entries.push({
      cell: element.closest(".summary-item dd, .fact-list dd, td"),
      date,
      day: element.hasAttribute("data-day"),
      element,
      reach: timestampReach(date, now),
      weekday: element.hasAttribute("data-weekday"),
    });
  }

  // The rows of a table column are read against each other, so the column is
  // the unit for the year: one row from another year gives every row its year,
  // and a column never reads "Dec 2" beside "Nov 14, 2025".
  const yearColumns = new Map();
  const tableOf = (cell) =>
    cell !== null && cell.tagName === "TD" ? cell.closest("table") : null;

  for (const { cell, reach } of entries) {
    const table = tableOf(cell);

    if (reach === "other" && table !== null) {
      yearColumns.set(
        table,
        (yearColumns.get(table) || new Set()).add(cell.cellIndex),
      );
    }
  }

  for (const entry of entries) {
    const table = tableOf(entry.cell);
    const reach =
      table !== null && yearColumns.get(table)?.has(entry.cell.cellIndex)
        ? "other"
        : entry.reach;

    const ladder = (entry.day ? dayForms : timedForms)[reach];

    entry.forms = entry.weekday
      ? [weekdayForm(entry.date, !entry.day), ...ladder]
      : ladder;
    // What a shortened form leaves out, kept for the tooltip.
    entry.whole = entry.weekday
      ? entry.forms[0].format(entry.date)
      : (entry.day ? fullDay : full).format(entry.date);
    show(entry, entry.forms[0].format(entry.date));
  }

  // Localized at once, so the server's UTC text does not linger; a cell that
  // needs to fit is refined once web fonts settle and measurement matches the
  // paint.
  function show(entry, text) {
    entry.element.textContent = text;

    if (text === entry.whole) {
      entry.element.removeAttribute("title");
    } else {
      entry.element.title = entry.whole;
    }
  }

  // How many of the reader's days off a date is, said the way the language
  // says it ("tomorrow", "in 2 days", "3 days ago"), within a fortnight either
  // side; past that the date says enough. Counted between midnights, so 11 PM
  // tonight is "today" however few hours remain, and rounded, so a day that a
  // clock change made 23 or 25 hours long still counts as one.
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const midnight = (date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const today = midnight(new Date());

  for (const element of document.querySelectorAll("[data-relative-day]")) {
    const date = new Date(element.getAttribute("data-relative-day"));

    if (Number.isNaN(date.getTime())) {
      continue;
    }

    const days = Math.round((midnight(date) - today) / 86400000);

    if (Math.abs(days) < 14) {
      element.textContent = relative.format(days, "day");
    }
  }

  const fit = () => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");

    if (context === null) {
      return;
    }

    for (const entry of entries) {
      if (entry.cell === null) {
        continue;
      }

      const style = getComputedStyle(entry.element);
      context.font =
        style.fontStyle +
        " " +
        style.fontWeight +
        " " +
        style.fontSize +
        " " +
        style.fontFamily;

      const cellStyle = getComputedStyle(entry.cell);
      const available =
        entry.cell.clientWidth -
        parseFloat(cellStyle.paddingLeft) -
        parseFloat(cellStyle.paddingRight);

      let text = entry.forms[entry.forms.length - 1].format(entry.date);

      for (const formatter of entry.forms) {
        const candidate = formatter.format(entry.date);

        if (context.measureText(candidate).width <= available) {
          text = candidate;
          break;
        }
      }

      show(entry, text);

      // The fitted form must not wrap back onto two lines: it was chosen to
      // fit the cell's current width, so pinning it to one line only ever
      // lets a column shrink, never overflow. (A summary strip's stylesheet
      // pins its own.)
      entry.element.style.whiteSpace = "nowrap";
    }
  };

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(fit);
  } else {
    fit();
  }
})();`;

/**
 * The one timestamp the shell cannot localize as a `<time>` element: a
 * `<select>` option's own text, which admits no child elements at all.
 *
 * So the server writes the label in UTC, tags the option with the instant it
 * came from and with the exact date text it used, and this rewrites that
 * substring in the reader's zone — the rest of the label, an author's note that
 * may say anything, is left untouched. A reader with no script keeps the UTC
 * form, which is why the server names the zone there. Both write
 * `ZONED_TIMESTAMP_FIELDS`, so the substring the server wrote and the one this
 * writes over it are the same format in two zones.
 */
const REVISION_OPTION_SCRIPT = `
(() => {
${readStringsPrelude(LAYOUT_UI_STRINGS_ATTRIBUTE)}

  const locale = S.locale || undefined;
  const format = new Intl.DateTimeFormat(
    locale,
    ${JSON.stringify(ZONED_TIMESTAMP_FIELDS)},
  );

  for (const option of document.querySelectorAll("option[data-revision-time]")) {
    const date = new Date(option.dataset.revisionTime);
    const written = option.dataset.revisionTimeUtc;

    if (Number.isNaN(date.getTime()) || !written) {
      continue;
    }

    // Replaced through a function so a "$" in the formatted date could never be
    // read as a substitution pattern.
    option.textContent = option.textContent.replace(written, () =>
      format.format(date),
    );
  }
})();`;

const TIMESTAMP_INPUT_SCRIPT = `
(() => {
  const selector = "[data-timestamp-local]";

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  // To the minute, matching the control's default step. A seconds component
  // here would not merely be shown: it would be a step mismatch, and the
  // browser would refuse to submit a form whose date the reader never touched.
  function localDateTimeValue(date) {
    return date.getFullYear() +
      "-" + pad(date.getMonth() + 1) +
      "-" + pad(date.getDate()) +
      "T" + pad(date.getHours()) +
      ":" + pad(date.getMinutes());
  }

  function hiddenInputFor(control) {
    const name = control.dataset.timestampLocal;

    if (!name || control.form === null) {
      return null;
    }

    for (const candidate of control.form.querySelectorAll(
      "[data-timestamp-hidden]",
    )) {
      if (candidate.dataset.timestampHidden === name) {
        return candidate;
      }
    }

    return null;
  }

  function syncHidden(control) {
    const hidden = hiddenInputFor(control);

    if (hidden === null) {
      return;
    }

    if (control.value === "") {
      hidden.value = "";
      return;
    }

    const date = new Date(control.value);

    if (!Number.isNaN(date.getTime())) {
      hidden.value = date.toISOString();
    }
  }

  function initializeControl(control) {
    const hidden = hiddenInputFor(control);

    if (hidden !== null && hidden.value !== "") {
      const date = new Date(hidden.value);

      if (!Number.isNaN(date.getTime())) {
        control.value = localDateTimeValue(date);
      }
    }

    control.addEventListener("input", () => syncHidden(control));
  }

  for (const control of document.querySelectorAll(selector)) {
    initializeControl(control);
  }

  document.addEventListener("submit", (event) => {
    if (!(event.target instanceof HTMLFormElement)) {
      return;
    }

    for (const control of event.target.querySelectorAll(selector)) {
      syncHidden(control);
    }
  }, true);
})();`;

/**
 * A field only one answer to another question uses: required under that answer,
 * switched off under the others.
 *
 * The gate names the field it governs and the value that wants it
 * (`data-gates-field`, `data-gates-value`); the field is found by the same
 * `data-timestamp-local` name the mirroring above uses, so the pair needs no id
 * of its own. Grade and submitted-work visibility are the cases today — each
 * date matters only for "at the time below" — and the mechanism is worth its
 * handful of lines because the alternative is a label that calls a field
 * optional when it is sometimes required.
 *
 * The server renders the field plain: enabled, not required. Whoever has no
 * script keeps a field they can fill and a server that still refuses a schedule
 * with nothing to schedule, so this only ever adds the affordance. The typed
 * value is left alone when the field switches off, so flipping between answers
 * does not throw away a date the reader already chose.
 *
 * Exported for `tests/dom` — it is the only shell script whose behaviour is a
 * state machine rather than a formatting pass.
 */
export const GATED_FIELD_SCRIPT = `
(() => {
  for (const gate of document.querySelectorAll("[data-gates-field]")) {
    const name = gate.dataset.gatesField;
    const wanted = gate.dataset.gatesValue;

    if (!name || !gate.form) {
      continue;
    }

    const field = gate.form.querySelector(
      '[data-timestamp-local="' + name + '"]',
    );

    if (field === null) {
      continue;
    }

    const apply = () => {
      const wants = gate.value === wanted;
      field.disabled = !wants;
      field.required = wants;
    };

    gate.addEventListener("change", apply);
    apply();
  }
})();`;

/**
 * A note that follows a choice: one line per option, and the one belonging to
 * the selected option is the one on screen.
 *
 * The select names the group (`data-choice-notes`, the field's own name) and
 * each note says which option it belongs to (`data-choice-note` for the group,
 * `data-choice-value` for the option); they are matched inside the select's
 * own form, so a page carrying one of these dialogs per table row needs no ids
 * to keep them apart.
 *
 * Every line is server-rendered, with the stored answer's line visible and the
 * rest `hidden`. Whoever has no script reads the true state of the thing they
 * are looking at and simply does not see the others move — which is why the
 * notes are prose in the markup rather than strings in here, where no
 * translation reaches.
 */
const CHOICE_NOTE_SCRIPT = `
(() => {
  for (const select of document.querySelectorAll("select[data-choice-notes]")) {
    const group = select.dataset.choiceNotes;

    if (!group || !select.form) {
      continue;
    }

    const notes = select.form.querySelectorAll(
      '[data-choice-note="' + group + '"]',
    );

    if (notes.length === 0) {
      continue;
    }

    const apply = () => {
      for (const note of notes) {
        note.hidden = note.dataset.choiceValue !== select.value;
      }
    };

    select.addEventListener("change", apply);
    apply();
  }
})();`;

export const TIMEZONE_SCRIPT = `
(() => {
  // The reader's time zone, for the few requests whose answer names a time
  // the server writes rather than the browser: a login email's subject, and a
  // download's filename. The server has no clock of the reader's to go by, so
  // the zone rides along — in a hidden field, or as a link's query parameter.
  // With no script (or no Intl) nothing is sent and the server says UTC.
  let zone = "";

  try {
    zone = new Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return;
  }

  if (zone === "") {
    return;
  }

  for (const field of document.querySelectorAll("input[data-timezone-local]")) {
    field.value = zone;
  }

  for (const link of document.querySelectorAll("a[data-timezone-local]")) {
    const url = new URL(link.href);

    url.searchParams.set(${JSON.stringify(DOWNLOAD_ZONE_PARAM)}, zone);
    link.href = url.href;
  }
})();`;

export const CLIPBOARD_SCRIPT = `
(() => {
${readStringsPrelude(LAYOUT_UI_STRINGS_ATTRIBUTE)}

  // A copy button takes its text from the input it names (a copy field) or
  // carries it itself (an icon action on a table row, with no field to show).
  const TRIGGER = "[data-copy-target], [data-copy-text]";

  if (document.querySelector(TRIGGER) === null) {
    return;
  }

  // Said aloud as well as shown: a swapped button label is not announced, and
  // an icon button's feedback is drawn beside it, outside its name. Made up
  // front, because a live region added at the moment it speaks is not heard;
  // and one per dialog holding a copy button, because an open modal leaves
  // the page's own region inert, and an inert region says nothing.
  const regions = new Map();

  for (const scope of [document.body, ...document.querySelectorAll("dialog")]) {
    if (scope === document.body || scope.querySelector(TRIGGER) !== null) {
      const region = document.createElement("p");
      region.className = "visually-hidden";
      region.setAttribute("role", "status");
      scope.append(region);
      regions.set(scope, region);
    }
  }

  const fallbackCopy = (value) => {
    const scratch = document.createElement("textarea");
    scratch.className = "visually-hidden";
    scratch.readOnly = true;
    scratch.value = value;
    document.body.append(scratch);
    scratch.select();
    const ok = document.execCommand("copy");
    scratch.remove();
    return ok;
  };

  document.addEventListener("click", async (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const trigger = event.target.closest(TRIGGER);

    if (!(trigger instanceof HTMLButtonElement)) {
      return;
    }

    const text = trigger.dataset.copyText;
    const source =
      text === undefined
        ? document.getElementById(trigger.dataset.copyTarget ?? "")
        : null;

    if (text === undefined && !(source instanceof HTMLInputElement)) {
      return;
    }

    const value = text ?? source.value;

    const done = (ok) => {
      const message = ok
        ? S.copied || "Copied"
        : S.copyFailed || "Copy failed";

      const status =
        regions.get(trigger.closest("dialog")) ?? regions.get(document.body);

      status.textContent = message;
      window.setTimeout(() => {
        if (status.textContent === message) {
          status.textContent = "";
        }
      }, 1500);

      // A glyph has no words to swap, so the words ride beside it.
      if (trigger.classList.contains("icon-button")) {
        trigger.dataset.copyFeedback = message;
        window.setTimeout(() => {
          delete trigger.dataset.copyFeedback;
        }, 1500);
        return;
      }

      const original = trigger.dataset.copyLabel ?? trigger.textContent;
      trigger.dataset.copyLabel = original;
      trigger.textContent = message;
      window.setTimeout(() => {
        trigger.textContent = trigger.dataset.copyLabel ?? original;
      }, 1500);
    };

    try {
      await navigator.clipboard.writeText(value);
      done(true);
    } catch {
      if (source instanceof HTMLInputElement) {
        source.select();
        done(document.execCommand("copy"));
      } else {
        done(fallbackCopy(value));
        trigger.focus();
      }
    }
  });
})();`;

/**
 * The deep-link return page posts itself to the LMS the moment it renders.
 *
 * Folded in here rather than left inline on that one page: the shell is on
 * every page anyway, so guarding on the form's presence costs nothing and this
 * was the last inline script in the app.
 */
const LTI_DEEP_LINK_SCRIPT = `
(() => {
  const form = document.getElementById("lti-deep-link-return");

  if (form instanceof HTMLFormElement) {
    form.submit();
  }
})();`;

/**
 * Column sorting for the ledger tables, done here rather than by reloading the
 * page with the order in the URL: the rows are already on the screen, and a
 * round trip to put them in a different order is slower than reading them.
 *
 * The server marks the sortable headings (`data-sort`) and hands over any value
 * a column should be ordered by that is not its own text (`data-sort-value` on
 * the cell) — a role's rank, a due date's instant, a score's fraction. This
 * only compares them. An empty value means absent — no due date, nothing
 * submitted — and sorts after every real one while ascending, so reversing the
 * column collects them at the top.
 *
 * The heading arrives as plain text and leaves as a button: a reader with no
 * script sees no control, which is honest, since there would be nothing behind
 * it. `aria-sort` on the heading is what says which column is ordering the
 * table and which way — the triangle is the same thing in ink, and is hidden
 * from the accessibility tree rather than read out twice.
 */
export const TABLE_SORT_SCRIPT = `
(() => {
  const collator = new Intl.Collator(
    document.documentElement.lang || undefined,
  );

  function sortValue(row, index) {
    const cell = row.cells[index];

    if (!cell) {
      return "";
    }

    const override = cell.dataset.sortValue;

    return (override === undefined ? cell.textContent || "" : override).trim();
  }

  for (const table of document.querySelectorAll("table")) {
    const headings = Array.from(table.querySelectorAll("thead th[data-sort]"));
    const body = table.tBodies[0];

    if (headings.length === 0 || !body) {
      continue;
    }

    // The order the server sent, kept as the tiebreaker for every later sort:
    // rows that tie on the sorted column stay in the order they arrived in
    // (when they joined, when they were created) rather than in the order the
    // previous sort happened to leave them.
    const arrived = new Map(
      Array.from(body.rows).map((row, index) => [row, index]),
    );

    for (const heading of headings) {
      const button = document.createElement("button");

      button.type = "button";
      button.className = "column-sort";

      // The heading's own content becomes the control's, so the button is
      // named by the column and there is no second string to translate. A
      // control of the column's own (marked data-column-aside, a filter funnel)
      // stays outside it, after it: a button may not hold another.
      const aside = heading.querySelector(":scope > [data-column-aside]");

      while (heading.firstChild && heading.firstChild !== aside) {
        button.appendChild(heading.firstChild);
      }

      const mark = document.createElement("span");

      mark.className = "column-sort-mark";
      mark.setAttribute("aria-hidden", "true");
      button.appendChild(mark);
      heading.insertBefore(button, aside);

      button.addEventListener("click", () => {
        // One click sorts by this column; a second reverses it. Sorting a
        // different column starts that one over, ascending.
        const descending = heading.getAttribute("aria-sort") === "ascending";
        const direction = descending ? -1 : 1;
        const index = heading.cellIndex;
        const rows = Array.from(body.rows);
        const numeric = rows.every((row) => {
          const value = sortValue(row, index);

          return value === "" || !Number.isNaN(Number(value));
        });

        rows.sort((left, right) => {
          const first = sortValue(left, index);
          const second = sortValue(right, index);
          let ranked = 0;

          if (first === "" || second === "") {
            ranked = first === second ? 0 : first === "" ? 1 : -1;
          } else if (numeric) {
            ranked = Number(first) - Number(second);
          } else {
            ranked = collator.compare(first, second);
          }

          return direction * ranked || arrived.get(left) - arrived.get(right);
        });

        for (const row of rows) {
          body.appendChild(row);
        }

        for (const other of headings) {
          const otherMark = other.querySelector(".column-sort-mark");

          other.removeAttribute("aria-sort");

          if (otherMark) {
            otherMark.textContent = "";
          }
        }

        heading.setAttribute(
          "aria-sort",
          descending ? "descending" : "ascending",
        );
        mark.textContent = descending ? "▼" : "▲";
      });
    }
  }
})();`;

/**
 * The filter box over a long table: typing narrows it to the rows whose
 * text holds what was typed, ignoring case and accents, so "garcia" finds
 * García, by name or by address.
 *
 * A row's text is read once, before anything is hidden, and without its
 * controls: the buttons and the dialogs beside them say the same in every
 * row (an accommodation form's labels, an Archive button's name), and would
 * make a search for "time" or "archive" match them all.
 *
 * The field opens from its funnel, both in the heading of the column it
 * mostly searches (`TableFilterControl`). They ship `hidden` and are shown
 * here, for the same reason the sort headings ship as text: with no script
 * there is nothing behind them. Opening puts the cursor in the field;
 * closing, or Escape in it, empties the field and brings every row back, so a
 * closed filter never hides a row. The line saying no row matched is the
 * server's, in the reader's language; this only shows it.
 *
 * Exported for `tests/dom`.
 */
export const TABLE_FILTER_SCRIPT = `
(() => {
  const fold = (text) =>
    text.normalize("NFD").replace(/\\p{M}/gu, "").toLocaleLowerCase();

  for (const host of document.querySelectorAll("[data-table-filter]")) {
    const control = document.querySelector(
      '[data-table-filter-control="' + host.id + '"]',
    );
    const input = control && control.querySelector("input");
    const toggle = control && control.querySelector("button");
    const body = host.querySelector("tbody");
    const empty = host.querySelector("[data-table-filter-empty]");

    if (!input || !toggle || !body) {
      continue;
    }

    const texts = new Map(
      Array.from(body.rows).map((row) => {
        const copy = row.cloneNode(true);

        for (const aside of copy.querySelectorAll("button, dialog, [hidden]")) {
          aside.remove();
        }

        return [row, fold(copy.textContent || "")];
      }),
    );

    const apply = () => {
      const query = fold(input.value.trim());
      let shown = 0;

      for (const [row, text] of texts) {
        row.hidden = query !== "" && !text.includes(query);
        shown += row.hidden ? 0 : 1;
      }

      if (empty) {
        empty.hidden = shown > 0;
      }
    };

    const setOpen = (open) => {
      input.hidden = !open;
      toggle.setAttribute("aria-expanded", open ? "true" : "false");

      if (open) {
        input.focus();
      } else {
        input.value = "";
        apply();
      }
    };

    input.addEventListener("input", apply);
    toggle.addEventListener("click", () => setOpen(input.hidden));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        toggle.focus();
      }
    });
    control.hidden = false;
  }
})();`;

/**
 * The charts at the head of a gradebook (`ScoreShapesRow`): pressing a bar
 * shows only the students it counts, and pressing it again, or the row's own
 * "Show everyone", brings the rest back.
 *
 * A bar carries the scores it spans (`data-from` up to `data-below`, both
 * empty on the bar for students with no score), which are held against the
 * value each cell sorts by. Rows are hidden rather than removed, so sorting
 * while a bar is pressed sorts them all.
 *
 * A chart is one stop for the Tab key, and the arrow keys move along its
 * bars: a term's charts hold a hundred bars, between the headings and the
 * first student. Pressing a bar hides the pointer that says the keyboard is
 * on it (`data-just-pressed`) until the keyboard moves again: the bar is the
 * only one left undimmed, which says as much.
 *
 * Exported for `tests/dom`.
 */
export const SCORE_SHAPES_SCRIPT = `
(() => {
  for (const shapes of document.querySelectorAll("[data-score-shapes]")) {
    const table = shapes.closest("table");
    const body = table && table.tBodies[0];
    const count = shapes.querySelector("[data-score-shapes-count]");
    const clear = shapes.querySelector("[data-score-shapes-clear]");

    if (!body || !count || !clear) {
      continue;
    }

    let pressed = null;

    const counts = (bar, cell) => {
      const value = cell.dataset.sortValue;
      const { below, from } = bar.dataset;

      if (value === "" || from === "") {
        return value === from;
      }

      return (
        Number(value) >= Number(from) &&
        (below === "" || Number(value) < Number(below))
      );
    };

    const press = (bar) => {
      if (pressed) {
        pressed.setAttribute("aria-pressed", "false");
      }

      pressed = bar;

      if (bar) {
        bar.setAttribute("aria-pressed", "true");
      }

      const column = bar && bar.closest("td").cellIndex;

      for (const row of body.rows) {
        row.hidden = bar !== null && !counts(bar, row.cells[column]);
      }

      count.hidden = bar !== null;
      clear.hidden = bar === null;
    };

    clear.addEventListener("click", () => {
      const last = pressed;

      press(null);

      // The button has just gone, and the keyboard goes back to where the
      // choice was made.
      if (last) {
        last.focus();
      }
    });

    for (const shape of shapes.querySelectorAll("[data-score-shape]")) {
      const bars = Array.from(shape.querySelectorAll("[data-score-bar]"));

      bars.forEach((bar, index) => {
        const toggle = () => {
          press(bar === pressed ? null : bar);
          bar.toggleAttribute("data-just-pressed", bar === pressed);
        };
        const settle = () => bar.removeAttribute("data-just-pressed");

        bar.setAttribute("role", "button");
        bar.setAttribute("aria-pressed", "false");
        bar.setAttribute("tabindex", index === 0 ? "0" : "-1");
        bar.addEventListener("click", toggle);
        bar.addEventListener("blur", settle);
        bar.addEventListener("focus", () => {
          for (const other of bars) {
            other.setAttribute("tabindex", other === bar ? "0" : "-1");
          }
        });
        bar.addEventListener("keydown", (event) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];

          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            toggle();
          } else if (step !== undefined) {
            event.preventDefault();
            settle();

            const next = bars[index + step];

            if (next) {
              next.focus();
            }
          }
        });
      });
    }
  }
})();`;

/** Every shell script, in the order they were emitted when they were inline. */
export const SHELL_SCRIPT = [
  DIALOG_SCRIPT,
  CONFIRM_SUBMIT_SCRIPT,
  CONTENT_FRAME_SCRIPT,
  TIMESTAMP_DISPLAY_SCRIPT,
  // After the timestamps, which it rewrites in its own form.
  ATTEMPT_TIMER_SCRIPT,
  REVISION_OPTION_SCRIPT,
  TIMESTAMP_INPUT_SCRIPT,
  GATED_FIELD_SCRIPT,
  CHOICE_NOTE_SCRIPT,
  TIMEZONE_SCRIPT,
  CLIPBOARD_SCRIPT,
  TABLE_SORT_SCRIPT,
  TABLE_FILTER_SCRIPT,
  SCORE_SHAPES_SCRIPT,
  LTI_DEEP_LINK_SCRIPT,
].join("\n");
