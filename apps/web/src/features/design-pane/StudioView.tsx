import { CarouselPages, type CarouselPage } from "./CarouselPages.js";
import { extraTemplateParams, TemplateFields } from "./TemplateFields.js";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  orderDesignAssetGroups, DESIGN_BRIEF_MAX, DESIGN_CHECK_LIMITS, DESIGN_MAX_VARIANTS, DESIGN_MOTION_PRESETS, DESIGN_COLOR_PRESETS, DESIGN_ENGINE_LABELS, DESIGN_ENGINES, DESIGN_FORMATS, DESIGN_NETWORK_LABELS, DESIGN_NETWORKS, DESIGN_TEMPLATE_IDS, DESIGN_TEMPLATE_LABELS, designCustomFormatRef, resolveDesignFormat, SPACEAPP_BRAND_KIT,
  type DesignAsset, type DesignChecks, type DesignColorPreset, type DesignBrandKit, type DesignEngine, type DesignPaneSettings, type DesignRequest, type DesignTemplateId, type Pane
} from "@space/contracts";
import { api } from "../../api.js";
import { dispatchArtifactsUpdated } from "../../artifact-events.js";
import { FileInfoDialog } from "../file-info/FileInfoDialog.js";
import { icoFromImage } from "./ico.js";
import { AgentFiles, Copy, Crop, Download, Info, Paperclip, RefreshCw, Send, Trash2 } from "../ui-theme/app-icons.js";
import { DesignSnipEditor } from "./DesignSnipEditor.js";
import { RadioTiles } from "./RadioTiles.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { saveUserSettingDebounced } from "../user-settings/user-settings-save-queue.js";

/** The Agent Files folder "Save to Agent Files" copies a design into (shown as Graphics / Design). */
export const DESIGN_AGENT_FILES_FOLDER = "GRAPHICS/Design";
/** A design's file name for downloads and Agent Files copies. */
export function designAssetFileName(asset: Pick<DesignAsset, "formatId" | "mimeType">): string {
  return `design-${asset.formatId}.${asset.mimeType.split("/")[1]?.replace("jpeg", "jpg") ?? "png"}`;
}

