import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../../api.js";
import { useUiText } from "../ui-language/ui-language.js";
import type { UserMcpServer } from "./user-mcp-server.js";

/** The user's own MCP servers: added once here, reached by every CLI of their panes (space_user_mcp backend). */
export function UserMcpServers() {
  const t = useUiText();
  const [servers, setServers] = useState<UserMcpServer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => setServers((await api.userMcpServers()).servers), []);
  const failed = (err: unknown) => setError(err instanceof Error ? err.message : "The MCP servers could not be reached.");
  useEffect(() => { load().catch(failed); }, [load]);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try { const done = await action(); await load(); setMessage(done); return true; }
    catch (err) { failed(err); return false; }
    finally { setBusy(false); }
  }
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (field: string) => String(data.get(field) ?? "").trim();
    const added = await run(async () => {
      const { toolCount } = await api.addUserMcpServer({ name: text("name"), url: text("url"), ...(text("key") ? { key: text("key") } : {}) });
      return t("{name} added with {count} tools. Every agent can use it now.", { name: text("name"), count: toolCount });
    });
    if (added) form.reset();
  }

  return (
    <section className="user-mcp" aria-label={t("Your MCP servers")}>
      <div className="agent-capabilities-name">{t("Your MCP servers")}</div>
      <div className="agent-capabilities-note">{t("Add a server once and the agents of all your panes can use it. Its key stays encrypted on this server; agents never see it.")}</div>
      {error ? <div className="agent-capabilities-error" role="alert">{t(error)}</div> : null}
      {message ? <div className="agent-capabilities-note" role="status">{message}</div> : null}
      {servers?.length ? (
        <ul className="agent-capabilities-list">
          {servers.map((server) => (
            <li key={server.name} data-user-mcp={server.name}>
              <div className="agent-capabilities-main">
                <div className="agent-capabilities-name">{server.name}</div>
                <div className="agent-capabilities-description">{server.url}</div>
              </div>
              <button type="button" className="agent-capabilities-apply" disabled={busy} aria-label={t("Remove {name}", { name: server.name })}
                onClick={() => void run(async () => { await api.removeUserMcpServer(server.name); return t("{name} removed.", { name: server.name }); })}>
                {t("Remove")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="user-mcp-form" onSubmit={(event) => void add(event)}>
        <label>{t("Name")}<input name="name" required maxLength={80} pattern="[A-Za-z0-9][A-Za-z0-9_.\-]*" title={t("Letters, digits, dots and dashes")} autoComplete="off" /></label>
        <label>{t("Address")}<input name="url" type="url" required pattern="https://.*" placeholder="https://mcp.example.com/mcp" autoComplete="off" /></label>
        <label>{t("Key (optional)")}<input name="key" type="password" autoComplete="off" /></label>
        <button type="submit" className="agent-capabilities-apply" disabled={busy}>{t(busy ? "Connecting..." : "Add server")}</button>
      </form>
    </section>
  );
}
