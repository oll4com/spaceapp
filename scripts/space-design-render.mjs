#!/usr/bin/env node
// Design pane template renderer (plan clipboard:URdc3U314lUH, P3), run by the API (apps/api/src/design/render.ts) with one
// JSON request on stdin:
//   {templateId, width, height, format png|jpeg|webp, quality?, params, imagePaths {background?, screenshot?, logo?}, brandKit?, safeArea?, minTextPx?}
// Every value is validated here: template ids come from the allowlist, text params are length-capped and HTML-escaped,
// colours are hex, image files (paths the API resolved from the owner's artifacts) are checked by type and size and
// inlined as data: URLs. Chrome renders with no script and no network, so a param can never load or run anything.
// Prints {templateId, width, height, format, mimeType, bytes, sha256, fit, overflow, texts, base64}: fit < 1 when the text was shrunk to
// fit the safe box, overflow true when even the smallest step did not fit; texts: each text layer's measures (lib/space-design-checks.mjs).
// `--html` (the Studio's live preview, no Chrome): the same request, prints {html, scriptHash}: the document render would shoot, with
// the shared fit (lib/space-chrome-render.mjs fitExpression) as its only script, and that script's CSP hash.
import { createHash } from "node:crypto";
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { fitExpression, renderHtml, startChrome } from "./lib/space-chrome-render.mjs";
import { measureTexts } from "./lib/space-design-checks.mjs";
import { frameHtml } from "./space-media-capture.mjs";

const templatesDir = join(dirname(fileURLToPath(import.meta.url)), "design-templates");
/**
 * The brand fonts (DESIGN_FONTS in packages/contracts/src/design.ts), each a variable font from its project's official release
 * with its SIL OFL 1.1 licence beside it in design-templates/fonts, pinned by SHA-256:
 * Inter 4.1 web/InterVariable.woff2 (rsms/inter Inter-4.1.zip); Commissioner 1.012 fonts/webfonts/Commissioner[FLAR,VOLM,slnt,wght].woff2
 * (kosbarts/Commissioner Commissioner_1.012.zip sha256 32ce19ee...c46f); Literata 3.103 fonts/webfonts/Literata[opsz,wght].woff2
 * (googlefonts/literata 3.103.zip sha256 f7fb973c...056d); JetBrains Mono 2.304 fonts/variable/JetBrainsMono[wght].ttf
 * (JetBrains/JetBrainsMono JetBrainsMono-2.304.zip sha256 6f6376c6...7bbf; that release has no variable woff2).
 */
export const DESIGN_FONTS = {
  "Inter": { file: "InterVariable.woff2", weight: "100 900", sha256: "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3" },
  "Commissioner": { file: "CommissionerVariable.woff2", weight: "100 900", sha256: "80483f4eb38064f3ce868f07ec32126290a8f19a047086c672ec0065a7c46bef" },
  "Literata": { file: "LiterataVariable.woff2", weight: "200 900", sha256: "5e50643479bee69e0204164602f830502b0db42bbc29da83edc9980df17e34df" },
  "JetBrains Mono": { file: "JetBrainsMonoVariable.ttf", weight: "100 800", sha256: "662a196d58f1183bf2d77428b6d5283fe3f45161ab021bea4036bc98e5cac016" }
};
export const DESIGN_TEMPLATES = ["photo-headline", "gradient-headline", "quote-card", "release-announcement", "screenshot-frame", "wide-banner", "bold-thumbnail", "logo", "stat-card", "feature-list", "comparison", "testimonial", "event", "carousel-slide"];
export const MAX_OUTPUT_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
/** Text params and their length caps. */
const TEXT_PARAMS = { headline: 140, subline: 280, cta: 40, quote: 400, author: 80, badge: 40, version: 24, url: 80, statistic: 32, label: 140, source: 140, beforeTitle: 60, afterTitle: 60, before: 280, after: 280, role: 100, date: 100, location: 140, position: 40, swipe: 40 };
export const DESIGN_FEATURE_LAYOUT_MAX = 5; // Additional points belong on another carousel page.
const COLOR_KEYS = ["background", "surface", "primary", "accent", "text"];
const IMAGE_SLOTS = ["background", "screenshot", "logo"];
const IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" };
/** The built-in SpaceApp kit (SPACEAPP_BRAND_KIT in packages/contracts/src/design.ts), used for anything a brand kit leaves out. */
const DEFAULT_BRAND = { colors: { background: "#0a0e24", surface: "#121a3a", primary: "#67d9f5", accent: "#93e9fa", text: "#ffffff" }, fonts: { heading: "Inter", body: "Inter" } };

