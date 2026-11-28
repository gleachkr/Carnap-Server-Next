/**
 * When a row is developed on a branch, as the theory says (gh #46).
 *
 * A book calls an open branch complete by what has been done on it: every
 * row a rule applies to resolved, every general row instantiated for each
 * name on the branch, and so on. Which is which is the theory's to say, by a
 * rule's `@syntax role tree.development.<kind>[.<arg>…]`, and what each kind
 * asks is a {@link DevelopmentCriterion} in {@link CRITERIA}.
 *
 * The engine says whether a row is developed, by axioms generated from what
 * is read here (`./ok.ts`): by the rule's check marks on the branch, where
 * the theory's rules write them, as UBC checks rows off, and otherwise by the
 * rule's conclusions being on the branch, however they got there, as the
 * Open Logic Project defines a complete branch.
 *
 * A rule a step can name is a chain: the axiom the student's name resolves
 * to and every axiom it falls back on (`@fallback`), which state the same
 * rule in other orders or for more instances. Its roles are on the axiom the
 * name resolves to.
 *
 * DOM-free and free of i18n: the problems are data, and the author's
 * diagnostics word them.
 */

import type {
  AssertStatement,
  StatementFormula,
  SurfaceLanguage,
  Term,
} from "@aufbau/syntax";
import {
  parseStatement,
  parseStatements,
  printTerm,
  statementScope,
  substitute,
} from "@aufbau/syntax";
import { roleIndex } from "../../../logic/specs/roles";
import type { Abstraction, Bindings, RulePatterns } from "./patterns";
import {
  computedTerm,
  matchedBy,
  mentions,
  occurrence,
  ruleMatches,
  termKey,
} from "./patterns";
import { displayText, readEngine } from "./rows";
import type { TreeTheory } from "./theory";
import { TREE_ROLES } from "./theory";

/** The namespace a development role is in: `tree.development.general.te`. */
const DEVELOPMENT = "tree.development.";

/** A general step's instance: which binder, and the row it is written in. */
export interface InstanceSlot {
  readonly binder: string;
  readonly sort: string;
  /**
   * The rows the rule writes that mention the binder: `{x / te} ph`. Most
   * rules write one; a branching rule writes its instance on every branch,
   * as `→𝕋` writes `τ 𝔽 A` on one and `τ 𝕋 B` on the other, and a rule may
   * write it more than once on a branch, as `→𝔽` writes `σ.n 𝕋 A` and
   * `σ.n 𝔽 B`.
   */
  readonly templates: readonly Term[];
  /**
   * What shows an instance: the binder itself, or, where its sort coerces
   * into no other (the step `n` of a prefix `σ.n`, which means nothing
   * alone), the argument of the template's row it is in (`σ.n`, or a whole
   * prefix `m` where the binder is one).
   */
  readonly shown: Term;
}

/** One kind of development criterion, as a role names it. */
export interface DevelopmentCriterion {
  readonly kind: string;
  /** The one-word flags it takes (`tree.development.nonempty`). */
  readonly flags: readonly string[];
  /**
   * The role's arguments and the rule's flags read against the rule, or what
   * is wrong with them. `instance` is the binder whose instance each written
   * row confirms (by a link theorem), if the criterion counts instances.
   */
  readonly read: (
    args: readonly string[],
    flags: ReadonlySet<string>,
    rule: RulePatterns,
  ) =>
    | {
        readonly instance: string | null;
        readonly flags: ReadonlySet<string>;
      }
    | CriterionProblem;
  /** What a row's mark says: that it is resolved, or the names it took. */
  readonly mark: "resolved" | "general" | null;
}

/** Why a rule's development roles do not read. */
export type CriterionProblem =
  | { readonly type: "unknown-kind"; readonly kind: string }
  | { readonly type: "several-kinds" }
  | { readonly type: "bad-arguments"; readonly expected: string }
  | { readonly type: "unknown-binder"; readonly binder: string }
  | { readonly type: "single-row-focus" }
  | { readonly type: "pair-focus" }
  | { readonly type: "no-template"; readonly binder: string }
  | { readonly type: "unknown-flag"; readonly flag: string };

