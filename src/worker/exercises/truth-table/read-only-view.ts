import {
  type ExerciseElementMeta,
  escapeHtml,
  exerciseRootAttributes,
} from "../../application/content/render-support";
import type { ContentNode } from "../../domain/content";
import { previewExerciseActionsHtml } from "../../exercise-kit/actions";
import {
  EXERCISE_GROUP_SHADOW_STYLES,
  type ExerciseGroupDescription,
  type ExerciseHeading,
  exerciseGroupDescription,
  exerciseGroupLabel,
  exerciseLegendHtml,
  promptSlot,
} from "../../exercise-kit/group";
import { reviewHydrationScript } from "../../exercise-kit/hydration";
import { styleSheet } from "../../exercise-kit/style-sheet";
import type { ExerciseRenderContext } from "../../exercise-kit/type";
import type { Translator } from "../../i18n/translator";
import {
  boolToCell,
  cellFillable,
  correctCells,
  givenCellValue,
  gradeTruthTable,
  isTruthTablePublicData,
  type ResolvedTable,
  referenceFillable,
  resolveTable,
  validityPremiseCount,
} from "./grading";
import shadowStyles from "./shadow.css" with { type: "text" };
import { buildTruthTableStrings, type TruthTableStrings } from "./strings";
import type {
  TruthTableAnswerData,
  TruthTableCellValue,
  TruthTableGivenRow,
  TruthTableOptions,
  TruthTablePublicData,
} from "./types";
import {
  TRUTH_TABLE_KIND,
  truthTableInstructions,
  truthTableName,
} from "./types";

const TRUTH_TABLE_SHADOW_STYLES = styleSheet(
  EXERCISE_GROUP_SHADOW_STYLES,
  shadowStyles,
);

interface TruthTableElementMeta extends ExerciseElementMeta {
  readonly i18n: Translator;
  /** The author's title, or null for the hidden generic group name. */
  readonly heading: ExerciseHeading;
  readonly title: string | null;
}

/** How cell values render: the dash toggle plus the true/false glyphs. */
interface CellMarks {
  readonly nodash: boolean;
  readonly trueMark: string;
  readonly falseMark: string;
}

/** The rendering marks for a table's options (defaulting legacy-absent fields). */
function marksOf(options: TruthTableOptions): CellMarks {
  return {
    falseMark: options.falseMark ?? "F",
    nodash: options.nodash,
    trueMark: options.trueMark ?? "T",
  };
}

function cellGlyph(value: TruthTableCellValue, marks: CellMarks): string {
  if (value === "T") {
    return escapeHtml(marks.trueMark);
  }

  if (value === "F") {
    return escapeHtml(marks.falseMark);
  }

  return marks.nodash ? "" : "–";
}

/** The glyph heading a validity table's mark column (cf. Carnap turnstile flags). */
function turnstileGlyphFor(options: TruthTableOptions): string {
  switch (options.turnstileGlyph) {
    case "double":
      return "⊨";
    case "negated-double":
      return "⊭";
    default:
      return "⊢";
  }
}

/**
 * The body cell under a bracket, or other text no cell stands under
 * ({@link MarkSegment}): empty, and hidden from assistive
 * technology like the heading above it. Hidden in every row, not just the
 * header, because a reader counts a table by its cells: with the headings gone
 * and these left in, the header row came out two cells short of every row
 * beneath it, the table's size was reported as neither, and walking a row
 * stopped on a blank cell at each bracket.
 */
function markBodyCell(sep: string): string {
  return `<td class="tt-mark${sep}" aria-hidden="true"></td>`;
}

/** The written-out header cells for one formula (no turnstile handling). */
function formulaHead(formula: ResolvedTable["formulas"][number]): string {
  return formula.segments
    .map((segment, index) => {
      const sep = index === 0 ? " tt-sep" : "";

      if (segment.kind === "mark") {
        return `<th class="tt-mark${sep}" aria-hidden="true">${escapeHtml(segment.text)}</th>`;
      }

      const main = segment.isMain ? " tt-main" : "";
      return `<th scope="col" class="${sep === "" && main === "" ? "" : `${sep}${main}`.trim()}">${escapeHtml(segment.text)}</th>`;
    })
    .join("");
}

