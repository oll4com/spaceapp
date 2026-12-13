// Design pane tables on a real, disposable PostgreSQL: migration 0230 applies on top of the full chain (pane metadata CHECK, the
// DESIGN notification source), and the repository round-trips brand kits, requests (routing, the atomic take with stale
// re-queue, guarded transitions), assets (versions, filters, delete) and the activity feed.
// Skips with a reason when Docker or the image is missing.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultDesignPaneMetadata, SPACEAPP_BRAND_KIT } from "@space/contracts";
import { PostgresDesignRepository } from "../src/design-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:design";
const other = "user:design-other";

describe.skipIf(unavailable !== null)(`design repository on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  let repository: PostgresDesignRepository;

  beforeAll(async () => {
    server = await startDisposablePostgres("design");
    await server.createDatabase("space_design");
    pool = server.pool("space_design", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'OPERATOR'), ($3, $4, 'OPERATOR')", [owner, "design@space.local", other, "other@space.local"]);
    repository = new PostgresDesignRepository(pool as unknown as ConstructorParameters<typeof PostgresDesignRepository>[0]);
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("adds the pane column with its version CHECK and the DESIGN notification source", async () => {
    const columns = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='panes' AND column_name='design_metadata'");
    expect(columns.rowCount).toBe(1);
    const check = await pool.query<{ def: string }>("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='panes_design_metadata_object'");
    expect(check.rows[0]?.def).toContain("version");
    expect(JSON.parse(JSON.stringify(defaultDesignPaneMetadata())).version).toBe(1);
    const source = await pool.query<{ def: string }>("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname='space_notifications_source_check'");
    expect(source.rows[0]?.def).toContain("'DESIGN'");
    expect(source.rows[0]?.def).toContain("'FREELANCE_COPILOT'");
  });

  it("round-trips brand kits per owner and never stores the built-in id", async () => {
    const kit = await repository.createBrandKit({ ownerUserId: owner, name: "oll4", colors: { ...SPACEAPP_BRAND_KIT.colors, primary: "#FF8800" }, fonts: { heading: "Inter", body: "Inter" },
      logos: ["artifact:logo123"], voice: null });
    expect(kit).toMatchObject({ builtIn: false, name: "oll4", colors: { primary: "#FF8800" }, logos: ["artifact:logo123"] });
    expect(await repository.getBrandKit(other, kit.id)).toBeNull();
    expect((await repository.updateBrandKit(owner, kit.id, { name: "oll4 studio" }))?.name).toBe("oll4 studio");
    // Migration 0463: a kit is accepted by default; a kit read off a website is a draft until the operator accepts it.
    expect(kit.draft).toBe(false);
    const draft = await repository.createBrandKit({ ownerUserId: owner, name: "Example", colors: SPACEAPP_BRAND_KIT.colors, fonts: { heading: "Literata", body: "Inter" }, logos: [], voice: null, draft: true });
    expect(draft.draft).toBe(true);
    expect((await repository.updateBrandKit(owner, draft.id, { draft: false }))?.draft).toBe(false);
    expect(await repository.deleteBrandKit(owner, draft.id)).toBe(true);
    expect((await repository.listBrandKits(owner)).map((row) => row.id)).toEqual([kit.id]);
    await expect(pool.query("INSERT INTO design_brand_kits(id, owner_user_id, name, colors, fonts) VALUES ('dbrand:spaceapp', $1, 'x', '{}', '{}')", [owner])).rejects.toThrow();
    expect(await repository.deleteBrandKit(other, kit.id)).toBe(false);
    expect(await repository.deleteBrandKit(owner, kit.id)).toBe(true);
  });

  it("queues requests, takes the oldest routed or unrouted one atomically and re-queues stale work", async () => {
    const base = { ownerUserId: owner, requester: { kind: "PANE" as const, paneId: "pane:requester1", roomId: "room:room0001", label: "Codex CLI" }, engine: null, brandKitId: null,
      referenceArtifactIds: [], callback: null };
    const first = await repository.createRequest({ ...base, designPaneId: null, brief: "LinkedIn banner", formatIds: ["linkedin-banner"] });
    const routed = await repository.createRequest({ ...base, designPaneId: "pane:design-b", brief: "For pane B", formatIds: ["x"], callback: { kind: "MARKETING_POST", postId: "mktpost:post123" } });
    expect(first).toMatchObject({ status: "QUEUED", resultAssetIds: [], question: null, takenAt: null, requester: { label: "Codex CLI" } });
    expect(routed.callback).toEqual({ kind: "MARKETING_POST", postId: "mktpost:post123" });
    expect(first).toMatchObject({ templateId: null, params: null });
    // Migration 0463: GRAPHIC unless the request says BRAND_KIT; nothing else is stored.
    expect(first.purpose).toBe("GRAPHIC");
    expect((await repository.createRequest({ ...base, ownerUserId: other, designPaneId: "pane:design-z", brief: "Kit from https://brand.example/", formatIds: ["square"], purpose: "BRAND_KIT" })).purpose).toBe("BRAND_KIT");
    await expect(repository.createRequest({ ...base, ownerUserId: other, designPaneId: "pane:design-z", brief: "x", formatIds: ["square"], purpose: "LOGO" as never })).rejects.toThrow();
    // Migration 0466: one design unless the request asks for up to three variants, and who picks among them.
    expect(first).toMatchObject({ variants: 1, chooser: "REQUESTER" });
    expect(await repository.createRequest({ ...base, ownerUserId: other, designPaneId: "pane:design-z", brief: "Three", formatIds: ["square"], variants: 3, chooser: "OPERATOR" })).toMatchObject({ variants: 3, chooser: "OPERATOR" });
    await expect(repository.createRequest({ ...base, ownerUserId: other, designPaneId: "pane:design-z", brief: "Four", formatIds: ["square"], variants: 4 })).rejects.toThrow();
    await pool.query("DELETE FROM design_requests WHERE owner_user_id = $1", [other]);
    const [a, b] = await Promise.all([repository.takeNextRequest(owner, "pane:design-a", 60_000), repository.takeNextRequest(owner, "pane:design-a", 60_000)]);
    expect([a?.id, b?.id].filter(Boolean)).toEqual([first.id]);
    expect(await repository.takeNextRequest(owner, "pane:design-a", 60_000)).toBeNull();
    const takenByB = await repository.takeNextRequest(owner, "pane:design-b", 60_000);
    expect(takenByB).toMatchObject({ id: routed.id, status: "TAKEN", designPaneId: "pane:design-b" });
    expect(takenByB?.takenAt).not.toBeNull();
    // A request waiting for the operator's answer stays with its designer; once answered it comes back to that pane only.
    await repository.updateRequest(owner, routed.id, { status: "IN_PROGRESS", question: "Which one?", answer: null });
    expect(await repository.takeNextRequest(owner, "pane:design-b", 60_000)).toBeNull();
    await repository.updateRequest(owner, routed.id, { answer: "Variant B" });
    expect(await repository.takeNextRequest(owner, "pane:design-a", 60_000)).toBeNull();
    expect(await repository.takeNextRequest(owner, "pane:design-b", 60_000)).toMatchObject({ id: routed.id, status: "TAKEN", answer: "Variant B" });
    expect(await repository.takeNextRequest(owner, "pane:design-b", 60_000)).toBeNull();
    await pool.query("UPDATE design_requests SET updated_at = now() - interval '2 hours' WHERE id=$1", [first.id]);
    expect((await repository.takeNextRequest(owner, "pane:design-c", 60_000))?.id).toBe(first.id);
    expect(await repository.updateRequest(owner, first.id, { status: "DELIVERED" }, ["QUEUED"])).toBeNull();
    const delivered = await repository.updateRequest(owner, first.id, { status: "DELIVERED", resultAssetIds: ["dasset:asset123"], message: "Done", deliveredAt: new Date().toISOString() }, ["TAKEN", "IN_PROGRESS"]);
    expect(delivered).toMatchObject({ status: "DELIVERED", resultAssetIds: ["dasset:asset123"], message: "Done" });
    expect((await repository.listRequests(owner, { status: ["TAKEN"], limit: 10 })).map((row) => row.id)).toEqual([routed.id]);
    expect((await repository.listRequests(owner, { requesterPaneId: "pane:requester1", limit: 10 })).length).toBe(2);
    expect(await repository.listRequests(other, { limit: 10 })).toEqual([]);
    // Any number of formats since 31/10 (migration 0275), never none.
    await pool.query("INSERT INTO design_requests(id, owner_user_id, requester, brief, format_ids, status) VALUES ('dreq:manyfmt', $1, '{}', 'x', $2, 'QUEUED')", [owner, Array(9).fill("x")]);
    await expect(pool.query("INSERT INTO design_requests(id, owner_user_id, requester, brief, format_ids, status) VALUES ('dreq:nofmt', $1, '{}', 'x', $2, 'QUEUED')",
      [owner, []])).rejects.toThrow();
    await pool.query("DELETE FROM design_requests WHERE id = 'dreq:manyfmt'");
    // The Studio's template and its fields, as a requester chose them (migration 0233).
    const templated = await repository.createRequest({ ...base, designPaneId: "pane:design-c", brief: "Release card", formatIds: ["x"], templateId: "release-announcement",
      params: { headline: "SpaceApp 0.3", colors: { primary: "#67d9f5" } } });
    expect(await repository.getRequest(owner, templated.id)).toMatchObject({ templateId: "release-announcement", params: { headline: "SpaceApp 0.3", colors: { primary: "#67d9f5" } } });
  });

  it("stores assets with versions and filters, and answers a deleted asset so its artifact can be unpinned", async () => {
    const asset = { ownerUserId: owner, paneId: "pane:design-a", requestId: null, artifactId: "artifact:art12345", formatId: "x", width: 1600, height: 900, mimeType: "image/png" as const,
      engine: "TEMPLATE" as const, model: null, label: "Release", prompt: null, templateId: "photo-headline" as const, params: { headline: "SpaceApp 0.3" }, brandKitId: "dbrand:spaceapp", parentAssetId: null,
      description: 'Template photo-headline: headline "SpaceApp 0.3"', madeBy: { by: "AGENT" as const, runtimeId: "cli:claude", model: "claude-opus-5-5" }, checks: null, pinned: true };
    const parent = await repository.createAsset(asset);
    const checks = { fit: 1, overflow: false, insideSafeArea: true, minContrast: 1.3, minViewedPx: 14.9, pass: false, reasons: ["Low contrast: subline 1.3:1 (needs 4.5:1)."],
      texts: [{ role: "subline" as const, px: 43, bold: false, contrast: 1.3, insideSafeArea: true, letterPixels: 900, viewedPx: 14.9, large: false, requiredContrast: 4.5 }] };
    const child = await repository.createAsset({ ...asset, artifactId: "artifact:art67890", parentAssetId: parent.id, params: { headline: "SpaceApp 0.3 is out" }, checks });
    // The quality gate's measures (migration 0460); none for images without a template text layer.
    expect((await repository.getAsset(owner, child.id))?.checks).toEqual(checks);
    expect(parent.checks).toBeNull();
    await expect(pool.query("UPDATE design_assets SET checks = '[]'::jsonb WHERE id = $1", [parent.id])).rejects.toThrow();
    expect(child).toMatchObject({ parentAssetId: parent.id, params: { headline: "SpaceApp 0.3 is out" }, width: 1600, pinned: true });
    // What it shows and who made it (migration 0234); later versions by parent.
    expect(parent).toMatchObject({ description: asset.description, madeBy: asset.madeBy });
    expect((await repository.listAssets(owner, { parentIds: [parent.id], limit: 10 })).map((row) => row.id)).toEqual([child.id]);
    await expect(pool.query("UPDATE design_assets SET made_by = '[]'::jsonb WHERE id = $1", [parent.id])).rejects.toThrow();
    expect((await repository.listAssets(owner, { formatIds: ["x"], limit: 10 })).map((row) => row.id)).toEqual([child.id, parent.id]);
    expect(await repository.listAssets(owner, { formatIds: ["story"], limit: 10 })).toEqual([]);
    expect((await repository.listAssets(owner, { ids: [parent.id], limit: 10 })).map((row) => row.id)).toEqual([parent.id]);
    expect((await repository.updateAsset(owner, parent.id, { pinned: false }))?.pinned).toBe(false);
    // Library favourites (migration 0462): false by default, starred by a patch, filtered both ways.
    expect(parent.favorite).toBe(false);
    expect((await repository.updateAsset(owner, child.id, { favorite: true }))?.favorite).toBe(true);
    expect((await repository.listAssets(owner, { favorite: true })).map((row) => row.id)).toEqual([child.id]);
    expect((await repository.listAssets(owner, { favorite: false })).map((row) => row.id)).toEqual([parent.id]);
    expect(await repository.deleteAsset(other, parent.id)).toBeNull();
    expect((await repository.deleteAsset(owner, parent.id))?.artifactId).toBe("artifact:art12345");
    expect((await repository.getAsset(owner, child.id))?.parentAssetId).toBeNull();
    await expect(repository.createAsset({ ...asset, mimeType: "image/svg+xml" as never })).rejects.toThrow();
  });

  it("keeps a carousel's pages together in page order, unique per page (migration 0464, Design plan stage 4)", async () => {
    const page = { ownerUserId: other, paneId: "pane:design-c", requestId: null, artifactId: "artifact:carousel1", formatId: "square", width: 1080, height: 1080, mimeType: "image/png" as const,
      engine: "TEMPLATE" as const, model: null, label: null, prompt: null, templateId: "carousel-slide" as const, params: null, brandKitId: null, parentAssetId: null,
      description: null, madeBy: null, checks: null, pinned: true, groupId: "dgroup:carousel1", groupIndex: 1 };
    const second = await repository.createAsset(page);
    const single = await repository.createAsset({ ...page, artifactId: "artifact:single01", templateId: "event" as const, groupId: null, groupIndex: null });
    const first = await repository.createAsset({ ...page, artifactId: "artifact:carousel0", groupIndex: 0 });
    expect(first).toMatchObject({ groupId: "dgroup:carousel1", groupIndex: 0 });
    // The group sorts by its newest page, then its pages in order.
    expect((await repository.listAssets(other, { paneId: "pane:design-c" })).map((row) => row.id)).toEqual([first.id, second.id, single.id]);
    await expect(repository.createAsset({ ...page, artifactId: "artifact:carousel9" })).rejects.toThrow();
    await expect(repository.createAsset({ ...page, artifactId: "artifact:carousel8", groupIndex: null })).rejects.toThrow();
  });

  it("appends the activity feed newest first per pane and request", async () => {
    await repository.createEvent({ ownerUserId: owner, paneId: "pane:design-a", requestId: "dreq:feed1234", assetId: null, type: "REQUEST_TAKEN", message: "Taken", payload: {} });
    await repository.createEvent({ ownerUserId: owner, paneId: "pane:design-a", requestId: "dreq:feed1234", assetId: null, type: "DELIVERED", message: "Delivered", payload: { assets: 1 } });
    expect((await repository.listEvents(owner, { requestId: "dreq:feed1234", limit: 10 })).map((row) => row.type)).toEqual(["DELIVERED", "REQUEST_TAKEN"]);
    expect(await repository.listEvents(other, { paneId: "pane:design-a", limit: 10 })).toEqual([]);
  });

  it("keeps one Whiteboard and one Page document per pane, saved only over the version the writer read", async () => {
    expect(await repository.getDocument(owner, "pane:design-doc", "WHITEBOARD")).toBeNull();
    const first = await repository.saveDocument(owner, "pane:design-doc", "WHITEBOARD", { elements: [{ id: "a" }], files: {} }, null);
    expect(first.conflict).toBe(false);
    expect(first.document.id).toMatch(/^ddoc:/);
    expect((await repository.getDocument(owner, "pane:design-doc", "WHITEBOARD"))).toEqual(first.document);
    expect(await repository.getDocument(owner, "pane:design-doc", "PAGE")).toBeNull();
    expect(await repository.getDocument(other, "pane:design-doc", "WHITEBOARD")).toBeNull();
    // Two saves over the same version: the second window gets the stored board back, nothing is overwritten.
    const second = await repository.saveDocument(owner, "pane:design-doc", "WHITEBOARD", { elements: [{ id: "b" }] }, first.document.updatedAt);
    expect(second.conflict).toBe(false);
    expect(second.document.updatedAt > first.document.updatedAt).toBe(true);
    expect(second.document.id).toBe(first.document.id);
    const stale = await repository.saveDocument(owner, "pane:design-doc", "WHITEBOARD", { elements: [{ id: "c" }] }, first.document.updatedAt);
    expect(stale).toEqual({ document: second.document, conflict: true });
    expect((await repository.saveDocument(owner, "pane:design-doc", "WHITEBOARD", { elements: [] }, null)).conflict).toBe(true);
    await expect(repository.saveDocument(other, "pane:design-doc", "WHITEBOARD", { elements: [] }, second.document.updatedAt)).rejects.toThrow(/another owner/);
    await expect(pool.query("INSERT INTO design_documents(id, owner_user_id, pane_id, kind, data) VALUES ('ddoc:badkind1', $1, 'pane:x', 'SLIDES', '{}')", [owner])).rejects.toThrow();
  });
});
