// Freelance Copilot tables on a real, disposable PostgreSQL: migration 0201 applies on top of the full chain, and
// the repository round-trips leads (one per platform id, due follow-ups), messages (nullable bid, guarded status
// transitions, the send count and Connects), accounts, the sealed mailbox and its cursor, memory, work items
// (briefs and mails), runs and rules. Skips with a reason when Docker or the image is missing.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FREELANCE_CHANNELS } from "@space/contracts";
import { InMemoryFreelanceCopilotRepository, PostgresFreelanceCopilotRepository, type FreelanceCopilotRepository } from "../src/freelance-copilot-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:freelance";

// listOpenQuestions gives what pendingItems filtered from every QUESTION and ANSWERED event until 18/12, in the same order.
async function openQuestionsMatchTheOldFilter(repository: FreelanceCopilotRepository) {
  const event = (paneId: string, type: string, questionId: string) => repository.createEvent({ ownerUserId: owner, paneId, runId: null, leadId: null, messageId: null, type, status: null, message: type, payload: { questionId } });
  await event("pane:freelanceq1", "QUESTION", "q1");
  await event("pane:freelanceq1", "QUESTION", "q2");
  await event("pane:freelanceq1", "ANSWERED", "q1");
  await event("pane:freelanceq2", "QUESTION", "q3");
  // Answered in another pane: still open in pane 1, closed across the owner's panes.
  await event("pane:freelanceq2", "ANSWERED", "q2");
  const old = async (paneId: string | null) => {
    const events = await repository.listEvents(owner, { paneId, types: ["QUESTION", "ANSWERED"] });
    const answered = new Set(events.filter((entry) => entry.type === "ANSWERED").map((entry) => String(entry.payload.questionId)));
    return events.filter((entry) => entry.type === "QUESTION" && !answered.has(String(entry.payload.questionId)));
  };
  for (const paneId of ["pane:freelanceq1", "pane:freelanceq2", null]) expect(await repository.listOpenQuestions(owner, paneId)).toEqual(await old(paneId));
  expect((await repository.listOpenQuestions(owner, "pane:freelanceq1")).map((entry) => entry.payload.questionId)).toEqual(["q2"]);
  expect((await repository.listOpenQuestions(owner, null)).map((entry) => entry.payload.questionId)).toEqual(["q3"]);
}

// funnelCounts gives the counts the funnel took from every lead and SENT message until 18/12.
async function funnelCountsMatchTheOldReads(repository: FreelanceCopilotRepository) {
  const lead = (channel: "UPWORK" | "CONTRA", status: "NEW" | "TALKING" | "WON" | "LOST") => repository.createLead({ ownerUserId: owner, paneId: "pane:freelance1", channel, url: null, externalId: null,
    title: "Lead", client: null, description: null, budget: null, score: null, status, nextActionAt: null, contractValue: status === "WON" ? 100 : null, notes: null, payload: {} });
  const leads = [await lead("UPWORK", "NEW"), await lead("UPWORK", "WON"), await lead("UPWORK", "TALKING"), await lead("CONTRA", "LOST"), await lead("CONTRA", "TALKING")];
  const message = (index: number, status: "SENT" | "DRAFT", sentAt: string | null) => repository.createMessage({ ownerUserId: owner, paneId: "pane:freelance1", leadId: leads[index]!.id,
    channel: leads[index]!.channel, direction: "OUT", kind: "PROPOSAL", body: "Hello", bid: null, connects: null, status, reviewNote: null, ruleId: null, sentUrl: null, sentAt, evidence: {} });
  await message(1, "SENT", "2026-12-01T10:00:00.000Z");
  await message(3, "SENT", null);
  await message(4, "DRAFT", null);
  const tally = (keys: string[]) => keys.reduce<Record<string, number>>((map, key) => ({ ...map, [key]: (map[key] ?? 0) + 1 }), {});
  const [all, sent] = await Promise.all([repository.listLeads(owner, {}), repository.listMessages(owner, { status: ["SENT"] })]);
  const out = sent.filter((entry) => entry.direction === "OUT");
  const counts = await repository.funnelCounts(owner);
  expect({ leads: Object.fromEntries(counts.leads.map((row) => [`${row.channel}|${row.status}`, row.count])), sent: Object.fromEntries(counts.sent.map((row) => [row.channel, row.count])), firstSentAt: counts.firstSentAt })
    .toEqual({ leads: tally(all.map((entry) => `${entry.channel}|${entry.status}`)), sent: tally(out.map((entry) => entry.channel)), firstSentAt: out.map((entry) => entry.sentAt ?? entry.updatedAt).sort()[0] ?? null });
  expect(counts.sent.length).toBeGreaterThan(0);
}

