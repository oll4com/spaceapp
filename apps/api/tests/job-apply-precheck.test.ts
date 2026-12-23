import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REVIEW_PROMPT_MAX_BYTES } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { CLAUDE_GATEWAY_PROFILE } from "../src/claude-limit-move.js";
import { validateChessCliMoveInput } from "../../worker/src/chess-cli-move.js";
import { createConnectorCrypto } from "../src/dot-connectors.js";
import { InMemoryJobApplyRepository } from "../src/job-apply/memory-repository.js";
import { createPostingPrecheck, isPrecheckSample, postingText, type PostingPrecheck } from "../src/job-apply/posting-precheck.js";
import { createClaudeTextRead } from "../src/claude-text-read.js";
import { createJobApplyService } from "../src/job-apply/service.js";
import type { fetchPublicUrl } from "../src/public-url-fetch.js";

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
const owner = "user:owner", paneId = "pane:precheck1";

async function runWith(precheck: PostingPrecheck, wantSample = false) {
  const root = await mkdtemp(join(tmpdir(), "space-job-precheck-"));
  roots.push(root);
  const service = createJobApplyService({ repository: new InMemoryJobApplyRepository(), store: new InMemorySpaceStore(), artifactRoot: root, jobApplyRoot: join(root, "job-apply"),
    crypto: createConnectorCrypto({ key: "synthetic-connector-key-with-enough-length-0123456789", legacySecrets: ["test-secret-with-enough-length-0123456789"] }),
    mailboxes: () => { throw new Error("no mailbox"); }, precheck });
  // Ids are random and the sample is decided by id: queue until one falls on the wanted side.
  for (let job = 1; ; job += 1) {
    const { application } = await service.createApplication(owner, { company: "Acme", role: "Engineer", ats: "greenhouse", url: `https://boards.greenhouse.io/acme/jobs/${job}`, paneId, status: "QUEUED" });
    if (isPrecheckSample(application.id) !== wantSample) { await service.updateApplication(owner, application.id, { status: "FAILED" }); continue; }
    await service.startRun(owner, paneId);
    return { service, application };
  }
}

