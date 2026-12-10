import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { MarketingMetric, MarketingPost } from "@space/contracts";
import { summarizeInstallPings } from "../src/install-telemetry-routes.js";
import { summarizeSiteVisits } from "../src/site-visits.js";
import { buildMarketingReport, GA4_NEEDS, GSC_NEEDS, marketingFunnel, marketingFunnelByRef, marketingNumbers, marketingPostScore, marketingSnapshot, marketingToolText } from "../src/nous/marketing.js";
import { createMarketingStatsCollector, fetchGscMetrics, ga4ConfigFromEnv, parseGa4Report, parseGscReport, parsePostStats, postStatsUrl } from "../src/marketing-copilot/stats.js";

// Nous › Marketing (operator 5/11 10:42 BKK, plan clipboard:netzt-nNvtBL): every post numbered, per platform, a score per post, platform and overall.
const NOW = Date.parse("2026-11-05T12:00:00.000Z");
let n = 0;
const post = (channel: MarketingPost["channel"], status: MarketingPost["status"], at: string, metrics: Record<string, number> = {}, extra: Partial<MarketingPost> = {}): MarketingPost => ({
  id: `mktpost:p${String((n += 1)).padStart(9, "0")}`, ownerUserId: "user:operator", paneId: null, campaignId: null, channel, kind: "POST", target: null, title: `Post ${n}`,
  body: "text", assets: [], status, scheduledAt: null, reviewNote: null, ruleId: null, publishedUrl: status === "PUBLISHED" ? `https://example.com/${n}` : null,
  publishedAt: status === "PUBLISHED" ? at : null, evidence: Object.keys(metrics).length ? { metricsAt: at } : {}, metrics, createdAt: at, updatedAt: at, ...extra });
const metric = (day: string, source: string, key: string, value: number): MarketingMetric => ({ day, source, key, value });

