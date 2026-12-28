import { describe, expect, it, vi } from "vitest";
import { defaultMarketingCopilotPaneMetadata, type MarketingCopilotPaneMetadata, type Pane, type Room } from "@space/contracts";
import { InMemoryMarketingCopilotRepository } from "@space/db";
import { createMarketingCopilotScheduler } from "../src/marketing-copilot/scheduler.js";
import { createMarketingCopilotService } from "../src/marketing-copilot/service.js";
import { PaneCloseRefusedError } from "../src/pane-guards.js";
import type { TextRead } from "../src/text-classifier.js";
import { findingRead } from "./support/text-read-fake.js";

const owner = "user:operator";

function pane(settings: Partial<MarketingCopilotPaneMetadata["settings"]> = {}): Pane {
  const metadata = defaultMarketingCopilotPaneMetadata();
  return { id: "pane:mkt000001", roomId: "room:mkt000001", mode: "MARKETING_COPILOT", title: "Marketing Copilot 1", marketingCopilotMetadata: { ...metadata, settings: { ...metadata.settings, ...settings } } } as Pane;
}
function setup(start = "2026-10-14T10:00:00.000Z", read: TextRead = findingRead("seamless")) {
  let clock = Date.parse(start);
  const now = () => new Date(clock).toISOString();
  const repository = new InMemoryMarketingCopilotRepository(now);
  const events: string[] = [];
  const service = createMarketingCopilotService({ repository, read, now, onlyAgent: async () => true, onEvent: (event) => events.push(event.type) });
  return { service, repository, events, advance: (ms: number) => { clock += ms; } };
}
const body = "SpaceApp runs many AI coding CLIs side by side in rooms you host yourself.";

