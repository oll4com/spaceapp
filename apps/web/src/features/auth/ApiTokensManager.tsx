import { useEffect, useState } from "react";
import { api, type UserApiToken } from "../../api.js";
import { SPACE_CLIPBOARD_CAPTURE_OPT_OUT_ATTRIBUTE } from "../clipboard-dock/clipboard-events.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { SettingsLabel } from "../settings/SettingsLabel.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";

const WRAP = { display: "flex", flexWrap: "wrap", gap: "0.5rem 0.75rem", alignItems: "center" } as const;
const day = (value: string) => new Date(value).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

/**
 * Settings > Account > API tokens (plan clipboard:DoAIw4vesYt7 step 2): personal tokens for spaceapp-mcp and scripts. Every token reads
 * rooms, panes and their status; sending prompts is a separate opt-in (operator decision 71936). The token is shown once, kept out of
 * the Space clipboard and masked in agents' pictures. Hidden where the server refuses the list (an agent or proof session).
 */
export function ApiTokensManager() {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [tokens, setTokens] = useState<UserApiToken[] | null>(null);
  const [hidden, setHidden] = useState(false);
  const [name, setName] = useState("");
  const [sendPrompt, setSendPrompt] = useState(false);
  const [days, setDays] = useState<30 | 90 | 365>(90);
  const [created, setCreated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    void Promise.resolve().then(() => api.listApiTokens()).then((result) => { if (!disposed) setTokens(result.tokens); }, () => { if (!disposed) setHidden(true); });
    return () => { disposed = true; };
  }, []);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : t("That did not work.")); } finally { setBusy(false); }
  }
  const create = () => run(async () => {
    const result = await api.createApiToken({ name: name.trim(), sendPrompt, expiresInDays: days });
    setTokens((current) => [result.apiToken, ...(current ?? [])]);
    setCreated(result.token);
    setName("");
    setSendPrompt(false);
  });
  const revoke = (entry: UserApiToken) => run(async () => {
    if (!window.confirm(t("Revoke {name}? Anything using it stops working at once.", { name: entry.name }))) return;
    await api.revokeApiToken(entry.id);
    setTokens((current) => (current ?? []).filter((item) => item.id !== entry.id));
  });

  if (hidden) return null;
  return <section aria-label={t("API tokens")} className="google-accounts-manager" {...{ [SPACE_CLIPBOARD_CAPTURE_OPT_OUT_ATTRIBUTE]: "off" }}>
    <div className="settings-flat-row" style={{ gridTemplateColumns: "1fr" }}>
      <SettingsLabel label="API tokens" help="Personal tokens for the SpaceApp MCP server (npx spaceapp-mcp) and your scripts. A token reads your rooms, panes and their status. It acts as you, so keep it secret and revoke it when you no longer use it." />
    </div>
    <form onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <div className="settings-flat-row" style={WRAP}>
        <label className="settings-flat-row-copy" style={{ flex: "1 1 14rem" }}><small>{t("Token name")}</small>
          <input autoComplete="off" maxLength={80} placeholder={t("e.g. Claude Code on my laptop")} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label className="settings-flat-row-copy" style={{ flex: "0 1 10rem" }}><small>{t("Expires after")}</small>
          <select value={days} onChange={(event) => setDays(Number(event.target.value) as 30 | 90 | 365)}>
            {([30, 90, 365] as const).map((value) => <option key={value} value={value}>{t("{days} days", { days: value })}</option>)}
          </select></label>
        <SpaceToggle checked={sendPrompt} onChange={setSendPrompt} label={t("Allow sending prompts to agent panes")}
          help="Off by default. With it on, the token can type prompts into your agent panes and send messages to Nous, and those agents run commands on this server. Turn it on only for a client you trust as much as yourself." />
      </div>
      <div className="settings-flat-actions">
        <button type="submit" className="button" disabled={busy || !name.trim()}>{t("Create token")}</button>
      </div>
    </form>
    {created ? <div className="settings-flat-row" style={WRAP} role="status">
      <label className="settings-flat-row-copy" style={{ flex: "1 1 100%" }}><small>{t("Copy it now: SpaceApp shows this token only once.")}</small>
        <input readOnly data-sensitive-masked="pairing" spellCheck={false} value={created} onFocus={(event) => event.target.select()} /></label>
      <button type="button" className="button" onClick={() => void navigator.clipboard?.writeText(created)}>{t("Copy")}</button>
      <button type="button" className="button" onClick={() => setCreated(null)}>{t("Done")}</button>
    </div> : null}
    {tokens !== null && tokens.length === 0 ? <p className="settings-flat-note">{t("No API token yet.")}</p> : null}
    {(tokens ?? []).map((entry) => <div key={entry.id} className="settings-flat-row" style={WRAP}>
      <span className="settings-flat-row-copy" style={{ flex: "1 1 14rem", minWidth: 0 }}>
        <strong>{entry.name}</strong>
        <small>{entry.scopes.includes("send_prompt") ? t("reads and sends prompts") : t("reads only")} · {t("created {when}", { when: day(entry.createdAt) })} · {t("expires {when}", { when: day(entry.expiresAt) })} · {entry.lastUsedAt ? t("last used {when}", { when: day(entry.lastUsedAt) }) : t("never used")}</small>
      </span>
      <button type="button" className="button" disabled={busy} aria-label={`${t("Revoke")} ${entry.name}`} onClick={() => void revoke(entry)}>{t("Revoke")}</button>
    </div>)}
    {error ? <p className="settings-flat-note" role="alert">{error}</p> : null}
  </section>;
}
