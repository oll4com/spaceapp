import { randomBytes } from "node:crypto";
import { uiLanguageOf, type UiLanguage } from "@space/contracts";

// Pane pages get WebAuthn.enable {enableUI:false} and no authenticator (4/12, ID.me), so a passkey request never settles on its own
// (operator nous_msg:ab87439e, facebook.com/auth_platform/passkey spun 4 times): the page-world wrapper reports it and offers Cancel.

/** A pending passkey request of a pane page: only its origin, kind and start, never the challenge or credential ids. */
export interface WebAuthnPending { origin: string; kind: "get" | "create"; since: string }
export interface WebAuthnReport { id: number; kind: "get" | "create"; state: "start" | "settled" | "cancelled" }

/** Names of the binding and the page global, random per browser host so a page cannot count on them. */
export function webAuthnNames(suffix = randomBytes(6).toString("hex")) {
  return { binding: `__spaceWebAuthn_${suffix}`, key: `__spaceWebAuthnUi_${suffix}` };
}

const TEXT: Record<UiLanguage, { message: string; cancel: string }> = {
  en: { message: "The page is waiting for a passkey on your device; Space cannot reach it from here.", cancel: "Cancel" },
  el: { message: "Η σελίδα περιμένει passkey στη συσκευή σας· το Space δεν μπορεί να το φτάσει από εδώ.", cancel: "Ακύρωση" }
};
export const webAuthnText = (settings: Parameters<typeof uiLanguageOf>[0]) => TEXT[uiLanguageOf(settings)];

/** What the owning agent reads in its next browser action's result while the request is open. */
export const webAuthnAgentNote = (pending: WebAuthnPending) =>
  `Space: the page ${pending.origin} has waited since ${pending.since} for a passkey (navigator.credentials.${pending.kind}); Space cannot answer it from this browser. `
  + "Stop waiting: press the page's Cancel button in the passkey notice (the page then offers another way), or pick another sign-in method (password, code).";

/** The binding's payload, untrusted (any script of the page can call the binding). */
export function parseWebAuthnReport(payload: unknown): WebAuthnReport | null {
  if (typeof payload !== "string" || payload.length > 200) return null;
  try {
    const value = JSON.parse(payload) as Partial<WebAuthnReport>;
    if (!Number.isSafeInteger(value.id) || (value.kind !== "get" && value.kind !== "create")) return null;
    if (value.state !== "start" && value.state !== "settled" && value.state !== "cancelled") return null;
    return { id: value.id!, kind: value.kind, state: value.state };
  } catch { return null; }
}

/** The expression that shows the notice in the frame that asked (the host knows the operator's language, the page does not). */
export const webAuthnShowExpression = (key: string, text: { message: string; cancel: string }) =>
  `globalThis[${JSON.stringify(key)}]?.show(${JSON.stringify(text.message)}, ${JSON.stringify(text.cancel)})`;

/**
 * Page-world script (Page.addScriptToEvaluateOnNewDocument, main world): wraps navigator.credentials.get/create, reports start and
 * settle through the binding, and while a request is open shows a notice whose Cancel rejects it with NotAllowedError, as a user's
 * cancel does. A conditional (autofill) request waits by design and is left alone.
 */
export function webAuthnPageScript(names: { binding: string; key: string }): string {
  return `(() => {
  const KEY = ${JSON.stringify(names.key)}, BINDING = ${JSON.stringify(names.binding)};
  const proto = globalThis.CredentialsContainer && CredentialsContainer.prototype;
  if (!proto || globalThis[KEY]) return;
  const report = (message) => { try { globalThis[BINDING] && globalThis[BINDING](JSON.stringify(message)); } catch {} };
  const pending = new Map();
  let next = 0, text = null, host = null;
  const render = () => {
    if (!pending.size || !text) { if (host) host.remove(); host = null; return; }
    if (host && host.isConnected) return;
    host = document.createElement("space-passkey-notice");
    const root = host.attachShadow({ mode: "closed" });
    const box = document.createElement("div");
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-live", "assertive");
    box.setAttribute("aria-label", text.message);
    box.style.cssText = "position:fixed;z-index:2147483647;top:16px;left:50%;transform:translateX(-50%);max-width:min(560px,calc(100vw - 32px));"
      + "display:flex;gap:12px;align-items:center;padding:12px 16px;border-radius:10px;background:#1f2937;color:#f9fafb;"
      + "font:14px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35)";
    const line = document.createElement("span");
    line.textContent = text.message;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text.cancel;
    button.style.cssText = "flex:none;padding:6px 14px;border-radius:6px;border:1px solid #f9fafb;background:transparent;color:inherit;font:inherit;cursor:pointer";
    button.addEventListener("click", () => { for (const cancel of [...pending.values()]) cancel(); });
    box.append(line, button);
    root.append(box);
    (document.body || document.documentElement).append(host);
    button.focus();
  };
  Object.defineProperty(globalThis, KEY, { value: { show(message, cancel) { text = { message, cancel }; render(); } } });
  const wrap = (kind, original) => function (options) {
    if (!options || !options.publicKey || options.mediation === "conditional" || (options.signal && options.signal.aborted)) return original.call(this, options);
    const id = ++next, controller = new AbortController();
    if (options.signal) options.signal.addEventListener("abort", () => controller.abort(options.signal.reason), { once: true });
    const settle = (state) => { if (pending.delete(id)) { report({ id, kind, state }); render(); } };
    let rejectCancel;
    const cancelled = new Promise((_, reject) => { rejectCancel = reject; });
    pending.set(id, () => {
      settle("cancelled");
      rejectCancel(new DOMException("The operation either timed out or was not allowed.", "NotAllowedError"));
      controller.abort();
    });
    report({ id, kind, state: "start" });
    return Promise.race([original.call(this, { ...options, signal: controller.signal }), cancelled])
      .then((value) => { settle("settled"); return value; }, (error) => { settle("settled"); throw error; });
  };
  for (const kind of ["get", "create"]) {
    const original = proto[kind];
    if (typeof original === "function") Object.defineProperty(proto, kind, { value: wrap(kind, original), writable: true, configurable: true });
  }
})();`;
}
