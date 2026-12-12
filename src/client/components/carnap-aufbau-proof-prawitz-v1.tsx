/** @jsxImportSource preact */
/**
 * `<carnap-aufbau-proof-prawitz>` — the interactive *Prawitz* proof editor.
 *
 * Prawitz trees are built **top-down**: the student starts free-standing
 * assumptions, then derives downward — select one or more trees and apply a
 * rule *below* them, turning the selected roots into the premises of a new
 * conclusion. The workspace is therefore a **forest** of independent subtrees
 * (unlike the goal-rooted tree editor, which only grows upward), and the
 * exercise is done when the forest has joined into a single tree whose root is
 * the goal. Backward growth is still available — a premise or assumption can
 * be added *above* a derived node — so a student may also meet in the middle.
 *
 * Discharge is marked exactly as the textbook writes it: an assumption leaf
 * carries a label field (`[A]¹`) and a rule node a discharge field (the `¹`
 * beside the inference line); typing the same label in both is the whole
 * gesture. Because rules are order-sensitive, **selection order is premise
 * order** when applying a rule below — multi-selected roots show their ordinal.
 *
 * The editable document (`{ trees, selected }`) is an *immutable* value driven
 * by a pure reducer, so a re-render is `render(view(doc), mount)` and
 * structural edits (apply/delete, undo/redo) never poke the DOM by hand. Only
 * the contenteditable text fields are *uncontrolled* — Preact renders each once
 * (keyed by node id) and never rewrites its text while it is focused, so the
 * caret survives typing. Preact is used only on the interactive path; on review
 * pages the module still just registers the ProofML elements and no island
 * mounts.
 *
 * Once the forest is a single tree, every edit translates it (`prawitzToAuf`:
 * discharge labels → boxes → dependency sequent contexts) and compiles the `.auf`
 * against the frozen theory with the lazily-loaded `@aufbau/compiler`; the
 * answer mirrored into the form is `{ mmb, proofText, tree }`. As with the
 * sibling types the MMB is the certificate and the worker is the arbiter — the
 * compiler here is an untrusted convenience. A compiler diagnostic (a UTF-8
 * byte span into the translated text) is mapped back through the translator's
 * line map onto the tree node that produced the offending line; the
 * translator's own structural diagnostics (a discharge mark with no matching
 * assumption, mixed formulas under one mark) surface the same way. The
 * debounce, the superseding compile, the certificate and the submit gate are
 * `./proof-element.ts`, shared with the other three.
 */

import { render } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { CorrectnessMarkState } from "../../worker/exercise-kit/correctness-mark";
import type {
  NodeFormulaProblem,
  NodeRuleProblem,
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
import type { ProofGoalRow } from "../../worker/exercise-kit/proof/goal-row";
import type { PlaygroundGoal } from "../../worker/exercise-kit/proof/playground";
import {
  playgroundGoal,
  playgroundTheoryText,
} from "../../worker/exercise-kit/proof/playground";
import { undoKey } from "../../worker/exercise-kit/shortcut-keys";
import type { AufbauProofPrawitzStringId } from "../../worker/exercises/aufbau-proof-prawitz/strings";
import type { PrawitzDiagnostic } from "../../worker/exercises/aufbau-proof-prawitz/translate";
import {
  prawitzStarter,
  prawitzToAuf,
} from "../../worker/exercises/aufbau-proof-prawitz/translate";
import {
  DEFAULT_ASSUMPTION_RULE,
  DEFAULT_CONTEXT_SYMBOL,
  DEFAULT_SEQUENT_SYMBOL,
  isAufbauProofPrawitzPublicData,
  type PrawitzProofNode,
} from "../../worker/exercises/aufbau-proof-prawitz/types";
import { byteToCharIndex, type CompileDiagnostic } from "../proof-compiler";
import { register } from "./base";
import shadowStyles from "./carnap-aufbau-proof-prawitz-v1.css" with {
  type: "text",
};
import { mountCopySource } from "./copy-source";
import { mountHelp, openHelpDialog } from "./help-dialog";
import {
  mountAnnouncer,
  PinnedProblem,
  problemNoteId,
  problemStep,
  stepToProblem,
} from "./problem-keys";
import { mountProblemLine } from "./problem-line";
import { ProblemNote, problemPartId } from "./problem-note";
import { mountProblemPopup } from "./problem-popup";
import { ProofExerciseElement } from "./proof-element";
import {
  type NodeProblems,
  type ProblemText,
  plainProblem,
  problemsText,
} from "./proof-problem";
import { pageShortcutKey, pageShortcutRows } from "./shortcut-keys";
import { mountShowSource, SHOW_SOURCE_KEYS } from "./show-source";
import {
  FORMULA_FIELD_ATTRIBUTE,
  mountTidyFormula,
  TIDY_FORMULA_KEYS,
} from "./tidy-formula";
import { ToolbarIcon } from "./toolbar-icon";
import { TOOLBAR_STYLES, type ToolbarIconName } from "./toolbar-icons";
import "../vendor/proofml.mjs";

declare module "preact" {
  // A `namespace`, because that is the shape Preact declares JSX as and
  // module augmentation has to match it.
  namespace JSX {
    interface IntrinsicElements {
      "proof-forest": JSX.HTMLAttributes<HTMLElement>;
      "proof-inference": JSX.HTMLAttributes<HTMLElement>;
      "proof-proposition": JSX.HTMLAttributes<HTMLElement>;
      "proof-tree": JSX.HTMLAttributes<HTMLElement>;
    }
  }
}

const HISTORY_LIMIT = 100;

type Translate = (
  id: AufbauProofPrawitzStringId,
  values?: Readonly<Record<string, number | string>>,
) => string;

function isPrawitzProofNode(value: unknown): value is PrawitzProofNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { formula?: unknown }).formula === "string" &&
    typeof (value as { rule?: unknown }).rule === "string" &&
    Array.isArray((value as { premises?: unknown }).premises)
  );
}

// ---------------------------------------------------------------------------
// The editable document: an immutable forest plus the ordered selection.
// ---------------------------------------------------------------------------

/**
 * Immutable editing node. An assumption is *structural* here (`isAssumption`)
 * rather than "rule text happens to equal the assumption axiom" — the student
 * never types `ax`; serialization writes the exercise's assumption rule in.
 * `discharge` is the raw text of the marks field (`"1, 2"`); it splits on
 * serialize so the field can be uncontrolled.
 */
interface PNode {
  readonly discharge: string;
  readonly formula: string;
  readonly id: string;
  readonly isAssumption: boolean;
  readonly label: string;
  readonly premises: readonly PNode[];
  readonly rule: string;
}

interface Doc {
  /** The forest, left to right. */
  readonly trees: readonly PNode[];
  /** Ordered multi-selection: order = premise order for Apply rule below. */
  readonly selected: readonly string[];
}

/** Transient compile feedback — derived, never part of the undoable document. */
interface Status {
  readonly mark: CorrectnessMarkState;
  readonly markTitle: string;
  readonly nodeErrors: NodeProblems;
}

type Action =
  | {
      readonly type: "select";
      readonly id: string;
      readonly additive: boolean;
    }
  | {
      readonly type: "setFormula";
      readonly id: string;
      readonly text: string;
    }
  | { readonly type: "setRule"; readonly id: string; readonly text: string }
  | { readonly type: "setLabel"; readonly id: string; readonly text: string }
  | {
      readonly type: "setDischarge";
      readonly id: string;
      readonly text: string;
    }
  | { readonly type: "addAssumption" }
  | { readonly type: "applyBelow" }
  | { readonly type: "addAbove"; readonly assumption: boolean }
  | { readonly type: "delete" };

let idCounter = 0;
function uid(): string {
  idCounter += 1;
  return `n${idCounter}`;
}

/**
 * Rebuild an editing tree from a serialized (prior-answer) tree, minting a
 * *fresh* id for every node rather than trusting the stored ones — ids are
 * ephemeral editing handles, and re-minting keeps the whole-document invariant
 * that every id is unique and drawn from the monotonic counter (the same
 * restored-id collision the tree editor fixed at `09c029f`).
 */
function deserialize(node: PrawitzProofNode, assumptionRule: string): PNode {
  const isAssumption = node.rule === assumptionRule;
  return {
    discharge: (node.discharge ?? []).join(", "),
    formula: node.formula,
    id: uid(),
    isAssumption,
    label: node.label ?? "",
    premises: isAssumption
      ? []
      : node.premises.map((premise) => deserialize(premise, assumptionRule)),
    rule: isAssumption ? "" : node.rule,
  };
}

