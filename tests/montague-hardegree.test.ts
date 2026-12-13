/**
 * Hardegree's systems past K, and his sense of "new", end to end: the format,
 * the side-condition search, the compile, and the diagnosis pass, as the
 * widget runs them (`tests/helpers/montague-diagnosis.ts`). Each case pins
 * whether a certificate comes out and what each marked source line carries,
 * 1-based as the book numbers them: the codes of its errors, or "W" for an
 * unmet side condition.
 *
 * The derivations are the book's where it has them (*Modal Logic*: ch. 3 §§4–6
 * for L, §17 for WT(L), ch. 6 §B.3 for MPL), in the book's own index
 * spelling (`P/1`, `012`), and counterfeits for each "new".
 * "Old" is Hardegree's throughout (ch. 4 §14, ch. 6 §11): a name or world on a
 * line neither boxed nor cancelled — so an open Show line makes one old, and
 * one a closed box used is new again (`name_old`).
 */

import { describe, expect, test } from "bun:test";
import { proofText } from "../src/worker/exercise-kit/proof/formulas";
import { montagueBoxRules } from "../src/worker/exercises/aufbau-proof-montague/box-rules";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
import { montagueMarks } from "./helpers/montague-diagnosis";

interface Case {
  readonly certificate: boolean;
  readonly goal: string;
  readonly marks: Readonly<Record<string, string>>;
  readonly name: string;
  readonly proof: readonly string[];
  readonly system: string;
}

// Hardegree's old and new, in K
const K_OLD: readonly Case[] = [
  {
    certificate: true,
    goal: "theorem t: $ □(P→R)/0 , ◇P/0 , □(Q→S)/0 , ◇Q/0 ⊢ (◇R & ◇S)/0 $;",
    marks: {},
    name: "K: ◇O reuses a world from a closed box",
    proof: [
      "□(P→R)/0 :PR",
      "◇P/0 :PR",
      "□(Q→S)/0 :PR",
      "◇Q/0 :PR",
      "Show (◇R & ◇S)/0 :&D",
      "    Show ◇R/0 :DD",
      "        P/01 :◇O 2",
      "        (P→R)/01 :□O 1",
      "        R/01 :→O 7 8",
      "        ◇R/0 :◇I 9",
      "    Show ◇S/0 :DD",
      "        Q/01 :◇O 4",
      "        (Q→S)/01 :□O 3",
      "        S/01 :→O 12 13",
      "        ◇S/0 :◇I 14",
    ],
    system: "hardegree-k",
  },
  {
    certificate: false,
    goal: "theorem t: $ □(P→R)/0 , ◇P/0 , □(Q→S)/0 , ◇Q/0 ⊢ (◇R & ◇S)/0 $;",
    marks: { "7": "name_old" },
    name: "K: ◇O to a world an open line holds",
    proof: [
      "□(P→R)/0 :PR",
      "◇P/0 :PR",
      "□(Q→S)/0 :PR",
      "◇Q/0 :PR",
      "Show (◇R & ◇S)/0 :&D",
      "    P/01 :◇O 2",
      "    Q/01 :◇O 4",
    ],
    system: "hardegree-k",
  },
  {
    certificate: false,
    goal: "theorem t: $ ◇P/0 ⊢ □(Q→Q)/0 $;",
    marks: { "3": "DepViolation,name_old", "4": "W" },
    name: "K: ND to an old world",
    proof: [
      "◇P/0 :PR",
      "P/01 :◇O 1",
      "Show □(Q→Q)/0 :ND",
      "    Show (Q→Q)/01 :CD",
      "        Q/01 :As",
      "        Q/01 :R 5",
      "□(Q→Q)/0 :R 3",
    ],
    system: "hardegree-k",
  },
];

