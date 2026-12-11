import { type Context, Hono } from "hono";
import { raw } from "hono/html";

import type { AuthenticatedActor } from "../application/auth";
import {
  canAuthorContent,
  requireContentAuthor,
} from "../application/authorization";
import { ContentService, canReadSource } from "../application/content";
import {
  contentArtifactFromRevision,
  theoryArtifactFromRevision,
} from "../application/content/artifact";
import { compileCarnapMarkdown } from "../application/content/compiler";
import { compileTheorySource } from "../application/content/mm0";
import {
  componentAssetsForArtifact,
  exerciseHydrationForArtifact,
  renderCompiledContent,
} from "../application/content/renderer";
import { AppHttpError, badRequest } from "../application/errors";
import type {
  ContentItem,
  ContentRevision,
  ContentRevisionSummary,
  ContentSourceFormat,
} from "../domain/content";
import { CONTENT_TITLE_MAX_LENGTH, isMm0Format } from "../domain/content";
import type { AppId } from "../domain/ids";
import { type AppBindings, requireAuthenticated } from "../http";
import { deferred } from "../i18n/deferred";
import type { Translator } from "../i18n/translator";
import { HOSTED_THEORY_SUFFIX, hostedTheoryPath } from "../logic/theories";
import { storesForContext } from "../stores";
import { hashAssetText } from "../web/asset-hash";
import {
  renderContentCreateError,
  renderContentError,
  renderContentItem,
  renderContentLibrary,
  renderRevision,
  renderRevisionDocument,
  renderRevisionEditor,
  sampleSource,
} from "../web/content";
import {
  artifactDocumentProps,
  contentDocumentHtml,
} from "../web/content-document";
import { sourceDownloadHeaders } from "../web/download";
import {
  fieldValue,
  isFormSubmission,
  redirect,
  wantsHtml,
} from "../web/html";
import { revisionDateText } from "../web/revisions";
import {
  readForm,
  readJsonObject,
  requiredParam,
  webActorOrLogin,
} from "./support";

/**
 * A day, then revalidate. Longer than the built-in theories' hour because a
 * revision's bytes cannot change at all — only a deploy can change theirs —
 * and the ETag makes the asking cheap either way.
 *
 * Whether a shared cache may keep a copy is the revision's scope, decided per
 * response rather than once for the route: a public theory is the same bytes
 * for everyone who can ask, and anything narrower is answered per reader. That
 * is a deliberate decision about CDNs, not a side effect of one — get it wrong
 * in the generous direction and a cache hands an author's private theory to
 * the next person who asks for the URL.
 */
function theorySourceCacheControl(revision: ContentRevision): string {
  return `${revision.sharing === "public" ? "public" : "private"}, max-age=86400, must-revalidate`;
}

interface CreateContentBody {
  readonly sourceFormat?: unknown;
  readonly title?: unknown;
}

interface SetSharingBody {
  readonly shareSource?: unknown;
  readonly sharing?: unknown;
}

interface SetDetailsBody {
  readonly details?: unknown;
}

interface SetTitleBody {
  readonly title?: unknown;
}

interface CreateRevisionBody {
  readonly details?: unknown;
  readonly sourceText?: unknown;
}

function contentService(context: Context<AppBindings>): ContentService {
  return new ContentService({ stores: storesForContext(context) });
}

/**
 * The login redirect an anonymous request gets, or `null` for a signed-in one.
 *
 * Called on the *miss* path now rather than before anything is read: a public
 * item is readable from the open web, so a read has to happen before it is
 * known whether signing in is the answer. What has not changed is that a
 * stranger gets one answer for "no such item" and "not shared with you" —
 * both are this redirect — because a 404 for one and a redirect for the other
 * would be the existence oracle every 404 in `ContentService` was written to
 * close, rebuilt out of status codes.
 */

/**
 * Who is asking, allowing for nobody. `requireAuthenticated` is still what the
 * authoring routes call: they have nothing to offer an anonymous request, and
 * a 401 that does not depend on which id was named tells a stranger nothing.
 */
function readingActor(
  context: Context<AppBindings>,
): AuthenticatedActor | null {
  return context.get("actor");
}

/**
 * How a content *page* answers a read that found nothing: the service's own
 * words to somebody signed in, and the login redirect to somebody who is not.
 * Anything that is not an `AppHttpError` is a fault rather than an answer, and
 * is rethrown.
 */
function contentReadFailure(
  context: Context<AppBindings>,
  error: unknown,
): Response {
  if (!(error instanceof AppHttpError)) {
    throw error;
  }

  const loginRedirect = webActorOrLogin(context);

  if (loginRedirect !== null) {
    return loginRedirect;
  }

  const i18n = context.get("i18n");

  return renderContentError(context, {
    message: error.localize(i18n),
    status: error.status,
    title: i18n.t("Content unavailable"),
  });
}

