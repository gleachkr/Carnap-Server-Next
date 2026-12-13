/**
 * Side conditions: premises of a rule that a student never cites, which the
 * engine's proof search fills in before the proof is compiled. DOM-free, so
 * the editors, the tests and the scripts fill them the same way.
 *
 * A theory marks one with `@syntax role side-condition.<n>.<tactic>` on the
 * rule, `<n>` counting the rule's premises from 1. The tactic is the search
 * that fills it, named as the engine's placeholder is without its `?`:
 *
 *  - `exact`: one citation — a line in reach, or a rule with no premises
 *    (`exact?`). Hardegree's world conditions: the line `ch / i` that shows
 *    world `i` is in play.
 *  - `ref`: a line in reach and nothing else (`ref?`).
 *  - `auto`: a whole derivation, by any rules of the theory (`auto?`).
 *    Goldfarb's TF: the closed truth tree that makes a line follow from the
 *    lines it cites.
 *
 * The format writes the placeholder where the premise's citation goes, and
 * {@link fillTextSlots} (or a format's own rounds over its structured steps)
 * asks the search to fill it.
 */

/** The searches a side condition can name. */
const TACTICS = ["auto", "exact", "ref"] as const;

export type SearchTactic = (typeof TACTICS)[number];

/** One premise filled by search. */
export interface SideCondition {
  /** The premise, counting from 0. */
  readonly premise: number;
  readonly tactic: SearchTactic;
}

const SIDE_CONDITION = /^side-condition\.([1-9][0-9]*)\.([a-z]+)$/;

/** The side condition a rule role declares, or `null` if it declares none
 *  (or names a tactic there is no search for). */
export function sideConditionOf(role: string): SideCondition | null {
  const match = SIDE_CONDITION.exec(role);
  const tactic = TACTICS.find((one) => one === match?.[2]);

  return match === null || tactic === undefined
    ? null
    : { premise: Number(match[1]) - 1, tactic };
}

/** A rule's side conditions, by premise, from its roles. */
export function sideConditionsOf(
  roles: readonly string[],
): readonly SideCondition[] {
  return roles
    .flatMap((role) => sideConditionOf(role) ?? [])
    .sort((a, b) => a.premise - b.premise);
}

/** The placeholder a tactic's search fills: `exact?`, `auto?`, `ref?`. */
export function slotMarker(tactic: SearchTactic): string {
  return `${tactic}?`;
}

/** Whether a citation is a placeholder still waiting for its search. */
export function isSlot(citation: string): boolean {
  return TACTICS.some((tactic) => citation === slotMarker(tactic));
}

/** Where a placeholder stands in a proof text, as the language server
 *  counts: lines and UTF-16 characters from 0. */
export interface SlotPosition {
  readonly character: number;
  readonly line: number;
}

/** What one search made of a slot. */
export interface SlotSearch {
  /** What goes in the placeholder's place, or `null` if it found nothing. */
  readonly fill: string | null;
  /** Whether a search that found nothing ran out of alternatives, so that
   *  there is nothing to find, rather than being stopped by a limit. */
  readonly exhausted: boolean;
}

/** The search: what it puts in the placeholder `marker` at `at` of `proof`,
 *  against the theory `mm0`. */
export type SlotSearcher = (
  mm0: string,
  proof: string,
  at: SlotPosition,
  marker: string,
) => Promise<SlotSearch>;

/** A slot the search left empty. */
export interface EmptySlot extends SlotPosition {
  readonly exhausted: boolean;
}

/** A placeholder standing as a citation: after `[` or `,`, before `,` or
 *  `]`. A `?` ends no identifier, so nothing else reads this way. */
const SLOT_IN_TEXT = /(?<=[[,]\s*)(auto|exact|ref)\?(?=\s*[,\]])/g;

/** Any placeholder at all: a fill holding one is not a proof. */
const ANY_MARKER = /\b(auto|exact|ref)\?/;

/** The slots of one line, rightmost first, so that filling one leaves the
 *  others where they were. */
function slotsOf(line: string): { character: number; marker: string }[] {
  return [...line.matchAll(SLOT_IN_TEXT)]
    .map((match) => ({ character: match.index, marker: match[0] }))
    .reverse();
}

/**
 * `proof` with every slot the search can fill filled, and the ones it left
 * empty.
 *
 * Each round asks at every open slot of one text, so the server analyzes the
 * proof once a round, and then writes in what it found; it ends when a round
 * fills nothing. A slot can wait on another — `exact?` will not cite a line
 * that still holds one — so what a round passed over is asked again in the
 * next. A fill is one citation, kept on its line: the lines of the text are
 * the lines of the proof, and a format reports by them.
 */
export async function fillTextSlots(
  search: SlotSearcher,
  mm0: string,
  proof: string,
): Promise<{ readonly empty: readonly EmptySlot[]; readonly text: string }> {
  let lines = proof.split("\n");

  for (;;) {
    const text = lines.join("\n");
    const empty: EmptySlot[] = [];
    let found = false;
    const next = [...lines];

    for (const [index, line] of lines.entries()) {
      let filled = line;
      for (const { character, marker } of slotsOf(line)) {
        const at = { character, line: index };
        const { exhausted, fill } = await search(mm0, text, at, marker);
        const usable =
          fill !== null &&
          fill.trim() !== "" &&
          !fill.includes("\n") &&
          !ANY_MARKER.test(fill);
        if (usable) {
          filled =
            filled.slice(0, character) +
            fill.trim() +
            filled.slice(character + marker.length);
          found = true;
        } else {
          empty.push({ ...at, exhausted });
        }
      }
      next[index] = filled;
    }

    lines = next;
    if (!found || empty.length === 0) {
      return { empty, text: lines.join("\n") };
    }
  }
}
