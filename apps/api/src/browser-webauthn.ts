import { randomBytes } from "node:crypto";
import { uiLanguageOf, type UiLanguage } from "@space/contracts";

// Pane pages get WebAuthn.enable {enableUI:false} and no authenticator (4/12, ID.me), so a passkey request never settles on its own
// (operator nous_msg:ab87439e, facebook.com/auth_platform/passkey spun 4 times): the page-world wrapper reports it and offers Cancel.

/** A pending passkey request of a pane page: only its origin, kind and start, never the challenge or credential ids. */
export interface WebAuthnPending { origin: string; kind: "get" | "create"; since: string; top?: boolean; requestId?: string; optionsAt?: number }

// The bridge to the operator's own device (docs/plans/2026-12-07-pane-webauthn-bridge.md): options out once, the answer within 120 s.
export const WEBAUTHN_BRIDGE_MS = 120_000;
const MAX_BRIDGE_JSON_CHARS = 64_000;
export type WebAuthnBridgeInput = { op: "status" } | { op: "options"; requestId: string } | { op: "answer"; requestId: string; credential?: unknown; error?: string };

const jsonObject = (value: unknown, text = typeof value === "string" ? value : JSON.stringify(value ?? null)): Record<string, unknown> | null => {
  if (text.length > MAX_BRIDGE_JSON_CHARS) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
};
/** The page's options as JSON text (untrusted: any page script runs in that world): an object with a challenge, bounded. */
export const parseBridgedOptions = (value: unknown) => {
  const options = typeof value === "string" ? jsonObject(value) : null;
  return options && typeof options.challenge === "string" ? options : null;
};
/** The desktop's credential JSON (PublicKeyCredential.toJSON()): an id and a response object, bounded. */
export const parseBridgedCredential = (value: unknown) => {
  const credential = value && typeof value === "object" ? jsonObject(value) : null;
  return credential && typeof credential.id === "string" && credential.response && typeof credential.response === "object" ? credential : null;
};
/** The error names navigator.credentials gives a page (WebAuthn Level 3) and the bridge's own timeout; only these reach the page. */
const WEBAUTHN_ERRORS = new Set(["AbortError", "ConstraintError", "DataError", "EncodingError", "InvalidStateError", "NotAllowedError", "NotReadableError", "NotSupportedError",
  "OperationError", "SecurityError", "TimeoutError", "TypeError", "UnknownError"]);
export const bridgedErrorName = (value: unknown) => typeof value === "string" && WEBAUTHN_ERRORS.has(value) ? value : "NotAllowedError";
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

/** The note joins a result's text, except where the text is JSON a reader parses (select_state, masked_screenshot); a 500 on 14/12. */
export const withWebAuthnNote = (type: string, text: string | null, pending: WebAuthnPending | undefined) =>
  !pending || type === "select_state" || type === "masked_screenshot" ? text : text ? `${webAuthnAgentNote(pending)}\n\n${text}` : webAuthnAgentNote(pending);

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
 * cancel does. Chrome gets the request only at the host's show(), sent after its WebAuthn.enable (a CDP session that left the page had
 * turned it off, 23/12). A conditional (autofill) request waits by design and is left alone.
 */