/**
 * The counterexample selector's header cell. Its name is for a reader who meets
 * the column with no grid to look at; sighted readers have the radios and the
 * hint in the status line, and a visible heading over a column of radios would
 * only widen the table.
 */
function ceSelectHead(strings: TruthTableStrings): string {
  return `<th scope="col" class="tt-ce-select"><span class="visually-hidden">${escapeHtml(strings["Counterexample row"])}</span></th>`;
}

/**
 * One row's counterexample radio. Disabled like the cell buttons, for the same
 * reason: before the element upgrades nothing here works, and a control that
 * takes focus and does nothing is worse than one that says it is not ready.
 * `aria-label` carries the whole claim ("use row 3…") because the column heading
 * is not part of a radio's accessible name.
 */
function ceSelectCell(rowIndex: number, strings: TruthTableStrings): string {
  const label = strings["Use row {row} as the counterexample"].replace(
    "{row}",
    String(rowIndex + 1),
  );

  return `<td class="tt-ce-select"><input class="tt-ce-radio" type="radio" name="tt-ce-row" value="${rowIndex}" disabled aria-label="${escapeHtml(label)}"></td>`;
}

/**
 * The header row: the counterexample selector (when the table offers one),
 * reference atom columns, then each formula written out. For a validity table
 * the turnstile column is inserted between the last premise and the first
 * conclusion (at formula index `premiseCount`).
 */
function headerRow(
  table: ResolvedTable,
  premiseCount: number | null,
  turnstileGlyph: string,
  ceSelect = "",
): string {
  const atomHeads = table.atoms
    .map((atom) => `<th scope="col">${escapeHtml(atom)}</th>`)
    .join("");
  const formulaHeads = table.formulas
    .map((formula, formulaIndex) => {
      const turnstile =
        premiseCount !== null && formulaIndex === premiseCount
          ? `<th scope="col" class="tt-sep tt-turnstile">${turnstileGlyph}</th>`
          : "";
      return turnstile + formulaHead(formula);
    })
    .join("");

  return `<tr>${ceSelect}${atomHeads}${formulaHeads}</tr>`;
}

/**
 * One grid cell. Fillable cells are inert `<button>`s the element enables and
 * cycles; given cells are `<span>`s showing the scaffolded value. Both carry the
 * same `data-tt-*` coordinates and a `data-tt-value` so the element can read the
 * whole grid — given cells included — back into a full-width answer.
 */
function bodyCell(
  coords: string,
  fillable: boolean,
  value: TruthTableCellValue,
  marks: CellMarks,
  extraClass: string,
  name: CellName | null = null,
): string {
  if (fillable) {
    // `data-tt-name` carries the column's name so the client can rebuild the
    // accessible name after every click without re-deriving the grid's geometry.
    const named =
      name === null
        ? ""
        : ` aria-label="${escapeHtml(cellAccessibleName(name, value))}" data-tt-name="${escapeHtml(name.column)}"`;

    // `tabindex="-1"` on every fillable cell: the grid is one tab stop, and the
    // client promotes whichever cell holds focus (see the roving focus in
    // `carnap-truth-table-v1.ts`). A 4-variable table is 32 cells, and tabbing
    // through all of them to reach the next exercise is its own barrier. Safe
    // before hydration because these buttons ship `disabled`, so nothing is
    // focusable either way until the element upgrades.
    return `<td class="${`tt-input${extraClass}`.trim()}"><button class="tt-cell" type="button" disabled tabindex="-1" ${coords} data-tt-value="${value}"${named}>${cellGlyph(value, marks)}</button></td>`;
  }

  return `<td class="${`tt-given-cell${extraClass}`.trim()}"><span class="tt-given" ${coords} data-tt-value="${value}">${cellGlyph(value, marks)}</span></td>`;
}

