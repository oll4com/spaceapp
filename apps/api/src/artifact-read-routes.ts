import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from "fastify";
import type { FileHandle } from "node:fs/promises";
import { parse } from "node:path";
import { z } from "zod";
import { idSchema, isAgentFileArtifact, listArtifactsQuerySchema } from "@space/contracts";
import { SpaceNotFoundError, type SpaceStore } from "@space/runtime";
import { artifactFilename, localArtifactFilePath } from "./artifact-storage.js";
import { openWorkspacePath, descriptorPath } from "./workspace-filesystem.js";
import { applyFileResponsePolicy } from "./file-response-policy.js";
import { agentFilePreviewKind, readAgentFileTextPreview, renderAgentFileDocxPreview } from "./cli-agent-files.js";
import { sendApiError } from "./http-errors.js";
import { classifyAttachment, readBufferText } from "./attachment-readers.js";
import { imageDimensions, readPngText } from "./design/images.js";
import { imageThumbnail } from "./image-thumbnail.js";

const idParamSchema = z.object({ id: idSchema });

/** A file's bytes, or the one range a player asks for (`Range: bytes=a-b`); the stream closes the handle. */
export async function sendBytes(request: FastifyRequest, reply: FastifyReply, handle: FileHandle, size: number) {
  reply.header("accept-ranges", "bytes");
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ""));
  // A resumed download sends If-Range with the validator it saw; a mismatch gets the whole file (RFC 9110 13.1.5).
  const ifRange = request.headers["if-range"];
  const rangeValid = !ifRange || ifRange === reply.getHeader("etag") || ifRange === reply.getHeader("last-modified");
  if (range && rangeValid && size > 0 && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start > end || start >= size) {
      await handle.close();
      return reply.code(416).header("content-range", `bytes */${size}`).send();
    }
    reply.code(206).header("content-range", `bytes ${start}-${end}/${size}`).header("content-length", String(end - start + 1));
    return reply.send(handle.createReadStream({ start, end }));
  }
  reply.header("content-length", String(size));
  return reply.send(handle.createReadStream());
}
/** Images up to the Design pane's limit are read for their size and embedded metadata; larger files answer the record only. */
const METADATA_READ_MAX_BYTES = 25 * 1024 * 1024;

/** Read-only artifact domain. Authentication and request/error policies remain
 * owned by the composition root; registration does not create service timers. */
