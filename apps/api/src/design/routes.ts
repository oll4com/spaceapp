import type {} from "../request-context.js";
import { readFile } from "node:fs/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  designCarouselSlidesSchema, DESIGN_ASSET_DESCRIPTION_MAX, DESIGN_FONTS, DESIGN_IMAGE_ENGINES, DESIGN_NETWORKS, DESIGN_REQUEST_OPEN_STATUSES, DESIGN_REQUEST_STATUSES, DESIGN_TABS, designAssetIdSchema, designBrandKitIdSchema, designBrandKitInputSchema, designFormatRefSchema,
  designPaneMetadataSchema, designRequestCreateSchema, designRequestIdSchema, designTemplateIdSchema, designTemplateParamsSchema, type DesignAssetMadeBy, type Pane
} from "@space/contracts";
import type { DesignDocumentKind } from "@space/db";
import { SpaceConflictError, SpaceNotFoundError, type SpaceStore } from "@space/runtime";
import { readStagedUpload, withStagedUploads } from "../multipart-upload.js";
import { DESIGN_EXPORT_KINDS } from "./export.js";
import type { DesignService } from "./service.js";

export interface DesignRouteDependencies {
  store: Pick<SpaceStore, "getPane">;
  routeOptions: Record<string, unknown>;
  /** Resolves the signed-in owner; throws the API's 401 error when absent. */
  authenticatedOwner(request: FastifyRequest): Promise<string>;
  assertPaneAccess(request: FastifyRequest, pane: Pane): Promise<void>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  audit(request: FastifyRequest, action: string, targetId: string | null, metadata?: Record<string, unknown>): Promise<void>;
  /** Where uploads are staged and stored (the artifact root). */
  artifactRoot: string;
}

const paneIdSchema = z.string().regex(/^pane:[A-Za-z0-9_-]{6,80}$/);
// Not strict: the request and asset routes carry their id next to the pane id.
const paneParamsSchema = z.object({ id: paneIdSchema });
const requestParamsSchema = z.object({ id: paneIdSchema, requestId: designRequestIdSchema }).strict();
const assetParamsSchema = z.object({ id: paneIdSchema, assetId: designAssetIdSchema }).strict();
const kitParamsSchema = z.object({ id: designBrandKitIdSchema }).strict();
const fontsDir = new URL("../../../../scripts/design-templates/fonts/", import.meta.url);
const fontParamsSchema = z.object({ file: z.enum(DESIGN_FONTS.map((font) => font.file) as [string, ...string[]]) }).strict();
const artifactId = z.string().regex(/^artifact:[A-Za-z0-9_-]{6,80}$/);
const params = designTemplateParamsSchema;
/** What a design shows, with its exact text; the agent routes require it on uploads. */
export const designDescriptionSchema = z.string().trim().min(1).max(DESIGN_ASSET_DESCRIPTION_MAX);
const OPERATOR_MADE_BY: DesignAssetMadeBy = { by: "OPERATOR", runtimeId: null, model: null };
// A page of the pane's library and requests (18/12: 216 assets and 92 requests every 20 s made the pane lag); its "Load earlier" asks for more pages, other callers get every row.
export const DESIGN_PANE_PAGE = 50;
const pagesSchema = z.coerce.number().int().min(1).optional();