describe("marketing scoring", () => {
  it("reads the copilot's own words as one set of numbers", () => {
    // Real readouts of 3-4/11: X counts comments and replies alike, Reddit's score and upvotes are one count, its own comments do not count.
    expect(marketingNumbers({ likes: 0, views: 13, comments: 1 })).toEqual({ views: 13, replies: 1, messages: 0, likes: 0, clicks: 0, followers: 0 });
    expect(marketingNumbers({ score: 1, replies: 1, upvotes: 0, comments_own: 2, comments_from_others: 2 })).toMatchObject({ views: null, replies: 2, likes: 1 });
    expect(marketingNumbers({ likes: 2, reposts: 1, quotes: 1, bookmarks: 3 }).likes).toBe(2 + 1 + 3);
  });
  it("scores a post 0-100 from reach and interactions, interactions alone when views are unknown", () => {
    const zero = marketingNumbers({});
    expect(marketingPostScore(zero)).toBe(0);
    expect(marketingPostScore({ ...zero, views: 1000, replies: 50 })).toBe(100);
    expect(marketingPostScore({ ...zero, replies: 50 })).toBe(100);
    expect(marketingPostScore({ ...zero, views: 1000 })).toBe(50);
    const small = marketingPostScore({ ...zero, views: 13, replies: 1 });
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(marketingPostScore({ ...zero, views: 13, replies: 1, messages: 1 }));
  });
  it("numbers every post that went out (oldest #1, newest first), scores failed as 0, platforms, overall and trends", () => {
    n = 0;
    const posts = [
      post("X", "PUBLISHED", "2026-10-20T10:00:00.000Z", { views: 100, likes: 4 }),
      post("REDDIT", "PUBLISHED", "2026-11-04T10:00:00.000Z", { score: 3, comments: 2 }),
      post("REDDIT", "PUBLISHED", "2026-11-04T11:00:00.000Z", { score: 0 }),
      post("X", "FAILED", "2026-11-03T10:00:00.000Z", {}, { evidence: { failure: "Browser Host unavailable" } }),
      post("HACKER_NEWS", "PUBLISHED", "2026-11-05T09:00:00.000Z", {}, { evidence: { failure: "Nothing was posted: browser locked" } }),
      post("X", "DRAFT", "2026-11-05T09:30:00.000Z"),
      post("LINKEDIN", "APPROVED", "2026-11-05T10:00:00.000Z")
    ];
    const metrics = [metric("2026-10-01", "GITHUB", "stars", 10), metric("2026-11-05", "GITHUB", "stars", 60), metric("2026-11-05", "NPM", "downloads_week", 200),
      metric("2026-10-29", "MARKETING_SCORE", "overall", 20), metric("2026-11-04", "GITHUB_REFERRERS", "reddit.com", 7), metric("2026-11-04", "GITHUB_REFERRERS", "news.ycombinator.com", 2)];
    const report = buildMarketingReport({ posts, metrics, mail: [{ name: "Launch", status: "DONE", sent: 40, replied: 3, bounced: 1, unsubscribed: 0 }], ga4Configured: false, trafficConfigured: false, now: NOW });
    expect(report.posts.map((row) => row.number)).toEqual([6, 5, 4, 3, 2, 1]);
    expect(report.posts.find((row) => row.status === "FAILED")).toMatchObject({ score: 0, failure: "Browser Host unavailable" });
    expect(report.posts.find((row) => row.channel === "HACKER_NEWS")?.score).toBeNull();
    // Report audit 8/12: an earlier attempt's failure never shows beside a live post.
    expect(report.posts.find((row) => row.channel === "HACKER_NEWS")?.failure).toBeNull();
    expect(report.posts.find((row) => row.channel === "LINKEDIN")).toMatchObject({ status: "APPROVED", score: null });
    expect(report.totals).toMatchObject({ posts: 6, published: 4, failed: 1, measured: 3, zeroReach: 1 });
    const reddit = report.platforms.find((platform) => platform.channel === "REDDIT")!;
    expect(reddit).toMatchObject({ posts: 2, replies: 2, likes: 3, visits: 7 });
    expect(reddit.score).toBe(Math.round((marketingPostScore(marketingNumbers({ score: 3, comments: 2 })) + 0) / 2));
    // Posts (X 100 views + 4 likes, the two Reddit ones, the failed X) and outcomes (50 stars of 50 gained, 200 of 200 downloads) weigh 0.6/0.4.
    expect(report.outcomesScore).toBe(100);
    expect(report.score).toBe(Math.round(0.6 * report.postsScore! + 0.4 * 100));
    expect(report.trend7).toBe(report.score! - 20);
    // 4/11 brought a result; 5/11's Hacker News post waits for its first read: 5 of 7 days without one.
    expect(report.daysWithoutResult).toBe(5);
    expect(report).toMatchObject({ target: 50, daysBelowTarget: report.score! < 50 ? expect.any(Number) : 0 });
    expect(report.sources.find((source) => source.id === "GA4")).toMatchObject({ connected: false, detail: `Not connected: needs ${GA4_NEEDS}.` });
    expect(report.sources.find((source) => source.id === "GSC")).toMatchObject({ connected: false, detail: `Not connected: needs ${GSC_NEEDS}.` });
    expect(report.sources.find((source) => source.id === "MAIL")?.values).toMatchObject({ campaigns: 1, sent: 40, replied: 3 });
    expect(marketingSnapshot(report, "2026-11-05")).toContainEqual({ day: "2026-11-05", source: "MARKETING_SCORE", key: "overall", value: report.score });
    const page = marketingToolText(report, { view: "posts", channel: "reddit" });
    expect(page).toMatch(/^2 posts on REDDIT/);
    expect(page).toContain("#4 2026-11-04T11:00 REDDIT PUBLISHED score 0");
    expect(marketingToolText(report, {})).toContain("Sources not connected: Google Analytics 4, Google Search Console, GitHub traffic");
  });
  it("counts an unreadable post as not measured, waits for a new post's first read, and scores npm's typical week", () => {
    n = 0;
    // Plan ~/agent-workspace/active/20261113-marketing-90 step 1.2-1.4: a banned account's reply read as not_measurable was a 0 and a −0.5.
    const posts = [post("REDDIT", "PUBLISHED", "2026-11-03T10:00:00.000Z", { comments: 0, not_measurable: 1 }), post("X", "PUBLISHED", "2026-11-05T09:00:00.000Z")];
    const metrics = [metric("2026-11-05", "NPM", "downloads_week", 300), metric("2026-11-05", "NPM", "downloads_week_typical", 70)];
    const report = buildMarketingReport({ posts, metrics, mail: null, ga4Configured: false, trafficConfigured: false, now: NOW });
    expect(report.posts.find((row) => row.channel === "REDDIT")?.score).toBeNull();
    expect(report.totals).toMatchObject({ published: 2, measured: 0, zeroReach: 0 });
    // Today's unread X post is not "no result"; 3/11 (unreadable) and the five empty days are.
    expect(report.daysWithoutResult).toBe(6);
    expect(report.outcomesScore).toBe(Math.round(100 * Math.log10(71) / Math.log10(201)));
  });
  it("charges no day without a result to an owner who has no marketing posts", () => {
    // 30/11 Score: four owners without a Marketing Copilot read "7 of the last 7 days without a post" (−7) in every snapshot.
    const report = buildMarketingReport({ posts: [], metrics: [], mail: null, ga4Configured: false, trafficConfigured: false, now: NOW });
    expect(report).toMatchObject({ score: null, daysWithoutResult: 0, daysBelowTarget: 0 });
  });
  // Plan clipboard:UoygRDurSshE steps 1.1, 1.5, 1.6: personal posts are no marketing, replies are conversations, stars are the real ones of 30 days.
  it("leaves personal posts out, keeps replies outside the posts score, and counts real stars by starred_at", () => {
    n = 0;
    const posts = [
      post("X", "PUBLISHED", "2026-11-04T10:00:00.000Z", { views: 1000, replies: 50 }),
      post("X", "PUBLISHED", "2026-11-04T11:00:00.000Z", { views: 0 }, { kind: "REPLY" }),
      post("X", "PUBLISHED", "2026-11-04T12:00:00.000Z", { views: 0 }, { evidence: { topic: "personal" } })
    ];
    const metrics = [metric("2026-10-01", "GITHUB", "stars", 0), metric("2026-11-05", "GITHUB", "stars", 50), metric("2026-11-05", "GITHUB", "stars_gained_30d", 0)];
    const report = buildMarketingReport({ posts, metrics, mail: null, ga4Configured: false, trafficConfigured: false, now: NOW });
    expect(report.posts.map((row) => row.kind)).toEqual(["REPLY", "POST"]);
    expect(report.postsScore).toBe(100);
    expect(report.totals).toMatchObject({ posts: 2, zeroReach: 0 });
    expect(report.conversations).toMatchObject({ posts: 1, published: 1, measured: 1, views: 0 });
    expect(marketingToolText(report, {})).toContain("conversations (replies, outside the posts score) 1 published");
    // 50 stars more on the counter, none real in 30 days: outcomes 0.
    expect(report.outcomesScore).toBe(0);
  });

  it("joins the site and the install pings into one funnel, leaving out a step without its source", () => {
    const log = [
      { t: "2026-11-02T10:00:00Z", uid: "u1", event: "install_started", install_id: "install-a1", ref: "reddit" },
      { t: "2026-11-02T10:01:00Z", uid: "u2", event: "install_completed", install_id: "install-a1" },
      { t: "2026-11-02T10:02:00Z", uid: "u3", event: "first_cli", install_id: "install-a1", cli: "claude" },
      { t: "2026-11-02T10:03:00Z", uid: "u4", event: "active", install_id: "install-a1" },
      { t: "2026-11-03T09:00:00Z", uid: "u5", event: "active", install_id: "install-a1" },
      { t: "2026-11-02T11:00:00Z", uid: "u6", event: "install_started", install_id: "install-b2" },
      { t: "2026-11-02T12:00:00Z", uid: "u7", event: "install_started", install_id: "install-c3", internal: true, ref: "x" }
    ].map((ping) => JSON.stringify(ping)).join("\n");
    const { installs } = summarizeInstallPings(log, NOW);
    const site = summarizeSiteVisits([{ p: "/", id: "v1", ev: "install_copy" }, { p: "/install/", id: "v2" }, { p: "/", id: "v3" }]
      .map((visit) => JSON.stringify({ t: "2026-11-02T09:00:00Z", n: 1, ...visit })).join("\n"), "2026-11-01T00:00:00.000Z");
    expect(marketingFunnel(site, installs)).toEqual([
      { step: "Site views", count: 3 }, { step: "Install interest", count: 2 }, { step: "Launcher started", count: 2 },
      { step: "Install completed", count: 1 }, { step: "First CLI pane", count: 1 }, { step: "Active a second day", count: 1 }]);
    expect(marketingFunnel(null, installs).map((step) => step.step)[0]).toBe("Launcher started");
    const report = buildMarketingReport({ posts: [], metrics: [], mail: null, ga4Configured: false, trafficConfigured: false, site, installs: null, now: NOW });
    expect(marketingToolText(report, {})).toContain("Funnel (history period): Site views 3 → Install interest 2.");
    // Per --ref channel: our own addresses left out, the rest under "none"; nothing until one install carries a ref.
    expect(marketingFunnelByRef(installs)).toEqual([
      { ref: "none", started: 1, completed: 0, firstCli: 0, activeSecondDay: 0 }, { ref: "reddit", started: 1, completed: 1, firstCli: 1, activeSecondDay: 1 }]);
    expect(marketingFunnelByRef(installs.map((row) => ({ ...row, ref: null })))).toEqual([]);
    expect(marketingToolText(buildMarketingReport({ posts: [], metrics: [], mail: null, ga4Configured: false, trafficConfigured: false, site: null, installs, now: NOW }), {}))
      .toContain("By channel (utm_source / --ref): none started 1, completed 0, first CLI 0, second day 0; reddit started 1, completed 1, first CLI 1, second day 1.");
    // Joined to the site: utm_source (any case) meets the same --ref; a source with no install yet still shows its views and interest.
    const tagged = summarizeSiteVisits([{ p: "/", id: "w1", src: "Reddit", ev: "install_copy" }, { p: "/", id: "w2", src: "reddit" }, { p: "/install/", id: "w3", src: "x" }, { p: "/", id: "w4" }]
      .map((visit) => JSON.stringify({ t: "2026-11-02T09:00:00Z", n: 1, ...visit })).join("\n"), "2026-11-01T00:00:00.000Z");
    expect(marketingFunnelByRef(installs, tagged)).toEqual([
      { ref: "reddit", views: 2, installIntent: 1, started: 1, completed: 1, firstCli: 1, activeSecondDay: 1 },
      { ref: "none", views: 1, installIntent: 0, started: 1, completed: 0, firstCli: 0, activeSecondDay: 0 },
      { ref: "x", views: 1, installIntent: 1, started: 0, completed: 0, firstCli: 0, activeSecondDay: 0 }]);
    expect(marketingFunnelByRef([], tagged).map((row) => row.ref)).toEqual(["reddit", "none", "x"]);
    expect(marketingToolText(buildMarketingReport({ posts: [], metrics: [], mail: null, ga4Configured: false, trafficConfigured: false, site: tagged, installs, now: NOW }), {}))
      .toContain("By channel (utm_source / --ref): reddit views 2, interest 1, started 1,");
  });
});

