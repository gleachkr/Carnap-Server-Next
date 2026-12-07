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
 *  1. **Unknowns out of play.** Each unknown whose line failed leaves every
 *     context, with its hidden line; its filling line and its closers are
 *     admitted by `sorry!`. The opening line keeps its own error. A hidden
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
 */

import { proofTextOf } from "../../exercise-kit/proof/proof-text";
import {
  ADMITTED_RULE,
  type MontagueNotations,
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
  /** The proof's problems, errors and all. */
  compile(mm0: string, proof: string): Promise<readonly Problem[]>;
  /** `proof` with the slot at `at` filled by the search, or `null` if the
   *  search found nothing. */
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

type Notations = Pick<MontagueNotations, "contextSymbol" | "sequentSymbol">;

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
 * `proof` with every slot the search can fill filled, first to last. A slot
 * it passed over is tried again once the others are filled, since the search
 * refuses a fill while a line it would cite still holds a slot; it stops when
 * a round fills nothing more.
 */
export async function fillSlots<Problem extends EngineProblem>(
  engine: DiagnosisEngine<Problem>,
  mm0: string,
  proof: string,
): Promise<string> {
  let text = proof;
  let left = countSlots(text);
  while (left > 0) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(SIDE_CONDITION_SLOT, from);
      if (at < 0) {
        break;
      }
      const before = text.slice(0, at).split("\n");
      const filled = await engine.fill(mm0, text, {
        character: (before.at(-1) ?? "").length,
        line: before.length - 1,
      });
      if (filled === null || filled.length === 0) {
        from = at + SIDE_CONDITION_SLOT.length;
      } else {
        // The slot at `at` is gone; the next one is at or after it.
        text = filled;
        from = at;
      }
    }
    const now = countSlots(text);
    if (now >= left) {
      break;
    }
    left = now;
  }
  return text;
}

function countSlots(text: string): number {
  return text.split(SIDE_CONDITION_SLOT).length - 1;
}

/** What the student is told, by `.auf` line label. */
export interface MontagueDiagnosis<Problem> {
  /** The errors to report, by the label of the line they are about. */
  readonly errors: ReadonlyMap<string, readonly Problem[]>;
  /** The lines whose side condition nothing in reach meets: warnings. */
  readonly unmet: ReadonlySet<string>;
}

/**
 * The pass, for a proof the first compile did not certify. `filled` is the
 * text that compile was given (after {@link fillSlots}), `problems` what it
 * said.
 */
