import { describe, expect, setDefaultTimeout, test } from "bun:test";

import type { AppStores } from "../src/worker/application/stores";
import type { Env } from "../src/worker/env";
import { appRequest, createTestApp } from "./helpers/app";
import {
  type LoginResult,
  login as signIn,
  withStorage,
} from "./helpers/http";

setDefaultTimeout(30_000);

const NOW = "2026-01-02T03:04:05.000Z";

/**
 * Sign in, and save a name unless the caller wants the account left as a new
 * one really is: nameless. The two steps are two requests because the login
 * flow no longer accepts a name — it is the account owner's to set, signed in,
 * on this very form.
 */
async function login(
  env: Env,
  email = "Ada@Example.test",
  name: string | null = "Ada Lovelace",
): Promise<LoginResult> {
  const session = await signIn(env, email);

  if (name !== null) {
    expect(
      (await saveProfile(env, session, { locale: "", name })).status,
    ).toBe(303);
  }

  return session;
}

async function profilePage(env: Env, session: LoginResult): Promise<string> {
  const response = await appRequest(
    createTestApp(),
    "/profile",
    { headers: { Cookie: session.cookieHeader } },
    env,
  );

  expect(response.status).toBe(200);

  return response.text();
}

function createCampusPlatform(stores: AppStores) {
  return stores.lti.createPlatform({
    id: "lti-platform-1",
    name: "Campus Moodle",
    issuer: "https://lms.example.test",
    clientId: "client-1",
    authorizationEndpoint: "https://lms.example.test/auth",
    tokenEndpoint: "https://lms.example.test/token",
    jwksUri: "https://lms.example.test/jwks",
    createdAt: NOW,
  });
}

function useLmsEmail(
  env: Env,
  session: LoginResult,
  identityId: string,
): Promise<Response> {
  return appRequest(
    createTestApp(),
    "/profile/email/lms",
    {
      body: new URLSearchParams({ identityId }),
      headers: {
        Accept: "text/html",
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: session.cookieHeader,
        "X-CSRF-Token": session.csrfToken,
      },
      method: "POST",
    },
    env,
  );
}

function saveProfile(
  env: Env,
  session: LoginResult,
  fields: Record<string, string>,
  options: { readonly csrf?: boolean } = {},
): Promise<Response> {
  const useCsrf = options.csrf ?? true;

  return appRequest(
    createTestApp(),
    "/profile",
    {
      body: new URLSearchParams(fields),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: session.cookieHeader,
        ...(useCsrf ? { "X-CSRF-Token": session.csrfToken } : {}),
      },
      method: "POST",
    },
    env,
  );
}

