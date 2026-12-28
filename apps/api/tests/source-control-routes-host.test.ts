import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { InMemorySpaceStore } from "@space/runtime";
import { WORKSPACE_ROOT } from "../src/files-service.js";
import { headers, sourceControlApp } from "./support/source-control-app.js";

// The workspace root comes from SPACE_WORKSPACE_ROOT, read when files-service loads, so it is set before the imports: a folder
// of this file's own, never the install root (EXT-C-F18: the public export rewrote that default to a path its CI lacks).
const workspace = await vi.hoisted(async () => {
  const [{ mkdtempSync }, { tmpdir }, { join }] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const previous = process.env.SPACE_WORKSPACE_ROOT;
  process.env.SPACE_WORKSPACE_ROOT = mkdtempSync(join(tmpdir(), "space-source-control-workspace-"));
  return { root: process.env.SPACE_WORKSPACE_ROOT, previous };
});
afterAll(async () => {
  if (workspace.previous === undefined) delete process.env.SPACE_WORKSPACE_ROOT; else process.env.SPACE_WORKSPACE_ROOT = workspace.previous;
  await rm(workspace.root, { recursive: true, force: true });
});
let app: FastifyInstance; let root: string; let project: string; let store: InMemorySpaceStore;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "space-source-control-routes-")); project = join(root, "project"); await mkdir(project);
  ({ app, store } = await sourceControlApp(root));
});
afterEach(async () => { await app?.close(); await rm(root, { recursive: true, force: true }); });
describe("authenticated source control API", () => {
  it("allows a workspace Project preset without requiring a room for it", async () => {
    expect(WORKSPACE_ROOT).toBe(workspace.root);
    const adminHeaders = headers("user:proof-preset");
    expect((await app.inject({ method: "POST", url: "/api/plugins/github/connect", headers: adminHeaders, payload: { credentials: { token: "proof-token" } } })).statusCode).toBe(200);
    const result = await app.inject({ method: "POST", url: "/api/source-control/bindings", headers: adminHeaders, payload: { projectPath: WORKSPACE_ROOT, provider: "github" } });
    expect(result.statusCode, result.body).toBe(200);
    // Source control reaches the owner's repositories and disk, which a USER never does (MU-001).
    const userHeaders = headers("user:proof-preset-user", true, "USER");
    expect((await app.inject({ method: "POST", url: "/api/plugins/github/connect", headers: userHeaders, payload: { credentials: { token: "proof-token" } } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/source-control/bindings", headers: userHeaders, payload: { projectPath: WORKSPACE_ROOT, provider: "github" } })).statusCode).toBe(404);
  });
  it("isolates plugin states and bindings and rejects stale mutation requests", async () => {
    const connected = await app.inject({ method: "POST", url: "/api/plugins/github/connect", headers: headers("user:proof-a"), payload: { credentials: { token: "proof-token" } } });
    expect(connected.statusCode).toBe(200); expect(connected.json().status).toBe("CONNECTED"); expect(connected.body).not.toContain("proof-token");
    const other = await app.inject({ url: "/api/plugins", headers: headers("user:proof-b") });
    expect(other.json().find((p: { id: string }) => p.id === "github").connection.status).toBe("NOT_CONNECTED");
    const bound = await app.inject({ method: "POST", url: "/api/source-control/bindings", headers: headers("user:proof-a"), payload: { projectPath: project, provider: "github" } });
    expect(bound.statusCode, bound.body).toBe(200); const bindingId = bound.json().id;
    expect((await app.inject({ url: `/api/source-control/status?bindingId=${bindingId}`, headers: headers("user:proof-b") })).statusCode).toBe(404);
    const initial = (await app.inject({ url: `/api/source-control/status?bindingId=${bindingId}`, headers: headers("user:proof-a") })).json();
    const initialized = await app.inject({ method: "POST", url: "/api/source-control/initialize", headers: headers("user:proof-a"), payload: { bindingId, expectedVersion: initial.version } });
    expect(initialized.statusCode).toBe(200);
    await writeFile(join(project, "file.txt"), "one\n");
    const snapshot = (await app.inject({ url: `/api/source-control/status?bindingId=${bindingId}`, headers: headers("user:proof-a") })).json();
    await writeFile(join(project, "file.txt"), "two\n");
    const stale = await app.inject({ method: "POST", url: "/api/source-control/stage", headers: headers("user:proof-a"), payload: { bindingId, expectedVersion: snapshot.version, paths: ["file.txt"] } });
    expect(stale.statusCode).toBe(409); expect(stale.json().error.code).toBe("STALE_STATE");
  });
});

describe("personal repository provider API", () => {
  it("validates settings and isolates providers from other owners and pane MCP toggles", async () => {
    const a = headers("user:proof-a"), b = headers("user:proof-b");
    for (const payload of [{ enabled: "false" }, { enabled: false, owner: "user:proof-b" }, {}]) {
      expect((await app.inject({ method: "POST", url: "/api/plugins/github/enabled", headers: a, payload })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: "POST", url: "/api/plugins/toString/enabled", headers: a, payload: { enabled: false } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/plugins/github/enabled", headers: a, payload: { enabled: false } })).statusCode).toBe(200);
    const states = await app.inject({ url: "/api/source-control/providers", headers: a });
    expect(states.statusCode).toBe(200);
    expect(states.json()).toHaveLength(6);
    expect(states.json()[0]).toMatchObject({ id: "github", enabled: false });
    expect((await app.inject({ url: "/api/source-control/providers", headers: b })).json()[0].enabled).toBe(true);
    const catalog = (await app.inject({ url: "/api/plugins", headers: a })).json();
    expect(catalog.find((p: { id: string }) => p.id === "github")).toMatchObject({ enabled: false, available: true });
  });
});

describe("phase two legacy wire compatibility", () => {
  it("preserves personal connection/list/binding responses, plugin metadata and project presets", async () => {
    const h = headers("user:proof-wire");
    const presets = [{ label: "Owned fixture", path: project }];
    await store.updateUserSettings("user:proof-wire", { projectPresets: presets });
    expect((await app.inject({ method: "POST", url: "/api/plugins/github/connect", headers: h, payload: { credentials: { token: "proof-token" } } })).statusCode).toBe(200);
    const connections = await app.inject({ url: "/api/source-control/connections", headers: h });
    expect(connections.statusCode).toBe(200);
    expect(connections.json().map((c: { provider: string }) => c.provider)).toEqual(["github", "gitea"]);
    expect(connections.json()[0]).toMatchObject({ provider: "github", serverUrl: "https://github.com", status: "CONNECTED", accountLogin: "proof", enabled: true, error: null });
    expect(connections.json()[0]).not.toHaveProperty("credentialRef");
    expect(connections.json()[0]).not.toHaveProperty("ownerUserId");
    const repositories = await app.inject({ url: "/api/source-control/repositories?provider=github&page=2", headers: h });
    expect(repositories.statusCode).toBe(200);
    expect(repositories.json()).toEqual({ data: [], nextPage: null });
    const before = (await app.inject({ url: "/api/plugins", headers: h })).json().find((p: { id: string }) => p.id === "github");
    const binding = await app.inject({ method: "POST", url: "/api/source-control/bindings", headers: h, payload: { projectPath: project, provider: "github" } });
    expect(binding.statusCode).toBe(200);
    expect(binding.json()).toMatchObject({ id: expect.stringMatching(/^git_binding_[a-f0-9]{32}$/), kind: "provider", provider: "github", projectPath: project, repository: null, isDefault: false });
    for (const enabled of [false, true]) {
      expect((await app.inject({ method: "POST", url: "/api/plugins/github/enabled", headers: h, payload: { enabled } })).statusCode).toBe(200);
    }
    expect((await app.inject({ method: "POST", url: "/api/plugins/github/disconnect", headers: h })).statusCode).toBe(200);
    expect((await app.inject({ url: `/api/source-control/status?bindingId=${binding.json().id}`, headers: h })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/plugins/github/connect", headers: h, payload: { credentials: { token: "proof-token" } } })).statusCode).toBe(200);
    const rebound = await app.inject({ method: "POST", url: "/api/source-control/bindings", headers: h, payload: { projectPath: project, provider: "github" } });
    expect(rebound.json()).toEqual(binding.json());
    const after = (await app.inject({ url: "/api/plugins", headers: h })).json().find((p: { id: string }) => p.id === "github");
    for (const key of ["mcpCommand", "mcpArgs", "authFields", "displayName", "icon"]) expect(after[key]).toEqual(before[key]);
    expect((await store.getUserSettings("user:proof-wire")).projectPresets).toEqual(presets);
  });
});