// Hardegree L
const L: readonly Case[] = [
  {
    certificate: true,
    goal: "theorem t: $ □(P→Q)/0 , □P/0 ⊢ □Q/0 $;",
    marks: {},
    name: "L §4: □(P→Q), □P / □Q",
    proof: [
      "□(P→Q)/0 :PR",
      "□P/0 :PR",
      "Show □Q/0 :ND",
      "    Show Q/1 :DD",
      "        (P→Q)/1 :□O 1",
      "        P/1 :□O 2",
      "        Q/1 :→O 5 6",
    ],
    system: "hardegree-l",
  },
  {
    certificate: true,
    goal: "theorem t: $ □(P→Q)/0 , ◇P/0 ⊢ ◇Q/0 $;",
    marks: {},
    name: "L §5: □(P→Q), ◇P / ◇Q",
    proof: [
      "□(P→Q)/0 :PR",
      "◇P/0 :PR",
      "Show ◇Q/0 :DD",
      "    P/1 :◇O 2",
      "    (P→Q)/1 :□O 1",
      "    Q/1 :→O 4 5",
      "    ◇Q/0 :◇I 6",
    ],
    system: "hardegree-l",
  },
  {
    certificate: true,
    goal: "theorem t: $ □(P→Q)/0 , ~◇Q/0 ⊢ ~◇P/0 $;",
    marks: {},
    name: "L §6: □(P→Q), ~◇Q / ~◇P",
    proof: [
      "□(P→Q)/0 :PR",
      "~◇Q/0 :PR",
      "Show ~◇P/0 :ID",
      "    ◇P/0 :As",
      "    Show ⨳ :DD",
      "        P/1 :◇O 4",
      "        (P→Q)/1 :□O 1",
      "        Q/1 :→O 6 7",
      "        □~Q/0 :MN 2",
      "        ~Q/1 :□O 9",
      "        ⨳ :⨳I 8 10",
    ],
    system: "hardegree-l",
  },
  {
    certificate: true,
    goal: "theorem t: $ □P/0 ⊢ P/0 $;",
    marks: {},
    name: "L: □P / P (T)",
    proof: ["□P/0 :PR", "P/0 :□O 1"],
    system: "hardegree-l",
  },
  {
    certificate: true,
    goal: "theorem t: $ ◇□P/0 ⊢ □P/0 $;",
    marks: {},
    name: "L: ◇□P / □P (5)",
    proof: [
      "◇□P/0 :PR",
      "Show □P/0 :ND",
      "    Show P/1 :DD",
      "        □P/2 :◇O 1",
      "        P/1 :□O 4",
    ],
    system: "hardegree-l",
  },
  {
    certificate: false,
    goal: "theorem t {w1: idx}: $ ◇P/0 , Q/1 ⊢ (P & Q)/1 $;",
    marks: { "3": "name_old" },
    name: "L: ◇O to an old world",
    proof: ["◇P/0 :PR", "Q/1 :PR", "P/1 :◇O 1", "(P & Q)/1 :&I 3 2"],
    system: "hardegree-l",
  },
  {
    certificate: false,
    goal: "theorem t: $ ◇P/0 ⊢ P/0 $;",
    marks: { "2": "instance_not_new" },
    name: "L: ◇O to 0 itself",
    proof: ["◇P/0 :PR", "P/0 :◇O 1"],
    system: "hardegree-l",
  },
  {
    certificate: false,
    goal: "theorem t {w1: idx}: $ P/1 ⊢ □P/0 $;",
    marks: { "2": "DepViolation,name_old" },
    name: "L: ND on an old world",
    proof: ["P/1 :PR", "Show □P/0 :ND", "    P/1 :R 1", "□P/0 :R 2"],
    system: "hardegree-l",
  },
  {
    certificate: false,
    goal: "theorem t: $ ◇P/0 , ◇Q/0 ⊢ ◇(P & Q)/0 $;",
    marks: { "5": "name_old" },
    name: "L: ◇p, ◇q / ◇(p∧q) fails",
    proof: [
      "◇P/0 :PR",
      "◇Q/0 :PR",
      "Show ◇(P&Q)/0 :DD",
      "    P/1 :◇O 1",
      "    Q/1 :◇O 2",
      "    (P&Q)/1 :&I 4 5",
      "    ◇(P&Q)/0 :◇I 6",
    ],
    system: "hardegree-l",
  },
  {
    certificate: true,
    goal: "theorem t: $ ◇P/0 , ◇Q/0 ⊢ (◇P & ◇Q)/0 $;",
    marks: {},
    name: "L: reuse a world after a closed box",
    proof: [
      "◇P/0 :PR",
      "◇Q/0 :PR",
      "Show (◇P & ◇Q)/0 :&D",
      "    Show ◇P/0 :DD",
      "        P/1 :◇O 1",
      "        ◇P/0 :◇I 5",
      "    Show ◇Q/0 :DD",
      "        Q/1 :◇O 2",
      "        ◇Q/0 :◇I 8",
    ],
    system: "hardegree-l",
  },
];

