import type { FC } from "hono/jsx";

import type { Translator } from "../i18n/translator";
import { useI18n } from "./layout";
import { sortNumber } from "./table-sort";

/**
 * The row of small charts at the head of a gradebook: for each column, how
 * the class's scores fall, from low on the left to high on the right, with
 * the students who submitted nothing as a bar of their own before them.
 *
 * A row rather than part of the headings, so that pressing a heading to sort
 * and pressing a bar are plainly different things. It is a second row of the
 * table's head, which the sort leaves where it is.
 *
 * The charts ship as pictures with a description on every bar. The browser
 * makes each bar a button that shows only its students
 * (`SCORE_SHAPES_SCRIPT` in `./layout-scripts`): a bar carries the scores it
 * spans, and the script holds them against the `data-sort-value` of the
 * cells below, so the bars and the rows they choose cannot disagree.
 */

const BARS = 10;

/** In CSS pixels: the charts are drawn at their own size, never scaled. */
const HEIGHT = 34;
const BAR_WIDTH = 5;
const BAR_STEP = 6;
/** Where the scored bars begin, clear of the bar for nothing submitted. */
const SCORED_LEFT = 10;
const WIDTH = SCORED_LEFT + BARS * BAR_STEP - 1;
/**
 * The pointer at the bar the keyboard is on, drawn over the chart, in the
 * row's own padding: a bar as tall as its chart would hide anything behind it.
 */
const POINTER_TOP = -7;
const POINTER_HEIGHT = 5;
const POINTER_WIDTH = 8;

export interface ScoreShapeColumn {
  /** Each student's score as a fraction, null where nothing is submitted. */
  readonly fractions: readonly (number | null)[];
  /** The column's own heading. */
  readonly label: string;
  /** Whether these are course totals rather than one assignment's scores. */
  readonly total?: boolean;
}

/** The students from one fraction up to another, or those with no score. */
interface ScoreBar {
  readonly below: number | null;
  readonly count: number;
  /** Null for the bar of students with no score. */
  readonly from: number | null;
}

/** The bars of a column that hold anyone, nothing submitted first. */
function barsOf(fractions: readonly (number | null)[]): ScoreBar[] {
  const scored = Array.from({ length: BARS }, (_, index) => {
    const from = index / BARS;
    // The last has no upper edge: extra credit counts with the highest.
    const below = index === BARS - 1 ? null : (index + 1) / BARS;

    return {
      below,
      count: fractions.filter(
        (fraction) =>
          fraction !== null &&
          fraction >= from &&
          (below === null || fraction < below),
      ).length,
      from,
    };
  });

  return [
    {
      below: null,
      count: fractions.filter((fraction) => fraction === null).length,
      from: null,
    },
    ...scored,
  ].filter((bar) => bar.count > 0);
}

/** A bar in words: how many students, and what they scored on what. */
function describeBar(
  i18n: Translator,
  column: ScoreShapeColumn,
  bar: ScoreBar,
): string {
  const { count } = bar;
  const title = column.label;

  if (bar.from === null) {
    return i18n.t(
      "{count, plural, one {# student has submitted nothing for {title}} other {# students have submitted nothing for {title}}}",
      { count, title },
    );
  }

  const from = Math.round(bar.from * 100);

  if (bar.below === null) {
    return column.total === true
      ? i18n.t(
          "{count, plural, one {# student has {from}% or more of the course total} other {# students have {from}% or more of the course total}}",
          { count, from },
        )
      : i18n.t(
          "{count, plural, one {# student scored {from}% or more on {title}} other {# students scored {from}% or more on {title}}}",
          { count, from, title },
        );
  }

  const to = Math.round(bar.below * 100) - 1;

  return column.total === true
    ? i18n.t(
        "{count, plural, one {# student has {from}–{to}% of the course total} other {# students have {from}–{to}% of the course total}}",
        { count, from, to },
      )
    : i18n.t(
        "{count, plural, one {# student scored {from}–{to}% on {title}} other {# students scored {from}–{to}% on {title}}}",
        { count, from, title, to },
      );
}

const ScoreShape: FC<{ readonly column: ScoreShapeColumn }> = ({
  column,
}) => {
  const i18n = useI18n();
  const bars = barsOf(column.fractions);
  const tallest = Math.max(...bars.map((bar) => bar.count));

  return (
    // biome-ignore lint/a11y/useSemanticElements: a chart's bars, not a form's fields; no fieldset can sit inside an svg.
    <svg
      aria-label={column.label}
      class="score-shape"
      data-score-shape=""
      height={HEIGHT + 1}
      role="group"
      width={WIDTH}
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect
        class="score-shape-axis"
        height={1}
        width={WIDTH}
        x={0}
        y={HEIGHT}
      />
      {bars.map((bar) => {
        const words = describeBar(i18n, column, bar);
        const x =
          bar.from === null
            ? 0
            : SCORED_LEFT + Math.round(bar.from * BARS) * BAR_STEP;
        const left = x + (BAR_WIDTH - POINTER_WIDTH) / 2;
        // A lone student among hundreds is still a mark on the page.
        const height = Math.max(
          2,
          Math.round((bar.count / tallest) * HEIGHT),
        );

        return (
          // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: a <g> is not interactive, and without a role its label is dropped.
          <g
            aria-label={words}
            class={
              bar.from === null ? "score-bar score-bar-absent" : "score-bar"
            }
            data-below={sortNumber(bar.below)}
            data-from={sortNumber(bar.from)}
            data-score-bar=""
            role="img"
          >
            <title>{words}</title>
            <rect
              class="score-bar-area"
              height={HEIGHT - POINTER_TOP}
              width={BAR_STEP}
              x={x - (BAR_STEP - BAR_WIDTH) / 2}
              y={POINTER_TOP}
            />
            <rect
              class="score-bar-mark"
              height={height}
              width={BAR_WIDTH}
              x={x}
              y={HEIGHT - height}
            />
            <path
              class="score-bar-focus"
              d={`M${left} ${POINTER_TOP}h${POINTER_WIDTH}l${-POINTER_WIDTH / 2} ${POINTER_HEIGHT}z`}
            />
          </g>
        );
      })}
    </svg>
  );
};

export const ScoreShapesRow: FC<{
  readonly columns: readonly ScoreShapeColumn[];
  readonly students: number;
}> = ({ columns, students }) => {
  const i18n = useI18n();

  return (
    <tr class="score-shapes" data-score-shapes="">
      <th scope="row">
        {i18n.t("Class")}
        <span class="small" data-score-shapes-count="">
          {i18n.t("{count, plural, one {# student} other {# students}}", {
            count: students,
          })}
        </span>
        <button
          class="text-action"
          data-score-shapes-clear=""
          hidden
          type="button"
        >
          {i18n.t("Show everyone")}
        </button>
      </th>
      {columns.map((column) => (
        <td class="numeric">
          <ScoreShape column={column} />
        </td>
      ))}
    </tr>
  );
};