export function registerArtifactReadRoutes(app: FastifyInstance, options: {
  store: Pick<SpaceStore, "listArtifactsPage" | "getArtifact" | "listRooms">;
  artifactRoot: string;
  routeOptions: Pick<RouteShorthandOptions, "config">;
  /** The document reader behind `?text=1` (tests give their own: the reader's worker is built JavaScript). */
  readText?: typeof readBufferText;
}) {
  const { store, artifactRoot, routeOptions } = options;
  app.get("/api/artifacts", routeOptions, async (request) => {
    const page = listArtifactsQuerySchema.parse(request.query);
    // A USER lists only artifacts of their own rooms (a roomId or paneId in the query is checked centrally).
    const owned = request.user?.role === "USER" ? (await store.listRooms(request.user.id)).map((room) => room.id) : undefined;
    // Paged in the database: every page used to load (and map) every matching row (API overload 10/11).
    const { data, totalItems } = await store.listArtifactsPage(page, owned);
    return {
      data,
      pagination: { page: page.page, pageSize: page.pageSize, totalItems, totalPages: Math.ceil(totalItems / page.pageSize) }
    };
  });
  app.get("/api/artifacts/:id/file", routeOptions, async (request, reply) => {
    const params = idParamSchema.parse(request.params);
    const artifact = await store.getArtifact(params.id);
    if (artifact.deletedAt) {
      throw new SpaceNotFoundError(`Artifact ${artifact.id} was not found.`);
    }
    const filePath = localArtifactFilePath({ artifactRoot, artifact });
    const handle = await openWorkspacePath(artifactRoot, filePath);
    try {
      const fileStat = await handle.stat();
      const filename = artifactFilename(artifact);
      applyFileResponsePolicy(reply, artifact.mimeType, filename);
      // An artifact's bytes never change: images (CLI photo thumbnails and viewer) and the Media dock's video tiles (PROBLEMS Π6: 153 ranges, 124 MB) reuse the browser cache.
      // format: mime
      if (/^(image|video|audio)\//i.test(artifact.mimeType)) {
        reply.header("cache-control", "private, max-age=86400, stale-while-revalidate=604800");
      }
      // A player scrubs a video or a track with byte ranges (the Video pane's Studio and Library).
      return await sendBytes(request, reply, handle, fileStat.size);
    } catch (error) { await handle.close(); throw error; }
  });
  // What the Details dialog shows (Agent Files and the Design pane) and a Needs you card's studio link (its pane; the owned-resource guard
  // already limits a USER to the artifact's room): the record, an image's measured size and the metadata a
  // PNG carries inside (a design's description and who made it, `spaceapp:design`).
  app.get("/api/artifacts/:id/metadata", routeOptions, async (request) => {
    const params = idParamSchema.parse(request.params);
    const artifact = await store.getArtifact(params.id);
    if (artifact.deletedAt) {
      throw new SpaceNotFoundError(`Artifact ${artifact.id} was not found.`);
    }
    let image: { width: number; height: number } | null = null;
    let embedded: Record<string, string> = {};
    if (artifact.mimeType.toLowerCase().startsWith("image/") && artifact.byteSize <= METADATA_READ_MAX_BYTES) {
      const handle = await openWorkspacePath(artifactRoot, localArtifactFilePath({ artifactRoot, artifact }));
      try {
        const bytes = await handle.readFile();
        image = imageDimensions(bytes);
        embedded = readPngText(bytes);
      } finally { await handle.close(); }
    }
    let design: Record<string, unknown> | null;
    try {
      const parsed: unknown = embedded["spaceapp:design"] ? JSON.parse(embedded["spaceapp:design"]) : null;
      design = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch { design = null; }
    return {
      artifact: { id: artifact.id, filename: artifactFilename(artifact), mimeType: artifact.mimeType, byteSize: artifact.byteSize, sha256: artifact.sha256,
        createdAt: artifact.createdAt, roomId: artifact.roomId, paneId: artifact.paneId, metadata: artifact.metadata },
      image, embedded, design
    };
  });
  // A plain browser download (the Agent Files dock): streamed, uncompressed so its length and byte ranges are the file's, and
  // resumable after a phone's dropped connection (Chrome resumes with Range + If-Range on the ETag; operator 13/11, 69 MB APK).
  app.get("/api/artifacts/:id/download", { ...routeOptions, compress: false }, async (request, reply) => {
    const params = idParamSchema.parse(request.params);
    const artifact = await store.getArtifact(params.id);
    if (artifact.deletedAt || !isAgentFileArtifact(artifact)) {
      throw new SpaceNotFoundError(`Agent File ${artifact.id} was not found.`);
    }
    const filePath = localArtifactFilePath({ artifactRoot, artifact });
    const handle = await openWorkspacePath(artifactRoot, filePath);
    try {
      const fileStat = await handle.stat();
      const filename = artifactFilename(artifact);
      applyFileResponsePolicy(reply, artifact.mimeType, filename, true);
      reply.header("etag", `"${artifact.sha256.toLowerCase()}"`).header("last-modified", fileStat.mtime.toUTCString());
      return await sendBytes(request, reply, handle, fileStat.size);
    } catch (error) { await handle.close(); throw error; }
  });
  app.get("/api/artifacts/:id/preview", routeOptions, async (request, reply) => {
    const params = idParamSchema.parse(request.params);
    const artifact = await store.getArtifact(params.id);
    if (artifact.deletedAt || !isAgentFileArtifact(artifact)) {
      throw new SpaceNotFoundError(`Agent File ${artifact.id} was not found.`);
    }
    const filePath = localArtifactFilePath({ artifactRoot, artifact });
    const handle = await openWorkspacePath(artifactRoot, filePath);
    let streaming = false;
    try {
      const previewKind = agentFilePreviewKind(artifact);
      // The opened file as a path another process or library reads, never the name resolved a second time.
      const openedPath = `/proc/${process.pid}/fd/${handle.fd}`;
      // The Files and Shared lists' tiles: a small JPEG or an error the tile shows as its icon, never the whole file.
      if ((request.query as { thumb?: unknown }).thumb === "1") {
        const thumbnail = previewKind === "IMAGE" ? await imageThumbnail(handle, openedPath, () => reply.raw.destroyed) : null;
        if (!thumbnail) return sendApiError(reply, 422, "THUMBNAIL_UNAVAILABLE", "No thumbnail can be made of this file. Preview and download remain available.");
        applyFileResponsePolicy(reply, "image/jpeg", `${parse(artifactFilename(artifact)).name}.jpg`);
        return reply.header("cache-control", "private, max-age=86400, stale-while-revalidate=604800").send(thumbnail);
      }
      const fileStat = await handle.stat();
      applyFileResponsePolicy(reply, artifact.mimeType, artifactFilename(artifact));
      if (previewKind === "IMAGE") {
        reply.header("cache-control", "private, max-age=86400, stale-while-revalidate=604800");
      } else {
        reply.header("cache-control", "private, no-store");
      }
      // An HTML file runs as a page (operator nous_msg:709c40fa: a rating form showed as source), whole, under its own CSP sandbox: an
      // opaque origin that never reaches Space's origin, cookies or API, even opened outside the viewer's sandboxed frame. Its own
      // response, not srcdoc: a srcdoc page inherits the app's CSP (`script-src 'self'`), which blocks the page's inline scripts.
      // Plan pmNfryW0N_6D step 2: the Nous app draws no Office page, so `?text=1` gives a Word, Excel or PowerPoint file's text to read in the app.
      const filename = artifactFilename(artifact);
      if ((request.query as { text?: unknown }).text === "1" && ["DOCX", "XLSX", "PPTX"].includes(classifyAttachment(artifact.mimeType, filename))) {
        const read = await (options.readText ?? readBufferText)(await handle.readFile(), filename, artifact.mimeType, { maxChars: 200_000 });
        return reply.type("text/plain; charset=utf-8").send(read.text);
      }
      if (previewKind === "TEXT" && (request.query as { view?: unknown }).view === "page" && /\.html?$/i.test(artifactFilename(artifact))) {
        reply
          .type("text/html; charset=utf-8")
          .header("content-disposition", "inline")
          .header("content-security-policy", "sandbox allow-scripts allow-forms allow-downloads allow-modals; frame-ancestors 'self'; base-uri 'none'");
        streaming = true;
        return await sendBytes(request, reply, handle, fileStat.size);
      }
      if (previewKind === "TEXT") {
        const preview = await readAgentFileTextPreview(descriptorPath(handle));
        reply
          .type("text/plain; charset=utf-8")
          .header("x-space-preview-truncated", preview.truncated ? "true" : "false");
        return reply.send(preview.content);
      }
      if (previewKind === "DOCX") {
        try {
          const html = await renderAgentFileDocxPreview(openedPath);
          reply
            .type("text/html; charset=utf-8")
            .header("content-disposition", "inline")
            .header(
              "content-security-policy",
              "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox"
            );
          return reply.send(html);
        } catch (error) {
          request.log.info(
            {
              artifactId: artifact.id,
              errorCode: error instanceof Error ? (error as NodeJS.ErrnoException).code ?? error.name : "UNKNOWN"
            },
            "Agent File DOCX preview unavailable"
          );
          return sendApiError(reply, 422, "PREVIEW_UNAVAILABLE", "This DOCX could not be rendered safely. Download remains available.");
        }
      }
      if (previewKind === "IMAGE" || previewKind === "VIDEO" || previewKind === "AUDIO" || previewKind === "PDF") {
        reply.type(artifact.mimeType);
        streaming = true;
        // Byte ranges, so a long video plays and seeks without loading all of it first.
        return await sendBytes(request, reply, handle, fileStat.size);
      }
      return sendApiError(reply, 415, "PREVIEW_UNSUPPORTED", "Preview is not available for this file type. Download remains available.");
    } finally { if (!streaming) await handle.close(); }
  });
}
