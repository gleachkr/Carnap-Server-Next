/**
 * `<carnap-model>` — the interactive finite-model element.
 *
 * The server renders every field into a Declarative Shadow Root (see the
 * worker-side `renderModelElement`), inert and correctly styled with no JS. On
 * connect this element adopts that shadow root, enables the controls, restores
 * the student's prior answer, and mirrors the whole model into the form's hidden
 * `answerData` field so the runtime records it.
 *
 * Two things it does that the inert markup cannot:
 *
 *   - **The domain drives the other fields.** A constant is a `<select>` over the
 *     domain and a function is a table of them — the last argument across the
 *     columns, the rest down the rows — so both have to be rebuilt whenever the
 *     domain changes. Values still in range survive the rebuild.
 *   - **A local Check**, which here is not an approximation of the server's
 *     grade but the same computation: a model exercise has no secret key —
 *     success is a property of the submitted model against public formulas — so
 *     the browser runs exactly the `checkModel` the worker runs.
 *
 * The generated value table is an *editor* over the string Carnap stores for a
 * function (`[0,0;1],[0,1;2]`), so what is recorded matches what an author
 * writes in a given.
 */
import type { SurfaceLanguage } from "@aufbau/syntax";
import { splitTopLevel } from "@aufbau/syntax";
import {
  firstOrderLanguageFor,
  formulaToString,
} from "../../worker/exercise-kit/formula";
import {
  isModelPublicData,
  judgeAnswer,
  resolveModelFor,
  seededFunctionRows,
} from "../../worker/exercises/model/grading";
import type {
  FunctionTableLayout,
  ModelField,
} from "../../worker/exercises/model/logic";
import {
  formatFunctionTable,
  functionTableLayout,
  parseDomain,
  parseFunctionTable,
  parseNatural,
  parseTupleList,
  tupleKey,
} from "../../worker/exercises/model/logic";
import type { ModelStringId } from "../../worker/exercises/model/strings";
import type {
  ModelAnswerData,
  ModelPublicData,
} from "../../worker/exercises/model/types";
import {
  describeProblem,
  describeVerdict,
} from "../../worker/exercises/model/verdict-text";
import { tidyFormula } from "../../worker/logic/specs/tidy";
import { mountActionButton } from "./action-bar";
import { CarnapExerciseElement, register } from "./base";
import { mountHelp } from "./help-dialog";
import {
  FORMULA_FIELD_ATTRIBUTE,
  mountTidyFormula,
  TIDY_FORMULA_KEYS,
} from "./tidy-formula";

/** A field's row in the shadow root, with the field it stands for. */
interface FieldRow {
  readonly field: ModelField;
  readonly row: HTMLElement;
}

class CarnapModel extends CarnapExerciseElement<ModelStringId> {
  private data: ModelPublicData | null = null;
  private rows: FieldRow[] = [];
  private domainInput: HTMLInputElement | null = null;
  private fieldsHost: HTMLElement | null = null;
  private sentencesInput: HTMLInputElement | null = null;
  private preview: HTMLElement | null = null;

