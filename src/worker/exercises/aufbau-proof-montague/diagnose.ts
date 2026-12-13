/**
 * What to tell the student about a Montague proof that has named unknowns
 * or side conditions, beyond what one compile says. DOM-free, so the editor
 * and the tests run the same pass; the search and the compiler are handed
 * in ({@link DiagnosisEngine}).
 *
 * The format writes two things the engine settles for itself (see
 * `translate.ts`):
 *
 *  - a side condition's premise as an `exact?` slot, which the search fills
 *    from the lines in reach before the proof is compiled ({@link fillSlots});
 *  - an implicit box's hypothesis (`?h3`) and a box's hidden assumption
 *    (`?k5`, ND's new world) as named unknowns, each solved from one line.
 *
 * Both hide errors. A slot the search leaves empty is a hole, so its line is
 * not checked at all; an unknown whose line fails stays unsolved, and every
 * line that depends on it is "unfinished", not checked; and the search
 * offers nothing while another line fails. So when the first compile gives
 * no certificate, {@link diagnoseMontague} looks again, only to decide what
 * to report (the certificate is the first compile's alone):
 *
 *  1. **Unknowns out of play.** Each unknown left unsolved (its line
 *     failed, or a failure inside its box left its solving line's slot
 *     empty) leaves every context, with its hidden line; its filling line
 *     and its closers are admitted by `sorry!`. The opening line keeps its own error. A hidden
 *     assumption's carriers report no unmet side condition, since their
 *     witness may be the world its failed box would have settled.
 *  2. **Errors.** Every slot the search left empty cites a `sorry!` copy of
 *     its own line's conclusion, with an empty context: what still fails is
 *     wrong whatever the witness. This takes the witness to sit at the
 *     conclusion's world, which holds for K and its extensions.
 *  3. **Unmet side conditions.** The search runs again with every failing
 *     line admitted, so an earlier failure no longer stops it; a slot still
 *     empty has no witness in reach, a warning on its line.
 *
 * A proof with neither unknowns nor slots costs nothing here. With them, a
 * failing proof costs up to two more fills and three more compiles.
 *
 * {@link checkMontague} is the whole sequence — fill, compile, pass — as
 * the editor, the tests and the showcase script all run it.
 */

import {
  proofTextOf,
  type SequentSymbols,
} from "../../exercise-kit/proof/proof-text";
import {
  ADMITTED_RULE,
  type MontagueStep,
  montagueStepText,
  SIDE_CONDITION_SLOT,
  type TranslatedMontagueProof,
} from "./translate";

/** A compiler diagnostic, as far as the pass reads one. */
export interface EngineProblem {
  readonly lineLabel?: string;
  readonly severity: string;
}

/** Where a slot stands in a proof text, as the language server counts. */
export interface SlotPosition {
  readonly character: number;
  readonly line: number;
}

export interface DiagnosisEngine<Problem extends EngineProblem> {
  /** The proof's problems, errors and all, read as the exercise reads them:
   *  a `sorry!` is an error unless it allows them. The pass ignores the
   *  problems of the lines it admitted itself. */
  compile(mm0: string, proof: string): Promise<readonly Problem[]>;
  /** What the search puts in the slot at `at` of `proof`: one citation,
   *  or `null` if it found nothing. */
  fill(mm0: string, proof: string, at: SlotPosition): Promise<string | null>;
}

/** Thrown by a {@link whileCurrent} engine once its run is no longer wanted. */
export class Superseded extends Error {
  constructor() {
    super("superseded");
    this.name = "Superseded";
  }
}

/**
 * `engine` for one run: every search and compile first asks `current`, and
 * once it says no, throws {@link Superseded} instead of starting. The pass
 * takes several steps, and the page has one search, whose requests queue: a
 * run an edit has overtaken would otherwise go on searching ahead of the run
 * that replaced it. A step already under way finishes; none starts after.
 */
export function whileCurrent<Problem extends EngineProblem>(
  engine: DiagnosisEngine<Problem>,
  current: () => boolean,
): DiagnosisEngine<Problem> {
  const check = (): void => {
    if (!current()) {
      throw new Superseded();
    }
  };
  return {
    compile: async (mm0, proof) => {
      check();
      return engine.compile(mm0, proof);
    },
    fill: async (mm0, proof, at) => {
      check();
      return engine.fill(mm0, proof, at);
    },
  };
}

