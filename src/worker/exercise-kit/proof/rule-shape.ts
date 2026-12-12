/**
 * A rule's shape, for a student whose line the rule would not match.
 *
 * The engine's message for that — "the statement and cited premises could not
 * be matched against this rule" — is accurate and no help: it does not say
 * what the rule wanted, and a student who misremembers it (gh #36: both of
 * ∨E's subproofs must end in the line's own formula) reads a correct
 * rejection as a bug. So the rule is shown, from its own axiom, in the
 * theory's language: `∨E: ph ∨ ps, ph … ch, ps … ch ∴ ch`.
 *
 * The shape is data — a label, the premises, the conclusion, each premise its
 * own text — and the widgets draw each premise in its own box
 * (`client/components/proof-problem.ts`), so nothing between two premises
 * has to be a character a formula or a context could also contain.
 * {@link ruleShapeText} spells it out for what has to be text: what F8 reads
 * aloud, and a test's expectation.
 *
 * Each widget gets the rule in its own idiom. A tree node and a linear `.auf`
 * line state whole sequents, so their shape is the axiom's sequents as they
 * stand. A Fitch line or a Prawitz node states only a formula, with its
 * context implicit in where it sits, so there the context metavariables are
 * dropped and a premise's fresh assumption ({@link ruleSignatures}) is drawn
 * the way that proof draws it: Fitch opens a subproof (`ph … ch`), and one
 * subproof supplies every premise that assumes the same formula, as Magnus's
 * ¬I cites one range for `ps` and `¬ps`; Prawitz discharges it (`[ph] … ch`).
 * A Fitch subproof opens one assumption, so a premise opening more is shown
 * as sequents instead.
 *
 * The metavariables print as the theory's `@syntax metavariables` say for
 * their sort (forallx's 𝒜, ℬ, Γ), each binder taking its sort's next letter
 * in the order the rule meets them, and a letter the rule already uses is
 * skipped, so two sorts may share letters. A sort with none, or a binder past
 * the end of its list, prints as the axiom names it (`ph`, `ga`).
 *
 * A rule paired with another by `@fallback` — ∧E, whose two sides are two
 * axioms — is shown as both, one line each, in declaration order. Each line is
 * named as the proof cites it: where a proof cites by alias, by the pair's
 * first `@syntax alias` (the textbook's name), or the rule's own where it has
 * none; in a linear `.auf` proof, which cites axioms by name, by each one's.
 * A chain may run on through rules with names of their own (Hardegree's
 * `SC6`, falling back to `SC5`, …): a name covers its rule and the unnamed
 * rules after it, up to the next rule with a name, and an unnamed rule goes
 * by the name of the nearest rule that falls back to it.
 */

import {
  printTerm,
  type SurfaceLanguage,
  type Term,
  UnprintableTermError,
} from "@aufbau/syntax";
import type { ProofText } from "./formulas";
import { displayStatement, theoryLanguage } from "./formulas";
import {
  type RulePremise,
  type RuleSignature,
  type RuleSignatures,
  ruleSignatures,
} from "./rule-signatures";

/** How the widget writes a proof, which is how it wants a rule shown. */
export type RuleShapeStyle = "fitch" | "prawitz" | "sequent";

/** How the proof names a rule: by its textbook alias, or by the axiom. */
export type RuleNaming = "alias" | "axiom";

/** One premise, as the citation names it. */
export interface RuleShapePremise {
  /** The rule's hypotheses it stands for, by 0-based position: one, except
   *  a Fitch subproof that supplies several (Magnus's ¬I, `ps … ¬ps`). */
  readonly hypotheses: readonly number[];
  readonly text: string;
  /** A Fitch subproof, `ph … ch`: drawn as a box, as the editor draws one. */
  readonly subproof: boolean;
}

/** One rule: one axiom, or one side of a `@fallback` pair. */
export interface RuleShapeLine {
  readonly conclusion: string;
  readonly label: string;
  readonly premises: readonly RuleShapePremise[];
  /** The axiom, by the name the engine reports it by. */
  readonly rule: string;
}

/**
 * Where a line's match against the rule it cited broke, as the engine says:
 * the rule's conclusion, or its hypothesis at a 0-based position, which is
 * also the premise's place in the citation.
 */
export type RuleClash = "conclusion" | number;

/** A clash, on the axiom the engine matched against. */
export interface RuleMismatch {
  readonly at: RuleClash;
  readonly rule: string;
}

/** A clash as shown: the part is marked, and `note` ("(does not match)")
 *  follows it for a reader of the text. */
export interface ShapeMismatch extends RuleMismatch {
  readonly note: string;
}

/**
 * Which part of `line` a mismatch is at: `"conclusion"`, the index of the
 * premise box standing for the hypothesis, or `null` where it is on another
 * line of a `@fallback` pair or none at all.
 */
