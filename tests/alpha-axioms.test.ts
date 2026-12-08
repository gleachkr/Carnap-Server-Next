/**
 * An `@alpha x y` axiom renames a bound variable, `∀x φ ⟺ ∀y φ[y/x]`, so its
 * formula must not depend on `y`: one that may (`(ph: wff x y)`) lets `y`
 * be captured, and with the transport on `⟚` that is a proof of anything
 * (`∀x(Fx↔Fz) ⟺ ∀z(Fz↔Fz)` gives `⊢ ∃y∀x(Fx↔Fy)` from no premises). The
 * engine checks only what the axiom's binders declare, so this is the
 * theory's obligation; every built-in that ships one is held to it here.
 */

import { describe, expect, test } from "bun:test";
import { THEORY_SOURCES } from "../src/worker/logic/theories";

interface AlphaAxiom {
  readonly file: string;
  readonly name: string;
  readonly fresh: string;
  readonly binders: string;
}

function alphaAxioms(): AlphaAxiom[] {
  const found: AlphaAxiom[] = [];
  for (const [file, source] of Object.entries(THEORY_SOURCES)) {
    const pattern =
      /--\| @alpha (\S+) (\S+)\n(?:--\|[^\n]*\n)*axiom (\w+)([^:]*(?::[^$:]*)*?):\s*\$/g;
    for (const match of source.matchAll(pattern)) {
      const [, , fresh, name, binders] = match;
      if (
        fresh !== undefined &&
        name !== undefined &&
        binders !== undefined
      ) {
        found.push({ binders, file, fresh, name });
      }
    }
  }
  return found;
}

describe("alpha-renaming axioms", () => {
  const axioms = alphaAxioms();

  test("the first-order built-ins ship them", () => {
    expect(axioms.length).toBeGreaterThan(10);
  });

  for (const axiom of axioms) {
    test(`${axiom.file} ${axiom.name}: the formula may not depend on ${axiom.fresh}`, () => {
      // The regular binders: `(ph: wff x)`, never `(ph: wff x y)`.
      const regular = [...axiom.binders.matchAll(/\(([^)]*)\)/g)].map(
        (one) => one[1] ?? "",
      );
      for (const binder of regular) {
        const deps = (binder.split(":")[1] ?? "")
          .trim()
          .split(/\s+/)
          .slice(1);
        expect(deps).not.toContain(axiom.fresh);
      }
    });
  }
});