// Hardegree PL
const PL: readonly Case[] = [
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ ∀x(Fx→Gx) ; ∀xFx ⊢ ∀xGx $;",
    marks: {},
    name: "PL: UD",
    proof: [
      "∀x(Fx→Gx) :PR",
      "∀xFx :PR",
      "Show ∀xGx :UD",
      "    Fa→Ga :∀O 1",
      "    Fa :∀O 2",
      "    Ga :→O 4 5",
    ],
    system: "hardegree-pl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ ∀x(Fx→Gx) ; ∀xFx ⊢ ∀xGx $;",
    marks: {},
    name: "PL: UD via a Show line",
    proof: [
      "∀x(Fx→Gx) :PR",
      "∀xFx :PR",
      "Show ∀xGx :UD",
      "    Show Ga :DD",
      "        Fa→Ga :∀O 1",
      "        Fa :∀O 2",
      "        Ga :→O 5 6",
    ],
    system: "hardegree-pl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ ∀x(Fx→Gx) ; ∃xFx ⊢ ∃xGx $;",
    marks: {},
    name: "PL: ∃O",
    proof: [
      "∀x(Fx→Gx) :PR",
      "∃xFx :PR",
      "Show ∃xGx :DD",
      "    Fa :∃O 2",
      "    Fa→Ga :∀O 1",
      "    Ga :→O 5 4",
      "    ∃xGx :∃I 6",
    ],
    system: "hardegree-pl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ ~∀xFx ⊢ ∃x~Fx $;",
    marks: {},
    name: "PL: QN",
    proof: ["~∀xFx :PR", "∃x~Fx :QN 1"],
    system: "hardegree-pl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ ~∀xFx ⊢ ∃x~Fx $;",
    marks: {},
    name: "PL: ~∀O then ∃I",
    proof: [
      "~∀xFx :PR",
      "Show ∃x~Fx :DD",
      "    ~Fa :~∀O 1",
      "    ∃x~Fx :∃I 3",
    ],
    system: "hardegree-pl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ ~∃xFx ⊢ ~Fb $;",
    marks: {},
    name: "PL: ~∃O",
    proof: ["~∃xFx :PR", "~Fb :~∃O 1"],
    system: "hardegree-pl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ ∀x∀yRxy ⊢ ∀y∀xRxy $;",
    marks: {},
    name: "PL: Barcan-ish ∀x∀yRxy ⊢ ∀y∀xRxy",
    proof: [
      "∀x∀yRxy :PR",
      "Show ∀y∀xRxy :UD",
      "    Show ∀xRxa :UD",
      "        ∀yRby :∀O 1",
      "        Rba :∀O 4",
    ],
    system: "hardegree-pl",
  },
  {
    certificate: false,
    goal: "theorem t {x y: var} {a b: name}: $ ∃xFx ⊢ ∀xFx $;",
    marks: { "3": "DepViolation,name_old" },
    name: "PL counterfeit: ∃O then UD on its constant",
    proof: [
      "∃xFx :PR",
      "Fa :∃O 1",
      "Show ∀xFx :UD",
      "    Fa :REP 2",
      "∀xFx :REP 3",
    ],
    system: "hardegree-pl",
  },
  {
    certificate: false,
    goal: "theorem t {x y: var} {a b: name}: $ ∃xFx ; ∃xGx ⊢ ∃x(Fx & Gx) $;",
    marks: { "4": "name_old" },
    name: "PL counterfeit: two ∃O to one constant",
    proof: ["∃xFx :PR", "∃xGx :PR", "Fa :∃O 1", "Ga :∃O 2"],
    system: "hardegree-pl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ ∃xFx ; ∃xGx ⊢ ∃xFx & ∃xGx $;",
    marks: {},
    name: "PL: reuse a constant after a closed box",
    proof: [
      "∃xFx :PR",
      "∃xGx :PR",
      "Show ∃xFx & ∃xGx :&D",
      "    Show ∃xFx :DD",
      "        Fa :∃O 1",
      "        ∃xFx :∃I 5",
      "    Show ∃xGx :DD",
      "        Ga :∃O 2",
      "        ∃xGx :∃I 8",
    ],
    system: "hardegree-pl",
  },
  {
    certificate: false,
    goal: "theorem t {x y: var} {a b: name}: $ Fa ⊢ ∀xFx $;",
    marks: { "2": "DepViolation,name_old" },
    name: "PL counterfeit: UD over a premise's constant",
    proof: ["Fa :PR", "Show ∀xFx :UD", "    Fa :REP 1", "∀xFx :REP 2"],
    system: "hardegree-pl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ ∀xFx ⊢ ∀xFx $;",
    marks: { "3": "name_old" },
    name: "PL: UD over a constant only a derived line holds (the book refuses, the engine would not)",
    proof: [
      "∀xFx :PR",
      "Fa :∀O 1",
      "Show ∀xFx :UD",
      "    Fa :REP 2",
      "∀xFx :REP 3",
    ],
    system: "hardegree-pl",
  },
];

