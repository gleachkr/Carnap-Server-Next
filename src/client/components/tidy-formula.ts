/**
 * Shift-Alt-F: the formula being typed, rewritten as Carnap reads it (gh #1).
 *
 * `(P -> Q) & ~R` becomes `(P → Q) ∧ ¬R`: the language's own glyph for each
 * symbol, bracketed by Carnap's convention — the display text every view of
 * the work uses (`logic/specs/tidy.ts`). It is how a student who types ASCII
 * gets the book's symbols without hunting for them, and how a screen-reader
 * user hears `→` read as an arrow rather than "dash greater than". A formula
 * that does not read is left alone, so the key is safe to press at any point.
 *
 * Shift-Alt-F is the chord most people know for "format" (VS Code's; Option on
 * a Mac). Ctrl-= was the other candidate, and is out: it is every browser's
 * zoom, which is exactly what a low-vision reader presses.
 *
 * Two halves. The fields that hold one formula each — a tree or Prawitz
 * node's, a truth-tree row, the translation, world and model inputs — share
 * {@link mountTidyFormula}, a listener on the widget's host. The line editors
 * (Fitch, Montague) hold a formula inside each line and keep their key in
 * CodeMirror (`tidyFormulaLines` in `proof-editor.ts`), so this module stays
 * free of the editor for the widgets that do not load it.
 */

import type { KeyPress } from "../../worker/exercise-kit/shortcut-keys";
import { shortcutKey } from "../../worker/exercise-kit/shortcut-keys";

/** What the key is called in each widget's key table. */
export const TIDY_FORMULA_KEYS: readonly string[] = ["Shift-Alt-F"];

/**
 * The attribute that marks a field as holding one formula, which is what
 * {@link mountTidyFormula} answers the key in. A field without it — a rule, a
 * label, a name list — keeps the key to itself.
 */
export const FORMULA_FIELD_ATTRIBUTE = "data-formula";

/**
 * Whether `press` is Shift-Alt-F. The letter is read as every widget shortcut
 * reads it (`shortcutKey`): the one the layout types, or the physical key
 * where Alt types something else — Shift-Option-F is `Ï` on a Mac. Ctrl is
 * refused, since AltGr arrives as Ctrl with Alt and is typing.
 */
export function isTidyFormulaKey(press: KeyPress): boolean {
  return (
    press.altKey &&
    press.shiftKey &&
    !press.ctrlKey &&
    !press.metaKey &&
    shortcutKey(press, false) === "f"
  );
}

/** A field the key can rewrite, or `null` for anything else it was pressed in. */
function formulaField(
  target: EventTarget | undefined,
  fields: string,
): HTMLInputElement | HTMLElement | null {
  if (!(target instanceof HTMLElement) || !target.matches(fields)) {
    return null;
  }

  if (target instanceof HTMLInputElement) {
    return target.disabled || target.readOnly ? null : target;
  }

  // Refused only where the browser says the field is not editable; jsdom,
  // which has no `isContentEditable`, takes the attribute's word for it.
  return target.isContentEditable === false ? null : target;
}

function fieldText(field: HTMLElement): string {
  return field instanceof HTMLInputElement
    ? field.value
    : (field.textContent ?? "");
}

/**
 * Put `text` in place of the field's, as a typed edit: through the editing
 * command where the browser has it, so the field's own undo can take it back
 * and its `input` listeners run as for typing; by assignment and a dispatched
 * `input` where it does not. Either way the caret ends after the formula.
 */
function replaceFieldText(field: HTMLElement, text: string): void {
  const selection = field.ownerDocument.getSelection();

  let typed = false;
  try {
    if (field instanceof HTMLInputElement) {
      field.select();
    } else if (selection !== null) {
      const range = field.ownerDocument.createRange();
      range.selectNodeContents(field);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    typed = field.ownerDocument.execCommand("insertText", false, text);
  } catch {
    typed = false;
  }

  if (typed && fieldText(field) === text) {
    return;
  }

  if (field instanceof HTMLInputElement) {
    field.value = text;
    field.setSelectionRange(text.length, text.length);
  } else {
    field.textContent = text;
  }

  field.dispatchEvent(new Event("input", { bubbles: true }));

  // The caret after the formula is a nicety: the edit has landed by now, and
  // a selection that will not reach into a shadow root must not undo that.
  if (!(field instanceof HTMLInputElement) && selection !== null) {
    try {
      selection.selectAllChildren(field);
      selection.collapseToEnd();
    } catch {
      // Left where it was.
    }
  }
}

/**
 * Give `host` its Shift-Alt-F over the formula fields inside it: those
 * carrying {@link FORMULA_FIELD_ATTRIBUTE}, or those `fields` selects where
 * a widget's markup cannot carry it (the truth tree's view imports nothing
 * but its core and Preact, so its row input is picked out by class). `tidy`
 * is the widget's: the text as its language writes it back, or `null` to
 * leave it be.
 *
 * The listener captures on the host, as Ctrl-? does (`show-source.ts`), so the
 * widget's own key handling inside never sees a press it has answered — a
 * tree node's Alt-letter shortcuts among them. A press anywhere else in the
 * widget goes on untouched.
 */
export function mountTidyFormula(
  host: HTMLElement,
  tidy: (text: string) => string | null,
  fields = `[${FORMULA_FIELD_ATTRIBUTE}]`,
): void {
  host.addEventListener(
    "keydown",
    (event) => {
      if (!isTidyFormulaKey(event)) {
        return;
      }

      const field = formulaField(event.composedPath()[0], fields);

      if (field === null) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const text = fieldText(field);
      const tidied = tidy(text);

      if (tidied !== null && tidied !== text) {
        replaceFieldText(field, tidied);
      }
    },
    { capture: true },
  );
}