const KINDS: readonly DevelopmentCriterion[] = [
  {
    flags: [],
    kind: "once",
    mark: "resolved",
    read: (args, flags, rule) => {
      if (args.length > 1) {
        return { expected: "once[.binder]", type: "bad-arguments" };
      }

      return singleRow(rule) ?? instanceOf(args[0] ?? null, flags, rule);
    },
  },
  {
    flags: ["nonempty"],
    kind: "general",
    mark: "general",
    read: (args, flags, rule) => {
      if (args.length !== 1) {
        return { expected: "general.binder", type: "bad-arguments" };
      }

      return singleRow(rule) ?? instanceOf(args[0] as string, flags, rule);
    },
  },
  {
    // A rule on a pair of rows, set off by the first: the identity rule on
    // `a = b` and a row with `a` in it. The row is developed once one
    // statement of the rule has its conclusions on the branch for every row
    // there it pairs with, whether a step wrote them or not, since a step
    // cites the pair and the other row is not the row's to cite. One
    // statement for all: UBC's identity is substituted one way round, every
    // `a` made `b` or every `b` made `a`, and the answer says which
    // (`directions`). Flag `literals`: only atomic and negated atomic rows
    // pair. What a branch is missing is worded as an identity's
    // substitution, the one rule written so.
    flags: ["literals"],
    kind: "pairs",
    mark: null,
    read: (args, flags, rule) => {
      if (args.length > 0) {
        return { expected: "pairs", type: "bad-arguments" };
      }

      return rule.focus.length === 2
        ? instanceOf(null, flags)
        : { type: "pair-focus" };
    },
  },
  {
    flags: [],
    kind: "none",
    mark: null,
    read: (args, flags) =>
      args.length > 0
        ? { expected: "none", type: "bad-arguments" }
        : instanceOf(null, flags),
  },
];

/** Every criterion a theory may name, by kind. */
const CRITERIA: ReadonlyMap<string, DevelopmentCriterion> = new Map(
  KINDS.map((criterion) => [criterion.kind, criterion]),
);

function singleRow(rule: RulePatterns): CriterionProblem | null {
  return rule.focus.length === 1 ? null : { type: "single-row-focus" };
}

/** Every flag some criterion takes. */
const FLAGS: ReadonlySet<string> = new Set(
  KINDS.flatMap((each) => each.flags),
);

/** A criterion's reading: its instance binder, checked, and its flags. */
function instanceOf(
  binder: string | null,
  flags: ReadonlySet<string>,
  rule?: RulePatterns,
):
  | { readonly instance: string | null; readonly flags: ReadonlySet<string> }
  | CriterionProblem {
  if (binder !== null && rule !== undefined && !rule.metas.has(binder)) {
    return { binder, type: "unknown-binder" };
  }

  return { flags, instance: binder };
}

/** A rule a step can name, and what developing a row by it asks. */
export interface DevelopmentRule {
  /** The axiom a student's name for it resolves to. */
  readonly name: string;
  /** It and every axiom it falls back on. */
  readonly chain: ReadonlySet<string>;
  readonly patterns: RulePatterns;
  /**
   * The chain's axioms as patterns, in order: one rule stated more than one
   * way, as `□𝕋` is for a witness of either sign.
   */
  readonly variants: readonly RulePatterns[];
  /** Null where its roles do not read: an author's diagnostic. */
  readonly criterion: DevelopmentCriterion | null;
  readonly flags: ReadonlySet<string>;
  /** Where each written row's instance is, if the criterion counts them. */
  readonly instance: InstanceSlot | null;
}

/** How the engine is shown a row is an instance: the judgement relation. */
export interface JudgementRelation {
  /** `jj ⟚ jj`. */
  readonly refl: string;
  /** From `jj ⟚ kk` and `jj`, `kk`. */
  readonly mp: string;
}

/** A theory's development rules, and what is wrong with them. */
export interface TreeDevelopment {
  /** The theory it is read from. */
  readonly theory: TreeTheory;
  readonly rules: readonly DevelopmentRule[];
  /** By every axiom of every chain, the rule it belongs to. */
  readonly byAxiom: ReadonlyMap<string, DevelopmentRule>;
  /** The closure rule's chain, as patterns: what closes a branch. */
  readonly closure: readonly RulePatterns[];
  readonly relation: JudgementRelation | null;
  /** Whether any rule carries a development role. */
  readonly annotated: boolean;
  readonly problems: readonly {
    /** The rule, or for a role on a term, the term. */
    readonly rule: string;
    readonly problem: DevelopmentProblem;
  }[];
}