// Hardegree WT(L)
const WTL: readonly Case[] = [
  {
    certificate: true,
    goal: "theorem t {i j: var}: $ _ ⊢ □P → P $;",
    marks: {},
    name: "WT Ex 1: □P → P",
    proof: [
      "Show □P → P :CD",
      "    □P :As",
      "    Show P :DD",
      "        □P / 0 :wt(0) 2",
      "        ∀i[P / i] :wt(□) 4",
      "        P / 0 :∀O 5",
      "        P :wt(0) 6",
    ],
    system: "hardegree-wtl",
  },
  {
    certificate: true,
    goal: "theorem t {i j: var}: $ _ ⊢ □(P→Q) → (□P → □Q) $;",
    marks: {},
    name: "WT Ex 2: □(P→Q) → (□P→□Q)",
    proof: [
      "Show □(P→Q) → (□P→□Q) :CD",
      "    □(P→Q) :As",
      "    Show □P → □Q :CD",
      "        □P :As",
      "        Show □Q :wt(0)",
      "            Show □Q / 0 :wt(□)",
      "                Show ∀i[Q / i] :UD",
      "                    Show Q / 1 :DD",
      "                        □(P→Q) / 0 :wt(0) 2",
      "                        ∀i[(P→Q) / i] :wt(□) 9",
      "                        □P / 0 :wt(0) 4",
      "                        ∀i[P / i] :wt(□) 11",
      "                        (P→Q) / 1 :∀O 10",
      "                        [P / 1] → [Q / 1] :wt(→) 13",
      "                        P / 1 :∀O 12",
      "                        Q / 1 :→O 14 15",
    ],
    system: "hardegree-wtl",
  },
  {
    certificate: true,
    goal: "theorem t {i j: var}: $ _ ⊢ □P → □□P $;",
    marks: {},
    name: "WT Ex 3: □P → □□P",
    proof: [
      "Show □P → □□P :CD",
      "    □P :As",
      "    Show □□P :wt(□)",
      "        Show ∀i[□P / i] :UD",
      "            Show □P / 1 :wt(□)",
      "                Show ∀i[P / i] :UD",
      "                    Show P / 2 :DD",
      "                        □P / 0 :wt(0) 2",
      "                        ∀i[P / i] :wt(□) 8",
      "                        P / 2 :∀O 9",
    ],
    system: "hardegree-wtl",
  },
  {
    certificate: true,
    goal: "theorem t {i j: var}: $ _ ⊢ ◇□P → □P $;",
    marks: {},
    name: "WT Ex 5: ◇□P → □P",
    proof: [
      "Show ◇□P → □P :CD",
      "    ◇□P :As",
      "    Show □P :wt(0)",
      "        Show □P / 0 :wt(□)",
      "            Show ∀i[P / i] :UD",
      "                Show P / 1 :DD",
      "                    ◇□P / 0 :wt(0) 2",
      "                    ∃i[□P / i] :wt(◇) 7",
      "                    □P / 2 :∃O 8",
      "                    ∀i[P / i] :wt(□) 9",
      "                    P / 1 :∀O 10",
    ],
    system: "hardegree-wtl",
  },
  {
    certificate: false,
    goal: "theorem t {i j: var}: $ _ ⊢ ◇P → □P $;",
    marks: { "9": "name_old" },
    name: "WT counterfeit: ∃O to UD's constant",
    proof: [
      "Show ◇P → □P :CD",
      "    ◇P :As",
      "    Show □P :wt(0)",
      "        Show □P / 0 :wt(□)",
      "            Show ∀i[P / i] :UD",
      "                Show P / 1 :DD",
      "                    ◇P / 0 :wt(0) 2",
      "                    ∃i[P / i] :wt(◇) 7",
      "                    P / 1 :∃O 8",
    ],
    system: "hardegree-wtl",
  },
  {
    certificate: true,
    goal: "theorem t {i j: var}: $ ∃i[P / i] , ∀i[(P / i) → (Q / i)] ⊢ ∃i[Q / i] $;",
    marks: {},
    name: "WT: ED",
    proof: [
      "∃i[P / i] :PR",
      "∀i[(P / i) → (Q / i)] :PR",
      "Show ∃i[Q / i] :ED 1",
      "    P / 1 :As",
      "    (P / 1) → (Q / 1) :∀O 2",
      "    Q / 1 :→O 5 4",
      "    ∃i[Q / i] :∃I 6",
    ],
    system: "hardegree-wtl",
  },
  {
    certificate: true,
    goal: "theorem t {i j: var}: $ (∀i[P / i]) / 0 ⊢ ∀i[P / i] $;",
    marks: {},
    name: "WT: wt(/) and wt(∀)",
    proof: [
      "(∀i[P / i]) / 0 :PR",
      "∀i[(P / i) / 0] :wt(∀) 1",
      "Show ∀i[P / i] :UD",
      "    (P / 1) / 0 :∀O 2",
      "    P / 1 :wt(/) 4",
    ],
    system: "hardegree-wtl",
  },
  {
    certificate: true,
    goal: "theorem t {i j: var}: $ _ ⊢ []P -> P $;",
    marks: {},
    name: "WT ASCII: []P -> P",
    proof: [
      "Show []P -> P :CD",
      "    []P :As",
      "    Show P :DD",
      "        []P / 0 :wt(0) 2",
      "        Ai[P / i] :wt([]) 4",
      "        P / 0 :AO 5",
      "        P :wt(0) 6",
    ],
    system: "hardegree-wtl",
  },
  {
    certificate: true,
    goal: "theorem t {i j: var}: $ <>P / 0 ⊢ Ei[P / i] $;",
    marks: {},
    name: "WT ASCII: Ei and <>",
    proof: ["<>P / 0 :PR", "Ei[P / i] :wt(<>) 1"],
    system: "hardegree-wtl",
  },
  {
    certificate: true,
    goal: "theorem t {i: var} {c13: name}: $ ∀i[P / i] ⊢ P / 13 $;",
    marks: {},
    name: "WT: two-digit constant",
    proof: ["∀i[P / i] :PR", "P / 13 :∀O 1"],
    system: "hardegree-wtl",
  },
];

