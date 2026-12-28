import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { Event } from "@space/contracts";
import { registerAppDiagnosticsSettingsRoutes } from "../src/app-diagnostics-routes.js";

describe("app diagnostics Debug switch", () => {
  it("tells every browser once when Debug really changes", async () => {
    let enabled = false;
    const status = () => ({ isEnabled: enabled, captureId: enabled ? "app_debug_capture:test0001" : null });
    const service = { getStatus: vi.fn(async () => status()), setEnabled: vi.fn(async (next: boolean) => { enabled = next; return status(); }) };
    const published: Event[] = [];
    const app = Fastify();
    app.addHook("onRequest", async (request) => { (request as unknown as { user: unknown }).user = { id: "user:admin", role: "ADMIN" }; });
    registerAppDiagnosticsSettingsRoutes(app, {
      store: { upsertUser: vi.fn(async (user: { id: string }) => user), recordAuditEvent: vi.fn(async () => undefined) } as never, appDiagnosticsService: service as never,
      routeOptions: {}, publishEvent: (event) => published.push(event)
    });
    for (const isEnabled of [true, true, false]) {
      expect((await app.inject({ method: "PATCH", url: "/api/admin/app-diagnostics", payload: { isEnabled } })).statusCode).toBe(200);
    }
    expect(published.map((event) => [event.type, event.roomId])).toEqual([["APP_DIAGNOSTICS_CHANGED", null], ["APP_DIAGNOSTICS_CHANGED", null]]);
    await app.close();
  });
});
