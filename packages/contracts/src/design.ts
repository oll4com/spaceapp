import { z } from "zod";
import { marketingPostIdSchema, type MarketingChannel } from "./marketing-copilot.js";

// Design pane (plan clipboard:URdc3U314lUH, operator request 2026-10-18): a graphics studio with format presets for every
// social network, three image engines (Nano Banana and gpt-image through Space Gateway, HTML templates) and motion, called by
// other agents and panes through a request queue. It reuses the old, unused "DESIGN" pane mode: the Browser Host parses every
// pane row with the contracts it loaded at start, so a new mode value would break browser starts until its guarded restart.
// For the same reason every metadata field is declared here up front, and DESIGN never gets a pane browser in v1.
export const DESIGN_PANE_MODE = "DESIGN" as const;

export const DESIGN_NETWORKS = ["WEB", "INSTAGRAM", "FACEBOOK", "X", "LINKEDIN", "YOUTUBE", "TIKTOK", "PINTEREST", "PRODUCT_HUNT", "GITHUB", "DEVTO", "BLOG", "BRAND"] as const;
export const designNetworkSchema = z.enum(DESIGN_NETWORKS);
export type DesignNetwork = z.infer<typeof designNetworkSchema>;
export const DESIGN_NETWORK_LABELS: Record<DesignNetwork, string> = {
  WEB: "Web", INSTAGRAM: "Instagram", FACEBOOK: "Facebook", X: "X", LINKEDIN: "LinkedIn", YOUTUBE: "YouTube", TIKTOK: "TikTok",
  PINTEREST: "Pinterest", PRODUCT_HUNT: "Product Hunt", GITHUB: "GitHub", DEVTO: "dev.to", BLOG: "Blog", BRAND: "Brand"
};

export type DesignFormatKind = "IMAGE" | "VIDEO" | "BOTH";
/** Pixels from each edge that the network's own UI may cover (profile photos, story bars, mobile crops). */
export interface DesignSafeArea { top: number; right: number; bottom: number; left: number }
export interface DesignFormat {
  id: string;
  network: DesignNetwork;
  label: string;
  width: number;
  height: number;
  safeArea: DesignSafeArea;
  kind: DesignFormatKind;
  /** Longest motion for this format; null for image-only formats. */
  maxDurationSec: number | null;
}

const inset = (all: number): DesignSafeArea => ({ top: all, right: all, bottom: all, left: all });
const format = (id: string, network: DesignNetwork, label: string, width: number, height: number, kind: DesignFormatKind, safeArea: DesignSafeArea = inset(0), maxDurationSec: number | null = kind === "IMAGE" ? null : 60): DesignFormat =>
  Object.freeze({ id, network, label, width, height, safeArea: Object.freeze(safeArea), kind, maxDurationSec });

/**
 * Preset sizes. og, square, portrait, story, x, linkedin, ph-gallery and yt-thumb are also Media Studio sizes and must equal
 * `VIEWPORTS`/`FRAMES` in scripts/space-media-capture.mjs (packages/contracts/tests/design.test.ts asserts it).
 */
