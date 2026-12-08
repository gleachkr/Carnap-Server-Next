/**
 * Montague derivations over the Carnap book's `Prop` system
 * (`carnap-book-prop`), as a corpus for `tests/montague-verify.test.ts`.
 *
 * The `book` cases are the worked derivations of the Carnap book
 * (`Carnap-Book/chapter{3,4,5,6,8}.pandoc`), transcribed with the line numbers
 * dropped and the indentation made regular; the book numbers its closing lines
 * too, so the citations are the book's own. The two Santa derivations of
 * chapter 5 are the book's deliberate mistakes, rewritten in sentence letters
 * (S: Santa is real, U: I am good, R: good children are rewarded, P: I will
 * get a pony), and are expected to fail the way the book says they do.
 *
 * The `problem` cases are solutions to the book's problem sets, written to
 * reach the rules and variants the worked examples do not: each fallback in
 * the theory's chains, the swapped citation orders, a vacuous CD, and boxes
 * nested four deep.
 */

import type { MontagueDiagnosticCode } from "../../src/worker/exercises/aufbau-proof-montague/translate";

export interface MontagueCase {
  /** What the case should come to. */
  readonly expect:
    | { readonly kind: "verifies" }
    /** Translates cleanly, and the engine refuses it. */
    | { readonly kind: "refused" }
    /** The language refuses one of its formulas. */
    | { readonly kind: "formula" }
    /** The translator itself reports this structural problem. */
    | { readonly code: MontagueDiagnosticCode; readonly kind: "diagnostic" };
  /** The goal declaration, theorem `t`, in the system's own notation. */
  readonly goal: string;
  readonly name: string;
  readonly proof: string;
  /** The built-in system it is set in; the Carnap book's `Prop` if absent. */
  readonly system?: string;
}

const verifies = { kind: "verifies" } as const;

function lines(...text: string[]): string {
  return text.join("\n");
}