/** What is wrong with a theory's development, beyond one rule's roles. */
export type DevelopmentProblem =
  | CriterionProblem
  /** A rule counts instances, and the judgement sort has no modus ponens. */
  | { readonly type: "no-relation" }
  /** A step's rule whose rows the patterns cannot read: never owed. */
  | { readonly type: "unreadable" }
  /** A `tree.` role Carnap does not know, as a misspelt one is. */
  | { readonly type: "unknown-role"; readonly role: string }
  /**
   * A row Carnap matches a branch's rows by, a closure rule's or one a rule
   * develops or asks beside it, is built with a term the theory's rewrites
   * compute (`term`), so which rows it matches cannot be read off their
   * shape, and the rule has no `@view` and `@abstract` that read them.
   */
  | {
      readonly type: "not-rigid";
      readonly row: string;
      readonly term: string;
    };

const cache = new WeakMap<SurfaceLanguage, TreeDevelopment>();

/** A tree theory's development rules, read once per language. */
export function readTreeDevelopment(
  language: SurfaceLanguage,
  theory: TreeTheory,
): TreeDevelopment {
  const cached = cache.get(language);

  if (cached !== undefined) {
    return cached;
  }

  const read = readDevelopment(language, theory);
  cache.set(language, read);

  return read;
}

