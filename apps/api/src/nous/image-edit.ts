import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { DESIGN_ASPECT_RATIOS, nearestDesignAspectRatio, nousAttachmentIdSchema } from "@space/contracts";
import { SpaceNotFoundError } from "@space/runtime";
import { imageDimensions, sniffDesignMime } from "../design/images.js";
import { gatewayRequestIdHeader } from "../gateway-request-id.js";
import type { NousAttachment } from "@space/contracts";

// Direct photo editing & image generation for Nous (plan clipboard:GtELBRIS29fa, operator order nous_msg:7b01dc3ca11e41749af38b39).
// Calls Space Gateway POST /images/v1/generate (on a Nous Cloud box via its box gateway URL/key, on full SpaceApp via the Design key),
// stores the output as an owner-scoped NousAttachment, and returns it with a preview so the turn auto-links it onto Nous's ANSWER bubble.

export const NOUS_IMAGE_EDIT_MODELS = {
  fast: ["gemini-3.1-flash-image", "gemini-3-pro-image", "gpt-image"],
  high: ["gemini-3-pro-image", "gemini-3.1-flash-image", "gpt-image"]
} as const;

export const nousImageEditArgsSchema = z.object({
  prompt: z.string().trim().min(1).max(8_000).describe("Clear instructions for editing the attached photo(s) or generating a new image (preserve identity, pose, lighting and background when editing a portrait)."),
  attachmentIds: z.array(nousAttachmentIdSchema).min(1).max(3).optional().describe("1 to 3 image attachment ids (nous_file:...) owned by the operator — works on user-uploaded photos and previously edited photos returned by Nous for follow-up edits. Omit to generate a new image from scratch."),
  aspectRatio: z.enum(DESIGN_ASPECT_RATIOS).optional().describe("Output aspect ratio. When omitted and a reference image is given, automatically matches the first reference image's orientation (portrait stays portrait); otherwise 1:1."),
  quality: z.enum(["fast", "high"]).optional().describe("fast (default): quickest turnaround; high: highest fidelity.")
}).strict();

export type NousImageEditArgs = z.infer<typeof nousImageEditArgsSchema>;

export const NOUS_IMAGE_EDIT_DESCRIPTION =
  "Edit 1–3 photos the operator attached (or a photo you edited earlier in this conversation for follow-up changes) or generate a new image directly. "
  + "Give clear visual instructions in prompt, and pass attachmentIds (nous_file:...) when editing existing photos. "
  + "The resulting photo is saved and automatically attached directly to your reply bubble in chat; inspect the returned preview before answering.";

const SUPPORTED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
// Stay safely under Space Gateway's 10 MB base64 reference cap (~7.5 MB raw).
const MAX_REFERENCE_RAW_BYTES = 7 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 50_000;
const FALLBACK_TEXT = /\b(?:quota|rate.?limit|too many requests|unavailable|overloaded|exhausted|no.?account|capacity|not_found|model_not_supported|model_not_allowed|provider_not_allowed|temporarily)\b/i;

export interface NousImageEditConfig {
  nousCloudGatewayUrl?: string | null;
  nousCloudGatewayKeyFile?: string | null;
  gatewayUrl?: string;
  designGatewayKeyFile?: string;
}

// Structural, not imported: attachments.ts and tool-deps.ts reach this module, so importing them back would close a dependency cycle.
type ImageMime = "image/png" | "image/jpeg" | "image/webp";
interface NousImageEditStore {
  file(owner: string, id: string, preview?: boolean): Promise<{ attachment: NousAttachment; path: string }>;
  storeImage(owner: string, input: { filename: string; mimeType: ImageMime; bytes: Buffer; parentId?: string }): Promise<{ attachment: NousAttachment; preview: { data: string; mimeType: string } }>;
}
type NousToolOutcome = { ok: boolean; display: string; result: string; images?: Array<{ data: string; mimeType: string }>; attachmentIds?: string[] };

export interface NousImageEditService {
  edit(owner: string, args: NousImageEditArgs, traceId: string): Promise<NousToolOutcome>;
}

const extensionFor = (mimeType: "image/png" | "image/jpeg" | "image/webp") =>
  mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : "png";

const shouldFallback = (status: number, message: string): boolean => {
  if (status === 400 || status === 401 || status === 422) return false;
  if (status === 429 || status === 404 || status >= 500) return true;
  if (status === 403) return FALLBACK_TEXT.test(message);
  return FALLBACK_TEXT.test(message);
};

async function resolveGateway(config: NousImageEditConfig): Promise<{ url: string; key: string } | null> {
  if (config.nousCloudGatewayUrl && config.nousCloudGatewayKeyFile) {
    const key = (await readFile(config.nousCloudGatewayKeyFile, "utf8").catch(() => "")).trim();
    if (key) return { url: `${config.nousCloudGatewayUrl.replace(/\/v1\/?$/, "").replace(/\/+$/, "")}/images/v1/generate`, key };
  }
  if (config.gatewayUrl && config.designGatewayKeyFile) {
    const key = (await readFile(config.designGatewayKeyFile, "utf8").catch(() => "")).trim();
    if (key) return { url: `${config.gatewayUrl.replace(/\/+$/, "")}/images/v1/generate`, key };
  }
  return null;
}

