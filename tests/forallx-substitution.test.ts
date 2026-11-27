import { describe, expect, test } from "bun:test";
import { stripSyntaxAnnotations } from "@aufbau/syntax";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
import { engine } from "./helpers/engine";

/**
 * A binding written out by hand is taken as written, so on a nested ∀E
 * `ph := $ {x / a} P (x , y) $` leaves a substitution inside the outer one,
 * and normalizing the line rewrites under `sb_f`. Without `sb_f_congr` that
 * failed with "missing congruence rule", an error about the theory rather
 * than the proof. The tableau theories carry the same congruences, but their
 * steps take no bindings, so only the two forallx systems are checked here.
 */
describe("forallx: substitution congruences", () => {
  const goal =
    "theorem t {x y: var} {a b: name}: $ emp ⊢ ∀ x ∀ y P (x , y) $ > $ emp ; emp ; emp ⊢ P (a , b) $;";
  const proof = [
    "t",
    "----",
    "l1: $ emp ; emp ⊢ ∀ y P (a , y) $ by all_elim (te := $ a $, ph := $ ∀ y P (x , y) $) [#1]",
    "l2: $ emp ; emp ; emp ⊢ P (a , b) $ by all_elim (te := $ b $, ph := $ {x / a} P (x , y) $) [l1]",
    "",
  ].join("\n");

  for (const file of ["forallx-calgary.mm0", "forallx-magnus.mm0"]) {
    test(`a nested ∀E checks with each binding given, in ${file}`, async () => {
      const mm0 = stripSyntaxAnnotations(THEORY_SOURCES[file] ?? "");
      const result = (await engine()).compile(`${mm0}\n${goal}\n`, proof);

      expect(result.diagnostics).toEqual([]);
      expect(result.ok).toBe(true);
    });
  }
});