function readDevelopment(
  language: SurfaceLanguage,
  theory: TreeTheory,
): TreeDevelopment {
  const { spec } = language;
  const statements = new Map<string, AssertStatement>();

  for (const statement of spec.statements) {
    if (statement.kind === "axiom" || statement.kind === "theorem") {
      statements.set(statement.name, statement);
    }
  }

  const chainOf = (name: string): string[] => {
    const chain: string[] = [];
    let next: string | null = name;

    while (next !== null && !chain.includes(next)) {
      chain.push(next);
      next = spec.rules.get(next)?.fallback ?? null;
    }

    return chain;
  };
  const fallenBackOn = new Set(
    [...spec.rules.values()].flatMap((info) =>
      info.fallback === null ? [] : [info.fallback],
    ),
  );
  const patternsOf = (name: string): RulePatterns | null => {
    const statement = statements.get(name);
    return statement === undefined
      ? null
      : rulePatterns(language, theory, statement);
  };

  const rules: DevelopmentRule[] = [];
  const problems: TreeDevelopment["problems"][number][] = [];
  const closureChain = chainOf(theory.closure);
  let annotated = false;

  for (const name of spec.rules.keys()) {
    if (
      fallenBackOn.has(name) ||
      closureChain.includes(name) ||
      name === theory.unfocus
    ) {
      continue;
    }

    const patterns = patternsOf(name);
    const statement = statements.get(name);

    if (patterns === null) {
      // Not a step, unless it concludes a focused branch: then a student
      // can name it, and nothing here can say when a row is owed it.
      if (statement !== undefined && isStep(language, theory, statement)) {
        problems.push({ problem: { type: "unreadable" }, rule: name });
      }

      continue;
    }

    const chain = chainOf(name);
    const variants = chain.flatMap((axiom) => {
      const each = patternsOf(axiom);
      return each === null ? [] : [[axiom, each] as const];
    });
    // The roles of every axiom the rule falls back on are the rule's too, so
    // a role means the same wherever in the chain it is written.
    const roles = [
      ...new Set(
        chain.flatMap((axiom) => spec.rules.get(axiom)?.roles ?? []),
      ),
    ]
      .filter((role) => role.startsWith(DEVELOPMENT))
      .map((role) => role.slice(DEVELOPMENT.length).split("."));
    // A kind with its arguments, or a one-word flag; anything else is a
    // kind the registry does not have.
    const kinds = roles.filter(([kind]) => CRITERIA.has(kind ?? ""));
    const others = roles.filter(([kind]) => !CRITERIA.has(kind ?? ""));
    const unknown = others.find(
      (parts) => parts.length > 1 || !FLAGS.has(parts[0] ?? ""),
    );
    const flags = new Set(others.map(([flag]) => flag ?? ""));
    const fail = (problem: CriterionProblem): void => {
      problems.push({ problem, rule: name });
    };

    annotated ||= roles.length > 0;

    let criterion: DevelopmentCriterion | null = null;
    let instance: InstanceSlot | null = null;

    if (unknown !== undefined) {
      fail({ kind: unknown[0] ?? "", type: "unknown-kind" });
    } else if (kinds.length > 1) {
      fail({ type: "several-kinds" });
    } else {
      // Unannotated, a rule on one row is used once; one on several asks
      // nothing.
      const [kind, ...args] = kinds[0] ?? [
        patterns.focus.length === 1 ? "once" : "none",
      ];
      const chosen = CRITERIA.get(kind ?? "") as DevelopmentCriterion;
      const stray = [...flags].find((flag) => !chosen.flags.includes(flag));
      const reading: ReturnType<DevelopmentCriterion["read"]> =
        stray === undefined
          ? chosen.read(args, flags, patterns)
          : { flag: stray, type: "unknown-flag" };

      if ("type" in reading) {
        fail(reading);
      } else if (reading.instance === null) {
        criterion = chosen;
      } else {
        const binder = reading.instance;
        // Each statement's instance is found under the binder's name, so
        // every one must have it.
        const without = variants.find(([, each]) => !each.metas.has(binder));
        instance = instanceSlot(language, patterns, binder);

        if (without !== undefined) {
          instance = null;
          problems.push({
            problem: { binder, type: "unknown-binder" },
            rule: without[0],
          });
        } else if (instance === null) {
          fail({ binder, type: "no-template" });
        } else {
          criterion = chosen;
        }
      }
    }

    const rule: DevelopmentRule = {
      chain: new Set(chain),
      criterion,
      flags,
      instance,
      name,
      patterns,
      variants: variants.map(([, each]) => each),
    };

    rules.push(rule);
  }

  const closure = closureChain.flatMap((name) => {
    const patterns = patternsOf(name);
    return patterns === null ? [] : [patterns];
  });
  const relation = judgementRelation(language, theory);
  // What a branch's rows are matched by must be rigid.
  for (const [patterns, row] of matchedRows(closure, rules)) {
    const term = computedTerm(language, row);

    if (term !== null) {
      problems.push({
        problem: {
          row:
            displayText(language, row) ?? printTerm(language, row, "engine"),
          term,
          type: "not-rigid",
        },
        rule: patterns.name,
      });
    }
  }

  for (const [owner, role] of treeRoles(language)) {
    if (!role.startsWith(DEVELOPMENT) && !TREE_ROLES.has(role)) {
      problems.push({ problem: { role, type: "unknown-role" }, rule: owner });
    }
  }

  if (relation === null) {
    for (const rule of rules) {
      if (rule.instance !== null) {
        problems.push({ problem: { type: "no-relation" }, rule: rule.name });
      }
    }
  }

  // The rules as they are used, so that a rule looked up by its axiom is
  // the very one in `rules`.
  const used = relation === null ? rules.map(withoutInstance) : rules;
  const byAxiom = new Map(
    used.flatMap((rule) => [...rule.chain].map((axiom) => [axiom, rule])),
  );

  return {
    annotated,
    byAxiom,
    closure,
    problems,
    relation,
    rules: used,
    theory,
  };
}

/**
 * The rows Carnap matches a branch's rows by, each with the statement it is
 * matched as: the rows that close a branch, and the rows each rule develops
 * and asks beside them. A branch marked open is decided by them
 * (`./branch.ts`, `./developed.ts`), exactly only where each is rigid.
 *
 * A pair is matched by its view where it has one that abstracts
 * (`branchQuestions`); a closure, or a rule on one row (its marks and
 * instances), by its own rows; a rule on several rows that asks for no
 * pairs is not matched at all.
 */
export function matchedRows(
  closure: readonly RulePatterns[],
  rules: readonly DevelopmentRule[],
): (readonly [statement: RulePatterns, row: Term])[] {
  return [
    ...closure,
    ...rules.flatMap((rule) =>
      rule.criterion?.kind === "pairs"
        ? rule.variants.map(matchedBy)
        : rule.patterns.focus.length === 1
          ? rule.variants
          : [],
    ),
  ].flatMap((patterns) =>
    [...patterns.focus, ...patterns.side].map(
      (row) => [patterns, row] as const,
    ),
  );
}

