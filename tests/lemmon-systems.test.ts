import { describe, expect, test } from "bun:test";
import { printTerm } from "@aufbau/syntax";
import {
  proofRuleReader,
  proofText,
} from "../src/worker/exercise-kit/proof/formulas";
import { languageById } from "../src/worker/logic/specs";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
import { certifiesLemmon, lemmonExercise } from "./helpers/lemmon";

/**
 * The Lemmon-style systems besides Lemmon's own (`lemmon-verify.test.ts`),
 * each as the old Carnap had it: every name it knew a rule by, the formulas
 * it read, and proofs written its way, put to the engine and the verifier.
 */

/** The names the old Carnap's parsers took (`parseLemmonProp` and so on). */
const RULES: Readonly<Record<string, string>> = {
  goldfarb: "P D CQ UI TF UG",
  "goldfarb-plus": "P D CQ UI TF UG EG EII EIE",
  "goldfarb-prop": "NDE MP MT DN CI CE DI DE BI BE RA RC I P D",
  lande:
    "A ∧I ^I /\\I ∧E ^E /\\E →E ->E ¬¬E ~~E --E ↔I <->I ↔E <->E ∨I vI \\/I ∨E vE \\/E →I ->I ¬I ~I -I ∀I AI ∀E AE ∃E EE ∃I EI =I =E",
  lemmon:
    "A &I &E MPP MTT DN Df.↔ Df.<-> ∨I vI \\/I ∨E vE \\/E CP RAA Pr UI UE EE EI =I =E",
  tomassi:
    "&I &E MP MT ~I DNI ~E DNE ↔I <->I ↔E <->E ∨I vI \\/I ∨E vE \\/E As CP RAA Pr UI UE EE EI =I =E",
};

describe("the old Carnap's names for rules", () => {
  for (const [system, names] of Object.entries(RULES)) {
    test(system, () => {
      const readRule = proofRuleReader(
        proofText(THEORY_SOURCES[`${system}.mm0`]),
      );
      expect(
        names.split(" ").filter((name) => readRule(name) === null),
      ).toEqual([]);
    });
  }
});

/** Formulas, as typed and as displayed. */
const FORMULAS: Readonly<
  Record<string, readonly (readonly [string, string])[]>
> = {
  goldfarb: [
    ["ExAy(Kxy -> Fxy)", "(∃x)(∀y)(Kxy ⊃ Fxy)"],
    ["(Ax)(Gabx -> (Ew)(Hxw /\\ P))", "(∀x)(Gabx ⊃ (∃w)(Hxw ∙ P))"],
    ["-Fa . Gb v Hc", "(-Fa ∙ Gb) ∨ Hc"],
    ["Fx <-> Gx", "Fx ≡ Gx"],
  ],
  "goldfarb-prop": [
    [
      "(a /\\ b) /\\ (c -> (~r \\/ (_|_ <-> t)))",
      "(a ∙ b) ∙ (c ⊃ (-r ∨ (⊥ ≡ t)))",
    ],
    ["p . -q > v", ""],
    ["(p . -q) > v", "(p ∙ -q) ⊃ v"],
  ],
  lande: [
    ["(Ax)(Fx -> {Gx v [Hx ^ -Jx]})", "(∀x)(Fx → (Gx ∨ (Hx ∧ -Jx)))"],
    ["(Ex)(Ay)Rxy", "(∃x)(∀y)Rxy"],
    ["a != b & Axy", "a ≠ b ∧ Axy"],
  ],
  lemmon: [
    ["(x)(Fx -> (Ey)Rxy)", "(x)(Fx → (∃y)Rxy)"],
    ["-P v Q", "-P ∨ Q"],
    ["m=n & Fm", "m = n & Fm"],
  ],
  tomassi: [
    [
      "Ax[Gabx -> Ew(Hxw /\\ Pr /\\ ~(x=w))]",
      "∀x(Gabx → ∃w((Hxw & Pr) & ~x = w))",
    ],
    ["R(a,b) v ~F(a)", "Rab ∨ ~Fa"],
    [
      "P /\\ Q /\\ (R -> (~R \\/ (S <-> T)))",
      "(P & Q) & (R → (~R ∨ (S ↔ T)))",
    ],
  ],
};