export const designRenderBodySchema = z.object({
  templateId: designTemplateIdSchema,
  slides: designCarouselSlidesSchema.optional(),
  formatId: designFormatRefSchema,
  params: params.optional(),
  backgroundAssetId: designAssetIdSchema.nullable().optional(),
  screenshotArtifactId: artifactId.nullable().optional(),
  brandKitId: designBrandKitIdSchema.nullable().optional(),
  output: z.enum(["png", "jpeg", "webp"]).optional(),
  /** A PNG with a see-through page (a logo to place on anything); templates with no background picture. */
  transparent: z.boolean().optional(),
  requestId: designRequestIdSchema.nullable().optional(),
  label: z.string().trim().min(1).max(200).nullable().optional(),
  description: designDescriptionSchema.nullable().optional()
}).strict();
/** The preview takes the render's text, template, format and brand kit fields, and never an image asset. */
export const designPreviewBodySchema = designRenderBodySchema.pick({ templateId: true, formatId: true, params: true, brandKitId: true }).strict();
export const designGenerateBodySchema = z.object({
  engine: z.enum(DESIGN_IMAGE_ENGINES).exclude(["TEMPLATE"]),
  prompt: z.string().trim().min(1).max(4000),
  formatId: designFormatRefSchema,
  referenceArtifactIds: z.array(artifactId).max(3).optional(),
  requestId: designRequestIdSchema.nullable().optional(),
  label: z.string().trim().min(1).max(200).nullable().optional(),
  description: designDescriptionSchema.nullable().optional()
}).strict();
/** `prompt` changes the design as the words say; `imageSize` makes the same picture bigger. One of them at least (the service checks). */
export const designEditBodySchema = z.object({
  prompt: z.string().trim().min(1).max(4000).optional(),
  imageSize: z.enum(["2K", "4K"]).optional(),
  removeBackground: z.boolean().optional(),
  requestId: designRequestIdSchema.nullable().optional(),
  description: designDescriptionSchema.nullable().optional()
}).strict();
export const designVariantsBodySchema = z.object({
  formatIds: z.array(designFormatRefSchema).optional(),
  params: params.optional(),
  requestId: designRequestIdSchema.nullable().optional()
}).strict();
export const designAssetQuerySchema = z.object({
  network: z.enum(DESIGN_NETWORKS).optional(),
  formatId: designFormatRefSchema.optional(),
  brandKitId: designBrandKitIdSchema.optional(),
  requestId: designRequestIdSchema.optional(),
  /** Words to find in a design's label, description, prompt and text, ranked by relevance (rankByWords). */
  q: z.string().trim().max(2000).optional(),
  favorite: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  limit: z.coerce.number().int().min(1).optional()
}).strict();
/**
 * Technical bound of one Whiteboard or Page builder document (its JSON): pasted images ride inside as base64. The web checks the same
 * number first (DESIGN_DOCUMENT_MAX_BYTES in whiteboard-store.ts); the route body may be twice that so this message, not a bare 413, answers.
 */
export const DESIGN_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
const documentParamsSchema = z.object({ id: paneIdSchema, kind: z.enum(["whiteboard", "page"]).transform((kind) => kind.toUpperCase() as DesignDocumentKind) }).strict();
const documentBodySchema = z.object({ data: z.record(z.string(), z.unknown()), baseUpdatedAt: z.string().datetime({ offset: true }).nullable() }).strict();
const deliverBodySchema = z.object({ assetIds: z.array(designAssetIdSchema).optional(), message: z.string().trim().max(2000).nullable().optional() }).strict();