/** A rule whose instances cannot be confirmed asks only that it be used. */
function withoutInstance(rule: DevelopmentRule): DevelopmentRule {
  return rule.instance === null ? rule : { ...rule, instance: null };
}

/** Every `tree.` role in a theory, with the sort, term or rule that carries it. */
function treeRoles(language: SurfaceLanguage): [string, string][] {
  const found: [string, string][] = [];

  for (const table of [
    language.spec.sorts,
    language.spec.terms,
    language.spec.rules,
  ]) {
    for (const [name, info] of table) {
      for (const role of info.roles) {
        if (role.startsWith("tree.")) {
          found.push([name, role]);
        }
      }
    }
  }

  return found;
}

/** Whether a statement concludes a focused branch: a step's rule. */
function isStep(
  language: SurfaceLanguage,
  theory: TreeTheory,
  statement: AssertStatement,
): boolean {
  const judgement = language.spec.terms.get(theory.closes)?.returnSort;
  // The conclusion alone: most statements are not steps, and their
  // hypotheses need not be read to say so.
  const conclusion =
    judgement === undefined
      ? null
      : readEngine(
          language,
          statement.conclusion.text,
          judgement,
          statementScope(statement),
        );

  return conclusion?.kind === "app" && conclusion.term === theory.focus;
}

/** A rule formula as a pattern; null for one that does not read. */
function patternOf({ result }: StatementFormula): Term | null {
  return result.ok ? result.term : null;
}

/**
 * A rule statement read as patterns: `focus (ga ; side) at (Δ)` for its
 * conclusion, `closes (ga ; side ; rows)` for each premise, and how the
 * engine reads its rows where its rewrites compute them. Null for a rule
 * whose conclusion is not a focused branch, or whose rows are not plain rows.
 */
export function rulePatterns(
  language: SurfaceLanguage,
  theory: TreeTheory,
  statement: AssertStatement,
): RulePatterns | null {
  const patterns = readPatterns(language, theory, statement);

  return patterns === null
    ? null
    : { ...patterns, abstraction: abstractionOf(language, theory, patterns) };
}

/** A rule's engine annotations (`@view`, `@abstract`, `@recover`), trimmed. */
export function engineAnnotations(
  language: SurfaceLanguage,
  rule: string,
): string[] {
  return (language.spec.rules.get(rule)?.foreignAnnotations ?? []).map(
    (each) => each.text.trim(),
  );
}

const VIEW = "@view ";

/**
 * A rule's `@view`, read as the rule's own rows are and under its name: the
 * statement the engine matches a line by. Null where it has none, or the
 * view does not read.
 */
export function viewPatterns(
  language: SurfaceLanguage,
  theory: TreeTheory,
  rule: string,
): RulePatterns | null {
  const view = engineAnnotations(language, rule).find((line) =>
    line.startsWith(VIEW),
  );
  const read =
    view === undefined
      ? undefined
      : parseStatements(`axiom ${rule} ${view.slice(VIEW.length)};`)
          .statements[0];

  return read?.kind === "axiom"
    ? readPatterns(language, theory, read as AssertStatement)
    : null;
}

/** {@link rulePatterns} without the abstraction: the rows alone. */
function readPatterns(
  language: SurfaceLanguage,
  theory: TreeTheory,
  statement: AssertStatement,
): RulePatterns | null {
  const judgement = language.spec.terms.get(theory.closes)?.returnSort;

  if (judgement === undefined) {
    return null;
  }

  // A type in the `>`-chain is no premise a step could have written.
  if (statement.hypotheses.some((hypothesis) => "sort" in hypothesis)) {
    return null;
  }

  const read = parseStatement(language, statement, { sort: judgement });
  const conclusion = patternOf(read.conclusion);

  if (
    conclusion?.kind !== "app" ||
    conclusion.term !== theory.focus ||
    conclusion.args.length !== 2
  ) {
    return null;
  }

  const [focused, cited] = conclusion.args as [Term, Term];
  const branch = branchVariable(language, focused);
  // A rule that cites no row, as Cut does, focuses on the empty branch.
  const focus = rowsOf(language, theory, cited, null);
  const side =
    branch === null ? null : rowsOf(language, theory, focused, branch);

  if (focus === null || side === null || branch?.kind !== "variable") {
    return null;
  }

  const sideKeys = new Set(side.map((row) => termKey(language, row)));

  const written: Term[][] = [];
  const marks: Term[][] = [];

  // In citation order, which the engine numbers from the statement.
  for (const premise of read.hypotheses.map(patternOf)) {
    if (
      premise?.kind !== "app" ||
      premise.term !== theory.closes ||
      premise.args.length !== 1
    ) {
      return null;
    }

    const marked: Term[] = [];
    const rows = rowsOf(
      language,
      theory,
      premise.args[0] as Term,
      branch,
      marked,
    );

    if (rows === null) {
      return null;
    }

    // The side rows are on the branch below too; they are not written.
    written.push(rows.filter((row) => !sideKeys.has(termKey(language, row))));
    marks.push(marked);
  }

  return {
    abstraction: null,
    binders: statement.binders,
    branch: branch.name,
    focus,
    marks,
    metas: new Map(
      statement.binders
        .filter((binder) => "sort" in binder.type)
        .map((binder) => [binder.name, binder.binds]),
    ),
    name: statement.name,
    side,
    written,
  };
}