export const MONTAGUE_BOOK_CASES: readonly MontagueCase[] = [
  {
    name: "ch3 direct derivation by MP",
    goal: "theorem t: $ P, P->Q, Q->R ⊢ R $;",
    proof: lines(
      "Show: R",
      "    P    :PR",
      "    P->Q :PR",
      "    Q->R :PR",
      "    Q    :MP 2,3",
      "    R    :MP 4,5",
      ":DD 6",
    ),
    expect: verifies,
  },
  {
    name: "ch3 direct derivation by MT, antecedent cited first",
    goal: "theorem t: $ P->Q, ~P->R, ~Q ⊢ R $;",
    proof: lines(
      "Show: R",
      "    P->Q  :PR",
      "    ~P->R :PR",
      "    ~Q    :PR",
      "    ~P    :MT 2,4",
      "    R     :MP 5,3",
      ":DD 6",
    ),
    expect: verifies,
  },
  {
    name: "ch3 direct derivation by DNE",
    goal: "theorem t: $ ~P->Q, ~Q ⊢ P $;",
    proof: lines(
      "Show:P",
      "    ~P->Q :PR",
      "    ~Q    :PR",
      "    ~~P   :MT 2,3",
      "    P     :DNE 4",
      ":DD 5",
    ),
    expect: verifies,
  },
  {
    name: "ch4 conditional derivation",
    goal: "theorem t: $ P->Q, Q->R ⊢ P->R $;",
    proof: lines(
      "Show:P->R",
      "    P           :AS",
      "    P->Q        :PR",
      "    Q->R        :PR",
      "    Q           :MP 2,3",
      "    R           :MP 4,5",
      ":CD 6",
    ),
    expect: verifies,
  },
  {
    name: "ch4 conditional derivation with MT, negation cited first",
    goal: "theorem t: $ P -> (~Q -> R), ~R ⊢ P -> Q $;",
    proof: lines(
      "Show:P -> Q",
      "    P              :AS",
      "    P -> (~Q -> R) :PR",
      "    ~R             :PR",
      "    ~Q -> R        :MP 2,3",
      "    ~~Q            :MT 4,5",
      "    Q              :DNE 6",
      ":CD 7",
    ),
    expect: verifies,
  },
  {
    name: "ch4 conditional derivation with DNI",
    goal: "theorem t: $ P -> (Q -> (R -> S)), ~Q->~R, R ⊢ P -> S $;",
    proof: lines(
      "Show: P -> S",
      "    P                    :AS",
      "    P -> (Q -> (R -> S)) :PR",
      "    ~Q->~R               :PR",
      "    R                    :PR",
      "    Q -> (R -> S)        :MP 2,3",
      "    ~~R                  :DNI 5",
      "    ~~Q                  :MT 4,7",
      "    Q                    :DNE 8",
      "    R -> S               :MP 9 6",
      "    S                    :MP 10 5",
      ":CD 11",
    ),
    expect: verifies,
  },
  {
    name: "ch5 Santa: a rule that does not fit",
    goal: "theorem t: $ S -> R ⊢ S -> (U -> P) $;",
    proof: lines(
      "Show: S -> (U -> P)",
      "    S              :AS",
      "    Show: U -> P",
      "        U          :AS",
      "        S -> R     :PR",
      "        R          :MP 2 5",
      "        P          :MP 4 6",
      "    :CD 7",
      ":CD 3",
    ),
    expect: { kind: "refused" },
  },
  {
    name: "ch5 Santa: citing into a closed box",
    goal: "theorem t: $ S -> R ⊢ S -> P $;",
    proof: lines(
      "Show: S -> P",
      "    S              :AS",
      "    Show: U -> P",
      "        U          :AS",
      "        S -> R     :PR",
      "        R          :MP 2 5",
      "        P          :MP 4 6",
      "    :CD 7",
      ":CD 7",
    ),
    expect: { code: "inaccessible_reference", kind: "diagnostic" },
  },
  {
    name: "ch5 nested conditional derivation",
    goal: "theorem t: $ P -> (Q -> R), ~Q -> S ⊢ P -> (~S -> R) $;",
    proof: lines(
      "Show: P-> (~S-> R)",
      "    P              :AS",
      "    P -> (Q -> R)  :PR",
      "    ~Q -> S        :PR",
      "    Q -> R         :MP 2 3",
      "    Show: ~S -> R",
      "        ~S           :AS",
      "        ~~Q          :MT 7 4",
      "        Q            :DN 8",
      "        R            :MP 9 5",
      "    :CD 10",
      ":CD 6",
    ),
    expect: verifies,
  },
  {
    name: "ch5 a closed Show line cited by a later line",
    goal: "theorem t: $ (P -> R) -> S, P -> Q, Q -> R ⊢ S $;",
    proof: lines(
      "Show: S",
      "    (P -> R)-> S    :PR",
      "    P -> Q          :PR",
      "    Q -> R          :PR",
      "    Show: P -> R",
      "        P           :AS",
      "        Q           :MP 3 6",
      "        R           :MP 4 7",
      "    :CD 8",
      "    S               :MP 2,5",
      ":DD 10",
    ),
    expect: verifies,
  },
  {
    name: "ch6 indirect derivation",
    goal: "theorem t: $ P->~P ⊢ ~P $;",
    proof: lines(
      "Show: ~P",
      "    P     :AS",
      "    P->~P :PR",
      "    ~P    :MP 2 3",
      ":ID 2 4",
    ),
    expect: verifies,
  },
  {
    name: "ch6 indirect derivation from two premises",
    goal: "theorem t: $ P->Q, P->~Q ⊢ ~P $;",
    proof: lines(
      "Show: ~P",
      "    P      :AS",
      "    P->Q   :PR",
      "    Q      :MP 2 3",
      "    P->~Q  :PR",
      "    ~Q     :MP 2 5",
      ":ID 4 6",
    ),
    expect: verifies,
  },
  {
    name: "ch6 indirect derivation inside a conditional one",
    goal: "theorem t: $ P->Q ⊢ (P -> ~Q) -> ~P $;",
    proof: lines(
      "Show: (P -> ~Q) -> ~P",
      "    P->~Q     :AS",
      "    Show: ~P",
      "        P      :AS",
      "        P->Q   :PR",
      "        Q      :MP 5 4",
      "        ~Q     :MP 2 4",
      "    :ID 6 7",
      ":CD 3",
    ),
    expect: verifies,
  },
  {
    name: "ch8 indirect derivation, negation cited first",
    goal: "theorem t: $ P, ~Q ⊢ ~(P -> Q) $;",
    proof: lines(
      "Show: ~(P -> Q)",
      "    P -> Q :AS",
      "    P      :PR",
      "    ~Q     :PR",
      "    Q      :MP 2 3",
      ":ID 4 5",
    ),
    expect: verifies,
  },
];

