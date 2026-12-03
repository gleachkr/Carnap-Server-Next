/**
 * The forms a timestamp is written in, each defined once.
 *
 * Browser scripts are strings built in TypeScript, so a format they share with
 * the server — or with each other — is interpolated from here rather than
 * spelled out again inside each one. Two spellings of one format are how the
 * same instant ends up written two ways on one page.
 */

/**
 * The reader's own clock, in full: "Jul 6, 2026, 3:19 PM". What a timestamp
 * from another year is written in — by the shell for a `<time>` element, and
 * by the exercise status line in a content document, which has no shell script
 * to lean on — and what a shortened one keeps as its tooltip.
 */
export const LOCAL_TIMESTAMP_FIELDS = {
  dateStyle: "medium",
  timeStyle: "short",
} as const satisfies Intl.DateTimeFormatOptions;

/**
 * A timestamp short of what the reader already knows: "3:19 PM" for an instant
 * in today, "Nov 28, 3:19 PM" for one in this year, and
 * `LOCAL_TIMESTAMP_FIELDS` for any other — which of the three is
 * {@link TIMESTAMP_REACH_SOURCE}'s to say. The month goes only with the day: a
 * bare day of the month reads as nothing.
 */
export const TODAY_TIMESTAMP_FIELDS = {
  timeStyle: "short",
} as const satisfies Intl.DateTimeFormatOptions;

export const THIS_YEAR_TIMESTAMP_FIELDS = {
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  month: "short",
} as const satisfies Intl.DateTimeFormatOptions;

/**
 * A day-only timestamp (`Time`'s `day`) in this year: "Nov 28". Another year's
 * keeps `dateStyle: "medium"`, and nothing is shortened to a bare time, since
 * the date is the whole of it.
 */
export const THIS_YEAR_DAY_FIELDS = {
  day: "numeric",
  month: "short",
} as const satisfies Intl.DateTimeFormatOptions;

/**
 * Browser-script source for `timestampReach(date, now)`: how much of an
 * instant the reader does not already know, by their own calendar —
 * `"today"`, `"thisYear"`, or `"other"`. One spelling of the rule, for every
 * script that shortens a timestamp to it, so the shell's `<time>` elements and
 * the exercise status line cannot come to disagree about what "today" means.
 */
export const TIMESTAMP_REACH_SOURCE = `function timestampReach(date, now) {
    if (date.getFullYear() !== now.getFullYear()) {
      return "other";
    }

    return date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate()
      ? "today"
      : "thisYear";
  }`;

/**
 * A timestamp with its zone named: "Aug 6, 2026, 11:24 PM UTC".
 *
 * For text the server writes before any reader's zone is known — a `<time>`
 * element's, a revision picker's option, the exercise status line's first
 * paint — and so writes in UTC, which it must then say. The picker's script
 * rewrites its options in the same fields and the reader's zone. To the
 * minute, because the day alone describes a revision without always telling
 * two apart: an author who saves twice before lunch and names neither would get
 * two options reading alike.
 *
 * Spelled out field by field because `dateStyle`/`timeStyle` cannot be combined
 * with `timeZoneName`.
 */
export const ZONED_TIMESTAMP_FIELDS = {
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  month: "short",
  timeZoneName: "short",
  year: "numeric",
} as const satisfies Intl.DateTimeFormatOptions;

/**
 * An instant to the minute in UTC, zone named — what a reader without
 * JavaScript keeps. Anything unparseable is returned as it came.
 */
export function utcTimestampText(timestamp: string, locale: string): string {
  const instant = new Date(timestamp);

  if (Number.isNaN(instant.getTime())) {
    return timestamp;
  }

  return new Intl.DateTimeFormat(locale, {
    ...ZONED_TIMESTAMP_FIELDS,
    timeZone: "UTC",
  }).format(instant);
}