/**
 * A rule's `@view` and `@abstract`, where it has both and the plugs are bare
 * names (`@abstract ph ps ch x a b`). Null otherwise, or where the binders do
 * not name the view's and the rule's: the target and hole the rule's, the
 * hole bound, the rows and plugs the view's.
 */
function abstractionOf(
  language: SurfaceLanguage,
  theory: TreeTheory,
  patterns: RulePatterns,
): Abstraction | null {
  const slots = engineAnnotations(language, patterns.name)
    .find((line) => line.startsWith("@abstract "))
    ?.split(/\s+/u)
    .slice(1);
  const viewed =
    slots?.length === 6
      ? viewPatterns(language, theory, patterns.name)
      : null;

  if (slots === undefined || viewed === null) {
    return null;
  }

  const [target, left, , hole, plug, other] = slots as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];

  return patterns.metas.get(hole) === true &&
    patterns.metas.has(target) &&
    [left, plug, other].every((name) => viewed.metas.has(name))
    ? { hole, left, other, plug, target, view: viewed }
    : null;
}

/**
 * The branch metavariable of a rule's focused branch: the one variable in
 * `ga` or `ga ; side`. Null if there is not exactly one.
 */
function branchVariable(language: SurfaceLanguage, term: Term): Term | null {
  const join = roleIndex(language).termFor("context-join");
  const found: Term[] = [];
  const walk = (node: Term): void => {
    if (node.kind === "variable") {
      found.push(node);
    } else if (node.kind === "app" && node.term === join) {
      node.args.forEach(walk);
    }
  };

  walk(term);

  return found.length === 1 ? (found[0] as Term) : null;
}

/**
 * A branch term's rows, flattened over the join, each unwrapped from its
 * coercion into the branch sort; `branch`, the rule's own branch
 * metavariable, and the empty branch are left out. Null if anything else is
 * in it.
 */
function rowsOf(
  language: SurfaceLanguage,
  theory: TreeTheory,
  term: Term,
  branch: Term | null,
  marks?: Term[],
): Term[] | null {
  const coercions = new Set(
    language.spec.coercions
      .filter(
        (coercion) =>
          coercion.to === theory.branchSort &&
          coercion.from === theory.rowSort,
      )
      .map((coercion) => coercion.name),
  );
  const join = roleIndex(language).termFor("context-join");
  const rows: Term[] = [];
  const walk = (node: Term): boolean => {
    if (node.kind === "app" && node.term === join) {
      return node.args.every(walk);
    }

    if (
      node.kind === "app" &&
      node.term === theory.empty?.term &&
      node.args.length === 0
    ) {
      return true;
    }

    if (
      branch !== null &&
      node.kind === "variable" &&
      branch.kind === "variable" &&
      node.name === branch.name
    ) {
      return true;
    }

    if (
      marks !== undefined &&
      node.kind === "app" &&
      (node.term === theory.mark || node.term === theory.markInstance)
    ) {
      marks.push(node);
      return true;
    }

    if (node.kind === "app" && coercions.has(node.term)) {
      const row = node.args[0];

      if (row === undefined) {
        return false;
      }

      rows.push(row);
      return true;
    }

    return false;
  };

  return walk(term) ? rows : null;
}

/**
 * Where a rule writes its instance: the rows of its premises that mention the
 * binder. Null if a premise writes none.
 */