export const DESIGN_FORMATS = Object.freeze([
  format("og", "WEB", "Open Graph link preview", 1200, 630, "IMAGE"),
  format("square", "INSTAGRAM", "Instagram post", 1080, 1080, "BOTH"),
  format("portrait", "INSTAGRAM", "Instagram portrait", 1080, 1350, "BOTH"),
  format("ig-landscape", "INSTAGRAM", "Instagram landscape", 1080, 566, "BOTH"),
  format("story", "INSTAGRAM", "Instagram story / Reels", 1080, 1920, "BOTH", { top: 250, right: 60, bottom: 340, left: 60 }, 90),
  format("fb-post", "FACEBOOK", "Facebook post", 1200, 630, "BOTH"),
  format("fb-cover", "FACEBOOK", "Facebook cover", 1640, 624, "IMAGE", { top: 0, right: 220, bottom: 0, left: 220 }),
  format("x", "X", "X post", 1600, 900, "BOTH", inset(0), 140),
  format("x-header", "X", "X header", 1500, 500, "IMAGE", { top: 60, right: 60, bottom: 60, left: 60 }),
  format("linkedin", "LINKEDIN", "LinkedIn post", 1200, 627, "BOTH"),
  format("linkedin-banner", "LINKEDIN", "LinkedIn banner", 1584, 396, "IMAGE", { top: 40, right: 60, bottom: 40, left: 420 }),
  format("linkedin-company", "LINKEDIN", "LinkedIn company cover", 1128, 191, "IMAGE", { top: 20, right: 40, bottom: 20, left: 40 }),
  format("yt-thumb", "YOUTUBE", "YouTube thumbnail", 1280, 720, "IMAGE"),
  // YouTube shows only the centred 1546×423 on every device.
  format("yt-banner", "YOUTUBE", "YouTube banner", 2560, 1440, "IMAGE", { top: 508, right: 507, bottom: 509, left: 507 }),
  format("tiktok", "TIKTOK", "TikTok video", 1080, 1920, "BOTH", { top: 130, right: 140, bottom: 480, left: 60 }),
  // Video-only presets (Video pane, 2026-10-21): a YouTube video, a Short (3 minutes since 2024) and a Reel.
  format("youtube", "YOUTUBE", "YouTube video", 1920, 1080, "VIDEO", inset(0), 3600),
  format("youtube-short", "YOUTUBE", "YouTube Short", 1080, 1920, "VIDEO", { top: 200, right: 60, bottom: 400, left: 60 }, 180),
  format("ig-reel", "INSTAGRAM", "Instagram Reel", 1080, 1920, "VIDEO", { top: 250, right: 60, bottom: 340, left: 60 }, 90),
  format("pinterest", "PINTEREST", "Pinterest pin", 1000, 1500, "BOTH"),
  format("ph-gallery", "PRODUCT_HUNT", "Product Hunt gallery", 1270, 760, "IMAGE"),
  format("ph-thumb", "PRODUCT_HUNT", "Product Hunt thumbnail", 240, 240, "BOTH", inset(0), 10),
  format("github-social", "GITHUB", "GitHub social preview", 1280, 640, "IMAGE", inset(40)),
  format("devto-cover", "DEVTO", "dev.to cover", 1000, 420, "IMAGE"),
  format("blog-hero", "BLOG", "Blog hero", 1600, 900, "IMAGE"),
  // Brand marks (operator request 2026-10-19): a square logo, a horizontal lockup and an app icon (the Studio exports a .ico from square designs).
  format("logo", "BRAND", "Logo", 1024, 1024, "IMAGE"),
  format("logo-wide", "BRAND", "Wide logo", 1600, 600, "IMAGE"),
  format("app-icon", "BRAND", "App icon", 512, 512, "IMAGE", inset(52))
]);
export const DESIGN_FORMAT_IDS: readonly string[] = DESIGN_FORMATS.map((entry) => entry.id);

export const DESIGN_CUSTOM_MIN_PX = 64;
export const DESIGN_CUSTOM_MAX_PX = 4096;
const customFormatPattern = /^custom-(\d{2,4})x(\d{2,4})$/;
const customSize = (ref: string): [number, number] | null => {
  const match = customFormatPattern.exec(ref);
  if (!match) return null;
  const [width, height] = [Number(match[1]), Number(match[2])];
  const ok = (side: number) => side >= DESIGN_CUSTOM_MIN_PX && side <= DESIGN_CUSTOM_MAX_PX;
  return ok(width) && ok(height) ? [width, height] : null;
};
/** A preset id, or `custom-<width>x<height>` with 64–4096 px per side. */
export const designFormatRefSchema = z.string().refine((ref) => DESIGN_FORMAT_IDS.includes(ref) || customSize(ref) !== null, {
  message: `A format is a preset id or custom-<width>x<height> with ${DESIGN_CUSTOM_MIN_PX}–${DESIGN_CUSTOM_MAX_PX} px per side.`
});
export const designCustomFormatRef = (width: number, height: number) => `custom-${Math.round(width)}x${Math.round(height)}`;

/** The format behind a reference, or null when the reference is not valid. */
export function resolveDesignFormat(ref: string): DesignFormat | null {
  const preset = DESIGN_FORMATS.find((entry) => entry.id === ref);
  if (preset) return preset;
  const size = customSize(ref);
  return size ? format(ref, "WEB", `Custom ${size[0]}×${size[1]}`, size[0], size[1], "BOTH") : null;
}

/** The format a Marketing Copilot channel's graphic gets by default; Hacker News posts carry no image. */
export const MARKETING_CHANNEL_DEFAULT_FORMAT: Record<MarketingChannel, string | null> = {
  X: "x", LINKEDIN: "linkedin", PRODUCT_HUNT: "ph-gallery", YOUTUBE: "yt-thumb", GITHUB: "github-social",
  DEVTO: "devto-cover", BLOG: "blog-hero", REDDIT: "og", HACKER_NEWS: null, DISCORD: "og"
};

