import { SignJWT } from "jose";

import type {
  LtiScoreAccess,
  LtiScoreMessage,
  LtiScoreSender,
} from "../../application/grade-passback";
import { ScoreDeliveryError } from "../../application/grade-passback";
import type { LtiGradeFailureReason, LtiPlatform } from "../../domain/lti";
import { withUserAgent } from "../../user-agent";
import { type Fetcher, platformFetcher } from "../fetch";
import { type LtiToolKey, protectedHeaderFor } from "./tool-key";

/**
 * What `send` accepts: headers as a plain record rather than `HeadersInit`, so
 * the `User-Agent` can be merged in without narrowing a union first.
 */
interface AgsRequest {
  readonly body: string;
  readonly headers: Record<string, string>;
  readonly method: string;
}

/**
 * How long one request may take. A firewall that drops our packets would
 * otherwise leave it open for minutes: past the point where the outbox takes
 * a delivery to be abandoned, and with an administrator waiting on the check.
 */
const REQUEST_TIMEOUT_MS = 20_000;

export const AGS_SCORE_SCOPE =
  "https://purl.imsglobal.org/spec/lti-ags/scope/score";

const CLIENT_ASSERTION_TYPE =
  "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

/** How long a signed client assertion stays valid. */
const ASSERTION_TTL_SECONDS = 300;

/** Refuse to reuse a cached token this close to its expiry. */
const TOKEN_EXPIRY_MARGIN_MS = 30_000;

export interface AgsClientOptions {
  readonly fetcher?: Fetcher;
  readonly now?: () => Date;
  readonly toolKey: LtiToolKey;
}

interface IssuedToken {
  readonly accessToken: string;
  readonly expiresInSeconds: number;
  /** What the platform granted; null when it did not say, which means all. */
  readonly scopes: readonly string[] | null;
}

interface CachedToken {
  readonly accessToken: string;
  readonly expiresAtMs: number;
}

/**
 * The outbound half of Assignment and Grade Services: trade a signed client
 * assertion for a platform access token (cached per platform for the client's
 * lifetime), then POST scores to a line item's scores endpoint.
 */
export class AgsClient implements LtiScoreAccess, LtiScoreSender {
  private readonly fetcher: Fetcher;
  private readonly tokens = new Map<string, CachedToken>();

  constructor(private readonly options: AgsClientOptions) {
    this.fetcher = options.fetcher ?? platformFetcher;
  }

  async postScore(
    platform: LtiPlatform,
    lineItemUrl: string,
    score: LtiScoreMessage,
  ): Promise<void> {
    let response = await this.sendScore(platform, lineItemUrl, score);

    if (response.status === 401) {
      // The platform may have revoked the cached token early; retry once
      // with a freshly minted one before treating the rejection as real.
      this.tokens.delete(platform.id);
      response = await this.sendScore(platform, lineItemUrl, score);
    }

    if (!response.ok) {
      throw await deliveryError("lms_rejected", response);
    }
  }

  /** Always asks: a cached token says what the platform once allowed. */
  async canPostScores(platform: LtiPlatform): Promise<boolean> {
    const { scopes } = await this.requestToken(platform);

    return scopes === null || scopes.includes(AGS_SCORE_SCOPE);
  }

