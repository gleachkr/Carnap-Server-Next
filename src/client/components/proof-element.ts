import type { CompileResult, LoadedCompiler } from "@aufbau/compiler";
import type { CorrectnessMarkState } from "../../worker/exercise-kit/correctness-mark";
import type { ProofEngineStringId } from "../../worker/exercise-kit/proof/engine-strings";
import type { ProofText } from "../../worker/exercise-kit/proof/formulas";
import type { ProofGoalRow } from "../../worker/exercise-kit/proof/goal-row";
import {
  type PlaygroundGoal,
  playgroundGoalText,
} from "../../worker/exercise-kit/proof/playground";
import {
  ENGINE_RULE_NAMES,
  NO_RULE_SHAPES,
  type RuleNameReader,
  type RuleNaming,
  type RuleShapeReader,
  type RuleShapeStyle,
  ruleNameReader,
  ruleShapeReader,
} from "../../worker/exercise-kit/proof/rule-shape";
import { splitAtValue, VALUE } from "../../worker/i18n/translator";
import {
  bytesToBase64,
  type CompileDiagnostic,
  type CompileVerdict,
  isRuleMisfit,
  isUnfinished,
  loadProofCompiler,
  readCompileResult,
} from "../proof-compiler";
import { CarnapExerciseElement, withoutCertificate } from "./base";
import type { ProblemText } from "./proof-problem";

/**
 * How long after the last edit a compile starts. Long enough that a student
 * mid-word is not compiled on every keystroke, short enough that the mark
 * answers before they look up.
 */
const DEBOUNCE_MS = 400;

/**
 * What one run of the engine came to, once it is known to be the current one.
 *
 * `unavailable` is the engine failing to load (a network blip on the wasm —
 * the loader forgets a failed load, so the next edit tries again);
 * `unreadable` is the engine throwing instead of reporting, which some
 * malformed input still provokes; `verdict` is the ordinary case, with the
 * certificate and the admitted flag already taken up by the element.
 */
export type CompileRun =
  | { readonly kind: "unavailable" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "verdict"; readonly verdict: CompileVerdict };

/**
 * What the four proof widgets — linear `.auf`, Fitch, tree and Prawitz — do
 * alike between an edit and a verdict, so that each keeps only what makes
 * it a different editor: how the proof is written and how a diagnostic finds
 * its way back onto it.
 *
 * The shape is one debounced, superseding compile at a time. An edit calls
 * {@link scheduleCompile}; the debounce runs the subclass's {@link compile},
 * which gathers what to compile and hands it to {@link runCompiler}; a newer
 * edit, or a {@link cancelCompile} because there is now nothing to compile,
 * supersedes any run still in flight, whose result is then dropped rather
 * than landed over the newer text. The certificate ({@link mmb}) is derived
 * work, reset on every edit ({@link forgetVerdict}) and left out of the
 * authored answer, which is what keeps a page nobody has touched from
 * warning about unsaved changes.
 *
 * The submit gate is here too: a submit while a compile is pending or running
 * is held until it settles and sent again, and — under `allow-sorry`, outside
 * an exam — a proof that stands only by admitting lines is refused and the
 * reader told why. See {@link gate}.
 *
 * `StringId` is the widget's own union; the pipeline widens `t` to the engine
 * set it reads itself, which every proof type's `strings.ts` spreads in
 * (`tests/exercise-strings.test.ts` pins that, since the widening would
 * otherwise let a type drop the spread and fall back to English unnoticed).
 */
export abstract class ProofExerciseElement<
  StringId extends string,