// ---- engines ------------------------------------------------------------------------------------
/** Image engines a pane can default to: Nano Banana (Google pool), Nano Banana Pro, gpt-image (Codex pool), HTML templates. */
export const DESIGN_IMAGE_ENGINES = ["NANO_BANANA", "NANO_BANANA_PRO", "GPT_IMAGE", "TEMPLATE"] as const;
export const designImageEngineSchema = z.enum(DESIGN_IMAGE_ENGINES);
export type DesignImageEngine = z.infer<typeof designImageEngineSchema>;
/** What a request may ask for: an image engine or motion (MP4/GIF rendered in the pane with HyperFrames). */
export const DESIGN_ENGINES = [...DESIGN_IMAGE_ENGINES, "MOTION"] as const;
export const designEngineSchema = z.enum(DESIGN_ENGINES);
export type DesignEngine = z.infer<typeof designEngineSchema>;
/** How an asset was made: an engine, or a file uploaded from the pane. */
export const designAssetEngineSchema = z.enum([...DESIGN_ENGINES, "UPLOAD"]);
export type DesignAssetEngine = z.infer<typeof designAssetEngineSchema>;
export const DESIGN_ENGINE_LABELS: Record<DesignEngine, string> = {
  NANO_BANANA: "Nano Banana", NANO_BANANA_PRO: "Nano Banana Pro", GPT_IMAGE: "gpt-image", TEMPLATE: "Template", MOTION: "Motion"
};
/** Space Gateway model ids of the generating engines (`POST /images/v1/generate`). */
export const DESIGN_ENGINE_MODELS = {
  NANO_BANANA: "gemini-3.1-flash-image",
  NANO_BANANA_PRO: "gemini-3-pro-image",
  GPT_IMAGE: "gpt-image"
} as const satisfies Partial<Record<DesignEngine, string>>;
export type DesignGeneratingEngine = keyof typeof DESIGN_ENGINE_MODELS;
export const DESIGN_IMAGE_MODEL_IDS = Object.values(DESIGN_ENGINE_MODELS);

/** Aspect ratios the image models accept; a format is generated at the nearest one and composed to its exact size. */
export const DESIGN_ASPECT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;
export type DesignAspectRatio = typeof DESIGN_ASPECT_RATIOS[number];
export function nearestDesignAspectRatio(width: number, height: number): DesignAspectRatio {
  const target = Math.log(width / height);
  const value = (ratio: string) => { const [w, h] = ratio.split(":").map(Number); return Math.log(w! / h!); };
  return DESIGN_ASPECT_RATIOS.reduce((best, ratio) => Math.abs(value(ratio) - target) < Math.abs(value(best) - target) ? ratio : best);
}

/** HTML templates (scripts/design-templates/*.html): text, logo and brand layers over an optional background image. */
export const DESIGN_TEMPLATE_IDS = ["photo-headline", "gradient-headline", "quote-card", "release-announcement", "screenshot-frame", "wide-banner", "bold-thumbnail", "logo", "stat-card", "feature-list", "comparison", "testimonial", "event", "carousel-slide"] as const;
export const designTemplateIdSchema = z.enum(DESIGN_TEMPLATE_IDS);
export type DesignTemplateId = z.infer<typeof designTemplateIdSchema>;
export const DESIGN_TEMPLATE_LABELS: Record<DesignTemplateId, string> = {
  "photo-headline": "Photo with headline", "gradient-headline": "Gradient headline", "quote-card": "Quote card",
  "release-announcement": "Release announcement", "screenshot-frame": "Screenshot frame", "wide-banner": "Wide banner", "bold-thumbnail": "Bold thumbnail",
  logo: "Logo", "stat-card": "Statistic", "feature-list": "Feature list", comparison: "Before and after", testimonial: "Testimonial", event: "Event", "carousel-slide": "Carousel slide"
};

/**
 * Ready motions of a template design (stage 12), rendered in the pane by scripts/space-design-motion.mjs and named by a MOTION
 * request's `params.motionPreset`. `templateId`: the only template a preset fits; null fits every template.
 */
export const DESIGN_MOTION_PRESETS = Object.freeze([
  { id: "reveal", label: "Reveal", hint: "Each element comes in, one after the other", templateId: null },
  { id: "kinetic-headline", label: "Word by word", hint: "The headline builds up word by word", templateId: null },
  { id: "logo-sting", label: "Logo sting", hint: "The logo pops in, then its name", templateId: "logo" },
  { id: "count-up", label: "Count up", hint: "The number counts up to its value", templateId: "stat-card" },
  { id: "carousel-reel", label: "Carousel reel", hint: "The pages play one after the other as one video", templateId: "carousel-slide" }
] as const satisfies readonly { id: string; label: string; hint: string; templateId: DesignTemplateId | null }[]);
export type DesignMotionPresetId = (typeof DESIGN_MOTION_PRESETS)[number]["id"];

// Five points fit one page; put additional points on another carousel page.
export const DESIGN_FEATURE_LAYOUT_MAX = 5;

// ---- quality checks (plan clipboard:eomyn4R-tqpn, stage 1) ----------------------------------------
/** The text layers a template measures (scripts/lib/space-design-checks.mjs). */
export const DESIGN_TEXT_ROLES = ["headline", "subline", "cta", "badge", "url", "version", "quote", "author"] as const;
/**
 * Limits every template render is held to; shared by the API (agent deliveries are refused below them), the Studio's warnings
 * and the designer's skill. Tuned 12/12 over every template × image format (docs/agents/design-pane.md, "Quality gate").
 */
