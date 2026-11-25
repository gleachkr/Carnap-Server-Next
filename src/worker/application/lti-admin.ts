import { createAppId } from "../domain/ids";
import type {
  LtiDeployment,
  LtiGradeFailureReason,
  LtiPlatform,
} from "../domain/lti";
import { deferred } from "../i18n/deferred";
import type { TranslatableMessage } from "../i18n/translator";
import { appendAdminAudit, auditMoment } from "./admin-audit";
import type { AuthenticatedActor } from "./auth";
import { requirePlatformCapability } from "./authorization";
import { AppHttpError, badRequest } from "./errors";
import { type LtiScoreAccess, ScoreDeliveryError } from "./grade-passback";
import type { AppStores } from "./stores";

export interface LtiAdminServiceOptions {
  readonly now?: () => Date;
  readonly requestId: string;
  readonly stores: AppStores;
}

/** What an administrator may change about a platform once it is registered. */
export interface LtiPlatformSettings {
  readonly authorizationEndpoint: string;
  readonly jwksUri: string;
  readonly name: string;
  /** Blank or absent: the access token URL is the audience. */
  readonly tokenAudience?: string | null;
  readonly tokenEndpoint: string;
}

export interface RegisterLtiPlatformCommand extends LtiPlatformSettings {
  readonly clientId: string;
  readonly issuer: string;
}

/**
 * Whether a platform would take grades from us. `scope_withheld` is a token
 * that does not cover posting scores.
 */
export type LtiGradeAccessResult =
  | { readonly status: "granted" }
  | { readonly status: "scope_withheld" }
  | { readonly status: "tool_key_missing" }
  | {
      readonly detail: string | null;
      readonly reason: LtiGradeFailureReason;
      readonly status: "failed";
    };

export interface LtiGradeAccessCheck {
  readonly platform: LtiPlatform;
  readonly result: LtiGradeAccessResult;
}

export interface AddLtiDeploymentCommand {
  readonly deploymentId: string;
  readonly name?: string | null;
}

export interface LtiPlatformOverview {
  readonly deployments: readonly LtiDeployment[];
  readonly platform: LtiPlatform;
}

/**
 * `label` is itself a message, not a word: it is nested as a parameter so the
 * field name is translated along with the sentence quoting it, instead of
 * arriving in the catalog as a loose English noun phrase.
 */
function requiredText(
  value: string,
  code: string,
  label: TranslatableMessage,
): string {
  const trimmed = value.trim();

  if (trimmed.length === 0) {
    throw badRequest(
      code,
      deferred.i18n.t("{label} is required.", { label }),
    );
  }

  return trimmed;
}

/**
 * Endpoints must parse as http(s) URLs. Plain http is deliberately allowed:
 * the canonical local test surface is an LMS on localhost.
 */
