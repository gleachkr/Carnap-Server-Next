/**
 * The Montague widget's checking pipeline (`checkMontague`), run in Bun:
 * fill the side conditions, compile, and where that gives no certificate,
 * run the diagnosis pass — with the language server and compiler loaded
 * from `node_modules` rather than in Web Workers. Reports what the student
 * would see, by source line.
 */

import { readFileSync } from "node:fs";
import type { LspServer } from "@aufbau/lsp";
import { loadLspServer } from "@aufbau/lsp";
import {
  type LspCodeAction,
  placeholderFill,
  proofEdits,
} from "../../src/worker/exercise-kit/proof/lsp-edits";
import { verifyMmb } from "../../src/worker/exercise-kit/proof/verifier";
import {
  checkMontague,
  type DiagnosisEngine,
} from "../../src/worker/exercises/aufbau-proof-montague/diagnose";
import {
  montagueToAuf,
  SIDE_CONDITION_SLOT,
} from "../../src/worker/exercises/aufbau-proof-montague/translate";
import { engine } from "./engine";
import { montagueExercise } from "./montague";

interface Problem {
  readonly error?: string;
  readonly lineLabel?: string;
  readonly severity: string;
}

let server: LspServer | null = null;
let id = 0;
let version = 0;
/** Each document's text as the server last had it; sent again only when it
 *  changes, as the browser's search does (`src/client/proof-search.ts`). */
const sent = new Map<string, string>();

async function lsp(): Promise<LspServer> {
  if (server === null) {
    server = await loadLspServer({
      wasmBytes: new Uint8Array(
        readFileSync(
          new URL("../../node_modules/@aufbau/lsp/lsp.wasm", import.meta.url),
        ),
      ),
    });
    call(server, "initialize", { capabilities: {} });
    server.process({ jsonrpc: "2.0", method: "initialized", params: {} });
  }
  return server;
}

function call(
  lspServer: LspServer,
  method: string,
  params: unknown,
): unknown {
  id += 1;
  const replies = lspServer
    .process({ id, jsonrpc: "2.0", method, params })
    .map((reply) => (typeof reply === "string" ? JSON.parse(reply) : reply));
  return replies.find((reply: { id?: number }) => reply?.id === id)?.result;
}

const MM0_URI = "file:///proof/current.mm0";
const AUF_URI = "file:///proof/current.auf";

/** The engine the widget hands the pass, over the Bun-loaded wasm. */
export const bunEngine: DiagnosisEngine<Problem> = {
  async compile(mm0, proof) {
    const result = (await engine()).compile(mm0, proof) as {
      readonly diagnostics?: readonly Problem[];
    };
    return result.diagnostics ?? [];
  },
  async fill(mm0, proof, at) {
    const lspServer = await lsp();
    let theoryChanged = false;
    for (const [uri, text, languageId] of [
      [MM0_URI, mm0, "mm0"],
      [AUF_URI, proof, "aufbau"],
    ] as const) {
      if (sent.get(uri) === text && !theoryChanged) {
        continue;
      }
      theoryChanged = uri === MM0_URI;
      version += 1;
      lspServer.process(
        !sent.has(uri)
          ? {
              jsonrpc: "2.0",
              method: "textDocument/didOpen",
              params: { textDocument: { languageId, text, uri, version } },
            }
          : {
              jsonrpc: "2.0",
              method: "textDocument/didChange",
              params: {
                contentChanges: [{ text }],
                textDocument: { uri, version },
              },
            },
      );
      sent.set(uri, text);
    }
    const actions = (call(lspServer, "textDocument/codeAction", {
      context: { diagnostics: [] },
      range: { end: at, start: at },
      textDocument: { uri: AUF_URI },
    }) ?? []) as readonly LspCodeAction[];
    const edits = proofEdits(actions, SIDE_CONDITION_SLOT);
    return edits.length === 0
      ? null
      : placeholderFill(proof, edits, at, SIDE_CONDITION_SLOT);
  },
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
