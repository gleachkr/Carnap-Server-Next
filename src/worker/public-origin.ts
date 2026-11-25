import type { Env } from "./env";

/**
 * `CARNAP_PUBLIC_ORIGIN`: where people open this instance, as the operator
 * states it, or null when it is unset (or empty).
 *
 * Throws on a value that is not a bare http(s) origin. The standalone server
 * reads it at startup and so refuses to start; a Worker has no startup, and
 * every request fails until it is fixed. Falling back to the request instead
 * would quietly undo the protection the operator asked for.
 */
export function configuredPublicOrigin(env: Env | undefined): string | null {
  const value = env?.CARNAP_PUBLIC_ORIGIN?.trim() ?? "";

  if (value.length === 0) {
    return null;
  }

  const url = URL.parse(value);

  if (
    url === null ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    // No path, query, fragment or credentials.
    url.href !== `${url.origin}/`
  ) {
    throw new Error(
      "CARNAP_PUBLIC_ORIGIN must be a scheme and a host, such as " +
        `https://carnap.example.edu, got "${value}".`,
    );
  }

  return url.origin;
}
