import type {
  AdminAuditEvent,
  AdminGlobalStats,
  AdminUserProfile,
  PlatformCapability,
  PlatformCapabilityGrant,
} from "../domain/admin";
import type { CourseMembership } from "../domain/courses";
import type { AppId } from "../domain/ids";
import { createAppId } from "../domain/ids";
import {
  type AboutPage,
  isNativeRegistration,
  type SiteSettings,
} from "../domain/site-settings";
import type { ExternalIdentity, User } from "../domain/users";
import { deferred } from "../i18n/deferred";
import type { EventLog } from "../log";
import { ABOUT_PAGE_MAX_LENGTH } from "./about";
import { appendAdminAudit, auditMoment } from "./admin-audit";
import { requireAdminPermission } from "./admin-permissions";
import { type AuthenticatedActor, assertEmail, normalizeEmail } from "./auth";
import { compileProse, type ProseCompileResult } from "./content/prose";
import { assertCourseRole, assertMembershipStatus } from "./courses";
import {
  emailChangeRefusal,
  emailUnavailable,
  loadEmailAuthority,
} from "./email-authority";
import {
  announceEmailChange,
  type EmailChangeNotifier,
  logEmailChanged,
} from "./email-change";
import {
  AppHttpError,
  badRequest,
  courseNotFound,
  forbidden,
} from "./errors";
import type { AppStores } from "./stores";
import { secretsMatch } from "./tokens";

export interface AdminServiceOptions {
  /** Tells an address an administrator moved an account away from. */
  readonly emailNotifier?: EmailChangeNotifier | null;
  /** Where the `email_changed` lines go; see `AuthServiceOptions.log`. */
  readonly log?: EventLog;
  readonly now?: () => Date;
  readonly requestId: string;
  readonly stores: AppStores;
}

export interface BootstrapAdminCommand {
  readonly bootstrapToken?: string | null;
}

export interface PlatformCapabilityCommand {
  readonly capability: PlatformCapability;
}

export interface UserSearchCommand {
  readonly limit?: number | null;
  readonly query?: string | null;
}

export interface AddUserCommand {
  readonly email: string;
}

export interface ChangeUserEmailCommand {
  readonly email: string;
}

export interface SupportMembershipCommand {
  readonly courseId: AppId;
  readonly role: CourseMembership["role"];
  readonly status: CourseMembership["status"];
  readonly userId: AppId;
}

const CAPABILITIES: readonly PlatformCapability[] = [
  "content_author",
  "course_creator",
  "site_admin",
  "support_operator",
];

function assertCapability(
  value: string,
): asserts value is PlatformCapability {
  if (!CAPABILITIES.includes(value as PlatformCapability)) {
    throw badRequest(
      "invalid_platform_capability",
      deferred.i18n.t("Platform capability is not supported."),
    );
  }
}

/**
 * Whether this instance can bootstrap a site administrator at all: only with
 * a non-empty `ADMIN_BOOTSTRAP_TOKEN`. The bootstrap page asks the same
 * question, so it says so rather than offering a form that must fail.
 */
export function bootstrapConfigured(
  token: string | undefined,
): token is string {
  return token !== undefined && token !== "";
}

function bootstrapNotConfigured(): AppHttpError {
  return new AppHttpError(
    403,
    "bootstrap_not_configured",
    deferred.i18n.t(
      "Administrator bootstrap is not configured on this server. Set ADMIN_BOOTSTRAP_TOKEN and restart it.",
    ),
  );
}

function userNotFound(): AppHttpError {
  return new AppHttpError(
    404,
    "user_not_found",
    deferred.i18n.t("The user was not found."),
  );
}

export class AdminService {
  constructor(private readonly options: AdminServiceOptions) {}

