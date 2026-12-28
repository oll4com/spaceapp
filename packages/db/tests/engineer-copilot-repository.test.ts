// Engineer Copilot storage (migration 0438, plan clipboard:Gi_zzOto4H1X S2): the same scenarios on the in-memory store and on a real,
// disposable PostgreSQL (skipped with a reason when Docker is missing): the duplicate guard survives as one open project per key; many
// projects lease at once (the operator's 10 parallel projects, nous_msg:b777c810) while overlapping areas wait and never hold the others
// back; status moves only as allowed; leases expire back to READY and BLOCK after three; memory and the feed round-trip.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { engineerProjectSubmitSchema, type EngineerProjectSubmit } from "@space/contracts";
import { InMemoryEngineerCopilotRepository, PostgresEngineerCopilotRepository, type EngineerCopilotRepository } from "../src/engineer-copilot-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const owner = "user:engineer";
const other = "user:engineer-other";
const LEASE = 30 * 60_000;
const submit = (title: string, extra: Partial<EngineerProjectSubmit> = {}) =>
  engineerProjectSubmitSchema.parse({ kind: "FIX", title, brief: `Brief: ${title}`, source: "NOUS", ...extra });

/** A clock the test moves; both stores read it. */
function clock() {
  let at = Date.parse("2026-12-05T10:00:00.000Z");
  return { now: () => new Date(at).toISOString(), advance: (ms: number) => { at += ms; } };
}

