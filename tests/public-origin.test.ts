import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { requirePublicOrigin } from "../src/server/public-origin";
import type { Env } from "../src/worker/env";
import { configuredPublicOrigin } from "../src/worker/public-origin";
import { appRequest, createTestApp } from "./helpers/app";
import { withStorage } from "./helpers/http";

setDefaultTimeout(30_000);

/**
 * An instance behind a TLS-terminating proxy hears every request over plain
 * http at an internal name, and what the request says of itself is whatever
 * the client typed. `CARNAP_PUBLIC_ORIGIN` is where the operator says what the
 * browser is actually on.
 */

const PUBLIC_ORIGIN = "https://logic.example.edu";

/** Every way a client can name a host, trusted proxy or not. */
const FORGED = {
  "X-Forwarded-For": "203.0.113.20",
  "X-Forwarded-Host": "evil.example",
  "X-Forwarded-Proto": "http",
};

function configured(env: Env): Env {
  return { ...env, CARNAP_PUBLIC_ORIGIN: PUBLIC_ORIGIN };
}

/** The sign-in link `CARNAP_ENV=local` prints into the login page. */
function loginLink(html: string): string {
  const match = html.match(/href="(https?:\/\/[^"]+\/login\/confirm[^"]+)"/);

  if (match?.[1] === undefined) {
    throw new Error("Missing local login link.");
  }

  return match[1].replaceAll("&amp;", "&");
}

async function startLogin(
  env: Env,
  headers: HeadersInit,
  origin = "http://carnap.test",
): Promise<string> {
  const response = await appRequest(
    createTestApp(),
    `${origin}/login`,
    {
      body: new URLSearchParams({ email: "proxied@example.test" }),
      headers: {
        Accept: "text/html",
        "Content-Type": "application/x-www-form-urlencoded",
        ...headers,
      },
      method: "POST",
    },
    env,
  );

  expect(response.status).toBe(200);

  return loginLink(await response.text());
}

/**
 * Open a login link as the browser does, through a proxy that passes it on as
 * `http://carnap.test`: the page it opens only asks, and its button's
 * same-origin POST signs in. `origin` is what the browser says it is on.
 */
async function followLoginLink(
  link: string,
  env: Env,
  origin = new URL(link).origin,
): Promise<Response> {
  const url = new URL(link);
  const page = await appRequest(
    createTestApp(),
    `http://carnap.test${url.pathname}${url.search}`,
    { headers: { Accept: "text/html" } },
    env,
  );

  expect(page.status).toBe(200);

  return appRequest(
    createTestApp(),
    "http://carnap.test/login/confirm",
    {
      body: new URLSearchParams({
        token: url.searchParams.get("token") ?? "",
      }),
      headers: {
        Accept: "text/html",
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: origin,
      },
      method: "POST",
    },
    env,
  );
}

/** The session's `Set-Cookie`, under either name (`__Host-` on https). */
function sessionCookie(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((entry) => /^(__Host-)?carnap_session=/.test(entry));

  if (cookie === undefined) {
    throw new Error("Missing session cookie.");
  }

  return cookie;
}

async function hsts(env: Env, headers: HeadersInit = {}) {
  const response = await appRequest(
    createTestApp(),
    "http://carnap.test/login",
    { headers },
    env,
  );

  return response.headers.get("Strict-Transport-Security");
}

