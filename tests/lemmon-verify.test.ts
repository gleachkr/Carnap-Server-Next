import { describe, expect, test } from "bun:test";
import { verifyMmb } from "../src/worker/exercise-kit/proof/verifier";
import { engine } from "./helpers/engine";
import { lemmonExercise } from "./helpers/lemmon";

/**
 * Lemmon proofs through the real engine: each is translated, compiled, and
 * its certificate verified as the worker verifies one. Most are in Lemmon's
 * own system, as the old Carnap would have them typed; a few are in forallx:
 * Calgary, since the format works over any theory of sequents.
 */

/** Whether the engine certifies the proof `text` of the goal `decl`, one the
 *  format has nothing against. */
async function certified(
  decl: string,
  text: string,
  system?: string,
): Promise<boolean> {
  const name = /^theorem (\w+)/.exec(decl)?.[1] ?? "";
  const exercise = lemmonExercise(name, `${decl};`, system);
  const translated = exercise.translate(text);

  expect(translated.diagnostics).toEqual([]);
  expect(translated.formulaProblems).toEqual([]);
  expect(translated.ruleProblems).toEqual([]);

  const result = (await engine()).compile(exercise.mm0, translated.proofText);
  if (result.ok !== true || result.mmbBytes === undefined) {
    return false;
  }
  expect((await verifyMmb(exercise.mm0, result.mmbBytes)).ok).toBe(true);
  return true;
}