describe("marketing stats collector", () => {
  it("parses Hacker News, dev.to and GA4 answers", () => {
    expect(postStatsUrl({ channel: "HACKER_NEWS", publishedUrl: "https://news.ycombinator.com/item?id=50365885" })).toBe("https://hacker-news.firebaseio.com/v0/item/50365885.json");
    expect(postStatsUrl({ channel: "DEVTO", publishedUrl: "https://dev.to/space_app_fc7f/nous-one-mind-1cm2" })).toBe("https://dev.to/api/articles/space_app_fc7f/nous-one-mind-1cm2");
    expect(postStatsUrl({ channel: "REDDIT", publishedUrl: "https://www.reddit.com/r/selfhosted/comments/1xmwbwz/" })).toBeNull();
    expect(parsePostStats("HACKER_NEWS", { by: "space-mailbox-1", descendants: 0, id: 50365885, kids: [50365891], score: 2, type: "story" })).toEqual({ score: 2, comments: 0 });
    expect(parsePostStats("HACKER_NEWS", { id: 1, dead: true, score: 1 })).toBeNull();
    expect(parsePostStats("DEVTO", { type_of: "article", public_reactions_count: 4, comments_count: 1, page_views_count: null })).toEqual({ reactions: 4, comments: 1 });
    const ga = parseGa4Report({ metricHeaders: [{ name: "activeUsers" }, { name: "sessions" }, { name: "screenPageViews" }],
      rows: [{ dimensionValues: [{ value: "Reddit.com" }], metricValues: [{ value: "5" }, { value: "6" }, { value: "9" }] }, { dimensionValues: [{ value: "(not set)" }], metricValues: [{ value: "1" }, { value: "1" }, { value: "1" }] }],
      totals: [{ metricValues: [{ value: "40" }, { value: "52" }, { value: "130" }] }] }, "2026-11-05", "spaceapp.dev");
    expect(ga).toEqual([metric("2026-11-05", "GA4", "spaceapp.dev:users_30d", 40), metric("2026-11-05", "GA4", "spaceapp.dev:sessions_30d", 52),
      metric("2026-11-05", "GA4", "spaceapp.dev:views_30d", 130), metric("2026-11-05", "GA4", "spaceapp.dev:ref:reddit.com", 6)]);
    expect(ga4ConfigFromEnv({ SPACE_GA4_CREDENTIALS_FILE: "/k.json", SPACE_GA4_PROPERTIES: "spaceapp.dev=123, oll4.com=456,bad=x" }))
      .toEqual({ credentialsFile: "/k.json", properties: { "spaceapp.dev": "123", "oll4.com": "456" }, gscSites: ["sc-domain:spaceapp.dev", "sc-domain:oll4.com"] });
    expect(ga4ConfigFromEnv({ SPACE_GA4_CREDENTIALS_FILE: "/k.json", SPACE_GA4_PROPERTIES: "spaceapp.dev=123", SPACE_GSC_SITES: " https://oll4.com/ ," })?.gscSites).toEqual(["https://oll4.com/"]);
    expect(ga4ConfigFromEnv({ SPACE_GA4_PROPERTIES: "spaceapp.dev=123" })).toBeNull();
  });
  it("reads Search Console with the GA4 service account and names what a property is missing", async () => {
    expect(parseGscReport({ rows: [{ clicks: 3, impressions: 120, ctr: 0.025, position: 18.4 }] },
      { rows: [{ keys: ["self hosted\n claude code"], clicks: 1, impressions: 40 }, { keys: [""], impressions: 9 }] }, "2026-11-13", "https://spaceapp.dev/")).toEqual([
      metric("2026-11-13", "GSC", "spaceapp.dev:clicks_28d", 3), metric("2026-11-13", "GSC", "spaceapp.dev:impressions_28d", 120), metric("2026-11-13", "GSC", "spaceapp.dev:ctr_28d", 0.025),
      metric("2026-11-13", "GSC", "spaceapp.dev:position_28d", 18.4), metric("2026-11-13", "GSC", "spaceapp.dev:q:self hosted claude code", 40)]);
    // A property with no search data yet answers no rows: zero clicks and impressions, no CTR or position.
    expect(parseGscReport({}, {}, "2026-11-13", "sc-domain:oll4.com")).toEqual([metric("2026-11-13", "GSC", "oll4.com:clicks_28d", 0), metric("2026-11-13", "GSC", "oll4.com:impressions_28d", 0)]);
    const credentialsFile = join(await mkdtemp(join(tmpdir(), "gsc-")), "key.json");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    await writeFile(credentialsFile, JSON.stringify({ client_email: "sa@p.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
    const asked: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        const claims = JSON.parse(Buffer.from(new URLSearchParams(String(init?.body)).get("assertion")!.split(".")[1]!, "base64url").toString()) as { scope: string };
        expect(claims.scope).toBe("https://www.googleapis.com/auth/webmasters.readonly");
        return new Response(JSON.stringify({ access_token: "t" }));
      }
      expect(init?.headers).toMatchObject({ authorization: "Bearer t" });
      asked.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      if (url.includes("oll4.com")) return new Response(JSON.stringify({ error: { message: "User does not have sufficient permission for site 'sc-domain:oll4.com'." } }), { status: 403 });
      return new Response(JSON.stringify({ rows: [{ keys: ["spaceapp"], clicks: 2, impressions: 7, ctr: 0.28, position: 1.2 }] }));
    }) as typeof fetch;
    const got = await fetchGscMetrics({ credentialsFile, properties: {}, gscSites: ["sc-domain:spaceapp.dev", "sc-domain:oll4.com"] }, "2026-11-13", fetchImpl);
    expect(got.errors).toEqual(["GSC sc-domain:oll4.com: HTTP 403 User does not have sufficient permission for site 'sc-domain:oll4.com'."]);
    expect(got.metrics.map((entry) => entry.key)).toEqual(["spaceapp.dev:clicks_28d", "spaceapp.dev:impressions_28d", "spaceapp.dev:ctr_28d", "spaceapp.dev:position_28d", "spaceapp.dev:q:spaceapp"]);
    expect(asked[0]).toEqual({ url: "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aspaceapp.dev/searchAnalytics/query", body: { startDate: "2026-10-16", endDate: "2026-11-13" } });
    expect(asked[1]!.body).toEqual({ startDate: "2026-10-16", endDate: "2026-11-13", dimensions: ["query"], rowLimit: 25_000 });
    const report = buildMarketingReport({ posts: [], metrics: got.metrics, mail: null, ga4Configured: true, trafficConfigured: false, now: NOW });
    expect(report.sources.find((source) => source.id === "GSC")).toMatchObject({ connected: true, day: "2026-11-13", values: { "spaceapp.dev:clicks_28d": 2, "spaceapp.dev:impressions_28d": 7, "spaceapp.dev:ctr_28d": 0.28, "spaceapp.dev:position_28d": 1.2 } });
  });
  it("refreshes the posts a public API answers for and records the day's snapshot", async () => {
    const hn = post("HACKER_NEWS", "PUBLISHED", "2026-11-04T14:19:00.000Z", {}, { publishedUrl: "https://news.ycombinator.com/item?id=50365885" });
    const x = post("X", "PUBLISHED", "2026-11-04T14:19:00.000Z", { views: 3 });
    const recorded: Array<{ id: string; metrics: Record<string, number> }> = [];
    const metrics: MarketingMetric[] = [];
    const fetched: string[] = [];
    const collector = createMarketingStatsCollector({
      service: { listPosts: async () => [hn, x], recordPostStats: async (_owner, entry, values) => { recorded.push({ id: entry.id, metrics: values }); return null; },
        recordMetrics: async (_owner, list) => { metrics.push(...list); } },
      owners: async () => ["user:operator"], snapshot: async (_owner, day) => [metric(day, "MARKETING_SCORE", "overall", 12)],
      fetchImpl: (async (url: string) => { fetched.push(url); return new Response(JSON.stringify({ score: 5, descendants: 2 }), { status: 200 }); }) as unknown as typeof fetch,
      log: { warn: () => undefined }, now: () => new Date(NOW)
    });
    expect(await collector.tick()).toMatchObject({ posts: 1, metrics: 1, errors: [] });
    expect(fetched).toEqual(["https://hacker-news.firebaseio.com/v0/item/50365885.json"]);
    expect(recorded).toEqual([{ id: hn.id, metrics: { score: 5, comments: 2 } }]);
    expect(metrics).toEqual([metric("2026-11-05", "MARKETING_SCORE", "overall", 12)]);
  });
  it("adds a dev.to article's views from the author's key", async () => {
    const devto = post("DEVTO", "PUBLISHED", "2026-11-04T14:19:00.000Z", {}, { publishedUrl: "https://dev.to/space_app/nous-1cm2/" });
    const recorded: Array<Record<string, number>> = [];
    const keys: Array<string | null> = [];
    const collector = createMarketingStatsCollector({
      service: { listPosts: async () => [devto], recordPostStats: async (_owner, _entry, values) => { recorded.push(values); return null; }, recordMetrics: async () => undefined },
      owners: async () => ["user:operator"], devtoApiKey: "k",
      fetchImpl: (async (url: string, init?: RequestInit) => {
        keys.push(new Headers(init?.headers).get("api-key"));
        return new Response(JSON.stringify(url.includes("/me/") ? [{ url: "https://dev.to/space_app/nous-1cm2", page_views_count: 140 }]
          : { public_reactions_count: 4, comments_count: 1 }), { status: 200 });
      }) as unknown as typeof fetch,
      log: { warn: () => undefined }, now: () => new Date(NOW)
    });
    expect(await collector.tick()).toMatchObject({ posts: 1, errors: [] });
    expect(keys).toEqual(["k", null]);
    expect(recorded).toEqual([{ reactions: 4, comments: 1, views: 140 }]);
  });
});
