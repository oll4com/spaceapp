import { useEffect, useRef, useState } from "react";
import type { AgentPaneSession, AuthMe, Pane, Provider, ProviderSettings } from "@space/contracts";
import { api } from "../../api.js";
import { RecoverableSurface } from "../SurfaceErrorBoundary.js";
import { DockFullscreenButton, DockNotice, useDockFullscreen } from "../dock-kit/DockKit.js";
import { useWorkspaceSurface } from "../ui-theme/WorkspaceSurface.js";
import {
  Activity,
  ArrowUpDown,
  Bell,
  Bot,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Compass,
  GitBranch,
  Grid2X2,
  Hash,
  Keyboard,
  Mic,
  Nous,
  Palette,
  PanelLeft,
  PanelsTopLeft,
  Plug,
  Rocket,
  Wrench,
  KeyRound,
  Network,
  Search,
  ServerCog,
  Sparkles,
  Users,
  Youtube,
  History,
  Languages,
  PenLine
} from "../ui-theme/app-icons.js";
import { VoiceSettingsCard } from "../voice-input/VoiceSettingsCard.js";
import { YouTubeSettingsCard } from "../browser-pane/YouTubeSummarySettingsCard.js";
import { RoomLimitSettingsCard } from "../rooms-dock/RoomLimitSettingsCard.js";
import { HistoryPeriodSettingsCard } from "../history-period/HistoryPeriodSettingsCard.js";
import { TaskTitleSettings } from "../task-titles/TaskTitleSettings.js";
import { PaneHibernateSettingsCard } from "../pane-hibernate/PaneHibernateSettingsCard.js";
import { BrowserIdleSettingsCard } from "./BrowserIdleSettingsCard.js";
import { ModulesSettingsCard } from "./ModulesSettingsCard.js";
import { UiLanguageSettingsCard } from "../ui-language/UiLanguageSettingsCard.js";
import { WebRelaySettingsCard } from "./WebRelaySettingsCard.js";
import { WireGuardFileSettingsCard, desktopWireGuardBridge } from "./WireGuardFileSettingsCard.js";
import { LoginPasswordSettingsCard } from "./LoginPasswordSettingsCard.js";
import { TransferSettingsCard } from "./TransferSettingsCard.js";
import { SignatureLibrary } from "../agent-files/SignatureLibrary.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import type { ModernAppearance, ModernIconPack, UiBackground, UiTheme } from "../../ui-theme.js";
import { SettingsDisclosure, SettingsGroup, SettingsSearchable, SettingsSections, claimSettingsRequest } from "./SettingsDisclosure.js";
import { SettingsLabel } from "./SettingsLabel.js";
import { settingsCardLoadingFallback } from "./settings-card-loading.js";
import type { EnvironmentPresetCard } from "./EnvironmentPresetCard.js";
import type { GoogleAccountSettingsCard } from "../auth/GoogleAccountSettingsCard.js";
import type { UiThemeSettingsCard } from "../ui-theme/UiThemeSettingsCard.js";
import type { DocksSettingsCard } from "./DocksSettingsCard.js";
import type { PanesSettingsCard } from "./PanesSettingsCard.js";
import type { WidgetsSettingsCard } from "./WidgetsSettingsCard.js";
import type { DateTimeSettingsCard } from "../date-time-settings/DateTimeSettingsCard.js";
import type { AppDiagnosticsSettingsCard } from "../app-diagnostics/AppDiagnosticsSettingsCard.js";
import type { ReleasesSettingsCard } from "../releases/ReleasesSettingsCard.js";
import type { SourceControlPublishingCard } from "../source-control-publishing/SourceControlPublishingCard.js";
import type { TelegramIntegrationCard } from "../telegram-integration/TelegramIntegrationCard.js";
import type { PluginsSettingsCard } from "../plugins/PluginsSettingsCard.js";
import type { AgentCapabilitiesCard } from "../agent-tools/AgentCapabilitiesCard.js";
import type { KeyboardAutocorrectSettingsCard } from "../keyboard-autocorrect/KeyboardAutocorrectSettingsCard.js";
import type { PromptVariablesSettingsCard } from "../prompt-variables/PromptVariablesSettingsCard.js";
import type { ConfigurationMigrationCard } from "./ConfigurationMigrationCard.js";
import type { DotSettingsRequest, DotsSettingsCard } from "../agent-pane/DotsSettingsCard.js";
import { COPILOT_KINDS } from "../copilot-kit/copilot-kind.js";
import type { CopilotsSettingsCard } from "../copilot-kit/CopilotsSettingsCard.js";
import { NotificationSettingsCard } from "../notifications/NotificationSettingsCard.js";
import { NousSettingsCard } from "../nous/NousSettingsCard.js";
import { useSettingsSectionRequest } from "./settings-section-request.js";
import { localOwner, publicInstall, serverModuleOn } from "../pane-visibility/server-modules.js";

