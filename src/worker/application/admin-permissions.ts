import type { PlatformCapability } from "../domain/admin";
import type { AuthenticatedActor } from "./auth";
import {
  hasAnyPlatformCapability,
  requirePlatformCapability,
} from "./authorization";

/**
 * Who may do what in the admin area, by platform capability: the one table
 * both the services that act and the pages that offer the action read, so
 * a page never shows a control its service would refuse (gh #65).
 *
 * Two tiers. A site administrator holds the keys to accounts and to the
 * platform. A support operator is the IT tier, a grad student or a help
 * desk: they see everything in admin, so they can answer "why can't this
 * person get in", and they can fix rosters and run the checks that only
 * read, but they cannot change an account, a capability, or how Carnap
 * talks to an LMS.
 */
export const ADMIN_PERMISSIONS = {
  /** Open the admin area: the dashboard, the audit log, user search and
   *  records, the course list, and the LMS platforms. */
  view: ["site_admin", "support_operator"],
  /** Add someone to a course, or change their role or status there. */
  changeMemberships: ["site_admin", "support_operator"],
  /** Ask an LMS for the token a grade would be sent with. It changes nothing
   *  here, and "grades aren't arriving" is the question it answers. */
  checkGradeAccess: ["site_admin", "support_operator"],
  /** Grant and revoke platform capabilities. */
  grantCapabilities: ["site_admin"],
  /** Add an account, suspend or reactivate one, change its address, remove
   *  an LMS link. */
  manageAccounts: ["site_admin"],
  /** Register, edit, enable and disable LMS platforms and their
   *  deployments. */
  configureLti: ["site_admin"],
  /** The registration setting and the About page. */
  changeSettings: ["site_admin"],
} as const satisfies Record<string, readonly PlatformCapability[]>;

export type AdminPermission = keyof typeof ADMIN_PERMISSIONS;

/** What the actor may do, every action answered: what a page is drawn from. */
export type AdminPermissions = Readonly<Record<AdminPermission, boolean>>;

export function adminPermissions(
  actor: AuthenticatedActor,
): AdminPermissions {
  const permissions = {} as Record<AdminPermission, boolean>;

  for (const permission of Object.keys(
    ADMIN_PERMISSIONS,
  ) as AdminPermission[]) {
    permissions[permission] = hasAnyPlatformCapability(
      actor,
      ADMIN_PERMISSIONS[permission],
    );
  }

  return permissions;
}

export function requireAdminPermission(
  actor: AuthenticatedActor,
  permission: AdminPermission,
): void {
  requirePlatformCapability(actor, ADMIN_PERMISSIONS[permission]);
}
