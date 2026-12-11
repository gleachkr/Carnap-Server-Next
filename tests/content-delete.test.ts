import { describe, expect, setDefaultTimeout, test } from "bun:test";

import type { Env } from "../src/worker/env";
import { hostedTheoryPath } from "../src/worker/logic/theories";
import { grantTestContentAuthor } from "./helpers/admin";
import { appRequest, createTestApp } from "./helpers/app";
import {
  createCourse,
  jsonRequest,
  type LoginResult,
  login as signIn,
  withStorage,
} from "./helpers/http";

setDefaultTimeout(30_000);

/**
 * Deleting a revision is the undo for an upload that went wrong (gh #22), and
 * nothing more: a revision anything depends on stays. These pin which ones
 * the item page offers to delete, what the delete refuses and in what words,
 * and that what it does delete is gone.
 */

const LESSON = `# Lesson

::::multiple-choice{#one title="One" points="1"}
Which?

- [x] yes | Yes
- [ ] no | No
::::`;

const WRONG_FILE =
  "# Somebody else's notes\n\nNothing to do with the course.";

const THEORY = `delimiter $ ( ) $;
provable sort wff;
term im (a b: wff): wff;
infixr im: $->$ prec 25;
axiom ax_k (a b: wff): $ a -> b -> a $;
`;

interface ItemResponse {
  readonly item: { readonly id: string };
}

interface RevisionResponse {
  readonly revision: { readonly id: string };
}

interface ErrorEnvelope {
  readonly error: { readonly code: string; readonly message: string };
}

/** Signed in and allowed to write content, which nobody is by default. */
async function login(env: Env, email: string): Promise<LoginResult> {
  const result = await signIn(env, email);

  await grantTestContentAuthor(env, result.actorId);

  return result;
}

async function createItem(
  env: Env,
  author: LoginResult,
  sourceFormat = "markdown",
): Promise<string> {
  const response = await appRequest(
    createTestApp(),
    "/content",
    jsonRequest({ sourceFormat, title: "Week one" }, author),
    env,
  );

  expect(response.status).toBe(201);

  return ((await response.json()) as ItemResponse).item.id;
}

async function saveRevision(
  env: Env,
  author: LoginResult,
  itemId: string,
  sourceText: string,
): Promise<string> {
  const response = await appRequest(
    createTestApp(),
    `/content/${itemId}/revisions`,
    jsonRequest({ sourceText }, author),
    env,
  );

  expect(response.status).toBe(201);

  return ((await response.json()) as RevisionResponse).revision.id;
}

function deleteJson(
  env: Env,
  author: LoginResult,
  revisionId: string,
): Promise<Response> {
  return appRequest(
    createTestApp(),
    `/content/revisions/${revisionId}/delete`,
    jsonRequest({}, author),
    env,
  );
}

function deleteForm(
  env: Env,
  author: LoginResult,
  revisionId: string,
): Promise<Response> {
  return appRequest(
    createTestApp(),
    `/content/revisions/${revisionId}/delete`,
    {
      body: new URLSearchParams({ csrfToken: author.csrfToken }),
      headers: { Accept: "text/html", Cookie: author.cookieHeader },
      method: "POST",
    },
    env,
  );
}

async function itemPage(
  env: Env,
  author: LoginResult,
  itemId: string,
  query = "",
): Promise<string> {
  const response = await appRequest(
    createTestApp(),
    `/content/${itemId}${query}`,
    { headers: { Accept: "text/html", Cookie: author.cookieHeader } },
    env,
  );

  expect(response.status).toBe(200);

  return response.text();
}

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as ErrorEnvelope).error.code;
}

