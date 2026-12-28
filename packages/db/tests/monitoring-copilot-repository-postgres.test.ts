// Monitoring Copilot tables on a real, disposable PostgreSQL: migrations 0254 and 0255 apply on top of the full chain (pane metadata CHECK,
// the MONITORING_COPILOT notification source, the status CHECK per feed row type), and the repository round-trips alert episodes
// (refresh, resolve, a new episode when the same fingerprint fires again, the 30-day prune of resolved rows), the copilot's memory,
// the feed and the guardian cursor, and the self-healing action log (status moves only from the expected state, ACTION feed rows).
// Skips with a reason when Docker or the image is missing.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresMonitoringCopilotRepository, type MonitoringAlertRecord } from "../src/monitoring-copilot-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:monitoring";
const other = "user:monitoring-other";
const paneId = "pane:monitoring01";
const alert = (fingerprint: string, severity: MonitoringAlertRecord["severity"] = "CRITICAL"): MonitoringAlertRecord => ({ ownerUserId: owner, fingerprint,
  alertname: "TargetDown", severity, source: "PROMETHEUS", instance: "10.0.0.2:9100", job: "web_server", labels: { alertname: "TargetDown", severity: "critical" },
  summary: "Target down (web_server)", description: "10.0.0.2:9100 is down", startsAt: "2026-10-25T10:00:00.000Z" });

