import type { Context } from "hono";

import type { AuthenticatedActor } from "../application/auth";
import type { CalendarFeed } from "../application/stores";
import type {
  EmailAuthority,
  ExternalIdentityProvider,
} from "../domain/users";
import type { AppBindings } from "../http";
import { LOCALE_NAMES, SELECTABLE_LOCALES } from "../i18n/locales";
import { splitAtValue, VALUE } from "../i18n/translator";
import type { SummaryItem } from "./components";
import {
  CopyField,
  CsrfInput,
  ErrorSummary,
  ModalDialog,
  Notice,
  Sheet,
  SummaryStrip,
  TableScroll,
  Time,
} from "./components";
import { capabilityLabel } from "./labels";
import { type PageStatus, renderShell, useI18n } from "./layout";

/** An external identity resolved for display: LTI ones carry the platform name. */
export interface ProfileIdentity {
  readonly id: string;
  readonly provider: ExternalIdentityProvider;
  readonly createdAt: string;
  /** The LMS platform's registered name; null for native identities. */
  readonly platformName: string | null;
}

/** What the profile shows about the account beyond the user row. */
export interface ProfileAccount {
  /** The account's private calendar feed, or null while it is off. */
  readonly calendarFeed: CalendarFeed | null;
  readonly email: EmailAuthority;
  readonly identities: readonly ProfileIdentity[];
}

/** Distinct labels, in first-seen order, joined for a summary value. */
function joinDistinct(labels: readonly string[]): string {
  return [...new Set(labels)].join(", ");
}

interface ProfileViewOptions {
  /** The new address to prefill after a refused change request. */
  readonly emailValue?: string;
  /** A validation message to surface when a save was rejected. */
  readonly error?: string;
  /**
   * The confirmation link itself, shown under `CARNAP_ENV=local` with no mail
   * configured, as the login page shows its link there.
   */
  readonly localEmailLink?: string;
  /**
   * The language to preselect, `""` for "follow my browser". As with
   * {@link nameValue}: the rejected input on error, the stored preference
   * otherwise.
   */
  readonly localeValue?: string;
  /** The name to prefill (the rejected input on error; otherwise the stored name). */
  readonly nameValue?: string;
  /**
   * A calendar link just made, shown this once: only its hash is kept, so
   * no later page can show it again.
   */
  readonly newCalendarUrl?: string;
  /** Whether to tick the shortcuts box: as {@link nameValue}. */
  readonly singleKeyShortcutsValue?: boolean;
  /** A confirmation banner, e.g. after a successful save. */
  readonly notice?: string;
  /** The response status: a refused action's, alongside its {@link error}. */
  readonly status?: PageStatus;
}

/**
 * The signed-in user's own account page: one form for everything a user controls
 * about themselves, the read-only facts about their account, and the single place
 * the log-out control lives. Future preferences (a theme, notification settings)
 * belong in that same form rather than beside it — one set of inputs and one Save
 * is what makes the page readable as "your settings" instead of a stack of
 * unrelated widgets.
 */