export function mismatchedPart(
  line: RuleShapeLine,
  mismatch: RuleMismatch | undefined,
): "conclusion" | number | null {
  if (mismatch === undefined || mismatch.rule !== line.rule) {
    return null;
  }
  if (mismatch.at === "conclusion") {
    return "conclusion";
  }
  const { at } = mismatch;
  const box = line.premises.findIndex(({ hypotheses }) =>
    hypotheses.includes(at),
  );
  return box === -1 ? null : box;
}

/** A rule's shape: a line per side of a `@fallback` pair, otherwise one. */
export type RuleShape = readonly RuleShapeLine[];

/** A rule name the engine reported, to its shape. */
export type RuleShapeReader = (rule: string) => RuleShape | null;

/** Shows nothing — the reader where the theory cannot say. */
export const NO_RULE_SHAPES: RuleShapeReader = () => null;

/**
 * The shape reader for a proof exercise's frozen theory text, in `style`:
 * the rule's shape, or `null` for a rule the theory does not state as
 * sequents.
 */
export function ruleShapeReader(
  source: ProofText | null | undefined,
  style: RuleShapeStyle,
  naming: RuleNaming = "alias",
): RuleShapeReader {
  const signatures = ruleSignatures(source);

  if (signatures === null) {
    return NO_RULE_SHAPES;
  }

  const shown = new Map<string, RuleShape | null>();

  return (rule) => {
    if (!shown.has(rule)) {
      shown.set(rule, readShape(signatures, rule, style, naming));
    }

    return shown.get(rule) ?? null;
  };
}

/** A rule name the engine reported, to the name the proof cites it by. */
export type RuleNameReader = (rule: string) => string;

/** Names a rule as the engine does — where the proof cites axioms by name. */
export const ENGINE_RULE_NAMES: RuleNameReader = (rule) => rule;

/**
 * The name a message about `rule` calls it by, from the frozen theory text:
 * the name its shape is labelled with, so a message and the shape under it
 * agree. Where the proof cites by alias, the first `@syntax alias` of its
 * `@fallback` pair, or its own name where it has none; in a linear `.auf`
 * proof, which cites axioms, its own.
 */
export function ruleNameReader(
  source: ProofText | null | undefined,
  naming: RuleNaming = "alias",
): RuleNameReader {
  const language = naming === "alias" ? theoryLanguage(source) : null;

  return language === null
    ? ENGINE_RULE_NAMES
    : (rule) =>
        pairAlias(language.spec, fallbackPair(language.spec, rule)) ?? rule;
}

/**
 * The shape as text, a line per rule: `∨E: ph ∨ ps, ph … ch, ps … ch ∴ ch`.
 * For what has to be text — what is read aloud, and the hidden separators the
 * drawn shape carries for a reader that meets it as text — where a comma
 * between premises is a pause, not a parse.
 */
export function ruleShapeText(
  shape: RuleShape,
  mismatch?: ShapeMismatch,
): string {
  return shape
    .map((line) => {
      const part = mismatchedPart(line, mismatch);
      const noted = (text: string, here: boolean) =>
        here && mismatch !== undefined ? `${text} ${mismatch.note}` : text;
      const conclusion = noted(line.conclusion, part === "conclusion");
      return line.premises.length === 0
        ? `${line.label}: ${conclusion}`
        : `${line.label}: ${line.premises
            .map(({ text }, box) => noted(text, part === box))
            .join(", ")} ∴ ${conclusion}`;
    })
    .join("\n");
}

function readShape(
  signatures: RuleSignatures,
  rule: string,
  style: RuleShapeStyle,
  naming: RuleNaming,
): RuleShape | null {
  const { spec } = signatures.language;
  const pair = fallbackPair(spec, rule);
  const alias = pairAlias(spec, pair);
  const lines = pair
    .map((name) => signatures.rules.get(name))
    .filter((signature) => signature !== undefined)
    .map((signature) => ({
      ...shapeLine(signatures, signature, style),
      label: naming === "alias" ? (alias ?? signature.name) : signature.name,
      rule: signature.name,
    }));

  return lines.length === 0 ? null : lines;
}

/**
 * The rule and the rules its `@fallback` chain reaches before the next one
 * with a `@syntax alias` of its own, in declaration order: what one name in
 * the proof stands for. A fallback always names an earlier rule (the reader
 * refuses any other), so the chain ends, and reversed it is in declaration
 * order.
 */
function fallbackPair(
  spec: SurfaceLanguage["spec"],
  rule: string,
): readonly string[] {
  const chain: string[] = [];

  for (
    let name: string | null | undefined = rule;
    name !== null && name !== undefined;
    name = spec.rules.get(name)?.fallback
  ) {
    if (name !== rule && (spec.rules.get(name)?.aliases.length ?? 0) > 0) {
      break;
    }
    chain.push(name);
  }

  return chain.reverse();
}

/**
 * The textbook's name for a `@fallback` pair: the first `@syntax alias` of
 * the rule the proof cites by name — the pair's last, since a fallback names
 * an earlier rule — or of the nearest rule falling back to it.
 */
