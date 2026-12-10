import { useEffect, useState } from "react";
import { api } from "../../api.js";

// A pane page's passkey answered by this PC's own Windows passkey (docs/plans/2026-12-07-pane-webauthn-bridge.md). Shown only in the
// Windows desktop app while the operator holds the browser in a handoff; the site named is the host's reading of the page, not the page's words.

type PasskeyBridge = (request: { origin: string; kind: "get" | "create"; options: Record<string, unknown> }) => Promise<{ credential: unknown } | { error: string }>;
type PendingPasskey = { requestId: string; origin: string; kind: "get" | "create" };

const desktopPasskey = (): PasskeyBridge | undefined =>
  typeof window === "undefined" ? undefined : (window as unknown as { spaceDesktop?: { passkey?: PasskeyBridge } }).spaceDesktop?.passkey;

export function BrowserPasskeyBridge({ paneId, t }: { paneId: string; t: (text: string, vars?: Record<string, string | number>) => string }) {
  const [pending, setPending] = useState<PendingPasskey | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const bridge = desktopPasskey();

  useEffect(() => {
    if (!bridge) return;
    let stopped = false;
    const read = () => api.browserPasskey(paneId).then((next) => { if (!stopped) setPending(next.request); }, () => undefined);
    void read();
    const interval = window.setInterval(() => void read(), 2_000);
    return () => { stopped = true; window.clearInterval(interval); };
  }, [paneId, bridge]);

  if (!bridge || !pending) return null;
  const site = new URL(pending.origin).host;

  const sendPasskey = async () => {
    setBusy(true);
    setResult(null);
    try {
      const request = await api.browserPasskeyOptions(paneId, pending.requestId);
      const answer = await bridge(request).catch(() => ({ error: "NotAllowedError" }));
      await api.browserPasskeyAnswer(paneId, pending.requestId, "credential" in answer ? { credential: answer.credential } : { error: answer.error });
      if ("error" in answer) setResult(t("The passkey was not used ({error}).", { error: answer.error }));
    } catch (error) {
      setResult(error instanceof Error ? error.message : t("The passkey could not be sent."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="browser-pane-notice" role="alertdialog" aria-live="assertive">
      <span>{result ?? t("{site} asks for a passkey.", { site })}</span>
      <button type="button" onClick={() => void sendPasskey()} disabled={busy}>{t("Use this PC's passkey")}</button>
    </div>
  );
}
