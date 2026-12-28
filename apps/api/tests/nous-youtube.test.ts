import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryNousRepository } from "@space/db";
import { hashGatewayApiKey } from "@space/gateway";
import { NOUS_CLOUD_YOUTUBE_PATH, registerNousCloudRoutes } from "../src/nous-cloud-routes.js";
import { formatNousClientHeader, nousClientContext } from "@space/contracts";
import { registerNousMcpRoute, signNousToken } from "../src/nous/mcp.js";
import { NOUS_CLOUD_OPERATOR_TOOLS } from "../src/nous/nous-cloud-operator.js";
import { registerNousRoutes } from "../src/nous/routes.js";
import { createNousService, localTime, renderOperatorMessages } from "../src/nous/service.js";
import { nousToolDefinitions, schemas } from "../src/nous/tool-definitions.js";
import type { NousToolOutcome } from "../src/nous/tool-deps.js";
import { durationMinutes, searchYouTube, youtubeToolHandlers } from "../src/nous/youtube-tools.js";

const owner = "user:operator";
const secret = "nous-youtube-test-secret-with-enough-length";
const page = (videos: Array<{ id: string; title: string; length?: string }>) => `<html><script>var ytInitialData = ${JSON.stringify({ contents: { list: videos.map((video) => ({
  videoRenderer: { videoId: video.id, title: { runs: [{ text: video.title }] }, ownerText: { runs: [{ text: "Sky Channel" }] }, ...(video.length ? { lengthText: { simpleText: video.length } } : {}) } })) } })};</script></html>`;
afterEach(() => { vi.unstubAllGlobals(); });