export function renderProfile(
  context: Context<AppBindings>,
  actor: AuthenticatedActor,
  account: ProfileAccount,
  options: ProfileViewOptions = {},
): Response {
  const i18n = context.get("i18n");
  const { user } = actor;
  const { identities } = account;
  const nameValue = options.nameValue ?? user.name ?? "";
  const localeValue = options.localeValue ?? user.locale ?? "";
  const singleKeyShortcuts =
    options.singleKeyShortcutsValue ?? user.singleKeyShortcuts;
  const lmsLinked = identities.some(
    (identity) => identity.provider === "lti",
  );

  // How the account signs in is said beside the address it signs in with, not
  // here: a tile's value is a figure, and the word "Email" set as one read as
  // a heading.
  const facts: SummaryItem[] = [
    {
      label: i18n.t("Member since"),
      value: <Time day={true} value={user.createdAt} />,
    },
  ];

  // A fact, not a field: this is the institution's identifier for the account
  // holder, asserted by their LMS, and neither a preference of theirs nor
  // something they should be able to invent. It is shown so that someone whose
  // grades are matched against a roster can see which number they are matched
  // by, and left out when absent rather than shown empty.
  if (user.studentId !== null) {
    facts.push({ label: i18n.t("Student ID"), value: user.studentId });
  }

  return renderShell(
    context,
    {
      title: i18n.t("Profile"),
      ...(options.status === undefined ? {} : { status: options.status }),
    },
    <>
      {/* Above the sheet rather than in it: a notice can answer any of its
          sections — a save, an address change, a calendar link. */}
      {options.notice === undefined ? null : (
        <Notice>{options.notice}</Notice>
      )}
      {options.localEmailLink === undefined ? null : (
        <p class="token">
          <a href={options.localEmailLink}>
            {i18n.t("Continue with this local confirmation link")}
          </a>
        </p>
      )}
      {options.error === undefined ? null : (
        <ErrorSummary>{options.error}</ErrorSummary>
      )}
      <Sheet
        className="profile-sheet"
        description={i18n.t("Your account details and preferences.")}
        footer={
          <form action="/logout" class="logout-form" method="post">
            <CsrfInput context={context} />
            <button type="submit">{i18n.t("Log out")}</button>
          </form>
        }
        sections={[
          // A section, not a tile in the strip above: the strip's values are
          // single figures set in the display face, and a list of roles there
          // wrapped to several lines and was the odd one out at every width.
          actor.capabilities.length > 0 ? (
            <section
              aria-labelledby="profile-roles-heading"
              class="profile-roles"
            >
              <h3 id="profile-roles-heading">{i18n.t("Platform roles")}</h3>
              <p>
                {joinDistinct(
                  actor.capabilities.map((grant) =>
                    capabilityLabel(i18n, grant.capability),
                  ),
                )}
              </p>
            </section>
          ) : null,
          <ProfileForm
            context={context}
            localeValue={localeValue}
            nameValue={nameValue}
            singleKeyShortcuts={singleKeyShortcuts}
          />,
          <EmailSection
            context={context}
            email={account.email}
            emailSignIn={identities.some(
              (identity) => identity.provider === "native",
            )}
            emailValue={options.emailValue ?? ""}
            lmsLinked={lmsLinked}
            verified={user.emailVerifiedAt !== null}
          />,
          <CalendarSection
            context={context}
            feed={account.calendarFeed}
            newUrl={options.newCalendarUrl}
          />,
          // Null rather than an element that renders nothing: the sheet can
          // only skip a section it can see is empty.
          lmsLinked ? <LtiIdentities identities={identities} /> : null,
        ]}
        summary={<SummaryStrip items={facts} />}
        title={i18n.t("Account")}
      />
    </>,
  );
}

/**
 * The part of the account its holder edits: one form, one Save. Headed
 * "Preferences" rather than by what it holds today, because anything else the
 * holder sets about themselves (a theme, notification settings) joins this form
 * rather than getting a section of its own.
 */