function serialize(node: PNode, assumptionRule: string): PrawitzProofNode {
  if (node.isAssumption) {
    const label = node.label.trim();
    return {
      formula: node.formula,
      id: node.id,
      ...(label.length === 0 ? {} : { label }),
      premises: [],
      rule: assumptionRule,
    };
  }
  const marks = node.discharge
    .split(/[\s,]+/)
    .map((mark) => mark.trim())
    .filter((mark) => mark.length > 0);
  return {
    ...(marks.length === 0 ? {} : { discharge: marks }),
    formula: node.formula,
    id: node.id,
    premises: node.premises.map((premise) =>
      serialize(premise, assumptionRule),
    ),
    rule: node.rule,
  };
}

/** Find a node anywhere in the forest, with its parent id and root index. */
function locate(
  trees: readonly PNode[],
  id: string,
): { node: PNode; parentId: string | null; rootIndex: number } | null {
  function walk(
    node: PNode,
    parentId: string | null,
    rootIndex: number,
  ): { node: PNode; parentId: string | null; rootIndex: number } | null {
    if (node.id === id) {
      return { node, parentId, rootIndex };
    }
    for (const child of node.premises) {
      const found = walk(child, node.id, rootIndex);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  for (const [index, tree] of trees.entries()) {
    const found = walk(tree, null, index);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** Structural-sharing node replacement across the whole forest. */
function replaceNode(
  trees: readonly PNode[],
  id: string,
  fn: (node: PNode) => PNode,
): readonly PNode[] {
  function inTree(node: PNode): PNode {
    if (node.id === id) {
      return fn(node);
    }
    let changed = false;
    const premises = node.premises.map((child) => {
      const next = inTree(child);
      if (next !== child) {
        changed = true;
      }
      return next;
    });
    return changed ? { ...node, premises } : node;
  }
  let changed = false;
  const next = trees.map((tree) => {
    const replaced = inTree(tree);
    if (replaced !== tree) {
      changed = true;
    }
    return replaced;
  });
  return changed ? next : trees;
}

function newAssumption(): PNode {
  return {
    discharge: "",
    formula: "",
    id: uid(),
    isAssumption: true,
    label: "",
    premises: [],
    rule: "",
  };
}

/**
 * The tree an emptied workspace serializes as — a constant, not a fresh
 * `newAssumption()`. Reading the answer must not change it, and minting an id
 * per read made two consecutive reads of an untouched workspace differ, which
 * the unsaved-work flag has no way to read as anything but an edit. The id is
 * outside the counter's range and is re-minted on restore anyway.
 */
const EMPTY_TREE: PNode = {
  discharge: "",
  formula: "",
  id: "n0",
  isAssumption: true,
  label: "",
  premises: [],
  rule: "",
};

function newDerived(premises: readonly PNode[]): PNode {
  return {
    discharge: "",
    formula: "",
    id: uid(),
    isAssumption: false,
    label: "",
    premises,
    rule: "",
  };
}

/**
 * Can a premise go above this line? Any derived line, and an unlabelled
 * assumption, which `addAbove` turns into a derived line — so a proof can be
 * grown upward from the blank workspace's one assumption, as it can in the
 * tree editor. A labelled assumption is refused: the label names a discharge
 * the student has set up, and a derived line has nowhere to carry it.
 */
function canGrowAbove(node: PNode): boolean {
  return !node.isAssumption || node.label.trim().length === 0;
}

/** Every selected id is the root of a forest tree (the applyBelow guard). */
function selectionIsRoots(doc: Doc): boolean {
  return (
    doc.selected.length > 0 &&
    doc.selected.every((id) => doc.trees.some((tree) => tree.id === id))
  );
}

/**
 * The undo key for an action, or null if the edit must stand alone in history.
 * Consecutive text edits to the *same* field share a key so a run of
 * keystrokes collapses into one undo step; structural edits never coalesce.
 */
function coalesceKeyFor(action: Action): string | null {
  switch (action.type) {
    case "setFormula":
    case "setRule":
    case "setLabel":
    case "setDischarge":
      return `${action.type}:${action.id}`;
    default:
      return null;
  }
}

function setText(
  doc: Doc,
  id: string,
  key: "formula" | "rule" | "label" | "discharge",
  text: string,
): Doc {
  const trees = replaceNode(doc.trees, id, (node) =>
    node[key] === text ? node : { ...node, [key]: text },
  );
  return trees === doc.trees ? doc : { ...doc, trees };
}

function docReducer(doc: Doc, action: Action): Doc {
  switch (action.type) {
    case "select": {
      if (!action.additive) {
        return doc.selected.length === 1 && doc.selected[0] === action.id
          ? doc
          : { ...doc, selected: [action.id] };
      }
      const selected = doc.selected.includes(action.id)
        ? doc.selected.filter((id) => id !== action.id)
        : [...doc.selected, action.id];
      return { ...doc, selected };
    }

    case "setFormula":
      return setText(doc, action.id, "formula", action.text);
    case "setRule":
      return setText(doc, action.id, "rule", action.text);
    case "setLabel":
      return setText(doc, action.id, "label", action.text);
    case "setDischarge":
      return setText(doc, action.id, "discharge", action.text);

    case "addAssumption": {
      const leaf = newAssumption();
      return { selected: [leaf.id], trees: [...doc.trees, leaf] };
    }

    case "applyBelow": {
      if (!selectionIsRoots(doc)) {
        return doc;
      }
      // Premises in *selection* order — rules are order-sensitive — while the
      // new tree takes the leftmost selected root's place in the forest.
      const premises = doc.selected.map(
        (id) => doc.trees.find((tree) => tree.id === id) as PNode,
      );
      const conclusion = newDerived(premises);
      const at = Math.min(
        ...doc.selected.map((id) =>
          doc.trees.findIndex((tree) => tree.id === id),
        ),
      );
      const trees: PNode[] = [];
      for (const [index, tree] of doc.trees.entries()) {
        if (index === at) {
          trees.push(conclusion);
        }
        if (!doc.selected.includes(tree.id)) {
          trees.push(tree);
        }
      }
      return { selected: [conclusion.id], trees };
    }

    case "addAbove": {
      const id = doc.selected.length === 1 ? doc.selected[0] : undefined;
      const located = id === undefined ? null : locate(doc.trees, id);
      if (located === null || !canGrowAbove(located.node)) {
        return doc;
      }
      const child = action.assumption ? newAssumption() : newDerived([]);
      // An assumption grown above becomes a derived line — the conclusion of
      // the inference its new premise begins — which is what deleting a
      // derived line undoes. Nothing else changes: an unlabelled assumption
      // has an empty rule and discharge already.
      const trees = replaceNode(doc.trees, located.node.id, (node) => ({
        ...node,
        isAssumption: false,
        premises: [...node.premises, child],
      }));
      // Selection stays on the parent so repeated adds stack siblings in place.
      return { ...doc, trees };
    }

    case "delete": {
      const id = doc.selected.length === 1 ? doc.selected[0] : undefined;
      const located = id === undefined ? null : locate(doc.trees, id);
      if (located === null) {
        return doc;
      }
      // Deleting a derived node is the inverse of applyBelow: its premises are
      // promoted into its place (spliced into the parent, or freed back into
      // the forest). Deleting an assumption just removes the leaf.
      const promoted = located.node.premises;
      if (located.parentId === null) {
        const trees = doc.trees.flatMap((tree) =>
          tree.id === located.node.id ? [...promoted] : [tree],
        );
        const next =
          promoted[0] ?? doc.trees.find((t) => t.id !== located.node.id);
        return { selected: next === undefined ? [] : [next.id], trees };
      }
      const trees = replaceNode(doc.trees, located.parentId, (node) => ({
        ...node,
        premises: node.premises.flatMap((child) =>
          child.id === located.node.id ? [...promoted] : [child],
        ),
      }));
      return { selected: [located.parentId], trees };
    }
  }
}

// ---------------------------------------------------------------------------
// Presentation (Preact).
// ---------------------------------------------------------------------------

const SHADOW_STYLES = [shadowStyles, goalStyles, TOOLBAR_STYLES].join("\n");

/**
 * What the `(?)` in the toolbar opens: how the workspace works, and every key it
 * binds. Nothing of this is on the page — the button is the whole affordance —
 * so the table has to be complete, and it is the only place a reader learns that
 * the arrows move without disturbing the ticks.
 *
 * The toolbar buttons name their own keys in their tooltips, so the rows here
 * are the ones with no button: navigation, ticking, and the four fields.
 *
 * The key glyphs are literals — `Enter` is what is printed on the key — while
 * the actions are string ids, so `tsc` rejects a row the server never sent text
 * for. The rows marked `problems` are left out where feedback withholds the
 * problems they step between.
 */
const SHORTCUTS: readonly {
  readonly action: AufbauProofPrawitzStringId;
  readonly icon?: ToolbarIconName;
  readonly keys: readonly string[];
  readonly problems?: true;
  /** Listed only where the theory's language reads the formulas. */
  readonly tidies?: true;
}[] = [
  {
    action: "Move between lines, leaving the ticks alone",
    keys: ["↑", "↓", "←", "→"],
  },
  { action: "Tick or untick the line", keys: ["Space"] },
  { action: "Edit the line's formula", keys: ["Enter"] },
  { action: "Edit the line's rule", keys: ["r"] },
  // One row, because one key: a line has a label or discharge marks, never
  // both. See the `l` case in `onTreeKeyDown`.
  { action: "Edit the line's label or discharge marks", keys: ["l"] },
  { action: "Leave the field and go back to the line", keys: ["Esc"] },
  { action: "New assumption", icon: "new-assumption", keys: ["a"] },
  { action: "Apply rule below", icon: "apply-below", keys: ["b"] },
  { action: "Add premise above", icon: "add-above", keys: ["p"] },
  {
    action: "Add assumption above",
    icon: "add-assumption-above",
    keys: ["h"],
  },
  {
    action: "Delete the line and move its premises down to the focused row",
    icon: "delete",
    keys: ["Del"],
  },
  { action: "Undo", icon: "undo", keys: ["Ctrl-Z"] },
  { action: "Redo", icon: "redo", keys: ["Ctrl-Y"] },
  { action: "Go to the next error", keys: ["F8"], problems: true },
  {
    action: "Go to the previous error",
    keys: ["Shift-F8"],
    problems: true,
  },
  {
    action: "Rewrite the formula in the book's symbols",
    keys: TIDY_FORMULA_KEYS,
    tidies: true,
  },
  { action: "Open this help", keys: ["?"] },
  { action: "Show your work as source", keys: SHOW_SOURCE_KEYS },
];

const INTRO_IDS: readonly AufbauProofPrawitzStringId[] = [
  "Every proof starts from assumptions. New assumption puts one in the workspace; the goal is a single tree whose bottom line is what you were asked to prove.",
  "To apply a rule, tick the dot under each premise in the order the rule takes them, then Apply rule below. The ticked trees become the premises of one new line.",
  "To discharge an assumption, give it a label and write the same label on the rule that discharges it. Both boxes appear on a line once it is selected.",
  "Add premise above grows a line upward instead. On an assumption it makes the assumption a derived line; a labelled assumption stays as it is, since its label names a discharge.",
  "The mark beside the Submit button shows whether the proof checks. A line with an error is underlined. Hover it to read what is wrong, or press F8 to go to it: the error then stays below the proof while you fix it.",
];

/**
 * An *uncontrolled* contenteditable field (see the tree editor for the caret
 * rationale). Attribute changes (selection, error, empty state) re-render
 * freely; the text is written only when unfocused.
 */
function EditableField(props: {
  readonly ariaLabel?: string;
  readonly className: string;
  /** Whether it holds a formula, which Shift-Alt-F rewrites (`tidy-formula.ts`). */
  readonly formula?: boolean;
  /** The hidden note saying this field's problem, when it has one. */
  readonly describedBy?: string | undefined;
  readonly error?: string | undefined;
  readonly onInput: (text: string) => void;
  readonly onSelect: () => void;
  /** The part of the note drawing `error` (`problemPartId`), which the hover
   *  popup shows — a rule's shape as boxes — rather than its text. */
  readonly problemNote?: string | undefined;
  readonly selected: boolean;
  readonly value: string;
}): preact.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (
      el !== null &&
      el.textContent !== props.value &&
      document.activeElement !== el
    ) {
      el.textContent = props.value;
    }
  }, [props.value]);

  const classes = [
    props.className,
    props.selected ? "is-selected" : "",
    props.value.trim().length === 0 ? "is-empty" : "",
    props.error !== undefined ? "is-error" : "",
  ]
    .filter((cls) => cls.length > 0)
    .join(" ");

  return (
    // `contentEditable` makes an editable field of this span — the `textbox`
    // role it declares is the role a contenteditable plays anyway, and it is
    // what lets `aria-label` name the label/discharge superscript fields. An
    // <input> could not sit inline inside a ProofML proposition, render the
    // Fira Code ligatures, or keep the uncontrolled-caret behaviour. The
    // onFocus select is for programmatic entry (Enter / r): editing a field
    // makes its line the current one. A click already selected through the
    // treeitem's pointerdown; ctrl-click never reaches focus at all (that
    // handler preventDefaults it), so the toggle stands alone.
    // biome-ignore lint/a11y/useSemanticElements: see above.
    <span
      ref={ref}
      aria-describedby={props.describedBy}
      aria-invalid={props.error !== undefined ? true : undefined}
      aria-label={props.ariaLabel}
      class={classes}
      // Plain text only: copying a node puts its full markup on the clipboard,
      // and a rich paste would nest node spans inside the field — the model
      // reads textContent so it would never notice, but the stray elements
      // break the selection ring.
      contentEditable="plaintext-only"
      {...(props.formula === true ? { [FORMULA_FIELD_ATTRIBUTE]: "" } : {})}
      onFocus={props.onSelect}
      onInput={(event) =>
        props.onInput(event.currentTarget.textContent ?? "")
      }
      role="textbox"
      spellcheck={false}
      // Kept out of the tab order: the enclosing treeitem carries the roving
      // focus; a field is entered by click or by a shortcut on its node.
      tabIndex={-1}
      // For the mouse: the problem popup floats it on hover. A screen reader
      // hears the same text through the line's note.
      data-problem={props.error}
      data-problem-note={props.problemNote}
    />
  );
}

function NodeView(props: {
  readonly dispatch: (action: Action) => void;
  /** The node holding the roving tabindex — follows focus, not selection. */
  readonly focusId: string | undefined;
  readonly node: PNode;
  readonly nodeErrors: NodeProblems;
  readonly onFocusItem: (id: string) => void;
  readonly onNodeKeyDown: (event: KeyboardEvent, id: string) => void;
  readonly onSelect: (id: string, additive: boolean) => void;
  readonly registerNode: (id: string, el: HTMLElement | null) => void;
  readonly selected: readonly string[];
  readonly t: Translate;
}): preact.JSX.Element {
  const { dispatch, focusId, node, nodeErrors, t } = props;
  const { onFocusItem, onNodeKeyDown, onSelect, registerNode, selected } =
    props;
  const isSelected = selected.includes(node.id);
  const select = (): void => onSelect(node.id, false);
  // The line's problem, in the note its treeitem is described by: the
  // treeitem is where the focus stands, not the field the squiggle is on.
  const errors = nodeErrors[node.id];
  const noteId = errors === undefined ? undefined : problemNoteId(node.id);
  const error = errors === undefined ? undefined : problemsText(errors);
  const bracketed = node.isAssumption && node.label.trim().length > 0;

  const treeClasses = [
    node.isAssumption ? "pz-assumption" : "",
    isSelected ? "pz-current" : "",
  ]
    .filter((cls) => cls.length > 0)
    .join(" ");

  return (
    // The ProofML elements are visual layout; role="presentation" on them (and
    // on proof-proposition below) keeps the ownership chain from the outer
    // role="tree" down to the treeitem spans transparent — axe does not treat
    // unknown custom elements as generic, so without it the tree appears to
    // own no treeitems at all (aria-required-children).
    <proof-tree
      class={treeClasses.length > 0 ? treeClasses : undefined}
      role="presentation"
    >
      {/* Every derived proposition keeps its forest, empty or not: ProofML
          draws the inference line off the forest's presence and restyles it on
          the forest's own child-change event (the tree editor's bar gotcha).
          An assumption leaf stays forest-less — no line above an assumption
          (the .pz-assumption rule suppresses ProofML's uninhabited-forest bar). */}
      {node.isAssumption ? null : (
        <proof-forest role="presentation">
          {node.premises.map((child) => (
            <NodeView
              key={child.id}
              dispatch={dispatch}
              focusId={focusId}
              node={child}
              nodeErrors={nodeErrors}
              onFocusItem={onFocusItem}
              onNodeKeyDown={onNodeKeyDown}
              onSelect={onSelect}
              registerNode={registerNode}
              selected={selected}
              t={t}
            />
          ))}
        </proof-forest>
      )}
      <proof-proposition role="presentation">
        <span
          aria-describedby={noteId}
          aria-selected={isSelected}
          class="pz-node"
          // Focus alone never changes the ticks — it only adopts the roving
          // tabindex. Arrow navigation and Tab-ing back into the workspace
          // move focus, and collapsing the selection on either would make a
          // keyboard multi-premise join impossible (Space could untick but
          // never accumulate). Selection changes by click, Space, the dots,
          // and the single-line shortcuts.
          onFocus={() => onFocusItem(node.id)}
          onKeyDown={(event) => {
            // Only navigate when the treeitem itself has focus; a key inside
            // an editable field must type, not move.
            if (event.target === event.currentTarget) {
              onNodeKeyDown(event, node.id);
            }
          }}
          onPointerDown={(event) => {
            // Ctrl/Cmd-click toggles the node in the ordered multi-selection;
            // preventDefault keeps the click from also focusing a field. A
            // plain click selects. Either way this one handler sees the whole
            // subtree of fields via bubbling.
            if (event.ctrlKey || event.metaKey) {
              event.preventDefault();
              onSelect(node.id, true);
            } else {
              onSelect(node.id, false);
            }
          }}
          ref={(el) => registerNode(node.id, el)}
          role="treeitem"
          tabIndex={focusId === node.id ? 0 : -1}
        >
          {bracketed ? <span class="pz-bracket">[</span> : null}
          <EditableField
            ariaLabel={t("Formula")}
            className="pz-edit"
            formula={true}
            describedBy={noteId}
            error={error}
            onInput={(text) =>
              dispatch({ id: node.id, text, type: "setFormula" })
            }
            onSelect={() => select()}
            problemNote={
              noteId === undefined
                ? undefined
                : problemPartId(noteId, "error")
            }
            selected={isSelected}
            value={node.formula}
          />
          {bracketed ? <span class="pz-bracket">]</span> : null}
          {node.isAssumption ? (
            <sup>
              <EditableField
                ariaLabel={t("Discharge label")}
                className="pz-edit pz-label pz-secondary"
                onInput={(text) =>
                  dispatch({ id: node.id, text, type: "setLabel" })
                }
                onSelect={() => select()}
                selected={false}
                value={node.label}
              />
            </sup>
          ) : null}
        </span>
        {/* Beside the treeitem rather than in it, where it would be read
            again as part of the line's name. */}
        {noteId === undefined || errors === undefined ? null : (
          <ProblemNote errors={errors} id={noteId} />
        )}
      </proof-proposition>
      {node.isAssumption ? null : (
        <proof-inference>
          <EditableField
            ariaLabel={t("Rule")}
            className="pz-edit pz-rule"
            onInput={(text) =>
              dispatch({ id: node.id, text, type: "setRule" })
            }
            onSelect={() => select()}
            selected={false}
            value={node.rule}
          />
          <sup>
            <EditableField
              ariaLabel={t("Discharged labels")}
              className="pz-edit pz-discharge pz-secondary"
              onInput={(text) =>
                dispatch({ id: node.id, text, type: "setDischarge" })
              }
              onSelect={() => select()}
              selected={false}
              value={node.discharge}
            />
          </sup>
        </proof-inference>
      )}
    </proof-tree>
  );
}

function Editor(props: {
  readonly canRedo: boolean;
  readonly canUndo: boolean;
  readonly dispatch: (action: Action) => void;
  readonly doc: Doc;
  /** Last focused node, or null before any focus; may no longer exist. */
  readonly focusedId: string | null;
  /** "Prove" and the fixed goal, or a playground's row, which follows the
   *  derivation. */
  readonly goalRow: ProofGoalRow;
  readonly onFocusItem: (id: string) => void;
  readonly onNodeKeyDown: (event: KeyboardEvent, id: string) => void;
  readonly onRedo: () => void;
  readonly onSelect: (id: string, additive: boolean) => void;
  /** An edit run from the toolbar: applies it and focuses the line it made. */
  readonly onToolbarEdit: (action: Action) => void;
  readonly onUndo: () => void;
  readonly registerNode: (id: string, el: HTMLElement | null) => void;
  readonly status: Status;
  readonly t: Translate;
}): preact.JSX.Element {
  const { canRedo, canUndo, dispatch, doc, focusedId, goalRow, t } = props;
  const { onFocusItem, onNodeKeyDown, onRedo, onSelect, onUndo } = props;
  const { onToolbarEdit, registerNode, status } = props;
  const single =
    doc.selected.length === 1
      ? locate(doc.trees, doc.selected[0] ?? "")
      : null;
  // Exactly one treeitem is tabbable: the last-focused node while it exists,
  // else the primary selection, else the first root — so Tab enters the tree
  // where the student left it even though focus and selection move apart.
  const focusId =
    focusedId !== null && locate(doc.trees, focusedId) !== null
      ? focusedId
      : (doc.selected[0] ?? doc.trees[0]?.id);
  const canApply = selectionIsRoots(doc);
  const canGrow = single !== null && canGrowAbove(single.node);
  const canDelete = single !== null;

  return (
    <>
      <div class="proof-goal">
        <span class="proof-goal-label">{goalRow.label}</span>{" "}
        <span class="proof-goal-statement">{goalRow.statement}</span>
      </div>
      {/* Icon-only: the name is the aria-label, the tooltip adds the key,
          and the help dialog's legend is where the glyphs are explained. See
          toolbar-icons.ts for why there are no words here. */}
      <div class="proof-toolbar pz-toolbar">
        <button
          aria-label={t("New assumption")}
          onClick={() => onToolbarEdit({ type: "addAssumption" })}
          title={t("New assumption (a)")}
          type="button"
        >
          <ToolbarIcon name="new-assumption" />
        </button>
        <button
          aria-label={t("Apply rule below")}
          disabled={!canApply}
          onClick={() => onToolbarEdit({ type: "applyBelow" })}
          title={t("Apply rule below (b)")}
          type="button"
        >
          <ToolbarIcon name="apply-below" />
        </button>
        <button
          aria-label={t("Add premise above")}
          disabled={!canGrow}
          onClick={() =>
            onToolbarEdit({ assumption: false, type: "addAbove" })
          }
          title={t("Add premise above (p)")}
          type="button"
        >
          <ToolbarIcon name="add-above" />
        </button>
        <button
          aria-label={t("Add assumption above")}
          disabled={!canGrow}
          onClick={() =>
            onToolbarEdit({ assumption: true, type: "addAbove" })
          }
          title={t("Add assumption above (h)")}
          type="button"
        >
          <ToolbarIcon name="add-assumption-above" />
        </button>
        <button
          aria-label={t("Delete")}
          disabled={!canDelete}
          onClick={() => onToolbarEdit({ type: "delete" })}
          title={t("Delete (Del)")}
          type="button"
        >
          <ToolbarIcon name="delete" />
        </button>
        <span aria-hidden="true" class="proof-toolbar-sep" />
        <button
          aria-label={t("Undo")}
          disabled={!canUndo}
          onClick={onUndo}
          title={t("Undo (Ctrl-Z)")}
          type="button"
        >
          <ToolbarIcon name="undo" />
        </button>
        <button
          aria-label={t("Redo")}
          disabled={!canRedo}
          onClick={onRedo}
          title={t("Redo (Ctrl-Y)")}
          type="button"
        >
          <ToolbarIcon name="redo" />
        </button>
      </div>
      {/* The tree semantics only apply while there is something in the tree:
          a role="tree" with no treeitems violates aria-required-children, and
          before the first New assumption the canvas is just empty space.
          Known, accepted axe finding while a tree exists: the rule and
          discharge textboxes sit beside the treeitems (in proof-inference,
          for the ProofML layout), so the tree "owns" textboxes, which the
          aria-required-children rule rejects; the entry is baselined in
          baseline.browser.json. The id is shadow-scoped and exists to keep
          that baseline fingerprint stable across locales. */}
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-label is only
          set while role="tree" is — both hang on the same condition, which the
          static check can't see. */}
      <div
        aria-label={
          doc.trees.length > 0 ? t("Prawitz proof workspace") : undefined
        }
        aria-multiselectable={doc.trees.length > 0 ? true : undefined}
        class="prawitz-canvas"
        id="pz-workspace"
        role={doc.trees.length > 0 ? "tree" : undefined}
      >
        {doc.trees.map((tree) => {
          const picked = doc.selected.indexOf(tree.id);
          return (
            // role="group": an allowed child of the tree that, unlike the
            // tree itself, may own anything — which is what makes the rule
            // and discharge textboxes (they sit in proof-inference, outside
            // any treeitem) and the premise dot legitimate here. The
            // treeitems' required tree ancestry still resolves through it.
            // biome-ignore lint/a11y/useSemanticElements: not a form grouping (no fieldset) — a tree-structure group inside role="tree".
            <div key={tree.id} class="pz-root" role="group">
              <NodeView
                dispatch={dispatch}
                focusId={focusId}
                node={tree}
                nodeErrors={status.nodeErrors}
                onFocusItem={onFocusItem}
                onNodeKeyDown={onNodeKeyDown}
                onSelect={onSelect}
                registerNode={registerNode}
                selected={doc.selected}
                t={t}
              />
              {/* The premise dot is what makes joining trees discoverable —
                  and tappable on touch devices, where Ctrl-click doesn't
                  exist: tick each premise in order, then Apply rule below.
                  Only shown once there is more than one tree; with a single
                  tree there is nothing to join, and the dot would be noise. */}
              {doc.trees.length > 1 ? (
                <button
                  aria-label={
                    picked >= 0
                      ? t("Premise {order}", { order: picked + 1 })
                      : t("Select")
                  }
                  aria-pressed={picked >= 0}
                  class="pz-pick"
                  onClick={() => onSelect(tree.id, true)}
                  title={
                    picked >= 0
                      ? t("Premise {order}", { order: picked + 1 })
                      : t("Select")
                  }
                  type="button"
                >
                  {picked >= 0 ? picked + 1 : ""}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// The custom element: owns the document, runs the compile side-effect, and
// mounts the Preact island into the server-rendered shadow root.
// ---------------------------------------------------------------------------

class AufbauProofPrawitz extends ProofExerciseElement<AufbauProofPrawitzStringId> {
  /** The frozen theory: the engine text with the goal appended and the
   *  readers' text with it beside, or bare for a playground until it has one. */
  private theory: {
    readonly mm0: string;
    readonly source: ProofText | null;
  } = {
    mm0: "",
    source: null,
  };
  /** A playground derives its goal from the root and its open assumptions;
   *  see `exercise-kit/proof/playground.ts`. */
  private playground = false;
  /** The goal the last translation derived (playground only). */
  private goal: PlaygroundGoal | null = null;
  /** What the next compile runs against; `null` when there is nothing to. */
  private compileMm0: string | null = null;
  /** Reads a node's text in the theory's language; passes it through where
   *  the exercise was frozen without one. See `exercise-kit/proof/formulas.ts`. */
  private readFormula: ProofFormulaReader = ENGINE_TEXT;
  /** Cited rule name to the engine's, from the theory's `@syntax alias` lines. */
  private readRule: ProofRuleReader = ENGINE_RULE;
  private goalName = "";
  private goalFormula = "";
  private assumptionRule = DEFAULT_ASSUMPTION_RULE;
  /** The theory's turnstile; artifacts compiled before `sequent=` existed have
   *  no `sequentSymbol`, so this default stands in for them. */
  private sequentSymbol = DEFAULT_SEQUENT_SYMBOL;
  /** The theory's context separator, on the same terms as `sequentSymbol`. */
  private contextSymbol = DEFAULT_CONTEXT_SYMBOL;
  private doc: Doc = { selected: [], trees: [] };
  private status: Status = { mark: "idle", markTitle: "", nodeErrors: {} };
  private readonly localize: Translate = (id, values) => this.t(id, values);
  private past: Doc[] = [];
  private future: Doc[] = [];
  private coalesceKey: string | null = null;
  private nodeRefs = new Map<string, HTMLElement>();
  /** Roving-tabindex position: the last node to hold real DOM focus. */
  private focusedId: string | null = null;
  private listeners = new AbortController();
  private mount: HTMLElement | null = null;
  /** What F8 says when moving focus cannot; `null` where feedback withholds
   *  the problems, and F8 with them. */
  private announce: ((text: string) => void) | null = null;
  /** Where F8 leaves the problem it went to; `null` on the same terms. */
  private pinned: PinnedProblem | null = null;
  /** Built once in {@link enhance}; see {@link showHelp} for where it lives. */
  private helpDialog: HTMLDialogElement | null = null;
  /** The author preview's "Copy as source"; `null` everywhere else. */
  private copySource: HTMLButtonElement | null = null;
  private proofText = "";
  private lineSpans: readonly { from: number; nodeId: string; to: number }[] =
    [];
  private structural: readonly PrawitzDiagnostic[] = [];
  /** Nodes the theory's language refused; empty where nothing reads them. */
  private formulaProblems: readonly NodeFormulaProblem[] = [];
  private ruleProblems: readonly NodeRuleProblem[] = [];

  protected enhance(): void {
    const root = this.shadowRoot;
    const data = this.publicData;

    if (
      root === null ||
      this.mode !== "answer" ||
      !isAufbauProofPrawitzPublicData(data)
    ) {
      return;
    }

    const theory = proofTheoryText(data);
    this.theory = theory;
    this.playground = data.playground === true;
    // No `allow-sorry` here, unlike the other three, so the shared gate's
    // refusal never fires: the engine's `sorry!` admits a leaf and takes no
    // premises, and a leaf in this widget has no dependency context, so it
    // could only ever prove a goal with no premises. Until the engine can
    // admit an inference, the attribute would promise what the widget cannot
    // deliver.
    this.allowSorry = false;
    this.readFormula = proofFormulaReader(
      theory.source,
      "sentence",
      data.goalName,
    );
    const tidy = proofFormulaTidier(theory.source, "sentence", data.goalName);
    this.readRule = proofRuleReader(theory.source);
    this.readRules(theory.source, "prawitz");
    this.goalName = data.goalName;
    this.goalFormula = data.goalFormula;
    this.assumptionRule = data.assumptionRule;
    if (typeof data.sequentSymbol === "string" && data.sequentSymbol !== "") {
      this.sequentSymbol = data.sequentSymbol;
    }
    if (typeof data.contextSymbol === "string" && data.contextSymbol !== "") {
      this.contextSymbol = data.contextSymbol;
    }

    const container = root.querySelector<HTMLElement>(".proof-prawitz");
    if (container === null) {
      return;
    }

    const style = document.createElement("style");
    style.textContent = SHADOW_STYLES;
    root.appendChild(style);

    // A restored submission wins; then an authored starter; otherwise the
    // workspace opens empty — the student builds top-down from assumptions, so
    // unlike the goal-rooted tree editor there is no seeded root. The goal
    // shows as the fixed target row.
    const prior = this.priorAnswer as { tree?: unknown } | null;
    if (prior !== null && isPrawitzProofNode(prior.tree)) {
      const model = deserialize(prior.tree, this.assumptionRule);
      this.doc = { selected: [model.id], trees: [model] };
    } else if (data.starterTree !== undefined) {
      const model = deserialize(data.starterTree, this.assumptionRule);
      this.doc = { selected: [model.id], trees: [model] };
    }

    container.removeAttribute("aria-busy");
    root.querySelector(".prawitz-canvas")?.remove();
    const actionsSlot = container.querySelector(
      'slot[name="exercise-actions"]',
    );
    this.mount = document.createElement("div");
    container.insertBefore(this.mount, actionsSlot);
    if (this.showsDetail) {
      this.announce = mountAnnouncer(container, actionsSlot);
      this.pinned = new PinnedProblem(
        root,
        mountProblemLine(root, container, actionsSlot),
        (index, count) => this.t("{index} of {count}", { count, index }),
      );
    }
    mountProblemPopup(root, container, this.listeners.signal);
    this.rerender();

    container.addEventListener("keydown", (event) => this.onKeyDown(event), {
      signal: this.listeners.signal,
    });

    // A sibling of the fieldset, not a child of it — the listener just above
    // would otherwise see a Ctrl-Z typed while the help is open and undo the
    // proof behind it. Outside the container it also keeps the dialog's own
    // Escape away from the "step out of the field" branch.
    //
    // The `(?)` that opens it goes in the exercise's action bar, in light DOM —
    // one place for every type, and out of reach of the island's rerenders, so
    // focus can be handed back to the very button that was pressed.
    this.helpDialog = mountHelp(
      this,
      root,
      this.t("Usage and keyboard shortcuts"),
      {
        close: this.t("Close help"),
        intro: INTRO_IDS.map((id) => this.t(id)),
        keyboard: this.t("Keyboard"),
        shortcuts: pageShortcutRows(
          SHORTCUTS.filter(
            (shortcut) =>
              (shortcut.problems !== true || this.showsDetail) &&
              (shortcut.tidies !== true || tidy !== null),
          ).map((shortcut) => ({
            action: this.t(shortcut.action),
            keys: shortcut.keys,
            ...(shortcut.icon === undefined ? {} : { icon: shortcut.icon }),
          })),
        ),
        title: this.t("Using the Prawitz proof editor"),
      },
    );
    // In the author preview, the tree as it stands can be taken back to the
    // lesson as its starter. A starter is one tree, so the button is held
    // while the forest is in pieces (see `onModelChanged`).
    this.copySource = mountCopySource(
      this,
      { copied: this.t("Copied."), label: this.t("Copy as source") },
      () => this.starter(),
    );
    // Shift-Alt-F in a formula field rewrites it in the book's symbols.
    if (tidy !== null) {
      mountTidyFormula(this, tidy);
    }
    // And on any form, Ctrl-? shows it.
    mountShowSource(
      this,
      root,
      (id) => this.t(id),
      () => this.starter(),
      this.t("The workspace must hold a single tree to be shown as source."),
    );

    this.gateSubmit((event) => this.gate(event));
    this.dataset.enhanced = "true";
    this.onModelChanged();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.listeners.abort();
    if (this.mount !== null) {
      render(null, this.mount);
    }
  }

  /** The workspace as starter lines, or null while it is not one tree. */
  private starter(): string | null {
    const [single, ...rest] = this.doc.trees;
    return single === undefined || rest.length > 0
      ? null
      : prawitzStarter(
          serialize(single, this.assumptionRule),
          this.assumptionRule,
          this.sequentSymbol,
          this.contextSymbol,
        );
  }

  /**
   * Open the instructions beside a focused line, for its `?` key: the route a
   * reader working entirely from the keyboard is likelier to find than the
   * `(?)` in the action bar.
   */
  private readonly showHelp = (trigger: HTMLElement): void => {
    if (this.helpDialog !== null) {
      openHelpDialog(this.helpDialog, trigger);
    }
  };

  private onKeyDown(event: KeyboardEvent): void {
    // F8 works from a field as well as from a line: a reader who has just
    // typed is the one most likely to want to know what is now wrong.
    const step = problemStep(event);
    if (step !== null && this.announce !== null && this.shadowRoot !== null) {
      event.preventDefault();
      const said = stepToProblem(this.shadowRoot, step, this.t("No errors."));
      if (said !== null) {
        this.announce(said);
      }
      this.pinned?.pinFocused();
      return;
    }
    if (event.key === "Escape") {
      // Editing a field: step back out to its node (nav mode) on Escape. The
      // formula/label fields sit inside the treeitem; the rule/discharge
      // fields are siblings, so fall back to the owning proof-tree's treeitem.
      const target = event.target as HTMLElement | null;
      if (target?.classList.contains("pz-edit") === true) {
        event.preventDefault();
        const node =
          target.closest<HTMLElement>(".pz-node") ??
          target
            .closest("proof-tree")
            ?.querySelector<HTMLElement>(
              ":scope > proof-proposition .pz-node",
            );
        node?.focus();
      }
      return;
    }
    const undo = undoKey(event);
    if (undo === "undo") {
      event.preventDefault();
      this.undo();
    } else if (undo === "redo") {
      event.preventDefault();
      this.redo();
    }
  }

  protected getAnswer(): unknown {
    // The graded tree is the workspace's single derivation; while the forest
    // is still split, mirror the leftmost tree so a draft submission carries
    // *something* restorable (mmb stays empty, so it cannot grade correct).
    const first = this.doc.trees[0] ?? EMPTY_TREE;
    return {
      ...(this.goal === null ? {} : { goal: this.goal }),
      mmb: this.mmb,
      proofText: this.proofText,
      tree: serialize(first, this.assumptionRule),
    };
  }

  private readonly dispatch = (action: Action): void => {
    const previous = this.doc;
    const next = docReducer(previous, action);
    if (next === previous) {
      return;
    }
    const heldFocus = this.holdsFocus();

    if (next.trees !== previous.trees) {
      const key = coalesceKeyFor(action);
      if (key === null || key !== this.coalesceKey) {
        this.pushHistory(previous);
      }
      this.coalesceKey = key;
      this.future = [];
    } else {
      this.coalesceKey = null;
    }

    this.doc = next;
    this.rerender();
    this.restoreFocusIfLost(heldFocus);
    if (next.trees !== previous.trees) {
      this.onModelChanged();
    }
  };

  private pushHistory(snapshot: Doc): void {
    this.past.push(snapshot);
    if (this.past.length > HISTORY_LIMIT) {
      this.past.shift();
    }
  }

  private readonly undo = (): void => {
    const snapshot = this.past.pop();
    if (snapshot === undefined) {
      return;
    }
    const heldFocus = this.holdsFocus();
    this.future.push(this.doc);
    this.doc = snapshot;
    this.coalesceKey = null;
    this.rerender();
    this.restoreFocusIfLost(heldFocus);
    this.onModelChanged();
  };

  private readonly redo = (): void => {
    const snapshot = this.future.pop();
    if (snapshot === undefined) {
      return;
    }
    const heldFocus = this.holdsFocus();
    this.past.push(this.doc);
    this.doc = snapshot;
    this.coalesceKey = null;
    this.rerender();
    this.restoreFocusIfLost(heldFocus);
    this.onModelChanged();
  };

  private readonly selectNode = (id: string, additive: boolean): void => {
    // A plain (non-additive) select is the "work here" gesture, so it also
    // adopts the roving tabindex; an additive tick (Space, Ctrl-click, the
    // premise dots) leaves focus wherever the student has it.
    if (!additive) {
      this.focusedId = id;
    }
    this.dispatch({ additive, id, type: "select" });
    this.rerender();
  };

  /** A treeitem took DOM focus: track it for the roving tabindex only. */
  private readonly focusItem = (id: string): void => {
    if (this.focusedId !== id) {
      this.focusedId = id;
      this.rerender();
    }
  };

  private readonly registerNode = (
    id: string,
    el: HTMLElement | null,
  ): void => {
    if (el === null) {
      this.nodeRefs.delete(id);
    } else {
      this.nodeRefs.set(id, el);
    }
  };

  /** Move DOM focus to `id` without touching the selection. */
  private focusNode(id: string): void {
    this.nodeRefs.get(id)?.focus();
  }

  /** Is the reader's focus anywhere inside this exercise's shadow root? */
  private holdsFocus(): boolean {
    return (this.shadowRoot?.activeElement ?? null) !== null;
  }

  /** The line an edit just produced, or failing that any surviving line. */
  private primaryLine(): string | undefined {
    return this.doc.selected[0] ?? this.doc.trees[0]?.id;
  }

  /**
   * Put the roving focus back on a line after an edit that took DOM focus with
   * it.
   *
   * A structural edit re-renders the workspace, and one that removes the line
   * the reader is standing on — an undo of the assumption they just added, a
   * delete — leaves the browser with nowhere to put focus, so it drops to the
   * document body. Nothing there is listening: from that point not one shortcut
   * works, not even the Ctrl-Z that would undo the undo, and the only way back
   * in is the mouse. So when the exercise held focus before the edit and holds
   * none after, it takes focus back.
   *
   * Conditional on having lost it, deliberately: a Ctrl-Z typed while a formula
   * field has focus rolls back that field's text, and yanking the caret out to
   * the line would make editing unusable.
   */
  private restoreFocusIfLost(heldFocus: boolean): void {
    if (!heldFocus || this.holdsFocus()) {
      return;
    }
    const id = this.primaryLine();
    if (id !== undefined) {
      this.focusNode(id);
    }
  }

  /**
   * A toolbar edit: apply it, then stand the reader on the line it produced.
   *
   * The buttons duplicate the single-key gestures, which already leave focus on
   * the line they made — and without this the click leaves focus on the button,
   * where every one of those keys does nothing. It is also the only way into an
   * empty workspace: before the first assumption there is no treeitem at all,
   * so `New assumption` is the one control that can hand the keyboard a line to
   * stand on.
   */
  private readonly toolbarEdit = (action: Action): void => {
    this.dispatch(action);
    const id = this.primaryLine();
    if (id !== undefined) {
      this.focusNode(id);
    }
  };

  private focusField(nodeId: string, selector: string): void {
    // Formula/label live inside the treeitem; rule/discharge live in the
    // sibling <proof-inference>, reached via the owning <proof-tree>.
    const item = this.nodeRefs.get(nodeId);
    const field =
      item?.querySelector<HTMLElement>(selector) ??
      item
        ?.closest("proof-tree")
        ?.querySelector<HTMLElement>(`:scope > proof-inference ${selector}`);
    field?.focus();
  }

  /**
   * Keyboard model: a node's treeitem holds the roving focus, and moving that
   * focus never changes the ticked selection — that is what lets Space
   * accumulate a multi-selection across roots for Apply rule below. Arrows
   * move within a tree (premises render *above* their parent, so Up steps
   * into the first premise and Down to the parent; Left/Right walk siblings,
   * or neighbouring roots at the top level). Enter edits the formula, r the
   * rule, l the discharge box — the assumption's label or the rule's marks,
   * whichever this line has; a / b / p / h mirror the toolbar; Delete removes
   * the node (promoting its premises). The single-line gestures (p / h / l /
   * Delete) first select the focused line — they act *here*, and for l the
   * selection is also what reveals an empty label or discharge box so it can
   * take focus. While editing a field only Escape is intercepted; everything
   * else types normally. The letters and `?` are read through
   * `pageShortcutKey`, so they act with Alt held too, and only with Alt when
   * the reader has single keys off.
   */
  private onTreeKeyDown(event: KeyboardEvent, nodeId: string): void {
    const located = locate(this.doc.trees, nodeId);
    if (located === null) {
      return;
    }
    const { node, parentId, rootIndex } = located;
    const parent =
      parentId === null ? null : locate(this.doc.trees, parentId);

    switch (pageShortcutKey(event)) {
      case "ArrowUp": {
        const first = node.premises[0];
        if (first !== undefined) {
          event.preventDefault();
          this.focusNode(first.id);
        }
        break;
      }
      case "ArrowDown":
        if (parentId !== null) {
          event.preventDefault();
          this.focusNode(parentId);
        }
        break;
      case "ArrowLeft":
      case "ArrowRight": {
        const siblings =
          parent === null ? this.doc.trees : parent.node.premises;
        const index =
          parent === null
            ? rootIndex
            : siblings.findIndex((child) => child.id === nodeId);
        const next =
          event.key === "ArrowLeft"
            ? siblings[index - 1]
            : siblings[index + 1];
        if (next !== undefined) {
          event.preventDefault();
          this.focusNode(next.id);
        }
        break;
      }
      case " ": {
        event.preventDefault();
        this.dispatch({ additive: true, id: nodeId, type: "select" });
        break;
      }
      case "Enter":
        event.preventDefault();
        this.nodeRefs
          .get(nodeId)
          ?.querySelector<HTMLElement>(".pz-edit")
          ?.focus();
        break;
      case "r":
        if (!node.isAssumption) {
          event.preventDefault();
          this.focusField(nodeId, ".pz-rule");
        }
        break;
      case "l":
        // One key for both ends of a discharge. An assumption carries the
        // label, a rule the marks that answer it, and no line has both — so
        // which box `l` opens is never ambiguous, and the student pressing it
        // is doing one thing either way: naming the discharge they are making.
        event.preventDefault();
        // Select first: an empty label or discharge box is hidden on
        // unselected lines, and selecting rerenders synchronously, so it is
        // visible (and focusable) by the next line.
        this.selectNode(nodeId, false);
        this.focusField(
          nodeId,
          node.isAssumption ? ".pz-label" : ".pz-discharge",
        );
        break;
      case "a":
        event.preventDefault();
        this.dispatch({ type: "addAssumption" });
        this.focusNode(this.doc.selected[0] ?? nodeId);
        break;
      case "b":
        event.preventDefault();
        this.dispatch({ type: "applyBelow" });
        this.focusNode(this.doc.selected[0] ?? nodeId);
        break;
      case "p":
        if (canGrowAbove(node)) {
          event.preventDefault();
          // These grow/delete act on the selection; aim them at the focused
          // line so the keys keep meaning "here", as they did when focus and
          // selection were one.
          this.selectNode(nodeId, false);
          this.dispatch({ assumption: false, type: "addAbove" });
        }
        break;
      case "h":
        if (canGrowAbove(node)) {
          event.preventDefault();
          this.selectNode(nodeId, false);
          this.dispatch({ assumption: true, type: "addAbove" });
        }
        break;
      case "Delete":
      case "Backspace": {
        event.preventDefault();
        this.selectNode(nodeId, false);
        this.dispatch({ type: "delete" });
        const next = this.doc.selected[0];
        if (next !== undefined) {
          this.focusNode(next);
        }
        break;
      }
      case "?": {
        // Anchor to the focused line, which is where the reader is looking.
        // Focus returns here when the dialog closes. Ctrl-? is the source
        // dialog's, and is no shortcut here.
        const anchor = this.nodeRefs.get(nodeId);
        if (anchor !== undefined) {
          event.preventDefault();
          this.showHelp(anchor);
        }
        break;
      }
      default:
        break;
    }
  }

  /**
   * Merge transient compile feedback into the island's state.
   *
   * `nodeErrors` is rendered by the island (each node draws its own complaint);
   * the verdict is rendered by the shared correctness mark in the action bar,
   * which is outside this shadow root and so outside Preact's reach. One method
   * still owns both, because they are one status: every call site sets them
   * together, and a verdict that disagreed with the node errors under it would
   * be a bug nobody could see.
   */
  private setStatus(patch: Partial<Status>): void {
    this.status = { ...this.status, ...patch };
    this.setMark(this.status.mark, this.status.markTitle);
    this.rerender();
  }

  private rerender(): void {
    if (this.mount === null) {
      return;
    }
    render(
      <Editor
        canRedo={this.future.length > 0}
        canUndo={this.past.length > 0}
        dispatch={this.dispatch}
        doc={this.doc}
        focusedId={this.focusedId}
        onFocusItem={this.focusItem}
        goalRow={
          this.playground
            ? this.playgroundGoalRow(this.theory.source, this.goal)
            : { label: this.t("Prove"), statement: this.goalFormula }
        }
        onNodeKeyDown={(event, id) => this.onTreeKeyDown(event, id)}
        onRedo={this.redo}
        onSelect={this.selectNode}
        onToolbarEdit={this.toolbarEdit}
        onUndo={this.undo}
        registerNode={this.registerNode}
        status={this.status}
        t={this.localize}
      />,
      this.mount,
    );
    // After the render: the pinned line may have been rebuilt, or lost its
    // problem.
    this.pinned?.sync();
  }

  private onModelChanged(): void {
    this.forgetVerdict();
    // Translation (and hence compiling) needs a single derivation; while the
    // forest is split, the answer's proofText stays empty and the mark idle.
    const single =
      this.doc.trees.length === 1 ? this.doc.trees[0] : undefined;
    // `aria-disabled`, as a held Submit is: it stays focusable and says it is
    // unavailable, and a press copies nothing.
    if (single === undefined) {
      this.copySource?.setAttribute("aria-disabled", "true");
    } else {
      this.copySource?.removeAttribute("aria-disabled");
    }
    if (single === undefined) {
      this.proofText = "";
      this.lineSpans = [];
      this.structural = [];
      this.goal = null;
      this.compileMm0 = null;
      this.cancelCompile();
      this.formulaProblems = [];
      this.ruleProblems = [];
      this.setStatus({
        mark: this.notYetMark(),
        markTitle: "",
        nodeErrors: {},
      });
      this.syncAnswer();
      return;
    }

    const translated = prawitzToAuf(
      serialize(single, this.assumptionRule),
      this.goalName,
      this.assumptionRule,
      this.sequentSymbol,
      this.contextSymbol,
      this.readFormula,
      this.readRule,
    );
    this.proofText = translated.proofText;
    this.lineSpans = translated.lineSpans;
    this.structural = translated.diagnostics;
    this.formulaProblems = translated.formulaProblems;
    this.ruleProblems = translated.ruleProblems;

    // A node the language refused never reaches the compiler: what it would
    // send is the text the student typed, and the unification failure that
    // comes back names none of the characters they got wrong. A rule the
    // theory does not have is held back the same way, since what the engine
    // says of one depends on how its name happens to start (gh #53).
    if (this.formulaProblems.length > 0 || this.ruleProblems.length > 0) {
      this.cancelCompile();
      this.goal = null;
      this.compileMm0 = null;
      this.syncAnswer();
      this.setStatus({
        mark: this.notYetMark(),
        markTitle: "",
        nodeErrors: this.structuralErrors(),
      });
      return;
    }

    // The theory the certificate is compiled against, settled here so the
    // goal line follows every edit rather than the debounced compile.
    this.compileMm0 = this.compileTheory(
      translated.statement,
      single.formula.trim() === "",
    );
    this.syncAnswer();

    if (this.compileMm0 === null) {
      this.cancelCompile();
      return;
    }

    this.setStatus({ mark: "working" });
    this.scheduleCompile();
  }

  /** Begun once any line of any tree has a formula. */
  protected override hasWrittenWork(): boolean {
    const written = (node: PNode): boolean =>
      node.formula.trim().length > 0 || node.premises.some(written);
    return this.doc.trees.some(written);
  }

  /**
   * What the derivation compiles against: the frozen text, or — in a
   * playground — the frozen text plus the goal the root makes. `null` when
   * there is nothing to compile: a root not yet written, or a playground
   * whose statement's variables the theory cannot name (the mark says so).
   */
  private compileTheory(
    statement: ReturnType<typeof prawitzToAuf>["statement"],
    rootBlank: boolean,
  ): string | null {
    // A derivation whose conclusion is not written yet has no line to end
    // on: nothing compiles, and nothing is wrong with it (#551).
    if (rootBlank && !this.playground) {
      this.goal = null;
      this.setStatus({
        mark: this.notYetMark(),
        markTitle: "",
        nodeErrors: this.structuralErrors(),
      });
      return null;
    }
    if (!this.playground) {
      return this.theory.mm0;
    }

    const goal = rootBlank
      ? null
      : playgroundGoal(this.theory.source, statement);
    this.goal = goal;

    if (goal === null) {
      this.setStatus(
        rootBlank
          ? { mark: this.notYetMark(), markTitle: "", nodeErrors: {} }
          : {
              mark: "error",
              markTitle: this.t(
                "Could not work out what the last line states.",
              ),
              nodeErrors: this.structuralErrors(),
            },
      );
      return null;
    }

    return playgroundTheoryText(this.theory, goal).mm0;
  }

  private structuralMessage(diagnostic: PrawitzDiagnostic): string {
    switch (diagnostic.code) {
      case "discharge_without_leaf":
        return this.t(
          "This discharge mark doesn't match any assumption above it.",
        );
      case "discharge_formula_mismatch":
        return this.t(
          "The assumptions discharged together here must share one formula.",
        );
      case "assumption_with_premises":
        return this.t("An assumption can't have premises.");
      default:
        return this.t("Error here.");
    }
  }

  protected async compile(): Promise<void> {
    const proof = this.proofText;
    const mm0 = this.compileMm0;

    if (mm0 === null) {
      this.cancelCompile();
      return;
    }

    const run = await this.runCompiler(mm0, proof);
    if (run === null) {
      return;
    }
    if (run.kind === "unavailable") {
      this.setStatus({
        mark: "error",
        markTitle: this.t("Could not load the proof engine."),
      });
      return;
    }
    if (run.kind === "unreadable") {
      this.setStatus({
        mark: this.notYetMark(),
        markTitle: "",
        nodeErrors: this.compileFailureErrors(this.structuralErrors()),
      });
      this.syncAnswer();
      return;
    }

    // A derivation not yet done — a line with no rule, or none written yet —
    // is said by the mark alone (#551).
    const { verdict } = run;
    const drawn = this.drawnProblems(verdict.problems);
    const nodeErrors = {
      ...this.collectNodeErrors(drawn, proof),
      ...this.structuralErrors(),
    };
    // A certificate over a translation the translator itself faulted is not
    // one to hand in: the structure it encodes is not the one drawn.
    if (
      verdict.certificate !== null &&
      this.structural.length === 0 &&
      this.formulaProblems.length === 0 &&
      this.ruleProblems.length === 0
    ) {
      this.setStatus({ mark: "ok", markTitle: "", nodeErrors });
    } else {
      this.mmb = "";
      this.setStatus({ mark: this.notYetMark(), markTitle: "", nodeErrors });
    }
    this.syncAnswer();
  }

  /**
   * The compiler threw before it could report diagnostics. One generic
   * message on the first tree's root, where a diagnostic with no span would
   * land, rather than a blank forest and a spinner that stopped for no
   * stated reason — added beneath whatever the translator already said
   * about that line, and withheld on the same terms as any other reason.
   */
  private compileFailureErrors(errors: NodeProblems): NodeProblems {
    const rootId = this.doc.trees[0]?.id;
    if (!this.showsDetail || rootId === undefined) {
      return errors;
    }

    const message = plainProblem(
      this.t(
        "The proof engine couldn't read this proof — check for unexpected characters.",
      ),
    );
    return { ...errors, [rootId]: [...(errors[rootId] ?? []), message] };
  }

  /**
   * Everything wrong with the tree before the compiler has seen it, as one
   * node-id → message map: the translator's structural diagnostics, worded
   * from this widget's own switch, the language's refusals, which arrive
   * already worded by the parser, and citations of a rule the theory does not
   * have. Withheld under `terse`/`none` on the same terms as
   * {@link collectNodeErrors}: a refusal is a reason, and the two must not
   * disagree about that.
   */
  private structuralErrors(): NodeProblems {
    if (!this.showsDetail) {
      return {};
    }

    const errors: Record<string, ProblemText[]> = {};
    const add = (nodeId: string, message: string): void => {
      errors[nodeId] = [...(errors[nodeId] ?? []), plainProblem(message)];
    };

    for (const item of this.structural) {
      add(item.nodeId, this.structuralMessage(item));
    }
    for (const item of this.formulaProblems) {
      add(item.nodeId, this.t(item.error.message, item.error.params));
    }
    for (const item of this.ruleProblems) {
      add(
        item.nodeId,
        this.t("There is no rule called “{rule}”.", { rule: item.rule }),
      );
    }

    return errors;
  }

  /**
   * Attribute each compiler diagnostic (a UTF-8 byte span into the translated
   * proof) to the tree node whose generated line contains it, via the
   * translator's line map.
   */
  private collectNodeErrors(
    problems: readonly CompileDiagnostic[],
    proof: string,
  ): NodeProblems {
    // Every node error is a reason, and `terse` and `none` withhold reasons.
    // Caught here rather than at the call site so another cannot miss it;
    // the compile itself still runs, because the certificate depends on it.
    if (!this.showsDetail) {
      return {};
    }

    const fallbackId = this.doc.trees[0]?.id ?? "";
    const messages = new Map<string, ProblemText[]>();
    for (const problem of problems) {
      const message = this.problemOf(problem, this.t("Error here."));
      const charIndex =
        problem.spanStart !== undefined
          ? byteToCharIndex(proof, problem.spanStart)
          : -1;
      const span =
        charIndex >= 0
          ? this.lineSpans.find(
              (entry) => charIndex >= entry.from && charIndex <= entry.to,
            )
          : undefined;
      const nodeId = span?.nodeId ?? fallbackId;
      const list = messages.get(nodeId) ?? [];
      list.push(message);
      messages.set(nodeId, list);
    }

    return Object.fromEntries(messages);
  }
}

register("carnap-aufbau-proof-prawitz", AufbauProofPrawitz);
