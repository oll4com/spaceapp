// The startup programs registry (migration 0288) on a real, disposable PostgreSQL and in memory: a program is stored
// whole with its jsonb mails, amount and re-apply flag, read back per owner in the same order, and keeps its createdAt.
// Skips the PostgreSQL half without Docker.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NousProgram } from "@space/contracts";
import { InMemoryNousProgramsRepository, PostgresNousProgramsRepository, type NousProgramsRepository } from "../src/nous-programs-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const owner = "user:programs";
const program = (id: string, parent: string, name: string, extra: Partial<NousProgram> = {}): NousProgram => ({
  id, page: "startup", parent, program: name, project: "SpaceApp", url: null, status: "APPLIED", statusReason: null, appliedAt: "2026-10-20T00:00:00.000Z",
  decidedAt: null, expectedReplyBy: null, validUntil: null, amount: null, commitments: null, account: "space_owner@spaceapp.example", contacts: [], mails: [],
  nextAction: null, reapply: null, sources: [], notes: null, givesMoney: null, tags: [], categories: null, whatItIs: null, howWeUse: null, benefits: [], tiers: [], locked: [], awaitingCompletion: false, affiliate: null, investor: null, company: null, accountOrder: null, usage: null, createdAt: "2026-11-03T10:00:00.000Z", updatedAt: "2026-11-03T10:00:00.000Z", ...extra
});

async function behaves(repository: NousProgramsRepository) {
  const inception = program("nvidia-inception", "NVIDIA", "Inception", {
    status: "APPROVED", awaitingCompletion: true, company: "INTRATRADE", accountOrder: "nous_msg:a57d4911", usage: { state: "USED", evidence: "Gateway NVIDIA calls today", checkedAt: "2026-11-26T00:00:00.000Z" }, givesMoney: true, tags: ["server-access", "ai-tokens"], categories: ["ai-tokens"], whatItIs: "NVIDIA's startup program", howWeUse: "GPU credits; nothing from you", amount: { text: "$10.000 AWS credits", value: 10000, currency: "USD" }, contacts: ["inception@nvidia.com"], sources: ["clipboard:ZXXTJ1o3kIoJ"],
    mails: [{ date: "2026-10-21T08:00:00.000Z", direction: "RECEIVED", from: "inception@nvidia.com", to: ["space_owner@spaceapp.example"], subject: "Welcome", gmailAccount: "space_owner@spaceapp.example", threadId: "19a0b" }],
    reapply: { needed: false, why: null, when: null },
    benefits: [{ what: "AWS credits", account: null, perMonth: null, total: { text: "$10,000", value: 10000, currency: "USD" }, used: null, remaining: null, usageAt: null,
      validUntil: null, status: "PENDING", source: "benefits.md", notes: null, allocations: [] }],
    tiers: [{ name: "Member", status: "REACHED", requires: null, gives: null, amount: null, source: null }]
  });
  await repository.put(owner, inception);
  await repository.put(owner, program("anthropic-startups", "Anthropic", "Claude for Startups"));
  await repository.put(owner, program("meta-hackathon", "Meta", "Llama hackathon", { project: "LoopCloser" }));
  await repository.put("user:other", program("nvidia-dli", "NVIDIA", "DLI"));
  expect(await repository.get(owner, "nvidia-inception")).toEqual(inception);
  expect((await repository.list(owner)).map((row) => row.id)).toEqual(["anthropic-startups", "meta-hackathon", "nvidia-inception"]);
  expect((await repository.list(owner, "startup")).map((row) => row.id)).toEqual(["anthropic-startups", "meta-hackathon", "nvidia-inception"]);
  expect(await repository.get(owner, "nvidia-dli")).toBeNull();
  // The Affiliate page (migration 0333): its own rows with what the approval gives, apart from startup's.
  const banggood = program("banggood-affiliate", "Banggood", "Affiliate Program", { page: "affiliate", project: null, status: "APPROVED",
    affiliate: { network: "Direct", publisherId: "BG111421424", commission: "Up to 8%", cookieDays: 30, trackingLink: "https://www.banggood.com/?p=YJ0321",
      couponFeed: null, payout: "PayPal", signIn: "vault_item:6OAgXDcmj74EV27JrFjuuA" } });
  await repository.put(owner, banggood);
  expect(await repository.get(owner, "banggood-affiliate")).toEqual(banggood);
  expect((await repository.list(owner, "affiliate")).map((row) => row.id)).toEqual(["banggood-affiliate"]);
  expect((await repository.list(owner, "startup")).map((row) => row.id)).toEqual(["anthropic-startups", "meta-hackathon", "nvidia-inception"]);
  expect(await repository.delete(owner, "banggood-affiliate")).toBe(true);
  // The Investors page (migration 0428): an investor with the programs its backing unlocks.
  const yc = program("yc", "Y Combinator", "W27", { page: "investors", investor: { kind: "ACCELERATOR", stages: ["pre-seed"], checkSize: "$500K", geography: null, focus: null,
    partnerOf: ["vercel-for-startups"], fit: "HIGH" } });
  await repository.put(owner, yc);
  expect(await repository.get(owner, "yc")).toEqual(yc);
  expect((await repository.list(owner, "investors")).map((row) => row.id)).toEqual(["yc"]);
  expect(await repository.delete(owner, "yc")).toBe(true);
  const rewritten = await repository.put(owner, { ...inception, status: "EXPIRED", createdAt: "2026-11-04T00:00:00.000Z", updatedAt: "2026-11-04T00:00:00.000Z" });
  expect(rewritten).toMatchObject({ status: "EXPIRED", createdAt: inception.createdAt, updatedAt: "2026-11-04T00:00:00.000Z" });
  expect(await repository.get(owner, "nvidia-inception")).toEqual(rewritten);
  expect(await repository.delete("user:other", "nvidia-inception")).toBe(false);
  expect(await repository.delete(owner, "nvidia-inception")).toBe(true);
  expect(await repository.delete(owner, "nvidia-inception")).toBe(false);
  expect((await repository.list(owner)).map((row) => row.id)).toEqual(["anthropic-startups", "meta-hackathon"]);
}

