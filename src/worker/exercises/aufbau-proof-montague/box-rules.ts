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
 * Which rules close a box at all is declared too: each carries
 * `@syntax role montague.closes-box`. Only those may close a box, and none of
 * them may justify an ordinary line (the old Carnap's split between show-rules
 * and inference rules). A signature cannot say it: Hardegree's DD and REP,
 * &D and &I, ↔D and ↔I are the same rule twice, once for each place.
 *
 * A rule's *shape* — how many of its premises its box supplies, and how many
 * of those are assumption lines — is read off its signature, as the Fitch
 * type reads its citation shapes: a premise of the form `Γ ; φ ⊢ φ`, whose
 * conclusion is an assumption the rule's own conclusion does not carry, cites
 * an assumption line. That is the old Carnap's `ProofType` (k, j), derived
 * rather than declared: the box's first k lines and its last j, where the
 * Show line's explicit citations fill the rest. A rule stands for its
 * `@fallback` chain: the box is cited by the first rule along it whose shape
 * the box supplies, so a chain may join shapes, the most demanding first
 * (Hardegree's unnumbered `∨D` and `SC`, n from six down to two).
 *
 * Facts about the whole system rather than any rule are roles on the sort its
 * turnstile yields: `montague.case-boxes`, whether a line with lines indented
 * under it opens a case box, and `montague.closing-lines` and
 * `montague.rule-on-show`, which ways of closing a box it takes, and
 * `montague.any-rule-closes`, whether a rule without `montague.closes-box`
 * may close one too (Hardegree), and `montague.premises-at-top`, whether
 * premise lines must open the proof (Bonevac). A theory declaring both
 * closing styles, or neither, takes both.
 */

import { printTerm } from "@aufbau/syntax";
import { languageRuleReader } from "../../exercise-kit/proof/formulas";
import { ruleSignatures } from "../../exercise-kit/proof/rule-signatures";
import { roleIndex } from "../../logic/specs/roles";
import type { BoxRuleShape, MontagueBoxRules } from "./translate";

const CLOSED_BY = "montague.closed-by.";
const CLOSES_BOX = "montague.closes-box";
const DEFAULT_CLOSING = "montague.default-closing";
const CASE_BOXES = "montague.case-boxes";
const CLOSING_LINES = "montague.closing-lines";
const RULE_ON_SHOW = "montague.rule-on-show";
const ANY_RULE_CLOSES = "montague.any-rule-closes";
const PREMISES_AT_TOP = "montague.premises-at-top";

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
  const closers = new Set<string>();
  const fallbacks = new Map<string, string>();
  let defaultClosing: string | null = null;

  for (const [name, info] of language.spec.rules) {
    if (info.fallback !== null && info.fallback !== undefined) {
      fallbacks.set(name, info.fallback);
    }
    for (const role of info.roles) {
      if (role === "assumption") {
        assumptions.add(name);
      } else if (role === CLOSES_BOX) {
        closers.add(name);
      } else if (role === DEFAULT_CLOSING) {
        defaultClosing ??= name;
      } else if (role.startsWith(CLOSED_BY)) {
        const closer = role.slice(CLOSED_BY.length);
        closedBy.set(name, readRule(closer) ?? closer);
      }
    }
  }

  const turnstile = roleIndex(language).termFor("turnstile");
  const judgement =
    turnstile === null
      ? undefined
      : language.spec.terms.get(turnstile)?.returnSort;
  const systemRoles =
    (judgement === undefined
      ? undefined
      : language.spec.sorts.get(judgement)?.roles) ?? [];
  const closingLines = systemRoles.includes(CLOSING_LINES);
  const ruleOnShow = systemRoles.includes(RULE_ON_SHOW);
  const either = closingLines === ruleOnShow;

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

  return {
    anyRuleCloses: systemRoles.includes(ANY_RULE_CLOSES),
    assumptions,
    caseBoxes: systemRoles.includes(CASE_BOXES),
    closedBy,
    closers,
    closingLines: either || closingLines,
    defaultClosing,
    fallbacks,
    premisesAtTop: systemRoles.includes(PREMISES_AT_TOP),
    ruleOnShow: either || ruleOnShow,
    shapes,
  };
}
