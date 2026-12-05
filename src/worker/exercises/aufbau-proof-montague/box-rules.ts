/**
 * What a theory says about Montague boxes that close without a closing line
 * (see `MontagueBoxRules`), read once per theory text.
 *
 * Everything comes from the theory's own declarations. The rules that open a
 * box are every rule with `@syntax role assumption`, so a book with typed
 * assumptions (Bonevac's ACP and AIP) has several. A typed assumption says
 * which rule closes the box it opens with a namespaced role,
 * `@syntax role montague.closed-by.<rule>`, and a theory whose rule-less boxes
 * close by default names that rule with `@syntax role montague.default-closing`
 * — the old Carnap's `DeferTo` and `DeferredTo`, said in the theory.
 *
 * A rule's *shape* — how many of its premises its box supplies, and how many
 * of those are assumption lines — is read off its signature, as the Fitch
 * type reads its citation shapes: a premise of the form `Γ ; φ ⊢ φ`, whose
 * conclusion is an assumption the rule's own conclusion does not carry, cites
 * an assumption line. That is the old Carnap's `ProofType` (k, j), derived
 * rather than declared: the box's first k lines and its last j, where the
 * Show line's explicit citations fill the rest.
 */

import { printTerm } from "@aufbau/syntax";
import { languageRuleReader } from "../../exercise-kit/proof/formulas";
import { ruleSignatures } from "../../exercise-kit/proof/rule-signatures";
import type { BoxRuleShape, MontagueBoxRules } from "./translate";

const CLOSED_BY = "montague.closed-by.";
const DEFAULT_CLOSING = "montague.default-closing";

const cache = new Map<string, MontagueBoxRules | null>();

/** The box rules of the theory `source`, or `null` where it will not read. */
export function montagueBoxRules(
  source: string | null | undefined,
): MontagueBoxRules | null {
  if (source === null || source === undefined) {
    return null;
  }

  if (cache.has(source)) {
    return cache.get(source) ?? null;
  }

  const rules = readBoxRules(source);
  cache.set(source, rules);

  return rules;
}

function readBoxRules(source: string): MontagueBoxRules | null {
  const signatures = ruleSignatures(source);

  if (signatures === null) {
    return null;
  }

  const { language } = signatures;
  const readRule = languageRuleReader(language);
  const assumptions = new Set<string>();
  const closedBy = new Map<string, string>();
  let defaultClosing: string | null = null;

  for (const [name, info] of language.spec.rules) {
    for (const role of info.roles) {
      if (role === "assumption") {
        assumptions.add(name);
      } else if (role === DEFAULT_CLOSING) {
        defaultClosing ??= name;
      } else if (role.startsWith(CLOSED_BY)) {
        const closer = role.slice(CLOSED_BY.length);
        closedBy.set(name, readRule(closer) ?? closer);
      }
    }
  }

  const shapes = new Map<string, BoxRuleShape>();

  for (const signature of signatures.rules.values()) {
    let leading = 0;

    // Assumption premises count only at the front, where the box's first
    // lines are; one further back is cited like any other line.
    for (const premise of signature.premises) {
      const consequent = printTerm(
        language,
        premise.sequent.consequent,
        "engine",
      );

      if (!premise.fresh.some(({ key }) => key === consequent)) {
        break;
      }

      leading += 1;
    }

    shapes.set(signature.name, {
      assumptions: leading,
      premises: signature.premises.length,
    });
  }

  return { assumptions, closedBy, defaultClosing, shapes };
}