// `since` includes its own instant, and `hunt` keeps only briefs whose payload says so.
async function sinceAndHuntFilter(repository: FreelanceCopilotRepository) {
  const paneId = "pane:freelancesince";
  const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
  const event = async (payload: Record<string, unknown>) => { await pause(); return repository.createEvent({ ownerUserId: owner, paneId, runId: null, leadId: null, messageId: null, type: "BRIEF", status: "DONE", message: "Brief", payload }); };
  const events = [await event({ hunt: true }), await event({}), await event({ hunt: false }), await event({ hunt: true }), await event({ hunt: true })];
  const listed = async (filter: Parameters<FreelanceCopilotRepository["listEvents"]>[1]) => (await repository.listEvents(owner, { paneId, ...filter })).map((entry) => events.findIndex((made) => made.id === entry.id));
  expect(await listed({ since: events[2]!.createdAt })).toEqual([4, 3, 2]);
  expect(await listed({ hunt: true })).toEqual([4, 3, 0]);
  expect(await listed({ hunt: true, limit: 2 })).toEqual([4, 3]);
  expect(await listed({})).toEqual([4, 3, 2, 1, 0]);
  const lead = await repository.createLead({ ownerUserId: owner, paneId, channel: "UPWORK", url: null, externalId: null, title: "Since", client: null, description: null, budget: null, score: null, status: "PROPOSED", nextActionAt: null, contractValue: null, notes: null, payload: {} });
  const message = async () => { await pause(); return repository.createMessage({ ownerUserId: owner, paneId, leadId: lead.id, channel: "UPWORK", direction: "OUT", kind: "FOLLOW_UP", body: "Hello", bid: null, connects: null, status: "DRAFT", reviewNote: null, ruleId: null, sentUrl: null, sentAt: null, evidence: {} }); };
  const messages = [await message(), await message(), await message()];
  expect((await repository.listMessages(owner, { leadId: lead.id, since: messages[1]!.createdAt })).map((entry) => entry.id)).toEqual([messages[2]!.id, messages[1]!.id]);
}

describe("freelance copilot repository in memory", () => {
  it("filters events and messages by since and hunt", async () => {
    await sinceAndHuntFilter(new InMemoryFreelanceCopilotRepository());
  });
  it("counts the funnel as the old full reads did", async () => {
    await funnelCountsMatchTheOldReads(new InMemoryFreelanceCopilotRepository());
  });
  it("lists the open questions as pendingItems filtered them", async () => {
    await openQuestionsMatchTheOldFilter(new InMemoryFreelanceCopilotRepository());
  });
});