function publicContentItem(item: ContentItem) {
  return {
    archivedAt: item.archivedAt,
    createdAt: item.createdAt,
    id: item.id,
    ownerUserId: item.ownerUserId,
    title: item.title,
    updatedAt: item.updatedAt,
  };
}

/**
 * A revision as an item's listing shows it: everything but the text. The
 * revision's own address carries the source and the artifact, and a listing
 * that repeated them would be serving every draft of a lesson to name them.
 */
function publicRevisionSummary(revision: ContentRevisionSummary) {
  return {
    contentHash: revision.contentHash,
    createdAt: revision.createdAt,
    createdById: revision.createdById,
    details: revision.details,
    id: revision.id,
    itemId: revision.itemId,
    revisionNumber: revision.revisionNumber,
    shareSource: revision.shareSource,
    sharing: revision.sharing,
    sourceFormat: revision.sourceFormat,
  };
}

function publicRevision(revision: ContentRevision) {
  return {
    ...publicRevisionSummary(revision),
    compiled: revision.compiled,
    sourceText: revision.sourceText,
  };
}

function formFile(form: FormData, name: string): File | null {
  const value = form.get(name);

  if (!(value instanceof File) || value.size === 0) {
    return null;
  }

  return value;
}

async function revisionSourceTextFromForm(form: FormData): Promise<string> {
  const file = formFile(form, "sourceFile");

  if (file !== null) {
    return file.text();
  }

  return fieldValue(form.get("sourceText"));
}

/**
 * The flash notices this page can show, keyed by the query parameter that asks
 * for one — a redirect names a *reason*, so no sentence travels in a URL. A
 * function rather than a table because a reason is only a sentence once a
 * language is known.
 */
function itemNotices(
  i18n: Translator,
): readonly { readonly message: string; readonly param: string }[] {
  return [
    { message: i18n.t("Content item created."), param: "created" },
    { message: i18n.t("Revision created."), param: "revisionCreated" },
    { message: i18n.t("Sharing updated."), param: "sharingUpdated" },
    {
      message: i18n.t("Revision details updated."),
      param: "detailsUpdated",
    },
    { message: i18n.t("Revision deleted."), param: "revisionDeleted" },
  ];
}

/** The library's own: the rename and archive controls are on its rows and
 * return here. */
function libraryNotices(
  i18n: Translator,
): readonly { readonly message: string; readonly param: string }[] {
  return [
    { message: i18n.t("Content item archived."), param: "archived" },
    { message: i18n.t("Content item unarchived."), param: "unarchived" },
    { message: i18n.t("Content item renamed."), param: "renamed" },
  ];
}

function collectNotices(
  notices: readonly { readonly message: string; readonly param: string }[],
  url: URL,
): readonly string[] {
  return notices
    .filter((entry) => url.searchParams.has(entry.param))
    .map((entry) => entry.message);
}

async function libraryPage(context: Context<AppBindings>): Promise<Response> {
  const loginRedirect = webActorOrLogin(context);

  if (loginRedirect !== null) {
    return loginRedirect;
  }

  const actor = requireAuthenticated(context);
  const service = contentService(context);
  const items = await service.listItems(actor);

  return renderContentLibrary(context, {
    canAuthor: canAuthorContent(actor),
    items,
    outdatedItemIds: await service.outdatedItems(actor, items),
    notices: collectNotices(
      libraryNotices(context.get("i18n")),
      new URL(context.req.url),
    ),
  });
}

/**
 * The library's two create forms: a title and a kind for an empty item, or a
 * file (gh #40), which also becomes the item's first revision.
 */
async function createContentFromForm(
  context: Context<AppBindings>,
): Promise<Response> {
  const actor = requireAuthenticated(context);
  const form = await readForm(context);
  const upload = form.get("sourceFile");

  // `formFile` reads an empty file as no file at all, which would send it on
  // to the create bar's path and its complaint about a missing title. Said
  // here instead, before anything is made: Bun parses an empty part without
  // its name, so there is no title to make the item under anyway.
  if (upload instanceof Blob && upload.size === 0) {
    const i18n = context.get("i18n");

    return renderContentCreateError(context, {
      message: i18n.t("The file you chose is empty."),
      status: 400,
    });
  }

  const file = formFile(form, "sourceFile");

  if (file !== null) {
    return createContentFromFile(context, actor, file, form);
  }

  const title = fieldValue(form.get("title"));

  try {
    const item = await contentService(context).createItem(actor, {
      sourceFormat: fieldValue(form.get("sourceFormat")),
      title,
    });

    return redirect(`/content/${item.id}?created=1`);
  } catch (error) {
    if (error instanceof AppHttpError) {
      return renderContentCreateError(context, {
        message: error.localize(context.get("i18n")),
        status: error.status,
      });
    }

    throw error;
  }
}

