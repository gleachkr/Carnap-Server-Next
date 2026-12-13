import {
  defaultKeymap,
  deleteCharBackwardStrict,
  history,
  historyKeymap,
} from "@codemirror/commands";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, type KeyBinding, keymap } from "@codemirror/view";
import type {
  LineFormulaProblem,
  ProofFormulaReader,
  ProofRuleReader,
  ProofText,
} from "../../worker/exercise-kit/proof/formulas";
import {
  ENGINE_RULE,
  ENGINE_TEXT,
  proofFormulaReader,
  proofFormulaTidier,
  proofRuleReader,
  proofTheoryText,
} from "../../worker/exercise-kit/proof/formulas";
import goalStyles from "../../worker/exercise-kit/proof/goal.css" with {
  type: "text",
};
import { goalText } from "../../worker/exercise-kit/proof/goal-row";
import type { LineFormulaSpan } from "../../worker/exercise-kit/proof/indented-lines";
import type { LineProofStringId } from "../../worker/exercise-kit/proof/line-strings";
import type {
  PlaygroundGoal,
  ProofStatement,
} from "../../worker/exercise-kit/proof/playground";
import {
  playgroundGoal,
  playgroundTheoryText,
} from "../../worker/exercise-kit/proof/playground";
import type { ProofLineSpan } from "../../worker/exercise-kit/proof/proof-text";
import { byteToCharIndex, type CompileDiagnostic } from "../proof-compiler";
import {
  clamp,
  mountProofEditor,
  mountProofEditorHelp,
  type ProofDiagnostic,
  type ProofEditorChrome,
  problemKeys,
  showCompileFailure,
  showDiagnostics,
  stepNumbers,
  tidyFormulaLines,
} from "./proof-editor";
import editorStyles from "./proof-editor.css" with { type: "text" };
import { type CompileRun, ProofExerciseElement } from "./proof-element";
import { problemText } from "./proof-problem";

/** What a line-by-line exercise's frozen data holds, whatever its format. */
export interface LineProofData {
  readonly allowSorry?: boolean;
  readonly goalName: string;
  readonly mm0?: string;
  readonly playground?: boolean;
  readonly source?: string;
  readonly starterBody: string;
}

/** What a format's translator makes of the student's text. */
export interface LineTranslation<Code extends string = string> {
  /** The format's own structural problems, worded by the widget. */
  readonly diagnostics: readonly LineProblem<Code>[];
  readonly formulaProblems: readonly LineFormulaProblem[];
  readonly lineSpans: readonly (ProofLineSpan & {
    /** A line the format added to the student's, whose problems are not shown. */
    readonly quiet?: true;
    readonly sourceLine: number;
  })[];
  readonly proofText: string;
  readonly ruleProblems: readonly {
    readonly column: number;
    readonly rule: string;
    readonly sourceLine: number;
  }[];
  /** What the last line asserts; `null` for a proof with no lines. */
  readonly statement: ProofStatement | null;
}

/** A structural problem: a code and its values, on a source line. */
export interface LineProblem<Code extends string = string> {
  readonly code: Code;
  readonly params?: Readonly<Record<string, string>>;
  /** Zero-based index into the text split on newlines. */
  readonly sourceLine: number;
}

/** A checked proof: how the compile came out, and where its problems go. */
export interface LineCheck {
  readonly place: (
    problems: readonly CompileDiagnostic[],
  ) => readonly ProofDiagnostic[];
  readonly run: CompileRun;
}

/**
 * Backspace deleting exactly one character, even in the leading whitespace,
 * for a format whose indentation is structure. CodeMirror's default swallows
 * a whole indent unit there, which assumes indentation comes in fixed steps.
 * In those formats it does not: a single space is a meaningful edit, and with
 * the default binding a student who indents a line sitting one space in, and
 * reaches for Backspace to take it back, gets both spaces removed and the
 * line thrown out to the margin.
 */
export const EXACT_BACKSPACE: KeyBinding = {
  key: "Backspace",
  run: deleteCharBackwardStrict,
  shift: deleteCharBackwardStrict,
};