function instanceSlot(
  language: SurfaceLanguage,
  patterns: RulePatterns,
  binder: string,
): InstanceSlot | null {
  const premises = patterns.written.map((rows) =>
    rows.filter((row) => mentions(row, binder)),
  );
  const templates = premises.flat();
  const template = templates[0];
  const declared = patterns.binders.find((each) => each.name === binder);

  if (
    premises.length === 0 ||
    premises.some((rows) => rows.length === 0) ||
    template === undefined ||
    declared === undefined ||
    !("sort" in declared.type)
  ) {
    return null;
  }

  const sort = declared.type.sort;
  const alone = language.spec.coercions.some(
    (coercion) => coercion.from === sort,
  );
  const variable = occurrence(template, binder);

  if (variable === null) {
    return null;
  }

  const argument =
    template.kind === "app"
      ? template.args.find((each) => mentions(each, binder))
      : undefined;

  return {
    binder,
    shown: alone ? variable : (argument ?? variable),
    sort,
    templates,
  };
}

/**
 * The row a rule writes at `instance` that a written row is: the template it
 * keys like, so instantiated, by canonical form (a template's substitution
 * computes); the first template so instantiated where none does.
 */
export function instanceRow(
  language: SurfaceLanguage,
  slot: InstanceSlot,
  bindings: Bindings,
  row: Term,
  instance: Term,
): Term {
  const at = new Map([...bindings, [slot.binder, instance]]);
  const rows = slot.templates.map((template) => substitute(template, at));
  const key = termKey(language, row);

  return (
    rows.find((each) => termKey(language, each) === key) ?? (rows[0] as Term)
  );
}

/**
 * How a rule's instances at a row are shown, by engine text: as they are, or
 * in the term the rule shows them in (`σ.n` for a step `n`), with the row's
 * bindings filled in.
 */
export function instanceShower(
  language: SurfaceLanguage,
  rule: DevelopmentRule,
  bindings: Bindings,
): (instance: string) => string {
  const slot = rule.instance;

  if (slot === null || slot.shown.kind === "variable") {
    return (instance) => instance;
  }

  return (instance) => {
    const read = readEngine(language, instance, slot.sort);

    return read === null
      ? instance
      : termKey(
          language,
          substitute(slot.shown, new Map([...bindings, [slot.binder, read]])),
        );
  };
}

/** Side rows on a branch that make a general row owe an instance. */
export interface Witness {
  /** The instance they fix, by engine text. */
  readonly instance: string;
  /** The rows, as the rule's side rows, by engine text. */
  readonly rows: readonly string[];
}

/**
 * What a general rule with side rows owes at a row: for each of its
 * statements that names side rows, each way they match rows of the branch
 * once its focus matches the row, the rows and the instance that fixes, an
 * instance once (`σ.n 𝕋 B` makes `σ 𝕋 □A` owe its instance at `n`). None for
 * a rule that counts no instance.
 */
export function witnesses(
  language: SurfaceLanguage,
  rule: DevelopmentRule,
  focus: Term,
  rows: readonly Term[],
): Witness[] {
  const slot = rule.instance;
  const found = new Map<string, Witness>();

  if (slot === null) {
    return [];
  }

  for (const patterns of rule.variants) {
    if (patterns.side.length === 0) {
      continue;
    }

    for (const bindings of ruleMatches(
      language,
      patterns,
      [focus],
      [{ patterns: patterns.side, rows }],
    )) {
      const value = bindings.get(slot.binder);
      const instance = value === undefined ? null : termKey(language, value);
      const side = patterns.side.map((pattern) =>
        termKey(language, substitute(pattern, bindings)),
      );

      if (instance !== null && !found.has(instance)) {
        found.set(instance, { instance, rows: side });
      }
    }
  }

  return [...found.values()];
}

/** The judgement sort's `@relation`, where it names a modus ponens. */
function judgementRelation(
  language: SurfaceLanguage,
  theory: TreeTheory,
): JudgementRelation | null {
  const sort = language.spec.terms.get(theory.closes)?.returnSort;
  const relation =
    sort === undefined ? undefined : language.spec.relations.get(sort);

  return relation === undefined || relation.transport === null
    ? null
    : { mp: relation.transport, refl: relation.refl };
}
