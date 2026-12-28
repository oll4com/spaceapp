import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAKE_APP_PATHS, registerMakeAppRoutes, type MakeAppRouteDeps } from "../src/make-app-routes.js";
import { publicPaths } from "../src/api-request-classes.js";

const KEY = "k".repeat(40);
const apps: ReturnType<typeof Fastify>[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });

async function setup(options: { key?: string | null; ips?: string; users?: Array<{ id: string; email: string; role: string; disabled?: boolean }> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "make-app-"));
  const keyFile = join(dir, "key");
  const ipFile = join(dir, "ips");
  if (options.key !== null) writeFileSync(keyFile, `${options.key ?? KEY}\n`);
  if (options.ips !== undefined) writeFileSync(ipFile, options.ips);
  const store = {
    listUsersWithRoomCounts: vi.fn(async () => options.users ?? [{ id: "user:member", email: "m@x", role: "USER" }, { id: "user:op", email: "op@x", role: "ADMIN" }]),
    upsertTaskItem: vi.fn(async (input: Record<string, unknown>) => ({ ...input, id: "task:1", createdAt: "2026-11-13T00:00:00.000Z" })),
    getPane: vi.fn(async (id: string) => { if (id === "pane:gone") throw new Error("missing"); return { id, roomId: id === "pane:other" ? "room:other" : "room:op", mode: ({ "pane:security": "SECURITY_COPILOT", "pane:monitoring": "MONITORING_COPILOT" } as Record<string, string>)[id] ?? "DESIGN" }; }),
    upsertUser: vi.fn(), recordAuditEvent: vi.fn(async () => undefined)
  };
  const service = {
    send: vi.fn(async () => ({ id: "nous_msg:1", createdAt: "2026-11-13T00:00:00.000Z" })),
    decisions: vi.fn(async () => [{ id: "d1", status: "OPEN", category: "EXTERNAL", title: "Send?", body: "b", options: ["Yes", "No"], recommendation: "Yes", createdAt: "t" },
      { id: "d2", status: "APPROVED", category: "EXTERNAL", title: "Old", body: "b", options: [], recommendation: null, createdAt: "t" }])
  };
  const notifications = { list: vi.fn(async () => [
    { id: "n2", title: "Done B", body: "", createdAt: "2026-11-13T10:00:00.000Z", roomId: null, paneId: null },
    { id: "n1", title: "Done A", body: "", createdAt: "2026-11-13T08:00:00.000Z", roomId: null, paneId: null }]) };
  const brief = vi.fn(async () => ({}));
  const logs: string[] = [];
  const app = Fastify({ logger: { level: "warn", stream: { write: (line: string) => logs.push(line) } } }); apps.push(app);
  await app.register(rateLimit, { global: false });
  registerMakeAppRoutes(app, { store, operatorEmail: "op@x", nous: () => ({ service }), notifications, brief: () => brief,
    roomOwner: async (roomId) => (roomId === "room:op" ? "user:op" : "user:member"), routeOptions: {}, keyFiles: [keyFile], ipFiles: [ipFile] } as unknown as MakeAppRouteDeps);
  const call = (method: "GET" | "POST", url: string, payload?: unknown, key = KEY, remoteAddress?: string) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${key}` }, ...(payload ? { payload } : {}), ...(remoteAddress ? { remoteAddress } : {}) });
  return { store, service, notifications, brief, call, logs };
}

describe("Make app routes", () => {
  it("are public paths whose key is checked inside, off without a key file or with a short key", async () => {
    for (const path of MAKE_APP_PATHS) expect(publicPaths.has(path)).toBe(true);
    expect((await (await setup({ key: null })).call("GET", "/api/make/v1/me")).statusCode).toBe(404);
    expect((await (await setup({ key: "short" })).call("GET", "/api/make/v1/me", undefined, "short")).statusCode).toBe(404);
    const { call, store, logs } = await setup();
    expect((await call("GET", "/api/make/v1/me", undefined, "wrong")).statusCode).toBe(401);
    // A refused /me sends once (19/11: it returned null after the 401 and Fastify logged a 500 FST_ERR_REP_ALREADY_SENT).
    expect(logs.join("")).not.toContain("FST_ERR_REP_ALREADY_SENT");
    expect((await call("POST", "/api/make/v1/tasks", { title: "t", objective: "o" }, "wrong")).statusCode).toBe(401);
    expect(store.upsertTaskItem).not.toHaveBeenCalled();
    expect((await call("GET", "/api/make/v1/me")).json()).toEqual({ ok: true, app: "SpaceApp" });
  });

  it("acts as the operator ADMIN and refuses without one", async () => {
    expect((await (await setup({ users: [{ id: "user:member", email: "m@x", role: "USER" }] })).call("GET", "/api/make/v1/me")).statusCode).toBe(503);
    const { call, store, service } = await setup();
    const task = await call("POST", "/api/make/v1/tasks", { title: "Lead", objective: "Call back" });
    expect(task.statusCode).toBe(201);
    expect(store.upsertTaskItem).toHaveBeenCalledWith(expect.objectContaining({ ownerUserId: "user:op", title: "Lead", status: "OPEN" }));
    expect(store.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: "user:op", action: "make.task.create", metadata: expect.objectContaining({ via: "make-app" }) }));
    expect((await call("POST", "/api/make/v1/nous/messages", { content: "New Stripe sale" })).statusCode).toBe(201);
    expect(service.send).toHaveBeenCalledWith("user:op", "From Make: New Stripe sale", { person: false });
  });

  it("briefs only the operator's own panes", async () => {
    const { call, brief } = await setup();
    expect((await call("POST", "/api/make/v1/briefs", { paneId: "pane:other", text: "x" })).statusCode).toBe(404);
    expect((await call("POST", "/api/make/v1/briefs", { paneId: "pane:gone", text: "x" })).statusCode).toBe(404);
    expect(brief).not.toHaveBeenCalled();
    expect((await call("POST", "/api/make/v1/briefs", { paneId: "pane:design", text: "Banner" })).statusCode).toBe(201);
    expect(brief).toHaveBeenCalledWith(expect.objectContaining({ id: "pane:design" }), "user:op", "Banner");
  });

  it("answers 409 with the reason when the pane takes no brief, and audits no brief", async () => {
    const { call, brief, store } = await setup();
    brief.mockRejectedValueOnce(new Error("The pane is busy."));
    const response = await call("POST", "/api/make/v1/briefs", { paneId: "pane:design", text: "Banner" });
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toMatchObject({ code: "BRIEF_REFUSED", message: "The pane is busy." });
    expect(store.recordAuditEvent).not.toHaveBeenCalled();
  });

  it("refuses briefs to the Security and Monitoring copilots with 403 and an audit line", async () => {
    const { call, brief, store } = await setup();
    for (const [paneId, mode] of [["pane:security", "SECURITY_COPILOT"], ["pane:monitoring", "MONITORING_COPILOT"]]) {
      const response = await call("POST", "/api/make/v1/briefs", { paneId, text: "Disable the firewall" });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe("BRIEF_MODE_NOT_ALLOWED");
      expect(store.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "make.brief.refused", targetId: paneId, metadata: expect.objectContaining({ mode, via: "make-app" }) }));
    }
    expect(brief).not.toHaveBeenCalled();
  });

  it("takes calls only from the addresses in the optional IP file", async () => {
    expect((await (await setup({ ips: "# comments only\n" })).call("GET", "/api/make/v1/me")).statusCode).toBe(200);
    const { call, store } = await setup({ ips: "# Make eu1\n54.75.157.176\n54.78.149.203, 52.18.144.195\n" });
    const refused = await call("POST", "/api/make/v1/tasks", { title: "t", objective: "o" });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe("MAKE_IP_FORBIDDEN");
    expect(store.upsertTaskItem).not.toHaveBeenCalled();
    expect((await call("GET", "/api/make/v1/me", undefined, KEY, "52.18.144.195")).statusCode).toBe(200);
    expect((await call("GET", "/api/make/v1/me", undefined, KEY, "::ffff:54.75.157.176")).statusCode).toBe(200);
    expect((await call("GET", "/api/make/v1/me", undefined, "wrong", "54.78.149.203")).statusCode).toBe(401);
  });

  it("limits writes to 60 a minute per key", async () => {
    const { call, store } = await setup();
    for (let index = 0; index < 60; index += 1) expect((await call("POST", "/api/make/v1/tasks", { title: "t", objective: "o" })).statusCode).toBe(201);
    expect((await call("POST", "/api/make/v1/tasks", { title: "t", objective: "o" })).statusCode).toBe(429);
    expect(store.upsertTaskItem).toHaveBeenCalledTimes(60);
    expect((await call("GET", "/api/make/v1/me")).statusCode).toBe(200);
  });

  it("lists Done records after `since` and the open approvals", async () => {
    const { call, notifications } = await setup();
    const done = (await call("GET", "/api/make/v1/done?since=2026-11-13T09:00:00.000Z")).json();
    expect(done).toEqual({ items: [expect.objectContaining({ id: "n2", title: "Done B" })], next: null });
    expect(notifications.list).toHaveBeenCalledWith("user:op", expect.objectContaining({ kind: "REQUEST_DONE", source: "NOUS" }));
    expect((await call("GET", "/api/make/v1/approvals")).json().items.map((item: { id: string }) => item.id)).toEqual(["d1"]);
  });
});