describe("Marketing Copilot publication gate", () => {
  it("Report audit 8/12: a publish whose pane never reported back reads FAILED after 2 hours, not Publishing forever", async () => {
    const { service, events, advance } = setup();
    const target = pane();
    const { post } = await service.createPost(owner, target, { channel: "X", kind: "POST", body, assets: [] });
    await service.requestReview(owner, target, { postId: post.id });
    await service.decideReview(owner, target, post.id, { decision: "approve" });
    await service.beginPublish(owner, target, post.id);
    advance(60 * 60_000);
    await service.duePosts(owner, target);
    expect((await service.getPost(owner, post.id)).status).toBe("PUBLISHING");
    advance(61 * 60_000);
    await service.duePosts(owner, target);
    const failed = await service.getPost(owner, post.id);
    expect(failed.status).toBe("FAILED");
    expect(failed.evidence.failure).toMatch(/No URL and no failure came back within 2 hours .* Check X before any retry/);
    expect(events).toContain("PUBLISH_FAILED");
  });

  it("publishes under Assist only what the operator approved, and records the URL as evidence", async () => {
    const { service, events } = setup();
    const target = pane();
    const { post } = await service.createPost(owner, target, { channel: "X", kind: "POST", body, assets: [] });
    await expect(service.beginPublish(owner, target, post.id)).rejects.toThrow(/MARKETING_NEEDS_REVIEW: autonomy on X is Assist/);
    await service.requestReview(owner, target, { postId: post.id });
    expect((await service.pendingItems(owner, target.id)).map((item) => item.kind)).toEqual(["REVIEW"]);
    // A Nous decision on it shows the post itself under "What it sends" (operator 13/11 21:43 BKK).
    expect(await service.reviewDraft(owner, post.id)).toEqual({ headers: [["Channel", "X post"], ["Where", ""], ["Title", ""], ["Scheduled", ""], ["Attachments", ""]], body });
    await service.decideReview(owner, target, post.id, { decision: "approve" });
    const publishing = await service.beginPublish(owner, target, post.id);
    expect(publishing.status).toBe("PUBLISHING");
    await expect(service.finishPublish(owner, target, { postId: post.id, url: "https://evil.example/x.com/status/1" })).rejects.toThrow(/MARKETING_EVIDENCE/);
    await expect(service.finishPublish(owner, target, { postId: post.id, url: "http://x.com/space/status/1" })).rejects.toThrow(/MARKETING_EVIDENCE/);
    const published = await service.finishPublish(owner, target, { postId: post.id, url: "https://x.com/spaceapp/status/1846" });
    expect(published).toMatchObject({ status: "PUBLISHED", publishedUrl: "https://x.com/spaceapp/status/1846" });
    expect(events).toEqual(expect.arrayContaining(["POST_DRAFTED", "REVIEW_REQUESTED", "REVIEW_DECIDED", "PUBLISHING", "PUBLISHED"]));
    await expect(service.finishPublish(owner, target, { postId: post.id, url: "https://x.com/spaceapp/status/1846" })).rejects.toThrow(/Begin the publication first/);
  });

  it("keeps Hacker News, Reddit and Product Hunt reviewed even under Full, and lets Full publish elsewhere", async () => {
    const { service } = setup();
    const target = pane({ autonomy: "FULL" });
    const hn = (await service.createPost(owner, target, { channel: "HACKER_NEWS", kind: "LAUNCH", title: "Show HN: SpaceApp", body, assets: [] })).post;
    await expect(service.beginPublish(owner, target, hn.id)).rejects.toThrow(/autonomy on Hacker News is Assist/);
    const linkedin = (await service.createPost(owner, target, { channel: "LINKEDIN", kind: "POST", body, assets: [] })).post;
    expect((await service.beginPublish(owner, target, linkedin.id)).status).toBe("PUBLISHING");
  });

  it("sends every post on a channel to review for 7 days after a removal there, unless the operator approved it", async () => {
    const { service, advance } = setup();
    const target = pane({ autonomy: "FULL" });
    const draft = async () => (await service.createPost(owner, target, { channel: "LINKEDIN", kind: "POST", body, assets: [] })).post;
    const first = await draft();
    await service.beginPublish(owner, target, first.id);
    await service.finishPublish(owner, target, { postId: first.id, url: "https://www.linkedin.com/feed/update/urn:li:activity:1" });
    await service.recordPostMetrics(owner, target, { postId: first.id, metrics: { removed: 1 } });
    advance(86_400_000 + 1);
    const next = await draft();
    await expect(service.beginPublish(owner, target, next.id)).rejects.toThrow(/MARKETING_NEEDS_REVIEW: LinkedIn removed .* in the last 7 days/);
    await service.requestReview(owner, target, { postId: next.id });
    await service.decideReview(owner, target, next.id, { decision: "approve" });
    expect((await service.beginPublish(owner, target, next.id)).status).toBe("PUBLISHING");
    await service.finishPublish(owner, target, { postId: next.id, url: "https://www.linkedin.com/feed/update/urn:li:activity:2" });
    advance(7 * 86_400_000);
    expect((await service.beginPublish(owner, target, (await draft()).id)).status).toBe("PUBLISHING");
  });

  it("counts a post the site removed at submit (its failure declares `removed`) in the 7-day removal hold, not other failures", async () => {
    const { service, advance } = setup();
    const target = pane({ autonomy: "FULL" });
    const draft = async () => (await service.createPost(owner, target, { channel: "LINKEDIN", kind: "POST", body, assets: [] })).post;
    const timeout = await draft();
    await service.beginPublish(owner, target, timeout.id);
    await service.failPublish(owner, target, { postId: timeout.id, reason: "the page was removed by a browser restart" });
    advance(86_400_000 + 1);
    const filtered = await draft();
    await service.beginPublish(owner, target, filtered.id);
    await service.failPublish(owner, target, { postId: filtered.id, reason: "The filters took it down", removed: true });
    advance(86_400_000 + 1);
    await expect(service.beginPublish(owner, target, (await draft()).id)).rejects.toThrow(new RegExp(`LinkedIn removed ${filtered.id} in the last 7 days`));
    advance(7 * 86_400_000);
    expect((await service.beginPublish(owner, target, (await draft()).id)).status).toBe("PUBLISHING");
  });

  it("publishes under Rules only a post an approved rule covers, and counts the rule's use", async () => {
    const { service, repository } = setup();
    const target = pane({ autonomy: "RULES" });
    const { post } = await service.createPost(owner, target, { channel: "GITHUB", kind: "RELEASE_NOTE", body, assets: [] });
    await expect(service.beginPublish(owner, target, post.id)).rejects.toThrow(/no approved rule covers this post/);
    const proposed = await service.proposeRule(owner, target, { name: "Release notes on GitHub", channel: "GITHUB", kinds: ["RELEASE_NOTE"], evidence: [] }, "AGENT");
    await expect(service.beginPublish(owner, target, post.id)).rejects.toThrow(/no approved rule/);
    await service.decideRule(owner, target, proposed.id, "approve");
    expect((await service.beginPublish(owner, target, post.id)).ruleId).toBe(proposed.id);
    expect((await repository.getRule(owner, proposed.id))?.appliedCount).toBe(1);
  });

  it("holds every channel to its limit, the pane's pause and its on/off switch", async () => {
    const { service, advance } = setup();
    const target = pane({ autonomy: "FULL" });
    const publish = async () => {
      const { post } = await service.createPost(owner, target, { channel: "LINKEDIN", kind: "POST", body, assets: [] });
      await service.beginPublish(owner, target, post.id);
      return service.finishPublish(owner, target, { postId: post.id, url: "https://www.linkedin.com/feed/update/urn:li:activity:1" });
    };
    await publish();
    await expect(publish()).rejects.toThrow(/MARKETING_LIMIT: LinkedIn allows 1 post\(s\) per 1 day\(s\); the next slot opens at 2026-10-15T10:00:00.000Z/);
    advance(86_400_000 + 1);
    expect((await publish()).status).toBe("PUBLISHED");
    const off = pane({ autonomy: "FULL", channels: { ...defaultMarketingCopilotPaneMetadata().settings.channels, X: { enabled: false, autonomyCap: "FULL", posts: 3, perDays: 1 } } });
    const x = (await service.createPost(owner, off, { channel: "X", kind: "POST", body, assets: [] })).post;
    await expect(service.beginPublish(owner, off, x.id)).rejects.toThrow(/MARKETING_CHANNEL_OFF/);
    await expect(service.beginPublish(owner, pane({ autonomy: "FULL", paused: true }), x.id)).rejects.toThrow(/MARKETING_PAUSED/);
  });

  it("publishes approved replies with the channel's post limit full and never counts them toward it (nous_msg:89c59e6c)", async () => {
    const { service } = setup();
    const target = pane();
    const approved = async (kind: "POST" | "REPLY") => {
      const { post } = await service.createPost(owner, target, { channel: "REDDIT", kind, body, assets: [] });
      await service.requestReview(owner, target, { postId: post.id });
      await service.decideReview(owner, target, post.id, { decision: "approve" });
      return post;
    };
    const publish = async (id: string) => { await service.beginPublish(owner, target, id); return service.finishPublish(owner, target, { postId: id, url: `https://www.reddit.com/r/selfhosted/comments/${id.slice(-6)}` }); };
    expect((await publish((await approved("POST")).id)).status).toBe("PUBLISHED");
    const post = await approved("POST");
    await expect(service.beginPublish(owner, target, post.id)).rejects.toThrow(/MARKETING_LIMIT: Reddit allows 1 post\(s\) per 7 day\(s\)/);
    for (let reply = 0; reply < 3; reply += 1) expect((await publish((await approved("REPLY")).id)).status).toBe("PUBLISHED");
    await expect(service.beginPublish(owner, target, post.id)).rejects.toThrow(/the next slot opens at 2026-10-21T10:00:00.000Z/);
  });

  it("never lets unqualified absolute claims out without the operator's approval", async () => {
    const { service } = setup();
    const target = pane({ autonomy: "FULL" });
    const { post, wordingIssues } = await service.createPost(owner, target, { channel: "X", kind: "POST", body: "The fastest, seamless agent workspace.", assets: [] });
    expect(wordingIssues).toEqual(["seamless"]);
    await expect(service.beginPublish(owner, target, post.id)).rejects.toThrow(/unqualified claims \(seamless\)/);
    await service.requestReview(owner, target, { postId: post.id });
    await service.decideReview(owner, target, post.id, { decision: "approve" });
    expect((await service.beginPublish(owner, target, post.id)).status).toBe("PUBLISHING");
  });

  it("asks the model once for a text, again when it changed, and holds a post it did not read (Φ6 (46))", async () => {
    const texts: string[] = [];
    let answers = true;
    const { service, repository } = setup(undefined, async (input) => { texts.push(input.text); return answers ? findingRead("seamless")(input) : null; });
    const target = pane({ autonomy: "FULL" });
    const { post } = await service.createPost(owner, target, { channel: "X", kind: "POST", body: "A seamless workspace.", assets: [] });
    expect((await repository.getPost(owner, post.id))!.evidence.wording).toMatchObject({ claims: ["seamless"] });
    await expect(service.beginPublish(owner, target, post.id)).rejects.toThrow(/unqualified claims \(seamless\)/);
    expect(texts).toEqual(["\nA seamless workspace."]);
    answers = false;
    expect((await service.updatePost(owner, post.id, { body: "A workspace." })).wordingIssues).toEqual(["not-checked"]);
    await expect(service.beginPublish(owner, target, post.id)).rejects.toThrow(/did not answer what this post claims/);
    answers = true;
    expect((await service.beginPublish(owner, target, post.id)).status).toBe("PUBLISHING");
    // The operator's approval needs no reading and is never undone by one.
    answers = false;
    const second = (await service.createPost(owner, target, { channel: "LINKEDIN", kind: "POST", body: "Another workspace.", assets: [] })).post;
    expect((await service.requestReview(owner, target, { postId: second.id })).wordingIssues).toEqual(["not-checked"]);
    await service.decideReview(owner, target, second.id, { decision: "approve" });
    expect((await service.beginPublish(owner, target, second.id)).status).toBe("PUBLISHING");
  });
});