describe("job copilot posting pre-check", () => {
  it("fails a NOT_ELIGIBLE posting without STARTED, and one queued again goes to the agent unread", async () => {
    const precheck = vi.fn<PostingPrecheck>(async () => ({ verdict: "NOT_ELIGIBLE", reason: "Fluent Dutch is required." }));
    const { service, application } = await runWith(precheck);
    expect(await service.nextJob(owner, paneId, { waitMs: 5_000, metadata: null })).toMatchObject({ done: true, reason: "QUEUE_EMPTY", run: { counters: { taken: 0, skipped: 1 } } });
    expect(await service.getApplication(owner, application.id)).toMatchObject({ status: "FAILED", notes: "not eligible (pre-check): Fluent Dutch is required." });
    expect(await service.listEvents(owner, { types: ["STARTED"] })).toEqual([]);
    await service.updateApplication(owner, application.id, { status: "QUEUED" });
    await service.startRun(owner, paneId);
    expect(await service.nextJob(owner, paneId, { waitMs: 0, metadata: null })).toMatchObject({ application: { id: application.id, status: "FILLING" } });
    expect(precheck).toHaveBeenCalledTimes(1);
  });

  it.each([["an eligible posting", { verdict: "ELIGIBLE", reason: "Fits." } as const, false], ["an unread posting", { verdict: "UNREAD", reason: "the page answered 429" } as const, false],
    ["the one-in-ten sample", { verdict: "NOT_ELIGIBLE", reason: "Go is required." } as const, true]])("hands the agent %s", async (_name, verdict, sample) => {
    const { service, application } = await runWith(async () => verdict, sample);
    expect(await service.nextJob(owner, paneId, { waitMs: 5_000, metadata: null })).toMatchObject({ application: { id: application.id, status: "FILLING" } });
    expect((await service.listEvents(owner, { types: ["NOTE"] })).find((event) => event.payload.precheck)?.payload).toEqual({ precheck: verdict.verdict, sample });
  });

  it("hands the agent a posting whose check throws", async () => {
    const { service, application } = await runWith(async () => { throw new Error("gateway down"); });
    expect(await service.nextJob(owner, paneId, { waitMs: 0, metadata: null })).toMatchObject({ application: { id: application.id, status: "FILLING" } });
  });

  it("hands over a passed posting even at waitMs 0, says PRECHECK after a refusal with more queued, and two pollers share one reading", async () => {
    const precheck = vi.fn<PostingPrecheck>(async () => ({ verdict: "ELIGIBLE", reason: "Fits." }));
    const { service, application } = await runWith(precheck);
    const row = application as Parameters<typeof service.precheckPosting>[3], run = (await service.runView(owner, paneId)).run!;
    expect(await Promise.all([service.precheckPosting(owner, paneId, run.id, row), service.precheckPosting(owner, paneId, run.id, row)])).toEqual([true, true]);
    expect(precheck).toHaveBeenCalledTimes(1);
    const passed = await runWith(precheck);
    expect(await passed.service.nextJob(owner, paneId, { waitMs: 0, metadata: null })).toMatchObject({ application: { id: passed.application.id } });
    const refused = await runWith(async () => ({ verdict: "NOT_ELIGIBLE", reason: "Go is required." }));
    await refused.service.createApplication(owner, { company: "Beta", role: "Engineer", ats: "greenhouse", url: "https://boards.greenhouse.io/beta/jobs/1", paneId, status: "QUEUED" });
    expect(await refused.service.nextJob(owner, paneId, { waitMs: 0, metadata: null })).toMatchObject({ done: false, waiting: true, reason: "PRECHECK" });
  });

  it("22/12: closes a posting already applied to on another site without a reading, never one on the same site, and hands over a requeued one", async () => {
    const precheck = vi.fn<PostingPrecheck>(async () => ({ verdict: "ELIGIBLE", reason: "Fits." }));
    const { service, application } = await runWith(precheck);
    const sent = async (company: string, url: string) => {
      const { application: row } = await service.createApplication(owner, { company, role: "engineer ", ats: "other", url, paneId, status: "SUBMITTED" });
      return row.id;
    };
    const twin = await sent("Acme", "https://acme.example/careers/7");
    expect(await service.nextJob(owner, paneId, { waitMs: 5_000, metadata: null })).toMatchObject({ done: true, run: { counters: { taken: 0, skipped: 1 } } });
    expect(await service.getApplication(owner, application.id)).toMatchObject({ status: "FAILED", notes: expect.stringContaining("https://acme.example/careers/7") });
    expect((await service.listEvents(owner, { types: ["NOTE"] })).map((event) => event.payload.duplicateOf)).toContain(twin);
    expect(precheck).not.toHaveBeenCalled();
    await service.updateApplication(owner, application.id, { status: "QUEUED" });
    await service.startRun(owner, paneId);
    expect(await service.nextJob(owner, paneId, { waitMs: 0, metadata: null })).toMatchObject({ application: { id: application.id, status: "FILLING" } });
    const other = await runWith(precheck);
    await other.service.createApplication(owner, { company: "Acme", role: "Engineer", ats: "greenhouse", url: "https://boards.greenhouse.io/acme/jobs/999999", paneId, status: "SUBMITTED" });
    expect(await other.service.appliedTwin(owner, other.application as Parameters<typeof service.precheckPosting>[3])).toBeNull();
  });

  it("reads structured data a scripted page carries, and asks nothing about a page that failed", async () => {
    const html = '<html><head><script type="application/ld+json">{"@type":"JobPosting","description":"<p>Fluent Dutch</p>"}</script></head><body><div id="root"></div></body></html>';
    expect(postingText(html)).toContain("Fluent Dutch");
    expect(postingText(html.replace("</body>", "Other jobs nearby</body>"))).not.toContain("Other jobs");
    expect(postingText('<script type="application/ld+json">{"@type":"Organization"}</script><script type="application/ld+json">{broken</script><p>Go is required</p>')).toContain("Go is required");
    const read = vi.fn(async () => null);
    const page = (ok: boolean) => (async () => ({ ok, status: ok ? 200 : 429, text: html })) as unknown as typeof fetchPublicUrl;
    const candidate = { facts: {}, cvText: null, rules: [] }, posting = { url: "https://jobs.example/1", company: "Acme", role: "Engineer" };
    expect(await createPostingPrecheck(read, page(false))(posting, candidate)).toEqual({ verdict: "UNREAD", reason: "the page answered 429" });
    expect(read).not.toHaveBeenCalled();
    await createPostingPrecheck(read, page(true))(posting, candidate);
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining("Fluent Dutch") }));
  });

  it("reads Haiku's answer through headless Claude Code, fenced or not, and is unread on a failed run or an answer outside the schema", async () => {
    const page = (async () => ({ ok: true, text: "<p>Fluent Dutch</p>" })) as unknown as typeof fetchPublicUrl;
    const ask = (run: Parameters<typeof createClaudeTextRead>[0], cvText: string | null = null) => createPostingPrecheck(createClaudeTextRead(run), page)({ url: "https://jobs.example/1", company: "Acme", role: "Engineer" }, { facts: {}, cvText, rules: [] });
    const verdict = { reason: "Fluent Dutch is required.", verdict: "NOT_ELIGIBLE" };
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const run = vi.fn(async () => `\`\`\`json\n${JSON.stringify(verdict)}\n\`\`\``);
    expect(await ask(run)).toEqual(verdict);
    expect(run).toHaveBeenCalledExactlyOnceWith({ runtimeId: "cli:claude", model: "claude-haiku-5-5", effort: null, claudeProfile: CLAUDE_GATEWAY_PROFILE, scope: "review",
      signal: expect.any(AbortSignal), prompt: expect.stringContaining("Fluent Dutch") });
    const { signal } = (run.mock.calls as unknown as Array<[{ signal: AbortSignal }]>)[0]![0];
    expect(timeout.mock.calls[timeout.mock.results.findIndex((result) => result.value === signal)]).toEqual([60_000]);
    // Exactly the worker's 120,000 bytes still goes out, one more does not; Greek is two bytes a letter.
    const sized = vi.fn<Parameters<typeof createClaudeTextRead>[0]>(async (input) => { validateChessCliMoveInput({ ...input }); return JSON.stringify(verdict); }); // the worker's own check
    await ask(sized, "");
    const room = REVIEW_PROMPT_MAX_BYTES - Buffer.byteLength(sized.mock.calls[0]![0].prompt), full = "ω".repeat(Math.floor(room / 2)) + "a".repeat(room % 2);
    expect(await ask(sized, full)).toEqual(verdict);
    expect(await ask(sized, `${full}a`)).toEqual({ verdict: "UNREAD", reason: "the prompt is too large: 120001 bytes, the worker takes 120000; it holds the profile, CV, memories and posting" });
    expect(sized).toHaveBeenCalledTimes(2);
    expect(await ask(async () => '{"verdict":"NO"}')).toMatchObject({ verdict: "UNREAD" });
    expect(await ask(async () => { throw new Error("quota"); })).toMatchObject({ verdict: "UNREAD" });
  });
});