  async bootstrapSiteAdmin(
    actor: AuthenticatedActor,
    command: BootstrapAdminCommand = {},
    expectedToken?: string,
  ): Promise<PlatformCapabilityGrant> {
    // No configured token means no bootstrap at all: an instance that could
    // be claimed by whoever signs in first is claimed by its first visitor.
    if (!bootstrapConfigured(expectedToken)) {
      throw bootstrapNotConfigured();
    }

    const hasAdmin =
      await this.options.stores.platformCapabilities.hasAnyActiveSiteAdmin();

    if (hasAdmin) {
      throw forbidden("site_admin_already_bootstrapped");
    }

    if (!(await secretsMatch(command.bootstrapToken ?? "", expectedToken))) {
      throw forbidden("invalid_bootstrap_token");
    }

    return this.grantCapabilityWithoutPermissionCheck(
      actor,
      actor.user.id,
      "site_admin",
      "admin.bootstrap_site_admin",
    );
  }

  async getDashboard(actor: AuthenticatedActor): Promise<{
    readonly auditEvents: readonly AdminAuditEvent[];
    readonly settings: SiteSettings;
    readonly stats: AdminGlobalStats;
  }> {
    requireAdminPermission(actor, "view");

    const [stats, auditEvents, settings] = await Promise.all([
      this.options.stores.adminStats.getGlobalStats(),
      this.options.stores.adminAudit.listRecent(20),
      this.options.stores.siteSettings.read(),
    ]);

    return { auditEvents, settings, stats };
  }

  /**
   * Change who may create an account by email sign-in. Site administrators
   * only: support operators help people, they do not set the instance's
   * policy. Setting the current value again is a no-op, not an audit row.
   */
  async setNativeRegistration(
    actor: AuthenticatedActor,
    value: string,
  ): Promise<SiteSettings> {
    requireAdminPermission(actor, "changeSettings");

    if (!isNativeRegistration(value)) {
      throw badRequest(
        "invalid_native_registration",
        deferred.i18n.t("Registration setting is not supported."),
      );
    }

    const settings = await this.options.stores.siteSettings.read();

    if (settings.nativeRegistration === value) {
      return settings;
    }

    const now = auditMoment(this.options.now);

    await this.options.stores.siteSettings.setNativeRegistration({
      updatedAt: now.timestamp,
      updatedById: actor.user.id,
      value,
    });
    await appendAdminAudit(this.options, {
      action: "admin.change_native_registration",
      actorUserId: actor.user.id,
      metadata: { from: settings.nativeRegistration, to: value },
      timestamp: now.timestamp,
    });

    return { ...settings, nativeRegistration: value };
  }

  /** The About page as it stands, for its editor. Site administrators only. */
  async getAboutPage(actor: AuthenticatedActor): Promise<AboutPage | null> {
    requireAdminPermission(actor, "changeSettings");

    return (await this.options.stores.siteSettings.read()).about;
  }

  /**
   * Replace the instance's own About text, or clear it with a blank source.
   * Source that does not compile is answered with its diagnostics rather than
   * thrown, so the editor can show them beside the text it keeps. Saving the
   * text already there is a no-op, not an audit row.
   */
  async setAboutPage(
    actor: AuthenticatedActor,
    source: string,
  ): Promise<ProseCompileResult> {
    requireAdminPermission(actor, "changeSettings");

    if (source.length > ABOUT_PAGE_MAX_LENGTH) {
      throw badRequest(
        "about_page_too_long",
        deferred.i18n.t("The About page can be at most {max} characters.", {
          max: ABOUT_PAGE_MAX_LENGTH,
        }),
      );
    }

    const compiled = await compileProse(source);

    if (!compiled.ok) {
      return compiled;
    }

    const current = (await this.options.stores.siteSettings.read()).about;

    if ((current?.source ?? null) === (compiled.prose?.source ?? null)) {
      return compiled;
    }

    const now = auditMoment(this.options.now);

    await this.options.stores.siteSettings.setAboutPage({
      updatedAt: now.timestamp,
      updatedById: actor.user.id,
      value: compiled.prose,
    });
    await appendAdminAudit(this.options, {
      action: "admin.change_about_page",
      actorUserId: actor.user.id,
      metadata: { cleared: compiled.prose === null },
      timestamp: now.timestamp,
    });

    return compiled;
  }