describe.skipIf(unavailable !== null)(`freelance copilot repository on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  let repository: PostgresFreelanceCopilotRepository;

  beforeAll(async () => {
    server = await startDisposablePostgres("freelance");
    await server.createDatabase("space_freelance");
    pool = server.pool("space_freelance", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'OPERATOR')", [owner, "freelance@space.local"]);
    repository = new PostgresFreelanceCopilotRepository(pool as unknown as ConstructorParameters<typeof PostgresFreelanceCopilotRepository>[0]);
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("round-trips leads and messages with guarded transitions, sends and Connects", async () => {
    const lead = await repository.createLead({ ownerUserId: owner, paneId: "pane:freelance1", channel: "UPWORK", url: "https://www.upwork.com/jobs/~01", externalId: "~01", title: "MCP server for Shopify",
      client: "Acme", description: "Build an MCP server", budget: "$2,000 fixed", score: 80, status: "QUALIFIED", nextActionAt: null, contractValue: null, notes: null, payload: { paymentVerified: true } });
    expect(lead).toMatchObject({ score: 80, contractValue: null, payload: { paymentVerified: true } });
    expect((await repository.findLead(owner, "UPWORK", { externalId: "~01" }))?.id).toBe(lead.id);
    expect(await repository.findLead(owner, "CONTRA", { externalId: "~01" })).toBeNull();
    const message = await repository.createMessage({ ownerUserId: owner, paneId: "pane:freelance1", leadId: lead.id, channel: "UPWORK", direction: "OUT", kind: "PROPOSAL", body: "Hello",
      bid: null, connects: 16, status: "DRAFT", reviewNote: null, ruleId: null, sentUrl: null, sentAt: null, evidence: {} });
    expect(message.bid).toBeNull();
    expect(await repository.updateMessage(owner, message.id, { status: "SENT" }, ["APPROVED"])).toBeNull();
    const sending = await repository.updateMessage(owner, message.id, { status: "SENDING", bid: { type: "FIXED", amount: 2000 } }, ["DRAFT"]);
    expect(sending).toMatchObject({ status: "SENDING", bid: { type: "FIXED", amount: 2000 } });
    const since = new Date(Date.now() - 86_400_000).toISOString();
    // Operator 14/11: a follow-up in flight is not an application, so the daily cap does not count it.
    await repository.createMessage({ ownerUserId: owner, paneId: "pane:freelance1", leadId: lead.id, channel: "UPWORK", direction: "OUT", kind: "FOLLOW_UP", body: "Checking in",
      bid: null, connects: null, status: "SENDING", reviewNote: null, ruleId: null, sentUrl: null, sentAt: null, evidence: {} });
    expect(await repository.countSends(owner, "UPWORK", since)).toBe(1);
    expect(await repository.sumConnects(owner, since)).toBe(16);
    await repository.updateMessage(owner, message.id, { status: "SENT", sentAt: new Date().toISOString(), sentUrl: "https://www.upwork.com/nx/proposals/1" });
    await repository.updateLead(owner, lead.id, { status: "PROPOSED", nextActionAt: new Date(Date.now() - 1000).toISOString(), contractValue: 1500.5 });
    const due = await repository.listLeads(owner, { status: ["PROPOSED"], dueBefore: new Date().toISOString(), limit: 10 });
    expect(due.map((entry) => entry.id)).toEqual([lead.id]);
    expect(due[0]!.contractValue).toBe(1500.5);
    expect((await repository.listMessages(owner, { leadId: lead.id, limit: 10 })).map((entry) => entry.status)).toEqual(["SENDING", "SENT"]);
  });

  it("keeps accounts, the sealed mailbox and its cursor, work items, memory, runs and rules", async () => {
    expect(await repository.upsertAccount(owner, "CONTRA", { status: "IN_PROGRESS", email: "contra@example.com" })).toMatchObject({ status: "IN_PROGRESS", email: "contra@example.com" });
    expect(await repository.upsertAccount(owner, "CONTRA", { notes: "verify email" })).toMatchObject({ status: "IN_PROGRESS", email: "contra@example.com", notes: "verify email" });
    await repository.setMailbox(owner, { config: { host: "mail.example.com", port: 993, secure: true, user: "work@example.com" }, passwordSealed: "v1.sealed" });
    await repository.setMailboxCursor(owner, 42);
    expect(await repository.getMailbox(owner)).toMatchObject({ config: { user: "work@example.com" }, passwordSealed: "v1.sealed", lastUid: 42 });
    await repository.createEvent({ ownerUserId: owner, paneId: "pane:freelance1", runId: null, leadId: null, messageId: null, type: "MAIL", status: "PENDING", message: "Mail from Upwork", payload: { uid: 43 } });
    const taken = await repository.takeNextWorkItem(owner, "pane:freelance1", 60_000);
    expect(taken).toMatchObject({ type: "MAIL", status: "TAKEN", payload: { uid: 43, takenByPaneId: "pane:freelance1" } });
    expect(await repository.takeNextWorkItem(owner, "pane:freelance1", 60_000)).toBeNull();
    // A brief given to one pane is that pane's alone; mail stays the owner's.
    await repository.createEvent({ ownerUserId: owner, paneId: "pane:freelance2", runId: null, leadId: null, messageId: null, type: "BRIEF", status: "PENDING", message: "For pane 2", payload: {} });
    expect(await repository.takeNextWorkItem(owner, "pane:freelance1", 60_000)).toBeNull();
    await repository.createEvent({ ownerUserId: owner, paneId: "pane:freelance2", runId: null, leadId: null, messageId: null, type: "MAIL", status: "PENDING", message: "Mail from Contra", payload: { uid: 44 } });
    expect(await repository.takeNextWorkItem(owner, "pane:freelance1", 60_000)).toMatchObject({ type: "MAIL", payload: { uid: 44, takenByPaneId: "pane:freelance1" } });
    expect(await repository.takeNextWorkItem(owner, "pane:freelance2", 60_000)).toMatchObject({ type: "BRIEF", payload: { takenByPaneId: "pane:freelance2" } });
    const memory = await repository.upsertMemory({ ownerUserId: owner, kind: "PRICING", key: "mcp", text: "MCP server from $1,500", channel: null, tags: [], source: "USER", pinned: true });
    expect((await repository.listMemory(owner, { query: "MCP server", limit: 5 }))[0]?.id).toBe(memory.id);
    const run = await repository.createRun({ ownerUserId: owner, paneId: "pane:freelance1" });
    expect((await repository.getActiveRun("pane:freelance1"))?.id).toBe(run.id);
    const rule = await repository.createRule({ ownerUserId: owner, name: "Contra follow-ups", channel: "CONTRA", kinds: ["FOLLOW_UP"], status: "APPROVED", evidence: [], proposedBy: "USER" });
    expect(rule.decidedAt).not.toBeNull();
    expect(await repository.deleteMailbox(owner)).toBe(true);
  });

  it("accepts every contract channel in the five channel checks", async () => {
    const { rows } = await pool.query<{ conname: string; def: string }>("SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname LIKE 'freelance_copilot_%_channel_check'");
    expect(rows).toHaveLength(5);
    for (const row of rows) expect(FREELANCE_CHANNELS.filter((channel) => !row.def.includes(`'${channel}'`)), row.conname).toEqual([]);
    for (const channel of FREELANCE_CHANNELS) expect(await repository.upsertAccount(owner, channel, { status: "ACTIVE" })).toMatchObject({ channel, status: "ACTIVE" });
  });

  it("filters events and messages by since and hunt in SQL", async () => {
    await sinceAndHuntFilter(repository);
  });

  it("lists the open questions in SQL as pendingItems filtered them", async () => {
    await openQuestionsMatchTheOldFilter(repository);
  });

  it("counts the funnel in SQL as the old full reads did", async () => {
    await funnelCountsMatchTheOldReads(repository);
  });
});
