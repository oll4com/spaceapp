// The Design pane's operator routes (plan clipboard:URdc3U314lUH, P4): settings and view, the Studio's render and generate, the
// library, requests and brand kits; a 409 on other pane modes and the owner's own media only.
import { createHash } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore, SpaceEventBus } from "@space/runtime";
import { DESIGN_TEMPLATE_IDS, type DesignAsset, type DesignRequest, type Event, type Pane } from "@space/contracts";
import Fastify from "fastify";
import { DESIGN_PANE_PAGE, registerDesignRoutes } from "../src/design/routes.js";
import { createApp } from "../src/app.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { getApiConfig } from "../src/config.js";
import type { DesignRenderInput } from "../src/design/service.js";
import { pngOf } from "./fixtures/design-png.js";

vi.setConfig({ testTimeout: 30_000 });
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function fixture(designGenerate?: Parameters<typeof createApp>[0]["designGenerate"]) {
  const root = await mkdtemp(join(tmpdir(), "space-design-routes-"));
  roots.push(root);
  // No Design gateway key: generation answers DESIGN_ENGINE_UNAVAILABLE while templates work.
  const config = getApiConfig({ SPACE_ARTIFACT_ROOT: root, SPACE_DESIGN_GATEWAY_KEY_FILE: join(root, "missing.key"), SPACE_LOG_LEVEL: "silent" });
  const store = new InMemorySpaceStore();
  const eventBus = new SpaceEventBus();
  const roomEvents: Event[] = [];
  eventBus.subscribe((event) => { if (event.type === "DESIGN_UPDATED" || event.type === "ARTIFACT_CREATED") roomEvents.push(event); });
  const renders: DesignRenderInput[] = [];
  const app = await createApp({ store, config, eventBus, jobApplyMailTriage: false, marketingCopilotScheduler: false,
    designRender: async (_owner, input) => {
      renders.push(input);
      if (input.format === "pdf") {
        const page = await PDFDocument.create();
        page.addPage([input.width * 0.75, input.height * 0.75]);
        return { bytes: Buffer.from(await page.save()), mimeType: "application/pdf", width: input.width, height: input.height };
      }
      return { bytes: pngOf(input.width, input.height), mimeType: "image/png", width: input.width, height: input.height };
    },
    designKickoff: async () => undefined, designGenerate,
    auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Design", initialPaneCount: 0 } })).json();
  const pane = store.createPane({ roomId: room.id, title: "Design", mode: "DESIGN", terminalRuntimeId: "cli:claude" });
  return { app, store, room, pane, headers, renders, roomEvents, url: `/api/panes/${encodeURIComponent(pane.id)}/design` };
}

describe("Design pane routes", () => {
  it("keeps the pane's settings and view, and answers 409 on other panes", async () => {
    const { app, store, room, headers, url } = await fixture();
    try {
      const settings = await app.inject({ method: "GET", url: `${url}/settings`, headers });
      expect(settings.json().metadata.settings).toMatchObject({ defaultFormatId: "square", requestAutonomy: "AUTO", brandKitId: "dbrand:spaceapp" });
      const updated = await app.inject({ method: "PUT", url: `${url}/settings`, headers, payload: { version: 1, settings: { requestAutonomy: "APPROVAL", defaultFormatId: "linkedin-banner" } } });
      expect(updated.statusCode).toBe(200);
      expect(updated.json().metadata.settings).toMatchObject({ requestAutonomy: "APPROVAL", defaultFormatId: "linkedin-banner", paused: false });
      expect((await app.inject({ method: "PUT", url: `${url}/settings`, headers, payload: { version: 1, settings: { brandKitId: "dbrand:missing1" } } })).statusCode).toBe(404);
      expect((await app.inject({ method: "PUT", url: `${url}/settings`, headers, payload: { version: 1, settings: { canvas: true } } })).statusCode).toBe(422);
      const view = await app.inject({ method: "PUT", url: `${url}/view`, headers, payload: { tab: "LIBRARY", formatId: "x" } });
      expect(view.json().view).toMatchObject({ tab: "LIBRARY", formatId: "x", requestId: null });
      // Settings saved later keep the view.
      await app.inject({ method: "PUT", url: `${url}/settings`, headers, payload: { version: 1, settings: { paused: true } } });
      const browser = store.createPane({ roomId: room.id, title: "Browser", mode: "BROWSER" });
      expect((await app.inject({ method: "GET", url: `/api/panes/${encodeURIComponent(browser.id)}/design/settings`, headers })).statusCode).toBe(409);
      expect((await app.inject({ method: "GET", url: `${url}/settings` })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: "/api/design/formats", headers })).json().formats).toContainEqual(expect.objectContaining({ id: "yt-banner", networkLabel: "YouTube" }));
    } finally { await app.close(); }
  });

  it("previews a template as its own sandboxed page: escaped text, the fit script by hash, no asset (Design plan stage 3)", async () => {
    const { app, store, room, headers, renders, url } = await fixture();
    try {
      expect((await app.inject({ method: "GET", url: `${url}/preview`, headers })).statusCode).toBe(404);
      const saved = await app.inject({ method: "PUT", url: `${url}/preview`, headers, payload: { templateId: "gradient-headline", formatId: "story", params: { headline: "<script>alert(1)</script> Γειά", colors: { primary: "#ff3366" } } } });
      expect(saved.statusCode).toBe(200);
      const page = await app.inject({ method: "GET", url: `${url}/preview`, headers });
      expect(page.statusCode).toBe(200);
      expect(page.headers["content-type"]).toMatch(/^text\/html/);
      const csp = String(page.headers["content-security-policy"]);
      expect(csp).toMatch(/^sandbox allow-scripts; default-src 'none'; img-src data:; font-src data:;/);
      expect(csp).not.toMatch(/allow-same-origin|unsafe-eval/);
      expect(page.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Γειά");
      expect(page.body).toContain("--primary:#ff3366");
      expect(page.body).toContain("--safe-top:");
      // Our one script, allowed by its hash; nothing else runs.
      const scripts = [...page.body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!);
      expect(scripts).toHaveLength(1);
      expect(csp).toContain(`script-src 'sha256-${createHash("sha256").update(scripts[0]!).digest("base64")}'`);
      expect(renders).toHaveLength(0);
      expect((await app.inject({ method: "GET", url: `${url}/assets`, headers })).json().assets).toEqual([]);
      // The render's field checks, and never an image asset.
      expect((await app.inject({ method: "PUT", url: `${url}/preview`, headers, payload: { templateId: "quote-card", formatId: "square", backgroundAssetId: "dasset:photo001" } })).statusCode).toBe(422);
      expect((await app.inject({ method: "PUT", url: `${url}/preview`, headers, payload: { templateId: "quote-card", formatId: "square", params: { onload: "x" } } })).statusCode).toBe(409);
      const browser = store.createPane({ roomId: room.id, title: "Browser", mode: "BROWSER" });
      expect((await app.inject({ method: "PUT", url: `/api/panes/${encodeURIComponent(browser.id)}/design/preview`, headers, payload: { templateId: "quote-card", formatId: "square" } })).statusCode).toBe(409);
      expect((await app.inject({ method: "GET", url: `${url}/preview` })).statusCode).toBe(401);
    } finally { await app.close(); }
  });

  it("drops a pane's preview when the pane closes (operator 18/12)", async () => {
    const { app, pane, headers, url } = await fixture();
    try {
      expect((await app.inject({ method: "PUT", url: `${url}/preview`, headers, payload: { templateId: "quote-card", formatId: "square" } })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: `${url}/preview`, headers })).statusCode).toBe(200);
      expect((await app.inject({ method: "DELETE", url: `/api/panes/${encodeURIComponent(pane.id)}`, headers })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: `${url}/preview`, headers })).statusCode).toBe(404);
    } finally { await app.close(); }
  });

  it("renders templates into pinned Media assets, lists and deletes them, and refuses generation without the gateway key", async () => {
    const { app, store, pane, headers, renders, roomEvents, url } = await fixture();
    try {
      const sizes: Array<[string, number, number]> = [["x", 1600, 900], ["story", 1080, 1920], ["linkedin-banner", 1584, 396]];
      const ids: string[] = [];
      for (const [formatId, width, height] of sizes) {
        const response = await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "gradient-headline", formatId, params: { headline: "SpaceApp" } } });
        expect(response.statusCode).toBe(200);
        expect(response.json().asset).toMatchObject({ formatId, width, height, engine: "TEMPLATE", mimeType: "image/png", pinned: true });
        ids.push(response.json().asset.id);
        expect(store.getArtifact(response.json().asset.artifactId)).toMatchObject({ kind: "IMAGE", roomId: pane.roomId, paneId: pane.id, expiresAt: null });
      }
      expect(renders.map((input) => [input.width, input.height, input.safeArea?.left])).toEqual([[1600, 900, 0], [1080, 1920, 60], [1584, 396, 420]]);
      expect(roomEvents.some((event) => event.type === "ARTIFACT_CREATED")).toBe(true);
      expect(roomEvents.some((event) => event.type === "DESIGN_UPDATED" && event.paneId === pane.id)).toBe(true);
      expect((await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "nope", formatId: "x" } })).statusCode).toBe(422);
      expect((await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "quote-card", formatId: "custom-10x10" } })).statusCode).toBe(422);

      expect((await app.inject({ method: "GET", url: `${url}/assets?network=LINKEDIN`, headers })).json().assets.map((asset: { id: string }) => asset.id)).toEqual([ids[2]]);
      const variants = await app.inject({ method: "POST", url: `${url}/assets/${encodeURIComponent(ids[0]!)}/variants`, headers, payload: { formatIds: ["og", "square"] } });
      expect(variants.json().assets.map((asset: { formatId: string; parentAssetId: string }) => [asset.formatId, asset.parentAssetId])).toEqual([["og", ids[0]], ["square", ids[0]]]);
      expect((await app.inject({ method: "DELETE", url: `${url}/assets/${encodeURIComponent(ids[1]!)}`, headers })).json()).toEqual({ deleted: true });
      expect((await app.inject({ method: "DELETE", url: `${url}/assets/${encodeURIComponent(ids[1]!)}`, headers })).statusCode).toBe(404);

      // A cropped version from the Studio's editor: typed by its bytes, kept as a version of the original.
      const boundary = "----studio-crop";
      const form = (fields: Record<string, string>, bytes: Buffer) => Buffer.concat([
        ...Object.entries(fields).map(([name, value]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="design.png"\r\nContent-Type: image/png\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
      const multipart = { ...headers, "content-type": `multipart/form-data; boundary=${boundary}` };
      const cropped = await app.inject({ method: "POST", url: `${url}/assets`, headers: multipart, payload: form({ formatId: "custom-800x450", parentAssetId: ids[0]! }, pngOf(800, 450)) });
      expect(cropped.statusCode).toBe(200);
      // It inherits what its original shows; the operator made it.
      expect(cropped.json().asset).toMatchObject({ engine: "UPLOAD", formatId: "custom-800x450", width: 800, height: 450, parentAssetId: ids[0],
        description: 'Template gradient-headline: headline "SpaceApp"', madeBy: { by: "OPERATOR", runtimeId: null, model: null } });
      expect((await app.inject({ method: "POST", url: `${url}/assets`, headers: multipart, payload: form({ formatId: "x" }, Buffer.from("<svg/>")) })).statusCode).toBe(409);

      const generate = await app.inject({ method: "POST", url: `${url}/generate`, headers, payload: { engine: "NANO_BANANA", prompt: "A calm orbit", formatId: "square" } });
      expect(generate.statusCode).toBe(503);
      expect(generate.json().error.code).toBe("DESIGN_ENGINE_UNAVAILABLE");
      expect((await app.inject({ method: "POST", url: `${url}/generate`, headers, payload: { engine: "TEMPLATE", prompt: "x", formatId: "square" } })).statusCode).toBe(422);
    } finally { await app.close(); }
  });

  it("renders a carousel as one ordered group and keeps a testimonial photo to the operator's uploads (Design plan stage 4)", async () => {
    const { app, headers, renders, url } = await fixture();
    try {
      const slides = [{ headline: "One", cta: "ignored" }, { headline: "Two" }, { headline: "Three", cta: "Start" }];
      const response = await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "carousel-slide", formatId: "square", params: { subline: "Shared" }, slides } });
      expect(response.statusCode).toBe(200);
      const assets = response.json().assets as Array<{ id: string; groupId: string; groupIndex: number }>;
      expect(assets.map((asset) => asset.groupIndex)).toEqual([0, 1, 2]);
      expect(new Set(assets.map((asset) => asset.groupId)).size).toBe(1);
      expect(assets[0]!.groupId).toMatch(/^dgroup:/);
      expect(response.json().asset.id).toBe(assets[0]!.id);
      expect(renders.map((input) => [input.params?.headline, input.params?.subline, input.params?.position, input.params?.swipe, input.params?.cta])).toEqual([
        ["One", "Shared", "1 / 3", "Swipe to continue", ""], ["Two", "Shared", "2 / 3", "", ""], ["Three", "Shared", "3 / 3", "", "Start"]]);
      // The library keeps the group together in page order.
      const listed = (await app.inject({ method: "GET", url: `${url}/assets`, headers })).json().assets.map((asset: { id: string }) => asset.id);
      expect(listed).toEqual(assets.map((asset) => asset.id));
      expect((await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "event", formatId: "square", slides } })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "carousel-slide", formatId: "square", slides: [] } })).statusCode).toBe(422);
      // A render is not an operator photo.
      expect((await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "testimonial", formatId: "square", backgroundAssetId: assets[0]!.id } })).statusCode).toBe(409);
    } finally { await app.close(); }
  });

  it("finds designs by their words (rankByWords, best first) and keeps the operator's favourites", async () => {
    const { app, headers, url } = await fixture();
    try {
      const render = async (params: Record<string, string>, description: string) =>
        (await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "gradient-headline", formatId: "x", params, description } })).json().asset.id as string;
      const launch = await render({ headline: "Spring launch" }, "Launch banner for the spring sale");
      const hiring = await render({ headline: "We are hiring" }, "Careers post");
      const both = await render({ headline: "Hiring for the launch" }, "Team photo");
      const search = async (query: string) => (await app.inject({ method: "GET", url: `${url}/assets?${query}`, headers })).json().assets.map((asset: { id: string }) => asset.id);
      // "spring" is rarer than "launch", so the asset with both words ranks first; the one with "launch" only follows; no match, nothing.
      expect(await search("q=spring%20launch")).toEqual([launch, both]);
      expect(await search("q=hiring")).toEqual([both, hiring]);
      expect(await search("q=hiring&limit=1")).toEqual([both]);
      expect(await search("q=zebra")).toEqual([]);

      const star = (id: string, favorite: unknown) => app.inject({ method: "PATCH", url: `${url}/assets/${encodeURIComponent(id)}`, headers, payload: { favorite } });
      expect((await star(hiring, true)).json().asset).toMatchObject({ id: hiring, favorite: true });
      expect((await star(hiring, "yes")).statusCode).toBe(422);
      expect((await star("dasset:missing01", true)).statusCode).toBe(404);
      expect(await search("favorite=true")).toEqual([hiring]);
      expect(await search("favorite=true&q=launch")).toEqual([]);
      expect(await search("favorite=false")).toEqual([both, launch]);
      await star(hiring, false);
      expect(await search("favorite=true")).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("sends the Studio's request id with a generated image, so Space Gateway's log row carries it (EXT-G-5)", async () => {
    const traces: Array<string | null | undefined> = [];
    const { app, headers, url } = await fixture(async (input) => {
      traces.push(input.traceId);
      return { bytes: pngOf(1024, 1024), mimeType: "image/png", model: "gemini-3.1-flash-image", text: null };
    });
    try {
      const generate = await app.inject({ method: "POST", url: `${url}/generate`, headers, payload: { engine: "NANO_BANANA", prompt: "A calm orbit", formatId: "square" } });
      expect(generate.statusCode).toBe(200);
      expect(traces).toEqual([generate.headers["x-request-id"]]);
      expect(traces[0]).toMatch(/^req:/);
    } finally { await app.close(); }
  });

  it("edits a design with words or makes it bigger as a new version, and exports template designs as downloads (Design plan stage 13)", async () => {
    const calls: Array<{ engine: string; prompt: string; imageSize?: string; references: number; size: number[] }> = [];
    const { app, headers, renders, url } = await fixture(async (input) => {
      calls.push({ engine: input.engine, prompt: input.prompt, imageSize: input.imageSize, references: input.references.length, size: [input.width, input.height] });
      const side = input.imageSize === "4K" ? 4096 : 1024;
      const bytes = pngOf(side, side);
      if (input.engine === "GPT_IMAGE" && calls.filter((call) => call.engine === "GPT_IMAGE").length === 1) bytes[25] = 6;  // the first cut-out answers with an alpha channel, the next one opaque
      return { bytes, mimeType: "image/png", model: input.engine === "GPT_IMAGE" ? "gpt-image-2" : "gemini-3.1-flash-image", text: null };
    });
    try {
      const render = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `${url}/render`, headers, payload });
      const design = (await render({ templateId: "gradient-headline", formatId: "square", params: { headline: "Ship faster" } })).json().asset;

      // Edit with words: the design itself is the model's starting picture; the result is a new version, pixels and no template.
      const edit = await app.inject({ method: "POST", url: `${url}/assets/${design.id}/edit`, headers, payload: { prompt: "Make the sky orange" } });
      expect(edit.statusCode).toBe(200);
      expect(edit.json().asset).toMatchObject({ parentAssetId: design.id, formatId: "square", engine: "NANO_BANANA", templateId: null, prompt: "Make the sky orange", width: 1024,
        madeBy: { by: "OPERATOR" }, description: `${design.description} Edited: Make the sky orange` });
      expect(calls[0]).toMatchObject({ engine: "NANO_BANANA", references: 1, size: [1080, 1080] });
      expect(calls[0]!.prompt).toContain("Instruction: Make the sky orange");
      expect(calls[0]!.imageSize).toBeUndefined();
      // Make bigger: the same picture at 4K, described as its parent.
      const bigger = await app.inject({ method: "POST", url: `${url}/assets/${design.id}/edit`, headers, payload: { imageSize: "4K" } });
      expect(bigger.json().asset).toMatchObject({ parentAssetId: design.id, width: 4096, height: 4096, description: design.description });
      expect(calls[1]).toMatchObject({ engine: "NANO_BANANA", imageSize: "4K" });
      expect(calls[1]!.prompt).toContain("Change nothing");
      // Remove background (plan step 14): gpt-image redraws the subject on a see-through background; an answer with no alpha channel saves nothing.
      const cut = await app.inject({ method: "POST", url: `${url}/assets/${design.id}/edit`, headers, payload: { removeBackground: true } });
      expect(cut.json().asset).toMatchObject({ parentAssetId: design.id, engine: "GPT_IMAGE", mimeType: "image/png", prompt: "The same picture with no background", description: `${design.description} Background removed.` });
      expect(calls[2]).toMatchObject({ engine: "GPT_IMAGE", references: 1 });
      expect(calls[2]!.prompt).toContain("transparent background");
      const count = async () => (await app.inject({ method: "GET", url: `${url}/assets`, headers })).json().assets.length;
      const kept = await count();
      const opaque = await app.inject({ method: "POST", url: `${url}/assets/${design.id}/edit`, headers, payload: { removeBackground: true } });
      expect(opaque.statusCode).toBe(409);
      expect(opaque.body).toContain("returned the picture with its background; nothing was saved");
      expect(await count()).toBe(kept);
      expect((await app.inject({ method: "POST", url: `${url}/assets/${design.id}/edit`, headers, payload: { removeBackground: true, imageSize: "2K" } })).statusCode).toBe(409);
      expect(calls).toHaveLength(4);
      expect((await app.inject({ method: "POST", url: `${url}/assets/${design.id}/edit`, headers, payload: {} })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: `${url}/assets/${design.id}/edit`, headers, payload: { imageSize: "8K" } })).statusCode).toBe(422);
      expect((await app.inject({ method: "POST", url: `${url}/assets/dasset:missing00/edit`, headers, payload: { prompt: "x" } })).statusCode).toBe(404);

      // Exports are downloads drawn from the stored template and text: no new asset.
      const before = (await app.inject({ method: "GET", url: `${url}/assets`, headers })).json().assets.length;
      const twice = await app.inject({ method: "GET", url: `${url}/assets/${design.id}/export?format=png2x`, headers });
      expect([twice.statusCode, twice.headers["content-type"], twice.headers["content-disposition"]]).toEqual([200, "image/png", 'attachment; filename="design-square-2x.png"']);
      expect(renders.at(-1)).toMatchObject({ templateId: "gradient-headline", format: "png", scale: 2, params: { headline: "Ship faster" } });
      const clear = await app.inject({ method: "GET", url: `${url}/assets/${design.id}/export?format=transparent`, headers });
      expect(clear.headers["content-disposition"]).toBe('attachment; filename="design-square-transparent.png"');
      expect(renders.at(-1)).toMatchObject({ format: "png", transparent: true });
      const pdf = await app.inject({ method: "GET", url: `${url}/assets/${design.id}/export?format=pdf`, headers });
      expect([pdf.headers["content-type"], pdf.headers["content-disposition"]]).toEqual(["application/pdf", 'attachment; filename="design-square.pdf"']);
      expect((await PDFDocument.load(pdf.rawPayload)).getPageCount()).toBe(1);
      // A carousel is one PDF, a page each, in page order, from any of its pages.
      const pages = (await render({ templateId: "carousel-slide", formatId: "portrait", slides: [{ headline: "One" }, { headline: "Two" }, { headline: "Three" }] })).json().assets;
      renders.length = 0;
      const deck = await PDFDocument.load((await app.inject({ method: "GET", url: `${url}/assets/${pages[1].id}/export?format=pdf`, headers })).rawPayload);
      expect(deck.getPages().map((page) => [page.getWidth(), page.getHeight()])).toEqual([[810, 1012.5], [810, 1012.5], [810, 1012.5]]);
      expect(renders.map((input) => [input.format, input.params?.headline])).toEqual([["pdf", "One"], ["pdf", "Two"], ["pdf", "Three"]]);
      expect((await app.inject({ method: "GET", url: `${url}/assets`, headers })).json().assets.length).toBe(before + 3);
      // What is no template (the edited picture) or has a picture behind it has no such export; svg is not offered.
      expect((await app.inject({ method: "GET", url: `${url}/assets/${edit.json().asset.id}/export?format=pdf`, headers })).statusCode).toBe(409);
      const photo = (await render({ templateId: "photo-headline", formatId: "square", params: { headline: "Over a photo" }, backgroundAssetId: edit.json().asset.id })).json().asset;
      expect((await app.inject({ method: "GET", url: `${url}/assets/${photo.id}/export?format=transparent`, headers })).statusCode).toBe(409);
      expect((await app.inject({ method: "GET", url: `${url}/assets/${design.id}/export?format=svg`, headers })).statusCode).toBe(422);

      // A transparent render is an asset that says so, carries no verdict and stays transparent in its other formats.
      const logo = (await render({ templateId: "logo", formatId: "square", params: { headline: "SpaceApp" }, transparent: true })).json().asset;
      expect(logo).toMatchObject({ mimeType: "image/png", checks: null, params: { transparent: true } });
      expect(renders.at(-1)).toMatchObject({ templateId: "logo", format: "png", transparent: true });
      await app.inject({ method: "POST", url: `${url}/assets/${logo.id}/variants`, headers, payload: { formatIds: ["x"] } });
      expect(renders.at(-1)).toMatchObject({ templateId: "logo", formatId: "x", transparent: true });
    } finally { await app.close(); }
  });

  it("queues the operator's own requests, delivers them from the Studio and manages brand kits", async () => {
    const { app, headers, url } = await fixture();
    try {
      const created = await app.inject({ method: "POST", url: `${url}/requests`, headers, payload: { brief: "Banner for the docs", formatIds: ["blog-hero"] } });
      expect(created.statusCode).toBe(200);
      const requestId = created.json().request.id as string;
      expect(created.json().request).toMatchObject({ requester: { kind: "OPERATOR", label: "You" }, status: "QUEUED" });
      expect((await app.inject({ method: "GET", url: `${url}/requests`, headers })).json().requests.map((entry: { id: string }) => entry.id)).toEqual([requestId]);
      const asset = (await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "wide-banner", formatId: "blog-hero", requestId } })).json().asset;
      const delivered = await app.inject({ method: "POST", url: `${url}/requests/${encodeURIComponent(requestId)}/deliver`, headers, payload: { assetIds: [asset.id] } });
      expect(delivered.json()).toMatchObject({ request: { status: "DELIVERED" }, assets: [{ assetId: asset.id, artifactId: asset.artifactId, label: "Blog hero", width: 1600, height: 900 }] });
      const detail = (await app.inject({ method: "GET", url: `${url}/requests/${encodeURIComponent(requestId)}`, headers })).json();
      expect(detail.events.map((event: { type: string }) => event.type)).toContain("DELIVERED");
      expect((await app.inject({ method: "POST", url: `${url}/requests/${encodeURIComponent(requestId)}/cancel`, headers })).statusCode).toBe(409);

      const kits = await app.inject({ method: "GET", url: "/api/design/brand-kits", headers });
      expect(kits.json().brandKits.map((kit: { id: string; builtIn: boolean }) => [kit.id, kit.builtIn])).toEqual([["dbrand:spaceapp", true]]);
      const kit = (await app.inject({ method: "POST", url: "/api/design/brand-kits", headers, payload: { name: "oll4", colors: { background: "#101010", surface: "#202020", text: "#FFFFFF", primary: "#FF8800", accent: "#FFAA44" },
        fonts: { heading: "Inter", body: "Inter" }, logos: [], voice: null } })).json().brandKit;
      expect(kit).toMatchObject({ name: "oll4", builtIn: false });
      expect((await app.inject({ method: "PUT", url: `/api/design/brand-kits/${encodeURIComponent(kit.id)}`, headers, payload: { name: "oll4 studio" } })).json().brandKit.name).toBe("oll4 studio");
      // Stage 11: a draft kit is never picked for renders until the operator accepts it (PUT draft: false).
      expect((await app.inject({ method: "PUT", url: `/api/design/brand-kits/${encodeURIComponent(kit.id)}`, headers, payload: { draft: true } })).json().brandKit.draft).toBe(true);
      expect((await app.inject({ method: "PUT", url: `${url}/settings`, headers, payload: { version: 1, settings: { brandKitId: kit.id } } })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: `${url}/render`, headers, payload: { templateId: "wide-banner", formatId: "blog-hero", brandKitId: kit.id } })).statusCode).toBe(409);
      expect((await app.inject({ method: "PUT", url: `/api/design/brand-kits/${encodeURIComponent(kit.id)}`, headers, payload: { draft: false } })).json().brandKit.draft).toBe(false);
      expect((await app.inject({ method: "PUT", url: `${url}/settings`, headers, payload: { version: 1, settings: { brandKitId: kit.id } } })).statusCode).toBe(200);
      expect((await app.inject({ method: "PUT", url: `${url}/settings`, headers, payload: { version: 1, settings: { brandKitId: "dbrand:spaceapp" } } })).statusCode).toBe(200);
      expect((await app.inject({ method: "PUT", url: "/api/design/brand-kits/dbrand:spaceapp", headers, payload: { name: "Mine" } })).statusCode).toBe(409);
      expect((await app.inject({ method: "DELETE", url: "/api/design/brand-kits/dbrand:spaceapp", headers })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: "/api/design/brand-kits", headers, payload: { name: "Bad", colors: { background: "red" }, fonts: { heading: "Inter", body: "Inter" }, logos: [], voice: null } })).statusCode).toBe(422);
      expect((await app.inject({ method: "POST", url: "/api/design/brand-kits", headers, payload: { name: "Logo", colors: kit.colors, fonts: kit.fonts, logos: ["artifact:notmine1"], voice: null } })).statusCode).toBe(404);
      expect((await app.inject({ method: "DELETE", url: `/api/design/brand-kits/${encodeURIComponent(kit.id)}`, headers })).json()).toEqual({ deleted: true });
      // Fonts come only from DESIGN_FONTS: a kit names one of them, and the editor's samples load its file.
      expect((await app.inject({ method: "POST", url: "/api/design/brand-kits", headers, payload: { name: "Font", colors: kit.colors, fonts: { heading: "Roboto", body: "Inter" }, logos: [], voice: null } })).statusCode).toBe(422);
      const font = await app.inject({ method: "GET", url: "/api/design/fonts/LiterataVariable.woff2", headers });
      expect([font.statusCode, font.headers["content-type"], font.headers["cache-control"], font.rawPayload.subarray(0, 4).toString("latin1")]).toEqual([200, "font/woff2", "private, max-age=31536000, immutable", "wOF2"]);
      expect((await app.inject({ method: "GET", url: "/api/design/fonts/JetBrainsMonoVariable.ttf", headers })).headers["content-type"]).toBe("font/ttf");
      expect((await app.inject({ method: "GET", url: "/api/design/fonts/LiterataVariable.woff2" })).statusCode).toBe(401);
      for (const file of ["Inter-LICENSE.txt", "..%2F..%2Fspace-design-render.mjs", "Missing.woff2"]) expect((await app.inject({ method: "GET", url: `/api/design/fonts/${file}`, headers })).statusCode).toBe(422);
    } finally { await app.close(); }
  });
});

