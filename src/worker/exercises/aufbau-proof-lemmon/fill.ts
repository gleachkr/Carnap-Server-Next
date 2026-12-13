/**
 * The search's half of a Lemmon proof: filling the placeholders the
 * translator writes for a line by TF (`translate.ts`), and saying why where it
 * cannot. DOM-free, so the editor, the tests and the showcase script fill a
 * proof alike; the search itself is handed in.
 *
 * TF's tree depends on nothing but its own line's sentences, so each slot is
 * asked about on its own line under the proof's header ({@link lineAlone}).
 * The language server stops analyzing a proof at a line that fails, and a
 * mistake further up would otherwise read as a TF line too complicated to
 * check. It also makes the same line the same question however the rest of
 * the proof changes, so an answer once found is kept.
 */

import { proofTextOf } from "../../exercise-kit/proof/proof-text";
import {
  fillTextSlots,
  type SlotSearch,
  type SlotSearcher,
} from "../../exercise-kit/proof/search-slots";
import { RecentCache } from "../../logic/recent-cache";
import type { LemmonDiagnostic, TranslatedLemmonProof } from "./translate";

/** How many lines' answers {@link lineAlone} keeps. */
const REMEMBERED = 64;

/**
 * `search`, asked about the slot's line alone under the proof's header, and
 * remembering its answers for the last few lines asked about, against one
 * theory. A search that fails is not remembered.
 */
export function lineAlone(search: SlotSearcher): SlotSearcher {
  let answers = new RecentCache<string, Promise<SlotSearch>>(REMEMBERED);
  let theory = "";

  return (mm0, proof, at, marker) => {
    if (mm0 !== theory) {
      answers = new RecentCache(REMEMBERED);
      theory = mm0;
    }
    const lines = proof.split("\n");
    const header = lemmonHeaderLines(proof);
    const alone = [...lines.slice(0, header), lines[at.line] ?? ""].join(
      "\n",
    );
    const key = `${marker}@${at.character}\n${alone}`;
    const kept = answers;
    return kept.getOrCreate(key, () =>
      search(mm0, alone, { ...at, line: header }, marker).catch(
        (error: unknown) => {
          kept.delete(key);
          throw error;
        },
      ),
    );
  };
}

/** A translated proof with its slots filled, and what the search could not. */
export interface FilledLemmonProof {
  /** The slots the search left empty, on the student's lines. */
  readonly diagnostics: readonly LemmonDiagnostic[];
  readonly proofText: string;
}

/**
 * Fill the slots of `translation`. A slot left empty
 * is a line that does not follow from what it cites (the search ran out of
 * alternatives) or one too complicated to check (a limit stopped it). The
 * compile then finds the placeholder still there, on a line the student does
 * not see; the diagnostic here is what they are told.
 *
 * `search` should be {@link lineAlone} over the page's search, made once, so
 * that its answers are kept from one check to the next.
 */
export async function fillLemmonSlots(
  search: SlotSearcher,
  mm0: string,
  translation: Pick<TranslatedLemmonProof, "lineSpans" | "proofText">,
): Promise<FilledLemmonProof> {
  const { empty, text } = await fillTextSlots(
    search,
    mm0,
    translation.proofText,
  );
  const header = lemmonHeaderLines(translation.proofText);
  const diagnostics = empty.flatMap((slot): LemmonDiagnostic[] => {
    const span = translation.lineSpans[slot.line - header];
    return span === undefined
      ? []
      : [
          {
            code: slot.exhausted
              ? "not_a_consequence"
              : "consequence_undecided",
            sourceLine: span.sourceLine,
          },
        ];
  });

  return { diagnostics, proofText: text };
}

/** How many lines precede a proof text's first step: its goal and rule. */
export function lemmonHeaderLines(proofText: string): number {
  const goalName = proofText.slice(0, proofText.indexOf("\n"));
  return proofTextOf(goalName, "").split("\n").length - 1;
}
