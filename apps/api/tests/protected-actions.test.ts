// Protection PIN, SHADOW (plan clipboard:5YphHIZpETUW step 7): what would ask for the PIN is recorded and still runs.
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import Fastify from "fastify";
import { VAULT_PIN_GRANT_HEADER, vaultPinRequestTargets } from "@space/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { SqliteAdapter } from "../src/databases/sqlite-adapter.js";
import { registerApiErrorHandler } from "../src/api-error-handler.js";
import { createPinCheck, registerPinGuard } from "../src/protected-actions.js";
import { GitControlError } from "../src/source-control/errors.js";
import { VaultBrokerRefusedError, VaultBrokerUnavailableError } from "../src/vault/broker-client.js";

const adapterRef: { current: SqliteAdapter | null } = { current: null };
vi.mock("../src/databases/databases-service.js", () => ({ databasesService: { getAdapter: async () => adapterRef.current } }));
const { registerDatabasesRoutes } = await import("../src/databases/databases-routes.js");

const roots: string[] = [];
afterEach(async () => { await adapterRef.current?.close(); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

it("records a protected request with its action, and nothing for a proof room, a single file or an ordinary route", async () => {
  const recorded: (string | null | undefined)[] = [];
  const app = Fastify();
  const ok = async () => ({ ran: true });
  app.delete("/api/rooms/:id", ok);
  const store = { getRoom: async (id: string) => ({ kind: id === "room:proof" ? "AGENT_PROOF" : "WORKSPACE" }),
    recordAuditEvent: async (event: { targetId?: string | null }) => { recorded.push(event.targetId); } } as never;
  registerPinGuard(app, store, createPinCheck(store, () => ({ repository: null, broker: {} }) as never));
  app.delete("/api/files/delete", ok);
  app.delete("/api/links/:id", ok);
  const call = async (url: string, payload?: object) => { expect((await app.inject({ method: "DELETE", url, payload })).json()).toEqual({ ran: true }); };
  await call("/api/rooms/room:proof");
  await call("/api/files/delete", { path: "/a" });
  await call("/api/links/l1");
  expect(recorded).toEqual([]);
  await call("/api/rooms/room:mine"); // registered before the guard: the hook still covers it
  await call("/api/files/delete", { path: "/a", recursive: true });
  expect(recorded).toEqual(["room.delete", "files.delete-recursive"]);
  await app.close();
});

it("asks for a new, restarted or resumed root shell, never for joining the one that runs or for another CLI", async () => {
  const recorded: (string | null | undefined)[] = [];
  let status: string | null = null;
  let runtimeId = "cli:root";
  const app = Fastify();
  const store = { getPane: async (id: string) => ({ terminalRuntimeId: id === "pane:root" ? "cli:root" : "cli:codex" }),
    getActivePaneCliSession: async () => status && { runtimeId, status },
    recordAuditEvent: async (event: { targetId?: string | null }) => { recorded.push(event.targetId); } } as never;
  registerPinGuard(app, store, createPinCheck(store, () => ({ repository: null, broker: {} }) as never));
  app.post("/api/panes/:id/cli/session", async () => ({}));
  app.post("/api/panes/:id/cli/resume", async () => ({}));
  const asks = async (pane: string, route: string, payload: object) => {
    recorded.length = 0;
    expect((await app.inject({ method: "POST", url: `/api/panes/pane:${pane}/cli/${route}`, payload })).statusCode).toBe(200);
    return recorded.includes("terminal.open-root");
  };
  expect(await asks("root", "session", { runtimeId: "cli:root" })).toBe(true);
  expect(await asks("root", "session", { runtimeId: " cli:root " })).toBe(true); // the route's schema trims it
  expect(await asks("codex", "session", { runtimeId: "cli:codex", forceRestart: true })).toBe(false);
  expect(await asks("root", "resume", { taskId: "task:1" })).toBe(true);
  expect(await asks("codex", "resume", { taskId: "task:1" })).toBe(false);
  status = "RUNNING";
  expect(await asks("root", "session", { runtimeId: "cli:root" })).toBe(false);
  expect(await asks("root", "session", { runtimeId: "cli:root", forceRestart: true })).toBe(true);
  status = "EXITED";
  expect(await asks("root", "session", { runtimeId: "cli:root" })).toBe(true);
  expect(await asks("root", "session", {})).toBe(false);
  status = "RUNNING";
  runtimeId = "cli:codex"; // another CLI runs in the pane: root is a new shell
  expect(await asks("root", "session", { runtimeId: "cli:root" })).toBe(true);
  await app.close();
});

it("holds a protected request while the PIN is ON, for a second admin too, and runs it once with a grant for exactly it", async () => {
  type Mode = "OFF" | "SHADOW" | "ON";
  const vaults: Record<string, Mode | Error> = { "user:operator": "ON", "user:second": "OFF" };
  const audits: string[] = [], used: Array<{ ownerUserId: string; action: string; targets: string[] }> = [];
  let user: { id: string; role: string } | undefined = { id: "user:operator", role: "ADMIN" };
  const pin = async (op: string, input: { ownerUserId: string; grant?: unknown; action: string; targets: string[] }) => {
    if (op === "use") { if (input.grant !== "good") throw new VaultBrokerRefusedError("GRANT_MISMATCH"); used.push(input); return { used: true }; }
    const mode = vaults[input.ownerUserId]!;
    if (mode instanceof Error) throw mode;
    return { mode };
  };
  const app = Fastify();
  registerApiErrorHandler(app);
  app.decorateRequest("user", undefined as never);
  app.addHook("onRequest", async (request) => { request.user = user as never; });
  const store = { upsertUser: async () => user, recordAuditEvent: async (event: { action: string }) => { audits.push(event.action); } } as never;
  registerPinGuard(app, store, createPinCheck(store, () => ({ broker: { pin }, repository: { getVault: async (id: string) => vaults[id] && { vaultId: `vault:${id}` } } }) as never));
  app.post("/api/space-vault/items/delete", async () => ({ ran: true }));
  const grant = (value: unknown) => ({ [VAULT_PIN_GRANT_HEADER]: Buffer.from(JSON.stringify(value)).toString("base64url") });
  const call = async (headers = {}) => {
    const reply = await app.inject({ method: "POST", url: "/api/space-vault/items/delete?a=1", payload: { ids: ["x"] }, headers });
    return [reply.statusCode, reply.json().error?.code ?? "RAN"];
  };
  const held = await app.inject({ method: "POST", url: "/api/space-vault/items/delete", payload: {} });
  expect([held.statusCode, held.json().error]).toEqual([428, expect.objectContaining({ code: "PIN_REQUIRED", details: { action: "vault.items-delete" } })]);
  expect(await call(grant("other"))).toEqual([409, "GRANT_MISMATCH"]);
  expect(await call({ [VAULT_PIN_GRANT_HEADER]: "not json" })).toEqual([409, "GRANT_MISMATCH"]);
  expect(audits).toEqual([]);
  expect(await call(grant("good"))).toEqual([200, "RAN"]);
  expect(used[0]).toMatchObject({ ownerUserId: "user:operator", action: "vault.items-delete",
    targets: await vaultPinRequestTargets("POST", "https://space.example/api/space-vault/items/delete?a=1", { ids: ["x"] }) });
  expect(audits).toEqual(["pin.used"]);
  user = { id: "user:second", role: "ADMIN" };
  expect(await call()).toEqual([428, "PIN_REQUIRED"]);
  user = { id: "user:second", role: "USER" };
  expect(await call()).toEqual([200, "RAN"]);
  expect(audits).toEqual(["pin.used"]);
  vaults["user:second"] = "SHADOW";
  expect(await call()).toEqual([200, "RAN"]);
  vaults["user:second"] = new VaultBrokerUnavailableError(true); // a broker from before the PIN
  expect(await call()).toEqual([200, "RAN"]);
  expect(audits).toEqual(["pin.used", "pin.would_ask", "pin.would_ask"]);
  vaults["user:second"] = new VaultBrokerUnavailableError();
  expect(await call()).toEqual([503, "VAULT_BROKER_UNAVAILABLE"]);
  await app.close();
});

it("lets the database decide whether SQL writes", async () => {
  const root = await mkdtemp(join("/tmp", "space-sql-pin-"));
  roots.push(root);
  adapterRef.current = new SqliteAdapter({ filename: join(root, "new.sqlite"), isReadOnly: false });
  const requirePin = vi.fn(async () => undefined);
  const app = Fastify();
  registerDatabasesRoutes(app, { projectsRoot: "", requirePin });
  const asks = async (sql: string) => {
    requirePin.mockClear();
    const reply = await app.inject({ method: "POST", url: "/api/databases/sessions/execute", payload: { connectionId: "conn:1", sql } });
    return [requirePin.mock.calls.length, reply.statusCode, reply.json().rows];
  };
  expect(await asks("CREATE TABLE t (word TEXT)")).toEqual([1, 200, []]);
  expect(await asks("INSERT INTO t VALUES ('drop table')")).toEqual([1, 200, []]);
  expect(await asks("SELECT word FROM t WHERE word = 'drop table'")).toEqual([0, 200, [{ word: "drop table" }]]);
  expect(await asks("SELECT 1; DELETE FROM t")).toEqual([1, 200, []]);
  expect(await asks("SELECT count(*) AS n FROM t")).toEqual([0, 200, [{ n: 0 }]]);
  expect(await asks("PRAGMA user_version = 7")).toEqual([1, 200, []]);
  expect(await asks("SELEC 1")).toEqual([0, 400, undefined]);
  requirePin.mockRejectedValueOnce(new GitControlError("PIN_REQUIRED", "held", 428));
  const held = await app.inject({ method: "POST", url: "/api/databases/sessions/execute", payload: { connectionId: "conn:1", sql: "INSERT INTO t VALUES ('x')" } });
  expect(held.statusCode).toBe(428);
  expect(await asks("SELECT count(*) AS n FROM t")).toEqual([0, 200, [{ n: 0 }]]);
  await app.close();
});