describe("deleting a revision", () => {
  test("undoes a wrong upload from the row's confirmation, and frees its source to be saved again", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");
      const itemId = await createItem(env, author);
      await saveRevision(env, author, itemId, LESSON);
      const wrong = await saveRevision(env, author, itemId, WRONG_FILE);

      const before = await itemPage(env, author, itemId);

      expect(before).toContain(`/content/revisions/${wrong}/delete"`);

      const submitted = await deleteForm(env, author, wrong);

      expect(submitted.status).toBe(303);
      expect(submitted.headers.get("location")).toBe(
        `/content/${itemId}?revisionDeleted=1`,
      );

      const after = await itemPage(env, author, itemId, "?revisionDeleted=1");

      expect(after).toContain("Revision deleted.");
      expect(after).not.toContain(wrong);

      const gone = await appRequest(
        createTestApp(),
        `/content/revisions/${wrong}`,
        { headers: { Cookie: author.cookieHeader } },
        env,
      );

      expect(gone.status).toBe(404);
      // The source it held is no longer "already saved" under the item.
      await saveRevision(env, author, itemId, WRONG_FILE);
    });
  });

  test("is offered only on a row nothing depends on", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");
      const courseId = await createCourse(env, author);
      const itemId = await createItem(env, author);
      const placed = await saveRevision(env, author, itemId, LESSON);
      const unused = await saveRevision(env, author, itemId, WRONG_FILE);
      const shared = await saveRevision(env, author, itemId, `${LESSON}\n`);
      const assignment = await appRequest(
        createTestApp(),
        `/courses/${courseId}/assignments`,
        jsonRequest(
          { contentRevisionId: placed, description: "", title: "Homework 1" },
          author,
        ),
        env,
      );

      expect(assignment.status).toBe(201);

      const sharing = await appRequest(
        createTestApp(),
        `/content/revisions/${shared}/sharing`,
        jsonRequest({ shareSource: false, sharing: "authors" }, author),
        env,
      );

      expect(sharing.status).toBe(200);

      const html = await itemPage(env, author, itemId);

      expect(html).toContain(`/content/revisions/${unused}/delete"`);
      expect(html).not.toContain(`/content/revisions/${placed}/delete"`);
      expect(html).not.toContain(`/content/revisions/${shared}/delete"`);

      // And the delete itself refuses both, in words for each.
      const inUse = await deleteJson(env, author, placed);

      expect(inUse.status).toBe(400);
      expect(await errorCode(inUse)).toBe("content_revision_in_use");

      const stillShared = await deleteJson(env, author, shared);

      expect(stillShared.status).toBe(400);
      expect(await errorCode(stillShared)).toBe("content_revision_shared");

      const deleted = await deleteJson(env, author, unused);

      expect(deleted.status).toBe(200);
      const body = (await deleted.json()) as {
        readonly deleted: { readonly id: string; readonly itemId: string };
      };

      expect(body).toEqual({ deleted: { id: unused, itemId } });
    });
  });

  test("keeps an item's only revision, and offers nothing on it", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");
      const itemId = await createItem(env, author);
      const only = await saveRevision(env, author, itemId, WRONG_FILE);

      expect(await itemPage(env, author, itemId)).not.toContain(
        `/content/revisions/${only}/delete"`,
      );

      const response = await deleteJson(env, author, only);

      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe("content_revision_only");
    });
  });

  test("keeps a theory one of the owner's lessons froze, and says so on the item page", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");
      const theoryItem = await createItem(env, author, "mm0");
      await saveRevision(env, author, theoryItem, THEORY);
      const pinned = await saveRevision(
        env,
        author,
        theoryItem,
        `${THEORY}axiom ax_k2 (a b: wff): $ a -> b -> a $;\n`,
      );
      const lessonItem = await createItem(env, author);

      await saveRevision(
        env,
        author,
        lessonItem,
        `:::aufbau-mm0{name="hosted" src="${hostedTheoryPath(pinned)}"}
:::

::::aufbau-proof{system="hosted" id="k"}
Prove it.

theorem thm_k (a b: wff): $ a -> b -> a $
----
l1: $ a -> b -> a $ by ax_k []
::::`,
      );

      // The page cannot know without reading every lesson, so the row offers
      // the control and the delete refuses it, back on the page it came from.
      const refused = await deleteForm(env, author, pinned);
      const html = await refused.text();

      expect(refused.status).toBe(400);
      expect(html).toContain(
        "This revision is in use by an assignment, a submission, a lesson or a theory, so it cannot be deleted.",
      );
      expect(html).toContain(`/content/revisions/${pinned}/delete"`);

      const theory = await appRequest(
        createTestApp(),
        hostedTheoryPath(pinned),
        { headers: { Cookie: author.cookieHeader } },
        env,
      );

      expect(theory.status).toBe(200);
    });
  });

  test("is not somebody else's to do", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");
      const other = await login(env, "other@example.test");
      const itemId = await createItem(env, author);
      await saveRevision(env, author, itemId, LESSON);
      const wrong = await saveRevision(env, author, itemId, WRONG_FILE);
      const response = await deleteJson(env, other, wrong);

      // The miss a stranger gets for an id that names nothing.
      expect(response.status).toBe(404);
      expect(await errorCode(response)).toBe("content_revision_not_found");
      expect(await itemPage(env, author, itemId)).toContain(wrong);
    });
  });
});
