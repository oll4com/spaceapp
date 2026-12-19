import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { generateVaultTransportKey, newVaultHandle, openWithVaultPrivateKey, vaultBase64url } from "@space/contracts";
import { runSealedFill, type SealedFillBroker, type SealedFillPage } from "../src/vault/sealed-fill.js";

// Synthetic keys only. The page is a real DOM (jsdom) behind a fake CDP, so the host's fixed capture script runs against it.
const KEY = "sk_test_SYNTHETIC0captured0key0value"; // gitleaks:allow (synthetic Stripe-shaped test key)
const OTHER = "pk_test_SYNTHETIC0publishable0key00";
const ORIGIN = "https://dashboard.example";
const VAULT = newVaultHandle("vault");
const broker = {} as SealedFillBroker; // KEY_CAPTURE never asks the broker for anything.

function fakePage(html: string, state = { url: `${ORIGIN}/apikeys`, afterRead: null as null | string }) {
  const window = new JSDOM(html, { runScripts: "outside-only", url: state.url }).window;
  window.Element.prototype.getBoundingClientRect = function (this: Element) { return ({ width: this.hasAttribute("hidden-box") ? 0 : 120, height: 24 }) as DOMRect; };
  const page: SealedFillPage = {
    targetId: "target-1", sessionId: "session-1", paneId: "pane:vault",
    cdp: {
      async send(method: string, params: Record<string, unknown> = {}) {
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame-1", url: state.url, loaderId: "loader-1" } } } as never;
        if (method === "Page.createIsolatedWorld") return { executionContextId: 7 } as never;
        if (method === "Runtime.evaluate") { const value = window.eval(String(params.expression)); if (state.afterRead) state.url = state.afterRead; return { result: { value } } as never; }
        throw new Error(`unexpected ${method}`);
      }
    }
  };
  return page;
}

async function capture(html: string, where: { near?: string; selector?: string }, state?: Parameters<typeof fakePage>[1]) {
  const reply = await generateVaultTransportKey();
  const answer = await runSealedFill(fakePage(html, state), broker, { mode: "KEY_CAPTURE", ownerUserId: "user:alice", vaultId: VAULT, paneId: "pane:vault", targetId: "target-1",
    frameId: "frame-1", origin: ORIGIN, replyPublicKey: vaultBase64url.encode(reply.publicKey), ...where });
  expect(JSON.stringify({ ...answer, sealedGenerated: null })).not.toContain(KEY);
  const value = answer.sealedGenerated
    ? new TextDecoder().decode(await openWithVaultPrivateKey(reply.privateKey, reply.publicKey, answer.sealedGenerated, { ownerUserId: "user:alice", vaultId: VAULT, keyVersion: 1 })) : null;
  return { status: answer.status, reason: answer.reason, value };
}

// Like Stripe's API keys page: a publishable and a secret key, each in its own row with its label; the new key in a dialog box.
const KEYS_PAGE = `<div><h2>Standard keys</h2>
  <div class="row"><span>Publishable key</span><span>${OTHER}</span></div>
  <div class="row"><span>Secret key</span><div><code>${KEY}</code><button>Copy</button></div></div></div>`;

describe("Vault key capture (Browser Host, operator 18/12: Stripe's \"Your new secret key\" shows once)", () => {
  it("reads the key next to its label, by its start, or by selector, and answers it only sealed", async () => {
    expect(await capture(KEYS_PAGE, { near: "Secret key" })).toEqual({ status: "SAVED", reason: null, value: KEY });
    expect(await capture(KEYS_PAGE, { near: "sk_test_" })).toEqual({ status: "SAVED", reason: null, value: KEY });
    expect(await capture(KEYS_PAGE, { selector: ".row:nth-child(3) code" })).toEqual({ status: "SAVED", reason: null, value: KEY });
    const dialog = `<div role="dialog"><h1>Your new secret key</h1><p>Copy it now: you will not see it again.</p><input readonly value="${KEY}"><button>Done</button></div>`;
    expect(await capture(dialog, { near: "Your new secret key" })).toEqual({ status: "SAVED", reason: null, value: KEY });
  });

  it("refuses two keys at the same distance, none, a hidden or masked one, a bad selector, and a page that moved, sealing nothing", async () => {
    expect(await capture(KEYS_PAGE, { near: "Standard keys" })).toEqual({ status: "BLOCKED", reason: "KEY_AMBIGUOUS", value: null });
    expect(await capture(KEYS_PAGE, { near: "No such words" })).toEqual({ status: "BLOCKED", reason: "KEY_NOT_FOUND", value: null });
    expect(await capture(`<div><span>Secret key</span><code hidden-box>${KEY}</code></div>`, { near: "Secret key" })).toEqual({ status: "BLOCKED", reason: "KEY_NOT_FOUND", value: null });
    expect(await capture(`<div><span>Secret key</span><input value="sk_test_••••••••3kQ"></div>`, { near: "Secret key" })).toEqual({ status: "BLOCKED", reason: "KEY_MASKED", value: null });
    expect(await capture(KEYS_PAGE, { selector: "##" })).toEqual({ status: "BLOCKED", reason: "BAD_SELECTOR", value: null });
    expect(await capture(KEYS_PAGE, { near: "Secret key" }, { url: `${ORIGIN}/apikeys`, afterRead: "https://evil.example/" })).toEqual({ status: "ORIGIN_MISMATCH", reason: "ORIGIN_CHANGED", value: null });
    expect(await capture(KEYS_PAGE, { near: "Secret key" }, { url: "https://evil.example/", afterRead: null })).toEqual({ status: "ORIGIN_MISMATCH", reason: "ORIGIN_CHANGED", value: null });
    expect(await capture(KEYS_PAGE, { near: "Secret key", selector: "code" })).toEqual({ status: "BLOCKED", reason: "BAD_REQUEST", value: null });
  });
});
