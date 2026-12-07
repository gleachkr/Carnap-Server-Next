/**
 * Hardegree's modal systems in the Montague format, end to end: the format,
 * the side-condition search, the compile, and the diagnosis pass, as the
 * widget runs them (`tests/helpers/montague-diagnosis.ts`). Each case says
 * whether a certificate comes out and which source lines are marked, 1-based
 * as the book numbers them: "E" an error, "W" an unmet side condition.
 *
 * The book's chapter 4 examples and appendix counterfeits, §12's
 * non-derivations, harder shapes (nested boxes, two hidden worlds alive at
 * once), partial and broken proofs, the K+ systems, and an implicit box
 * inside box rules that do and do not bind a world, which is where the
 * format decides on which side of a box's closing an implicit box is
 * discharged.
 */

import { describe, expect, test } from "bun:test";
import { montagueToAuf } from "../src/worker/exercises/aufbau-proof-montague/translate";
import { montagueExercise } from "./helpers/montague";
import { montagueMarks } from "./helpers/montague-diagnosis";

interface Case {
  readonly certificate: boolean;
  readonly goal: string;
  /** `null`: only the certificate is checked. */
  readonly marks: Readonly<Record<number, "E" | "W">> | null;
  readonly name: string;
  readonly proof: readonly string[];
  readonly system?: string;
}