export const MONTAGUE_PROBLEM_CASES: readonly MontagueCase[] = [
  {
    name: "9.1 simplification and addition",
    goal: "theorem t: $ P/\\Q ⊢ P\\/Q $;",
    proof: lines(
      "Show: P \\/ Q",
      "    P /\\ Q   :PR",
      "    P        :S 2",
      "    P \\/ Q   :ADD 3",
      ":DD 4",
    ),
    expect: verifies,
  },
  {
    name: "9.2 a theorem: simplification to either side, then ID",
    goal: "theorem t: $ _ ⊢ ~(P/\\~P) $;",
    proof: lines(
      "Show: ~(P /\\ ~P)",
      "    P /\\ ~P  :AS",
      "    P        :S 2",
      "    ~P       :S 2",
      ":ID 3 4",
    ),
    expect: verifies,
  },
  {
    name: "9.6 two boxes, adjunction in either order, CB",
    goal: "theorem t: $ _ ⊢ P/\\Q <-> Q/\\P $;",
    proof: lines(
      "Show: P /\\ Q <-> Q /\\ P",
      "    Show: P /\\ Q -> Q /\\ P",
      "        P /\\ Q   :AS",
      "        P        :S 3",
      "        Q        :S 3",
      "        Q /\\ P   :ADJ 4 5",
      "    :CD 6",
      "    Show: Q /\\ P -> P /\\ Q",
      "        Q /\\ P   :AS",
      "        Q        :S 9",
      "        P        :S 9",
      "        P /\\ Q   :ADJ 11 10",
      "    :CD 12",
      "    P /\\ Q <-> Q /\\ P   :CB 2 8",
      ":DD 14",
    ),
    expect: verifies,
  },
  {
    name: "9.7 modus tollendo ponens, both citation orders",
    goal: "theorem t: $ P\\/~Q, Q\\/R, ~P ⊢ R $;",
    proof: lines(
      "Show: R",
      "    P \\/ ~Q   :PR",
      "    Q \\/ R    :PR",
      "    ~P        :PR",
      "    ~Q        :MTP 4 2",
      "    R         :MTP 3 5",
      ":DD 6",
    ),
    expect: verifies,
  },
  {
    name: "MTP on the right disjunct",
    goal: "theorem t: $ P\\/Q, ~Q ⊢ P $;",
    proof: lines(
      "Show: P",
      "    P \\/ Q  :PR",
      "    ~Q      :PR",
      "    P       :MTP 3 2",
      ":DD 4",
    ),
    expect: verifies,
  },
  {
    name: "BC to the converse",
    goal: "theorem t: $ P <-> Q, Q ⊢ P $;",
    proof: lines(
      "Show: P",
      "    P <-> Q  :PR",
      "    Q        :PR",
      "    Q -> P   :BC 2",
      "    P        :MP 4 3",
      ":DD 5",
    ),
    expect: verifies,
  },
  {
    name: "a vacuous conditional derivation",
    goal: "theorem t: $ Q ⊢ P -> Q $;",
    proof: lines("Show: P -> Q", "    Q   :PR", ":CD 2"),
    expect: verifies,
  },
  {
    name: "8.10 Peirce's law, four boxes deep",
    goal: "theorem t: $ _ ⊢ ((P->Q)->P)->P $;",
    proof: lines(
      "Show: ((P -> Q) -> P) -> P",
      "    (P -> Q) -> P   :AS",
      "    Show: ~~P",
      "        ~P          :AS",
      "        Show: P -> Q",
      "            P       :AS",
      "            Show: ~~Q",
      "                ~Q  :AS",
      "            :ID 6 4",
      "            Q       :DNE 7",
      "        :CD 10",
      "        P           :MP 2 5",
      "    :ID 12 4",
      "    P               :DNE 3",
      ":CD 14",
    ),
    expect: verifies,
  },
  {
    name: "a premise the problem does not have",
    goal: "theorem t: $ P ⊢ P \\/ Q $;",
    proof: lines(
      "Show: P \\/ Q",
      "    Q       :PR",
      "    P \\/ Q  :ADD 2",
      ":DD 3",
    ),
    expect: { kind: "refused" },
  },
  {
    name: "an assumption CD does not discharge",
    goal: "theorem t: $ _ ⊢ P $;",
    proof: lines("Show: P", "    P   :AS", ":DD 2"),
    expect: { kind: "refused" },
  },
];

/** Excluded middle, by an ID that affirms what its box assumed false. */
const EXCLUDED_MIDDLE = lines(
  "Show: P \\/ ~P",
  "    ~(P \\/ ~P)    :AS",
  "    Show: ~P",
  "        P         :AS",
  "        P \\/ ~P   :ADD 4",
  "    :ID 5 2",
  "    P \\/ ~P       :ADD 3",
  ":ID 7 2",
);

/**
 * Kalish and Montague's `SC` is the book's `Prop` with ID classical, so the
 * one derivation that tells them apart is set in both: the closing ID affirms
 * `P ∨ ¬P` from the contradiction its denial led to, which only the
 * classical rule may do. The ID inside it denies an assumption, which both
 * allow. `SC` also has Kalish and Montague's R, which the book does not.
 */