  protected enhance(): void {
    const root = this.shadowRoot;
    const data = this.publicData;

    // The chrome lives in the Declarative Shadow Root; without it there is
    // nothing to enhance and the inert SSR view stands. A review is already
    // drawn and graded server-side.
    if (root === null || this.mode !== "answer" || !isModelPublicData(data)) {
      return;
    }

    this.data = data;
    this.rows = this.collectRows(root, data);
    this.fieldsHost = root.querySelector<HTMLElement>(".model-fields");
    this.sentencesInput = root.querySelector<HTMLInputElement>(
      'input[data-role="sentences"]',
    );
    this.preview = root.querySelector<HTMLElement>('[data-role="preview"]');

    for (const fieldRow of this.rows) {
      if (fieldRow.field.kind === "domain") {
        this.domainInput =
          fieldRow.row.querySelector<HTMLInputElement>("input");
      }

      this.wireRow(fieldRow);
    }

    if (this.sentencesInput !== null) {
      this.sentencesInput.disabled = false;
      this.sentencesInput.addEventListener("input", () => {
        this.onSentencesEdit();
      });
      // Shift-Alt-F rewrites each sentence that reads in the book's symbols,
      // and leaves one that does not as it was typed.
      const language = firstOrderLanguageFor(data);
      if (language !== null) {
        this.sentencesInput.setAttribute(FORMULA_FIELD_ATTRIBUTE, "");
        mountTidyFormula(this, (text) => tidySentences(language, text));
      }
    }

    this.restorePriorAnswer();
    this.updatePreview();
    this.buildControls();
    this.buildHelp(root);
    this.markWarnings();

    const fieldset = root.querySelector("fieldset");
    fieldset?.removeAttribute("aria-busy");
    this.dataset.enhanced = "true";
  }

  /** Every field row in the shadow root, paired with the field it renders. */
  private collectRows(root: ShadowRoot, data: ModelPublicData): FieldRow[] {
    const byKey = new Map(
      (resolveModelFor(data).resolved?.signature ?? []).map((field) => [
        field.key,
        field,
      ]),
    );

    return Array.from(
      root.querySelectorAll<HTMLElement>(".model-row[data-field]"),
    ).flatMap((row) => {
      const field = byKey.get(row.dataset.field ?? "");
      return field === undefined ? [] : [{ field, row }];
    });
  }

  /** Enable one row's controls and have them report edits. */
  private wireRow({ field, row }: FieldRow): void {
    for (const control of controlsIn(row)) {
      // A locked given stays disabled: it is a requirement, not a hint. The
      // lock is marked on the control, because a function's given may fix
      // some cells of its table and leave the rest to the student.
      if (control.dataset.locked === undefined) {
        control.disabled = false;
      }

      control.addEventListener("input", () => {
        this.onFieldEdit(field);
      });
      control.addEventListener("change", () => {
        this.onFieldEdit(field);
      });
    }
  }

  /**
   * The Check button, in the shared light-DOM action bar
   * (`.exercise-actions`) so it sits in one row with Submit and is styled
   * uniformly by the content stylesheet and any author CSS.
   */
  private buildControls(): void {
    // The server's resolved `feedback` first, the compiled `options.check`
    // second: the two are one setting in two vocabularies, and only the first
    // knows whether this is an exam. A model compiled before `feedback` existed
    // carries no such payload and falls through to `check`.
    //
    // There is no `terse` here to honour — this Check is a verdict and a
    // sentence naming what came out wrong, with no separate quieter form — so
    // it either offers the button or it does not.
    if (!this.checks) {
      return;
    }

    mountActionButton(this, "model-check", this.t("Check"), () => {
      this.runCheck();
    });
  }

  /** Whether there is a Check button: see {@link buildControls}. */
  private get checks(): boolean {
    return this.feedback !== "none" && this.data?.options.check !== "off";
  }

  /**
   * The (?) in the action bar. The panel says how to fill in each kind of
   * field the model has, so it is drawn afresh on every opening: a
   * playground's fields come and go with the sentences typed.
   */
  private buildHelp(root: ShadowRoot): void {
    mountHelp(this, root, this.t("Usage and keyboard shortcuts"), {
      close: this.t("Close help"),
      intro: () => this.helpIntro(root),
      keyboard: this.t("Keyboard"),
      shortcuts:
        this.sentencesInput === null
          ? []
          : [
              {
                action: this.t("Rewrite the formula in the book's symbols"),
                keys: TIDY_FORMULA_KEYS,
              },
            ],
      title: this.t("Building a model"),
    });
  }

