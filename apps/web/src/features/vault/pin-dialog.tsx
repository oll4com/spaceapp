import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { VaultPinStatus } from "../../live-api.js";
import { api } from "../../api.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton } from "../dock-kit/DockKit.js";
import { useUiText } from "../ui-language/ui-language.js";
import { pinErrorText, pinGrant } from "./pin-client.js";
import "./vault.css";

// The one place the protection PIN is typed. It has its own React root, so any request of any pane can open it (setPinPrompt in live-api.ts).

/** What each protected action does (apps/api/src/protected-actions.ts), in the words of the person it asks. */
export const PIN_ACTION_LABELS: Record<string, string> = {
  "room.delete": "Delete a room with everything in it",
  "room.media-clear": "Delete all media of a room",
  "room.agent-files-clear": "Delete all Agent Files of a room",
  "clipboard.clear": "Empty the clipboard",
  "tasks.clear": "Delete all tasks",
  "nous.irreversible-yes": "Allow what nothing can bring back",
  "terminal.open-root": "Open a root shell on the server",
  "host.root-session": "Let an agent work as root in this CLI ROOT pane for 15 minutes",
  "host.shell": "Run this command as root on the server",
  "host.vm-destroy": "Delete a virtual machine with its disks",
  "host.ct-destroy": "Delete a container with its disks",
  "host.vm-snapshot-delete": "Delete a virtual machine's snapshot",
  "host.ct-snapshot-delete": "Delete a container's snapshot",
  "host.volume-delete": "Delete a disk or a backup file",
  "host.site-remove": "Delete a site from Plesk",
  "host.subscription-remove": "Delete a subscription from Plesk",
  "host.database-remove": "Delete a database from Plesk",
  "host.hestia-site-remove": "Delete a site from Hestia with its mail and DNS",
  "host.hestia-database-remove": "Delete a database from Hestia",
  "host.hestia-user-remove": "Delete an account from Hestia with everything in it",
  "host.hestia-backup-delete": "Delete a backup from Hestia",
  "host.service-restart": "Restart a service on the server",
  "host.package-install": "Install a package on the server",
  "nous.messages-clear": "Delete the whole conversation with Nous",
  "shared-chat.clear": "Delete the whole shared chat",
  "streaming.memory-clear": "Delete the streaming bot's memory",
  "history.codex-purge": "Delete Codex history",
  "history.cli-sessions-purge": "Delete CLI sessions",
  "files.delete-recursive": "Delete a folder with everything in it",
  "site.take-down": "Take down a public site",
  "database.drop-table": "Delete a database table",
  "database.drop-column": "Delete a database column",
  "database.import-sql": "Run an SQL file on a database",
  "database.sql-write": "Run SQL that changes a database",
  "vault.items-delete": "Delete logins from the Vault",
  "vault.key-delete": "Delete a key from the Vault",
  "gateway.account-delete": "Delete a Space Gateway account",
  "account.delete": "Delete the account",
  "configuration.import": "Replace the configuration with an imported one",
  "transfer.switch": "Switch SpaceApp to another server"
};

type Ask = { title: string; target?: string | null; submit(pin: string): Promise<void>; close(): void };

export const PinInput = ({ label, value, onChange, autoFocus }: { label: string; value: string; onChange(value: string): void; autoFocus?: boolean }) =>
  <label>{label}<input className="vault-pin" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" maxLength={6} required autoFocus={autoFocus}
    value={value} onChange={(event) => onChange(event.target.value.replace(/\D/g, ""))} /></label>;

function PinDialog({ title, target, submit, close }: Ask) {
  const t = useUiText();
  const ref = useRef<HTMLDialogElement>(null);
  const ids = useId();
  const [pin, setPin] = useState("");
  const [status, setStatus] = useState<VaultPinStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const readStatus = () => api.vaultPinStatus().then(setStatus, () => undefined);
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.showModal?.();
    void readStatus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    try { await submit(pin); close(); } catch (cause) {
      setPin(""); setError(pinErrorText(cause)); setBusy(false);
      await readStatus();
    }
  };
  return <dialog ref={ref} className="dock-kit-confirm" aria-modal="true" aria-labelledby={`${ids}t`} aria-describedby={`${ids}d`}
    onCancel={(event) => { event.preventDefault(); if (!busy) close(); }} onKeyDown={(event) => event.stopPropagation()}>
    <form className="dock-kit-confirm-body vault-form" onSubmit={(event) => void send(event)}>
      <strong id={`${ids}t`} className="dock-kit-confirm-title">{t(title)}</strong>
      <div id={`${ids}d`} className="dock-kit-confirm-message">
        {target ? <pre className="vault-pin-target">{target}</pre> : null}
        <p>{t("Type your protection PIN to allow this once. Never give it to an agent or in a chat.")}</p>
      </div>
      <PinInput label={t("Protection PIN")} value={pin} onChange={setPin} autoFocus />
      <div role="alert">
        {error ? <p>{t(error)}</p> : null}
        {status?.lockedUntil ? <p>{t("Next try after {time}.", { time: formatUserTime(status.lockedUntil, { withDate: true }) })}</p>
          : status?.wrongTries ? <p>{t("Wrong tries: {count}. The fifth starts a wait of 15 minutes.", { count: status.wrongTries })}</p> : null}
      </div>
      <div className="dock-kit-confirm-actions">
        <DockButton onClick={close} disabled={busy}>{t("Cancel")}</DockButton>
        <DockButton type="submit" tone="danger" busy={busy} disabled={busy || pin.length !== 6 || Boolean(status?.lockedUntil)}>{t("Allow")}</DockButton>
      </div>
    </form>
  </dialog>;
}

let last: Promise<unknown> = Promise.resolve();
/** Opens the dialog, one at a time; settles when it closes. */
export function askPin(ask: Omit<Ask, "close">): Promise<void> {
  const open = () => new Promise<void>((resolve) => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    root.render(<PinDialog {...ask} close={() => { root.unmount(); host.remove(); resolve(); }} />);
  });
  const answer = last.then(open);
  last = answer;
  return answer;
}

/** What a held request names, as the person should check it: the SQL, the folder, how many, or the id in its address. */
function targetOf(url: string, body: unknown): string | null {
  const { sql, path, ids } = (body ?? {}) as { sql?: unknown; path?: unknown; ids?: unknown };
  if (typeof sql === "string") return sql;
  if (typeof path === "string") return path;
  if (Array.isArray(ids)) return `×${ids.length}`;
  return decodeURIComponent(new URL(url, window.location.origin).pathname);
}

/** The grant header for a request the API held with PIN_REQUIRED, or null when the person cancels. */
export async function grantWithPin(held: { action: string; target?: string; targets?: string[]; method: string; url: string; body: unknown }): Promise<string | null> {
  const request = { ...held, body: typeof held.body === "string" ? JSON.parse(held.body) as unknown : undefined };
  let grant: string | null = null;
  await askPin({ title: PIN_ACTION_LABELS[held.action] ?? held.action, // Named targets are sealed as they are, so they are also what the person reads.
    target: held.targets?.join("\n") ?? held.target ?? targetOf(held.url, request.body), submit: async (pin) => { grant = await pinGrant(pin, request); } });
  return grant;
}