describe("Nous YouTube search and play (operator 1/12, nous_msg:4cf7e1db)", () => {
  it("reads durations from the Data API and the results page", () => {
    expect(durationMinutes("PT2H11M54S")).toBe(132);
    expect(durationMinutes("2:11:54")).toBe(132);
    expect(durationMinutes("9:30")).toBe(10);
    expect(durationMinutes(undefined)).toBeNull();
  });

  it("searches with the operator's YouTube grant, and falls back to the public results page when the API refuses", async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      seen.push(`${String(url)} ${new Headers(init?.headers).get("authorization") ?? "-"}`);
      if (String(url).includes("/youtube/v3/search")) return Response.json({ items: [{ id: { videoId: "AAAAAAAAAAA" }, snippet: { title: "Universe for sleep", channelTitle: "Sky" } }] });
      if (String(url).includes("/youtube/v3/videos")) return Response.json({ items: [{ id: "AAAAAAAAAAA", contentDetails: { duration: "PT3H" } }] });
      return new Response("", { status: 500 });
    }) as unknown as typeof fetch;
    const viaGrant = await searchYouTube("astronomy sleep", true, "tok", fetchImpl);
    expect(viaGrant).toEqual({ via: "your YouTube account", hits: [{ url: "https://www.youtube.com/watch?v=AAAAAAAAAAA", title: "Universe for sleep", channel: "Sky", minutes: 180 }] });
    expect(seen[0]).toMatch(/videoDuration=long.* Bearer tok$/);

    const refused = vi.fn(async (url: string | URL | Request) => String(url).startsWith("https://www.googleapis.com/") ? new Response("{}", { status: 403 })
      : new Response(page([{ id: "BBBBBBBBBBB", title: "Cosmos 2h", length: "2:00:00" }, { id: "CCCCCCCCCCC", title: "Live space", length: undefined }]))) as unknown as typeof fetch;
    const fallback = await searchYouTube("astronomy sleep", true, "tok", refused);
    expect(fallback.via).toBe("YouTube search");
    expect(fallback.hits).toEqual([{ url: "https://www.youtube.com/watch?v=BBBBBBBBBBB", title: "Cosmos 2h", channel: "Sky Channel", minutes: 120 },
      { url: "https://www.youtube.com/watch?v=CCCCCCCCCCC", title: "Live space", channel: "Sky Channel", minutes: null }]);
    expect(String(vi.mocked(refused).mock.calls.at(-1)![0])).toContain("sp=EgIYAg%3D%3D");
  });

  it("reads the results pages YouTube serves as lockupViewModel, videos only", async () => {
    const lockup = (contentId: string, badge: string, owner: object, contentType = "LOCKUP_CONTENT_TYPE_VIDEO") => ({ lockupViewModel: { contentId, contentType,
      contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: badge } }] } }] } },
      metadata: { lockupMetadataViewModel: { title: { content: `Title ${contentId}` }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [owner, { text: { content: "2M views" } }] }] } } } } } });
    const named = { text: { content: "Sky Channel" } };
    const data = { contents: [lockup("GGGGGGGGGGG", "1:28:30", { avatarStack: { avatarStackViewModel: named } }), lockup("PLplaylist", "12 videos", named, "LOCKUP_CONTENT_TYPE_PLAYLIST"), lockup("HHHHHHHHHHH", "LIVE", named)] };
    const fetchImpl = vi.fn(async () => new Response(`<script>var ytInitialData = ${JSON.stringify(data)};</script>`)) as unknown as typeof fetch;
    expect((await searchYouTube("stars", false, null, fetchImpl)).hits).toEqual([
      { url: "https://www.youtube.com/watch?v=GGGGGGGGGGG", title: "Title GGGGGGGGGGG", channel: "Sky Channel", minutes: 89 },
      { url: "https://www.youtube.com/watch?v=HHHHHHHHHHH", title: "Title HHHHHHHHHHH", channel: "Sky Channel", minutes: null }]);
  });

  it("a Nous Cloud box searches through its SpaceApp (E2B egress gets google.com/sorry), and reads the page itself when that fails", async () => {
    const boxKey = "sk-sgw-boxkeyboxkeyboxkeyboxkeyboxkey01";
    const stablePage = vi.fn(async () => new Response(page([{ id: "EEEEEEEEEEE", title: "Night sky", length: "1:30:00" }]))) as unknown as typeof fetch;
    const stable = Fastify();
    registerNousCloudRoutes(stable, { routeOptions: {}, fetchImpl: stablePage, gateway: { url: "http://127.0.0.1:4920/",
      keyByHash: async (hash) => hash === hashGatewayApiKey(boxKey) ? { name: "Nous Cloud f91d383f650fc052", isActive: true, expiresAt: null, allowedProviders: ["claude"] } : null } });
    expect((await stable.inject({ method: "POST", url: NOUS_CLOUD_YOUTUBE_PATH, headers: { authorization: "Bearer sk-sgw-other" }, payload: { query: "x" } })).statusCode).toBe(401);
    expect((await stable.inject({ method: "POST", url: NOUS_CLOUD_YOUTUBE_PATH, headers: { authorization: `Bearer ${boxKey}` }, payload: { query: "" } })).statusCode).toBe(400);
    // The box's fetch: the Gateway call goes to the stable app above; a direct youtube.com read is walled off like on E2B.
    const boxFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).startsWith("https://www.youtube.com/")) return new Response("", { status: 429 });
      const answer = await stable.inject({ method: "POST", url: new URL(String(url)).pathname, headers: Object.fromEntries(new Headers(init?.headers)), payload: String(init?.body) });
      return new Response(answer.body, { status: answer.statusCode });
    }) as unknown as typeof fetch;
    const handlers = youtubeToolHandlers({ youtubeToken: async () => null, youtubeGateway: async () => ({ baseUrl: "https://oll4.com/api/nous-cloud/gateway/v1/", apiKey: boxKey }) }, boxFetch);
    const found = await handlers.space_youtube_search({ query: "astronomy sleep", long: true }, { owner } as never);
    expect(found.result).toContain("Night sky | Sky Channel | 90 min | https://www.youtube.com/watch?v=EEEEEEEEEEE");
    expect(String(vi.mocked(stablePage).mock.calls[0]![0])).toContain("sp=EgIYAg%3D%3D");
    const down = vi.fn(async (url: string | URL | Request) => String(url).startsWith("https://www.youtube.com/") ? new Response(page([{ id: "FFFFFFFFFFF", title: "Stars" }]))
      : new Response("", { status: 404 })) as unknown as typeof fetch;
    expect((await searchYouTube("stars", false, null, down, { baseUrl: "https://oll4.com/api/nous-cloud/gateway/v1", apiKey: boxKey })).hits[0]!.title).toBe("Stars");
  });

  it("search -> play over MCP puts the video on the turn's ANSWER as meta.play for the Nous app", async () => {
    expect(NOUS_CLOUD_OPERATOR_TOOLS.has("space_youtube_search") && NOUS_CLOUD_OPERATOR_TOOLS.has("space_media_play")).toBe(true);
    expect(schemas.space_media_play.safeParse({ url: "https://evil.example/watch?v=x", title: "x" }).success).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(page([{ id: "DDDDDDDDDDD", title: "Astronomy to fall asleep to", length: "3:02:10" }]))));
    const handlers = youtubeToolHandlers({ youtubeToken: async () => null });
    const app = Fastify();
    const call = async (turnId: string, name: string, args: Record<string, unknown>) => (await app.inject({ method: "POST", url: "/api/cli/nous/mcp",
      headers: { authorization: `Bearer ${signNousToken(secret, { owner, turnId, expiresAt: Date.now() + 60_000, lean: true })}` },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } })).json().result;
    const service = createNousService({
      repository: new InMemoryNousRepository(),
      cloudBox: true,
      settings: async () => ({
        enabled: true, provider: "claude", models: { operator: { model: "auto", effort: "low" }, decision: { model: "auto", effort: "low" }, inbox: { model: "auto", effort: "low" }, standing: { model: "auto", effort: "low" }, review: { model: "auto", effort: "low" }, goal: { model: "auto", effort: "low" }, heartbeat: { model: "auto", effort: "low" } },
        lowSpend: { mode: "AUTO", models: { operator: { model: "auto", effort: "low" }, decision: { model: "auto", effort: "low" }, inbox: { model: "auto", effort: "low" }, standing: { model: "auto", effort: "low" }, review: { model: "auto", effort: "low" }, goal: { model: "auto", effort: "low" }, heartbeat: { model: "auto", effort: "low" } }, criticalModels: { operator: { model: "auto", effort: "low" }, decision: { model: "auto", effort: "low" }, inbox: { model: "auto", effort: "low" }, standing: { model: "auto", effort: "low" }, review: { model: "auto", effort: "low" }, goal: { model: "auto", effort: "low" }, heartbeat: { model: "auto", effort: "low" } } },
        fallbackModel: "none", cloudMode: "simple"
      } as never),
      saveSettings: async (_o, s) => s,
      world: async () => ({ text: "World", overview: { plans: [], needsHands: [], rooms: [], panes: [], counts: { rooms: 0, panes: 0, running: 0, waiting: 0, plans: 0, needsYou: 0 } } as never }),
      notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => undefined) },
      executeAction: async () => "ok",
      tools: {
        execute: async (name, args, ctx): Promise<NousToolOutcome> => name === "space_youtube_search" ? handlers.space_youtube_search(schemas.space_youtube_search.parse(args), ctx)
          : name === "space_media_play" ? handlers.space_media_play(schemas.space_media_play.parse(args)) : { ok: false, display: "unknown", result: "unknown" }
      },
      runner: async ({ turnId }) => {
        const found = await call(turnId, "space_youtube_search", { query: "astronomy sleep", long: true });
        expect(found.content[0].text).toContain("Astronomy to fall asleep to | Sky Channel | 182 min | https://www.youtube.com/watch?v=DDDDDDDDDDD");
        expect((await call(turnId, "space_media_play", { url: "https://www.youtube.com/watch?v=DDDDDDDDDDD", title: "Astronomy to fall asleep to" })).isError).toBe(false);
        return { text: "Βάζω: Astronomy to fall asleep to", isError: false, costUsd: 0, tokens: null, model: "claude-sonnet-5", effort: "low" };
      }
    });
    registerNousMcpRoute(app, { secret, service, tools: nousToolDefinitions({ copilots: false, publicInstall: true }), routeOptions: {} });
    registerNousRoutes(app, service, { routeOptions: {}, owner: async () => owner, assertPerson: () => {}, parseBody: (schema, body) => schema.parse(body),
      parseQuery: (schema, query) => schema.parse(query), progress: async () => ({}) as never });
    expect((await app.inject({ method: "POST", url: "/api/nous/messages", payload: { content: "Βρες μου ένα βίντεο αστρονομίας να κοιμηθώ και βάλε το να παίζει" } })).statusCode).toBe(202);
    await vi.waitFor(async () => {
      const answer = ((await app.inject({ method: "GET", url: "/api/nous/messages" })).json() as { messages: Array<{ kind: string; content: string; meta: Record<string, unknown> }> })
        .messages.find((message) => message.kind === "ANSWER");
      expect(answer?.content).toBe("Βάζω: Astronomy to fall asleep to");
      expect(answer?.meta.play).toEqual({ url: "https://www.youtube.com/watch?v=DDDDDDDDDDD", title: "Astronomy to fall asleep to" });
    });
  });
});