/**
 * An item made from an uploaded file, in old Carnap's manner: a `.mm0` file
 * makes a theory, or a fragment where what it leaves undeclared is all that
 * keeps it from being one, and anything else a lesson; the title is the file's
 * name without its extension unless the form gives one.
 *
 * Two writes, not one: the item is made, then the file saved as its revision.
 * A file that does not compile leaves the item made and empty — what the
 * create bar makes anyway — and opens its editor on the file with the errors
 * listed by line, as the revision upload bar does, since this is the author's
 * first sight of them.
 */
async function createContentFromFile(
  context: Context<AppBindings>,
  actor: AuthenticatedActor,
  file: File,
  form: FormData,
): Promise<Response> {
  const service = contentService(context);
  const sourceText = await file.text();
  const title = fieldValue(form.get("title")).trim();
  let item: ContentItem;

  try {
    item = await service.createItem(actor, {
      sourceFormat: /\.mm0$/iu.test(file.name)
        ? await service.theoryFormat(actor, sourceText)
        : "markdown",
      title: title === "" ? titleFromFileName(file.name) : title,
    });
  } catch (error) {
    if (error instanceof AppHttpError) {
      return renderContentCreateError(context, {
        message: error.localize(context.get("i18n")),
        status: error.status,
      });
    }

    throw error;
  }

  try {
    await service.createRevision(actor, item.id, { details: "", sourceText });
  } catch (error) {
    if (error instanceof AppHttpError) {
      return renderEditor(context, item, sourceText, "", {
        error: error.localize(context.get("i18n")),
        status: error.status,
      });
    }

    throw error;
  }

  return redirect(`/content/${item.id}?created=1`);
}

/**
 * A file's name as an item title: without its extension, and cut to the
 * longest title an item takes, so a long name is shortened, not refused.
 */
function titleFromFileName(name: string): string {
  const stem = name.replace(/\.[^.]*$/u, "").trim();

  return (stem === "" ? name.trim() : stem).slice(
    0,
    CONTENT_TITLE_MAX_LENGTH,
  );
}

/**
 * The item page, which is the owner's: its history, its editor, and the share
 * control for each revision in it. A scope opens a *revision*, at the address
 * that names it — so a colleague who was sent one reads it there and has no
 * business on this page, and `getItem` still answers them with a miss.
 */
async function itemPage(context: Context<AppBindings>): Promise<Response> {
  const loginRedirect = webActorOrLogin(context);

  if (loginRedirect !== null) {
    return loginRedirect;
  }

  try {
    return await renderItemPage(context, requiredParam(context, "itemId"));
  } catch (error) {
    return contentReadFailure(context, error);
  }
}

/**
 * The item page itself, for `itemPage` and for a form on it that was refused
 * and comes back with the reason: the same page, with the error above it.
 */
async function renderItemPage(
  context: Context<AppBindings>,
  itemId: AppId,
  failure?: AppHttpError,
): Promise<Response> {
  const actor = requireAuthenticated(context);
  const service = contentService(context);
  const url = new URL(context.req.url);
  const i18n = context.get("i18n");
  const item = await service.getItem(actor, itemId);
  const revisions = await service.listRevisions(actor, itemId);
  const canAuthor = canAuthorContent(actor);
  // The latest revision is the one a new save replaces, so it is the one
  // whose theories saving again would bring up to date.
  const latest = revisions[0];

  return renderContentItem(context, {
    canAuthor,
    deletableRevisionIds: canAuthor
      ? await service.deletableRevisionIds(revisions)
      : new Set(),
    failure:
      failure === undefined
        ? undefined
        : { message: failure.localize(i18n), status: failure.status },
    item,
    notices: collectNotices(itemNotices(i18n), url),
    outdatedTheories:
      latest === undefined || isMm0Format(latest.sourceFormat)
        ? []
        : await service.outdatedTheories(actor, latest.systemOrigins),
    revisions,
  });
}

/**
 * Archive or unarchive, from the item's row in the library. The reader goes
 * back to the library, where the row has moved between the table and the
 * drawer, with a notice saying so.
 */