describe("Marketing Copilot reviews, briefs and runs", () => {
  it("learns from edits and rejections and sends revisions back to the agent as briefs", async () => {
    const { service, repository } = setup();
    const target = pane();
    const first = (await service.createPost(owner, target, { channel: "REDDIT", kind: "POST", target: "r/selfhosted", body, assets: [] })).post;
    await service.requestReview(owner, target, { postId: first.id });
    const edited = await service.decideReview(owner, target, first.id, { decision: "edit", body: "I built SpaceApp, a self-hosted workspace for AI coding CLIs. Feedback welcome." });
    expect(edited).toMatchObject({ status: "APPROVED", body: expect.stringContaining("I built SpaceApp") });
    const second = (await service.createPost(owner, target, { channel: "X", kind: "THREAD", body, assets: [] })).post;
    await service.requestReview(owner, target, { postId: second.id });
    expect((await service.decideReview(owner, target, second.id, { decision: "revise", note: "Lead with the install command." })).status).toBe("DRAFT");
    const third = (await service.createPost(owner, target, { channel: "X", kind: "POST", body, assets: [] })).post;
    await service.requestReview(owner, target, { postId: third.id });
    expect((await service.decideReview(owner, target, third.id, { decision: "reject", note: "Too salesy." })).status).toBe("REJECTED");
    const lessons = await repository.listMemory(owner, { kinds: ["LESSON"], limit: 10 });
    expect(lessons.map((memory) => memory.tags[0]).sort()).toEqual(["review-edit", "review-reject"]);
    const briefs = await repository.listEvents(owner, { types: ["BRIEF"], status: ["PENDING"], limit: 10 });
    expect(briefs).toHaveLength(1);
    expect(briefs[0]).toMatchObject({ postId: second.id, message: expect.stringContaining("Lead with the install command.") });
    await expect(service.decideReview(owner, target, third.id, { decision: "approve" })).rejects.toThrow(/no longer waiting/);
  });

  it("takes back an approved post not yet published: the copilot's edit makes it an unscheduled draft, the operator can reject one; a publishing post stays", async () => {
    const { service } = setup();
    const target = pane();
    const approved = async (scheduledAt?: string) => {
      const { post } = await service.createPost(owner, target, { channel: "X", kind: "POST", body, assets: [], ...(scheduledAt ? { scheduledAt } : {}) });
      await service.requestReview(owner, target, { postId: post.id });
      return service.decideReview(owner, target, post.id, { decision: "approve" });
    };
    const first = await approved("2026-10-27T12:40:00.000Z");
    const { post: edited } = await service.updatePost(owner, first.id, { body: "SpaceApp: AI coding CLIs side by side, self-hosted." });
    expect(edited).toMatchObject({ status: "DRAFT", body: "SpaceApp: AI coding CLIs side by side, self-hosted.", scheduledAt: null });
    // The approval is gone: under Assist it cannot be published until it is reviewed again.
    await expect(service.beginPublish(owner, target, first.id)).rejects.toThrow(/MARKETING_NEEDS_REVIEW/);
    const second = await approved();
    await expect(service.decideReview(owner, target, second.id, { decision: "revise", note: "Shorter." })).rejects.toThrow(/no longer waiting/);
    expect((await service.decideReview(owner, target, second.id, { decision: "reject", note: "Not this body." })).status).toBe("REJECTED");
    const third = await approved();
    expect((await service.beginPublish(owner, target, third.id)).status).toBe("PUBLISHING");
    await expect(service.updatePost(owner, third.id, { body: "Too late." })).rejects.toThrow(/Only a draft/);
    await expect(service.decideReview(owner, target, third.id, { decision: "reject" })).rejects.toThrow(/no longer waiting/);
    expect((await service.finishPublish(owner, target, { postId: third.id, url: "https://x.com/spaceapp/status/1847" })).status).toBe("PUBLISHED");
    await expect(service.updatePost(owner, third.id, { body: "Too late." })).rejects.toThrow(/Only a draft/);
    await expect(service.decideReview(owner, target, third.id, { decision: "reject" })).rejects.toThrow(/no longer waiting/);
  });

  it("keeps a copilot pane open while it owns an approved post still scheduled, naming the next one (operator rule 9/11)", async () => {
    const { service, advance } = setup();
    const target = pane();
    const approved = async (scheduledAt: string, title: string) => {
      const { post } = await service.createPost(owner, target, { channel: "LINKEDIN", kind: "POST", title, body, assets: [], scheduledAt });
      await service.requestReview(owner, target, { postId: post.id });
      return service.decideReview(owner, target, post.id, { decision: "approve" });
    };
    await approved("2026-10-16T09:00:00.000Z", "Later");
    const next = await approved("2026-10-14T12:00:00.000Z", "Rooms you host");
    const refusal = await service.assertMayClose(owner, target.id).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(PaneCloseRefusedError);
    expect((refusal as PaneCloseRefusedError).message).toMatch(new RegExp(`2 approved posts scheduled, the next ${next.id} "Rooms you host" on LinkedIn at 2026-10-14 12:00 UTC`));
    expect((refusal as PaneCloseRefusedError).details).toMatchObject({ nextPostId: next.id, scheduledPosts: 2 });
    // Another pane's posts never hold this one; once every time has passed, it closes.
    await expect(service.assertMayClose(owner, "pane:other0001")).resolves.toBeUndefined();
    advance(3 * 86_400_000);
    await expect(service.assertMayClose(owner, target.id)).resolves.toBeUndefined();
  });

  it("marks a review written for a Nous brief, or covered by an approved rule, so its card recommends Approve (R12-4)", async () => {
    const { service, repository } = setup();
    const target = pane();
    await service.startRun(owner, target.id);
    const review = async (channel: "X" | "LINKEDIN") => {
      const { post } = await service.createPost(owner, target, { channel, kind: "POST", body, assets: [] });
      await service.requestReview(owner, target, { postId: post.id });
      return (await repository.listEvents(owner, { postId: post.id, types: ["REVIEW_REQUESTED"], limit: 1 }))[0]!.payload.vouched ?? null;
    };
    expect(await review("X")).toBeNull();
    await service.createBrief(owner, target, { text: "A thread for 0.2.5", from: "NOUS" });
    const brief = await service.nextItem(owner, target, { waitMs: 0 });
    expect(await review("X")).toBe("NOUS");
    await service.reportBrief(owner, target, { eventId: (brief as { item: { id: string } }).item.id, outcome: "drafted", summary: "Drafted" });
    expect(await review("X")).toBeNull();
    await service.proposeRule(owner, target, { name: "LinkedIn posts", channel: "LINKEDIN", kinds: ["POST"], evidence: [] }, "USER");
    expect(await review("LINKEDIN")).toBe("RULE");
  });

  it("serves briefs first, then approved posts that are due, and finishes when nothing is left", async () => {
    const { service, advance } = setup();
    const target = pane();
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toEqual({ done: true, reason: "NO_RUN" });
    await service.startRun(owner, target.id);
    await service.createBrief(owner, target, { text: "A launch thread for 0.2.5 on X" });
    const later = (await service.createPost(owner, target, { channel: "X", kind: "POST", body, assets: [], scheduledAt: "2026-10-14T12:00:00.000Z" })).post;
    await service.requestReview(owner, target, { postId: later.id });
    await service.decideReview(owner, target, later.id, { decision: "approve" });
    const brief = await service.nextItem(owner, target, { waitMs: 0 });
    expect(brief).toMatchObject({ done: false, kind: "BRIEF", item: { message: "A launch thread for 0.2.5 on X", status: "TAKEN" } });
    await service.reportBrief(owner, target, { eventId: (brief as { item: { id: string } }).item.id, outcome: "drafted", summary: "Drafted a 4-post thread" });
    // The approved post is not due yet: the run finishes.
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toEqual({ done: true, reason: "QUEUE_EMPTY" });
    expect((await service.runView(owner, target, true)).next).toEqual({ reason: "SCHEDULED_POST", at: "2026-10-14T12:00:00.000Z" });
    advance(3 * 3_600_000);
    expect((await service.runView(owner, target, true)).next).toBeNull();
    await service.startRun(owner, target.id);
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toMatchObject({ done: false, kind: "PUBLISH", post: { id: later.id } });
    expect((await service.runView(owner, target)).backlog).toBe(1);
  });

  it("shows a scheduled post on a full channel only when a slot opens before its hour", async () => {
    const { service, repository, advance } = setup();
    // perDays 3: the slot opens after the post's 24 hours are over, so duePosts sends it back to review instead (independent review 23/12).
    const target = pane({ channels: { ...defaultMarketingCopilotPaneMetadata().settings.channels, X: { enabled: true, autonomyCap: "ASSIST", posts: 1, perDays: 3 } } });
    const approved = async (scheduledAt?: string) => {
      const { post } = await service.createPost(owner, target, { channel: "X", kind: "POST", body: `${body} ${scheduledAt ?? "now"}`, assets: [], ...(scheduledAt ? { scheduledAt } : {}) });
      await service.requestReview(owner, target, { postId: post.id });
      await service.decideReview(owner, target, post.id, { decision: "approve" });
      return post;
    };
    const first = await approved();
    const soon = await approved("2026-10-14T12:00:00.000Z");
    // The unscheduled post is due now and may take the slot first; publishing, it still may.
    expect(await service.nextStart(owner, target)).toBeNull();
    await service.beginPublish(owner, target, first.id);
    expect(await service.nextStart(owner, target)).toBeNull();
    await service.finishPublish(owner, target, { postId: first.id, url: "https://x.com/spaceapp/status/1846" });
    expect(await service.nextStart(owner, target)).toBeNull();
    // The default X channel has room for it.
    expect(await service.nextStart(owner, pane())).toEqual({ reason: "SCHEDULED_POST", at: "2026-10-14T12:00:00.000Z" });
    // Its hour passed on the full channel: it waits for a slot, and a later post's hour is not the next start.
    const later = await approved("2026-10-18T12:00:00.000Z");
    advance(3 * 3_600_000);
    expect(await service.duePosts(owner, target)).toEqual([]);
    expect(await service.nextStart(owner, target)).toBeNull();
    // Without it, the slot opens on 17/10, before the later post's hour.
    await repository.updatePost(owner, soon.id, { status: "IN_REVIEW" });
    expect(await service.nextStart(owner, target)).toEqual({ reason: "SCHEDULED_POST", at: later.scheduledAt });
    const closed = pane({ channels: { ...defaultMarketingCopilotPaneMetadata().settings.channels, X: { enabled: true, autonomyCap: "ASSIST", posts: 0, perDays: 1 } } });
    expect(await service.nextStart(owner, closed)).toBeNull();
  });

  it("23/12: a late reading of an old post does not hide the one that fills the channel", async () => {
    const { service, advance } = setup();
    const target = pane({ channels: { ...defaultMarketingCopilotPaneMetadata().settings.channels, X: { enabled: true, autonomyCap: "ASSIST", posts: 1, perDays: 1 } } });
    const approved = async (text: string, scheduledAt?: string) => {
      const { post } = await service.createPost(owner, target, { channel: "X", kind: "POST", body: `${body} ${text}`, assets: [], ...(scheduledAt ? { scheduledAt } : {}) });
      await service.requestReview(owner, target, { postId: post.id });
      await service.decideReview(owner, target, post.id, { decision: "approve" });
      return post;
    };
    const publish = async (text: string) => {
      const post = await approved(text);
      await service.beginPublish(owner, target, post.id);
      return service.finishPublish(owner, target, { postId: post.id, url: `https://x.com/spaceapp/status/${text}` });
    };
    const old = await publish("1846");
    advance(7 * 24 * 3_600_000);
    await publish("1847");
    advance(60_000);
    await service.recordPostMetrics(owner, target, { postId: old.id, metrics: { likes: 3 } });
    const next = await approved("later", "2026-10-21T14:00:00.000Z");
    expect(await service.nextStart(owner, target)).toBeNull();
    advance(4 * 3_600_000);
    expect(await service.duePosts(owner, target)).toEqual([]);
    await expect(service.beginPublish(owner, target, next.id)).rejects.toThrow(/the next slot opens at 2026-10-22T10:00:00.000Z/);
  });

  it("23/12: the hour shown is the one the scheduler starts the pane at; none without a CLI or with a second pane, paused, off or refused by the pane", async () => {
    const at = "2026-10-14T12:00:00.000Z";
    const { service, repository, advance } = setup();
    const target = pane(), { settings } = defaultMarketingCopilotPaneMetadata();
    const { post } = await service.createPost(owner, target, { channel: "X", kind: "POST", body, assets: [], scheduledAt: at });
    await service.requestReview(owner, target, { postId: post.id });
    await service.decideReview(owner, target, post.id, { decision: "approve" });
    const started: string[] = [];
    const scheduler = createMarketingCopilotScheduler({ service, log: { warn: vi.fn() }, store: { listRooms: () => [{ id: target.roomId, ownerUserId: owner } as Room], listPanes: () => [target] },
      hasAgent: async () => true, hasActiveRun: async () => false, startRun: async (_owner, entry) => { started.push(entry.id); }, notifyDue: async () => {} });
    expect((await service.runView(owner, target, true)).next).toEqual({ reason: "SCHEDULED_POST", at });
    expect((await service.runView(owner, target)).next).toBeNull();
    expect(await createMarketingCopilotService({ repository, now: () => "2026-10-14T10:00:00.000Z", onlyAgent: async () => false }).nextStart(owner, target)).toBeNull();
    expect(await service.nextStart(owner, pane({ paused: true }))).toBeNull();
    expect(await service.nextStart(owner, pane({ channels: { ...settings.channels, X: { ...settings.channels.X, enabled: false } } }))).toBeNull();
    advance(Date.parse(at) - Date.parse("2026-10-14T10:00:00.000Z") - 60_000);
    await scheduler.tick();
    expect(started).toEqual([]);
    advance(120_000);
    await scheduler.tick();
    expect(started).toEqual([target.id]);
    await repository.updatePost(owner, post.id, { scheduledAt: "2026-10-14T20:00:00.000Z", evidence: { notFromPanes: [target.id] } });
    expect(await service.nextStart(owner, target)).toBeNull();
  });

  it("22/12: a taken brief comes back before the run ends; only the publishing pane fails a post, hands it to another pane, and a failed one found live is published", async () => {
    const { service } = setup();
    const mine = pane();
    const other = { ...pane(), id: "pane:mkt000002", title: "Marketing Copilot 2" } as Pane;
    await service.startRun(owner, mine.id);
    await service.createBrief(owner, mine, { text: "A thread" });
    const first = await service.nextItem(owner, mine, { waitMs: 0 }) as { item: { id: string } };
    expect(await service.nextItem(owner, mine, { waitMs: 0 })).toMatchObject({ kind: "BRIEF", item: { id: first.item.id } });
    await service.reportBrief(owner, mine, { eventId: first.item.id, outcome: "drafted", summary: "Drafted" });
    const { post } = await service.createPost(owner, mine, { channel: "X", kind: "POST", body, assets: [] });
    await service.requestReview(owner, mine, { postId: post.id });
    await service.decideReview(owner, mine, post.id, { decision: "approve" });
    await service.beginPublish(owner, mine, post.id);
    await expect(service.failPublish(owner, other, { postId: post.id, reason: "not mine" })).rejects.toThrow("only it reports the failure");
    expect(await service.failPublish(owner, mine, { postId: post.id, reason: "BROWSER_ROUTE", otherPane: true })).toMatchObject({ status: "APPROVED" });
    expect(await service.duePosts(owner, mine)).toEqual([]);
    expect((await service.duePosts(owner, other)).map((due) => due.id)).toEqual([post.id]);
    await service.beginPublish(owner, other, post.id);
    expect(await service.failPublish(owner, other, { postId: post.id, reason: "No URL shown" })).toMatchObject({ status: "FAILED" });
    expect(await service.finishPublish(owner, other, { postId: post.id, url: "https://x.com/spaceapp/status/1" })).toMatchObject({ status: "PUBLISHED" });
  });

  // Stable 2026-10-23: the briefs Nous gave Bruno's Marketing pane (12:09-17:21 UTC) were taken by Dino's: one queue per owner.
  it("gives a brief to the pane it names, a brief without a pane to any, and serves both before a due post", async () => {
    const { service } = setup();
    const mine = pane();
    const other = { ...pane(), id: "pane:mkt000002", title: "Marketing Copilot 2" } as Pane;
    for (const target of [mine, other]) await service.startRun(owner, target.id);
    const due = (await service.createPost(owner, other, { channel: "X", kind: "POST", body, assets: [] })).post;
    await service.requestReview(owner, other, { postId: due.id });
    await service.decideReview(owner, other, due.id, { decision: "approve" });
    await service.createBrief(owner, mine, { text: "For Marketing Copilot 1" });
    await service.createBrief(owner, null, { text: "For any pane" });
    await service.createBrief(owner, other, { text: "For Marketing Copilot 2" });
    expect((await service.runView(owner, other)).backlog).toBe(3);
    expect(await service.nextItem(owner, other, { waitMs: 0 })).toMatchObject({ kind: "BRIEF", item: { message: "For any pane" } });
    expect(await service.nextItem(owner, other, { waitMs: 0 })).toMatchObject({ kind: "BRIEF", item: { message: "For Marketing Copilot 2", payload: { takenByPaneId: other.id } } });
    expect(await service.nextItem(owner, other, { waitMs: 0 })).toMatchObject({ kind: "PUBLISH", post: { id: due.id } });
    expect(await service.nextItem(owner, mine, { waitMs: 0 })).toMatchObject({ kind: "BRIEF", item: { message: "For Marketing Copilot 1", payload: { takenByPaneId: mine.id } } });
  });

  it("asks the operator, remembers the answer, and keeps proposed campaigns waiting for approval", async () => {
    const { service, repository } = setup();
    const target = pane();
    const { questionId } = await service.askQuestion(owner, target, { question: "Which subreddit allows self-promotion on Saturdays?" });
    expect((await service.pendingItems(owner, target.id)).map((item) => item.kind)).toEqual(["QUESTION"]);
    await service.answerQuestion(owner, target, { questionId, answer: "r/selfhosted" });
    expect(await service.waitForAnswer(owner, { questionId, waitMs: 0 })).toEqual({ answered: true, answer: "r/selfhosted" });
    const campaign = await service.createCampaign(owner, target, { name: "0.2.5 release", channels: ["X", "GITHUB"] }, "AGENT");
    expect(campaign.status).toBe("PROPOSED");
    expect((await service.pendingItems(owner, target.id)).map((item) => item.kind)).toEqual(["CAMPAIGN"]);
    expect((await service.decideCampaign(owner, target, campaign.id, "approve")).status).toBe("ACTIVE");
    expect((await repository.listEvents(owner, { types: ["BRIEF"], limit: 5 }))[0]).toMatchObject({ campaignId: campaign.id, status: "PENDING" });
    expect((await service.recallMemory(owner, { query: "subreddit saturdays", limit: 5 }))[0]?.text).toBe("r/selfhosted");
  });
  it("archives a campaign without deleting it, reopens it, gives it one number, and marks posts personal (plan 5.5, 1.1)", async () => {
    const { service } = setup();
    const target = pane();
    const campaign = await service.createCampaign(owner, target, { name: "Show HN", channels: ["HACKER_NEWS"] }, "USER");
    expect((await service.decideCampaign(owner, null, campaign.id, "complete")).status).toBe("DONE");
    expect((await service.listCampaigns(owner)).map((entry) => entry.id)).toContain(campaign.id);
    expect((await service.decideCampaign(owner, null, campaign.id, "approve")).status).toBe("ACTIVE");
    await expect(service.decideCampaign(owner, null, campaign.id, "approve")).rejects.toThrow("already active");
    expect((await service.setCampaignMetric(owner, campaign.id, "stars")).payload.metric).toBe("stars");
    expect((await service.setCampaignMetric(owner, campaign.id, null)).payload).not.toHaveProperty("metric");
    const { post } = await service.createPost(owner, target, { channel: "X", kind: "POST", body, assets: [] });
    expect(await service.setPostTopic(owner, [post.id, post.id], "personal")).toEqual([post.id]);
    expect((await service.getPost(owner, post.id)).evidence.topic).toBe("personal");
    expect(await service.setPostTopic(owner, [post.id], "personal")).toEqual([]);
    await service.setPostTopic(owner, [post.id], null);
    expect((await service.getPost(owner, post.id)).evidence).not.toHaveProperty("topic");
  });
});

