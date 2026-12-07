import type { DiagnosisEngine } from "../worker/exercises/aufbau-proof-montague/diagnose";
import {
  type CompileDiagnostic,
  loadProofCompiler,
  readCompileResult,
} from "./proof-compiler";
import { fillPlaceholder } from "./proof-search";

/**
 * The page's search and compiler, as the Montague diagnosis pass takes them
 * (`aufbau-proof-montague/diagnose.ts`). The search's language server loads
 * on the first fill, so a theory with no side conditions never fetches it.
 * The pass's own compiles read `sorry!` as the warning it is: the pass
 * writes those lines itself, and only errors count.
 */
export const pageDiagnosisEngine: DiagnosisEngine<CompileDiagnostic> = {
  async compile(mm0, proof) {
    const compiler = await loadProofCompiler();
    return readCompileResult(compiler.compile(mm0, proof), {
      allowSorry: true,
    }).problems;
  },
  fill: fillPlaceholder,
};
