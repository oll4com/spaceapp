import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntime, DesignAsset, DesignPaneMetadata, DesignRequest, Pane } from "@space/contracts";
import { defaultDesignPaneMetadata, SPACEAPP_BRAND_KIT } from "@space/contracts";
import { DesignPane, resolveActiveTab, tabsForLayout } from "../src/features/design-pane/DesignPane.js";
import { DESIGN_KIND, copilotKindForMode } from "../src/features/copilot-kit/copilot-kind.js";

const apiMock = vi.hoisted(() => ({
  artifactFileUrl: (id: string) => `/api/artifacts/${encodeURIComponent(id)}/file`,
  agentFileDownloadUrl: (id: string) => `/api/artifacts/${encodeURIComponent(id)}/download`,
  artifactMetadata: vi.fn(),
  designSettings: vi.fn(),
  updateDesignSettings: vi.fn(),
  designRequests: vi.fn(),
  designAssets: vi.fn(),
  designBrandKits: vi.fn(),
  designEvents: vi.fn(),
  designRender: vi.fn(),
  designPreview: vi.fn(),
  designPreviewUrl: (paneId: string) => `/api/panes/${encodeURIComponent(paneId)}/design/preview`,
  designGenerate: vi.fn(),
  designVariants: vi.fn(),
  designEdit: vi.fn(),
  designExportUrl: (paneId: string, assetId: string, format: string) => `/api/panes/${paneId}/design/assets/${assetId}/export?format=${format}`,
  deliverDesignRequest: vi.fn(),
  createDesignRequest: vi.fn(),
  cancelDesignRequest: vi.fn(),
  answerDesignRequest: vi.fn(),
  deleteDesignAsset: vi.fn(),
  setDesignAssetFavorite: vi.fn(),
  createDesignBrandKit: vi.fn(),
  updateDesignBrandKit: vi.fn(),
  uploadAgentFiles: vi.fn(),
  userSettings: vi.fn(),
  updateUserSettings: vi.fn(),
  cliRuntimes: vi.fn(),
  cliRuntimesSnapshot: vi.fn(),
  listCliAccountProfiles: vi.fn(),
  activeCliSession: vi.fn()
}));
vi.mock("../src/api.js", () => ({ api: apiMock }));
const saveSettingMock = vi.hoisted(() => vi.fn());
vi.mock("../src/features/user-settings/user-settings-save-queue.js", async (importOriginal) => ({ ...(await importOriginal<object>()), saveUserSettingDebounced: saveSettingMock }));
// Excalidraw needs a real canvas: the stub stands for a whiteboard whose Send went through.
vi.mock("../src/features/design-pane/WhiteboardTab.js", () => ({ default: ({ onSent }: { onSent(): void }) => <button type="button" onClick={onSent}>Sketch sent</button> }));
vi.mock("../src/runtime/SpaceRuntime.js", () => ({ getSpaceRuntime: () => ({ platform: { localStorage: window.localStorage } }) }));

function runtime(id: string, displayName: string): AgentRuntime {
  return {
    id, providerId: id.slice(4), providerName: displayName, agentId: id.slice(4), agentName: displayName, displayName, capabilities: ["CLI"],
    adapterStatus: "ENABLED", authMode: "BROWSER_OAUTH", authState: "READY", authReason: "ok", canStartLogin: false,
    status: "ENABLED", statusReason: "Ready", commandName: null, detectedCommandPath: null, defaultModelId: null,
    supportedReasoningEfforts: [], checkedAt: "2026-10-18T08:00:00.000Z"
  } as AgentRuntime;
}
const registry = { data: [runtime("cli:claude", "Claude Code CLI"), runtime("cli:codex", "Codex CLI")], checkedAt: "2026-10-18T08:00:00.000Z" };
const at = "2026-10-18T08:00:00.000Z";
const pane: Pane = {
  id: "pane:design00001", roomId: "room:design00001", title: "Design 1", titleSource: "auto", mode: "DESIGN", status: "IDLE",
  providerId: null, modelId: null, reasoningEffort: "medium", cwd: null, order: 0, columnSpan: 1, isMaximized: false, isMinimized: false,
  isClosed: false, split: { parentId: null, direction: null, size: null }, categoryColor: null, vncTarget: null, terminalRuntimeId: "cli:claude",
  createdAt: at, updatedAt: at
} as Pane;
const asset = (id: string, formatId: string, width: number, height: number, extra: Partial<DesignAsset> = {}): DesignAsset => ({
  id, ownerUserId: "user:operator", paneId: pane.id, requestId: null, artifactId: `artifact:${id.slice(7)}`, formatId, width, height, mimeType: "image/png", engine: "TEMPLATE",
  model: null, label: null, prompt: null, templateId: "gradient-headline", params: { values: { headline: "SpaceApp" } }, brandKitId: "dbrand:spaceapp", parentAssetId: null,
  description: 'Template gradient-headline: headline "SpaceApp"', madeBy: { by: "OPERATOR", runtimeId: null, model: null }, checks: null, pinned: true, createdAt: at, updatedAt: at, ...extra
});
const request: DesignRequest = {
  id: "dreq:request01", ownerUserId: "user:operator", designPaneId: pane.id, requester: { kind: "PANE", paneId: "pane:codex00001", label: "Andy (Codex CLI)" },
  brief: "LinkedIn banner for the 0.3 release", formatIds: ["linkedin-banner"], engine: null, brandKitId: null, referenceArtifactIds: [], callback: null,
  status: "NEEDS_APPROVAL", resultAssetIds: ["dasset:banner01"], question: null, answer: null, message: null, takenAt: at, deliveredAt: null, createdAt: at, updatedAt: at
};

/** The Studio with every option: the simple view opens first until the operator picks More options. */
async function openStudio(): Promise<HTMLElement> {
  const studio = await screen.findByRole("region", { name: "Studio" });
  const toggle = await within(studio).findByRole("button", { name: /^(More|Fewer) options$/ });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
  return studio;
}