/**
 * What one cell is called: its column, its 1-based row, and its value in words.
 * Sighted readers get all three from the grid's geometry and the glyph; a screen
 * reader gets only the button's name, so the name has to carry them.
 */
interface CellName {
  readonly column: string;
  /** 0-based; null on a `partial` table, whose one row has no fixed identity. */
  readonly rowIndex: number | null;
  readonly strings: TruthTableStrings;
}

function cellAccessibleName(
  name: CellName,
  value: TruthTableCellValue,
): string {
  const word =
    value === "T"
      ? name.strings.true
      : value === "F"
        ? name.strings.false
        : name.strings.blank;

  if (name.rowIndex === null) {
    return name.strings["{column}: {value}"]
      .replace("{column}", name.column)
      .replace("{value}", word);
  }

  return name.strings["{column}, row {row}: {value}"]
    .replace("{column}", name.column)
    .replace("{row}", String(name.rowIndex + 1))
    .replace("{value}", word);
}

/** The fillable turnstile-column cell for one row of a validity table. */
function turnstileBodyCell(
  rowIndex: number,
  marks: CellMarks,
  strings: TruthTableStrings,
): string {
  return bodyCell(
    `data-tt-role="validity" data-tt-row="${rowIndex}"`,
    true,
    "",
    marks,
    " tt-sep tt-turnstile",
    { column: strings.Turnstile, rowIndex, strings },
  );
}

/** One body row of the interactive/inert grid for a single valuation. */
function bodyRow(
  table: ResolvedTable,
  options: TruthTableOptions,
  keyCells: readonly (readonly (readonly boolean[])[])[],
  givens: readonly TruthTableGivenRow[] | null,
  marks: CellMarks,
  rowIndex: number,
  premiseCount: number | null,
  strings: TruthTableStrings,
  ceSelect: boolean,
): string {
  const refFillable = referenceFillable(options);
  const valuation = table.valuations[rowIndex] ?? [];
  const referenceCells = table.atoms
    .map((atom, atomIndex) => {
      const value = refFillable
        ? ""
        : boolToCell(valuation[atomIndex] ?? false);
      return bodyCell(
        `data-tt-role="reference" data-tt-row="${rowIndex}" data-tt-atom="${atomIndex}"`,
        refFillable,
        value,
        marks,
        "",
        { column: atom, rowIndex, strings },
      );
    })
    .join("");

  const formulaCells = table.formulas
    .map((formula, formulaIndex) => {
      let cellIndex = -1;

      const turnstile =
        premiseCount !== null && formulaIndex === premiseCount
          ? turnstileBodyCell(rowIndex, marks, strings)
          : "";

      return (
        turnstile +
        formula.segments
          .map((segment, segmentIndex) => {
            const sep = segmentIndex === 0 ? " tt-sep" : "";

            if (segment.kind === "mark") {
              return markBodyCell(sep);
            }

            cellIndex += 1;
            const main = segment.isMain ? " tt-main" : "";
            const extra = `${sep}${main}`;
            // A seeded (given) cell is prefilled; locked when `strictGivens`,
            // else editable. A plain cell follows the fill scope, prefilled with
            // the key when it is not fillable.
            const seeded = givenCellValue(
              givens,
              valuation,
              formulaIndex,
              cellIndex,
            );
            const fillable =
              seeded !== ""
                ? !options.strictGivens
                : cellFillable(segment, options);
            const value =
              seeded !== ""
                ? seeded
                : fillable
                  ? ""
                  : boolToCell(
                      keyCells[formulaIndex]?.[rowIndex]?.[cellIndex] ??
                        false,
                    );

            return bodyCell(
              `data-tt-role="cell" data-tt-formula="${formulaIndex}" data-tt-row="${rowIndex}" data-tt-cell="${cellIndex}"`,
              fillable,
              value,
              marks,
              extra,
              { column: segment.text, rowIndex, strings },
            );
          })
          .join("")
      );
    })
    .join("");

  const select = ceSelect ? ceSelectCell(rowIndex, strings) : "";

  return `<tr>${select}${referenceCells}${formulaCells}</tr>`;
}

