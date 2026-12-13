/**
 * The Montague widget's checking pipeline (`checkMontague`), run in Bun:
 * fill the side conditions, compile, and where that gives no certificate,
 * run the diagnosis pass — with the language server and compiler loaded
 * from `node_modules` rather than in Web Workers. Reports what the student
 * would see, by source line.
 */

import { verifyMmb } from "../../src/worker/exercise-kit/proof/verifier";
import {
  checkMontague,
  type DiagnosisEngine,
} from "../../src/worker/exercises/aufbau-proof-montague/diagnose";
import { montagueToAuf } from "../../src/worker/exercises/aufbau-proof-montague/translate";
import { engine } from "./engine";
import { bunSearch } from "./lsp-search";
import { montagueExercise } from "./montague";

interface Problem {
  readonly error?: string;
  readonly lineLabel?: string;
  readonly severity: string;
}

/** The engine the widget hands the pass, over the Bun-loaded wasm. */
export const bunEngine: DiagnosisEngine<Problem> = {
  async compile(mm0, proof) {
    const result = (await engine()).compile(mm0, proof) as {
      readonly diagnostics?: readonly Problem[];
    };
    return result.diagnostics ?? [];
  },
  fill: bunSearch,
};

export interface MontagueMarks {
  readonly certificate: boolean;
  /** Error codes by 0-based source line. */
  readonly errors: ReadonlyMap<number, readonly string[]>;
  /** Source lines with an unmet side condition (and no error). */
  readonly warnings: ReadonlySet<number>;
}

/** What the widget would show for `proof` against `goal` in `system`. */
export async function montagueMarks(
  goal: string,
  proof: readonly string[],
  system: string,
): Promise<MontagueMarks> {
  const { mm0, notations, readers } = montagueExercise("t", goal, system);
  const out = montagueToAuf(proof.join("\n"), "t", notations, readers);
  const { compiled, diagnosis } = await checkMontague(
    bunEngine,
    mm0,
    { goalName: "t", notations },
    out,
    async (proofText) => {
      const result = (await engine()).compile(mm0, proofText) as {
        readonly diagnostics?: readonly Problem[];
        readonly mmbBytes?: Uint8Array;
        readonly ok: boolean;
      };
      const certificate =
        result.ok &&
        result.mmbBytes !== undefined &&
        (await verifyMmb(mm0, result.mmbBytes)).ok;
      return { certificate, problems: result.diagnostics ?? [] };
    },
    (result) => (result.certificate ? null : result.problems),
    { strict: true },
  );
  const { certificate, problems } = compiled;
  const errorsByLabel =
    diagnosis?.errors ??
    new Map(
      problems
        .filter((one) => one.severity === "error" && one.lineLabel)
        .map((one) => [one.lineLabel ?? "", [one]]),
    );

  const spanOf = new Map(
    out.steps.map((step, index) => [step.label, out.lineSpans[index]]),
  );
  const visible = (label: string) => {
    const span = spanOf.get(label);
    return span !== undefined &&
      span.quiet !== true &&
      !out.quietLines.includes(span.sourceLine)
      ? span.sourceLine
      : undefined;
  };

  const errors = new Map<number, string[]>();
  const add = (line: number, code: string) =>
    errors.set(line, [...(errors.get(line) ?? []), code]);
  for (const [label, list] of errorsByLabel) {
    const line = visible(label);
    if (line !== undefined) {
      for (const one of list) {
        add(line, one.error ?? "error");
      }
    }
  }
  for (const problem of out.diagnostics) {
    add(problem.sourceLine, problem.code);
  }
  for (const problem of [...out.formulaProblems, ...out.ruleProblems]) {
    add(problem.sourceLine, "reading");
  }
  const warnings = new Set<number>();
  for (const label of diagnosis?.unmet ?? []) {
    const line = visible(label);
    if (line !== undefined && !errors.has(line)) {
      warnings.add(line);
    }
  }
  return { certificate, errors, warnings };
}
