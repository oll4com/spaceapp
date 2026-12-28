import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthMe, Provider, ProviderSettings } from "@space/contracts";
import { noteServerModules } from "../src/features/pane-visibility/server-modules.js";

const api = vi.hoisted(() => ({ updateProviderSettings: vi.fn() }));
vi.mock("../src/api.js", () => ({ api }));
vi.mock("../src/features/voice-input/VoiceSettingsCard.js", () => ({
  VoiceSettingsCard: () => <div data-testid="voice-card" />
}));
vi.mock("../src/features/nous/NousSettingsCard.js", () => ({
  NousSettingsCard: () => <div data-testid="nous-card" />
}));

import { AgentSettingsDock, type AgentSettingsCards } from "../src/features/settings/AgentSettingsDock.js";
import { WorkspaceSurface } from "../src/features/ui-theme/WorkspaceSurface.js";
import { openSettingsSearch, openSettingsSection } from "../src/features/settings/settings-section-request.js";

function stubCard(name: string) {
  return function StubCard(props: object) {
    return <div data-testid={`card-${name}`} data-props={JSON.stringify(props, (_key, value) => typeof value === "function" ? "fn" : value)} />;
  };
}

const cardNames: (keyof AgentSettingsCards)[] = [
  "EnvironmentPreset", "GoogleAccount", "UiTheme", "Docks", "Panes", "Widgets", "DateTime", "AppDiagnostics", "Releases",
  "SourceControlPublishing", "TelegramIntegration", "Plugins", "AgentCapabilities", "KeyboardAutocorrect", "PromptVariables",
  "ConfigurationMigration", "Copilots"
];
const cards = Object.fromEntries(cardNames.map((name) => [name, stubCard(name)])) as unknown as AgentSettingsCards;

const providers = [
  { id: "provider:a", displayName: "Alpha", routeProfile: "default", backingProviderId: "openai", type: "OPENAI" },
  { id: "provider:b", displayName: "Bravo", routeProfile: null, backingProviderId: null, type: "ANTHROPIC" }
] as unknown as Provider[];
const providerSettings = { defaultProviderId: "provider:a" } as ProviderSettings;
const adminAuth = { isAuthenticated: true, user: { id: "user:admin", role: "ADMIN" } } as unknown as AuthMe;

const sectionTitles = [
  "Account & Google", "Appearance", "Docks", "Panes", "Widgets", "Date & time", "Diagnostics", "Releases", "Default provider",
  "GitHub & Gitea", "Telegram notifications", "Plugins", "Agent capabilities", "Voice input",
  "Keyboard autocorrection", "Prompt variables", "Notifications", "Backup & migration", "Copilots"
];

/** Sections mount their content on first open. */
function openSection(title: string) {
  const section = screen.getByRole("button", { name: title, hidden: true });
  const group = section.closest<HTMLElement>("[data-settings-group]")!;
  if (group.hidden) {
    const back = screen.queryByRole("button", { name: "All settings" });
    if (back) fireEvent.click(back);
    fireEvent.click(document.querySelector(`[data-settings-page="${group.dataset.settingsGroup}"]`)!);
  }
  fireEvent.click(section);
}

function renderDock(overrides: Partial<ComponentProps<typeof AgentSettingsDock>> = {}) {
  const props: ComponentProps<typeof AgentSettingsDock> = {
    cards,
    adminMode: true,
    onOpenSetup: vi.fn(),
    canManageCliRuntimes: true,
    canManageDiagnostics: true,
    canManageSourceControl: true,
    canManageTelegram: true,
    currentAppearance: "system",
    currentIconPack: "lucide",
    currentUiTheme: "modern",
    isCodexEnabled: true,
    suppressNotifications: false,
    providerSettings,
    providers,
    onUiThemeApply: vi.fn(),
    onSuppressNotificationsChange: vi.fn(),
    onProviderSettingsRefresh: vi.fn(),
    auth: adminAuth,
    ...overrides
  } as ComponentProps<typeof AgentSettingsDock>;
  return { props, view: render(<AgentSettingsDock {...props} />) };
}

