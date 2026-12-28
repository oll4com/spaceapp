// Mail Copilot's action log on a real, disposable PostgreSQL: migration 0196 applies on top of the full chain,
// actions round-trip with their filters, a learned rule and the new event types pass the widened checks, and
// old rows are pruned. Skips with a reason when Docker or the image is missing.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InMemoryMailCopilotRepository, PostgresMailCopilotRepository, type MailCopilotRepository } from "../src/mail-copilot-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:mail";

// listOpenPrompts gives what pendingItems filtered from every QUESTION/ANSWERED/REVIEW_* event until 18/12, in the same order.
async function openPromptsMatchTheOldFilter(repository: MailCopilotRepository) {
  const event = (paneId: string, type: string, payload: Record<string, unknown>) => repository.createEvent({ ownerUserId: owner, paneId, runId: null, accountEmail: null, threadId: null,
    messageId: null, type, status: null, message: type, payload });
  await event("pane:mail00001", "QUESTION", { questionId: "q1" });
  await event("pane:mail00001", "QUESTION", { questionId: "q2" });
  await event("pane:mail00001", "ANSWERED", { questionId: "q1" });
  await event("pane:mail00001", "REVIEW_REQUESTED", { reviewId: "r1" });
  await event("pane:mail00001", "REVIEW_REQUESTED", { reviewId: "r2" });
  await event("pane:mail00001", "REVIEW_DECIDED", { reviewId: "r1" });
  await event("pane:mail00002", "QUESTION", { questionId: "q3" });
  // Answered in another pane: still open in pane 1, closed across the owner's panes.
  await event("pane:mail00002", "ANSWERED", { questionId: "q2" });
  const old = async (paneId: string | null) => {
    const events = await repository.listEvents(owner, { paneId, types: ["QUESTION", "ANSWERED", "REVIEW_REQUESTED", "REVIEW_DECIDED"] });
    const done = new Set(events.filter((entry) => entry.type === "ANSWERED" || entry.type === "REVIEW_DECIDED").map((entry) => String(entry.payload.questionId ?? entry.payload.reviewId ?? "")));
    return events.filter((entry) => (entry.type === "QUESTION" && !done.has(String(entry.payload.questionId))) || (entry.type === "REVIEW_REQUESTED" && !done.has(String(entry.payload.reviewId))));
  };
  for (const paneId of ["pane:mail00001", "pane:mail00002", null]) expect(await repository.listOpenPrompts(owner, paneId)).toEqual(await old(paneId));
  expect((await repository.listOpenPrompts(owner, "pane:mail00001")).map((entry) => entry.payload.questionId ?? entry.payload.reviewId).sort()).toEqual(["q2", "r2"]);
  expect((await repository.listOpenPrompts(owner, null)).map((entry) => entry.payload.questionId ?? entry.payload.reviewId).sort()).toEqual(["q3", "r2"]);
}

describe("mail copilot repository in memory", () => {
  it("lists the open questions and reviews as pendingItems filtered them", async () => {
    await openPromptsMatchTheOldFilter(new InMemoryMailCopilotRepository());
  });
});