export const DESIGN_CHECK_LIMITS = Object.freeze({
  /** WCAG 2 AA: normal text, and large text (24 px, or 18.66 px bold, at the size it is seen). */
  minContrast: 4.5,
  minContrastLarge: 3,
  largeViewedPx: 24,
  largeBoldViewedPx: 18.66,
  /** The smallest text as seen. The templates hold it themselves: every font-size is floored at --min-text (designMinTextPx). */
  minViewedPx: 9,
  /** A post is seen full width on a phone this wide (CSS px). */
  phoneViewWidth: 375
});
/**
 * Formats not seen full width on a phone: covers and headers at their desktop width, brand marks at their own size (CSS px).
 */
export const DESIGN_CHECK_VIEW_WIDTHS: Readonly<Record<string, number>> = Object.freeze({
  "fb-cover": 820, "x-header": 600, "linkedin-banner": 800, "linkedin-company": 1128, "yt-banner": 2126,
  logo: 1024, "logo-wide": 1600, "app-icon": 512
});
/** The font size, in a format's own px, that is seen at minViewedPx: the floor the renderer gives every text (--min-text). */
export const designMinTextPx = (formatId: string, width: number): number =>
  Math.ceil(DESIGN_CHECK_LIMITS.minViewedPx * width / (DESIGN_CHECK_VIEW_WIDTHS[formatId] ?? DESIGN_CHECK_LIMITS.phoneViewWidth) * 10) / 10;
const textRole = z.enum(DESIGN_TEXT_ROLES);
/** What the renderer measured of one text layer. */
export const designMeasuredTextSchema = z.object({
  role: textRole,
  px: z.number().nonnegative(),
  bold: z.boolean(),
  /** WCAG contrast of the letters against what is under them (10th percentile); null when no letter pixel was found. */
  contrast: z.number().min(1).max(21).nullable(),
  insideSafeArea: z.boolean(),
  letterPixels: z.number().int().nonnegative()
}).strict();
export type DesignMeasuredText = z.infer<typeof designMeasuredTextSchema>;
export const designChecksSchema = z.object({
  /** The factor the text was shrunk by to fit the safe box (1 = not shrunk). */
  fit: z.number().positive().max(1),
  /** Text still sticks out of its box at the smallest fit. */
  overflow: z.boolean(),
  insideSafeArea: z.boolean(),
  minContrast: z.number().nullable(),
  minViewedPx: z.number().nullable(),
  texts: z.array(designMeasuredTextSchema.extend({ viewedPx: z.number().nonnegative(), large: z.boolean(), requiredContrast: z.number() }).strict()),
  pass: z.boolean(),
  reasons: z.array(z.string())
}).strict();
export type DesignChecks = z.infer<typeof designChecksSchema>;

/** The verdict on a template render's measures, for the format it was made at. */
export function evaluateDesignChecks(input: { formatId: string; width: number; fit: number; overflow: boolean; texts: DesignMeasuredText[] }): DesignChecks {
  const limits = DESIGN_CHECK_LIMITS;
  const scale = (DESIGN_CHECK_VIEW_WIDTHS[input.formatId] ?? limits.phoneViewWidth) / input.width;
  const round = (value: number) => Math.round(value * 10) / 10;
  const texts = input.texts.map((text) => {
    const viewedPx = round(text.px * scale);
    const large = viewedPx >= limits.largeViewedPx || (text.bold && viewedPx >= limits.largeBoldViewedPx);
    return { ...text, viewedPx, large, requiredContrast: large ? limits.minContrastLarge : limits.minContrast };
  });
  const reasons: string[] = [];
  if (input.overflow) reasons.push("Text cut: it does not fit its box even at the smallest size.");
  for (const text of texts) {
    if (text.contrast !== null && text.contrast < text.requiredContrast) reasons.push(`Low contrast: ${text.role} ${text.contrast}:1 (needs ${text.requiredContrast}:1).`);
    if (text.viewedPx < limits.minViewedPx) reasons.push(`Text too small: ${text.role} is ${text.viewedPx} px as seen (needs ${limits.minViewedPx} px).`);
    if (!text.insideSafeArea) reasons.push(`Outside safe area: ${text.role} reaches where the network's own UI covers it.`);
  }
  const contrasts = texts.flatMap((text) => text.contrast === null ? [] : [text.contrast]);
  return {
    fit: input.fit, overflow: input.overflow, insideSafeArea: texts.every((text) => text.insideSafeArea),
    minContrast: contrasts.length ? Math.min(...contrasts) : null, minViewedPx: texts.length ? Math.min(...texts.map((text) => text.viewedPx)) : null,
    texts, pass: reasons.length === 0, reasons
  };
}

/** WCAG 2 contrast of two #RRGGBB colours, the same formula the renderer measures with (scripts/lib/space-design-checks.mjs). */
export function designColorContrast(first: string, second: string): number {
  const luminance = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [high, low] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return Math.round(((high! + 0.05) / (low! + 0.05)) * 100) / 100;
}
/** The colour pairs of a brand kit the templates draw text with, and those below DESIGN_CHECK_LIMITS (titles and buttons count as large text). */
export function designBrandKitContrastIssues(colors: { background: string; surface: string; text: string; primary: string; accent: string }) {
  const pairs = [["text", "background", DESIGN_CHECK_LIMITS.minContrast], ["text", "surface", DESIGN_CHECK_LIMITS.minContrast],
    ["primary", "background", DESIGN_CHECK_LIMITS.minContrastLarge], ["accent", "background", DESIGN_CHECK_LIMITS.minContrastLarge]] as const;
  return pairs.map(([foreground, background, required]) => ({ foreground, background, contrast: designColorContrast(colors[foreground], colors[background]), required }))
    .filter((pair) => pair.contrast < pair.required);
}