const luminance = (hex) => {
  const rgb = hex.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
};
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
const onColor = (bg) => contrast(bg, "#ffffff") >= contrast(bg, "#000000") ? "#ffffff" : "#000000";
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function fail(message) { throw new Error(`Invalid render request: ${message}.`); }
function intIn(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) fail(`${label} must be a whole number from ${min} to ${max}`);
  return value;
}
function onlyKeys(value, allowed, label) {
  if (value === undefined) return {};
  if (!isObject(value)) fail(`${label} must be an object`);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${label}.${key} is not allowed`);
  return value;
}
function color(value, label) {
  if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) fail(`${label} must be a #rrggbb colour`);
  return value.toLowerCase();
}
function fontName(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9 -]{1,60}$/.test(value)) fail(`${label} must be a font family name`);
  // A kit saved before the font list may name a font we do not carry: it draws in Inter, never a silent system font.
  return Object.hasOwn(DESIGN_FONTS, value) ? value : "Inter";
}

/** Checks a whole request; throws on the first problem. */
export function validateRequest(raw) {
  const request = onlyKeys(raw, ["templateId", "width", "height", "format", "quality", "params", "imagePaths", "brandKit", "safeArea", "minTextPx", "scale", "transparent"], "request");
  if (!DESIGN_TEMPLATES.includes(request.templateId)) fail(`templateId must be one of ${DESIGN_TEMPLATES.join(", ")}`);
  const width = intIn(request.width, 64, 4096, "width");
  const height = intIn(request.height, 64, 4096, "height");
  const format = request.format ?? "png";
  if (!["png", "jpeg", "webp", "pdf"].includes(format)) fail("format must be png, jpeg, webp or pdf");
  const scale = request.scale ?? 1;
  if (scale !== 1 && (scale !== 2 || format === "pdf")) fail("scale must be 1, or 2 for an image");
  const transparent = request.transparent ?? false;
  if (typeof transparent !== "boolean") fail("transparent must be true or false");
  // Only what the template draws itself can stand on nothing: a photo or a framed screenshot is the picture.
  if (transparent && (format !== "png" || request.templateId === "screenshot-frame" || request.imagePaths?.background)) fail("transparent needs a png of a template with no background picture");
  const quality = request.quality === undefined ? undefined : intIn(request.quality, 1, 100, "quality");
  const rawParams = onlyKeys(request.params, [...Object.keys(TEXT_PARAMS), "features", "colors", "focalX", "focalY", "overlay"], "params");
  const params = {};
  for (const [key, max] of Object.entries(TEXT_PARAMS)) {
    const value = rawParams[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.length > max) fail(`params.${key} must be text of at most ${max} characters`);
    params[key] = value.trim();
  }
  if (rawParams.features !== undefined) {
    if (!Array.isArray(rawParams.features) || rawParams.features.length > DESIGN_FEATURE_LAYOUT_MAX
      || rawParams.features.some((point) => typeof point !== "string" || point.length > 140)) fail("params.features must contain up to five text points of 140 characters; use another carousel page for more");
    params.features = rawParams.features.map((point) => point.trim()).filter(Boolean);
  }
  const colors = {};
  for (const [key, value] of Object.entries(onlyKeys(rawParams.colors, COLOR_KEYS, "params.colors"))) colors[key] = color(value, `params.colors.${key}`);
  params.colors = colors;
  params.focalX = rawParams.focalX === undefined ? 50 : intIn(rawParams.focalX, 0, 100, "params.focalX");
  params.focalY = rawParams.focalY === undefined ? 50 : intIn(rawParams.focalY, 0, 100, "params.focalY");
  params.overlay = rawParams.overlay === undefined ? 45 : intIn(rawParams.overlay, 0, 90, "params.overlay");
  const imagePaths = {};
  for (const [slot, path] of Object.entries(onlyKeys(request.imagePaths, IMAGE_SLOTS, "imagePaths"))) {
    if (typeof path !== "string" || !isAbsolute(path) || normalize(path) !== path || !IMAGE_TYPES[extname(path).toLowerCase()]) fail(`imagePaths.${slot} must be an absolute image file path`);
    imagePaths[slot] = path;
  }
  const kit = onlyKeys(request.brandKit, ["name", "colors", "fonts"], "brandKit");
  const brand = { colors: { ...DEFAULT_BRAND.colors }, fonts: { ...DEFAULT_BRAND.fonts } };
  for (const [key, value] of Object.entries(onlyKeys(kit.colors, COLOR_KEYS, "brandKit.colors"))) brand.colors[key] = color(value, `brandKit.colors.${key}`);
  for (const [key, value] of Object.entries(onlyKeys(kit.fonts, ["heading", "body"], "brandKit.fonts"))) brand.fonts[key] = fontName(value, `brandKit.fonts.${key}`);
  const safe = onlyKeys(request.safeArea, ["top", "right", "bottom", "left"], "safeArea");
  const safeArea = Object.fromEntries(["top", "right", "bottom", "left"].map((side) => [side, safe[side] === undefined ? 0
    : intIn(safe[side], 0, Math.floor((side === "top" || side === "bottom" ? height : width) / 2) - 1, `safeArea.${side}`)]));
  // The smallest font size any text may have (designMinTextPx of the format, sent by the API); 0 leaves the templates' own sizes.
  const minTextPx = request.minTextPx ?? 0;
  if (typeof minTextPx !== "number" || !(minTextPx >= 0 && minTextPx <= height)) fail("minTextPx must be a number from 0 to the height");
  return { templateId: request.templateId, width, height, format, quality, params, imagePaths, brand, safeArea, minTextPx, scale, transparent };
}

