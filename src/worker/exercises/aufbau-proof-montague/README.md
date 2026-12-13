# Montague proof exercise (`aufbau-proof-montague@1`)

The Kalish–Montague layout the Carnap book teaches. A **Show line** says what
the lines indented under it — its *box* — will establish; a **closing line**
at the Show line's own indentation, holding only a colon, a rule and the lines
it cites, finishes the box. Students write the proof as text in CodeMirror;
the editor draws each box as a bar from its Show line down to a corner under
its closing line. `montagueToAuf` translates the text into sequents for the
Aufbau compiler, and the server verifies the resulting MMB certificate
against the saved theory and goal, exactly as for the
[Fitch type](../aufbau-proof-fitch/README.md).

```md
:::aufbau-proof-montague{system="carnap-book-prop" id="hs"}
Derive P → R from P → Q and Q → R.

theorem hs: $ P->Q, Q->R ⊢ P->R $
----
Show: P->R
    P      :AS
    P->Q   :PR
    Q->R   :PR
    Q      :MP 3,2
    R      :MP 4,5
:CD 6
:::
```

The attributes, the body (prompt, goal, `----`, starter), `playground` and
`allow-sorry` are the Fitch directive's.

## The format and the system

The format owns layout: lines, boxes, how citations are written, which lines
are accessible. The **system** owns every rule — names, variants, what each
needs — as an MM0 theory, and the format adds none of its own. The built-in
systems are the Carnap book's `carnap-book-prop` and `carnap-book-fol`,
Kalish and Montague's `kalish-montague-sc` (the book's rules with a
classical ID and R) and `kalish-montague-qc` (first-order, instantiating to
variables, with EI; it and `carnap-book-fol` share `fol-core.mm0`), all
assembled from `logic/theories/montague/`, Hardegree's
`hardegree-sl`, his modal `hardegree-k` (with `-d`, `-t`, `-b`, `-4`, `-5`,
`-s4` and `-s5`, assembled from `logic/theories/montague/`), his absolute
modal `hardegree-l`, world theory `hardegree-wtl`, predicate logic
`hardegree-pl` and modal predicate logic over K `hardegree-mpl`, and
Bonevac's `bonevac-sl`. Each file's header says what it follows and where it departs.

What the format needs from a theory, it reads by role:

- `assumption`: the rule that assumes a formula in the box it sits in (`AS`);
- `premise`, optionally: the rule that cites one of the problem's premises
  (`PR`), checked against the goal by the engine;
- `turnstile` and `context-join`: how a sequent is written;
- `montague.closes-box`: every rule that closes a box (DD, CD, ID, &D, UD…).
  Only these may close one, on a closing line or a Show line
  (`rule_does_not_close`), and none may justify an ordinary line
  (`closing_rule_on_line`). It is declared rather than read off signatures:
  Hardegree's DD and REP, &D and &I, ↔D and ↔I are the same rule twice;
- `montague.closed-by.<rule>` and `montague.default-closing`, optionally: how
  a box closes without a closing line (below);
- on the sort the turnstile yields, facts about the whole system rather than
  any rule, all optional:
  - `montague.case-boxes`: lines indented under an assumption open a case
    box (below);
  - `montague.closing-lines` and `montague.rule-on-show`: the ways a box may
    close. A theory naming one refuses the other where it is written
    (`rule_on_show_not_taken`, `closing_line_not_taken`), and a box ended
    with neither is told the way it takes (`unclosed_show` or
    `show_needs_rule`); naming both, or neither, takes both. The line still
    closes its box, so the structure and the drawing do not change.
  - `montague.any-rule-closes`: a rule without `montague.closes-box` may
    close a box too, citing the box's last lines (`Show P & Q :&I`), as the
    old Carnap let Hardegree's do. Closing rules still keep off ordinary
    lines.
  - `montague.premises-at-top`: premise lines open the proof, before any
    other line (`premise_not_at_top`), as the old Carnap had Bonevac's.

Rule variants (CD's vacuous discharge, ID's four forms) and the freedom to
cite a rule's premises in any order are `@fallback` chains in the theory, not
a search in the format. A box that closes without a closing line is cited by
the first rule along its rule's chain whose shape the box supplies (enough
lines, its leading lines assumptions), so one name can cover rules of
different sizes, the most demanding first: Hardegree's unnumbered `SC` and
`∨D` name the six-case axiom, falling back through every smaller n.

