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
 * A rule whose line opens an *implicit box* — a scope the student does not
 * see, for a condition about the whole derivation rather than one line (KM's
 * EI) — carries `@syntax role montague.implicit-box`, and names the hidden
 * rule that closes it with `montague.closed-by.<rule>`. The format never
 * writes the box's hypothesis: it writes a named unknown, which the opening
 * rule's conclusion fills (see `montagueToAuf`). Its sort is the one the
 * theory marks `@syntax role montague.implicit-hypothesis`, which must declare
 * `@unknown`. Not the context sort: a context unknown the proof leaves only
 * partly forced is filled by the engine's preference, the empty context, and
 * the opening rule then fails. A rule marked `montague.new-instance` must instantiate to a name or variable that occurs
 * on no earlier line (KM's EI); the engine needs no such check, so the format
 * makes it, to say so where the student wrote it. A box rule marked
 * `montague.arbitrary` generalizes only on a variable free on no line
 * available from its box's Show line (KM's UD), a format check for the same
 * reason. `montague.old-unless-boxed-or-cancelled` on the turnstile's sort
 * gives both checks Hardegree's sense of "old" instead.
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

import type { SurfaceLanguage } from "@aufbau/syntax";
import { printTerm } from "@aufbau/syntax";
import type { ProofText } from "../../exercise-kit/proof/formulas";
import {
  languageRuleReader,
  theoryLanguage,
} from "../../exercise-kit/proof/formulas";
import { ruleSignatures } from "../../exercise-kit/proof/rule-signatures";
import { RecentCache } from "../../logic/recent-cache";
import { LANGUAGE_CACHE_LIMIT } from "../../logic/specs/read";
import { sortYieldedBy } from "../../logic/specs/roles";
import type { BoxRuleShape, MontagueBoxRules } from "./translate";

const CLOSED_BY = "montague.closed-by.";
const CLOSES_BOX = "montague.closes-box";
const DEFAULT_CLOSING = "montague.default-closing";
const CASE_BOXES = "montague.case-boxes";
const CLOSING_LINES = "montague.closing-lines";
const RULE_ON_SHOW = "montague.rule-on-show";
const ANY_RULE_CLOSES = "montague.any-rule-closes";
const PREMISES_AT_TOP = "montague.premises-at-top";
const OLD_UNLESS_BOXED_OR_CANCELLED =
  "montague.old-unless-boxed-or-cancelled";
const IMPLICIT_BOX = "montague.implicit-box";
const NEW_INSTANCE = "montague.new-instance";
const ARBITRARY = "montague.arbitrary";
const IMPLICIT_HYPOTHESIS = "montague.implicit-hypothesis";
const SIDE_CONDITION = "side-condition.";
const HIDDEN_ASSUMPTION = "montague.hidden-assumption";

const MONTAGUE = "montague.";
/** The `montague.*` roles this module reads on a rule, besides
 *  `montague.closed-by.<rule>`. */
const RULE_ROLES: ReadonlySet<string> = new Set([
  ARBITRARY,
  CLOSES_BOX,
  DEFAULT_CLOSING,
  HIDDEN_ASSUMPTION,
  IMPLICIT_BOX,
  NEW_INSTANCE,
]);
/** The `montague.*` roles this module reads on a sort. */
const SORT_ROLES: ReadonlySet<string> = new Set([
  ANY_RULE_CLOSES,
  CASE_BOXES,
  CLOSING_LINES,
  IMPLICIT_HYPOTHESIS,
  OLD_UNLESS_BOXED_OR_CANCELLED,
  PREMISES_AT_TOP,
  RULE_ON_SHOW,
]);

/** One entry per theory, as many as the language cache keeps. */
const cache = new RecentCache<string, MontagueBoxRules | null>(
  LANGUAGE_CACHE_LIMIT,
);

/** The box rules of the theory `source`, or `null` where it will not read. */
export function montagueBoxRules(
  source: ProofText | null | undefined,
): MontagueBoxRules | null {
  if (source === null || source === undefined) {
    return null;
  }

  return cache.getOrCreate(source.theory, () => readBoxRules(source));
}

