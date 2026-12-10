import { useEffect, useState } from "react";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { SettingsLabel } from "./SettingsLabel.js";

export interface WebRelayStatus {
  state: "off" | "connecting" | "online" | "offline";
  host: string | null;
  certificateExpires: string | null;
}

/** Settings › Accounts & connections › Web relay: the web server's own status (`GET /web-relay/status`, apps/web/server.mjs). */
export function WebRelaySettingsCard() {
  const language = useUiLanguage();
  const t = (text: string) => uiText(language, text);
  const [status, setStatus] = useState<WebRelayStatus | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/web-relay/status", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() as Promise<WebRelayStatus> : Promise.reject(new Error(String(response.status)))))
      .then((next) => { if (live) setStatus(next); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const state = failed ? t("Unknown: this web server does not report it.")
    : !status ? t("Loading…")
    : status.state === "off" ? t("Off: reachable on your network only.")
    : status.state === "online" ? t("Online.")
    : status.state === "connecting" ? t("Connecting…")
    : t("Offline: reconnecting.");
  const url = status?.host ? `https://${status.host}` : null;
  return <section className="agent-settings-card settings-flat-card" aria-label={t("Web relay")}>
    <div className="settings-flat-row" style={{ gridTemplateColumns: "1fr" }}>
      <SettingsLabel label="Web relay" help="With SPACE_WEB_RELAY_URL set, this Space is reachable at its own https address through the SpaceApp relay, with no open port. The relay passes encrypted bytes only.">
        <span data-web-relay-state={failed ? "unknown" : status?.state ?? "loading"}>{state}</span>
      </SettingsLabel>
    </div>
    {url && status?.state === "online" && status.certificateExpires ? <p className="settings-flat-note">{t("Address:")} <a href={url} target="_blank" rel="noreferrer">{url}</a></p> : null}
    {status?.certificateExpires ? <p className="settings-flat-note">{t("Certificate valid until:")} {new Date(status.certificateExpires).toLocaleDateString()}</p> : null}
  </section>;
}
