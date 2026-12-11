import type { Context } from "hono";
import { raw } from "hono/html";
import type { FC } from "hono/jsx";
import type { OutdatedTheory } from "../application/content";
import type { DiagnosticMessageId } from "../application/content/diagnostic-strings";
import type { DiagnosticSeverity } from "../application/content/diagnostics";
import type {
  CompiledTheoryArtifact,
  TheoryFileContents,
} from "../application/content/mm0";
import type {
  ContentItem,
  ContentRevisionSummary,
  ContentSharing,
  ContentSourceFormat,
} from "../domain/content";
import {
  CONTENT_DETAILS_MAX_LENGTH,
  CONTENT_SHARING_VALUES,
  CONTENT_SOURCE_FORMATS,
  CONTENT_TITLE_MAX_LENGTH,
  ITEM_LINK_PREFIX,
  isMm0Format,
} from "../domain/content";
import { type AppBindings, publicOrigin } from "../http";
import {
  splitAtValue,
  type TranslatableMessage,
  type Translator,
  translateMessage,
  VALUE,
} from "../i18n/translator";
import { hostedTheoryPath, hostedTheoryRevisionId } from "../logic/theories";
import { contentCrumb, contentItemCrumb } from "./breadcrumbs";
import {
  ArchiveToggle,
  BarField,
  ChoiceNotes,
  ContentFrame,
  CopyField,
  CreateBar,
  CsrfInput,
  EmptyState,
  ErrorSummary,
  ModalDialog,
  Notice,
  Sheet,
  StatusBadge,
  SummaryStrip,
  shortCreateLabel,
  splitView,
  TableFilter,
  TableFilterControl,
  TableScroll,
  Time,
  tableFiltered,
} from "./components";
import type { ContentDocumentModel } from "./content-document";
import { renderContentDocument } from "./content-document";
import {
  DownloadIcon,
  LinkIcon,
  PenIcon,
  PeopleIcon,
  TrashIcon,
  WarningIcon,
} from "./icons";
import { type PageStatus, renderShell, useI18n } from "./layout";
import { outdatedTheoryText, revisionDetailsText } from "./revisions";
import { SortHeader } from "./table-sort";
import {
  EDITOR_UI_STRINGS_ATTRIBUTE,
  editorUiStrings,
  markdownFoldStrings,
  uiStringsScript,
} from "./ui-strings";

/**
 * What a fresh item's editor opens with, in the item's own format. A theory
 * item used to open on the Markdown lesson, which its editor cannot save: the
 * first thing its author saw was a compile error in a format they had not
 * chosen.
 *
 * The MM0 starter is a language and a proof system both — a sentence role,
 * two connectives with roles, one rule — because that is the file an
 * instructor most often wants: something `system=` will take *and* a proof can
 * cite. Each annotation carries a line saying what it buys, since the shipped
 * theories under /theories are the only other examples and they are long.
 */
export function sampleSource(format: ContentSourceFormat): string {
  if (format === "mm0-fragment") {
    return `-- Rules to add to a theory. A fragment may mention what it does not
-- declare: whatever imports it has to declare that first.
--
-- To import this one, in a theory or an aufbau-mm0 block, below the
-- declarations it needs (its revision page shows its address):
--
--   import "/content/revisions/.../theory.mm0";

axiom ax_k (p q: wff): $ p -> q -> p $;
`;
  }

  if (format === "mm0") {
    return `-- A small propositional language with one rule, to start from.
-- The shipped systems are longer examples of the same shape:
-- /theories/carnap-prop.mm0 is this language in full.

-- Where one token of a student's formula ends and the next begins.
-- Every operator spelling goes here, so that \`P->Q\` reads without spaces.
--| @syntax delimiter $ ( ) ~ -> $
delimiter $ ( ) $;

-- The sort a student's formula is read at. Without this role the file is
-- a proof system only, and \`system=\` will not take it as a language.
--| @syntax role sentence
provable sort wff;

term P: wff;
term Q: wff;
term R: wff;

-- A role tells the exercise types what a connective means; the spelling
-- between the dollars is what a student types.
--| @syntax role negation
term not (p: wff): wff;
prefix not: $~$ prec 50;

--| @syntax role conditional
term imp (p q: wff): wff;
infixr imp: $->$ prec 30;

-- A rule a proof can cite, by this name.
axiom ax_k (p q: wff): $ p -> q -> p $;
`;
  }

  return `# Sample exercise

Read the prompt and choose an answer.

::::multiple-choice{#sample title="Sample" points="1"}
Which option is correct?

- [ ] first | The first option
- [x] second | The second option
::::`;
}

/**
 * The download beside a listed revision: its source, as a file, for an author
 * who would rather edit it in their own editor and upload the result. A link
 * rather than a form because it takes nothing and changes nothing; the server
 * sends it as an attachment, and the `download` attribute says so in the
 * markup too.
 *
 * On revisions and not on the library's items, because a download is of a
 * fixed thing: the item is a title over a history, and which revision "the
 * item's source" meant was a rule (the newest) a reader had no way to see.
 *
 * The label names what is being downloaded, because a column of identical
 * "Download" links tells a reader listening to the page which row they are on
 * and nothing else.
 */
const SourceDownload: FC<{
  readonly href: string;
  readonly label: string;
}> = ({ href, label }) => (
  <a
    aria-label={label}
    class="icon-button"
    download
    href={href}
    title={label}
  >
    <DownloadIcon />
  </a>
);

/**
 * The control that renames an item: the icon on its library row, and the
 * dialog it opens. Beside archiving, the other thing an author does to the
 * item as a whole, rather than on the item's page, which is about its
 * revisions.
 */
const ItemTitleEdit: FC<{
  readonly context: Context<AppBindings>;
  readonly item: ContentItem;
}> = ({ context, item }) => {
  const i18n = useI18n();
  const dialogId = `title-${item.id}`;
  const fieldId = `${dialogId}-field`;
  const label = i18n.t("Rename {name}", { name: item.title });

  return (
    <>
      <button
        aria-label={label}
        class="icon-button"
        data-dialog-target={dialogId}
        title={label}
        type="button"
      >
        <PenIcon />
      </button>
      <ModalDialog id={dialogId} title={i18n.t("Rename content item")}>
        <form action={`/content/${item.id}/title`} method="post">
          <CsrfInput context={context} />
          <label for={fieldId}>
            {i18n.t("Title")}
            <br />
            <input
              id={fieldId}
              maxlength={CONTENT_TITLE_MAX_LENGTH}
              name="title"
              required
              value={item.title}
            />
          </label>
          <button class="secondary" type="submit">
            {i18n.t("Save changes")}
          </button>
        </form>
      </ModalDialog>
    </>
  );
};

/**
 * The Markdown a lesson links an item by, ready to paste: the item's title as
 * the text, so the link reads as what it opens. A bracket or backslash in the
 * title would end or escape the link text early, so those are escaped.
 */
function itemLinkMarkdown(item: ContentItem): string {
  const text = item.title.replace(/[\\[\]]/g, "\\$&");

  return `[${text}](${ITEM_LINK_PREFIX}${item.id})`;
}