/**
 * What a partial table's row starts with. A lone visible given pre-fills the
 * cells it pins: with several givens they are alternatives (ambiguous to
 * show), and `hiddenGivens` keeps them off the grid entirely. The constraint
 * formulas before a colon are the exception: every given pins them alike, and
 * they show, locked, whatever else is hidden — they are what the row assumes.
 */
interface PartialDisplay {
  /** The given pre-filled into the row, if any. */
  readonly shown: TruthTableGivenRow | null;
  /** Whether {@link shown}'s pins are locked (`strictGivens`). */
  readonly locked: boolean;
  /** How many leading formulas are constraints. */
  readonly constraintCount: number;
  /** The given whose constraint pins are shown (all agree), if any. */
  readonly constraints: TruthTableGivenRow | null;
}

function partialDisplay(publicData: TruthTablePublicData): PartialDisplay {
  const givens = Array.isArray(publicData.givens) ? publicData.givens : [];
  const lone =
    !publicData.options.hiddenGivens && givens.length === 1
      ? (givens[0] ?? null)
      : null;

  return {
    constraintCount: publicData.constraintCount ?? 0,
    constraints: givens[0] ?? null,
    locked: publicData.options.strictGivens === true,
    shown: lone,
  };
}

/**
 * The single body row of a `partial` table: the student picks the valuation and
 * fills every cell (the `fill` scope does not apply — with no fixed key there is
 * nothing to pre-fill the omitted cells with), starting from what
 * {@link partialDisplay} gives.
 */
function partialBodyRow(
  table: ResolvedTable,
  marks: CellMarks,
  display: PartialDisplay,
  strings: TruthTableStrings,
): string {
  const referenceCells = table.atoms
    .map((atom, atomIndex) => {
      const pinned = display.shown?.reference[atomIndex] ?? "";
      const locked = display.locked && pinned !== "";
      return bodyCell(
        `data-tt-role="reference" data-tt-row="0" data-tt-atom="${atomIndex}"`,
        !locked,
        pinned,
        marks,
        "",
        { column: atom, rowIndex: null, strings },
      );
    })
    .join("");

  const formulaCells = table.formulas
    .map((formula, formulaIndex) => {
      const constraint = formulaIndex < display.constraintCount;
      const given = constraint ? display.constraints : display.shown;
      let cellIndex = -1;

      return formula.segments
        .map((segment, segmentIndex) => {
          const sep = segmentIndex === 0 ? " tt-sep" : "";

          if (segment.kind === "mark") {
            return markBodyCell(sep);
          }

          cellIndex += 1;
          const main = segment.isMain ? " tt-main" : "";
          // A partial given may pin any cell of the formula, not just its main.
          const pinned = given?.cells[formulaIndex]?.[cellIndex] ?? "";
          const locked = pinned !== "" && (constraint || display.locked);

          return bodyCell(
            `data-tt-role="cell" data-tt-formula="${formulaIndex}" data-tt-row="0" data-tt-cell="${cellIndex}"`,
            !locked,
            pinned,
            marks,
            `${sep}${main}`,
            { column: segment.text, rowIndex: null, strings },
          );
        })
        .join("");
    })
    .join("");

  return `<tr>${referenceCells}${formulaCells}</tr>`;
}