export async function diagnoseMontague<Problem extends EngineProblem>(
  engine: DiagnosisEngine<Problem>,
  mm0: string,
  goalName: string,
  notations: Notations,
  proof: DiagnosedProof,
  first: { readonly filled: string; readonly problems: readonly Problem[] },
): Promise<MontagueDiagnosis<Problem>> {
  const render = (steps: readonly MontagueStep[]): string =>
    proofTextOf(
      goalName,
      steps.map((step) => montagueStepText(step, notations)).join("\n"),
    );
  const assessOf = (steps: readonly MontagueStep[], given?: typeof first) =>
    assess(engine, mm0, steps, render, notations, given);

  const seen = await assessOf(proof.steps, first);
  const failed = new Set(errorLabels(first.problems));
  const prepared = outOfPlay(proof, failed);
  if (prepared === null) {
    return { errors: seen.errors, unmet: seen.unmet };
  }

  const again = await assessOf(prepared.steps);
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

function errorLabels(problems: readonly EngineProblem[]): string[] {
  return problems.flatMap((problem) =>
    problem.severity === "error" && problem.lineLabel !== undefined
      ? [problem.lineLabel]
      : [],
  );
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

/**
 * `steps` with the citations a filled text gives them. The search edits only
 * citation lists, so each step's line still opens with what the step says
 * before its list; a fill may be a whole rule application
 * (`REP (de := $ … $) [l6]`), so the list splits only at its own commas.
 */
function withCitations(
  steps: readonly MontagueStep[],
  text: string,
  notations: Notations,
): MontagueStep[] {
  const lines = new Map<string, string>();
  for (const line of text.split("\n")) {
    const label = /^(\S+):/.exec(line)?.[1];
    if (label !== undefined) {
      lines.set(label, line);
    }
  }
  return steps.map((step) => {
    const line = lines.get(step.label);
    const open = montagueStepText(
      { ...step, citations: [] },
      notations,
    ).slice(0, -1);
    if (line === undefined || !line.startsWith(open) || !line.endsWith("]")) {
      return step;
    }
    return { ...step, citations: splitTopLevel(line.slice(open.length, -1)) };
  });
}

/** `list` split at the commas outside brackets, parentheses and `$ … $`. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let math = false;
  let start = 0;
  for (let index = 0; index < list.length; index += 1) {
    const char = list[index];
    if (char === "$") {
      math = !math;
    } else if (!math && (char === "(" || char === "[")) {
      depth += 1;
    } else if (!math && (char === ")" || char === "]")) {
      depth -= 1;
    } else if (!math && depth === 0 && char === ",") {
      parts.push(list.slice(start, index).trim());
      start = index + 1;
    }
  }
  const last = list.slice(start).trim();
  if (last !== "" || parts.length > 0) {
    parts.push(last);
  }
  return parts;
}

const holdsSlot = (step: MontagueStep): boolean =>
  step.citations.includes(SIDE_CONDITION_SLOT);

/** Steps 2 and 3 of the pass over `steps`; `given` is a fill and compile
 *  already made of them. */
async function assess<Problem extends EngineProblem>(
  engine: DiagnosisEngine<Problem>,
  mm0: string,
  steps: readonly MontagueStep[],
  render: (steps: readonly MontagueStep[]) => string,
  notations: Notations,
  given?: { readonly filled: string; readonly problems: readonly Problem[] },
): Promise<MontagueDiagnosis<Problem>> {
  const filledText =
    given?.filled ?? (await fillSlots(engine, mm0, render(steps)));
  const problems = given?.problems ?? (await engine.compile(mm0, filledText));
  const filled = withCitations(steps, filledText, notations);
  const empty = filled.filter(holdsSlot);
  if (empty.length === 0 && errorLabels(problems).length === 0) {
    return { errors: new Map(), unmet: new Set() };
  }

  // Errors: each empty slot cites a copy of its own line's conclusion. With
  // none empty, that is the compile already made.
  const granted = filled.flatMap((step) => {
    if (!holdsSlot(step)) {
      return [step];
    }
    const copy = `${step.label}x`;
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
  const errors = new Map<string, Problem[]>();
  const checked =
    empty.length === 0
      ? problems
      : await engine.compile(mm0, render(granted));
  for (const problem of checked) {
    if (problem.severity === "error" && problem.lineLabel !== undefined) {
      errors.set(problem.lineLabel, [
        ...(errors.get(problem.lineLabel) ?? []),
        problem,
      ]);
    }
  }
  if (empty.length === 0) {
    return { errors, unmet: new Set() };
  }

  // Unmet side conditions: search again past every failing line.
  const refilled = withCitations(
    steps,
    await fillSlots(
      engine,
      mm0,
      render(
        steps.map((step) => (errors.has(step.label) ? admitted(step) : step)),
      ),
    ),
    notations,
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

/** Step 1: the unknowns whose line failed, out of play; `null` if none. */
function outOfPlay(
  proof: DiagnosedProof,
  failed: ReadonlySet<string>,
): {
  readonly openers: readonly string[];
  readonly steps: readonly MontagueStep[];
  readonly unsettled: ReadonlySet<string>;
} | null {
  const unsolved = proof.unknowns.filter((one) => failed.has(one.signal));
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
    openers: unsolved.filter((one) => !one.world).map((one) => one.filler),
    steps,
    unsettled,
  };
}