## Translating boxes into contexts

The Fitch translator's scope machinery, with a different parser:

- A Show line opens a scope. An assumption line adds its formula to the
  scope it sits in, and every line carries its *ambient* context: the goal's
  premises and the assumptions of every box still open around it. The
  theory's slack context variables absorb what a cited line's smaller context
  lacks.
- In a theory with `montague.case-boxes`, an assumption line with lines
  indented deeper under it opens a **case box**, the Fitch rule that
  indentation is scope: a box with no Show line,
  whose scope holds that assumption alone, so cases written one after
  another do not stack (Hardegree's separation of cases). It closes nothing
  and emits nothing of its own; it ends at the first line indented no
  deeper than its assumption. Any other line with deeper lines under it is
  `case_needs_assumption`. Without the role such indentation is
  `inconsistent_indentation`, as the Carnap book has it.
- A Show line emits nothing where it stands. Its closing line emits the Show
  line's step — `l<show>: $ Γ ⊢ φ $ by RULE [refs]` — in the context
  *outside* the box, so the closing rule (CD, ID, DD, …) must account for the
  box's assumptions. The step keeps the Show line's label, which is what later
  lines cite, and compiler problems with it land on the closing line.
- A premise line's formula is not assumed anywhere: every context already
  starts from the goal's premises (`goalContextText`), and the engine refuses
  a `PR` line whose formula is not among them. A playground has no goal, so
  there the `PR` lines' formulas are the premises.

Citations follow the old Carnap's discipline: a cited line must lie in a box
still open at the citing line; a Show line can be cited only once its box has
closed; a closing line is never cited. A closing line sees its own box.

A box ends at the first line indented no deeper than its Show line. If that
is a closing line at the Show line's indentation, the box closes; otherwise
the Show line is **unclosed**, an error on that line. A box still open at the
end of the text is work in progress, not an error.

## Three ways to close a box

The old Carnap's Montague family differs in how a box closes, and every
variant is the same walk:

- **A closing line** (Kalish–Montague, the Carnap book): `:RULE refs` at the
  Show line's indentation, as above.
- **The rule on the Show line** (Hardegree): `Show P → Q :CD`. The box
  closes at the first line indented no deeper than its Show line, or at the
  end of the text, and its step is emitted right after the box's last line.
- **No rule** (Bonevac): `Show P → Q`. The box's first line decides: a line
  citing a rule with `montague.closed-by.<rule>` (ACP, AIP) closes it by that
  rule, and any other box closes by the `montague.default-closing` rule.
  Without either role a rule-less box needs its closing line.

A box that closes without a closing line cites its own *items*, which the
rule's signature counts (`box-rules.ts`, the old Carnap's `ProofType` derived
rather than declared). An item is a line directly in the box, or a case box
directly in it. A leading premise shaped like an assumption, `Γ , φ ⊢ φ`
with φ absent from the conclusion, takes one of the box's first items, which
must be assumptions (a case box offers its assumption line). The remaining
premises take the box's last items, less any the Show line cites itself,
which come last; a case box offers its last line, `Γ , φ ⊢ χ` with its
assumption still open. The two ends may share an item only if it is a case
box, so CD's box may be a single case box. So a theory orders a box rule's
premises as assumption lines, then the box's conclusions, then lines from
outside.

## What the student does not write

Some systems take a step whose justification is not on the page. The format
writes it for the engine, by role, and never knows what it means.

- **Implicit boxes.** A line citing a rule with `montague.implicit-box`
  (Kalish–Montague's EI, Hardegree's ◇O) opens a box the student does not
  see: its hypothesis joins that line's context and every later one, as a
  named unknown of the sort marked `montague.implicit-hypothesis` (`?h3`),
  which the opening rule's own conclusion fills. The box is discharged by the
  hidden rule `montague.closed-by.<rule>` names, at the closing of the
  innermost explicit box around it, or at the end. A closing rule that binds
  a name of its own (ND's world, UD's variable: `MontagueBoxRules.eigenRules`)
  is discharged just before, on the box's last line, since the hypothesis may
  mention that name; any other just after. `montague.new-instance` refuses an
  opening line that instantiates to a name an earlier line holds
  (`instance_not_new`). The hidden closers are `MontagueLineSpan.quiet`:
  never reported.