export const MONTAGUE_CLASSICAL_CASES: readonly MontagueCase[] = [
  {
    name: "repetition brings a line into a box for DD",
    goal: "theorem t: $ P ⊢ Q -> P $;",
    proof: lines(
      "Show: Q -> P",
      "    P        :PR",
      "    Show: Q -> P",
      "        Q    :AS",
      "        P    :R 2",
      "    :CD 5",
      ":DD 3",
    ),
    system: "kalish-montague-sc",
    expect: verifies,
  },
  {
    name: "excluded middle, by classical ID",
    goal: "theorem t: $ _ ⊢ P \\/ ~P $;",
    proof: EXCLUDED_MIDDLE,
    system: "kalish-montague-sc",
    expect: verifies,
  },
  {
    name: "excluded middle is refused by the book's constructive ID",
    goal: "theorem t: $ _ ⊢ P \\/ ~P $;",
    proof: EXCLUDED_MIDDLE,
    expect: { kind: "refused" },
  },
  {
    name: "classical ID, the negation cited first",
    goal: "theorem t: $ ~P -> Q, ~Q ⊢ P $;",
    proof: lines(
      "Show: P",
      "    ~P        :AS",
      "    ~P -> Q   :PR",
      "    Q         :MP 3 2",
      "    ~Q        :PR",
      ":ID 5 4",
    ),
    system: "kalish-montague-sc",
    expect: verifies,
  },
  {
    name: "the constructive forms are still there",
    goal: "theorem t: $ P->~P ⊢ ~P $;",
    proof: lines(
      "Show: ~P",
      "    P     :AS",
      "    P->~P :PR",
      "    ~P    :MP 2 3",
      ":ID 2 4",
    ),
    system: "kalish-montague-sc",
    expect: verifies,
  },
  {
    name: "the book closes a box with a closing line, not a rule on its Show line",
    goal: "theorem t: $ P ⊢ P $;",
    proof: lines("Show: P :DD", "    P :PR"),
    system: "kalish-montague-sc",
    expect: { code: "rule_on_show_not_taken", kind: "diagnostic" },
  },
  {
    name: "a rule that closes a box is refused on an ordinary line",
    goal: "theorem t: $ Q ⊢ P -> Q $;",
    proof: lines(
      "Show: P -> Q",
      "    P        :AS",
      "    Q        :PR",
      "    P -> Q   :CD 3",
      ":DD 4",
    ),
    expect: { code: "closing_rule_on_line", kind: "diagnostic" },
  },
  {
    name: "a closing line takes only a rule that closes a box",
    goal: "theorem t: $ P, P -> Q ⊢ Q $;",
    proof: lines(
      "Show: Q",
      "    P        :PR",
      "    P -> Q   :PR",
      ":MP 2 3",
    ),
    expect: { code: "rule_does_not_close", kind: "diagnostic" },
  },
];

const FOL = "carnap-book-fol";

/**
 * The Carnap book's `FirstOrder`: its chapter 12 derivations, solutions to
 * its problems, and the rules the worked examples leave out. The book's first
 * UD example cites `PR` for the assumption of a conditional derivation, which
 * a problem with no premises cannot satisfy; it is transcribed with `AS`.
 * The eigenvariable cases are the ones a sound system must refuse.
 */
