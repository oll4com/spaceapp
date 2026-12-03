import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InMemorySpaceStore, type SpaceStore } from "@space/runtime";
import { PostgresSpaceStore } from "../src/index.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

// Operator 29/11 (nous_msg:7600fd2e): a Nous Cloud box runs no OpenCode. Its claim completes first setup (built on OpenCode's free
// model), Getting Started opens on Claude Code and cli:opencode reads disabled; every other install keeps OpenCode first.
async function expectBox(store: SpaceStore, box: boolean) {
  await store.initializeOwnerSetup({ tokenHash: "a".repeat(64), expiresAt: "2026-11-29T18:00:00.000Z" });
  const claimed = await store.claimOwnerSetup({
    tokenHash: "a".repeat(64), email: "owner@example.com", passwordHash: "hash", now: "2026-11-29T17:30:00.000Z"
  });
  expect(claimed.onboarding.isComplete).toBe(box);
  expect((await store.getOwnerOnboarding()).isComplete).toBe(box);
  const panes = await store.listPanes(claimed.onboarding.starterRoomId!);
  expect(panes.map((pane) => [pane.title.replace(/ \d+$/, ""), pane.terminalRuntimeId])).toEqual([box ? ["Claude Code CLI", "cli:claude"] : ["OpenCode CLI", "cli:opencode"]]);
  expect((await store.getCliRuntimeSetting("cli:opencode")).enabled).toBe(!box);
  expect((await store.listCliRuntimeSettings()).find((setting) => setting.runtimeId === "cli:opencode")?.enabled).toBe(!box);
  expect((await store.getCliRuntimeSetting("cli:claude")).enabled).toBe(true);
}

describe("Nous Cloud box without OpenCode (in memory)", () => {
  it("a box completes setup at claim, starts on Claude Code and hides OpenCode", () => expectBox(new InMemorySpaceStore({ managedBox: true }), true));
  it("any other install keeps the OpenCode first setup", () => expectBox(new InMemorySpaceStore(), false));
});

const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`Nous Cloud box without OpenCode on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  beforeAll(async () => { server = await startDisposablePostgres("box-no-opencode"); }, 120_000);
  afterAll(async () => { await server?.stop(); }, 120_000);
  const fresh = async (name: string, box: boolean) => {
    await server.createDatabase(name);
    const pool = server.pool(name);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
    return new PostgresSpaceStore(pool, { managedBox: box });
  };
  it("a box completes setup at claim, starts on Claude Code and hides OpenCode", async () => expectBox(await fresh("box_yes", true), true), 60_000);
  it("any other install keeps the OpenCode first setup", async () => expectBox(await fresh("box_no", false), false), 60_000);
  it("a box claimed by an older build reads set up and hides OpenCode after the update", async () => {
    await expectBox(await fresh("box_old", false), false);
    const updated = new PostgresSpaceStore(server.pool("box_old"), { managedBox: true });
    expect((await updated.getOwnerOnboarding()).isComplete).toBe(true);
    expect((await updated.getCliRuntimeSetting("cli:opencode")).enabled).toBe(false);
  }, 60_000);
});