describe("AgentSettingsDock", () => {
  beforeEach(() => {
    window.localStorage.clear();
    api.updateProviderSettings.mockReset();
  });
  afterEach(() => cleanup());

  it("renders the admin sections with the injected settings cards", () => {
    const { props } = renderDock();
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toBeTruthy();
    for (const group of ["Workspace", "Personal", "Assistants & AI", "Accounts & connections", "Maintenance"]) {
      expect(screen.getByRole("button", { name: group })).toBeTruthy();
    }
    // The Source Control dock shows the deploy queue and the CLI dock the worktree default and CLI pane controls.
    for (const title of ["Deploy queue", "Git worktrees", "CLI pane controls"]) expect(screen.queryByRole("button", { name: title, hidden: true })).toBeNull();
    // Codex chooses its own model and thinking depth: Settings has no Codex CLI defaults.
    expect(screen.queryByRole("button", { name: "Codex CLI defaults" })).toBeNull();
    for (const title of sectionTitles) openSection(title);
    for (const name of cardNames) expect(screen.getAllByTestId(`card-${name}`).length).toBe(1);
    expect(JSON.parse(screen.getByTestId("card-EnvironmentPreset").dataset.props!)).toEqual({
      isAdmin: true, canManageCliRuntimes: true, userId: "user:admin"
    });
    expect(screen.getByTestId("voice-card")).toBeTruthy();
    expect(screen.getByLabelText("Global provider settings").textContent).toContain("Route: default / openai");
    openSection("Account & Google");
    fireEvent.click(screen.getByRole("button", { name: "Open setup wizard" }));
    expect(props.onOpenSetup).toHaveBeenCalledTimes(1);
  });

  it("keeps everyday settings for users and hides installation cards", () => {
    renderDock({
      adminMode: false,
      canManageCliRuntimes: false,
      canManageDiagnostics: false,
      canManageSourceControl: false,
      canManageTelegram: false,
      auth: { isAuthenticated: true, user: { id: "user:b", role: "USER" } } as unknown as AuthMe
    });
    expect(screen.queryByRole("button", { name: "Open setup wizard", hidden: true })).toBeNull();
    for (const title of ["Diagnostics", "Releases", "Default provider", "GitHub & Gitea", "Telegram notifications", "Agent capabilities"]) {
      expect(screen.queryByRole("button", { name: title, hidden: true })).toBeNull();
    }
    openSection("Plugins");
    for (const name of ["AppDiagnostics", "Releases", "SourceControlPublishing", "TelegramIntegration"] as const) {
      expect(screen.queryByTestId(`card-${name}`)).toBeNull();
    }
    expect(screen.queryByLabelText("Global provider settings")).toBeNull();
    expect(screen.getByTestId("card-Plugins")).toBeTruthy();
  });

  it("hides Job Copilot when the server runs without its module (public install)", () => {
    noteServerModules({ optionalModules: ["telegram"] });
    try {
      renderDock();
      expect(screen.queryByRole("button", { name: "Copilots", hidden: true })).toBeNull();
      expect(screen.getByRole("button", { name: "Telegram notifications", hidden: true })).toBeTruthy();
    } finally {
      noteServerModules({ optionalModules: ["games", "job-copilot", "mail-copilot", "marketing-copilot", "freelance-copilot", "design", "app-studio", "video", "security-copilot", "monitoring-copilot", "engineer-copilot", "mail-campaigns", "channels", "telegram", "waitlist", "desktop-updates", "browser"] });
    }
  });

  it("shows how updates work instead of a login password in the desktop app, and search finds updates and OpenCode", () => {
    noteServerModules({ localOwner: true });
    try {
      renderDock();
      expect(screen.queryByRole("button", { name: "Login password", hidden: true })).toBeNull();
      const search = screen.getByRole("searchbox", { name: "Search settings" });
      fireEvent.change(search, { target: { value: "update" } });
      expect(screen.getByRole("button", { name: "Updates" })).toBeTruthy();
      fireEvent.change(search, { target: { value: "opencode" } });
      expect(screen.getByRole("button", { name: "Panes" })).toBeTruthy();
    } finally { noteServerModules({ localOwner: false }); }
  });

  it("saves the default provider and reports failures", async () => {
    const updated = { defaultProviderId: "provider:b" } as ProviderSettings;
    api.updateProviderSettings.mockResolvedValueOnce(updated);
    const settingsEvents: Event[] = [];
    const listener = (event: Event) => settingsEvents.push(event);
    window.addEventListener("space:agent-pane-settings-updated", listener);
    const { props } = renderDock();
    openSection("Default provider");
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: "Default provider" }), { target: { value: "provider:b" } });
    });
    expect(api.updateProviderSettings).toHaveBeenCalledWith({ defaultProviderId: "provider:b" });
    expect(props.onProviderSettingsRefresh).toHaveBeenCalledWith(updated);
    expect(settingsEvents).toHaveLength(1);
    window.removeEventListener("space:agent-pane-settings-updated", listener);
    api.updateProviderSettings.mockRejectedValueOnce(new Error("Provider offline"));
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: "Default provider" }), { target: { value: "provider:b" } });
    });
    expect(screen.getByText(/Provider offline/).closest("[role=alert]")?.textContent).toBe("The default provider could not be changed: Provider offline");
  });

  it("shows a positive notifications switch that forwards the suppress setting", () => {
    const { props, view } = renderDock();
    openSection("Notifications");
    const show = screen.getByRole("switch", { name: "Show notifications" }) as HTMLInputElement;
    expect(show.checked).toBe(true);
    fireEvent.click(show);
    expect(props.onSuppressNotificationsChange).toHaveBeenCalledWith(true);
    view.rerender(<AgentSettingsDock {...props} suppressNotifications />);
    expect((screen.getByRole("switch", { name: "Show notifications" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Pop-up messages and alerts are hidden for your account.")).toBeTruthy();
  });

  it("explains each section in plain words and says who it affects", () => {
    renderDock();
    openSection("Appearance");
    const appearance = screen.getByRole("button", { name: "Appearance" }).closest("section")!;
    const about = appearance.querySelector<HTMLElement>('[aria-label="About Appearance"]')!;
    expect(document.getElementById(about.getAttribute("aria-describedby")!)?.textContent).toMatch(/Change how Space looks/);
    expect(appearance.querySelector(".settings-scope")).toBeNull();
    openSection("Backup & migration");
    const backup = screen.getByRole("button", { name: "Backup & migration" }).closest("section")!;
    expect(backup.querySelector(".settings-scope")?.textContent).toBe("Affects: Everyone on this Space");
  });

  it("finds sections by title, description, help and keywords", () => {
    const { view } = renderDock();
    const search = screen.getByRole("searchbox", { name: "Search settings" });
    const section = (title: string) => screen.getByRole("button", { name: title, hidden: true }).closest("section")!;
    fireEvent.change(search, { target: { value: "dark mode" } });
    expect(section("Appearance").hidden).toBe(false);
    expect(section("Telegram notifications").hidden).toBe(true);
    expect(view.container.querySelector(".agent-settings-dock")?.getAttribute("data-searching")).toBe("true");
    fireEvent.change(search, { target: { value: "phone" } });
    expect(section("Telegram notifications").hidden).toBe(false);
    expect(section("Appearance").hidden).toBe(true);
    // The featured environment card and the setup wizard row follow the search too.
    expect(screen.getByTestId("card-EnvironmentPreset").closest(".settings-searchable")?.hasAttribute("hidden")).toBe(true);
    fireEvent.change(search, { target: { value: "wizard" } });
    expect(screen.getByRole("button", { name: "Open setup wizard", hidden: true }).closest(".settings-searchable")?.hasAttribute("hidden")).toBe(false);
    // rc11 on Windows: "Nous" led to Language (its help mentions Nous) and "CLI providers" found nothing.
    fireEvent.change(search, { target: { value: "nous" } });
    expect([section("Nous"), section("Language")].map((item) => item.getAttribute("data-title-match"))).toEqual(["true", null]);
    // 1.3.1 on Windows: a copilot that is off has no section of its own, so its switch in Modules must answer.
    fireEvent.change(search, { target: { value: "Job Copilot" } });
    expect(section("Modules").hidden).toBe(false);
    fireEvent.change(search, { target: { value: "CLI providers" } });
    expect(section("Default provider").hidden).toBe(false);
    fireEvent.keyDown(search, { key: "Escape" });
    expect((search as HTMLInputElement).value).toBe("");
    expect(section("Telegram notifications").hidden).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("No settings match");
  });

  it("shows only what matches when asked with a search text", () => {
    act(() => openSettingsSearch("dark mode"));
    renderDock();
    expect((screen.getByRole("searchbox", { name: "Search settings" }) as HTMLInputElement).value).toBe("dark mode");
    expect(screen.getByRole("button", { name: "Telegram notifications", hidden: true }).closest("section")!.hidden).toBe(true);
  });

  it("opens Nous at its provider and model on request, also when asked before the dock mounted, and finds it by provider", () => {
    act(() => openSettingsSection("nous"));
    renderDock();
    const nous = screen.getByRole("button", { name: "Nous", hidden: true }).closest("section")!;
    expect(nous.getAttribute("data-open")).toBe("true");
    expect(screen.getByTestId("nous-card")).toBeTruthy();
    const search = screen.getByRole("searchbox", { name: "Search settings" });
    fireEvent.change(search, { target: { value: "openrouter" } });
    expect(nous.hidden).toBe(false);
    fireEvent.change(search, { target: { value: "provider" } });
    expect(nous.hidden).toBe(false);
  });

  it("opens fullscreen with a groups list and leaves it with Escape", () => {
    const { view } = renderDock();
    const dock = view.container.querySelector(".agent-settings-dock")!;
    fireEvent.click(screen.getByRole("button", { name: "Open settings fullscreen" }));
    expect(dock.classList.contains("is-fullscreen")).toBe(true);
    expect(screen.getByRole("dialog", { name: "Settings" })).toBe(dock);
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Settings groups" });
    expect(within(nav).getAllByRole("button").map((button) => button.getAttribute("aria-label")))
      .toEqual(["Workspace", "Personal", "Assistants & AI", "Accounts & connections", "Maintenance"]);
    const shown = () => [...dock.querySelectorAll<HTMLElement>("[data-settings-group]:not([hidden])")].map((group) => group.dataset.settingsGroup);
    expect(shown()).toEqual(["workspace"]);
    fireEvent.click(within(nav).getByRole("button", { name: "Maintenance" }));
    expect(shown()).toEqual(["maintenance"]);
    expect(within(nav).getByRole("button", { name: "Maintenance" }).getAttribute("aria-current")).toBe("page");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(dock.classList.contains("is-fullscreen")).toBe(false);
    expect(screen.getByRole("button", { name: "Open settings fullscreen" })).toBeTruthy();
  });

  it("goes from the categories to one's sections and back, and a section request opens its category", () => {
    const { view } = renderDock();
    const shown = () => [...view.container.querySelectorAll<HTMLElement>("[data-settings-group]:not([hidden])")].map((group) => group.dataset.settingsGroup);
    expect(shown()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Personal" }));
    expect(shown()).toEqual(["personal"]);
    expect(screen.queryByRole("navigation", { name: "Settings groups" })).toBeNull();
    const back = screen.getByRole("button", { name: "All settings" });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect(shown()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Personal" }));
    // Search looks in every category, and clearing it leaves the focus in the search field.
    const search = screen.getByRole("searchbox", { name: "Search settings" });
    search.focus();
    fireEvent.change(search, { target: { value: "theme" } });
    expect(shown()).toHaveLength(5);
    fireEvent.change(search, { target: { value: "" } });
    expect(shown()).toEqual([]);
    expect(document.activeElement).toBe(search);
    act(() => openSettingsSection("password"));
    expect(shown()).toEqual(["connections"]);
    expect(screen.getByRole("button", { name: "Login password" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("offers no fullscreen inside the Workspace menu, which shows docks in place", () => {
    const { props } = renderDock();
    cleanup();
    render(<WorkspaceSurface><AgentSettingsDock {...props} /></WorkspaceSurface>);
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open settings fullscreen" })).toBeNull();
  });

  it("keeps an opened section's header in view", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderDock();
    openSection("Appearance");
    const header = screen.getByRole("button", { name: "Appearance" }).closest("h3");
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(header);
    scrollIntoView.mockClear();
    openSection("Appearance");
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("offers the WireGuard file only inside a SpaceApp desktop app whose bridge has it", async () => {
    renderDock();
    expect(screen.queryByRole("button", { name: "WireGuard file", hidden: true })).toBeNull();
    cleanup();

    const unset = { set: false, active: false, lastError: null };
    const wireGuard = {
      status: vi.fn(async () => unset),
      choose: vi.fn(async () => ({ set: true, active: false, lastError: "handshake timed out" })),
      remove: vi.fn(async () => unset)
    };
    (window as unknown as { spaceDesktop?: unknown }).spaceDesktop = { isDesktop: true, wireGuard };
    try {
      renderDock();
      openSection("WireGuard file");
      expect(await screen.findByText("Not set: SpaceApp connects directly.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Choose WireGuard file…" })); });
      expect(wireGuard.choose).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Set.")).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toContain("handshake timed out");
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove" })); });
      expect(wireGuard.remove).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Not set: SpaceApp connects directly.")).toBeTruthy();
    } finally {
      delete (window as unknown as { spaceDesktop?: unknown }).spaceDesktop;
    }
  });
});