async function setItemArchivedFromForm(
  context: Context<AppBindings>,
  archived: boolean,
): Promise<Response> {
  const actor = requireAuthenticated(context);
  const itemId = requiredParam(context, "itemId");

  try {
    await contentService(context).setItemArchived(actor, itemId, archived);

    return redirect(`/content?${archived ? "archived" : "unarchived"}=1`);
  } catch (error) {
    return contentReadFailure(context, error);
  }
}

/**
 * Rename, from the dialog on the item's row in the library, which is where
 * the reader goes back to.
 */
async function setItemTitleFromForm(
  context: Context<AppBindings>,
): Promise<Response> {
  const actor = requireAuthenticated(context);
  const itemId = requiredParam(context, "itemId");
  const form = await readForm(context);

  try {
    await contentService(context).setItemTitle(
      actor,
      itemId,
      fieldValue(form.get("title")),
    );

    return redirect("/content?renamed=1");
  } catch (error) {
    return contentReadFailure(context, error);
  }
}

/**
 * Who may read this revision, set from the dialog on its row of the item page.
 *
 * A form of its own rather than a field on the revision editor: a revision is
 * finished when it is saved, and sharing it is a decision about a finished
 * thing — one an author makes about last term's lesson without opening an
 * editor or writing anything new.
 *
 * It redirects back to the item page, which is where the row is.
 */
async function setSharingFromForm(
  context: Context<AppBindings>,
): Promise<Response> {
  const actor = requireAuthenticated(context);
  const revisionId = requiredParam(context, "revisionId");
  const form = await readForm(context);

  try {
    const revision = await contentService(context).setRevisionSharing(
      actor,
      revisionId,
      {
        // A checkbox that is off sends nothing at all, which is the same shape
        // as a form that has no checkbox — an MM0 revision's, where the
        // setting is meaningless and the service normalizes it away anyway.
        shareSource: fieldValue(form.get("shareSource")) === "1",
        sharing: fieldValue(form.get("sharing")),
      },
    );

    return redirect(`/content/${revision.itemId}?sharingUpdated=1`);
  } catch (error) {
    return contentReadFailure(context, error);
  }
}

async function setDetailsFromForm(
  context: Context<AppBindings>,
): Promise<Response> {
  const actor = requireAuthenticated(context);
  const revisionId = requiredParam(context, "revisionId");
  const form = await readForm(context);

  try {
    const revision = await contentService(context).setRevisionDetails(
      actor,
      revisionId,
      fieldValue(form.get("details")),
    );

    return redirect(`/content/${revision.itemId}?detailsUpdated=1`);
  } catch (error) {
    return contentReadFailure(context, error);
  }
}

/**
 * Delete, from the confirmation on the revision's row. Back to the item page
 * either way: with a notice when the revision is gone, and with the reason in
 * place of the notice when it was kept.
 */
async function deleteRevisionFromForm(
  context: Context<AppBindings>,
): Promise<Response> {
  const actor = requireAuthenticated(context);

  try {
    const outcome = await contentService(context).deleteRevision(
      actor,
      requiredParam(context, "revisionId"),
    );

    return outcome.refusal === null
      ? redirect(`/content/${outcome.itemId}?revisionDeleted=1`)
      : await renderItemPage(context, outcome.itemId, outcome.refusal);
  } catch (error) {
    return contentReadFailure(context, error);
  }
}

/**
 * The editor page for a given source: initial diagnostics and a
 * server-compiled preview document, after which the preview bundle keeps
 * both current on the client as the author types.
 *
 * An MM0 item gets the diagnostics and no preview. There is no document to
 * build from a theory, and the summary of what one declares belongs on the
 * revision page beside the address a lesson names it by — which is where it is
 * useful and where there is something saved to describe.
 */