  /**
   * The help's paragraphs, one for each kind of field the model now has. The
   * notation for a predicate of several places and for a function is shown
   * on the model's own first such field, with a worked tuple: `[0,1]` for two
   * places, `[0,1,2]` for three.
   */
  private helpIntro(root: ShadowRoot): string[] {
    const fields = this.rows.map(({ field }) => field);
    const find = (kind: ModelField["kind"], places: (n: number) => boolean) =>
      fields.find((field) => field.kind === kind && places(field.arity));
    const has = (kind: ModelField["kind"]) =>
      fields.some((field) => field.kind === kind);
    const example = (arity: number) =>
      Array.from({ length: arity }, (_, index) => String(index));
    const intro: string[] = [];

    if (this.data?.playground !== undefined) {
      intro.push(
        this.t(
          "Type your sentences first, separated by commas. A field appears below for each symbol they use.",
        ),
      );
    }
    intro.push(
      this.t(
        "Type the domain as numbers separated by commas, such as 0,1,2.",
      ),
    );
    if (find("relation", (n) => n === 1) !== undefined) {
      intro.push(
        this.t(
          "For a one-place predicate, type the elements it is true of in the same way, such as 0,2.",
        ),
      );
    }
    const relation = find("relation", (n) => n > 1);
    if (relation !== undefined) {
      const tuple = example(relation.arity);
      intro.push(
        this.t(
          "For a predicate of two or more places, type the tuples it is true of, each in brackets, with the elements in the order of its places. For example, {tuple} in {field} makes it true of {first} in its first place and {second} in its second.",
          {
            field: relation.label,
            first: tuple[0] ?? "",
            second: tuple[1] ?? "",
            tuple: `[${tuple.join(",")}]`,
          },
        ),
      );
    }
    if (has("relation")) {
      intro.push(
        this.t("Leave a predicate empty to make it true of nothing."),
      );
    }
    if (has("proposition")) {
      intro.push(this.t("Choose True or False for each sentence letter."));
    }
    if (has("constant")) {
      intro.push(this.t("Choose the element each name stands for."));
    }
    if (has("variable")) {
      intro.push(this.t("Choose the element each variable is assigned."));
    }
    const unary = find("function", (n) => n === 1);
    if (unary !== undefined) {
      intro.push(
        this.t(
          "For a one-place function such as {field}, choose under each element the value it gives for that element.",
          { field: unary.label },
        ),
      );
    }
    const function_ = find("function", (n) => n > 1);
    if (function_ !== undefined) {
      const tuple = example(function_.arity);
      intro.push(
        this.t(
          "For a function of two or more places such as {field}, each row fixes the arguments before the last, and each column the last one. The cell in row {row} and column {column} is its value for {argument}.",
          {
            argument: tuple.join(","),
            column: tuple[tuple.length - 1] ?? "",
            field: function_.label,
            row: [...tuple.slice(0, -1), "_"].join(","),
          },
        ),
      );
    }
    if (has("constant") || has("variable") || has("function")) {
      intro.push(
        this.t("The lists and tables follow the domain as you change it."),
      );
    }
    if (root.querySelector("[data-locked]") !== null) {
      intro.push(
        this.t(
          "The exercise has filled in some fields for you, and those cannot be changed.",
        ),
      );
    }
    if (this.checks) {
      intro.push(
        this.t(
          "Check says whether the model does what the exercise asks, and if not, what is wrong.",
        ),
      );
    }
    return intro;
  }

  /** The sentences changed: reread them, reshape the fields, re-mirror. */
  private onSentencesEdit(): void {
    this.updatePreview();
    this.syncRows();
    this.markWarnings();
    this.clearStatus();
    this.syncAnswer();
  }

  /** The student's sentences, as typed; empty when this is not a playground. */
  private sentences(): string {
    return this.sentencesInput?.value ?? "";
  }

