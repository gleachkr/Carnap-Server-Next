import { describe, expect, setDefaultTimeout, test } from "bun:test";

import type { Env } from "../src/worker/env";
import type { Fetcher } from "../src/worker/infrastructure/fetch";
import { bootstrapTestAdmin } from "./helpers/admin";
import { appRequest, createTestApp } from "./helpers/app";
import {
  ACCEPT_JSON,
  jsonRequest,
  type LoginResult,
  login,
  withStorage,
} from "./helpers/http";
import {
  createLtiTestApp,
  fakeTokenEndpoint,
  formRequest,
  INSTRUCTOR_ROLE,
  performLaunch,
  TEST_CLIENT_ID,
  TEST_DEPLOYMENT_ID,
  TEST_ISSUER,
  testToolKeyPair,
} from "./helpers/lti";

setDefaultTimeout(30_000);

interface PlatformResponse {
  readonly platform: {
    readonly clientId: string;
    readonly disabledAt: string | null;
    readonly id: string;
    readonly issuer: string;
    readonly name: string;
    readonly tokenAudience: string | null;
  };
}

interface DeploymentResponse {
  readonly deployment: {
    readonly deploymentId: string;
    readonly id: string;
    readonly platformId: string;
  };
}

interface PlatformListResponse {
  readonly platforms: readonly {
    readonly deployments: readonly { readonly deploymentId: string }[];
    readonly platform: { readonly id: string; readonly name: string };
  }[];
}

interface ErrorResponse {
  readonly error: { readonly code: string };
}

const PLATFORM_FIELDS = {
  authorizationEndpoint: `${TEST_ISSUER}/auth`,
  clientId: TEST_CLIENT_ID,
  issuer: TEST_ISSUER,
  jwksUri: `${TEST_ISSUER}/jwks`,
  name: "Campus LMS",
  tokenEndpoint: `${TEST_ISSUER}/token`,
};

async function adminRequest(
  env: Env,
  admin: LoginResult,
  path: string,
  body: unknown,
): Promise<Response> {
  return appRequest(
    createTestApp(),
    path,
    jsonRequest(body, admin, ACCEPT_JSON),
    env,
  );
}

async function siteAdmin(env: Env): Promise<LoginResult> {
  const admin = await login(env, "admin@example.test");

  await bootstrapTestAdmin(env, admin);

  return admin;
}