describe("Greeting by the operator's local time (operator 1/12: «Καλησπέρα» at 00:00 Jakarta)", () => {
  it("names the local time and part of day in the phone's own zone", () => {
    expect(localTime("2026-11-30T17:04:00.000Z", "Asia$1Jakarta")).toBe("1 Dec, 00:04 GMT+7, night");
    expect(localTime("2026-11-30T02:00:00.000Z", "Asia$1Jakarta")).toBe("30 Nov, 09:00 GMT+7, morning");
    expect(localTime("2026-11-30T17:04:00.000Z", "Not/AZone")).toBe("30 Nov, 17:04 UTC, evening");
  });

  it("the phone's tz in X-Space-Client wins over the owner's settings zone", () => {
    const client = nousClientContext({ appClaim: "nous", userAgent: "okhttp", header: "app=NOUS_ANDROID; v=0.6.7; tz=Asia$1Jakarta" });
    expect(client.timeZone).toBe("Asia$1Jakarta");
    expect(formatNousClientHeader(client)).toContain("tz=Asia$1Jakarta");
    expect(nousClientContext({ header: "tz=Not/AZone" }).timeZone).toBeUndefined();
    const message = { id: "nous_msg:1", kind: "OPERATOR", content: "Βρες μου ένα βίντεο", createdAt: "2026-11-30T17:00:00.000Z", meta: { client } };
    expect(renderOperatorMessages([message as never], "UTC")).toContain("1 Dec, 00:00 GMT+7, night (from the Nous app");
    expect(renderOperatorMessages([{ ...message, meta: {} } as never], "UTC")).toContain("30 Nov, 17:00 UTC, evening:");
  });
});