/** How the format writes a proof's steps out for the engine. */
export interface MontagueWriting {
  readonly goalName: string;
  readonly notations: SequentSymbols;
}

/** `steps` as the `.auf` text the engine reads, one line each. */
export function writeSteps(
  steps: readonly MontagueStep[],
  writing: MontagueWriting,
): string {
  return proofTextOf(
    writing.goalName,
    steps.map((step) => montagueStepText(step, writing.notations)).join("\n"),
  );
}

/** What the format hands the pass. */
export type DiagnosedProof = Pick<
  TranslatedMontagueProof,
  "steps" | "unknowns"
>;

/** Whether a proof needs this pass at all. */
export function needsDiagnosis(proof: DiagnosedProof): boolean {
  return (
    proof.unknowns.length > 0 ||
    proof.steps.some((step) => step.citations.includes(SIDE_CONDITION_SLOT))
  );
}

/**
 * `steps` with every slot the search can fill filled. Each round asks at
 * every open slot of one text, so the server analyzes the proof once a
 * round rather than once a slot, and then writes in what it found. A slot it
 * passed over is tried again in the next round, since the search refuses a
 * fill while a line it would cite still holds a slot; it stops when a round
 * fills nothing more. The search hands back a citation, which goes into the
 * step: the text is only ever written from the steps, never read back.
 */
export async function fillSlots<Problem extends EngineProblem>(
  engine: DiagnosisEngine<Problem>,
  mm0: string,
  writing: MontagueWriting,
  steps: readonly MontagueStep[],
): Promise<readonly MontagueStep[]> {
  let filled = [...steps];
  // The body's first line, below the goal's name and its underline.
  const firstLine = proofTextOf(writing.goalName, "").split("\n").length - 1;
  for (;;) {
    const text = writeSteps(filled, writing);
    const found = new Map<number, Map<number, string>>();
    for (const [index, step] of filled.entries()) {
      for (const [at, citation] of step.citations.entries()) {
        if (citation !== SIDE_CONDITION_SLOT) {
          continue;
        }
        // The slot is the last thing before the list's closing bracket in
        // the line written up to and including it.
        const upTo = montagueStepText(
          { ...step, citations: step.citations.slice(0, at + 1) },
          writing.notations,
        );
        const fill = await engine.fill(mm0, text, {
          character: upTo.length - 1 - SIDE_CONDITION_SLOT.length,
          line: firstLine + index,
        });
        if (
          fill !== null &&
          fill.trim() !== "" &&
          !fill.includes(SIDE_CONDITION_SLOT)
        ) {
          const line = found.get(index) ?? new Map<number, string>();
          line.set(at, fill.trim());
          found.set(index, line);
        }
      }
    }
    if (found.size === 0) {
      return filled;
    }
    filled = filled.map((step, index) => {
      const line = found.get(index);
      return line === undefined
        ? step
        : {
            ...step,
            citations: step.citations.map((one, at) => line.get(at) ?? one),
          };
    });
  }
}

/** What the student is told, by `.auf` line label. */
export interface MontagueDiagnosis<Problem> {
  /** The errors to report, by the label of the line they are about. */
  readonly errors: ReadonlyMap<string, readonly Problem[]>;
  /** The lines whose side condition nothing in reach meets: warnings. */
  readonly unmet: ReadonlySet<string>;
}

/** The first compile of a proof: its steps as filled, and what it said. */
export interface FirstCompile<Problem> {
  readonly problems: readonly Problem[];
  readonly steps: readonly MontagueStep[];
}

/**
 * The pass, for a proof the first compile did not certify. `first.steps`
 * are the proof's steps as that compile was given them (after
 * {@link fillSlots}), `first.problems` what it said.
 */