export function webAuthnPageScript(names: { binding: string; key: string }): string {
  return `(() => {
  const KEY = ${JSON.stringify(names.key)}, BINDING = ${JSON.stringify(names.binding)};
  const proto = globalThis.CredentialsContainer && CredentialsContainer.prototype;
  if (!proto || globalThis[KEY]) return;
  const report = (message) => { try { globalThis[BINDING] && globalThis[BINDING](JSON.stringify(message)); } catch {} };
  const pending = new Map();
  let next = 0, text = null, host = null;
  const isBuffer = (v) => Object.prototype.toString.call(v) === "[object ArrayBuffer]"; // also a buffer from another frame's realm
  const b64 = (v) => { const u = isBuffer(v) ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength); let s = "";
    for (const c of u) s += String.fromCharCode(c); return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""); };
  const toJson = (v) => isBuffer(v) || ArrayBuffer.isView(v) ? b64(v) : Array.isArray(v) ? v.map(toJson)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJson(x)])) : v;
  const buf = (s) => { if (typeof s !== "string") return null; const t = atob(s.replaceAll("-", "+").replaceAll("_", "/")); const u = new Uint8Array(t.length);
    for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u.buffer; };
  const own = (proto, fields) => { const o = Object.create(proto); for (const k in fields) Object.defineProperty(o, k, { value: fields[k], enumerable: true }); return o; };
  // The bridged answer as a PublicKeyCredential (instanceof holds; own fields shadow the prototype's getters).
  const credential = (kind, j) => { const r = j.response || {};
    const response = kind === "get"
      ? own(AuthenticatorAssertionResponse.prototype, { clientDataJSON: buf(r.clientDataJSON), authenticatorData: buf(r.authenticatorData), signature: buf(r.signature), userHandle: buf(r.userHandle) })
      : own(AuthenticatorAttestationResponse.prototype, { clientDataJSON: buf(r.clientDataJSON), attestationObject: buf(r.attestationObject), getTransports: () => r.transports || [],
        getAuthenticatorData: () => buf(r.authenticatorData), getPublicKey: () => buf(r.publicKey), getPublicKeyAlgorithm: () => r.publicKeyAlgorithm });
    return own(PublicKeyCredential.prototype, { id: j.id, rawId: buf(j.rawId), type: "public-key", authenticatorAttachment: j.authenticatorAttachment || null, response,
      getClientExtensionResults: () => j.clientExtensionResults || {}, toJSON: () => j }); };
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
    button.addEventListener("click", () => { for (const request of [...pending.values()]) request.cancel(); });
    box.append(line, button);
    root.append(box);
    (document.body || document.documentElement).append(host);
    button.focus();
  };
  Object.defineProperty(globalThis, KEY, { value: Object.freeze({ show(message, cancel) { text = { message, cancel }; render(); for (const request of pending.values()) request.start(); },
    options(id) { const request = pending.get(id); return request ? JSON.stringify(toJson(request.publicKey)) : null; },
    answer(id, json, error) { const request = pending.get(id); if (!request) return false;
      if (error) request.cancel(error); else request.resolve(credential(request.kind, json)); return true; } }) });
  const wrap = (kind, original) => function (options) {
    if (!options || !options.publicKey || options.mediation === "conditional" || (options.signal && options.signal.aborted)) return original.call(this, options);
    const id = ++next, controller = new AbortController();
    if (options.signal) options.signal.addEventListener("abort", () => controller.abort(options.signal.reason), { once: true });
    const settle = (state) => { if (pending.delete(id)) { report({ id, kind, state }); render(); } };
    let resolveOutside, rejectOutside, start;
    const started = new Promise((resolve) => { start = resolve; });
    const outside = new Promise((resolve, reject) => { resolveOutside = resolve; rejectOutside = reject; });
    pending.set(id, { kind, publicKey: options.publicKey, start,
      cancel(name = "NotAllowedError") {
        settle("cancelled");
        rejectOutside(new DOMException("The operation either timed out or was not allowed.", name));
        controller.abort();
      },
      resolve(value) { resolveOutside(value); controller.abort(); } });
    report({ id, kind, state: "start" });
    if (!globalThis[BINDING]) start();
    return Promise.race([started.then(() => original.call(this, { ...options, signal: controller.signal })), outside])
      .then((value) => { settle("settled"); return value; }, (error) => { settle("settled"); throw error; });
  };
  for (const kind of ["get", "create"]) {
    const original = proto[kind];
    if (typeof original === "function") Object.defineProperty(proto, kind, { value: wrap(kind, original), writable: true, configurable: true });
  }
})();`;
}