// The Settings dock (and the Workspace "Advanced settings" page): a search field and the categories; a
// category opens its sections, each with plain-language help.

/** The settings cards the dock renders; App declares them with lazyWithPreload. */
export interface AgentSettingsCards {
  EnvironmentPreset: typeof EnvironmentPresetCard;
  GoogleAccount: typeof GoogleAccountSettingsCard;
  UiTheme: typeof UiThemeSettingsCard;
  Docks: typeof DocksSettingsCard;
  Panes: typeof PanesSettingsCard;
  Widgets: typeof WidgetsSettingsCard;
  DateTime: typeof DateTimeSettingsCard;
  AppDiagnostics: typeof AppDiagnosticsSettingsCard;
  Releases: typeof ReleasesSettingsCard;
  SourceControlPublishing: typeof SourceControlPublishingCard;
  TelegramIntegration: typeof TelegramIntegrationCard;
  Plugins: typeof PluginsSettingsCard;
  AgentCapabilities: typeof AgentCapabilitiesCard;
  KeyboardAutocorrect: typeof KeyboardAutocorrectSettingsCard;
  PromptVariables: typeof PromptVariablesSettingsCard;
  ConfigurationMigration: typeof ConfigurationMigrationCard;
  Dots: typeof DotsSettingsCard;
  Copilots: typeof CopilotsSettingsCard;
}

const AGENT_PANE_SETTINGS_EVENT = "space:agent-pane-settings-updated";

/** The categories: the dock opens on their list, one opens its sections. */
const settingsGroups = [
  { key: "workspace", title: "Workspace", description: "Docks, panes, widgets and limits.", icon: PanelsTopLeft },
  { key: "personal", title: "Personal", description: "Appearance, language, notifications and voice.", icon: Palette },
  { key: "assistants", title: "Assistants & AI", description: "Your assistants, copilots and the services they use.", icon: Bot },
  { key: "connections", title: "Accounts & connections", description: "Your accounts and outside services.", icon: KeyRound },
  { key: "maintenance", title: "Maintenance", description: "Backup, updates and options for everyone on this Space.", icon: Wrench }
] as const;
type SettingsGroupKey = typeof settingsGroups[number]["key"];

function dispatchAgentPaneSettingsUpdated(paneId: string | null, session?: AgentPaneSession) {
  window.dispatchEvent(new CustomEvent(AGENT_PANE_SETTINGS_EVENT, { detail: { paneId, session } }));
}

function providerRouteLabel(provider: Provider): string {
  return [provider.routeProfile ?? "custom", provider.backingProviderId ?? provider.type.toLowerCase()].join(" / ");
}

