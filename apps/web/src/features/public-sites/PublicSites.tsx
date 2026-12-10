import { useCallback, useEffect, useState } from "react";
import { api } from "../../api.js";
import type { PublicSiteView } from "../../live-api.js";
import { DockButton } from "../dock-kit/DockKit.js";
import { Clock, Globe, Trash2 } from "../ui-theme/app-icons.js";
import "../agent-files/sign-dialog.css";

const STATUS: Record<PublicSiteView["status"], string> = { PENDING: "Waiting for your approval", LIVE: "Live", EXPIRED: "Expired", DELETED: "Taken down" };

/** Agent-published static sites (plan coWUp-NOwDb6 step 10) in Agent Files: open, Extend 30 days, or Take down (410 at once). */
export function PublicSites({ refreshKey }: { refreshKey?: string | null }) {
  const [sites, setSites] = useState<PublicSiteView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { api.publicSites().then(({ sites: all }) => setSites(all), () => undefined); }, []);
  useEffect(load, [load, refreshKey]);
  const act = async (site: PublicSiteView, run: (id: string) => Promise<unknown>) => {
    setBusy(site.id);
    setError(null);
    try { await run(site.id); load(); } catch (failure) { setError(failure instanceof Error ? failure.message : "The change failed."); } finally { setBusy(null); }
  };
  if (!sites.length) return null;
  const open = sites.filter((site) => site.status === "PENDING" || site.status === "LIVE");
  return (
    <section className="sign-requests" aria-label="Public sites">
      <h3 className="sign-requests-title">Public sites · {open.length} open</h3>
      {error ? <p role="alert" className="dock-kit-meta-text">{error}</p> : null}
      {sites.map((site) => (
        <div key={site.id} className="sign-request">
          <div className="sign-request-text">
            <strong title={site.title}>{site.title}</strong>
            <span className="dock-kit-meta-text">
              {site.status === "LIVE" ? <a href={site.url} target="_blank" rel="noopener noreferrer">{site.url}</a> : site.url}
              {" · "}{STATUS[site.status]}{site.status === "PENDING" || site.status === "LIVE" ? ` · expires ${new Date(site.expiresAt).toLocaleDateString()}` : ""}
              {` · ${site.fileCount} file${site.fileCount === 1 ? "" : "s"}`}
            </span>
          </div>
          {site.status === "PENDING" || site.status === "LIVE" ? (
            <div className="sign-request-actions">
              <DockButton icon={Clock} busy={busy === site.id} disabled={busy !== null} onClick={() => void act(site, api.extendPublicSite)}>Extend</DockButton>
              <DockButton icon={Trash2} tone="danger" busy={busy === site.id} disabled={busy !== null}
                onClick={() => { if (window.confirm(`Take down ${site.url}? It answers 410 at once and its files are deleted.`)) void act(site, api.takeDownPublicSite); }}>Take down</DockButton>
            </div>
          ) : null}
        </div>
      ))}
      <span className="dock-kit-meta-text"><Globe aria-hidden="true" size={12} /> Public to anyone with the link, without Space cookies or access to Space.</span>
    </section>
  );
}