export const MONTAGUE_FOL_CASES: readonly MontagueCase[] = [
  {
    name: "ch12 universal derivation around a conditional one",
    goal: "theorem t {x: var} {c: name}: $ _ ⊢ Ax(F(x)->F(x)) $;",
    proof: lines(
      "Show: Ax(F(x)->F(x))",
      "    Show: F(c)->F(c)",
      "        F(c)   :AS",
      "    :CD 3",
      ":UD 2",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "ch12 universal derivation from an instance",
    goal: "theorem t {x: var} {c: name}: $ Ax(F(x)/\\G(x)) ⊢ AxF(x) $;",
    proof: lines(
      "Show: AxF(x)",
      "    Ax(F(x)/\\G(x))  :PR",
      "    F(c)/\\G(c)      :UI 2",
      "    F(c)            :S 3",
      ":UD 4",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "ch12 existential derivation",
    goal: "theorem t {x: var} {c: name}: $ ExF(x) ; Ax(F(x)->G(x)) ⊢ ExG(x) $;",
    proof: lines(
      "Show: ExG(x)",
      "    ExF(x)            :PR",
      "    Ax(F(x)->G(x))    :PR",
      "    Show: ExG(x)",
      "        F(c)          :AS",
      "        F(c)->G(c)    :UI 3",
      "        G(c)          :MP 5 6",
      "        ExG(x)        :EG 7",
      "    :ED 2 8 5",
      ":DD 4",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "ED with its three citations in another order",
    goal: "theorem t {x: var} {c: name}: $ ExF(x) ; Ax(F(x)->G(x)) ⊢ ExG(x) $;",
    proof: lines(
      "Show: ExG(x)",
      "    ExF(x)            :PR",
      "    Ax(F(x)->G(x))    :PR",
      "    Show: ExG(x)",
      "        F(c)          :AS",
      "        F(c)->G(c)    :UI 3",
      "        G(c)          :MP 5 6",
      "        ExG(x)        :EG 7",
      "    :ED 5 2 8",
      ":DD 4",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "17.4 indirect derivation with UI",
    goal: "theorem t {x: var} {d: name}: $ Ax-F(x) ; F(d) ⊢ -AxF(x) $;",
    proof: lines(
      "Show: -AxF(x)",
      "    AxF(x)    :AS",
      "    F(d)      :PR",
      "    Ax-F(x)   :PR",
      "    -F(d)     :UI 4",
      ":ID 3 5",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "17.5 quantifier negation",
    goal: "theorem t {x: var}: $ -ExF(x) ⊢ Ax-F(x) $;",
    proof: lines(
      "Show: Ax-F(x)",
      "    -ExF(x)   :PR",
      "    Ax-F(x)   :QN 2",
      ":DD 3",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "17.10 quantifier negation, another exchange",
    goal: "theorem t {x: var}: $ Ex-F(x) ⊢ -AxF(x) $;",
    proof: lines(
      "Show: -AxF(x)",
      "    Ex-F(x)   :PR",
      "    -AxF(x)   :QN 2",
      ":DD 3",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "Leibniz's law, the identity cited second or first",
    goal: "theorem t {a b: name}: $ F(a) ; a = b ⊢ F(b) /\\ F(b) $;",
    proof: lines(
      "Show: F(b) /\\ F(b)",
      "    F(a)          :PR",
      "    a = b         :PR",
      "    F(b)          :LL 2 3",
      "    F(b)          :LL 3 2",
      "    F(b) /\\ F(b)  :ADJ 4 5",
      ":DD 6",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "Leibniz's law backwards",
    goal: "theorem t {a b: name}: $ F(b) ; a = b ⊢ F(a) $;",
    proof: lines(
      "Show: F(a)",
      "    F(b)    :PR",
      "    a = b   :PR",
      "    F(a)    :LL 2 3",
      ":DD 4",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "Leibniz's law's converse denies an identity",
    goal: "theorem t {a b: name}: $ F(a) ; -F(b) ⊢ -(a = b) $;",
    proof: lines(
      "Show: -(a = b)",
      "    F(a)      :PR",
      "    -F(b)     :PR",
      "    -(a = b)  :LL 2 3",
      ":DD 4",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "identity and symmetry",
    goal: "theorem t {a b: name}: $ a = b ⊢ b = a /\\ a = a $;",
    proof: lines(
      "Show: b = a /\\ a = a",
      "    a = b          :PR",
      "    b = a          :Sm 2",
      "    a = a          :Id",
      "    b = a /\\ a = a :ADJ 3 4",
      ":DD 5",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "Euclid's law, inside a function and inside a nested one",
    goal: "theorem t {a b c: name}: $ a = b ⊢ f(a) = f(b) /\\ g(f(a),c) = g(f(b),c) $;",
    proof: lines(
      "Show: f(a) = f(b) /\\ g(f(a),c) = g(f(b),c)",
      "    a = b                                     :PR",
      "    f(a) = f(b)                               :EL 2",
      "    g(f(a),c) = g(f(b),c)                     :EL 2",
      "    f(a) = f(b) /\\ g(f(a),c) = g(f(b),c)      :ADJ 3 4",
      ":DD 5",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "Euclid's law the other way about, and leaving an occurrence alone",
    goal: "theorem t {a b: name}: $ a = b ⊢ f(b) = f(a) /\\ g(a,a) = g(a,b) $;",
    proof: lines(
      "Show: f(b) = f(a) /\\ g(a,a) = g(a,b)",
      "    a = b                               :PR",
      "    f(b) = f(a)                         :EL 2",
      "    g(a,a) = g(a,b)                     :EL 2",
      "    f(b) = f(a) /\\ g(a,a) = g(a,b)      :ADJ 3 4",
      ":DD 5",
    ),
    system: FOL,
    expect: verifies,
  },
  {
    name: "Euclid's law refuses a change outside the identity's terms",
    goal: "theorem t {a b: name}: $ a = b ⊢ f(a) = g(b) $;",
    proof: lines(
      "Show: f(a) = g(b)",
      "    a = b        :PR",
      "    f(a) = g(b)  :EL 2",
      ":DD 3",
    ),
    system: FOL,
    expect: { kind: "refused" },
  },
  {
    name: "Euclid's law refuses a term the identity does not name",
    goal: "theorem t {a b c: name}: $ a = b ⊢ f(c) = f(b) $;",
    proof: lines(
      "Show: f(c) = f(b)",
      "    a = b        :PR",
      "    f(c) = f(b)  :EL 2",
      ":DD 3",
    ),
    system: FOL,
    expect: { kind: "refused" },
  },
  {
    name: "UD on a name a premise mentions is refused",
    goal: "theorem t {x: var} {c: name}: $ F(c) ⊢ AxF(x) $;",
    proof: lines("Show: AxF(x)", "    F(c)   :PR", ":UD 2"),
    system: FOL,
    expect: { kind: "refused" },
  },
  {
    name: "ED whose conclusion mentions the name is refused",
    goal: "theorem t {x: var} {c: name}: $ ExF(x) ⊢ F(c) $;",
    proof: lines(
      "Show: F(c)",
      "    ExF(x)      :PR",
      "    Show: F(c)",
      "        F(c)    :AS",
      "    :ED 2 4 4",
      ":DD 3",
    ),
    system: FOL,
    expect: { kind: "refused" },
  },
];

const HARDEGREE = "hardegree-sl";

/**
 * Hardegree's `SL`, the rule on the Show line and the box's lines cited by
 * the rule's shape: CD, ID and ~D take the box's first line as the
 * assumption and its last as the conclusion; &D takes its last two; DD its
 * last; SC2 its last two and the disjunction its Show line cites; ∨D2 its
 * first two and its last. Each case is the smallest that exercises one.
 */
export const MONTAGUE_HARDEGREE_CASES: readonly MontagueCase[] = [
  {
    name: "CD, nested, closing at the end",
    goal: "theorem t: $ _ ⊢ P → (Q → P) $;",
    proof: lines(
      "Show P → (Q → P)  :CD",
      "    P             :AS",
      "    Show Q → P    :CD",
      "        Q         :AS",
      "        P         :REP 2",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "ID affirms what was denied",
    goal: "theorem t: $ ~~P ⊢ P $;",
    proof: lines(
      "Show P :ID",
      "    ~P    :AS",
      "    ~~P   :PR",
      "    ⨳     :⨳I 3 2",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "~D denies what was assumed",
    goal: "theorem t: $ P → Q , ~Q ⊢ ~P $;",
    proof: lines(
      "Show ~P :~D",
      "    P      :AS",
      "    P → Q  :PR",
      "    Q      :→O 3 2",
      "    ~Q     :PR",
      "    ⨳      :⨳I 5 4",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "&D on the box's last two lines",
    goal: "theorem t: $ P , Q ⊢ P & Q $;",
    proof: lines("Show P & Q :&D", "    P :PR", "    Q :PR"),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "DD on the box's last line, the box closed by a dedent",
    goal: "theorem t: $ P & Q ⊢ Q & Q $;",
    proof: lines(
      "Show Q & Q :&D",
      "    Show Q :DD",
      "        P & Q  :PR",
      "        Q      :&O 3",
      "    Q :REP 2",
      "    Q :REP 2",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "SC2 cites its disjunction on the Show line",
    goal: "theorem t: $ P ∨ Q , P → R , Q → R ⊢ R $;",
    proof: lines(
      "P ∨ Q        :PR",
      "Show R :SC2 1",
      "    P → R    :PR",
      "    Q → R    :PR",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "SC2's cases as boxes, each headed by the disjunct it assumes",
    goal: "theorem t: $ P ∨ Q , P → R , Q → R ⊢ R $;",
    proof: lines(
      "P ∨ Q        :PR",
      "P → R        :PR",
      "Q → R        :PR",
      "Show R :SC2 1",
      "    P        :AS",
      "        R    :→O 2 5",
      "    Q        :AS",
      "        R    :→O 3 7",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "SC2's cases showing their conclusion by DD, as Hardegree writes them",
    goal: "theorem t: $ P ∨ Q , P → R , Q → R ⊢ R $;",
    proof: lines(
      "P ∨ Q        :PR",
      "P → R        :PR",
      "Q → R        :PR",
      "Show R :SC2 1",
      "    P        :AS",
      "        Show R :DD",
      "            R :→O 2 5",
      "    Q        :AS",
      "        Show R :DD",
      "            R :→O 3 8",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "SC3's cases as boxes",
    goal: "theorem t: $ P ∨ Q ∨ R , P → S , Q → S , R → S ⊢ S $;",
    proof: lines(
      "P ∨ Q ∨ R    :PR",
      "Show S :SC3 1",
      "    P        :AS",
      "        P → S :PR",
      "        S    :→O 4 3",
      "    Q        :AS",
      "        Q → S :PR",
      "        S    :→O 7 6",
      "    R        :AS",
      "        R → S :PR",
      "        S    :→O 10 9",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "SC6's cases as boxes, the largest n the theory has",
    goal: "theorem t: $ P ∨ Q ∨ R ∨ S ∨ T ∨ U , P → V , Q → V , R → V , S → V , T → V , U → V ⊢ V $;",
    proof: lines(
      "P ∨ Q ∨ R ∨ S ∨ T ∨ U :PR",
      "Show V :SC6 1",
      "    P        :AS",
      "        P → V :PR",
      "        V    :→O 4 3",
      "    Q        :AS",
      "        Q → V :PR",
      "        V    :→O 7 6",
      "    R        :AS",
      "        R → V :PR",
      "        V    :→O 10 9",
      "    S        :AS",
      "        S → V :PR",
      "        V    :→O 13 12",
      "    T        :AS",
      "        T → V :PR",
      "        V    :→O 16 15",
      "    U        :AS",
      "        U → V :PR",
      "        V    :→O 19 18",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "SC unnumbered, as Hardegree writes it: two cases",
    goal: "theorem t: $ P ∨ Q , P → R , Q → R ⊢ R $;",
    proof: lines(
      "P ∨ Q        :PR",
      "Show R :SC 1",
      "    P        :AS",
      "        P → R :PR",
      "        R    :→O 4 3",
      "    Q        :AS",
      "        Q → R :PR",
      "        R    :→O 7 6",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "a number is an upper bound: SC3 on two cases falls back to SC2",
    goal: "theorem t: $ P ∨ Q , P → R , Q → R ⊢ R $;",
    proof: lines(
      "P ∨ Q        :PR",
      "Show R :SC3 1",
      "    P        :AS",
      "        P → R :PR",
      "        R    :→O 4 3",
      "    Q        :AS",
      "        Q → R :PR",
      "        R    :→O 7 6",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "CD written as a case box: its assumption on top, its consequent last",
    goal: "theorem t: $ Q ⊢ P → Q $;",
    proof: lines("Show P → Q :CD", "    P        :AS", "        Q    :PR"),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "a case cannot use another case's assumption",
    goal: "theorem t: $ P ∨ Q ⊢ P $;",
    proof: lines(
      "P ∨ Q        :PR",
      "Show P :SC2 1",
      "    P        :AS",
      "        P    :REP 3",
      "    Q        :AS",
      "        P    :REP 3",
    ),
    system: HARDEGREE,
    expect: { code: "inaccessible_reference", kind: "diagnostic" },
  },
  {
    name: "∨D2 assumes both denials first",
    goal: "theorem t: $ ~P → Q ⊢ P ∨ Q $;",
    proof: lines(
      "Show P ∨ Q :∨D2",
      "    ~P       :AS",
      "    ~Q       :AS",
      "    ~P → Q   :PR",
      "    Q        :→O 4 2",
      "    ⨳        :⨳I 3 5",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "∨D4 assumes all four denials first, in disjunct order",
    goal: "theorem t: $ ~P → (~Q → (~R → S)) ⊢ P ∨ Q ∨ R ∨ S $;",
    proof: lines(
      "Show P ∨ Q ∨ R ∨ S :∨D4",
      "    ~P                :AS",
      "    ~Q                :AS",
      "    ~R                :AS",
      "    ~S                :AS",
      "    ~P → (~Q → (~R → S)) :PR",
      "    ~Q → (~R → S)     :→O 6 2",
      "    ~R → S            :→O 7 3",
      "    S                 :→O 8 4",
      "    ⨳                 :⨳I 9 5",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "∨D unnumbered, as Hardegree's example writes it: two denials",
    goal: "theorem t: $ ~P → Q ⊢ P ∨ Q $;",
    proof: lines(
      "Show P ∨ Q :∨D",
      "    ~P       :AS",
      "    ~Q       :AS",
      "    ~P → Q   :PR",
      "    Q        :→O 4 2",
      "    ⨳        :⨳I 3 5",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "∨ID, Hardegree's name for it, with three denials",
    goal: "theorem t: $ ~P → (~Q → R) ⊢ P ∨ Q ∨ R $;",
    proof: lines(
      "Show P ∨ Q ∨ R :∨ID",
      "    ~P            :AS",
      "    ~Q            :AS",
      "    ~R            :AS",
      "    ~P → (~Q → R) :PR",
      "    ~Q → R        :→O 5 2",
      "    R             :→O 6 3",
      "    ⨳             :⨳I 4 7",
    ),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "Hardegree writes the rule on the Show line, not on a closing line",
    goal: "theorem t: $ P ⊢ P $;",
    proof: lines("Show P", "    P :PR", ":DD 2"),
    system: HARDEGREE,
    expect: { code: "closing_line_not_taken", kind: "diagnostic" },
  },
  {
    name: "a Hardegree Show line without a rule is told to take one",
    goal: "theorem t: $ P ⊢ P $;",
    proof: lines("Show P", "    P :PR", "P :PR"),
    system: HARDEGREE,
    expect: { code: "show_needs_rule", kind: "diagnostic" },
  },
  {
    name: "any rule may close a Hardegree box, citing its last lines",
    goal: "theorem t: $ P, Q ⊢ P & Q $;",
    proof: lines("Show P & Q :&I", "    P :PR", "    Q :PR"),
    system: HARDEGREE,
    expect: verifies,
  },
  {
    name: "DD closes a box, so an ordinary line reiterates with REP",
    goal: "theorem t: $ P ⊢ P $;",
    proof: lines("Show P :DD", "    P :PR", "    P :DD 2"),
    system: HARDEGREE,
    expect: { code: "closing_rule_on_line", kind: "diagnostic" },
  },
  {
    name: "CD whose box does not open with an assumption, ended by a dedent",
    goal: "theorem t: $ Q ⊢ P → Q $;",
    proof: lines("Show P → Q :CD", "    Q :PR", "    Q :REP 2", "Q :PR"),
    system: HARDEGREE,
    expect: { code: "box_needs_assumptions", kind: "diagnostic" },
  },
  {
    name: "&D on a box with one line, ended by a dedent",
    goal: "theorem t: $ P ⊢ P & P $;",
    proof: lines("Show P & P :&D", "    P :PR", "P :PR"),
    system: HARDEGREE,
    expect: { code: "box_too_short", kind: "diagnostic" },
  },
  {
    name: "the same box still open at the end: unfinished, refused, unreported",
    goal: "theorem t: $ P ⊢ P & P $;",
    proof: lines("Show P & P :&D", "    P :PR"),
    system: HARDEGREE,
    expect: { kind: "refused" },
  },
];

const BONEVAC = "bonevac-sl";

/**
 * Bonevac's `SL`: no rule on a Show line, the box closing by what its first
 * line is — an ACP line by conditional proof, an AIP line by indirect proof,
 * anything else by direct proof — and the replacement rules rewriting inside
 * a sentence.
 */
export const MONTAGUE_BONEVAC_CASES: readonly MontagueCase[] = [
  {
    name: "conditional proof by ACP, nested",
    goal: "theorem t: $ _ ⊢ p → (q → p) $;",
    proof: lines(
      "Show p → (q → p)",
      "    p           :ACP",
      "    Show q → p",
      "        q       :ACP",
      "        p       :R 2",
    ),
    system: BONEVAC,
    expect: verifies,
  },
  {
    name: "indirect proof by AIP, denying what was assumed",
    goal: "theorem t: $ p → q , ~q ⊢ ~p $;",
    proof: lines(
      "p → q    :A",
      "~q       :A",
      "Show ~p",
      "    p    :AIP",
      "    q    :→E 1 4",
      "    ~q   :R 2",
    ),
    system: BONEVAC,
    expect: verifies,
  },
  {
    name: "indirect proof by AIP, affirming what was denied, the pair reversed",
    goal: "theorem t: $ ~~p ⊢ p $;",
    proof: lines("~~p :A", "Show p", "    ~p   :AIP", "    ~~p  :R 1"),
    system: BONEVAC,
    expect: verifies,
  },
  {
    name: "direct proof, by default, then a closing written out",
    goal: "theorem t: $ p & q ⊢ q & p $;",
    proof: lines(
      "p & q :A",
      "Show q & p",
      "    q      :&E 1",
      "    p      :&E 1",
      "    q & p  :&I 3 4",
    ),
    system: BONEVAC,
    expect: verifies,
  },
  {
    name: "replacement inside a sentence: DN under a conditional",
    goal: "theorem t: $ ~~p → q ⊢ p → q $;",
    proof: lines("~~p → q :A", "p → q   :DN 1"),
    system: BONEVAC,
    expect: verifies,
  },
  {
    name: "replacement: De Morgan and commutation",
    goal: "theorem t: $ ~(p & q) ⊢ ~q ∨ ~p $;",
    proof: lines("~(p & q) :A", "~p ∨ ~q  :¬& 1", "~q ∨ ~p  :∨C 2"),
    system: BONEVAC,
    expect: verifies,
  },
  {
    name: "∨E cites its premises in any order",
    goal: "theorem t: $ p ∨ q , p → r , q → r ⊢ r $;",
    proof: lines("p → r :A", "q → r :A", "p ∨ q :A", "r     :∨E 2 3 1"),
    system: BONEVAC,
    expect: verifies,
  },
  {
    name: "a premise that is not one of the goal's",
    goal: "theorem t: $ p ⊢ p $;",
    proof: lines("q :A", "p :A"),
    system: BONEVAC,
    expect: { kind: "refused" },
  },
  {
    name: "premises open the proof: one after an ordinary line is refused",
    goal: "theorem t: $ p , q ⊢ p & q $;",
    proof: lines("p     :A", "p & p :&I 1 1", "q     :A", "p & q :&I 1 3"),
    system: BONEVAC,
    expect: { code: "premise_not_at_top", kind: "diagnostic" },
  },
  {
    name: "premises open the proof: one inside a box is refused",
    goal: "theorem t: $ p ⊢ q → p $;",
    proof: lines("Show q → p", "    q :ACP", "    p :A"),
    system: BONEVAC,
    expect: { code: "premise_not_at_top", kind: "diagnostic" },
  },
  {
    name: "chained connectives must be bracketed",
    goal: "theorem t: $ p & (q & r) ⊢ (p & q) & r $;",
    proof: lines("p & (q & r) :A", "p & q & r   :&A 1"),
    system: BONEVAC,
    expect: { kind: "formula" },
  },
];
