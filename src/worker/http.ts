import type { Context, Hono } from "hono";

import type {
  AuthenticatedActor,
  TurnstileVerifier,
} from "./application/auth";
import { forbidden, unauthorized } from "./application/errors";
import type { LtiPlatformKeyResolver } from "./application/lti";
import type { AppStores } from "./application/stores";
import type { Env } from "./env";
import type { SupportedLocale } from "./i18n/locales";
import type { Translator } from "./i18n/translator";
import type { Fetcher } from "./infrastructure/fetch";
import { logEvent } from "./log";
import { configuredPublicOrigin } from "./public-origin";

export const REQUEST_ID_HEADER = "X-Request-Id";

export interface AppVariables {
  readonly actor: AuthenticatedActor | null;
  readonly authFailure: "disabled_user" | null;
  /**
   * The host's word for where this request came from: the socket's peer under
   * the Bun server, the edge's `CF-Connecting-IP` on Cloudflare. Set from
   * `CreateAppOptions.connectingAddress`, and read only through
   * `clientIpAddress`, which prefers a trusted proxy's word to it.
   */
  readonly connectingAddress: string | null;
  /**
   * An origin this response's forms may post to, beyond our own. Unset on all
   * but the handful of responses that carry a cross-origin form; see
   * `allowFormActionTo` in `middleware/security-headers.ts`, which is the only
   * thing that should write it.
   */
  readonly formActionOrigin?: string;
  /**
   * An origin that may frame this response, beyond our own — set only on the
   * responses an LTI launch renders before its session cookie has come back to
   * us. Every later page in that session takes the answer from the session
   * itself. See `allowFrameAncestor` in `middleware/security-headers.ts`, which
   * is the only thing that should write it.
   */
  readonly frameAncestorOrigin?: string;
  /**
   * The viewer's translator for this request. Views reach it through
   * `useI18n()`; anything outside a render (a service, a module shared with a
   * browser bundle) takes it as a `Translator` parameter named `i18n`.
   *
   * Non-optional, and `localeDetectorMiddleware` is what makes that true: it
   * sets a translator from the request's own evidence before authentication
   * runs, so a request rejected on the way in still has one to word its error
   * page with. Only `requestIdMiddleware` precedes it, and that does nothing
   * that can throw.
   */
  readonly i18n: Translator;
  /**
   * The resolved locale tag, always one we actually serve — the same locale
   * {@link i18n} translates for, kept beside it because `<html lang>` and the
   * client scripts' `Intl` need the tag rather than the words.
   *
   * Written twice per request, by the same code both times (`applyLocale`):
   * once from the cookie and `Accept-Language`, then again once the actor is
   * known, which is the first moment a stored preference can outrank them.
   */
  readonly language: SupportedLocale;
  /** Set by tests to stand in for the LMS a grade-access check asks. */
  readonly ltiFetcher?: Fetcher;
  /** Set by tests to verify launch tokens against a local key set. */
  readonly ltiKeyResolver?: LtiPlatformKeyResolver;
  readonly requestId: string;
  readonly stores?: AppStores;
  /**
   * Set by tests to stand in for the Turnstile siteverify call; production
   * requests build theirs from the environment. Read only through
   * `turnstileForContext` in `infrastructure/turnstile.ts`.
   */
  readonly turnstileVerifier?: TurnstileVerifier;
  /**
   * Set when this response renders the Turnstile widget, whose script and
   * challenge iframe come from Cloudflare — the one foreign origin any page is
   * allowed to run. See `allowTurnstileWidget` in
   * `middleware/security-headers.ts`, which is the only thing that should
   * write it.
   */
  readonly turnstileWidget?: boolean;
}

export interface AppBindings {
  readonly Bindings: Env;
  readonly Variables: AppVariables;
}

export type WorkerApp = Hono<AppBindings>;

/**
 * The actor the auth middleware resolved, or the error a signed-out request
 * gets: 403 for a disabled account that presented a live session, 401 for no
 * session at all. Here rather than in `application/`, because it reads the
 * request — the services take the actor as a parameter and never see one.
 */
export function requireAuthenticated(
  context: Context<AppBindings>,
): AuthenticatedActor {
  if (context.get("authFailure") === "disabled_user") {
    throw forbidden("disabled_user");
  }

  const actor = context.get("actor");

  if (actor === null) {
    throw unauthorized();
  }

  return actor;
}