/**
 * Copies a lesson's `item:` link from its library row. The item's id is
 * otherwise only in its page's address, and the links the sharing dialog hands
 * out name one revision — pasted into a lesson, those stay on that revision
 * when the item moves on, which an `item:` link does not.
 *
 * A theory has none: a lesson names a theory by a revision's address, which
 * the revision's own page and sharing dialog give out.
 */
const ItemLinkCopy: FC<{ readonly item: ContentItem }> = ({ item }) => {
  const i18n = useI18n();
  const label = i18n.t("Copy a link to {name} for a lesson", {
    name: item.title,
  });

  return (
    <button
      aria-label={label}
      class="icon-button"
      data-copy-text={itemLinkMarkdown(item)}
      title={label}
      type="button"
    >
      <LinkIcon />
    </button>
  );
};

/**
 * The library's rows, active or archived: the same table either way, with
 * the date column saying when the item was last written or when it was put
 * away, and the actions column offering the way across. Downloads are on the
 * item's page, one per revision.
 */
const ItemsTable: FC<{
  /** Whether this is the archived drawer's table, or the active one. */
  readonly archived: boolean;
  readonly canAuthor: boolean;
  readonly context: Context<AppBindings>;
  /** Whether the drawer below holds anything: "none" and "all archived" are
   * different facts, and the first sentence would be a lie under the second. */
  readonly hasArchived: boolean;
  readonly items: readonly ContentItem[];
  /** Items whose latest revision is built on a theory that has changed. */
  readonly outdated: ReadonlySet<string>;
}> = ({ archived, canAuthor, context, hasArchived, items, outdated }) => {
  const i18n = useI18n();

  if (items.length === 0) {
    // "You have not written any yet" is an invitation, and reads as a taunt to
    // somebody who cannot. The sheet's description says why; this says what.
    return (
      <EmptyState>
        {hasArchived
          ? i18n.t("All of your content items are archived.")
          : canAuthor
            ? i18n.t("You have not created any content items yet.")
            : i18n.t("You do not own any content items.")}
      </EmptyState>
    );
  }

  // Each drawer filters its own rows, so each has its own id.
  const filterId = archived ? "archived-content-filter" : "content-filter";

  return (
    <TableFilter
      empty={i18n.t("No content item matches.")}
      id={filterId}
      rows={items.length}
    >
      <TableScroll phoneList>
        <thead>
          <tr>
            <SortHeader
              aside={
                tableFiltered(items.length) ? (
                  <TableFilterControl
                    label={i18n.t("Filter content")}
                    target={filterId}
                  />
                ) : undefined
              }
              label={i18n.t("Title")}
            />
            {/* Sortable, because the reason to look is usually "where are my
              theories" — an author has many lessons and a few of these. */}
            <SortHeader label={i18n.t("Kind")} />
            <SortHeader
              label={archived ? i18n.t("Archived") : i18n.t("Updated")}
            />
            {/* Renaming and archiving need the permission that made the item,
              as sharing does; an author who has lost it is not offered a
              control the server would refuse, and with nothing to put in it
              the column is not drawn. */}
            {canAuthor ? <th scope="col">{i18n.t("Actions")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const when = archived ? (item.archivedAt ?? "") : item.updatedAt;

            return (
              <tr>
                <td>
                  <a href={`/content/${item.id}`}>{item.title}</a>
                  {outdated.has(item.id) ? <OutdatedMark /> : null}
                </td>
                <td>{sourceFormatLabel(i18n, item.sourceFormat)}</td>
                {/* The instant behind the localized date, which does not sort. */}
                <td data-sort-value={when}>
                  {when.length === 0 ? null : <Time value={when} />}
                </td>
                {canAuthor ? (
                  <td>
                    {item.sourceFormat === "markdown" ? (
                      <ItemLinkCopy item={item} />
                    ) : null}
                    <ItemTitleEdit context={context} item={item} />
                    <ArchiveToggle
                      archived={item.archivedAt !== null}
                      context={context}
                      name={item.title}
                      path={`/content/${item.id}`}
                    />
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </TableScroll>
    </TableFilter>
  );
};

/**
 * A warning mark after an item's title, when its latest revision is built on a
 * theory that has changed since. Only the exceptional row carries anything, so
 * the mark rides the title cell rather than taking a column; the item's page,
 * one click away, says which theory and what to do.
 */
const OutdatedMark: FC = () => {
  const i18n = useI18n();
  const label = i18n.t("A theory this lesson uses has changed");

  return (
    <span aria-label={label} class="outdated-mark" role="img" title={label}>
      {" "}
      <WarningIcon />
    </span>
  );
};

/** The library's word for what an item holds. */
function sourceFormatLabel(
  i18n: Translator,
  sourceFormat: ContentSourceFormat,
): string {
  switch (sourceFormat) {
    case "markdown":
      return i18n.t("Lesson");
    case "mm0":
      return i18n.t("Theory");
    case "mm0-fragment":
      return i18n.t("Theory fragment");
  }
}

const UPLOAD_DIALOG_ID = "content-upload-dialog";

/**
 * The library footer: the create bar for an empty item, and beside it the
 * way to make one from a file (gh #40), which opens {@link UploadItemDialog}.
 * The same row as the Revisions footer's upload bar and Create revision.
 */
const ContentItemCreateBar: FC<{
  readonly context: Context<AppBindings>;
}> = ({ context }) => {
  const i18n = useI18n();

  return (
    <div class="create-actions">
      <CreateBar
        action="/content"
        context={context}
        shortLabel={shortCreateLabel(i18n)}
        submitLabel={i18n.t("Create content item")}
      >
        <BarField label={i18n.t("Content item title")}>
          <input maxlength={CONTENT_TITLE_MAX_LENGTH} name="title" required />
        </BarField>
        <SourceFormatSelect />
      </CreateBar>
      <button
        class="button secondary"
        data-dialog-target={UPLOAD_DIALOG_ID}
        type="button"
      >
        {i18n.t("Upload file")}
      </button>
      <UploadItemDialog context={context} />
    </div>
  );
};

/**
 * A new item made from a file, as old Carnap's upload did: the kind follows
 * the file's extension, and the title its name unless one is given. Saving
 * compiles the file as the item's first revision; a file that does not
 * compile opens the new item's editor on it, with the errors by line.
 */
const UploadItemDialog: FC<{ readonly context: Context<AppBindings> }> = ({
  context,
}) => {
  const i18n = useI18n();
  const fileId = `${UPLOAD_DIALOG_ID}-file`;
  const titleId = `${UPLOAD_DIALOG_ID}-title`;

  return (
    <ModalDialog id={UPLOAD_DIALOG_ID} title={i18n.t("Upload a file")}>
      <form action="/content" enctype="multipart/form-data" method="post">
        <CsrfInput context={context} />
        <label for={fileId}>
          {i18n.t("File")}
          <br />
          <input
            accept=".md,.markdown,.mm0,.txt,text/markdown,text/plain"
            id={fileId}
            name="sourceFile"
            required
            type="file"
          />
        </label>
        <p class="small">
          {i18n.t(
            "A .mm0 file becomes a theory or a theory fragment, and any other file a lesson.",
          )}
        </p>
        <label for={titleId}>
          {i18n.t("Title")}
          <br />
          <input
            id={titleId}
            maxlength={CONTENT_TITLE_MAX_LENGTH}
            name="title"
            placeholder={i18n.t("The file's name")}
          />
        </label>
        <button class="secondary" type="submit">
          {i18n.t("Create content item")}
        </button>
      </form>
    </ModalDialog>
  );
};

/**
 * What kind of source the new item will hold — the one thing about an item
 * that cannot be changed afterwards, which is why it is asked here and nowhere
 * else. Both creation surfaces use it so the two cannot drift.
 *
 * The labels avoid "markdown" and "MM0": an author choosing between them is
 * choosing between writing a lesson and writing the logic a lesson is set in,
 * and the file formats follow from that rather than the other way round.
 */
const SOURCE_FORMAT_FIELD_ID = "content-source-format";

const SourceFormatSelect: FC<{ readonly labelled?: boolean }> = ({
  labelled,
}) => {
  const i18n = useI18n();
  const label = i18n.t("Kind");
  const options = (
    <>
      {CONTENT_SOURCE_FORMATS.map((format) => (
        <option value={format}>{sourceFormatLabel(i18n, format)}</option>
      ))}
    </>
  );

  // The create bar is a row of controls, so its label is a bar field's;
  // the standalone form lays its fields out as a column of its own.
  if (labelled !== true) {
    return (
      <BarField label={label}>
        <select name="sourceFormat">{options}</select>
      </BarField>
    );
  }

  return (
    <label for={SOURCE_FORMAT_FIELD_ID}>
      {label}
      <br />
      <select id={SOURCE_FORMAT_FIELD_ID} name="sourceFormat">
        {options}
      </select>
    </label>
  );
};

const ContentItemForm: FC<{
  readonly context: Context<AppBindings>;
  readonly title?: string;
}> = ({ context, title }) => {
  const i18n = useI18n();

  return (
    <form action="/content" method="post">
      <CsrfInput context={context} />
      <label>
        {i18n.t("Title")}
        <br />
        <input name="title" required value={title ?? ""} />
      </label>
      <SourceFormatSelect labelled />
      <button type="submit">{i18n.t("Create content item")}</button>
    </form>
  );
};

/**
 * One compiler complaint, as the editor page receives it: a code, a line, a
 * severity, and the message still unworded (see {@link TranslatableMessage}).
 * Wording it is this view's job, because the compiler that produced it —
 * which also runs in the author's browser — has no translator.
 */
export interface Diagnostic extends TranslatableMessage {
  readonly code: string;
  readonly line: number;
  readonly message: DiagnosticMessageId;
  readonly severity: DiagnosticSeverity;
}

export const DiagnosticsList: FC<{
  readonly diagnostics: readonly Diagnostic[];
}> = ({ diagnostics }) => {
  const i18n = useI18n();

  if (diagnostics.length === 0) {
    return null;
  }

  return (
    <ul class="diagnostics">
      {diagnostics.map((item) => {
        // The code is a <code> element, so the sentence is split around it
        // rather than assembled from fragments in English order.
        const [before, after] = splitAtValue(
          i18n.t("{code} line {line}: {message}", {
            code: VALUE,
            line: item.line,
            message: translateMessage(item, i18n),
          }),
        );

        // Errors are unclassed: red is the list's own colour, so only the
        // exception needs saying — and it has to be said here too, or a
        // warning is red until the browser's own compile repaints it.
        return (
          <li class={item.severity === "warning" ? "warning" : undefined}>
            {before}
            <code>{item.code}</code>
            {after}
          </li>
        );
      })}
    </ul>
  );
};

const SOURCE_FIELD_ID = "revision-source";
const SOURCE_LABEL_ID = "revision-source-label";

/**
 * The revision authoring sheet: a Markdown source field whose compiled preview
 * lives in the split's other column. The preview bundle recompiles on typing
 * pauses (with the same compiler the server runs) and rewrites the frame's
 * srcdoc and the diagnostics under the field; the form itself only ever saves.
 *
 * The field is a textarea here and stays one in the DOM — it is what carries
 * `sourceText` to the server. The bundle hides it behind a CodeMirror view and
 * writes the edited document back through it, so the save path is the same
 * whether or not the enhancement ran, and without JS the page still shows the
 * server-compiled preview of the initial source.
 */
const RevisionEditor: FC<{
  readonly context: Context<AppBindings>;
  readonly details: string;
  readonly diagnostics: readonly Diagnostic[];
  readonly itemId: string;
  readonly sourceFormat: ContentSourceFormat;
  readonly sourceText: string;
}> = ({
  context,
  details,
  diagnostics,
  itemId,
  sourceFormat,
  sourceText,
}) => {
  const i18n = useI18n();
  const theory = isMm0Format(sourceFormat);

  /*
   * No heading on the sheet. The breadcrumb already ends in "New revision"
   * and the view switch says "Write" over this column, so a card titled the
   * same thing under them was the page's name a third time — and its blurb,
   * on a phone, was the first screenful of an editor. The sheet's frame now
   * starts at the source; the field's name lives in the hidden label below.
   */
  return (
    <form action={`/content/${itemId}/revisions/new`} method="post">
      <Sheet
        className="source-sheet"
        footer={
          <div class="sheet-actions">
            {/* The note travels with the save, in the footer beside it, because
                it describes the act rather than the document: it is not part of
                the source and never reaches a student. Prefilled rather than
                hinted, since the only source of a value here is a submission the
                compiler just rejected — the author should not retype it. */}
            <BarField label={i18n.t("Revision details")}>
              <input
                name="details"
                placeholder={i18n.t("What changed, optional")}
                value={details}
              />
            </BarField>
            <div class="action-pair">
              {/* The way out that does not save — the same place the breadcrumb
                  goes, said again where the decision is being made. A revision
                  is immutable once created, so leaving is a real choice and not
                  just the absence of one. Unsaved source still gets its warning
                  on the way out; this link is what the reader answers it from. */}
              <a class="button ghost" href={`/content/${itemId}`}>
                {i18n.t("Cancel")}
              </a>
              <button type="submit">{i18n.t("Create revision")}</button>
            </div>
          </div>
        }
      >
        <CsrfInput context={context} />
        {/* Off-screen, not absent. The sheet's own heading and description
            already say what this field is, and the editor fills the card, so a
            second visible label was noise — but it is still the accessible name
            for the textarea and, through `aria-labelledby`, for the CodeMirror
            view the preview bundle puts in front of it. That view's editable
            surface is a div, which `for` cannot bind to, so the name has to come
            from an element with an id. */}
        <label
          class="visually-hidden"
          for={SOURCE_FIELD_ID}
          id={SOURCE_LABEL_ID}
        >
          {theory ? i18n.t("MM0 source") : i18n.t("Carnap Markdown")}
        </label>
        <textarea
          data-editor-source
          // What the preview bundle compiles this with. Said outright rather
          // than left to be inferred from the page's shape: an MM0 item used
          // to be recognized as "the editor with no preview column beside
          // it", which meant a bundle that no longer recognized the column
          // read a Markdown lesson as a theory and listed every line of it as
          // an error.
          data-source-format={sourceFormat}
          id={SOURCE_FIELD_ID}
          name="sourceText"
          required
          rows={18}
          // Carnap Markdown is mostly directive names, attribute keys, and
          // logical operators; a spellchecker marks nearly all of it, which
          // buries the words an author would actually want flagged. (CodeMirror
          // turns it off itself, so this is the no-JS path.) MM0 is the same
          // argument with nothing but machinery in it.
          spellcheck={false}
        >
          {sourceText}
        </textarea>
        <div data-editor-diagnostics>
          <DiagnosticsList diagnostics={diagnostics} />
        </div>
      </Sheet>
    </form>
  );
};

/**
 * The Revisions sheet footer: a link to the manual editor (the rich authoring
 * flow, which gets its own route) plus a compact inline upload bar for creating
 * a revision straight from a file.
 *
 * The picker is filtered by the item's format, and names the same extension
 * the download hands out for it. That closes the round trip an author takes a
 * revision out on: a theory saved as `.mm0` has to be offerable back, and a
 * picker that only lists Markdown would hide the file they had just saved.
 * The server reads whatever arrives either way — this is a hint about what to
 * look for, not a check.
 */
const RevisionFooterActions: FC<{
  readonly context: Context<AppBindings>;
  readonly itemId: string;
  readonly sourceFormat: ContentSourceFormat;
}> = ({ context, itemId, sourceFormat }) => {
  const i18n = useI18n();
  const theory = isMm0Format(sourceFormat);

  return (
    <div class="create-actions">
      <form
        action={`/content/${itemId}/revisions`}
        class="create-bar"
        enctype="multipart/form-data"
        method="post"
      >
        <CsrfInput context={context} />
        <BarField
          label={theory ? i18n.t("MM0 file") : i18n.t("Carnap Markdown file")}
        >
          <input
            accept={
              theory
                ? ".mm0,.txt,text/plain"
                : ".md,.markdown,.txt,text/markdown,text/plain"
            }
            name="sourceFile"
            required
            type="file"
          />
        </BarField>
        <BarField label={i18n.t("Revision details")}>
          <input
            name="details"
            placeholder={i18n.t("What changed, optional")}
          />
        </BarField>
        <button class="secondary" type="submit">
          {i18n.t("Upload revision")}
        </button>
      </form>
      <a class="button" href={`/content/${itemId}/revisions/new`}>
        {i18n.t("Create revision")}
      </a>
    </div>
  );
};

/**
 * What each scope is called to the author choosing it. Named by who it lets
 * in rather than by the word stored, because "authors" is a word about this
 * site's permissions and the question being asked is about people.
 *
 * Kept to two or three words because the same phrase labels the row's badge.
 * What the choice actually permits is said in full underneath it, by
 * {@link sharingHint}, rather than crammed into the option.
 */
function sharingLabel(i18n: Translator, sharing: ContentSharing): string {
  switch (sharing) {
    case "public":
      return i18n.t("Anyone with the link");
    case "authors":
      return i18n.t("Content authors");
    default:
      return i18n.t("Only you");
  }
}

/**
 * A shared revision's mark in the revisions table, as a state rather than the
 * picker's answer to "who may open it": "Content authors" alone beside a
 * revision's note read as part of the note. Neutral, since being shared is
 * the author's choice and not a condition to warn about.
 */
function sharedLabel(
  i18n: Translator,
  sharing: Exclude<ContentSharing, "private">,
): string {
  return sharing === "public"
    ? i18n.t("Shared by link")
    : i18n.t("Shared with authors");
}

/**
 * The same choice as a sentence: who, exactly, may open this revision.
 *
 * One line per scope, all three rendered, and the script in the shell shows
 * the one the select is on. Each says "with the link", because none of the
 * three lists a revision anywhere a stranger could browse — sharing widens who
 * an address answers to, and nothing else.
 */
function sharingHint(i18n: Translator, sharing: ContentSharing): string {
  switch (sharing) {
    case "public":
      return i18n.t("Anyone with the link can view this revision");
    case "authors":
      return i18n.t(
        "Anyone on the site who can author content and has the link can view this revision",
      );
    default:
      return i18n.t("Only you may view this revision");
  }
}

/**
 * Who may read one revision, as a dialog on that revision's row.
 *
 * A revision is what has an address — sharing means handing somebody the URL
 * of one — so this is per row rather than a panel on the item, and the
 * badge beside the row's name is what says which ones are out.
 *
 * The only prose left is the line under the select, which says the chosen
 * scope back as a sentence, and — for a theory alone — the one consequence an
 * author cannot see from here: what a colleague names from a lesson is frozen
 * into it and read by their own students, so there is no scope that permits
 * the naming and withholds the text.
 */
const RevisionSharingDialog: FC<{
  readonly context: Context<AppBindings>;
  readonly dialogId: string;
  readonly revision: ContentRevisionSummary;
}> = ({ context, dialogId, revision }) => {
  const i18n = useI18n();
  const theory = isMm0Format(revision.sourceFormat);
  const origin = publicOrigin(context);

  return (
    <ModalDialog
      id={dialogId}
      title={i18n.t("Sharing for {name}", {
        name: revisionDetailsText(i18n, revision.details),
      })}
    >
      <form
        action={`/content/revisions/${revision.id}/sharing`}
        method="post"
      >
        <CsrfInput context={context} />
        <label>
          {i18n.t("Shared with:")}
          <br />
          <select data-choice-notes="sharing" name="sharing">
            {CONTENT_SHARING_VALUES.map((sharing) => (
              <option selected={sharing === revision.sharing} value={sharing}>
                {sharingLabel(i18n, sharing)}
              </option>
            ))}
          </select>
        </label>
        <ChoiceNotes
          group="sharing"
          notes={CONTENT_SHARING_VALUES.map((sharing) => ({
            note: sharingHint(i18n, sharing),
            value: sharing,
          }))}
          selected={revision.sharing}
        />
        {/* A theory has no reading apart from its source, so there is nothing
            for this to withhold; for a lesson it is the difference between the
            compiled document and the Markdown behind it, answers and all. */}
        {theory ? null : (
          <label>
            <input
              checked={revision.shareSource}
              name="shareSource"
              type="checkbox"
              value="1"
            />
            {i18n.t("Share Markdown source")}
          </label>
        )}
        {theory ? (
          <p class="small">
            {i18n.t(
              "Whoever names this from a lesson freezes its text into that lesson, and their students read it there. Sharing a theory to be named is sharing what it says.",
            )}
          </p>
        ) : null}
        {/* What to hand somebody, once the scope is set. A revision's
            address is the whole of sharing here — it is immutable, and there
            is no other spelling of "this one" — so the dialog that opens the
            door gives out the key as well, rather than leaving a reader to
            assemble the URL from an address bar. Absolute, because the point
            is to paste it somewhere that is not this site — except a theory's
            address, which is pasted into a lesson or theory here, and which
            `src=` and `import` take only as a path. */}
        <div class="field-grid wide-fields">
          <label for={`${dialogId}-reading`}>
            {i18n.t("Link to this revision")}
            <CopyField
              id={`${dialogId}-reading`}
              value={`${origin}/content/revisions/${revision.id}`}
            />
          </label>
          <label for={`${dialogId}-source`}>
            {theory
              ? i18n.t("Address to import, or to name in an aufbau-mm0 src")
              : i18n.t("Link to the source")}
            <CopyField
              id={`${dialogId}-source`}
              value={
                theory
                  ? hostedTheoryPath(revision.id)
                  : `${origin}/content/revisions/${revision.id}/source`
              }
            />
          </label>
        </div>
        <button class="secondary" type="submit">
          {i18n.t("Save sharing")}
        </button>
      </form>
    </ModalDialog>
  );
};

/**
 * The sharing control for one revision: the icon that opens the dialog, and a
 * badge saying who it is out to. The badge appears only on a shared revision,
 * the way the accommodations badge flags a member off the default — a column
 * of "Only me" would be noise on the ordinary case, which is every row until
 * an author does something.
 */
const RevisionSharing: FC<{
  readonly context: Context<AppBindings>;
  readonly revision: ContentRevisionSummary;
}> = ({ context, revision }) => {
  const i18n = useI18n();
  const dialogId = `sharing-${revision.id}`;
  const label = i18n.t("Set who may read {name}", {
    name: revisionDetailsText(i18n, revision.details),
  });

  return (
    <>
      <button
        aria-label={label}
        class="icon-button"
        data-dialog-target={dialogId}
        title={label}
        type="button"
      >
        <PeopleIcon />
      </button>
      <RevisionSharingDialog
        context={context}
        dialogId={dialogId}
        revision={revision}
      />
    </>
  );
};

/**
 * The control that rewords a revision's note: the icon in the row's actions,
 * and the dialog it opens. The note is the one thing about a saved revision
 * that can change — it describes the revision and is no part of it — so this
 * sits beside sharing, the other setting an author keeps on a revision, rather
 * than in the editor, which only ever makes new ones.
 */
const RevisionDetailsEdit: FC<{
  readonly context: Context<AppBindings>;
  readonly revision: ContentRevisionSummary;
}> = ({ context, revision }) => {
  const i18n = useI18n();
  const dialogId = `details-${revision.id}`;
  const fieldId = `${dialogId}-field`;
  const label = i18n.t("Edit the details of {name}", {
    name: revisionDetailsText(i18n, revision.details),
  });

  return (
    <>
      <button
        aria-label={label}
        class="icon-button"
        data-dialog-target={dialogId}
        title={label}
        type="button"
      >
        <PenIcon />
      </button>
      <ModalDialog id={dialogId} title={i18n.t("Edit revision details")}>
        <form
          action={`/content/revisions/${revision.id}/details`}
          method="post"
        >
          <CsrfInput context={context} />
          <label for={fieldId}>
            {i18n.t("Details")}
            <br />
            <input
              id={fieldId}
              maxlength={CONTENT_DETAILS_MAX_LENGTH}
              name="details"
              placeholder={i18n.t("What changed, optional")}
              value={revision.details}
            />
          </label>
          <button class="secondary" type="submit">
            {i18n.t("Save changes")}
          </button>
        </form>
      </ModalDialog>
    </>
  );
};

/**
 * The control that deletes a revision nothing depends on (gh #22): the icon
 * in the row's actions, and a confirmation, since nothing brings it back.
 * Drawn only on a row the delete would take — private, not the item's only
 * revision, and placed by no assignment or submission — so it reads as the
 * undo for an upload that went wrong rather than a way to rewrite history.
 */
const RevisionDelete: FC<{
  readonly context: Context<AppBindings>;
  readonly revision: ContentRevisionSummary;
}> = ({ context, revision }) => {
  const i18n = useI18n();
  const dialogId = `delete-${revision.id}`;
  const name = revisionDetailsText(i18n, revision.details);
  const label = i18n.t("Delete {name}", { name });

  return (
    <>
      <button
        aria-label={label}
        class="icon-button"
        data-dialog-target={dialogId}
        title={label}
        type="button"
      >
        <TrashIcon />
      </button>
      <ModalDialog id={dialogId} title={i18n.t("Delete revision")}>
        <form
          action={`/content/revisions/${revision.id}/delete`}
          method="post"
        >
          <CsrfInput context={context} />
          <p>
            {i18n.t(
              "Delete “{name}”? A deleted revision cannot be recovered.",
              { name },
            )}
          </p>
          <button class="danger" type="submit">
            {i18n.t("Delete revision")}
          </button>
        </form>
      </ModalDialog>
    </>
  );
};

const RevisionsTable: FC<{
  /** Whether to draw the per-row details and sharing controls: this is the
   * owner's page, but saving either needs the content-author permission the
   * item was made under, and an author who has lost it should not be offered
   * the dialogs. */
  readonly canAuthor: boolean;
  readonly context: Context<AppBindings>;
  /** The rows that get a delete control; see `RevisionDelete`. */
  readonly deletableRevisionIds: ReadonlySet<string>;
  readonly revisions: readonly ContentRevisionSummary[];
}> = ({ canAuthor, context, deletableRevisionIds, revisions }) => {
  const i18n = useI18n();

  if (revisions.length === 0) {
    return (
      <EmptyState>{i18n.t("No revisions have been created yet.")}</EmptyState>
    );
  }

  return (
    <TableScroll phoneList>
      <thead>
        <tr>
          <th>{i18n.t("Details")}</th>
          <th>{i18n.t("Created")}</th>
          <th scope="col">{i18n.t("Actions")}</th>
        </tr>
      </thead>
      <tbody>
        {revisions.map((revision) => (
          <tr>
            {/* The author's note is what names a revision here. The ordinal it
                used to show is real, but it says only how many revisions came
                before — which is no help at all in finding the one you want.
                A note nobody wrote still has to be clickable, so the fallback
                is worded rather than blank. */}
            <td>
              <a href={`/content/revisions/${revision.id}`}>
                {revision.details.length === 0 ? (
                  <span class="muted">
                    {revisionDetailsText(i18n, revision.details)}
                  </span>
                ) : (
                  revision.details
                )}
              </a>{" "}
              {revision.sharing === "private" ? null : (
                <span class="wide-only">
                  <StatusBadge label={sharedLabel(i18n, revision.sharing)} />
                </span>
              )}
            </td>
            {/* The sharing again, for the phone list, which ends the line
                under the note with a row's badges; one copy is ever shown. */}
            <td>
              <Time value={revision.createdAt} />
              {revision.sharing === "private" ? null : (
                <span class="phone-only">
                  <StatusBadge label={sharedLabel(i18n, revision.sharing)} />
                </span>
              )}
            </td>
            {/* Named by the same note the row is named by, so a reader who
                cannot see which row a link is in still hears which revision
                they are about to save. */}
            <td>
              {canAuthor ? (
                <>
                  <RevisionDetailsEdit
                    context={context}
                    revision={revision}
                  />
                  <RevisionSharing context={context} revision={revision} />
                </>
              ) : null}
              {canAuthor && deletableRevisionIds.has(revision.id) ? (
                <RevisionDelete context={context} revision={revision} />
              ) : null}
              <SourceDownload
                href={`/content/revisions/${revision.id}/source`}
                label={i18n.t("Download the source of {name}", {
                  name: revisionDetailsText(i18n, revision.details),
                })}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </TableScroll>
  );
};

export function renderContentLibrary(
  context: Context<AppBindings>,
  model: {
    readonly canAuthor: boolean;
    readonly items: readonly ContentItem[];
    readonly notices: readonly string[];
    readonly outdatedItemIds: ReadonlySet<string>;
  },
): Response {
  const i18n = context.get("i18n");

  const activeItems = model.items.filter((item) => item.archivedAt === null);
  const archivedItems = model.items.filter(
    (item) => item.archivedAt !== null,
  );

  return renderShell(
    context,
    { title: i18n.t("Content library") },
    <>
      {model.notices.map((message) => (
        <Notice>{message}</Notice>
      ))}
      <Sheet
        // A reader who cannot author is told why there is no create bar.
        {...(model.canAuthor
          ? {}
          : {
              description: i18n.t(
                "You do not have permission to write content.",
              ),
            })}
        footer={
          model.canAuthor ? (
            <ContentItemCreateBar context={context} />
          ) : undefined
        }
        title={i18n.t("Your content")}
      >
        <ItemsTable
          archived={false}
          canAuthor={model.canAuthor}
          context={context}
          hasArchived={archivedItems.length > 0}
          items={activeItems}
          outdated={model.outdatedItemIds}
        />
      </Sheet>
      {archivedItems.length > 0 ? (
        // The courses list's drawer, for the same reason: an archived item is
        // reference material, opened to find or unarchive something and
        // otherwise in the way. Closed, the count on the summary is the
        // answer to "where did that lesson go?".
        <details class="sheet archived-sheet">
          <summary class="sheet-header">
            <h2>
              {i18n.t("Archived content ({count})", {
                count: archivedItems.length,
              })}
            </h2>
          </summary>
          <div class="sheet-section">
            <p class="small">
              {i18n.t(
                "Hidden from the list above and from new assignments; everything set on them still works.",
              )}
            </p>
            <ItemsTable
              archived
              canAuthor={model.canAuthor}
              context={context}
              hasArchived
              items={archivedItems}
              outdated={model.outdatedItemIds}
            />
          </div>
        </details>
      ) : null}
    </>,
  );
}

export function renderContentCreateError(
  context: Context<AppBindings>,
  options: { readonly message: string; readonly status: PageStatus },
): Response {
  // Hoisted, not `context.get("i18n").t(...)`: the extractor matches the
  // receiver by name, so a call expression there extracts nothing at all.
  const i18n = context.get("i18n");

  return renderShell(
    context,
    { status: options.status, title: i18n.t("Content library") },
    <>
      <ErrorSummary>{options.message}</ErrorSummary>
      <ContentItemForm context={context} />
    </>,
  );
}

export function renderContentItem(
  context: Context<AppBindings>,
  model: {
    readonly canAuthor: boolean;
    readonly deletableRevisionIds: ReadonlySet<string>;
    /** A form on this page that was refused, and why. */
    readonly failure?:
      | { readonly message: string; readonly status: PageStatus }
      | undefined;
    readonly item: ContentItem;
    readonly notices: readonly string[];
    readonly outdatedTheories: readonly OutdatedTheory[];
    readonly revisions: readonly ContentRevisionSummary[];
  },
): Response {
  const i18n = context.get("i18n");

  // One sheet: the revisions. A "content record" used to sit above it, with
  // the owner (always the reader — `getItem` answers only the owner) and a
  // revision count (the rows below). The item's rename and archive controls
  // are on its library row, one page up.
  return renderShell(
    context,
    {
      breadcrumb: [contentCrumb(i18n)],
      ...(model.failure === undefined
        ? {}
        : { status: model.failure.status }),
      title: model.item.title,
    },
    <>
      {model.failure === undefined ? null : (
        <ErrorSummary>{model.failure.message}</ErrorSummary>
      )}
      {model.notices.map((message) => (
        <Notice>{message}</Notice>
      ))}
      {model.outdatedTheories.map((theory) => (
        <Notice tone="warn">{outdatedTheoryText(i18n, theory)}</Notice>
      ))}
      <Sheet
        description={i18n.t(
          "Immutable snapshots that published assignments point to. Each is shared, or not, on its own.",
        )}
        footer={
          model.canAuthor ? (
            <RevisionFooterActions
              context={context}
              itemId={model.item.id}
              sourceFormat={model.item.sourceFormat}
            />
          ) : undefined
        }
        title={i18n.t("Revisions")}
      >
        <RevisionsTable
          canAuthor={model.canAuthor}
          context={context}
          deletableRevisionIds={model.deletableRevisionIds}
          revisions={model.revisions}
        />
      </Sheet>
    </>,
  );
}

export function renderRevisionEditor(
  context: Context<AppBindings>,
  model: {
    /** Carried back verbatim when a save is rejected, so a typed note survives. */
    readonly details: string;
    readonly diagnostics: readonly Diagnostic[];
    readonly error?: string;
    readonly itemId: string;
    readonly itemTitle: string;
    /** The server-compiled preview of the initial source, or null when it
     * doesn't compile; the client bundle takes over from the first edit. */
    readonly previewDocumentHtml: string | null;
    /**
     * What the item holds. A theory gets the editor and its diagnostics with
     * no second column: there is no document to preview, and inventing one —
     * a rendering of the MM0 the author is looking at already — would be a
     * column that repeats the one beside it.
     */
    readonly sourceFormat: ContentSourceFormat;
    readonly sourceText: string;
    readonly status?: PageStatus;
  },
): Response {
  const i18n = context.get("i18n");
  const editor = (
    <RevisionEditor
      context={context}
      details={model.details}
      diagnostics={model.diagnostics}
      itemId={model.itemId}
      sourceFormat={model.sourceFormat}
      sourceText={model.sourceText}
    />
  );
  /*
   * A theory has neither a preview nor a second column: the editor is the
   * whole page, and there is nothing to switch to.
   */
  const views = isMm0Format(model.sourceFormat)
    ? undefined
    : splitView({
        // Nothing has compiled yet, so there is no earlier preview to dim
        // as stale — the column would just be an empty box. The preview
        // bundle drops the class for good the first time a document lands.
        ...(model.previewDocumentHtml === null
          ? { className: "preview-empty" }
          : {}),
        content: (
          // srcdoc rather than a URL: the source is unsaved, so there is no
          // document route to point at (and no fullscreen link).
          <ContentFrame
            placeholder={
              <>
                <p class="content-frame-empty-title">
                  {i18n.t("Nothing to preview yet")}
                </p>
                <p>{i18n.t("The source doesn't compile.")}</p>
              </>
            }
            srcdoc={model.previewDocumentHtml ?? ""}
            title={i18n.t("Preview")}
          />
        ),
        contentLabel: i18n.t("Preview"),
        legend: i18n.t("Editor view"),
        rail: editor,
        railLabel: i18n.t("Write"),
        resizeLabel: i18n.t("Resize the editor and preview columns"),
        splitLabel: i18n.t("Split"),
        // Writing is what this page is for; the preview is the second look.
        start: "rail",
      });

  return renderShell(
    context,
    {
      breadcrumb: [
        contentCrumb(i18n),
        contentItemCrumb(model.itemId, model.itemTitle),
      ],
      ...(views === undefined ? {} : { headerAside: views.viewSwitch }),
      ...(model.status === undefined ? {} : { status: model.status }),
      title: i18n.t("New revision"),
    },
    <>
      {model.error === undefined ? null : (
        <ErrorSummary>{model.error}</ErrorSummary>
      )}
      {views === undefined ? editor : views.split}
      {raw(
        uiStringsScript(
          EDITOR_UI_STRINGS_ATTRIBUTE,
          // The same language this page's server-rendered preview was built in,
          // so the bundle's rebuild of it cannot land in a different one.
          editorUiStrings(i18n, context.get("language")),
        ),
      )}
      <script src="/assets/editor-preview.js" type="module" />
    </>,
  );
}

/**
 * Names in code, one to a chip: a rule and the other names it is cited by, a
 * term and how a formula writes it, or a symbol a fragment leaves to its
 * importer. Chips and not a sentence, because a list of symbols run together
 * with commas cannot show a comma.
 *
 * A name with a declaration opens, in place, to show it as the file writes
 * it: a disclosure rather than a tooltip, so it opens from the keyboard and
 * stays open to be read or copied. Open, the chip takes the whole row.
 */
const NameList: FC<{
  readonly label: string;
  readonly names: readonly string[];
  readonly others?: Readonly<Record<string, readonly string[]>> | undefined;
  readonly signatures?: Readonly<Record<string, string>> | undefined;
}> = ({ label, names, others, signatures }) => (
  <ul aria-label={label} class="name-list">
    {names.map((name) => {
      const also = others?.[name] ?? [];
      const chip = (
        <>
          <code>{name}</code>
          {also.length === 0 ? null : (
            <span class="name-list-others">
              {also.map((other) => (
                <code>{other}</code>
              ))}
            </span>
          )}
        </>
      );
      const signature = signatures?.[name];

      return (
        <li>
          {signature === undefined ? (
            chip
          ) : (
            <details>
              <summary>{chip}</summary>
              <pre class="name-signature">
                <code>{signature}</code>
              </pre>
            </details>
          )}
        </li>
      );
    })}
  </ul>
);

/**
 * What one file declares, kind by kind: its sorts, its terms and definitions
 * with the notations a formula writes them in, and its rules with the other
 * names a proof may cite them by. A kind the file has none of is left out.
 */
const TheoryContents: FC<{
  readonly artifact: CompiledTheoryArtifact;
  readonly contents: TheoryFileContents;
  readonly file: string | null;
}> = ({ artifact, contents, file }) => {
  const i18n = useI18n();
  const kinds = [
    { label: i18n.t("Sorts"), names: contents.sorts },
    {
      label: i18n.t("Terms"),
      names: contents.terms,
      others: artifact.notations,
    },
    {
      label: i18n.t("Definitions"),
      names: contents.definitions,
      others: artifact.notations,
    },
    {
      label: i18n.t("Rules"),
      names: contents.axioms,
      others: artifact.aliases,
    },
  ].filter((kind) => kind.names.length > 0);

  if (kinds.length === 0) {
    return (
      <p class="small">
        {i18n.t(
          "It declares nothing itself; everything comes from its imports.",
        )}
      </p>
    );
  }

  return (
    <dl class="theory-contents">
      {kinds.map((kind) => (
        <div>
          <dt>{kind.label}</dt>
          <dd>
            <NameList
              label={
                file === null
                  ? kind.label
                  : i18n.t("{kind} in {file}", { file, kind: kind.label })
              }
              names={kind.names}
              others={kind.others}
              signatures={artifact.signatures}
            />
          </dd>
        </div>
      ))}
    </dl>
  );
};

/**
 * Where an imported file can be read: a built-in's address serves its text,
 * a hosted revision has a page.
 */
function importedFileHref(src: string): string {
  const revision = hostedTheoryRevisionId(src);

  return revision === null ? src : `/content/revisions/${revision}`;
}

/** How much a file declares, as the line under its address. */
function contentsCounts(
  i18n: Translator,
  contents: TheoryFileContents,
): string {
  const counts = [
    contents.sorts.length === 0
      ? null
      : i18n.t("{count, plural, one {# sort} other {# sorts}}", {
          count: contents.sorts.length,
        }),
    contents.terms.length + contents.definitions.length === 0
      ? null
      : i18n.t("{count, plural, one {# term} other {# terms}}", {
          count: contents.terms.length + contents.definitions.length,
        }),
    contents.axioms.length === 0
      ? null
      : i18n.t("{count, plural, one {# rule} other {# rules}}", {
          count: contents.axioms.length,
        }),
  ].filter((count) => count !== null);

  return counts.length === 0
    ? i18n.t("nothing declared")
    : counts.join(" · ");
}

/**
 * What a saved theory declares, and the address a lesson names it by.
 *
 * The address is the reason this panel exists. A hosted theory is only useful
 * once it is quoted in an `aufbau-mm0` block or imported, and the thing to
 * quote is a *revision's* address — so it is shown where a revision is being
 * looked at, as text to copy rather than only as a link to follow.
 *
 * Then what it declares, file by file: this file's own sorts, terms and rules
 * open, and under them each file it imports, folded under its address. A
 * theory that imports Calgary would otherwise open on a wall of rules it did
 * not write. The strip at the top counts the whole theory, imports and all.
 */
const TheorySummary: FC<{
  readonly artifact: CompiledTheoryArtifact;
  readonly format: ContentSourceFormat;
  readonly path: string;
}> = ({ artifact, format, path }) => {
  const i18n = useI18n();
  const fragment = format === "mm0-fragment";
  const imported = artifact.imported ?? [];
  const files: readonly TheoryFileContents[] = [artifact, ...imported];
  const total = (count: (file: TheoryFileContents) => number): number =>
    files.reduce((sum, file) => sum + count(file), 0);

  return (
    <Sheet
      className="theory-sheet"
      description={
        fragment
          ? i18n.t(
              "Import this address in a theory or an aufbau-mm0 block. It names this revision, so later revisions leave existing lessons alone.",
            )
          : i18n.t(
              "Import this address, or name it in an aufbau-mm0 block's src, to build proofs on this theory. It names this revision, so later revisions leave existing lessons alone.",
            )
      }
      sections={[
        <>
          {imported.length === 0 ? null : <h3>{i18n.t("In this file")}</h3>}
          <TheoryContents
            artifact={artifact}
            contents={artifact}
            file={null}
          />
        </>,
        imported.length === 0 ? null : (
          <>
            <h3>{i18n.t("Imported")}</h3>
            {imported.map((file) => (
              <details class="theory-import">
                <summary>
                  <code>{file.src}</code>{" "}
                  <span class="small">{contentsCounts(i18n, file)}</span>
                </summary>
                <p>
                  <a href={importedFileHref(file.src)}>
                    {i18n.t("Open this file")}
                  </a>
                </p>
                <TheoryContents
                  artifact={artifact}
                  contents={file}
                  file={file.src}
                />
              </details>
            ))}
          </>
        ),
      ]}
      summary={
        <SummaryStrip
          items={[
            {
              label: i18n.t("Rules"),
              value: total((file) => file.axioms.length),
            },
            {
              label: i18n.t("Sorts"),
              value: total((file) => file.sorts.length),
            },
            {
              label: i18n.t("Terms"),
              value: total(
                (file) => file.terms.length + file.definitions.length,
              ),
            },
            ...(imported.length === 0
              ? []
              : [
                  { label: i18n.t("Imported files"), value: imported.length },
                ]),
          ]}
        />
      }
      title={sourceFormatLabel(i18n, format)}
    >
      <label class="theory-address" for="theory-address">
        {i18n.t("Address")}
        <CopyField id="theory-address" value={path} />
      </label>
      {fragment ? (
        artifact.undeclared === undefined ? (
          <p>{i18n.t("It declares everything it mentions.")}</p>
        ) : (
          <>
            <p>{i18n.t("To be declared by whatever imports it:")}</p>
            <NameList
              label={i18n.t("To be declared by whatever imports it")}
              names={artifact.undeclared}
            />
          </>
        )
      ) : (
        <p>
          {artifact.sentenceSort === null
            ? i18n.t(
                "This file is a proof system only. To set model or translation exercises in it as well, give its sentence sort a @syntax role.",
              )
            : i18n.t(
                "Also a language: formulas are read at the sort {sort}, so exercises can be set in it too.",
                { sort: artifact.sentenceSort },
              )}
        </p>
      )}
    </Sheet>
  );
};

export function renderRevision(
  context: Context<AppBindings>,
  model: {
    readonly details: string;
    readonly itemId: string;
    readonly itemTitle: string;
    /**
     * Whether the item behind this revision is the reader's. A colleague
     * reading a shared revision has no page there, so the trail names the
     * lesson without linking it — a crumb that answers 404 is worse than a
     * crumb that only orients.
     */
    readonly owned: boolean;
    readonly revisionId: string;
    readonly sourceFormat: ContentSourceFormat;
    /**
     * The source, when this reader may have it — which is not the same as
     * being able to read the revision. A lesson's Markdown carries the
     * accepted answers and the rubrics that the compiled document holds back,
     * so a shared item whose author did not also share the source shows the
     * compiled thing and nothing else. `null` drops the sheet rather than
     * drawing an empty one: there is nothing to say about a source somebody
     * cannot see.
     */
    readonly sourceText: string | null;
    /** Present exactly when this is a revision of an MM0 item. */
    readonly theory?: CompiledTheoryArtifact;
  },
): Response {
  const i18n = context.get("i18n");
  const documentUrl = `/content/revisions/${model.revisionId}/document`;
  const foldStrings = markdownFoldStrings(i18n);
  const compiled =
    model.theory === undefined ? (
      <ContentFrame
        fullscreenHref={documentUrl}
        src={documentUrl}
        title={i18n.t("Compiled content")}
      />
    ) : (
      <TheorySummary
        artifact={model.theory}
        format={model.sourceFormat}
        path={hostedTheoryPath(model.revisionId)}
      />
    );
  /*
   * The source, when this reader has it — and the whole of the second column
   * when they do. A revision used to be introduced by a record card carrying
   * its note and the date it was saved; the note names the page in the
   * breadcrumb now, and the date is on the item's revision list, one click
   * away, which leaves this page holding the two things a revision is.
   *
   * No heading on the sheet: the view switch in the header row already says
   * "Source" over this column, and a sheet titled the same thing under it
   * said it twice. The `data-source-label` below is what names the source
   * view to a screen reader.
   */
  const source =
    model.sourceText === null ? null : (
      <>
        <Sheet className="source-sheet">
          {/* The `<pre>` is the whole rendering without JS; the
              source-view bundle swaps it for the read-only CodeMirror the
              editor uses, so a directive reads as a directive here too.
              The names travel as attributes because that bundle has no
              catalog of its own. */}
          <div
            class="markdown-source"
            data-fold-label={foldStrings.fold}
            data-source-label={i18n.t("Revision source")}
            data-source-view
            data-unfold-label={foldStrings.unfold}
          >
            <pre>
              <code>{model.sourceText}</code>
            </pre>
          </div>
        </Sheet>
        <script src="/assets/source-view.js" type="module" />
      </>
    );
  /*
   * A shared revision whose author did not also share the source is a single
   * document, and a split with an empty column beside it would only be a
   * narrower way to read it.
   */
  const views =
    source === null
      ? undefined
      : splitView({
          content: compiled,
          contentLabel:
            model.theory === undefined
              ? i18n.t("Document")
              : i18n.t("Theory"),
          legend: i18n.t("Revision view"),
          rail: source,
          railLabel: i18n.t("Source"),
          resizeLabel: i18n.t("Resize the source and document columns"),
          splitLabel: i18n.t("Split"),
          // What the revision is *for* is the compiled thing; the source is
          // how it was made, and it is one tap away.
          start: "content",
        });

  return renderShell(
    context,
    {
      breadcrumb: [
        contentCrumb(i18n),
        model.owned
          ? contentItemCrumb(model.itemId, model.itemTitle)
          : { label: model.itemTitle },
      ],
      ...(views === undefined ? {} : { headerAside: views.viewSwitch }),
      /*
       * The author's own words for this revision, which is what tells two of
       * them apart — "Content revision" only says what every page here is.
       * The trail cuts a long note short (CSS); the words are all still here
       * for a reader who is being read to, and for the tab.
       */
      title:
        model.details.length === 0
          ? i18n.t("Content revision")
          : model.details,
    },
    views === undefined ? compiled : views.split,
  );
}

/**
 * A revision's compiled output as a standalone content document — the target
 * of the revision page's iframe and fullscreen link.
 *
 * Everything but the body is passed straight through rather than relisted:
 * naming the props here meant that `cssHrefs` — and, later, `systems` — arrived
 * from `artifactDocumentProps` at the call site and were dropped on this floor,
 * with nothing to say so.
 */
export function renderRevisionDocument(
  context: Context<AppBindings>,
  model: Omit<ContentDocumentModel, "body" | "i18n" | "locale"> & {
    readonly compiledHtml: string;
  },
): Response {
  const { compiledHtml, ...rest } = model;

  return renderContentDocument(context, {
    ...rest,
    body: raw(compiledHtml),
    // A shared revision can be read signed out, with no setting: single keys.
    singleKeyShortcuts: context.get("actor")?.user.singleKeyShortcuts ?? true,
  });
}

export function renderContentError(
  context: Context<AppBindings>,
  options: {
    readonly message: string;
    readonly status: PageStatus;
    readonly title: string;
  },
): Response {
  return renderShell(
    context,
    {
      breadcrumb: [contentCrumb(context.get("i18n"))],
      status: options.status,
      title: options.title,
    },
    <ErrorSummary>{options.message}</ErrorSummary>,
  );
}