export async function diagnoseMontague<Problem extends EngineProblem>(
  engine: DiagnosisEngine<Problem>,
  mm0: string,
  writing: MontagueWriting,
  proof: DiagnosedProof,
  first: FirstCompile<Problem>,
): Promise<MontagueDiagnosis<Problem>> {
  const assessOf = (
    steps: readonly MontagueStep[],
    ours: ReadonlySet<string>,
    given?: FirstCompile<Problem>,
  ) => assess(engine, mm0, writing, steps, ours, given);

  const seen = await assessOf(proof.steps, new Set(), first);
  const failed = new Set(errorsByLabel(first.problems, new Set()).keys());
  const prepared = outOfPlay(
    proof,
    failed,
    new Set(first.steps.filter(holdsSlot).map((step) => step.label)),
  );
  if (prepared === null) {
    return { errors: seen.errors, unmet: seen.unmet };
  }

  const again = await assessOf(prepared.steps, prepared.admitted);
  const errors = new Map(again.errors);
  for (const label of prepared.openers) {
    const own = seen.errors.get(label);
    if (own !== undefined) {
      errors.set(label, own);
    }
  }
  return {
    errors,
    unmet: new Set(
      [...again.unmet].filter((label) => !prepared.unsettled.has(label)),
    ),
  };
}

/** A check of a proof as the editor makes it: the text compiled, what the
 *  compile gave, and the pass's word where it looked again. */
export interface MontagueCheck<Problem, Compiled> {
  readonly compiled: Compiled;
  readonly diagnosis: MontagueDiagnosis<Problem> | null;
  /** The proof with every slot the search could fill filled: the text
   *  compiled, which the compiler alone can compile again. */
  readonly proofText: string;
}

/**
 * The format's whole check, one sequence for the editor, the tests and the
 * showcase script: fill the slots ({@link fillSlots}), `compile` the filled
 * text, and where that certified nothing, run the pass. The certificate is
 * the caller's compile's alone; `uncertified` says what it reported where
 * the pass should look again, or `null` where it should not (a certificate,
 * a compile that never ran, or a caller that shows no detail).
 *
 * A failed fill throws, since without it there is nothing to compile. A
 * failed pass does not, unless `options.strict` asks it to: the compile's own
 * word stands, and the diagnosis is `null`. That suits the editor, where the
 * student still sees the compile's errors; a test passes `strict`, so a
 * broken pass fails it rather than showing as missing marks. A
 * {@link Superseded} run throws from either.
 */
export async function checkMontague<Problem extends EngineProblem, Compiled>(
  engine: DiagnosisEngine<Problem>,
  mm0: string,
  writing: MontagueWriting,
  proof: DiagnosedProof,
  compile: (proofText: string) => Promise<Compiled>,
  uncertified: (compiled: Compiled) => readonly Problem[] | null,
  options: { readonly strict?: boolean } = {},
): Promise<MontagueCheck<Problem, Compiled>> {
  const steps = await fillSlots(engine, mm0, writing, proof.steps);
  const proofText = writeSteps(steps, writing);
  const compiled = await compile(proofText);
  const problems = needsDiagnosis(proof) ? uncertified(compiled) : null;
  if (problems === null) {
    return { compiled, diagnosis: null, proofText };
  }
  try {
    return {
      compiled,
      diagnosis: await diagnoseMontague(engine, mm0, writing, proof, {
        problems,
        steps,
      }),
      proofText,
    };
  } catch (error) {
    if (error instanceof Superseded || options.strict === true) {
      throw error;
    }
    return { compiled, diagnosis: null, proofText };
  }
}

/** The errors of `problems` by line label, but for the lines in `ours`,
 *  which the pass admitted by `sorry!` itself. */
function errorsByLabel<Problem extends EngineProblem>(
  problems: readonly Problem[],
  ours: ReadonlySet<string>,
): Map<string, Problem[]> {
  const errors = new Map<string, Problem[]>();
  for (const problem of problems) {
    const label = problem.lineLabel;
    if (
      problem.severity === "error" &&
      label !== undefined &&
      !ours.has(label)
    ) {
      errors.set(label, [...(errors.get(label) ?? []), problem]);
    }
  }
  return errors;
}

/** `step` admitted by `sorry!`, with an empty context: a `sorry!` line may
 *  hold no named unknown, and what cites it needs no more. */
function admitted(step: MontagueStep, label = step.label): MontagueStep {
  return {
    citations: [],
    context: [],
    formula: step.formula,
    label,
    rule: ADMITTED_RULE,
  };
}

/** The label of the admitted copy of `step` its empty slots cite. */
const copyOf = (step: MontagueStep): string => `${step.label}x`;

const holdsSlot = (step: MontagueStep): boolean =>
  step.citations.includes(SIDE_CONDITION_SLOT);

