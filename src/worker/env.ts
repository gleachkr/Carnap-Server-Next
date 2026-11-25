export interface Env {
  /**
   * The deployment's name — `local`, `preview`, `demo`, `production`, or
   * whatever an operator calls theirs. Only `local` is ever tested for: it lets
   * a login or LTI-link token come back in the response when no email sender
   * is configured, so a developer can sign in without one. Nothing else keys
   * on it; cookie security follows the public origin's scheme (`cookies.ts`).
   */
  readonly CARNAP_ENV?: string;
  /**
   * The commit this build was made from, which the About page names and links
   * to, so whoever runs several instances can see which are behind. Set at
   * deploy or image build (`docs/self-hosting.md`); nothing reads git at run
   * time, since neither host has a checkout. Unset, the page names none.
   */
  readonly CARNAP_COMMIT?: string;
  readonly ADMIN_BOOTSTRAP_TOKEN?: string;
  readonly AUTH_LOGIN_EMAIL_FROM?: string;
  /**
   * The scheme and host people open this instance at, such as
   * `https://carnap.example.edu`. Read through `publicOrigin` in `http.ts`.
   * The standalone server requires it outside `local`; a Worker may leave it
   * unset, because Cloudflare hands over the real URL.
   */
  readonly CARNAP_PUBLIC_ORIGIN?: string;
  /**
   * `1` when a reverse proxy in front of a self-hosted instance writes the
   * client's address to the end of `X-Forwarded-For`. Read only through
   * `clientIpAddress` in `http.ts`. Unset on Cloudflare, whose edge says.
   */
  readonly CARNAP_TRUST_PROXY?: string;
  /**
   * Cloudflare's D1 binding, and optional because a self-hosted instance has
   * no such thing: it opens its own database and hands the stores straight to
   * each request (see `src/server/main.ts`), so nothing here is bound. Every
   * reader already guarded for this being absent; the type now says so too.
   */
  readonly DB?: D1Database;
  /**
   * The tool's private signing key as a JSON JWK (with `kid` and `alg`),
   * set via `wrangler secret put` in deployed environments. It signs Deep
   * Linking responses and AGS client assertions; only its public half is
   * served (at /lti/jwks). Read through `loadLtiToolKey`.
   */
  readonly LTI_TOOL_PRIVATE_KEY?: string;
  readonly RESEND_API_KEY?: string;
  /**
   * Cloudflare Turnstile, the human-verification gate on asking for a login
   * email. The two keys travel together: the secret is what enforces (the
   * server refuses ungated requests whenever it is set), the site key is what
   * renders the widget that lets people pass. Set via `wrangler secret put` /
   * the process environment; both unset means the gate is off and the tight
   * per-IP throttle carries the login form alone.
   */
  readonly TURNSTILE_SECRET_KEY?: string;
  readonly TURNSTILE_SITE_KEY?: string;
}
