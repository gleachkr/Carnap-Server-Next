/**
 * What a line of a Lemmon proof cites, worked out against the rule it cites it
 * for: the lines that supply the rule's premises, and what the line then
 * depends on.
 *
 * A rule that discharges an assumption wants the assumption cited beside the
 * line proved from it. Lemmon cites it just before (`3,10 CP`); Goldfarb puts
 * it in square brackets (`[3](10) D`). Either will do in any system, and so
 * will the same lines in another order, as in the old Carnap: which is the
 * assumption, and which rests on it, can be told from the lines.
 */

import type { RuleCitationShape } from "../../exercise-kit/proof/citation-shapes";
import type { LemmonJustification } from "./lines";

export type LemmonCitationCode =
  | "bad_reference"
  | "nothing_to_discharge"
  | "not_an_assumption"
  | "not_flagged"
  | "unknown_reference"
  | "wrong_citation_count"
  | "wrong_discharge_count";

export interface LemmonCitationProblem {
  readonly code: LemmonCitationCode;
  readonly params: Readonly<Record<string, string>>;
}

/** What a citation asks of the line it cites. */
export interface CitedLine {
  readonly dependencies: readonly number[];
  /** What a rule may discharge: an assumption, or a line by the theory's
   *  flagged rule, which is one too. */
  readonly hypothesis: "assumed" | "flagged" | null;
}

/** The rule cited, and how. */
export interface CitedRule {
  /** What it discharges: an assumption, or a flagged line. */
  readonly discharges: "assumed" | "flagged";
  /** As the student wrote it. */
  readonly name: string;
  /** `undefined` where nothing is known of it but its name. */
  readonly shape: RuleCitationShape | undefined;
}

export interface LemmonCitations {
  /**
   * What the line should depend on, and what its rule discharges; `null`
   * where the citations are not in order, so there is no saying.
   */
  readonly dependencies: {
    readonly discharged: ReadonlySet<number>;
    readonly inherited: ReadonlySet<number>;
  } | null;
  /** The lines that supply the rule's premises, in its order. */
  readonly premises: readonly number[];
  readonly problems: readonly LemmonCitationProblem[];
}

/** A rule whose signature says nothing of discharge takes its citations as
 *  they stand, and how many it needs is the engine's to say. Where it does
 *  discharge, the engine is handed fewer lines than the student cites, so the
 *  count is checked here. */
export function readCitations(
  justification: LemmonJustification | null,
  rule: CitedRule,
  lines: readonly CitedLine[],
): LemmonCitations {
  const problems: LemmonCitationProblem[] = [];
  const numbered = (tokens: readonly string[]): number[] =>
    tokens.flatMap((token) => {
      const number = /^\d+$/.test(token) ? Number(token) : null;

      if (number !== null && number >= 1 && number <= lines.length) {
        return [number];
      }
      problems.push({
        code: number === null ? "bad_reference" : "unknown_reference",
        params: { token },
      });
      return [];
    });

  const bracketed = numbered(justification?.discharged ?? []);
  const cited = numbered(justification?.references ?? []);

  if (problems.length > 0) {
    return { dependencies: null, premises: cited, problems };
  }

  const dependenciesOf = (number: number): readonly number[] =>
    lines[number - 1]?.dependencies ?? [];
  const refused = (
    code: LemmonCitationCode,
    params: Readonly<Record<string, string>> = {},
  ): LemmonCitations => ({
    dependencies: null,
    premises: cited,
    problems: [{ code, params: { ...params, rule: rule.name } }],
  });

  const { shape } = rule;
  const discharging =
    shape?.slots.filter((slot) => slot.kind === "range").length ?? 0;

  if (shape === undefined || discharging === 0) {
    return bracketed.length > 0
      ? refused("nothing_to_discharge")
      : {
          dependencies: {
            discharged: new Set(),
            inherited: new Set(cited.flatMap(dependenciesOf)),
          },
          premises: cited,
          problems,
        };
  }

  const inBrackets = bracketed.length > 0;

  if (inBrackets) {
    if (
      bracketed.length !== discharging ||
      cited.length !== shape.premiseCount
    ) {
      return refused("wrong_discharge_count", {
        discharged: `${discharging}`,
        lines: `${shape.premiseCount}`,
      });
    }
  } else if (cited.length !== shape.premiseCount + discharging) {
    return refused("wrong_citation_count", {
      lines: `${shape.premiseCount + discharging}`,
    });
  }

  const premises: number[] = [];
  const discharged = new Set<number>();
  const inherited = new Set<number>();

  for (const [index, places] of arrange(
    shape,
    inBrackets ? bracketed : null,
    cited,
    (assumption) => lines[assumption - 1]?.hypothesis === rule.discharges,
    (line, assumption) => dependenciesOf(line).includes(assumption),
  ).entries()) {
    const slot = shape.slots[index];
    const { assumption } = places;

    if (assumption !== null) {
      discharged.add(assumption);

      if (lines[assumption - 1]?.hypothesis !== rule.discharges) {
        problems.push({
          code:
            rule.discharges === "flagged"
              ? "not_flagged"
              : "not_an_assumption",
          params: { rule: rule.name, token: `${assumption}` },
        });
      }
    }

    for (const [at, number] of places.lines.entries()) {
      premises[slot?.premises[at] ?? 0] = number;

      for (const dependency of dependenciesOf(number)) {
        if (dependency !== assumption) {
          inherited.add(dependency);
        }
      }
    }
  }

  return {
    dependencies: problems.length > 0 ? null : { discharged, inherited },
    premises,
    problems,
  };
}