export type Translate = (text: string, vars?: Record<string, string | number>) => string;
/** A format's label in the operator's language ("Custom 800×600" for a custom size); the id itself when it names no format. */
export function designFormatLabel(t: Translate, ref: string): string {
  const format = resolveDesignFormat(ref);
  if (!format) return ref;
  return ref.startsWith("custom-") ? t("Custom {width}×{height}", { width: format.width, height: format.height }) : t(format.label);
}
/** A translated sentence with one name in bold: the sentence is written with `{name}` set to NAME_MARK, the name goes in at its place. */
const NAME_MARK = "\u0001";
const withBoldName = (sentence: string, name: string): ReactNode => {
  const at = sentence.indexOf(NAME_MARK);
  return at < 0 ? sentence : <>{sentence.slice(0, at)}<strong>{name}</strong>{sentence.slice(at + 1)}</>;
};
/** A format tile's picture: a box in the format's aspect ratio, as wide as fits the tile's art row. */
/** A tile picture for each ready motion (DESIGN_MOTION_PRESETS). */
const MOTION_GLYPHS: Record<string, string> = { reveal: "≡", "kinetic-headline": "Aa", "logo-sting": "◎", "count-up": "123", "carousel-reel": "▮▮▮" };
const formatShape = (width: number, height: number) => <span className="dz-tile-shape" style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, calc(var(--dz-art) * ${width} / ${height}))` }} />;
/** A colour tile's picture: the combination's four colours. */
const colorSwatches = (colors: Record<(typeof COLOR_KEYS)[number], string>) => <span className="dz-tile-colors">{COLOR_KEYS.map((key) => <i key={key} style={{ background: colors[key] }} />)}</span>;
const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;

/** The quality gate's warnings on a template render ("Low contrast 2.9:1", "Text too small", "Text cut", "Outside safe area"). */
export function designCheckWarnings(t: Translate, checks: DesignChecks | null): string[] {
  if (!checks || checks.pass) return [];
  const low = checks.texts.filter((text) => text.contrast !== null && text.contrast < text.requiredContrast).map((text) => text.contrast!);
  return [
    ...(low.length ? [t("Low contrast {ratio}:1", { ratio: Math.min(...low) })] : []),
    ...(checks.texts.some((text) => text.viewedPx < DESIGN_CHECK_LIMITS.minViewedPx) ? [t("Text too small")] : []),
    ...(checks.overflow ? [t("Text cut")] : []),
    ...(checks.insideSafeArea ? [] : [t("Outside safe area")])
  ];
}

export interface StudioViewProps {
  pane: Pane;
  settings: DesignPaneSettings;
  assets: DesignAsset[];
  brandKits: DesignBrandKit[];
  /** The request the operator opened from the Requests tab: deliveries go to its requester. */
  request: DesignRequest | null;
  onChanged(): void;
  onClearRequest(): void;
  /** Files for the designer (photos, logos, references) go to its CLI through the terminal's upload. */
  onUploadFiles(): void;
}

interface Fields { headline: string; subline: string; cta: string; primary: string; accent: string; background: string; text: string }
const EMPTY_FIELDS: Fields = { headline: "", subline: "", cta: "", primary: "", accent: "", background: "", text: "" };
/** The colours the templates use; an empty field keeps the brand kit's. */
const COLOR_KEYS = ["primary", "accent", "background", "text"] as const;
const COLOR_LABELS: Record<(typeof COLOR_KEYS)[number], string> = { primary: "Primary colour", accent: "Accent colour", background: "Background colour", text: "Text colour" };
const sameColors = (fields: Fields, preset: DesignColorPreset) => COLOR_KEYS.every((key) => fields[key].toLowerCase() === preset[key].toLowerCase());
const CUSTOM = "custom";
const SENT_FOR_OPTIONS = "Sent to the designer. It shows you three options on a Needs you card; the one you choose is finished and appears in Requests.";
/** The simple Studio's empty state: example briefs that fill the field in one click. */
const EXAMPLE_BRIEFS = [
  "A LinkedIn post announcing our new release, calm and confident",
  "An Instagram story for a weekend sale, bright and friendly",
  "A YouTube thumbnail for a how-to video, bold and easy to read"
];
const PREVIEW_DEBOUNCE_MS = 250;

/** The template fields the renderer accepts: text, and colours only when the operator set them. */
function templateParams(fields: Fields): Record<string, unknown> {
  const colors = Object.fromEntries(COLOR_KEYS.filter((key) => fields[key]).map((key) => [key, fields[key]]));
  return {
    ...(fields.headline.trim() ? { headline: fields.headline.trim() } : {}), ...(fields.subline.trim() ? { subline: fields.subline.trim() } : {}),
    ...(fields.cta.trim() ? { cta: fields.cta.trim() } : {}), ...(Object.keys(colors).length ? { colors } : {})
  };
}

/**
 * The Studio: a brief, a format (tiles grouped by network, or a custom size), an engine, a brand kit and a template with its fields.
 * Templates render at once; an image engine generates the picture and composes it at the exact size; Motion asks this pane's
 * designer. Every result is a pinned Media asset; text edits re-render; "Also make" lays a template out again at each size and asks
 * the designer to remake a picture (never a crop).
 */
export function StudioView({ pane, settings, assets, brandKits, request, onChanged, onClearRequest, onUploadFiles }: StudioViewProps) {
  const language = useUiLanguage();
  const t: Translate = (text, vars) => uiText(language, text, vars);
  const [brief, setBrief] = useState("");
  const [formatId, setFormatId] = useState(settings.defaultFormatId.startsWith("custom-") ? CUSTOM : settings.defaultFormatId);
  const [custom, setCustom] = useState(() => {
    const format = resolveDesignFormat(settings.defaultFormatId);
    return { width: format?.width ?? 1080, height: format?.height ?? 1080 };
  });
  const [engine, setEngine] = useState<DesignEngine>(settings.defaultEngine);
  const [brandKitId, setBrandKitId] = useState(settings.brandKitId);
  const [templateId, setTemplateId] = useState<DesignTemplateId>(settings.defaultTemplateId);
  const [fields, setFields] = useState<Fields>(EMPTY_FIELDS);
  const [extraFields, setExtraFields] = useState<Record<string, string>>({});
  const [pages, setPages] = useState<CarouselPage[]>([{ id: 1, headline: "", subline: "", cta: "" }]);
  const [selectedPage, setSelectedPage] = useState(1);
  const [portraitAssetId, setPortraitAssetId] = useState("");
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [alsoMake, setAlsoMake] = useState<string[]>([]);
  const [motionPreset, setMotionPreset] = useState("reveal");
  const [editWords, setEditWords] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [details, setDetails] = useState(false);
  const [ownColors, setOwnColors] = useState<DesignColorPreset[]>([]);
  // null until the operator's choice is read, so the full Studio never flashes the simple one first.
  const [mode, setMode] = useState<"SIMPLE" | "ADVANCED" | null>(null);
  const simple = mode !== "ADVANCED";
  // The request the simple Studio sent: its first delivered design is shown here when it arrives.
  const [askedId, setAskedId] = useState<string | null>(null);
  // 1, or DESIGN_MAX_VARIANTS directions the designer shows on a Needs-you card for the operator to choose from.
  const [variants, setVariants] = useState(1);
  const [colorsName, setColorsName] = useState("");
  const [safeShown, setSafeShown] = useState(false);
  const [preview, setPreview] = useState<{ src: string; formatId: string } | null>(null);
  // The figure shows the live preview until a design is made or picked, and again at the next edit.
  const [assetShown, setAssetShown] = useState(false);
  const figureRef = useRef<HTMLElement>(null);
  const [figureWidth, setFigureWidth] = useState(0);

  // The operator's own colour combinations and the Studio's mode live in user settings, shared by every Design pane.
  useEffect(() => {
    let live = true;
    api.userSettings().then((saved) => { if (live) { setOwnColors(saved.designColorPresets ?? []); setMode(saved.designStudioMode ?? "SIMPLE"); } })
      .catch(() => { if (live) setMode((current) => current ?? "SIMPLE"); });
    return () => { live = false; };
  }, []);
  const toggleMode = () => {
    const next = simple ? "ADVANCED" : "SIMPLE";
    setMode(next);
    saveUserSettingDebounced("designStudioMode", next);
  };

  // A request opened from the Requests tab fills the brief and its first format.
  useEffect(() => {
    if (!request) return;
    setBrief(request.brief);
    const first = request.formatIds[0];
    if (first) setFormatId(first.startsWith("custom-") ? CUSTOM : first);
    if (first?.startsWith("custom-")) { const format = resolveDesignFormat(first); if (format) setCustom({ width: format.width, height: format.height }); }
    if (request.engine) setEngine(request.engine);
    if (request.brandKitId) setBrandKitId(request.brandKitId);
  }, [request]);

  const formatRef = formatId === CUSTOM ? designCustomFormatRef(custom.width, custom.height) : formatId;
  const format = resolveDesignFormat(formatRef);
  const pageIndex = Math.max(0, pages.findIndex((page) => page.id === selectedPage));
  const params = { ...templateParams(fields), ...extraTemplateParams(extraFields) };
  const previewParams = JSON.stringify(templateId === "carousel-slide" ? { ...params, ...pages[pageIndex], id: undefined,
    position: `${pageIndex + 1} / ${pages.length}`, swipe: pageIndex === 0 && pages.length > 1 ? "Swipe to continue" : "", cta: pageIndex === pages.length - 1 ? pages[pageIndex]!.cta : "" } : params);

  // Live preview (templates only, no asset): one PUT per burst of edits, then the frame loads the document under a new URL.
  useEffect(() => {
    setAssetShown(false);
    // The simple Studio leaves the layout to the designer, so a template preview would show a choice nobody made.
    if (simple || engine !== "TEMPLATE" || !resolveDesignFormat(formatRef)) { setPreview(null); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      api.designPreview(pane.id, { templateId, formatId: formatRef, params: JSON.parse(previewParams) as Record<string, unknown>, brandKitId })
        .then(() => { if (live) setPreview({ src: `${api.designPreviewUrl(pane.id)}?v=${Date.now()}`, formatId: formatRef }); })
        // A template that cannot be previewed (screenshot-frame has no screenshot yet) shows no frame.
        .catch(() => { if (live) setPreview(null); });
    }, PREVIEW_DEBOUNCE_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [pane.id, simple, engine, templateId, formatRef, previewParams, brandKitId]);

  // The frame is laid out at the format's pixels and shrunk to the figure's width.
  useEffect(() => {
    const figure = figureRef.current;
    if (!figure || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setFigureWidth(figure.clientWidth));
    observer.observe(figure);
    return () => observer.disconnect();
  }, []);
  const current = useMemo(() => assets.find((asset) => asset.id === currentId) ?? null, [assets, currentId]);
  /** What a template asset keeps to be drawn again. */
  const stored = (asset: DesignAsset) => asset.params as { values?: Record<string, unknown>; backgroundAssetId?: string | null } | null;
  // A picture an image model can start from (PNG, JPEG, WebP); a template one is also drawn again for the Export row.
  const still = current ? ["image/png", "image/jpeg", "image/webp"].includes(current.mimeType) : false;
  const redrawable = Boolean(still && current?.templateId);
  const fileType = current?.mimeType.split("/")[1]!.toUpperCase() ?? "";
  const recent = useMemo(() => orderDesignAssetGroups(assets.filter((asset) => !request || asset.requestId === request.id)), [assets, request]);

  const showAsset = (id: string) => { setCurrentId(id); setAssetShown(true); };
  useEffect(() => {
    const delivered = askedId ? orderDesignAssetGroups(assets.filter((asset) => asset.requestId === askedId))[0] : undefined;
    if (!delivered) return;
    setAskedId(null);
    setCurrentId(delivered.id);
    setAssetShown(true);
    setMessage(uiText(language, "The designer delivered your design."));
  }, [askedId, assets, language]);
  async function run(label: string, action: () => Promise<DesignAsset | DesignAsset[] | null>) {
    if (busy) return;
    setBusy(label);
    setMessage(null);
    try {
      const result = await action();
      const made = Array.isArray(result) ? result[0] : result;
      if (made) showAsset(made.id);
      onChanged();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("{label} failed.", { label: t(label) }));
    } finally {
      setBusy(null);
    }
  }

  const make = () => void run("Make", async () => {
    if (!format) throw new Error(t("Pick a format, or a custom size of 64–4096 px per side."));
    const requestId = request?.id ?? null;
    if (variants > 1) {
      // Several directions are the designer's work: it starts from the engine, template and fields chosen here.
      if (!brief.trim()) throw new Error(t("Say what you need in the brief: the designer makes the options from it."));
      await api.createDesignRequest(pane.id, { brief: brief.trim(), formatIds: [formatRef], engine, brandKitId, variants, ...(engine === "MOTION" ? {} : { templateId, params }) });
      setMessage(t(SENT_FOR_OPTIONS));
      return null;
    }
    if (engine === "MOTION") {
      if (!brief.trim()) throw new Error(t("Describe the motion piece in the brief."));
      await api.createDesignRequest(pane.id, { brief: brief.trim(), formatIds: [formatRef], engine: "MOTION", brandKitId });
      setMessage(t("The designer makes the motion piece in this pane; it appears in the Requests tab."));
      return null;
    }
    if (engine === "TEMPLATE") {
      const result = await api.designRender(pane.id, { templateId, formatId: formatRef, params, brandKitId, requestId,
        ...(templateId === "carousel-slide" ? { slides: pages.map(({ id: _id, ...page }) => page) } : {}),
        ...(templateId === "testimonial" && portraitAssetId ? { backgroundAssetId: portraitAssetId } : {}) });
      return result.assets ?? result.asset;
    }
    if (!brief.trim()) throw new Error(t("Describe the picture in the brief."));
    const generated = (await api.designGenerate(pane.id, { engine, prompt: brief.trim(), formatId: formatRef, requestId })).asset;
    // The picture becomes the background of a template at the exact size, with the text as fields.
    return (await api.designRender(pane.id, { templateId: templateId === "gradient-headline" ? "photo-headline" : templateId, formatId: formatRef, params, backgroundAssetId: generated.id, brandKitId, requestId })).asset;
  });
  // Simple mode: no engine or template, so the designer picks the route.
  const ask = () => void run("Ask", async () => {
    if (!format) throw new Error(t("Pick a format, or a custom size of 64–4096 px per side."));
    if (!brief.trim()) throw new Error(t("Say what you need in a sentence or two."));
    const { request: sent } = await api.createDesignRequest(pane.id, { brief: brief.trim(), formatIds: [formatRef], brandKitId, ...(variants > 1 ? { variants } : {}) });
    // The options are not the delivery: only one design asked for is shown here as soon as it exists.
    if (variants === 1) setAskedId(sent.id);
    setMessage(t(variants > 1 ? SENT_FOR_OPTIONS : "Sent to the designer. Your design shows here when it is ready, usually in a few minutes."));
    return null;
  });
  const optionsField = (
    <div className="jc-field"><span>{t("Options")}</span>
      <RadioTiles label={t("Options")} value={String(variants)} onChange={(value) => setVariants(Number(value))} tiles={[
        { value: "1", name: t("One design"), art: formatShape(1, 1) },
        { value: String(DESIGN_MAX_VARIANTS), name: t("Three to choose from"), art: <span className="dz-tile-options">{formatShape(1, 1)}{formatShape(1, 1)}{formatShape(1, 1)}</span> }
      ]} />
      <small className="jc-muted">{t("Three: the designer shows you three different directions and finishes the one you choose.")}</small></div>
  );
  const reRender = () => current && void run("Update", async () => (await api.designVariants(pane.id, current.id, { params, requestId: request?.id ?? null })).assets);
  // A template lays itself out again at each size; a picture would only be cropped, so the designer remakes it per format.
  const resize = () => current && alsoMake.length && void run("Also make", async () => {
    const backgroundAssetId = (current.params as { backgroundAssetId?: string | null } | null)?.backgroundAssetId ?? null;
    if (current.templateId && !backgroundAssetId) {
      const made = (await api.designVariants(pane.id, current.id, { formatIds: alsoMake, requestId: request?.id ?? null })).assets;
      setAlsoMake([]);
      return made;
    }
    const prompt = current.prompt ?? assets.find((asset) => asset.id === backgroundAssetId)?.prompt ?? null;
    const formats = alsoMake.map((id) => resolveDesignFormat(id)?.label ?? id).join(", ");
    await api.createDesignRequest(pane.id, {
      brief: `Remake the attached design for ${formats}: the same content and style, laid out again for each size, with a new picture made at that size wherever the original would have to be cropped or stretched.${prompt ? ` The picture's prompt was: ${prompt}` : ""}`.slice(0, DESIGN_BRIEF_MAX),
      formatIds: alsoMake, referenceArtifactIds: [current.artifactId], ...(current.brandKitId ? { brandKitId: current.brandKitId } : {})
    });
    setAlsoMake([]);
    setMessage(t("The designer remakes it for each format in this pane; the results appear in the Requests tab."));
    return null;
  });
  // Ready motions of a template still (stage 12): the designer renders the preset, the still stays as it is.
  const motionFormat = current?.templateId && current.mimeType !== "video/mp4" ? resolveDesignFormat(current.formatId) : null;
  const motionPresets = current && motionFormat?.maxDurationSec
    ? DESIGN_MOTION_PRESETS.filter((entry) => (!entry.templateId || entry.templateId === current.templateId) && (entry.id !== "carousel-reel" || current.groupId)) : [];
  const motion = motionPresets.find((entry) => entry.id === motionPreset) ?? motionPresets[0];
  const animate = () => current?.templateId && motion && void run("Animate", async () => {
    const pages = assets.filter((asset) => asset.groupId === current.groupId).sort((a, b) => (a.groupIndex ?? 0) - (b.groupIndex ?? 0));
    const picture = stored(current)?.backgroundAssetId;
    await api.createDesignRequest(pane.id, {
      brief: `Animate design ${current.id} with the ready "${motion.label}" motion preset${picture ? ` (its picture is asset ${picture})` : ""}.`,
      formatIds: [current.formatId], engine: "MOTION", templateId: current.templateId ?? undefined, referenceArtifactIds: [current.artifactId], ...(current.brandKitId ? { brandKitId: current.brandKitId } : {}),
      params: motion.id === "carousel-reel" ? { motionPreset: motion.id, slides: pages.map((page) => stored(page)?.values ?? {}) } : { ...stored(current)?.values, motionPreset: motion.id }
    });
    setMessage(t("The designer animates it in this pane; the motion version appears in the Requests tab."));
    return null;
  });
  // A copy of the Media asset in Agent Files, so it is listed and downloadable with the room's other files.
  const saveToAgentFiles = () => current && void run("Save", async () => {
    const response = await fetch(api.artifactFileUrl(current.artifactId), { credentials: "same-origin" });
    if (!response.ok) throw new Error(t("The design could not be read ({status}).", { status: response.status }));
    const file = new File([await response.blob()], designAssetFileName(current), { type: current.mimeType });
    const { artifacts } = await api.uploadAgentFiles({ roomId: pane.roomId, files: [file], folder: DESIGN_AGENT_FILES_FOLDER });
    dispatchArtifactsUpdated(pane.roomId, artifacts);
    setMessage(t("Saved to Agent Files › Graphics / Design."));
    return null;
  });
  // The Export row: a template design drawn again by the server (twice the pixels, a see-through page, a PDF), sent as a file.
  const exportAs = (format: "pdf" | "png2x" | "transparent") => current && void run("Export", async () => {
    const response = await fetch(api.designExportUrl(pane.id, current.id, format), { credentials: "same-origin" });
    if (!response.ok) throw new Error((await response.json().catch(() => null) as { error?: { message?: string } } | null)?.error?.message ?? t("The design could not be read ({status}).", { status: response.status }));
    const url = URL.createObjectURL(await response.blob());
    Object.assign(document.createElement("a"), { href: url, download: /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? `design-${current.formatId}` }).click();
    URL.revokeObjectURL(url);
    return null;
  });
  // An image model redraws the design from the design itself: changed as the words say, the same picture bigger, or its subject with no background.
  const editImage = (input: { prompt?: string; imageSize?: "2K" | "4K"; removeBackground?: boolean }) => current && void run(input.imageSize ? "Bigger" : input.removeBackground ? "Cutout" : "Edit", async () => {
    const { asset } = await api.designEdit(pane.id, current.id, input);
    setEditWords("");
    return asset;
  });
  // A square design as a favicon / app icon file (16-256 px inside one .ico).
  const downloadIco = () => current && void run("Icon", async () => {
    const response = await fetch(api.artifactFileUrl(current.artifactId), { credentials: "same-origin" });
    if (!response.ok) throw new Error(t("The design could not be read ({status}).", { status: response.status }));
    const url = URL.createObjectURL(await icoFromImage(await response.blob(), t));
    Object.assign(document.createElement("a"), { href: url, download: `design-${current.formatId}.ico` }).click();
    URL.revokeObjectURL(url);
    return null;
  });
  const kitColors = (brandKits.find((kit) => kit.id === brandKitId) ?? SPACEAPP_BRAND_KIT).colors;
  const colorsSet = COLOR_KEYS.some((key) => fields[key]);
  const builtInColors = DESIGN_COLOR_PRESETS.find((preset) => colorsSet && sameColors(fields, preset));
  const yourColors = ownColors.find((preset) => colorsSet && sameColors(fields, preset));
  const colorsChoice = !colorsSet ? "" : yourColors ? `own:${yourColors.name}` : builtInColors ? `built-in:${builtInColors.name}` : "custom";
  const pickColors = (choice: string) => {
    const preset = choice.startsWith("own:") ? ownColors.find((entry) => `own:${entry.name}` === choice) : DESIGN_COLOR_PRESETS.find((entry) => `built-in:${entry.name}` === choice);
    setFields({ ...fields, ...Object.fromEntries(COLOR_KEYS.map((key) => [key, preset?.[key] ?? ""])) });
  };
  // Each change applies to the saved list read just now, so a failed load or another pane's save is never overwritten.
  async function storeOwnColors(change: (saved: DesignColorPreset[]) => DesignColorPreset[] | string, done: string) {
    try {
      const next = change((await api.userSettings()).designColorPresets ?? []);
      if (typeof next === "string") { setMessage(next); return; }
      const saved = await api.updateUserSettings({ designColorPresets: next });
      setOwnColors(saved.designColorPresets ?? next);
      setMessage(done);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("The colours could not be saved."));
    }
  }
  // A saved combination keeps all four colours: the ones left empty take the brand kit's.
  const saveColors = () => {
    const name = colorsName.trim();
    if (!name) return;
    const preset = { name, ...Object.fromEntries(COLOR_KEYS.map((key) => [key, fields[key] || kitColors[key]])) } as DesignColorPreset;
    setColorsName("");
    void storeOwnColors((saved) => {
      const others = saved.filter((entry) => entry.name !== name);
      return [...others, preset];
    }, t("Saved the colours “{name}”.", { name }));
  };
  const deleteColors = () => yourColors && void storeOwnColors((saved) => saved.filter((entry) => entry.name !== yourColors.name), t("Deleted the colours “{name}”.", { name: yourColors.name }));
  // Same as the Library's Remove: the design leaves the library and its Media file expires in 7 days.
  const remove = () => current && void run("Delete", async () => {
    await api.deleteDesignAsset(pane.id, current.id);
    setCurrentId(null);
    setMessage(t("Deleted from the library; its Media file expires in 7 days."));
    return null;
  });
  const deliver = () => request && current && void run("Send", async () => {
    await api.deliverDesignRequest(pane.id, request.id, { assetIds: current.groupId ? orderDesignAssetGroups(assets.filter((asset) => asset.groupId === current.groupId)).map((asset) => asset.id) : [current.id] });
    setMessage(t("Sent to {name}.", { name: request.requester.label }));
    onClearRequest();
    return null;
  });

  // The figure holds the made design, or the live preview's frame in the format it was laid out for.
  const shown = assetShown || !preview ? current : null;
  const liveFormat = shown || !preview ? null : resolveDesignFormat(preview.formatId);
  // The safe area is the shown design's own format's, in that format's pixels.
  const shownFormat = shown ? resolveDesignFormat(shown.formatId) : liveFormat ?? format;
  const size = shown ?? shownFormat;
  const warnings = shown ? designCheckWarnings(t, shown.checks) : [];
  const formatTiles = [
    ...DESIGN_NETWORKS.flatMap((network) => DESIGN_FORMATS.filter((entry) => entry.network === network).map((entry) => (
      { value: entry.id, group: t(DESIGN_NETWORK_LABELS[network]), name: t(entry.label), detail: `${entry.width}×${entry.height}`, art: formatShape(entry.width, entry.height) }))),
    { value: CUSTOM, group: t("Custom"), name: t("Custom size…"), detail: `${custom.width}×${custom.height}`, art: formatShape(custom.width, custom.height) }
  ];
  const colorTiles = [
    { value: "", name: t("Brand kit colours"), art: colorSwatches(kitColors) },
    ...DESIGN_COLOR_PRESETS.map((preset) => ({ value: `built-in:${preset.name}`, group: t("Ready-made"), name: t(preset.name), art: colorSwatches(preset) })),
    ...ownColors.map((preset) => ({ value: `own:${preset.name}`, group: t("Yours"), name: preset.name, art: colorSwatches(preset) }))
  ];
  // The width is capped so a tall format fits --dz-preview-max (62vh, less when stacked) with its ratio intact (a height cap alone cropped the image's bottom).
  const previewStyle = size ? { aspectRatio: `${size.width} / ${size.height}`, width: `min(100%, calc(var(--dz-preview-max) * ${size.width} / ${size.height}))` } : undefined;
  return (
    <div className="dz-studio" aria-label={t("Studio")}>
      {request ? (
        <div className="dz-request-banner" role="status">
          <span>{withBoldName(t("Working on {name}'s request", { name: NAME_MARK }), request.requester.label)}</span>
          <button type="button" className="jc-button ghost" onClick={onClearRequest}>{t("Close")}</button>
        </div>
      ) : null}
      <div className="dz-studio-grid">
        <div className="dz-controls jc-form" aria-busy={mode === null}>
          {mode === null ? null : <>
          <label className="jc-field"><span>{simple ? t("What do you need?") : t("Brief")}</span>
            <textarea rows={3} value={brief} maxLength={4000} placeholder={t("What the graphic shows, its mood and what it is for")} onChange={(event) => setBrief(event.target.value)} /></label>
          {simple && !brief.trim() ? (
            <div className="jc-chips dz-examples" role="group" aria-label={t("Example briefs")}>
              {EXAMPLE_BRIEFS.map((example) => <button key={example} type="button" className="jc-chip" onClick={() => setBrief(t(example))}>{t(example)}</button>)}
            </div>
          ) : null}
          <div className="jc-field"><span>{t("Format")}</span>
            <RadioTiles className="dz-format-tiles" label={t("Format")} value={formatId} tiles={formatTiles} onChange={setFormatId} />
            <small className="jc-muted">{t("The size of the picture: each network's post, banner and story sizes, or your own.")}</small></div>
          {formatId === CUSTOM ? (
            <div className="dz-custom-size">
              <label className="jc-field"><span>{t("Width")}</span><input type="number" min={64} max={4096} value={custom.width} aria-label={t("Custom width")} onChange={(event) => setCustom({ ...custom, width: Number(event.target.value) })} /></label>
              <label className="jc-field"><span>{t("Height")}</span><input type="number" min={64} max={4096} value={custom.height} aria-label={t("Custom height")} onChange={(event) => setCustom({ ...custom, height: Number(event.target.value) })} /></label>
            </div>
          ) : null}
          {simple ? <>
            <label className="jc-field"><span>{t("Brand kit")}</span>
              <select value={brandKitId} onChange={(event) => setBrandKitId(event.target.value)} aria-label={t("Brand kit")}>
                {brandKits.map((kit) => <option key={kit.id} value={kit.id}>{kit.name}{kit.builtIn ? ` ${t("(built in)")}` : ""}</option>)}
              </select><small className="jc-muted">{t("The logo, colours and fonts the design uses.")}</small></label>
            {optionsField}
            <div className="jc-actions">
              <button type="button" className="jc-button primary" disabled={Boolean(busy)} onClick={ask} title={t("This pane's designer makes it for you; it takes a few minutes, not seconds.")}>
                <Send aria-hidden="true" /> {busy === "Ask" ? t("Sending…") : t("Ask the designer")}</button>
              <button type="button" className="jc-button ghost" aria-expanded={false} onClick={toggleMode}>{t("More options")}</button>
            </div>
          </> : <>
          <button type="button" className="jc-button ghost dz-mode-toggle" aria-expanded onClick={toggleMode}>{t("Fewer options")}</button>
          <div className="dz-row">
            <label className="jc-field"><span>{t("Engine")}</span>
              <select value={engine} onChange={(event) => setEngine(event.target.value as DesignEngine)} aria-label={t("Engine")}>
                {DESIGN_ENGINES.map((id) => <option key={id} value={id}>{t(DESIGN_ENGINE_LABELS[id])}</option>)}
              </select></label>
            <label className="jc-field"><span>{t("Brand kit")}</span>
              <select value={brandKitId} onChange={(event) => setBrandKitId(event.target.value)} aria-label={t("Brand kit")}>
                {brandKits.map((kit) => <option key={kit.id} value={kit.id}>{kit.name}{kit.builtIn ? ` ${t("(built in)")}` : ""}</option>)}
              </select><small className="jc-muted">{t("The logo, colours and fonts the design uses.")}</small></label>
          </div>
          {engine !== "MOTION" ? (
            <>
              <div className="jc-field"><span>{t("Template")}</span>
                <RadioTiles className="dz-template-tiles" label={t("Template")} value={templateId} onChange={(id) => setTemplateId(id as DesignTemplateId)}
                  tiles={DESIGN_TEMPLATE_IDS.map((id) => ({ value: id, name: t(DESIGN_TEMPLATE_LABELS[id]), art: <img src={`/design-templates/${id}.webp`} alt="" loading="lazy" /> }))} />
                <small className="jc-muted">{t("A ready layout that places your text and the logo; it re-lays out for every format.")}</small></div>
              {templateId === "carousel-slide" ? <CarouselPages pages={pages} selectedId={selectedPage} onChange={setPages} onSelect={setSelectedPage} disabled={Boolean(busy)} t={t} /> : <>
              <label className="jc-field"><span>{t("Headline")}</span><input value={fields.headline} maxLength={140} aria-label={t("Headline")} onChange={(event) => setFields({ ...fields, headline: event.target.value })} /><small className="jc-muted">{t("The big title, a few words.")}</small></label>
              <label className="jc-field"><span>{t("Subline")}</span><input value={fields.subline} maxLength={280} aria-label={t("Subline")} onChange={(event) => setFields({ ...fields, subline: event.target.value })} /><small className="jc-muted">{t("One smaller line under the title.")}</small></label>
              <label className="jc-field"><span>{t("Call to action")}</span><input value={fields.cta} maxLength={40} aria-label={t("Call to action")} onChange={(event) => setFields({ ...fields, cta: event.target.value })} /><small className="jc-muted">{t("The button text, such as “Try it”.")}</small></label>
              </>}
              <TemplateFields templateId={templateId} values={extraFields} onChange={setExtraFields} disabled={Boolean(busy)} t={t} />
              {templateId === "testimonial" ? <label className="jc-field"><span>{t("Optional operator photo")}</span>
                <select aria-label={t("Optional operator photo")} value={portraitAssetId} onChange={(event) => setPortraitAssetId(event.target.value)}>
                  <option value="">{t("No photo")}</option>{assets.filter((asset) => asset.engine === "UPLOAD" && asset.madeBy?.by === "OPERATOR" && asset.mimeType.startsWith("image/")).map((asset) =>
                    <option key={asset.id} value={asset.id}>{asset.label ?? asset.description}</option>)}
                </select></label> : null}
              <div className="jc-field"><span>{t("Colours")}</span>
                <RadioTiles className="dz-color-tiles" label={t("Colours")} value={colorsChoice} tiles={colorTiles} onChange={pickColors} />
                <small className="jc-muted">{t("A colour combination: ready-made ones and the ones you saved.")}</small></div>
              {[COLOR_KEYS.slice(0, 2), COLOR_KEYS.slice(2)].map((pair) => (
                <div className="dz-row" key={pair.join("-")}>
                  {pair.map((key) => (
                    <label key={key} className="jc-field"><span>{t(COLOR_LABELS[key])}</span>
                      <input type="color" value={(fields[key] || kitColors[key]).toLowerCase()} aria-label={t(COLOR_LABELS[key])} onChange={(event) => setFields({ ...fields, [key]: event.target.value })} /></label>
                  ))}
                </div>
              ))}
              <small className="jc-muted">{t("Primary: the button, badges, links and the title's highlight. Accent: glows and gradients. Text: titles and lines. Brand kit colours brings the kit's back.")}</small>
              <div className="dz-row">
                <label className="jc-field"><span>{t("Save these colours as")}</span>
                  <input value={colorsName} maxLength={40} placeholder={t("Name, e.g. Launch week")} aria-label={t("Colour combination name")} onChange={(event) => setColorsName(event.target.value)} /></label>
                <button type="button" className="jc-button" disabled={!colorsName.trim()} onClick={saveColors}>{t("Save colours")}</button>
                {yourColors ? <button type="button" className="jc-button ghost" onClick={deleteColors}>{t("Delete “{name}”", { name: yourColors.name })}</button> : null}
              </div>
            </>
          ) : <p className="jc-muted">{t("Motion (MP4/GIF) is rendered by this pane's designer with HyperFrames: Make sends it the brief as a request.")}</p>}
          {optionsField}
          <div className="jc-actions">
            <button type="button" className="jc-button primary" disabled={Boolean(busy)} onClick={make}>{busy === "Make" ? t("Making…") : engine === "MOTION" || variants > 1 ? t("Ask the designer") : t("Make")}</button>
            {current?.templateId ? <button type="button" className="jc-button" disabled={Boolean(busy)} onClick={reRender} title={t("Render the current design again with the fields above")}><RefreshCw aria-hidden="true" /> {t("Update text")}</button> : null}
            <button type="button" className="jc-button ghost" onClick={onUploadFiles} title={t("Upload files to the designer's CLI")}><Paperclip aria-hidden="true" /> {t("Upload files")}</button>
          </div>
          </>}
          </>}
          {message ? <p className="jc-message" role="status">{message}</p> : null}
        </div>
        <div className="dz-preview-column">
          <div className="dz-preview-stick">
            <figure ref={figureRef} className="dz-preview" style={previewStyle} aria-label={t("Preview")}>
              {shown ? (shown.mimeType === "video/mp4"
                ? <video src={api.artifactFileUrl(shown.artifactId)} controls muted playsInline preload="metadata" />
                : <img src={api.artifactFileUrl(shown.artifactId)} alt={shown.label ?? t("Design at {width}×{height}", { width: shown.width, height: shown.height })} />)
                : liveFormat && preview ? <iframe sandbox="allow-scripts" src={preview.src} title={t("Live preview")} tabIndex={-1} width={liveFormat.width} height={liveFormat.height}
                  style={{ transform: `scale(${figureWidth / liveFormat.width})` }} />
                  : <figcaption className="jc-muted">{format ? `${designFormatLabel(t, formatRef)} · ${format.width}×${format.height}` : t("Pick a format")}</figcaption>}
              {safeShown && shownFormat ? <span className="dz-safe-mask" aria-hidden="true" style={{ top: percent(shownFormat.safeArea.top, shownFormat.height), right: percent(shownFormat.safeArea.right, shownFormat.width),
                bottom: percent(shownFormat.safeArea.bottom, shownFormat.height), left: percent(shownFormat.safeArea.left, shownFormat.width) }} /> : null}
            </figure>
            <div className="dz-preview-actions">
              <SpaceToggle compact className="jc-toggle" label={t("Show safe area")} checked={safeShown} onChange={setSafeShown} />
              {safeShown && shownFormat && !Object.values(shownFormat.safeArea).some(Boolean) ? <span className="jc-muted">{t("This format has no safe area: the whole picture shows.")}</span> : null}
            </div>
          </div>
          {shown && warnings.length ? (
            <div className="dz-preview-actions" role="status" aria-label={t("Quality checks")} title={shown.checks!.reasons.join("\n")}>
              {warnings.map((warning) => <span key={warning} className="jc-tag warn">{warning}</span>)}
              <span className="jc-muted">{t("You can still keep or send it; agents cannot deliver it.")}</span>
            </div>
          ) : null}
          {current ? (
            <div className="dz-preview-actions">
              <span className="jc-muted">{designFormatLabel(t, current.formatId)} · {current.width}×{current.height} · {t("in Media")}</span>
              {current.mimeType !== "video/mp4" ? <button type="button" className="jc-button ghost" disabled={Boolean(busy)} onClick={() => setEditing(true)}><Crop aria-hidden="true" /> {t("Crop or annotate")}</button> : null}
              <button type="button" className="jc-button ghost" onClick={() => setDetails(true)} title={t("What it shows, who made it, its metadata")}><Info aria-hidden="true" /> {t("Details")}</button>
              <button type="button" className="jc-button ghost" disabled={Boolean(busy)} onClick={saveToAgentFiles}><AgentFiles aria-hidden="true" /> {busy === "Save" ? t("Saving…") : t("Save to Agent Files")}</button>
              <button type="button" className="jc-button ghost" disabled={Boolean(busy)} onClick={remove} aria-label={t("Delete this design")} title={t("Delete this design from the library")}><Trash2 aria-hidden="true" /> {t("Delete")}</button>
              {request ? <button type="button" className="jc-button primary" disabled={Boolean(busy)} onClick={deliver}><Send aria-hidden="true" /> {t("Send to {name}", { name: request.requester.label })}</button> : null}
            </div>
          ) : null}
          {current ? (
            <div className="dz-preview-actions" role="group" aria-label={t("Export")}>
              <span className="jc-muted"><Download aria-hidden="true" /> {t("Export")}</span>
              <a className="jc-button ghost" href={api.artifactFileUrl(current.artifactId)} download={designAssetFileName(current)} title={t("The file as it is in Media")} aria-label={t("Download {type}", { type: fileType })}>{fileType}</a>
              {redrawable ? <button type="button" className="jc-button ghost" disabled={Boolean(busy)} onClick={() => exportAs("png2x")} title={t("Twice the pixels, for print and sharp screens")}>PNG @2x</button> : null}
              {redrawable && !stored(current)?.backgroundAssetId && current.templateId !== "screenshot-frame" ? <button type="button" className="jc-button ghost" disabled={Boolean(busy)} onClick={() => exportAs("transparent")} title={t("Without the background colour, to place on anything")}>{t("Transparent PNG")}</button> : null}
              {redrawable ? <button type="button" className="jc-button ghost" disabled={Boolean(busy)} onClick={() => exportAs("pdf")} title={current.groupId ? t("Every page of the carousel in one PDF, text as text") : t("A PDF of the design's size, text as text")}>PDF</button> : null}
              {still && current.width === current.height ? <button type="button" className="jc-button ghost" disabled={Boolean(busy)} onClick={downloadIco} title={t("A favicon / app icon file with 16 to 256 px sizes")} aria-label={t("Download .ico")}>.ico</button> : null}
              {busy === "Export" || busy === "Icon" ? <span className="jc-muted" role="status">{t("Preparing the file…")}</span> : null}
            </div>
          ) : null}
          {current && still ? (
            <div className="dz-also-make dz-edit">
              <label className="jc-field"><span>{t("Edit with words")}</span>
                <input value={editWords} maxLength={4000} aria-label={t("Edit with words")} placeholder={t("Say what to change, e.g. make the background warmer")} onChange={(event) => setEditWords(event.target.value)} />
                <small className="jc-muted">{current.templateId ? t("An image model redraws the whole picture. To change this design's text exactly, change its fields and make it again.") : t("An image model redraws the picture and keeps what you do not mention.")}</small></label>
              <button type="button" className="jc-button" disabled={Boolean(busy) || !editWords.trim()} onClick={() => editImage({ prompt: editWords.trim() })} title={t("Costs one image generation")}>{busy === "Edit" ? t("Editing…") : t("Edit")}</button>
              {(["2K", "4K"] as const).map((size) => <button key={size} type="button" className="jc-button ghost" disabled={Boolean(busy)} onClick={() => editImage({ imageSize: size })}
                title={t("The same picture at {size}, redrawn by an image model. Costs one image generation", { size })}>{busy === "Bigger" ? t("Making it bigger…") : t("Bigger: {size}", { size })}</button>)}
              {current.templateId ? null : <button type="button" className="jc-button ghost" disabled={Boolean(busy)} onClick={() => editImage({ removeBackground: true })}
                title={t("The subject alone on a see-through background, redrawn by an image model. Costs one image generation")}>{busy === "Cutout" ? t("Removing the background…") : t("Remove background")}</button>}
            </div>
          ) : null}
          {current && current.mimeType !== "video/mp4" ? (
            <div className="dz-also-make">
              <div className="jc-field"><span>{t("Also make")}</span>
                <div className="jc-chips" role="group" aria-label={t("Also make in other formats")}>
                  {DESIGN_FORMATS.filter((entry) => entry.id !== current.formatId).map((entry) => {
                    const picked = alsoMake.includes(entry.id);
                    return <button key={entry.id} type="button" className={`jc-chip${picked ? " selected" : ""}`} aria-pressed={picked} title={`${t(DESIGN_NETWORK_LABELS[entry.network])} · ${entry.width}×${entry.height}`}
                      onClick={() => setAlsoMake(picked ? alsoMake.filter((id) => id !== entry.id) : [...alsoMake, entry.id])}>{t(entry.label)}</button>;
                  })}
                </div></div>
              <button type="button" className="jc-button" disabled={Boolean(busy) || alsoMake.length === 0} onClick={resize}><Copy aria-hidden="true" /> {busy === "Also make" ? t("Making…") : alsoMake.length ? t("Make {count} more", { count: alsoMake.length }) : t("Make more")}</button>
            </div>
          ) : null}
          {motion ? (
            <div className="dz-also-make">
              <div className="jc-field"><span>{t("Animate")}</span>
                <RadioTiles label={t("Motion")} value={motion.id} onChange={setMotionPreset}
                  tiles={motionPresets.map((entry) => ({ value: entry.id, name: t(entry.label), art: <b className="dz-tile-glyph">{MOTION_GLYPHS[entry.id]}</b> }))} />
                <small className="jc-muted">{t(motion.hint)}</small></div>
              <button type="button" className="jc-button" disabled={Boolean(busy)} onClick={animate}>{busy === "Animate" ? t("Sending…") : t("Animate")}</button>
            </div>
          ) : motionFormat ? <small className="jc-muted">{t("To animate this design, first make it in a format that plays video (Instagram post, Story, X post) with Also make.")}</small> : null}
          {recent.length ? (
            <ul className="dz-variants" aria-label={t("Variants")}>
              {recent.map((asset) => (
                <li key={asset.id}>
                  <button type="button" className={`dz-thumb${asset.id === currentId ? " selected" : ""}`} aria-pressed={asset.id === currentId} onClick={() => showAsset(asset.id)}
                    title={`${designFormatLabel(t, asset.formatId)} · ${asset.width}×${asset.height}`}>
                    {asset.mimeType === "video/mp4" ? <span className="dz-thumb-video">MP4</span> : <img src={api.artifactFileUrl(asset.artifactId)} alt="" loading="lazy" />}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      {details && current ? <FileInfoDialog artifactId={current.artifactId} filename={designAssetFileName(current)} asset={current} onClose={() => setDetails(false)} /> : null}
      {editing && current ? <DesignSnipEditor paneId={pane.id} asset={current} onClose={() => setEditing(false)}
        onSaved={(saved) => { setEditing(false); showAsset(saved.id); setMessage(t("Saved as a new version.")); onChanged(); }} /> : null}
    </div>
  );
}