/** The review body row of a `partial` submission: the one row, cells marked. */
function partialReviewRow(
  table: ResolvedTable,
  options: TruthTableOptions,
  grade: NonNullable<ReturnType<typeof gradeTruthTable>>,
  answer: TruthTableAnswerData,
  strings: TruthTableStrings,
  reveal: boolean,
): string {
  const marks = marksOf(options);
  const referenceCells = table.atoms
    .map((_atom, atomIndex) => {
      // The valuation is the student's free choice — shown, but not graded.
      const submitted = answer.reference[0]?.[atomIndex] ?? "";
      return `<td>${reviewMark(null, submitted, marks, strings, reveal)}</td>`;
    })
    .join("");

  const formulaCells = table.formulas
    .map((formula, formulaIndex) => {
      let cellIndex = -1;

      return formula.segments
        .map((segment, segmentIndex) => {
          const sep = segmentIndex === 0 ? " tt-sep" : "";

          if (segment.kind === "mark") {
            return markBodyCell(sep);
          }

          cellIndex += 1;
          const c = cellIndex;
          const main = segment.isMain ? " tt-main" : "";
          const cls = `${sep}${main}`.trim();
          const verdict = grade.cells[formulaIndex]?.[0]?.[c] ?? null;
          const submitted = answer.cells[formulaIndex]?.[0]?.[c] ?? "";
          return `<td class="${cls}">${reviewMark(verdict, submitted, marks, strings, reveal)}</td>`;
        })
        .join("");
    })
    .join("");

  return `<tr>${referenceCells}${formulaCells}</tr>`;
}

/** The review note under a partial table, explaining the verdict. */
function partialReviewNote(
  grade: NonNullable<ReturnType<typeof gradeTruthTable>>,
  strings: TruthTableStrings,
): string {
  const partial = grade.partial;

  if (partial === null) {
    return "";
  }

  if (grade.allCorrect) {
    return `<p class="tt-ce-note" data-state="correct">${escapeHtml(strings["That row is correct."])}</p>`;
  }

  const text =
    partial.hasGivens &&
    partial.filledCorrectly &&
    !partial.consistentWithGiven
      ? strings[
          "This row is filled in correctly, but it doesn't satisfy the given conditions."
        ]
      : strings["This row isn't filled in correctly yet."];

  return `<p class="tt-ce-note">${escapeHtml(text)}</p>`;
}

function slottedPrompt(promptHtml: string): string {
  if (promptHtml.trim().length === 0) {
    return "";
  }

  return `<div class="exercise-prompt" slot="prompt">${promptHtml}</div>`;
}

/**
 * The grid and its chrome as one named group. A `<fieldset>` rather than the
 * plain `<div>` this used to be: the cells are form controls, and without a group
 * around them a reader arriving at a page of tables has nothing to say which
 * table they are in. `legend` is empty only on the review path, where the
 * enclosing submission card already names the exercise.
 */
function gridMarkup(
  inner: string,
  legend: string,
  extra = "",
  /**
   * How to drive the grid from the keyboard, for the answering path only (the
   * review path has nothing to fill). Hidden from sight rather than printed: the
   * cells are one tab stop with arrow-key movement, which is what a grid is
   * *expected* to do, so the note is there for a reader who cannot see the
   * geometry and would otherwise have no way to learn the arrows work.
   */
  keyboardHint = "",
  /**
   * What describes the group (`exerciseGroupDescription`), on the answering
   * path; the review's card already says what the exercise asked.
   */
  description: ExerciseGroupDescription | null = null,
): string {
  const described = keyboardHint === "" ? "" : ' aria-describedby="tt-keys"';
  const hint =
    keyboardHint === ""
      ? ""
      : `<p class="visually-hidden" id="tt-keys">${escapeHtml(keyboardHint)}</p>`;

  return `<fieldset class="exercise-group tt-wrap"${description?.describedBy ?? ""}>
            ${legend}
            ${description?.html ?? ""}
            ${hint}
            <div class="tt-scroll">
              <table class="tt"${described}>${inner}</table>
            </div>
            ${extra}
            <slot name="exercise-actions"></slot>
          </fieldset>`;
}

/**
 * The truth-table custom element with its Declarative Shadow Root. The SSR
 * markup is inert (cell buttons disabled) and renders correctly with no JS. On
 * the interactive path the element upgrades in place — enabling the cells,
 * wiring cycling + local Check, and restoring the prior answer. The preview
 * paths reuse this exact markup and upgrade it too — cells cycle and Check
 * works, with no form to submit into.
 */