describe("Marketing Copilot bookmarks", () => {
  it("keeps the owner's bookmarks with their Google account and opens one through the pane browser", async () => {
    const repository = new InMemoryMarketingCopilotRepository();
    const openInBrowser = vi.fn(async () => ({ activePageId: "page:new" }));
    const service = createMarketingCopilotService({ repository, openInBrowser });
    const x = await service.createBookmark(owner, { url: "https://www.x.com/home", profileId: "google_account:dev", accountLabel: "space_mailbox_2@gmail.com" });
    expect(x).toMatchObject({ title: "x.com", profileId: "google_account:dev", accountLabel: "space_mailbox_2@gmail.com" });
    // A bookmark in the pane's own account names no account.
    const hn = await service.createBookmark(owner, { url: "https://news.ycombinator.com/", title: "HN", profileId: null, accountLabel: "ignored" });
    expect(hn.accountLabel).toBeNull();
    expect((await service.listBookmarks(owner)).map((bookmark) => bookmark.id)).toEqual([x.id, hn.id]);
    expect(await service.listBookmarks("user:other")).toEqual([]);

    const target = pane();
    const actor = { holderType: "AGENT" as const, holderId: "cli:session" };
    expect(await service.openBookmark(owner, target, x.id, "trace", actor)).toEqual({ bookmark: x, pages: { activePageId: "page:new" } });
    expect(openInBrowser).toHaveBeenCalledWith(owner, target, x, "trace", actor);
    await expect(service.openBookmark("user:other", target, x.id, "trace", actor)).rejects.toThrow(/was not found/);
    expect(await service.deleteBookmark("user:other", x.id)).toBe(false);
    expect(await service.deleteBookmark(owner, x.id)).toBe(true);
    expect((await service.listBookmarks(owner)).map((bookmark) => bookmark.id)).toEqual([hn.id]);
  });
});