async function renderEditor(
  context: Context<AppBindings>,
  item: ContentItem,
  sourceText: string,
  details: string,
  failure?: {
    readonly error: string;
    readonly status: AppHttpError["status"];
  },
): Promise<Response> {
  const i18n = context.get("i18n");
  const shared = {
    details,
    itemId: item.id,
    itemTitle: item.title,
    sourceFormat: item.sourceFormat,
    sourceText,
    ...(failure === undefined
      ? {}
      : { error: failure.error, status: failure.status }),
  };

  if (isMm0Format(item.sourceFormat)) {
    const compiled = await compileTheorySource(sourceText, {
      fragment: item.sourceFormat === "mm0-fragment",
      resolveTheory: contentService(context).theoryResolver(
        requireAuthenticated(context),
      ),
    });

    return renderRevisionEditor(context, {
      ...shared,
      diagnostics: compiled.diagnostics,
      previewDocumentHtml: null,
    });
  }

  const compiled = await compileCarnapMarkdown(sourceText, {
    // The same theories the save will resolve, resolved the same way, so the
    // preview cannot say a lesson compiles when the save will refuse it — or
    // the reverse.
    resolveTheory: contentService(context).theoryResolver(
      requireAuthenticated(context),
    ),
  });
  const artifact = compiled.ok ? compiled.artifact : null;

  return renderRevisionEditor(context, {
    ...shared,
    // A `CompilerDiagnostic` already satisfies the view's narrower model, and
    // remapping it field by field is how `params` got dropped on the way out.
    diagnostics: compiled.diagnostics,
    // The unsaved source has no document URL, so the preview builds the
    // whole content document and embeds it via iframe srcdoc.
    previewDocumentHtml:
      artifact === null
        ? null
        : contentDocumentHtml({
            body: raw(renderCompiledContent(artifact, i18n)),
            componentAssets: componentAssetsForArtifact(artifact),
            exerciseHydration: exerciseHydrationForArtifact(artifact, i18n),
            i18n,
            locale: context.get("language"),
            singleKeyShortcuts:
              requireAuthenticated(context).user.singleKeyShortcuts,
            ...artifactDocumentProps(artifact),
            title: i18n.t("Preview"),
          }),
  });
}

async function revisionEditorPage(
  context: Context<AppBindings>,
): Promise<Response> {
  const loginRedirect = webActorOrLogin(context);

  if (loginRedirect !== null) {
    return loginRedirect;
  }

  const actor = requireAuthenticated(context);
  const itemId = requiredParam(context, "itemId");
  const service = contentService(context);

  try {
    // Refused here rather than at the save: an editor that cannot save is a
    // worse answer than a page saying so, and it invites work that gets thrown
    // away on submit.
    requireContentAuthor(actor);

    const item = await service.getItem(actor, itemId);
    // A new revision starts from where the item left off; the sample is
    // only for an item with no revisions yet, and is in the item's format.
    // The list is newest first, so the head of it is where the item left off
    // — and the list has no text, so the head is then read on its own.
    const latest = (await service.listRevisions(actor, itemId))[0];
    const sourceText =
      latest === undefined
        ? sampleSource(item.sourceFormat)
        : (await service.readRevision(actor, latest.id)).revision.sourceText;

    // A fresh editor has no note yet: the field is for what this save changes,
    // not what the previous one did.
    return renderEditor(context, item, sourceText, "");
  } catch (error) {
    if (error instanceof AppHttpError) {
      const i18n = context.get("i18n");

      return renderContentError(context, {
        message: error.localize(i18n),
        status: error.status,
        title: i18n.t("Content unavailable"),
      });
    }

    throw error;
  }
}

/**
 * A save from the editor or from the upload bar. A source that does not compile
 * reopens the editor on it, listing every diagnostic by line: an uploaded file
 * was written elsewhere, so this is the author's first sight of its errors.
 */
async function createRevisionFromForm(
  context: Context<AppBindings>,
): Promise<Response> {
  const actor = requireAuthenticated(context);
  const itemId = requiredParam(context, "itemId");
  const service = contentService(context);

  let item: ContentItem;

  try {
    requireContentAuthor(actor);

    item = await service.getItem(actor, itemId);
  } catch (error) {
    if (error instanceof AppHttpError) {
      const i18n = context.get("i18n");

      return renderContentError(context, {
        message: error.localize(i18n),
        status: error.status,
        title: i18n.t("Content unavailable"),
      });
    }

    throw error;
  }

  const form = await readForm(context);
  const sourceText = await revisionSourceTextFromForm(form);
  const details = fieldValue(form.get("details"));

  // Previewing is client-side now; the only thing this form does is save.
  try {
    await service.createRevision(actor, itemId, { details, sourceText });

    return redirect(`/content/${itemId}?revisionCreated=1`);
  } catch (error) {
    if (error instanceof AppHttpError) {
      // The re-rendered editor compiles the rejected source, so the page
      // carries the diagnostics even before the preview bundle loads.
      return renderEditor(context, item, sourceText, details, {
        error: error.localize(context.get("i18n")),
        status: error.status,
      });
    }

    throw error;
  }
}