/** Operator routes of the Design pane: settings and view, the Studio's render and generate, the library, requests and brand kits. */
export function registerDesignRoutes(app: FastifyInstance, service: DesignService, deps: DesignRouteDependencies): void {
  const { routeOptions, parseBody, parseQuery } = deps;

  async function paneOf(request: FastifyRequest): Promise<{ owner: string; pane: Pane }> {
    const owner = await deps.authenticatedOwner(request);
    const params = parseQuery(paneParamsSchema, request.params);
    const pane = await deps.store.getPane(params.id);
    await deps.assertPaneAccess(request, pane);
    if (pane.mode !== "DESIGN") throw new SpaceConflictError("This belongs to a Design pane.");
    return { owner, pane };
  }

  app.get("/api/design/formats", routeOptions, async (request) => {
    await deps.authenticatedOwner(request);
    return { formats: service.formats() };
  });

  // The brand kit editor's font samples; only DESIGN_FONTS files, never a path from the request.
  app.get("/api/design/fonts/:file", routeOptions, async (request, reply) => {
    await deps.authenticatedOwner(request);
    const { file } = parseQuery(fontParamsSchema, request.params);
    return reply.header("content-type", file.endsWith(".ttf") ? "font/ttf" : "font/woff2").header("cache-control", "private, max-age=31536000, immutable")
      .send(await readFile(new URL(file, fontsDir)));
  });

  app.get("/api/panes/:id/design/settings", routeOptions, async (request) => {
    const { pane } = await paneOf(request);
    return { metadata: service.metadata(pane) };
  });
  app.put("/api/panes/:id/design/settings", routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const metadata = await service.updateSettings(owner, pane, parseBody(designPaneMetadataSchema, request.body ?? {}));
    await deps.audit(request, "design.settings.update", pane.id, { requestAutonomy: metadata.settings.requestAutonomy, paused: metadata.settings.paused, defaultEngine: metadata.settings.defaultEngine });
    return { metadata };
  });
  app.put("/api/panes/:id/design/view", routeOptions, async (request) => {
    const { pane } = await paneOf(request);
    const input = parseBody(z.object({
      tab: z.enum(DESIGN_TABS).nullable().default(null), requestId: designRequestIdSchema.nullable().default(null),
      assetId: designAssetIdSchema.nullable().default(null), formatId: designFormatRefSchema.nullable().default(null)
    }).strict(), request.body ?? {});
    return { view: await service.updateView(pane, input) };
  });

  // ---- the Whiteboard and Page builder, kept in Space (the browser keeps its own copy too) ---------
  app.get("/api/panes/:id/design/documents/:kind", routeOptions, async (request) => {
    const { kind } = parseQuery(documentParamsSchema, request.params);
    const { owner, pane } = await paneOf(request);
    return { document: await service.document(owner, pane.id, kind) };
  });
  // No audit row: the tabs save on their own every few seconds while the operator draws.
  app.put("/api/panes/:id/design/documents/:kind", { ...routeOptions, bodyLimit: 2 * DESIGN_DOCUMENT_MAX_BYTES }, async (request) => {
    const { kind } = parseQuery(documentParamsSchema, request.params);
    const { owner, pane } = await paneOf(request);
    const input = parseBody(documentBodySchema, request.body ?? {});
    const bytes = Buffer.byteLength(JSON.stringify(input.data));
    if (bytes > DESIGN_DOCUMENT_MAX_BYTES) {
      throw new SpaceConflictError(`This ${kind === "PAGE" ? "page" : "board"} is ${(bytes / 1024 / 1024).toFixed(1)} MB; Space keeps at most ${DESIGN_DOCUMENT_MAX_BYTES / 1024 / 1024} MB per ${kind === "PAGE" ? "page" : "board"}. Put large images in Media and remove them here; this browser still keeps its own copy.`);
    }
    return service.saveDocument(owner, pane.id, kind, input.data, input.baseUpdatedAt ? new Date(input.baseUpdatedAt).toISOString() : null);
  });

  // ---- the Studio -------------------------------------------------------------------------------
  app.post("/api/panes/:id/design/render", routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const input = parseBody(designRenderBodySchema, request.body ?? {});
    const result = await service.renderResult(owner, pane, { ...input, madeBy: OPERATOR_MADE_BY });
    await deps.audit(request, "design.render", result.asset.id, { templateId: input.templateId, formatId: input.formatId });
    return result;
  });
  // The live preview: PUT keeps the pane's latest document, GET serves it to the Studio's frame as its own sandboxed page (an
  // opaque origin, no network; only the renderer's fit script runs, by hash), as artifact-read-routes.ts serves HTML files.
  app.put("/api/panes/:id/design/preview", routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    await service.preview(owner, pane, parseBody(designPreviewBodySchema, request.body ?? {}));
    return { ok: true };
  });
  app.get("/api/panes/:id/design/preview", routeOptions, async (request, reply) => {
    const { pane } = await paneOf(request);
    const preview = service.latestPreview(pane);
    if (!preview) throw new SpaceNotFoundError("No preview yet.");
    return reply.type("text/html; charset=utf-8").header("cache-control", "private, no-store").header("x-content-type-options", "nosniff")
      .header("content-security-policy", `sandbox allow-scripts; default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src ${preview.scriptHash ? `'${preview.scriptHash}'` : "'none'"}; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`)
      .send(preview.html);
  });
  app.post("/api/panes/:id/design/generate", routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const input = parseBody(designGenerateBodySchema, request.body ?? {});
    const generated = await service.generateImage(owner, pane, { ...input, madeBy: OPERATOR_MADE_BY, traceId: request.id });
    await deps.audit(request, "design.generate", generated.asset.id, { engine: input.engine, formatId: input.formatId, model: generated.asset.model });
    return generated;
  });

  // ---- the library ------------------------------------------------------------------------------
  app.get("/api/panes/:id/design/assets", routeOptions, async (request) => {
    const { owner } = await paneOf(request);
    const { pages, ...query } = parseQuery(designAssetQuerySchema.extend({ pages: pagesSchema }), request.query ?? {});
    if (!pages) return { assets: await service.listAssets(owner, query) };
    const count = pages * DESIGN_PANE_PAGE, assets = await service.listAssets(owner, { ...query, limit: count + 1 });
    return { assets: assets.slice(0, count), hasMore: assets.length > count };
  });
  // A cropped or annotated version made in the Studio (or any image the operator adds): typed by its bytes, never its name.
  app.post("/api/panes/:id/design/assets", routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const fields: Record<string, string> = {};
    const asset = await withStagedUploads(request, deps.artifactRoot, { maxFiles: 1, fileBytes: 25 * 1024 * 1024, fields: 5, onField: (name, value) => { if (typeof value === "string") fields[name] = value; } },
      async (uploads) => {
        const input = parseBody(z.object({ formatId: designFormatRefSchema, label: z.string().trim().min(1).max(200).optional(), parentAssetId: designAssetIdSchema.optional(),
          requestId: designRequestIdSchema.optional(), description: designDescriptionSchema.optional() }).strict(), fields);
        return service.saveAsset(owner, pane, { bytes: await readStagedUpload(deps.artifactRoot, uploads[0]!), formatId: input.formatId, engine: "UPLOAD", label: input.label ?? null,
          parentAssetId: input.parentAssetId ?? null, requestId: input.requestId ?? null, description: input.description ?? null, madeBy: OPERATOR_MADE_BY });
      });
    await deps.audit(request, "design.asset.upload", asset.id, { formatId: asset.formatId, mimeType: asset.mimeType });
    return { asset };
  });
  app.post("/api/panes/:id/design/assets/:assetId/variants", routeOptions, async (request) => {
    const params = parseQuery(assetParamsSchema, request.params);
    const { owner, pane } = await paneOf(request);
    const assets = await service.variants(owner, pane, params.assetId, { ...parseBody(designVariantsBodySchema, request.body ?? {}), madeBy: OPERATOR_MADE_BY });
    await deps.audit(request, "design.variants", params.assetId, { count: assets.length });
    return { assets };
  });
  // "Edit with words" and "Make bigger": one image generation each, saved as a new version of the design.
  app.post("/api/panes/:id/design/assets/:assetId/edit", routeOptions, async (request) => {
    const params = parseQuery(assetParamsSchema, request.params);
    const { owner, pane } = await paneOf(request);
    const input = parseBody(designEditBodySchema, request.body ?? {});
    const edited = await service.editImage(owner, pane, params.assetId, { ...input, madeBy: OPERATOR_MADE_BY, traceId: request.id });
    await deps.audit(request, "design.asset.edit", edited.asset.id, { parentAssetId: params.assetId, imageSize: input.imageSize ?? null, model: edited.asset.model });
    return edited;
  });
  // The Export menu: a download drawn from the design's template and text, never a new asset.
  app.get("/api/panes/:id/design/assets/:assetId/export", routeOptions, async (request, reply) => {
    const params = parseQuery(assetParamsSchema, request.params);
    const { owner, pane } = await paneOf(request);
    const { format } = parseQuery(z.object({ format: z.enum(DESIGN_EXPORT_KINDS) }).strict(), request.query ?? {});
    const file = await service.exportAsset(owner, pane, params.assetId, format);
    await deps.audit(request, "design.asset.export", params.assetId, { format });
    return reply.type(file.mimeType).header("cache-control", "private, no-store").header("x-content-type-options", "nosniff")
      .header("content-disposition", `attachment; filename="${file.filename}"`).send(file.bytes);
  });
  app.patch("/api/panes/:id/design/assets/:assetId", routeOptions, async (request) => {
    const params = parseQuery(assetParamsSchema, request.params);
    const { owner } = await paneOf(request);
    const { favorite } = parseBody(z.object({ favorite: z.boolean() }).strict(), request.body ?? {});
    const asset = await service.setFavorite(owner, params.assetId, favorite);
    await deps.audit(request, "design.asset.favorite", params.assetId, { favorite });
    return { asset };
  });
  app.delete("/api/panes/:id/design/assets/:assetId", routeOptions, async (request) => {
    const params = parseQuery(assetParamsSchema, request.params);
    const { owner } = await paneOf(request);
    await service.deleteAsset(owner, params.assetId);
    await deps.audit(request, "design.asset.delete", params.assetId);
    return { deleted: true };
  });

  // ---- requests ---------------------------------------------------------------------------------
  app.get("/api/panes/:id/design/requests", routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const query = parseQuery(z.object({ status: z.enum(DESIGN_REQUEST_STATUSES).optional(), limit: z.coerce.number().int().min(1).optional(), pages: pagesSchema }).strict(), request.query ?? {});
    // This pane's requests and the ones no Design pane has taken yet.
    const requests = (await service.listRequests(owner, { status: query.status ? [query.status] : undefined, limit: query.limit }))
      .filter((entry) => entry.designPaneId === pane.id || entry.designPaneId === null);
    if (!query.pages) return { requests };
    // Open requests past the page still wait on the operator (badge, questions, approvals); they are older, so appending keeps newest first.
    const page = requests.filter((entry, index) => index < query.pages! * DESIGN_PANE_PAGE || DESIGN_REQUEST_OPEN_STATUSES.includes(entry.status));
    return { requests: page, hasMore: requests.length > page.length };
  });
  app.post("/api/panes/:id/design/requests", routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const input = parseBody(designRequestCreateSchema, request.body ?? {});
    const created = await service.createRequest(owner, { kind: "OPERATOR", roomId: pane.roomId, label: "You" }, { ...input, designPaneId: input.designPaneId ?? pane.id });
    await deps.audit(request, "design.request.create", created.request.id, { formats: created.request.formatIds });
    return created;
  });
  app.get("/api/panes/:id/design/requests/:requestId", routeOptions, async (request) => {
    const params = parseQuery(requestParamsSchema, request.params);
    const { owner } = await paneOf(request);
    return { ...(await service.request(owner, params.requestId)), events: await service.events(owner, { requestId: params.requestId }) };
  });
  for (const action of ["approve", "deliver"] as const) {
    app.post(`/api/panes/:id/design/requests/:requestId/${action}`, routeOptions, async (request) => {
      const params = parseQuery(requestParamsSchema, request.params);
      const { owner } = await paneOf(request);
      const delivered = await service.approve(owner, params.requestId, parseBody(deliverBodySchema, request.body ?? {}));
      await deps.audit(request, `design.request.${action}`, params.requestId, { assets: delivered.assets.length });
      return delivered;
    });
  }
  app.post("/api/panes/:id/design/requests/:requestId/cancel", routeOptions, async (request) => {
    const params = parseQuery(requestParamsSchema, request.params);
    const { owner } = await paneOf(request);
    const cancelled = await service.cancel(owner, params.requestId, "you");
    await deps.audit(request, "design.request.cancel", params.requestId);
    return cancelled;
  });
  app.post("/api/panes/:id/design/requests/:requestId/answer", routeOptions, async (request) => {
    const params = parseQuery(requestParamsSchema, request.params);
    const { owner } = await paneOf(request);
    const answered = await service.answer(owner, params.requestId, parseBody(z.object({ answer: z.string().trim().min(1).max(2000) }).strict(), request.body ?? {}).answer);
    await deps.audit(request, "design.request.answer", params.requestId);
    return answered;
  });
  app.get("/api/panes/:id/design/events", routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const query = parseQuery(z.object({ limit: z.coerce.number().int().min(1).optional() }).strict(), request.query ?? {});
    return { events: await service.events(owner, { paneId: pane.id, limit: query.limit }) };
  });

  // A request from another pane the operator works in (Marketing Copilot's "Make graphic"), routed to their Design pane.
  app.post("/api/design/requests", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const input = parseBody(designRequestCreateSchema.extend({ fromPaneId: paneIdSchema }).strict(), request.body ?? {});
    const { fromPaneId, ...create } = input;
    const from = await deps.store.getPane(fromPaneId);
    await deps.assertPaneAccess(request, from);
    const created = await service.createRequest(owner, { kind: "OPERATOR", paneId: from.id, roomId: from.roomId, label: `You, from ${from.title}`.slice(0, 120) }, create);
    await deps.audit(request, "design.request.create", created.request.id, { fromPaneId: from.id, formats: created.request.formatIds, callback: created.request.callback?.kind ?? null });
    return created;
  });

  // ---- brand kits -------------------------------------------------------------------------------
  app.get("/api/design/brand-kits", routeOptions, async (request) => ({ brandKits: await service.brandKits(await deps.authenticatedOwner(request)) }));
  app.post("/api/design/brand-kits", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const kit = await service.createBrandKit(owner, parseBody(designBrandKitInputSchema, request.body ?? {}));
    await deps.audit(request, "design.brand_kit.create", kit.id, { name: kit.name });
    return { brandKit: kit };
  });
  app.put("/api/design/brand-kits/:id", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const params = parseQuery(kitParamsSchema, request.params);
    const kit = await service.updateBrandKit(owner, params.id, parseBody(designBrandKitInputSchema.partial().strict(), request.body ?? {}));
    await deps.audit(request, "design.brand_kit.update", kit.id, { name: kit.name });
    return { brandKit: kit };
  });
  app.delete("/api/design/brand-kits/:id", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const params = parseQuery(kitParamsSchema, request.params);
    await service.deleteBrandKit(owner, params.id);
    await deps.audit(request, "design.brand_kit.delete", params.id);
    return { deleted: true };
  });
}
