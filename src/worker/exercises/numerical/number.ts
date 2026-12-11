/**
 * The numbers a numerical question reads: whole numbers, decimals, and
 * fractions of whole numbers. They are kept as fractions, so that `0.3` and
 * `3/10` are the same number and a tolerance is never off by a rounding.
 */

interface Fraction {
  readonly denominator: bigint;
  readonly numerator: bigint;
}

/** Longer than any number a student means, and short enough to be cheap. */
export const NUMBER_MAX_LENGTH = 64;

/** What counts as a number, with `point` matching the decimal mark. */
const pattern = (point: string): string =>
  String.raw`\s*[+\-−]?\s*(?:\d+\s*\/\s*0*[1-9]\d*|\d+|\d*${point}\d+)\s*`;

const NUMBER = new RegExp(`^(?:${pattern(String.raw`\.`)})$`);

/**
 * What a reader of `locale` may type, for the answer field's `pattern`. Where
 * numbers are written with a decimal comma, a comma will do as well as a
 * point. Elsewhere it is refused, because `1,024` would be read as one and a
 * bit by a reader who means a thousand.
 *
 * Browsers compile a `pattern` with the `v` flag, so it has to read the same
 * under that.
 */
export function numberPattern(locale: string): string {
  const comma = new Intl.NumberFormat(locale)
    .formatToParts(0.5)
    .some((part) => part.type === "decimal" && part.value === ",");

  return pattern(comma ? "[.,]" : String.raw`\.`);
}

/**
 * Read a student's number. The field has already refused a comma from a reader
 * who does not write decimals with one, so one that gets this far is a decimal
 * comma, and a grade never depends on a language.
 */
export function parseAnswer(text: string): Fraction | null {
  return parseNumber(text.replace(",", "."));
}

/** Read a number written with a decimal point, as a lesson's source has it. */
export function parseNumber(text: string): Fraction | null {
  if (text.length > NUMBER_MAX_LENGTH || !NUMBER.test(text)) {
    return null;
  }

  const digits = text.replaceAll(/[\s+\-−]/g, "");
  const sign = /[-−]/.test(text) ? -1n : 1n;

  if (digits.includes("/")) {
    const [numerator = "", denominator = ""] = digits.split("/");

    return {
      denominator: BigInt(denominator),
      numerator: sign * BigInt(numerator),
    };
  }

  const [whole = "", decimals = ""] = digits.split(".");

  return {
    denominator: 10n ** BigInt(decimals.length),
    numerator: sign * BigInt(whole + decimals),
  };
}

/** Whether two numbers are no further apart than `tolerance`. */
export function within(
  left: Fraction,
  right: Fraction,
  tolerance: Fraction,
): boolean {
  const difference =
    left.numerator * right.denominator - right.numerator * left.denominator;
  const distance = difference < 0n ? -difference : difference;

  return (
    distance * tolerance.denominator <=
    tolerance.numerator * left.denominator * right.denominator
  );
}

export const ZERO: Fraction = { denominator: 1n, numerator: 0n };