it("publishes through a connected account only after the same gates, and records a refused API post as failed (plan clipboard:pYBMqb_11b-v step 4)", async () => {
  const now = () => "2026-10-14T10:00:00.000Z";
  const repository = new InMemoryMarketingCopilotRepository(now);
  const sent: unknown[] = [];
  let answer: () => Promise<string> = async () => "https://x.com/spaceapp/status/1846";
  const service = createMarketingCopilotService({ repository, read: findingRead(), now, social: { post: async (_owner, input) => { sent.push(input); return answer(); } } });
  const target = pane();
  const { post } = await service.createPost(owner, target, { channel: "X", kind: "POST", body, assets: [] });
  await expect(service.publishApi(owner, target, post.id)).rejects.toThrow(/MARKETING_NEEDS_REVIEW/);
  expect(sent).toEqual([]);
  await service.requestReview(owner, target, { postId: post.id });
  await service.decideReview(owner, target, post.id, { decision: "approve" });
  expect(await service.publishApi(owner, target, post.id)).toMatchObject({ status: "PUBLISHED", publishedUrl: "https://x.com/spaceapp/status/1846" });
  expect(sent).toEqual([{ network: "X", text: body, title: null, target: null }]);

  const hn = (await service.createPost(owner, pane({ autonomy: "FULL" }), { channel: "HACKER_NEWS", kind: "LAUNCH", title: "Show HN", body, assets: [] })).post;
  await expect(service.publishApi(owner, target, hn.id)).rejects.toThrow(/MARKETING_API_UNAVAILABLE/);
  const full = pane({ autonomy: "FULL" });
  const li = (await service.createPost(owner, full, { channel: "LINKEDIN", kind: "POST", body, assets: [] })).post;
  answer = async () => { throw new Error("LinkedIn post failed (403)."); };
  await expect(service.publishApi(owner, full, li.id)).rejects.toThrow(/403/);
  expect((await repository.getPost(owner, li.id))?.status).toBe("FAILED");
});
