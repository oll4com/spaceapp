import { mkdir } from "node:fs/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { SpaceStore } from "@space/runtime";
import { sendApiError } from "./http-errors.js";
import { withStagedUploads } from "./multipart-upload.js";
import { PUBLIC_SITE_DEFAULT_DAYS, PUBLIC_SITE_MAX_BYTES, PUBLIC_SITE_MAX_FILES, PublicSiteError, type PublicSitesService } from "./public-sites-service.js";

// deploy/space-publish-site posts here with the pane's Agent Files token (cli-bridge-paths.ts); the owner manages sites with the session routes.
export const cliPublicSitesPath = "/api/cli/public-sites";

export function registerPublicSitesRoutes(app: FastifyInstance, deps: {
  service: PublicSitesService;
  root: string;
  store: Pick<SpaceStore, "getRoom" | "getPaneOwner" | "upsertUser">;
  routeOptions: Record<string, unknown>;
  requireBridge(request: FastifyRequest, reply: FastifyReply): Promise<{ claims: { roomId: string; paneId: string } } | null>;
  audit(request: FastifyRequest, action: string, targetId: string, metadata?: Record<string, unknown>): Promise<void>;
}) {
  const { service } = deps;
  const failed = (reply: FastifyReply, error: unknown) => {
    if (error instanceof PublicSiteError) return sendApiError(reply, error.statusCode, error.code, error.message);
    throw error;
  };
  const owner = async (request: FastifyRequest) => (await deps.store.upsertUser(request.user!)).id;
  const idOf = (request: FastifyRequest) => String((request.params as { id?: unknown }).id ?? "");

  app.post(cliPublicSitesPath, deps.routeOptions, async (request, reply) => {
    const bridge = await deps.requireBridge(request, reply);
    if (!bridge) return reply;
    if (!request.isMultipart()) return sendApiError(reply, 400, "BAD_REQUEST", "Publishing a site must use multipart/form-data.");
    const { roomId, paneId } = bridge.claims;
    const siteOwner = await deps.store.getPaneOwner?.(paneId) ?? (await deps.store.getRoom(roomId)).ownerUserId;
    if (!siteOwner) return sendApiError(reply, 409, "PUBLIC_SITE_NO_OWNER", "This room has no owner to approve a site.");
    const fields: Record<string, string> = {};
    await mkdir(deps.root, { recursive: true, mode: 0o755 });
    try {
      // The staging folder is under the sites root, so filing the uploads is a rename on the same disk.
      return await withStagedUploads(request, deps.root, { maxFiles: PUBLIC_SITE_MAX_FILES, fileBytes: PUBLIC_SITE_MAX_BYTES, fields: 8,
        onField: (name, value) => { if (typeof value === "string") fields[name] = value; } }, async (uploads) => {
        // The CLI sends each path URI-encoded as the file name (multipart keeps only a base name); decoding errors refuse the file.
        const decoded = uploads.map((upload) => { try { return decodeURIComponent(upload.filename); } catch { return upload.filename; } });
        const site = await service.stage({ owner: siteOwner, roomId, paneId, title: fields.title ?? "", request: fields.request ?? "", sourcePath: fields.source ?? "",
          days: fields.expiresDays ? Number(fields.expiresDays) : PUBLIC_SITE_DEFAULT_DAYS,
          uploads: uploads.map((upload, index) => ({ relativePath: decoded[index]!, sourcePath: upload.sourcePath, byteSize: upload.byteSize })) });
        await deps.audit(request, "public_site.stage", site.id, { roomId, paneId, slug: site.slug, fileCount: site.fileCount, byteSize: site.byteSize, decisionId: site.decisionId });
        return { site };
      });
    } catch (error) { return failed(reply, error); }
  });

  app.get("/api/public-sites", deps.routeOptions, async (request) => ({ sites: await service.list(await owner(request)) }));
  app.delete("/api/public-sites/:id", deps.routeOptions, async (request, reply) => {
    try {
      const site = await service.takeDown(await owner(request), idOf(request));
      await deps.audit(request, "public_site.take_down", site.id, { slug: site.slug, status: site.status });
      return { site };
    } catch (error) { return failed(reply, error); }
  });
  app.post("/api/public-sites/:id/extend", deps.routeOptions, async (request, reply) => {
    try {
      const site = await service.extend(await owner(request), idOf(request));
      await deps.audit(request, "public_site.extend", site.id, { expiresAt: site.expiresAt });
      return { site };
    } catch (error) { return failed(reply, error); }
  });
}