describe("Design agent bridge", () => {
  it("lets any CLI pane request a design and read the brand kits, keeps worker tools to the Design pane, and types uploads by their bytes", async () => {
    const root = await mkdtemp(join(tmpdir(), "space-design-bridge-"));
    roots.push(root);
    const wrapper = join(root, "codex-vscode-parity");
    await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
    await chmod(wrapper, 0o755);
    const config = getApiConfig({
      SPACE_CLI_ENABLED: "true", SPACE_CLI_COMMAND_PATH: root, SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"), SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
      SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"), SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-design-bridge-tests", SPACE_ARTIFACT_ROOT: root, SPACE_LOG_LEVEL: "silent"
    });
    const store = new InMemorySpaceStore();
    const kickoffs: string[] = [];
    const app = await createApp({ store, config, jobApplyMailTriage: false, marketingCopilotScheduler: false, designKickoff: async (pane) => { kickoffs.push(pane.id); },
      designRender: async (_owner, input) => ({ bytes: pngOf(input.width, input.height), mimeType: "image/png", width: input.width, height: input.height }),
      auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } });
    try {
      const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
      const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
      const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
      const room = (await app.inject({ method: "POST", url: "/api/rooms", headers: { cookie, "x-space-csrf-token": csrf.json().csrfToken }, payload: { name: "Work", initialPaneCount: 0 } })).json();
      const tokenFor = (paneId: string, roomId: string = room.id) => {
        const session = store.createPaneCliSession({ paneId, roomId, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
        return { [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId, paneId, cliSessionId: session.sessionId })! };
      };
      const shell = store.createPane({ roomId: room.id, title: "Codex CLI", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
      const design = store.createPane({ roomId: room.id, title: "Design", mode: "DESIGN", terminalRuntimeId: "cli:codex" });
      const requester = { ...tokenFor(shell.id), "content-type": "application/json" };
      const designToken = tokenFor(design.id);
      const worker = { ...designToken, "content-type": "application/json" };
      const cli = "/api/cli/design";

      expect((await app.inject({ method: "GET", url: `${cli}/formats` })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: `${cli}/formats`, headers: requester })).json().templates).toHaveLength(DESIGN_TEMPLATE_IDS.length);
      const created = (await app.inject({ method: "POST", url: `${cli}/requests`, headers: requester, payload: { brief: "X post for the release", formatIds: ["x"] } })).json();
      expect(created).toMatchObject({ designPaneId: design.id, runStarted: true, request: { requester: { kind: "PANE", paneId: shell.id, label: expect.stringContaining("Codex CLI") } } });
      expect(kickoffs).toEqual([design.id]);
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: requester, payload: {} })).statusCode).toBe(409);
      // Every agent picks a brand kit for its requests, like the operator in the Studio.
      expect((await app.inject({ method: "GET", url: `${cli}/brand-kits`, headers: requester })).json().brandKits).toEqual(expect.arrayContaining([expect.objectContaining({ id: "dbrand:spaceapp" })]));
      // A brand kit from a website is the operator's request; proposing one is the Design pane's and needs a BRAND_KIT request.
      expect((await app.inject({ method: "POST", url: `${cli}/requests`, headers: requester, payload: { brief: "Kit from https://brand.example/", purpose: "BRAND_KIT", brandRights: true } })).statusCode).toBe(409);
      const proposal = { requestId: created.request.id, name: "Example", colors: { background: "#FFFFFF", surface: "#FFFFFF", text: "#111111", primary: "#1F4FD8", accent: "#1F4FD8" }, fonts: { heading: "Inter", body: "Inter" } };
      expect((await app.inject({ method: "POST", url: `${cli}/brand-kits/propose`, headers: requester, payload: proposal })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: `${cli}/brand-kits/propose`, headers: worker, payload: proposal })).json().error.message).toMatch(/not a brand kit/);

      const next = (await app.inject({ method: "POST", url: `${cli}/next`, headers: worker, payload: {} })).json();
      expect(next).toMatchObject({ done: false, request: { id: created.request.id }, formats: [{ id: "x", width: 1600, height: 900 }] });
      // Every design the agent makes names the model that made it.
      expect((await app.inject({ method: "POST", url: `${cli}/render`, headers: worker, payload: { templateId: "photo-headline", formatId: "x", params: { headline: "0.3" } } })).statusCode).toBe(422);
      const rendered = (await app.inject({ method: "POST", url: `${cli}/render`, headers: worker, payload: { templateId: "photo-headline", formatId: "x", params: { headline: "0.3" }, requestId: created.request.id,
        madeByModel: "gpt-6-astra" } })).json();
      expect(rendered.asset).toMatchObject({ description: 'Template photo-headline: headline "0.3"', madeBy: { by: "AGENT", runtimeId: "cli:codex", model: "gpt-6-astra" } });

      const boundary = "----design-test";
      const multipart = (fields: Record<string, string>, filename: string, bytes: Buffer) => Buffer.concat([
        ...Object.entries(fields).map(([name, value]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)
      ]);
      const mp4 = Buffer.alloc(64); mp4.write("ftypisom", 4, "ascii");
      const uploadHeaders = { ...designToken, "content-type": `multipart/form-data; boundary=${boundary}` };
      const about = { description: "Release motion: the 0.3 headline over the orbit, 6 s loop", madeByModel: "gpt-6.1-sol" };
      const uploaded = await app.inject({ method: "POST", url: `${cli}/assets`, headers: uploadHeaders,
        // Every field space_design_save_asset sends (8, over the multipart plugin's default of 4).
        payload: multipart({ formatId: "x", engine: "MOTION", label: "Release motion", prompt: "Release motion, 6 s loop", requestId: created.request.id, parentAssetId: rendered.asset.id, ...about }, "release.mp4", mp4) });
      expect(uploaded.statusCode).toBe(200);
      expect(uploaded.json().asset).toMatchObject({ mimeType: "video/mp4", engine: "MOTION", width: 1600, height: 900, label: "Release motion", prompt: "Release motion, 6 s loop", parentAssetId: rendered.asset.id,
        description: about.description, madeBy: { by: "AGENT", runtimeId: "cli:codex", model: "gpt-6.1-sol" } });
      expect(store.getArtifact(uploaded.json().asset.artifactId)).toMatchObject({ kind: "VIDEO", roomId: room.id });
      // An upload without what it shows or without the model is refused.
      expect((await app.inject({ method: "POST", url: `${cli}/assets`, headers: uploadHeaders, payload: multipart({ formatId: "x", madeByModel: "gpt-6.1-sol" }, "hero.png", pngOf(1600, 900)) })).statusCode).toBe(422);
      expect((await app.inject({ method: "POST", url: `${cli}/assets`, headers: uploadHeaders, payload: multipart({ formatId: "x", description: "Hero" }, "hero.png", pngOf(1600, 900)) })).statusCode).toBe(422);
      const svg = await app.inject({ method: "POST", url: `${cli}/assets`, headers: uploadHeaders,
        payload: multipart({ formatId: "x", ...about }, "logo.png", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")) });
      expect(svg.statusCode).toBe(409);

      const delivered = (await app.inject({ method: "POST", url: `${cli}/deliver`, headers: worker, payload: { requestId: created.request.id, assetIds: [rendered.asset.id, uploaded.json().asset.id] } })).json();
      expect(delivered.request.status).toBe("DELIVERED");
      const waited = (await app.inject({ method: "POST", url: `${cli}/requests/${encodeURIComponent(created.request.id)}/wait`, headers: requester, payload: { waitMs: 0 } })).json();
      expect(waited.assets.map((asset: { artifactId: string }) => asset.artifactId).sort()).toEqual([rendered.asset.artifactId, uploaded.json().asset.artifactId].sort());
      // The requester sees what each design shows, who made it and whether its measured size is the format's (not read for video).
      expect(waited.assets).toEqual(expect.arrayContaining([
        expect.objectContaining({ assetId: rendered.asset.id, matchesFormat: true, description: 'Template photo-headline: headline "0.3"', madeBy: { by: "AGENT", runtimeId: "cli:codex", model: "gpt-6-astra" }, replacedBy: null }),
        expect.objectContaining({ assetId: uploaded.json().asset.id, matchesFormat: null, description: about.description })]));
      // space_design_asset_file: the designer reads an asset's bytes, typed by the stored type, only from its own room; a requester only
      // what its own delivered requests carry.
      const assetFile = (id: string) => `${cli}/assets/${encodeURIComponent(id)}/file`;
      const file = await app.inject({ method: "GET", url: assetFile(rendered.asset.id), headers: designToken });
      expect(file.statusCode).toBe(200);
      expect(file.headers["content-type"]).toMatch(/^image\/png/);
      expect(file.rawPayload.subarray(1, 4).toString()).toBe("PNG");
      const requesterFile = await app.inject({ method: "GET", url: assetFile(rendered.asset.id), headers: tokenFor(shell.id) });
      expect(requesterFile.statusCode).toBe(200);
      expect(requesterFile.rawPayload.subarray(1, 4).toString()).toBe("PNG");
      const elsewhere = store.createRoom({ name: "Studio", initialPaneCount: 0 }, "trace:room", room.ownerUserId);
      const otherDesign = store.createPane({ roomId: elsewhere.id, title: "Design", mode: "DESIGN", terminalRuntimeId: "cli:codex" });
      expect((await app.inject({ method: "GET", url: assetFile(rendered.asset.id), headers: tokenFor(otherDesign.id, elsewhere.id) })).statusCode).toBe(404);
      expect((await app.inject({ method: "GET", url: assetFile("dasset:missing1"), headers: designToken })).statusCode).toBe(404);
      // Another pane's request stays private to it.
      const other = store.createPane({ roomId: room.id, title: "Claude", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
      expect((await app.inject({ method: "GET", url: `${cli}/requests/${encodeURIComponent(created.request.id)}`, headers: tokenFor(other.id) })).statusCode).toBe(404);
      expect((await app.inject({ method: "GET", url: assetFile(rendered.asset.id), headers: tokenFor(other.id) })).statusCode).toBe(404);
      // space_design_document: the designer reads its own pane's Page builder page; other panes have no such tool.
      expect((await app.inject({ method: "GET", url: `${cli}/documents/page`, headers: designToken })).statusCode).toBe(404);
      const operator = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
      await app.inject({ method: "PUT", url: `/api/panes/${encodeURIComponent(design.id)}/design/documents/page`, headers: operator, payload: { data: { pages: [], html: "<h1>Hi</h1>" }, baseUpdatedAt: null } });
      const page = await app.inject({ method: "GET", url: `${cli}/documents/page`, headers: designToken });
      expect(page.json().document).toMatchObject({ kind: "PAGE", data: { pages: [], html: "<h1>Hi</h1>" } });
      expect((await app.inject({ method: "GET", url: `${cli}/documents/page`, headers: tokenFor(shell.id) })).statusCode).toBe(409);
      expect((await app.inject({ method: "GET", url: `${cli}/documents/slides`, headers: designToken })).statusCode).toBe(422);
    } finally { await app.close(); }
  });
});

describe("Design pane documents (Whiteboard and Page builder, plan clipboard:eomyn4R-tqpn stage 9)", () => {
  it("keeps one board and one page per pane, saves only over the version read, and names the size bound", async () => {
    const { app, store, room, headers, url } = await fixture();
    try {
      const board = `${url}/documents/whiteboard`;
      expect((await app.inject({ method: "GET", url: board, headers })).json()).toEqual({ document: null });
      const saved = await app.inject({ method: "PUT", url: board, headers, payload: { data: { elements: [{ id: "a" }], files: {} }, baseUpdatedAt: null } });
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toMatchObject({ conflict: false, document: { kind: "WHITEBOARD", data: { elements: [{ id: "a" }] } } });
      const first = saved.json().document.updatedAt as string;
      expect((await app.inject({ method: "GET", url: board, headers })).json().document.updatedAt).toBe(first);
      expect((await app.inject({ method: "GET", url: `${url}/documents/page`, headers })).json().document).toBeNull();
      // Another window saves first: this one gets the stored board back and overwrites nothing.
      const next = (await app.inject({ method: "PUT", url: board, headers, payload: { data: { elements: [{ id: "b" }] }, baseUpdatedAt: first } })).json();
      expect(next.conflict).toBe(false);
      const stale = (await app.inject({ method: "PUT", url: board, headers, payload: { data: { elements: [{ id: "c" }] }, baseUpdatedAt: first } })).json();
      expect(stale).toMatchObject({ conflict: true, document: { updatedAt: next.document.updatedAt, data: { elements: [{ id: "b" }] } } });
      // Keep mine: saved over the version the conflict answered.
      expect((await app.inject({ method: "PUT", url: board, headers, payload: { data: { elements: [{ id: "c" }] }, baseUpdatedAt: stale.document.updatedAt } })).json().conflict).toBe(false);
      const big = await app.inject({ method: "PUT", url: board, headers, payload: { data: { files: { image: "x".repeat(21 * 1024 * 1024) } }, baseUpdatedAt: null } });
      expect(big.statusCode).toBe(409);
      expect(big.json().error.message).toMatch(/at most 20 MB per board\. Put large images in Media/);
      expect((await app.inject({ method: "PUT", url: `${url}/documents/slides`, headers, payload: { data: {}, baseUpdatedAt: null } })).statusCode).toBe(422);
      expect((await app.inject({ method: "PUT", url: board, headers, payload: { data: [], baseUpdatedAt: null } })).statusCode).toBe(422);
      const browser = store.createPane({ roomId: room.id, title: "Browser", mode: "BROWSER" });
      expect((await app.inject({ method: "GET", url: `/api/panes/${encodeURIComponent(browser.id)}/design/documents/whiteboard`, headers })).statusCode).toBe(409);
      expect((await app.inject({ method: "GET", url: board })).statusCode).toBe(401);
    } finally { await app.close(); }
  });
});

describe("Design pane pages (18/12: the whole library and every request every 20 s made the pane lag)", () => {
  it("pages the library and this pane's requests only when the pane asks, keeping older open requests", async () => {
    const pane = { id: "pane:design0001", mode: "DESIGN" } as unknown as Pane;
    const request = (id: number, status: string, designPaneId: string | null = pane.id) => ({ id: `dreq:r${id}`, status, designPaneId }) as unknown as DesignRequest;
    // Newest first, as the repository answers: another pane's request, 55 delivered of this pane, one old request still queued.
    const requests = [request(0, "DELIVERED", "pane:other0001"), ...Array.from({ length: 55 }, (_, index) => request(index + 1, "DELIVERED")), request(99, "QUEUED", null)];
    const assets = Array.from({ length: 120 }, (_, index) => ({ id: `dasset:a${index}` }) as unknown as DesignAsset);
    const service = { listRequests: async () => requests, listAssets: async (_owner: string, filter: { limit?: number }) => assets.slice(0, filter.limit) } as never;
    const app = Fastify();
    registerDesignRoutes(app, service, { store: { getPane: async () => pane } as never, routeOptions: {}, authenticatedOwner: async () => "user:owner", assertPaneAccess: async () => undefined,
      parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query), audit: async () => undefined, artifactRoot: "/nonexistent" });
    const get = async (path: string) => (await app.inject({ method: "GET", url: `/api/panes/pane%3Adesign0001/design/${path}` })).json();
    try {
      expect((await get("requests")).requests).toHaveLength(56);
      const first = await get("requests?pages=1");
      expect(first.requests).toHaveLength(DESIGN_PANE_PAGE + 1);
      expect(first.requests.at(-1).id).toBe("dreq:r99");
      expect(first.requests.some((entry: DesignRequest) => entry.designPaneId === "pane:other0001")).toBe(false);
      expect(first.hasMore).toBe(true);
      expect(await get("requests?pages=2")).toMatchObject({ requests: { length: 56 }, hasMore: false });
      expect((await get("assets")).assets).toHaveLength(120);
      expect(await get("assets?pages=1")).toMatchObject({ assets: { length: DESIGN_PANE_PAGE }, hasMore: true });
      expect(await get("assets?pages=3")).toMatchObject({ assets: { length: 120 }, hasMore: false });
    } finally { await app.close(); }
  });
});