/** An image file as a data: URL, after its type (by its first bytes) and size are checked. */
export async function imageDataUrl(path) {
  const info = await lstat(path).catch(() => null);
  if (!info?.isFile() || info.size === 0 || info.size > MAX_IMAGE_BYTES) fail(`${path} is not a readable image of at most 25 MB`);
  const bytes = await readFile(path);
  const type = IMAGE_TYPES[extname(path).toLowerCase()];
  const head = bytes.subarray(0, 12);
  const matches = type === "image/png" ? head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    : type === "image/jpeg" ? head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
      : type === "image/webp" ? head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP"
        : type === "image/gif" ? head.toString("latin1", 0, 4) === "GIF8"
          : /^\s*(<\?xml[^>]*>\s*)?(<!--(?:[^-]|-(?!->))*-->\s*)*<svg[\s>]/i.test(bytes.subarray(0, 4096).toString("utf8"));
  if (!matches) fail(`${path} is not a ${type} file`);
  return `data:${type};base64,${bytes.toString("base64")}`;
}

/** The render Chrome has no brand fonts and no network (Design pane 2026-10-24: headlines came out in DejaVu Sans), so every document carries the ones it uses inline. */
export async function fontFaces(families) {
  const faces = [];
  for (const family of new Set(families)) {
    const { file, weight, sha256 } = DESIGN_FONTS[family];
    const font = await readFile(join(templatesDir, "fonts", file));
    if (createHash("sha256").update(font).digest("hex") !== sha256) throw new Error(`The bundled ${family} font does not match its pinned SHA-256.`);
    const [mime, format] = file.endsWith(".ttf") ? ["font/ttf", "truetype"] : ["font/woff2", "woff2"];
    faces.push(`@font-face{font-family:"${family}";src:url(data:${mime};base64,${font.toString("base64")}) format("${format}");font-weight:${weight};font-style:normal;font-display:block}`);
  }
  return `<style>${faces.join("")}</style>`;
}

/** The document for a validated request: the template with escaped text, the brand's colours, inlined images, and the brand's fonts. */
export async function buildHtml(input) {
  const fontFace = await fontFaces([input.brand.fonts.heading, input.brand.fonts.body]);
  return (await templateHtml(input)).replace('<meta charset="utf-8">', (meta) => `${meta}${fontFace}`);
}

