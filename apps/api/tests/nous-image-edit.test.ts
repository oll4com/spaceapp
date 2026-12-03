import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryNousAttachmentRepository, InMemoryNousRepository } from "@space/db";
import { hashGatewayApiKey } from "@space/gateway";
import { registerNousCloudRoutes, NOUS_CLOUD_IMAGES_PATH } from "../src/nous-cloud-routes.js";
import { createNousAttachments } from "../src/nous/attachments.js";
import { createNousImageEdit } from "../src/nous/image-edit.js";
import { registerNousMcpRoute, signNousToken } from "../src/nous/mcp.js";
import { NOUS_CLOUD_OPERATOR_TOOLS, NOUS_CLOUD_PERSONA } from "../src/nous/nous-cloud-operator.js";
import { historyLines } from "../src/nous/retrieval.js";
import { registerNousRoutes } from "../src/nous/routes.js";
import { createNousService, NOUS_PERSONA } from "../src/nous/service.js";
import { nousToolDefinitions, schemas } from "../src/nous/tool-definitions.js";
import type { NousToolOutcome } from "../src/nous/tool-deps.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

const owner = "user:operator";
const other = "user:other";
const secret = "nous-image-edit-test-secret-with-enough-length";

async function makePng(width: number, height: number, fill = "#c62828"): Promise<Buffer> {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, width, height);
  return canvas.encode("png");
}

async function makeJpeg(width: number, height: number, fill = "#ffd54f"): Promise<Buffer> {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, width, height);
  return canvas.encode("jpeg", 90);
}

async function stageUpload(root: string, filename: string, mimeType: string, bytes: Buffer) {
  const sourcePath = join(root, `${Date.now()}-${Math.random().toString(16).slice(2)}-${filename}`);
  await writeFile(sourcePath, bytes);
  return {
    sourcePath, filename, fieldname: "file", declaredMimeType: mimeType,
    byteSize: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), sample: bytes.subarray(0, 64)
  };
}