  private async sendScore(
    platform: LtiPlatform,
    lineItemUrl: string,
    score: LtiScoreMessage,
  ): Promise<Response> {
    const accessToken = await this.accessToken(platform);

    return this.send(scoresUrl(lineItemUrl), {
      body: JSON.stringify(scoreBody(score)),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/vnd.ims.lis.v1.score+json",
      },
      method: "POST",
    });
  }

  private async accessToken(platform: LtiPlatform): Promise<string> {
    const nowMs = (this.options.now?.() ?? new Date()).getTime();
    const cached = this.tokens.get(platform.id);

    if (
      cached !== undefined &&
      cached.expiresAtMs - TOKEN_EXPIRY_MARGIN_MS > nowMs
    ) {
      return cached.accessToken;
    }

    const issued = await this.requestToken(platform);

    this.tokens.set(platform.id, {
      accessToken: issued.accessToken,
      expiresAtMs: nowMs + issued.expiresInSeconds * 1000,
    });

    return issued.accessToken;
  }

  private async requestToken(platform: LtiPlatform): Promise<IssuedToken> {
    const nowMs = (this.options.now?.() ?? new Date()).getTime();
    const nowSeconds = Math.floor(nowMs / 1000);
    const assertion = await new SignJWT({})
      .setProtectedHeader(protectedHeaderFor(this.options.toolKey))
      .setIssuer(platform.clientId)
      .setSubject(platform.clientId)
      .setAudience(platform.tokenAudience ?? platform.tokenEndpoint)
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + ASSERTION_TTL_SECONDS)
      .setJti(crypto.randomUUID())
      .sign(this.options.toolKey.key);
    const response = await this.send(platform.tokenEndpoint, {
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_assertion_type: CLIENT_ASSERTION_TYPE,
        client_assertion: assertion,
        scope: AGS_SCORE_SCOPE,
      }).toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      method: "POST",
    });

    if (!response.ok) {
      throw await deliveryError("lms_token_refused", response);
    }

    let accessToken: unknown;
    let expiresIn: unknown;
    let scope: unknown;

    try {
      const body = (await response.json()) as Record<string, unknown>;

      accessToken = body.access_token;
      expiresIn = body.expires_in;
      scope = body.scope;
    } catch (_error) {
      accessToken = undefined;
    }

    if (typeof accessToken !== "string" || accessToken.length === 0) {
      // A 200 with an unreadable body is more likely a proxy hiccup than a
      // permanent misconfiguration, so leave the retry path open.
      throw new ScoreDeliveryError("lms_token_unreadable", true);
    }

    return {
      accessToken,
      expiresInSeconds: typeof expiresIn === "number" ? expiresIn : 3600,
      scopes: typeof scope === "string" ? scope.split(" ") : null,
    };
  }

  /**
   * The one place every outbound AGS request passes through, which is why the
   * `User-Agent` is attached here rather than at each call site: Canvas rejects
   * an agentless request at its edge with a 403, and a future request that
   * forgot the header would fail in a way that looks nothing like its cause.
   */
  private async send(url: string, init: AgsRequest): Promise<Response> {
    try {
      return await this.fetcher(url, {
        ...init,
        headers: withUserAgent(init.headers),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "fetch failed";

      throw new ScoreDeliveryError("lms_unreachable", true, detail);
    }
  }
}

/**
 * The scores endpoint lives at `{lineitem}/scores`, but platforms (Moodle
 * included) key the line item through its query string, so the suffix must
 * extend the path with the query preserved — not be appended to the string.
 */
function scoresUrl(lineItemUrl: string): string {
  const url = new URL(lineItemUrl);

  url.pathname = `${url.pathname}/scores`;

  return url.href;
}

/**
 * The score body AGS expects. A null score is the spec's own DeleteResult
 * (AGS v2.0 §3.4, Basic Outcomes mapping): "POST score with no score,
 * gradingProgress: NotReady, activityProgress: Initialized" — Initialized
 * being "the activity has been reset for that student". `scoreMaximum` goes
 * only with a score: it "MUST be present when scoreGiven is present".
 */
function scoreBody(score: LtiScoreMessage): Record<string, unknown> {
  if (score.scoreGiven === null) {
    return {
      userId: score.subject,
      activityProgress: "Initialized",
      gradingProgress: "NotReady",
      timestamp: score.timestamp,
    };
  }

  return {
    userId: score.subject,
    scoreGiven: score.scoreGiven,
    scoreMaximum: score.scoreMaximum,
    activityProgress: "Completed",
    gradingProgress: "FullyGraded",
    timestamp: score.timestamp,
  };
}

/**
 * Turn a rejected response into a delivery error. The reason is ours and
 * translatable; the detail is the platform's status line and body, kept as-is
 * so staff can see what the LMS actually said.
 */
async function deliveryError(
  reason: LtiGradeFailureReason,
  response: Response,
): Promise<ScoreDeliveryError> {
  const retryable =
    response.status >= 500 ||
    response.status === 429 ||
    response.status === 408;
  let body = "";

  try {
    body = (await response.text()).slice(0, 200);
  } catch (_error) {
    body = "";
  }

  return new ScoreDeliveryError(
    reason,
    retryable,
    `HTTP ${response.status}${body.length > 0 ? `: ${body}` : ""}`,
  );
}