describe("the old Carnap's formulas", () => {
  for (const [system, formulas] of Object.entries(FORMULAS)) {
    for (const [typed, shown] of formulas) {
      test(`${system}: ${typed}`, () => {
        const language = languageById(system);
        const result = language?.parse(typed, { sort: "wff" });
        expect(
          result?.ok === true && language !== null
            ? printTerm(language, result.term, "display")
            : "",
        ).toBe(shown);
      });
    }
  }
});

const DEMO_GOAL =
  "theorem demo {x y: var}: $ ExAy(Kxy -> Fxy) ; AxEyKxy ⊢ ExEyFxy $";

const PROVED: Readonly<
  Record<string, readonly (readonly [string, string, string])[]>
> = {
  goldfarb: [
    [
      "UI, TF, UG over the variable bound, and D",
      "theorem d {x: var}: $ Ax(Fx > Gx) ⊢ AxFx > AxGx $",
      `[1]   (Ax)(Fx > Gx) P
       [2]   (Ax)Fx P
       [1]   Fx > Gx (1) UI
       [2]   Fx (2) UI
       [1,2] Gx (3)(4) TF
       [1,2] (Ax)Gx (5) UG
       [1]   AxFx > AxGx [2](6) D`,
    ],
    [
      "UG over another variable",
      "theorem ug_goal {x y: var}: $ AxAyFxy ⊢ AyAxFxy $",
      `[1] AxAyFxy P
       [1] AyFzy (1) UI
       [1] Fzw (2) UI
       [1] AxFxw (3) UG
       [1] AyAxFxy (4) UG`,
    ],
    [
      "CQ, all eight ways",
      "theorem cq {x: var}: $ -ExFx ⊢ -ExFx $",
      `[1] -ExFx P
       [1] Ax-Fx (1) CQ
       [1] -ExFx (2) CQ
       [4] Ex-Fx P
       [4] -AxFx (4) CQ
       [4] Ex-Fx (5) CQ
       [7] -Ex-Fx P
       [7] AxFx (7) CQ
       [7] -Ex-Fx (8) CQ
       [10] -Ax-Fx P
       [10] ExFx (10) CQ
       [10] -Ax-Fx (11) CQ
       [1] -ExFx (2) CQ`,
    ],
    [
      "TF from nothing",
      "theorem peirce: $ _ ⊢ ((P > Q) > P) > P $",
      "((P > Q) > P) > P TF",
    ],
    [
      "TF from several lines, quantified sentences among them",
      "theorem tf {x: var}: $ P v AxFx ; P > ExGx ; -ExGx ⊢ AxFx . (R <-> R) $",
      `[1] P v AxFx P
       [2] P > ExGx P
       [3] -ExGx P
       [1,2,3] AxFx . (R <-> R) (1)(2)(3) TF`,
    ],
    [
      "TF from a line that another line rests on",
      "theorem twice: $ P . Q ; R > P ; R ⊢ P . Q $",
      `[1] P . Q P
       [2] R > P P
       [3] R P
       [2,3] P (2)(3) TF
       [1] P (1) TF
       [1,2,3] P . Q (4)(1)(5)(4) TF`,
    ],
    [
      "reductio by D and TF",
      "theorem indirect: $ P > Q ; -Q ⊢ -P $",
      `[1] P > Q P
       [2] -Q P
       [3] P P
       [1,3] Q (1)(3) TF
       [1,2,3] R . -R (2)(4) TF
       [1,2] P > (R . -R) [3](5) D
       [1,2] -P (6) TF`,
    ],
  ],
  "goldfarb-plus": [
    [
      "the old Carnap's own demonstration",
      DEMO_GOAL,
      `[1]       ExAy(Kxy -> Fxy) P
       [2]       AxEy(Kxy)        P
       [1,3]     Ay(Kay -> Fay)   (1)a EII
       [2]       Ey(Kay)          (2) UI
       [2,5]     Kab              (4)b EII
       [1,3]     Kab -> Fab       (3) UI
       [1,2,3,5] Fab              (5) (6) TF
       [1,2,3,5] EyFay            (7) EG
       [1,2,3,5] ExEyFxy          (8) EG
       [1,2,3]   ExEyFxy          [5](9) EIE
       [1,2]     ExEyFxy          [3](10) EIE`,
    ],
    [
      "the same, as Brown writes it",
      DEMO_GOAL,
      `[1]       ExAy(Kxy -> Fxy) P
       [2]       AxEy(Kxy)        P
       [1,3]     Ay(Kay -> Fay)   EII(1)a
       [2]       Ey(Kay)          UI(2)
       [2,5]     Kab              EII(4)b
       [1,3]     Kab -> Fab       UI(3)
       [1,2,3,5] Fab              TF(5,6)
       [1,2,3,5] EyFay            EG(7)
       [1,2,3,5] ExEyFxy          EG(8)
       [1,2,3]   ExEyFxy          EIE[5](9)
       [1,2]     ExEyFxy          EIE[3](10)`,
    ],
    [
      "EII flagging the variable the existential binds",
      "theorem same {x: var}: $ ExFx ; Ax(Fx > Gx) ⊢ ExGx $",
      `[1] ExFx P
       [2] Ax(Fx > Gx) P
       [1,3] Fx (1)x EII
       [2] Fx > Gx (2) UI
       [1,2,3] Gx (3)(4) TF
       [1,2,3] ExGx (5) EG
       [1,2] ExGx [3](6) EIE`,
    ],
    [
      "EIE after the existential itself is discharged",
      "theorem odd {x: var}: $ _ ⊢ ExFx > Ex(Fx v Gx) $",
      `[1] ExFx P
       [1,2] Fa (1)a EII
       [1,2] Fa v Ga (2) TF
       [1,2] Ex(Fx v Gx) (3) EG
       [2] ExFx > Ex(Fx v Gx) [1](4) D
       [] ExFx > Ex(Fx v Gx) [2](5) EIE`,
    ],
    [
      "an existential with no premise of its own",
      "theorem none {x: var}: $ _ ⊢ ExFx > ExFx $",
      `    Fx > Fx TF
           Ex(Fx > Fx) (1) EG
       [3] Fa > Fa (2)a EII
       [3] ExFx > ExFx (3) TF
           ExFx > ExFx [3](4) EIE`,
    ],
  ],
  "goldfarb-prop": [
    [
      "MP, MT and D",
      "theorem mp: $ p > q ⊢ -q > -p $",
      `[1] p > q P
       [2] -q P
       [1,2] -p (1)(2) MT
       [1] -q > -p [2](3) D`,
    ],
    [
      "DE either way, CI, CE, DI and DN",
      "theorem de: $ p \\/ q ; -p ; -(-r) ⊢ (q . r) \\/ s $",
      `[1] p \\/ q P
       [2] -p P
       [3] --r P
       [1,2] q (2)(1) DE
       [3] r (3) DN
       [1,2,3] q . r (4)(5) CI
       [1,2,3] r (6) CE
       [1,2,3] (q . r) \\/ s (6) DI`,
    ],
    [
      "BE, BI and I",
      "theorem bi: $ p <-> q ; -(p . r) ⊢ -(q . r) $",
      `[1] p <-> q P
       [2] -(p . r) P
       [1] q > p (1) BE
       [1] p > q (1) BE
       [1] q <-> p (3)(4) BI
       [1,2] -(q . r) (2)(5) I`,
    ],
    [
      "RA and NDE",
      "theorem ra: $ p > q ; -(q \\/ r) ⊢ -p $",
      `[1] p > q P
       [2] -(q \\/ r) P
       [2] -q (2) NDE
       [4] p P
       [2,4] -q . p (3)(4) CI
       [2,4] -q (5) CE
       [2] p > -q [4](6) D
       [1,2] -p (7)(1) RA`,
    ],
    [
      "RC",
      "theorem rc: $ p > q ; -p > q ⊢ q $",
      "[1] p > q P\n[2] -p > q P\n[1,2] q (1)(2) RC",
    ],
  ],
  lande: [
    [
      "∨E from conditionals, in any order",
      "theorem or: $ P v Q ⊢ Q v P $",
      `1 (1) P v Q A
       2 (2) P A
       2 (3) Q v P 2 vI
         (4) P -> (Q v P) 2,3 ->I
       5 (5) Q A
       5 (6) Q v P 5 vI
         (7) Q -> (Q v P) 5,6 ->I
       1 (8) Q v P 4,1,7 vE`,
    ],
    [
      "-I, and --E",
      "theorem not: $ -P -> P ⊢ P $",
      `1   -P -> P :A
       2   -P :A
       1,2 P :1,2 ->E
       1,2 P ^ -P :3,2 ^I
       1   --P :2,4 -I
       1   P :5 --E`,
    ],
    [
      "↔I, and ↔E inside a sentence",
      "theorem iff: $ -(P <-> Q) ; P -> Q ⊢ -(Q -> P) $",
      `1     -(P <-> Q) A
       2     P -> Q A
       3     Q -> P A
       2,3   (P -> Q) ^ (Q -> P) 2,3 ^I
       1     -((P -> Q) ^ (Q -> P)) 1 <->E
       1,2,3 ((P -> Q) ^ (Q -> P)) ^ -((P -> Q) ^ (Q -> P)) 4,5 ^I
       1,2   -(Q -> P) 3,6 -I`,
    ],
    [
      "∀E and ∀I on the variable bound",
      "theorem all {x: var}: $ (Ax)(Fx -> Gx) ; (Ax)Fx ⊢ (Ax)Gx $",
      `1   (Ax)(Fx -> Gx) A
       2   (Ax)Fx A
       1   Fx -> Gx 1 AE
       2   Fx 2 AE
       1,2 Gx 3,4 ->E
       1,2 (Ax)Gx 5 AI`,
    ],
    [
      "∀E and ∀I on another",
      "theorem other {x y: var}: $ (Ax)Fx ⊢ (Ay)Fy $",
      "1 (Ax)Fx A\n1 Fz 1 AE\n1 (Ay)Fy 2 AI",
    ],
    [
      "∃E from a conditional, on another variable",
      "theorem some {x: var}: $ (Ex)Fx ; (Ax)(Fx -> Gx) ⊢ (Ex)Gx $",
      `1   (Ex)Fx A
       2   (Ax)(Fx -> Gx) A
       3   Fy A
       2   Fy -> Gy 2 AE
       2,3 Gy 4,3 ->E
       2,3 (Ex)Gx 5 EI
       2   Fy -> (Ex)Gx 3,6 ->I
       1,2 (Ex)Gx 1,7 EE`,
    ],
    [
      "and on the variable bound",
      "theorem same {x: var}: $ (Ex)Fx ; (Ax)(Fx -> Gx) ⊢ (Ex)Gx $",
      `1   (Ex)Fx A
       2   (Ax)(Fx -> Gx) A
       3   Fx A
       2   Fx -> Gx 2 AE
       2,3 Gx 4,3 ->E
       2,3 (Ex)Gx 5 EI
       2   Fx -> (Ex)Gx 3,6 ->I
       1,2 (Ex)Gx 7,1 EE`,
    ],
    [
      "∀E to a constant, and identity",
      "theorem eq {x: var} {a b: name}: $ (Ax)x=b ⊢ a=b $",
      "1 (Ax)x=b A\n1 a=b 1 ∀E",
    ],
    [
      "inequality is the denial of identity",
      "theorem neq {a b: name}: $ Fa ; -Fb ⊢ a != b $",
      `1     Fa A
       2     -Fb A
       3     a=b A
       1,3   Fb 1,3 =E
       1,2,3 Fb ^ -Fb 4,2 ^I
       1,2   a != b 3,5 -I`,
    ],
  ],
  tomassi: [
    [
      "premises, MT and nested CP",
      "theorem cp: $ P -> Q ⊢ R -> (~Q -> ~P) $",
      `{1}     1. P -> Q        Pr
       {2}     2. R             As
       {3}     3. ~Q            As
       {1,3}   4. ~P            1,3 MT
       {1}     5. ~Q -> ~P      3,4 CP
       {1,2}   6. R & (~Q -> ~P) 2,5 &I
       {1,2}   7. ~Q -> ~P      6 &E
       {1}     8. R -> (~Q -> ~P) 2,7 CP`,
    ],
    [
      "∨E",
      "theorem or: $ P v Q ⊢ Q v P $",
      `{1} 1. P v Q Pr
       {2} 2. P As
       {2} 3. Q v P 2 vI
       {4} 4. Q As
       {4} 5. Q v P 4 vI
       {1} 6. Q v P 1,2,3,4,5 vE`,
    ],
    [
      "↔E, ↔I, DNI and DNE",
      "theorem iff: $ P <-> Q ⊢ ~~(Q <-> P) $",
      `{1} 1. P <-> Q Pr
       {1} 2. (P -> Q) & (Q -> P) 1 <->E
       {1} 3. P -> Q 2 &E
       {1} 4. Q -> P 2 &E
       {1} 5. Q <-> P 4,3 <->I
       {1} 6. ~~(Q <-> P) 5 DNI
       {1} 7. Q <-> P 6 DNE
       {1} 8. ~~(Q <-> P) 7 ~I`,
    ],
    [
      "RAA",
      "theorem raa: $ P -> ~P ⊢ ~P $",
      `{1}   1. P -> ~P Pr
       {2}   2. P As
       {1,2} 3. ~P 1,2 MP
       {1,2} 4. P & ~P 2,3 &I
       {1}   5. ~P 2,4 RAA`,
    ],
    [
      "the quantifiers",
      "theorem q {x: var} {a: name}: $ Ax(Fx -> Gx) ; ExFx ⊢ ExGx $",
      `{1}   1. Ax(Fx -> Gx) Pr
       {2}   2. ExFx Pr
       {3}   3. Fa As
       {1}   4. Fa -> Ga 1 UE
       {1,3} 5. Ga 3,4 MP
       {1,3} 6. ExGx 5 EI
       {1,2} 7. ExGx 2,3,6 EE`,
    ],
    [
      "UI and identity",
      "theorem ui {x: var} {a: name}: $ AxFx ⊢ Ax(Fx & x=x) $",
      `{1} 1. AxFx Pr
       {1} 2. Fa 1 UE
       {}  3. a=a =I
       {1} 4. Fa & a=a 2,3 &I
       {1} 5. Ax(Fx & x=x) 4 UI`,
    ],
  ],
};