> extends CarnapExerciseElement<StringId | ProofEngineStringId> {
  /** The certificate the last compile produced, base64; empty until then. */
  protected mmb = "";
  /** The exercise's `allow-sorry`: an admitted line is a warning, not an error. */
  protected allowSorry = false;
  /** Whether the last compile stood only by admitting lines. */
  protected admitted = false;
  /**
   * The shape of a rule a line did not fit, in this widget's idiom, and the
   * name the proof cites a rule by — set from the theory once it is known
   * ({@link readRules}), and read by {@link problemOf}.
   */
  private ruleShapes: RuleShapeReader = NO_RULE_SHAPES;
  private ruleNames: RuleNameReader = ENGINE_RULE_NAMES;

  /** Bumped by whatever makes a run in flight stale; a run compares its own. */
  private compileToken = 0;
  private debounceHandle: ReturnType<typeof setTimeout> | null = null;
  /** The compile now running, if any — what a submit waits on. */
  private inFlight: Promise<void> | null = null;

  /**
   * Gather the current proof and the theory it compiles against, hand them to
   * {@link runCompiler}, and show what came back. Run only through the
   * pipeline — the debounce, or a submit settling it.
   */
  protected abstract compile(): Promise<void>;

  /** A proof checks itself as it is typed: the mark is its compile. */
  protected override get gradesLocally(): boolean {
    return true;
  }

  /** The certificate is compiled from the proof, not typed by the reader. */
  protected override authoredAnswer(): string {
    return JSON.stringify(withoutCertificate(this.getAnswer()));
  }

  /** A widget taken out of the page has nothing left to check. */
  disconnectedCallback(): void {
    this.clearDebounce();
  }

  /**
   * The proof changed under the last verdict: whatever a submit was held
   * for, whatever the status line said, whether lines were admitted, and the
   * certificate were all about the old one. Before `syncAnswer`, so the
   * answer never carries a certificate for text it no longer holds.
   */
  protected forgetVerdict(): void {
    this.dropHold();
    this.admitted = false;
    this.mmb = "";
    this.setCheckStatus("");
  }

  /**
   * Compile once the edits pause. Supersedes a run in flight: its verdict was
   * for the text before this edit, and landing it now would show that
   * text's mark — and, in the CodeMirror widgets, mirror that text into the
   * answer — over the newer one until the next run corrected it.
   */
  protected scheduleCompile(): void {
    this.clearDebounce();
    this.compileToken += 1;
    this.debounceHandle = setTimeout(() => {
      this.debounceHandle = null;
      this.startCompile();
    }, DEBOUNCE_MS);
  }

  /**
   * There is nothing to compile — a playground with no line yet, a source the
   * translator could not read — so nothing pending or in flight may land.
   */
  protected cancelCompile(): void {
    this.clearDebounce();
    this.compileToken += 1;
  }

  /**
   * The submit gate. A compile still pending or running, or a certificate
   * still owed ({@link certify}), would leave this submission without its
   * certificate — and, with `allow-sorry`, without knowing whether it may go
   * at all — so it is settled first and the submit sent again. Then, outside an exam, a proof that stands only by admitting
   * lines is held back and the reader told why: it would score nothing, and
   * the point of allowing `sorry!` was to let them see the rest check, not to
   * hand in the gaps. On an exam it goes as it stands, for nothing.
   *
   * Registered by the subclass once its editor is up, through `gateSubmit`.
   */
  protected gate(event: Event): void {
    const settling = this.settleCompile() ?? this.certify();
    if (settling !== null) {
      this.holdSubmit(event, settling);
      return;
    }
    if (this.admitted && !this.exam) {
      event.preventDefault();
      this.setCheckStatus(
        this.t(
          "A proof with lines admitted with sorry! cannot be submitted.",
        ),
      );
    }
  }

  /**
   * What the status line says of a proof that stands only by admitting lines:
   * that the rest checks, and what the admissions cost here. Detail, so
   * withheld under `terse` and `none` like the problems beside it; empty for
   * any other proof, which clears the line.
   */
  protected admittedStatus(): string {
    if (!this.admitted || !this.showsDetail) {
      return "";
    }
    return this.t(
      this.exam
        ? "Every other line checks; lines admitted with sorry! do not score."
        : "Every other line checks; a proof with lines admitted with sorry! cannot be submitted.",
    );
  }

  /**
   * A playground's goal row: "Proves" and the statement the proof makes, or,
   * while it makes none — empty, or not yet one derivation whose conclusion
   * can be read — a prompt to write one (gh #39).
   */
  protected playgroundGoalRow(
    source: ProofText | null,
    goal: PlaygroundGoal | null,
  ): ProofGoalRow {
    return goal === null
      ? { label: this.t("Enter a proof"), statement: "" }
      : {
          label: this.t("Proves"),
          statement: playgroundGoalText(source, goal),
        };
  }

  /**
   * Read the rules' shapes and names from the frozen theory text, drawing a
   * shape in `style` and naming a rule as the proof cites it.
   */
  protected readRules(
    source: ProofText | null | undefined,
    style: RuleShapeStyle,
    naming: RuleNaming = "alias",
  ): void {
    this.ruleShapes = ruleShapeReader(source, style, naming);
    this.ruleNames = ruleNameReader(source, naming);
  }

  /**
   * What a compiler problem says, and — where the line did not fit the rule
   * it cited — that rule's shape, so the reader can see what the rule wanted
   * (gh #36).
   *
   * The errors students meet are worded here, by the engine's code, in the
   * student's terms: what is wrong, on the line it is about, naming the rule
   * as the proof cites it, quoting no formula (#394). The engine's own
   * headline is for the rest — or `fallback`, where it has none — since a
   * code it has not been seen to raise for a student has no wording to
   * check.
   */
  protected problemOf(
    problem: CompileDiagnostic,
    fallback: string,
  ): ProblemText {
    const shape =
      problem.rule !== undefined && isRuleMisfit(problem)
        ? this.ruleShapes(problem.rule)
        : null;
    const rule =
      problem.rule === undefined ? undefined : this.ruleNames(problem.rule);
    // Which box the match broke at (#407), marked in the shape.
    const mismatch =
      shape !== null &&
      problem.rule !== undefined &&
      problem.clash !== undefined
        ? {
            mismatch: {
              at: problem.clash,
              note: this.t("(does not match)"),
              rule: problem.rule,
            },
          }
        : {};
    const said = (message: string): ProblemText => ({
      message,
      shape,
      ...mismatch,
    });

    switch (problem.error) {
      case "RefCountMismatch":
        if (rule !== undefined) {
          return said(
            this.t("{rule} takes a different number of premises.", { rule }),
          );
        }
        break;
      case "RecoverConflict":
      case "RecoverHoleNotFound":
      case "UnifyMismatch":
        if (rule !== undefined) {
          return said(this.t("This does not follow by {rule}.", { rule }));
        }
        break;
      case "AlphaRewriteSearchFailed":
      case "DepViolation":
        if (rule !== undefined && problem.name !== undefined) {
          const [before, after] = splitAtValue(
            this.t("The name {name} does not meet {rule}'s restriction.", {
              name: VALUE,
              rule,
            }),
          );
          return {
            message: `${before}${problem.name}${after}`,
            name: { at: before.length, text: problem.name },
            shape,
            ...mismatch,
          };
        }
        break;
      case "SorryLine":
        // Only where it is an error: under `allow-sorry` the admission is a
        // warning, and the status line already says what it costs.
        if (problem.severity === "error") {
          return said(this.t("This exercise does not allow sorry!."));
        }
        break;
    }

    return said(problem.message ?? fallback);
  }

  /**
   * Whether the student has written anything: a step, a node, a formula. What
   * tells an untouched proof, whose mark is `idle` like every other type's on
   * the page, from one begun, whose mark is `unfinished` until it is right.
   * Each format counts its own way; a starter the author wrote counts. The
   * five proof editors answer it; the truth tree, which sets its marks by
   * its own rules (#453), never asks.
   */
  protected hasWrittenWork(): boolean {
    return false;
  }

  /**
   * The mark for work that is not right yet (#551): `unfinished` once anything
   * is written, `idle` before. It does not depend on whether the work has a
   * mistake in it, which the lines and nodes already say: a mark that turned
   * from dots to an empty ring with every mistake, and back with every fix,
   * would flicker through an edit and repeat what the squiggles show. So it
   * says nothing about correctness and stands under `terse` too; `none`
   * clamps it to `idle` in `setMark`, as it does every claim.
   */
  protected notYetMark(): CorrectnessMarkState {
    return this.hasWrittenWork() ? "unfinished" : "idle";
  }

  /** The mark a compile earns: a check for a certificate, else not yet. */
  protected verdictMark(verdict: CompileVerdict): CorrectnessMarkState {
    return verdict.certificate !== null ? "ok" : this.notYetMark();
  }

  /** The compile's problems a widget draws: all but the unfinished ones. */
  protected drawnProblems(
    problems: readonly CompileDiagnostic[],
  ): readonly CompileDiagnostic[] {
    return problems.filter((problem) => !isUnfinished(problem));
  }

  /** A rule as the proof cites it: the theory's alias for an axiom. */
  protected ruleName(rule: string): string {
    return this.ruleNames(rule);
  }

  /**
   * Whether the run in hand is still the current one, for a {@link compile}
   * that awaits work of its own beside {@link runCompiler}: taken before
   * that work, it turns false once an edit supersedes the run (and once
   * `runCompiler` starts a run of its own, so take it again after one).
   */
  protected currentRun(): () => boolean {
    const token = this.compileToken;
    return () => token === this.compileToken;
  }

  /**
   * Run the engine over `proof` against `mm0`, from inside {@link compile}.
   *
   * This run is the current one from here on — a run still in flight from an
   * earlier edit is superseded — and stays so until an edit supersedes it in
   * turn while the engine loads, in which case `null` comes back and the
   * caller shows nothing. The compile itself is synchronous, so once the
   * engine is in hand nothing can intervene. On a verdict the certificate
   * and the admitted flag are taken up here, since every widget keeps them
   * the same way; what to show for it is the caller's.
   */
  protected async runCompiler(
    mm0: string,
    proof: string,
  ): Promise<CompileRun | null> {
    const token = ++this.compileToken;

    let compiler: LoadedCompiler;
    try {
      compiler = await loadProofCompiler();
    } catch {
      return token === this.compileToken ? { kind: "unavailable" } : null;
    }
    if (token !== this.compileToken) {
      return null;
    }

    let result: CompileResult;
    try {
      result = compiler.compile(mm0, proof);
    } catch {
      this.mmb = "";
      return { kind: "unreadable" };
    }

    const verdict = readCompileResult(result, {
      allowSorry: this.allowSorry,
    });
    this.admitted = verdict.admitted;
    this.mmb =
      verdict.certificate === null ? "" : bytesToBase64(verdict.certificate);
    return { kind: "verdict", verdict };
  }

  /**
   * Make the certificate the answer still owes, if the last compile left one
   * to be made at submit; the promise to wait on, or null if none is owed.
   * A widget whose verdict comes from one compile and its certificate from
   * another defers the second this way, so typing pays only for the first.
   */
  protected certify(): Promise<void> | null {
    return null;
  }

  /** Run a pending compile now, and wait for it, if one is due. */
  protected async settled(): Promise<void> {
    await this.settleCompile();
  }

  /** Run a pending compile now; the promise to wait on, or null if settled. */
  private settleCompile(): Promise<void> | null {
    if (this.debounceHandle !== null) {
      this.clearDebounce();
      this.startCompile();
    }
    return this.inFlight;
  }

  private startCompile(): void {
    const run = this.compile().finally(() => {
      if (this.inFlight === run) {
        this.inFlight = null;
      }
    });
    this.inFlight = run;
  }

  private clearDebounce(): void {
    if (this.debounceHandle !== null) {
      clearTimeout(this.debounceHandle);
      this.debounceHandle = null;
    }
  }
}