- **Arbitrary variables.** A box rule with `montague.arbitrary` (KM's UD)
  generalizes only on a variable free on no line *available* from its Show
  line: an earlier line not in a box closed by then and not a Show line
  still open, as Parsons' UCLA text states the rule (`variable_not_arbitrary`).
  What it generalizes is read off the lines, not the rule: a variable the
  Show line binds and the lines the closing cites hold free. The engine's
  eigenvariable proviso, which sees only what the conclusion depends on, is
  what soundness needs; this is the book's stricter condition, refused and
  never relied on. The old Carnap counted every earlier line, closed boxes
  included. What a closing generalizes is what the lines it cites hold free
  and its Show line does not: KM's variable, Hardegree's UD constant, ND's
  world.
- **Hardegree's "old".** A theory whose turnstile's sort says
  `montague.old-unless-boxed-or-cancelled` gives both checks Hardegree's
  definition instead (*Modal Logic*, ch. 4 §14, ch. 6 §11): a name or world
  is old when it occurs in an earlier line neither boxed nor cancelled. An
  open Show line makes one old and a cancelled one does not, the reverse of
  Parsons' availability, and a name a closed box used is new again. Both
  checks then report `name_old`, naming the line. Every Hardegree system with
  a "new" declares it.
- **Hidden assumptions.** A box rule with `montague.hidden-assumption` (ND,
  whose box assumes its new world exists) puts a named unknown (`?k5`) in the
  box's context and a quiet line stating it at the box's top, which the
  rule's premise fills when the box closes.
- **Side conditions.** A premise marked `side-condition.<n>.exact`
  (counting from 1; the roles are read by `exercise-kit/proof/search-slots.ts`)
  is one the student does not cite: Hardegree's "old world", a line in reach
  at the world a rule names. The format writes the tactic's placeholder,
  `exact?`, there, and the editor has the search fill it (`diagnose.ts`'s
  `fillSlots`, the page's language server) before compiling. The search hands back the citation,
  which goes into the step; the text is written from the steps and never
  read back. A rule's shape leaves these out.

The translation hands these over as data, `steps` and `unknowns`, alongside
the text.

### Telling the student what is wrong

These steps hide errors. A slot the search cannot fill is a hole, so its
line is not checked; an unknown whose line fails stays unsolved, and every
line depending on it is unfinished rather than checked; and the search fills
nothing while another line fails. So when the compile gives no certificate,
`diagnose.ts` looks again, for the marks only (the certificate is the first
compile's):

1. each unknown whose line failed leaves every context, with its hidden line,
   and its filling line and closers are admitted by `sorry!`;
2. each unfilled slot cites a `sorry!` copy of its own line's conclusion, and
   what still fails is an error (this takes the witness to sit at the
   conclusion's world, as it does in K and its extensions);
3. the search runs again with every failing line admitted, and a slot still
   empty is a warning, `side_condition_unmet`, on its line.

The pass's compiles read a `sorry!` as the exercise does, and set aside only
the lines the pass admitted itself, so a student's own `sorry!` is reported as
the editor reports it. Its errors replace the compile's line errors; the
compile's warnings stand.

The editor, the tests' helper and `scripts/showcase-verify.ts` run one
sequence, `checkMontague`: fill, compile, and the pass where the compile
certified nothing. A failed pass leaves the compile's word standing.

The editor hands each run its engine through `whileCurrent`, so a run an
edit has overtaken starts no further search or compile: the page has one
search, whose requests queue, and an overtaken run would otherwise search
ahead of the run that replaced it.

A proof with neither unknowns nor slots skips all of it, and a theory without
side conditions never loads the language server. A failing proof costs up to
two more fills and three more compiles: about 130–170 ms in Chromium for the
book's examples, against 65–175 ms for checking a correct one.

The line the search looks for is open (`χ / i`), so on engine 0.0.20 a
theory had to mark its rules concluding any line, and its numbered families,
`@auto bridge`, or an unmet side condition took twenty seconds to report.
Since 0.0.21 `exact?` tries only what its line allows, and no annotation is
needed. A search costs about 14 ms a slot, whatever the proof's length, and
`fillSlots` asks at every slot of one text per round, so the server analyzes
the proof once a round rather than once a slot; the search session sends a
document only when its text has changed. Forty side conditions take about
half a second in Bun, a book-sized proof well under a tenth. The slot stays
`exact?` rather than the newer `ref?` (a line in reach only), because a
witness at the actual world may be the theory's `root` axiom, which no line
states.

## Unfinished boxes and the drawing

The end of the text is not something the student wrote, so it is never
taken as a claim that a box is done:

- A box with a closing line, or one a less-indented line ends, is the
  student's claim: its closing is checked and any problem is reported (in
  the Carnap book a dedent without a closing line is `unclosed_show`).
- A box still open at the end is quiet. With a closing line to come, nothing
  is emitted for it. Where the end closes it (Hardegree, Bonevac) its
  closing is tried only if the box is long enough and opens with the
  assumptions its rule takes; the source lines of those tried closings are
  `quietLines`, whose compiler problems the editor drops. A finished proof
  is certified; an unfinished one is marked "Not finished yet", with no
  message on a line, by the rule every proof editor shares (#551).

The drawing follows the same line (`montagueBoxGeometry`). A box something
ended gets a corner under its last line and its "Show" struck out, whether
or not it closed correctly: the squiggles say that. A box still open at the
end is drawn open, unless `complete` says the whole proof is certified. The
editor passes the ✓ (withheld under `feedback="none"`), and the review page
the recorded verdict (`ExerciseReviewContext.accepted`, given only where
correctness may be revealed, as `data-complete`). A case box is drawn as a
bar from its assumption line, with no top edge since it has no "Show" to
strike. Whether there are case boxes is the one fact the drawing takes from
the theory: the editor reads it there, and the review page, which has no
theory, gets it as `data-case-boxes`.

## Implementation

- `types.ts`: kind, answer kind, public/answer shapes and guards.
- `translate.ts`: the walk, the translation, `montagueBoxGeometry`.
- `box-rules.ts`: a theory's typed assumptions, closing roles and box rule
  shapes, read once per theory text; and `unknownMontagueRoles`, the
  `montague.*` roles nothing reads where they are declared.
- `diagnose.ts`: filling side conditions, the diagnosis pass, and
  `checkMontague`, the whole check, with the search and the compiler handed
  in (`src/client/montague-diagnosis.ts` in the browser,
  `tests/helpers/montague-diagnosis.ts` in Bun).
- `authoring.ts`: directive compilation, role checks, starter warnings, and
  a warning for each `montague.*` role the format does not read.
- `assessment.ts`: normalization, certificate verification, review.
- `read-only-view.ts`: inert markup and the review element.
- `strings.ts`, `diagnostic-messages.ts`: interface text, and the
  code-to-sentence map the editor needs (its own module, so the browser bundle
  does not reach the string builders).
- `src/client/components/carnap-aufbau-proof-montague-v1.ts`: the editor.

The answer is `{ montagueText, proofText, mmb }` (plus `goal` in a
playground); the stored answer drops `mmb`. `proofText` is the text the
certificate was compiled from, side conditions filled, so it compiles again
without the search.

Tests: `montague-translate`, `montague-verify` (the Carnap book's worked
derivations and problem solutions, compiled and verified for real),
`montague-modal` (Hardegree's chapter 4 examples and counterfeits, partial
and broken proofs, and the K+ systems, through the search and the diagnosis
pass, with the marks each earns), `montague-qc` (Kalish and Montague's EI and
UD, with the cases where the book's conditions are stricter than the
engine's, and the worked derivations, answers and fallacies of Parsons'
UCLA text, ch. 3 §§6–8 and ch. 4 §3), `montague-hardegree` (L, WT(L), PL
and MPL from Hardegree's chapters 3 and 6, with counterfeits for each "new",
and K's reuse of a world from a closed box), `montague-exercise`, and
`dom/montague-element`.

## Not yet

- `D-` derived rules.