  async listAuditEvents(
    actor: AuthenticatedActor,
    limit = 50,
  ): Promise<AdminAuditEvent[]> {
    requireAdminPermission(actor, "view");

    return this.options.stores.adminAudit.listRecent(limit);
  }

  async searchUsers(
    actor: AuthenticatedActor,
    command: UserSearchCommand = {},
  ): Promise<User[]> {
    requireAdminPermission(actor, "view");

    return this.options.stores.users.search({
      limit: command.limit ?? 20,
      query: command.query ?? "",
    });
  }

  async listAllCourses(actor: AuthenticatedActor) {
    requireAdminPermission(actor, "view");

    return this.options.stores.courses.listAll();
  }

  async getUserProfile(
    actor: AuthenticatedActor,
    userId: AppId,
  ): Promise<AdminUserProfile> {
    requireAdminPermission(actor, "view");

    const user = await this.options.stores.users.getById(userId);

    if (user === null) {
      throw userNotFound();
    }

    const [capabilities, courses, identities] = await Promise.all([
      this.options.stores.platformCapabilities.listActiveForUser(user.id),
      this.options.stores.courses.listForUser(user.id),
      this.options.stores.users.listExternalIdentitiesForUser(user.id),
    ]);

    return {
      capabilities,
      courses,
      email: await loadEmailAuthority(this.options.stores, user, identities),
      identities,
      user,
    };
  }

  async grantCapability(
    actor: AuthenticatedActor,
    userId: AppId,
    command: PlatformCapabilityCommand,
  ): Promise<PlatformCapabilityGrant> {
    requireAdminPermission(actor, "grantCapabilities");
    assertCapability(command.capability);

    return this.grantCapabilityWithoutPermissionCheck(
      actor,
      userId,
      command.capability,
      "admin.grant_platform_capability",
    );
  }

  async revokeCapability(
    actor: AuthenticatedActor,
    userId: AppId,
    command: PlatformCapabilityCommand,
  ): Promise<PlatformCapabilityGrant> {
    requireAdminPermission(actor, "grantCapabilities");
    assertCapability(command.capability);

    const now = auditMoment(this.options.now);
    const revoked = await this.options.stores.platformCapabilities.revoke({
      capability: command.capability,
      revokedAt: now.timestamp,
      userId,
    });

    if (revoked === null) {
      throw new AppHttpError(
        404,
        "platform_capability_not_found",
        deferred.i18n.t("The active platform capability was not found."),
      );
    }

    await appendAdminAudit(this.options, {
      action: "admin.revoke_platform_capability",
      actorUserId: actor.user.id,
      metadata: { capability: command.capability },
      targetCourseId: null,
      targetUserId: userId,
      timestamp: now.timestamp,
    });

    return revoked;
  }

  /**
   * Make an account for an address, so that its owner can sign in by email
   * whatever the registration setting says (gh #55): the way in for an
   * instructor or IT staff on an instance whose accounts otherwise come from
   * the LMS. Nothing more than an account — no capability, no course — so a
   * mistyped address has been handed nothing; those are granted on its record.
   *
   * Like {@link changeUserEmail}'s, the address is the administrator's choice
   * and unverified until its owner first signs in.
   */
  async addUser(
    actor: AuthenticatedActor,
    command: AddUserCommand,
  ): Promise<User> {
    requireAdminPermission(actor, "manageAccounts");

    const email = normalizeEmail(command.email);

    assertEmail(email);

    const now = auditMoment(this.options.now);
    const refusal = await emailUnavailable(
      this.options.stores,
      null,
      email,
      now.timestamp,
    );

    if (refusal !== null) {
      throw refusal;
    }

    const user = await this.options.stores.users.create({
      id: createAppId(now.date.getTime()),
      email,
      emailSource: "admin",
      name: null,
      createdAt: now.timestamp,
    });

    await appendAdminAudit(this.options, {
      action: "admin.add_user",
      actorUserId: actor.user.id,
      metadata: { email },
      targetCourseId: null,
      targetUserId: user.id,
      timestamp: now.timestamp,
    });

    return user;
  }

