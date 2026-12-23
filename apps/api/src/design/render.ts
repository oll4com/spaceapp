import { spawn } from "../safe-child-process.js";
import { designMeasuredTextSchema, designMinTextPx, evaluateDesignChecks, type DesignBrandKit, type DesignChecks, type DesignSafeArea, type DesignTemplateId } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";

// The Design template renderer (plan clipboard:URdc3U314lUH, P3); the same path from src/design/ and dist/design/.
const runner = new URL("../../../../scripts/space-design-render.mjs", import.meta.url).pathname;
/** A 25 MB image as base64 inside the renderer's JSON answer. */
const MAX_STDOUT_BYTES = 36 * 1024 * 1024;

export type DesignRenderFormat = "png" | "jpeg" | "webp";

export interface DesignRenderInput {
  templateId: DesignTemplateId;
  /** The format the checks are judged for (a phone's view, or a cover's desktop width). */
  formatId: string;
  width: number;
  height: number;
  /** `pdf` is one page of the design's size with its text as text (an export, never an asset). */
  format?: DesignRenderFormat | "pdf";
  /** 2 shoots twice the pixels of the same layout. */
  scale?: 1 | 2;
  /** A PNG whose page colour is see-through; only a template with no background picture. */
  transparent?: boolean;
  /** JPEG/WebP quality, 1-100. */
  quality?: number;
  /** Checked by the renderer: headline, subline, cta, quote, author, badge, version, url (text), colors {background, surface, primary, accent, text}, focalX, focalY, overlay. */
  params?: Record<string, unknown> | null;
  /** Image files the caller resolved from the owner's artifacts or the built-in brand files: the background photo, a screenshot, the logo. */
  imagePaths?: { background?: string; screenshot?: string; logo?: string };
  brandKit?: Pick<DesignBrandKit, "name" | "colors" | "fonts"> | null;
  safeArea?: DesignSafeArea;
}

export interface DesignRenderResult {
  bytes: Buffer;
  mimeType: `image/${DesignRenderFormat}` | "application/pdf";
  format: DesignRenderFormat | "pdf";
  width: number;
  height: number;
  sha256: string;
  /** The quality gate's measures and verdict (contrast, text size, overflow, safe area). */
  checks: DesignChecks;
}

export interface DesignRendererOptions {
  /** Test seam: runs the renderer (`--stdin` renders, `--html` prints the preview document) with the JSON request on stdin and returns its stdout. */
  run?(request: string, timeoutMs: number, mode?: RenderMode): Promise<string>;
  timeoutMs?: number;
}

type RenderMode = "--stdin" | "--html";

/** Runs the renderer in its own process group so a timeout also ends the Chrome it started. */
function runRender(request: string, timeoutMs: number, mode: RenderMode = "--stdin"): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [runner, mode], { detached: true, stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let size = 0;
    let err = "";
    let failure: string | null = null;
    const kill = (reason: string) => { failure ??= reason; try { process.kill(-child.pid!, "SIGKILL"); } catch { /* already gone */ } };
    const timer = setTimeout(() => kill("The design render timed out."), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_STDOUT_BYTES) { kill("The rendered image is larger than 25 MB."); return; }
      out.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => { err = (err + chunk.toString("utf8")).slice(-600); });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (failure) reject(new SpaceConflictError(failure));
      else if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
      else reject(new SpaceConflictError(`The design render failed: ${err.trim().split("\n").at(-1)?.slice(0, 300) || `exit ${code}`}`));
    });
    child.stdin.end(request);
  });
}

/**
 * Template renders for the Design pane: an HTML template at the exact format size, with no script or network in Chrome.
 * One render at a time per owner; the result is the image itself, which the caller stores as an artifact.
 */
const renderRequest = (input: DesignRenderInput) => JSON.stringify({
  templateId: input.templateId, width: input.width, height: input.height, format: input.format ?? "png", quality: input.quality,
  params: input.params ?? undefined, imagePaths: input.imagePaths,
  brandKit: input.brandKit ? { name: input.brandKit.name, colors: input.brandKit.colors, fonts: input.brandKit.fonts } : undefined,
  safeArea: input.safeArea, minTextPx: designMinTextPx(input.formatId, input.width), scale: input.scale, transparent: input.transparent
});

/** The Studio's live preview: the document a render would shoot (no Chrome, no asset) and the CSP hash of its one script. */
export interface DesignPreview { html: string; scriptHash: string | null }
export type DesignPreviewer = (input: DesignRenderInput) => Promise<DesignPreview>;
export function createDesignPreviewer(options: DesignRendererOptions = {}): DesignPreviewer {
  return async (input) => {
    const report = JSON.parse(await (options.run ?? runRender)(renderRequest(input), options.timeoutMs ?? 20_000, "--html")) as Partial<DesignPreview>;
    if (typeof report.html !== "string" || !report.html.startsWith("<!doctype html>")) throw new SpaceConflictError("The design preview returned no document."); // format: html
    return { html: report.html, scriptHash: typeof report.scriptHash === "string" && /^sha256-[A-Za-z0-9+/=]+$/.test(report.scriptHash) ? report.scriptHash : null };
  };
}

export function createDesignRenderer(options: DesignRendererOptions = {}) {
  const busy = new Set<string>();
  return async (ownerId: string, input: DesignRenderInput): Promise<DesignRenderResult> => {
    if (busy.has(ownerId)) throw new SpaceConflictError("Another design is being rendered; try again in a moment.");
    busy.add(ownerId);
    try {
      const stdout = await (options.run ?? runRender)(renderRequest(input), options.timeoutMs ?? 60_000);
      const report = JSON.parse(stdout) as { templateId?: string; width?: number; height?: number; format?: DesignRenderFormat | "pdf"; sha256?: string; base64?: string; fit?: number; overflow?: boolean; texts?: unknown };
      const bytes = Buffer.from(report.base64 ?? "", "base64");
      if (report.templateId !== input.templateId || report.width !== input.width || report.height !== input.height || !bytes.length || !report.sha256) {
        throw new SpaceConflictError("The design render returned no image of the requested size.");
      }
      const format = report.format ?? "png";
      const checks = evaluateDesignChecks({ formatId: input.formatId, width: report.width, fit: report.fit ?? 1, overflow: report.overflow === true,
        texts: designMeasuredTextSchema.array().parse(report.texts ?? []) });
      return { bytes, mimeType: format === "pdf" ? "application/pdf" : `image/${format}`, format, width: report.width, height: report.height, sha256: report.sha256, checks };
    } finally {
      busy.delete(ownerId);
    }
  };
}
