import type {} from "./request-context.js";
import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { SpaceConflictError, SpaceFeatureDisabledError, type SpaceStore } from "@space/runtime";
import type { BrowserSessionManager } from "./browser-sessions.js";
import type { WebAuthnBridgeInput } from "./browser-webauthn.js";
import { assertBrowserPaneCompatible, getActiveBrowserSessionForPane, getPaneById } from "./pane-guards.js";
import { parseBody, parseQuery } from "./route-parsing.js";

// A pane page's passkey answered by the operator's own Windows PC (docs/plans/2026-12-07-pane-webauthn-bridge.md): only while the
// operator holds the browser in an ACCEPTED handoff. Nothing here logs the options or the credential.

const paramsSchema = z.object({ id: z.string().min(1).max(200), requestId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional() });
const answerSchema = z.object({ credential: z.record(z.string(), z.unknown()).optional(), error: z.string().max(60).optional() }).strict();

export function registerBrowserWebAuthnBridgeRoutes(app: FastifyInstance, options: {
  store: SpaceStore;
  browserSessionManager: Pick<BrowserSessionManager, "passkey">;
  routeOptions: Pick<RouteShorthandOptions, "config">;
}) {
  const { store, browserSessionManager: browsers, routeOptions } = options;

  async function bridge(request: FastifyRequest, input: (requestId: string) => WebAuthnBridgeInput) {
    const params = parseQuery(paramsSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browsers.passkey) throw new SpaceFeatureDisabledError("BROWSER_PASSKEY_UNAVAILABLE", "The passkey bridge is unavailable on this runtime.");
    const session = await getActiveBrowserSessionForPane(store, pane);
    const handoff = await store.getActiveBrowserHandoffRequest(session.sessionId);
    const lease = handoff?.status === "ACCEPTED" && handoff.controlLeaseId ? await store.getBrowserControlLease(handoff.controlLeaseId) : null;
    const held = lease?.status === "ACTIVE" && lease.paneId === pane.id && lease.holderType === "OPERATOR" && lease.holderId === request.user?.id
      && Date.parse(lease.expiresAt) > Date.now();
    const op = input(params.requestId ?? "");
    if (!held) {
      if (op.op === "status") return { request: null };
      throw new SpaceConflictError("A passkey goes to your device only while you hold this browser in a handoff.");
    }
    return browsers.passkey(pane, op);
  }

  app.get("/api/panes/:id/browser/passkey", routeOptions, (request) => bridge(request, () => ({ op: "status" })));
  app.post("/api/panes/:id/browser/passkey/:requestId/options", routeOptions, (request) => bridge(request, (requestId) => ({ op: "options", requestId })));
  app.post("/api/panes/:id/browser/passkey/:requestId/answer", { ...routeOptions, bodyLimit: 72_000 }, (request) => {
    const body = parseBody(answerSchema, request.body ?? {});
    return bridge(request, (requestId) => ({ op: "answer", requestId, credential: body.credential, error: body.error }));
  });
}
