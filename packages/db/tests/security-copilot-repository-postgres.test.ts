// Security Copilot tables on a real, disposable PostgreSQL: migration 0246 applies on top of the full chain (pane metadata CHECK,
// the SECURITY_COPILOT notification source, the status CHECK per feed row type), and the repository round-trips hosts with their
// inventory, findings (refresh, reopen, auto-close), the action log's guarded transitions, the copilot's memory and the feed.
// Skips with a reason when Docker or the image is missing.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SecurityAdvisory, SecurityInventory } from "@space/contracts";
import { InMemorySecurityCopilotRepository, PostgresSecurityCopilotRepository, securityFindingKey, type SecurityCopilotRepository } from "../src/security-copilot-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:security";
const other = "user:security-other";
const paneId = "pane:security01";
const advisory = (id: string, sources: SecurityAdvisory["sources"]): SecurityAdvisory => ({ id, aliases: [], sources, title: id, severity: "HIGH", cvss: null, epss: null,
  kev: false, kevAddedAt: null, publishedAt: null, references: [] });
const inventory: SecurityInventory = { alias: "web1", label: "Web 1", reach: "SSH", os: { family: "ALMALINUX", version: "8.10", kernel: "4.18.0" },
  packages: [{ name: "kernel", version: "4.18.0-553.159.1.el8_10" }], products: [], libraries: [], pendingSecurity: [], listening: [22], rebootRequired: false };

// 28/10/2026: host-a's node 22.23.0 finding, NOT_AFFECTED for older CVEs, absorbed the KEV CVE-2026-111497 and stayed closed.
async function triagedFindingReopens(repository: SecurityCopilotRepository, hostId: string) {
  const record = { ownerUserId: owner, hostId, advisoryId: "NVD:node", advisory: { ...advisory("NVD:node", ["NVD"]), aliases: ["CVE-2026-58043"] },
    package: "node:/usr/local/bin/node", installedVersion: "22.23.0", fixedVersion: null, priority: "P1" as const };
  const first = await repository.upsertFinding(record);
  await repository.updateFinding(owner, first.finding.id, { status: "NOT_AFFECTED", note: "no --permission flag" });
  expect(await repository.upsertFinding(record)).toMatchObject({ reopened: false, finding: { status: "NOT_AFFECTED" } });
  const kev = await repository.upsertFinding({ ...record, advisory: { ...record.advisory, kev: true, aliases: ["CVE-2026-111497", "CVE-2026-58043"] }, priority: "P0" });
  expect(kev).toMatchObject({ reopened: true, finding: { id: first.finding.id, status: "NEW", closedAt: null, priority: "P0" } });
}

// listHostViews gives what hostList built from every host's whole inventory until 18/12, in the same order.
async function hostViewsMatchTheOldList(repository: SecurityCopilotRepository) {
  const base = { ownerUserId: owner, reach: "SSH" as const, osFamily: "ALMALINUX" as const, osVersion: "8.10", kernel: "4.18.0", status: "ACTIVE" as const, note: null };
  await repository.upsertHost({ ...base, alias: "view-b", label: "View B" }, { ...inventory, alias: "view-b", pendingSecurity: [{ package: "kernel" }], rebootRequired: true });
  await repository.upsertHost({ ...base, alias: "view-a", label: "View A" }, inventory);
  await repository.upsertHost({ ...base, alias: "view-c", label: "View C" });
  const old = (await repository.listHosts(owner)).map(({ inventory: body, ...host }) => ({ ...host, packages: body?.packages.length ?? 0, pendingSecurity: body?.pendingSecurity.length ?? 0, rebootRequired: body?.rebootRequired ?? false }));
  const views = await repository.listHostViews(owner);
  expect(views).toEqual(old);
  expect(views.map((host) => Object.keys(host))).toEqual(old.map((host) => Object.keys(host)));
  expect(views.filter((host) => host.alias.startsWith("view-")).map((host) => [host.alias, host.packages, host.pendingSecurity, host.rebootRequired]))
    .toEqual([["view-a", 1, 0, false], ["view-b", 1, 1, true], ["view-c", 0, 0, false]]);
}

describe("Security Copilot repository in memory", () => {
  it("lists hosts without their inventory as hostList built them", async () => {
    await hostViewsMatchTheOldList(new InMemorySecurityCopilotRepository());
  });
  it("reopens a triaged finding when its advisory gains a CVE", async () => {
    await triagedFindingReopens(new InMemorySecurityCopilotRepository(), "sechost:memory01");
  });
});

