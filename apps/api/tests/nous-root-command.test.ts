import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { VAULT_PIN_GRANT_HEADER } from "@space/contracts";
import { InMemoryGatewayRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { createCsrfToken, signSession, signSessionWithTtl } from "../src/auth.js";
import { createGatewayAdminService } from "../src/gateway/gateway-service.js";

// An agent's root command (docs/agents/protection-pin.md, plan step 11): a card, a signed-in ADMIN's press, and for a free command the PIN's grant.
const runRootGuard = vi.hoisted(() => vi.fn(async () => ({ code: 0, text: "Exit code 0.\nroot" })));
vi.mock("../src/root-guard.js", () => ({ rootGuardHost: async (host?: string) => host ?? "vm_lab_j", runRootGuard }));
const { openRootSession, registerRootSessionRoute, rootPaneOf } = await import("../src/root-session.js");
const { createApp } = await import("../src/app.js");

const secret = "root-command-test-secret-with-32-chars";
const folder = mkdtempSync(join(tmpdir(), "root-command-test-"));
let app: FastifyInstance;
const headers = (id: string, role: "ADMIN" | "OPERATOR" = "ADMIN", brokerScope?: string) => {
  const user = { id, email: "space@space.local", role, ...(brokerScope ? { brokerScope } : {}) };
  const session = brokerScope ? signSessionWithTtl(user, secret, 60) : signSession(user, secret);
  return { cookie: `space_session=${session}`, "x-space-csrf-token": createCsrfToken(session, secret)! };
};
const agent = headers("user:operator-proof", "ADMIN", "ADMIN_ACTION:root-command");
const ask = async (action: string, ...args: string[]) => (await app.inject({ method: "POST", url: "/api/nous/decisions/root-command", headers: agent, payload: { action, args, reason: "The disk is full." } }));
const press = (id: string, who: Record<string, string>, grant?: unknown) => app.inject({ method: "POST", url: `/api/nous/decisions/${id}/answer`, payload: { answer: "APPROVE" },
  headers: { ...who, ...(grant ? { [VAULT_PIN_GRANT_HEADER]: Buffer.from(JSON.stringify(grant)).toString("base64url") } : {}) } });

beforeAll(async () => {
  process.env.SPACE_ARTIFACT_ROOT = join(folder, "artifacts");
  app = await createApp({ store: new InMemorySpaceStore(), auth: { sessionSecret: secret, devLogin: false, secureCookies: false }, nousRunner: async () => ({ text: "Ok.", isError: false }),
    antigravityUsageProvider: async () => ({ data: [] }) as never,
    gatewayAdminService: createGatewayAdminService({ repository: new InMemoryGatewayRepository(), gatewayUrl: "http://gateway.test", fetchImpl: async () => new Response(null, { status: 503 }) }) });
});
afterAll(async () => { await app.close(); rmSync(folder, { recursive: true, force: true }); });

it("a free command runs only on the operator's press with a grant that names this server and the exact command", async () => {
  const command = "df -h\n``` harmless";
  const { decision } = (await ask("host.shell", command)).json();
  expect(decision).toMatchObject({ status: "OPEN", category: "DESTRUCTIVE", recommendation: "The disk is full.", refs: { irreversible: true }, action: { type: "ROOT_COMMAND", action: "host.shell", args: [command] } });
  expect(decision.body).toContain(`\n\`\`\`\`\n${command}\n\`\`\`\``);
  expect((await ask("host.shell", "df -h\nrm x")).json().decision.id).not.toBe(decision.id);
  expect((await press(decision.id, agent, { g: 1 })).statusCode).toBe(403);
  expect((await press(decision.id, headers("user:operator"))).json().error).toMatchObject({ code: "PIN_REQUIRED", details: { action: "host.shell", targets: ["vm_lab_j", command] } });
  expect(runRootGuard).not.toHaveBeenCalled();
  expect((await press(decision.id, headers("user:operator"), { g: 1 })).json().decision).toMatchObject({ status: "APPROVED", outcome: "Exit code 0.\nroot" });
  expect(runRootGuard.mock.calls).toEqual([["host.shell", [command], { g: 1 }, undefined]]);
});

it("a delete names its server, and there even a restart needs a grant for that server", async () => {
  runRootGuard.mockClear();
  const askOn = async (host: string, action: string, ...args: string[]) => app.inject({ method: "POST", url: "/api/nous/decisions/root-command", headers: agent, payload: { action, args, host, reason: "Old test VM." } });
  const { decision } = (await askOn("hz-pve", "host.vm-destroy", "9999")).json();
  expect(decision.title).toContain("on hz-pve");
  expect(decision.body).toContain("Runs once as root on hz-pve");
  expect((await press(decision.id, headers("user:operator"))).json().error.details).toEqual({ action: "host.vm-destroy", targets: ["hz-pve", "9999"] });
  await press(decision.id, headers("user:operator"), { g: 1 });
  expect(runRootGuard.mock.calls).toEqual([["host.vm-destroy", ["9999"], { g: 1 }, "hz-pve"]]);
  const restart = (await askOn("hz-pve", "host.service-restart", "nginx.service")).json().decision;
  expect((await press(restart.id, headers("user:operator"))).statusCode).toBe(428);
  expect((await askOn("-oProxyCommand=x", "host.vm-destroy", "9999")).statusCode).toBe(422);
  expect((await askOn("hz-pve", "host.root-session")).statusCode).toBe(422);
});

it("a restart needs only the press, and a failed one says so", async () => {
  runRootGuard.mockClear().mockResolvedValueOnce({ code: 5, text: "Exit code 5.\nUnit not found." });
  const { decision } = (await ask("host.service-restart", "nginx.service")).json();
  expect((await press(decision.id, headers("user:operator"))).json().decision.outcome).toMatch(/^Failed: Exit code 5/);
  expect(runRootGuard.mock.calls).toEqual([["host.service-restart", ["nginx.service"], undefined, undefined]]);
  expect((await ask("host.vm-destroy", "101")).statusCode).toBe(422);
  expect((await ask("host.shell", "x".repeat(3_001))).statusCode).toBe(422);
});

it("a root session types only in the shell it was opened for, for 15 minutes, with the token its pane got", async () => {
  expect((await app.inject({ method: "POST", url: "/api/nous/decisions/root-command", headers: agent, payload: { action: "host.root-session", reason: "Fix the disk", roomId: "room:none" } })).statusCode).toBeGreaterThanOrEqual(400);
  const panes = [{ id: "pane:ai", terminalRuntimeId: "cli:codex" }, { id: "pane:old", terminalRuntimeId: "cli:root", isClosed: true }, { id: "pane:root", terminalRuntimeId: "cli:root" }];
  expect(await rootPaneOf({ listPanes: async () => panes } as never, "room:r1")).toBe("pane:root");
  const shell = { sessionId: "cli_session:1", isActive: true };
  const store = { getActivePaneCliSession: async () => shell, getPaneCliSession: async () => shell };
  const sendInput = vi.fn(async () => undefined);
  const own = Fastify();
  registerRootSessionRoute(own, { store, terminal: { sendInput, observeRoomScreen: async () => ({ text: "root@vm_lab_j:~#" }) }, routeOptions: {} } as never);
  const type = (payload: object) => own.inject({ method: "POST", url: "/api/nous/root-session", payload });
  const token = await openRootSession(store as never, "pane:root");
  expect((await type({ token, text: "id" })).json()).toMatchObject({ screen: "root@vm_lab_j:~#" });
  expect(sendInput.mock.calls[0]!.slice(0, 2)).toEqual(["cli_session:1", "id\r"]);
  expect((await type({ token: "guess", text: "id" })).statusCode).toBeGreaterThanOrEqual(400);
  const old = await openRootSession(store as never, "pane:root", Date.now() - 15 * 60_000);
  expect((await type({ token: old, text: "id" })).statusCode).toBeGreaterThanOrEqual(400);
  shell.isActive = false;
  expect((await type({ token, text: "id" })).statusCode).toBeGreaterThanOrEqual(400);
  expect(sendInput).toHaveBeenCalledTimes(1);
  await own.close();
});
