import { placeholders, type Translator } from "../../i18n/translator";

/**
 * Every sentence the Carnap Markdown compiler can say to an author, in the
 * viewer's language.
 *
 * One module for all of them rather than one per exercise type, because unlike
 * widget text (which the server resolves per exercise and pushes into that
 * exercise's hydration payload) diagnostics all funnel into a single display —
 * the list under the revision editor — and a single union type. The compiler is
 * a leaf that the per-type `authoring.ts` files depend on, so its message ids
 * cannot be assembled by dispatch from the types that emit them.
 *
 * The mechanism is the same one the widgets use: keys are the English source
 * text, so a lookup that misses degrades to readable English, and
 * {@link DiagnosticMessageId} is derived from this map — `tsc` rejects a
 * `diagnostic(...)` whose sentence is not listed here, in either direction.
 *
 * Two conventions the compiler's messages need in particular:
 *
 * - The values are *unfilled* templates. A diagnostic knows which attribute or
 *   formula it is about only at compile time, so `placeholders(...)` keeps the
 *   `{slots}` intact through `i18n.t` for `resolveMessage` to fill later.
 * - A placeholder is quoted typographically (`“{name}”`), never with ASCII
 *   apostrophes: `'{name}'` is ICU's *escape* for a literal `{name}`, which
 *   eats the quotes and stops the brace being a placeholder at all. An
 *   apostrophe anywhere else (`':|-:'`, `'auto'`, `'.'`) is left alone by ICU
 *   and stays as the author typed it in the source it describes.
 *
 * Dependency-free apart from the {@link Translator} type: `diagnostics.ts`
 * imports the id type from here, and it is compiled into the browser preview
 * bundle.
 */
