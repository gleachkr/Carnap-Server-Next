# Lemmon proof exercise (`aufbau-proof-lemmon@1`)

The layout of E. J. Lemmon's *Beginning Logic*: no subproofs, and each line
begins with the numbers of the assumptions it depends on. Students write the
proof as text in CodeMirror. `lemmonToAuf` translates the text into sequents
for the Aufbau compiler, and the server verifies the resulting MMB certificate
against the saved theory and goal, exactly as for the
[Fitch type](../aufbau-proof-fitch/README.md).

```md
:::aufbau-proof-lemmon{system="lemmon" id="mt"}
Derive -P from P → Q and -Q, without MTT.

theorem mt: $ P -> Q ; -Q ⊢ -P $
----
1     P -> Q   :A
2     -Q       :A
3     P        :A
1,3   Q        :1,3 MPP
1,2,3 Q & -Q   :4,2 &I
1,2   -P       :3,5 RAA
:::
```

The attributes, the body (prompt, goal, `----`, starter), `playground` and
`allow-sorry` are the Fitch directive's. How a line is written is in the
[authoring reference][authoring].

## The translation

A line states a sequent: the formulas of the lines in its column, then its
own. Line 4 above is emitted as

```text
l4: $ P → Q ; P ⊢ Q $ by modus_ponens [l1, l3]
```

The **column** is the numbers at the start of a line. `translate.ts` checks it
against the line's citations. An assumption's holds its own number and no
other. Any other line's is the union of the columns of the lines it cites,
less what its rule discharges. The cited lines' columns are taken as written,
so a wrong one is reported once, on its own line, and not on every line that
relies on it.

**Discharge** is inferred from the rule's signature, by
`exercise-kit/proof/citation-shapes.ts`, as a Fitch range is. A premise that
assumes a formula the conclusion does not is a discharge, cited as the
assumption's line and the line proved from it. Premises that assume the same
formula share one assumption. Only the second line reaches the `.auf`, as the
rule's premise. So a rule's discharge is never declared, and a theory made for
Fitch or Prawitz proofs works as it stands. `citations.ts` tells which line
cited is which: the assumptions are those in brackets, if any are, and
otherwise the first arrangement of the lines in which each is an assumption
and each line proved from one depends on it.

**The engine does not always check the column.** The forallx systems let a
rule's conclusion assume more than its premises do, which a Fitch proof
depends on. In those, a column listing too much still earns a certificate, and
only the editor refuses it, before anything is compiled. The rules of the
systems made for this format do not, so there the certificate vouches for the
column.

**Unused premises.** A proof need not use every premise of its goal, but its
last line then proves a shorter sequent. Where the theory names a rule by
`@syntax role weakening`, the translator adds a line the student does not see,
citing it, with the goal's premises added. Its span is `quiet`: the editor
does not report the compiler's problems with it. A playground has no such
line.

**Premises** are assumptions. A line by the theory's `@syntax role premise`
rule must also state one of the goal's premises (`goalPremiseTexts`), and
nothing else about it differs. The check is the editor's: to the engine such a
line is an assumption.

**Truth-functional consequence** (Goldfarb's TF) is a decision, not a rule, so
`exercise-kit/proof/consequence.ts` makes it. From rules the theory marks by
role it builds a truth tree, each step a line of the `.auf` that the student
does not see, ending in the student's own. A tree that stays open is the error
that the line does not follow. Nothing is trusted: the engine checks every
step, and a wrong tree would earn no certificate.

**Flagged lines** (Goldfarb's EII). From `∃x φ`, EII writes φ for a new
variable as a further premise, and EIE discharges it. What the line's number
stands for in a column is `∃xφ → φ`, the Henkin hypothesis that
`kalish-montague-qc`'s EI opens its implicit box with. That makes EIE sound
whatever has been discharged since, the existential's own premises included.
The theory marks the two rules `lemmon.flagged` and `lemmon.unflags`; the
conditional is its `conditional` role. The engine keeps the variable out of
EIE's conclusion and premises. That it is new, and the one the line has, the
translator checks.

## Files

- `lines.ts`: one line's parts. The translator, the editor's Shift-Alt-F and
  the review all read lines here.
- `rules.ts`: what the theory says of its rules, by role.
- `citations.ts`: what a line cites, against the rule it cites it for.
- `translate.ts`: the proof's `.auf`, and the rest of the checks.
- `diagnostic-messages.ts`: the checks' wording, apart from `strings.ts` for
  the reason the Montague type's is.
- `read-only-view.ts`: the markup. A review is a table in the book's columns,
  drawn by the server, and loads no script.

The client element is `src/client/components/carnap-aufbau-proof-lemmon-v1.ts`,
over the shared `line-proof-element.ts`. The tests are `tests/lemmon-*.test.ts`
and `tests/dom/lemmon-element.test.ts`.

## Systems

All the old Carnap's Lemmon-style systems: `lemmon`, `lande`, `tomassi`,
`goldfarb`, `goldfarb-plus` and `goldfarb-prop`. All but the last are composed
from `logic/theories/lemmon/`, where each has a header saying what it follows
and where it departs.

[authoring]: ../../../../docs/carnap-markdown-v1.md#aufbau-proof-lemmon-directive