/**
 * Who a request came from, for the login throttle's per-address bucket, the
 * Turnstile check and the log — null when nothing credible says.
 *
 * Behind a trusted proxy (`CARNAP_TRUST_PROXY`), the last `X-Forwarded-For`
 * entry: proxies chain by appending the peer they saw, so the last entry is
 * the one our own proxy wrote, and everything before it is whatever the
 * client claimed. Otherwise the host's word for it (`connectingAddress`),
 * which a client cannot choose: on Cloudflare the edge overwrites
 * `CF-Connecting-IP`, and under Bun it is the socket's peer. Neither header is
 * read otherwise, because off Cloudflare and without a proxy either one is
 * what any client can type — a fresh value per request would be a fresh
 * throttle bucket. A trusted proxy that sent no address leaves none, and the
 * log says so (`reportMissingAddress`).
 */
export function clientIpAddress(
  context: Context<AppBindings>,
): string | null {
  if (trustsProxy(context.env)) {
    const address = context.req
      .header("X-Forwarded-For")
      ?.split(",")
      .at(-1)
      ?.trim();

    if (address === undefined || address.length === 0) {
      reportMissingAddress(context);

      return null;
    }

    return address;
  }

  return context.get("connectingAddress");
}

/**
 * Whether `CARNAP_TRUST_PROXY` is on: the operator has put a reverse proxy in
 * front of this instance and vouches that the last `X-Forwarded-For` entry is
 * the one it wrote. `1` or `true`; anything else, including unset, is off.
 *
 * Tolerates a missing environment altogether — `app.request(path)` in a test
 * binds none — which must read as "off", not as a 500.
 */
function trustsProxy(env: Env | undefined): boolean {
  const value = env?.CARNAP_TRUST_PROXY?.trim().toLowerCase();

  return value === "1" || value === "true";
}

/**
 * The origin people open this instance at: `CARNAP_PUBLIC_ORIGIN` where it is
 * set, else the request's own. Build every absolute URL we give out from here,
 * never from `context.req.url` — an emailed link, the `redirect_uri` an LMS is
 * told to send its launch back to.
 *
 * No forwarding header is read, and the request's own origin, which is its
 * `Host`, is only a fallback. A client can write either as it likes, and asking
 * for a sign-in email needs no account: an instance that believed them would
 * mail anyone a genuine token in a link to a host of the requester's choosing.
 * The fallback is for a Worker, which Cloudflare reaches only by a hostname
 * routed to it, and for local development. The standalone server otherwise
 * refuses to start without the setting (`requirePublicOrigin`).
 */
export function publicOrigin(context: Context<AppBindings>): string {
  return (
    configuredPublicOrigin(context.env) ?? new URL(context.req.url).origin
  );
}

/**
 * Whether people open this instance over https, which behind a proxy that
 * terminates TLS is not how the request reached us.
 */
export function publicOriginIsHttps(context: Context<AppBindings>): boolean {
  return publicOrigin(context).startsWith("https:");
}

/**
 * At most one report in this window, per process (on Workers, per isolate). A
 * misconfigured proxy is wrong on every request, so a report per request would
 * bury the log; one per process would be spent by whatever request came first
 * and then say nothing about the ones that matter.
 */
const MISSING_ADDRESS_REPORT_INTERVAL_MS = 60 * 60 * 1000;

/** Headers a proxy may send instead, which we do not read. */
const UNREAD_FORWARDING_HEADERS = ["Forwarded", "X-Real-IP"] as const;

let missingAddress: {
  readonly reportedAt: number;
  unreported: number;
} | null = null;

/**
 * Log that `CARNAP_TRUST_PROXY` is on but this request lacked the
 * `X-Forwarded-For` it was needed for — at most once per interval, with the
 * number of times since the last report it was needed and missing. Called only
 * where the address is used for something, never on arrival, so a health check
 * that reaches the port without the header neither raises nor spends it.
 */
function reportMissingAddress(context: Context<AppBindings>): void {
  const now = Date.now();

  if (
    missingAddress !== null &&
    now - missingAddress.reportedAt < MISSING_ADDRESS_REPORT_INTERVAL_MS
  ) {
    missingAddress.unreported += 1;
    return;
  }

  const unread = UNREAD_FORWARDING_HEADERS.filter(
    (name) => context.req.header(name) !== undefined,
  );

  logEvent("warn", "proxy_header_missing", {
    header: "X-Forwarded-For",
    occurrences: (missingAddress?.unreported ?? 0) + 1,
    path: new URL(context.req.url).pathname,
    unreadHeaders: unread.length === 0 ? undefined : unread,
    requestId: context.get("requestId"),
  });

  missingAddress = { reportedAt: now, unreported: 0 };
}

/** Forget the report made so far, for a test that needs a fresh window. */
export function resetMissingAddressReport(): void {
  missingAddress = null;
}