export function renderTruthTableElement(
  publicData: TruthTablePublicData,
  meta: TruthTableElementMeta,
  actions = "",
): string {
  const table = resolveTable(publicData);

  if (table === null) {
    return `<carnap-truth-table data-exercise-id="${escapeHtml(meta.exerciseId)}"></carnap-truth-table>`;
  }

  const keyCells = correctCells(table);
  const premiseCount = validityPremiseCount(publicData);
  const marks = marksOf(publicData.options);
  // The same map the element reads out of its hydration payload, so the name a
  // cell is born with and the name the client re-computes on the first click are
  // worded by one catalog entry.
  const strings = buildTruthTableStrings(meta.i18n);
  const givens =
    Array.isArray(publicData.givens) && publicData.givens.length > 0
      ? publicData.givens
      : null;
  // The counterexample selector rides along with the button that reveals it. A
  // partial table is already a single-row task, so it offers neither.
  const ceSelect =
    publicData.variant !== "partial" && publicData.options.showCounterexample;
  // A partial table is one free row; every other variant fills all 2ⁿ rows.
  const rows =
    publicData.variant === "partial"
      ? partialBodyRow(table, marks, partialDisplay(publicData), strings)
      : table.valuations
          .map((_row, rowIndex) =>
            bodyRow(
              table,
              publicData.options,
              keyCells,
              givens,
              marks,
              rowIndex,
              premiseCount,
              strings,
              ceSelect,
            ),
          )
          .join("");
  const grid = gridMarkup(
    `<thead>${headerRow(
      table,
      premiseCount,
      turnstileGlyphFor(publicData.options),
      ceSelect ? ceSelectHead(strings) : "",
    )}</thead><tbody>${rows}</tbody>`,
    exerciseLegendHtml(exerciseGroupLabel(truthTableName(meta.i18n), meta)),
    "",
    strings["Arrow keys move between cells. Space or Enter changes one."],
    exerciseGroupDescription(
      promptSlot(publicData.promptHtml),
      truthTableInstructions(meta.i18n)[
        publicData.variant === "partial" || !ceSelect
          ? publicData.variant
          : (`${publicData.variant}-counterexample` as const)
      ],
    ),
  );

  return `<carnap-truth-table${exerciseRootAttributes(meta)}>
        <template shadowrootmode="open">
          <style>${TRUTH_TABLE_SHADOW_STYLES}</style>
          ${grid}
        </template>
        ${slottedPrompt(publicData.promptHtml)}
        ${actions}
      </carnap-truth-table>`;
}

interface TruthTableReview {
  readonly answer: TruthTableAnswerData;
  readonly exerciseId: string;
}

/**
 * A submitted cell in ordinary ink, making no claim about itself. Two readers
 * get this: a review that withholds its verdicts (`feedback="none"`, until
 * grades are out), and the rows outside a counterexample submission's one
 * designated row — the student's own working, which only that row was graded
 * against. Not the muted `.tt-given` treatment, which says "this was handed to
 * you"; these cells are the reader's own work.
 */
function plainMark(submitted: TruthTableCellValue, marks: CellMarks): string {
  return `<span data-tt-value="${submitted}">${cellGlyph(submitted, marks)}</span>`;
}

function reviewMark(
  verdict: boolean | null,
  submitted: TruthTableCellValue,
  marks: CellMarks,
  strings: TruthTableStrings,
  reveal: boolean,
): string {
  if (verdict === null) {
    return `<span class="tt-given" data-tt-value="${submitted}">${cellGlyph(submitted, marks)}</span>`;
  }

  if (!reveal) {
    return plainMark(submitted, marks);
  }

  const cls = verdict ? "tt-correct" : "tt-incorrect";
  // Translated text, so it is escaped like every other catalog string here.
  // Sighted readers get the verdict from the cell's colour; the visually-hidden
  // `.visually-hidden` span is the *only* place assistive tech can read it, so
  // markup a quote in some locale broke would drop the verdict silently.
  const state = escapeHtml(verdict ? strings.Correct : strings.Incorrect);
  return `<span class="${cls}" data-tt-value="${submitted}">${cellGlyph(submitted, marks)}<span class="visually-hidden">${state}</span></span>`;
}