/** Proofs the format has nothing against, and the engine does. */
const REFUSED: Readonly<
  Record<string, readonly (readonly [string, string, string])[]>
> = {
  goldfarb: [
    [
      "UG on a variable free in a premise",
      "theorem ug_goal {x: var}: $ Fx ⊢ AxFx $",
      "[1] Fx P\n[1] AxFx (1) UG",
    ],
    [
      "UG that leaves the variable in what it concludes",
      "theorem ugc {x y: var}: $ AxFxx ⊢ AxFxy $",
      "[1] AxFxx P\n[1] Fyy (1) UI\n[1] AxFxy (2) UG",
    ],
    [
      "UI to a variable something in the sentence binds",
      "theorem ui {x y: var}: $ AxEyFxy ⊢ EyFyy $",
      "[1] AxEyFxy P\n[1] EyFyy (1) UI",
    ],
  ],
  "goldfarb-plus": [
    [
      "EIE to a conclusion with its variable free",
      "theorem eie_goal {x y: var}: $ ExFx ⊢ Fy $",
      "[1] ExFx P\n[1,2] Fy (1)y EII\n[1] Fy [2](2) EIE",
    ],
    [
      "UG on a flagged variable",
      "theorem ug_goal {x: var}: $ ExFx ⊢ AxFx $",
      "[1] ExFx P\n[1,2] Fa (1)a EII\n[1,2] AxFx (2) UG",
    ],
    [
      "EIE while another premise has its variable",
      "theorem two {x y: var}: $ ExFx ; Gy ⊢ Ex(Fx . Gx) $",
      `[1] ExFx P
       [1,2] Fy (1)y EII
       [3] Gy P
       [1,2,3] Fy . Gy (2)(3) TF
       [1,2,3] Ex(Fx . Gx) (4) EG
       [1,3] Ex(Fx . Gx) [2](5) EIE`,
    ],
  ],
  lande: [
    [
      "∀I on a constant",
      "theorem con {x: var} {a: name}: $ (Ax)Fx ⊢ (Ax)Fx $",
      "1 (Ax)Fx A\n1 Fa 1 ∀E\n1 (Ax)Fx 2 ∀I",
    ],
    [
      "∀I on a variable free in an assumption",
      "theorem free {x: var}: $ Fx ⊢ (Ax)Fx $",
      "1 Fx A\n1 (Ax)Fx 1 ∀I",
    ],
    [
      "∃E to a conclusion with its variable free",
      "theorem ee {x y: var}: $ (Ex)Fx ⊢ Fy $",
      "1 (Ex)Fx A\n2 Fy A\nFy -> Fy 2,2 ->I\n1 Fy 1,3 ∃E",
    ],
  ],
  tomassi: [
    [
      "EE to a conclusion with its name",
      "theorem ee {x: var} {a: name}: $ ExFx ⊢ Fa $",
      "{1} 1. ExFx Pr\n{2} 2. Fa As\n{1} 3. Fa 1,2,2 EE",
    ],
    [
      "UI on a name a premise has",
      "theorem ui {x: var} {a: name}: $ Fa ⊢ AxFx $",
      "{1} 1. Fa Pr\n{1} 2. AxFx 1 UI",
    ],
  ],
};