function readBoxRules(source: ProofText): MontagueBoxRules | null {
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
  const implicit = new Set<string>();
  const newInstance = new Set<string>();
  const arbitrary = new Set<string>();
  const sideConditions = new Map<string, number[]>();
  const hiddenAssumptions = new Set<string>();
  let defaultClosing: string | null = null;

  const ruleText = new Map<string, string>();

  for (const [name, info] of language.spec.rules) {
    const alias = info.aliases[0];
    if (alias !== undefined) {
      ruleText.set(name, alias);
    }
    if (info.fallback !== null && info.fallback !== undefined) {
      fallbacks.set(name, info.fallback);
    }
    for (const role of info.roles) {
      if (role === "assumption") {
        assumptions.add(name);
      } else if (role === CLOSES_BOX) {
        closers.add(name);
      } else if (role === NEW_INSTANCE) {
        newInstance.add(name);
      } else if (role === ARBITRARY) {
        arbitrary.add(name);
      } else if (role === IMPLICIT_BOX) {
        implicit.add(name);
      } else if (role === HIDDEN_ASSUMPTION) {
        hiddenAssumptions.add(name);
      } else if (role.startsWith(SIDE_CONDITION)) {
        const index = Number(role.slice(SIDE_CONDITION.length)) - 1;
        if (Number.isInteger(index) && index >= 0) {
          const indices = sideConditions.get(name) ?? [];
          indices.push(index);
          sideConditions.set(
            name,
            indices.sort((a, b) => a - b),
          );
        }
      } else if (role === DEFAULT_CLOSING) {
        defaultClosing ??= name;
      } else if (role.startsWith(CLOSED_BY)) {
        const closer = role.slice(CLOSED_BY.length);
        closedBy.set(name, readRule(closer) ?? closer);
      }
    }
  }

  // An implicit box's closer is not a typed assumption's: keep the two apart,
  // so a box whose first line opens an implicit one does not close by it.
  const implicitBoxes = new Map<string, string>();
  for (const name of implicit) {
    const closer = closedBy.get(name);
    if (closer !== undefined) {
      implicitBoxes.set(name, closer);
      closedBy.delete(name);
    }
  }

  const judgement = sortYieldedBy(language, "turnstile");
  const systemRoles =
    (judgement === undefined
      ? undefined
      : language.spec.sorts.get(judgement)?.roles) ?? [];
  const closingLines = systemRoles.includes(CLOSING_LINES);
  const ruleOnShow = systemRoles.includes(RULE_ON_SHOW);
  const either = closingLines === ruleOnShow;

  const shapes = new Map<string, BoxRuleShape>();
  const hiddenCounts = new Map<string, number>();

  for (const signature of signatures.rules.values()) {
    let leading = 0;
    const side = new Set(sideConditions.get(signature.name) ?? []);
    const cited = signature.premises.filter((_, index) => !side.has(index));

    // Assumption premises count only at the front, where the box's first
    // lines are; one further back is cited like any other line.
    for (const premise of cited) {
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

    // What the box premises assume beyond what its assumption premises
    // state: the box's hidden assumptions, for a rule that declares them.
    if (hiddenAssumptions.has(signature.name)) {
      const stated = new Set(
        cited
          .slice(0, leading)
          .map((premise) =>
            printTerm(language, premise.sequent.consequent, "engine"),
          ),
      );
      const unstated = new Set(
        cited
          .slice(leading)
          .flatMap((premise) => premise.fresh.map(({ key }) => key))
          .filter((key) => !stated.has(key)),
      );
      hiddenCounts.set(signature.name, unstated.size);
    }

    shapes.set(signature.name, {
      assumptions: leading,
      premises: cited.length,
    });
  }

  return {
    anyRuleCloses: systemRoles.includes(ANY_RULE_CLOSES),
    arbitrary,
    assumptions,
    caseBoxes: systemRoles.includes(CASE_BOXES),
    closedBy,
    closers,
    closingLines: either || closingLines,
    defaultClosing,
    fallbacks,
    implicitBoxes,
    newInstance,
    oldUnlessBoxedOrCancelled: systemRoles.includes(
      OLD_UNLESS_BOXED_OR_CANCELLED,
    ),
    premisesAtTop: systemRoles.includes(PREMISES_AT_TOP),
    ruleText,
    ruleOnShow: either || ruleOnShow,
    shapes,
    hypothesisPrefix: hypothesisUnknownPrefix(language),
    hiddenAssumptions: hiddenCounts,
    sideConditions,
    eigenRules: eigenRules(language),
  };
}

/**
 * The rules with a bound binder (`{n: num}`): each discharges a name of its
 * own, which no hypothesis in its premise's context may mention.
 */
function eigenRules(language: SurfaceLanguage): ReadonlySet<string> {
  const names = new Set<string>();

  for (const statement of language.spec.statements) {
    if (
      (statement.kind === "axiom" || statement.kind === "theorem") &&
      statement.binders.some((binder) => binder.binds)
    ) {
      names.add(statement.name);
    }
  }

  return names;
}

/**
 * The `@unknown` prefix of the sort marked `montague.implicit-hypothesis`, or
 * `null` where no sort is marked or the marked one declares none, in which
 * case no implicit box opens.
 */
function hypothesisUnknownPrefix(language: SurfaceLanguage): string | null {
  for (const sort of language.spec.sorts.values()) {
    if (sort.roles.includes(IMPLICIT_HYPOTHESIS)) {
      return sort.unknownPrefix ?? null;
    }
  }

  return null;
}

/** A `montague.*` role nothing here reads, on the rule, sort or term `name`. */
export interface UnknownMontagueRole {
  readonly name: string;
  readonly role: string;
}

/**
 * The `montague.*` roles in the theory `source` that this module does not
 * read where they are declared: a misspelt role, or one on the wrong kind of
 * declaration. Nothing else would notice, since an unread role is no role,
 * and the format would quietly lay the proof out another way.
 */
export function unknownMontagueRoles(
  source: ProofText | null | undefined,
): readonly UnknownMontagueRole[] {
  const language = theoryLanguage(source);

  if (language === null) {
    return [];
  }

  const unknown: UnknownMontagueRole[] = [];
  const check = (
    name: string,
    roles: readonly string[],
    known: (role: string) => boolean,
  ): void => {
    for (const role of roles) {
      if (role.startsWith(MONTAGUE) && !known(role)) {
        unknown.push({ name, role });
      }
    }
  };

  for (const [name, info] of language.spec.rules) {
    check(
      name,
      info.roles,
      (role) =>
        RULE_ROLES.has(role) ||
        (role.startsWith(CLOSED_BY) && role.length > CLOSED_BY.length),
    );
  }
  for (const [name, info] of language.spec.sorts) {
    check(name, info.roles, (role) => SORT_ROLES.has(role));
  }
  for (const [name, info] of language.spec.terms) {
    check(name, info.roles, () => false);
  }

  return unknown;
}