async function revisionPage(
  context: Context<AppBindings>,
): Promise<Response> {
  let item: ContentItem;
  let revision: ContentRevision;

  try {
    ({ item, revision } = await contentService(context).readRevision(
      readingActor(context),
      requiredParam(context, "revisionId"),
    ));
  } catch (error) {
    return contentReadFailure(context, error);
  }

  return renderRevision(context, {
    details: revision.details,
    itemId: item.id,
    itemTitle: item.title,
    revisionId: revision.id,
    sourceFormat: revision.sourceFormat,
    // Whether the item page the crumb would lead to is theirs to open. A
    // colleague reading a shared revision has no page there, so the crumb
    // names the lesson without linking it rather than offering a 404.
    owned: item.ownerUserId === readingActor(context)?.user.id,
    // The page reads; the source is a second permission, and the panel is
    // simply absent for a reader who does not have it.
    sourceText: canReadSource(revision, item, readingActor(context))
      ? revision.sourceText
      : null,
    // A lesson's compiled form is a document the page frames; a theory's is a
    // summary, and it is read here rather than rendered anywhere else.
    ...(isMm0Format(revision.sourceFormat)
      ? { theory: theoryArtifactFromRevision(revision) }
      : {}),
  });
}

/**
 * A revision's source as a file, for an author who would rather work on it in
 * their own editor and upload the result. The source is what a revision is
 * made of, so this is a download of the record itself rather than an export of
 * it — no rendering, no compiled artifact, nothing that would not compile back
 * to the same revision.
 *
 * Both formats, named as themselves: a theory is a file an author edits and
 * uploads back like any other, and `/theory.mm0` is the address to read one
 * at, not a reason a theory cannot be saved. The one route serves either
 * because the record is the same record — only its name and type differ.
 */
async function revisionSourceDownload(
  context: Context<AppBindings>,
): Promise<Response> {
  let item: ContentItem;
  let revision: ContentRevision;

  try {
    // The source, which is a narrower permission than the reading of it: a
    // lesson's Markdown carries the accepted answers and the rubric that the
    // compiled document deliberately withholds.
    ({ item, revision } = await contentService(context).readRevisionSource(
      readingActor(context),
      requiredParam(context, "revisionId"),
    ));
  } catch (error) {
    // A stranger is sent to sign in, as everywhere else; a signed-in reader
    // gets the error itself rather than a rendered page, because this address
    // is a file and its caller is a download.
    const loginRedirect = webActorOrLogin(context);

    if (loginRedirect !== null) {
      return loginRedirect;
    }

    throw error;
  }

  return new Response(revision.sourceText, {
    headers: sourceDownloadHeaders(revision.sourceFormat, {
      // When the revision was saved, not when it was downloaded: the file is a
      // copy of a fixed thing, and two downloads of it should land on the same
      // name rather than accumulate in a folder — which is also why it is
      // stamped in UTC, not the downloader's zone.
      at: new Date(revision.createdAt),
      // The item names the file; the author's note, where there is one,
      // distinguishes revisions of it the way it does everywhere else a
      // revision is named to a reader.
      parts: [item.title, revision.details],
    }),
  });
}

/**
 * A hosted theory at the address a lesson names it by.
 *
 * The second backing of the theory URL namespace: `/theories/…` is answered
 * from the module graph, this is answered from the database, and an
 * `aufbau-mm0` block's `src=` does not care which. Served rather than only
 * resolved for the reason the built-ins are — an author who writes a path
 * should be able to open it and read the rules their students will cite.
 *
 * Inline text, deliberately not the download `/source` is: a download saves a
 * file with a generated name instead of showing anything, which is the
 * opposite of what an address is for here.
 *
 * **It serves exactly what a lesson can resolve, by asking the same question.**
 * The resolver is the one place the rule lives — a theory, and one its scope
 * admits you to — so the route cannot come to disagree with the compiler about
 * what is at an address. That also gives every miss one answer: no such
 * revision, not shared with you, and not a theory are all 404, where reading
 * the revision through the service would have said 403 to the second and told
 * a stranger it exists.
 *
 * A revision never changes, so its bytes can be cached hard. Whether a shared
 * cache may hold them is the revision's sharing scope, decided per response by
 * `theorySourceCacheControl` above.
 */
async function revisionTheorySource(
  context: Context<AppBindings>,
): Promise<Response> {
  const found = await contentService(context).hostedTheory(
    readingActor(context),
    hostedTheoryPath(requiredParam(context, "revisionId")),
  );

  if (found === null) {
    // The same answer to "there is nothing there" and "not shared with you",
    // and to a stranger the same answer as either: sign in, and we will see.
    return webActorOrLogin(context) ?? context.notFound();
  }

  const { revision, source } = found;

  return new Response(source, {
    headers: {
      "Cache-Control": theorySourceCacheControl(revision),
      // Plain text, not a download, and not a media type invented for MM0:
      // the point is to be readable in a tab, and a type no browser knows
      // only invites it to guess.
      "Content-Type": "text/plain; charset=utf-8",
      ETag: `"${hashAssetText(source)}"`,
    },
  });
}