describe.skipIf(unavailable !== null)(`mail copilot repository on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  let repository: PostgresMailCopilotRepository;

  beforeAll(async () => {
    server = await startDisposablePostgres("mail");
    await server.createDatabase("space_mail");
    pool = server.pool("space_mail", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'OPERATOR')", [owner, "mail@space.local"]);
    repository = new PostgresMailCopilotRepository(pool as unknown as ConstructorParameters<typeof PostgresMailCopilotRepository>[0]);
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("records the per-account action log, filters it, deletes and prunes rows", async () => {
    const base = { ownerUserId: owner, messageId: null, labelIds: [] as string[], subject: "Invoice 42", subjectKey: "invoice 0", ruleId: null };
    const archived = await repository.recordAction({ ...base, accountEmail: "info@example.com", threadId: "t1", action: "ARCHIVE", fromAddress: "billing@acme.com", fromDomain: "acme.com", actor: "OPERATOR", source: "GMAIL" });
    expect(archived).toMatchObject({ action: "ARCHIVE", labelIds: [], source: "GMAIL" });
    expect(archived.id).toMatch(/^mailact:/);
    await repository.recordAction({ ...base, accountEmail: "info@example.com", threadId: "t2", action: "MOVE", labelIds: ["Label_1"], fromAddress: "billing@acme.com", fromDomain: "acme.com", actor: "AGENT", source: "PANE", ruleId: "mailrule:abcdefgh" });
    await repository.recordAction({ ...base, accountEmail: "me@gmail.com", threadId: "t3", action: "TRASH", fromAddress: "billing@acme.com", fromDomain: "acme.com", actor: "OPERATOR", source: "PANE" });
    await repository.recordAction({ ...base, accountEmail: "info@example.com", threadId: "t4", action: "ARCHIVE", fromAddress: "old@acme.com", fromDomain: "acme.com", actor: "OPERATOR", source: "BACKFILL", occurredAt: "2025-01-01T00:00:00.000Z" });

    const sender = await repository.listActions(owner, { accountEmail: "info@example.com", fromAddress: "billing@acme.com", limit: 10 });
    expect(sender.map((row) => row.action)).toEqual(["MOVE", "ARCHIVE"]);
    expect(sender[0]).toMatchObject({ labelIds: ["Label_1"], actor: "AGENT", ruleId: "mailrule:abcdefgh" });
    expect((await repository.listActions(owner, { accountEmail: "info@example.com", fromDomain: "acme.com", actors: ["OPERATOR"], limit: 10 })).map((row) => row.threadId)).toEqual(["t1", "t4"]);
    expect(await repository.listActions(owner, { accountEmail: "info@example.com", threadId: "t1", actions: ["TRASH"], limit: 10 })).toEqual([]);
    expect((await repository.listActions(owner, { since: "2026-01-01T00:00:00.000Z", limit: 10 })).length).toBe(3);
    expect(await repository.listActions("user:other", { limit: 10 })).toEqual([]);
    // Migration 0197: a hand-off to the copilot ("Send to AI") is an action too, and the log filters by source.
    await repository.recordAction({ ...base, accountEmail: "info@example.com", threadId: "t5", action: "FIX", fromAddress: "root@pve.example", fromDomain: "pve.example", actor: "AGENT", source: "SPACE", ruleId: "mailrule:fixrule1" });
    expect((await repository.listActions(owner, { sources: ["SPACE"], limit: 10 })).map((row) => [row.threadId, row.action])).toEqual([["t5", "FIX"]]);
    const fix = await repository.createEvent({ ownerUserId: owner, paneId: null, runId: null, accountEmail: "info@example.com", threadId: "t5", messageId: null, type: "FIX_REQUESTED", status: "PENDING", message: "Fix it", payload: {} });
    // `since` compares whole milliseconds: an event is not newer than its own createdAt, and is newer than a millisecond before it.
    expect(await repository.listEvents(owner, { threadId: "t5", since: fix.createdAt, limit: 10 })).toEqual([]);
    expect((await repository.listEvents(owner, { threadId: "t5", since: new Date(Date.parse(fix.createdAt) - 1).toISOString(), limit: 10 })).map((row) => row.id)).toEqual([fix.id]);

    expect(await repository.deleteActions(owner, [archived.id])).toBe(1);
    expect(await repository.pruneActions("2026-01-01T00:00:00.000Z")).toBe(1);
    expect((await repository.listActions(owner, { limit: 10 })).map((row) => row.threadId).sort()).toEqual(["t2", "t3", "t5"]);
    // Migration 0276: every label is kept (until 31/10 at most 20).
    const labels = Array.from({ length: 25 }, (_, index) => `Label_${index}`);
    expect((await repository.recordAction({ ...base, accountEmail: "info@example.com", threadId: "t9", action: "LABEL", labelIds: labels, fromAddress: "a@acme.com", fromDomain: "acme.com", actor: "OPERATOR", source: "GMAIL" })).labelIds).toEqual(labels);
  });

  it("hands out the operator's hand-offs to the copilot before older triage items", async () => {
    for (const event of await repository.listEvents(owner, { status: ["PENDING", "TAKEN"], limit: 50 })) await repository.setItemStatus(owner, event.id, "DONE");
    const item = (type: "MAIL_RECEIVED" | "FIX_REQUESTED", threadId: string) => repository.createEvent({ ownerUserId: owner, paneId: null, runId: null, accountEmail: "queue@example.com", threadId, messageId: `${threadId}-m`, type, status: "PENDING", message: type, payload: {} });
    await repository.createEvent({ ownerUserId: owner, paneId: null, runId: null, accountEmail: "queue@example.com", threadId: "q0", messageId: "q0-m", type: "TRIAGE", status: "PENDING", message: "TRIAGE", payload: {} });
    await item("MAIL_RECEIVED", "q1");
    await item("FIX_REQUESTED", "q2");
    const take = (paneId: string) => repository.takeNextItem(owner, paneId, 60_000);
    const first = await take("pane:queue0001");
    expect(first?.threadId).toBe("q2");
    // 24/12: the pane's unreported item comes once more before new mail (its answer may have been lost); another pane never gets it.
    expect((await take("pane:queue0002"))?.threadId).toBe("q1");
    expect(await take("pane:queue0001")).toMatchObject({ id: first!.id, payload: { prevTakenByPaneId: "pane:queue0001", prevTakenAt: first!.payload.takenAt } });
    // New mail does not wait behind the older inbox backlog (22/12: a pass offers hundreds of IMAP mails), nor behind an item already offered again.
    expect((await take("pane:queue0001"))?.threadId).toBe("q0");
    expect((await take("pane:queue0001"))?.threadId).toBe("q0");
    expect(await take("pane:queue0001")).toBeNull();
    // A stale item taken again keeps who took it before, so its run counts it once (13/12 report audit).
    expect((await repository.takeNextItem(owner, "pane:queue0001", 0))?.payload).toMatchObject({ takenByPaneId: "pane:queue0001", prevTakenByPaneId: "pane:queue0001", prevTakenAt: expect.any(String) });
    for (const event of await repository.listEvents(owner, { accountEmail: "queue@example.com", limit: 10 })) await repository.setItemStatus(owner, event.id, "DONE");
  });

  it("keeps the first look's page token until it finishes", async () => {
    await repository.setSyncState(owner, "info@example.com", { historyId: "100" });
    expect(await repository.setSyncState(owner, "info@example.com", { backfillPageToken: "page-2" })).toMatchObject({ historyId: "100", backfillPageToken: "page-2", backfillDoneAt: null });
    expect(await repository.setSyncState(owner, "info@example.com", { lastError: null })).toMatchObject({ backfillPageToken: "page-2" });
    const done = await repository.setSyncState(owner, "info@example.com", { backfillPageToken: null, backfillDoneAt: "2026-10-14T12:00:00.000Z" });
    expect(done).toMatchObject({ historyId: "100", backfillPageToken: null, backfillDoneAt: "2026-10-14T12:00:00.000Z" });
  });

  it("accepts learned rules and their lifecycle events", async () => {
    const rule = await repository.createRule({ ownerUserId: owner, accountEmail: "info@example.com", name: "Archive mail from billing@acme.com", condition: { fromAddress: "billing@acme.com" },
      action: { type: "MOVE", labels: ["Label_1"] }, status: "APPROVED", confidence: 1, evidence: ["Moved 3 of 3"], proposedBy: "LEARNED" });
    expect(rule).toMatchObject({ proposedBy: "LEARNED", status: "APPROVED" });
    for (const type of ["RULE_LEARNED", "RULE_RETIRED"]) {
      await repository.createEvent({ ownerUserId: owner, paneId: null, runId: null, accountEmail: "info@example.com", threadId: null, messageId: null, type: type as "RULE_LEARNED" | "RULE_RETIRED", status: null, message: type, payload: { ruleId: rule.id } });
    }
    expect((await repository.listEvents(owner, { types: ["RULE_LEARNED", "RULE_RETIRED"], limit: 10 })).length).toBe(2);
  });

  it("lists the open questions and reviews in SQL as pendingItems filtered them", async () => {
    await openPromptsMatchTheOldFilter(repository);
  });

  it("keeps a long event message whole (migration 0279; until 1/11 a 1,000-character CHECK)", async () => {
    const message = "Long question. ".repeat(300);
    await repository.createEvent({ ownerUserId: owner, paneId: null, runId: null, accountEmail: "info@example.com", threadId: "t-long", messageId: null, type: "NOTE", status: null, message, payload: {} });
    expect((await repository.listEvents(owner, { threadId: "t-long", limit: 1 }))[0]?.message).toBe(message);
  });
});