const PROVED: readonly (readonly [string, string, string])[] = [
  [
    "MPP, RAA and &I: modus tollens the long way",
    "theorem mt: $ P -> Q ; -Q ⊢ -P $",
    `1     (1) P -> Q   A
     2     (2) -Q       A
     3     (3) P        A
     1,3   (4) Q        1,3 MPP
     1,2,3 (5) Q & -Q   4,2 &I
     1,2   (6) -P       3,5 RAA`,
  ],
  [
    "RAA, the negation first, and &I citing its lines in the other order",
    "theorem raa: $ P -> -P ⊢ -P $",
    `1   P -> -P  :A
     2   P        :A
     1,2 -P       :2,1 MPP
     1,2 -P & P   :2,3 &I
     1   -P       :2,4 RAA`,
  ],
  [
    "MTT in either order, from premises",
    "theorem mtt: $ P -> Q ; -Q ⊢ -P $",
    "1 P -> Q Pr\n2 -Q Pr\n1,2 -P 2,1 MTT",
  ],
  [
    "CP twice, discharging in an order no Fitch proof could",
    "theorem cross: $ P -> (Q -> R) ⊢ Q -> (P -> R) $",
    `1     P -> (Q -> R) :A
     2     Q :A
     3     P :A
     1,3   Q -> R :1,3 MPP
     1,2,3 R :4,2 MPP
     1,2   P -> R :3,5 CP
     1     Q -> (P -> R) :2,6 CP`,
  ],
  [
    "vI and vE",
    "theorem swap: $ P v Q ⊢ Q v P $",
    `1 (1) P v Q  A
     2 (2) P      A
     2 (3) Q v P  2 vI
     4 (4) Q      A
     4 (5) Q v P  4 vI
     1 (6) Q v P  1,2,3,4,5 vE`,
  ],
  [
    "vE, a disjunct its own conclusion",
    "theorem same: $ P v P ⊢ P $",
    "1 P v P A\n2 P A\n1 P 1,2,2,2,2 vE",
  ],
  [
    "vE among assumptions each case shares",
    "theorem cases: $ P v Q ; P -> R ; Q -> R ; S ⊢ R & S $",
    `1       P v Q   :A
     2       P -> R  :A
     3       Q -> R  :A
     4       S       :A
     5       P       :A
     2,5     R       :2,5 MPP
     2,4,5   R & S   :6,4 &I
     8       Q       :A
     3,8     R       :3,8 MPP
     3,4,8   R & S   :9,4 &I
     1,2,3,4 R & S   :1,5,7,8,10 vE`,
  ],
  ["a theorem", "theorem id: $ _ ⊢ P -> P $", "1 (1) P A\n(2) P -> P 1,1 CP"],
  ["DN in", "theorem dni: $ P ⊢ --P $", "1 P A\n1 --P 1 DN"],
  ["DN out", "theorem dne: $ --P ⊢ P $", "1 --P A\n1 P 1 DN"],
  [
    "&E, and Df.↔ both ways",
    "theorem df: $ P <-> Q ⊢ Q <-> P $",
    `1 P <-> Q :A
     1 (P -> Q) & (Q -> P) :1 Df.↔
     1 P -> Q :2 &E
     1 Q -> P :2 &E
     1 (Q -> P) & (P -> Q) :4,3 &I
     1 Q <-> P :5 Df.<->`,
  ],
  [
    "Df.↔ inside a sentence",
    "theorem dfin: $ -(P <-> Q) ⊢ -((P -> Q) & (Q -> P)) $",
    "1 -(P <-> Q) :A\n1 -((P -> Q) & (Q -> P)) :1 Df.↔",
  ],
  [
    "an unused premise",
    "theorem unused: $ P ; Q ⊢ P v Q $",
    "1 P :A\n1 P v Q :1 vI",
  ],
  [
    "UE and UI",
    "theorem syl {x: var} {a: name}: $ (x)(Fx -> Gx) ; (x)(Gx -> Hx) ⊢ (x)(Fx -> Hx) $",
    `1     (1) (x)(Fx -> Gx)  A
     2     (2) (x)(Gx -> Hx)  A
     1     (3) Fa -> Ga       1 UE
     2     (4) Ga -> Ha       2 UE
     5     (5) Fa             A
     1,5   (6) Ga             3,5 MPP
     1,2,5 (7) Ha             4,6 MPP
     1,2   (8) Fa -> Ha       5,7 CP
     1,2   (9) (x)(Fx -> Hx)  8 UI`,
  ],
  [
    "EI and EE",
    "theorem ex {x: var} {a: name}: $ (x)(Fx -> Gx) ; (Ex)Fx ⊢ (Ex)Gx $",
    `1   (1) (x)(Fx -> Gx)  A
     2   (2) (Ex)Fx         A
     3   (3) Fa             A
     1   (4) Fa -> Ga       1 UE
     1,3 (5) Ga             4,3 MPP
     1,3 (6) (Ex)Gx         5 EI
     1,2 (7) (Ex)Gx         2,3,6 EE`,
  ],
  [
    "an unused premise naming the name the last line generalizes on",
    "theorem name {x: var} {a: name}: $ Fa ; (x)Gx ⊢ (x)Gx $",
    "1 Fa :A\n2 (x)Gx :A\n2 Ga :2 UE\n2 (x)Gx :3 UI",
  ],
  [
    "=E",
    "theorem eq {m n: name}: $ m=n ; Fm ⊢ Fn $",
    "1 m=n :A\n2 Fm :A\n1,2 Fn :1,2 =E",
  ],
  [
    "=E, its lines in the other order",
    "theorem eqo {m n: name}: $ m=n ; Fm ⊢ Fn $",
    "1 m=n :A\n2 Fm :A\n1,2 Fn :2,1 =E",
  ],
  [
    "=I: identity is symmetrical",
    "theorem sym {m n: name}: $ m=n ⊢ n=m $",
    "1 m=n :A\nm=m :=I\n1 n=m :1,2 =E",
  ],
];