const BOOK: readonly Case[] = [
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □(P→Q)/0 , □P/0 ⊢ □Q/0 $;",
    marks: {},
    name: "Ex 1: □(P→Q), □P / □Q",
    proof: [
      "□(P→Q)/0 :PR",
      "□P/0 :PR",
      "Show □Q/0 :ND",
      "    Show Q/0.a :DD",
      "        (P→Q)/0.a :□O 1",
      "        P/0.a :□O 2",
      "        Q/0.a :→O 5 6",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □(P→Q)/0 , ◇P/0 ⊢ ◇Q/0 $;",
    marks: {},
    name: "Ex 2: □(P→Q), ◇P / ◇Q",
    proof: [
      "□(P→Q)/0 :PR",
      "◇P/0 :PR",
      "Show ◇Q/0 :DD",
      "    P/0.a :◇O 2",
      "    (P→Q)/0.a :□O 1",
      "    Q/0.a :→O 4 5",
      "    ◇Q/0 :◇I 6",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □(□P→□(P→Q))/0 , □□P/0 ⊢ □□Q/0 $;",
    marks: {},
    name: "Ex 3: □(□P→□(P→Q)), □□P / □□Q",
    proof: [
      "□(□P→□(P→Q))/0 :PR",
      "□□P/0 :PR",
      "Show □□Q/0 :ND",
      "    Show □Q/0.a :ND",
      "        Show Q/0.a.b :DD",
      "            (□P→□(P→Q))/0.a :□O 1",
      "            □P/0.a :□O 2",
      "            □(P→Q)/0.a :→O 6 7",
      "            P/0.a.b :□O 7",
      "            (P→Q)/0.a.b :□O 8",
      "            Q/0.a.b :→O 9 10",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □(P→Q)/0 , ~□Q/0 ⊢ ~□P/0 $;",
    marks: {},
    name: "Ex 4: □(P→Q), ~□Q / ~□P (ID, ~□O)",
    proof: [
      "□(P→Q)/0 :PR",
      "~□Q/0 :PR",
      "Show ~□P/0 :ID",
      "    □P/0 :As",
      "    Show ⨳ :DD",
      "        ~Q/0.a :~□O 2",
      "        (P→Q)/0.a :□O 1",
      "        P/0.a :□O 4",
      "        Q/0.a :→O 7 8",
      "        ⨳ :⨳I 6 9",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □(P→Q)/0 , ~◇Q/0 ⊢ ~◇P/0 $;",
    marks: {},
    name: "Ex 5: □(P→Q), ~◇Q / ~◇P (ID, ◇O, ~◇O)",
    proof: [
      "□(P→Q)/0 :PR",
      "~◇Q/0 :PR",
      "Show ~◇P/0 :ID",
      "    ◇P/0 :As",
      "    Show ⨳ :DD",
      "        P/0.a :◇O 4",
      "        (P→Q)/0.a :□O 1",
      "        ~Q/0.a :~◇O 2",
      "        Q/0.a :→O 7 6",
      "        ⨳ :⨳I 8 9",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ ◇P/0 $;",
    marks: { 4: "W" },
    name: "#1 [5: ◇I from a cancelled Show]",
    proof: [
      "□P/0 :PR",
      "Show ◇P/0 :DD",
      "    Show P/0.a :DD",
      "        P/0.a :□O 1",
      "    ◇P/0 :◇I 3",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ ◇P/0 $;",
    marks: { 4: "W" },
    name: "#2 [5: □O, 01 old only by a cancelled Show; ours: 4, and 5 is witnessed by the Show line]",
    proof: [
      "□P/0 :PR",
      "Show ◇P/0 :DD",
      "    Show P/0.a :DD",
      "        P/0.a :□O 1",
      "    P/0.a :□O 1",
      "    ◇P/0 :◇I 5",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ ◇P/0 $;",
    marks: { 3: "W" },
    name: "#3 [7: □O, 01 only in the cancelled CD Show]",
    proof: [
      "□P/0 :PR",
      "Show ◇P/0 :DD",
      "    Show (P→P)/0.a :CD",
      "        P/0.a :As",
      "        Show P/0.a :DD",
      "            P/0.a :R 4",
      "    P/0.a :□O 1",
      "    ◇P/0 :◇I 7",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ ◇P/0 $;",
    marks: { 3: "W" },
    name: "#5 [7: R restating a cancelled Show]",
    proof: [
      "□P/0 :PR",
      "Show ◇P/0 :DD",
      "    Show (Q→Q)/0.a :CD",
      "        Q/0.a :As",
      "        Show Q/0.a :DD",
      "            Q/0.a :R 4",
      "    (Q→Q)/0.a :R 3",
      "    P/0.a :□O 1",
      "    ◇P/0 :◇I 8",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ ◇P/0 $;",
    marks: { 3: "W" },
    name: "#6 [7: DN restating a cancelled Show]",
    proof: [
      "□P/0 :PR",
      "Show ◇P/0 :DD",
      "    Show (Q→Q)/0.a :CD",
      "        Q/0.a :As",
      "        Show Q/0.a :DD",
      "            Q/0.a :R 4",
      "    ~~(Q→Q)/0.a :DN 3",
      "    P/0.a :□O 1",
      "    ◇P/0 :◇I 8",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ _ ⊢ (□P→P)/0 $;",
    marks: { 3: "E" },
    name: "N1 □P→P: □O to the same world",
    proof: ["Show (□P→P)/0 :CD", "    □P/0 :As", "    P/0 :□O 2"],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ _ ⊢ (□P→◇P)/0 $;",
    marks: { 5: "W" },
    name: "N2 □P→◇P: the book's 'interesting' attempt",
    proof: [
      "Show (□P→◇P)/0 :CD",
      "    □P/0 :As",
      "    Show ◇P/0 :DD",
      "        Show P/0.a :DD",
      "            P/0.a :□O 2",
      "        ◇P/0 :◇I 4",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ _ ⊢ (□P→□□P)/0 $;",
    marks: { 6: "E" },
    name: "N3 □P→□□P: □O two steps down",
    proof: [
      "Show (□P→□□P)/0 :CD",
      "    □P/0 :As",
      "    Show □□P/0 :ND",
      "        Show □P/0.a :ND",
      "            Show P/0.a.b :DD",
      "                P/0.a.b :□O 2",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ _ ⊢ (◇□P→P)/0 $;",
    marks: { 5: "E" },
    name: "N4 ◇□P→P: □O back up to 0",
    proof: [
      "Show (◇□P→P)/0 :CD",
      "    ◇□P/0 :As",
      "    Show P/0 :DD",
      "        □P/0.a :◇O 2",
      "        P/0 :□O 4",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ _ ⊢ (◇□P→□P)/0 $;",
    marks: { 6: "E" },
    name: "N5 ◇□P→□P: sibling worlds",
    proof: [
      "Show (◇□P→□P)/0 :CD",
      "    ◇□P/0 :As",
      "    Show □P/0 :ND",
      "        Show P/0.a :DD",
      "            □P/0.b :◇O 2",
      "            P/0.a :□O 5",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ _ ⊢ (◇□P→□P)/0 $;",
    marks: { 5: "E", 6: "E" },
    name: "N5' ◇□P→□P: ◇O onto ND's own world",
    proof: [
      "Show (◇□P→□P)/0 :CD",
      "    ◇□P/0 :As",
      "    Show □P/0 :ND",
      "        Show P/0.a :DD",
      "            □P/0.a :◇O 2",
      "            ⨳ :⨳I 5 5",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □◇P/0 , □□(P→Q)/0 ⊢ □◇Q/0 $;",
    marks: {},
    name: "◇O inside ND: □◇P, □□(P→Q) / □◇Q",
    proof: [
      "□◇P/0 :PR",
      "□□(P→Q)/0 :PR",
      "Show □◇Q/0 :ND",
      "    Show ◇Q/0.a :DD",
      "        ◇P/0.a :□O 1",
      "        P/0.a.b :◇O 5",
      "        □(P→Q)/0.a :□O 2",
      "        (P→Q)/0.a.b :□O 7",
      "        Q/0.a.b :→O 8 6",
      "        ◇Q/0.a :◇I 9",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇□(P&Q)/0 ⊢ ◇□P/0 $;",
    marks: {},
    name: "ND inside ◇O: ◇□(P&Q) / ◇□P",
    proof: [
      "◇□(P&Q)/0 :PR",
      "Show ◇□P/0 :DD",
      "    □(P&Q)/0.a :◇O 1",
      "    Show □P/0.a :ND",
      "        Show P/0.a.b :DD",
      "            (P&Q)/0.a.b :□O 3",
      "            P/0.a.b :&O 6",
      "    ◇□P/0 :◇I 4",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □P/0 , ◇Q/0 , ◇R/0 ⊢ (◇(P&Q)&◇(P&R))/0 $;",
    marks: {},
    name: "two ◇O worlds alive at once",
    proof: [
      "□P/0 :PR",
      "◇Q/0 :PR",
      "◇R/0 :PR",
      "Show (◇(P&Q)&◇(P&R))/0 :DD",
      "    Q/0.a :◇O 2",
      "    R/0.b :◇O 3",
      "    P/0.a :□O 1",
      "    P/0.b :□O 1",
      "    (P&Q)/0.a :&I 7 5",
      "    (P&R)/0.b :&I 8 6",
      "    ◇(P&Q)/0 :◇I 9",
      "    ◇(P&R)/0 :◇I 10",
      "    (◇(P&Q)&◇(P&R))/0 :&I 11 12",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □P/0 , □Q/0 ⊢ (□P&□Q)/0 $;",
    marks: {},
    name: "two ND worlds side by side: □P, □Q / □(P&Q)... via two boxes",
    proof: [
      "□P/0 :PR",
      "□Q/0 :PR",
      "Show (□P&□Q)/0 :DD",
      "    Show □P/0 :ND",
      "        Show P/0.a :DD",
      "            P/0.a :□O 1",
      "    Show □Q/0 :ND",
      "        Show Q/0.a :DD",
      "            Q/0.a :□O 2",
      "    (□P&□Q)/0 :&I 4 7",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □~~P/0 ⊢ □P/0 $;",
    marks: {},
    name: "ID at a non-root world: □~~P / □P",
    proof: [
      "□~~P/0 :PR",
      "Show □P/0 :ND",
      "    Show P/0.a :ID",
      "        ~P/0.a :As",
      "        ~~P/0.a :□O 1",
      "        ⨳ :⨳I 5 4",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □(P→~P)/0 ⊢ □~P/0 $;",
    marks: {},
    name: "~D (as ID) at a non-root world: □(P→~P) / □~P",
    proof: [
      "□(P→~P)/0 :PR",
      "Show □~P/0 :ND",
      "    Show ~P/0.a :ID",
      "        P/0.a :As",
      "        (P→~P)/0.a :□O 1",
      "        ~P/0.a :→O 5 4",
      "        ⨳ :⨳I 6 4",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇Q/0 ⊢ ◇(P→Q)/0 $;",
    marks: {},
    name: "CD at a ◇O world: ◇Q / ◇(P→Q)",
    proof: [
      "◇Q/0 :PR",
      "Show ◇(P→Q)/0 :DD",
      "    Q/0.a :◇O 1",
      "    Show (P→Q)/0.a :CD",
      "        P/0.a :As",
      "        Q/0.a :R 3",
      "    ◇(P→Q)/0 :◇I 4",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ~□P/0 ⊢ ◇~P/0 $;",
    marks: {},
    name: "MN both ways: ~□P / ◇~P",
    proof: ["~□P/0 :PR", "Show ◇~P/0 :DD", "    ◇~P/0 :MN 1"],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ~□P/0 ⊢ ◇~P/0 $;",
    marks: {},
    name: "~□O then ◇I: ~□P / ◇~P",
    proof: [
      "~□P/0 :PR",
      "Show ◇~P/0 :DD",
      "    ~P/0.a :~□O 1",
      "    ◇~P/0 :◇I 3",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ~◇P/0 ⊢ □~P/0 $;",
    marks: {},
    name: "~◇O needs an old world: ~◇P / □~P by ND",
    proof: [
      "~◇P/0 :PR",
      "Show □~P/0 :ND",
      "    Show ~P/0.a :DD",
      "        ~P/0.a :~◇O 1",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ ~◇P/0 ⊢ ◇~P/0 $;",
    marks: { 3: "W" },
    name: "must fail: ~◇O to a world nothing shows",
    proof: [
      "~◇P/0 :PR",
      "Show ◇~P/0 :DD",
      "    ~P/0.a :~◇O 1",
      "    ◇~P/0 :◇I 3",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ ~□P/0 , ~□Q/0 ⊢ ◇(~P&~Q)/0 $;",
    marks: { 5: "E" },
    name: "must fail: ~□O twice to one world",
    proof: [
      "~□P/0 :PR",
      "~□Q/0 :PR",
      "Show ◇(~P&~Q)/0 :DD",
      "    ~P/0.a :~□O 1",
      "    ~Q/0.a :~□O 2",
      "    (~P&~Q)/0.a :&I 4 5",
      "    ◇(~P&~Q)/0 :◇I 6",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ ◇P/0 $;",
    marks: { 6: "W" },
    name: "must fail: the ND world leaking out of its box",
    proof: [
      "□P/0 :PR",
      "Show ◇P/0 :DD",
      "    Show □P/0 :ND",
      "        Show P/0.a :DD",
      "            P/0.a :□O 1",
      "    P/0.a :□O 1",
      "    ◇P/0 :◇I 6",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □◇P/0 ⊢ ◇P/0 $;",
    marks: { 6: "E" },
    name: "must fail: ◇O world leaking out of an ND box",
    proof: [
      "□◇P/0 :PR",
      "Show ◇P/0 :DD",
      "    Show □◇P/0 :ND",
      "        Show ◇P/0.a :DD",
      "            ◇P/0.a :□O 1",
      "    ◇P/0.a :R 5",
      "    P/0.a.b :◇O 6",
    ],
  },
];

const RULES: readonly Case[] = [
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □(P∨Q)/0 , □~P/0 ⊢ □(Q∨R)/0 $;",
    marks: {},
    name: "∨I and ∨O at a world",
    proof: [
      "□(P∨Q)/0 :PR",
      "□~P/0 :PR",
      "Show □(Q∨R)/0 :ND",
      "    Show (Q∨R)/0.a :DD",
      "        (P∨Q)/0.a :□O 1",
      "        ~P/0.a :□O 2",
      "        Q/0.a :∨O 6 5",
      "        (Q∨R)/0.a :∨I 7",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇(P∨Q)/0 ⊢ ◇(Q∨P)/0 $;",
    marks: {},
    name: "SC2 at a world, in case boxes",
    proof: [
      "◇(P∨Q)/0 :PR",
      "Show ◇(Q∨P)/0 :DD",
      "    (P∨Q)/0.a :◇O 1",
      "    Show (Q∨P)/0.a :SC2 3",
      "        P/0.a :As",
      "            (Q∨P)/0.a :∨I 5",
      "        Q/0.a :As",
      "            (Q∨P)/0.a :∨I 7",
      "    ◇(Q∨P)/0 :◇I 4",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ (P∨Q)/0 , ~P/0 , ~Q/0 ⊢ R/0 $;",
    marks: {},
    name: "SC2 to ⨳, inside ID",
    proof: [
      "(P∨Q)/0 :PR",
      "~P/0 :PR",
      "~Q/0 :PR",
      "Show R/0 :ID",
      "    ~R/0 :As",
      "    Show ⨳ :SC2 1",
      "        P/0 :As",
      "            ⨳ :⨳I 2 7",
      "        Q/0 :As",
      "            ⨳ :⨳I 3 9",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ (P↔Q)/0 ⊢ (Q↔P)/0 $;",
    marks: {},
    name: "↔I and ↔O",
    proof: [
      "(P↔Q)/0 :PR",
      "(P→Q)/0 :↔O 1",
      "(Q→P)/0 :↔O 1",
      "Show (Q↔P)/0 :DD",
      "    (Q↔P)/0 :↔I 3 2",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ~(~P&~Q)/0 ⊢ (P∨Q)/0 $;",
    marks: {},
    name: "∨D: its world is the premise's",
    proof: [
      "~(~P&~Q)/0 :PR",
      "Show (P∨Q)/0 :∨D",
      "    ~P/0 :As",
      "    ~Q/0 :As",
      "    (~P&~Q)/0 :&I 3 4",
      "    ⨳ :⨳I 1 5",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ~(P&Q)/0 , P/0 ⊢ ~Q/0 $;",
    marks: {},
    name: "~&O",
    proof: [
      "~(P&Q)/0 :PR",
      "P/0 :PR",
      "(P→~Q)/0 :~&O 1",
      "Show ~Q/0 :DD",
      "    ~Q/0 :→O 3 2",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ P/0 , ~P/0 ⊢ □Q/0 $;",
    marks: {},
    name: "⨳O to a line at any world",
    proof: [
      "P/0 :PR",
      "~P/0 :PR",
      "⨳ :⨳I 2 1",
      "Show □Q/0 :DD",
      "    □Q/0 :⨳O 3",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ [](P->Q)/0 , <>P/0 ⊢ <>Q/0 $;",
    marks: {},
    name: "ASCII spellings, <> for ◇",
    proof: [
      "[](P->Q)/0 :PR",
      "<>P/0 :PR",
      "Show <>Q/0 :DD",
      "    P/0.a :<>O 2",
      "    (P->Q)/0.a :[]O 1",
      "    Q/0.a :->O 5 4",
      "    <>Q/0 :<>I 6",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇P/0 , □(P→Q)/0 ⊢ ◇Q/0 $;",
    marks: {},
    name: "◇D",
    proof: [
      "◇P/0 :PR",
      "□(P→Q)/0 :PR",
      "Show ◇Q/0 :◇D 1",
      "    P/0.a :As",
      "    (P→Q)/0.a :□O 2",
      "    Q/0.a :→O 5 4",
      "    ◇Q/0 :◇I 6",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ ◇P/0 ⊢ P/0.a $;",
    marks: {},
    name: "must fail: ◇D concluding at its own new world",
    proof: [
      "◇P/0 :PR",
      "Show P/0.a :◇D 1",
      "    P/0.a :As",
      "    P/0.a :R 3",
    ],
  },
];

const BINDERS: readonly Case[] = [
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇P/0 ⊢ (Q→◇P)/0 $;",
    marks: {},
    name: "◇O inside a CD box, whose rule binds nothing",
    proof: [
      "◇P/0 :PR",
      "Show (Q→◇P)/0 :CD",
      "    Q/0 :As",
      "    P/0.a :◇O 1",
      "    ◇P/0 :◇I 4",
    ],
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇◇P/0 ⊢ ◇◇P/0 $;",
    marks: {},
    name: "◇O inside ◇D, whose rule binds a world",
    proof: [
      "◇◇P/0 :PR",
      "Show ◇◇P/0 :◇D 1",
      "    ◇P/0.a :As",
      "    P/0.a.b :◇O 3",
      "    ◇P/0.a :◇I 4",
      "    ◇◇P/0 :◇I 5",
    ],
  },
];

const PARTIAL: readonly Case[] = [
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □(P&Q)/0 ⊢ □P/0 $;",
    marks: {},
    name: "an unfinished ND box is not reported",
    proof: [
      "Show □P/0 :ND",
      "    Show P/0.a :DD",
      "        □(P&Q)/0 :PR",
      "        (P&Q)/0.a :□O 3",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □(P&Q)/0 ⊢ □P/0 $;",
    marks: { 5: "E" },
    name: "a mistake inside an unfinished ND box",
    proof: [
      "Show □P/0 :ND",
      "    Show P/0.a :DD",
      "        □(P&Q)/0 :PR",
      "        (P&Q)/0.a :□O 3",
      "        R/0.a :&O 4",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □(P→Q)/0 , P/0.a , (R&S)/0 ⊢ Q/0.a $;",
    marks: { 4: "E" },
    name: "an earlier unrelated mistake leaves a good □O clean",
    proof: [
      "Show Q/0.a :DD",
      "    P/0.a :PR",
      "    (R&S)/0 :PR",
      "    Q/0 :&O 3",
      "    □(P→Q)/0 :PR",
      "    (P→Q)/0.a :□O 5",
      "    Q/0.a :→O 6 2",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □(P→Q)/0 , ◇P/0 ⊢ ◇Q/0 $;",
    marks: { 4: "E", 6: "E" },
    name: "a broken ◇O line, and the line that really fails after it",
    proof: [
      "□(P→Q)/0 :PR",
      "◇P/0 :PR",
      "Show ◇Q/0 :DD",
      "    R/0.a :◇O 2",
      "    (P→Q)/0.a :□O 1",
      "    Q/0.a :→O 4 5",
      "    ◇Q/0 :◇I 6",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □(P→Q)/0 , ◇P/0 ⊢ ◇Q/0 $;",
    marks: { 4: "E" },
    name: "a ◇O line citing no line marks only itself",
    proof: [
      "□(P→Q)/0 :PR",
      "◇P/0 :PR",
      "Show ◇Q/0 :DD",
      "    P/0.a :◇O 9",
      "    (P→Q)/0.a :□O 1",
      "    Q/0.a :→O 4 5",
      "    ◇Q/0 :◇I 6",
    ],
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □(P→Q)/0 , □P/0 ⊢ □Q/0 $;",
    marks: { 6: "E", 7: "E" },
    name: "a broken line inside a closed ND box",
    proof: [
      "□(P→Q)/0 :PR",
      "□P/0 :PR",
      "Show □Q/0 :ND",
      "    Show Q/0.a :DD",
      "        (P→Q)/0.a :□O 1",
      "        R/0.a :□O 2",
      "        Q/0.a :→O 5 6",
    ],
  },
];

const EXTENSIONS: readonly Case[] = [
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ _ ⊢ (□P→P)/0 $;",
    marks: {},
    name: "T: □P → P",
    proof: ["Show (□P→P)/0 :CD", "    □P/0 :As", "    P/0 :□O(t) 2"],
    system: "hardegree-t",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ P/0 ⊢ ◇P/0 $;",
    marks: {},
    name: "T: P ⊢ ◇P",
    proof: ["P/0 :PR", "Show ◇P/0 :DD", "    ◇P/0 :◇I(t) 1"],
    system: "hardegree-t",
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ □□P/0 $;",
    marks: null,
    name: "T must fail: □P ⊢ □□P",
    proof: [
      "□P/0 :PR",
      "Show □□P/0 :ND",
      "    Show □P/0.a :ND",
      "        Show P/0.a.b :DD",
      "            P/0.a.b :□O(t) 1",
    ],
    system: "hardegree-t",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ ◇P/0 $;",
    marks: {},
    name: "D: □P ⊢ ◇P by □O(d)",
    proof: [
      "□P/0 :PR",
      "Show ◇P/0 :DD",
      "    P/0.a :□O(d) 1",
      "    ◇P/0 :◇I 3",
    ],
    system: "hardegree-d",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ ◇P/0 $;",
    marks: {},
    name: "D: □P ⊢ ◇P by ◇I(d)",
    proof: [
      "□P/0 :PR",
      "Show ◇P/0 :◇I(d)",
      "    Show P/0.a :DD",
      "        P/0.a :□O 1",
    ],
    system: "hardegree-d",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □□P/0 ⊢ □◇P/0 $;",
    marks: {},
    name: "D: □O(d) inside ND",
    proof: [
      "□□P/0 :PR",
      "Show □◇P/0 :ND",
      "    Show ◇P/0.a :DD",
      "        □P/0.a :□O 1",
      "        P/0.a.b :□O(d) 4",
      "        ◇P/0.a :◇I 5",
    ],
    system: "hardegree-d",
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ P/0 $;",
    marks: null,
    name: "D must fail: □P ⊢ P",
    proof: ["□P/0 :PR", "Show P/0 :DD", "    P/0.a :□O(d) 1", "    P/0 :R 3"],
    system: "hardegree-d",
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 , □Q/0 ⊢ ◇(P&Q)/0 $;",
    marks: null,
    name: "D must fail: □O(d) twice to one world",
    proof: [
      "□P/0 :PR",
      "□Q/0 :PR",
      "Show ◇(P&Q)/0 :DD",
      "    P/0.a :□O(d) 1",
      "    Q/0.a :□O(d) 2",
      "    (P&Q)/0.a :&I 4 5",
      "    ◇(P&Q)/0 :◇I 6",
    ],
    system: "hardegree-d",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ P/0 ⊢ □◇P/0 $;",
    marks: {},
    name: "B: P ⊢ □◇P",
    proof: [
      "P/0 :PR",
      "Show □◇P/0 :ND",
      "    Show ◇P/0.a :DD",
      "        ◇P/0.a :◇I(b) 1",
    ],
    system: "hardegree-b",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇□P/0 ⊢ P/0 $;",
    marks: {},
    name: "B: ◇□P ⊢ P",
    proof: [
      "◇□P/0 :PR",
      "Show P/0 :DD",
      "    □P/0.a :◇O 1",
      "    P/0 :□O(b) 3",
    ],
    system: "hardegree-b",
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ P/0 ⊢ ◇◇P/0 $;",
    marks: null,
    name: "B must fail: P ⊢ ◇P (◇I(b) to a world nothing shows)",
    proof: [
      "P/0 :PR",
      "Show ◇◇P/0 :DD",
      "    ◇P/0.a :◇I(b) 1",
      "    ◇◇P/0 :◇I 3",
    ],
    system: "hardegree-b",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ □□P/0 $;",
    marks: {},
    name: "4: □P ⊢ □□P",
    proof: [
      "□P/0 :PR",
      "Show □□P/0 :ND",
      "    Show □P/0.a :ND",
      "        Show P/0.a.b :DD",
      "            P/0.a.b :□O(4) 1",
    ],
    system: "hardegree-4",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇◇P/0 ⊢ ◇P/0 $;",
    marks: {},
    name: "4: ◇◇P ⊢ ◇P",
    proof: [
      "◇◇P/0 :PR",
      "Show ◇P/0 :DD",
      "    ◇P/0.a :◇O 1",
      "    P/0.a.b :◇O 3",
      "    ◇P/0 :◇I(4) 4",
    ],
    system: "hardegree-4",
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ P/0 $;",
    marks: null,
    name: "4 must fail: □P ⊢ P",
    proof: ["□P/0 :PR", "Show P/0 :DD", "    P/0 :□O(4) 1"],
    system: "hardegree-4",
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ ◇◇P/0 $;",
    marks: null,
    name: "4 must fail: □P ⊢ ◇◇P (grandchild nothing shows)",
    proof: [
      "□P/0 :PR",
      "Show ◇◇P/0 :DD",
      "    P/0.a.b :□O(4) 1",
      "    ◇P/0.a :◇I 3",
      "    ◇◇P/0 :◇I 4",
    ],
    system: "hardegree-4",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇P/0 ⊢ □◇P/0 $;",
    marks: {},
    name: "5: ◇P ⊢ □◇P",
    proof: [
      "◇P/0 :PR",
      "Show □◇P/0 :ND",
      "    Show ◇P/0.a :DD",
      "        P/0.b :◇O 1",
      "        ◇P/0.a :◇I(5) 4",
    ],
    system: "hardegree-5",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇□P/0 ⊢ □P/0 $;",
    marks: {},
    name: "5: ◇□P ⊢ □P",
    proof: [
      "◇□P/0 :PR",
      "Show □P/0 :ND",
      "    Show P/0.a :DD",
      "        □P/0.b :◇O 1",
      "        P/0.a :□O(5) 4",
    ],
    system: "hardegree-5",
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ P/0 $;",
    marks: null,
    name: "5 must fail: □P ⊢ P",
    proof: ["□P/0 :PR", "Show P/0 :DD", "    P/0 :□O(5) 1"],
    system: "hardegree-5",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ □P/0 ⊢ (□□P&P)/0 $;",
    marks: {},
    name: "S4: □P ⊢ □□P and □P → P together",
    proof: [
      "□P/0 :PR",
      "Show (□□P&P)/0 :DD",
      "    Show □□P/0 :ND",
      "        Show □P/0.a :ND",
      "            Show P/0.a.b :DD",
      "                P/0.a.b :□O(4) 1",
      "    P/0 :□O(t) 1",
      "    (□□P&P)/0 :&I 3 7",
    ],
    system: "hardegree-s4",
  },
  {
    certificate: true,
    goal: "theorem t {a b c: num}: $ ◇□P/0 ⊢ □P/0 $;",
    marks: {},
    name: "S5: ◇□P ⊢ □P",
    proof: [
      "◇□P/0 :PR",
      "Show □P/0 :ND",
      "    Show P/0.a :DD",
      "        □P/0.b :◇O 1",
      "        P/0.a :□O(5) 4",
    ],
    system: "hardegree-s5",
  },
  {
    certificate: false,
    goal: "theorem t {a b c: num}: $ ◇P/0 ⊢ P/0 $;",
    marks: null,
    name: "S5 must fail: ◇P ⊢ P",
    proof: ["◇P/0 :PR", "Show P/0 :DD", "    P/0.a :◇O 1", "    P/0 :R 3"],
    system: "hardegree-s5",
  },
];

async function check(one: Case): Promise<void> {
  const seen = await montagueMarks(
    one.goal,
    one.proof,
    one.system ?? "hardegree-k",
  );
  expect(seen.certificate).toBe(one.certificate);
  if (one.marks !== null) {
    const marks: Record<number, "E" | "W"> = {};
    for (const line of seen.warnings) {
      marks[line + 1] = "W";
    }
    for (const line of seen.errors.keys()) {
      marks[line + 1] = "E";
    }
    expect(marks).toEqual({ ...one.marks });
  }
}

const TIMEOUT = 30_000;

for (const [name, cases] of [
  ["Hardegree K: the book, its counterfeits, harder shapes", BOOK],
  ["Hardegree K: the sentential rules at a world, and ◇D", RULES],
  ["Hardegree K: implicit boxes inside box rules", BINDERS],
  ["Hardegree K: partial and broken proofs", PARTIAL],
  ["Hardegree's K+ systems", EXTENSIONS],
] as const) {
  describe(name, () => {
    for (const one of cases) {
      test(one.name, () => check(one), TIMEOUT);
    }
  });
}

describe("side-condition slots", () => {
  const GOAL = "theorem t {a: num}: $ □P/0 ⊢ (P → P)/0 $;";
  const cited = (proof: readonly string[], label: string): string => {
    const { notations, readers } = montagueExercise("t", GOAL, "hardegree-k");
    const out = montagueToAuf(proof.join("\n"), "t", notations, readers);
    const line = out.proofText
      .split("\n")
      .find((one) => one.startsWith(`${label}:`));
    return line?.slice(line.indexOf(" by ") + 4) ?? "";
  };

  test("a slot sits where the rule's side condition is", () => {
    expect(cited(["□P/0 :PR", "P/0.a :□O 1"], "l2")).toBe(
      "box_o [l1, exact?]",
    );
  });

  test("a line citing too few lines leaves no gap for the slot", () => {
    // CD's side condition is its third premise; one line written of two.
    expect(
      cited(
        ["□P/0 :PR", "Show (P→P)/0", "    P/0 :AS", "    P/0 :R 3", ":CD 4"],
        "l2",
      ),
    ).toBe("cd [l4]");
    expect(cited(["□P/0 :PR", "P/0.a :□O"], "l2")).toBe("box_o []");
  });
});