describe.skipIf(unavailable !== null)(`Monitoring Copilot repository on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  let repository: PostgresMonitoringCopilotRepository;

  beforeAll(async () => {
    server = await startDisposablePostgres("monitoring");
    await server.createDatabase("space_monitoring_copilot");
    pool = server.pool("space_monitoring_copilot", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'OPERATOR'), ($3, $4, 'OPERATOR')", [owner, "mon@space.local", other, "other@space.local"]);
    await pool.query(`INSERT INTO rooms(id,name,trace_id,owner_user_id,room_order) VALUES ('room:monitoring01','Monitoring','trace:monitoring01','${owner}',0);
      INSERT INTO panes(id,room_id,title,mode,status,pane_order) VALUES ('${paneId}','room:monitoring01','Monitoring Copilot','MONITORING_COPILOT','IDLE',0)`);
    repository = new PostgresMonitoringCopilotRepository(pool as unknown as ConstructorParameters<typeof PostgresMonitoringCopilotRepository>[0]);
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("checks the pane metadata version and the new notification source", async () => {
    await expect(pool.query(`UPDATE panes SET monitoring_copilot_metadata='{"version":"2"}'::jsonb WHERE id=$1`, [paneId])).rejects.toThrow();
    await pool.query(`UPDATE panes SET monitoring_copilot_metadata='{"version":1,"settings":{}}'::jsonb WHERE id=$1`, [paneId]);
    const source = await pool.query<{ def: string }>("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='space_notifications_source_check'");
    expect(source.rows[0]?.def).toContain("'MONITORING_COPILOT'");
    expect(source.rows[0]?.def).toContain("'SECURITY_COPILOT'");
    expect(source.rows[0]?.def).toContain("'AGENT'");
  });

  it("keeps one firing row per fingerprint, resolves what disappeared and starts a new episode when it fires again", async () => {
    const first = await repository.upsertFiring(alert("0f6830bc2f489a7d"));
    expect(first).toMatchObject({ created: true, alert: { state: "FIRING", endsAt: null, severity: "CRITICAL" } });
    const again = await repository.upsertFiring({ ...alert("0f6830bc2f489a7d"), summary: "Target down again" });
    expect(again).toMatchObject({ created: false, alert: { id: first.alert.id, summary: "Target down again" } });
    // A later, earlier start (the sender's first push had no startsAt, so Alertmanager showed endsAt) replaces the stored one; a later one never does.
    const earlier = await repository.upsertFiring({ ...alert("0f6830bc2f489a7d"), startsAt: "2026-10-25T09:00:00.000Z" });
    expect(Date.parse(earlier.alert.startsAt)).toBe(Date.parse("2026-10-25T09:00:00.000Z"));
    const later = await repository.upsertFiring({ ...alert("0f6830bc2f489a7d"), startsAt: "2026-10-26T09:00:00.000Z" });
    expect(Date.parse(later.alert.startsAt)).toBe(Date.parse("2026-10-25T09:00:00.000Z"));
    await repository.upsertFiring(alert("1111111111111111", "WARNING"));
    expect((await repository.listAlerts(owner, { state: "FIRING", limit: 10 })).map((row) => row.severity)).toEqual(["CRITICAL", "WARNING"]);
    const resolved = await repository.resolveMissing(owner, new Set(["1111111111111111"]));
    expect(resolved.map((row) => row.id)).toEqual([first.alert.id]);
    expect(resolved[0]).toMatchObject({ state: "RESOLVED" });
    expect(resolved[0]!.endsAt).not.toBeNull();
    const episode = await repository.upsertFiring(alert("0f6830bc2f489a7d"));
    expect(episode.created).toBe(true);
    expect(episode.alert.id).not.toBe(first.alert.id);
    expect(await repository.listAlerts(other, { limit: 10 })).toEqual([]);
    expect(await repository.getAlert(other, first.alert.id)).toBeNull();
    // Resolved rows are history: pruned once they ended before the cut, firing rows never.
    expect(await repository.pruneResolved(new Date(Date.now() - 60_000).toISOString())).toBe(0);
    expect(await repository.pruneResolved(new Date(Date.now() + 60_000).toISOString())).toBe(1);
    expect((await repository.listAlerts(owner, { limit: 10 })).every((row) => row.state === "FIRING")).toBe(true);
  });

  it("keeps the copilot's memory per kind, key and target, with full-text recall", async () => {
    const playbook = { ownerUserId: owner, kind: "PLAYBOOK" as const, key: "web1 down", text: "web1 down: qm start 100, then check http://10.0.0.2 twice",
      target: "web1", tags: ["web1"], source: "USER" as const, pinned: true };
    const first = await repository.upsertMemory(playbook);
    const second = await repository.upsertMemory({ ...playbook, text: "web1 down: qm start 100, wait 60 s, check http://10.0.0.2 twice", pinned: false });
    expect(second).toMatchObject({ id: first.id, pinned: true });
    expect((await repository.listMemory(owner, { query: "web1 start", limit: 5 })).map((row) => row.id)).toEqual([first.id]);
    await repository.touchMemories(owner, [first.id]);
    expect((await repository.updateMemory(owner, first.id, { tags: ["web1", "northwind"] }))!.uses).toBe(1);
    expect(await repository.deleteMemory(other, first.id)).toBe(false);
    expect(await repository.deleteMemory(owner, first.id)).toBe(true);
  });

  it("takes briefs atomically, refuses a status that does not fit the row type and resumes the guardian cursor", async () => {
    const brief = await repository.createEvent({ ownerUserId: owner, paneId, type: "BRIEF", status: "PENDING", message: "Why is OpenWrt TH slow?", payload: { requester: "NOUS" } });
    expect((await repository.takeNextBrief(owner, paneId))!.id).toBe(brief.id);
    expect(await repository.takeNextBrief(owner, paneId)).toBeNull();
    const question = await repository.createEvent({ ownerUserId: owner, paneId, type: "QUESTION", status: "OPEN", message: "Silence the RDP alerts tonight?", payload: {} });
    expect(await repository.updateEvent(owner, question.id, { status: "ANSWERED", payload: { answer: "yes" } }, ["OPEN"])).toMatchObject({ status: "ANSWERED", payload: { answer: "yes" } });
    await expect(repository.createEvent({ ownerUserId: owner, paneId, type: "GUARDIAN", status: "OPEN", message: "x", payload: {} })).rejects.toThrow();
    expect(await repository.latestGuardianCursor(owner)).toBeNull();
    await repository.createEvent({ ownerUserId: owner, paneId, type: "GUARDIAN", status: null, message: "OVPN DOWN (openwrt-th)", payload: { lokiNs: "1792926002804070201" } });
    expect(await repository.latestGuardianCursor(owner)).toBe("1792926002804070201");
    expect((await repository.listEvents(owner, paneId, { types: ["GUARDIAN"], limit: 5 })).length).toBe(1);
  });

  it("keeps the self-healing action log: a status moves only from the state it expects, newest first per target", async () => {
    const base = { ownerUserId: owner, paneId, target: "web1", alertIds: [], kind: "SERVICE_RESTART" as const, summary: "Restart LiteSpeed",
      commands: "ssh web1 systemctl restart lshttpd", backup: "", rollback: "ask the operator", reason: null };
    const go = await repository.createAction({ ...base, gate: "GO", status: "RUNNING" });
    expect(go).toMatchObject({ status: "RUNNING", verification: null, reviewEventId: null, finishedAt: null, alertIds: [] });
    expect(await repository.updateAction(owner, go.id, { status: "APPROVED" }, ["ASKED"])).toBeNull();
    const finishedAt = new Date().toISOString();
    expect(await repository.updateAction(owner, go.id, { status: "VERIFIED", verification: "lshttpd active", finishedAt }, ["RUNNING"])).toMatchObject({ status: "VERIFIED", verification: "lshttpd active" });
    const review = await repository.createEvent({ ownerUserId: owner, paneId, type: "REVIEW", status: "OPEN", message: "HOST_REBOOT on pve", payload: {} });
    const asked = await repository.createAction({ ...base, target: "pve", kind: "HOST_REBOOT", gate: "ASK", status: "ASKED", reason: "always asks" });
    expect(await repository.updateAction(owner, asked.id, { reviewEventId: review.id }, ["ASKED"])).toMatchObject({ reviewEventId: review.id, status: "ASKED" });
    // R13-14 (migration 0264): a held change and its review can be SUPERSEDED.
    const held = await repository.createEvent({ ownerUserId: owner, paneId, type: "REVIEW", status: "OPEN", message: "Restart LiteSpeed", payload: {} });
    expect(await repository.updateEvent(owner, held.id, { status: "SUPERSEDED" }, ["OPEN"])).toMatchObject({ status: "SUPERSEDED" });
    const moot = await repository.createAction({ ...base, target: "web2", gate: "ASK", status: "ASKED", reason: "Assist" });
    expect(await repository.updateAction(owner, moot.id, { status: "SUPERSEDED", verification: "the alert resolved" }, ["ASKED"])).toMatchObject({ status: "SUPERSEDED" });
    expect(await repository.updateAction(other, asked.id, { status: "APPROVED" }, ["ASKED"])).toBeNull();
    expect((await repository.listActions(owner, { limit: 10 })).map((row) => row.id)).toEqual([moot.id, asked.id, go.id]);
    expect((await repository.listActions(owner, { target: "web1", status: ["RUNNING"], limit: 10 }))).toEqual([]);
    expect((await repository.listActions(owner, { since: new Date(Date.now() + 60_000).toISOString(), limit: 10 }))).toEqual([]);
    await expect(repository.createAction({ ...base, kind: "REBOOT" as never, gate: "GO", status: "RUNNING" })).rejects.toThrow();
    await repository.createEvent({ ownerUserId: owner, paneId, type: "ACTION", status: null, message: "Started service restart on web1", payload: { actionId: go.id } });
    expect((await repository.listEvents(owner, paneId, { types: ["ACTION"], limit: 5 })).length).toBe(1);
  });
});