// Hardegree MPL
const MPL: readonly Case[] = [
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ (□∀xFx)/0 ⊢ (∀x□Fx)/0 $;",
    marks: {},
    name: "MPL (1a): □∀xFx / ∀x□Fx",
    proof: [
      "□∀xFx/0 :PR",
      "Show ∀x□Fx/0 :UD",
      "    Show □Fa/0 :□D",
      "        Show Fa/01 :DD",
      "            ∀xFx/01 :□O 1",
      "            Fa/01 :∀O 5",
    ],
    system: "hardegree-mpl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ (∀x□Fx)/0 ⊢ (□∀xFx)/0 $;",
    marks: {},
    name: "MPL (1b): ∀x□Fx / □∀xFx",
    proof: [
      "∀x□Fx/0 :PR",
      "Show □∀xFx/0 :□D",
      "    Show ∀xFx/01 :UD",
      "        Show Fa/01 :DD",
      "            □Fa/0 :∀O 1",
      "            Fa/01 :□O 5",
    ],
    system: "hardegree-mpl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ (◇∃xFx)/0 ⊢ (∃x◇Fx)/0 $;",
    marks: {},
    name: "MPL (2a): ◇∃xFx / ∃x◇Fx",
    proof: [
      "◇∃xFx/0 :PR",
      "Show ∃x◇Fx/0 :DD",
      "    ∃xFx/01 :◇O 1",
      "    Fa/01 :∃O 3",
      "    ◇Fa/0 :◇I 4",
      "    ∃x◇Fx/0 :∃I 5",
    ],
    system: "hardegree-mpl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ (∃x◇Fx)/0 ⊢ (◇∃xFx)/0 $;",
    marks: {},
    name: "MPL (2b): ∃x◇Fx / ◇∃xFx",
    proof: [
      "∃x◇Fx/0 :PR",
      "Show ◇∃xFx/0 :DD",
      "    ◇Fa/0 :∃O 1",
      "    Fa/01 :◇O 3",
      "    ∃xFx/01 :∃I 4",
      "    ◇∃xFx/0 :◇I 5",
    ],
    system: "hardegree-mpl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ _ ⊢ (∃x□Fx → □∃xFx)/0 $;",
    marks: {},
    name: "MPL (3): ∃x□Fx → □∃xFx",
    proof: [
      "Show (∃x□Fx → □∃xFx)/0 :CD",
      "    ∃x□Fx/0 :As",
      "    Show □∃xFx/0 :□D",
      "        Show ∃xFx/01 :DD",
      "            □Fa/0 :∃O 2",
      "            Fa/01 :□O 5",
      "            ∃xFx/01 :∃I 6",
    ],
    system: "hardegree-mpl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ _ ⊢ (◇∀xFx → ∀x◇Fx)/0 $;",
    marks: {},
    name: "MPL (4): ◇∀xFx → ∀x◇Fx",
    proof: [
      "Show (◇∀xFx → ∀x◇Fx)/0 :CD",
      "    ◇∀xFx/0 :As",
      "    Show ∀x◇Fx/0 :UD",
      "        Show ◇Fa/0 :DD",
      "            ∀xFx/01 :◇O 2",
      "            Fa/01 :∀O 5",
      "            ◇Fa/0 :◇I 6",
    ],
    system: "hardegree-mpl",
  },
  {
    certificate: false,
    goal: "theorem t {x y: var} {a b: name}: $ (□∃xFx)/0 ⊢ (∃x□Fx)/0 $;",
    // Only the old name. □D's side condition has line 1 at world 0, and □O
    // its box's world; their slots are empty only because the failing ∃O
    // line stops the search, so they are not reported as unmet.
    marks: { "6": "name_old" },
    name: "MPL counterfeit: □∃xFx / ∃x□Fx",
    proof: [
      "□∃xFx/0 :PR",
      "Show ∃x□Fx/0 :DD",
      "    Show □Fa/0 :□D",
      "        Show Fa/01 :DD",
      "            ∃xFx/01 :□O 1",
      "            Fa/01 :∃O 5",
      "    ∃x□Fx/0 :∃I 3",
    ],
    system: "hardegree-mpl",
  },
  {
    certificate: true,
    goal: "theorem t {x y: var} {a b: name}: $ (Ex.◇Fx)/0 ⊢ (◇Ex.Fx)/0 $;",
    marks: {},
    name: "MPL ASCII Ex.",
    proof: [
      "Ex.<>Fx/0 :PR",
      "Show <>Ex.Fx/0 :DD",
      "    <>Fa/0 :EO 1",
      "    Fa/01 :<>O 3",
      "    Ex.Fx/01 :EI 4",
      "    <>Ex.Fx/0 :<>I 5",
    ],
    system: "hardegree-mpl",
  },
  {
    certificate: true,
    goal: "theorem t {x: var} {s: name}: $ (∀xFx)/0 ⊢ Fs/0 $;",
    marks: {},
    name: "MPL: constant s",
    proof: ["∀xFx/0 :PR", "Fs/0 :∀O 1"],
    system: "hardegree-mpl",
  },
];