export function AgentSettingsDock({
  cards,
  adminMode,
  onOpenSetup,
  canManageCliRuntimes,
  canManageDiagnostics,
  canManageSourceControl,
  canManageTelegram,
  currentAppearance,
  currentBackground = "spaceapp",
  currentIconPack,
  currentUiTheme,
  currentGlassTint,
  onGlassTintChange,
  isCodexEnabled,
  isHarnessEnabled = true,
  suppressNotifications,
  providerSettings,
  providers,
  gitPluginsActive,
  onUiThemeApply,
  onSuppressNotificationsChange,
  onProviderSettingsRefresh,
  auth,
  onAuthRefresh,
  onRoomLimitSaved,
  roomId = null,
  dotSettingsRequest = null
}: {
  /** The lazily loaded settings cards (declared, and preloaded at idle, by App). */
  cards: AgentSettingsCards;
  adminMode: boolean;
  onOpenSetup: () => void;
  activePane?: Pane | null;
  canManageCliRuntimes: boolean;
  canManageDiagnostics: boolean;
  canManageSourceControl: boolean;
  canManageTelegram: boolean;
  currentAppearance: ModernAppearance;
  currentBackground?: UiBackground;
  currentIconPack: ModernIconPack;
  currentUiTheme: UiTheme;
  currentGlassTint?: number;
  onGlassTintChange?: (tint: number) => void;
  isCodexEnabled: boolean;
  isHarnessEnabled?: boolean;
  suppressNotifications: boolean;
  providerSettings: ProviderSettings | null;
  providers: Provider[];
  gitPluginsActive?: boolean;
  onUiThemeApply: (selection: { appearance: ModernAppearance; background: UiBackground; iconPack: ModernIconPack; theme: UiTheme }) => void;
  onSuppressNotificationsChange: (suppressed: boolean) => void;
  onProviderSettingsRefresh: (settings: ProviderSettings) => void;
  auth?: AuthMe | null;
  onAuthRefresh?: () => Promise<void>;
  onRoomLimitSaved?: (limit: number) => void;
  /** The current room: Dot memory, tools and evaluation runs there. */
  roomId?: string | null;
  /** Opens Settings → Dots at a Dot and section (from a Dot pane). */
  dotSettingsRequest?: DotSettingsRequest | null;
}) {
  const {
    EnvironmentPreset: LazyEnvironmentPresetCard,
    GoogleAccount: LazyGoogleAccountSettingsCard,
    UiTheme: LazyUiThemeSettingsCard,
    Docks: LazyDocksSettingsCard,
    Panes: LazyPanesSettingsCard,
    Widgets: LazyWidgetsSettingsCard,
    DateTime: LazyDateTimeSettingsCard,
    AppDiagnostics: LazyAppDiagnosticsSettingsCard,
    Releases: LazyReleasesSettingsCard,
    SourceControlPublishing: LazySourceControlPublishingCard,
    TelegramIntegration: LazyTelegramIntegrationCard,
    Plugins: LazyPluginsSettingsCard,
    AgentCapabilities: LazyAgentCapabilitiesCard,
    KeyboardAutocorrect: LazyKeyboardAutocorrectSettingsCard,
    PromptVariables: LazyPromptVariablesSettingsCard,
    ConfigurationMigration: LazyConfigurationMigrationCard,
    Dots: LazyDotsSettingsCard,
    Copilots: LazyCopilotsSettingsCard
  } = cards;
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [providerPending, setProviderPending] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [isFullscreen, setIsFullscreen] = useDockFullscreen();
  // The Workspace menu shows docks in place, so fullscreen is offered only in the dock itself.
  const inWorkspaceMenu = useWorkspaceSurface();
  const dockRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<SettingsGroupKey | null>(null);
  // The page the user just left by a click: focus follows that move only, never a search or a section request.
  const leftPage = useRef<SettingsGroupKey | null | undefined>(undefined);
  const searching = Boolean(query.trim());
  // Fullscreen shows the categories beside the sections, so one is always open.
  const shownPage = page ?? (isFullscreen ? "workspace" : null);
  // Every group stays mounted, so drafts, search and section requests reach the hidden ones.
  const group = (key: SettingsGroupKey) => {
    const { title, description } = settingsGroups.find((entry) => entry.key === key)!;
    return { groupKey: key, title, description, hidden: !searching && shownPage !== key };
  };
  function openPage(next: SettingsGroupKey | null) {
    leftPage.current = isFullscreen ? undefined : page;
    setPage(next);
    setQuery("");
    dockRef.current?.scrollTo?.({ top: 0 });
  }

  const defaultProvider = providers.find((provider) => provider.id === providerSettings?.defaultProviderId) ?? null;

  async function selectDefaultProvider(providerId: string) {
    if (!isCodexEnabled || !providerId || providerId === providerSettings?.defaultProviderId) return;
    setProviderPending(true);
    setProviderError(null);
    try {
      const updated = await api.updateProviderSettings({ defaultProviderId: providerId });
      onProviderSettingsRefresh(updated);
      dispatchAgentPaneSettingsUpdated(null);
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : t("Default provider update failed"));
    } finally {
      setProviderPending(false);
    }
  }

  const isAdmin = auth?.user?.role === "ADMIN";
  const canManageInstallation = isAdmin || auth?.user?.role === "OPERATOR";
  const sectionRequest = useSettingsSectionRequest();
  useEffect(() => {
    if (sectionRequest?.query && claimSettingsRequest("search", sectionRequest.nonce)) setQuery(sectionRequest.query);
  }, [sectionRequest]);
  const wireGuardBridge = desktopWireGuardBridge();
  const dotsRequest = dotSettingsRequest ? { key: "dots", nonce: dotSettingsRequest.nonce } : null;
  const request = (sectionRequest?.nonce ?? 0) > (dotsRequest?.nonce ?? 0) ? sectionRequest : dotsRequest;
  const requestKey = request?.key;
  const requestNonce = request?.nonce;
  // A requested section opens with its category.
  useEffect(() => {
    if (!requestKey || requestNonce === undefined || !claimSettingsRequest(`page:${requestKey}`, requestNonce)) return;
    const section = [...dockRef.current?.querySelectorAll<HTMLElement>("[data-section]") ?? []].find((entry) => entry.dataset.section === requestKey);
    const key = section?.closest<HTMLElement>("[data-settings-group]")?.dataset.settingsGroup;
    const target = settingsGroups.find((entry) => entry.key === key);
    leftPage.current = undefined;
    if (target) { setQuery(""); setPage(target.key); }
  }, [requestKey, requestNonce]);

  return (
    <div ref={dockRef} className={`dock-panel settings-dock agent-settings-dock basic-settings-dock${isFullscreen ? " is-fullscreen" : ""}`}
      data-searching={searching ? "true" : undefined} role={isFullscreen ? "dialog" : undefined}
      aria-modal={isFullscreen || undefined} aria-label={isFullscreen ? t("Settings") : undefined}>
      {/* The shell header already names this dock (Settings or Advanced settings); fullscreen covers it. */}
      <SettingsSections request={request} query={query} revealOnOpen>
      <div className="settings-dock-toolbar">
        {isFullscreen ? <h2 className="settings-dock-fullscreen-title">{t("Settings")}</h2> : null}
        <div className="settings-search">
          <Search aria-hidden="true" />
          <input type="search" name="settings-search" aria-label={t("Search settings")} placeholder={t("Search settings")}
            value={query} onChange={(event) => { leftPage.current = undefined; setQuery(event.target.value); }}
            onKeyDown={(event) => { if (event.key === "Escape" && query) { event.stopPropagation(); leftPage.current = undefined; setQuery(""); } }} />
        </div>
        {inWorkspaceMenu ? null : <DockFullscreenButton name="settings" active={isFullscreen} onToggle={() => setIsFullscreen((value) => !value)} />}
      </div>
      {isFullscreen || (!page && !searching) ? (
        <nav className="settings-dock-nav" aria-label={t("Settings groups")}>
          {settingsGroups.map(({ key, title, description, icon: Icon }) => (
            <button key={key} type="button" data-settings-page={key} aria-label={t(title)} aria-description={t(description)} aria-current={isFullscreen && !searching && shownPage === key ? "page" : undefined}
              autoFocus={leftPage.current === key} onClick={() => openPage(key)}>
              <Icon aria-hidden="true" />
              <span><strong>{t(title)}</strong><small>{t(description)}</small></span>
              <ChevronRight aria-hidden="true" />
            </button>
          ))}
        </nav>
      ) : null}
      {page && !isFullscreen && !searching ? (
        <button type="button" className="settings-dock-back" autoFocus={leftPage.current !== undefined} onClick={() => openPage(null)}>
          <ChevronLeft aria-hidden="true" />{t("All settings")}
        </button>
      ) : null}
      <div className="settings-dock-body">
      <div className="settings-search-empty" role="status">{t("No settings match “{query}”. Try another word.", { query: query.trim() })}</div>

      <SettingsGroup {...group("workspace")}>
        <SettingsSearchable keywords={`workspace environment custom max everything all tools docks panes widgets clis ${t("Workspace environment")}`}>
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <LazyEnvironmentPresetCard
              isAdmin={isAdmin}
              canManageCliRuntimes={canManageCliRuntimes}
              userId={auth?.user?.id}
            />
          </RecoverableSurface>
        </SettingsSearchable>

        <SettingsDisclosure sectionKey="rooms" title="Rooms, panes and browsers" description="How many you can open, and when unused ones close or sleep." scope="Your account" icon={PanelLeft}
          help="Choose how many rooms you can open (6 unless you change it), how many panes each room holds (16), how many of them can be Browser panes (2) and how many tabs each browser holds (6). Test rooms that agents open for their checks never count against the room limit, and agents must delete them when their task ends. Browsers nobody uses close, and idle CLI panes sleep, after the times you set here."
          keywords="rooms room limit maximum how many test rooms agent proof panes per room browser browsers browser panes per room second browser tabs per browser tab limit idle unused browser cli pane close after minutes sleep sleeping hibernate memory suspend resume">
          <RoomLimitSettingsCard onRoomLimitSaved={onRoomLimitSaved} />
          <BrowserIdleSettingsCard />
          <PaneHibernateSettingsCard />
        </SettingsDisclosure>

        <SettingsDisclosure title="Docks" description="Side panels in your menu and toolbar." scope="Your account" icon={Grid2X2}
          help="Docks are the side panels, such as Files, Clipboard or Source Control. Turn off the ones you never use to keep your menu short. Nothing is deleted, and you can turn them back on at any time. Source control, worktrees and Demo Projects come with the Developer set: in Admin mode, open Accounts & connections → Setup wizard."
          keywords="side panel menu toolbar files clipboard source control">
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <LazyDocksSettingsCard
              gitPluginsActive={gitPluginsActive}
              isAdmin={isAdmin}
            />
          </RecoverableSurface>
        </SettingsDisclosure>

        <SettingsDisclosure title="Panes" description="Tools you can add to a room." scope="Your account" icon={PanelsTopLeft}
          help="Panes are the windows inside a room, such as Browser, Notes or YouTube (AI coding tools are managed in the CLI dock). Turn off the ones you don't need and they leave the Add menu."
          keywords="add menu window browser notes youtube room cli ai coding agents tools claude codex opencode gemini">
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <LazyPanesSettingsCard
              isHarnessEnabled={isHarnessEnabled}
            />
          </RecoverableSurface>
        </SettingsDisclosure>

        <SettingsDisclosure title="Widgets" description="Small floating tools on your desktop." scope="Your account" icon={Sparkles}
          help="Widgets are small tools that float over your workspace, such as a clock or AI usage meters. Turn one on to show it and off to hide it."
          keywords="floating clock quota usage desktop">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyWidgetsSettingsCard /></RecoverableSurface>
        </SettingsDisclosure>
      </SettingsGroup>

      <SettingsGroup {...group("personal")}>
        <SettingsDisclosure title="Appearance" description="Theme, light or dark colors, icons and background." scope="Your account" icon={Palette}
          help="Change how Space looks. Your choice is saved to your account, so every device you sign in on looks the same. Space reloads once to apply it."
          keywords="theme dark light mode colors icons background look">
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <LazyUiThemeSettingsCard
              currentAppearance={currentAppearance}
              currentBackground={currentBackground}
              currentIconPack={currentIconPack}
              currentTheme={currentUiTheme}
              currentGlassTint={currentGlassTint}
              onGlassTintChange={onGlassTintChange}
              onChange={onUiThemeApply}
            />
          </RecoverableSurface>
        </SettingsDisclosure>

        <SettingsDisclosure title="Date & time" description="Time zone and how dates and times are shown." scope="Your account" icon={Clock3}
          help="Choose your time zone and whether times use a 24-hour or AM/PM clock. Every date and time in Space follows this."
          keywords="clock timezone utc 24-hour format">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyDateTimeSettingsCard userId={auth?.user?.id} /></RecoverableSurface>
        </SettingsDisclosure>

        <SettingsDisclosure sectionKey="language" title="Language" description="Space's interface language, and the language Nous and agents write to you in." scope="Your account" icon={Languages}
          help="Two choices, English or Greek (Ελληνικά). Interface language: Space's own labels, buttons and menus. Agent language: Nous's replies, the steps in the Nous conversation, Needs you cards, decisions and notifications. Until you choose, the interface follows Voice input's language when that is Greek, and the agents follow the interface."
          keywords="language greek ελληνικά english γλώσσα translate needs you cards locale interface agent agents nous replies">
          <UiLanguageSettingsCard />
        </SettingsDisclosure>

        <SettingsDisclosure title="Signatures" description="Your saved hand signatures for signing documents." scope="Your account" icon={PenLine}
          help="Save one or more hand signatures, name them and choose the default. When you sign a PDF in Agent Files you pick which one goes on each spot, or draw a new one. Each saved signature is also a PNG in Agent Files › Signatures."
          keywords="signature signatures sign υπογραφή υπογραφές pdf document default draw">
          <SignatureLibrary />
        </SettingsDisclosure>

        <SettingsDisclosure sectionKey="history" title="History" description="How far back every history goes." scope="Your account" icon={History}
          help="Choose how far back histories such as Task runs go: 7, 14, 30, 60 or 90 days (90 is the most). Entries older than this are removed."
          keywords="history period retention days months log task runs keep older">
          <HistoryPeriodSettingsCard />
        </SettingsDisclosure>

        <SettingsDisclosure title="Notifications" description="Pop-ups, sounds, desktop and Telegram for every pane." scope="Your account" icon={Bell}
          help="Notifications tell you when mail arrives, a copilot needs you, or something finishes. Choose the channels (pop-up toasts, sound, desktop notifications in this browser, Telegram) and turn a source down on its own; turning notifications off hides the pop-ups only, the Notification Center still collects them."
          keywords="toast alerts messages notices quiet silence desktop telegram sound mail copilot notification center">
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <NotificationSettingsCard suppressNotifications={suppressNotifications} onSuppressNotificationsChange={onSuppressNotificationsChange} />
          </RecoverableSurface>
        </SettingsDisclosure>

        <SettingsDisclosure title="Voice input" description="Talk instead of typing." scope="Your account" icon={Mic}
          help="Speak your prompts instead of typing them. Turn the microphone on, then choose the language and whether your words are added to the text or replace it."
          keywords="microphone speech dictation talk transcription language">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><VoiceSettingsCard /></RecoverableSurface>
        </SettingsDisclosure>

        <SettingsDisclosure title="Keyboard autocorrection" description="Fix text typed in the wrong keyboard language." scope="Your account" icon={Keyboard}
          help="If you type with the wrong keyboard language active (for example Greek letters when you meant English), Space notices it. Press Alt+G to convert the text."
          keywords="layout greek english alt+g typing language">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyKeyboardAutocorrectSettingsCard /></RecoverableSurface>
        </SettingsDisclosure>

        <SettingsDisclosure title="Prompt variables" description="Short #names for text you reuse." scope="Your account" icon={Hash}
          help="Save text you use often under a short #name. Type #name in a prompt and Space puts the full text in its place when you send it."
          keywords="snippets shortcuts hashtag expansion reuse">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyPromptVariablesSettingsCard /></RecoverableSurface>
        </SettingsDisclosure>
      </SettingsGroup>

      <SettingsGroup {...group("assistants")}>
        {canManageInstallation ? <SettingsDisclosure sectionKey="nous" title="Nous" description={publicInstall() ? "The mind of SpaceApp: its provider and model, and work on your behalf." : "The mind of SpaceApp: its provider and model, work on your behalf, promote and approve Warm changes."} scope="Your account" icon={Nous}
          help={publicInstall() ? "Provider and models come first, then the model and effort for each kind of turn. Work on my behalf turns Nous on: it answers panes and copilots in every room and brings you only irreversible actions, third parties and direction. The Nous dock shows the same switches."
            : "Provider and models come first: the provider Nous runs on (Space, every provider in the Gateway order, or Codex, Claude, Gemini, OpenAI API, OpenRouter, DeepSeek alone), then the model and effort for each kind of turn. Work on my behalf turns Nous on: it answers panes and copilots in every room and brings you only releases, irreversible actions, third parties and direction. The next two let it promote dev to stable and approve Warm changes without asking you; the last one, on this device, lets it bring you to a pane that needs you. The Nous dock shows the same switches."}
          keywords={`nous mind provider model effort codex openai claude anthropic gemini antigravity openrouter deepseek work on my behalf autonomy focus bring me panes${publicInstall() ? "" : " promote dev stable warm approve"}`}>
          <NousSettingsCard sharedMemoryAdmin={isAdmin} />
        </SettingsDisclosure> : null}

        <SettingsDisclosure sectionKey="dots" title="Dots" description="Your six assistants: models, permissions and reminders." scope="Your account" icon={Bot}
          help="Dots are your built-in assistants. Choose which one opens first, which AI model it uses, how much it may do without asking you, and whether it may message you first."
          keywords="assistant model permissions email slack reminders">
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <LazyDotsSettingsCard roomId={roomId} isAdmin={isAdmin} request={dotSettingsRequest} />
          </RecoverableSurface>
        </SettingsDisclosure>

        {COPILOT_KINDS.some((kind) => serverModuleOn(kind.controlPrefix)) ? <SettingsDisclosure sectionKey="copilots" title="Copilots" description="Which AI agent and account each copilot opens with." scope="Your account" icon={Rocket}
          help="Pick a copilot, then the AI agent and account its new panes open with, on every device. Turn on asking to choose each time instead."
          keywords="job mail gmail email marketing freelance upwork clients design graphics app studio android ios video shorts captions security cve patch monitoring alerts engineer applications agent claude codex account default ask launch">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyCopilotsSettingsCard /></RecoverableSurface>
        </SettingsDisclosure> : null}

        <SettingsDisclosure sectionKey="youtube-summary" title="YouTube" description="The AI model that summarizes YouTube videos, and where and at what resolution Download saves them." scope="Your account" icon={Youtube}
          help="In a YouTube pane, Summarize with AI has this Gemini model watch the video you are on and write a short summary with its key points; Full text writes down everything said in it, from the video's captions when it has them. Download saves the video in the Agent Files folder and resolution chosen here, adds it to the Video library and tells you in Notifications when it is done. The YouTube pane's Settings button opens the same settings."
          keywords="youtube video summary summarize full text transcript ai gemini model antigravity download folder agent files resolution 4k 1080p">
          <YouTubeSettingsCard />
        </SettingsDisclosure>

        <SettingsDisclosure sectionKey="plugins" title="Plugins" description="Services your assistants can act through." scope="Installation" icon={Plug}
          help="Connect outside services, such as GitHub or Slack, so your assistants can work with them for you. A connected plugin works for every agent on this Space; built-in ones (such as Context7) start only when a task needs them. Repository providers (GitHub, Gitea and others) are personal: each person connects their own account. You can disconnect a service at any time."
          keywords="integrations github slack connect services accounts">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyPluginsSettingsCard canManage={canManageInstallation} /></RecoverableSurface>
        </SettingsDisclosure>
      </SettingsGroup>

      <SettingsGroup {...group("connections")}>
        {adminMode && canManageCliRuntimes ? <SettingsSearchable keywords={`setup wizard install connect tools accounts first time ${t("Setup wizard")}`}>
          <div className="settings-setup-shortcut">
            <Compass aria-hidden="true" />
            <span>
              <strong>{t("Setup wizard")}</strong>
              <small>{t("Connect AI tools and accounts step by step. You can stop and come back at any time.")}</small>
            </span>
            <button type="button" aria-label={t("Open setup wizard")} onClick={onOpenSetup}>{t("Open")}</button>
          </div>
        </SettingsSearchable> : null}

        <SettingsDisclosure sectionKey="account" title="Account & Google" description="Sign in with your Google account." scope="Your account" icon={Users}
          help="Link your Google account to sign in with one click. Your rooms and settings stay the same. Admins can also turn on Google sign-in for everyone here."
          keywords="google sign in login sso account email devices phone mobile app nous revoke linked spaceapp link remote">
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <LazyGoogleAccountSettingsCard auth={auth ?? null} onAuthRefresh={onAuthRefresh ?? (async () => {})} />
          </RecoverableSurface>
        </SettingsDisclosure>

        {localOwner() ? null : <SettingsDisclosure sectionKey="password" title="Login password" description="Change the password you sign in with." scope="Your account" icon={KeyRound}
          help="Confirm it is you with Google or a link mailed to you, then type the new password twice. No current password needed. Your other sessions are signed out; this one stays."
          keywords="password reset change login sign in forgot credentials κωδικός">
          <LoginPasswordSettingsCard googleAuthEnabled={auth ? Boolean(auth.googleAuthEnabled) : true} />
        </SettingsDisclosure>}

        {wireGuardBridge ? <SettingsDisclosure sectionKey="wireguard" title="WireGuard file" description="How this SpaceApp desktop app reaches your Space." scope="This browser" icon={Network}
          help="Choose the WireGuard .conf file your Space's admin gave you. SpaceApp keeps its own copy, reconnects through it, and tries your Space directly first. Remove it to connect directly again."
          keywords="wireguard vpn tunnel conf network desktop app connection">
          <WireGuardFileSettingsCard bridge={wireGuardBridge} />
        </SettingsDisclosure> : null}

        {adminMode ? <SettingsDisclosure sectionKey="web-relay" title="Web relay" description="Reach this Space from anywhere without an open port." scope="Installation" icon={Network}
          help="Shows whether this Space is connected to the SpaceApp web relay, its https address and its certificate. The relay is set up when SpaceApp is installed; with it off, this Space is reachable on your network only."
          keywords="web relay remote access internet address https certificate port open tunnel outside network">
          <WebRelaySettingsCard />
        </SettingsDisclosure> : null}

        {canManageSourceControl ? <SettingsDisclosure hidden={!adminMode} title="GitHub & Gitea" description="Let Space publish its own code." scope="Installation" icon={GitBranch}
          help="Only needed if Space should publish its own updates to your GitHub or Gitea repository. Paste an access token; Space checks it and never shows it again."
          keywords="github gitea token repository publish git">
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <LazySourceControlPublishingCard canManage={canManageSourceControl} />
          </RecoverableSurface>
        </SettingsDisclosure> : null}

        {canManageTelegram && serverModuleOn("telegram") ? <SettingsDisclosure hidden={!adminMode} title="Telegram notifications" description="Get a Telegram message when work finishes." scope="Installation" icon={Bell}
          help="Get a private Telegram message when an agent finishes a task. Create a bot in Telegram, paste its token here, then pair your chat."
          keywords="telegram bot messages phone alerts">
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <LazyTelegramIntegrationCard canManage={canManageTelegram} isCodexEnabled={isCodexEnabled} />
          </RecoverableSurface>
        </SettingsDisclosure> : null}
      </SettingsGroup>

      <SettingsGroup {...group("maintenance")}>
        <SettingsDisclosure title="Backup & migration" description="Save or restore rooms, panes and settings." scope="Installation" icon={ArrowUpDown}
          help="Download a backup file of your rooms, panes, bookmarks, plans and settings, or load one to restore them or move to another computer."
          keywords="backup restore export import move migrate file">
          <RecoverableSurface fallback={settingsCardLoadingFallback}>
            <LazyConfigurationMigrationCard canManageInstallation={canManageInstallation} />
          </RecoverableSurface>
        </SettingsDisclosure>

        {isAdmin ? <SettingsDisclosure sectionKey="transfer" title="Transfer" description="Move this Space's data to a new host." scope="Installation" icon={ArrowUpDown}
          help="Pair a fresh SpaceApp host by its code, keep it a warm copy with Sync, then cut over in seconds; Rollback brings the route back here. Only your data moves, encrypted and signed for the paired host."
          keywords="transfer move migrate new host server vm pair sync cutover rollback standby">
          <TransferSettingsCard />
        </SettingsDisclosure> : null}

        {isAdmin ? <SettingsDisclosure sectionKey="modules" title="Modules" description="Turn copilots, games and other parts of Space on or off." scope="Installation" icon={Plug}
          help="Each module adds panes, routes and background work. Turning one on or off restarts Space, usually in under a minute; your CLI panes keep running and your data stays. Where the switches are locked, SPACE_OPTIONAL_MODULES sets them."
          keywords="modules copilots job mail marketing freelance security monitoring engineer app studio campaigns browser games design video channels telegram optional features turn on off enable disable">
          <ModulesSettingsCard />
        </SettingsDisclosure> : null}

        {canManageCliRuntimes ? <SettingsDisclosure hidden={!adminMode} title="Default provider" description="The AI service new chats start with." scope="New sessions" icon={ServerCog}
          help="New chats and agents start with this AI service. Chats that already exist keep the one they use."
          keywords="ai service openai model chat agent cli providers">
          <section className="agent-settings-card settings-flat-card settings-provider-card" aria-label={t("Global provider settings")}>
            <label className="provider-default-select settings-flat-row">
              <SettingsLabel label="Provider" help="The AI service new chats and agents start with. Chats that already exist keep theirs; change it when you want new work to run on another service.">
                {!isCodexEnabled ? t("Codex is turned off, so the provider can't be changed.")
                  : defaultProvider ? t("Route: {route}", { route: providerRouteLabel(defaultProvider) }) : t("Loading providers…")}
              </SettingsLabel>
              <select
                aria-label={t("Default provider")}
                name="settings-default-provider"
                value={providerSettings?.defaultProviderId ?? ""}
                onChange={(event) => void selectDefaultProvider(event.target.value)}
                disabled={!isCodexEnabled || providerPending || providers.length === 0}
                title={!isCodexEnabled ? t("Enable Codex in Settings") : undefined}
              >
                {providers.length ? (
                  providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.displayName}
                    </option>
                  ))
                ) : (
                  <option value="">{t("No providers")}</option>
                )}
              </select>
            </label>
            {providerError ? (
              <DockNotice onDismiss={() => setProviderError(null)}>{t("The default provider could not be changed: {error}", { error: providerError })}</DockNotice>
            ) : null}
          </section>
        </SettingsDisclosure> : null}

        {isAdmin ? <SettingsDisclosure title="Agent capabilities" description="Skills and extra tools your AI coding agents may use." scope="Installation" icon={Sparkles}
          help="Skills are ready-made instructions an agent reads only when a task needs them; switch one off to stop every agent from using it. Tool servers (MCP) add abilities such as a browser and start only when needed; Routing keeps one away from a specific agent. The counts cover the last 30 days."
          keywords="skills mcp backends tools routing claude codex usage">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyAgentCapabilitiesCard /></RecoverableSurface>
        </SettingsDisclosure> : null}

        {isAdmin ? <SettingsDisclosure sectionKey="task-titles" title="Task titles" description="Automatic pane titles and summaries, and SpaceApp Model on or off." scope="Installation" icon={Sparkles}
          help="Space names each task and writes a short summary of it. Free models go first; subscription quota you already have is the fallback, never a new charge. SpaceApp Model runs on this machine's CPU: turn it on to name tasks first with it, where it is installed."
          keywords="task titles summaries pane names spaceapp model local cpu llama offline">
          <TaskTitleSettings />
        </SettingsDisclosure> : null}

        {canManageDiagnostics ? <SettingsDisclosure title="Diagnostics" description="Record technical details to find a problem." scope="Installation" icon={Activity}
          help="Turn this on only while you track down a problem. Space then keeps technical details, and a video of this tab if you choose, for 24 hours."
          keywords="debug recording problem bug support logs">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyAppDiagnosticsSettingsCard canManage={canManageDiagnostics} /></RecoverableSurface>
        </SettingsDisclosure> : null}

        {localOwner() ? <SettingsDisclosure title="Updates" description="SpaceApp updates itself." scope="Installation" icon={Rocket}
          help="SpaceApp looks for a new version when it starts and every 6 hours, and downloads it in the background. Running agents are never cut off."
          keywords="update updates upgrade version new release restart install">
          <p className="settings-flat-card">{t("A downloaded update is installed when you quit SpaceApp. To install it now, choose Restart to update in the SpaceApp icon's menu, in the tray or menu bar.")}</p>
        </SettingsDisclosure> : null}

        {canManageDiagnostics && !publicInstall() ? <SettingsDisclosure title="Releases" description="Publish tested changes to your Space." scope="Installation" icon={Rocket}
          help="New changes are tried on the test copy of Space (dev) first. Promote them here when you want them in the Space you use every day (stable). Live deploy progress is in the Source Control dock."
          keywords="update version promote dev stable deploy hotfix">
          <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyReleasesSettingsCard /></RecoverableSurface>
        </SettingsDisclosure> : null}
      </SettingsGroup>
      </div>
      </SettingsSections>
    </div>
  );
}