/** Steps 2 and 3 of the pass over `steps`, of which `ours` are lines the
 *  pass admitted; `given` is a fill and compile already made of them. */
async function assess<Problem extends EngineProblem>(
  engine: DiagnosisEngine<Problem>,
  mm0: string,
  writing: MontagueWriting,
  steps: readonly MontagueStep[],
  ours: ReadonlySet<string>,
  given?: FirstCompile<Problem>,
): Promise<MontagueDiagnosis<Problem>> {
  const filled =
    given?.steps ?? (await fillSlots(engine, mm0, writing, steps));
  const problems =
    given?.problems ??
    (await engine.compile(mm0, writeSteps(filled, writing)));
  const empty = filled.filter(holdsSlot);
  if (empty.length === 0 && errorsByLabel(problems, ours).size === 0) {
    return { errors: new Map(), unmet: new Set() };
  }

  // Errors: each empty slot cites a copy of its own line's conclusion. With
  // none empty, that is the compile already made.
  const granted = filled.flatMap((step) => {
    if (!holdsSlot(step)) {
      return [step];
    }
    const copy = copyOf(step);
    return [
      admitted(step, copy),
      {
        ...step,
        citations: step.citations.map((one) =>
          one === SIDE_CONDITION_SLOT ? copy : one,
        ),
      },
    ];
  });
  const errors = errorsByLabel(
    empty.length === 0
      ? problems
      : await engine.compile(mm0, writeSteps(granted, writing)),
    new Set([...ours, ...empty.map(copyOf)]),
  );
  if (empty.length === 0) {
    return { errors, unmet: new Set() };
  }

  // Unmet side conditions: search again past every failing line.
  const refilled = await fillSlots(
    engine,
    mm0,
    writing,
    steps.map((step) => (errors.has(step.label) ? admitted(step) : step)),
  );
  return {
    errors,
    unmet: new Set(
      refilled
        .filter((step) => holdsSlot(step) && !errors.has(step.label))
        .map((step) => step.label),
    ),
  };
}

/**
 * Step 1: the unknowns left unsolved, out of play; `null` if none.
 *
 * An unknown is unsolved when its line failed, or when the line that would
 * solve it still holds a slot the search left empty because a line that
 * carries the unknown failed: the search offers nothing past a failing line,
 * and a line with a hole is not checked, so it settles nothing. A slot left
 * empty with nothing failing is the side condition's own fault, and stays
 * in play to be reported. The second case is decided here, from the steps,
 * since the engine stopped reporting the unknown's own line as failing
 * there (0.0.21).
 */
function outOfPlay(
  proof: DiagnosedProof,
  failed: ReadonlySet<string>,
  holed: ReadonlySet<string>,
): {
  /** The lines admitted by `sorry!` in `steps`. */
  readonly admitted: ReadonlySet<string>;
  readonly openers: readonly string[];
  readonly steps: readonly MontagueStep[];
  readonly unsettled: ReadonlySet<string>;
} | null {
  const blocked = (name: string): boolean =>
    proof.steps.some(
      (step) => step.context.includes(name) && failed.has(step.label),
    );
  const unsolved = proof.unknowns.filter(
    (one) =>
      failed.has(one.signal) || (holed.has(one.filler) && blocked(one.name)),
  );
  if (unsolved.length === 0) {
    return null;
  }
  const names = new Set(unsolved.map((one) => one.name));
  const hiddenLines = new Set(unsolved.map((one) => one.hiddenLine));
  const admit = new Set(
    unsolved.flatMap((one) => [one.filler, ...one.closers]),
  );
  const unsettled = new Set<string>();
  for (const unknown of unsolved) {
    if (unknown.world) {
      unsettled.add(unknown.filler);
      for (const step of proof.steps) {
        if (step.context.includes(unknown.name)) {
          unsettled.add(step.label);
        }
      }
    }
  }
  const steps = proof.steps
    .filter((step) => !hiddenLines.has(step.label))
    .map((step) =>
      admit.has(step.label)
        ? admitted(step)
        : {
            ...step,
            context: step.context.filter((one) => !names.has(one)),
          },
    );
  return {
    admitted: admit,
    openers: unsolved.filter((one) => !one.world).map((one) => one.filler),
    steps,
    unsettled,
  };
}
