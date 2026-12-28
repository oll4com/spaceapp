// The Design pane's request loop on the service (plan clipboard:URdc3U314lUH, P4): routing to a Design pane of the owner's
// rooms (the requester's room first), the queue without a pane, one kickoff for back-to-back requests, AUTO delivery and the
// APPROVAL gate, the Marketing callback, questions, failures, pins of library assets and the notifications they raise.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DESIGN_VARIANT_LABELS, defaultDesignPaneMetadata, evaluateDesignChecks, type Pane } from "@space/contracts";
import { InMemoryDesignRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { createDesignService, type DesignRenderInput, type DesignServiceOptions } from "../src/design/service.js";
import { imageDimensions, sniffDesignMime } from "../src/design/images.js";
import { pngOf } from "./fixtures/design-png.js";

const owner = "user:design-owner";
const designer = { by: "AGENT" as const, runtimeId: "cli:claude", model: "claude-opus-5-5" };
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function fixture(extra: Partial<DesignServiceOptions> = {}) {
  const artifactRoot = await mkdtemp(join(tmpdir(), "space-design-run-"));
  roots.push(artifactRoot);
  const store = new InMemorySpaceStore();
  const requesterRoom = store.createRoom({ name: "Work", initialPaneCount: 0 }, "trace:room", owner);
  const designRoom = store.createRoom({ name: "Studio", initialPaneCount: 0 }, "trace:room", owner);
  const requester = store.createPane({ roomId: requesterRoom.id, title: "Codex CLI", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
  const notifications: Array<{ action: "raise" | "resolve"; key: string; severity?: string; kind?: string }> = [];
  const kickoffs: string[] = [];
  const renders: DesignRenderInput[] = [];
  const attached: Array<{ postId: string; assets: Array<{ artifactId: string; label: string; alt?: string }> }> = [];
  const repository = new InMemoryDesignRepository();
  const service = createDesignService({
    repository, store, artifactRoot, brandRoot: "/opt/spaceapp/apps/web/public/brand",
    roomOwner: async (roomId) => store.getRoom(roomId).ownerUserId ?? null,
    render: async (_owner, input) => { renders.push(input); return { bytes: pngOf(input.width, input.height), mimeType: "image/png", width: input.width, height: input.height }; },
    generate: async () => ({ bytes: pngOf(1024, 576), mimeType: "image/png", model: "gemini-3.1-flash-image", text: null }),
    attachToMarketingPost: async (_owner, postId, assets) => { attached.push({ postId, assets }); },
    marketingPostExists: async (_owner, postId) => postId === "mktpost:post123",
    kickoff: { ready: async () => true, send: async (pane) => { kickoffs.push(pane.id); } },
    notifications: {
      raise: async (input) => { notifications.push({ action: "raise", key: input.dedupeKey!, severity: input.severity, kind: input.kind }); return {} as never; },
      resolve: async (_owner, key) => { notifications.push({ action: "resolve", key }); return 1; }
    },
    ...extra
  });
  const openDesign = (roomId = designRoom.id) => store.createPane({ roomId, title: "Design", mode: "DESIGN", terminalRuntimeId: "cli:claude" });
  const fromPane = { kind: "PANE" as const, paneId: requester.id, roomId: requesterRoom.id, label: "Codex CLI" };
  return { store, repository, service, requesterRoom, designRoom, requester, fromPane, notifications, kickoffs, renders, attached, openDesign };
}

describe("Design pane request loop", () => {
  it("reads the bytes, never the declared type, and their pixel size", () => {
    expect(sniffDesignMime(pngOf(1600, 900))).toBe("image/png");
    expect(imageDimensions(pngOf(1600, 900))).toEqual({ width: 1600, height: 900 });
    expect(sniffDesignMime(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniffDesignMime(Buffer.from("GIF89a\x10\x00\x20\x00", "latin1"))).toBe("image/gif");
    expect(imageDimensions(Buffer.from("GIF89a\x10\x00\x20\x00", "latin1"))).toEqual({ width: 16, height: 32 });
    const mp4 = Buffer.alloc(16); mp4.write("ftypisom", 4, "ascii");
    expect(sniffDesignMime(mp4)).toBe("video/mp4");
  });

  it("forgets the previews of panes a deleted room took, and keeps the others", async () => {
    const { store, service, designRoom, requesterRoom, openDesign } = await fixture({ preview: async () => ({ html: "<p>x</p>", scriptHash: null }) });
    const gone = openDesign();
    const kept = openDesign(requesterRoom.id);
    for (const pane of [gone, kept]) await service.preview(owner, pane, { templateId: "quote-card", formatId: "square" });
    store.deleteRoom(designRoom.id);
    await service.forgetPreviews();
    expect(service.latestPreview(gone)).toBeNull();
    expect(service.latestPreview(kept)).toEqual({ html: "<p>x</p>", scriptHash: null });
  });

  it("queues a request without a Design pane, raises 'Open a Design pane', and the first pane that opens takes it", async () => {
    const { service, fromPane, notifications, kickoffs, openDesign } = await fixture();
    const created = await service.createRequest(owner, fromPane, { brief: "LinkedIn banner for the 0.3 release", formatIds: ["linkedin-banner"], referenceArtifactIds: [] });
    expect(created).toMatchObject({ designPaneId: null, runStarted: false, request: { status: "QUEUED", formatIds: ["linkedin-banner"] } });
    expect(notifications).toEqual([{ action: "raise", key: `design:queued:${created.request.id}`, severity: "ATTENTION", kind: "DESIGN_QUEUED" }]);
    const pane = openDesign();
    const next = await service.takeNext(owner, pane);
    expect(next).toMatchObject({ done: false, request: { id: created.request.id, status: "TAKEN", designPaneId: pane.id }, formats: [{ id: "linkedin-banner", width: 1584, height: 396 }],
      engine: "NANO_BANANA", brandKit: { id: "dbrand:spaceapp" } });
    expect(notifications.at(-1)).toEqual({ action: "resolve", key: `design:queued:${created.request.id}` });
    expect(await service.takeNext(owner, pane)).toMatchObject({ done: true });
    expect(kickoffs).toEqual([]);
  });

  it("carries the requester's template, its text and colours to the designer", async () => {
    const { service, fromPane, openDesign } = await fixture();
    const pane = openDesign();
    const params = { headline: "SpaceApp 0.3", cta: "Try it", colors: { primary: "#67d9f5" } };
    await service.createRequest(owner, fromPane, { brief: "Release card", formatIds: ["x"], referenceArtifactIds: [], templateId: "release-announcement", params });
    expect(await service.takeNext(owner, pane)).toMatchObject({ done: false, templateId: "release-announcement", params, request: { templateId: "release-announcement", params } });
    await service.createRequest(owner, fromPane, { brief: "Plain", formatIds: ["x"], referenceArtifactIds: [] });
    expect(await service.takeNext(owner, pane)).toMatchObject({ done: false, templateId: "photo-headline", params: null });
  });

  it("opens one Design pane in the requester's room when none is open, after the request's checks, and queues when it cannot", async () => {
    const opened: string[] = [];
    let created: Pane | null = null;
    const { store, service, fromPane, requesterRoom, kickoffs, notifications } = await fixture({
      openPane: async (_owner, roomId) => {
        opened.push(roomId);
        await new Promise((resolve) => setTimeout(resolve, 5));
        created = store.createPane({ roomId, title: "Design", mode: "DESIGN", terminalRuntimeId: "cli:claude" });
        return created;
      }
    });
    // A request that fails its checks opens nothing.
    await expect(service.createRequest(owner, fromPane, { brief: "x", formatIds: [], referenceArtifactIds: [], callback: { kind: "MARKETING_POST", postId: "mktpost:nopost1" } })).rejects.toThrow(/not found/);
    expect(opened).toEqual([]);
    const [first, second] = await Promise.all([
      service.createRequest(owner, fromPane, { brief: "Post graphic", formatIds: ["x"], referenceArtifactIds: [] }),
      service.createRequest(owner, fromPane, { brief: "Another one", formatIds: ["x"], referenceArtifactIds: [] })
    ]);
    expect(opened).toEqual([requesterRoom.id]);
    expect([first.designPaneId, second.designPaneId]).toEqual([created!.id, created!.id]);
    // The new pane's kickoff comes from openPane once its CLI is ready, never from here.
    expect(first.runStarted).toBe(false);
    expect(kickoffs).toEqual([]);
    expect(notifications.filter((entry) => entry.kind === "DESIGN_QUEUED")).toEqual([]);

    const full = await fixture({ openPane: async () => null });
    const queued = await full.service.createRequest(owner, full.fromPane, { brief: "Post graphic", formatIds: ["x"], referenceArtifactIds: [] });
    expect(queued).toMatchObject({ designPaneId: null, request: { status: "QUEUED" } });
    expect(full.notifications.map((entry) => entry.kind)).toContain("DESIGN_QUEUED");
  });

  it("waits for a designer that becomes ready after 90 s and kicks it off once, at its first empty prompt", async () => {
    let clock = 0;
    const kickoffs: string[] = [];
    const { service, fromPane, openDesign } = await fixture({
      now: () => clock,
      sleep: async (ms) => { clock += ms; },
      // The new designer's CLI reaches its empty prompt 90 s after the pane opened.
      kickoff: { ready: async () => clock >= 90_000, send: async (pane) => { kickoffs.push(pane.id); } }
    });
    const pane = openDesign();
    await service.createRequest(owner, fromPane, { brief: "Banner", formatIds: ["x"], referenceArtifactIds: [], designPaneId: pane.id });
    kickoffs.length = 0;
    clock = 0;
    expect(await service.waitAndStart(owner, pane)).toBe(true);
    expect(kickoffs).toEqual([pane.id]);
    expect(clock).toBeGreaterThanOrEqual(90_000);
    expect(clock).toBeLessThan(100_000);
    // A designer that never gets ready is given up after 10 minutes, and a pane that is gone at once.
    clock = 0;
    const slow = await fixture({ now: () => clock, sleep: async (ms) => { clock += ms; }, kickoff: { ready: async () => false, send: async () => undefined } });
    const slowPane = slow.openDesign();
    expect(await slow.service.waitAndStart(owner, slowPane)).toBe(false);
    expect(clock).toBeGreaterThanOrEqual(600_000);
    slow.store.deleteRoom(slow.designRoom.id);
    clock = 0;
    expect(await slow.service.waitAndStart(owner, slowPane)).toBe(false);
    expect(clock).toBe(3_000);
  });

  it("kicks a new request into an idle designer past a request it parked 17 minutes earlier (31/10 Cleo/Cody)", async () => {
    let clock = Date.parse("2026-10-31T01:53:26.000Z");
    const iso = () => new Date(clock).toISOString();
    const { service, fromPane, kickoffs, openDesign } = await fixture({ repository: new InMemoryDesignRepository(iso), now: () => clock });
    const cody = openDesign();
    const parked = await service.createRequest(owner, fromPane, { brief: "Waits on the operator's logo", formatIds: ["x"], referenceArtifactIds: [], designPaneId: cody.id });
    expect((await service.takeNext(owner, cody)).request?.id).toBe(parked.request.id);
    clock = Date.parse("2026-10-31T02:10:59.000Z");
    // The parked request is TAKEN and was touched 17 minutes ago; the designer sits at an empty prompt (ready): the new request goes in.
    const next = await service.createRequest(owner, fromPane, { brief: "Square post", formatIds: ["square"], referenceArtifactIds: [], designPaneId: cody.id });
    expect(next.runStarted).toBe(true);
    expect(kickoffs).toEqual([cody.id, cody.id]);
    expect(await service.dispatchQueued()).toBe(0);
    clock += 61_000;
    expect(await service.dispatchQueued()).toBe(1);
    // The designer takes the new request; the parked one stays parked.
    expect((await service.takeNext(owner, cody)).request?.id).toBe(next.request.id);
  });

  it("the queue pass hands QUEUED work to an idle, unpaused Design pane at an empty prompt, and to nothing else", async () => {
    let ready = false;
    const kickoffs: string[] = [];
    const { store, service, fromPane, openDesign } = await fixture({ openPane: async () => null, kickoff: { ready: async () => ready, send: async (pane) => { kickoffs.push(pane.id); } } });
    // Queued with no Design pane open.
    await service.createRequest(owner, fromPane, { brief: "Square", formatIds: ["square"], referenceArtifactIds: [] });
    expect(await service.dispatchQueued()).toBe(0);
    const paused = openDesign();
    const metadata = defaultDesignPaneMetadata();
    metadata.settings.paused = true;
    store.updateDesignMetadata(paused.id, metadata);
    const idle = openDesign();
    // The designer is still starting: nothing is typed into it.
    expect(await service.dispatchQueued()).toBe(0);
    ready = true;
    expect(await service.dispatchQueued()).toBe(1);
    expect(kickoffs).toEqual([idle.id]);
    // The next pass within a minute types nothing again.
    expect(await service.dispatchQueued()).toBe(0);
  });

  it("routes work again when its Design pane is closed: to another open unpaused pane, else unassigned with one notice; a paused pane keeps its work", async () => {
    const { store, service, fromPane, notifications, openDesign } = await fixture({ openPane: async () => null, kickoff: { ready: async () => false, send: async () => undefined } });
    const closing = openDesign();
    const other = openDesign();
    const queued = (await service.createRequest(owner, fromPane, { brief: "Banner", formatIds: ["x"], referenceArtifactIds: [], designPaneId: closing.id })).request;
    store.updatePane(closing.id, { isClosed: true });
    await service.dispatchQueued();
    expect((await service.request(owner, queued.id)).request).toMatchObject({ status: "QUEUED", designPaneId: other.id });
    // No open unpaused pane left: unassigned, one "Open a Design pane" notice, none again on the next pass.
    store.updatePane(other.id, { isClosed: true });
    const paused = openDesign();
    const metadata = defaultDesignPaneMetadata();
    metadata.settings.paused = true;
    store.updateDesignMetadata(paused.id, metadata);
    const kept = (await service.createRequest(owner, fromPane, { brief: "Story", formatIds: ["story"], referenceArtifactIds: [], designPaneId: paused.id })).request;
    notifications.length = 0;
    await service.dispatchQueued();
    await service.dispatchQueued();
    expect((await service.request(owner, queued.id)).request).toMatchObject({ status: "QUEUED", designPaneId: null });
    expect(notifications).toEqual([{ action: "raise", key: `design:queued:${queued.id}`, severity: "ATTENTION", kind: "DESIGN_QUEUED" }]);
    expect((await service.request(owner, kept.id)).request).toMatchObject({ status: "QUEUED", designPaneId: paused.id });
  });

  it("routes to the requester's room first, defaults the format to the pane's, and sends one kickoff for back-to-back requests", async () => {
    const { store, service, fromPane, requesterRoom, kickoffs, openDesign } = await fixture();
    openDesign();
    const sameRoom = openDesign(requesterRoom.id);
    const metadata = defaultDesignPaneMetadata();
    metadata.settings.defaultFormatId = "x";
    store.updateDesignMetadata(sameRoom.id, metadata);
    const [first, second] = await Promise.all([
      service.createRequest(owner, fromPane, { brief: "Post graphic", formatIds: [], referenceArtifactIds: [] }),
      service.createRequest(owner, fromPane, { brief: "Another one", formatIds: [], referenceArtifactIds: [] })
    ]);
    expect([first.designPaneId, second.designPaneId]).toEqual([sameRoom.id, sameRoom.id]);
    expect(first.request.formatIds).toEqual(["x"]);
    expect(kickoffs).toEqual([sameRoom.id]);
    // While the designer works on one, new requests wait for its loop instead of a second kickoff.
    await service.takeNext(owner, store.getPane(sameRoom.id));
    await service.createRequest(owner, fromPane, { brief: "Third", formatIds: [], referenceArtifactIds: [] });
    expect(kickoffs).toEqual([sameRoom.id]);
    await expect(service.createRequest(owner, fromPane, { brief: "x", formatIds: [], referenceArtifactIds: [], designPaneId: "pane:missing1" })).rejects.toThrow(/not found/);
    await expect(service.createRequest(owner, fromPane, { brief: "x", formatIds: [], referenceArtifactIds: [], callback: { kind: "MARKETING_POST", postId: "mktpost:nopost1" } })).rejects.toThrow(/not found/);
  });

  it("delivers AUTO with pinned Media assets, attaches them to a Marketing post and raises 'delivered'", async () => {
    const { store, service, fromPane, notifications, renders, attached, openDesign } = await fixture();
    const pane = openDesign();
    const created = await service.createRequest(owner, fromPane, { brief: "X post for the release", formatIds: ["x", "linkedin"], referenceArtifactIds: [],
      callback: { kind: "MARKETING_POST", postId: "mktpost:post123" } });
    const next = await service.takeNext(owner, pane);
    if (next.done) throw new Error("expected a request");
    const generated = await service.generateImage(owner, pane, { engine: "NANO_BANANA", prompt: "Orbit of terminals", formatId: "x", requestId: created.request.id, madeBy: designer });
    expect(generated.asset).toMatchObject({ engine: "NANO_BANANA", model: "gemini-3.1-flash-image", width: 1024, height: 576, pinned: true, description: "Orbit of terminals", madeBy: designer });
    const assets = [];
    for (const format of next.formats) {
      assets.push(await service.render(owner, pane, { templateId: "photo-headline", formatId: format.id, params: { headline: "SpaceApp 0.3" }, backgroundAssetId: generated.asset.id, requestId: created.request.id,
        madeBy: designer }));
    }
    expect(assets[0]).toMatchObject({ description: 'Template photo-headline: headline "SpaceApp 0.3"', madeBy: designer });
    // The PNG itself carries what it shows and who made it.
    const file = await readFile((await service.assetFile(owner, assets[0]!.id)).path);
    expect(imageDimensions(file)).toEqual({ width: 1600, height: 900 });
    expect(file.toString("utf8")).toContain('"madeBy":{"by":"AGENT","runtimeId":"cli:claude","model":"claude-opus-5-5"}');
    expect(file.toString("utf8")).toContain('Template photo-headline: headline "SpaceApp 0.3"');
    expect(renders.map((input) => [input.width, input.height])).toEqual([[1600, 900], [1200, 627]]);
    expect(renders[0]).toMatchObject({ templateId: "photo-headline", params: { headline: "SpaceApp 0.3" }, imagePaths: { background: expect.stringContaining("design-x.png"), logo: "/opt/spaceapp/apps/web/public/brand/spaceapp-logo.svg" } });
    expect(assets[0]).toMatchObject({ width: 1600, height: 900, templateId: "photo-headline", parentAssetId: generated.asset.id, params: { values: { headline: "SpaceApp 0.3" }, backgroundAssetId: generated.asset.id } });
    const artifact = store.getArtifact(assets[0]!.artifactId);
    expect(artifact).toMatchObject({ kind: "IMAGE", mimeType: "image/png", roomId: pane.roomId, expiresAt: null });
    expect(artifact.pinnedAt).not.toBeNull();
    expect((await service.request(owner, created.request.id)).request.status).toBe("IN_PROGRESS");

    const delivered = await service.deliver(owner, pane, created.request.id, { assetIds: assets.map((asset) => asset.id), message: "Two sizes" });
    expect(delivered.request).toMatchObject({ status: "DELIVERED", message: "Two sizes" });
    expect(delivered.assets.map((asset) => [asset.artifactId, asset.width]).sort()).toEqual(assets.map((asset) => [asset.artifactId, asset.width]).sort());
    expect(delivered.assets.find((asset) => asset.assetId === assets[0]!.id)).toMatchObject({ matchesFormat: true, description: 'Template photo-headline: headline "SpaceApp 0.3"',
      madeBy: designer, engine: "TEMPLATE", replacedBy: null });
    expect(attached).toEqual([{ postId: "mktpost:post123", assets: expect.arrayContaining([{ artifactId: assets[0]!.artifactId, label: "X post", alt: assets[0]!.description }, { artifactId: assets[1]!.artifactId, label: "LinkedIn post", alt: assets[1]!.description }]) }]);
    expect(notifications.filter((entry) => entry.action === "raise")).toEqual([{ action: "raise", key: `design:ready:${created.request.id}`, severity: "INFO", kind: "DESIGN_READY" }]);

    // A text edit re-renders the stored template; "Also make" another format keeps the chain of versions.
    const operator = { by: "OPERATOR" as const, runtimeId: null, model: null };
    const [edited] = await service.variants(owner, pane, assets[0]!.id, { params: { headline: "SpaceApp 0.3 is out" }, madeBy: operator });
    expect(edited).toMatchObject({ parentAssetId: assets[0]!.id, formatId: "x", params: { values: { headline: "SpaceApp 0.3 is out" } }, description: 'Template photo-headline: headline "SpaceApp 0.3 is out"', madeBy: operator });
    const [story] = await service.variants(owner, pane, generated.asset.id, { formatIds: ["story"], madeBy: operator });
    expect(story).toMatchObject({ formatId: "story", width: 1080, height: 1920, templateId: "photo-headline", parentAssetId: generated.asset.id });

    // The requester sees the corrected X post replace the delivered one; another format is no replacement.
    const status = await service.request(owner, created.request.id);
    expect(status.assets.find((asset) => asset.assetId === assets[0]!.id)?.replacedBy).toBe(edited!.id);
    expect((await service.request(owner, created.request.id)).assets.find((asset) => asset.assetId === assets[1]!.id)?.replacedBy).toBeNull();
    // A corrected delivery replaces the assets of the DELIVERED request, attaches again and tells the requester again.
    const redelivered = await service.deliver(owner, pane, created.request.id, { assetIds: [edited!.id, assets[1]!.id], message: "Corrected headline" });
    expect(redelivered.request).toMatchObject({ status: "DELIVERED", resultAssetIds: expect.arrayContaining([edited!.id, assets[1]!.id]), message: "Corrected headline" });
    expect(attached).toHaveLength(2);
    expect(notifications.filter((entry) => entry.action === "raise" && entry.key === `design:ready:${created.request.id}`)).toHaveLength(2);
    expect((await service.events(owner, { requestId: created.request.id, limit: 50 })).map((event) => event.message)).toContain("Redelivered 2 designs to Codex CLI");
    expect((await service.listAssets(owner, { network: "INSTAGRAM", limit: 10 })).map((asset) => asset.id)).toEqual([story!.id]);

    // Leaving the library unpins the artifact: it expires like any other Media file.
    await service.deleteAsset(owner, story!.id);
    expect(store.getArtifact(story!.artifactId)).toMatchObject({ pinnedAt: null });
    expect(store.getArtifact(story!.artifactId).expiresAt).not.toBeNull();
  });

  it("holds deliveries under APPROVAL until the operator's yes, and handles questions, failures and cancellations", async () => {
    const { store, service, fromPane, notifications, openDesign } = await fixture();
    const pane = openDesign();
    const metadata = defaultDesignPaneMetadata();
    metadata.settings.requestAutonomy = "APPROVAL";
    const approvalPane = store.updateDesignMetadata(pane.id, metadata);
    const created = await service.createRequest(owner, fromPane, { brief: "Story", formatIds: ["story"], referenceArtifactIds: [] });
    await service.takeNext(owner, approvalPane);
    const asset = await service.render(owner, approvalPane, { templateId: "gradient-headline", formatId: "story", params: { headline: "Hi" }, requestId: created.request.id, madeBy: designer });
    const asked = await service.ask(owner, approvalPane, created.request.id, "Dark or light background?");
    expect(asked.request).toMatchObject({ question: "Dark or light background?", answer: null });
    expect(notifications.at(-1)).toMatchObject({ action: "raise", key: `design:question:${created.request.id}` });
    await service.answer(owner, created.request.id, "Dark");
    expect(notifications.at(-1)).toEqual({ action: "resolve", key: `design:question:${created.request.id}` });
    await expect(service.answer(owner, created.request.id, "Again")).rejects.toMatchObject({ holdCode: "NOT_WAITING" });

    const held = await service.deliver(owner, approvalPane, created.request.id, { assetIds: [asset.id] });
    expect(held.request).toMatchObject({ status: "NEEDS_APPROVAL", resultAssetIds: [asset.id] });
    expect(notifications.at(-1)).toMatchObject({ action: "raise", key: `design:approval:${created.request.id}`, severity: "ATTENTION" });
    const approved = await service.approve(owner, created.request.id);
    expect(approved.request.status).toBe("DELIVERED");
    expect(notifications).toContainEqual({ action: "resolve", key: `design:approval:${created.request.id}` });

    const failing = await service.createRequest(owner, fromPane, { brief: "Impossible", formatIds: ["og"], referenceArtifactIds: [] });
    await service.takeNext(owner, approvalPane);
    expect((await service.fail(owner, approvalPane, failing.request.id, "The brief asks for a third party's logo")).request).toMatchObject({ status: "FAILED" });
    expect(notifications.at(-1)).toMatchObject({ action: "raise", key: `design:failed:${failing.request.id}` });
    const cancelled = await service.createRequest(owner, fromPane, { brief: "Never mind", formatIds: ["og"], referenceArtifactIds: [] });
    expect((await service.cancel(owner, cancelled.request.id, "Codex CLI")).request.status).toBe("CANCELLED");
    await expect(service.cancel(owner, cancelled.request.id, "Codex CLI")).rejects.toThrow(/CANCELLED/);
  });

  it("refuses an agent's delivery of a render that fails its quality checks; the operator may still send it (12/12)", async () => {
    const grey = evaluateDesignChecks({ formatId: "square", width: 1080, fit: 1, overflow: false,
      texts: [{ role: "subline", px: 43, bold: false, contrast: 1.3, insideSafeArea: true, letterPixels: 900 }] });
    const { service, fromPane, openDesign, renders } = await fixture({
      render: async (_owner, input) => { renders.push(input); return { bytes: pngOf(input.width, input.height), mimeType: "image/png", width: input.width, height: input.height, checks: grey }; }
    });
    const pane = openDesign();
    const created = await service.createRequest(owner, fromPane, { brief: "Square", formatIds: ["square"], referenceArtifactIds: [] });
    await service.takeNext(owner, pane);
    const failing = await service.render(owner, pane, { templateId: "photo-headline", formatId: "square", params: { subline: "Grey" }, requestId: created.request.id, madeBy: designer });
    expect(renders.at(-1)).toMatchObject({ formatId: "square", width: 1080 });
    expect(failing.checks).toMatchObject({ pass: false, minContrast: 1.3, reasons: ["Low contrast: subline 1.3:1 (needs 4.5:1)."] });
    await expect(service.deliver(owner, pane, created.request.id, { assetIds: [failing.id] })).rejects.toThrow(`${failing.id} fails its quality checks: Low contrast: subline 1.3:1 (needs 4.5:1).`);
    expect((await service.request(owner, created.request.id)).request.status).toBe("IN_PROGRESS");
    // Images without a template text layer carry no checks and are delivered.
    const generated = await service.generateImage(owner, pane, { engine: "NANO_BANANA", prompt: "A calm sky", formatId: "square", requestId: created.request.id, madeBy: designer });
    expect(generated.asset.checks).toBeNull();
    // The operator sees the warnings in the Studio and keeps or sends the design.
    expect((await service.approve(owner, created.request.id, { assetIds: [failing.id] })).request).toMatchObject({ status: "DELIVERED", resultAssetIds: [failing.id] });
  });

  it("takes nothing while paused and never touches another owner's media", async () => {
    const { store, service, fromPane, kickoffs, openDesign } = await fixture();
    const pane = openDesign();
    const metadata = defaultDesignPaneMetadata();
    metadata.settings.paused = true;
    const paused = store.updateDesignMetadata(pane.id, metadata);
    const created = await service.createRequest(owner, fromPane, { brief: "Square", formatIds: ["square"], referenceArtifactIds: [] });
    expect(created.runStarted).toBe(false);
    expect(kickoffs).toEqual([]);
    expect(await service.takeNext(owner, paused)).toMatchObject({ done: true, paused: true });
    const strangerRoom = store.createRoom({ name: "Other", initialPaneCount: 0 }, "trace:room", "user:someone-else");
    const stranger = store.createArtifact({ roomId: strangerRoom.id, kind: "IMAGE", mimeType: "image/png", storageUri: "space-artifact://user-uploads/x/y.png", sha256: "a".repeat(64), byteSize: 10, metadata: {} });
    await expect(service.createRequest(owner, fromPane, { brief: "Use this", formatIds: ["square"], referenceArtifactIds: [stranger.artifact.id] })).rejects.toThrow(/not found in your rooms/);
    const other: Pane = store.createPane({ roomId: strangerRoom.id, title: "Shell", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
    await expect(service.takeNext(owner, other)).rejects.toThrow(/Design pane/);
  });

  it("a BRAND_KIT request: only the operator, with the address and their rights; the designer's kit is a draft no render takes until accepted", async () => {
    const { service, fromPane, requesterRoom, openDesign } = await fixture();
    const pane = openDesign();
    const operator = { kind: "OPERATOR" as const, roomId: requesterRoom.id, label: "You" };
    const brief = "Draft a brand kit from https://brand.example/";
    await expect(service.createRequest(owner, fromPane, { brief, formatIds: [], referenceArtifactIds: [], purpose: "BRAND_KIT", brandRights: true })).rejects.toThrow(/operator's request/);
    await expect(service.createRequest(owner, operator, { brief, formatIds: [], referenceArtifactIds: [], purpose: "BRAND_KIT" })).rejects.toThrow(/own the brand/);
    await expect(service.createRequest(owner, operator, { brief: "A kit from our site", formatIds: [], referenceArtifactIds: [], purpose: "BRAND_KIT", brandRights: true })).rejects.toThrow(/address/);
    const graphic = (await service.createRequest(owner, operator, { brief: "Post", formatIds: ["x"], referenceArtifactIds: [], designPaneId: pane.id })).request;
    expect(graphic.purpose).toBe("GRAPHIC");
    const created = (await service.createRequest(owner, operator, { brief, formatIds: [], referenceArtifactIds: [], purpose: "BRAND_KIT", brandRights: true, designPaneId: pane.id })).request;
    expect(created.purpose).toBe("BRAND_KIT");
    await service.takeNext(owner, pane);
    const next = await service.takeNext(owner, pane);
    if (next.done) throw new Error("expected the brand kit request");
    expect(next.request.id).toBe(created.id);
    expect(next.note).toMatch(/space_design_brand_kit_propose/);

    const kit = { name: "Example", colors: { background: "#FFFFFF", surface: "#FFFFFF", text: "#111111", primary: "#DDDDDD", accent: "#1F4FD8" }, fonts: { heading: "Literata" as const, body: "Inter" as const }, voice: "Plain and warm." };
    await expect(service.proposeBrandKit(owner, pane, { requestId: graphic.id, kit, logoAssetIds: [] })).rejects.toThrow(/not a brand kit/);
    const logo = await service.saveAsset(owner, pane, { bytes: pngOf(256, 256), formatId: "square", engine: "UPLOAD", label: "Logo", prompt: null, requestId: created.id, parentAssetId: null,
      description: "The Example logo", madeBy: designer });
    const proposed = await service.proposeBrandKit(owner, pane, { requestId: created.id, kit, logoAssetIds: [logo.id] });
    expect(proposed.brandKit).toMatchObject({ name: "Example", draft: true, logos: [logo.artifactId] });
    expect(proposed.request).toMatchObject({ status: "DELIVERED", resultAssetIds: [logo.id] });
    // Light grey on white fails the large-text limit; the draft names it.
    expect(proposed.contrastIssues).toEqual([expect.objectContaining({ foreground: "primary", background: "background", required: 3 })]);
    await expect(service.proposeBrandKit(owner, pane, { requestId: created.id, kit, logoAssetIds: [] })).rejects.toThrow(/DELIVERED/);

    await expect(service.brandKit(owner, proposed.brandKit.id)).rejects.toThrow(/draft/);
    await expect(service.render(owner, pane, { templateId: "photo-headline", formatId: "x", params: { headline: "Hi" }, brandKitId: proposed.brandKit.id, madeBy: designer })).rejects.toThrow(/draft/);
    await expect(service.createRequest(owner, fromPane, { brief: "Post", formatIds: ["x"], referenceArtifactIds: [], brandKitId: proposed.brandKit.id })).rejects.toThrow(/draft/);
    expect((await service.updateBrandKit(owner, proposed.brandKit.id, { draft: false })).draft).toBe(false);
    expect((await service.brandKit(owner, proposed.brandKit.id)).name).toBe("Example");
  });

  it("three variants: the requester gets all three; the operator picks on a card and the request returns to the designer with the answer (Design plan stage 7)", async () => {
    const asks: unknown[] = [];
    let clock = Date.now();
    const { service, fromPane, requesterRoom, kickoffs, openDesign } = await fixture({ now: () => clock, notifications: {
      raise: async (input) => { if (input.kind === "DESIGN_QUESTION") asks.push((input.payload as { ask?: unknown }).ask); return {} as never; }, resolve: async () => 1 } });
    const pane = openDesign();
    const make = (requestId: string, label: string) => service.render(owner, pane, { templateId: "gradient-headline", formatId: "x", params: { headline: label }, requestId, label, madeBy: designer });

    // An agent chooses itself: every variant is delivered under its label.
    const forAgent = await service.createRequest(owner, fromPane, { brief: "Launch post", formatIds: ["x", "story"], referenceArtifactIds: [], variants: 3 });
    expect(forAgent.request).toMatchObject({ variants: 3, chooser: "REQUESTER" });
    expect((await service.takeNext(owner, pane) as { note: string }).note).toMatch(/Make 3 different directions in the first format only.*Variant A, Variant B, Variant C.*deliver them all/);
    const three = await Promise.all(DESIGN_VARIANT_LABELS.map((label) => make(forAgent.request.id, label)));
    const delivered = await service.deliver(owner, pane, forAgent.request.id, { assetIds: three.map((asset) => asset.id) });
    expect(delivered.assets.map((asset) => asset.label)).toEqual([...DESIGN_VARIANT_LABELS]);

    // The operator chooses on a card: the options name the artifacts, and the answered request comes back to its designer.
    const forOperator = await service.createRequest(owner, { kind: "OPERATOR", roomId: requesterRoom.id, label: "You" }, { brief: "Launch post", formatIds: ["x", "story"], referenceArtifactIds: [], variants: 3 });
    expect(forOperator.request.chooser).toBe("OPERATOR");
    expect((await service.takeNext(owner, pane) as { note: string }).note).toMatch(/space_design_ask which one to finish/);
    const options = (await Promise.all(DESIGN_VARIANT_LABELS.map((label) => make(forOperator.request.id, label)))).map((asset) => `${asset.label} (${asset.artifactId})`);
    await service.ask(owner, pane, forOperator.request.id, "Which one should I finish?", options);
    expect(asks).toEqual([expect.objectContaining({ options, answer: { kind: "COPILOT_QUESTION", copilot: "DESIGN", questionId: forOperator.request.id } })]);
    expect(await service.takeNext(owner, pane)).toMatchObject({ done: true });
    // The answer wakes the designer (the card's answer goes through the service, not the Requests route); inside the kickoff gap the queue pass does.
    const kicked = kickoffs.length;
    await service.answer(owner, forOperator.request.id, options[1]!);
    expect(kickoffs).toHaveLength(kicked);
    clock += 61_000;
    expect(await service.dispatchQueued()).toBe(1);
    expect(kickoffs).toHaveLength(kicked + 1);
    const back = await service.takeNext(owner, pane) as { request: { id: string; answer: string }; note: string };
    expect(back.request).toMatchObject({ id: forOperator.request.id, answer: options[1] });
    expect(back.note).toMatch(/operator answered your question.*make only that one in every format/);
    expect(await service.takeNext(owner, pane)).toMatchObject({ done: true });
    await service.ask(owner, pane, forOperator.request.id, "Keep the tagline?");
    clock += 61_000;
    await service.answer(owner, forOperator.request.id, "Yes");
    expect(kickoffs).toHaveLength(kicked + 2);
    await service.deliver(owner, pane, forOperator.request.id, { assetIds: [(await make(forOperator.request.id, "Final")).id] });
    expect(await service.dispatchQueued()).toBe(0);

    // One design asks for nothing extra, and more than the cards compare is refused.
    await service.createRequest(owner, fromPane, { brief: "Plain", formatIds: ["x"], referenceArtifactIds: [] });
    expect((await service.takeNext(owner, pane) as { note: string; request: { variants: number } })).toMatchObject({ request: { variants: 1 }, note: expect.not.stringMatching(/Variant/) });
    await expect(service.createRequest(owner, fromPane, { brief: "Too many", formatIds: ["x"], referenceArtifactIds: [], variants: 4 })).rejects.toThrow();
  });

  it("a ready motion preset: the request must be one the script renders, and the designer is told to run it (plan clipboard:eomyn4R-tqpn stage 12)", async () => {
    const { service, fromPane, openDesign } = await fixture();
    const pane = openDesign();
    const motion = { brief: "Animate design dasset:still001", formatIds: ["story"], referenceArtifactIds: [], engine: "MOTION" as const, templateId: "stat-card" as const };
    for (const [patch, message] of [
      [{ params: { motionPreset: "spin" } }, /motionPreset must be one of reveal, kinetic-headline, logo-sting, count-up, carousel-reel/],
      [{ engine: "TEMPLATE" as const, params: { motionPreset: "reveal" } }, /needs engine MOTION/],
      [{ templateId: undefined, params: { motionPreset: "reveal" } }, /templateId/],
      [{ params: { motionPreset: "logo-sting" } }, /logo template only/],
      [{ templateId: "carousel-slide" as const, params: { motionPreset: "carousel-reel" } }, /params\.slides/],
      [{ formatIds: ["story", "og"], params: { motionPreset: "reveal" } }, /og is an image-only format/]
    ] as const) await expect(service.createRequest(owner, fromPane, { ...motion, ...patch }), JSON.stringify(patch)).rejects.toThrow(message);
    await service.createRequest(owner, fromPane, { ...motion, params: { statistic: "42%", label: "Faster", motionPreset: "count-up" } });
    const taken = await service.takeNext(owner, pane) as { note: string; params: Record<string, unknown>; motion: { defaultDurationSec: number } };
    expect(taken.params).toEqual({ statistic: "42%", label: "Faster", motionPreset: "count-up" });
    expect(taken.note).toMatch(/write no composition/);
    expect(taken.note).toMatch(new RegExp(`node \\S+/scripts/space-design-motion\\.mjs --preset count-up --template stat-card --format <formatId> --params <params\\.json> --brand-kit <brandKit\\.json> --duration ${taken.motion.defaultDurationSec} --out`));
    expect(taken.note).toMatch(/parentAssetId the still design the brief names/);
    // A motion piece without a preset stays the designer's own composition.
    await service.createRequest(owner, fromPane, { brief: "A launch teaser", formatIds: ["story"], referenceArtifactIds: [], engine: "MOTION" });
    expect((await service.takeNext(owner, pane) as { note: string }).note).not.toMatch(/space-design-motion/);
  });
});
