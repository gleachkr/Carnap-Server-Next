import type { DiagnosisEngine } from "../worker/exercises/aufbau-proof-montague/diagnose";
import {
  type CompileDiagnostic,
  loadProofCompiler,
  readCompileResult,
} from "./proof-compiler";
import { fillPlaceholder } from "./proof-search";

/**
 * The page's search and compiler, as the Montague diagnosis pass takes them
 * (`aufbau-proof-montague/diagnose.ts`), for an exercise that does or does
 * not allow `sorry!`. The editor starts the search's language server loading
 * as it opens, where its theory has side conditions; one with none never
 * fetches it. A `sorry!` reads as the exercise reads it, so a student's own
 * is reported as the editor reports it; the pass sets aside the lines it
 * admitted itself.
 */
export function pageDiagnosisEngine(options: {
  readonly allowSorry: boolean;
}): DiagnosisEngine<CompileDiagnostic> {
  return {
    async compile(mm0, proof) {
      const compiler = await loadProofCompiler();
      return readCompileResult(compiler.compile(mm0, proof), options)
        .problems;
    },
    fill: fillPlaceholder,
  };
}
