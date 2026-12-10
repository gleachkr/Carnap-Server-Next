import { THEORY_PANEL_STYLES } from "../application/content/theory-panel";
import exerciseStyles from "../exercise-kit/exercise.css" with {
  type: "text",
};
import { EXERCISE_GROUP_STYLES } from "../exercise-kit/group";
import { styleSheet } from "../exercise-kit/style-sheet";
import attemptTimerStyles from "./attempt-timer.css" with { type: "text" };
import chromeStyles from "./chrome.css" with { type: "text" };
import contentStyles from "./content.css" with { type: "text" };
import dialogStyles from "./dialog.css" with { type: "text" };
import { MATH_FONT_FACE } from "./math-font";
import { UI_FONT_FACES } from "./ui-fonts";
import utilityStyles from "./utilities.css" with { type: "text" };

/**
 * Styles come in two layers. CONTENT_STYLES carries everything that styles
 * authored content and exercise forms; it is shared between the app shell and
 * the standalone content documents served into iframes, so the two render
 * identically. CHROME_STYLES is app-shell only (navigation, sheets, tables of
 * records, dialogs).
 *
 * The split is what the two layers are *for*, and it is also what makes them
 * worth caching separately: a lesson page is two documents, and the shared
 * layer is then one download that serves both. See `./style-assets`, which
 * turns each into a hashed URL — nothing here is embedded in a page.
 *
 * The rules themselves are in `./content.css`, the kit's `exercise.css`,
 * `./utilities.css` and `./chrome.css`, read as text (see `src/text-modules.d.ts`). What is left
 * here is the assembly, which is all this module was ever doing that CSS
 * cannot do for itself: two generated `@font-face` blocks whose URLs carry
 * package versions, and two shared blocks other modules also serve into shadow
 * roots.
 */
export const CONTENT_STYLES = styleSheet(
  // Generated, not authored: both carry hashed URLs a stylesheet cannot spell.
  UI_FONT_FACES,
  MATH_FONT_FACE,
  contentStyles,
  // Order is load-bearing here and only here: the kit's `exercise.css`
  // restyles `.exercise-prompt`, and `utilities.css` `.visually-hidden`, both
  // of which this block declares.
  EXERCISE_GROUP_STYLES,
  exerciseStyles,
  utilityStyles,
  // Both documents an attempt's timer sits in; see the file.
  attemptTimerStyles,
  // Last because it may be: everything in it is under `.aufbau-theory`.
  THEORY_PANEL_STYLES,
);

/**
 * The dialog frame first, which the page's modals share with the exercises'
 * help panel; the chrome's own modal rules build on it.
 */
export const CHROME_STYLES = styleSheet(dialogStyles, chromeStyles);