function ProfileForm({
  context,
  localeValue,
  nameValue,
  singleKeyShortcuts,
}: {
  readonly context: Context<AppBindings>;
  readonly localeValue: string;
  readonly nameValue: string;
  readonly singleKeyShortcuts: boolean;
}) {
  const i18n = useI18n();

  return (
    <form
      action="/profile"
      aria-labelledby="profile-form-heading"
      method="post"
    >
      <h3 id="profile-form-heading">{i18n.t("Preferences")}</h3>
      <CsrfInput context={context} />
      <div class="field-grid wide-fields">
        <label>
          {i18n.t("Name")}
          <br />
          <input maxlength={200} name="name" value={nameValue} />
        </label>
        <label>
          {i18n.t("Language")}
          <br />
          <select name="locale">
            {/* The default, and the way back to it: with nothing recorded,
                Carnap follows the request — this browser's cookie, its
                `Accept-Language`, an LTI launch's platform locale. Saving a
                language pins it to the account instead, which is what makes it
                survive a new browser and reach an emailed login link. */}
            <option selected={localeValue === ""} value="">
              {i18n.t("Match my browser")}
            </option>
            {SELECTABLE_LOCALES.map((locale) => (
              <option selected={locale === localeValue} value={locale}>
                {/* An endonym, so a reader can find their own language even
                    when the page is written in one they cannot read. */}
                {LOCALE_NAMES[locale]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {/* One switch for every exercise type: someone who needs it off needs
          it off everywhere. The hint says what is kept, since "off" alone
          reads as losing the shortcuts. */}
      {/* The box posts nothing when clear, so this says "off" for it. */}
      <input name="singleKeyShortcuts" type="hidden" value="0" />
      <label>
        <input
          aria-describedby="profile-shortcuts-hint"
          checked={singleKeyShortcuts}
          name="singleKeyShortcuts"
          type="checkbox"
          value="1"
        />
        {i18n.t("Single-key shortcuts in exercises")}
      </label>
      <p class="small" id="profile-shortcuts-hint">
        {i18n.t(
          "Some exercises act on a key pressed on its own, such as p or ?. Turn this off if you use speech input or press keys by accident. Each shortcut still works with Alt held down, and the buttons work either way.",
        )}
      </p>
      <button type="submit">{i18n.t("Save changes")}</button>
    </form>
  );
}

/**
 * The account's address, as text rather than a read-only field, and who owns
 * it. Ownership is the subtle part — it decides whether the holder's next LMS
 * launch can change the address — so it is said outright rather than left for
 * the holder to infer from an address changing under them.
 *
 * Outside the profile form because it carries forms of its own. A placeholder
 * address is never shown: it reads as a mailbox, and Carnap cannot write to it.
 */
function EmailSection({
  context,
  email,
  emailSignIn,
  emailValue,
  lmsLinked,
  verified,
}: {
  readonly context: Context<AppBindings>;
  readonly email: EmailAuthority;
  /** Whether the holder has signed in by email link, not only from an LMS. */
  readonly emailSignIn: boolean;
  readonly emailValue: string;
  readonly lmsLinked: boolean;
  readonly verified: boolean;
}) {
  const i18n = useI18n();
  const source =
    email.email === null
      ? i18n.t("Your LMS hasn't shared one with Carnap.")
      : email.source === "lti"
        ? email.platformName === null
          ? i18n.t("From your LMS.")
          : i18n.t("From {platform}.", { platform: email.platformName })
        : email.source === "admin"
          ? lmsLinked
            ? i18n.t(
                "Set by an administrator. Launches from your LMS won't change it.",
              )
            : i18n.t("Set by an administrator.")
          : // An address its holder typed at sign-in needs no attribution until
            // an LMS could be thought to own it.
            lmsLinked
            ? i18n.t(
                "You set this address. Launches from your LMS won't change it.",
              )
            : null;

  return (
    <section aria-labelledby="profile-email-heading" class="profile-email">
      <h3 id="profile-email-heading">{i18n.t("Email")}</h3>
      {/* The address and the way to change it, on one line, as each LMS's
          offer below is: the form itself waits in a dialog, so the section
          stays a statement of where the address stands. */}
      <div class="profile-email-line">
        <p class="profile-email-address">
          {email.email ?? i18n.t("No email address yet")}
        </p>
        <button
          class="ghost"
          data-dialog-target={EMAIL_CHANGE_DIALOG_ID}
          type="button"
        >
          {email.email === null
            ? i18n.t("Add an address")
            : i18n.t("Change address")}
        </button>
      </div>
      {source === null ? null : <p class="small">{source}</p>}
      {email.email !== null && emailSignIn ? (
        <p class="small">
          {i18n.t("You sign in with a link sent to this address.")}
        </p>
      ) : null}
      {email.email !== null && !verified ? (
        <p class="small">
          {i18n.t(
            "Not yet verified. Signing in by email once will verify it.",
          )}
        </p>
      ) : null}
      {email.alternatives.map((alternative) => {
        const [before, after] = splitAtValue(
          i18n.t("{platform} has a different address for you: {address}", {
            address: VALUE,
            platform: alternative.platformName ?? i18n.t("LMS (LTI)"),
          }),
        );

        return (
          <form
            action="/profile/email/lms"
            class="profile-email-line"
            method="post"
          >
            <CsrfInput context={context} />
            <input
              name="identityId"
              type="hidden"
              value={alternative.identityId}
            />
            <p class="small">
              {before}
              <strong>{alternative.email}</strong>
              {after}
            </p>
            <button class="ghost" type="submit">
              {i18n.t("Use that instead")}
            </button>
          </form>
        );
      })}
      <EmailChangeDialog
        context={context}
        lmsOwned={email.source === "lti" && email.email !== null}
        value={emailValue}
      />
    </section>
  );
}

/**
 * The account's private calendar feed: off, on, or just made. A feed is an
 * address a calendar app subscribes to, so the address is the credential, and
 * it is shown once, when made, the way an enrollment link is. Making another
 * retires it, which is the remedy for one shared by mistake.
 */
function CalendarSection({
  context,
  feed,
  newUrl,
}: {
  readonly context: Context<AppBindings>;
  readonly feed: CalendarFeed | null;
  readonly newUrl: string | undefined;
}) {
  const i18n = useI18n();
  const [before, after] = splitAtValue(
    i18n.t("Your calendar link was made on {date}.", { date: VALUE }),
  );

  return (
    <section
      aria-labelledby="profile-calendar-heading"
      class="profile-calendar"
    >
      <h3 id="profile-calendar-heading">{i18n.t("Calendar")}</h3>
      {newUrl === undefined ? null : (
        <Notice>
          <p>
            {i18n.t(
              "Calendar link made. Copy it now — for security it is not stored and cannot be shown again. In your calendar app, add a calendar from a URL and paste it there.",
            )}
          </p>
          <label for="new-calendar-link">
            {i18n.t("Calendar link")}
            <CopyField id="new-calendar-link" value={newUrl} />
          </label>
        </Notice>
      )}
      {feed === null ? (
        <p class="small">
          {i18n.t(
            "Follow your due dates in Google Calendar, Apple Calendar or Outlook, through a private link to every course you belong to.",
          )}
        </p>
      ) : (
        <>
          <p class="small">
            {before}
            <Time day={true} value={feed.createdAt} />
            {after}
          </p>
          <p class="small">
            {i18n.t(
              "Anyone with the link can see your due dates. A new link stops the old one working.",
            )}
          </p>
        </>
      )}
      <div class="profile-actions">
        <form action="/profile/calendar" method="post">
          <CsrfInput context={context} />
          <button class="ghost" type="submit">
            {feed === null
              ? i18n.t("Make a calendar link")
              : i18n.t("Make a new link")}
          </button>
        </form>
        {feed === null ? null : (
          <form action="/profile/calendar/off" method="post">
            <CsrfInput context={context} />
            <button class="ghost" type="submit">
              {i18n.t("Turn off")}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}

const EMAIL_CHANGE_DIALOG_ID = "email-change-dialog";

/**
 * The request to move to a new address, which changes nothing until the link
 * it sends there is opened. Where the LMS owns the address, it says what the
 * change gives up: launches stop updating it.
 *
 * In a dialog, opened from beside the address: the section around it already
 * carries the address, its source, and any LMS's offer of another, and a
 * standing form under all that read as one more thing to fill in. A refused
 * request comes back with the page's error summary and the typed address
 * still in the field, one click away.
 */
function EmailChangeDialog({
  context,
  lmsOwned,
  value,
}: {
  readonly context: Context<AppBindings>;
  readonly lmsOwned: boolean;
  readonly value: string;
}) {
  const i18n = useI18n();

  return (
    <ModalDialog
      id={EMAIL_CHANGE_DIALOG_ID}
      title={i18n.t("Change email address")}
    >
      <form action="/profile/email" method="post">
        <CsrfInput context={context} />
        <label>
          {i18n.t("New email address")}
          <br />
          <input
            autocomplete="email"
            maxlength={254}
            name="email"
            required
            type="email"
            value={value}
          />
        </label>
        <p class="small">
          {lmsOwned
            ? i18n.t(
                "We'll send a link to the new address, and change nothing until it is opened. After that, launches from your LMS won't change your address.",
              )
            : i18n.t(
                "We'll send a link to the new address, and change nothing until it is opened.",
              )}
        </p>
        <div class="sheet-actions">
          <button type="submit">{i18n.t("Send link")}</button>
        </div>
      </form>
    </ModalDialog>
  );
}

/**
 * The LMS identities attached to this account, listed and not removable:
 * the link is how the holder's launches reach the account and how its grades
 * reach that LMS, so taking one off is a site administrator's repair, made
 * from the user record (gh #67).
 */
function LtiIdentities({
  identities,
}: {
  readonly identities: readonly ProfileIdentity[];
}) {
  const i18n = useI18n();
  const ltiIdentities = identities.filter(
    (identity) => identity.provider === "lti",
  );

  if (ltiIdentities.length === 0) {
    return null;
  }

  return (
    <>
      <h3>{i18n.t("Linked LMS access")}</h3>
      <TableScroll>
        <thead>
          <tr>
            <th>{i18n.t("LMS")}</th>
            <th>{i18n.t("Linked")}</th>
          </tr>
        </thead>
        <tbody>
          {ltiIdentities.map((identity) => (
            <tr>
              <td>{identity.platformName ?? i18n.t("LMS (LTI)")}</td>
              <td>
                <Time value={identity.createdAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </TableScroll>
    </>
  );
}