describe("DesignPane", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    apiMock.designSettings.mockResolvedValue({ metadata: defaultDesignPaneMetadata() });
    apiMock.updateDesignSettings.mockImplementation(async (_paneId: string, next: DesignPaneMetadata) => ({ metadata: next }));
    apiMock.designRequests.mockResolvedValue({ requests: [request] });
    apiMock.designAssets.mockResolvedValue({ assets: [asset("dasset:banner01", "linkedin-banner", 1584, 396)] });
    apiMock.designBrandKits.mockResolvedValue({ brandKits: [SPACEAPP_BRAND_KIT] });
    apiMock.designEvents.mockResolvedValue({ events: [] });
    apiMock.designPreview.mockResolvedValue({ ok: true });
    apiMock.userSettings.mockResolvedValue({ design: null });
    apiMock.cliRuntimes.mockResolvedValue(registry);
    apiMock.cliRuntimesSnapshot.mockReturnValue(registry);
    apiMock.listCliAccountProfiles.mockResolvedValue({ runtimeId: "cli:claude", profiles: [{ profileId: "main", displayName: "Main" }], gatewayProfile: null, defaultProfileId: "main" });
    apiMock.activeCliSession.mockResolvedValue({ session: { runtimeId: "cli:claude", accountProfileId: "main" } });
  });
  afterEach(() => cleanup());

  it("is a copilot kind that opens with Claude Code, with the Studio as a tab only when stacked", () => {
    expect(copilotKindForMode("DESIGN")).toBe(DESIGN_KIND);
    expect(DESIGN_KIND).toMatchObject({ preferredRuntimeId: "cli:claude", settingsKey: "design", label: "Design" });
    expect(tabsForLayout("split")).toEqual(["requests", "library", "brand-kits", "whiteboard", "page-builder", "setup", "terminal"]);
    expect(tabsForLayout("stacked")[0]).toBe("studio");
    expect(resolveActiveTab("studio", "split")).toBe("requests");
  });

  it("opens the simple Studio: a brief with example chips, format tiles, brand kit and Ask the designer with no engine or template (Design plan stage 8)", async () => {
    const sent = { ...request, id: "dreq:simple01", status: "QUEUED" as const, brief: "", formatIds: ["x"] };
    apiMock.createDesignRequest.mockResolvedValue({ request: sent });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await screen.findByRole("region", { name: "Studio" });
    const more = await within(studio).findByRole("button", { name: "More options" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(within(studio).queryByRole("combobox", { name: "Engine" })).toBeNull();
    expect(within(studio).queryByText("Template")).toBeNull();
    const examples = within(within(studio).getByRole("group", { name: "Example briefs" })).getAllByRole("button");
    expect(examples).toHaveLength(3);
    fireEvent.click(examples[0]!);
    expect((within(studio).getByLabelText("What do you need?") as HTMLTextAreaElement).value).toBe(examples[0]!.textContent);
    expect(within(studio).queryByRole("group", { name: "Example briefs" })).toBeNull();
    fireEvent.click(within(studio).getByRole("radio", { name: /X post/ }));
    // The designer's delivery reaches the library refresh and is shown in the Studio.
    apiMock.designAssets.mockResolvedValue({ assets: [asset("dasset:simple01", "x", 1600, 900, { requestId: sent.id, engine: "NANO_BANANA" })] });
    fireEvent.click(within(studio).getByRole("button", { name: /Ask the designer/ }));
    await waitFor(() => expect(apiMock.createDesignRequest).toHaveBeenCalledWith(pane.id, { brief: examples[0]!.textContent, formatIds: ["x"], brandKitId: "dbrand:spaceapp" }));
    expect(await within(studio).findByText("The designer delivered your design.")).toBeTruthy();
    expect((within(studio).getByLabelText("Preview") as HTMLElement).style.aspectRatio).toMatch(/1600 \/ 900/);
    expect(apiMock.designRender).not.toHaveBeenCalled();
  });

  it("Options: three sends the designer a request for three variants, and the options it makes are not shown as the delivery (Design plan stage 7)", async () => {
    const sent = { ...request, id: "dreq:options01", status: "QUEUED" as const, brief: "", formatIds: ["x"] };
    apiMock.createDesignRequest.mockResolvedValue({ request: sent });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await screen.findByRole("region", { name: "Studio" });
    fireEvent.change(await within(studio).findByLabelText("What do you need?"), { target: { value: "A launch post" } });
    fireEvent.click(within(studio).getByRole("radio", { name: /X post/ }));
    const options = within(within(studio).getByRole("radiogroup", { name: "Options" })).getAllByRole("radio");
    expect(options.map((option) => [option.textContent, option.getAttribute("aria-checked")])).toEqual([["One design", "true"], ["Three to choose from", "false"]]);
    fireEvent.click(options[1]!);
    // A variant the designer rendered for the choice reaches the library: it is an option, not the delivery.
    apiMock.designAssets.mockResolvedValue({ assets: [asset("dasset:options01", "x", 1600, 900, { requestId: sent.id, label: "Variant A" })] });
    fireEvent.click(within(studio).getByRole("button", { name: /Ask the designer/ }));
    await waitFor(() => expect(apiMock.createDesignRequest).toHaveBeenCalledWith(pane.id, { brief: "A launch post", formatIds: ["x"], brandKitId: "dbrand:spaceapp", variants: 3 }));
    expect(await within(studio).findByText(/It shows you three options on a Needs you card/)).toBeTruthy();
    expect(within(studio).queryByText("The designer delivered your design.")).toBeNull();
    // The full Studio keeps the choice: with three options Make asks the designer, starting from the engine and template chosen there.
    fireEvent.click(within(studio).getByRole("button", { name: "More options" }));
    expect(within(studio).queryByRole("button", { name: "Make" })).toBeNull();
    fireEvent.click(await within(studio).findByRole("button", { name: "Ask the designer" }));
    await waitFor(() => expect(apiMock.createDesignRequest).toHaveBeenLastCalledWith(pane.id, expect.objectContaining({ brief: "A launch post", variants: 3, engine: expect.any(String), templateId: expect.any(String) })));
    expect(apiMock.designRender).not.toHaveBeenCalled();
  });

  it("More options opens the full Studio and remembers the choice per operator through the settings queue, nothing else saved", async () => {
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await screen.findByRole("region", { name: "Studio" });
    fireEvent.click(await within(studio).findByRole("button", { name: "More options" }));
    expect(within(studio).getByRole("combobox", { name: "Engine" })).toBeTruthy();
    const fewer = within(studio).getByRole("button", { name: "Fewer options" });
    expect(fewer.getAttribute("aria-expanded")).toBe("true");
    expect(saveSettingMock).toHaveBeenCalledWith("designStudioMode", "ADVANCED");
    expect(apiMock.updateUserSettings).not.toHaveBeenCalled();
    fireEvent.click(fewer);
    expect(saveSettingMock).toHaveBeenLastCalledWith("designStudioMode", "SIMPLE");
    expect(within(studio).getByLabelText("What do you need?")).toBeTruthy();
    cleanup();

    // A saved ADVANCED opens straight to every option.
    saveSettingMock.mockClear();
    apiMock.userSettings.mockResolvedValue({ design: null, designStudioMode: "ADVANCED" });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const full = await screen.findByRole("region", { name: "Studio" });
    expect((await within(full).findByRole("button", { name: "Fewer options" })).getAttribute("aria-expanded")).toBe("true");
    expect(within(full).getByRole("combobox", { name: "Engine" })).toBeTruthy();
    expect(saveSettingMock).not.toHaveBeenCalled();
  });

  it("renders a template at the chosen format and shows it at that format's aspect", async () => {
    apiMock.designRender.mockResolvedValue({ asset: asset("dasset:xpost001", "x", 1600, 900) });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    fireEvent.click(within(studio).getByRole("radio", { name: /X post/ }));
    fireEvent.change(within(studio).getByRole("combobox", { name: "Engine" }), { target: { value: "TEMPLATE" } });
    fireEvent.change(within(studio).getByLabelText("Headline"), { target: { value: "SpaceApp 0.3" } });
    // The library refresh after Make brings the new asset; the preview keeps its exact aspect ratio.
    apiMock.designAssets.mockResolvedValue({ assets: [asset("dasset:xpost001", "x", 1600, 900)] });
    fireEvent.click(within(studio).getByRole("button", { name: "Make" }));
    await waitFor(() => expect(apiMock.designRender).toHaveBeenCalledWith(pane.id, expect.objectContaining({ templateId: "photo-headline", formatId: "x", params: { headline: "SpaceApp 0.3" }, brandKitId: "dbrand:spaceapp" })));
    expect(await within(studio).findByRole("button", { name: /Crop or annotate/ })).toBeTruthy();
    expect((within(studio).getByLabelText("Preview") as HTMLElement).style.aspectRatio).toMatch(/1600 \/ 900/);
  });

  it("generates the picture, then composes it at the exact size; a custom size is a custom- format", async () => {
    apiMock.designGenerate.mockResolvedValue({ asset: asset("dasset:photo001", "custom-1000x500", 1024, 576, { engine: "NANO_BANANA", templateId: null }), text: null });
    apiMock.designRender.mockResolvedValue({ asset: asset("dasset:final001", "custom-1000x500", 1000, 500) });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    fireEvent.change(within(studio).getByLabelText("Brief"), { target: { value: "Calm orbit of terminals" } });
    fireEvent.click(within(studio).getByRole("radio", { name: /Custom size/ }));
    fireEvent.change(within(studio).getByLabelText("Custom width"), { target: { value: "1000" } });
    fireEvent.change(within(studio).getByLabelText("Custom height"), { target: { value: "500" } });
    fireEvent.click(within(studio).getByRole("button", { name: "Make" }));
    await waitFor(() => expect(apiMock.designRender).toHaveBeenCalled());
    expect(apiMock.designGenerate).toHaveBeenCalledWith(pane.id, { engine: "NANO_BANANA", prompt: "Calm orbit of terminals", formatId: "custom-1000x500", requestId: null });
    expect(apiMock.designRender).toHaveBeenCalledWith(pane.id, expect.objectContaining({ backgroundAssetId: "dasset:photo001", formatId: "custom-1000x500" }));
  });

  it("lists requests with their requester, approves a held delivery and saves Setup", async () => {
    apiMock.deliverDesignRequest.mockResolvedValue({ request: { ...request, status: "DELIVERED" } });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const card = (await screen.findByText("Andy (Codex CLI)")).closest("li")!;
    expect(within(card).getByText("Needs your approval")).toBeTruthy();
    expect(within(card).getByText("LinkedIn banner for the 0.3 release")).toBeTruthy();
    expect(screen.getByText("1 needs you")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Approve and deliver" }));
    await waitFor(() => expect(apiMock.deliverDesignRequest).toHaveBeenCalledWith(pane.id, request.id));

    fireEvent.click(screen.getByRole("tab", { name: /Setup/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Requests/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Needs my approval" }));
    await waitFor(() => expect(apiMock.updateDesignSettings).toHaveBeenCalledWith(pane.id, expect.objectContaining({ settings: expect.objectContaining({ requestAutonomy: "APPROVAL" }) })));
  });

  it("Also make lays a template out again, and sends a picture to the designer instead of cropping it", async () => {
    const picture = asset("dasset:chess001", "portrait", 1080, 1350, { engine: "UPLOAD", templateId: null, params: null, prompt: null });
    const template = asset("dasset:tmpl0001", "square", 1080, 1080);
    apiMock.designAssets.mockResolvedValue({ assets: [picture, template] });
    apiMock.createDesignRequest.mockResolvedValue({ request });
    apiMock.designVariants.mockResolvedValue({ assets: [] });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    const alsoMake = async (thumbTitle: string, formatLabel: string) => {
      fireEvent.click(await within(studio).findByTitle(thumbTitle));
      // Toggle chips: a press picks a format, a second press drops it.
      const chips = within(within(studio).getByRole("group", { name: "Also make in other formats" }));
      fireEvent.click(chips.getByRole("button", { name: "YouTube thumbnail" }));
      fireEvent.click(chips.getByRole("button", { name: formatLabel }));
      expect(chips.getByRole("button", { name: formatLabel }).getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(chips.getByRole("button", { name: "YouTube thumbnail" }));
      expect(chips.getByRole("button", { name: "YouTube thumbnail" }).getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(within(studio).getByRole("button", { name: /Make 1 more/ }));
    };

    await alsoMake("Instagram portrait · 1080×1350", "X post");
    await waitFor(() => expect(apiMock.createDesignRequest).toHaveBeenCalledWith(pane.id, expect.objectContaining({
      formatIds: ["x"], referenceArtifactIds: [picture.artifactId], brief: expect.stringContaining("laid out again for each size")
    })));
    expect(apiMock.designVariants).not.toHaveBeenCalled();
    expect(await within(studio).findByText(/remakes it for each format/)).toBeTruthy();

    await alsoMake("Instagram post · 1080×1080", "X post");
    await waitFor(() => expect(apiMock.designVariants).toHaveBeenCalledWith(pane.id, template.id, { formatIds: ["x"], requestId: null }));
    expect(apiMock.createDesignRequest).toHaveBeenCalledTimes(1);
  });

  it("applies a ready-made colour combination to a template, and saves and deletes your own", async () => {
    const paper = { background: "#F7F5F0", primary: "#1F4FD8", accent: "#E4572E", text: "#1A1A1A" };
    apiMock.designRender.mockResolvedValue({ asset: asset("dasset:paper001", "square", 1080, 1080) });
    apiMock.updateUserSettings.mockImplementation(async (input: { designColorPresets: unknown[] }) => ({ designColorPresets: input.designColorPresets }));
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    fireEvent.change(within(studio).getByRole("combobox", { name: "Engine" }), { target: { value: "TEMPLATE" } });
    // Empty colours show the brand kit's.
    expect((within(studio).getByLabelText("Background colour") as HTMLInputElement).value).toBe("#0a0e24");
    const colours = within(within(studio).getByRole("radiogroup", { name: "Colours" }));
    expect(colours.getByRole("radio", { name: "Brand kit colours" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(colours.getByRole("radio", { name: "Paper" }));
    // Each tile shows its four colours.
    expect(colours.getByRole("radio", { name: "Paper" }).querySelectorAll(".dz-tile-colors i")).toHaveLength(4);
    expect((within(studio).getByLabelText("Text colour") as HTMLInputElement).value).toBe("#1a1a1a");
    fireEvent.click(within(studio).getByRole("button", { name: "Make" }));
    await waitFor(() => expect(apiMock.designRender).toHaveBeenCalledWith(pane.id, expect.objectContaining({ params: { colors: paper } })));

    fireEvent.change(within(studio).getByLabelText("Colour combination name"), { target: { value: "Launch week" } });
    fireEvent.click(within(studio).getByRole("button", { name: "Save colours" }));
    await waitFor(() => expect(apiMock.updateUserSettings).toHaveBeenCalledWith({ designColorPresets: [{ name: "Launch week", ...paper }] }));
    expect((await colours.findByRole("radio", { name: "Launch week" })).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(await within(studio).findByRole("button", { name: "Delete “Launch week”" }));
    await waitFor(() => expect(apiMock.updateUserSettings).toHaveBeenLastCalledWith({ designColorPresets: [] }));
    await waitFor(() => expect(colours.getByRole("radio", { name: "Paper" }).getAttribute("aria-checked")).toBe("true"));
    expect(colours.queryByRole("radio", { name: "Launch week" })).toBeNull();
  });

  it("picks a brand kit's fonts from the bundled list with a sample in each, and reads an unknown stored font as Inter (Design plan stage 2)", async () => {
    const old = { ...SPACEAPP_BRAND_KIT, id: "dbrand:oldkit1", ownerUserId: "user:operator", builtIn: false, name: "Old", logos: [], fonts: { heading: "Space Grotesk", body: "Literata" } };
    apiMock.designBrandKits.mockResolvedValue({ brandKits: [SPACEAPP_BRAND_KIT, old] });
    apiMock.updateDesignBrandKit.mockResolvedValue({ brandKit: old });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    fireEvent.click(await screen.findByRole("tab", { name: /Brand kits/ }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" })).at(-1)!);
    const form = screen.getByRole("form", { name: "Edit brand kit" });
    const heading = within(form).getByRole("combobox", { name: "Heading font" }) as HTMLSelectElement;
    expect([...heading.options].map((option) => option.value)).toEqual(["Inter", "Commissioner", "Literata", "JetBrains Mono"]);
    expect([heading.value, (within(form).getByRole("combobox", { name: "Body font" }) as HTMLSelectElement).value]).toEqual(["Inter", "Literata"]);
    fireEvent.change(heading, { target: { value: "JetBrains Mono" } });
    const sample = form.querySelector('[data-font-sample="JetBrains Mono"]') as HTMLElement;
    expect([sample.textContent, sample.style.fontFamily]).toEqual(["Γειά σου κόσμε · Hello world 0123", '"Design JetBrains Mono", sans-serif']);
    expect(form.querySelector("style")!.textContent).toContain('font-family:"Design JetBrains Mono";src:url(/api/design/fonts/JetBrainsMonoVariable.ttf)');
    fireEvent.click(within(form).getByRole("button", { name: "Save brand kit" }));
    await waitFor(() => expect(apiMock.updateDesignBrandKit).toHaveBeenCalledWith("dbrand:oldkit1", expect.objectContaining({ fonts: { heading: "JetBrains Mono", body: "Literata" } })));
  });

  it("asks the designer for a brand kit from a website only with your rights, and reviews its draft before any design can pick it (Design plan stage 11)", async () => {
    const draftKit = { ...SPACEAPP_BRAND_KIT, id: "dbrand:draft01", ownerUserId: "user:operator", builtIn: false, name: "Example", logos: [], draft: true,
      colors: { background: "#FFFFFF", surface: "#FFFFFF", text: "#111111", primary: "#DDDDDD", accent: "#1F4FD8" } };
    apiMock.designBrandKits.mockResolvedValue({ brandKits: [SPACEAPP_BRAND_KIT, draftKit] });
    apiMock.createDesignRequest.mockResolvedValue({ request: {} });
    apiMock.updateDesignBrandKit.mockResolvedValue({ brandKit: { ...draftKit, draft: false } });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    // The Studio never offers a draft kit.
    await screen.findByRole("combobox", { name: "Brand kit" });
    expect(within(screen.getByRole("combobox", { name: "Brand kit" })).queryByRole("option", { name: "Example" })).toBeNull();
    fireEvent.click(await screen.findByRole("tab", { name: /Brand kits/ }));
    fireEvent.click(await screen.findByRole("button", { name: "From a website…" }));
    const form = screen.getByRole("form", { name: "Brand kit from a website" });
    fireEvent.change(within(form).getByLabelText("Website address"), { target: { value: "https://brand.example/" } });
    const ask = within(form).getByRole("button", { name: "Ask the designer" }) as HTMLButtonElement;
    expect(ask.disabled).toBe(true);
    fireEvent.click(within(form).getByRole("switch", { name: /I own this brand or may use it/ }));
    expect(ask.disabled).toBe(false);
    fireEvent.click(ask);
    await waitFor(() => expect(apiMock.createDesignRequest).toHaveBeenCalledWith(pane.id, expect.objectContaining({ purpose: "BRAND_KIT", brandRights: true, brief: expect.stringContaining("https://brand.example/") })));

    fireEvent.click(await screen.findByRole("button", { name: "Review draft" }));
    const review = screen.getByRole("form", { name: "Edit brand kit" });
    expect(within(review).getByRole("note", { name: "Draft from a website" }).textContent).toContain("Low contrast: Primary on Background is 1.36:1 (needs 3:1).");
    fireEvent.click(within(review).getByRole("button", { name: "Accept brand kit" }));
    await waitFor(() => expect(apiMock.updateDesignBrandKit).toHaveBeenCalledWith("dbrand:draft01", expect.objectContaining({ draft: false, name: "Example" })));
  });

  it("saves your colours onto the list saved now, so a failed load or another pane's save is never lost (Record Retention Invariant)", async () => {
    const night = { name: "Night", background: "#000000", primary: "#111111", accent: "#222222", text: "#FFFFFF" };
    apiMock.userSettings.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ designColorPresets: [night] });
    apiMock.updateUserSettings.mockImplementation(async (input: { designColorPresets: unknown[] }) => ({ designColorPresets: input.designColorPresets }));
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    fireEvent.change(within(studio).getByRole("combobox", { name: "Engine" }), { target: { value: "TEMPLATE" } });
    fireEvent.change(within(studio).getByLabelText("Colour combination name"), { target: { value: "Launch week" } });
    fireEvent.click(within(studio).getByRole("button", { name: "Save colours" }));
    await waitFor(() => expect(apiMock.updateUserSettings).toHaveBeenCalledWith({ designColorPresets: [night, expect.objectContaining({ name: "Launch week" })] }));

    // No count cap (until 31/10 a 31st was refused): it joins the 30, none dropped.
    const thirty = Array.from({ length: 30 }, (_, index) => ({ ...night, name: `Saved ${index}` }));
    apiMock.userSettings.mockResolvedValue({ designColorPresets: thirty });
    apiMock.updateUserSettings.mockClear();
    fireEvent.change(within(studio).getByLabelText("Colour combination name"), { target: { value: "One more" } });
    fireEvent.click(within(studio).getByRole("button", { name: "Save colours" }));
    await waitFor(() => expect(apiMock.updateUserSettings).toHaveBeenCalledWith({ designColorPresets: [...thirty, expect.objectContaining({ name: "One more" })] }));
  });

  it("downloads a design from its Media file, saves a copy to Agent Files › Graphics / Design and deletes it", async () => {
    const design = asset("dasset:story001", "story", 1080, 1920);
    apiMock.designAssets.mockResolvedValue({ assets: [design] });
    apiMock.uploadAgentFiles.mockResolvedValue({ artifacts: [] });
    const fetchMock = vi.fn(async () => new Response(new Blob(["png"], { type: "image/png" })));
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
      const studio = await openStudio();
      fireEvent.click(await within(studio).findByTitle("Instagram story / Reels · 1080×1920"));
      const download = within(studio).getByRole("link", { name: /Download/ });
      expect(download.getAttribute("href")).toBe(`/api/artifacts/${encodeURIComponent(design.artifactId)}/file`);
      // An .ico is offered only for square designs.
      expect(within(studio).queryByRole("button", { name: /Download \.ico/ })).toBeNull();
      expect(download.getAttribute("download")).toBe("design-story.png");
      fireEvent.click(within(studio).getByRole("button", { name: /Save to Agent Files/ }));
      await waitFor(() => expect(apiMock.uploadAgentFiles).toHaveBeenCalledWith({ roomId: pane.roomId, folder: "GRAPHICS/Design", files: [expect.any(File)] }));
      expect(fetchMock).toHaveBeenCalledWith(`/api/artifacts/${encodeURIComponent(design.artifactId)}/file`, { credentials: "same-origin" });
      expect((apiMock.uploadAgentFiles.mock.calls[0]![0] as { files: File[] }).files[0]!.name).toBe("design-story.png");
      expect(await within(studio).findByText(/Saved to Agent Files › Graphics \/ Design/)).toBeTruthy();
      // The selected design can be deleted from the Studio, like Remove in the Library.
      apiMock.deleteDesignAsset.mockResolvedValue({ deleted: true });
      fireEvent.click(within(studio).getByRole("button", { name: "Delete this design" }));
      await waitFor(() => expect(apiMock.deleteDesignAsset).toHaveBeenCalledWith(pane.id, design.id));
      expect(await within(studio).findByText(/Deleted from the library/)).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("picks formats and templates from tiles: one tab stop, arrow keys move and pick (Design plan stage 3)", async () => {
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    const formats = within(within(studio).getByRole("radiogroup", { name: "Format" }));
    const checked = () => formats.getAllByRole("radio").filter((radio) => radio.getAttribute("aria-checked") === "true");
    // Each tile shows the format's shape, name and pixels; only the checked one is a tab stop.
    const square = formats.getByRole("radio", { name: "Instagram post 1080×1080" });
    expect((square.querySelector(".dz-tile-shape") as HTMLElement).style.aspectRatio).toBe("1080 / 1080");
    expect(checked()).toEqual([square]);
    expect(formats.getAllByRole("radio").filter((radio) => radio.tabIndex === 0)).toEqual([square]);
    square.focus();
    fireEvent.keyDown(square, { key: "ArrowRight" });
    const portrait = formats.getByRole("radio", { name: /Instagram portrait/ });
    expect(checked()).toEqual([portrait]);
    expect(document.activeElement).toBe(portrait);
    expect([square.tabIndex, portrait.tabIndex]).toEqual([-1, 0]);
    fireEvent.keyDown(portrait, { key: "ArrowUp" });
    expect(checked()).toEqual([square]);
    fireEvent.keyDown(square, { key: "End" });
    expect(checked()).toEqual([formats.getByRole("radio", { name: /Custom size/ })]);
    expect(within(studio).getByLabelText("Custom width")).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(checked()).toEqual([formats.getByRole("radio", { name: /Open Graph/ })]);

    // The template gallery: a thumbnail per template (the files are guarded by scripts/tests/space-design-render.test.mjs).
    const templates = within(within(studio).getByRole("radiogroup", { name: "Template" }));
    const quote = templates.getByRole("radio", { name: "Quote card" });
    expect(quote.querySelector("img")?.getAttribute("src")).toBe("/design-templates/quote-card.webp");
    fireEvent.click(quote);
    expect(quote.getAttribute("aria-checked")).toBe("true");
    // Engine and Brand kit stay native selects (native-select-style.test.ts).
    expect(within(studio).getAllByRole("combobox").map((select) => select.getAttribute("aria-label"))).toEqual(["Engine", "Brand kit"]);
  });

  it("previews a template live: one PUT 250 ms after a burst of edits, in a sandboxed frame under the safe-area mask (Design plan stage 3)", async () => {
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    vi.useFakeTimers();
    try {
      fireEvent.change(within(studio).getByRole("combobox", { name: "Engine" }), { target: { value: "TEMPLATE" } });
      fireEvent.click(within(studio).getByRole("radio", { name: /Instagram story/ }));
      for (const headline of ["S", "Space", "SpaceApp"]) {
        fireEvent.change(within(studio).getByLabelText("Headline"), { target: { value: headline } });
        await act(() => vi.advanceTimersByTimeAsync(100));
      }
      await act(() => vi.advanceTimersByTimeAsync(149));
      expect(apiMock.designPreview).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(apiMock.designPreview).toHaveBeenCalledTimes(1);
      expect(apiMock.designPreview).toHaveBeenCalledWith(pane.id, { templateId: "photo-headline", formatId: "story", params: { headline: "SpaceApp" }, brandKitId: "dbrand:spaceapp" });
    } finally {
      vi.useRealTimers();
    }
    // The frame is the format's own pixels (scaled down by CSS), sandboxed, under a new URL per preview; no asset is made.
    const frame = await within(studio).findByTitle("Live preview") as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toMatch(/^\/api\/panes\/pane%3Adesign00001\/design\/preview\?v=\d+$/);
    expect([frame.getAttribute("width"), frame.getAttribute("height")]).toEqual(["1080", "1920"]);
    expect(apiMock.designRender).not.toHaveBeenCalled();
    fireEvent.click(within(studio).getByRole("switch", { name: "Show safe area" }));
    const mask = frame.parentElement!.querySelector(".dz-safe-mask") as HTMLElement;
    expect(frame.compareDocumentPosition(mask) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(parseFloat(mask.style.top).toFixed(2)).toBe("13.02");
    // A made or picked design takes the figure; the next edit brings the live preview back.
    fireEvent.click(await within(studio).findByTitle("LinkedIn banner · 1584×396"));
    expect(within(studio).queryByTitle("Live preview")).toBeNull();
    fireEvent.change(within(studio).getByLabelText("Headline"), { target: { value: "SpaceApp 0.3" } });
    expect(within(studio).getByTitle("Live preview")).toBeTruthy();
    // An image engine has no preview.
    fireEvent.change(within(studio).getByRole("combobox", { name: "Engine" }), { target: { value: "NANO_BANANA" } });
    expect(within(studio).queryByTitle("Live preview")).toBeNull();
    expect(apiMock.designPreview).toHaveBeenCalledTimes(1);
  });

  it("Show safe area dims what a network covers, on the format's preview and on the made design", async () => {
    apiMock.designAssets.mockResolvedValue({ assets: [asset("dasset:banner01", "linkedin-banner", 1584, 396)] });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    const preview = within(studio).getByLabelText("Preview");
    const toggle = within(studio).getByRole("switch", { name: "Show safe area" });
    expect(preview.querySelector(".dz-safe-mask")).toBeNull();
    fireEvent.click(toggle);
    expect(within(studio).getByText(/This format has no safe area/)).toBeTruthy();
    fireEvent.click(within(studio).getByRole("radio", { name: /Instagram story/ }));
    expect(within(studio).queryByText(/This format has no safe area/)).toBeNull();
    // story 1080×1920, safe area 250 / 60 / 340 / 60.
    const mask = () => (preview.querySelector(".dz-safe-mask") as HTMLElement).style;
    expect([parseFloat(mask().top), parseFloat(mask().right), parseFloat(mask().bottom), parseFloat(mask().left)].map((value) => value.toFixed(2))).toEqual(["13.02", "5.56", "17.71", "5.56"]);
    // A made design is masked with its own format's safe area (linkedin-banner 1584×396: left 420).
    fireEvent.click(await within(studio).findByTitle("LinkedIn banner · 1584×396"));
    expect(parseFloat(mask().left).toFixed(2)).toBe("26.52");
    fireEvent.click(toggle);
    expect(preview.querySelector(".dz-safe-mask")).toBeNull();
  });

  it("edits carousel pages (add, move, remove) and renders them as one ordered request (Design plan stage 4)", async () => {
    apiMock.designRender.mockResolvedValue({ asset: asset("dasset:page0001", "square", 1080, 1080), assets: [asset("dasset:page0001", "square", 1080, 1080)] });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    fireEvent.change(within(studio).getByRole("combobox", { name: "Engine" }), { target: { value: "TEMPLATE" } });
    fireEvent.click(within(within(studio).getByRole("radiogroup", { name: "Template" })).getByRole("radio", { name: "Carousel slide" }));
    const pages = within(studio).getByRole("group", { name: "Carousel pages" });
    fireEvent.change(within(pages).getByLabelText("Page headline"), { target: { value: "First" } });
    fireEvent.click(within(pages).getByRole("button", { name: "Add page" }));
    fireEvent.change(within(pages).getByLabelText("Page headline"), { target: { value: "Second" } });
    fireEvent.change(within(pages).getByLabelText("Last page call to action"), { target: { value: "Start" } });
    fireEvent.click(within(pages).getByRole("button", { name: "Add page" }));
    fireEvent.change(within(pages).getByLabelText("Page headline"), { target: { value: "Third" } });
    fireEvent.click(within(pages).getByRole("button", { name: "Move page up" }));
    expect(within(pages).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Page 1 · First", "Page 2 · Third", "Page 3 · Second"]);
    fireEvent.click(within(pages).getByRole("button", { name: /Page 1/ }));
    fireEvent.click(within(pages).getByRole("button", { name: "Remove page" }));
    expect(within(pages).getAllByRole("listitem")).toHaveLength(2);
    expect((within(pages).getByRole("button", { name: "Move page up" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(studio).getByRole("button", { name: "Make" }));
    await waitFor(() => expect(apiMock.designRender).toHaveBeenCalledWith(pane.id, expect.objectContaining({ templateId: "carousel-slide",
      slides: [{ headline: "Third", subline: "", cta: "" }, { headline: "Second", subline: "", cta: "Start" }] })));
  });

  it("offers the Brand formats and the Logo template, and a .ico download for a square design", async () => {
    apiMock.designAssets.mockResolvedValue({ assets: [asset("dasset:logo0001", "logo", 1024, 1024, { templateId: "logo" })] });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    const formats = within(studio).getByRole("radiogroup", { name: "Format" });
    expect(within(formats).getByText("Brand")).toBeTruthy();
    expect(within(formats).getByRole("radio", { name: /Wide logo 1600×600/ })).toBeTruthy();
    expect(within(within(studio).getByRole("radiogroup", { name: "Template" })).getByRole("radio", { name: "Logo" })).toBeTruthy();
    fireEvent.click(await within(studio).findByTitle("Logo · 1024×1024"));
    expect(within(studio).getByRole("button", { name: /Download \.ico/ })).toBeTruthy();
  });

  it("exports a template design as a file and edits a picture with words or makes it bigger (plan clipboard:eomyn4R-tqpn stage 13)", async () => {
    apiMock.designAssets.mockResolvedValue({ assets: [
      asset("dasset:logo0001", "square", 1080, 1080, { templateId: "logo", params: { values: { headline: "SpaceApp" }, backgroundAssetId: null } }),
      asset("dasset:photo001", "x", 1600, 900, { templateId: "photo-headline", params: { values: { headline: "Over a photo" }, backgroundAssetId: "dasset:picture1" } }),
      asset("dasset:picture1", "og", 1200, 630, { templateId: null, params: null, engine: "NANO_BANANA" })
    ] });
    // The mocked library never grows: the answer names the picture itself, so it stays the one shown.
    apiMock.designEdit.mockResolvedValue({ asset: asset("dasset:picture1", "og", 1200, 630), text: null });
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { fetched.push(url); return new Response(new Blob(["%PDF"]), { status: 200, headers: { "content-disposition": 'attachment; filename="design-square.pdf"' } }); }));
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:export"), revokeObjectURL: vi.fn() });
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download); });
    try {
      render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
      const studio = await openStudio();
      const exports = () => [...within(studio).getByRole("group", { name: "Export" }).querySelectorAll("a, button")].map((entry) => entry.textContent);
      // A template design with nothing behind it: every export, and the icon file for a square.
      fireEvent.click(await within(studio).findByTitle("Instagram post · 1080×1080"));
      expect(exports()).toEqual(["PNG", "PNG @2x", "Transparent PNG", "PDF", ".ico"]);
      fireEvent.click(within(studio).getByRole("button", { name: "PDF" }));
      await waitFor(() => expect(clicked).toEqual(["design-square.pdf"]));
      expect(fetched).toEqual([`/api/panes/${pane.id}/design/assets/dasset:logo0001/export?format=pdf`]);
      // Over a photo there is no transparent version; a plain picture is only itself.
      fireEvent.click(within(studio).getByTitle("X post · 1600×900"));
      expect(exports()).toEqual(["PNG", "PNG @2x", "PDF"]);
      fireEvent.click(within(studio).getByTitle("Open Graph link preview · 1200×630"));
      expect(exports()).toEqual(["PNG"]);
      // Its buttons say that they cost an image generation.
      const edit = within(studio).getByRole("button", { name: "Edit" }) as HTMLButtonElement;
      expect([edit.disabled, edit.title]).toEqual([true, "Costs one image generation"]);
      fireEvent.change(within(studio).getByRole("textbox", { name: "Edit with words" }), { target: { value: " make the sky orange " } });
      fireEvent.click(edit);
      await waitFor(() => expect(apiMock.designEdit).toHaveBeenCalledWith(pane.id, "dasset:picture1", { prompt: "make the sky orange" }));
      const bigger = within(studio).getByRole("button", { name: "Bigger: 4K" });
      expect(bigger.title).toContain("Costs one image generation");
      await waitFor(() => expect((bigger as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(bigger);
      await waitFor(() => expect(apiMock.designEdit).toHaveBeenLastCalledWith(pane.id, "dasset:picture1", { imageSize: "4K" }));
      // A picture (no template) can lose its background; a template design has the exact Transparent PNG export instead.
      const cut = within(studio).getByRole("button", { name: "Remove background" });
      expect(cut.title).toContain("Costs one image generation");
      await waitFor(() => expect((cut as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(cut);
      await waitFor(() => expect(apiMock.designEdit).toHaveBeenLastCalledWith(pane.id, "dasset:picture1", { removeBackground: true }));
    } finally { click.mockRestore(); vi.unstubAllGlobals(); }
  });

  it("animates a template still with a ready motion preset: tiles that fit its template, one MOTION request to the designer (plan clipboard:eomyn4R-tqpn stage 12)", async () => {
    apiMock.designAssets.mockResolvedValue({ assets: [
      asset("dasset:stat0001", "square", 1080, 1080, { templateId: "stat-card", params: { values: { statistic: "42%", label: "Faster" }, backgroundAssetId: null } }),
      asset("dasset:page0002", "story", 1080, 1920, { templateId: "carousel-slide", groupId: "dgroup:reel0001", groupIndex: 1, params: { values: { headline: "Two" } } }),
      asset("dasset:page0001", "story", 1080, 1920, { templateId: "carousel-slide", groupId: "dgroup:reel0001", groupIndex: 0, params: { values: { headline: "One" } } }),
      asset("dasset:still001", "og", 1200, 630)
    ] });
    apiMock.createDesignRequest.mockResolvedValue({ request });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    // A statistic: the motions of every template plus its own count-up; never the logo's or the carousel's.
    fireEvent.click(await within(studio).findByTitle("Instagram post · 1080×1080"));
    const tiles = () => within(within(studio).getByRole("radiogroup", { name: "Motion" })).getAllByRole("radio").map((tile) => tile.textContent);
    expect(tiles()).toEqual(["≡Reveal", "AaWord by word", "123Count up"]);
    fireEvent.click(within(studio).getByRole("radio", { name: /Count up/ }));
    expect(within(studio).getByText("The number counts up to its value")).toBeTruthy();
    fireEvent.click(within(studio).getByRole("button", { name: "Animate" }));
    await waitFor(() => expect(apiMock.createDesignRequest).toHaveBeenCalledWith(pane.id, { brief: 'Animate design dasset:stat0001 with the ready "Count up" motion preset.', formatIds: ["square"], engine: "MOTION",
      templateId: "stat-card", referenceArtifactIds: ["artifact:stat0001"], brandKitId: "dbrand:spaceapp", params: { statistic: "42%", label: "Faster", motionPreset: "count-up" } }));
    expect(await within(studio).findByText(/The designer animates it in this pane/)).toBeTruthy();
    // A carousel page offers the reel of all its pages, in page order.
    fireEvent.click(within(studio).getAllByTitle("Instagram story / Reels · 1080×1920")[0]!);
    fireEvent.click(within(studio).getByRole("radio", { name: /Carousel reel/ }));
    fireEvent.click(within(studio).getByRole("button", { name: "Animate" }));
    await waitFor(() => expect(apiMock.createDesignRequest).toHaveBeenLastCalledWith(pane.id, expect.objectContaining({ engine: "MOTION", templateId: "carousel-slide", formatIds: ["story"],
      params: { motionPreset: "carousel-reel", slides: [{ headline: "One" }, { headline: "Two" }] } })));
    // An image-only format has no motion: the Studio says how to get one.
    fireEvent.click(within(studio).getByTitle("Open Graph link preview · 1200×630"));
    expect(within(studio).queryByRole("radiogroup", { name: "Motion" })).toBeNull();
    expect(within(studio).getByText(/first make it in a format that plays video/)).toBeTruthy();
  });

  it("shows a design's details (what it shows, who made it, what the file carries) from the Studio and the Library", async () => {
    const design = asset("dasset:link0001", "linkedin", 1200, 627, { label: "Chess benchmark (LinkedIn post)", description: "6 AI models played chess. Zero checkmates.",
      madeBy: { by: "AGENT", runtimeId: "cli:claude", model: "claude-opus-5-5" },
      checks: { fit: 1, overflow: true, insideSafeArea: false, minContrast: 2.9, minViewedPx: 4.2, pass: false,
        reasons: ["Low contrast: subline 2.9:1 (needs 4.5:1)."], texts: [
          { role: "subline", px: 40, bold: false, contrast: 2.9, insideSafeArea: true, letterPixels: 900, viewedPx: 12.5, large: false, requiredContrast: 4.5 },
          { role: "badge", px: 14, bold: true, contrast: 8, insideSafeArea: false, letterPixels: 90, viewedPx: 4.2, large: false, requiredContrast: 4.5 }] } });
    apiMock.designAssets.mockResolvedValue({ assets: [design] });
    apiMock.artifactMetadata.mockResolvedValue({
      artifact: { id: design.artifactId, filename: "design-linkedin.png", mimeType: "image/png", byteSize: 206184, sha256: "b".repeat(64), createdAt: at, roomId: pane.roomId, metadata: { source: "DESIGN" } },
      image: { width: 1200, height: 627 }, embedded: { Title: "Chess benchmark (LinkedIn post)", Description: "6 AI models played chess. Zero checkmates.", Software: "SpaceApp Design", "spaceapp:design": "{}" }, design: {}
    });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    const studio = await openStudio();
    fireEvent.click(await within(studio).findByTitle("LinkedIn post · 1200×627"));
    // The quality gate: failing checks show as warnings; the operator may still keep or send it.
    const checks = within(studio).getByRole("status", { name: "Quality checks" });
    for (const chip of ["Low contrast 2.9:1", "Text too small", "Text cut", "Outside safe area"]) expect(within(checks).getByText(chip)).toBeTruthy();
    fireEvent.click(within(studio).getByRole("button", { name: /Details/ }));
    const dialog = await screen.findByRole("dialog", { name: "Details of design-linkedin.png" });
    expect(within(dialog).getByText(/^Failed: Low contrast: subline 2\.9:1 \(needs 4\.5:1\)\. · lowest contrast 2\.9:1 · smallest text 4\.2 px as seen · text cut · outside the safe area$/)).toBeTruthy();
    expect(apiMock.artifactMetadata).toHaveBeenCalledWith(design.artifactId);
    expect(within(dialog).getByText("6 AI models played chess. Zero checkmates.")).toBeTruthy();
    expect(within(dialog).getByText("claude-opus-5-5 · cli:claude")).toBeTruthy();
    expect(within(dialog).getByText(/1200 × 627 px · LinkedIn post \(matches the format\)/)).toBeTruthy();
    expect(await within(dialog).findByText("Title, Description, Software, spaceapp:design")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Details of/ })).toBeNull());

    fireEvent.click(screen.getByRole("tab", { name: /Library/ }));
    fireEvent.click(within(screen.getByRole("tabpanel", { name: /Library/ })).getByRole("button", { name: "Details" }));
    const fromLibrary = await screen.findByRole("dialog", { name: "Details of design-linkedin.png" });
    fireEvent.click(within(fromLibrary).getByRole("button", { name: "Close details" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Details of/ })).toBeNull());
  });

  it("a sketch sent from the Whiteboard opens Requests at once, so the operator sees it taken and worked on", async () => {
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    fireEvent.click(await screen.findByRole("tab", { name: /Whiteboard/ }));
    const loads = apiMock.designRequests.mock.calls.length;
    fireEvent.click(await screen.findByRole("button", { name: "Sketch sent" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /Requests/ }).getAttribute("aria-selected")).toBe("true"));
    expect(apiMock.designRequests.mock.calls.length).toBeGreaterThan(loads);
  });

  it("reads requests and the library a page at a time; Load earlier keeps one more page on every refresh (18/12 lag)", async () => {
    apiMock.designRequests.mockResolvedValue({ requests: [request], hasMore: true });
    apiMock.designAssets.mockResolvedValue({ assets: [asset("dasset:banner01", "linkedin-banner", 1584, 396)], hasMore: true });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    fireEvent.click(await screen.findByRole("tab", { name: /Requests/ }));
    fireEvent.click(await within(screen.getByRole("tabpanel", { name: /Requests/ })).findByRole("button", { name: "Load earlier" }));
    await waitFor(() => expect(apiMock.designRequests).toHaveBeenLastCalledWith(pane.id, 2));
    fireEvent.click(screen.getByRole("tab", { name: /Library/ }));
    fireEvent.click(await within(screen.getByRole("tabpanel", { name: /Library/ })).findByRole("button", { name: "Load earlier" }));
    await waitFor(() => expect(apiMock.designAssets).toHaveBeenLastCalledWith(pane.id, { pages: 2 }));
    expect(apiMock.designRequests).toHaveBeenLastCalledWith(pane.id, 2);
  });

  it("searches the library on the server by its words and stars favourites (plan clipboard:eomyn4R-tqpn stage 10)", async () => {
    const launch = asset("dasset:launch01", "x", 1600, 900, { description: "Spring launch banner" });
    const careers = asset("dasset:career01", "x", 1600, 900, { description: "Careers post", favorite: true });
    apiMock.designAssets.mockImplementation(async (_paneId: string, query: { q?: string; favorite?: boolean } = {}) =>
      ({ assets: query.q ? [launch] : query.favorite ? [careers] : [launch, careers] }));
    apiMock.setDesignAssetFavorite.mockResolvedValue({ asset: { ...launch, favorite: true } });
    render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
    fireEvent.click(await screen.findByRole("tab", { name: /Library/ }));
    const library = screen.getByRole("tabpanel", { name: /Library/ });
    await waitFor(() => expect(within(library).getAllByRole("button", { name: "Favourite" })).toHaveLength(2));
    // Each tile's star says whether it is a favourite; pressing it saves the opposite.
    const [launchStar, careersStar] = within(library).getAllByRole("button", { name: "Favourite" });
    expect([launchStar!.getAttribute("aria-pressed"), careersStar!.getAttribute("aria-pressed")]).toEqual(["false", "true"]);
    fireEvent.click(launchStar!);
    await waitFor(() => expect(apiMock.setDesignAssetFavorite).toHaveBeenCalledWith(pane.id, launch.id, true));

    // Typing waits for a pause, then asks the server (rankByWords over every asset).
    fireEvent.change(within(library).getByRole("searchbox", { name: "Search designs" }), { target: { value: "spring" } });
    await waitFor(() => expect(apiMock.designAssets).toHaveBeenCalledWith(pane.id, { q: "spring" }));
    await waitFor(() => expect(within(library).getAllByRole("button", { name: "Favourite" })).toHaveLength(1));
    fireEvent.change(within(library).getByRole("searchbox", { name: "Search designs" }), { target: { value: "" } });
    const favourites = within(library).getByRole("button", { name: /Favourites/ });
    fireEvent.click(favourites);
    expect(favourites.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(apiMock.designAssets).toHaveBeenCalledWith(pane.id, { favorite: true }));
    await waitFor(() => expect(within(library).getByRole("button", { name: "Favourite" }).getAttribute("aria-pressed")).toBe("true"));
  });

  it("uploads files to the designer's CLI from the Studio and the Library, showing its terminal", async () => {
    const actions: Array<{ paneId?: string; action?: string }> = [];
    const listener = (event: Event) => actions.push((event as CustomEvent<{ paneId?: string; action?: string }>).detail);
    window.addEventListener("space:terminal-pane-action", listener);
    try {
      render(<DesignPane pane={pane} isVisible terminal={<div>terminal</div>} />);
      expect((await screen.findByRole("tab", { name: /Requests/ })).getAttribute("aria-selected")).toBe("true");
      fireEvent.click(within(await openStudio()).getByRole("button", { name: /Upload files/ }));
      expect(actions).toEqual([{ paneId: pane.id, action: "upload" }]);
      expect(screen.getByRole("tab", { name: /Terminal/ }).getAttribute("aria-selected")).toBe("true");
      fireEvent.click(screen.getByRole("tab", { name: /Library/ }));
      fireEvent.click(within(screen.getByRole("tabpanel", { name: /Library/ })).getByRole("button", { name: /Upload files/ }));
      expect(actions).toHaveLength(2);
      expect(screen.getByRole("tab", { name: /Terminal/ }).getAttribute("aria-selected")).toBe("true");
    } finally {
      window.removeEventListener("space:terminal-pane-action", listener);
    }
  });
});