/**
 * One review body row: the student's cells marked correct/incorrect. When the
 * submission was a counterexample, only its one designated row carries verdicts;
 * the others are echoed back as the student left them — the table they filled in
 * on the way to the row they are claiming — rather than blanked or filled with
 * the key, neither of which is anything they wrote.
 */
function reviewRow(
  table: ResolvedTable,
  publicData: TruthTablePublicData,
  grade: NonNullable<ReturnType<typeof gradeTruthTable>>,
  answer: TruthTableAnswerData,
  keyCells: readonly (readonly (readonly boolean[])[])[],
  rowIndex: number,
  ceRow: number | null,
  premiseCount: number | null,
  strings: TruthTableStrings,
  reveal: boolean,
): string {
  const marks = marksOf(publicData.options);
  // An ungraded row of a counterexample submission: shown, but not judged.
  const echoed = ceRow !== null && rowIndex !== ceRow;
  const turnstileCell = (): string => {
    const submitted = answer.validity?.[rowIndex] ?? "";

    if (echoed) {
      return `<td class="tt-sep tt-turnstile">${plainMark(submitted, marks)}</td>`;
    }

    const verdict = grade.validity?.[rowIndex] ?? null;
    return `<td class="tt-sep tt-turnstile">${reviewMark(verdict, submitted, marks, strings, reveal)}</td>`;
  };
  const referenceCells = table.atoms
    .map((_atom, atomIndex) => {
      if (echoed) {
        // The atom columns are the table's coordinates, so an `autoAtoms` grid
        // shows them whatever the answer carries; where the student fills them
        // in themselves, this is their row as they left it.
        const submitted = referenceFillable(publicData.options)
          ? (answer.reference[rowIndex]?.[atomIndex] ?? "")
          : boolToCell(table.valuations[rowIndex]?.[atomIndex] ?? false);
        return `<td>${plainMark(submitted, marks)}</td>`;
      }

      const verdict = grade.reference[rowIndex]?.[atomIndex] ?? null;
      const submitted =
        verdict === null
          ? boolToCell(table.valuations[rowIndex]?.[atomIndex] ?? false)
          : (answer.reference[rowIndex]?.[atomIndex] ?? "");
      return `<td>${reviewMark(verdict, submitted, marks, strings, reveal)}</td>`;
    })
    .join("");

  const formulaCells = table.formulas
    .map((formula, formulaIndex) => {
      let cellIndex = -1;

      const turnstile =
        premiseCount !== null && formulaIndex === premiseCount
          ? turnstileCell()
          : "";

      return (
        turnstile +
        formula.segments
          .map((segment, segmentIndex) => {
            const sep = segmentIndex === 0 ? " tt-sep" : "";

            if (segment.kind === "mark") {
              return markBodyCell(sep);
            }

            cellIndex += 1;
            const c = cellIndex;
            const main = segment.isMain ? " tt-main" : "";
            const cls = `${sep}${main}`.trim();

            if (echoed) {
              return `<td class="${cls}">${plainMark(
                answer.cells[formulaIndex]?.[rowIndex]?.[c] ?? "",
                marks,
              )}</td>`;
            }

            const verdict =
              grade.cells[formulaIndex]?.[rowIndex]?.[c] ?? null;
            const submitted =
              verdict === null
                ? boolToCell(keyCells[formulaIndex]?.[rowIndex]?.[c] ?? false)
                : (answer.cells[formulaIndex]?.[rowIndex]?.[c] ?? "");
            return `<td class="${cls}">${reviewMark(verdict, submitted, marks, strings, reveal)}</td>`;
          })
          .join("")
      );
    })
    .join("");

  const rowClass =
    ceRow !== null && rowIndex === ceRow ? ' class="tt-ce-row"' : "";
  return `<tr${rowClass}>${referenceCells}${formulaCells}</tr>`;
}