  /**
   * What the typed sentences read as, or what is wrong with them.
   *
   * The parser's complaint stands in the same line as the reading, as the
   * translation widget's does. A sentence that has not been written yet is not
   * a complaint, and says nothing.
   */
  private updatePreview(): void {
    const preview = this.preview;
    const data = this.data;

    if (preview === null || data === null) {
      return;
    }

    const { problem, resolved } = resolveModelFor(data, this.sentences());
    const strings = (id: ModelStringId, values?: Record<string, string>) =>
      this.t(id, values);

    if (resolved === null || problem?.kind === "sentences-missing") {
      preview.textContent = "";
      delete preview.dataset.mood;
      return;
    }

    if (problem !== null) {
      preview.textContent = describeProblem(problem, strings);
      preview.dataset.mood = "error";
      return;
    }

    preview.textContent = this.t("Reads as {formula}", {
      formula: resolved.task.targeted
        .map((formula) => formulaToString(formula, resolved.language))
        .join(", "),
    });
    delete preview.dataset.mood;
  }

  /**
   * Give a playground the fields its sentences ask for.
   *
   * Rows the sentences still use keep their values. While a sentence does not
   * read the fields stay as they are: a sentence passes through unreadable
   * states on the way to being finished, and a row's contents should not be
   * thrown away because a bracket is not closed yet.
   */
  private syncRows(): void {
    const data = this.data;
    const host = this.fieldsHost;

    if (data?.playground === undefined || host === null) {
      return;
    }

    const { problem, resolved } = resolveModelFor(data, this.sentences());

    if (resolved === null || problem?.kind === "sentence-unreadable") {
      return;
    }

    const existing = new Map(
      this.rows.map((fieldRow) => [fieldRow.field.key, fieldRow]),
    );
    const parsed = parseDomain(this.domainInput?.value ?? "");
    const domain = parsed.ok ? parsed.value : [0];

    this.rows = resolved.signature.map((field) => {
      const kept = existing.get(field.key);

      if (kept !== undefined) {
        return kept;
      }

      const made = { field, row: this.buildRow(field, domain) };

      // A function's table selects report their own edits.
      if (field.kind !== "function") {
        this.wireRow(made);
      }

      return made;
    });
    host.replaceChildren(...this.rows.map(({ row }) => row));
  }

  /**
   * One new field's row, enabled and over the current domain — the DOM twin of
   * the worker's `renderField`, for a symbol the student's sentences brought in
   * after the page was drawn. A symbol the author named is drawn by the server.
   */
  private buildRow(
    field: ModelField,
    domain: readonly number[],
  ): HTMLElement {
    const id = `model-field-${encodeURIComponent(field.key)}`;
    const row = document.createElement("div");
    row.className = "model-row";
    row.dataset.field = field.key;
    row.dataset.kind = field.kind;

    if (field.kind === "function") {
      const name = document.createElement("span");
      name.className = "model-label";
      name.textContent = field.label;

      const table = document.createElement("div");
      table.className = "model-function";
      table.dataset.role = "table";
      table.setAttribute("role", "group");
      table.setAttribute("aria-label", field.label);

      row.append(name, table);
      this.rebuildFunctionTable(field, row, domain);

      return row;
    }

    const label = document.createElement("label");
    label.className = "model-label";
    label.htmlFor = id;
    label.textContent = field.label;

    const hint = document.createElement("span");
    hint.className = "visually-hidden";
    hint.id = `${id}-hint`;

    let control: HTMLInputElement | HTMLSelectElement;

    if (field.kind === "relation") {
      control = document.createElement("input");
      control.type = "text";
      control.className = "model-input";
      hint.textContent = this.t("{field}: the tuples in its extension", {
        field: field.label,
      });
    } else {
      control = document.createElement("select");
      control.className = "model-select";

      if (field.kind === "proposition") {
        for (const value of ["True", "False"] as const) {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = this.t(value);
          control.append(option);
        }

        hint.textContent = this.t("{field}: its truth value", {
          field: field.label,
        });
      } else {
        fillOptions(control, domain, null);
        hint.textContent =
          field.kind === "constant"
            ? this.t("{field}: which element it names", {
                field: field.label,
              })
            : this.t("{field}: which element it is assigned", {
                field: field.label,
              });
      }
    }

    control.id = id;
    control.dataset.role = "value";
    control.setAttribute("aria-describedby", hint.id);
    row.append(label, control);

    if (field.kind === "relation") {
      const warning = document.createElement("span");
      warning.className = "model-warning";
      warning.dataset.role = "warning";
      warning.setAttribute("aria-live", "polite");
      row.append(warning);
    }

    row.append(hint);

    return row;
  }

