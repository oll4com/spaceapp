import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { bridgedErrorName, parseBridgedCredential, parseBridgedOptions, parseWebAuthnReport, webAuthnAgentNote, webAuthnNames, webAuthnPageScript, webAuthnShowExpression, webAuthnText, withWebAuthnNote } from "../src/browser-webauthn.js";

function page() {
  const dom = new JSDOM("<body></body>", { runScripts: "outside-only" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the page window carries the script's own globals
  const win = dom.window as unknown as Record<string, any>;
  const names = webAuthnNames("test");
  const reports: unknown[] = [];
  const signals: AbortSignal[] = [];
  win[names.binding] = (payload: string) => reports.push(parseWebAuthnReport(payload));
  // The pane's Chrome: a passkey request without an authenticator never settles unless aborted.
  win.eval(`class CredentialsContainer { get(o) { return new Promise((_, reject) => o.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))); }
    create(o) { return Promise.resolve("made"); } }
    globalThis.CredentialsContainer = CredentialsContainer; globalThis.creds = new CredentialsContainer();
    globalThis.PublicKeyCredential = class PublicKeyCredential {}; globalThis.AuthenticatorAssertionResponse = class AuthenticatorAssertionResponse {};
    globalThis.AuthenticatorAttestationResponse = class AuthenticatorAttestationResponse {};`);
  const original = win.CredentialsContainer.prototype.get;
  win.CredentialsContainer.prototype.get = function (o: { signal: AbortSignal }) { signals.push(o.signal); return original.call(this, o); };
  // The notice's root is closed; the test keeps each root to press the real button.
  const roots: ShadowRoot[] = [];
  const attach = win.Element.prototype.attachShadow;
  win.Element.prototype.attachShadow = function (init: ShadowRootInit) { const root = attach.call(this, init); roots.push(root); return root; };
  win.eval(webAuthnPageScript(names));
  return { win, names, reports, signals, roots, notice: () => win.document.querySelector("space-passkey-notice") };
}

describe("pane browser passkey requests", () => {
  it("reports a pending get, shows the notice and Cancel rejects it as a user's cancel", async () => {
    const { win, names, reports, signals, notice, roots } = page();
    const request = win.creds.get({ publicKey: { challenge: new Uint8Array(8) } });
    const rejected = expect(request).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(reports).toEqual([{ id: 1, kind: "get", state: "start" }]);
    expect(notice()).toBeNull();
    await Promise.resolve();
    // Chrome gets the request only after the host turned its dialog off again and showed the notice (23/12, Facebook).
    expect(signals).toEqual([]);
    win.eval(webAuthnShowExpression(names.key, webAuthnText({ uiLanguage: "en" })));
    const button = roots[0]!.querySelector("button")!;
    expect(roots[0]!.querySelector("[role=alertdialog]")!.getAttribute("aria-label")).toMatch(/waiting for a passkey/);
    expect(win.document.activeElement).toBe(notice());
    expect(button.textContent).toBe("Cancel");
    button.click();
    await rejected;
    expect(signals[0]!.aborted).toBe(true);
    expect(reports.at(-1)).toEqual({ id: 1, kind: "get", state: "cancelled" });
    expect(notice()).toBeNull();
  });

  it("leaves conditional (autofill) and non-passkey requests alone and reports a settled create", async () => {
    const { win, names, reports } = page();
    void win.creds.get({ publicKey: {}, mediation: "conditional" });
    void win.creds.get({ password: true, signal: new win.AbortController().signal });
    expect(reports).toEqual([]);
    const made = win.creds.create({ publicKey: {} });
    win.eval(webAuthnShowExpression(names.key, webAuthnText({ uiLanguage: "en" })));
    await expect(made).resolves.toBe("made");
    expect(reports).toEqual([{ id: 1, kind: "create", state: "start" }, { id: 1, kind: "create", state: "settled" }]);
  });

  it("bridges a request to the operator's device: options out as JSON, the answer back as a PublicKeyCredential, an error by name", async () => {
    const { win, names, reports, signals } = page();
    const request = win.creds.get({ publicKey: { challenge: new Uint8Array([251, 255, 0]), rpId: "facebook.com", allowCredentials: [{ type: "public-key", id: new Uint8Array([1]).buffer }] } });
    win.eval(webAuthnShowExpression(names.key, webAuthnText({ uiLanguage: "en" })));
    const options = parseBridgedOptions(win.eval(`globalThis[${JSON.stringify(names.key)}].options(1)`));
    expect(options).toEqual({ challenge: "-_8A", rpId: "facebook.com", allowCredentials: [{ type: "public-key", id: "AQ" }] });
    const json = { id: "AQ", rawId: "AQ", type: "public-key", response: { clientDataJSON: "e30", authenticatorData: "AA", signature: "AQI", userHandle: null } };
    expect(win.eval(`globalThis[${JSON.stringify(names.key)}].answer(1, ${JSON.stringify(json)}, null)`)).toBe(true);
    const credential = await request;
    expect(credential instanceof win.PublicKeyCredential && credential.response instanceof win.AuthenticatorAssertionResponse).toBe(true);
    expect([...new Uint8Array(credential.response.signature)]).toEqual([1, 2]);
    expect(credential.response.userHandle).toBeNull();
    expect(credential.toJSON()).toEqual(json);
    expect(signals[0]!.aborted).toBe(true);
    expect(reports.at(-1)).toEqual({ id: 1, kind: "get", state: "settled" });
    const second = win.creds.get({ publicKey: { challenge: new Uint8Array(1) } });
    win.eval(`globalThis[${JSON.stringify(names.key)}].answer(2, null, "TimeoutError")`);
    await expect(second).rejects.toMatchObject({ name: "TimeoutError" });
    expect(win.eval(`globalThis[${JSON.stringify(names.key)}].options(2)`)).toBeNull();
  });

  it("takes only bounded, well-formed bridge data", () => {
    expect(parseBridgedOptions('{"rpId":"x"}')).toBeNull();
    expect(parseBridgedOptions(`{"challenge":"${"a".repeat(70_000)}"}`)).toBeNull();
    expect(parseBridgedOptions({ challenge: "x" })).toBeNull();
    expect(parseBridgedCredential({ id: "AQ", response: {} })).toEqual({ id: "AQ", response: {} });
    expect(parseBridgedCredential({ id: "AQ" })).toBeNull();
    expect(bridgedErrorName("NotAllowedError")).toBe("NotAllowedError");
    expect(bridgedErrorName("MadeUpError")).toBe("NotAllowedError");
    expect(bridgedErrorName("x\"); alert(1); //Error")).toBe("NotAllowedError");
  });

  it("speaks the operator's language and tells the agent only the origin, kind and time", () => {
    expect(webAuthnText({ uiLanguage: "el" }).cancel).toBe("Ακύρωση");
    expect(webAuthnText(null).message).toMatch(/^The page is waiting for a passkey/);
    const note = webAuthnAgentNote({ origin: "https://www.facebook.com", kind: "get", since: "2026-12-07T03:00:00.000Z" });
    expect(note).toContain("https://www.facebook.com");
    expect(note).toContain("Cancel");
    expect(parseWebAuthnReport('{"id":1,"kind":"get","state":"start","challenge":"x"}')).toEqual({ id: 1, kind: "get", state: "start" });
    expect(parseWebAuthnReport('{"id":"1","kind":"get","state":"start"}')).toBeNull();
    expect(parseWebAuthnReport("not json")).toBeNull();
  });

  it("leaves a JSON result parseable and puts the note before any other text", () => {
    const pending = { origin: "https://example.test", kind: "get" as const, since: "2026-12-14T00:00:00.000Z" };
    expect(withWebAuthnNote("select_state", "null", pending)).toBe("null");
    expect(withWebAuthnNote("masked_screenshot", '{"path":"/x"}', pending)).toBe('{"path":"/x"}');
    expect(withWebAuthnNote("extract_text", "Hello", pending)).toBe(`${webAuthnAgentNote(pending)}\n\nHello`);
    expect(withWebAuthnNote("click", null, pending)).toBe(webAuthnAgentNote(pending));
    expect(withWebAuthnNote("extract_text", "Hello", undefined)).toBe("Hello");
  });
});