function scenarios(make: (now: () => string) => Promise<EngineerCopilotRepository>) {
  it("keeps one open project per dedupe key and records the duplicate", async () => {
    const repo = await make(clock().now);
    const first = await repo.submit(owner, submit("Fix queue timeout", { sourceRef: "q-1" }), "QUEUED");
    const again = await repo.submit(owner, submit("Fix queue timeout (again)", { sourceRef: "q-1" }), "QUEUED");
    expect(first.duplicate).toBe(false);
    expect(again).toMatchObject({ duplicate: true, project: { id: first.project.id } });
    expect((await repo.listEvents(owner, { projectId: first.project.id, types: ["DUPLICATE"] }))).toHaveLength(1);
    // Another owner and a closed project do not count.
    expect((await repo.submit(other, submit("Fix queue timeout", { sourceRef: "q-1" }), "QUEUED")).duplicate).toBe(false);
    expect(await repo.move(owner, first.project.id, "CANCELLED", {}, LEASE)).toMatchObject({ status: "CANCELLED" });
    expect((await repo.submit(owner, submit("Fix queue timeout", { sourceRef: "q-1" }), "QUEUED")).duplicate).toBe(false);
  });

  it("releases a held project to READY and clears its pane", async () => {
    const repo = await make(clock().now);
    const { project } = await repo.submit(owner, submit("Held for protected code"), "QUEUED");
    expect(await repo.move(owner, project.id, "NEEDS_DECISION", { blockedReason: "protected", paneId: "pane:LeadPane0001" }, LEASE)).toMatchObject({ status: "NEEDS_DECISION" });
    expect(await repo.move(owner, project.id, "READY", {}, LEASE)).toMatchObject({ status: "READY", paneId: null });
  });

  it("leases ten projects at once and skips only the ones whose areas are held", async () => {
    const time = clock();
    const repo = await make(time.now);
    for (let index = 0; index < 12; index += 1) {
      await repo.submit(owner, submit(`Project ${index}`, { areas: [`apps/api/src/area-${index}/**`] }), "READY");
      time.advance(1000);
    }
    const blocker = await repo.submit(owner, submit("Touches area 0 again", { areas: ["apps/api/src/area-0/service.ts"], priority: 0 }), "READY");
    const leased = [];
    for (let slot = 0; slot < 10; slot += 1) leased.push(await repo.leaseNext(owner, LEASE, "claude:opus"));
    expect(leased.every(Boolean)).toBe(true);
    expect(new Set(leased.map((project) => project!.id)).size).toBe(10);
    expect(await repo.countActive(owner)).toBe(10);
    // Priority 0 went first; "Project 0" (same area) waits while the eleventh and twelfth slots still fill.
    expect(leased[0]!.id).toBe(blocker.project.id);
    expect(leased.map((project) => project!.title)).not.toContain("Project 0");
    const more = [await repo.leaseNext(owner, LEASE, "claude:opus"), await repo.leaseNext(owner, LEASE, "claude:opus")];
    expect(more.map((project) => project?.title)).toEqual(["Project 10", "Project 11"]);
    expect(await repo.leaseNext(owner, LEASE, "claude:opus")).toBeNull();
    // Once the holder finishes, the waiting project leases.
    await repo.move(owner, blocker.project.id, "RUNNING", { paneId: "pane:worker0001" }, LEASE);
    await repo.move(owner, blocker.project.id, "DONE", {}, LEASE);
    expect((await repo.leaseNext(owner, LEASE, "claude:opus"))?.title).toBe("Project 0");
  });

  it("moves only as allowed and records pane, ticket and finish time", async () => {
    const repo = await make(clock().now);
    const { project } = await repo.submit(owner, submit("Upgrade", { kind: "UPGRADE" }), "QUEUED");
    expect(await repo.move(owner, project.id, "RUNNING", {}, LEASE)).toBeNull();
    expect(await repo.triage(owner, project.id, { areas: ["packages/db/**"], priority: 1, model: "gpt-6-astra" })).toMatchObject({ status: "READY", priority: 1, areas: ["packages/db/**"], model: "gpt-6-astra" });
    expect(await repo.leaseNext(owner, LEASE, "claude:opus")).toBeNull();
    expect((await repo.submit(owner, submit("Astra at submit", { model: "gpt-6-astra" }), "READY")).project.model).toBe("gpt-6-astra");
    expect(await repo.triage(owner, project.id, { model: null })).toMatchObject({ model: null });
    expect(await repo.triage(owner, project.id, { priority: 1 })).toMatchObject({ model: null });
    expect(await repo.triage(owner, project.id, { model: "gpt-6-astra" })).toMatchObject({ model: "gpt-6-astra" });
    expect(await repo.triage(owner, project.id, { priority: 1 })).toMatchObject({ model: "gpt-6-astra" });
    const leased = await repo.leaseNext(owner, LEASE, "gpt-6-astra");
    expect(leased).toMatchObject({ id: project.id, status: "LEASED" });
    expect(leased!.leaseUntil).not.toBeNull();
    const running = await repo.move(owner, project.id, "RUNNING", { paneId: "pane:worker0001", branch: "feat/x" }, LEASE);
    expect(running).toMatchObject({ status: "RUNNING", paneId: "pane:worker0001", model: "gpt-6-astra", branch: "feat/x" });
    const waiting = await repo.move(owner, project.id, "WAITING_QUEUE", { ticket: "q-20261205-1" }, LEASE);
    expect((await repo.move(owner, project.id, "RUNNING", { ticket: "q-20261205-1" }, LEASE))!.tickets).toEqual(["q-20261205-1"]);
    expect(waiting!.tickets).toEqual(["q-20261205-1"]);
    const done = await repo.move(owner, project.id, "DONE", {}, LEASE);
    expect(done).toMatchObject({ status: "DONE", leaseUntil: null });
    expect(done!.finishedAt).not.toBeNull();
    expect(await repo.move(owner, project.id, "RUNNING", {}, LEASE)).toBeNull();
    expect(await repo.move(other, project.id, "CANCELLED", {}, LEASE)).toBeNull();
  });

  it("renews only from the project's own pane, expires to READY and blocks after three", async () => {
    const time = clock();
    const repo = await make(time.now);
    const { project } = await repo.submit(owner, submit("Check", { kind: "CHECK" }), "READY");
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await repo.leaseNext(owner, LEASE, "claude:opus");
      await repo.move(owner, project.id, "RUNNING", { paneId: "pane:worker0001" }, LEASE);
      expect(await repo.renewLease(owner, project.id, "pane:otherpane1", LEASE)).toBeNull();
      time.advance(20 * 60_000);
      expect(await repo.renewLease(owner, project.id, "pane:worker0001", LEASE)).toMatchObject({ status: "RUNNING" });
      time.advance(20 * 60_000);
      expect((await repo.expireLeases()).requeued).toHaveLength(0);
      time.advance(11 * 60_000);
      const expired = await repo.expireLeases();
      if (attempt < 3) expect(expired.requeued).toMatchObject([{ id: project.id, status: "READY", paneId: null, attempts: attempt }]);
      else expect(expired.blocked).toMatchObject([{ id: project.id, status: "BLOCKED", attempts: 3 }]);
    }
  });

  it("23/12: keeps a project past its lease with its open tab, and blocks it after three", async () => {
    const time = clock();
    const repo = await make(time.now);
    const { project } = await repo.submit(owner, submit("Kept"), "READY");
    await repo.leaseNext(owner, LEASE, "claude:opus");
    await repo.move(owner, project.id, "RUNNING", { paneId: "pane:worker0001" }, LEASE);
    for (const attempts of [1, 2]) {
      time.advance(31 * 60_000);
      expect(await repo.expireLeases(["pane:worker0001"])).toMatchObject({ requeued: [], blocked: [], kept: [{ id: project.id, status: "RUNNING", paneId: "pane:worker0001", attempts }] });
      expect((await repo.expireLeases(["pane:worker0001"])).kept).toHaveLength(0);
    }
    time.advance(31 * 60_000);
    expect(await repo.expireLeases(["pane:worker0001"])).toMatchObject({ kept: [], blocked: [{ id: project.id, status: "BLOCKED", leaseUntil: null }] });
  });

  it("moves a project to its quota successor only from the pane that holds it (13/12 engproj:WcKqrCAp-Kwo)", async () => {
    const time = clock();
    const repo = await make(time.now);
    const { project } = await repo.submit(owner, submit("Handover"), "READY");
    await repo.leaseNext(owner, LEASE, "claude:opus");
    await repo.move(owner, project.id, "RUNNING", { paneId: "pane:worker0001" }, LEASE);
    time.advance(25 * 60_000);
    expect(await repo.transferPane(owner, project.id, "pane:otherpane1", "pane:worker0002", LEASE)).toBeNull();
    expect(await repo.transferPane(other, project.id, "pane:worker0001", "pane:worker0002", LEASE)).toBeNull();
    expect(await repo.transferPane(owner, project.id, "pane:worker0001", "pane:worker0002", LEASE)).toMatchObject({ status: "RUNNING", paneId: "pane:worker0002" });
    // The successor's lease starts again: the old pane's 25 minutes do not expire it.
    time.advance(10 * 60_000);
    expect((await repo.expireLeases()).requeued).toHaveLength(0);
    expect(await repo.renewLease(owner, project.id, "pane:worker0001", LEASE)).toBeNull();
    expect(await repo.renewLease(owner, project.id, "pane:worker0002", LEASE)).toMatchObject({ paneId: "pane:worker0002" });
    await repo.move(owner, project.id, "DONE", {}, LEASE);
    expect(await repo.transferPane(owner, project.id, "pane:worker0002", "pane:worker0003", LEASE)).toBeNull();
  });

  it("widens areas unless another active project holds one", async () => {
    const time = clock();
    const repo = await make(time.now);
    await repo.submit(owner, submit("A", { areas: ["apps/web/**"] }), "READY");
    time.advance(1000);
    await repo.submit(owner, submit("B", { areas: ["apps/api/src/nous/**"] }), "READY");
    const a = (await repo.leaseNext(owner, LEASE, "claude:opus"))!;
    const b = (await repo.leaseNext(owner, LEASE, "claude:opus"))!;
    expect(await repo.widenAreas(owner, a.id, ["apps/api/src/nous/tools.ts"])).toEqual({ conflict: { projectId: b.id, area: "apps/api/src/nous/**" } });
    expect(await repo.widenAreas(owner, a.id, ["packages/contracts/src/nous.ts"])).toMatchObject({ project: { areas: ["apps/web/**", "packages/contracts/src/nous.ts"] } });
  });

  it("keeps its own memory and feed", async () => {
    const repo = await make(clock().now);
    const saved = await repo.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "queue-batch", text: "Composition root size fails batches", area: "apps/api/src/app.ts",
      tags: ["queue"], source: "AGENT", projectId: null, pinned: false });
    await repo.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "queue-batch", text: "Composition root size fails dev batches", area: "apps/api/src/app.ts",
      tags: [], source: "AGENT", projectId: null, pinned: false });
    const found = await repo.listMemory(owner, { query: "composition batches" });
    expect(found).toMatchObject([{ id: saved.id, text: "Composition root size fails dev batches", tags: ["queue"] }]);
    await repo.touchMemories(owner, [saved.id]);
    expect((await repo.listMemory(owner, {}))[0]!.uses).toBe(1);
    expect(await repo.deleteMemory(other, saved.id)).toBe(false);
    expect(await repo.deleteMemory(owner, saved.id)).toBe(true);
    const { project } = await repo.submit(owner, submit("Feed"), "QUEUED");
    await repo.createEvent({ ownerUserId: owner, projectId: project.id, paneId: null, type: "NOTE", message: "triage later", payload: { a: 1 } });
    expect(await repo.listEvents(owner, { projectId: project.id })).toMatchObject([{ type: "NOTE", payload: { a: 1 } }]);
  });
}