const REFUSED: readonly (readonly [string, string, string])[] = [
  [
    "CP whose assumption was not used",
    "theorem vac: $ P ⊢ Q -> P $",
    "1 P :A\n2 Q :A\n1 Q -> P :2,1 CP",
  ],
  [
    "RAA from two lines that do not contradict",
    "theorem raa: $ Q & R ⊢ -P $",
    "1 Q & R :A\n2 P :A\n1 -P :2,1 RAA",
  ],
  [
    "UI on a name in an assumption the line depends on",
    "theorem ui {x: var} {a: name}: $ Fa ⊢ (x)Fx $",
    "1 Fa :A\n1 (x)Fx :1 UI",
  ],
  [
    "UI that leaves the name in what it concludes",
    "theorem uin {x: var} {a: name}: $ (x)Rxx ⊢ (x)Rxa $",
    "1 (x)Rxx :A\n1 Raa :1 UE\n1 (x)Rxa :2 UI",
  ],
  [
    "EE to a conclusion with the instance's name in it",
    "theorem ee {x: var} {a: name}: $ (Ex)Fx ⊢ Fa $",
    "1 (Ex)Fx :A\n2 Fa :A\n1 Fa :1,2,2 EE",
  ],
  [
    "EE from an instance whose name another assumption has",
    "theorem eea {x: var} {a: name}: $ (Ex)Fx ; Ga ⊢ (Ex)(Fx & Gx) $",
    `1   (Ex)Fx :A
     2   Ga :A
     3   Fa :A
     2,3 Fa & Ga :3,2 &I
     2,3 (Ex)(Fx & Gx) :4 EI
     1,2 (Ex)(Fx & Gx) :1,3,5 EE`,
  ],
  [
    "=E backwards",
    "theorem eqb {m n: name}: $ m=n ; Fn ⊢ Fm $",
    "1 m=n :A\n2 Fn :A\n1,2 Fm :1,2 =E",
  ],
  [
    "an assumption left undischarged",
    "theorem left: $ P ⊢ P & Q $",
    "1 P :A\n2 Q :A\n1,2 P & Q :1,2 &I",
  ],
];

describe("proofs in Lemmon's system", () => {
  for (const [name, decl, text] of PROVED) {
    test(`proved: ${name}`, async () => {
      expect(await certified(decl, text)).toBe(true);
    });
  }

  for (const [name, decl, text] of REFUSED) {
    test(`refused: ${name}`, async () => {
      expect(await certified(decl, text)).toBe(false);
    });
  }

  // The editor's own check stops this one before the engine sees it; the
  // certificate would not have been issued either.
  test("refused by the engine too: a column with more in it than the line depends on", async () => {
    const { mm0, translate } = lemmonExercise(
      "over",
      "theorem over: $ P ; Q ⊢ P v Q $;",
    );
    const { diagnostics, proofText } = translate(
      "1 P :A\n2 Q :A\n1,2 P v Q :1 vI",
    );
    expect(diagnostics.map(({ code }) => code)).toEqual(["dependency_extra"]);
    expect((await engine()).compile(mm0, proofText).ok).toBe(false);
  });
});

describe("Lemmon proofs in forallx: Calgary", () => {
  test("its rules, cited with the assumptions they discharge", async () => {
    expect(
      await certified(
        "theorem mt: $ P → Q ; ¬ Q ⊢ ¬ P $",
        `1     (1) P -> Q :AS
         2     (2) ~Q :AS
         3     (3) P :AS
         1,3   (4) Q :1,3 ->E
         1,2,3 (5) _|_ :4,2 ~E
         1,2   (6) ~P :3,5 ~I`,
        "forallx-calgary",
      ),
    ).toBe(true);
  });

  test("an existential, beside a line that names its instance", async () => {
    expect(
      await certified(
        "theorem ee {x: var} {a: name}: $ ∃ x F(x) ; G(a) ⊢ (∃ x F(x)) ∧ G(a) $",
        `1   ∃x F(x) :AS
         2   G(a) :AS
         3   F(a) :AS
         3   ∃x F(x) :3 ∃I
         1   ∃x F(x) :1,3,4 ∃E
         1,2 ∃x F(x) ∧ G(a) :5,2 ∧I`,
        "forallx-calgary",
      ),
    ).toBe(true);
  });
});