describe("profile page", () => {
  test("renders the account form prefilled with the user's details", async () => {
    await withStorage(async (_storage, env) => {
      const session = await login(env);
      const response = await appRequest(
        createTestApp(),
        "/profile",
        { headers: { Cookie: session.cookieHeader } },
        env,
      );
      const html = await response.text();

      expect(response.status).toBe(200);
      expect(html).toContain('name="name" value="Ada Lovelace"');
      expect(html).toContain("ada@example.test");
      expect(html).toContain("Member since");
      expect(html).toContain("You sign in with a link sent to this address.");
      // No student ID on an account no LMS has launched into, and no empty
      // field where one would go.
      expect(html).not.toContain("Student ID");
    });
  });

  // Shown so that someone whose grades are being matched against a roster can
  // see which number they are matched by — and shown as a fact, with no input
  // the form posts back, because the value is the institution's assertion about
  // them rather than a preference of theirs.
  test("shows an LMS-supplied student ID without offering to edit it", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);

      await stores.users.adoptStudentId(session.actorId, "20261234", NOW);

      const response = await appRequest(
        createTestApp(),
        "/profile",
        { headers: { Cookie: session.cookieHeader } },
        env,
      );
      const html = await response.text();

      // A fact in the account strip, as text: no field, read-only or not.
      expect(html).toContain("<dt>Student ID</dt><dd>20261234</dd>");
      expect(html).not.toContain('value="20261234"');
      expect(html).not.toContain('name="studentId"');
    });
  });

  // The field is not on the form, so a post that names it anyway is ignored
  // rather than honoured: there is no route by which a person can choose the
  // identifier their institution knows them by.
  test("a student ID cannot be set by posting one", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);
      const response = await saveProfile(env, session, {
        name: "Ada Lovelace",
        studentId: "99999999",
      });

      expect(response.status).toBe(303);
      await expect(
        stores.users.getById(session.actorId),
      ).resolves.toMatchObject({ studentId: null });
    });
  });

  test("redirects to the login page when signed out", async () => {
    await withStorage(async (_storage, env) => {
      const response = await appRequest(createTestApp(), "/profile", {}, env);

      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe("/login?next=%2Fprofile");
    });
  });

  // One set of inputs and one Save: the language is a field of this form, not a
  // control beside it with a submit button of its own.
  test("one save writes every field the form carries", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);
      const response = await saveProfile(env, session, {
        locale: "de",
        name: "Grace Hopper",
      });

      expect(response.status).toBe(303);
      await expect(
        stores.users.getById(session.actorId),
      ).resolves.toMatchObject({ locale: "de", name: "Grace Hopper" });
    });
  });

  // gh #8. A checkbox posts nothing when clear, so the form sends a hidden 0
  // ahead of it, and a post with no value at all leaves the setting alone.
  // The setting reaches every page as a stamp on the root element, which the
  // exercise widgets read.
  test("the single-key shortcuts box saves both ways, and the page says which", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env, "Ada@Example.test", null);
      const fresh = await profilePage(env, session);

      expect(fresh).toMatch(/checked="?[^ >]*"? name="singleKeyShortcuts"/u);
      expect(fresh).not.toContain("data-single-key-shortcuts");

      expect(fresh).toContain(
        'name="singleKeyShortcuts" type="hidden" value="0"',
      );

      expect(
        (
          await saveProfile(env, session, {
            locale: "",
            name: "Ada",
            singleKeyShortcuts: "0",
          })
        ).status,
      ).toBe(303);
      await expect(
        stores.users.getById(session.actorId),
      ).resolves.toMatchObject({ singleKeyShortcuts: false });

      expect(
        (await saveProfile(env, session, { locale: "", name: "Ada" })).status,
      ).toBe(303);
      await expect(
        stores.users.getById(session.actorId),
      ).resolves.toMatchObject({ singleKeyShortcuts: false });

      const off = await profilePage(env, session);

      expect(off).toContain('data-single-key-shortcuts="off"');
      expect(off).not.toMatch(
        /checked="?[^ >]*"? name="singleKeyShortcuts"/u,
      );

      expect(
        (
          await saveProfile(env, session, {
            locale: "",
            name: "Ada",
            singleKeyShortcuts: "1",
          })
        ).status,
      ).toBe(303);
      await expect(
        stores.users.getById(session.actorId),
      ).resolves.toMatchObject({ singleKeyShortcuts: true });
      expect(await profilePage(env, session)).not.toContain(
        "data-single-key-shortcuts",
      );
    });
  });

  test("saves an updated display name", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);
      const saveResponse = await saveProfile(env, session, {
        name: "Ada, Countess of Lovelace",
      });

      expect(saveResponse.status).toBe(303);
      expect(saveResponse.headers.get("Location")).toBe("/profile?saved=1");

      const stored = await stores.users.getById(session.actorId);

      expect(stored?.name).toBe("Ada, Countess of Lovelace");

      const confirmation = await appRequest(
        createTestApp(),
        "/profile?saved=1",
        { headers: { Cookie: session.cookieHeader } },
        env,
      );
      const html = await confirmation.text();

      expect(html).toContain("Your profile has been saved.");
      expect(html).toContain('value="Ada, Countess of Lovelace"');
    });
  });

  test("trims a submitted name and clears a blank one", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);

      await saveProfile(env, session, { name: "  Grace Hopper  " });
      expect((await stores.users.getById(session.actorId))?.name).toBe(
        "Grace Hopper",
      );

      await saveProfile(env, session, { name: "   " });
      expect((await stores.users.getById(session.actorId))?.name).toBeNull();
    });
  });

  test("rejects a name longer than 200 characters", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);
      const response = await saveProfile(env, session, {
        name: "x".repeat(201),
      });
      const html = await response.text();

      // The form comes back with the reason on it, under the refusal's status,
      // as every other form route's does.
      expect(response.status).toBe(400);
      expect(html).toContain("Name must be 200 characters or less.");
      expect((await stores.users.getById(session.actorId))?.name).toBe(
        "Ada Lovelace",
      );
    });
  });

  test("requires a CSRF token to save", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);
      const response = await saveProfile(
        env,
        session,
        { name: "Mallory" },
        { csrf: false },
      );

      expect(response.status).toBe(403);
      expect((await stores.users.getById(session.actorId))?.name).toBe(
        "Ada Lovelace",
      );
    });
  });

  // Listed, not removable (gh #67): the link carries launches and grades,
  // so taking one off is a site administrator's repair.
  test("lists linked LMS access by platform name, with no way to remove it", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);
      const platform = await stores.lti.createPlatform({
        id: "lti-platform-1",
        name: "Campus Moodle",
        issuer: "https://lms.example.test",
        clientId: "client-1",
        authorizationEndpoint: "https://lms.example.test/auth",
        tokenEndpoint: "https://lms.example.test/token",
        jwksUri: "https://lms.example.test/jwks",
        createdAt: NOW,
      });

      await stores.users.createExternalIdentity({
        id: "identity-lti-1",
        userId: session.actorId,
        provider: "lti",
        providerSubject: `${platform.id}:lms-user-9`,
        createdAt: NOW,
      });

      const page = await appRequest(
        createTestApp(),
        "/profile",
        { headers: { Cookie: session.cookieHeader } },
        env,
      );
      const html = await page.text();

      expect(html).toContain("Linked LMS access");
      expect(html).toContain("Campus Moodle");
      expect(html).not.toContain("/profile/identities/remove");

      const removed = await appRequest(
        createTestApp(),
        "/profile/identities/remove",
        {
          body: new URLSearchParams({ identityId: "identity-lti-1" }),
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Cookie: session.cookieHeader,
            "X-CSRF-Token": session.csrfToken,
          },
          method: "POST",
        },
        env,
      );

      expect(removed.status).toBe(404);
      await expect(
        stores.users.getExternalIdentity("lti", `${platform.id}:lms-user-9`),
      ).resolves.not.toBeNull();
    });
  });

  // The address is a fact about the account, not a field: text, with its
  // owner named only once an LMS could be thought to own it.
  test("shows the address as text, unattributed until an LMS is linked", async () => {
    await withStorage(async (_storage, env) => {
      const session = await login(env);
      const html = await profilePage(env, session);

      expect(html).toContain(
        '<p class="profile-email-address">ada@example.test</p>',
      );
      expect(html).not.toContain('value="ada@example.test"');
      expect(html).not.toContain("You set this address");
    });
  });

  test("names who owns the address and offers the address an LMS now has", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);
      const platform = await createCampusPlatform(stores);

      await stores.users.createExternalIdentity({
        id: "identity-lti-1",
        userId: session.actorId,
        provider: "lti",
        providerSubject: `${platform.id}:lms-user-9`,
        assertedEmail: "ada@campus.example.test",
        createdAt: NOW,
      });

      const before = await profilePage(env, session);

      expect(before).toContain(
        "You set this address. Launches from your LMS won&#39;t change it.",
      );
      expect(before).toContain(
        "Campus Moodle has a different address for you: <strong>ada@campus.example.test</strong>",
      );

      const taken = await useLmsEmail(env, session, "identity-lti-1");

      expect(taken.status).toBe(303);
      expect(taken.headers.get("Location")).toBe("/profile?email=1");
      await expect(
        stores.users.getById(session.actorId),
      ).resolves.toMatchObject({
        email: "ada@campus.example.test",
        emailSource: "lti",
        emailSourcePlatformId: platform.id,
        // The platform vouches for it; nobody has proved the mailbox yet.
        emailVerifiedAt: null,
      });
      // The old mailbox no longer signs in to this account.
      await expect(
        stores.users.getExternalIdentity("native", "ada@example.test"),
      ).resolves.toBeNull();

      const after = await profilePage(env, session);

      expect(after).toContain("From Campus Moodle.");
      expect(after).toContain("Not yet verified.");
      expect(after).not.toContain("has a different address for you");
    });
  });

  test("refuses an LMS address another account holds", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);
      const platform = await createCampusPlatform(stores);

      await stores.users.createExternalIdentity({
        id: "identity-lti-1",
        userId: session.actorId,
        provider: "lti",
        providerSubject: `${platform.id}:lms-user-9`,
        assertedEmail: "taken@example.test",
        createdAt: NOW,
      });
      await stores.users.create({
        id: "user-holder",
        email: "taken@example.test",
        name: null,
        createdAt: NOW,
      });

      const refused = await useLmsEmail(env, session, "identity-lti-1");

      expect(refused.status).toBe(400);
      expect(await refused.text()).toContain(
        "Another Carnap account already uses that address.",
      );
      await expect(
        stores.users.getById(session.actorId),
      ).resolves.toMatchObject({ email: "ada@example.test" });

      // Nor can one account take the address another's LMS offers it.
      expect(
        (await useLmsEmail(env, session, "identity-missing")).status,
      ).toBe(404);
    });
  });

  // A launch that carried no email left a stand-in, which reads as a mailbox
  // and is not one.
  test("never shows a placeholder as an address", async () => {
    await withStorage(async ({ stores }, env) => {
      const session = await login(env);

      await stores.users.changeEmail(session.actorId, {
        from: "ada@example.test",
        to: `lti-${session.actorId}@lti.invalid`,
        source: "lti",
        sourcePlatformId: null,
        verifiedAt: null,
        updatedAt: NOW,
        pendingUndo: "carry",
      });

      const html = await profilePage(env, session);

      expect(html).toContain("No email address yet");
      expect(html).toContain("Your LMS hasn&#39;t shared one with Carnap.");
      expect(html).not.toContain("lti.invalid");
      expect(html).not.toContain("Not yet verified");
    });
  });
});