async function check(one: Case): Promise<void> {
  const seen = await montagueMarks(one.goal, one.proof, one.system);
  const marks: Record<string, string> = {};
  for (const line of seen.warnings) {
    marks[line + 1] = "W";
  }
  for (const [line, codes] of seen.errors) {
    marks[line + 1] = codes.join(",");
  }
  expect(seen.certificate).toBe(one.certificate);
  expect(marks).toEqual({ ...one.marks });
}

const TIMEOUT = 30_000;

for (const [name, cases] of [
  ["Hardegree K: old and new", K_OLD],
  ["Hardegree L", L],
  ["Hardegree PL", PL],
  ["Hardegree WT(L)", WTL],
  ["Hardegree MPL", MPL],
] as const) {
  describe(name, () => {
    for (const one of cases) {
      test(one.name, () => check(one), TIMEOUT);
    }
  });
}

describe("montague.old-unless-boxed-or-cancelled", () => {
  test("Hardegree's systems declare it, and Kalish and Montague's do not", () => {
    const old = (file: string) =>
      montagueBoxRules(proofText(THEORY_SOURCES[file]))
        ?.oldUnlessBoxedOrCancelled;
    for (const file of [
      "hardegree-k.mm0",
      "hardegree-l.mm0",
      "hardegree-pl.mm0",
      "hardegree-wtl.mm0",
      "hardegree-mpl.mm0",
      "hardegree-s5.mm0",
    ]) {
      expect(old(file), file).toBe(true);
    }
    expect(old("kalish-montague-qc.mm0")).toBe(false);
  });
});