/** Whether the source has a problem of any kind, so nothing should compile. */
function unreadable(translation: LineTranslation): boolean {
  return (
    translation.diagnostics.length > 0 ||
    translation.formulaProblems.length > 0 ||
    translation.ruleProblems.length > 0
  );
}

/**
 * What the line-by-line proof editors (Fitch, Montague, Lemmon) do alike: a student
 * types one step per line into CodeMirror, the format's translator turns the
 * text into linear `.auf`, and that is compiled against the frozen theory.
 * Each format keeps how a line is written, how the proof is drawn, and what
 * its translator can complain of. The debounce, the superseding compile, the
 * certificate and the submit gate are `./proof-element.ts`, and the editor's
 * chrome and lint helpers `./proof-editor.ts`.
 *
 * The server renders inert chrome into a Declarative Shadow Root; on connect
 * this replaces the static source with the editor. The answer mirrored into
 * the form's `answerData` is the student's text, under the format's own
 * {@link answerField}, with `proofText` and `mmb`: the compiled certificate,
 * which the worker verifies again against the same frozen theory.
 *
 * Two sources of problems feed the one lint layer. The translator's are keyed
 * to a source line already. The compiler's are byte spans into the generated
 * `.auf`, mapped back through the translator's `lineSpans`.
 */
export abstract class LineProofElement<
  StringId extends string,
  Data extends LineProofData,
  Translation extends LineTranslation,