/**
 * Refuse a revision of the wrong kind, as a miss rather than a failure.
 *
 * A route is written for one format — a document page renders a lesson, the
 * MM0 route serves a theory — and handing it the other is not a broken
 * artifact but an address that does not name anything: there is no document at
 * a theory's id, and no theory at a lesson's. Saying 404 rather than letting
 * the artifact read boundary throw keeps a 500 for what it is for, a row that
 * really is unreadable.
 */
function requireFormat(
  revision: ContentRevision,
  format: ContentSourceFormat,
): void {
  if (revision.sourceFormat !== format) {
    throw new AppHttpError(
      404,
      "content_revision_not_found",
      deferred.i18n.t("The content revision was not found."),
    );
  }
}

async function revisionDocumentPage(
  context: Context<AppBindings>,
): Promise<Response> {
  let item: ContentItem;
  let revision: ContentRevision;

  try {
    ({ item, revision } = await contentService(context).readRevision(
      readingActor(context),
      requiredParam(context, "revisionId"),
    ));
    requireFormat(revision, "markdown");
  } catch (error) {
    return contentReadFailure(context, error);
  }

  const artifact = contentArtifactFromRevision(revision);
  const i18n = context.get("i18n");

  return renderRevisionDocument(context, {
    compiledHtml: renderCompiledContent(artifact, i18n),
    componentAssets: componentAssetsForArtifact(artifact),
    exerciseHydration: exerciseHydrationForArtifact(artifact, i18n),
    ...artifactDocumentProps(artifact),
    // The day rather than the ordinal, matching every other place a revision is
    // named to a reader. A `<time>` element cannot live in a document title, so
    // this date is formatted here rather than by the layout's client script.
    title: i18n.t("{title}, {date}", {
      date: revisionDateText(revision.createdAt, context.get("language")),
      title: item.title,
    }),
  });
}

export const contentRoutes = new Hono<AppBindings>();

contentRoutes.get("/", async (context) => {
  if (wantsHtml(context)) {
    return libraryPage(context);
  }

  const actor = requireAuthenticated(context);
  const items = await contentService(context).listItems(actor);

  return context.json({ items: items.map(publicContentItem) });
});

contentRoutes.post("/", async (context) => {
  if (isFormSubmission(context)) {
    return createContentFromForm(context);
  }

  const actor = requireAuthenticated(context);
  const body = (await readJsonObject(context)) as CreateContentBody;

  if (typeof body.title !== "string") {
    throw badRequest(
      "invalid_content_title",
      "Content title must be a string.",
    );
  }

  // Present-but-not-a-string is a caller mistake worth naming; absent is the
  // ordinary case, and the service reads it as a lesson.
  if (
    body.sourceFormat !== undefined &&
    typeof body.sourceFormat !== "string"
  ) {
    throw badRequest(
      "invalid_content_source_format",
      "Content source format must be a string.",
    );
  }

  const item = await contentService(context).createItem(actor, {
    ...(body.sourceFormat === undefined
      ? {}
      : { sourceFormat: body.sourceFormat }),
    title: body.title,
  });

  return context.json({ item: publicContentItem(item) }, 201);
});

// The library-side landing for `item:` links: compiled content carries the
// relative `../../go/<id>`, which resolves here from revision documents and
// editor previews. The item page decides who may read what it lands on.
contentRoutes.get("/go/:itemId", (context) =>
  redirect(`/content/${requiredParam(context, "itemId")}`, 302),
);

contentRoutes.post("/revisions/:revisionId/sharing", async (context) => {
  if (isFormSubmission(context)) {
    return setSharingFromForm(context);
  }

  const actor = requireAuthenticated(context);
  const body = (await readJsonObject(context)) as SetSharingBody;

  if (typeof body.sharing !== "string") {
    throw badRequest(
      "invalid_content_sharing",
      "Content sharing must be a string.",
    );
  }

  if (
    body.shareSource !== undefined &&
    typeof body.shareSource !== "boolean"
  ) {
    throw badRequest(
      "invalid_content_share_source",
      "Content source sharing must be a boolean.",
    );
  }

  const revision = await contentService(context).setRevisionSharing(
    actor,
    requiredParam(context, "revisionId"),
    { shareSource: body.shareSource === true, sharing: body.sharing },
  );

  return context.json({ revision: publicRevision(revision) });
});