function requiredUrl(
  value: string,
  code: string,
  label: TranslatableMessage,
): string {
  const trimmed = requiredText(value, code, label);

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch (_error) {
    throw badRequest(
      code,
      deferred.i18n.t("{label} must be a valid URL.", { label }),
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw badRequest(
      code,
      deferred.i18n.t("{label} must be an http(s) URL.", { label }),
    );
  }

  return trimmed;
}

/**
 * The audience is not held to the URL rules: most are URLs, but it is a string
 * the platform compares against its own, not an address we call.
 */
function platformSettings(
  command: LtiPlatformSettings,
): Required<LtiPlatformSettings> {
  return {
    name: requiredText(
      command.name,
      "invalid_platform_name",
      deferred.i18n.t("Name"),
    ),
    authorizationEndpoint: requiredUrl(
      command.authorizationEndpoint,
      "invalid_platform_authorization_endpoint",
      deferred.i18n.t("Authentication request URL"),
    ),
    tokenEndpoint: requiredUrl(
      command.tokenEndpoint,
      "invalid_platform_token_endpoint",
      deferred.i18n.t("Access token URL"),
    ),
    tokenAudience: command.tokenAudience?.trim() || null,
    jwksUri: requiredUrl(
      command.jwksUri,
      "invalid_platform_jwks_uri",
      deferred.i18n.t("Public keyset URL"),
    ),
  };
}

function platformNotFound(): AppHttpError {
  return new AppHttpError(
    404,
    "lti_platform_not_found",
    deferred.i18n.t("The LTI platform was not found."),
  );
}

/** Each setting an edit changes, as the audit log records it. */
function changedSettings(
  before: LtiPlatform,
  after: Required<LtiPlatformSettings>,
): Record<string, { from: string | null; to: string | null }> {
  const keys = Object.keys(after) as (keyof LtiPlatformSettings)[];

  return Object.fromEntries(
    keys
      .filter((key) => before[key] !== after[key])
      .map((key) => [key, { from: before[key], to: after[key] }]),
  );
}

/**
 * Registration records for LTI platforms and deployments. Follows the
 * platform-administration conventions: site_admin-gated mutations, every one
 * of them audited; support operators may read.
 */
export class LtiAdminService {
  constructor(private readonly options: LtiAdminServiceOptions) {}

  async listPlatforms(
    actor: AuthenticatedActor,
  ): Promise<LtiPlatformOverview[]> {
    requirePlatformCapability(actor, ["site_admin", "support_operator"]);

    const platforms = await this.options.stores.lti.listPlatforms();

    return Promise.all(
      platforms.map(async (platform) => ({
        deployments: await this.options.stores.lti.listDeploymentsForPlatform(
          platform.id,
        ),
        platform,
      })),
    );
  }

  async registerPlatform(
    actor: AuthenticatedActor,
    command: RegisterLtiPlatformCommand,
  ): Promise<LtiPlatform> {
    requirePlatformCapability(actor, ["site_admin"]);

    const settings = platformSettings(command);
    const issuer = requiredText(
      command.issuer,
      "invalid_platform_issuer",
      deferred.i18n.t("Issuer"),
    );
    const clientId = requiredText(
      command.clientId,
      "invalid_platform_client_id",
      deferred.i18n.t("Client ID"),
    );
    const existing =
      await this.options.stores.lti.getPlatformByIssuerClientId(
        issuer,
        clientId,
      );

    if (existing !== null) {
      throw badRequest(
        "lti_platform_duplicate",
        deferred.i18n.t(
          "A platform with this issuer and client ID is already registered.",
        ),
      );
    }

    const now = auditMoment(this.options.now);
    const platform = await this.options.stores.lti.createPlatform({
      ...settings,
      id: createAppId(now.date.getTime()),
      issuer,
      clientId,
      createdAt: now.timestamp,
    });

    await appendAdminAudit(this.options, {
      action: "admin.lti_platform_registered",
      actorUserId: actor.user.id,
      metadata: {
        clientId,
        issuer,
        name: platform.name,
        platformId: platform.id,
      },
      timestamp: now.timestamp,
    });

    return platform;
  }

  /**
   * Change a registered platform's name and endpoints. Its issuer and client
   * ID stay: they say which LMS this is, and the accounts launched from it are
   * stored under its row, so another LMS's users would arrive as those people.
   */
  async updatePlatform(
    actor: AuthenticatedActor,
    platformId: string,
    command: LtiPlatformSettings,
  ): Promise<LtiPlatform> {
    requirePlatformCapability(actor, ["site_admin"]);

    const settings = platformSettings(command);
    const before = await this.requirePlatform(platformId);
    const changes = changedSettings(before, settings);

    if (Object.keys(changes).length === 0) {
      return before;
    }

    const now = auditMoment(this.options.now);
    const platform = await this.options.stores.lti.updatePlatform({
      ...settings,
      id: before.id,
      updatedAt: now.timestamp,
    });

    if (platform === null) {
      throw platformNotFound();
    }

    await appendAdminAudit(this.options, {
      action: "admin.lti_platform_updated",
      actorUserId: actor.user.id,
      metadata: {
        changes,
        clientId: platform.clientId,
        issuer: platform.issuer,
        platformId: platform.id,
      },
      timestamp: now.timestamp,
    });

    return platform;
  }

  /**
   * Ask the platform for the access token a grade would be sent with, so that
   * a wrong URL, audience or key shows now rather than with the first score.
   * `access` is null when Carnap has no key to sign with.
   */
  async checkGradeAccess(
    actor: AuthenticatedActor,
    platformId: string,
    access: LtiScoreAccess | null,
  ): Promise<LtiGradeAccessCheck> {
    requirePlatformCapability(actor, ["site_admin"]);

    const platform = await this.requirePlatform(platformId);

    if (access === null) {
      return { platform, result: { status: "tool_key_missing" } };
    }

    try {
      const status = (await access.canPostScores(platform))
        ? "granted"
        : "scope_withheld";

      return { platform, result: { status } };
    } catch (error) {
      if (!(error instanceof ScoreDeliveryError)) {
        throw error;
      }

      const { detail, reason } = error;

      return { platform, result: { detail, reason, status: "failed" } };
    }
  }

  async setPlatformDisabled(
    actor: AuthenticatedActor,
    platformId: string,
    disabled: boolean,
  ): Promise<LtiPlatform> {
    requirePlatformCapability(actor, ["site_admin"]);

    const now = auditMoment(this.options.now);
    const platform = await this.options.stores.lti.setPlatformDisabled(
      platformId,
      disabled ? now.timestamp : null,
      now.timestamp,
    );

    if (platform === null) {
      throw platformNotFound();
    }

    await appendAdminAudit(this.options, {
      action: disabled
        ? "admin.lti_platform_disabled"
        : "admin.lti_platform_enabled",
      actorUserId: actor.user.id,
      metadata: {
        clientId: platform.clientId,
        issuer: platform.issuer,
        platformId: platform.id,
      },
      timestamp: now.timestamp,
    });

    return platform;
  }

  async addDeployment(
    actor: AuthenticatedActor,
    platformId: string,
    command: AddLtiDeploymentCommand,
  ): Promise<LtiDeployment> {
    requirePlatformCapability(actor, ["site_admin"]);

    const deploymentId = requiredText(
      command.deploymentId,
      "invalid_deployment_id",
      deferred.i18n.t("Deployment ID"),
    );
    const platform = await this.requirePlatform(platformId);

    const existing = await this.options.stores.lti.getDeployment(
      platform.id,
      deploymentId,
    );

    if (existing !== null) {
      throw badRequest(
        "lti_deployment_duplicate",
        deferred.i18n.t(
          "This deployment is already registered for the platform.",
        ),
      );
    }

    const now = auditMoment(this.options.now);
    const deployment = await this.options.stores.lti.createDeployment({
      id: createAppId(now.date.getTime()),
      platformId: platform.id,
      deploymentId,
      name: command.name?.trim() ?? "",
      createdAt: now.timestamp,
    });

    await appendAdminAudit(this.options, {
      action: "admin.lti_deployment_added",
      actorUserId: actor.user.id,
      metadata: {
        deploymentId,
        issuer: platform.issuer,
        platformId: platform.id,
      },
      timestamp: now.timestamp,
    });

    return deployment;
  }

  async removeDeployment(
    actor: AuthenticatedActor,
    platformId: string,
    deploymentRowId: string,
  ): Promise<void> {
    requirePlatformCapability(actor, ["site_admin"]);

    const platform = await this.requirePlatform(platformId);

    const removed = await this.options.stores.lti.deleteDeployment(
      platform.id,
      deploymentRowId,
    );

    if (!removed) {
      throw new AppHttpError(
        404,
        "lti_deployment_not_found",
        deferred.i18n.t("The LTI deployment was not found."),
      );
    }

    const now = auditMoment(this.options.now);

    await appendAdminAudit(this.options, {
      action: "admin.lti_deployment_removed",
      actorUserId: actor.user.id,
      metadata: {
        deploymentRowId,
        issuer: platform.issuer,
        platformId: platform.id,
      },
      timestamp: now.timestamp,
    });
  }

  private async requirePlatform(platformId: string): Promise<LtiPlatform> {
    const platform =
      await this.options.stores.lti.getPlatformById(platformId);

    if (platform === null) {
      throw platformNotFound();
    }

    return platform;
  }
}