describe("LTI platform administration", () => {
  test("a site admin registers a platform and deployment, audited", async () => {
    await withStorage(async (storage, env) => {
      const admin = await siteAdmin(env);
      const registered = await adminRequest(
        env,
        admin,
        "/admin/lti/platforms",
        PLATFORM_FIELDS,
      );

      expect(registered.status).toBe(201);

      const { platform } = (await registered.json()) as PlatformResponse;

      expect(platform.issuer).toBe(TEST_ISSUER);

      const deploymentResponse = await adminRequest(
        env,
        admin,
        `/admin/lti/platforms/${platform.id}/deployments`,
        { deploymentId: TEST_DEPLOYMENT_ID, name: "Main" },
      );

      expect(deploymentResponse.status).toBe(201);

      const list = await appRequest(
        createTestApp(),
        "/admin/lti",
        {
          headers: {
            Accept: "application/json",
            Cookie: admin.cookieHeader,
          },
        },
        env,
      );
      const listBody = (await list.json()) as PlatformListResponse;

      expect(listBody.platforms).toHaveLength(1);
      expect(listBody.platforms[0]?.deployments[0]?.deploymentId).toBe(
        TEST_DEPLOYMENT_ID,
      );

      const audits = await storage.stores.adminAudit.listRecent(10);
      const actions = audits.map((event) => event.action);

      expect(actions).toContain("admin.lti_platform_registered");
      expect(actions).toContain("admin.lti_deployment_added");
      expect(audits.every((event) => event.requestId.length > 0)).toBe(true);
    });
  });

  test("registration requires the site_admin capability", async () => {
    await withStorage(async (_storage, env) => {
      await siteAdmin(env);

      const outsider = await login(env, "user@example.test");
      const response = await adminRequest(
        env,
        outsider,
        "/admin/lti/platforms",
        PLATFORM_FIELDS,
      );

      expect(response.status).toBe(403);

      const body = (await response.json()) as ErrorResponse;

      expect(body.error.code).toBe("platform_capability_required");
    });
  });

  test("duplicate platforms and deployments are rejected", async () => {
    await withStorage(async (_storage, env) => {
      const admin = await siteAdmin(env);
      const first = await adminRequest(
        env,
        admin,
        "/admin/lti/platforms",
        PLATFORM_FIELDS,
      );
      const { platform } = (await first.json()) as PlatformResponse;
      const duplicate = await adminRequest(
        env,
        admin,
        "/admin/lti/platforms",
        PLATFORM_FIELDS,
      );

      expect(duplicate.status).toBe(400);
      expect(((await duplicate.json()) as ErrorResponse).error.code).toBe(
        "lti_platform_duplicate",
      );

      await adminRequest(
        env,
        admin,
        `/admin/lti/platforms/${platform.id}/deployments`,
        { deploymentId: TEST_DEPLOYMENT_ID },
      );

      const duplicateDeployment = await adminRequest(
        env,
        admin,
        `/admin/lti/platforms/${platform.id}/deployments`,
        { deploymentId: TEST_DEPLOYMENT_ID },
      );

      expect(duplicateDeployment.status).toBe(400);
      expect(
        ((await duplicateDeployment.json()) as ErrorResponse).error.code,
      ).toBe("lti_deployment_duplicate");
    });
  });

  test("endpoints must be http(s) URLs", async () => {
    await withStorage(async (_storage, env) => {
      const admin = await siteAdmin(env);
      const response = await adminRequest(
        env,
        admin,
        "/admin/lti/platforms",
        {
          ...PLATFORM_FIELDS,
          jwksUri: "not a url",
        },
      );

      expect(response.status).toBe(400);
      expect(((await response.json()) as ErrorResponse).error.code).toBe(
        "invalid_platform_jwks_uri",
      );
    });
  });

  test("a platform registered through the admin API accepts a real launch", async () => {
    await withStorage(async (_storage, env) => {
      const admin = await siteAdmin(env);
      const registered = await adminRequest(
        env,
        admin,
        "/admin/lti/platforms",
        PLATFORM_FIELDS,
      );
      const { platform } = (await registered.json()) as PlatformResponse;

      await adminRequest(
        env,
        admin,
        `/admin/lti/platforms/${platform.id}/deployments`,
        { deploymentId: TEST_DEPLOYMENT_ID },
      );

      const ltiApp = await createLtiTestApp();
      const launch = await performLaunch(ltiApp, env, {
        email: "teacher@example.test",
        roles: [INSTRUCTOR_ROLE],
        sub: "lms-teacher-1",
      });

      expect(launch.response.status).toBe(303);

      // Disabling the platform stops further launches.
      const disabled = await adminRequest(
        env,
        admin,
        `/admin/lti/platforms/${platform.id}/disable`,
        {},
      );

      expect(disabled.status).toBe(200);

      const blockedLogin = await appRequest(
        ltiApp,
        `/lti/login?iss=${encodeURIComponent(TEST_ISSUER)}&login_hint=u&client_id=${TEST_CLIENT_ID}`,
        {},
        env,
      );

      expect(blockedLogin.status).toBe(400);

      // Re-enabling restores launches.
      const enabled = await adminRequest(
        env,
        admin,
        `/admin/lti/platforms/${platform.id}/enable`,
        {},
      );

      expect(enabled.status).toBe(200);

      const relaunch = await performLaunch(ltiApp, env, {
        email: "teacher@example.test",
        roles: [INSTRUCTOR_ROLE],
        sub: "lms-teacher-1",
      });

      expect(relaunch.response.status).toBe(303);
    });
  });

  test("deployments can be removed, blocking their launches", async () => {
    await withStorage(async (_storage, env) => {
      const admin = await siteAdmin(env);
      const registered = await adminRequest(
        env,
        admin,
        "/admin/lti/platforms",
        PLATFORM_FIELDS,
      );
      const { platform } = (await registered.json()) as PlatformResponse;
      const added = await adminRequest(
        env,
        admin,
        `/admin/lti/platforms/${platform.id}/deployments`,
        { deploymentId: TEST_DEPLOYMENT_ID },
      );
      const { deployment } = (await added.json()) as DeploymentResponse;
      const removed = await adminRequest(
        env,
        admin,
        `/admin/lti/platforms/${platform.id}/deployments/${deployment.id}/remove`,
        {},
      );

      expect(removed.status).toBe(204);

      const ltiApp = await createLtiTestApp();
      const launch = await performLaunch(ltiApp, env, {
        roles: [INSTRUCTOR_ROLE],
      });

      expect(launch.response.status).toBe(400);
      expect(await launch.response.text()).toContain(
        "lti_deployment_unknown",
      );

      const removeAgain = await adminRequest(
        env,
        admin,
        `/admin/lti/platforms/${platform.id}/deployments/${deployment.id}/remove`,
        {},
      );

      expect(removeAgain.status).toBe(404);
    });
  });

  test("an edit changes a platform's settings, audited, and not what it is", async () => {
    await withStorage(async (storage, env) => {
      const admin = await siteAdmin(env);
      const { platform } = (await (
        await adminRequest(
          env,
          admin,
          "/admin/lti/platforms",
          PLATFORM_FIELDS,
        )
      ).json()) as PlatformResponse;

      expect(platform.tokenAudience).toBeNull();

      const path = `/admin/lti/platforms/${platform.id}`;
      const edited = await adminRequest(env, admin, path, {
        ...PLATFORM_FIELDS,
        clientId: "another-client",
        issuer: "https://elsewhere.example.test",
        // An identifier, so not held to the URL rules; trimmed like the rest.
        tokenAudience: "  urn:example:lms  ",
      });

      expect(edited.status).toBe(200);

      const after = ((await edited.json()) as PlatformResponse).platform;

      expect(after.tokenAudience).toBe("urn:example:lms");
      expect(after.clientId).toBe(TEST_CLIENT_ID);
      expect(after.issuer).toBe(TEST_ISSUER);

      // The same settings again are no change, and leave no second entry.
      await adminRequest(env, admin, path, {
        ...PLATFORM_FIELDS,
        tokenAudience: "urn:example:lms",
      });

      const updates = (await storage.stores.adminAudit.listRecent(10)).filter(
        (event) => event.action === "admin.lti_platform_updated",
      );

      expect(updates).toHaveLength(1);
      expect(updates[0]?.metadata).toEqual({
        changes: { tokenAudience: { from: null, to: "urn:example:lms" } },
        clientId: TEST_CLIENT_ID,
        issuer: TEST_ISSUER,
        platformId: platform.id,
      });

      // The dialog's form, its audience emptied.
      const cleared = await appRequest(
        createTestApp(),
        path,
        formRequest(
          {
            ...PLATFORM_FIELDS,
            csrfToken: admin.csrfToken,
            name: "Renamed LMS",
            tokenAudience: " ",
          },
          { Accept: "text/html", Cookie: admin.cookieHeader },
        ),
        env,
      );

      expect(cleared.headers.get("Location")).toBe("/admin/lti?updated=1");
      expect(
        await storage.stores.lti.getPlatformById(platform.id),
      ).toMatchObject({ name: "Renamed LMS", tokenAudience: null });

      const invalid = await adminRequest(env, admin, path, {
        ...PLATFORM_FIELDS,
        tokenEndpoint: "not a url",
      });

      expect(((await invalid.json()) as ErrorResponse).error.code).toBe(
        "invalid_platform_token_endpoint",
      );

      const unknown = await adminRequest(
        env,
        admin,
        "/admin/lti/platforms/nowhere",
        PLATFORM_FIELDS,
      );

      expect(unknown.status).toBe(404);
    });
  });

  test("the grade-access check says what the LMS's token endpoint says", async () => {
    await withStorage(async (_storage, baseEnv) => {
      const env = {
        ...baseEnv,
        LTI_TOOL_PRIVATE_KEY: (await testToolKeyPair()).privateJwkJson,
      };
      const admin = await siteAdmin(env);
      const { platform } = (await (
        await adminRequest(
          env,
          admin,
          "/admin/lti/platforms",
          PLATFORM_FIELDS,
        )
      ).json()) as PlatformResponse;
      const path = `/admin/lti/platforms/${platform.id}`;
      const check = async (
        fetcher: Fetcher,
        checkEnv: Env = env,
      ): Promise<unknown> => {
        const response = await appRequest(
          createTestApp({ lti: { fetcher } }),
          `${path}/check`,
          jsonRequest({}, admin, ACCEPT_JSON),
          checkEnv,
        );

        expect(response.status).toBe(200);

        return ((await response.json()) as { check: unknown }).check;
      };
      // Moodle's way, and Brightspace's: named by its token URL, or not.
      const byTokenUrl = fakeTokenEndpoint({
        audience: PLATFORM_FIELDS.tokenEndpoint,
      });
      const byAudience = fakeTokenEndpoint({ audience: "urn:example:lms" });
      const refused = {
        detail: 'HTTP 400: {"error":"invalid_client"}',
        reason: "lms_token_refused",
        status: "failed",
      };

      expect(await check(byTokenUrl)).toEqual({ status: "granted" });
      expect(await check(byAudience)).toEqual(refused);

      await adminRequest(env, admin, path, {
        ...PLATFORM_FIELDS,
        tokenAudience: "urn:example:lms",
      });

      expect(await check(byAudience)).toEqual({ status: "granted" });
      expect(await check(byTokenUrl)).toEqual(refused);

      expect(
        await check(
          fakeTokenEndpoint({ audience: "urn:example:lms", scope: "openid" }),
        ),
      ).toEqual({ status: "scope_withheld" });
      expect(
        await check(async () => {
          throw new Error("connect ECONNREFUSED");
        }),
      ).toEqual({
        detail: "connect ECONNREFUSED",
        reason: "lms_unreachable",
        status: "failed",
      });
      expect(await check(byAudience, baseEnv)).toEqual({
        status: "tool_key_missing",
      });

      // The page says it too, in the LMS's own words, and puts none of them
      // in a URL.
      const page = await appRequest(
        createTestApp({ lti: { fetcher: byTokenUrl } }),
        `${path}/check`,
        formRequest(
          { csrfToken: admin.csrfToken },
          { Accept: "text/html", Cookie: admin.cookieHeader },
        ),
        env,
      );
      const html = await page.text();

      expect(page.status).toBe(200);
      expect(html).toContain(
        "Campus LMS did not give Carnap access to send grades.",
      );
      expect(html).toContain(
        "The LMS refused Carnap&#39;s request for an access token.",
      );
      expect(html).toContain("invalid_client");
      // The setting it was sent with, for comparing against the LMS's.
      expect(html).toContain("<td>urn:example:lms</td>");
    });
  });

  test("an outsider can neither edit nor check a platform", async () => {
    await withStorage(async (_storage, env) => {
      const admin = await siteAdmin(env);
      const { platform } = (await (
        await adminRequest(
          env,
          admin,
          "/admin/lti/platforms",
          PLATFORM_FIELDS,
        )
      ).json()) as PlatformResponse;
      const outsider = await login(env, "user@example.test");
      const path = `/admin/lti/platforms/${platform.id}`;

      for (const response of [
        await adminRequest(env, outsider, path, PLATFORM_FIELDS),
        await adminRequest(env, outsider, `${path}/check`, {}),
      ]) {
        expect(response.status).toBe(403);
      }
    });
  });
  // gh #65: the IT tier sees a platform whole and may run the check, which
  // only reads; configuring it, and every control that would, is a site
  // administrator's.
  test("a support operator may check a platform, and is offered nothing else", async () => {
    await withStorage(async (_storage, env) => {
      const admin = await siteAdmin(env);
      const support = await login(env, "support@example.test");

      expect(
        (
          await adminRequest(
            env,
            admin,
            `/admin/users/${support.actorId}/capabilities`,
            { capability: "support_operator" },
          )
        ).status,
      ).toBe(201);

      const { platform } = (await (
        await adminRequest(
          env,
          admin,
          "/admin/lti/platforms",
          PLATFORM_FIELDS,
        )
      ).json()) as PlatformResponse;
      const path = `/admin/lti/platforms/${platform.id}`;

      await adminRequest(env, admin, `${path}/deployments`, {
        deploymentId: TEST_DEPLOYMENT_ID,
      });

      const page = async (viewer: LoginResult) =>
        (
          await appRequest(
            createTestApp(),
            "/admin/lti",
            { headers: { Accept: "text/html", Cookie: viewer.cookieHeader } },
            env,
          )
        ).text();
      const CONFIGURING = [
        "Edit platform",
        "Disable platform",
        "Add deployment",
        "Register a platform",
        `${path}/deployments/`,
      ];
      const asAdmin = await page(admin);
      const asSupport = await page(support);

      for (const control of [...CONFIGURING, "Check grade access"]) {
        expect(asAdmin).toContain(control);
      }

      for (const control of CONFIGURING) {
        expect(asSupport).not.toContain(control);
      }

      expect(asSupport).toContain("Check grade access");
      expect(asSupport).toContain(TEST_DEPLOYMENT_ID);

      expect(
        (await adminRequest(env, support, `${path}/check`, {})).status,
      ).toBe(200);
      expect(
        (await adminRequest(env, support, path, PLATFORM_FIELDS)).status,
      ).toBe(403);
      expect(
        (await adminRequest(env, support, `${path}/disable`, {})).status,
      ).toBe(403);
    });
  });
});