describe("Engineer Copilot repository (in memory)", () => {
  scenarios(async (now) => new InMemoryEngineerCopilotRepository(now));
});

const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`Engineer Copilot repository on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  beforeAll(async () => {
    server = await startDisposablePostgres("engineer");
    await server.createDatabase("space_engineer_copilot");
    pool = server.pool("space_engineer_copilot", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'OPERATOR'), ($3, $4, 'OPERATOR')", [owner, "eng@space.local", other, "other@space.local"]);
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    await server?.stop();
  });
  scenarios(async (now) => {
    await pool.query("TRUNCATE engineer_copilot_events, engineer_copilot_memory, engineer_copilot_projects");
    return new PostgresEngineerCopilotRepository(pool as unknown as ConstructorParameters<typeof PostgresEngineerCopilotRepository>[0], now);
  });
  it("accepts ENGINEER_COPILOT panes and notifications", async () => {
    await pool.query(`INSERT INTO rooms(id,name,trace_id,owner_user_id,room_order) VALUES ('room:engineer01','Engineer','trace:engineer01','${owner}',0)`);
    await pool.query(`INSERT INTO panes(id,room_id,title,mode,status,pane_order,engineer_copilot_metadata) VALUES ('pane:engineer01','room:engineer01','Engineer Copilot','ENGINEER_COPILOT','IDLE',0,'{"version":1}'::jsonb)`);
    const source = await pool.query<{ ok: boolean }>("SELECT pg_get_constraintdef(oid) LIKE '%ENGINEER_COPILOT%' AS ok FROM pg_constraint WHERE conname = 'space_notifications_source_check'");
    expect(source.rows[0]?.ok).toBe(true);
  });
});
