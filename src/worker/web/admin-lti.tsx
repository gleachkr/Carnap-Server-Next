import type { Context } from "hono";
import type { FC } from "hono/jsx";

import type { AdminPermissions } from "../application/admin-permissions";
import type {
  LtiGradeAccessCheck,
  LtiPlatformOverview,
} from "../application/lti-admin";
import type { LtiPlatform } from "../domain/lti";
import type { AppBindings } from "../http";
import { adminCrumb } from "./breadcrumbs";
import {
  BarField,
  CopyField,
  CreateBar,
  CsrfInput,
  EmptyState,
  ErrorSummary,
  ModalDialog,
  Notice,
  Sheet,
  TableScroll,
  Time,
} from "./components";
import { gradeFailureReasonLabel } from "./labels";
import { renderShell, useI18n } from "./layout";

/**
 * The tool-side URLs an LMS administrator pastes into their platform's
 * external-tool registration form.
 */
const ToolEndpoints: FC<{ readonly origin: string }> = ({ origin }) => {
  const i18n = useI18n();

  return (
    <div class="field-grid wide-fields">
      {/* `for` names the input `CopyField` renders, which is also nested
          here. Naming it explicitly is what the linter can check, and what
          keeps the association true if the field ever moves out of the
          label. */}
      <label for="lti-tool-login">
        {i18n.t("Initiate login URL")}
        <CopyField id="lti-tool-login" value={`${origin}/lti/login`} />
      </label>
      <label for="lti-tool-launch">
        {i18n.t("Redirection (launch) URL")}
        <CopyField id="lti-tool-launch" value={`${origin}/lti/launch`} />
      </label>
      <label for="lti-tool-jwks">
        {i18n.t("Public keyset URL")}
        <CopyField id="lti-tool-jwks" value={`${origin}/lti/jwks`} />
      </label>
    </div>
  );
};

/** The fields a platform keeps open to change, for registering and editing. */
const PlatformEndpointFields: FC<{ readonly platform?: LtiPlatform }> = ({
  platform,
}) => {
  const i18n = useI18n();

  return (
    <>
      <label>
        {i18n.t("Authentication request URL")}
        <br />
        <input
          name="authorizationEndpoint"
          placeholder="https://lms.example.edu/mod/lti/auth.php"
          required
          value={platform?.authorizationEndpoint}
        />
      </label>
      <label>
        {i18n.t("Access token URL")}
        <br />
        <input
          name="tokenEndpoint"
          placeholder="https://lms.example.edu/mod/lti/token.php"
          required
          value={platform?.tokenEndpoint}
        />
      </label>
      <label>
        {i18n.t("Public keyset URL")}
        <br />
        <input
          name="jwksUri"
          placeholder="https://lms.example.edu/mod/lti/certs.php"
          required
          value={platform?.jwksUri}
        />
      </label>
      <label>
        {i18n.t("OAuth2 audience, optional")}
        <br />
        <input
          name="tokenAudience"
          placeholder={i18n.t("If the LMS gives one, as Brightspace does")}
          value={platform?.tokenAudience ?? undefined}
        />
      </label>
    </>
  );
};

const PlatformNameField: FC<{ readonly platform?: LtiPlatform }> = ({
  platform,
}) => {
  const i18n = useI18n();

  return (
    <label>
      {i18n.t("Name")}
      <br />
      <input
        name="name"
        placeholder={i18n.t("Campus Moodle")}
        required
        value={platform?.name}
      />
    </label>
  );
};

const RegisterPlatformForm: FC<{
  readonly context: Context<AppBindings>;
}> = ({ context }) => {
  const i18n = useI18n();

  return (
    <form action="/admin/lti/platforms" method="post">
      <CsrfInput context={context} />
      <div class="field-grid wide-fields">
        <PlatformNameField />
        <label>
          {i18n.t("Issuer")}
          <br />
          <input
            name="issuer"
            placeholder="https://lms.example.edu"
            required
          />
        </label>
        <label>
          {i18n.t("Client ID")}
          <br />
          <input name="clientId" required />
        </label>
        <PlatformEndpointFields />
      </div>
      <button type="submit">{i18n.t("Register platform")}</button>
    </form>
  );
};