export function createNousImageEdit(deps: {
  attachments: () => NousImageEditStore | null;
  config: NousImageEditConfig;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): NousImageEditService {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async edit(owner, args, traceId): Promise<NousToolOutcome> {
      const attachments = deps.attachments();
      if (!attachments) return { ok: false, display: "Image editing is unavailable", result: "Chat attachments are not available on this SpaceApp." };
      const gateway = await resolveGateway(deps.config);
      if (!gateway) return { ok: false, display: "Image editing is unavailable", result: "Image editing is not configured on this SpaceApp (no Space Gateway image key is available)." };

      const references: Array<{ mimeType: "image/png" | "image/jpeg" | "image/webp"; base64: string }> = [];
      let firstDims: { width: number; height: number } | null = null;
      for (const id of args.attachmentIds ?? []) {
        let entry: Awaited<ReturnType<NousImageEditStore["file"]>>;
        try {
          entry = await attachments.file(owner, id, false);
        } catch (error) {
          if (error instanceof SpaceNotFoundError) return { ok: false, display: "Photo not found", result: `Attachment ${id} was not found for this user.` };
          throw error;
        }
        if (entry.attachment.kind !== "IMAGE") {
          return { ok: false, display: "Not an image", result: `Attachment ${id} (${entry.attachment.filename}) is a ${entry.attachment.kind.toLowerCase()}, not an image.` };
        }
        let bytes = await readFile(entry.path);
        if (!firstDims) {
          firstDims = entry.attachment.width && entry.attachment.height
            ? { width: entry.attachment.width, height: entry.attachment.height }
            : imageDimensions(bytes);
        }
        // Large phone photos exceeding the gateway's reference limit transparently use the scaled ≤1568px JPEG preview.
        if (bytes.length > MAX_REFERENCE_RAW_BYTES) {
          const preview = await attachments.file(owner, id, true);
          bytes = await readFile(preview.path);
        }
        const mime = sniffDesignMime(bytes);
        if (!mime || !SUPPORTED_IMAGE_MIMES.has(mime)) {
          return { ok: false, display: "Unsupported image format", result: `Attachment ${id} (${entry.attachment.filename}) is not a PNG, JPEG or WebP image.` };
        }
        references.push({ mimeType: mime as "image/png" | "image/jpeg" | "image/webp", base64: bytes.toString("base64") });
      }

      const aspectRatio = args.aspectRatio ?? (firstDims ? nearestDesignAspectRatio(firstDims.width, firstDims.height) : "1:1");
      const models = NOUS_IMAGE_EDIT_MODELS[args.quality ?? "fast"];
      const errors: string[] = [];

      for (const model of models) {
        let response: Response;
        try {
          response = await fetchImpl(gateway.url, {
            method: "POST",
            headers: { authorization: `Bearer ${gateway.key}`, "content-type": "application/json", ...gatewayRequestIdHeader(traceId) },
            body: JSON.stringify({
              model, prompt: args.prompt, aspectRatio,
              ...(model === "gpt-image" ? {} : { imageSize: "1K" }),
              referenceImages: references
            }),
            signal: AbortSignal.timeout(timeoutMs)
          });
        } catch (error) {
          errors.push(`${model}: ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }

        const rawText = await response.text().catch(() => "");
        let body: { images?: Array<{ mimeType?: string; base64?: string }>; model?: string; text?: string | null; error?: { message?: string; code?: string } } | null;
        try { body = JSON.parse(rawText); } catch { body = null; }

        if (!response.ok) {
          const message = body?.error?.message ?? (rawText.slice(0, 240) || `HTTP ${response.status}`);
          const code = body?.error?.code ?? "";
          errors.push(`${model} (${response.status}): ${message}`);
          if (shouldFallback(response.status, `${code} ${message}`)) continue;
          return { ok: false, display: "Image edit failed", result: `Image editing failed (${response.status}): ${message}`.slice(0, 500) };
        }

        const generated = body?.images?.[0];
        const outBytes = Buffer.from(generated?.base64 ?? "", "base64");
        const mimeType = sniffDesignMime(outBytes);
        if (!mimeType || !SUPPORTED_IMAGE_MIMES.has(mimeType)) {
          errors.push(`${model}: Gateway returned no valid image`);
          continue;
        }

        const safeMime = mimeType as "image/png" | "image/jpeg" | "image/webp";
        const shortId = randomBytes(4).toString("hex");
        const filename = `${references.length ? "edited" : "image"}-${shortId}.${extensionFor(safeMime)}`;
        const stored = await attachments.storeImage(owner, { filename, mimeType: safeMime, bytes: outBytes, parentId: args.attachmentIds?.[0] });
        const usedModel = body?.model ?? model;
        const payload = {
          attachmentId: stored.attachment.id,
          filename: stored.attachment.filename,
          width: stored.attachment.width,
          height: stored.attachment.height,
          mimeType: stored.attachment.mimeType,
          model: usedModel,
          ...(body?.text ? { text: body.text } : {})
        };
        return {
          ok: true,
          display: references.length ? "Edited the photo" : "Generated the image",
          result: JSON.stringify(payload),
          images: [stored.preview],
          attachmentIds: [stored.attachment.id]
        };
      }

      return {
        ok: false,
        display: "Image edit failed",
        result: `Image editing could not complete on any model (${errors.join("; ")})`.slice(0, 600)
      };
    }
  };
}
