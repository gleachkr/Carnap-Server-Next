import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { TurnstileVerifier } from "./application/auth";
import { payloadTooLarge } from "./application/errors";
import type { LtiPlatformKeyResolver } from "./application/lti";
import type { AppBindings, WorkerApp } from "./http";
import type { Fetcher } from "./infrastructure/fetch";
import { actorMiddleware, csrfMiddleware } from "./middleware/auth";
import { errorHandler, notFoundHandler } from "./middleware/errors";
import {
  localeDetectorMiddleware,
  localeMiddleware,
} from "./middleware/locale";
import { requestIdMiddleware } from "./middleware/request-id";
import { securityHeadersMiddleware } from "./middleware/security-headers";
import { adminRoutes } from "./routes/admin";
import { adminLtiRoutes } from "./routes/admin-lti";
import { assignmentRoutes } from "./routes/assignments";
import { authRoutes } from "./routes/auth";
import { contentRoutes } from "./routes/content";
import { courseRoutes, enrollmentRoutes } from "./routes/courses";
import { gradebookRoutes } from "./routes/gradebook";
import { healthRoutes } from "./routes/health";
import { ltiRoutes } from "./routes/lti";
import { scriptRoutes } from "./routes/scripts";
import { styleRoutes } from "./routes/styles";
import { theoryRoutes } from "./routes/theories";
import { webRoutes } from "./routes/web";

/**
 * The largest request body the application reads, for every route. The
 * largest legitimate one is a truth-tree submission: a certificate of up to 2
 * MiB of base64 beside up to 128 KiB of tree. A lesson source is at most
 * 200,000 characters. Parsing costs a multiple of the body in memory, and an
 * isolate has 128 MB (task #483).
 */
const MAX_REQUEST_BODY_BYTES = 4 * 1024 * 1024;

export interface CreateAppOptions {
  readonly configure?: (app: WorkerApp) => void;
  /**
   * The host's word for where a request came from, which a client cannot
   * choose: the Worker reads Cloudflare's `CF-Connecting-IP`, the Bun server
   * its socket's peer. Absent, every request's is null, and only a trusted
   * proxy can supply one; see `clientIpAddress`.
   */
  readonly connectingAddress?: (request: Request) => string | null;
  /**
   * Test seam: verify LTI launch tokens against an injected key set instead
   * of fetching the platform's JWKS, and make the grade-access check's
   * requests to an LMS through an injected fetcher. Must be threaded here (not
   * through `configure`) because middleware registered after the route mounts
   * would never run for them.
   */
  readonly lti?: {
    readonly fetcher?: Fetcher;
    readonly keyResolver?: LtiPlatformKeyResolver;
  };
  /**
   * Test seam: verify Turnstile tokens against an injected verifier instead
   * of calling Cloudflare's siteverify endpoint. Same reasoning as the LTI
   * key resolver above.
   */
  readonly turnstile?: {
    readonly verifier?: TurnstileVerifier;
  };
}

export function createApp(options: CreateAppOptions = {}): WorkerApp {
  const app = new Hono<AppBindings>();
  const connectingAddress = options.connectingAddress ?? (() => null);
  const ltiFetcher = options.lti?.fetcher;
  const ltiKeyResolver = options.lti?.keyResolver;
  const turnstileVerifier = options.turnstile?.verifier;

  // First of everything, because it is the only middleware that has to apply to
  // responses the rest of the stack never sees. It reads nothing and does no
  // I/O — it writes a handful of constant headers onto whatever came back — so
  // putting it ahead of the asset routes below costs them nothing.
  app.use("*", securityHeadersMiddleware());

  // Before the rest of the middleware, and that position is the point. Hono runs
  // matched handlers in the order they were registered, so a route mounted here
  // answers and returns without any of the below ever running. The stylesheets
  // and scripts are the same bytes for every reader, so resolving a session
  // against the database to serve one is a query asked for nothing.
  // Anything mounted after this line does get the middleware; anything that
  // needs an actor, a locale, or CSRF must go below it.
  app.route("/", styleRoutes);
  app.route("/", scriptRoutes);
  app.route("/", theoryRoutes);

  app.use("*", requestIdMiddleware());
  app.use("*", async (context, next) => {
    context.set("connectingAddress", connectingAddress(context.req.raw));
    await next();
  });

  // Locale resolves in two passes around authentication: the request's own
  // preference first — translator and all, so even a request rejected below
  // renders in a sensible language — then the signed-in user's stored choice
  // once the actor is known. Nothing between the two may assume the second has
  // run, and nothing after may assume it has not.
  app.use("*", localeDetectorMiddleware());
  // Before anything reads a body, and before the session lookup, so an
  // oversized request costs neither a parse nor a query. Each route's own caps
  // apply after its body is parsed, which is too late to protect an isolate:
  // see MAX_REQUEST_BODY_BYTES.
  app.use(
    "*",
    bodyLimit({
      maxSize: MAX_REQUEST_BODY_BYTES,
      onError: () => {
        throw payloadTooLarge();
      },
    }),
  );
  app.use("*", actorMiddleware());
  app.use("*", localeMiddleware());
  app.use("*", csrfMiddleware());

  if (ltiFetcher !== undefined) {
    app.use("/admin/lti/*", async (context, next) => {
      context.set("ltiFetcher", ltiFetcher);
      await next();
    });
  }

  if (ltiKeyResolver !== undefined) {
    app.use("/lti/*", async (context, next) => {
      context.set("ltiKeyResolver", ltiKeyResolver);
      await next();
    });
  }

  if (turnstileVerifier !== undefined) {
    app.use("*", async (context, next) => {
      context.set("turnstileVerifier", turnstileVerifier);
      await next();
    });
  }

  app.onError(errorHandler);
  app.route("/", webRoutes);
  app.route("/health", healthRoutes);
  app.route("/auth", authRoutes);
  app.route("/lti", ltiRoutes);
  app.route("/admin/lti", adminLtiRoutes);
  app.route("/admin", adminRoutes);
  app.route("/content", contentRoutes);
  app.route("/courses", gradebookRoutes);
  app.route("/courses", assignmentRoutes);
  app.route("/courses", courseRoutes);
  app.route("/enrollments", enrollmentRoutes);

  options.configure?.(app);

  app.notFound(notFoundHandler);

  return app;
}
