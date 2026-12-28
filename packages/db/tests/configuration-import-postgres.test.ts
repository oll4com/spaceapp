import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { spaceConfigBundleSchema } from "@space/contracts";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { PostgresSpaceStore } from "../src/space-store.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();

describe.skipIf(unavailable !== null)(`configuration import on disposable PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  beforeAll(async () => { server = await startDisposablePostgres("config-import"); }, 120_000);
  afterAll(async () => { await server?.stop(); }, 120_000);

  it("imports providers unvalidated, keeps this host's default and clears folders that do not exist here", async () => {
    await server.createDatabase("config_import");
    const pool = server.pool("config_import");
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
    await pool.query("INSERT INTO users(id,email,role) VALUES ('user:operator','operator@config.test','ADMIN')");
    const store = new PostgresSpaceStore(pool);
    await store.createProvider({ id: "lb-local", displayName: "LB local", type: "CODEX_LB", baseUrl: "http://127.0.0.1:4920/v1" });
    await pool.query("UPDATE providers SET status = 'VERIFIED', status_reason = 'checked here' WHERE id = 'lb-local'");
    const builtIn = (await store.listProviders()).find((provider) => provider.isBuiltIn)!;
    const defaultBefore = (await store.getProviderSettings()).defaultProviderId;

    const source = new InMemorySpaceStore();
    await source.createRoom({ name: "From host-a", initialPaneCount: 1 }, "trace-source", "user:operator");
    const exported = await source.exportConfigurationBundle({ userId: "user:operator" });
    const [room] = exported.data.rooms;
    const verified = { status: "VERIFIED", statusReason: null, healthCheckedAt: "2026-10-14T00:00:00.000Z", maskedKeyPrefix: null,
      routeProfile: "custom", backingProviderId: null, credentialRef: null, isBuiltIn: false } as const;
    const bundle = spaceConfigBundleSchema.parse({
      ...exported,
      data: {
        ...exported.data,
        rooms: [{ ...room!, projectPath: "/opt/missing-root", panes: room!.panes.map((pane) => ({ ...pane, status: "RUNNING", cwd: "/opt/missing-root/var/worktrees/space/wt-gone" })) }],
        providers: [
          { ...verified, id: "lb-local", displayName: "LB local", type: "CODEX_LB", baseUrl: "http://127.0.0.1:4920/v1" },
          // A custom provider that reuses a built-in id must not rewrite the built-in.
          { ...verified, id: builtIn.id, displayName: "Impostor", type: "CUSTOM", baseUrl: "https://impostor.example/v1" },
          { ...verified, id: "lb-246", displayName: "Codex LB 246", type: "CODEX_LB", baseUrl: "http://10.0.0.246:2455/v1" },
          { ...verified, id: "proof-provider-x", displayName: "Proof", type: "CUSTOM", baseUrl: "https://example.invalid/v1" }
        ],
        providerSettings: { ...exported.data.providerSettings!, defaultProviderId: "lb-246" }
      }
    });

    const result = await store.importConfigurationBundle(bundle, { mode: "replace", confirmReplace: true, targetUserId: "user:operator" });

    const providers = await pool.query<{ id: string; status: string; status_reason: string | null; health_checked_at: Date | null }>(
      "SELECT id, status, status_reason, health_checked_at FROM providers WHERE id IN ('lb-local','lb-246','proof-provider-x') ORDER BY id");
    expect(providers.rows).toEqual([
      // Same endpoint as the provider already here: its validation result stays.
      { id: "lb-246", status: "DISABLED", status_reason: "Imported from local. Run validation before using it on this host.", health_checked_at: null },
      { id: "lb-local", status: "VERIFIED", status_reason: "checked here", health_checked_at: null }
    ]);
    expect((await store.listProviders()).find((provider) => provider.id === builtIn.id)).toEqual(builtIn);
    expect((await store.getProviderSettings()).defaultProviderId).toBe(defaultBefore);
    const rooms = await pool.query<{ project_path: string | null; trace_id: string }>("SELECT project_path, trace_id FROM rooms WHERE owner_user_id = 'user:operator'");
    expect(rooms.rows).toEqual([{ project_path: null, trace_id: expect.not.stringMatching(/^trace-source$/) }]);
    const panes = await pool.query<{ status: string; cwd: string | null }>("SELECT p.status, p.cwd FROM panes p JOIN rooms r ON r.id = p.room_id WHERE r.owner_user_id = 'user:operator'");
    expect(panes.rows).toEqual([{ status: "IDLE", cwd: null }]);
    expect(result.warnings.join("\n")).toContain("Codex LB 246 points to http://10.0.0.246:2455/v1");
  }, 180_000);

  it("merges by default and replaces only the confirmed, imported sections (Record Retention Invariant)", async () => {
    await server.createDatabase("config_merge");
    const pool = server.pool("config_merge");
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
    await pool.query("INSERT INTO users(id,email,role) VALUES ('user:operator','operator@config.test','ADMIN')");
    const store = new PostgresSpaceStore(pool);
    await store.createRoom({ name: "Mine", initialPaneCount: 1 }, "trace-mine", "user:operator");
    await store.upsertClipboardItem({ ownerUserId: "user:operator", text: "My plan", source: "PLAN", title: "My plan", minimumModel: "gpt-5.6-sol" });
    await store.updateUserSettings("user:operator", { uiTheme: "classic", roomTheme: "steel" });

    const source = new InMemorySpaceStore();
    await source.createRoom({ name: "From backup", initialPaneCount: 1 }, "trace-source", "user:operator");
    await source.updateUserSettings("user:operator", { uiTheme: "motion" });
    const bundle = await source.exportConfigurationBundle({ userId: "user:operator" });
    const names = async () => (await pool.query<{ name: string }>("SELECT name FROM rooms WHERE owner_user_id = 'user:operator' ORDER BY name")).rows.map((row) => row.name);
    const plans = async () => (await pool.query<{ text: string }>("SELECT text FROM clipboard_items WHERE source = 'PLAN'")).rows.map((row) => row.text);

    await store.importConfigurationBundle(bundle, { targetUserId: "user:operator" });
    expect(await names()).toEqual(["From backup", "Mine"]);
    expect(await plans()).toEqual(["My plan"]);
    expect(await store.getUserSettings("user:operator")).toMatchObject({ uiTheme: "motion" });

    await expect(store.importConfigurationBundle(bundle, { mode: "replace", targetUserId: "user:operator" })).rejects.toThrow(/confirm Replace/);
    await store.importConfigurationBundle(bundle, { mode: "replace", confirmReplace: true, targetUserId: "user:operator", sections: ["userSettings"] });
    expect(await names()).toEqual(["From backup", "Mine"]);
    expect(await plans()).toEqual(["My plan"]);
  }, 180_000);
});
