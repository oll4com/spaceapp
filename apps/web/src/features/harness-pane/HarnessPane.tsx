import { usePanePolling } from "../../use-pane-polling.js";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Pane } from "@space/contracts";
import { api } from "../../api.js";
import { recordLifecycleDebugEvent } from "../../lifecycle-debug.js";

interface HarnessPaneProps {
  pane: Pane;
  workspaceTextSize: number;
  isVisible?: boolean;
}

export function HarnessPane({ pane, workspaceTextSize, isVisible = true }: HarnessPaneProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const readSelectedSessionRef = useRef<(() => void) | null>(null);
  const [health, setHealth] = useState<{ ok: boolean; status: number } | null>(
    null,
  );
  const [checking, setChecking] = useState(true);
  const [frameRevision, setFrameRevision] = useState(0);

  useEffect(() => {
    const paneSessionId = `space-pane-${pane.id.slice(5)}`;
    let confirmed = pane.taskMetadata?.harnessSessionId ?? paneSessionId,
      pending: string | null = null,
      // The API refused this id (409); only a fresh pick from the frame tries it again, not the 15s timer.
      rejected: string | null = null,
      running = false,
      cancelled = false;
    async function flush() {
      if (running || cancelled) return;
      running = true;
      try {
        while (pending && !cancelled) {
          const selected = pending;
          pending = null;
          if (selected === confirmed) continue;
          try {
            await api.bindHarnessTitleSession(pane.id, selected);
            confirmed = selected;
          } catch (error) {
            if ((error as { status?: number }).status === 409) rejected = selected;
            break;
          }
        }
      } finally {
        running = false;
      }
    }
    function select(sessionId: unknown, fromFrame = false) {
      if (
        typeof sessionId !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,199}$/.test(sessionId) ||
        (!fromFrame && sessionId === rejected)
      )
        return;
      pending = sessionId;
      void flush();
    }
    function readSelected() {
      try {
        select(
          JSON.parse(
            iframeRef.current?.contentWindow?.localStorage.getItem(
              "dsh.sessions.current",
            ) ?? "null",
          )?.sessionId,
        );
      } catch { /* frame not ready or cross-origin: nothing selected yet */ }
    }
    function onMessage(event: MessageEvent) {
      if (
        event.origin !== window.location.origin ||
        event.source !== iframeRef.current?.contentWindow ||
        event.data?.type !== "space:harness-session" ||
        event.data.paneSessionId !== paneSessionId
      )
        return;
      select(event.data.sessionId, true);
    }
    readSelectedSessionRef.current = readSelected;
    window.addEventListener("message", onMessage);
    // Reconcile after an API reconnect; unchanged selection makes no request.
    const timer = window.setInterval(readSelected, 15000);
    return () => {
      cancelled = true;
      readSelectedSessionRef.current = null;
      window.clearInterval(timer);
      window.removeEventListener("message", onMessage);
    };
  }, [pane.id]);

  useEffect(() => {
    recordLifecycleDebugEvent({
      type: "component_mounted",
      scope: "HarnessPane",
      detail: `pane=${pane.title}`,
      paneId: pane.id,
      paneMode: pane.mode,
    });
    return () => {
      recordLifecycleDebugEvent({
        type: "component_unmounted",
        scope: "HarnessPane",
        detail: `pane=${pane.title}`,
        paneId: pane.id,
        paneMode: pane.mode,
      });
    };
  }, [pane.id, pane.mode, pane.title]);

  usePanePolling(async (signal) => {
    setChecking(true);
    try {
      const result = await api.harnessHealth();
      if (!signal.aborted) setHealth({ ok: result.ok, status: result.status });
    } catch {
      if (!signal.aborted) setHealth({ ok: false, status: 0 });
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  }, 15_000, isVisible && !pane.isMinimized);

  useEffect(
    () => () => {
      if (watchdogRef.current !== null)
        window.clearTimeout(watchdogRef.current);
    },
    [],
  );

  function handleFrameLoad() {
    readSelectedSessionRef.current?.();
    if (watchdogRef.current !== null) window.clearTimeout(watchdogRef.current);
    watchdogRef.current = window.setTimeout(() => {
      const frameWindow = iframeRef.current?.contentWindow as
        | (Window & {
            __ModuleLoader__?: { mode?: string };
            __SPACE_HARNESS_DEBUG__?: { failedResources?: string[]; errors?: unknown[] };
          })
        | null;
      const frameDocument = iframeRef.current?.contentDocument;
      const loaderLive = frameWindow?.__ModuleLoader__?.mode === "live";
      const loadingPlugins =
        frameDocument?.body?.innerText.includes("Loading plugins...") === true;
      const hasFailedResources =
        (frameWindow?.__SPACE_HARNESS_DEBUG__?.failedResources?.length ?? 0) > 0;
      if (((!loaderLive && loadingPlugins) || hasFailedResources) && frameRevision < 3) {
        setFrameRevision((revision) => revision + 1);
      }
    }, 10_000);
  }

  const healthy = health?.ok === true;

  return (
    <section
      className="harness-pane"
      aria-label={`Native harness ${pane.title}`}
      data-harness-pane-id={pane.id}
      data-harness-health={healthy ? "ok" : "down"}
      data-workspace-text-size={workspaceTextSize}
      style={
        {
          "--harness-workspace-text-size": `${workspaceTextSize}px`,
        } as CSSProperties
      }
    >
      {!healthy ? (
        <div className="pane-copy harness-pane-status" role="status">
          <span className={`pill ${checking ? "pending" : "down"}`}>
            {checking ? "Checking" : "Unavailable"}
          </span>
          <p>
            {checking
              ? "Checking Harness upstream…"
              : health?.status === 404
                ? "The Harness pane is disabled."
                : "The Harness upstream is unreachable. Start the Harness service to continue."}
          </p>
        </div>
      ) : (
        <iframe
          key={frameRevision}
          ref={iframeRef}
          className="harness-pane-frame"
          title={`Harness ${pane.title}`}
          src={`${api.harnessUrl}?spacePane=${encodeURIComponent(pane.id)}&frame=${frameRevision}`}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
          onLoad={handleFrameLoad}
        />
      )}
    </section>
  );
}