/**
 * The other half of taking the name off the login form: what the login form
 * stopped asking for, this asks for once the person is signed in and can answer
 * for themselves.
 */
describe("incomplete profile prompt", () => {
  const PROMPT = "Your work shows up under your email address";

  function page(
    env: Env,
    session: LoginResult,
    path = "/courses",
  ): Promise<Response> {
    return appRequest(
      createTestApp(),
      path,
      { headers: { Accept: "text/html", Cookie: session.cookieHeader } },
      env,
    );
  }

  test("asks a nameless account for a name, and stops once it has one", async () => {
    await withStorage(async (_storage, env) => {
      const session = await login(env, "Ada@Example.test", null);
      const before = await page(env, session);

      expect(before.status).toBe(200);

      const html = await before.text();

      expect(html).toContain(PROMPT);
      expect(html).toContain('action="/profile/prompt/dismiss"');
      // Inside the main landmark rather than loose between the header and it,
      // after only the page's h1.
      expect(html).toContain(
        '<main class="page-shell"><h1 class="page-title visually-hidden">Courses</h1><div class="profile-prompt">',
      );

      expect(
        (await saveProfile(env, session, { locale: "", name: "Ada" })).status,
      ).toBe(303);

      expect(await (await page(env, session)).text()).not.toContain(PROMPT);
    });
  });

  // It offers to take you to the name field, so on the page holding that field
  // it would be pointing at itself.
  test("stays off the profile page", async () => {
    await withStorage(async (_storage, env) => {
      const session = await login(env, "Ada@Example.test", null);

      expect(
        await (await page(env, session, "/profile")).text(),
      ).not.toContain(PROMPT);
      expect(await (await page(env, session)).text()).toContain(PROMPT);
    });
  });

  test("a blank name is no name at all", async () => {
    await withStorage(async (_storage, env) => {
      const session = await login(env, "Ada@Example.test", "   ");

      expect(await (await page(env, session)).text()).toContain(PROMPT);
    });
  });

  test("dismissing it puts it away and returns to the page asking", async () => {
    await withStorage(async (_storage, env) => {
      const session = await login(env, "Ada@Example.test", null);
      const dismissed = await appRequest(
        createTestApp(),
        "/profile/prompt/dismiss",
        {
          body: new URLSearchParams({ next: "/courses?page=2" }),
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Cookie: session.cookieHeader,
            "X-CSRF-Token": session.csrfToken,
          },
          method: "POST",
        },
        env,
      );
      const cookie = dismissed.headers.get("set-cookie") ?? "";

      expect(dismissed.status).toBe(303);
      expect(dismissed.headers.get("Location")).toBe("/courses?page=2");
      // For this browsing session only: an account still showing up as an email
      // address in the gradebook is worth asking about again next time.
      expect(cookie).toContain("carnap_profile_prompt=dismissed");
      expect(cookie).not.toContain("Max-Age");

      const withCookie = await appRequest(
        createTestApp(),
        "/courses",
        {
          headers: {
            Accept: "text/html",
            Cookie: `${session.cookieHeader}; carnap_profile_prompt=dismissed`,
          },
        },
        env,
      );

      expect(await withCookie.text()).not.toContain(PROMPT);
    });
  });

  test("an off-site next is refused", async () => {
    await withStorage(async (_storage, env) => {
      const session = await login(env, "Ada@Example.test", null);
      const dismissed = await appRequest(
        createTestApp(),
        "/profile/prompt/dismiss",
        {
          body: new URLSearchParams({ next: "//evil.example" }),
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Cookie: session.cookieHeader,
            "X-CSRF-Token": session.csrfToken,
          },
          method: "POST",
        },
        env,
      );

      expect(dismissed.status).toBe(303);
      expect(dismissed.headers.get("Location")).toBe("/courses");
    });
  });

  test("requires a CSRF token to dismiss", async () => {
    await withStorage(async (_storage, env) => {
      const session = await login(env, "Ada@Example.test", null);
      const dismissed = await appRequest(
        createTestApp(),
        "/profile/prompt/dismiss",
        {
          body: new URLSearchParams({ next: "/courses" }),
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Cookie: session.cookieHeader,
          },
          method: "POST",
        },
        env,
      );

      expect(dismissed.status).toBe(403);
      expect(dismissed.headers.get("set-cookie") ?? "").not.toContain(
        "carnap_profile_prompt",
      );
    });
  });
});