/** What is cited for one slot of a rule: an assumption it discharges, if it
 *  discharges one, and the lines for its premises. */
interface Places {
  readonly assumption: number | null;
  readonly lines: readonly number[];
}

/**
 * Put the lines cited in a rule's slots: in the order written if that makes
 * sense of them, or else in the first order that does. It makes sense where
 * what is discharged may be, and the lines proved from it depend on it. Where
 * none does they are left as written, for the problems with that to be said.
 */
function arrange(
  shape: RuleCitationShape,
  /** The lines in brackets, which are what is discharged; `null` where the
   *  assumptions are among the lines cited. */
  bracketed: readonly number[] | null,
  cited: readonly number[],
  mayDischarge: (assumption: number) => boolean,
  restsOn: (line: number, assumption: number) => boolean,
): readonly Places[] {
  const fill = (
    at: number,
    assumptions: readonly number[],
    lines: readonly number[],
  ): readonly Places[] | null => {
    const slot = shape.slots[at];

    if (slot === undefined) {
      return [];
    }

    const heads =
      slot.kind === "line"
        ? [{ assumption: null, assumptions, lines }]
        : taken(1, bracketed === null ? lines : assumptions).flatMap(
            ({ left, out: [assumption] }) =>
              assumption === undefined || !mayDischarge(assumption)
                ? []
                : bracketed === null
                  ? [{ assumption, assumptions, lines: left }]
                  : [{ assumption, assumptions: left, lines }],
          );

    for (const head of heads) {
      for (const { left, out } of taken(slot.premises.length, head.lines)) {
        if (
          head.assumption === null ||
          out.every((line) => restsOn(line, head.assumption ?? 0))
        ) {
          const rest = fill(at + 1, head.assumptions, left);
          if (rest !== null) {
            return [{ assumption: head.assumption, lines: out }, ...rest];
          }
        }
      }
    }

    return null;
  };

  const arranged = fill(0, bracketed ?? [], cited);
  if (arranged !== null) {
    return arranged;
  }

  const rest = cited.values();
  const assumptions = bracketed === null ? rest : bracketed.values();
  return shape.slots.map((slot) => ({
    assumption:
      slot.kind === "range" ? (assumptions.next().value ?? 0) : null,
    lines: slot.premises.map(() => rest.next().value ?? 0),
  }));
}

/** Each way to take `count` of `numbers` in some order, earlier ones first,
 *  with what it leaves. */
function taken(
  count: number,
  numbers: readonly number[],
): readonly {
  readonly left: readonly number[];
  readonly out: readonly number[];
}[] {
  return count === 0
    ? [{ left: numbers, out: [] }]
    : numbers.flatMap((number, index) =>
        taken(
          count - 1,
          numbers.filter((_, at) => at !== index),
        ).map((rest) => ({
          left: rest.left,
          out: [number, ...rest.out],
        })),
      );
}