  async suspendUser(actor: AuthenticatedActor, userId: AppId): Promise<User> {
    requireAdminPermission(actor, "manageAccounts");

    if (userId === actor.user.id) {
      throw badRequest(
        "cannot_suspend_self",
        deferred.i18n.t(
          "Site administrators cannot suspend their own account.",
        ),
      );
    }

    const now = auditMoment(this.options.now);
    const user = await this.options.stores.users.disable(
      userId,
      now.timestamp,
    );

    if (user === null) {
      throw userNotFound();
    }

    await appendAdminAudit(this.options, {
      action: "admin.suspend_user",
      actorUserId: actor.user.id,
      metadata: {},
      targetCourseId: null,
      targetUserId: userId,
      timestamp: now.timestamp,
    });

    return user;
  }

  async reactivateUser(
    actor: AuthenticatedActor,
    userId: AppId,
  ): Promise<User> {
    requireAdminPermission(actor, "manageAccounts");

    const now = auditMoment(this.options.now);
    const user = await this.options.stores.users.enable(
      userId,
      now.timestamp,
    );

    if (user === null) {
      throw userNotFound();
    }

    await appendAdminAudit(this.options, {
      action: "admin.reactivate_user",
      actorUserId: actor.user.id,
      metadata: {},
      targetCourseId: null,
      targetUserId: userId,
      timestamp: now.timestamp,
    });

    return user;
  }

  /**
   * Move an account to a new address: the recovery path for someone who has
   * lost the old mailbox, and so cannot reach their profile to change it
   * themselves — login links are the only native credential.
   *
   * The address becomes the administrator's choice, which no launch changes,
   * and starts unverified: nothing here proved the mailbox, and the holder's
   * first sign-in with it will. The old address is told, without the undo a
   * holder's own change carries, since the old mailbox may be exactly what is
   * being taken away from someone.
   */
  async changeUserEmail(
    actor: AuthenticatedActor,
    userId: AppId,
    command: ChangeUserEmailCommand,
  ): Promise<User> {
    requireAdminPermission(actor, "manageAccounts");

    const email = normalizeEmail(command.email);

    assertEmail(email);

    const user = await this.options.stores.users.getById(userId);

    if (user === null) {
      throw userNotFound();
    }

    if (email === user.email) {
      throw badRequest(
        "email_unchanged",
        deferred.i18n.t("That is already the account's address."),
      );
    }

    const now = auditMoment(this.options.now);
    const changed = await this.options.stores.users.changeEmail(user.id, {
      from: user.email,
      to: email,
      source: "admin",
      sourcePlatformId: null,
      verifiedAt: null,
      updatedAt: now.timestamp,
      pendingUndo: "cancel",
    });

    if (changed === null) {
      throw await emailChangeRefusal(
        this.options.stores,
        user.id,
        email,
        now.timestamp,
      );
    }

    await appendAdminAudit(this.options, {
      action: "admin.change_user_email",
      actorUserId: actor.user.id,
      // Both addresses, because this is the record someone reads when an
      // account turns out to have been handed to the wrong mailbox.
      metadata: { from: user.email, to: email },
      targetCourseId: null,
      targetUserId: user.id,
      timestamp: now.timestamp,
    });
    logEmailChanged(this.options.log, {
      actorUserId: actor.user.id,
      by: "admin",
      from: user.email,
      to: changed.email,
      userId: user.id,
    });

    await announceEmailChange(
      {
        notifier: this.options.emailNotifier ?? null,
        stores: this.options.stores,
      },
      { after: changed, at: now.date, before: user, undoable: false },
    );

    return changed;
  }