for (const [cases, verdict] of [
  [PROVED, true],
  [REFUSED, false],
] as const) {
  for (const [system, proofs] of Object.entries(cases)) {
    describe(`${system}, ${verdict ? "proved" : "refused"}`, () => {
      for (const [name, decl, text] of proofs) {
        test(name, async () => {
          expect(await certifiesLemmon(decl, text, system)).toBe(verdict);
        });
      }
    });
  }
}

describe("what the format refuses of Goldfarb's rules", () => {
  /** The codes a proof's last line earns. */
  const codes = (lines: string, system = "goldfarb-plus") => {
    const { diagnostics } = lemmonExercise(
      "g",
      "theorem g {x y: var}: $ ExFx ; P ⊢ P $;",
      system,
    ).translate(lines);
    const last = lines.split("\n").length - 1;
    return diagnostics
      .filter(({ sourceLine }) => sourceLine === last)
      .map(({ code }) => code);
  };

  test("TF to what does not follow, and to what is too much to decide", async () => {
    const filled = async (lines: string) => {
      const { diagnostics } = await lemmonExercise(
        "g",
        "theorem g {x y: var}: $ ExFx ; P ⊢ P $;",
        "goldfarb-plus",
      ).fill(lines);
      const last = lines.split("\n").length - 1;
      return diagnostics
        .filter(({ sourceLine }) => sourceLine === last)
        .map(({ code }) => code);
    };
    expect(await filled("[1] P > Q P\n[2] Q P\n[1,2] P (1)(2) TF")).toEqual([
      "not_a_consequence",
    ]);
    expect(
      await filled("[1] P > Q P\n[2] Q P\n[1,2] P v Q (1)(2) TF"),
    ).toEqual([]);
    // The test `consequence.test.ts` takes as too long for the search.
    const chain = "BCDFGHIJKLMNOPQ"
      .split("")
      .map((letter) => `(${letter}a <-> ${letter}b)`)
      .reduce((left, right) => `(${left} <-> ${right})`);
    expect(
      await filled(`    ${chain} > ${chain.replace("Ba", "Bc")} TF`),
    ).toEqual(["consequence_undecided"]);
  });

  test("EII without a flag, or with one that is not new or not the variable", () => {
    expect(codes("[1] ExFx P\n[1,2] Fa (1) EII")).toEqual(["flag_missing"]);
    expect(codes("[1] ExFx P\n[1,2] Fa (1)b EII")).toEqual(["flag_absent"]);
    expect(codes("[1] ExFx P\n[2] Ga P\n[1,3] Fa (1)a EII")).toEqual([
      "flag_not_new",
    ]);
    // Bound, it is still new.
    expect(codes("[1] ExFx P\n[1,2] Fx (1)x EII")).toEqual([]);
  });

  test("a flag on a rule that has none", () => {
    expect(codes("[1] AxFx P\n[1] Fa (1)a UI")).toEqual(["bad_reference"]);
  });

  test("EII's line depends on itself", () => {
    expect(codes("[1] ExFx P\n[1] Fa (1)a EII")).toEqual([
      "own_dependency_missing",
    ]);
  });

  test("D discharges premises, and EIE flagged lines", () => {
    const flagged = "[1] ExFx P\n[1,2] Fa (1)a EII\n";
    expect(codes(`${flagged}[1] Fa > Fa [2](2) D`)).toEqual([
      "not_an_assumption",
    ]);
    expect(codes(`${flagged}[2] Fa [1](2) EIE`)).toEqual(["not_flagged"]);
    expect(codes(`${flagged}[1] Fa [2](2) EIE`)).toEqual([]);
  });

  test("a system without EII has no flags", () => {
    expect(codes("[1] ExFx P\n[1] P (1)a TF", "goldfarb")).toContain(
      "bad_reference",
    );
  });
});
