import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import type { SecurityHostView, SecuritySummary } from "./types.js";

const REACH_LABEL: Record<SecurityHostView["reach"], string> = { LOCAL: "This server", SSH: "SSH", PVE_SHELL: "Proxmox shell", QM_GUEST_EXEC: "Guest agent", PCT_EXEC: "Container exec", E2B: "E2B box", NONE: "Not reachable" };
const STATUS_LABEL: Record<SecurityHostView["status"], string> = { ACTIVE: "Running", STOPPED: "Stopped", UNREACHABLE: "Unreachable" };

/**
 * Hosts: every host the copilot knows, grouped by the Proxmox server it runs on, whether the copilot watches it, how it reaches it,
 * when it last looked and what waits there; and the feeds' state. Turning a server off turns off every guest on it.
 */
export function HostsTab({ hosts, summary, excludedHosts, onWatch }: { hosts: SecurityHostView[]; summary: SecuritySummary | null; excludedHosts: string[];
  onWatch: (hostId: string, watched: boolean) => void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const feeds = Object.entries(summary?.feeds ?? {});
  const serversOff = new Set(hosts.filter((host) => host.osFamily === "PROXMOX" && excludedHosts.includes(host.id)).map((host) => host.server ?? host.alias));
  const groups = [...new Set(hosts.map((host) => host.server ?? ""))].sort((a, b) => (a === "") === (b === "") ? a.localeCompare(b) : a === "" ? 1 : -1);
  return (
    <div className="sc-hosts" role="tabpanel" id="jc-panel-hosts" aria-labelledby="jc-tab-hosts">
      {summary ? <p className="jc-muted">{t("{inventoried} of {active} running hosts inventoried · {total} known", { inventoried: summary.hosts.inventoried, active: summary.hosts.active, total: summary.hosts.total })}</p> : null}
      {groups.map((server) => (
        <section key={server} className="sc-host-group" aria-label={server ? t("Server {server}", { server }) : t("Other hosts")}>
          <h4>{server ? t("Server {server}", { server }) : t("Other hosts")}</h4>
          <ul className="jc-list sc-host-list">
        {hosts.filter((host) => (host.server ?? "") === server).map((host) => {
          const serverOff = host.osFamily !== "PROXMOX" && !!host.server && serversOff.has(host.server);
          return (
          <li key={host.id} className="sc-host" data-status={host.status.toLowerCase()}>
            <div className="jc-row">
              <strong>{host.label}</strong>
              <span className={`jc-pill status-${host.status.toLowerCase()}`}>{t(STATUS_LABEL[host.status])}</span>
              {host.rebootRequired ? <span className="jc-pill sc-kev">{t("Reboot pending")}</span> : null}
            </div>
            <SpaceToggle label={t("Watched")} ariaLabel={t("Watch {host}", { host: host.label })} detail={serverOff ? t("Its server is turned off.") : undefined} checked={!serverOff && !excludedHosts.includes(host.id)} disabled={serverOff}
              onChange={(checked) => onWatch(host.id, checked)} />
            <p className="jc-muted">{[host.alias, t(REACH_LABEL[host.reach]), host.osFamily === "UNKNOWN" ? t("OS not read yet") : `${host.osFamily.toLowerCase()} ${host.osVersion}`,
              ...(host.osFamily === "WINDOWS" || host.osFamily === "MACOS" ? [t("listed only (not patched in this version)")] : [])].join(" · ")}</p>
            <p className="sc-host-line">{host.inventoryAt ? t("Inventory {time} · {packages} packages · {pending} security updates waiting · {findings} open findings", { time: new Date(host.inventoryAt).toLocaleString(), packages: host.packages, pending: host.pendingSecurity, findings: host.openFindings }) : t("Not inventoried yet")}</p>
            {host.note ? <p className="jc-muted">{host.note}</p> : null}
          </li>
          );
        })}
          </ul>
        </section>
      ))}
      {!hosts.length ? <p className="jc-muted jc-empty">{t("No hosts yet: the copilot discovers them on its first run.")}</p> : null}
      {feeds.length ? (
        <section className="jc-card" aria-label={t("Vulnerability feeds")}>
          <strong>{t("Feeds")}</strong>
          <ul className="sc-feeds">
            {feeds.map(([name, feed]) => (
              <li key={name}>{name.replace(/^news:/, "")}: {feed.lastError ? <span className="sc-feed-error">{feed.lastError}</span> : feed.lastOkAt ? t("read {time}", { time: new Date(feed.lastOkAt).toLocaleString() }) : t("not read yet")}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