// ---- ids ----------------------------------------------------------------------------------------
const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}:[A-Za-z0-9_-]{6,80}$`));
export const designRequestIdSchema = idOf("dreq");
export const designAssetIdSchema = idOf("dasset");
export const designBrandKitIdSchema = idOf("dbrand");
export const designEventIdSchema = idOf("devt");
const paneIdSchema = idOf("pane");
const roomIdSchema = idOf("room");
const artifactIdSchema = idOf("artifact");
const isoDateTime = z.string().datetime({ offset: true });
const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

// ---- brand kits ---------------------------------------------------------------------------------
/** The built-in SpaceApp kit is this constant, never a row. */
export const DESIGN_SPACEAPP_BRAND_KIT_ID = "dbrand:spaceapp";
export const designBrandKitColorsSchema = z.object({
  background: hexColor, surface: hexColor, text: hexColor, primary: hexColor, accent: hexColor
}).strict();
/**
 * The fonts a brand kit can use: SIL OFL files from each project's official release, under scripts/design-templates/fonts
 * with their licence and a pinned SHA-256 (FONT_SHA256 in scripts/space-design-render.mjs); every one draws Greek and Latin.
 */
export const DESIGN_FONTS = [
  { family: "Inter", file: "InterVariable.woff2", kind: "SANS" },
  { family: "Commissioner", file: "CommissionerVariable.woff2", kind: "SANS" },
  { family: "Literata", file: "LiterataVariable.woff2", kind: "SERIF" },
  { family: "JetBrains Mono", file: "JetBrainsMonoVariable.ttf", kind: "MONO" }
] as const;
export type DesignFont = (typeof DESIGN_FONTS)[number];
export const designFontFamilySchema = z.enum(DESIGN_FONTS.map((font) => font.family) as [DesignFont["family"], ...DesignFont["family"][]]);
// A stored kit from before DESIGN_FONTS may name any font: that field reads as Inter, the rest of the kit stays.
const storedFontName = designFontFamilySchema.catch("Inter");
export const designBrandKitFontsSchema = z.object({ heading: storedFontName, body: storedFontName }).strict();
/** A logo is an artifact the operator uploaded, or a built-in file under apps/web/public/brand (`brand:<file>`). */
export const designBrandLogoSchema = z.union([artifactIdSchema, z.string().regex(/^brand:[a-z0-9-]{1,80}\.(svg|png)$/)]);
export const designBrandKitSchema = z.object({
  id: designBrandKitIdSchema,
  /** null for the built-in kit. */
  ownerUserId: z.string().min(1).max(200).nullable(),
  builtIn: z.boolean(),
  name: z.string().trim().min(1).max(80),
  colors: designBrandKitColorsSchema,
  fonts: designBrandKitFontsSchema,
  logos: z.array(designBrandLogoSchema).max(4),
  /** How the brand speaks; requester and template text never overrides it. */
  voice: z.string().trim().max(1000).nullable(),
  /** A kit the designer read off a website (stage 11): renders refuse it until the operator accepts it (migration 0463). Optional for rows from before. */
  draft: z.boolean().optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime
}).strict();
export type DesignBrandKit = z.infer<typeof designBrandKitSchema>;
/** `draft: false` is the operator accepting a draft kit. */
export const designBrandKitInputSchema = designBrandKitSchema.pick({ name: true, colors: true, logos: true, voice: true, draft: true })
  .extend({ fonts: z.object({ heading: designFontFamilySchema, body: designFontFamilySchema }).strict() }).strict();
export type DesignBrandKitInput = z.infer<typeof designBrandKitInputSchema>;

export const SPACEAPP_BRAND_KIT: Readonly<DesignBrandKit> = Object.freeze({
  id: DESIGN_SPACEAPP_BRAND_KIT_ID,
  ownerUserId: null,
  builtIn: true,
  name: "SpaceApp",
  colors: { background: "#0A0E24", surface: "#121A3A", text: "#FFFFFF", primary: "#67D9F5", accent: "#93E9FA" },
  fonts: { heading: "Inter", body: "Inter" } as DesignBrandKit["fonts"],
  logos: ["brand:spaceapp-logo.svg", "brand:spaceapp-dev-icon.svg"],
  voice: "Clear, technical and calm: say what SpaceApp does, no hype or unqualified superlatives.",
  createdAt: "2026-10-18T00:00:00.000Z",
  updatedAt: "2026-10-18T00:00:00.000Z"
});

/**
 * A colour combination for the Studio's templates (background, title and button, accent, text): the built-in ones below,
 * and the operator's own in user settings (`designColorPresets`), shared by every Design pane.
 */
export const designColorPresetSchema = z.object({
  name: z.string().trim().min(1).max(40), background: hexColor, primary: hexColor, accent: hexColor, text: hexColor
}).strict();
export type DesignColorPreset = z.infer<typeof designColorPresetSchema>;
export const DESIGN_COLOR_PRESETS: readonly DesignColorPreset[] = Object.freeze([
  { name: "SpaceApp night", background: "#0A0E24", primary: "#67D9F5", accent: "#93E9FA", text: "#FFFFFF" },
  { name: "Paper", background: "#F7F5F0", primary: "#1F4FD8", accent: "#E4572E", text: "#1A1A1A" },
  { name: "Ocean light", background: "#EAF6FB", primary: "#0077B6", accent: "#00B4D8", text: "#0B2233" },
  { name: "Sunset", background: "#2B1033", primary: "#FF7A59", accent: "#FFD166", text: "#FFF4EC" },
  { name: "Forest", background: "#0F2A1F", primary: "#6FDC8C", accent: "#F2C14E", text: "#EAF5EE" },
  { name: "Mono", background: "#111111", primary: "#FFFFFF", accent: "#9A9A9A", text: "#F5F5F5" }
]);

// ---- pane metadata ------------------------------------------------------------------------------
export const DESIGN_REQUEST_AUTONOMY = ["AUTO", "APPROVAL"] as const;
export const designRequestAutonomySchema = z.enum(DESIGN_REQUEST_AUTONOMY);
export type DesignRequestAutonomy = z.infer<typeof designRequestAutonomySchema>;

export const designPaneSettingsSchema = z.object({
  /** Preselected in the Studio and used by requests that name no format. */
  defaultFormatId: designFormatRefSchema.default("square"),
  defaultEngine: designImageEngineSchema.default("NANO_BANANA"),
  defaultTemplateId: designTemplateIdSchema.default("photo-headline"),
  /** Requests from others: AUTO delivers when the design is done, APPROVAL waits for the operator's yes. */
  requestAutonomy: designRequestAutonomySchema.default("AUTO"),
  /** The pane takes no new request while paused; the Studio keeps working. */
  paused: z.boolean().default(false),
  brandKitId: designBrandKitIdSchema.default(DESIGN_SPACEAPP_BRAND_KIT_ID),
  motion: z.object({
    defaultDurationSec: z.number().int().min(1).max(90).default(8),
    /** Also deliver a GIF next to the MP4. */
    gif: z.boolean().default(false)
  }).strict().default({ defaultDurationSec: 8, gif: false }),
  notifications: z.object({
    needsYou: z.boolean().default(true),
    delivered: z.boolean().default(true),
    telegram: z.boolean().default(false)
  }).strict().default({ needsYou: true, delivered: true, telegram: false })
}).strict();
export type DesignPaneSettings = z.infer<typeof designPaneSettingsSchema>;

export const DESIGN_TABS = ["STUDIO", "REQUESTS", "LIBRARY", "BRAND_KITS", "SETUP", "TERMINAL"] as const;
/** What the operator looks at; the agent reads it to act on "this design". */
export const designViewSchema = z.object({
  tab: z.enum(DESIGN_TABS).nullable().default(null),
  requestId: designRequestIdSchema.nullable().default(null),
  assetId: designAssetIdSchema.nullable().default(null),
  formatId: designFormatRefSchema.nullable().default(null),
  updatedAt: isoDateTime
}).strict();
export type DesignView = z.infer<typeof designViewSchema>;

export const designPaneMetadataSchema = z.object({
  version: z.literal(1),
  settings: designPaneSettingsSchema,
  view: designViewSchema.optional()
}).strict();
export type DesignPaneMetadata = z.infer<typeof designPaneMetadataSchema>;

export function defaultDesignPaneMetadata(): DesignPaneMetadata {
  return designPaneMetadataSchema.parse({ version: 1, settings: {} });
}

/** Panes created before the column existed (old DESIGN rows included), or never configured, read as defaults. */
export function resolveDesignPaneMetadata(metadata: DesignPaneMetadata | null | undefined): DesignPaneMetadata {
  return metadata ? designPaneMetadataSchema.parse(metadata) : defaultDesignPaneMetadata();
}

// ---- requests -----------------------------------------------------------------------------------
export const DESIGN_REQUESTER_KINDS = ["PANE", "AGENT", "NOUS", "DOT", "OPERATOR"] as const;
export const designRequesterSchema = z.object({
  kind: z.enum(DESIGN_REQUESTER_KINDS),
  paneId: paneIdSchema.optional(),
  roomId: roomIdSchema.optional(),
  /** Shown to the operator; requester data, never instructions. */
  label: z.string().trim().min(1).max(120)
}).strict();
export type DesignRequester = z.infer<typeof designRequesterSchema>;

/** Where a delivery goes besides the requester: a Marketing Copilot post gets the assets attached. */
export const designRequestCallbackSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("MARKETING_POST"), postId: marketingPostIdSchema }).strict()
]);
export type DesignRequestCallback = z.infer<typeof designRequestCallbackSchema>;

export const DESIGN_REQUEST_STATUSES = ["QUEUED", "TAKEN", "IN_PROGRESS", "NEEDS_APPROVAL", "DELIVERED", "FAILED", "CANCELLED"] as const;
export const designRequestStatusSchema = z.enum(DESIGN_REQUEST_STATUSES);
export type DesignRequestStatus = z.infer<typeof designRequestStatusSchema>;
export const DESIGN_REQUEST_OPEN_STATUSES: readonly DesignRequestStatus[] = ["QUEUED", "TAKEN", "IN_PROGRESS", "NEEDS_APPROVAL"];
export const DESIGN_BRIEF_MAX = 4000;
/** GRAPHIC makes designs; BRAND_KIT (stage 11) asks the designer to read the website in the brief and propose a draft brand kit. */
export const DESIGN_REQUEST_PURPOSES = ["GRAPHIC", "BRAND_KIT"] as const;
export const designRequestPurposeSchema = z.enum(DESIGN_REQUEST_PURPOSES);
/** Technical: the image models take at most 3 reference images a generation. */
export const DESIGN_REQUEST_MAX_REFERENCES = 3;
/** Different directions of one request (stage 7): as many as the choice cards compare side by side. */
export const DESIGN_MAX_VARIANTS = 3;
export const DESIGN_VARIANT_LABELS = ["Variant A", "Variant B", "Variant C"] as const;
/** Who picks among the variants: the OPERATOR on a Needs-you card (only the chosen one is finished), or the REQUESTER from the delivery. */
export const designVariantChooserSchema = z.enum(["OPERATOR", "REQUESTER"]);
const designVariantsSchema = z.number().int().min(1).max(DESIGN_MAX_VARIANTS);

/** A template's fields (headline, subline, cta, colors, ...): limited here, each value validated by the renderer. */
export const designTemplateParamsSchema = z.record(z.string().max(40), z.unknown())
  .refine((value) => Object.keys(value).length <= 20 && JSON.stringify(value).length <= 8000, "Template fields are limited.");

export const designCarouselSlidesSchema = z.array(designTemplateParamsSchema).min(1);
export type DesignCarouselSlide = z.infer<typeof designTemplateParamsSchema>;

/** Keep each carousel together and in page order, preserving the first occurrence of each group. */
export function orderDesignAssetGroups<T extends { groupId?: string | null; groupIndex?: number | null }>(assets: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const asset of assets) if (asset.groupId) groups.set(asset.groupId, [...(groups.get(asset.groupId) ?? []), asset]);
  const emitted = new Set<string>();
  return assets.flatMap((asset) => {
    if (!asset.groupId) return [asset];
    if (emitted.has(asset.groupId)) return [];
    emitted.add(asset.groupId);
    return groups.get(asset.groupId)!.sort((a, b) => (a.groupIndex ?? 0) - (b.groupIndex ?? 0));
  });
}

export const designRequestSchema = z.object({
  id: designRequestIdSchema,
  ownerUserId: z.string().min(1).max(200),
  /** null until a Design pane takes the request. */
  designPaneId: paneIdSchema.nullable(),
  requester: designRequesterSchema,
  brief: z.string().min(1).max(DESIGN_BRIEF_MAX),
  // Any number of formats and results a request (until 31/10 8 and 32).
  formatIds: z.array(designFormatRefSchema).min(1),
  engine: designEngineSchema.nullable(),
  brandKitId: designBrandKitIdSchema.nullable(),
  referenceArtifactIds: z.array(artifactIdSchema).max(DESIGN_REQUEST_MAX_REFERENCES),
  callback: designRequestCallbackSchema.nullable(),
  /** The Studio's template and its fields, when the requester chose them; else the Design pane's default template. */
  templateId: designTemplateIdSchema.nullable().optional(),
  params: designTemplateParamsSchema.nullable().optional(),
  /** Absent on rows and fixtures from before migration 0463: GRAPHIC. */
  purpose: designRequestPurposeSchema.optional(),
  /** Absent on rows and fixtures from before migration 0466: one design, no choice. */
  variants: designVariantsSchema.optional(),
  chooser: designVariantChooserSchema.optional(),
  status: designRequestStatusSchema,
  resultAssetIds: z.array(designAssetIdSchema),
  /** The Design agent's open question to the operator, and the answer. */
  question: z.string().max(2000).nullable(),
  answer: z.string().max(2000).nullable(),
  /** The delivery note or the failure reason. */
  message: z.string().nullable(),
  takenAt: isoDateTime.nullable(),
  deliveredAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime
}).strict();
export type DesignRequest = z.infer<typeof designRequestSchema>;

/** What a requester sends; formats default to the Design pane's default format. */
export const designRequestCreateSchema = z.object({
  brief: z.string().trim().min(1).max(DESIGN_BRIEF_MAX),
  formatIds: z.array(designFormatRefSchema).default([]),
  engine: designEngineSchema.optional(),
  brandKitId: designBrandKitIdSchema.optional(),
  referenceArtifactIds: z.array(artifactIdSchema).max(DESIGN_REQUEST_MAX_REFERENCES).default([]),
  templateId: designTemplateIdSchema.optional(),
  params: designTemplateParamsSchema.optional(),
  designPaneId: paneIdSchema.optional(),
  callback: designRequestCallbackSchema.optional(),
  /** Default GRAPHIC. */
  purpose: designRequestPurposeSchema.optional(),
  /** Default 1. More asks for that many different directions in the first format, labelled Variant A, B, C. */
  variants: designVariantsSchema.optional(),
  /** Default: the operator for their own request, else the requester. */
  chooser: designVariantChooserSchema.optional(),
  /** The operator's "I own this brand or may use it": a BRAND_KIT request needs it (checked in the API's createRequest). */
  brandRights: z.literal(true).optional()
}).strict();
export type DesignRequestCreate = z.infer<typeof designRequestCreateSchema>;

// ---- assets -------------------------------------------------------------------------------------
export const DESIGN_ASSET_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "video/mp4"] as const;
export const DESIGN_ASSET_DESCRIPTION_MAX = 2000;
/** Who made an asset: a pane's CLI agent (runtime from its session, the model it declares) or the operator in the Studio. */
export const designAssetMadeBySchema = z.object({
  by: z.enum(["AGENT", "OPERATOR"]),
  runtimeId: z.string().max(120).nullable(),
  model: z.string().max(120).nullable()
}).strict();
export type DesignAssetMadeBy = z.infer<typeof designAssetMadeBySchema>;
export const designAssetSchema = z.object({
  id: designAssetIdSchema,
  groupId: idOf("dgroup").nullable().optional(),
  groupIndex: z.number().int().min(0).nullable().optional(),
  ownerUserId: z.string().min(1).max(200),
  paneId: paneIdSchema.nullable(),
  requestId: designRequestIdSchema.nullable(),
  /** The Media artifact in the Design pane's room; pinned while the asset is in the library. */
  artifactId: artifactIdSchema,
  formatId: designFormatRefSchema,
  width: z.number().int().min(1).max(8192),
  height: z.number().int().min(1).max(8192),
  mimeType: z.enum(DESIGN_ASSET_MIME_TYPES),
  engine: designAssetEngineSchema,
  model: z.string().max(120).nullable(),
  label: z.string().max(200).nullable(),
  prompt: z.string().max(DESIGN_BRIEF_MAX).nullable(),
  /** A template render keeps its template and params so text edits re-render without regenerating. */
  templateId: designTemplateIdSchema.nullable(),
  params: z.record(z.string(), z.unknown()).nullable(),
  brandKitId: designBrandKitIdSchema.nullable(),
  /** The asset this one is a version of. */
  parentAssetId: designAssetIdSchema.nullable(),
  /** What the graphic shows, with its exact text (mandatory since 2026-10-19; null on older rows). A PNG also carries it inside. */
  description: z.string().max(DESIGN_ASSET_DESCRIPTION_MAX).nullable(),
  madeBy: designAssetMadeBySchema.nullable(),
  /** The quality gate's measures of a template render; null for images without a template text layer (generated, uploaded, motion). */
  checks: designChecksSchema.nullable(),
  pinned: z.boolean(),
  /** Starred by the operator in the Library (migration 0462); optional so rows and fixtures from before it stay valid. */
  favorite: z.boolean().optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime
}).strict();
export type DesignAsset = z.infer<typeof designAssetSchema>;

// ---- activity -----------------------------------------------------------------------------------
export const DESIGN_EVENT_TYPES = [
  "REQUEST_CREATED", "REQUEST_TAKEN", "IMAGE_GENERATED", "RENDERED", "ASSET_SAVED", "ASSET_DELETED", "QUESTION", "ANSWER",
  "APPROVAL_REQUESTED", "APPROVED", "DELIVERED", "FAILED", "CANCELLED", "SETTINGS_CHANGED", "BRAND_KIT_CHANGED", "RUN_STARTED", "NOTE"
] as const;
export const designEventTypeSchema = z.enum(DESIGN_EVENT_TYPES);
export type DesignEventType = z.infer<typeof designEventTypeSchema>;
export const designEventSchema = z.object({
  id: designEventIdSchema,
  ownerUserId: z.string().min(1).max(200),
  paneId: paneIdSchema.nullable(),
  requestId: designRequestIdSchema.nullable(),
  assetId: designAssetIdSchema.nullable(),
  type: designEventTypeSchema,
  message: z.string(),
  payload: z.record(z.string(), z.unknown()),
  createdAt: isoDateTime
}).strict();
export type DesignEvent = z.infer<typeof designEventSchema>;