  /**
   * Take an LMS link off an account: the repair for a link made by mistake
   * (an instructor's test student approved onto the instructor's own
   * account), or for an LMS user that is no longer the account holder's.
   * An administrator's act and not the holder's (gh #67): the link is how
   * their launches reach the account and how its grades reach that LMS, so
   * removing it by accident is easy to do and hard to understand.
   *
   * Work stays on the account. The LMS user's next launch asks the
   * account's mailbox to approve a new link if the address it sends matches,
   * and makes a fresh account if it does not.
   */
  async removeLtiIdentity(
    actor: AuthenticatedActor,
    userId: AppId,
    identityId: string,
  ): Promise<ExternalIdentity> {
    requireAdminPermission(actor, "manageAccounts");

    const identities =
      await this.options.stores.users.listExternalIdentitiesForUser(userId);
    const identity = identities.find((entry) => entry.id === identityId);

    if (identity === undefined) {
      throw new AppHttpError(
        404,
        "identity_not_found",
        deferred.i18n.t("That identity is not on this account."),
      );
    }

    // The email sign-in is the address itself, and the next login link would
    // only write it again.
    if (identity.provider !== "lti") {
      throw badRequest(
        "identity_not_removable",
        deferred.i18n.t("Email sign-in cannot be removed from an account."),
      );
    }

    const now = auditMoment(this.options.now);

    await this.options.stores.users.deleteExternalIdentity(identity.id);
    await appendAdminAudit(this.options, {
      action: "admin.remove_lti_identity",
      actorUserId: actor.user.id,
      metadata: { providerSubject: identity.providerSubject },
      targetCourseId: null,
      targetUserId: userId,
      timestamp: now.timestamp,
    });

    return identity;
  }

  async changeMembership(
    actor: AuthenticatedActor,
    command: SupportMembershipCommand,
  ): Promise<CourseMembership> {
    requireAdminPermission(actor, "changeMemberships");
    assertCourseRole(command.role);
    assertMembershipStatus(command.status);

    const [course, user] = await Promise.all([
      this.options.stores.courses.getById(command.courseId),
      this.options.stores.users.getById(command.userId),
    ]);

    if (course === null) {
      throw courseNotFound();
    }

    if (user === null) {
      throw userNotFound();
    }

    const now = auditMoment(this.options.now);
    const membership = await this.options.stores.courses.upsertMembership({
      courseId: command.courseId,
      createdAt: now.timestamp,
      id: createAppId(now.date.getTime()),
      role: command.role,
      status: command.status,
      updatedAt: now.timestamp,
      userId: command.userId,
    });

    await appendAdminAudit(this.options, {
      action: "admin.change_course_membership",
      actorUserId: actor.user.id,
      metadata: {
        membershipId: membership.id,
        role: command.role,
        status: command.status,
      },
      targetCourseId: command.courseId,
      targetUserId: command.userId,
      timestamp: now.timestamp,
    });

    return membership;
  }

  private async grantCapabilityWithoutPermissionCheck(
    actor: AuthenticatedActor,
    userId: AppId,
    capability: PlatformCapability,
    action: string,
  ): Promise<PlatformCapabilityGrant> {
    const user = await this.options.stores.users.getById(userId);

    if (user === null) {
      throw userNotFound();
    }

    const now = auditMoment(this.options.now);
    const grant = await this.options.stores.platformCapabilities.grant({
      capability,
      grantedAt: now.timestamp,
      grantedById: actor.user.id,
      id: createAppId(now.date.getTime()),
      userId,
    });

    await appendAdminAudit(this.options, {
      action,
      actorUserId: actor.user.id,
      metadata: { capability },
      targetCourseId: null,
      targetUserId: userId,
      timestamp: now.timestamp,
    });

    return grant;
  }
}
