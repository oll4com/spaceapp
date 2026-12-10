import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registerBrowserWebAuthnBridgeRoutes } from "../src/browser-webauthn-bridge-routes.js";

const pane = { id: "pane:browser1", roomId: "room:abcdef", mode: "BROWSER", isClosed: false };
const future = () => new Date(Date.now() + 60_000).toISOString();

function setup(lease: Record<string, unknown> | null, handoffStatus = "ACCEPTED") {
  const passkey = vi.fn(async (_pane: unknown, input: { op: string }) => input.op === "status" ? { request: { requestId: "r1", origin: "https://www.facebook.com", kind: "get" } } : { ok: input });
  const store = {
    getPane: vi.fn(async () => pane),
    getActivePaneBrowserSession: vi.fn(async () => ({ sessionId: "s1", isActive: true, status: "READY" })),
    getActiveBrowserHandoffRequest: vi.fn(async () => ({ status: handoffStatus, controlLeaseId: "lease1" })),
    getBrowserControlLease: vi.fn(async () => lease)
  };
  const app = Fastify();
  app.addHook("onRequest", async (request) => { (request as { user?: unknown }).user = { id: "user:op" }; });
  registerBrowserWebAuthnBridgeRoutes(app, { store: store as never, browserSessionManager: { passkey: passkey as never }, routeOptions: {} });
  return { app, passkey };
}

describe("passkey bridge routes", () => {
  it("serve the operator who holds the browser in an accepted handoff", async () => {
    const { app, passkey } = setup({ status: "ACTIVE", paneId: pane.id, holderType: "OPERATOR", holderId: "user:op", expiresAt: future() });
    expect((await app.inject({ method: "GET", url: "/api/panes/pane:browser1/browser/passkey" })).json().request.origin).toBe("https://www.facebook.com");
    const answer = await app.inject({ method: "POST", url: "/api/panes/pane:browser1/browser/passkey/r1/answer", payload: { credential: { id: "AQ", response: {} } } });
    expect(answer.json()).toEqual({ ok: { op: "answer", requestId: "r1", credential: { id: "AQ", response: {} } } });
    expect((await app.inject({ method: "POST", url: "/api/panes/pane:browser1/browser/passkey/r1/answer", payload: { credential: {}, extra: 1 } })).statusCode).not.toBe(200);
    expect(passkey).toHaveBeenCalledTimes(2);
  });

  it("show nothing and refuse options without the operator's own accepted handoff", async () => {
    for (const { app, passkey } of [
      setup({ status: "ACTIVE", paneId: pane.id, holderType: "AGENT", holderId: "user:op", expiresAt: future() }),
      setup({ status: "ACTIVE", paneId: pane.id, holderType: "OPERATOR", holderId: "user:other", expiresAt: future() }),
      setup({ status: "ACTIVE", paneId: pane.id, holderType: "OPERATOR", holderId: "user:op", expiresAt: future() }, "REQUESTED"),
      setup(null)
    ]) {
      expect((await app.inject({ method: "GET", url: "/api/panes/pane:browser1/browser/passkey" })).json()).toEqual({ request: null });
      expect((await app.inject({ method: "POST", url: "/api/panes/pane:browser1/browser/passkey/r1/options" })).statusCode).not.toBe(200);
      expect(passkey).not.toHaveBeenCalled();
    }
  });
});