const EditPlatformDialog: FC<{
  readonly context: Context<AppBindings>;
  readonly id: string;
  readonly platform: LtiPlatform;
}> = ({ context, id, platform }) => {
  const i18n = useI18n();

  return (
    <ModalDialog
      id={id}
      title={i18n.t("Edit {name}", { name: platform.name })}
    >
      <form action={`/admin/lti/platforms/${platform.id}`} method="post">
        <CsrfInput context={context} />
        <p class="small">
          {i18n.t(
            "The issuer and client ID cannot be changed. If the LMS issues new ones, register it as a new platform.",
          )}
        </p>
        <PlatformNameField platform={platform} />
        <PlatformEndpointFields platform={platform} />
        <button type="submit">{i18n.t("Save changes")}</button>
      </form>
    </ModalDialog>
  );
};

/** What the LMS answered when asked for a token to send grades with. */
const GradeAccessOutcome: FC<{ readonly check: LtiGradeAccessCheck }> = ({
  check: { platform, result },
}) => {
  const i18n = useI18n();
  const { name } = platform;

  switch (result.status) {
    case "granted":
      return (
        <Notice>
          {i18n.t(
            "{name} gave Carnap an access token for sending grades. No grade was sent.",
            { name },
          )}
        </Notice>
      );
    case "scope_withheld":
      return (
        <ErrorSummary>
          {i18n.t(
            "{name} gave Carnap an access token, but not one that can send grades. Allow the tool to use Assignment and Grade Services in the LMS.",
            { name },
          )}
        </ErrorSummary>
      );
    case "tool_key_missing":
      return (
        <ErrorSummary>
          {i18n.t(
            "Carnap has no usable signing key, so it cannot ask {name} for access. Set LTI_TOOL_PRIVATE_KEY on the server.",
            { name },
          )}
        </ErrorSummary>
      );
    case "failed":
      return (
        <ErrorSummary>
          <p>
            <strong>
              {i18n.t("{name} did not give Carnap access to send grades.", {
                name,
              })}
            </strong>{" "}
            {gradeFailureReasonLabel(i18n, result.reason)} {result.detail}
          </p>
          {result.reason === "lms_token_refused" ? (
            <p>
              {i18n.t(
                "Check the access token URL and the OAuth2 audience against what the LMS shows, that the LMS lets this tool use Assignment and Grade Services, and that it can fetch Carnap's public keyset.",
              )}
            </p>
          ) : null}
        </ErrorSummary>
      );
  }
};

/**
 * One platform. A support operator sees it whole and may run the grade
 * check, which only reads; configuring it is a site administrator's
 * (`ADMIN_PERMISSIONS`).
 */
