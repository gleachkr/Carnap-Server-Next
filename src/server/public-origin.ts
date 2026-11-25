import type { Env } from "../worker/env";
import { configuredPublicOrigin } from "../worker/public-origin";

/**
 * The public origin this server was configured with. Required outside `local`:
 * nothing here checks the `Host` a request names, as Cloudflare does for a
 * Worker, so an instance that took its address from the request could be made
 * to email someone a sign-in link to a host of the requester's choosing.
 */
export function requirePublicOrigin(env: Env): string | null {
  const origin = configuredPublicOrigin(env);

  if (origin === null && env.CARNAP_ENV !== "local") {
    throw new Error(
      "CARNAP_PUBLIC_ORIGIN is not set. Set it to the address people open " +
        "Carnap at, such as https://carnap.example.edu. Only " +
        "CARNAP_ENV=local runs without it.",
    );
  }

  return origin;
}