it("keeps programs in memory", async () => behaves(new InMemoryNousProgramsRepository()));

const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`Programs on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  beforeAll(async () => {
    server = await startDisposablePostgres("nous-programs");
    await server.createDatabase("space_nous_programs");
    pool = server.pool("space_nous_programs", 2);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("keeps programs in PostgreSQL", async () => behaves(new PostgresNousProgramsRepository(pool)));
  it("reads benefit lines stored before allocations existed with none", async () => {
    const repository = new PostgresNousProgramsRepository(pool);
    await repository.put("user:old", program("old-line", "NVIDIA", "Old"));
    await pool.query(`UPDATE nous_programs SET benefits = '[{"what":"Credits","status":"ACTIVE"}]'::jsonb WHERE owner_user_id = 'user:old'`);
    expect((await repository.get("user:old", "old-line"))!.benefits).toEqual([{ what: "Credits", status: "ACTIVE", allocations: [] }]);
  });
  it("backfills the operator's account order on the two named programs only (migration 0493)", async () => {
    const repository = new PostgresNousProgramsRepository(pool), operator = "user:operator";
    for (const id of ["azure-foundry-quota-Exampleco", "e2b-for-startups", "other"]) await repository.put(operator, program(id, id, id, { account: "x@gmail.example (operator order nous_msg:abcdef12)" }));
    await repository.put("user:someone", program("e2b-for-startups", "E2B", "E2B"));
    await pool.query((await loadMigrations()).find((migration) => migration.id.startsWith("0493"))!.sql);
    expect((await repository.list(operator)).map((row) => [row.id, row.accountOrder])).toEqual([["azure-foundry-quota-Exampleco", "nous_msg:a57d491142254f24a3729b5d"],
      ["e2b-for-startups", "nous_msg:b5418137d75d46b2910f10c0"], ["other", null]]);
    expect((await repository.get("user:someone", "e2b-for-startups"))!.accountOrder).toBeNull();
  });
  it("backfills each program's categories and an investor's meeting once, and leaves the tags (migration 0507)", async () => {
    const repository = new PostgresNousProgramsRepository(pool), who = "user:categories", usd = (text: string) => ({ text, value: null, currency: null });
    const mail = (subject: string) => ({ date: "2026-11-10T10:00:00.000Z", direction: "RECEIVED" as const, from: "a@alpha.example", to: [], subject, gmailAccount: null, threadId: null });
    const rows: Array<[string, string, string, Partial<NousProgram>, string[]]> = [
      ["sentry", "Sentry", "Startups", { whatItIs: "Error monitoring SaaS" }, ["dev-tools"]],
      ["grant", "EU", "Founders grant", { amount: usd("€50,000 non-dilutive") }, ["cash-grants"]],
      ["openai-codex-oss", "OpenAI", "Developer Grant", { tags: ["ai-tokens", "cash-grants", "perks"] }, ["ai-tokens"]],
      ["upcloud", "UpCloud", "UpCloud for Startups", { tags: ["server-access", "perks", "choose"] }, ["server-access"]],
      ["kiro", "Kiro AI / AWS", "Kiroween Hackathon", { tags: ["server-access", "cash-grants"], amount: usd("$20,000 Cash and AWS Compute Credits") }, ["server-access", "cash-grants"]],
      ["member", "NVIDIA", "Inception", { tags: ["cash-grants", "perks"], amount: usd("Membership (no cash value)") }, ["perks"]],
      ["partner", "Acme", "Partner Network", { tags: ["cash-grants", "perks"], amount: usd("Registered Partner: no credits or funding") }, ["perks"]],
      ["cyber", "Acme", "Cybersecurity Grant Program", { tags: ["cash-grants"], amount: usd("$10,000 in API credits") }, ["perks"]],
      ["bounty", "Acme", "GenAI Bug Bounty", { tags: ["ai-tokens", "cash-grants"], amount: usd("Low $500, Severe $15,000") }, ["ai-tokens", "cash-grants"]],
      ["empty", "Acme", "Hub", {}, ["perks"]]];
    for (const [id, parent, name, extra] of rows) await repository.put(who, program(id, parent, name, extra));
    await repository.put(who, program("declared", "AWS", "Activate", { categories: ["perks"] }));
    await repository.put(who, program("fund", "Alpha", "Fund", { page: "investors", mails: [mail("Hello"), mail("Invitation: Alpha <> OLL4")] }));
    await pool.query((await loadMigrations()).find((migration) => migration.id.startsWith("0507"))!.sql);
    for (const [id, , , extra, categories] of rows) expect(await repository.get(who, id), id).toMatchObject({ categories, tags: extra.tags ?? [] });
    expect((await repository.get(who, "declared"))!.categories).toEqual(["perks"]);
    expect((await repository.get(who, "fund"))!.mails.map((entry) => entry.meeting ?? false)).toEqual([false, true]);
  });
  it("reads a row left on the removed oll4-funding page as startup and lists it there", async () => {
    const repository = new PostgresNousProgramsRepository(pool);
    await repository.put("user:funding", program("left-over", "Meta", "Llama"));
    await pool.query(`UPDATE nous_programs SET page = 'oll4-funding' WHERE owner_user_id = 'user:funding'`);
    expect((await repository.list("user:funding")).map((row) => [row.id, row.page])).toEqual([["left-over", "startup"]]);
  });
});