describe.skipIf(unavailable !== null)(`Security Copilot repository on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  let repository: PostgresSecurityCopilotRepository;

  beforeAll(async () => {
    server = await startDisposablePostgres("security");
    await server.createDatabase("space_security_copilot");
    pool = server.pool("space_security_copilot", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'OPERATOR'), ($3, $4, 'OPERATOR')", [owner, "sec@space.local", other, "other@space.local"]);
    await pool.query(`INSERT INTO rooms(id,name,trace_id,owner_user_id,room_order) VALUES ('room:security01','Security','trace:security01','${owner}',0);
      INSERT INTO panes(id,room_id,title,mode,status,pane_order) VALUES ('${paneId}','room:security01','Security Copilot','SECURITY_COPILOT','IDLE',0)`);
    repository = new PostgresSecurityCopilotRepository(pool as unknown as ConstructorParameters<typeof PostgresSecurityCopilotRepository>[0]);
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("checks the pane metadata version and the new notification source", async () => {
    await expect(pool.query(`UPDATE panes SET security_copilot_metadata='{"version":"2"}'::jsonb WHERE id=$1`, [paneId])).rejects.toThrow();
    await pool.query(`UPDATE panes SET security_copilot_metadata='{"version":1,"settings":{}}'::jsonb WHERE id=$1`, [paneId]);
    const source = await pool.query<{ def: string }>("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='space_notifications_source_check'");
    expect(source.rows[0]?.def).toContain("'SECURITY_COPILOT'");
    expect(source.rows[0]?.def).toContain("'VIDEO'");
  });

  it("keeps one host per alias and replaces its inventory", async () => {
    const base = { ownerUserId: owner, alias: "web1", label: "Web 1", reach: "SSH" as const, osFamily: "ALMALINUX" as const, osVersion: "8.10", kernel: "4.18.0", status: "ACTIVE" as const, note: null };
    const first = await repository.upsertHost(base, inventory);
    const second = await repository.upsertHost({ ...base, status: "UNREACHABLE", note: "timeout" });
    expect(second.id).toBe(first.id);
    expect(second.inventory?.packages[0]!.name).toBe("kernel");
    expect(second.status).toBe("UNREACHABLE");
    expect(await repository.listHosts(other)).toEqual([]);
    expect(await repository.listOwners()).toContain(owner);
  });

  it("refreshes, reopens and closes findings", async () => {
    const host = (await repository.listHosts(owner))[0]!;
    const record = { ownerUserId: owner, hostId: host.id, advisoryId: "ALSA-2026:87375", advisory: advisory("ALSA-2026:87375", ["DISTRO"]), package: "kernel",
      installedVersion: "4.18.0-553.159.1.el8_10", fixedVersion: "4.18.0-553.177.1.el8_10", priority: "P2" as const };
    const created = await repository.upsertFinding(record);
    expect(created).toMatchObject({ created: true, reopened: false, finding: { status: "NEW", priority: "P2" } });
    const raised = await repository.upsertFinding({ ...record, priority: "P0" });
    expect(raised).toMatchObject({ created: false, finding: { id: created.finding.id, priority: "P0" } });
    expect((await repository.upsertFinding({ ...record, priority: "P3" })).finding.priority).toBe("P0");
    const news = await repository.upsertFinding({ ...record, advisoryId: "CVE-2026-1", advisory: advisory("CVE-2026-1", ["NEWS"]), package: "php", priority: "P1" });
    const closed = await repository.closeResolved(owner, host.id, ["DISTRO", "OSV"], new Set(), "No longer in the inventory");
    expect(closed.map((row) => row.id)).toEqual([created.finding.id]);
    expect((await repository.getFinding(owner, news.finding.id))!.status).toBe("NEW");
    const reopened = await repository.upsertFinding(record);
    expect(reopened).toMatchObject({ reopened: true, finding: { status: "NEW", closedAt: null } });
    expect(await repository.closeResolved(owner, host.id, ["DISTRO"], new Set([securityFindingKey(record.advisoryId, "kernel")]), "x")).toEqual([]);
    const mitigated = await repository.updateFinding(owner, news.finding.id, { status: "MITIGATED", note: "WAF rule", confirmedBy: "https://www.php.net/x" });
    expect(mitigated).toMatchObject({ status: "MITIGATED", note: "WAF rule", confirmedBy: "https://www.php.net/x" });
    expect(mitigated!.closedAt).not.toBeNull();
    expect((await repository.listFindings(owner, { status: ["NEW"], limit: 10 })).map((row) => row.package)).toEqual(["kernel"]);
    expect(await repository.getFinding(other, news.finding.id)).toBeNull();
  });

  it("reopens a triaged finding when its advisory gains a CVE", async () => {
    await triagedFindingReopens(repository, (await repository.listHosts(owner))[0]!.id);
  });

  it("logs actions with guarded transitions", async () => {
    const host = (await repository.listHosts(owner))[0]!;
    const action = await repository.createAction({ ownerUserId: owner, paneId, hostId: host.id, findingIds: [], kind: "PACKAGE_UPGRADE", summary: "kernel",
      commands: "dnf -y upgrade kernel", backup: "vzdump 100", rollback: "boot the previous kernel", gate: "GO", reason: null, status: "RUNNING" });
    expect(await repository.updateAction(owner, action.id, { status: "APPROVED" }, ["ASKED"])).toBeNull();
    const done = await repository.updateAction(owner, action.id, { status: "VERIFIED", verification: "uname -r", finishedAt: new Date().toISOString() }, ["RUNNING"]);
    expect(done).toMatchObject({ status: "VERIFIED", verification: "uname -r" });
    const asked = await repository.createAction({ ownerUserId: owner, paneId, hostId: host.id, findingIds: [], kind: "SERVICE_RESTART", summary: "gateway",
      commands: "systemctl restart space-gateway", backup: "", rollback: "systemctl start space-gateway", gate: "ASK", reason: "Assist", status: "ASKED" });
    expect(await repository.updateAction(owner, asked.id, { status: "SUPERSEDED", verification: "started 12:18" }, ["ASKED"])).toMatchObject({ status: "SUPERSEDED" });
    expect((await repository.listActions(owner, { hostId: host.id, since: new Date(Date.now() - 3600_000).toISOString(), limit: 10 })).length).toBe(2);
  });

  it("keeps the copilot's memory per kind, key and host, with full-text recall", async () => {
    const host = (await repository.listHosts(owner))[0]!;
    const rule = { ownerUserId: owner, kind: "RULE" as const, key: "old shop", text: "Never touch the old northwind.example shop on web1", hostId: host.id, tags: ["web1"], source: "USER" as const, pinned: true };
    const first = await repository.upsertMemory(rule);
    const second = await repository.upsertMemory({ ...rule, text: "Never touch the old northwind.example shop (rule 914f72f5)", pinned: false });
    expect(second).toMatchObject({ id: first.id, pinned: true });
    expect((await repository.listMemory(owner, { query: "touch shop", limit: 5 })).map((row) => row.id)).toEqual([first.id]);
    await repository.touchMemories(owner, [first.id]);
    expect((await repository.updateMemory(owner, first.id, { tags: ["web1", "northwind"] }))!.uses).toBe(1);
    expect(await repository.deleteMemory(other, first.id)).toBe(false);
    expect(await repository.deleteMemory(owner, first.id)).toBe(true);
  });

  it("takes briefs atomically and refuses a status that does not fit the row type", async () => {
    const brief = await repository.createEvent({ ownerUserId: owner, paneId, type: "BRIEF", status: "PENDING", message: "Check PHP everywhere", payload: { requester: "NOUS" } });
    expect((await repository.takeNextBrief(owner, paneId))!.id).toBe(brief.id);
    expect(await repository.takeNextBrief(owner, paneId)).toBeNull();
    const review = await repository.createEvent({ ownerUserId: owner, paneId, type: "REVIEW", status: "OPEN", message: "Reboot web1", payload: {} });
    expect(await repository.updateEvent(owner, review.id, { status: "APPROVED" }, ["OPEN"])).toMatchObject({ status: "APPROVED" });
    // R13-14 (migration 0264): a held change and its review can be SUPERSEDED.
    const held = await repository.createEvent({ ownerUserId: owner, paneId, type: "REVIEW", status: "OPEN", message: "Restart the gateway", payload: {} });
    expect(await repository.updateEvent(owner, held.id, { status: "SUPERSEDED" }, ["OPEN"])).toMatchObject({ status: "SUPERSEDED" });
    await expect(repository.createEvent({ ownerUserId: owner, paneId, type: "NOTE", status: "OPEN", message: "x", payload: {} })).rejects.toThrow();
    expect((await repository.listEvents(owner, paneId, { types: ["REVIEW"], limit: 5 })).length).toBe(2);
  });

  it("takes an E2B host and forgets a gone host with its findings in one statement (12/12)", async () => {
    const host = await repository.upsertHost({ ownerUserId: owner, alias: "e2b:template", label: "E2B box template", reach: "E2B", osFamily: "UBUNTU", osVersion: "24.04",
      kernel: "", status: "ACTIVE", note: null, server: "e2b" });
    await repository.upsertFinding({ ownerUserId: owner, hostId: host.id, advisoryId: "DEBSEC:glibc", advisory: advisory("DEBSEC:glibc", ["DISTRO"]), package: "glibc",
      installedVersion: "2.39-0ubuntu8.9", fixedVersion: "2.39-0ubuntu8.12", priority: "P2" });
    expect(await repository.deleteHost(other, host.id)).toBe(false);
    expect(await repository.deleteHost(owner, host.id)).toBe(true);
    expect(await repository.getHost(owner, host.id)).toBeNull();
    expect((await repository.listFindings(owner, { hostId: host.id })).length).toBe(0);
  });

  it("lists hosts without their inventory in SQL as hostList built them", async () => {
    await hostViewsMatchTheOldList(repository);
  });
});