export function buildDiagnosticStrings(i18n: Translator) {
  return {
    // Shared directive machinery (`exercise-kit/authoring.ts`).
    "Exercise IDs must be 1 to 64 characters long and contain no spaces.":
      i18n.t(
        "Exercise IDs must be 1 to 64 characters long and contain no spaces.",
      ),
    "Exercise points must be a number from 0 to 1000.": i18n.t(
      "Exercise points must be a number from 0 to 1000.",
    ),
    "The check and feedback attributes say the same thing; keep feedback and drop check.":
      i18n.t(
        "The check and feedback attributes say the same thing; keep feedback and drop check.",
      ),
    "The feedback attribute must be full, terse, or none.": i18n.t(
      "The feedback attribute must be full, terse, or none.",
    ),
    "A random block holds only exercises. Put other text above or below it.":
      i18n.t(
        "A random block holds only exercises. Put other text above or below it.",
      ),
    "A random block needs at least one exercise.": i18n.t(
      "A random block needs at least one exercise.",
    ),
    "A random block needs more colons than the exercises inside it.": i18n.t(
      "A random block needs more colons than the exercises inside it.",
    ),
    "An exercise in a random block cannot set its own points. Set them on the block.":
      i18n.t(
        "An exercise in a random block cannot set its own points. Set them on the block.",
      ),
    "The per attribute must be attempt or student.": i18n.t(
      "The per attribute must be attempt or student.",
    ),
    "The {name} attribute is required.": i18n.t(
      "The {name} attribute is required.",
      placeholders("name"),
    ),
    "The {name} attribute must be true or false.": i18n.t(
      "The {name} attribute must be true or false.",
      placeholders("name"),
    ),
    "Unknown attribute “{name}”. This directive accepts: {accepted}.": i18n.t(
      "Unknown attribute “{name}”. This directive accepts: {accepted}.",
      placeholders("accepted", "name"),
    ),

    // The document dialect itself (`compiler.ts`).
    "A theory named “{name}” is already declared.": i18n.t(
      "A theory named “{name}” is already declared.",
      placeholders("name"),
    ),
    "Directive attributes must use standard directive syntax.": i18n.t(
      "Directive attributes must use standard directive syntax.",
    ),
    "Directive {name} is not supported here.": i18n.t(
      "Directive {name} is not supported here.",
      placeholders("name"),
    ),
    "Directive {name} is not supported.": i18n.t(
      "Directive {name} is not supported.",
      placeholders("name"),
    ),
    "Exercise ID {id} is used more than once.": i18n.t(
      "Exercise ID {id} is used more than once.",
      placeholders("id"),
    ),
    "Item links must look like item:<content-item-id>.": i18n.t(
      "Item links must look like item:<content-item-id>.",
    ),
    "Raw HTML is not allowed in carnap-markdown-v1.": i18n.t(
      "Raw HTML is not allowed in carnap-markdown-v1.",
    ),
    "The style directive does not support the {attribute} attribute.": i18n.t(
      "The style directive does not support the {attribute} attribute.",
      placeholders("attribute"),
    ),
    "The style src must be an https URL or a site-relative path.": i18n.t(
      "The style src must be an https URL or a site-relative path.",
    ),
    // `{detail}` is MathJax's own complaint — "Undefined control sequence
    // \oops", "Missing open brace for superscript" — and stays English, like
    // every other message this compiler produces.
    "This formula could not be typeset: {detail}": i18n.t(
      "This formula could not be typeset: {detail}",
      placeholders("detail"),
    ),

    // Multiple choice.
    "A multiple-choice exercise requires at least two options.": i18n.t(
      "A multiple-choice exercise requires at least two options.",
    ),
    "Multiple-select exercises must have at least one correct option.":
      i18n.t(
        "Multiple-select exercises must have at least one correct option.",
      ),
    "Only option lines may appear after the first option.": i18n.t(
      "Only option lines may appear after the first option.",
    ),
    "Option ID {id} is used more than once in this exercise.": i18n.t(
      "Option ID {id} is used more than once in this exercise.",
      placeholders("id"),
    ),
    "Option IDs must start with a letter and use letters, numbers, underscores, or hyphens.":
      i18n.t(
        "Option IDs must start with a letter and use letters, numbers, underscores, or hyphens.",
      ),
    "Option labels cannot be empty.": i18n.t(
      "Option labels cannot be empty.",
    ),
    "Single-select exercises must have exactly one correct option.": i18n.t(
      "Single-select exercises must have exactly one correct option.",
    ),
    "The variant attribute must be single or multiple.": i18n.t(
      "The variant attribute must be single or multiple.",
    ),

    // Short answer.
    "A short-answer exercise needs at least one accepted answer.": i18n.t(
      "A short-answer exercise needs at least one accepted answer.",
    ),
    "A short-answer exercise requires answer or answers.": i18n.t(
      "A short-answer exercise requires answer or answers.",
    ),

    // Free response.
    "The give-credit attribute must be onSubmission.": i18n.t(
      "The give-credit attribute must be onSubmission.",
    ),

    // Numerical.
    "The answer must be a number, such as 3, 0.5 or 2/3.": i18n.t(
      "The answer must be a number, such as 3, 0.5 or 2/3.",
    ),
    "The tolerance must be a number that is not negative, such as 0.01.":
      i18n.t(
        "The tolerance must be a number that is not negative, such as 0.01.",
      ),

    // Truth tables, including the formula parser they share with grading.
    "A given cell must be T, F, or '.'.": i18n.t(
      "A given cell must be T, F, or '.'.",
    ),
    "A given row needs {expected} '|'-separated segments (reference plus one per formula); found {found}.":
      i18n.t(
        "A given row needs {expected} '|'-separated segments (reference plus one per formula); found {found}.",
        placeholders("expected", "found"),
      ),
    "A partial table may set formulas apart with only one colon.": i18n.t(
      "A partial table may set formulas apart with only one colon.",
    ),
    "A partial table needs at least one formula after the colon.": i18n.t(
      "A partial table needs at least one formula after the colon.",
    ),
    "A truth table may use at most {max} atoms; found {found}.": i18n.t(
      "A truth table may use at most {max} atoms; found {found}.",
      placeholders("found", "max"),
    ),
    "A truth table may use at most {max} atoms; this one uses {found}.":
      i18n.t(
        "A truth table may use at most {max} atoms; this one uses {found}.",
        placeholders("found", "max"),
      ),
    "A truth-table exercise requires at least one formula.": i18n.t(
      "A truth-table exercise requires at least one formula.",
    ),
    "A validity exercise has only a given grid after its sequent line.":
      i18n.t(
        "A validity exercise has only a given grid after its sequent line.",
      ),
    "A validity exercise needs a sequent with the ':|-:' turnstile, e.g. 'P, P -> Q :|-: Q'.":
      i18n.t(
        "A validity exercise needs a sequent with the ':|-:' turnstile, e.g. 'P, P -> Q :|-: Q'.",
      ),
    "A validity sequent must contain exactly one ':|-:' turnstile.": i18n.t(
      "A validity sequent must contain exactly one ':|-:' turnstile.",
    ),
    "A validity sequent needs at least one conclusion after the ':|-:' turnstile.":
      i18n.t(
        "A validity sequent needs at least one conclusion after the ':|-:' turnstile.",
      ),
    "A validity sequent needs at least one premise before the ':|-:' turnstile.":
      i18n.t(
        "A validity sequent needs at least one premise before the ':|-:' turnstile.",
      ),
    "Could not parse formula “{formula}”: {detail}": i18n.t(
      "Could not parse formula “{formula}”: {detail}",
      placeholders("detail", "formula"),
    ),
    "Could not parse the goal's formula “{formula}”: {detail}": i18n.t(
      "Could not parse the goal's formula “{formula}”: {detail}",
      placeholders("detail", "formula"),
    ),
    "Every given row must pin the formulas before the colon alike, because their values are shown.":
      i18n.t(
        "Every given row must pin the formulas before the colon alike, because their values are shown.",
      ),
    "Expected a formula but found “{token}”.": i18n.t(
      "Expected a formula but found “{token}”.",
      placeholders("token"),
    ),
    "Expected a formula.": i18n.t("Expected a formula."),
    "Formula {index} needs {expected} cell tokens; found {found}.": i18n.t(
      "Formula {index} needs {expected} cell tokens; found {found}.",
      placeholders("expected", "found", "index"),
    ),
    "Only formula list items or a given grid may appear after the first formula.":
      i18n.t(
        "Only formula list items or a given grid may appear after the first formula.",
      ),
    "The check attribute must be cells, terse, or off.": i18n.t(
      "The check attribute must be cells, terse, or off.",
    ),
    "The counterexample-to attribute must be validity, tautology, equivalence, inconsistency, or contradiction.":
      i18n.t(
        "The counterexample-to attribute must be validity, tautology, equivalence, inconsistency, or contradiction.",
      ),
    "The fill attribute must be all, connectives, or main.": i18n.t(
      "The fill attribute must be all, connectives, or main.",
    ),
    "The grading attribute must be all-or-nothing or partial.": i18n.t(
      "The grading attribute must be all-or-nothing or partial.",
    ),
    "The reference segment needs {expected} tokens (one per atom); found {found}.":
      i18n.t(
        "The reference segment needs {expected} tokens (one per atom); found {found}.",
        placeholders("expected", "found"),
      ),
    "The variant attribute must be simple, validity, or partial.": i18n.t(
      "The variant attribute must be simple, validity, or partial.",
    ),
    "The {attribute} attribute must be a glyph of 1 to {max} characters.":
      i18n.t(
        "The {attribute} attribute must be a glyph of 1 to {max} characters.",
        placeholders("attribute", "max"),
      ),
    "These options leave no cells for the student to fill.": i18n.t(
      "These options leave no cells for the student to fill.",
    ),
    "This given assigns {pinned} to a cell whose computed value is {expected}.":
      i18n.t(
        "This given assigns {pinned} to a cell whose computed value is {expected}.",
        placeholders("expected", "pinned"),
      ),
    "Unexpected “{token}”.": i18n.t(
      "Unexpected “{token}”.",
      placeholders("token"),
    ),
    "Unknown truth-table option “{option}”.": i18n.t(
      "Unknown truth-table option “{option}”.",
      placeholders("option"),
    ),
    // The clause after the colon in "Could not parse formula …" when the parser
    // reported no error of its own.
    "syntax error": i18n.t("syntax error"),

    // The model directive (`model/authoring.ts`). It shares the sequent
    // sentences and `counterexample-to` with the truth table above, since both
    // spell an argument `premises :|-: conclusions` and both take Carnap's
    // counterexample vocabulary.
    "A constraint exercise has only givens after its constraint line.":
      i18n.t(
        "A constraint exercise has only givens after its constraint line.",
      ),
    "A constraint exercise needs a '- constraints : formulas' list item, e.g. '- ExEy~x = y : AxAyF(x,y)'.":
      i18n.t(
        "A constraint exercise needs a '- constraints : formulas' list item, e.g. '- ExEy~x = y : AxAyF(x,y)'.",
      ),
    "A constraint exercise needs at least one constraint before the ':'.":
      i18n.t(
        "A constraint exercise needs at least one constraint before the ':'.",
      ),
    "A given is written '| Field : value'.": i18n.t(
      "A given is written '| Field : value'.",
    ),
    "A model exercise requires at least one formula.": i18n.t(
      "A model exercise requires at least one formula.",
    ),
    "A playground takes the simple variant: the student writes the sentences, so there is no argument or constraint to state.":
      i18n.t(
        "A playground takes the simple variant: the student writes the sentences, so there is no argument or constraint to state.",
      ),
    "A playground with strictGivens needs givens: they are the model the student's sentences are read in.":
      i18n.t(
        "A playground with strictGivens needs givens: they are the model the student's sentences are read in.",
      ),
    "A playground's sentences are the student's to write. To give the model a symbol, give its field instead, as in '| F(_) : 0,1'.":
      i18n.t(
        "A playground's sentences are the student's to write. To give the model a symbol, give its field instead, as in '| F(_) : 0,1'.",
      ),
    "A validity exercise has only givens after its sequent line.": i18n.t(
      "A validity exercise has only givens after its sequent line.",
    ),
    "A validity exercise needs a sequent with the ':|-:' turnstile, e.g. 'AxEyR(x,y) :|-: ExAyR(y,x)'.":
      i18n.t(
        "A validity exercise needs a sequent with the ':|-:' turnstile, e.g. 'AxEyR(x,y) :|-: ExAyR(y,x)'.",
      ),
    "Only formula list items or givens may appear after the first formula.":
      i18n.t(
        "Only formula list items or givens may appear after the first formula.",
      ),
    "The check attribute must be on or off.": i18n.t(
      "The check attribute must be on or off.",
    ),
    "The variant attribute must be simple, validity, or constraint.": i18n.t(
      "The variant attribute must be simple, validity, or constraint.",
    ),
    "There is already a given for “{field}”.": i18n.t(
      "There is already a given for “{field}”.",
      placeholders("field"),
    ),
    "This exercise has no field called “{field}”.": i18n.t(
      "This exercise has no field called “{field}”.",
      placeholders("field"),
    ),
    "This language has nothing a field “{field}” could interpret. Write a field with its arguments blanked, as in 'F(_,_)'.":
      i18n.t(
        "This language has nothing a field “{field}” could interpret. Write a field with its arguments blanked, as in 'F(_,_)'.",
        placeholders("field"),
      ),
    // The truth-tree exercise (`exercises/truth-tree/authoring.ts`).
    "Only the root's rows may follow the first of them.": i18n.t(
      "Only the root's rows may follow the first of them.",
    ),
    "Could not parse “{formula}” as a row, of the sort “{sort}”: {detail}":
      i18n.t(
        "Could not parse “{formula}” as a row, of the sort “{sort}”: {detail}",
        placeholders("detail", "formula", "sort"),
      ),
    "“{formula}” has free variables, and a tree's root may have none.":
      i18n.t(
        "“{formula}” has free variables, and a tree's root may have none.",
        placeholders("formula"),
      ),
    "The finish attribute must be closed, complete, or one-open.": i18n.t(
      "The finish attribute must be closed, complete, or one-open.",
    ),
    "The system “{name}” is not a tree theory: it declares no {roles}.":
      i18n.t(
        "The system “{name}” is not a tree theory: it declares no {roles}.",
        placeholders("name", "roles"),
      ),
    "The system “{name}” gives the role {role} to several sorts ({sorts}), and a tree theory needs exactly one.":
      i18n.t(
        "The system “{name}” gives the role {role} to several sorts ({sorts}), and a tree theory needs exactly one.",
        placeholders("name", "role", "sorts"),
      ),
    "The system “{name}” gives “{term}” the role {role}, but it is not over the branch sort “{branch}”.":
      i18n.t(
        "The system “{name}” gives “{term}” the role {role}, but it is not over the branch sort “{branch}”.",
        placeholders("branch", "name", "role", "term"),
      ),
    "The system “{name}” has no coercion from its row sort “{row}” to its branch sort “{branch}”, so a row cannot stand on a branch.":
      i18n.t(
        "The system “{name}” has no coercion from its row sort “{row}” to its branch sort “{branch}”, so a row cannot stand on a branch.",
        placeholders("branch", "name", "row"),
      ),
    "The system “{name}” says nothing about when a row is developed, so no branch on it can be shown complete: give its rules tree.development roles, or leave finish closed.":
      i18n.t(
        "The system “{name}” says nothing about when a row is developed, so no branch on it can be shown complete: give its rules tree.development roles, or leave finish closed.",
        placeholders("name"),
      ),
    "The rule “{rule}” names the development kind “{kind}”, which Carnap does not know.":
      i18n.t(
        "The rule “{rule}” names the development kind “{kind}”, which Carnap does not know.",
        placeholders("rule", "kind"),
      ),
    "The rule “{rule}” names more than one development kind.": i18n.t(
      "The rule “{rule}” names more than one development kind.",
      placeholders("rule"),
    ),
    "The rule “{rule}” gives its development kind the wrong arguments: it is written {expected}.":
      i18n.t(
        "The rule “{rule}” gives its development kind the wrong arguments: it is written {expected}.",
        placeholders("rule", "expected"),
      ),
    "The rule “{rule}” names “{binder}” as its instance, but has no binder of that name.":
      i18n.t(
        "The rule “{rule}” names “{binder}” as its instance, but has no binder of that name.",
        placeholders("rule", "binder"),
      ),
    "The rule “{rule}” develops more than one row, and its development kind is for a rule on one row.":
      i18n.t(
        "The rule “{rule}” develops more than one row, and its development kind is for a rule on one row.",
        placeholders("rule"),
      ),
    "The rule “{rule}” does not develop two rows, and its development kind is for a rule on a pair of rows.":
      i18n.t(
        "The rule “{rule}” does not develop two rows, and its development kind is for a rule on a pair of rows.",
        placeholders("rule"),
      ),
    "The rule “{rule}” names “{binder}” as its instance, but no one row it writes mentions it.":
      i18n.t(
        "The rule “{rule}” names “{binder}” as its instance, but no one row it writes mentions it.",
        placeholders("rule", "binder"),
      ),
    "The rule “{rule}” has the development flag “{flag}”, which its kind does not take.":
      i18n.t(
        "The rule “{rule}” has the development flag “{flag}”, which its kind does not take.",
        placeholders("rule", "flag"),
      ),
    "The rule “{rule}” counts instances, which needs an @relation on its judgement sort that names a modus ponens rule.":
      i18n.t(
        "The rule “{rule}” counts instances, which needs an @relation on its judgement sort that names a modus ponens rule.",
        placeholders("rule"),
      ),
    "The rule “{rule}” concludes a focused branch, but Carnap cannot read its premises as rows written on the branch, so no row is ever owed a step by it.":
      i18n.t(
        "The rule “{rule}” concludes a focused branch, but Carnap cannot read its premises as rows written on the branch, so no row is ever owed a step by it.",
        placeholders("rule"),
      ),
    "The system gives “{rule}” the role “{role}”, which Carnap does not know.":
      i18n.t(
        "The system gives “{rule}” the role “{role}”, which Carnap does not know.",
        placeholders("rule", "role"),
      ),
    "The rule “{rule}” is matched against a branch by its row {row}, but the system's rewrites compute “{term}” in it, so Carnap cannot tell by their shape which rows the rule applies to.":
      i18n.t(
        "The rule “{rule}” is matched against a branch by its row {row}, but the system's rewrites compute “{term}” in it, so Carnap cannot tell by their shape which rows the rule applies to.",
        placeholders("row", "rule", "term"),
      ),
    "The rule “{rule}” writes no check mark on a branch it opens, though the system's rules write marks, so Carnap cannot tell from a branch whether a row was developed by it.":
      i18n.t(
        "The rule “{rule}” writes no check mark on a branch it opens, though the system's rules write marks, so Carnap cannot tell from a branch whether a row was developed by it.",
        placeholders("rule"),
      ),
    "The rule “{rule}” writes a new name, and has no @view saying where it is in the rows it writes, so Carnap cannot tell from a branch whether a row was developed by it.":
      i18n.t(
        "The rule “{rule}” writes a new name, and has no @view saying where it is in the rows it writes, so Carnap cannot tell from a branch whether a row was developed by it.",
        placeholders("rule"),
      ),
    "The system has no @relation on the sort “{sort}”, which Carnap needs to tell from a branch whether its rows are developed.":
      i18n.t(
        "The system has no @relation on the sort “{sort}”, which Carnap needs to tell from a branch whether its rows are developed.",
        placeholders("sort"),
      ),
    "A truth tree needs a root: a list of its rows, each on a line of its own after “- ”.":
      i18n.t(
        "A truth tree needs a root: a list of its rows, each on a line of its own after “- ”.",
      ),
    "A truth tree's root may have at most {max} rows.": i18n.t(
      "A truth tree's root may have at most {max} rows.",
      placeholders("max"),
    ),
    "A truth tree's root and starter together may have at most {max} rows.":
      i18n.t(
        "A truth tree's root and starter together may have at most {max} rows.",
        placeholders("max"),
      ),
    "This row begins a step, so it needs “by”, with the step's rule and the rows it develops.":
      i18n.t(
        "This row begins a step, so it needs “by”, with the step's rule and the rows it develops.",
      ),
    "This line is not in line with the branch it is in: a branch's lines line up with its first.":
      i18n.t(
        "This line is not in line with the branch it is in: a branch's lines line up with its first.",
      ),
    "“{label}” names no row above this one on its branch.": i18n.t(
      "“{label}” names no row above this one on its branch.",
      placeholders("label"),
    ),
    "Could not read “{line}”. A starter row reads “label: $ row $ by rule [cites]”, a branch ends “closed [cites]” or “open”, and “- ” opens a branch.":
      i18n.t(
        "Could not read “{line}”. A starter row reads “label: $ row $ by rule [cites]”, a branch ends “closed [cites]” or “open”, and “- ” opens a branch.",
        placeholders("line"),
      ),
    "A split's step is named once, on its first branch.": i18n.t(
      "A split's step is named once, on its first branch.",
    ),
    "The label “{label}” is used twice on one branch.": i18n.t(
      "The label “{label}” is used twice on one branch.",
      placeholders("label"),
    ),
    "Nothing can follow a split on its branch. Put it in the split's branches.":
      i18n.t(
        "Nothing can follow a split on its branch. Put it in the split's branches.",
      ),
    "Nothing can follow the end of a branch.": i18n.t(
      "Nothing can follow the end of a branch.",
    ),
    "A branch begins with a row.": i18n.t("A branch begins with a row."),
    "A starter grows from a root: write the root's rows above the “----”.":
      i18n.t(
        "A starter grows from a root: write the root's rows above the “----”.",
      ),

    // The world exercise (`exercises/world/authoring.ts`).
    "The variant attribute must be evaluate, build, counterexample, distinguish, or game.":
      i18n.t(
        "The variant attribute must be evaluate, build, counterexample, distinguish, or game.",
      ),
    "Only a build or counterexample exercise has a budget.": i18n.t(
      "Only a build or counterexample exercise has a budget.",
    ),
    "The budget attribute must be a whole number of objects, 0 or more.":
      i18n.t(
        "The budget attribute must be a whole number of objects, 0 or more.",
      ),
    "Only a distinguish exercise takes symbols or without.": i18n.t(
      "Only a distinguish exercise takes symbols or without.",
    ),
    "Give symbols or without, not both.": i18n.t(
      "Give symbols or without, not both.",
    ),
    "The language has no symbol “{symbol}”.": i18n.t(
      "The language has no symbol “{symbol}”.",
      placeholders("symbol"),
    ),
    "A world data line is written “| key : value”.": i18n.t(
      "A world data line is written “| key : value”.",
    ),
    "Only sentence list items and | lines may follow the first sentence.":
      i18n.t(
        "Only sentence list items and | lines may follow the first sentence.",
      ),
    "“{formula}” has free variables, and a world exercise's sentences must have none.":
      i18n.t(
        "“{formula}” has free variables, and a world exercise's sentences must have none.",
        placeholders("formula"),
      ),
    "“{symbol}” with {arity} arguments has no meaning in a {world} world. Give it one of the world's roles in the language, or leave it out.":
      i18n.t(
        "“{symbol}” with {arity} arguments has no meaning in a {world} world. Give it one of the world's roles in the language, or leave it out.",
        placeholders("arity", "symbol", "world"),
      ),
    "The language uses the role “{role}”, which a {world} world does not have.":
      i18n.t(
        "The language uses the role “{role}”, which a {world} world does not have.",
        placeholders("role", "world"),
      ),
    "“{symbol}” has the role “{role}” but does not take individuals as its arguments.":
      i18n.t(
        "“{symbol}” has the role “{role}” but does not take individuals as its arguments.",
        placeholders("role", "symbol"),
      ),
    "The role “{role}” needs {arity} arguments, but “{symbol}” takes {declared}.":
      i18n.t(
        "The role “{role}” needs {arity} arguments, but “{symbol}” takes {declared}.",
        placeholders("arity", "declared", "role", "symbol"),
      ),
    "“{word}” is not a shape or size this world knows.": i18n.t(
      "“{word}” is not a shape or size this world knows.",
      placeholders("word"),
    ),
    "Column {col}, row {row} is not on the board.": i18n.t(
      "Column {col}, row {row} is not on the board.",
      placeholders("col", "row"),
    ),
    "“{object}” does not read as an object. Write it like “large square at 3,5 named a, b”.":
      i18n.t(
        "“{object}” does not read as an object. Write it like “large square at 3,5 named a, b”.",
        placeholders("object"),
      ),
    "Two objects stand on column {col}, row {row}.": i18n.t(
      "Two objects stand on column {col}, row {row}.",
      placeholders("col", "row"),
    ),
    "“{name}” names two objects.": i18n.t(
      "“{name}” names two objects.",
      placeholders("name"),
    ),
    "A world may hold at most {max} objects.": i18n.t(
      "A world may hold at most {max} objects.",
      placeholders("max"),
    ),
    "This world breaks the rules of its kind.": i18n.t(
      "This world breaks the rules of its kind.",
    ),
    "“{name}” is not a name in this language.": i18n.t(
      "“{name}” is not a name in this language.",
      placeholders("name"),
    ),
    "A distinguish exercise's objects belong to world A or world B: write “| A {key} : …” or “| B {key} : …”.":
      i18n.t(
        "A distinguish exercise's objects belong to world A or world B: write “| A {key} : …” or “| B {key} : …”.",
        placeholders("key"),
      ),
    "Only a distinguish exercise has worlds A and B.": i18n.t(
      "Only a distinguish exercise has worlds A and B.",
    ),
    "Only a build or counterexample exercise has pinned objects.": i18n.t(
      "Only a build or counterexample exercise has pinned objects.",
    ),
    "Only a build or counterexample exercise has laws.": i18n.t(
      "Only a build or counterexample exercise has laws.",
    ),
    "“{key}” is not a line a world exercise reads. It reads {keys}.": i18n.t(
      "“{key}” is not a line a world exercise reads. It reads {keys}.",
      placeholders("key", "keys"),
    ),
    "A counterexample exercise needs one argument with the ':|-:' turnstile, e.g. 'Square(a) :|-: Large(a)'.":
      i18n.t(
        "A counterexample exercise needs one argument with the ':|-:' turnstile, e.g. 'Square(a) :|-: Large(a)'.",
      ),
    "Only a counterexample exercise is written as an argument with ':|-:'.":
      i18n.t(
        "Only a counterexample exercise is written as an argument with ':|-:'.",
      ),
    "A distinguish exercise lists no sentences: the student writes one.":
      i18n.t(
        "A distinguish exercise lists no sentences: the student writes one.",
      ),
    "This exercise's sentences take no true: or false: prefix; the world decides their values.":
      i18n.t(
        "This exercise's sentences take no true: or false: prefix; the world decides their values.",
      ),
    'A game exercise cannot hide its feedback, because the game shows who wins. Use feedback="terse" to show only that.':
      i18n.t(
        'A game exercise cannot hide its feedback, because the game shows who wins. Use feedback="terse" to show only that.',
      ),
    "A world exercise needs at least one sentence.": i18n.t(
      "A world exercise needs at least one sentence.",
    ),
    "Nothing in the world is named “{name}”, which “{formula}” uses.": i18n.t(
      "Nothing in the world is named “{name}”, which “{formula}” uses.",
      placeholders("formula", "name"),
    ),
    "The law “{formula}” is false in the starting world.": i18n.t(
      "The law “{formula}” is false in the starting world.",
      placeholders("formula"),
    ),
    "The starting world already does everything this exercise asks.": i18n.t(
      "The starting world already does everything this exercise asks.",
    ),
    "There is no world kind called “{world}”. Known kinds: {known}.": i18n.t(
      "There is no world kind called “{world}”. Known kinds: {known}.",
      placeholders("known", "world"),
    ),
    "Unknown model option “{option}”.": i18n.t(
      "Unknown model option “{option}”.",
      placeholders("option"),
    ),
    "“{value}” is not something “{field}” can contain.": i18n.t(
      "“{value}” is not something “{field}” can contain.",
      placeholders("field", "value"),
    ),

    // The translation directive (`translation/authoring.ts`). It shares the
    // system sentence and the formula-parse sentence with the model above.
    "A translation exercise requires at least one solution formula.": i18n.t(
      "A translation exercise requires at least one solution formula.",
    ),
    "A translation exercise takes only one | starter line.": i18n.t(
      "A translation exercise takes only one | starter line.",
    ),
    "Only solution list items and a | starter line may appear after the first solution.":
      i18n.t(
        "Only solution list items and a | starter line may appear after the first solution.",
      ),
    "The PNF test applies only to first-order translations.": i18n.t(
      "The PNF test applies only to first-order translations.",
    ),
    "The variant attribute must be prop, first-order, or exact.": i18n.t(
      "The variant attribute must be prop, first-order, or exact.",
    ),
    "Unknown translation option “{option}”.": i18n.t(
      "Unknown translation option “{option}”.",
      placeholders("option"),
    ),
    "Unknown translation test “{test}”.": i18n.t(
      "Unknown translation test “{test}”.",
      placeholders("test"),
    ),
    "“{formula}” is not propositional; a prop translation uses sentence letters and connectives only.":
      i18n.t(
        "“{formula}” is not propositional; a prop translation uses sentence letters and connectives only.",
        placeholders("formula"),
      ),

    // The spec-driven formula reader (`logic/specs/diagnostics.ts`), which
    // every formula type parses with. `logic/specs/strings.ts` is the same
    // list for the widgets; this copy is what the compiler's diagnostics
    // resolve through on the server.
    "Expected a variable after the quantifier.": i18n.t(
      "Expected a variable after the quantifier.",
    ),
    "Expected “{bracket}”.": i18n.t(
      "Expected “{bracket}”.",
      placeholders("bracket"),
    ),
    "Parentheses may only enclose a sentence joined by a two-place connective.":
      i18n.t(
        "Parentheses may only enclose a sentence joined by a two-place connective.",
      ),
    // The last resort of `logic/specs/diagnostics.ts`: a parse failure whose
    // id that table has no entry for. Nothing says it today.
    "This formula could not be read.": i18n.t(
      "This formula could not be read.",
    ),
    "This is a {actual} where a {expected} is needed.": i18n.t(
      "This is a {actual} where a {expected} is needed.",
      placeholders("actual", "expected"),
    ),
    "This is a {kind}, not a complete sentence.": i18n.t(
      "This is a {kind}, not a complete sentence.",
      placeholders("kind"),
    ),
    // Not a parse failure: the formula reads, and the type it was written for
    // has no interpretation of one of its constructors — a binder in a truth
    // table, a modal operator in a model. The construct is quoted as the writer
    // spelled it, which is the whole gain over saying only that it could not be
    // read.
    "“{construct}” is not something this exercise type can interpret.":
      i18n.t(
        "“{construct}” is not something this exercise type can interpret.",
        placeholders("construct"),
      ),
    "“{chunk}” is not part of this language.": i18n.t(
      "“{chunk}” is not part of this language.",
      placeholders("chunk"),
    ),
    "“{name}” does not occur in this quantifier's scope, so it binds nothing.":
      i18n.t(
        "“{name}” does not occur in this quantifier's scope, so it binds nothing.",
        placeholders("name"),
      ),
    "“{name}” is a free variable; every formula must be a sentence.": i18n.t(
      "“{name}” is a free variable; every formula must be a sentence.",
      placeholders("name"),
    ),
    "“{name}” is already bound by a quantifier around this one; use another variable.":
      i18n.t(
        "“{name}” is already bound by a quantifier around this one; use another variable.",
        placeholders("name"),
      ),
    "“{operator}” cannot be chained; add parentheses to group it.": i18n.t(
      "“{operator}” cannot be chained; add parentheses to group it.",
      placeholders("operator"),
    ),
    "“{inner}” and “{outer}” cannot be combined without parentheses.": i18n.t(
      "“{inner}” and “{outer}” cannot be combined without parentheses.",
      placeholders("inner", "outer"),
    ),
    "“{inner}” needs parentheses inside “{outer}”.": i18n.t(
      "“{inner}” needs parentheses inside “{outer}”.",
      placeholders("inner", "outer"),
    ),
    "“{token}” binds too loosely here; parenthesize it.": i18n.t(
      "“{token}” binds too loosely here; parenthesize it.",
      placeholders("token"),
    ),

    // Saving an MM0 item rather than a lesson (`mm0.ts`). The reason is the
    // syntax library's own English sentence, quoted rather than translated:
    // there are dozens of them, they are read by whoever is writing the spec,
    // and they name MM0 machinery that has no plainer wording. The frame is
    // translated so a reader knows what they are being told.
    "“{file}” does not read here: {reason}": i18n.t(
      "“{file}” does not read here: {reason}",
      placeholders("file", "reason"),
    ),
    "“{file}” imports “{path}”, which is not a theory you can read.": i18n.t(
      "“{file}” imports “{path}”, which is not a theory you can read.",
      placeholders("file", "path"),
    ),
    "This theory imports too many files.": i18n.t(
      "This theory imports too many files.",
    ),
    "An MM0 file must declare something.": i18n.t(
      "An MM0 file must declare something.",
    ),
    "This MM0 does not read: the delimiters split “{name}” into {chunks}, so nothing anyone types can be read as it. Declare it whole by adding a line reading: --| @syntax delimiter $ {name} $":
      i18n.t(
        "This MM0 does not read: the delimiters split “{name}” into {chunks}, so nothing anyone types can be read as it. Declare it whole by adding a line reading: --| @syntax delimiter $ {name} $",
        placeholders("chunks", "name"),
      ),
    "This MM0 does not read: {reason}": i18n.t(
      "This MM0 does not read: {reason}",
      placeholders("reason"),
    ),

    // The four proof types, whose theory and goal headers are shared.
    "A playground exercise takes its goal from the proof itself; remove the 'theorem …' header, or drop 'playground'.":
      i18n.t(
        "A playground exercise takes its goal from the proof itself; remove the 'theorem …' header, or drop 'playground'.",
      ),
    "A proof exercise needs a 'theorem <name>: $ … $' line declaring the goal.":
      i18n.t(
        "A proof exercise needs a 'theorem <name>: $ … $' line declaring the goal.",
      ),
    "An aufbau-mm0 block needs MM0 source in its body, or a src naming a theory this site serves.":
      i18n.t(
        "An aufbau-mm0 block needs MM0 source in its body, or a src naming a theory this site serves.",
      ),
    // Both namespaces, always. A mistyped block name falls through to the
    // shipped ids, so a message that listed only those would answer a question
    // the author did not ask.
    "No system named “{name}” is in scope. This document declares: {declared}. This site ships: {available}.":
      i18n.t(
        "No system named “{name}” is in scope. This document declares: {declared}. This site ships: {available}.",
        placeholders("available", "declared", "name"),
      ),
    // Said instead of the missing-role complaint below, and the reason that
    // one is allowed to state a fact about the language: it is only reached
    // for a language that read.
    "The system “{name}” does not read as a language, so an exercise cannot be set in it. The reason is reported on the aufbau-mm0 block that declares it.":
      i18n.t(
        "The system “{name}” does not read as a language, so an exercise cannot be set in it. The reason is reported on the aufbau-mm0 block that declares it.",
        placeholders("name"),
      ),
    "No system named “{name}” is in scope. This document declares no aufbau-mm0 block, and this site ships: {available}.":
      i18n.t(
        "No system named “{name}” is in scope. This document declares no aufbau-mm0 block, and this site ships: {available}.",
        placeholders("available", "name"),
      ),
    "No theory is served at “{path}”. This site ships: {available}. A theory of your own is at the address on its revision page.":
      i18n.t(
        "No theory is served at “{path}”. This site ships: {available}. A theory of your own is at the address on its revision page.",
        placeholders("available", "path"),
      ),
    "System “{system}” declares no “@syntax role {role}”, which a Fitch or Prawitz proof needs to write its lines. Put the annotation on the declaration that plays that part.":
      i18n.t(
        "System “{system}” declares no “@syntax role {role}”, which a Fitch or Prawitz proof needs to write its lines. Put the annotation on the declaration that plays that part.",
        placeholders("role", "system"),
      ),
    // The goal is declared beside the theory, and axioms and theorems share
    // one namespace there (#522).
    "System “{system}” already has a rule named “{name}”, so no proof of a goal with that name can compile. Give the theorem another name.":
      i18n.t(
        "System “{system}” already has a rule named “{name}”, so no proof of a goal with that name can compile. Give the theorem another name.",
        placeholders("name", "system"),
      ),
    "System “{system}” has a rule named “{name}”, the name a playground gives its goal, so no playground proof can compile in it. Rename that rule in the theory.":
      i18n.t(
        "System “{system}” has a rule named “{name}”, the name a playground gives its goal, so no playground proof can compile in it. Rename that rule in the theory.",
        placeholders("name", "system"),
      ),
    // Warnings, not errors: shadowing is usually deliberate — a rule schema
    // has to name its metavariables something — and only the author knows.
    // Each says what the name meant before, since that is the part the
    // compiler knows and the author may not.
    "The goal binds “{name}” as {sort}, and this theory spells a notation the same way. That spelling will not parse inside this exercise.":
      i18n.t(
        "The goal binds “{name}” as {sort}, and this theory spells a notation the same way. That spelling will not parse inside this exercise.",
        placeholders("name", "sort"),
      ),
    "The goal binds “{name}” as {sort}, and this theory declares a term of that name. Inside this exercise “{name}” is the binder, not the term.":
      i18n.t(
        "The goal binds “{name}” as {sort}, and this theory declares a term of that name. Inside this exercise “{name}” is the binder, not the term.",
        placeholders("name", "sort"),
      ),
    "The goal binds “{name}” as {sort}, and this theory reads “{name}” as a variable of sort {displacedSort}. Inside this exercise the binder wins.":
      i18n.t(
        "The goal binds “{name}” as {sort}, and this theory reads “{name}” as a variable of sort {displacedSort}. Inside this exercise the binder wins.",
        placeholders("displacedSort", "name", "sort"),
      ),
    "The goal “{formula}” has no turnstile, so no proof of this kind can end with it: every line is a sequent. Put “{turnstile}” between the premises and the conclusion.":
      i18n.t(
        "The goal “{formula}” has no turnstile, so no proof of this kind can end with it: every line is a sequent. Put “{turnstile}” between the premises and the conclusion.",
        placeholders("formula", "turnstile"),
        {
          comment:
            "Said of a Fitch or Prawitz proof exercise. {turnstile} is the symbol the author types, such as ⊢.",
        },
      ),
    "The goal header must be followed by a '----' underline, then the proof body.":
      i18n.t(
        "The goal header must be followed by a '----' underline, then the proof body.",
      ),
    "The goal header must state the goal formula inside '$ … $'.": i18n.t(
      "The goal header must state the goal formula inside '$ … $'.",
    ),
    "The goal uses “{name}” without binding it. Add {binder} to the theorem's binders.":
      i18n.t(
        "The goal uses “{name}” without binding it. Add {binder} to the theorem's binders.",
        placeholders("binder", "name"),
        {
          comment:
            "{binder} is source text the author types, such as {x: var}, and is not translated.",
        },
      ),
    "“{path}” is not a path this site serves. A theory kept somewhere else is not supported yet.":
      i18n.t(
        "“{path}” is not a path this site serves. A theory kept somewhere else is not supported yet.",
        placeholders("path"),
      ),
    "Unknown proof option “{option}”. Supported options are 'auto' and 'complete'.":
      i18n.t(
        "Unknown proof option “{option}”. Supported options are 'auto' and 'complete'.",
        placeholders("option"),
      ),

    // The starter-tree parser (`exercise-kit/proof/tree-parse.ts`).
    "Could not parse “{line}”. Each starter line must read '<label>: $ <formula> $ by <rule> [<refs>]'.":
      i18n.t(
        "Could not parse “{line}”. Each starter line must read '<label>: $ <formula> $ by <rule> [<refs>]'.",
        placeholders("line"),
      ),
    "Line “{label}” cites “{reference}”, which is not a line above it.":
      i18n.t(
        "Line “{label}” cites “{reference}”, which is not a line above it.",
        placeholders("label", "reference"),
      ),
    "Line “{label}” is cited more than once, so this proof is a graph, not a tree. The tree editor needs each line used by at most one other line; duplicate the shared derivation into each branch.":
      i18n.t(
        "Line “{label}” is cited more than once, so this proof is a graph, not a tree. The tree editor needs each line used by at most one other line; duplicate the shared derivation into each branch.",
        placeholders("label"),
      ),
    "Line “{label}” is not connected to the root of the proof; every line must feed into the conclusion.":
      i18n.t(
        "Line “{label}” is not connected to the root of the proof; every line must feed into the conclusion.",
        placeholders("label"),
      ),
    "More than one line is uncited ({labels}); a proof tree must end at a single root.":
      i18n.t(
        "More than one line is uncited ({labels}); a proof tree must end at a single root.",
        placeholders("labels"),
      ),
    "No line is left uncited, so there is no root to prove the goal (the lines cite each other in a cycle).":
      i18n.t(
        "No line is left uncited, so there is no root to prove the goal (the lines cite each other in a cycle).",
      ),
    "The label “{label}” is defined more than once.": i18n.t(
      "The label “{label}” is defined more than once.",
      placeholders("label"),
    ),
    "The starter proof has no lines.": i18n.t(
      "The starter proof has no lines.",
    ),

    "The starter cites “{rule}”, which is not a rule in this system.": i18n.t(
      "The starter cites “{rule}”, which is not a rule in this system.",
      placeholders("rule"),
    ),
    // The Montague format's theory roles (`aufbau-proof-montague/box-rules.ts`)
    "This system gives “{name}” the role “{role}”, which the Montague format does not read there. It has no effect.":
      i18n.t(
        "This system gives “{name}” the role “{role}”, which the Montague format does not read there. It has no effect.",
        placeholders("name", "role"),
      ),
    // The Prawitz starter parser and structural checks
    // (`aufbau-proof-prawitz/parse.ts`, `authoring.ts`).
    "A “-- label:” comment must sit at the end of the proof line it marks, not on its own line.":
      i18n.t(
        "A “-- label:” comment must sit at the end of the proof line it marks, not on its own line.",
      ),
    "This “-- label:” comment names no label.": i18n.t(
      "This “-- label:” comment names no label.",
    ),
    "Starter line “{line}” must be a full sequent — its formula has no turnstile ({symbols}).":
      i18n.t(
        "Starter line “{line}” must be a full sequent — its formula has no turnstile ({symbols}).",
        placeholders("line", "symbols"),
      ),
    "A Prawitz proof has no “#n” hypothesis leaves — write each premise as its own assumption line.":
      i18n.t(
        "A Prawitz proof has no “#n” hypothesis leaves — write each premise as its own assumption line.",
      ),
    "An assumption carries a single discharge label; “{payload}” reads as a list.":
      i18n.t(
        "An assumption carries a single discharge label; “{payload}” reads as a list.",
        placeholders("payload"),
      ),
    "In the starter, the discharge mark “{label}” on line “{line}” doesn't match any assumption above it.":
      i18n.t(
        "In the starter, the discharge mark “{label}” on line “{line}” doesn't match any assumption above it.",
        placeholders("label", "line"),
      ),
    "In the starter, the assumptions discharged by mark “{label}” on line “{line}” must share one formula.":
      i18n.t(
        "In the starter, the assumptions discharged by mark “{label}” on line “{line}” must share one formula.",
        placeholders("label", "line"),
      ),
    "In the starter, assumption line “{line}” can't have premises.": i18n.t(
      "In the starter, assumption line “{line}” can't have premises.",
      placeholders("line"),
    ),
    // The syntax-tree exercise (`exercises/syntax-tree/authoring.ts`).
    "The scoring attribute must be whole or partial.": i18n.t(
      "The scoring attribute must be whole or partial.",
    ),
    "The depth attribute must be connectives or terms.": i18n.t(
      "The depth attribute must be connectives or terms.",
    ),
    "A syntax tree exercise takes one sentence, as a list item, and nothing after it.":
      i18n.t(
        "A syntax tree exercise takes one sentence, as a list item, and nothing after it.",
      ),
    "A syntax tree exercise needs a sentence to decompose, written as a list item: “- P ∧ Q”.":
      i18n.t(
        "A syntax tree exercise needs a sentence to decompose, written as a list item: “- P ∧ Q”.",
      ),
    "The sentence “{formula}” reads, but the language cannot print all of its parts, so its tree cannot be drawn.":
      i18n.t(
        "The sentence “{formula}” reads, but the language cannot print all of its parts, so its tree cannot be drawn.",
        placeholders("formula"),
      ),
    "The sentence “{formula}” is atomic, so there is nothing to decompose.":
      i18n.t(
        "The sentence “{formula}” is atomic, so there is nothing to decompose.",
        placeholders("formula"),
      ),
    'System “{system}” declares no “@syntax role sentence”, which a syntax tree needs to tell its sentences from their parts. Put the annotation on the sort of formulas, or draw the tree through its terms with depth="terms", which needs none.':
      i18n.t(
        'System “{system}” declares no “@syntax role sentence”, which a syntax tree needs to tell its sentences from their parts. Put the annotation on the sort of formulas, or draw the tree through its terms with depth="terms", which needs none.',
        placeholders("system"),
      ),
  };
}

export type DiagnosticStrings = ReturnType<typeof buildDiagnosticStrings>;

/**
 * The sentences a compiler diagnostic may carry. Derived from the builder so a
 * diagnostic cannot be worded in a way no catalog entry covers, and an entry
 * cannot go stale after the diagnostic that used it is reworded.
 */
export type DiagnosticMessageId = keyof DiagnosticStrings;