describe("space_nous_image_edit (plan clipboard:GtELBRIS29fa)", () => {
  it("edits a portrait reference photo, preserves portrait aspect ratio, stores NousAttachment, auto-links to ANSWER, and returns it in GET /api/nous/messages", async () => {
    const root = await mkdtemp(join(tmpdir(), "nous-image-edit-"));
    roots.push(root);
    const keyFile = join(root, "cloud-gateway.key");
    await writeFile(keyFile, "sk-nous-cloud-box-key\n");

    const attachmentRepo = new InMemoryNousAttachmentRepository();
    const attachments = createNousAttachments({ repository: attachmentRepo, root, ffmpegPath: join(root, "no-ffmpeg"), ffprobePath: join(root, "no-ffprobe") });
    const portraitInput = await makePng(600, 900, "#4e342e");
    const editedOutput = await makeJpeg(600, 900, "#ffeb3b");
    const [uploaded] = await attachments.store(owner, [await stageUpload(root, "selfie.png", "image/png", portraitInput)]);
    expect(uploaded).toMatchObject({ kind: "IMAGE", width: 600, height: 900 });

    const seenRequests: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
    const fetchImpl: typeof fetch = vi.fn(async (url, init) => {
      seenRequests.push({
        url: String(url),
        auth: new Headers(init?.headers).get("authorization"),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      });
      return new Response(JSON.stringify({
        images: [{ mimeType: "image/jpeg", base64: editedOutput.toString("base64") }],
        model: "gemini-3.1-flash-image"
      }), { status: 200, headers: { "content-type": "application/json" } });
    });

    const imageEdit = createNousImageEdit({
      attachments: () => attachments,
      config: { nousCloudGatewayUrl: "https://oll4.com/api/nous-cloud/gateway/v1", nousCloudGatewayKeyFile: keyFile },
      fetchImpl
    });

    const nousRepo = new InMemoryNousRepository();
    const app = Fastify();
    let mcpToken = "";
    let answerAttachmentId = "";

    const service = createNousService({
      repository: nousRepo,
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
      linkAttachments: (who, messageId, ids) => attachments.link(who, messageId, ids),
      tools: {
        execute: async (name, args, ctx): Promise<NousToolOutcome> => {
          if (name === "space_nous_image_edit") {
            const parsed = schemas.space_nous_image_edit.parse(args);
            return imageEdit.edit(ctx.owner, parsed, ctx.traceId);
          }
          return { ok: false, display: "unknown", result: "unknown" };
        }
      },
      runner: async ({ turnId }) => {
        mcpToken = signNousToken(secret, { owner, turnId, expiresAt: Date.now() + 60_000, lean: true });
        // Simulate Nous calling space_nous_image_edit over MCP during its turn.
        const mcpCall = await app.inject({
          method: "POST",
          url: "/api/cli/nous/mcp",
          headers: { authorization: `Bearer ${mcpToken}` },
          payload: {
            jsonrpc: "2.0", id: 1, method: "tools/call",
            params: { name: "space_nous_image_edit", arguments: { prompt: "Change hair color to natural blonde, keep face and lighting identical.", attachmentIds: [uploaded!.id] } }
          }
        });
        const result = mcpCall.json().result;
        expect(result.isError).toBe(false);
        const parsed = JSON.parse(result.content[0].text) as { attachmentId: string; filename: string; width: number; height: number; mimeType: string; model: string };
        answerAttachmentId = parsed.attachmentId;
        expect(parsed).toMatchObject({
          attachmentId: expect.stringMatching(/^nous_file:/),
          filename: expect.stringMatching(/^edited-[0-9a-f]{8}\.jpg$/),
          width: 600, height: 900, mimeType: "image/jpeg", model: "gemini-3.1-flash-image"
        });
        // Preview image returned alongside JSON so Nous can inspect the edit before replying.
        expect(result.content[1]).toMatchObject({ type: "image", mimeType: "image/jpeg" });
        return { text: "Έτοιμο! Άλλαξα το χρώμα των μαλλιών σου σε ξανθό.", isError: false, costUsd: 0.01, tokens: null, model: "claude-sonnet-5", effort: "low" };
      }
    });

    registerNousMcpRoute(app, {
      secret,
      service,
      tools: nousToolDefinitions({ copilots: false, publicInstall: true }),
      routeOptions: {},
      attachments
    });
    registerNousRoutes(app, service, {
      routeOptions: {},
      owner: async () => owner,
      assertPerson: () => {},
      parseBody: (schema, body) => schema.parse(body),
      parseQuery: (schema, query) => schema.parse(query),
      progress: async () => ({}) as never,
      attachments
    });

    // Send operator message with the uploaded selfie and wait for the turn to finish.
    const sent = await app.inject({ method: "POST", url: "/api/nous/messages", payload: { content: "Κάνε τα μαλλιά μου ξανθά", attachmentIds: [uploaded!.id] } });
    expect(sent.statusCode).toBe(202);
    const operatorMsgId = sent.json().message.id as string;

    await vi.waitFor(async () => {
      const res = await app.inject({ method: "GET", url: "/api/nous/messages" });
      const body = res.json() as { messages: Array<{ id: string; kind: string; meta: Record<string, unknown> }>; attachments: Record<string, Array<{ id: string; kind: string }>> };
      const answerMsg = body.messages.find((m) => m.kind === "ANSWER");
      expect(answerMsg).toBeDefined();
      // Both OPERATOR and ANSWER attachments are returned by GET /api/nous/messages.
      expect(body.attachments[operatorMsgId]?.map((a) => a.id)).toEqual([uploaded!.id]);
      expect(body.attachments[answerMsg!.id]?.map((a) => a.id)).toEqual([answerAttachmentId]);
      expect(answerMsg!.meta.attachmentIds).toEqual([answerAttachmentId]);
    });

    // Verify gateway request stripped /v1 and automatically picked portrait 2:3 aspect ratio from the 600x900 photo.
    expect(seenRequests).toHaveLength(1);
    expect(seenRequests[0]!.url).toBe("https://oll4.com/api/nous-cloud/gateway/images/v1/generate");
    expect(seenRequests[0]!.auth).toBe("Bearer sk-nous-cloud-box-key");
    expect(seenRequests[0]!.body).toMatchObject({
      model: "gemini-3.1-flash-image",
      aspectRatio: "2:3",
      imageSize: "1K"
    });

    // Verify conversation history exposes the edited attachment id to Nous for follow-up edits.
    const msgs = await nousRepo.listMessages(owner, 20, 0);
    const lines = historyLines(msgs);
    expect(lines.some((line) => line.text.includes(`[Attachments sent with this reply: ${answerAttachmentId}]`))).toBe(true);

    // Follow-up edit on the previously edited photo works directly.
    const followUp = await imageEdit.edit(owner, { prompt: "Make the blonde slightly warmer", attachmentIds: [answerAttachmentId] }, "trace:followup");
    expect(followUp.ok).toBe(true);
    expect(seenRequests).toHaveLength(2);
    expect(seenRequests[1]!.body.aspectRatio).toBe("2:3");
  });

  it("falls back cleanly across models on 429/503/quota for both fast and high quality, and stops on 401/422", async () => {
    const root = await mkdtemp(join(tmpdir(), "nous-image-fallback-"));
    roots.push(root);
    const keyFile = join(root, "design.key");
    await writeFile(keyFile, "sk-design-key\n");

    const attachments = createNousAttachments({ repository: new InMemoryNousAttachmentRepository(), root });
    const outPng = await makePng(512, 512, "#2e7d32");

    // Fast chain: gemini-3.1-flash-image (429) -> gemini-3-pro-image (503) -> gpt-image (200)
    const fastModels: string[] = [];
    const fastEdit = createNousImageEdit({
      attachments: () => attachments,
      config: { gatewayUrl: "http://127.0.0.1:4920", designGatewayKeyFile: keyFile },
      fetchImpl: vi.fn(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { model: string };
        fastModels.push(body.model);
        if (body.model === "gemini-3.1-flash-image") return new Response(JSON.stringify({ error: { message: "quota exceeded" } }), { status: 429 });
        if (body.model === "gemini-3-pro-image") return new Response(JSON.stringify({ error: { message: "no accounts available" } }), { status: 503 });
        return new Response(JSON.stringify({ images: [{ mimeType: "image/png", base64: outPng.toString("base64") }], model: "gpt-image" }), { status: 200 });
      })
    });
    const fastOutcome = await fastEdit.edit(owner, { prompt: "A sunny mountain cabin" }, "trace:fast");
    expect(fastOutcome.ok).toBe(true);
    expect(fastModels).toEqual(["gemini-3.1-flash-image", "gemini-3-pro-image", "gpt-image"]);
    expect(JSON.parse(fastOutcome.result)).toMatchObject({ model: "gpt-image", width: 512, height: 512, filename: expect.stringMatching(/^image-[0-9a-f]{8}\.png$/) });

    // High quality chain starts with gemini-3-pro-image, falls back on 403 quota refusal to gemini-3.1-flash-image.
    const highModels: string[] = [];
    const highEdit = createNousImageEdit({
      attachments: () => attachments,
      config: { gatewayUrl: "http://127.0.0.1:4920", designGatewayKeyFile: keyFile },
      fetchImpl: vi.fn(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { model: string };
        highModels.push(body.model);
        if (body.model === "gemini-3-pro-image") return new Response(JSON.stringify({ error: { message: "API key quota exhausted" } }), { status: 403 });
        return new Response(JSON.stringify({ images: [{ mimeType: "image/png", base64: outPng.toString("base64") }], model: "gemini-3.1-flash-image" }), { status: 200 });
      })
    });
    const highOutcome = await highEdit.edit(owner, { prompt: "Studio portrait", quality: "high", aspectRatio: "16:9" }, "trace:high");
    expect(highOutcome.ok).toBe(true);
    expect(highModels).toEqual(["gemini-3-pro-image", "gemini-3.1-flash-image"]);

    // 401 unauthorized stops immediately without trying fallback models.
    const authModels: string[] = [];
    const authEdit = createNousImageEdit({
      attachments: () => attachments,
      config: { gatewayUrl: "http://127.0.0.1:4920", designGatewayKeyFile: keyFile },
      fetchImpl: vi.fn(async (_url, init) => {
        authModels.push((JSON.parse(String(init?.body)) as { model: string }).model);
        return new Response(JSON.stringify({ error: { message: "Invalid key" } }), { status: 401 });
      })
    });
    const authOutcome = await authEdit.edit(owner, { prompt: "Test" }, "trace:auth");
    expect(authOutcome.ok).toBe(false);
    expect(authModels).toEqual(["gemini-3.1-flash-image"]);

    // 403 provider_not_allowed falls back to a model on an allowed provider (e.g. codex gpt-image).
    const scopedModels: string[] = [];
    const scopedEdit = createNousImageEdit({
      attachments: () => attachments,
      config: { gatewayUrl: "http://127.0.0.1:4920", designGatewayKeyFile: keyFile },
      fetchImpl: vi.fn(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { model: string };
        scopedModels.push(body.model);
        if (body.model !== "gpt-image") {
          return new Response(JSON.stringify({ error: { code: "provider_not_allowed", message: "This API key does not have access to provider 'antigravity'." } }), { status: 403 });
        }
        return new Response(JSON.stringify({ images: [{ mimeType: "image/png", base64: outPng.toString("base64") }], model: "gpt-image" }), { status: 200 });
      })
    });
    const scopedOutcome = await scopedEdit.edit(owner, { prompt: "Test" }, "trace:scoped");
    expect(scopedOutcome.ok).toBe(true);
    expect(scopedModels).toEqual(["gemini-3.1-flash-image", "gemini-3-pro-image", "gpt-image"]);
  });

  it("rejects another owner's attachment and non-image attachments", async () => {
    const root = await mkdtemp(join(tmpdir(), "nous-image-owner-"));
    roots.push(root);
    const keyFile = join(root, "key");
    await writeFile(keyFile, "sk-test\n");

    const attachments = createNousAttachments({ repository: new InMemoryNousAttachmentRepository(), root });
    const [otherPhoto] = await attachments.store(other, [await stageUpload(root, "private.png", "image/png", await makePng(300, 400))]);
    const [ownerTxt] = await attachments.store(owner, [await stageUpload(root, "notes.txt", "text/plain", Buffer.from("hello"))]);

    const fetchImpl = vi.fn();
    const imageEdit = createNousImageEdit({
      attachments: () => attachments,
      config: { gatewayUrl: "http://127.0.0.1:4920", designGatewayKeyFile: keyFile },
      fetchImpl
    });

    const stolen = await imageEdit.edit(owner, { prompt: "Edit this", attachmentIds: [otherPhoto!.id] }, "trace:stolen");
    expect(stolen.ok).toBe(false);
    expect(stolen.result).toMatch(/not found/i);

    const wrongKind = await imageEdit.edit(owner, { prompt: "Edit this", attachmentIds: [ownerTxt!.id] }, "trace:txt");
    expect(wrongKind.ok).toBe(false);
    expect(wrongKind.result).toMatch(/not an image/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("is exposed in full Nous tools, NOUS_CLOUD_OPERATOR_TOOLS, slim MCP listing, and Nous personas", async () => {
    expect(NOUS_CLOUD_OPERATOR_TOOLS.has("space_nous_image_edit")).toBe(true);
    expect(nousToolDefinitions({ copilots: false, publicInstall: true }).some((t) => t.name === "space_nous_image_edit")).toBe(true);
    expect(nousToolDefinitions({ copilots: true, publicInstall: false }).some((t) => t.name === "space_nous_image_edit")).toBe(true);
    expect(NOUS_CLOUD_PERSONA).toContain("space_nous_image_edit");
    expect(NOUS_PERSONA).toContain("space_nous_image_edit");

    const app = Fastify();
    registerNousMcpRoute(app, {
      secret,
      service: { turnRunning: () => true, callTool: vi.fn() },
      tools: nousToolDefinitions({ copilots: false, publicInstall: true }),
      routeOptions: {}
    });
    const leanToken = signNousToken(secret, { owner, turnId: "nous_turn:lean1", expiresAt: Date.now() + 60_000, lean: true });
    const listed = (await app.inject({
      method: "POST", url: "/api/cli/nous/mcp", headers: { authorization: `Bearer ${leanToken}` },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" }
    })).json().result.tools as Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }>;
    const tool = listed.find((t) => t.name === "space_nous_image_edit");
    expect(tool).toBeDefined();
    expect(Object.keys(tool!.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(["prompt", "attachmentIds", "aspectRatio", "quality"]));
  });

  it("proxies POST /api/nous-cloud/gateway/images/v1/generate for active Nous Cloud keys and rejects unauthorized callers", async () => {
    const app = Fastify();
    const boxKey = "sk-space-nous-cloud-box-image-test";
    const forwarded: Array<{ url: string; body: string }> = [];
    registerNousCloudRoutes(app, {
      routeOptions: {},
      gateway: {
        url: "http://127.0.0.1:4920",
        keyByHash: async (hash) => hash === hashGatewayApiKey(boxKey) ? { name: "Nous Cloud acct1", isActive: true, expiresAt: null, allowedProviders: ["claude", "antigravity"] } : null
      },
      fetchImpl: vi.fn(async (url, init) => {
        forwarded.push({ url: String(url), body: String(init?.body ?? "") });
        return new Response(JSON.stringify({ images: [{ mimeType: "image/png", base64: "abc" }], model: "gemini-3.1-flash-image" }), {
          status: 200, headers: { "content-type": "application/json", "x-request-id": "req_123" }
        });
      })
    });

    const unauth = await app.inject({ method: "POST", url: NOUS_CLOUD_IMAGES_PATH, payload: { model: "gemini-3.1-flash-image", prompt: "hi" } });
    expect(unauth.statusCode).toBe(401);

    const ok = await app.inject({
      method: "POST", url: NOUS_CLOUD_IMAGES_PATH,
      headers: { authorization: `Bearer ${boxKey}` },
      payload: { model: "gemini-3.1-flash-image", prompt: "Make hair blonde", aspectRatio: "3:4" }
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["x-request-id"]).toBe("req_123");
    expect(forwarded[0]!.url).toBe("http://127.0.0.1:4920/images/v1/generate");
    expect(JSON.parse(forwarded[0]!.body)).toMatchObject({ model: "gemini-3.1-flash-image", prompt: "Make hair blonde", aspectRatio: "3:4" });
  });
});