  /** A field changed: rebuild what depends on it, then re-mirror the answer. */
  private onFieldEdit(field: ModelField): void {
    if (field.kind === "domain") {
      this.rebuildDomainDependents();
    }

    this.markWarnings();
    this.clearStatus();
    this.syncAnswer();
  }

  /**
   * Rebuild the controls whose shape follows from the domain.
   *
   * A constant's or free variable's `<select>` offers the domain's elements; a function's table has
   * a cell per argument tuple over it. Both keep whatever value is still in
   * range, so widening a domain does not discard the work already done.
   */
  private rebuildDomainDependents(): void {
    const parsed = parseDomain(this.domainInput?.value ?? "");

    if (!parsed.ok) {
      // Nothing to rebuild against until the domain reads; the warning already
      // says so, and the controls keep their last good shape.
      return;
    }

    const domain = parsed.value;

    for (const { field, row } of this.rows) {
      if (field.kind === "constant" || field.kind === "variable") {
        const select = row.querySelector<HTMLSelectElement>("select");

        if (select !== null && select.dataset.locked === undefined) {
          fillOptions(select, domain, Number.parseInt(select.value, 10));
        }

        continue;
      }

      // A function's table is rebuilt even where a given locks part of it: the
      // locked cells are re-seeded from the given, and the rest follow the
      // domain like any other.
      if (field.kind === "function") {
        this.rebuildFunctionTable(field, row, domain);
      }
    }
  }

  /** One function field's value table, over the current domain. */
  private rebuildFunctionTable(
    field: ModelField,
    row: HTMLElement,
    domain: readonly number[],
  ): void {
    const host = row.querySelector<HTMLElement>('[data-role="table"]');
    const layout = functionTableLayout(domain, field.arity);

    if (host === null || layout === null) {
      return;
    }

    const seeded = seededFunctionRows(
      this.data?.givens?.[field.key] ?? "",
      field.arity,
    );
    const lock = this.data?.options.strictGivens ?? false;

    // What the student has chosen so far, so a rebuild is not a reset.
    const kept = new Map<string, number>();

    for (const select of host.querySelectorAll<HTMLSelectElement>("select")) {
      const argument = select.dataset.argument;

      if (argument !== undefined) {
        kept.set(argument, Number.parseInt(select.value, 10));
      }
    }

    // Mirrors the server's table exactly — same shape, same headers, same
    // document order; `tests/dom/model-element.test.ts` is what keeps the two
    // in step.
    const table = document.createElement("table");
    table.className = "model-function-table";
    table.append(functionTableHead(layout));

    const body = document.createElement("tbody");

    for (const line of layout.rows) {
      const tr = document.createElement("tr");

      if (layout.rowHeaders) {
        const header = document.createElement("th");
        header.scope = "row";
        header.textContent = line.label;
        tr.append(header);
      }

      for (const tuple of line.cells) {
        const argument = tupleKey(tuple);
        const fixed = seeded.get(argument);
        const select = document.createElement("select");
        select.className = "model-select";
        select.dataset.argument = argument;
        select.dataset.role = "value";
        select.setAttribute(
          "aria-label",
          this.t("{field} of {argument}", {
            argument,
            field: field.label,
          }),
        );
        select.addEventListener("change", () => {
          this.onFieldEdit(field);
        });

        if (lock && fixed !== undefined) {
          select.dataset.locked = "";
          select.disabled = true;
          fillOptions(select, domain, fixed);
        } else {
          // What the student chose, else what the given seeded — a cell the old
          // domain had no place for is still the exercise's.
          fillOptions(select, domain, kept.get(argument) ?? fixed ?? null);
        }

        const cell = document.createElement("td");
        cell.append(select);
        tr.append(cell);
      }

      body.append(tr);
    }

    table.append(body);
    host.replaceChildren(table);
  }

