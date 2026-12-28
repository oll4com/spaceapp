import { useEffect, useRef, useState } from "react";
import { BrowserCanvas, type BrowserCanvasHandle, type BrowserCanvasInput } from "../browser-pane/BrowserCanvas.js";
import { browserGateway } from "../../runtime/SpaceRuntime.js";
import { errorText, type SpaceGatewayClient } from "./gateway-client.js";

const DEFAULT_VIEWPORT = { width: 1024, height: 768 };

export function GatewayAccountVerifyBrowser({ accountId, accountName, client, onCompleted, onClose }: {
  accountId: string;
  accountName: string;
  client: SpaceGatewayClient;
  onCompleted: (message: string) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<{
    phase: "starting" | "ready" | "fallback" | "error";
    verifyId?: string;
    token?: string;
    viewport?: { width: number; height: number };
    currentUrl?: string | null;
    validationUrl?: string | null;
    message?: string | null;
  }>({ phase: "starting" });
  const canvasRef = useRef<BrowserCanvasHandle | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const verifyIdRef = useRef<string | null>(null);
  const completedRef = useRef(false);
  const onCompletedRef = useRef(onCompleted);
  onCompletedRef.current = onCompleted;

  useEffect(() => {
    let disposed = false;
    completedRef.current = false;
    verifyIdRef.current = null;
    setState({ phase: "starting" });

    void (async () => {
      if (!client.startAccountVerify) {
        setState({ phase: "error", message: "Browser verification is unavailable." });
        return;
      }
      const started = await client.startAccountVerify(accountId);
      if (disposed) {
        if (started.verifyId) void client.stopAccountVerify?.(started.verifyId, false).catch(() => undefined);
        return;
      }
      if (started.status === "ALREADY_VERIFIED") {
        completedRef.current = true;
        onCompletedRef.current(`${accountName} is verified and active.`);
        return;
      }
      if (started.status === "NO_VALIDATION_URL" || started.status === "BROWSER_UNAVAILABLE") {
        setState({ phase: "fallback", validationUrl: started.validationUrl ?? null, message: started.message ?? null });
        return;
      }
      if (!started.verifyId || !started.token) {
        setState({ phase: "error", message: "Could not start the verification browser." });
        return;
      }
      verifyIdRef.current = started.verifyId;
      setState({
        phase: "ready",
        verifyId: started.verifyId,
        token: started.token,
        viewport: started.viewport ?? DEFAULT_VIEWPORT,
        currentUrl: started.currentUrl ?? started.validationUrl ?? null,
        validationUrl: started.validationUrl ?? null
      });
    })().catch((reason) => {
      if (!disposed) setState({ phase: "error", message: errorText(reason, "Could not start browser verification.") });
    });

    return () => {
      disposed = true;
      const activeId = verifyIdRef.current;
      verifyIdRef.current = null;
      if (activeId && !completedRef.current) {
        void client.stopAccountVerify?.(activeId, false).catch(() => undefined);
      }
    };
  }, [accountId, accountName, client]);

  useEffect(() => {
    if (state.phase !== "ready" || !state.verifyId || !state.token) return undefined;
    const verifyId = state.verifyId;
    const streamUrl = client.accountVerifyStreamUrl?.(verifyId, state.token) ?? null;
    if (!streamUrl) return undefined;

    let disposed = false;
    const socket = browserGateway.connect(streamUrl);
    socketRef.current = socket;
    socket.binaryType = "blob";

    socket.addEventListener("message", (event) => {
      if (disposed) return;
      if (event.data instanceof Blob) {
        canvasRef.current?.present(event.data, new Date().toISOString(), state.viewport ?? DEFAULT_VIEWPORT);
        return;
      }
      try {
        const payload = JSON.parse(String(event.data)) as { type?: string; currentUrl?: string; message?: string; ok?: boolean };
        if (payload.type === "status" && typeof payload.currentUrl === "string") {
          setState((prev) => ({ ...prev, currentUrl: payload.currentUrl }));
        } else if (payload.type === "completed") {
          completedRef.current = true;
          onCompletedRef.current(`${accountName} verification completed.`);
        } else if (payload.type === "inputAck" && payload.ok === false && payload.message) {
          setState((prev) => ({ ...prev, message: payload.message ?? null }));
        }
      } catch {
        // ignore malformed control frame
      }
    });

    const fallbackPoll = window.setInterval(() => {
      if (disposed || completedRef.current) return;
      void client.accountVerifyStatus?.(verifyId).then((status) => {
        if (disposed || completedRef.current) return;
        if (status.completed) {
          completedRef.current = true;
          onCompletedRef.current(`${accountName} verification completed.`);
        } else if (status.currentUrl) {
          setState((prev) => ({ ...prev, currentUrl: status.currentUrl }));
        }
      }).catch(() => undefined);
    }, 3000);

    return () => {
      disposed = true;
      window.clearInterval(fallbackPoll);
      socketRef.current = null;
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
    };
  }, [state.phase, state.verifyId, state.token, state.viewport, accountName, client]);

  function sendInput(input: BrowserCanvasInput) {
    const verifyId = state.verifyId;
    if (!verifyId) return;
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "input", requestId: crypto.randomUUID(), input }));
      return;
    }
    void client.sendAccountVerifyInput?.(verifyId, input).catch(() => undefined);
  }

  async function finishAndRefresh() {
    const verifyId = verifyIdRef.current;
    completedRef.current = true;
    verifyIdRef.current = null;
    if (verifyId) await client.stopAccountVerify?.(verifyId, true).catch(() => undefined);
    onCompleted(`${accountName} verification checked.`);
  }

  return (
    <section className="gw-verify-box" aria-label={`Verify ${accountName}`}>
      <div className="gw-verify-head">
        <div>
          <strong>Google account verification</strong>
          <span className="space-gateway-note">
            {state.phase === "starting" ? "Opening verification browser…"
              : state.phase === "ready" ? (state.currentUrl ?? "Complete Google's verification below.")
                : "Complete verification in Google's sign-in page, then click Refresh usage."}
          </span>
        </div>
        <div className="space-gateway-toolbar">
          {state.phase === "ready" ? (
            <button type="button" className="space-gateway-button primary" onClick={() => void finishAndRefresh()}>
              I finished verifying
            </button>
          ) : null}
          <button type="button" className="space-gateway-button" onClick={onClose}>Close</button>
        </div>
      </div>

      {state.phase === "error" ? <p className="space-gateway-alert" role="alert">{state.message}</p> : null}

      {state.phase === "fallback" ? (
        <div className="space-gateway-signin">
          <span>
            {state.validationUrl
              ? <>Browser stream is unavailable on this instance. Open <a href={state.validationUrl} target="_blank" rel="noreferrer">Google verification link</a>, complete verification, then click Refresh usage.</>
              : "Google did not return a direct verification link right now. Sign in at accounts.google.com with this account, then click Refresh usage."}
          </span>
        </div>
      ) : null}

      {state.phase === "ready" ? (
        <div className="gw-verify-canvas">
          <BrowserCanvas
            ref={canvasRef}
            ariaLabel={`${accountName} verification browser`}
            viewportSize={state.viewport ?? DEFAULT_VIEWPORT}
            interactive
            onInput={sendInput}
          />
        </div>
      ) : null}
    </section>
  );
}