> extends ProofExerciseElement<StringId | LineProofStringId> {
  /** The field of the answer that holds the student's text. */
  protected abstract readonly answerField: string;
  /** The format's own CSS. */
  protected abstract readonly styles: string;

  protected editor: EditorView | null = null;
  protected goalName = "";
  /** The `.auf` last compiled, or about to be. */
  protected proofText = "";
  /** Reads a typed line in the theory's language; passes text through where
   *  the exercise was frozen without one. */
  protected readFormula: ProofFormulaReader = ENGINE_TEXT;
  /** Cited rule name to the engine's, from the theory's aliases. */
  protected readRule: ProofRuleReader = ENGINE_RULE;
  /** A playground derives its goal from the proof's last line; see
   *  `exercise-kit/proof/playground.ts`. */
  protected playground = false;
  /** The frozen theory: the engine text with the goal appended and the
   *  readers' text with it beside, or bare for a playground until it has one. */
  private theory: {
    readonly mm0: string;
    readonly source: ProofText | null;
  } = {
    mm0: "",
    source: null,
  };
  /** The goal the last translation derived (playground only). */
  private goal: PlaygroundGoal | null = null;
  /** Rewrites the goal row, which in a playground follows the proof. */
  private showGoal: ProofEditorChrome["showGoal"] | null = null;
  private sourceText = "";

  /** The frozen data, if it is this format's; `null` leaves the server's
   *  inert view standing. */
  protected abstract readData(data: unknown): Data | null;

  /** Take up what the format needs from its data and the theory, before
   *  anything is translated. */
  protected abstract prepare(data: Data, source: ProofText | null): void;

  protected abstract translateProof(text: string): Translation;

  /** Where a line's formula is, for Shift-Alt-F. */
  protected abstract formulaSpan(line: string): LineFormulaSpan | null;

  /** What a structural problem says. */
  protected abstract structuralMessage(
    problem: Translation["diagnostics"][number],
  ): string;

  /** The editor's accessible name. */
  protected abstract editorLabel(): string;

  /** The help dialog's title and the format's own paragraphs. */
  protected abstract editorHelp(): {
    readonly intro: readonly string[];
    readonly title: string;
  };

  /** Keys of the format's own, ahead of CodeMirror's. */
  protected editorKeys(): readonly KeyBinding[] {
    return [];
  }

  /** What draws the proof's structure in the live editor. */
  protected editorDrawing(): Extension {
    return [];
  }

  /** What draws it in a review, where the theory is not on the page. */
  protected reviewDrawing(): Extension {
    return [];
  }

  /** The proof has, or no longer has, a certificate. */
  protected showComplete(_complete: boolean): void {}

  protected enhance(): void {
    const root = this.shadowRoot;

    if (root === null) {
      // No Declarative Shadow Root (no DSD support): the inert SSR view stands.
      return;
    }

    if (this.mode === "review") {
      this.enhanceReview(root);
      return;
    }

    const data = this.readData(this.publicData);

    if (data === null) {
      return;
    }

    const theory = proofTheoryText(data);
    this.theory = theory;
    this.playground = data.playground === true;
    this.allowSorry = data.allowSorry === true;
    this.goalName = data.goalName;
    this.readFormula = proofFormulaReader(
      theory.source,
      "sentence",
      data.goalName,
    );
    this.readRule = proofRuleReader(theory.source);
    this.prepare(data, theory.source);

    // A playground's row says what the proof *proves*, and follows the proof.
    const chrome = mountProofEditor(
      root,
      this.shadowStyles(),
      this.playground
        ? this.playgroundGoalRow(theory.source, null)
        : {
            label: this.t("Prove"),
            statement: goalText(theory, data.goalName),
          },
    );
    if (chrome === null) {
      return;
    }
    this.showGoal = chrome.showGoal;

    const tidy = proofFormulaTidier(theory.source, "sentence", data.goalName);
    const prior = this.priorAnswer as Record<string, unknown> | null;
    const restored = prior?.[this.answerField];
    const initialText =
      typeof restored === "string" ? restored : data.starterBody;

    this.editor = new EditorView({
      parent: chrome.host,
      root,
      state: EditorState.create({
        doc: initialText,
        extensions: [
          stepNumbers(),
          history(),
          keymap.of([
            ...this.editorKeys(),
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.lineWrapping,
          // CodeMirror's editable surface is a `role="textbox"` with no name of
          // its own, so without this the student tabs into an unlabelled box.
          EditorView.contentAttributes.of({
            "aria-label": this.editorLabel(),
          }),
          // Where feedback withholds the squiggles there is nothing to step
          // to, and an F8 that said "No errors." would be a verdict.
          this.showsDetail
            ? problemKeys((id, values) => this.t(id, values), chrome.problems)
            : [],
          tidy === null
            ? []
            : tidyFormulaLines((line) => this.formulaSpan(line), tidy),
          this.editorDrawing(),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              this.onDocChanged();
            }
          }),
        ],
      }),
    });

    this.sourceText = initialText;
    this.proofText = this.translateProof(initialText).proofText;
    mountProofEditorHelp(
      this,
      root,
      (id) => this.t(id),
      { ...this.editorHelp(), tidy: tidy !== null },
      this.showsDetail,
    );
    this.gateSubmit((event) => this.gate(event));
    // JS owns the widget now; the SSR markup's "still loading" flag would
    // otherwise stand for the life of the page.
    chrome.container.removeAttribute("aria-busy");
    this.dataset.enhanced = "true";
    this.syncAnswer();
    this.setMark("working");
    this.scheduleCompile();
  }

  /**
   * Upgrade the read-only review markup: swap the inert `<pre>` source, whose
   * text is the submitted proof, for an editor nobody can edit that draws the
   * proof as the live one does. No translating, compiling or linting: the
   * verdict is already recorded.
   */
  private enhanceReview(root: ShadowRoot): void {
    const source = root.querySelector<HTMLElement>(".proof-source");
    if (source === null) {
      return;
    }

    const style = document.createElement("style");
    style.textContent = this.shadowStyles();
    root.appendChild(style);

    const host = document.createElement("div");
    host.className = "proof-editor";
    source.replaceWith(host);

    new EditorView({
      parent: host,
      root,
      state: EditorState.create({
        doc: source.textContent ?? "",
        extensions: [
          stepNumbers(),
          EditorView.lineWrapping,
          EditorView.editable.of(false),
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({
            "aria-label": this.t("Submitted proof"),
          }),
          this.reviewDrawing(),
        ],
      }),
    });

    this.dataset.enhanced = "true";
  }

  private shadowStyles(): string {
    return [editorStyles, this.styles, goalStyles].join("\n");
  }

  protected getAnswer(): unknown {
    return {
      [this.answerField]: this.sourceText,
      ...(this.goal === null ? {} : { goal: this.goal }),
      mmb: this.mmb,
      proofText: this.proofText,
    };
  }

  /**
   * What this translation compiles against: the frozen text, or — in a
   * playground — the frozen text plus the goal the translation's last line
   * makes. `null` when there is nothing to compile: a playground with no
   * lines yet, or one whose statement's variables the theory cannot name
   * (the mark says so). Updates the goal row and the answer's goal as a side
   * effect, since every caller wants both kept in step.
   */
  private compileTheory(translation: Translation): string | null {
    if (!this.playground) {
      return this.theory.mm0;
    }

    const goal =
      translation.statement === null
        ? null
        : playgroundGoal(this.theory.source, translation.statement);
    this.goal = goal;

    this.showGoal?.(this.playgroundGoalRow(this.theory.source, goal));

    if (goal === null) {
      if (translation.statement !== null) {
        this.setMark(
          "error",
          this.t("Could not work out what the last line states."),
        );
      }
      return null;
    }

    return playgroundTheoryText(this.theory, goal).mm0;
  }

  protected override hasWrittenWork(): boolean {
    return this.currentText().trim().length > 0;
  }

  private currentText(): string {
    return this.editor?.state.doc.toString() ?? "";
  }

  private onDocChanged(): void {
    this.sourceText = this.currentText();
    const translation = this.translateProof(this.sourceText);
    this.proofText = translation.proofText;
    // Reflect the new source immediately; the certificate follows once it
    // compiles.
    this.forgetVerdict();
    this.syncAnswer();

    if (unreadable(translation)) {
      // Structural problems, a formula the language refused, or a rule the
      // theory does not have: show them straight away, don't compile.
      this.cancelCompile();
      this.setMark(this.notYetMark());
      this.showProblems(this.structuralDiagnostics(translation));
      // No compile follows to say the proof is no longer finished, so say it
      // here — after this update, since CodeMirror refuses a dispatch from
      // inside its update listener.
      queueMicrotask(() => this.showComplete(false));
      return;
    }

    this.setMark("working");
    this.scheduleCompile();
  }

  protected async compile(): Promise<void> {
    const text = this.currentText();
    const translation = this.translateProof(text);
    this.sourceText = text;
    this.proofText = translation.proofText;

    if (unreadable(translation)) {
      this.cancelCompile();
      this.mmb = "";
      this.setMark(this.notYetMark());
      this.showComplete(false);
      this.showProblems(this.structuralDiagnostics(translation));
      this.syncAnswer();
      return;
    }

    const mm0 = this.compileTheory(translation);

    // Nothing to compile: an empty playground, or one with no derivable goal.
    if (mm0 === null) {
      this.cancelCompile();
      this.mmb = "";
      this.showComplete(false);
      if (translation.statement === null) {
        this.setMark("idle");
      }
      this.showProblems([]);
      this.syncAnswer();
      return;
    }

    const checked = await this.checkProof(mm0, translation);
    if (checked === null) {
      return;
    }
    const { place, run } = checked;
    if (run.kind === "unavailable") {
      this.setMark("error", this.t("Could not load the proof engine."));
      return;
    }
    if (run.kind === "unreadable") {
      this.setMark(this.notYetMark());
      this.showComplete(false);
      if (this.editor !== null) {
        showCompileFailure(
          this.editor,
          this.showsDetail
            ? this.t(
                "The proof engine couldn't read this proof — check for unexpected characters.",
              )
            : null,
        );
      }
      this.syncAnswer();
      return;
    }

    // The verdict lives on the action bar's correctness mark; specific problems
    // surface inline as editor squiggles with hover detail (empty on success —
    // this clears them). A proof not yet done — its last line not the goal, a
    // subproof still open at the end — is said by the mark alone. An admitted
    // proof also gets the status line: the mark says nothing, and what it is
    // not saying deserves a sentence.
    this.showComplete(run.verdict.certificate !== null);
    this.setMark(this.verdictMark(run.verdict));
    this.showProblems(place(run.verdict.problems));
    this.setCheckStatus(this.admittedStatus());
    this.syncAnswer();
  }

  /**
   * Compile the translation, or `null` if an edit superseded it. A format
   * that checks in more than one step does it here.
   */
  protected async checkProof(
    mm0: string,
    translation: Translation,
  ): Promise<LineCheck | null> {
    const run = await this.runCompiler(mm0, translation.proofText);

    return run === null
      ? null
      : {
          place: (problems) =>
            this.compilerDiagnostics(problems, translation),
          run,
        };
  }

  /** Underline these problems; none where feedback withholds them. */
  private showProblems(problems: readonly ProofDiagnostic[]): void {
    if (this.editor !== null) {
      showDiagnostics(this.editor, this.showsDetail ? problems : []);
    }
  }

  /** The char range of source line `sourceLine` (0-based) in the editor doc. */
  private lineRange(sourceLine: number): { from: number; to: number } {
    const doc = this.editor?.state.doc;
    if (doc === undefined) {
      return { from: 0, to: 0 };
    }
    const line = doc.line(clamp(sourceLine + 1, 1, doc.lines));
    return { from: line.from, to: line.to };
  }

  /** A problem underlined across its whole line. */
  protected lineDiagnostic(
    sourceLine: number,
    message: string,
    severity: ProofDiagnostic["severity"],
  ): ProofDiagnostic {
    const range = this.lineRange(sourceLine);
    return {
      from: range.from,
      message,
      severity,
      to: Math.max(range.to, range.from + 1),
    };
  }

  /** A compiler's problem, underlined across the line it is about. */
  protected compilerDiagnostic(
    problem: CompileDiagnostic,
    sourceLine: number,
  ): ProofDiagnostic {
    const said = this.problemOf(problem, this.t("Error in the proof."));
    return {
      ...this.lineDiagnostic(sourceLine, problemText(said), problem.severity),
      problem: said,
    };
  }

  /**
   * The compiler's problems (UTF-8 byte spans into the generated `.auf`) on
   * the source lines that produced them: find the generated line the span
   * falls in, then its source line by the translator's `lineSpans`. A span
   * outside every line falls back to the first, and a problem with a line the
   * format added is dropped.
   */
  private compilerDiagnostics(
    problems: readonly CompileDiagnostic[],
    translation: Translation,
  ): readonly ProofDiagnostic[] {
    return this.drawnProblems(problems).flatMap((problem) => {
      let sourceLine = 0;
      if (problem.spanStart !== undefined) {
        const charStart = byteToCharIndex(
          translation.proofText,
          problem.spanStart,
        );
        const span = translation.lineSpans.find(
          (candidate) =>
            charStart >= candidate.from && charStart <= candidate.to,
        );
        if (span?.quiet === true) {
          return [];
        }
        sourceLine = span?.sourceLine ?? 0;
      }
      return [this.compilerDiagnostic(problem, sourceLine)];
    });
  }

  /**
   * Everything wrong with the source before the compiler has seen it: the
   * translator's structural problems, underlined across their whole line, the
   * language's refusals, underlined from the character that broke the
   * formula, and citations of a rule the theory does not have, under the
   * name. A structural code is worded from the widget's own map; a refusal
   * arrives already worded by the parser, as a template plus its values, so
   * it goes through the same `t` by a different route.
   */
  protected structuralDiagnostics(
    translation: Translation,
  ): readonly ProofDiagnostic[] {
    const diagnostics = translation.diagnostics.map((problem) =>
      this.lineDiagnostic(
        problem.sourceLine,
        this.structuralMessage(problem),
        "error",
      ),
    );

    for (const problem of translation.formulaProblems) {
      const range = this.lineRange(problem.sourceLine);
      // The parser counts from the formula's first character; the formula
      // starts `column` characters into its line. Clamped because a caret at
      // the very end of a formula would otherwise sit past the line.
      const at = clamp(
        range.from + problem.column + problem.error.position,
        range.from,
        Math.max(range.to - 1, range.from),
      );
      diagnostics.push({
        from: at,
        message: this.t(problem.error.message, problem.error.params),
        severity: "error",
        to: Math.max(range.to, at + 1),
      });
    }

    for (const problem of translation.ruleProblems) {
      const range = this.lineRange(problem.sourceLine);
      const at = clamp(range.from + problem.column, range.from, range.to);
      diagnostics.push({
        from: at,
        message: this.t("There is no rule called “{rule}”.", {
          rule: problem.rule,
        }),
        severity: "error",
        to: Math.min(Math.max(at + problem.rule.length, at + 1), range.to),
      });
    }

    return diagnostics;
  }
}
