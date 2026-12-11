/**
 * forallx: Calgary's files, apart from the registry that lists every theory:
 * a widget that names this language by id bundles these and no others
 * (`../specs/by-id.ts`).
 */

import language from "./forallx-calgary/language.mm0" with { type: "text" };
import letters from "./forallx-calgary/letters.mm0" with { type: "text" };
import names from "./forallx-calgary/names.mm0" with { type: "text" };
import rules from "./forallx-calgary/rules.mm0" with { type: "text" };
import calgary from "./forallx-calgary.mm0" with { type: "text" };
import { joinTheory } from "./join";

/** Each file as it is written, by its address. */
export const CALGARY_FILES: Readonly<Record<string, string>> = {
  "/theories/forallx-calgary.mm0": calgary,
  "/theories/forallx-calgary/language.mm0": language,
  "/theories/forallx-calgary/letters.mm0": letters,
  "/theories/forallx-calgary/names.mm0": names,
  "/theories/forallx-calgary/rules.mm0": rules,
};

/** The theory whole. */
export const forallxCalgary = joinTheory(
  calgary,
  (src) => CALGARY_FILES[src] ?? null,
).text;
