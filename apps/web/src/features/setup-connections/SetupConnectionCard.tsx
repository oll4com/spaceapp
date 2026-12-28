import { Loader2 as LoaderCircle, Terminal } from "../ui-theme/app-icons.js";
import type { SetupConnection, SetupConnectionCheckEvent } from "@space/contracts";
import { cliRuntimePresentation } from "../../cli-runtime-presentation.js";
import { formatAppDateTime } from "../date-time-settings/date-time-settings.js";

const reasonMessages: Record<string, string> = {
  READY_WITHOUT_LIVE_CHECK: "Open a pane and start working. It keeps its own login.",
  PLAN_REQUIRED: "Signed in, but this account's plan has no access. Upgrade the plan or sign in with another account.",
  CREDENTIAL_REQUIRED: "Sign in once in its terminal. Space keeps the login.",
  NOT_VERIFIED: "Signed in. No live answer checked yet.",
  PROVIDER_QUOTA_LIMITED: "Signed in, but this account has used up its limit for now.",
  PROVIDER_CHECK_FAILED: "Signed in, but the provider did not answer the last check.",
  PROVIDER_CHECK_TIMED_OUT: "Signed in, but the last check got no answer in time.",
  CHECK_EXECUTION_FAILED: "Signed in, but the last check could not finish.",
  SMOKE_FAILED: "Signed in, but the last check failed.",
  CREDENTIAL_CHANGED: "Signed in. The login was renewed since the last live check.",
  CREDENTIAL_CHANGED_DURING_VERIFICATION: "The login was renewed during the check. Check again.",
  VERIFICATION_STALE: "Signed in. The last live answer is over 30 days old.",
  CLI_RUNTIME_UNAVAILABLE: "This CLI is not available on this server. Maintenance can repair it."
};

type Tone = "ok" | "ready" | "attention" | "muted";

function status(connection: SetupConnection): { label: string; tone: Tone } {
  if (connection.functionalState === "UNAVAILABLE") return { label: "Not installed", tone: "muted" };
  if (connection.reasonCode === "PLAN_REQUIRED") return { label: "Plan needed", tone: "attention" };
  if (connection.functionalState === "NEEDS_SETUP") return { label: "Sign in needed", tone: "attention" };
  switch (connection.liveVerificationState) {
    case "VERIFIED": return { label: "Working", tone: "ok" };
    case "QUOTA_LIMITED": return { label: "Limit reached", tone: "attention" };
    case "PROVIDER_FAILED":
    case "TIMED_OUT": return { label: "No answer", tone: "attention" };
    default: return { label: "Ready", tone: "ready" };
  }
}

/** True when the row belongs under "Needs attention". */
export function needsAttention(connection: SetupConnection): boolean {
  const { tone } = status(connection);
  return tone === "attention" || tone === "muted";
}

interface SetupConnectionCardProps {
  checking: boolean;
  connection: SetupConnection;
  events: SetupConnectionCheckEvent[];
  onCheck: () => void;
  onConnect: () => void;
  onOpenMaintenance?: () => void;
}

export function SetupConnectionCard({
  checking,
  connection,
  events,
  onCheck,
  onConnect,
  onOpenMaintenance
}: SetupConnectionCardProps) {
  const canConnect =
    connection.functionalState === "NEEDS_SETUP" &&
    connection.actions.includes("OPEN_LOGIN_PANE");
  const canCheck = !canConnect && connection.actions.includes("VERIFY");
  const canOpenMaintenance =
    connection.actions.includes("RUN_HOST_LAUNCHER") &&
    onOpenMaintenance;
  const { label, tone } = status(connection);
  const icon = cliRuntimePresentation(connection.id);
  const reason = connection.reasonCode
    ? reasonMessages[connection.reasonCode] ?? "This CLI needs attention before its next live check."
    : connection.verifiedAt
      ? `Answered a live check on ${formatAppDateTime(connection.verifiedAt)}.`
      : "Ready to use.";

  return (
    <article className="setup-connection-card" data-tone={tone}>
      <span className="setup-connection-icon" aria-hidden="true">
        {icon
          ? <img src={icon.iconSrc} alt="" data-cli-account-brand={icon.brand} draggable={false} />
          : <Terminal />}
      </span>
      <div className="setup-connection-copy">
        <h3>{connection.label}</h3>
        <span className="setup-connection-provider">{connection.providerName}</span>
        <p aria-live="polite">{checking ? `${events.at(-1)?.stage ?? "Starting the check"}…` : reason}</p>
      </div>
      <span className="setup-connection-status" data-checking={checking || undefined}>
        {checking ? <LoaderCircle className="is-spinning" aria-hidden="true" /> : null}
        {checking ? "Checking" : label}
      </span>
      <div className="setup-connection-actions">
        {canConnect ? (
          <button
            type="button"
            className="setup-connections-primary"
            disabled={checking}
            aria-label={`Connect ${connection.label}`}
            onClick={onConnect}
          >
            Sign in
          </button>
        ) : null}
        {canCheck ? (
          <button
            type="button"
            disabled={checking}
            aria-label={`Check live response for ${connection.label}`}
            onClick={onCheck}
          >
            Check
          </button>
        ) : null}
        {canOpenMaintenance ? (
          <button type="button" onClick={onOpenMaintenance}>
            Open maintenance
          </button>
        ) : null}
      </div>
    </article>
  );
}
