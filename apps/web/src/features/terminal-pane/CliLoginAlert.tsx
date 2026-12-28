import { useState } from "react";
import { canStartAgentRuntimeLogin, type AgentRuntime, type Pane, type PaneCliSessionResponse } from "@space/contracts";
import { api } from "../../api.js";

/** The bar of a CLI that needs a login; operator-approved 2026-12-23: a failed or expired login starts again in its own pane. */
export function CliLoginAlert({ pane, runtime, canLogIn, onSession, onError }: {
  pane: Pane;
  runtime: AgentRuntime;
  /** False while the pane still runs a CLI session or only observes. */
  canLogIn: boolean;
  onSession: (session: PaneCliSessionResponse) => void;
  onError: (message: string | null) => void;
}) {
  const [pending, setPending] = useState(false);
  const showLogin = canLogIn && pane.mode === "TERMINAL" && canStartAgentRuntimeLogin(runtime);

  async function logIn() {
    setPending(true);
    onError(null);
    try {
      onSession((await api.cliLogin(pane.roomId, runtime.id, pane.id)).session);
    } catch (err) {
      onError(err instanceof Error ? err.message : "CLI login could not start");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={showLogin ? "terminal-alert has-action" : "terminal-alert"} role="status">
      <div className="terminal-alert-head">
        <span>{runtime.statusReason}</span>
        {showLogin ? (
          <button type="button" className="terminal-alert-action" disabled={pending} onClick={() => void logIn()}>
            Log in again
          </button>
        ) : null}
      </div>
    </div>
  );
}