async function templateHtml(input) {
  const images = {};
  for (const [slot, path] of Object.entries(input.imagePaths)) images[slot] = await imageDataUrl(path);
  const { width, height, params, brand, safeArea, minTextPx } = input;
  const colors = { ...brand.colors, ...params.colors };
  const light = luminance(colors.background) > .5;
  const primaryInk = contrast(colors.primary, colors.background) >= 4.5 ? colors.primary : colors.text;
  if (input.templateId === "screenshot-frame") {
    if (!images.screenshot) fail("screenshot-frame needs imagePaths.screenshot");
    const unit = Math.min(width - safeArea.left - safeArea.right, height - safeArea.top - safeArea.bottom) / 100;
    return frameHtml({ size: [width, height], imageDataUrl: images.screenshot, headline: params.headline ?? "", subline: params.subline ?? "", colors })
      .replace("<body>", light ? '<body class="is-light">' : "<body>")
      .replace("</style>", `body{background:${colors.background};padding:${safeArea.top + unit * 6}px ${safeArea.right + unit * 6}px ${safeArea.bottom + unit * 6}px ${safeArea.left + unit * 6}px;gap:${unit * 4}px}
        h1{font-size:${Math.max(minTextPx, unit * 7)}px}p{font-size:${Math.max(minTextPx, unit * 3.6)}px;color:inherit}.text{flex-shrink:0;max-width:100%;gap:${unit * 2}px}.shot{min-height:0}.shot img{border-radius:${unit * 2}px;box-shadow:none}
        @media(min-aspect-ratio:3/1){body{flex-direction:row}.text{flex:1}.shot{flex:1;max-height:100%}}</style>`);
  }

  const headline = params.headline ?? "";
  // CSS cannot fit text to a box: longer headlines start smaller.
  const headlineScale = headline.length <= 20 ? 1 : headline.length <= 40 ? 0.82 : headline.length <= 70 ? 0.66 : 0.52;
  // Sizes follow the safe box (a banner's visible middle), scaled down by --fit when the text still does not fit it.
  const unit = Math.min(width - safeArea.left - safeArea.right, height - safeArea.top - safeArea.bottom) / 100;
  const style = `<style>:root{--w:${width}px;--h:${height}px;--fit:1;--u:calc(${unit}px * var(--fit));--min-text:${minTextPx}px;--bg:${colors.background};--primary:${colors.primary};`
    + `--ink-primary:${primaryInk};--on-primary:${onColor(colors.primary)};--on-accent:${onColor(colors.accent)};--accent:${colors.accent};--surface:${colors.surface};--text:${colors.text};--font-heading:"${brand.fonts.heading}";--font-body:"${brand.fonts.body}";--headline-scale:${headlineScale};`
    + `--focal:${params.focalX}% ${params.focalY}%;--overlay:${params.overlay / 100};--safe-top:${safeArea.top}px;--safe-right:${safeArea.right}px;`
    + `--safe-bottom:${safeArea.bottom}px;--safe-left:${safeArea.left}px;${images.background ? `--bg-image:url("${images.background}");` : ""}}</style>`;
  const base = await readFile(join(templatesDir, "base.css"), "utf8");
  const template = await readFile(join(templatesDir, `${input.templateId}.html`), "utf8");
  const values = {
    features: (params.features ?? []).map((point) => `<li class="t sub">${escapeHtml(point)}</li>`).join(""),
    portrait: input.templateId === "testimonial" && images.background ? `<img class="portrait" src="${images.background}" alt="">` : "",
 ...Object.fromEntries(Object.keys(TEXT_PARAMS).map((key) => [key, escapeHtml(params[key] ?? "")])),
    logo: images.logo ? `<img class="logo" src="${images.logo}" alt="">` : "", screenshot: images.screenshot ? `<img class="screenshot" src="${images.screenshot}" alt="">` : "",
    "has-background": images.background ? "has-background" : "" };
  let body = template.replace(/\{\{([a-zA-Z-]+)\}\}/g, (_match, key) => values[key] ?? "");
  if (light) body = body.replace(/<body(?: class="([^"]*)")?>/, (_m, classes = "") => `<body class="${classes} is-light">`);
  // Transparent: the page colour and the glows that fade into it go; text, logo and buttons stay.
  const clear = input.transparent ? "<style>html,body{background:transparent}.glow,.shade{display:none}</style>" : "";
  return `<!doctype html><html><head><meta charset="utf-8">${style}<style>${base}</style>${clear}</head>${body}</html>`;
}

/** The box text is fitted into; screenshot-frame lays out its own text and is not fitted. */
export const fitSelector = (templateId) => templateId === "screenshot-frame" ? null : ".safe";

/** The live preview: the render's document, which fits its own text once its fonts are in (render does it from DevTools). */
export async function previewHtml(input) {
  const html = await buildHtml(input);
  const selector = fitSelector(input.templateId);
  if (!selector) return { html, scriptHash: null };
  const script = `document.fonts.ready.then(() => ${fitExpression(selector)});`;
  return { html: html.replace(/<\/html>$/, `<script>${script}</script></html>`), scriptHash: `sha256-${createHash("sha256").update(script).digest("base64")}` };
}

/** Renders one validated request in a fresh Chrome profile, removed afterwards. */
export async function render(input) {
  const html = await buildHtml(input);
  const profileDir = await mkdtemp(join(tmpdir(), "design-render-chrome-"));
  let chrome = null;
  try {
    chrome = await startChrome(profileDir);
    const { image, fit, overflow, measured } = await renderHtml(chrome, { html, width: input.width, height: input.height, format: input.format, quality: input.quality, isolated: true,
      fitWithin: fitSelector(input.templateId), measure: (sid) => measureTexts(chrome, sid, input), scale: input.scale, transparent: input.transparent });
    if (image.length > MAX_OUTPUT_BYTES) throw new Error("The rendered image is larger than 25 MB.");
    return { templateId: input.templateId, width: input.width, height: input.height, format: input.format, mimeType: input.format === "pdf" ? "application/pdf" : `image/${input.format}`,
      bytes: image.length, sha256: createHash("sha256").update(image).digest("hex"), fit, overflow, texts: measured, base64: image.toString("base64") };
  } finally {
    await chrome?.close();
    await rm(profileDir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  (async () => {
    const mode = process.argv[2];
    if (!["--stdin", "--html"].includes(mode) || process.argv.length !== 3) throw new Error("Usage: space-design-render.mjs --stdin | --html (request JSON on stdin)");
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const input = validateRequest(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    return mode === "--html" ? previewHtml(input) : render(input);
  })().then((result) => {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  }, (error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