contentRoutes.post("/revisions/:revisionId/details", async (context) => {
  if (isFormSubmission(context)) {
    return setDetailsFromForm(context);
  }

  const actor = requireAuthenticated(context);
  const body = (await readJsonObject(context)) as SetDetailsBody;

  if (typeof body.details !== "string") {
    throw badRequest(
      "invalid_content_details",
      "Revision details must be a string.",
    );
  }

  const revision = await contentService(context).setRevisionDetails(
    actor,
    requiredParam(context, "revisionId"),
    body.details,
  );

  return context.json({ revision: publicRevision(revision) });
});

contentRoutes.post("/revisions/:revisionId/delete", async (context) => {
  if (isFormSubmission(context)) {
    return deleteRevisionFromForm(context);
  }

  const actor = requireAuthenticated(context);
  const revisionId = requiredParam(context, "revisionId");
  const outcome = await contentService(context).deleteRevision(
    actor,
    revisionId,
  );

  if (outcome.refusal !== null) {
    throw outcome.refusal;
  }

  return context.json({
    deleted: { id: revisionId, itemId: outcome.itemId },
  });
});

contentRoutes.get("/revisions/:revisionId/document", (context) =>
  revisionDocumentPage(context),
);

contentRoutes.get("/revisions/:revisionId/source", (context) =>
  revisionSourceDownload(context),
);

contentRoutes.get(
  `/revisions/:revisionId${HOSTED_THEORY_SUFFIX}`,
  (context) => revisionTheorySource(context),
);

contentRoutes.get("/revisions/:revisionId", async (context) => {
  if (wantsHtml(context)) {
    return revisionPage(context);
  }

  // The same scope the page reads by, minus the redirect: a JSON caller is
  // asking a question, not navigating, and the 404 is the answer to every
  // form of no.
  const { revision } = await contentService(context).readRevision(
    readingActor(context),
    requiredParam(context, "revisionId"),
  );

  return context.json({ revision: publicRevision(revision) });
});

contentRoutes.get("/:itemId", async (context) => {
  if (wantsHtml(context)) {
    return itemPage(context);
  }

  const actor = requireAuthenticated(context);
  const service = contentService(context);
  const item = await service.getItem(actor, requiredParam(context, "itemId"));
  const revisions = await service.listRevisions(actor, item.id);

  return context.json({
    item: publicContentItem(item),
    revisions: revisions.map(publicRevisionSummary),
  });
});

contentRoutes.post("/:itemId/archive", async (context) => {
  if (isFormSubmission(context)) {
    return setItemArchivedFromForm(context, true);
  }

  const item = await contentService(context).setItemArchived(
    requireAuthenticated(context),
    requiredParam(context, "itemId"),
    true,
  );

  return context.json({ item: publicContentItem(item) });
});

contentRoutes.post("/:itemId/unarchive", async (context) => {
  if (isFormSubmission(context)) {
    return setItemArchivedFromForm(context, false);
  }

  const item = await contentService(context).setItemArchived(
    requireAuthenticated(context),
    requiredParam(context, "itemId"),
    false,
  );

  return context.json({ item: publicContentItem(item) });
});

contentRoutes.post("/:itemId/title", async (context) => {
  if (isFormSubmission(context)) {
    return setItemTitleFromForm(context);
  }

  const actor = requireAuthenticated(context);
  const body = (await readJsonObject(context)) as SetTitleBody;

  if (typeof body.title !== "string") {
    throw badRequest(
      "invalid_content_title",
      "Content title must be a string.",
    );
  }

  const item = await contentService(context).setItemTitle(
    actor,
    requiredParam(context, "itemId"),
    body.title,
  );

  return context.json({ item: publicContentItem(item) });
});

contentRoutes.get("/:itemId/revisions/new", revisionEditorPage);

contentRoutes.post("/:itemId/revisions/new", createRevisionFromForm);

contentRoutes.post("/:itemId/revisions", async (context) => {
  if (isFormSubmission(context)) {
    return createRevisionFromForm(context);
  }

  const actor = requireAuthenticated(context);
  const body = (await readJsonObject(context)) as CreateRevisionBody;

  if (typeof body.sourceText !== "string") {
    throw badRequest(
      "invalid_content_source",
      "Content source must be a string.",
    );
  }

  // Absent is fine — the note is optional everywhere. Present-but-not-a-string
  // is a caller mistake, and silently storing "undefined" would be worse than
  // saying so.
  if (body.details !== undefined && typeof body.details !== "string") {
    throw badRequest(
      "invalid_content_details",
      "Revision details must be a string.",
    );
  }

  const revision = await contentService(context).createRevision(
    actor,
    requiredParam(context, "itemId"),
    {
      ...(body.details === undefined ? {} : { details: body.details }),
      sourceText: body.sourceText,
    },
  );

  return context.json({ revision: publicRevision(revision) }, 201);
});