const PlatformSheet: FC<{
  readonly can: AdminPermissions;
  readonly context: Context<AppBindings>;
  readonly overview: LtiPlatformOverview;
}> = ({ can, context, overview }) => {
  const i18n = useI18n();
  const { deployments, platform } = overview;
  const editDialogId = `edit-platform-${platform.id}`;
  const disabled = platform.disabledAt !== null;
  const identity = i18n.t("Issuer {issuer} · client ID {clientId}", {
    clientId: platform.clientId,
    issuer: platform.issuer,
  });

  return (
    <Sheet
      // Being disabled is the one state worth announcing, so it leads the
      // description line, in bold so it is not lost among the identifiers;
      // an enabled platform is simply the normal case, and the footer's
      // Enable/Disable button names the state either way.
      description={
        disabled ? (
          <>
            <strong>{i18n.t("Disabled")}</strong> · {identity}
          </>
        ) : (
          identity
        )
      }
      footer={
        <div class="sheet-actions">
          {can.configureLti ? (
            <button
              class="secondary"
              data-dialog-target={editDialogId}
              type="button"
            >
              {i18n.t("Edit platform")}
            </button>
          ) : null}
          {can.checkGradeAccess ? (
            <form
              action={`/admin/lti/platforms/${platform.id}/check`}
              method="post"
            >
              <CsrfInput context={context} />
              <button class="secondary" type="submit">
                {i18n.t("Check grade access")}
              </button>
            </form>
          ) : null}
          {can.configureLti ? (
            <form
              action={`/admin/lti/platforms/${platform.id}/${disabled ? "enable" : "disable"}`}
              method="post"
            >
              <CsrfInput context={context} />
              <button class={disabled ? "secondary" : "danger"} type="submit">
                {disabled
                  ? i18n.t("Enable platform")
                  : i18n.t("Disable platform")}
              </button>
            </form>
          ) : null}
        </div>
      }
      sections={[
        <>
          {deployments.length === 0 ? (
            <EmptyState>
              {i18n.t(
                "No deployments registered yet. Launches are rejected until the deployment ID shown by the LMS is added here.",
              )}
            </EmptyState>
          ) : (
            <TableScroll>
              <thead>
                <tr>
                  <th>{i18n.t("Deployment ID")}</th>
                  <th>{i18n.t("Name")}</th>
                  <th>{i18n.t("Added")}</th>
                  {can.configureLti ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {deployments.map((deployment) => (
                  <tr>
                    <td>{deployment.deploymentId}</td>
                    <td>{deployment.name}</td>
                    <td>
                      <Time value={deployment.createdAt} />
                    </td>
                    {can.configureLti ? (
                      <td>
                        <form
                          action={`/admin/lti/platforms/${platform.id}/deployments/${deployment.id}/remove`}
                          method="post"
                        >
                          <CsrfInput context={context} />
                          <button class="danger" type="submit">
                            {i18n.t("Remove")}
                          </button>
                        </form>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </TableScroll>
          )}
          {can.configureLti ? (
            <CreateBar
              action={`/admin/lti/platforms/${platform.id}/deployments`}
              context={context}
              submitLabel={i18n.t("Add deployment")}
            >
              <BarField label={i18n.t("Deployment ID")}>
                <input
                  name="deploymentId"
                  placeholder={i18n.t("From the LMS")}
                  required
                />
              </BarField>
              <BarField label={i18n.t("Deployment name")}>
                <input name="name" placeholder={i18n.t("Optional")} />
              </BarField>
            </CreateBar>
          ) : null}
        </>,
      ]}
      title={platform.name}
    >
      <TableScroll>
        <tbody>
          <tr>
            <th>{i18n.t("Authentication request URL")}</th>
            <td>{platform.authorizationEndpoint}</td>
          </tr>
          <tr>
            <th>{i18n.t("Access token URL")}</th>
            <td>{platform.tokenEndpoint}</td>
          </tr>
          <tr>
            <th>{i18n.t("Public keyset URL")}</th>
            <td>{platform.jwksUri}</td>
          </tr>
          {platform.tokenAudience === null ? null : (
            <tr>
              <th>{i18n.t("OAuth2 audience")}</th>
              <td>{platform.tokenAudience}</td>
            </tr>
          )}
        </tbody>
      </TableScroll>
      {can.configureLti ? (
        <EditPlatformDialog
          context={context}
          id={editDialogId}
          platform={platform}
        />
      ) : null}
    </Sheet>
  );
};

export function renderAdminLtiPlatforms(
  context: Context<AppBindings>,
  model: {
    /** What the viewer may do: a control they cannot use is not drawn. */
    readonly can: AdminPermissions;
    readonly check: LtiGradeAccessCheck | null;
    readonly notices: readonly string[];
    readonly origin: string;
    readonly overviews: readonly LtiPlatformOverview[];
  },
): Response {
  const i18n = context.get("i18n");

  return renderShell(
    context,
    { breadcrumb: [adminCrumb(i18n)], title: i18n.t("LTI platforms") },
    <>
      {model.notices.map((message) => (
        <Notice>{message}</Notice>
      ))}
      {model.check === null ? null : (
        <GradeAccessOutcome check={model.check} />
      )}
      <Sheet
        description={i18n.t(
          "Paste these Carnap endpoints into the LMS when registering the external tool.",
        )}
        title={i18n.t("Carnap tool endpoints")}
      >
        <ToolEndpoints origin={model.origin} />
      </Sheet>
      {model.overviews.map((overview) => (
        <PlatformSheet
          can={model.can}
          context={context}
          overview={overview}
        />
      ))}
      {model.can.configureLti ? (
        <Sheet
          description={i18n.t(
            "Copy these values from the LMS after it issues a client ID for the tool. Launches also require registering the LMS deployment ID on the platform.",
          )}
          title={i18n.t("Register a platform")}
        >
          <RegisterPlatformForm context={context} />
        </Sheet>
      ) : null}
    </>,
  );
}
