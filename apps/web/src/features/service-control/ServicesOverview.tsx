import type { SystemServicesResponse } from "@space/contracts";
import { RefreshCw } from "../ui-theme/app-icons.js";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api.js";
import { formatAppDateTime } from "../date-time-settings/date-time-settings.js";
import { formatRelativeTime } from "./service-time.js";
import type { SystemServicesClient } from "./SystemServicesDialog.js";
import "./services-overview.css";

/** What the operator knows each part of Space by; a unit this server does not have is left out. */
const MAIN_SERVICES: ReadonlyArray<readonly [unit: string, label: string, detail: string]> = [
  ["space-web.service", "Web app", "The pages you open"],
  ["space-api.service", "API", "Everything the app asks for"],
  ["space-worker.service", "Worker", "Background jobs"],
  ["codex-pane-host.service", "CLI panes", "Keeps CLI sessions running"],
  ["space-admin-pane-host.service", "Admin CLI panes", "Keeps root sessions running"],
  ["space-browser-host.service", "Browser panes", "Keeps browser sessions running"],
  ["space-gateway.service", "Space Gateway", "Shares the AI accounts"],
  ["space-opencode-shared.service", "OpenCode server", "Serves the OpenCode panes"],
  ["space-vault-broker.service", "Vault", "Fills passwords safely"]
];

/** Manage → Services: when each main part of Space last restarted, before any restart button. */
export function ServicesOverview({ client = api, onOpenAll }: { client?: SystemServicesClient; onOpenAll: () => void }) {
  const [snapshot, setSnapshot] = useState<SystemServicesResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSnapshot(await client.listSystemServices());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [client]);
  useEffect(() => { void load(); }, [load]);

  const units = new Map(snapshot?.units.map((unit) => [unit.unit, unit]));
  const rows = MAIN_SERVICES.flatMap(([id, label, detail]) => {
    const unit = units.get(id);
    return unit ? [{ unit, label, detail }] : [];
  });
  return (
    <section className="services-overview" aria-label="Last restarts">
      <header>
        <div>
          <h3>Last restarts</h3>
          <p>When each main service last started.</p>
        </div>
        <button type="button" aria-label="Refresh last restarts" title="Refresh" disabled={loading} onClick={() => void load()}>
          <RefreshCw className={loading ? "is-spinning" : undefined} aria-hidden="true" />
        </button>
      </header>
      {failed ? <p role="alert">The service list could not be read. Try Refresh.</p> : null}
      {!snapshot && !failed ? <p role="status">Reading services…</p> : null}
      {rows.length ? (
        <ul>
          {rows.map(({ unit, label, detail }) => {
            const running = unit.activeState === "active";
            return (
              <li key={unit.unit} data-running={running}>
                <span className="services-overview-name"><strong>{label}</strong><small title={unit.unit}>{detail}</small></span>
                <span className="services-overview-state">{running ? "Running" : unit.activeState}</span>
                {unit.lastStartedAt ? (
                  <time dateTime={unit.lastStartedAt}>
                    <strong>{formatRelativeTime(unit.lastStartedAt)}</strong>
                    <small>{formatAppDateTime(unit.lastStartedAt)}</small>
                  </time>
                ) : <span className="services-overview-unknown">Not known</span>}
              </li>
            );
          })}
        </ul>
      ) : null}
      {snapshot ? (
        <button type="button" className="services-overview-all" onClick={onOpenAll}>
          See all {snapshot.summary.services} services
        </button>
      ) : null}
    </section>
  );
}