/**
 * The truth-table element in `review` mode: the student's submitted grid, each
 * graded cell marked correct (green) or incorrect (red), given cells muted.
 * Truth tables carry no secret key, so the same marks show to students and
 * instructors. The Declarative Shadow Root attaches at parse time, so it renders
 * inline on the review and results pages with no iframe and no bundle.
 *
 * The element still upgrades if some other exercise on the page pulls a bundle
 * in, so the review carries a hydration payload saying so: `mode` is the one
 * question every widget asks to tell answering from reviewing, and `data-review`
 * is a marker for styling and tests rather than the signal.
 */
export function renderTruthTableReview(
  publicData: TruthTablePublicData,
  review: TruthTableReview,
  i18n: Translator,
  reveal = true,
): string {
  const strings = buildTruthTableStrings(i18n);
  const hydration = reviewHydrationScript(strings);
  const table = resolveTable(publicData);
  const grade = gradeTruthTable(publicData, review.answer);

  if (table === null || grade === null) {
    return `<carnap-truth-table data-exercise-id="${escapeHtml(review.exerciseId)}" data-review>${hydration}</carnap-truth-table>`;
  }

  const keyCells = correctCells(table);
  const ceRow = grade.counterexample?.row ?? null;
  const premiseCount = validityPremiseCount(publicData);
  const isPartial = publicData.variant === "partial";
  const rows = isPartial
    ? partialReviewRow(
        table,
        publicData.options,
        grade,
        review.answer,
        strings,
        reveal,
      )
    : table.valuations
        .map((_row, rowIndex) =>
          reviewRow(
            table,
            publicData,
            grade,
            review.answer,
            keyCells,
            rowIndex,
            ceRow,
            premiseCount,
            strings,
            reveal,
          ),
        )
        .join("");
  // Every note this renders is a verdict — "That row is correct", "Not a valid
  // counterexample" — so a withheld review has none to show.
  const note = !reveal
    ? ""
    : isPartial
      ? partialReviewNote(grade, strings)
      : grade.counterexample === null
        ? ""
        : `<p class="tt-ce-note"${grade.allCorrect ? ' data-state="correct"' : ""}>${escapeHtml(
            grade.allCorrect
              ? strings["Valid counterexample."]
              : strings["Not a valid counterexample."],
          )}</p>`;
  const grid = gridMarkup(
    `<thead>${headerRow(table, premiseCount, turnstileGlyphFor(publicData.options))}</thead><tbody>${rows}</tbody>`,
    "",
    note,
  );

  return `<carnap-truth-table data-exercise-id="${escapeHtml(review.exerciseId)}" data-review>
        <template shadowrootmode="open">
          <style>${TRUTH_TABLE_SHADOW_STYLES}</style>
          ${grid}
        </template>
        ${hydration}
      </carnap-truth-table>`;
}

export function renderTruthTable(
  node: Extract<ContentNode, { readonly kind: "exercise" }>,
  context: ExerciseRenderContext,
): string {
  if (
    node.exerciseKind !== TRUTH_TABLE_KIND ||
    !isTruthTablePublicData(node.publicData)
  ) {
    return `<div data-component="${escapeHtml(node.render.component)}" data-exercise-id="${escapeHtml(node.exerciseId)}"></div>`;
  }

  return renderTruthTableElement(
    node.publicData,
    {
      component: node.render.component,
      componentVersion: node.render.componentVersion,
      contentRevisionId: context.contentRevisionId,
      exerciseId: node.exerciseId,
      exerciseKind: node.exerciseKind,
      i18n: context.i18n,
      heading: context.heading,
      title: context.title ?? null,
    },
    // A preview has no attempt to submit to, but it gets the same closing row a
    // student's copy has, with the button disabled: the shape the author is
    // writing towards, and the row this widget's own controls land in.
    context.actions ?? previewExerciseActionsHtml(context.i18n, true),
  );
}