describe("with a public origin configured", () => {
  // The link goes into an email, so it has to name the address the browser
  // can reach — and the request, behind a proxy, names the one only the proxy
  // can. Same for the session cookie the link then mints: `Secure` is decided
  // by what the browser is on, not by what we heard the request over.
  test("login links and session cookies follow it", async () => {
    await withStorage(async (_storage, env) => {
      const link = await startLogin(configured(env), {});

      expect(link).toStartWith(`${PUBLIC_ORIGIN}/login/confirm?`);

      const confirm = await followLoginLink(link, configured(env));

      expect(confirm.status).toBe(303);
      expect(sessionCookie(confirm)).toStartWith("__Host-carnap_session=");
      expect(sessionCookie(confirm)).toContain("Secure");
    });
  });

  // Asking for a sign-in email needs no account, so whoever asks must not get
  // to say where the link in someone else's mail points.
  test("no header moves a login link to another host", async () => {
    await withStorage(async (_storage, env) => {
      for (const proxy of [undefined, "1"]) {
        const link = await startLogin(
          {
            ...configured(env),
            ...(proxy === undefined ? {} : { CARNAP_TRUST_PROXY: proxy }),
          },
          FORGED,
          "http://evil.example",
        );

        expect(link).toStartWith(`${PUBLIC_ORIGIN}/login/confirm?`);
      }
    });
  });

  test("a sign-in posted from another origin is refused", async () => {
    await withStorage(async (_storage, env) => {
      const link = await startLogin(configured(env), {});
      const confirm = await followLoginLink(
        link,
        configured(env),
        "https://evil.example",
      );

      expect(confirm.status).toBe(403);
    });
  });

  test("HSTS follows its scheme", async () => {
    expect(await hsts(configured({ CARNAP_ENV: "local" }))).toBe(
      "max-age=31536000",
    );
    expect(
      await hsts({
        CARNAP_ENV: "local",
        CARNAP_PUBLIC_ORIGIN: "http://logic.example.edu",
      }),
    ).toBeNull();
  });
});

describe("without one", () => {
  test("the request's own origin stands, and no forwarding header is read", async () => {
    await withStorage(async (_storage, env) => {
      const proxied = { ...env, CARNAP_TRUST_PROXY: "1" };
      const link = await startLogin(proxied, FORGED);

      expect(link).toStartWith("http://carnap.test/login/confirm?");
      expect(
        await hsts(proxied, { "X-Forwarded-Proto": "https" }),
      ).toBeNull();

      const confirm = await followLoginLink(link, proxied);

      expect(confirm.status).toBe(303);
      expect(sessionCookie(confirm)).toStartWith("carnap_session=");
      expect(sessionCookie(confirm)).not.toContain("Secure");
    });
  });
});

describe("the setting", () => {
  function read(value: string): string | null {
    return configuredPublicOrigin({ CARNAP_PUBLIC_ORIGIN: value });
  }

  test("is a scheme and a host, with or without a trailing slash", () => {
    expect(read("https://logic.example.edu")).toBe(PUBLIC_ORIGIN);
    expect(read(" https://Logic.Example.edu/ ")).toBe(PUBLIC_ORIGIN);
    expect(read("http://localhost:8787")).toBe("http://localhost:8787");
    expect(read("")).toBeNull();
    expect(configuredPublicOrigin({})).toBeNull();
    expect(configuredPublicOrigin(undefined)).toBeNull();
  });

  test("is refused when it is anything else, rather than ignored", () => {
    for (const value of [
      "logic.example.edu",
      "logic.example.edu:8787",
      "ftp://logic.example.edu",
      "https://logic.example.edu/carnap",
      "https://logic.example.edu/?a=b",
      "https://user@logic.example.edu",
    ]) {
      expect(() => read(value)).toThrow(`got "${value}"`);
    }
  });

  test("is required by the standalone server, except in local mode", () => {
    expect(() => requirePublicOrigin({ CARNAP_ENV: "production" })).toThrow(
      "CARNAP_PUBLIC_ORIGIN is not set",
    );
    expect(() =>
      requirePublicOrigin({
        CARNAP_ENV: "production",
        CARNAP_PUBLIC_ORIGIN: "",
      }),
    ).toThrow("CARNAP_PUBLIC_ORIGIN is not set");
    expect(requirePublicOrigin({ CARNAP_ENV: "local" })).toBeNull();
    expect(
      requirePublicOrigin(configured({ CARNAP_ENV: "production" })),
    ).toBe(PUBLIC_ORIGIN);
  });

  test("a malformed one fails a Worker's requests", async () => {
    const response = await appRequest(
      createTestApp(),
      "https://carnap.test/login",
      { headers: { Accept: "application/json" } },
      { CARNAP_PUBLIC_ORIGIN: "logic.example.edu" },
    );

    expect(response.status).toBe(500);
  });
});