function pairAlias(
  spec: SurfaceLanguage["spec"],
  pair: readonly string[],
): string | undefined {
  for (
    let name = pair.at(-1);
    name !== undefined;
    name = [...spec.rules].find(([, info]) => info.fallback === name)?.[0]
  ) {
    const alias = spec.rules.get(name)?.aliases[0];
    if (alias !== undefined) {
      return alias;
    }
  }

  return undefined;
}

/**
 * The rule's binders renamed to their sorts' `@syntax metavariables`, as a
 * term rewrite. The letters go out in the order the rule's premises and
 * conclusion meet the binders, left to right, each from its sort's list for
 * its kind of binder (`{x: s}` bound, `(t: s)` regular), skipping a letter
 * this rule has already given out.
 */
function metavariableNamer(
  language: SurfaceLanguage,
  signature: RuleSignature,
): (term: Term) => Term {
  const { spec } = language;
  const names = new Map<string, string>();
  const used = new Set<string>();
  const meet = (term: Term): void => {
    if (term.kind === "app") {
      term.args.forEach(meet);
      return;
    }
    if (term.kind !== "variable" || names.has(term.name)) {
      return;
    }
    const letters = spec.sorts.get(term.sort)?.metavariables;
    const letter = (
      signature.boundBinders.has(term.name)
        ? letters?.bound
        : letters?.regular
    )?.find((one) => !used.has(one));
    names.set(term.name, letter ?? term.name);
    used.add(letter ?? term.name);
  };

  for (const { sequent } of signature.premises) {
    meet(sequent.term);
  }
  meet(signature.conclusion.term);

  const rename = (term: Term): Term => {
    if (term.kind === "app") {
      return { ...term, args: term.args.map(rename) };
    }
    return term.kind === "variable"
      ? { ...term, name: names.get(term.name) ?? term.name }
      : term;
  };
  return rename;
}

function shapeLine(
  signatures: RuleSignatures,
  signature: RuleSignature,
  style: RuleShapeStyle,
): Omit<RuleShapeLine, "label" | "rule"> {
  const { language } = signatures;
  const named = metavariableNamer(language, signature);
  // Engine text can spell what display text cannot (an elided term); such a
  // term is shown as the axiom spells it.
  const orEngine =
    (display: (term: Term) => string) =>
    (term: Term): string => {
      try {
        return display(named(term));
      } catch (error) {
        if (error instanceof UnprintableTermError) {
          return printTerm(language, named(term), "engine");
        }
        throw error;
      }
    };
  const print = orEngine((term) => printTerm(language, term, "display"));
  const sequent = orEngine((term) => displayStatement(language, term));
  const plain = (text: string, hypothesis: number): RuleShapePremise => ({
    hypotheses: [hypothesis],
    subproof: false,
    text,
  });

  const fitchable = signature.premises.every(
    ({ fresh }) => fresh.length <= 1,
  );

  if (style === "sequent" || (style === "fitch" && !fitchable)) {
    return {
      conclusion: sequent(signature.conclusion.term),
      premises: signature.premises.map((premise, hypothesis) =>
        plain(sequent(premise.sequent.term), hypothesis),
      ),
    };
  }

  return {
    conclusion: print(signature.conclusion.consequent),
    premises:
      style === "fitch"
        ? fitchPremises(signature.premises, print)
        : signature.premises.map(
            ({ fresh, sequent: { consequent } }, hypothesis) =>
              plain(
                [
                  ...fresh.map((assumption) => `[${print(assumption.term)}]`),
                  print(consequent),
                ].join(" … "),
                hypothesis,
              ),
          ),
  };
}

/**
 * A Fitch rule's premises as its citation names them: an ordinary line by
 * its formula, and a subproof once, from its assumption through every premise
 * it supplies — at the first of them, as the citation lists it.
 */
function fitchPremises(
  premises: readonly RulePremise[],
  print: (term: Term) => string,
): readonly RuleShapePremise[] {
  interface Slot {
    readonly hypotheses: number[];
    readonly lines: string[];
    readonly subproof: boolean;
  }
  const boxes = new Map<string, Slot>();
  const slots: Slot[] = [];

  for (const [hypothesis, { fresh, sequent }] of premises.entries()) {
    const [assumption] = fresh;
    const consequent = print(sequent.consequent);

    if (assumption === undefined) {
      slots.push({
        hypotheses: [hypothesis],
        lines: [consequent],
        subproof: false,
      });
      continue;
    }

    const box = boxes.get(assumption.key);

    if (box === undefined) {
      const opened: Slot = {
        hypotheses: [hypothesis],
        lines: [print(assumption.term), consequent],
        subproof: true,
      };
      boxes.set(assumption.key, opened);
      slots.push(opened);
    } else {
      box.hypotheses.push(hypothesis);
      box.lines.push(consequent);
    }
  }

  return slots.map(({ hypotheses, lines, subproof }) => ({
    hypotheses,
    subproof,
    text: lines.join(" … "),
  }));
}