  /** Mark every field whose contents will not read. */
  private markWarnings(): void {
    for (const { field, row } of this.rows) {
      const warning = row.querySelector<HTMLElement>('[data-role="warning"]');

      if (warning === null) {
        continue;
      }

      const reads = this.fieldReads(field, row);
      warning.textContent = reads ? "" : "⚠";

      if (reads) {
        warning.removeAttribute("title");
      } else {
        warning.title = this.t("This value cannot be read.");
      }
    }
  }

  /** Whether one field's current contents parse. */
  private fieldReads(field: ModelField, row: HTMLElement): boolean {
    const value = this.fieldValue(field, row);

    if (field.kind === "domain") {
      return parseDomain(value).ok;
    }

    if (field.kind === "relation") {
      return parseTupleList(value, field.arity).ok;
    }

    if (field.kind === "constant" || field.kind === "variable") {
      return parseNatural(value).ok;
    }

    if (field.kind === "function") {
      return parseFunctionTable(value, field.arity).ok;
    }

    return true;
  }

  /** One field's value, in the spelling the answer records. */
  private fieldValue(field: ModelField, row: HTMLElement): string {
    if (field.kind === "function") {
      const rows = Array.from(
        row.querySelectorAll<HTMLSelectElement>("select[data-argument]"),
      ).map((select) => ({
        args: (select.dataset.argument ?? "")
          .split(",")
          .filter((part) => part !== "")
          .map((part) => Number.parseInt(part, 10)),
        value: Number.parseInt(select.value, 10),
      }));

      return formatFunctionTable(rows);
    }

    const control = row.querySelector<HTMLInputElement | HTMLSelectElement>(
      '[data-role="value"]',
    );

    return control?.value ?? "";
  }

  /** Put the student's own last answer back into the fields. */
  private restorePriorAnswer(): void {
    const prior = this.priorAnswer;

    if (!isAnswerData(prior)) {
      return;
    }

    // The sentences come first: they decide which fields there are to restore.
    if (this.sentencesInput !== null && prior.sentences !== undefined) {
      this.sentencesInput.value = prior.sentences;
      this.syncRows();
    }

    // A locked domain is the exercise's, not the attempt's: grading puts it
    // back either way, and showing the student's own instead would make every
    // other field look like it was built over the wrong one.
    if (
      this.domainInput !== null &&
      this.domainInput.dataset.locked === undefined &&
      prior.domain !== ""
    ) {
      this.domainInput.value = prior.domain;
      this.rebuildDomainDependents();
    }

    for (const { field, row } of this.rows) {
      const value = prior.fields[field.key];

      if (field.kind === "domain" || value === undefined) {
        continue;
      }

      // A function's table is restored cell by cell, because a locked given may
      // hold only some of its rows. Every other kind is locked whole or not at
      // all.
      if (field.kind === "function") {
        this.restoreFunctionTable(row, field, value);
        continue;
      }

      const control = row.querySelector<HTMLInputElement | HTMLSelectElement>(
        '[data-role="value"]',
      );

      if (control !== null && control.dataset.locked === undefined) {
        control.value = value;
      }
    }
  }

  /** Restore a function's value table from the string it serializes to. */
  private restoreFunctionTable(
    row: HTMLElement,
    field: ModelField,
    value: string,
  ): void {
    const parsed = parseFunctionTable(value, field.arity);

    if (!parsed.ok) {
      return;
    }

    const byArgument = new Map(
      parsed.value.map((entry) => [entry.args.join(","), entry.value]),
    );

    for (const select of row.querySelectorAll<HTMLSelectElement>(
      "select[data-argument]",
    )) {
      const wanted = byArgument.get(select.dataset.argument ?? "");

      if (wanted !== undefined && select.dataset.locked === undefined) {
        select.value = String(wanted);
      }
    }
  }

