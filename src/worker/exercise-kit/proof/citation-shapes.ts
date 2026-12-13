/**
 * Infer, from each rule's own signature, how a citation of it names its
 * premises, for the line-by-line formats (Fitch, Lemmon) — the table Carnap's Haskell declared by hand as `indirectInference`
 * (`PolyProof`, `TypedProof (ProofType 1 2)`, …), derived here instead.
 *
 * The signature carries the information. In the house sequent encoding a
 * premise's context is a join of context metavariables and (via the `hyp`
 * coercion) the formulas the rule asks to be *assumed*: `imp_intro`'s
 * `ga ; ph ⊢ ps` assumes `ph`, so that premise is a subproof; `imp_elim`'s
 * `ga ⊢ ph → ps` assumes nothing, so it is an ordinary line. Premises that
 * assume the *same* formula are drawn from one subproof — Magnus's `¬I`, whose
 * `ga ; ph ⊢ ps` and `de ; ph ⊢ ¬ ps` make one cited range supply the box's
 * last two lines, the textbook's own citation shape. That reproduces every
 * arity Carnap hand-declared for the systems shipped here, without a rule ever
 * saying anything beyond its sequents.
 *
 * The signature itself is read once, for every proof widget, in
 * `exercise-kit/proof/rule-signatures.ts`: each premise's context split at the
 * theory's own context-join role, and its *fresh* assumptions — the ones the
 * rule's conclusion does not also carry — set apart. This module only groups
 * premises by them.
 *
 * Everything is conservative. A theory whose text will not read, or that
 * declares no turnstile or context-join role, gets an empty table; a rule
 * whose premises will not parse, or whose context holds something this walk
 * does not recognize (a premise assuming two formulas at once, say), gets no
 * entry. No entry means the translator's plain lowering — which is the correct
 * reading for every such rule we know of — so misclassification degrades to
 * the status quo, never to a wrong proof.
 */

import { RecentCache } from "../../logic/recent-cache";
import { LANGUAGE_CACHE_LIMIT } from "../../logic/specs/read";
import type { ProofText } from "./formulas";
import type { RuleSignature } from "./rule-signatures";
import { ruleSignatures } from "./rule-signatures";

/**
 * One citation ref of a rule, and which of the rule's premises it supplies.
 *
 * A `line` slot is an ordinary earlier step. A `range` slot is what rests on
 * one assumption the rule discharges: in Lemmon's layout the assumption's line
 * and then the line for each of its premises, and in Fitch's a subproof
 * citation `a-b`; its final lines map onto `premises` in order, so a slot with
 * one premise contributes the subproof's last line (the lowering every range
 * has always had) and a slot with k contributes the last k — Magnus's `¬I`,
 * where the contradictory pair are the two lines the box ends with. Premise
 * indices rather than positions, because nothing guarantees a group's members
 * sit next to each other in the rule's own premise order.
 */
export interface CitationSlot {
  readonly kind: "line" | "range";
  /** Rule premise indices this ref supplies, in the order the lines map on. */
  readonly premises: readonly number[];
}

/**
 * How one rule's citation names its premises — the information Carnap's
 * `indirectInference` table declared by hand, here *derived* from the rule's
 * own signature and handed to the translator, which
 * stays as theory-agnostic as ever: it applies the shape, it never infers it.
 */
export interface RuleCitationShape {
  /** How many premises the rule takes — the ref count of the plain spelling. */
  readonly premiseCount: number;
  /** One entry per citation ref, in premise order of each slot's first member. */
  readonly slots: readonly CitationSlot[];
}

const EMPTY: ReadonlyMap<string, RuleCitationShape> = new Map();

/**
 * Keyed by the theory alone, like the language cache it leans on: one entry
 * per theory, not per exercise, and as many theories as that cache keeps.
 */
const tables = new RecentCache<
  string,
  ReadonlyMap<string, RuleCitationShape>
>(LANGUAGE_CACHE_LIMIT);

/**
 * The citation shape of every rule the theory's signature classifies, keyed by
 * rule name; an empty map for a theory whose text will not read, or that
 * names no sequent structure.
 */
export function ruleCitationShapes(
  source: ProofText | null | undefined,
): ReadonlyMap<string, RuleCitationShape> {
  if (source === null || source === undefined) {
    return EMPTY;
  }

  return tables.getOrCreate(source.theory, () => deriveShapes(source));
}

function deriveShapes(
  source: ProofText,
): ReadonlyMap<string, RuleCitationShape> {
  const signatures = ruleSignatures(source);

  if (signatures === null) {
    return EMPTY;
  }

  const table = new Map<string, RuleCitationShape>();

  for (const signature of signatures.rules.values()) {
    if (signature.premises.length === 0) {
      continue;
    }

    const shape = classifyRule(signature);

    if (shape !== null) {
      table.set(signature.name, shape);
    }
  }

  return table;
}

function classifyRule(signature: RuleSignature): RuleCitationShape | null {
  const premises: (string | null)[] = [];

  for (const { fresh } of signature.premises) {
    if (fresh.length > 1) {
      return null; // a several-assumption subproof: no Fitch box has that shape
    }

    premises.push(fresh[0]?.key ?? null);
  }

  const groups = new Map<string, number[]>();

  for (const [index, key] of premises.entries()) {
    if (key !== null) {
      const members = groups.get(key);

      if (members === undefined) {
        groups.set(key, [index]);
      } else {
        members.push(index);
      }
    }
  }

  const slots: CitationSlot[] = [];
  const placed = new Set<string>();

  for (const [index, key] of premises.entries()) {
    if (key === null) {
      slots.push({ kind: "line", premises: [index] });
    } else if (!placed.has(key)) {
      placed.add(key);
      slots.push({ kind: "range", premises: groups.get(key) ?? [index] });
    }
  }

  return { premiseCount: premises.length, slots };
}