  /** Grade the current model in the browser and say how it did. */
  private runCheck(): void {
    const data = this.data;

    if (data === null) {
      return;
    }

    const { resolved, verdict } = judgeAnswer(data, this.currentAnswer());

    if (resolved === null || verdict === null) {
      return;
    }

    this.setCheckStatus(
      describeVerdict(
        verdict,
        {
          language: resolved.language,
          required: resolved.task.required,
          target: resolved.task.target,
          targeted: resolved.task.targeted,
          variant: data.variant,
        },
        (id, values) => this.t(id, values),
      ),
      verdict.ok,
    );

    // A model exercise has no answer key, so the browser runs the very check the
    // worker runs: this mark is not a guess at what the server will say.
    this.setMark(verdict.ok ? "ok" : "idle");
  }

  private clearStatus(): void {
    this.setCheckStatus("");

    // An edited model is not the model any verdict was about, including a
    // recorded one the runtime put up on load.
    this.setMark("idle");
  }

  private currentAnswer(): ModelAnswerData {
    const fields: Record<string, string> = {};
    let domain = "";

    for (const { field, row } of this.rows) {
      if (field.kind === "domain") {
        domain = this.fieldValue(field, row);
        continue;
      }

      fields[field.key] = this.fieldValue(field, row);
    }

    return this.sentencesInput === null
      ? { domain, fields }
      : { domain, fields, sentences: this.sentences() };
  }

  /** Wherever there is a Check: an author can turn it off. */
  protected override get gradesLocally(): boolean {
    return this.data?.options.check !== "off";
  }

  protected getAnswer(): unknown {
    return this.currentAnswer();
  }
}

/** A value table's column headers: the last argument, after an empty corner. */
function functionTableHead(
  layout: FunctionTableLayout,
): HTMLTableSectionElement {
  const head = document.createElement("thead");
  const row = document.createElement("tr");

  if (layout.rowHeaders) {
    row.append(document.createElement("td"));
  }

  for (const element of layout.columns) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = String(element);
    row.append(th);
  }

  head.append(row);

  return head;
}

/** Fill a select with the domain's elements, keeping `selected` if it is one. */
function fillOptions(
  select: HTMLSelectElement,
  domain: readonly number[],
  selected: number | null,
): void {
  const keep =
    selected !== null && domain.includes(selected)
      ? selected
      : (domain[0] ?? 0);

  select.replaceChildren();

  for (const element of domain) {
    const option = document.createElement("option");
    option.value = String(element);
    option.textContent = String(element);
    option.selected = element === keep;
    select.append(option);
  }
}

/** Every control in a field row that holds part of the answer. */
function controlsIn(
  row: HTMLElement,
): (HTMLInputElement | HTMLSelectElement)[] {
  return Array.from(
    row.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      'input[data-role="value"], select[data-role="value"]',
    ),
  );
}

function isAnswerData(value: unknown): value is ModelAnswerData {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const data = value as Partial<ModelAnswerData>;

  return (
    typeof data.domain === "string" &&
    typeof data.fields === "object" &&
    data.fields !== null
  );
}

register("carnap-model", CarnapModel);

/**
 * A playground's comma-separated sentences, each that reads rewritten in the
 * book's symbols and each that does not left as typed; `null` where none
 * reads. Split as the grader splits them, outside the language's brackets.
 */
function tidySentences(
  language: SurfaceLanguage,
  text: string,
): string | null {
  let changed = false;
  const pieces = splitTopLevel(language, text, ",")
    .map((piece) => piece.trim())
    .filter((piece) => piece !== "")
    .map((piece) => {
      const tidied = tidyFormula(language, piece);
      if (tidied === null) {
        return piece;
      }
      changed = true;
      return tidied;
    });

  return changed ? pieces.join(", ") : null;
}
