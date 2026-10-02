import { CliShortcutUserContext } from "./features/terminal-pane/cli-shortcut-usage.js";
import { openManage, consolidatedResourceActions, consolidatedManageActions } from "./features/server-actions/manage-navigation.js";
import { useSpaceControlClient } from "./features/room-agent/space-control-client.js";
import { useRailOrder } from "./features/ui-theme/use-rail-order.js";
import { useTouchContextMenu } from "./features/ui-theme/use-touch-context-menu.js";
import { RailVisibilityMenu } from "./features/ui-theme/RailVisibilityMenu.js";
import { LiveSessionProvider } from "./features/live-pane/LiveSessionProvider.js";
import { LiveRailSession } from "./features/live-pane/LiveRailSession.js";
import { LiveRailContextMenu } from "./features/live-pane/LiveRailContextMenu.js";
import {
  DEFAULT_LOWER_RAIL_ITEMS,
  LOWER_RAIL_HIDDEN_KEY,
  LOWER_RAIL_LABELS,
  LOWER_RAIL_NON_HIDEABLE,
  LOWER_RAIL_VISIBILITY_IDS,
  railVisibilityItems,
  useRailVisibility,
  type RailVisibilityMenuState,
} from "./features/ui-theme/use-rail-visibility.js";
import { bindSpaceMediaVolume } from './space-audio.js';
import { AsteroidsGate } from "./features/asteroids/AsteroidsGate.js";
import { canPlayAsteroids } from "./features/asteroids/eligibility.js";
import { TaskTitleDetails } from "./features/task-titles/TaskTitleDetails.js";
import { TaskTitleSettings } from "./features/task-titles/TaskTitleSettings.js";
import { RecoverableSurface } from "./features/SurfaceErrorBoundary.js";
import { readDockSession, writeDockSession } from "./features/workspace-session.js";
import { SystemHealth, useResourceIndicators } from "./features/system-health/SystemHealth.js";
import { openSystemHealth, openSystemResources } from "./features/system-health/health-model.js";
import type { OskCliCommand } from "./features/osk-keyboard/cli-shortcuts.js";
import {
  AppIconProvider,
  Activity,
  ALargeSmall,
  ArrowRightLeft,
  Archive,
  Bookmark,
  Bot,
  Boxes,
  Camera,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  CheckCircle2,
  Chrome,
  CircleHelp,
  CircleStop,
  Clipboard,
  ClipboardList,
  Clock3,
  CodeXml,
  Columns2,
  Columns3,
  Copy,
  Cpu,
  Crosshair,
  Crop,
  Database,
  SlidersHorizontal,
  Dumbbell,
  Eraser,
  Eye,
  EyeOff,
  FileInput,
  Folder,
  FolderOpen,
  FolderPlus,
  Gauge,
  GitCompare,
  Globe,
  Grid2X2,
  GripVertical,
  HardDrive,
  History,
  Images,
  Keyboard,
  LayoutDashboard,
  Link as LinkIcon,
  ListFilter,
  ListTodo,
  Loader2,
  Lock,
  LogOut,
  Maximize2,
  MessageSquare,
  Mic,
  Minimize2,
  Minus,
  Monitor,
  MoreHorizontal,
  MoveHorizontal,
  Music2,
  Network,
  Paperclip,
  Palette,
  PanelLeft,
  PanelRight,
  PanelsTopLeft,
  PanelTopOpen,
  Pencil,
  PictureInPicture2,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  Save,
  Send,
  Search,
  ServerCog,
  Settings2,
  Bell,
  Bug,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  StickyNote,
  Shrink,
  Terminal,
  Timer,
  Trash2,
  Upload,
  Undo2,
  UserCheck,
  Users,
  Wrench,
  X,
  Youtube,
  Zap
} from "./features/ui-theme/app-icons.js";
import type { LucideIcon } from "./features/ui-theme/app-icons.js";
import { SensitiveDataMask } from "./features/sensitive-data/SensitiveDataMask.js";
import { SpaceToggle } from "./features/ui-controls/SpaceToggle.js";
import type { AgentPaneIdentity } from "./features/agent-pane/AgentPane.js";
import { cloneElement, lazy, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useAutoDismiss } from "./use-auto-dismiss.js";
import type {
  Artifact,
  AgentPaneSession,
  AgentRuntime,
  AuditEvent,
  AuthMe,
  BrowserEvidenceViewport,
  ClipboardItem,
  CliEgressRouteId,
  CliTaskHistoryItem,
  CliVpnRoutingStatus,
  CodexEnvironment,
  CodexHistoryItem,
  CodexAppServerHandshakeCheck,
  CodexAppServerStatus,
  CodexAppServerTurnSmokeCheck,
  TaskItem,
  CreateProviderInput,
  CreateRoomPanesRequest,
  Event as SpaceEvent,
  ImportCandidate,
  ImportSourceKind,
  ImportTargetKind,
  LaunchReadiness,
  McpDiscoverySmokeCheck,
  McpToolExecutionResult,
  MemoryEmbeddingSmokeCheck,
  MemoryEntry,
  MemorySearchMode,
  MemorySearchStatus,
  MemoryVectorReadiness,
  Model,
  ObservabilitySnapshot,
  Pane,
  PaneCliSessionResponse,
  PaneCapabilityMatrix,
  Provider,
  ProviderSettings,
  ProviderValidationResult,
  ReviewCheck,
  ReviewDecision,
  ReviewDiffSummary,
  ReviewRoomState,
  Room,
  SetupClaimInput,
  SetupStatus,
  Skill,
  StorageReadiness,
  SwarmLock,
  SwarmReconcileDecision,
  SwarmState,
  SwarmTask,
  SwarmTaskRole,
  SwarmTaskStatus,
  Turn,
  UpdateProviderInput,
  UpdateProviderSettingsInput,
  WorkerReadiness,
  UserLink,
  CliRuntimeSettingsResponse,
  AgentSessionHistoryItem,
  AdminUserItem,
  UserSettings
} from "@space/contracts";
import { LIVE_AUDIO_PROVIDERS, type LiveAudioProviderId, paneCategoryColors, type PaneCategoryColor } from "@space/contracts";
import {
  nextCategoryColor,
  readStoredCategoryFilter,
  roomCategoryColors,
  writeStoredCategoryFilter
} from "./features/pane-category-color/room-filter.js";
import { SpaceApiError, api, type McpPayload, type ReadyzPayload } from "./api.js";
import {
  acknowledgePaneCompletion,
  applyPaneCompletionEvents,
  createPaneCompletionLifecycleState,
  hydratePaneCompletionRoom,
  hydratePaneCompletionReplay,
  pendingPaneCompletionEventId,
  type PaneCompletionLifecycleState
} from "./pane-completion-lifecycle.js";
import { type AgentDashboardSummary } from "./features/agents-dashboard/dashboard-model.js";
import {
  PANE_RUN_LIFECYCLE_EVENT,
  type PaneRunLifecycleDetail
} from "./pane-run-lifecycle-events.js";
import { nextGeneratedRoomName } from "./room-naming.js";
import {
  cliRuntimeLabel,
  cliRuntimePresentation,
  isCliRuntimeTerminalLaunchable
} from "./cli-runtime-presentation.js";
import {
  CLI_RUNTIME_VISIBILITY_EVENT,
  dispatchCliRuntimeVisibilityChange,
  readCliRuntimeVisibilityChange
} from "./cli-runtime-visibility-events.js";
import {
  CLI_VPN_ROUTING_STATUS_EVENT,
  harnessPaneVpnRoutingPresentation,
  loadCliVpnRoutingStatus,
  paneVpnRoutingPresentation,
  publishCliVpnRoutingStatus,
  refreshCliVpnRoutingStatus
} from "./cli-vpn-routing.js";
import {
  CLI_RECOVERY_OPENED_EVENT,
  parseCliRecoveryOpenedDetail
} from "./cli-recovery-events.js";
import { GlobalApiErrorAlert, reportCoreApiFailure, reportCoreApiSuccess } from "./core-api-availability.js";
import { DEMO_LOCAL_REPLY, eventGateway, getSpaceRuntime, getSpaceRuntimeKind } from "./runtime/SpaceRuntime.js";
import { dispatchArtifactsUpdated } from "./artifact-events.js";
import { SpaceBrand } from "./SpaceBrand.js";
import {
  CLI_IMAGE_PREVIEW_LIMIT_STORAGE_KEY,
  MAX_CLI_IMAGE_PREVIEW_LIMIT,
  MIN_CLI_IMAGE_PREVIEW_LIMIT,
  normalizeCliImagePreviewLimit,
  readStoredCliImagePreviewLimit,
  writeStoredCliImagePreviewLimit,
  applyServerCliImagePreviewLimit
} from "./cli-upload-settings.js";
import {
  dispatchAgentPaneActionEvent,
  dispatchAgentPaneAttachmentsEvent
} from "./features/agent-pane/events.js";
import type { AdminCodexTool } from "./features/admin-codex-tools/AdminCodexToolsDialog.js";
import type { AdminOperationTool } from "./features/admin-operations/AdminOperationsDialog.js";
import { AuthenticationBootstrap } from "./features/auth/AuthenticationBootstrap.js";
import { OwnerSetupScreen } from "./features/auth/OwnerSetupScreen.js";
import {
  BROWSER_PANE_ACTION_EVENT,
  dispatchBrowserPaneActionEvent,
  parseBrowserPaneActionDetail,
  type BrowserPaneAction
} from "./features/browser-pane/events.js";
import { AppVersionMeta, DemoVersionMeta } from "./features/app-version/AppVersionMeta.js";
import { useAppVersion } from "./features/app-version/use-app-version.js";
import {
  AppDiagnosticsGlobalIndicators,
  AppDiagnosticsSettingsCard,
  useDiagnosticsState
} from "./features/app-diagnostics/AppDiagnosticsSettingsCard.js";
import { emitAppDiagnosticsPerformance } from "./app-diagnostics/app-diagnostics-performance.js";
import {
  applyAppDiagnosticsStatus,
  startAppDiagnosticsBootstrap
} from "./app-diagnostics/app-diagnostics-bootstrap.js";
import { SettingsActionMenu } from "./features/settings/SettingsActionMenu.js";
import { GitBranch } from "./features/ui-theme/app-icons.js";
import { Plug, ArrowUpDown } from "lucide-react";
import { PluginsSettingsCard } from "./features/plugins/PluginsSettingsCard.js";
import { KeyboardAutocorrectSettingsCard } from "./features/keyboard-autocorrect/KeyboardAutocorrectSettingsCard.js";
import { applyServerKeyboardAutocorrectSettings } from "./features/keyboard-autocorrect/keyboard-autocorrect-settings.js";
import { DateTimeSettingsCard } from "./features/date-time-settings/DateTimeSettingsCard.js";
import { applyServerDateTimeSettings } from "./features/date-time-settings/date-time-settings.js";
import { GoogleAccountSettingsCard } from "./features/auth/GoogleAccountSettingsCard.js";
import { SettingsDisclosure, SettingsSections } from "./features/settings/SettingsDisclosure.js";
import { DesktopNavigation } from "./features/ui-theme/DesktopNavigation.js";
import { WorkspaceRoomSettings } from "./features/ui-theme/WorkspaceRoomSettings.js";
import { WorkspacePortalMount } from "./features/ui-theme/WorkspaceSurface.js";
import "./features/ui-theme/workspace-chrome.css";
import { workspaceRoomActivity, workspaceRoomMatches, type WorkspaceRoomFilter } from "./features/ui-theme/workspace-room-filter.js";
import { desktopActionDescriptions } from "./features/ui-theme/desktop-navigation.js";
import {
  SPACE_CLIPBOARD_NOTICE_EVENT,
  useSpaceClipboardCapture,
  writeClipboardText
} from "./features/clipboard-dock/clipboard-events.js";
import {
  StreamingOverlay,
  StreamingOverlayProvider
} from "./features/streaming/StreamingOverlay.js";
import {
  getTerminalPreviewLines,
  subscribeTerminalPreview
} from "./features/terminal-pane/terminal-preview-service.js";
import { reorderPanesByTarget, setPaneDragData, type PaneDropPosition } from "./features/pane-drag/pane-drag.js";
import { LinksPanel, QuickLinksPopover } from "./features/user-links/UserLinks.js";
import {
  ROOM_THEME_MENU_ID,
  RoomThemeMenu,
  roomThemes,
  type RoomTheme
} from "./features/room-theme/RoomThemeMenu.js";
import {
  groupModernRoomActions,
  modernPanePrimaryActionCapacity,
  modernPanePrimaryActionCount
} from "./features/ui-theme/modern-toolbar.js";
import {
  migrateModernToolbarPreference,
  modernPaneToolbarStorageKeys,
  modernRoomToolbarStorageKeys,
  readModernAppearance,
  readModernIconPack,
  readUiTheme,
  resolveModernColorMode,
  shouldMeasureToolbarLayout,
  writeModernAppearance,
  writeModernIconPack,
  writeUiTheme,
  type ModernAppearance,
  type ModernColorMode,
  type ModernIconPack,
  type UiTheme
} from "./ui-theme.js";
import { RoomPaneComposer } from "./features/room-pane-composer/RoomPaneComposer.js";
import { MemoryWorkspaceErrorBoundary } from "./features/memory-workspace/MemoryWorkspaceErrorBoundary.js";
import type { ServerActionCommand } from "./features/server-actions/ServerActionsMenu.js";
import {
  CHAT_LAUNCHER_MENU_ID,
  CLI_LAUNCHER_MENU_ID,
  PANE_LAYOUT_MENU_ID,
  PANE_SPAN_ALL_MENU_ID,
  SERVER_ACTIONS_MENU_ID
} from "./features/toolbar-menu-ids.js";
import { CliLauncherMenu } from "./features/cli-launcher/CliLauncherMenu.js";
import { PaneLayoutMenu } from "./features/pane-layout/PaneLayoutMenu.js";
import {
  createTerminalBootstrapBarrier,
  TerminalPane,
  type TerminalBootstrapBarrier,
  type TerminalSessionMetadata
} from "./features/terminal-pane/index.js";
import { registerYouTubeBrowseIntent } from "./features/browser-pane/youtube-browse-intent.js";
import { registerCliResumeIntent } from "./features/terminal-pane/cli-resume-intent.js";
import type { OnScreenKeyboardInput } from "./features/osk-keyboard/OnScreenKeyboard.js";
import { VIBE_MUSIC_PANEL_ID, VibeMusicPlayer } from "./features/vibe-music/VibeMusicPlayer.js";
import { SnipToolOverlay } from "./features/snip-tool/SnipToolOverlay.js";
import { StickyNoteLayer, StickyNoteWindow, useStickyNoteWindows } from "./features/clipboard-dock/StickyNoteWindow.js";
import { DesktopWidgetsLayer, useDesktopWidgets } from "./features/desktop-widgets/index.js";
import { useRailMenuDodge } from "./features/rail-popover.js";
import {
  ToolbarMetrics,
  ToolbarMetricsSummary,
  type ToolbarMetricsHandle
} from "./features/toolbar-metrics/ToolbarMetrics.js";
import type { SystemAnalyticsTab } from "./features/system-analytics/SystemAnalyticsWorkspace.js";
import { SystemAnalyticsErrorBoundary } from "./features/system-analytics/SystemAnalyticsErrorBoundary.js";
import { shouldLoadHarnessPane } from "./features/harness-pane/harness-load-policy.js";
import {
  MAX_WORKSPACE_TEXT_SIZE,
  MIN_WORKSPACE_TEXT_SIZE,
  WORKSPACE_TEXT_SIZE_PICKER_ID,
  WorkspaceTextSizePicker
} from "./features/workspace-text-size-picker/WorkspaceTextSizePicker.js";
import {
  MINIMIZED_PANE_BAR_ID,
  MINIMIZED_PANE_BAR_TOGGLE_ID,
  MinimizedPaneBarToggle
} from "./features/pane-float/MinimizedPaneBarToggle.js";
import { DesktopDisplayControls } from "./features/desktop-screens/DesktopDisplayControls.js";
import { isDocumentFullscreen, toggleBrowserFullscreen } from "./features/desktop-titlebar/fullscreen.js";
import { DesktopWindowTitlebar } from "./features/desktop-titlebar/DesktopWindowTitlebar.js";
import {
  useDismissibleToolbarLayer,
  usePersistentIconToolbar,
  type IconToolbarAction
} from "./icon-toolbar.js";
import {
  clearLifecycleDebugEvents,
  classifyRoomSwitchTemperature,
  LIFECYCLE_DEBUG_UPDATED_EVENT,
  readLifecycleDebugSnapshot,
  recordLifecycleDebugEvent,
  recordRoomSwitchMeasurementPhase,
  startRoomSwitchMeasurement,
  type LifecycleDebugEvent,
  type LifecycleDebugSnapshot
} from "./lifecycle-debug.js";
import {
  writeVoiceComposerSettings,
  applyServerVoiceSettings,
  type VoiceComposerSettings
} from "./voice-settings.js";
import { applyServerLivePaneSettings } from "./features/live-pane/live-pane-config.js";
import { useVoiceInput } from "./features/voice-input/VoiceInputProvider.js";
import {
  connectedPaneCount,
  selectRoomRuntimePollIds,
  selectWarmRoomIds,
  warmRoomLimits,
  WARM_ROOM_RUNTIME_POLL_INTERVAL_MS
} from "./room-runtime-cache.js";
import {
  classifyRoomWarmPresentation,
  hydrateWarmRoomsWithinWindow,
  readRoomMru,
  recordRoomMru,
  runWithConcurrency,
  selectWarmHydrationRoomIds,
  WARM_ROOM_STARTUP_HYDRATION_CONCURRENCY
} from "./warm-room-startup.js";
import { reuseVersionedItems, useStableCallback } from "./render-performance.js";
import {
  readStoredWarmRoomConnectedPaneLimit,
  readStoredWarmRoomEnabled,
  writeStoredWarmRoomConnectedPaneLimit,
  writeStoredWarmRoomEnabled,
  applyServerWarmRoomConnectedPaneLimit,
  applyServerWarmRoomEnabled
} from "./warm-room-settings.js";
import {
  readStoredSuppressNotifications,
  writeStoredSuppressNotifications,
  applyServerSuppressNotifications
} from "./notifications-settings.js";

const modeIcons: Record<Pane["mode"], typeof MessageSquare> = {
  CHAT: MessageSquare,
  CODE: CodeXml,
  BROWSER: Eye,
  REVIEW: GitCompare,
  SWARM: Boxes,
  DESIGN: Sparkles,
  TERMINAL: Terminal,
  YOUTUBE: Youtube,
  VNC: Monitor,
  HARNESS: Network,
  LIVE: Mic,
  FILES: FolderOpen,
  DEMOS: Boxes
};

const ROOM_PRESENTATION_FAILURE_TIMEOUT_MS = 8_000;

const DEFAULT_PROJECT_PRESETS: { label: string; path: string }[] = [
  { label: "space", path: "/opt/spaceapp" },
  { label: "space1", path: "/opt/spaceapp/projects/space1" },
  { label: "space2", path: "/opt/spaceapp/projects/space2" }
];

function PaneModeIcon({ pane }: { pane: Pick<Pane, "mode" | "terminalRuntimeId"> }) {
  const runtimeId = pane.terminalRuntimeId?.replace(/^cli:/, "") ?? "codex";
  const runtimeBrand = pane.mode === "TERMINAL"
    ? cliRuntimePresentation(runtimeId)
    : pane.mode === "HARNESS"
      ? cliRuntimePresentation("cli:harness")
      : undefined;
  if (runtimeBrand) {
    return (
      <img
        src={runtimeBrand.iconSrc}
        alt=""
        aria-hidden="true"
        data-terminal-runtime-brand={runtimeBrand.brand}
        draggable={false}
      />
    );
  }
  const Icon = modeIcons[pane.mode];
  return <Icon aria-hidden="true" />;
}

type SideSurface = "rooms" | "room-agent" | "shared-chat" | "media" | "streaming" | "agent-files" | "clipboard" | "tasks" | "links" | "settings" | "health" | "cli" | "agent-sessions";
type EventStreamStatus = "idle" | "connecting" | "connected" | "reconnecting" | "unavailable";
type ActiveRoomEventStreamStatus = "idle" | "connecting" | "connected" | "disconnected" | "unavailable";
type RoomRefreshCategory = "panes" | "turns" | "swarm" | "events";
type ShellMode = "desktop" | "tablet" | "mobile";
type AppView = "workspace" | "help" | "benchmark";
type PaneDensity = "regular" | "dense" | "tight";
type PaneGridPlacement = {
  columnStart: number;
  rowIndex: number;
  effectiveSpan: number;
  canGrow: boolean;
  canReset: boolean;
};
type PaneGridPlacementSeed = Omit<PaneGridPlacement, "canGrow" | "canReset">;
type RoomRuntimeSnapshot = {
  roomId: string;
  panes: Pane[];
  turns: Turn[];
  events: SpaceEvent[];
  swarm: SwarmState | null;
  selectedPaneId: string | null;
  bootstrappedPaneIds: string[];
  prefillReadyPaneIds: string[];
  lastAccessedAt: number;
};
type RoomPaneLoadState = "loading" | "loaded" | "error";

export function shellVisiblePaneIds(
  panes: ReadonlyArray<Pick<Pane, "id" | "isMaximized" | "isMinimized">>,
  selectedPaneId: string | null,
  shellMode: ShellMode,
  fullscreenLayout = false
): string[] {
  const visiblePanes = shellMode === "mobile" ? panes : panes.filter((pane) => !pane.isMinimized);
  if (shellMode === "mobile" || fullscreenLayout) {
    const selectedPane = visiblePanes.find((pane) => pane.id === selectedPaneId && !pane.isMinimized)
      ?? visiblePanes.find((p) => !p.isMinimized)
      ?? visiblePanes.find((pane) => pane.id === selectedPaneId)
      ?? visiblePanes[0];
    return selectedPane ? [selectedPane.id] : [];
  }
  const maximizedPanes = visiblePanes.filter((pane) => pane.isMaximized);
  return (maximizedPanes.length > 0 ? maximizedPanes : visiblePanes).map((pane) => pane.id);
}

interface CoalescedRefreshEntry {
  started: boolean;
  trailing: boolean;
  operation: () => Promise<void>;
  promise: Promise<void>;
}

export function createCoalescedRefreshQueue() {
  const entries = new Map<string, CoalescedRefreshEntry>();

  return {
    request(key: string, operation: () => Promise<void>): Promise<void> {
      const active = entries.get(key);
      if (active) {
        active.operation = operation;
        if (active.started) active.trailing = true;
        return active.promise;
      }

      let entry!: CoalescedRefreshEntry;
      const promise = Promise.resolve()
        .then(async () => {
          entry.started = true;
          do {
            entry.trailing = false;
            const nextOperation = entry.operation;
            await nextOperation();
          } while (entry.trailing);
        })
        .finally(() => {
          if (entries.get(key) === entry) entries.delete(key);
        });
      entry = { started: false, trailing: false, operation, promise };
      entries.set(key, entry);
      return promise;
    }
  };
}

export function roomRefreshCategoriesForEvent(type: SpaceEvent["type"]): RoomRefreshCategory[] {
  if (type === "PANE_CREATED" || type === "PANE_UPDATED" || type === "PANE_CLOSED") return ["panes"];
  if (type === "TURN_STARTED" || type === "TURN_DELTA" || type === "TURN_COMPLETED" || type === "TURN_FAILED") {
    return ["turns"];
  }
  if (type.startsWith("SWARM_")) return ["swarm"];
  return [];
}

export function shouldUseEventStreamFallback(status: ActiveRoomEventStreamStatus): boolean {
  return status === "disconnected" || status === "unavailable";
}

export function shouldOpenAppEventStreams(input: {
  authenticated: boolean;
  terminalsConnected: boolean;
  eventSourceSupported: boolean;
  cliLauncherOpen: boolean;
}): boolean {
  return input.authenticated && input.terminalsConnected && input.eventSourceSupported && !input.cliLauncherOpen;
}

function TerminalBootstrapBoundary({
  paneIds,
  children
}: {
  paneIds: readonly string[];
  children: (barriers: ReadonlyMap<string, TerminalBootstrapBarrier>) => ReactNode;
}) {
  const barrierByPaneIdRef = useRef(new Map<string, TerminalBootstrapBarrier>());
  const validPaneIds = paneIds.filter((paneId) => !paneId.startsWith("pane:optimistic-"));
  const newPaneIds = validPaneIds.filter((paneId) => !barrierByPaneIdRef.current.has(paneId));
  if (newPaneIds.length > 0) {
    const barrier = createTerminalBootstrapBarrier(newPaneIds);
    for (const paneId of newPaneIds) barrierByPaneIdRef.current.set(paneId, barrier);
  }
  return children(barrierByPaneIdRef.current);
}

export type PaneColumnAnchor = number | { columnStart: number; rowIndex?: number };
export type PaneColumnAnchorMap = Map<string, PaneColumnAnchor>;

const LazyMemoryWorkspace = lazy(() =>
  import("./features/memory-workspace/MemoryWorkspace.js").then((module) => ({ default: module.MemoryWorkspace }))
);
const LazySystemAnalyticsWorkspace = lazy(() =>
  import("./features/system-analytics/SystemAnalyticsWorkspace.js")
    .then((module) => ({ default: module.SystemAnalyticsWorkspace }))
);
const LazyAgentPane = lazy(() =>
  import("./features/agent-pane/AgentPane.js").then((module) => ({ default: module.AgentPane }))
);
const LazyBrowserPane = lazy(() =>
  import("./features/browser-pane/BrowserPane.js").then((module) => ({ default: module.BrowserPane }))
);
const LazyYouTubePane = lazy(() =>
  import("./features/browser-pane/YouTubePane.js").then((module) => ({ default: module.YouTubePane }))
);
const LazyVncPane = lazy(() =>
  import("./features/vnc-pane/VncPane.js").then((module) => ({ default: module.VncPane }))
);
const LazyHarnessPane = lazy(() =>
  import("./features/harness-pane/HarnessPane.js").then((module) => ({ default: module.HarnessPane }))
);
const LazyLivePane = lazy(() =>
  import("./features/live-pane/LivePane.js").then((module) => ({ default: module.LivePane }))
);
const LazyDemosPane = lazy(() =>
  import("./features/demos-pane/DemosPane.js").then((module) => ({ default: module.DemosPane }))
);
const LazyFilesPane = lazy(() =>
  import("./features/files-pane/FilesPane.js").then((module) => ({ default: module.FilesPane }))
);
const LazyAdminOperationsDialog = lazy(() =>
  import("./features/admin-operations/AdminOperationsDialog.js")
    .then((module) => ({ default: module.AdminOperationsDialog }))
);
const LazyAdminCodexToolsDialog = lazy(() =>
  import("./features/admin-codex-tools/AdminCodexToolsDialog.js")
    .then((module) => ({ default: module.AdminCodexToolsDialog }))
);
const LazyUserManagementDialog = lazy(() =>
  import("./features/user-management/UserManagementDialog.js")
    .then((module) => ({ default: module.UserManagementDialog }))
);
const LazySetupConnectionsWizard = lazy(() =>
  import("./features/setup-connections/SetupConnectionsWizard.js")
    .then((module) => ({ default: module.SetupConnectionsWizard }))
);
const LazyEmbeddedDashboardDialog = lazy(() =>
  import("./features/embedded-dashboard/EmbeddedDashboardDialog.js")
    .then((module) => ({ default: module.EmbeddedDashboardDialog }))
);
const LazySystemServicesDialog = lazy(() =>
  import("./features/service-control/SystemServicesDialog.js")
    .then((module) => ({ default: module.SystemServicesDialog }))
);
const LazyHelpPage = lazy(() =>
  import("./features/help/HelpPage.js").then((module) => ({ default: module.HelpPage }))
);
const LazyBenchmarkPage = lazy(() =>
  import("./features/benchmark/BenchmarkPage.js").then((module) => ({ default: module.BenchmarkPage }))
);
const LazyDemoModeOverlay = lazy(() =>
  import("./features/demo-mode/DemoModeOverlay.js").then((module) => ({ default: module.DemoModeOverlay }))
);
const LazyRoomAgentDock = lazy(() =>
  import("./features/room-agent/RoomAgentDock.js").then((module) => ({ default: module.RoomAgentDock }))
);
const LazyMediaDock = lazy(() =>
  import("./features/media-dock/MediaDock.js").then((module) => ({ default: module.MediaDock }))
);
const LazyStreamingDock = lazy(() =>
  import("./features/streaming/StreamingDock.js").then((module) => ({ default: module.StreamingDock }))
);
const LazyCliDock = lazy(() =>
  import("./features/cli-dock/CliDock.js").then((module) => ({ default: module.CliDock }))
);
const LazyAgentsDashboard = lazy(() => import("./features/agents-dashboard/AgentsDashboard.js").then(module => ({ default: module.AgentsDashboard })));

const LazyAgentSessionsDock = lazy(() =>
  import("./features/agent-sessions/AgentSessionsDock.js").then((module) => ({ default: module.AgentSessionsDock }))
);
const LazyAgentFilesDock = lazy(() =>
  import("./features/agent-files/AgentFilesDock.js").then((module) => ({ default: module.AgentFilesDock }))
);
const LazySharedChatDock = lazy(() =>
  import("./features/shared-chat/SharedChatDock.js").then((module) => ({ default: module.SharedChatDock }))
);
const LazyClipboardDock = lazy(() =>
  import("./features/clipboard-dock/ClipboardDock.js").then((module) => ({ default: module.ClipboardDock }))
);
const LazyTaskDock = lazy(() =>
  import("./features/task-dock/TaskDock.js").then((module) => ({ default: module.TaskDock }))
);
const LazyUiThemeSettingsCard = lazy(() =>
  import("./features/ui-theme/UiThemeSettingsCard.js").then((module) => ({ default: module.UiThemeSettingsCard }))
);
const LazySourceControlPublishingCard = lazy(() =>
  import("./features/source-control-publishing/SourceControlPublishingCard.js")
    .then((module) => ({ default: module.SourceControlPublishingCard }))
);
const LazyCodexCliDefaultsCard = lazy(() =>
  import("./features/codex-cli-defaults/CodexCliDefaultsCard.js")
    .then((module) => ({ default: module.CodexCliDefaultsCard }))
);
const LazyTelegramIntegrationCard = lazy(() =>
  import("./features/telegram-integration/TelegramIntegrationCard.js")
    .then((module) => ({ default: module.TelegramIntegrationCard }))
);
const LazyConfigurationMigrationCard = lazy(() =>
  import("./features/settings/ConfigurationMigrationCard.js")
    .then((module) => ({ default: module.ConfigurationMigrationCard }))
);
const LazyOnScreenKeyboard = lazy(() =>
  import("./features/osk-keyboard/OnScreenKeyboard.js").then((module) => ({ default: module.OnScreenKeyboard }))
);
const LazyCliLauncherMenu = CliLauncherMenu;
const LazyChatLauncherMenu = lazy(() =>
  import("./features/chat-launcher/ChatLauncherMenu.js").then((module) => ({ default: module.ChatLauncherMenu }))
);
const LazyServerActionsMenu = lazy(() =>
  import("./features/server-actions/ServerActionsMenu.js").then((module) => ({ default: module.ServerActionsMenu }))
);
const LazyPaneLayoutMenu = PaneLayoutMenu;
const LazyPaneSpanAllMenu = lazy(() =>
  import("./features/pane-layout/PaneSpanAllMenu.js").then((module) => ({ default: module.PaneSpanAllMenu }))
);
const agentPaneLoadingFallback = <div className="pane-copy" role="status">Loading chat pane…</div>;
const browserPaneLoadingFallback = <div className="pane-copy" role="status">Loading browser pane…</div>;
const sideSurfaceLoadingFallback = <div className="dock-muted-text" role="status">Loading panel…</div>;
const settingsCardLoadingFallback = <div className="empty-mini" role="status">Loading settings…</div>;
const toolbarMenuLoadingFallback = <span className="sr-only" role="status">Loading menu…</span>;

const roomEventLimit = 50;
const MIN_TERMINAL_FONT_SIZE = MIN_WORKSPACE_TEXT_SIZE;
const MAX_TERMINAL_FONT_SIZE = MAX_WORKSPACE_TEXT_SIZE;
const DEFAULT_TERMINAL_FONT_SIZE = 12;
const TERMINAL_FONT_SIZE_STORAGE_KEY = "space.terminal.fontSize";
const SESSION_DEBUG_IDS_STORAGE_KEY = "space.showSessionDebugIds";
const CLI_DEBUG_MODE_STORAGE_KEY = "space.cliDebugMode";
const CLI_FLOATS_HIDDEN_STORAGE_KEY = "space.cliFloatsHidden";
const SPACE_SENSITIVE_DATA_MASKED_STORAGE_KEY = "space.sensitiveDataMasked";
const SIDE_SURFACE_HIDDEN_STORAGE_KEY = "space.roomsRailHidden";
const ROOM_FOCUS_MODE_STORAGE_KEY = "space.roomFocusMode";
const ROOM_TOOLBAR_HIDDEN_STORAGE_KEY = "space.roomToolbar.hidden.v1";
const ROOM_THEME_STORAGE_KEY = "space.room.theme";
const ADMIN_MODE_REQUESTED_STORAGE_KEY = "space.adminModeRequested";
const OSK_PANEL_ID = "space-osk-keyboard";
const ROOM_TOOLBAR_HIDDEN_ACTIONS_STORAGE_KEY = "space.roomToolbar.hiddenActionIds.v3";
const ROOM_TOOLBAR_ACTION_ORDER_STORAGE_KEY = "space.roomToolbar.actionOrder.v3";
const PANE_TOOLBAR_HIDDEN_ACTIONS_STORAGE_KEY_PREFIX = "space.paneToolbar.hiddenActionIds";
const PANE_TOOLBAR_ACTION_ORDER_STORAGE_KEY_PREFIX = "space.paneToolbar.actionOrder";
const SHARED_CODEX_TOOLBAR_HIDDEN_STORAGE_KEY = "space.paneToolbar.sharedCodex.hiddenActionIds";
const SHARED_CODEX_TOOLBAR_ORDER_STORAGE_KEY = "space.paneToolbar.sharedCodex.actionOrder";
const SELECTED_ROOM_ID_STORAGE_KEY = "space.selectedRoomId";
const SELECTED_PANE_ID_STORAGE_KEY = "space.selectedPaneId";
const DISMISSED_STORAGE_WARNING_STORAGE_KEY = "space.dismissedStorageWarning";
const TERMINAL_PANE_ACTION_EVENT = "space:terminal-pane-action";
const AGENT_PANE_SETTINGS_EVENT = "space:agent-pane-settings-updated";
const MOBILE_SHELL_MAX_WIDTH = 767;
const TABLET_SHELL_MAX_WIDTH = 1100;
const MAX_PANE_COLUMN_SPAN = 4;
const ROOM_CLI_ACTIVITY_POLL_INTERVAL_MS = 5_000;

function readAppView(): AppView {
  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
  if (pathname === "/help") return "help";
  if (pathname === "/benchmark") return "benchmark";
  return "workspace";
}

const paneGridDensityMetrics: Record<PaneDensity, { minWidthRem: number; gapRem: number }> = {
  regular: { minWidthRem: 19, gapRem: 0.375 },
  dense: { minWidthRem: 16, gapRem: 0.3125 },
  tight: { minWidthRem: 14, gapRem: 0.25 }
};

type TerminalPaneAction =
  | { action: "upload" | "reconnect" | "copy" | "paste" | "focus" | "cancel_login" | "new_task" }
  | { action: "attach_clip_image"; file: File }
  | { action: "insert_text"; text: string }
  | { action: "keyboard_input"; text: string }
  | { action: "cli_shortcut"; commandId: string }
  | { action: "insert_clipboard_text"; text: string }
  | { action: "start_task_item"; objective: string }
  | { action: "ensure_plan_mode" }
  | { action: "enter_native_plan_mode"; runtimeId: "cli:gemini" | "cli:qwen" | "cli:omp" }
  | { action: "control_key"; key: "ctrl_c" | "shift_tab" | "escape" }
  | { action: "replace_session"; session: PaneCliSessionResponse }
  | {
      action: "save_to_memory";
      modelId: string;
      text: string;
      memory: {
        scope: MemoryEntry["scope"];
        roomId?: string | null;
        title: string;
        provenance: string;
      };
      };
type AgentPaneAction =
  | "upload"
  | "plan"
  | "resume"
  | "copy"
  | "reconnect"
  | "interrupt"
  | "save_to_memory"
  | "new_task"
  | "attach_folder"
  | "manage_goal";
type AgentPaneDetailAction =
  | { action: "insert_text"; text: string }
  | { action: "open_thread"; threadId: string };
const SUPPORTED_CLIP_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

type ClipImageTarget = {
  roomId: string;
  paneId: string | null;
  paneMode: Pane["mode"] | null;
};

function isTransientUpstreamErrorMessage(message: string | null): boolean {
  if (!message) return false;
  return (
    message.startsWith("UPSTREAM_UNAVAILABLE:") ||
    message.includes("Space API is not reachable from the web server.") ||
    message.startsWith("Request failed: 502")
  );
}

function isTransientUpstreamRuntimeError(error: unknown): boolean {
  if (error instanceof SpaceApiError) {
    return error.code === "UPSTREAM_UNAVAILABLE" || error.status === 0 || error.status === 502;
  }
  if (error instanceof Error) {
    return isTransientUpstreamErrorMessage(error.message);
  }
  return false;
}

const streamEventTypes: SpaceEvent["type"][] = [
  "ROOM_CREATED",
  "PANE_CREATED",
  "PANE_UPDATED",
  "PANE_CLOSED",
  "TURN_STARTED",
  "TURN_DELTA",
  "TURN_COMPLETED",
  "TURN_FAILED",
  "APPROVAL_REQUESTED",
  "ARTIFACT_CREATED",
  "CAPABILITY_STATUS_CHANGED",
  "MEMORY_SAVED",
  "SKILL_PROPOSED",
  "IMPORT_CANDIDATE_CREATED",
  "IMPORT_CANDIDATE_DECIDED",
  "SWARM_TASK_CREATED",
  "SWARM_TASK_UPDATED",
  "SWARM_LOCK_CLAIMED",
  "SWARM_LOCK_RELEASED",
  "SWARM_MESSAGE_POSTED",
  "SWARM_RECONCILED",
  "REVIEW_CHECK_RECORDED",
  "REVIEW_DIFF_RECORDED",
  "REVIEW_DECISION_CREATED",
  "BROWSER_HANDOFF_REQUESTED",
  "ROOM_WATCHDOG_ALERT"
];

const sideSurfaceMeta: Record<SideSurface, { icon: LucideIcon; label: string; surfaceLabel: string }> = {
  rooms: { icon: PanelLeft, label: "rooms", surfaceLabel: "Rooms" },
  "room-agent": { icon: Bot, label: "room agent", surfaceLabel: "Room Agent" },
  "shared-chat": { icon: MessageSquare, label: "shared chat", surfaceLabel: "Shared Chat" },
  media: { icon: Images, label: "media dock", surfaceLabel: "Media dock" },
  streaming: { icon: Radio, label: "streaming dock", surfaceLabel: "Streaming dock" },
  "agent-files": { icon: FolderOpen, label: "Agent Files", surfaceLabel: "Agent Files" },
  clipboard: { icon: Clipboard, label: "clipboard", surfaceLabel: "Clipboard" },
  tasks: { icon: ListTodo, label: "tasks", surfaceLabel: "Tasks" },
  links: { icon: LinkIcon, label: "links", surfaceLabel: "Links" },
  settings: { icon: Settings2, label: "settings dock", surfaceLabel: "Settings dock" },
  health: { icon: Activity, label: "health dock", surfaceLabel: "Health dock" },
  cli: { icon: Terminal, label: "cli dock", surfaceLabel: "CLI dock" },
  "agent-sessions": { icon: Archive, label: "agent session history", surfaceLabel: "Agent Session History" }
};

type BlueprintStatus = "LIVE" | "GATED" | "NEXT";

function remToPx(rem: number) {
  if (typeof window === "undefined" || typeof document === "undefined") return rem * 16;
  const rootFontSize = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize || "16");
  return rem * (Number.isFinite(rootFontSize) ? rootFontSize : 16);
}

let titleMeasureCanvas: HTMLCanvasElement | null = null;

function measureSingleLineTitleWidth(element: HTMLElement | null, fallbackRem = 8) {
  if (!element || typeof window === "undefined" || typeof document === "undefined") return remToPx(fallbackRem);
  const text = element.textContent?.trim();
  if (!text) return remToPx(1);
  if (typeof navigator !== "undefined" && /\bjsdom\b/i.test(navigator.userAgent)) {
    return Math.max(element.scrollWidth, remToPx(fallbackRem));
  }

  const computed = window.getComputedStyle(element);
  const font =
    computed.font && computed.font !== ""
      ? computed.font
      : `${computed.fontStyle} ${computed.fontVariant} ${computed.fontWeight} ${computed.fontSize} / ${computed.lineHeight} ${computed.fontFamily}`;
  titleMeasureCanvas ??= document.createElement("canvas");
  const context = titleMeasureCanvas.getContext("2d");
  if (!context) return Math.max(element.scrollWidth, remToPx(fallbackRem));

  context.font = font;
  const letterSpacing = Number.parseFloat(computed.letterSpacing || "");
  const spacingWidth = Number.isFinite(letterSpacing) ? Math.max(text.length - 1, 0) * letterSpacing : 0;
  return Math.ceil(context.measureText(text).width + spacingWidth);
}

export function roomToolbarNeedsSecondRow(input: {
  availableWidth: number;
  titleWidth: number;
  lbWidth: number;
  actionsWidth: number;
  columnGap: number;
}) {
  if (input.availableWidth <= 0) return false;
  const requiredWidth = input.titleWidth + input.lbWidth + input.actionsWidth + input.columnGap * 2;
  return requiredWidth > input.availableWidth + 1;
}

export function paneHeaderNeedsSecondRow(input: {
  availableWidth: number;
  paddingLeft: number;
  paddingRight: number;
  badgeWidth: number;
  titleWidth: number;
  actionsWidth: number;
  fixedWidth: number;
  columnGap: number;
}) {
  if (input.availableWidth <= 0) return false;
  const requiredWidth =
    input.paddingLeft +
    input.paddingRight +
    input.badgeWidth +
    input.titleWidth +
    input.actionsWidth +
    input.fixedWidth +
    input.columnGap * 3;
  return requiredWidth > input.availableWidth + 1;
}

function clampPaneColumnSpan(columnSpan: number | null | undefined, columnCount: number) {
  return Math.max(1, Math.min(MAX_PANE_COLUMN_SPAN, columnSpan ?? 1, columnCount));
}

function sortPanesForGrid(panes: Pane[]) {
  return [...panes].sort((left, right) => {
    if (left.order !== right.order) return left.order - right.order;
    const leftCreatedAt = Date.parse(left.createdAt);
    const rightCreatedAt = Date.parse(right.createdAt);
    if (Number.isFinite(leftCreatedAt) && Number.isFinite(rightCreatedAt) && leftCreatedAt !== rightCreatedAt) {
      return leftCreatedAt - rightCreatedAt;
    }
    return left.id.localeCompare(right.id);
  });
}

function detectPaneGridColumnCount(input: { shellMode: ShellMode; paneDensity: PaneDensity; containerWidth: number }) {
  if (input.shellMode === "mobile") return 1;
  if (input.shellMode === "tablet") return 2;
  const metrics = paneGridDensityMetrics[input.paneDensity];
  const minWidthPx = remToPx(metrics.minWidthRem);
  const gapPx = remToPx(metrics.gapRem);
  return Math.max(1, Math.floor((Math.max(input.containerWidth, minWidthPx) + gapPx) / (minWidthPx + gapPx)));
}

function resolvePaneGridColumnCount(input: {
  shellMode: ShellMode;
  paneDensity: PaneDensity;
  containerWidth: number;
  paneLayoutColumns: Room["paneLayoutColumns"];
  visiblePaneCount: number;
  forceTabletTwoColumns?: boolean;
}) {
  if (input.containerWidth > 0 && input.containerWidth <= 768) return 1;
  if (input.paneLayoutColumns === 0) return 1;
  const automaticColumns = Math.min(4, detectPaneGridColumnCount(input));
  const requestedColumns = input.paneLayoutColumns ?? automaticColumns;
  const responsiveColumns =
    input.shellMode === "mobile"
      ? 1
      : input.shellMode === "tablet"
        ? input.forceTabletTwoColumns && input.paneLayoutColumns === null && input.visiblePaneCount > 1
          ? 2
          : Math.min(requestedColumns, 2)
        : requestedColumns;
  return Math.max(1, Math.min(responsiveColumns, Math.max(input.visiblePaneCount, 1)));
}

function computePaneGridPlacements(panes: Pane[], columnCount: number, anchoredColumnStarts: PaneColumnAnchorMap = new Map()) {
  const placements = new Map<string, PaneGridPlacementSeed>();
  const occupancy: boolean[][] = [];
  let cursorRow = 0;
  let cursorColumn = 1;

  const ensureRow = (rowIndex: number) => {
    while (occupancy.length <= rowIndex) {
      occupancy.push(Array.from({ length: columnCount }, () => false));
    }
  };

  const rangeIsAvailable = (row: boolean[], columnStart: number, span: number) => {
    if (columnStart + span - 1 > columnCount) return false;
    for (let offset = 0; offset < span; offset += 1) {
      if (row[columnStart - 1 + offset]) return false;
    }
    return true;
  };

  const placeAutoFlowPane = (span: number) => {
    let rowIndex = 0;
    let columnStart = 1;

    while (true) {
      if (columnStart > columnCount) {
        rowIndex += 1;
        columnStart = 1;
        continue;
      }
      ensureRow(rowIndex);
      if (columnStart + span - 1 > columnCount) {
        rowIndex += 1;
        columnStart = 1;
        continue;
      }
      if (!rangeIsAvailable(occupancy[rowIndex] ?? [], columnStart, span)) {
        columnStart += 1;
        continue;
      }
      return { rowIndex, columnStart };
    }
  };

  const placeAnchoredPane = (anchorColumnStart: number, span: number, startRow: number) => {
    const columnStart = Math.max(1, Math.min(anchorColumnStart, columnCount - span + 1));
    let rowIndex = startRow;

    while (true) {
      ensureRow(rowIndex);
      if (rangeIsAvailable(occupancy[rowIndex] ?? [], columnStart, span)) {
        return { rowIndex, columnStart };
      }
      rowIndex += 1;
    }
  };

  for (const pane of sortPanesForGrid(panes)) {
    const effectiveSpan = clampPaneColumnSpan(pane.columnSpan, columnCount);
    const anchorData = anchoredColumnStarts.get(pane.id);
    const anchoredColumnStart = typeof anchorData === "number" ? anchorData : anchorData?.columnStart;
    const anchoredRowIndex = typeof anchorData === "object" ? anchorData?.rowIndex : undefined;
    const placement =
      anchoredColumnStart === undefined
        ? placeAutoFlowPane(effectiveSpan)
        : placeAnchoredPane(anchoredColumnStart, effectiveSpan, anchoredRowIndex ?? cursorRow);

    for (let offset = 0; offset < effectiveSpan; offset += 1) {
      occupancy[placement.rowIndex]![placement.columnStart - 1 + offset] = true;
    }
    placements.set(pane.id, {
      columnStart: placement.columnStart,
      rowIndex: placement.rowIndex,
      effectiveSpan
    });
    cursorRow = placement.rowIndex;
    cursorColumn = placement.columnStart + effectiveSpan;
  }

  return placements;
}

function canPaneGrowAtCurrentPlacement(input: {
  pane: Pane;
  columnCount: number;
  basePlacements: Map<string, PaneGridPlacementSeed>;
}) {
  const currentPlacement = input.basePlacements.get(input.pane.id);
  if (!currentPlacement || input.pane.isMaximized) return false;

  const nextColumnSpan = clampPaneColumnSpan((input.pane.columnSpan ?? 1) + 1, input.columnCount);
  return nextColumnSpan > currentPlacement.effectiveSpan;
}

export function resolvePaneGridPlacements(panes: Pane[], columnCount: number, anchoredColumnStarts: PaneColumnAnchorMap = new Map()) {
  const placements = new Map<string, PaneGridPlacement>();
  const basePlacements = computePaneGridPlacements(panes, columnCount, anchoredColumnStarts);

  for (const pane of sortPanesForGrid(panes)) {
    const basePlacement = basePlacements.get(pane.id);
    if (!basePlacement) continue;
    placements.set(pane.id, {
      ...basePlacement,
      canGrow: canPaneGrowAtCurrentPlacement({
        pane,
        columnCount,
        basePlacements
      }),
      canReset: !pane.isMaximized && (pane.columnSpan ?? 1) > 1
    });
  }

  return placements;
}

export function calculatePaneGridBaseRows(input: {
  placements: Map<string, { rowIndex: number; effectiveSpan?: number }>;
  visiblePaneCount: number;
  columnCount: number;
  targetEmptySlots?: number;
}): {
  naturalRows: number;
  naturalEmptySlots: number;
  actualBaseRows: number;
  targetEmptySlots: number;
  minCount: number;
  maxCount: number;
} {
  const { placements, visiblePaneCount, columnCount, targetEmptySlots: storedTarget } = input;
  const maxPaneRowIndex =
    placements.size > 0
      ? Math.max(0, ...Array.from(placements.values(), (placement) => placement.rowIndex))
      : (visiblePaneCount > 0 ? Math.ceil(visiblePaneCount / Math.max(columnCount, 1)) - 1 : 0);
  const naturalRows = Math.max(1, maxPaneRowIndex + 1);
  const occupiedCells =
    placements.size > 0
      ? Array.from(placements.values()).reduce((sum, p) => sum + (p.effectiveSpan ?? 1), 0)
      : visiblePaneCount;
  const naturalCapacity = naturalRows * columnCount;
  const naturalEmptySlots = Math.max(0, naturalCapacity - occupiedCells);
  const MAX_ROOM_EMPTY_SLOTS = 6;
  const minCount = 0;
  const maxCount = Math.min(MAX_ROOM_EMPTY_SLOTS, Math.max(minCount, 16 - visiblePaneCount));
  const targetEmptySlots = typeof storedTarget === "number"
    ? Math.max(minCount, Math.min(maxCount, storedTarget))
    : 0;
  const additionalSlotsNeeded = Math.max(0, targetEmptySlots - naturalEmptySlots);
  const neededCells = Math.min(16, naturalCapacity + additionalSlotsNeeded);
  const rowsForSlots = Math.ceil(neededCells / Math.max(columnCount, 1));
  const maxPossibleRows = Math.max(1, Math.ceil(16 / Math.max(columnCount, 1)));
  const actualBaseRows = Math.min(
    maxPossibleRows,
    Math.max(naturalRows, rowsForSlots, 1)
  );
  return { naturalRows, naturalEmptySlots, actualBaseRows, targetEmptySlots, minCount, maxCount };
}

interface BlueprintProgressItem {
  label: string;
  status: BlueprintStatus;
  detail: string;
}

type LaunchBlockerSeverity = "hard" | "gate" | "next";

interface LaunchBlocker {
  label: string;
  detail: string;
  severity: LaunchBlockerSeverity;
}

interface BlueprintProgressProps {
  readiness: ReadyzPayload | null;
  mcp: McpPayload | null;
  latestSmoke: McpDiscoverySmokeCheck | null;
  latestMemoryEmbeddingSmoke: MemoryEmbeddingSmokeCheck | null;
  latestMemoryVectorReadiness: MemoryVectorReadiness | null;
  providers: Provider[];
  skills: Skill[];
  importCandidates: ImportCandidate[];
  swarmState: SwarmState | null;
  rooms: Room[];
  panes: Pane[];
  codexAppServer: CodexAppServerStatus | null;
  observability: ObservabilitySnapshot | null;
  workerReadiness: WorkerReadiness | null;
  storageReadiness: StorageReadiness | null;
  storageWarning: string;
}

function statusTone(status: string) {
  if (
    status === "VERIFIED" ||
    status === "EXECUTED" ||
    status === "TOOL_EXECUTION_OK" ||
    status === "LIVE" ||
    status === "READY" ||
    status === "RUNNING" ||
    status === "COMPLETE" ||
    status === "COMPLETED"
  ) {
    return "ok";
  }
  if (status === "WARN" || status === "GATED") return "warn";
  if (status === "ERROR" || status === "FAILED" || status === "BLOCKED") return "bad";
  return "muted";
}

function readableCode(code: string) {
  return code
    .split("_")
    .filter(Boolean)
    .map((part) => part[0] + part.slice(1).toLowerCase())
    .join(" ");
}

function readViewportWidth() {
  return typeof window === "undefined" ? 1440 : window.innerWidth;
}

function readStoredSessionString(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const value = getSpaceRuntime().platform.sessionStorage.getItem(key);
    return value || null;
  } catch {
    return null;
  }
}

function writeStoredSessionString(key: string, value: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (value) {
      getSpaceRuntime().platform.sessionStorage.setItem(key, value);
    } else {
      getSpaceRuntime().platform.sessionStorage.removeItem(key);
    }
  } catch {
    // Session-only preference when storage is blocked.
  }
}

function detectShellMode(width: number, mobileMaxWidth = MOBILE_SHELL_MAX_WIDTH): ShellMode {
  if (width <= mobileMaxWidth) return "mobile";
  if (width <= TABLET_SHELL_MAX_WIDTH) return "tablet";
  return "desktop";
}

function detectUiThemeShellMode(width: number, uiTheme: UiTheme): ShellMode {
  if (typeof window !== "undefined") {
    const mobileHint = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
    const userAgent = navigator.userAgent;
    const phoneUserAgent = /iPhone|iPod/i.test(userAgent) || (/Android/i.test(userAgent) && /\bMobile\b/i.test(userAgent));
    const tabletUserAgent = /iPad/i.test(userAgent) || (/Android/i.test(userAgent) && mobileHint !== true && !/\bMobile\b/i.test(userAgent));
    const screenShortSide = Math.min(window.screen.width, window.screen.height);
    const coarsePointer = window.matchMedia?.("(pointer: coarse)")?.matches ?? false;
    if (mobileHint === true || phoneUserAgent || (!tabletUserAgent && coarsePointer && screenShortSide > 0 && screenShortSide <= MOBILE_SHELL_MAX_WIDTH)) {
      return "mobile";
    }
    if ((tabletUserAgent || (coarsePointer && screenShortSide >= 768)) && width <= TABLET_SHELL_MAX_WIDTH) {
      return "tablet";
    }
  }
  return detectShellMode(width, MOBILE_SHELL_MAX_WIDTH);
}

function paneDensityFor(shellMode: ShellMode, paneCount: number): PaneDensity {
  if (shellMode === "desktop") {
    if (paneCount >= 12) return "tight";
    if (paneCount >= 8) return "dense";
    return "regular";
  }
  if (shellMode === "tablet") {
    return paneCount >= 6 ? "dense" : "regular";
  }
  return paneCount >= 6 ? "dense" : "regular";
}

const paneModeLabels: Record<Pane["mode"], string> = {
  CHAT: "Chat",
  CODE: "Code",
  BROWSER: "Browser",
  REVIEW: "Review",
  SWARM: "Swarm",
  DESIGN: "Design",
  TERMINAL: "CLI",
  YOUTUBE: "YouTube",
  VNC: "VNC",
  HARNESS: "Harness",
  LIVE: "Live",
  FILES: "Files",
  DEMOS: "Demo Projects"
};

function paneModeLabel(mode: Pane["mode"]): string {
  return paneModeLabels[mode];
}

function paneTitleForMode(mode: Pane["mode"], index: number): string {
  return `${paneModeLabel(mode)} ${index}`;
}

function displayPaneTitle(pane: Pick<Pane, "mode" | "title">): string {
  if (pane.mode !== "TERMINAL") return pane.title;
  return pane.title.replace(/^Terminal\b/i, "CLI");
}

type TaskHistoryDialogItem = CodexHistoryItem | CliTaskHistoryItem;

function appendUniqueTaskHistoryItems(current: TaskHistoryDialogItem[], incoming: TaskHistoryDialogItem[]): TaskHistoryDialogItem[] {
  const ids = new Set(current.map((item) => item.id));
  const merged = [...current];
  for (const item of incoming) {
    if (ids.has(item.id)) continue;
    ids.add(item.id);
    merged.push(item);
  }
  return merged;
}

function sortRoomsByOrder(rooms: Room[]): Room[] {
  return [...rooms].sort((left, right) => {
    if (left.order !== right.order) return left.order - right.order;
    const leftCreatedAt = Date.parse(left.createdAt);
    const rightCreatedAt = Date.parse(right.createdAt);
    if (!Number.isNaN(leftCreatedAt) && !Number.isNaN(rightCreatedAt) && leftCreatedAt !== rightCreatedAt) {
      return leftCreatedAt - rightCreatedAt;
    }
    return left.id.localeCompare(right.id);
  });
}

const ROOM_CATALOG_PAGE_SIZE = 100;
const ROOM_CATALOG_MAX_PAGES = 20;

async function loadBoundedRoomCatalog(): Promise<Room[]> {
  const firstPage = await api.rooms({ page: 1, pageSize: ROOM_CATALOG_PAGE_SIZE, all: true });
  const reportedPageCount = firstPage.pagination.totalPages;
  const pageCount = Number.isSafeInteger(reportedPageCount) && reportedPageCount > 1
    ? Math.min(reportedPageCount, ROOM_CATALOG_MAX_PAGES)
    : 1;
  if (pageCount === 1) return firstPage.data;

  const remainingPages = await Promise.all(
    Array.from({ length: pageCount - 1 }, (_, index) =>
      api.rooms({ page: index + 2, pageSize: ROOM_CATALOG_PAGE_SIZE, all: true })
    )
  );
  return [firstPage, ...remainingPages].flatMap((page) => page.data);
}

function reorderRoomsById(rooms: Room[], draggedRoomId: string, targetRoomId: string): Room[] {
  if (draggedRoomId === targetRoomId) return rooms;
  const draggedIndex = rooms.findIndex((room) => room.id === draggedRoomId);
  const targetIndex = rooms.findIndex((room) => room.id === targetRoomId);
  if (draggedIndex === -1 || targetIndex === -1) return rooms;
  const next = [...rooms];
  const [draggedRoom] = next.splice(draggedIndex, 1);
  if (!draggedRoom) return rooms;
  const insertionIndex = draggedIndex < targetIndex ? targetIndex - 1 : targetIndex;
  next.splice(insertionIndex, 0, draggedRoom);
  return next.map((room, index) => (room.order === index ? room : { ...room, order: index }));
}

type PaneOverflowCommand = {
  id: string;
  label: string;
  description: string;
  title?: string;
  ariaLabel: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
};

function enabledButtons(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
}

type PopupCloseIntent = "auto" | "dismissal" | "activation";

function restorePopupTriggerFocus(
  popup: HTMLElement | null,
  trigger: HTMLButtonElement | null,
  closeIntent: PopupCloseIntent
) {
  if (!trigger?.isConnected) return;
  const activeElement = document.activeElement;
  const focusInPopup = Boolean(activeElement && popup?.contains(activeElement));
  const focusMovedToDestination =
    activeElement instanceof HTMLElement &&
    activeElement.isConnected &&
    activeElement !== document.body &&
    activeElement !== trigger &&
    !focusInPopup;
  if (focusMovedToDestination) return;
  if (closeIntent !== "auto" || focusInPopup || !activeElement || activeElement === document.body) trigger.focus();
}

function MobileActionSheet({
  actionSections,
  actions,
  commandSectionLabel = "Task commands",
  commands = [],
  hiddenActionIds,
  label,
  onClose,
  onHideAction,
  onRunCommand,
  onShowAction,
  onRunAction,
  plainActions = false,
  popupId,
  summary,
  triggerRef,
}: {
  actionSections?: Array<{ id: string; label: string; actions: IconToolbarAction[] }>;
  actions: IconToolbarAction[];
  commandSectionLabel?: string;
  commands?: PaneOverflowCommand[];
  hiddenActionIds: string[];
  label: string;
  onClose: () => void;
  onHideAction: (actionId: string) => void;
  onRunCommand?: (command: PaneOverflowCommand) => void;
  onShowAction: (actionId: string) => void;
  onRunAction: (action: IconToolbarAction) => void;
  plainActions?: boolean;
  popupId: string;
  summary?: ReactNode;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const hiddenSet = new Set(hiddenActionIds);
  const toolbarSections = actionSections ?? [{ id: "toolbar", label: plainActions ? "Pane actions" : "Toolbar buttons", actions }];
  const dialogRef = useRef<HTMLElement>(null);
  const closeIntentRef = useRef<PopupCloseIntent>("auto");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog) enabledButtons(dialog)[0]?.focus();
    return () => restorePopupTriggerFocus(dialog, triggerRef.current, closeIntentRef.current);
  }, [triggerRef]);

  function dismiss() {
    closeIntentRef.current = "dismissal";
    onClose();
  }

  function runCommand(command: PaneOverflowCommand) {
    closeIntentRef.current = "activation";
    onRunCommand?.(command);
  }

  function runAction(action: IconToolbarAction) {
    closeIntentRef.current = "activation";
    onRunAction(action);
  }

  function handleDialogKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    if (event.key !== "Tab") return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const buttons = enabledButtons(dialog);
    const first = buttons[0];
    const last = buttons.at(-1);
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="mobile-action-sheet-backdrop" onClick={dismiss}>
      <section
        id={popupId}
        ref={dialogRef}
        className="mobile-action-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={handleDialogKeyDown}
      >
        <header>
          <strong>{label}</strong>
          <button type="button" className="mobile-action-sheet-close" aria-label={`Close ${label}`} onClick={dismiss}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div className="mobile-action-sheet-list">
          {summary}
          {commands.length ? (
            <div className="mobile-action-sheet-section" role="group" aria-label={commandSectionLabel}>
              <span className="mobile-action-sheet-section-label">{commandSectionLabel}</span>
              {commands.map((command) => {
                const CommandIcon = command.icon;
                return (
                  <div className="mobile-action-sheet-row" key={command.id}>
                    <button
                      type="button"
                      className="mobile-action-sheet-main"
                      aria-label={command.ariaLabel}
                      title={command.title}
                      disabled={command.disabled}
                      onClick={() => runCommand(command)}
                    >
                      <CommandIcon aria-hidden="true" />
                      <span>
                        <strong>{command.label}</strong>
                        <small>{command.description}</small>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
          {toolbarSections.map((section) => section.actions.length ? (
            <div className="mobile-action-sheet-section" role="group" aria-label={section.label} key={section.id}>
              <span className="mobile-action-sheet-section-label">{section.label}</span>
              {section.actions.map((action) => {
                const ActionIcon = action.icon;
                const isHidden = hiddenSet.has(action.id);
                if (plainActions) {
                  return (
                    <div className="mobile-action-sheet-row" key={action.id}>
                      <button
                        type="button"
                        className="mobile-action-sheet-main"
                        aria-label={action.ariaLabel}
                        aria-controls={action.ariaControls}
                        aria-expanded={action.ariaExpanded}
                        aria-haspopup={action.ariaHasPopup}
                        disabled={action.disabled}
                        onClick={() => runAction(action)}
                      >
                        <ActionIcon aria-hidden="true" />
                        <span>
                          <strong>{action.label}</strong>
                          <small>{action.title}</small>
                        </span>
                      </button>
                    </div>
                  );
                }
                return (
                  <div className={isHidden ? "mobile-action-sheet-row is-hidden" : "mobile-action-sheet-row"} key={action.id}>
                    <button
                      type="button"
                      className="mobile-action-sheet-main"
                      aria-label={action.ariaLabel}
                      aria-controls={action.ariaControls}
                      aria-expanded={action.ariaExpanded}
                      aria-haspopup={action.ariaHasPopup}
                      disabled={action.disabled || isHidden}
                      onClick={() => runAction(action)}
                    >
                      <ActionIcon aria-hidden="true" />
                      <span>
                        <strong>{action.label}</strong>
                        <small>{isHidden ? "Hidden" : action.title}</small>
                      </span>
                    </button>
                    {action.hideable === false ? null : (
                      <button
                        type="button"
                        className="mobile-action-sheet-toggle"
                        aria-label={`${isHidden ? "Show" : "Hide"} ${action.label}`}
                        onClick={() => {
                          if (isHidden) {
                            onShowAction(action.id);
                          } else {
                            onHideAction(action.id);
                          }
                        }}
                      >
                        {isHidden ? "Show" : "Hide"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : null)}
        </div>
      </section>
    </div>
  );
}

function DesktopActionManager({
  actions,
  commandSectionLabel = "Task commands",
  commands = [],
  hiddenActionIds,
  label,
  onClose,
  onHideAction,
  onReorderAction,
  onRunAction,
  onRunCommand,
  onShowAction,
  plainActions = false,
  preferPaneInside = false,
  primaryActionIds,
  popupId,
  triggerRef
}: {
  actions: IconToolbarAction[];
  commandSectionLabel?: string;
  commands?: PaneOverflowCommand[];
  hiddenActionIds: string[];
  label: string;
  onClose: () => void;
  onHideAction: (actionId: string) => void;
  onReorderAction?: (draggedId: string, targetId: string, position?: "before" | "after") => void;
  onRunAction?: (action: IconToolbarAction) => void;
  onRunCommand?: (command: PaneOverflowCommand) => void;
  onShowAction: (actionId: string) => void;
  plainActions?: boolean;
  preferPaneInside?: boolean;
  primaryActionIds?: string[];
  popupId: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const hiddenSet = new Set(hiddenActionIds);
  const primarySet = primaryActionIds ? new Set(primaryActionIds) : null;
  const menuRef = useRef<HTMLDivElement>(null);
  const closeIntentRef = useRef<PopupCloseIntent>("auto");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<"before" | "after">("after");
  const draggedIdRef = useRef<string | null>(null);
  const dropPositionRef = useRef<"before" | "after">("after");
  const isDraggingRef = useRef(false);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    ready: boolean;
    width: number | null;
    maxHeight: number | null;
    placement: "pane-inside-above" | "pane-inside-below" | "trigger-above" | "trigger-below";
  }>({
    left: 8,
    top: 8,
    ready: false,
    width: null,
    maxHeight: null,
    placement: "trigger-below"
  });

  useLayoutEffect(() => {
    function updatePosition() {
      const trigger = triggerRef.current;
      const menu = menuRef.current;
      if (!trigger || !menu) return;
      const margin = 8;
      const gap = 8;
      const triggerRect = trigger.getBoundingClientRect();
      const menuRect = menu.getBoundingClientRect();
      const width = menuRect.width || Math.min(320, window.innerWidth - margin * 2);
      const scrollEl = menu.querySelector<HTMLElement>(".icon-action-manager-scroll");
      const scrollContentHeight = scrollEl && scrollEl.scrollHeight > scrollEl.offsetHeight
        ? menu.offsetHeight - scrollEl.offsetHeight + scrollEl.scrollHeight
        : 0;
      const height = Math.max(menuRect.height, scrollContentHeight) || Math.min(448, window.innerHeight * 0.7);
      const maxLeft = Math.max(margin, window.innerWidth - width - margin);
      const maxTop = Math.max(margin, window.innerHeight - height - margin);
      const pane = preferPaneInside ? trigger.closest<HTMLElement>(".pane-card") : null;
      if (pane) {
        const paneRect = pane.getBoundingClientRect();
        const paneLeft = Math.max(margin, paneRect.left);
        const paneRight = Math.min(window.innerWidth - margin, paneRect.right);
        const paneTop = Math.max(margin, paneRect.top);
        const paneBottom = Math.min(window.innerHeight - margin, paneRect.bottom);
        const insideWidth = Math.max(1, Math.min(width, paneRight - paneLeft - margin * 2));
        const belowTop = triggerRect.bottom + gap;
        const belowHeight = Math.max(0, paneBottom - margin - belowTop);
        const aboveHeight = Math.max(0, triggerRect.top - gap - (paneTop + margin));
        const placeBelow = belowHeight >= height || belowHeight >= aboveHeight;
        const availableHeight = placeBelow ? belowHeight : aboveHeight;
        const insideHeight = Math.max(1, Math.min(height, availableHeight));
        const insideTop = placeBelow
          ? belowTop
          : Math.max(paneTop + margin, triggerRect.top - gap - insideHeight);
        setPosition({
          left: Math.max(
            paneLeft + margin,
            Math.min(triggerRect.right - insideWidth, paneRight - margin - insideWidth)
          ),
          top: insideTop,
          ready: true,
          width: insideWidth,
          maxHeight: insideHeight,
          placement: placeBelow ? "pane-inside-below" : "pane-inside-above"
        });
        return;
      }
      const availableHeightBelow = Math.max(0, window.innerHeight - margin - (triggerRect.bottom + gap));
      const availableHeightAbove = Math.max(0, triggerRect.top - gap - margin);
      const fitsBelow = height <= availableHeightBelow;
      const fitsAbove = height <= availableHeightAbove;
      const placeBelow = fitsBelow || (!fitsAbove && availableHeightBelow >= availableHeightAbove);
      const availableHeight = placeBelow ? availableHeightBelow : availableHeightAbove;
      const desiredTop = placeBelow
        ? triggerRect.bottom + gap
        : triggerRect.top - gap - Math.min(height, availableHeight);
      const actualMaxHeight = height > availableHeight ? availableHeight : null;
      setPosition({
        left: Math.max(margin, Math.min(triggerRect.right - width, maxLeft)),
        top: Math.max(margin, Math.min(desiredTop, maxTop)),
        ready: true,
        width: null,
        maxHeight: actualMaxHeight,
        placement: placeBelow ? "trigger-below" : "trigger-above"
      });
    }

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [preferPaneInside, triggerRef]);

  useEffect(() => {
    const menu = menuRef.current;
    return () => restorePopupTriggerFocus(menu, triggerRef.current, closeIntentRef.current);
  }, [triggerRef]);

  useEffect(() => {
    if (!position.ready) return;
    const frame = window.requestAnimationFrame(() => {
      const menu = menuRef.current;
      if (menu) enabledButtons(menu)[0]?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [position.ready]);

  function dismiss() {
    closeIntentRef.current = "dismissal";
    onClose();
  }

  function runCommand(command: PaneOverflowCommand) {
    closeIntentRef.current = "activation";
    onRunCommand?.(command);
  }

  function runAction(action: IconToolbarAction) {
    closeIntentRef.current = "activation";
    onRunAction?.(action);
  }

  function handleDragStart(event: ReactDragEvent<HTMLElement>, actionId: string) {
    if (!onReorderAction) return;
    isDraggingRef.current = true;
    draggedIdRef.current = actionId;
    setDraggedId(actionId);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", actionId);
    }
  }

  function handleDragOver(event: ReactDragEvent<HTMLElement>, actionId: string) {
    const currentDragged = draggedIdRef.current || draggedId;
    if (!onReorderAction || !currentDragged || currentDragged === actionId) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const rowHeight = rect.height || 36;
    const midY = rect.top + rowHeight / 2;
    const clientY = typeof event.clientY === "number" ? event.clientY : midY - 1;
    const position = clientY < midY ? "before" : "after";
    dropPositionRef.current = position;
    setDragOverId(actionId);
    setDropPosition(position);
  }

  function handleDragLeave(event: ReactDragEvent<HTMLElement>, actionId: string) {
    if (event.currentTarget.contains(event.relatedTarget as Node)) return;
    if (dragOverId === actionId) {
      setDragOverId(null);
    }
  }

  function handleDrop(event: ReactDragEvent<HTMLElement>, targetActionId: string) {
    const sourceId = draggedIdRef.current || draggedId || event.dataTransfer?.getData("text/plain");
    if (!onReorderAction || !sourceId || sourceId === targetActionId) return;
    event.preventDefault();
    event.stopPropagation();
    const effectivePos = dropPositionRef.current || dropPosition;
    onReorderAction(sourceId, targetActionId, effectivePos);
    draggedIdRef.current = null;
    setDraggedId(null);
    setDragOverId(null);
    setTimeout(() => {
      isDraggingRef.current = false;
    }, 100);
  }

  function handleDragEnd() {
    draggedIdRef.current = null;
    setDraggedId(null);
    setDragOverId(null);
    setTimeout(() => {
      isDraggingRef.current = false;
    }, 100);
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    const menu = menuRef.current;
    if (!menu) return;
    const items = enabledButtons(menu);
    if (!items.length) return;
    if (onReorderAction && (event.altKey || event.ctrlKey) && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      const activeElement = document.activeElement;
      const activeButton = items.find((btn) => btn === activeElement);
      const actionId = activeButton?.dataset.actionId;
      if (actionId) {
        event.preventDefault();
        const currentIndex = actions.findIndex((a) => a.id === actionId);
        if (currentIndex !== -1) {
          const targetIndex = event.key === "ArrowUp" ? currentIndex - 1 : currentIndex + 1;
          const targetAction = actions[targetIndex];
          if (targetAction) {
            onReorderAction(actionId, targetAction.id, event.key === "ArrowUp" ? "before" : "after");
            requestAnimationFrame(() => {
              const nextBtn = menu.querySelector<HTMLButtonElement>(`button[data-action-id="${actionId}"]`);
              nextBtn?.focus();
            });
            return;
          }
        }
      }
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const activeIndex = items.findIndex((item) => item === document.activeElement);
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : event.key === "ArrowUp"
          ? activeIndex <= 0 ? items.length - 1 : activeIndex - 1
          : activeIndex < 0 || activeIndex === items.length - 1 ? 0 : activeIndex + 1;
    items[nextIndex]?.focus();
  }

  return createPortal(
    <div
      id={popupId}
      ref={menuRef}
      className="icon-overflow-menu icon-action-manager"
      role="menu"
      aria-label={label}
      data-placement={position.placement}
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        width: position.width === null ? undefined : `${position.width}px`,
        maxHeight: position.maxHeight === null ? undefined : `${position.maxHeight}px`,
        visibility: position.ready ? "visible" : "hidden"
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={handleMenuKeyDown}
    >
      {commands.length ? (
        <div className="icon-action-manager-section" role="group" aria-label={commandSectionLabel}>
          <span className="icon-action-manager-section-label">{commandSectionLabel}</span>
          {commands.map((command) => {
            const CommandIcon = command.icon;
            return (
              <button
                key={command.id}
                type="button"
                role="menuitem"
                aria-label={command.ariaLabel}
                title={command.title ?? command.description}
                disabled={command.disabled}
                onClick={() => runCommand(command)}
              >
                <CommandIcon aria-hidden="true" />
                <span>{command.label}{command.disabled && <small className="action-disabled-reason">{command.title ?? command.description}</small>}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {actions.length ? <div className="icon-action-manager-scroll">
        <div className="icon-action-manager-section" role="group" aria-label={plainActions ? "Pane actions" : "Toolbar buttons"}>
          <span className="icon-action-manager-section-label">{plainActions ? "Pane actions" : "Toolbar buttons"}</span>
          {actions.map((action) => {
            const ActionIcon = action.icon;
            const isHidden = hiddenSet.has(action.id);
            const isShown = !isHidden && (primarySet?.has(action.id) ?? true);
            const canHide = action.hideable !== false;
            const stateLabel = isShown ? (canHide ? "Hide" : "Shown") : "Show";
            const isDraggable = Boolean(onReorderAction) && action.draggable !== false;
            const isDragging = draggedId === action.id;
            const isDragOver = dragOverId === action.id;
            const rowDragClass = isDragging
              ? " is-dragging"
              : isDragOver
                ? dropPosition === "before"
                  ? " is-drag-over-before"
                  : " is-drag-over-after"
                : "";

            return (
              <div
                key={action.id}
                className={`icon-action-manager-row${rowDragClass}`}
                draggable={isDraggable}
                onDragStart={(event) => handleDragStart(event, action.id)}
                onDragOver={(event) => handleDragOver(event, action.id)}
                onDragLeave={(event) => handleDragLeave(event, action.id)}
                onDrop={(event) => handleDrop(event, action.id)}
                onDragEnd={handleDragEnd}
              >
                {plainActions ? (
                  <button
                    type="button"
                    role="menuitem"
                    data-action-id={action.id}
                    aria-label={action.ariaLabel}
                    title={action.title}
                    disabled={action.disabled}
                    onClick={(event) => {
                      if (isDraggingRef.current) {
                        event.preventDefault();
                        return;
                      }
                      runAction(action);
                    }}
                  >
                    <ActionIcon aria-hidden="true" />
                    <span>{action.label}{action.disabled && <small className="action-disabled-reason">{action.title}</small>}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    data-action-id={action.id}
                    aria-checked={isShown}
                    aria-label={`${stateLabel} ${action.ariaLabel}`}
                    disabled={isShown && !canHide}
                    onClick={(event) => {
                      if (isDraggingRef.current) {
                        event.preventDefault();
                        return;
                      }
                      if (isShown) {
                        onHideAction(action.id);
                      } else {
                        onShowAction(action.id);
                      }
                    }}
                  >
                    <ActionIcon aria-hidden="true" />
                    <span>{action.label}</span>
                    <span className="icon-action-manager-state">{stateLabel}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div> : null}
    </div>,
    document.body
  );
}

function TaskHistoryDialog({
  mode,
  paneTitle,
  runtimeLabel,
  items,
  loading,
  error,
  loadMorePending,
  hasMore,
  query,
  onClose,
  onSelect,
  onLoadMore,
  onQueryChange
}: {
  mode: "chat" | "cli";
  paneTitle: string;
  runtimeLabel: string;
  items: TaskHistoryDialogItem[];
  loading: boolean;
  error: string | null;
  loadMorePending: boolean;
  hasMore: boolean;
  query: string;
  onClose: () => void;
  onSelect: (item: TaskHistoryDialogItem) => void;
  onLoadMore: () => void;
  onQueryChange: (query: string) => void;
}) {
  const isChat = mode === "chat";
  let description = `Open an existing Codex thread in ${paneTitle}.`;
  if (!isChat) {
    description = `Shared Space CLI task history. Continue a task in ${paneTitle} with ${runtimeLabel}; the runtime stays unchanged.`;
  }
  return (
    <div className="attachment-modal codex-resume-modal" onClick={onClose}>
      <section
        className="attachment-modal-body codex-resume-modal-body"
        role="dialog"
        aria-modal="true"
        aria-label={isChat ? "Open Codex task history" : "Resume CLI task"}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="terminal-upload-modal-close codex-resume-modal-close"
          aria-label={isChat ? "Close task history" : "Close resume task history"}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </button>
        <div className="codex-resume-modal-header">
          <span className="terminal-upload-modal-label codex-resume-modal-label">
            <History aria-hidden="true" />
            {isChat ? "Task history" : "Resume task"}
          </span>
          <strong>{isChat ? "Codex task history" : "CLI task history"}</strong>
          <small>{description}</small>
        </div>
        <div className="codex-resume-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label={isChat ? "Search Codex tasks" : "Search CLI tasks"}
            placeholder="Search tasks"
            autoComplete="off"
            autoFocus
            value={query}
            onChange={(event) => onQueryChange(event.currentTarget.value)}
          />
          {query ? (
            <button type="button" aria-label="Clear task search" title="Clear task search" onClick={() => onQueryChange("")}>
              <X aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div className="vscode-codex-task-list codex-resume-task-list">
          {loading ? (
            <div className="vscode-codex-state" role="status">
              <Loader2 aria-hidden="true" />
              <span>Loading tasks</span>
            </div>
          ) : error ? (
            <div className="vscode-codex-state" role="alert">
              <span>{error}</span>
            </div>
          ) : items.length ? (
            items.map((item) => {
              const runtimeId = "runtimeId" in item ? item.runtimeId : "cli:codex";
              const runtimeBrand = cliRuntimePresentation(runtimeId);
              const itemProviderLabel = "providerLabel" in item ? item.providerLabel : "Codex";
              return (
                <button
                  key={item.id}
                  type="button"
                  className="vscode-codex-task-row"
                  onClick={() => onSelect(item)}
                  aria-label={`${itemProviderLabel} task ${item.title}`}
                >
                  <div className="cli-task-history-row-content">
                    <strong>{item.title}</strong>
                    <span className="cli-task-history-provider">
                      {runtimeBrand ? (
                        <img
                          src={runtimeBrand.iconSrc}
                          alt=""
                          aria-hidden="true"
                          data-terminal-runtime-brand={runtimeBrand.brand}
                          draggable={false}
                        />
                      ) : (
                        <Terminal aria-hidden="true" />
                      )}
                      <span>{itemProviderLabel}</span>
                    </span>
                  </div>
                </button>
              );
            })
          ) : (
            <div className="vscode-codex-state" role="status">
              <span>{isChat ? "No Codex tasks found" : "No CLI tasks found"}</span>
            </div>
          )}
        </div>
        <div className="codex-resume-modal-actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
          {hasMore ? (
            <button type="button" onClick={onLoadMore} disabled={loadMorePending}>
              {loadMorePending ? "Loading..." : "Load more"}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function MovePaneDialog({
  paneTitle,
  targetRooms,
  targetRoomId,
  pending,
  error,
  onTargetRoomChange,
  onClose,
  onConfirm
}: {
  paneTitle: string;
  targetRooms: Room[];
  targetRoomId: string;
  pending: boolean;
  error: string | null;
  onTargetRoomChange: (roomId: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="attachment-modal codex-resume-modal" onClick={onClose}>
      <section
        className="attachment-modal-body codex-resume-modal-body"
        role="dialog"
        aria-modal="true"
        aria-label="Move pane to another room"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="terminal-upload-modal-close codex-resume-modal-close" aria-label="Close pane move dialog" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
        <div className="codex-resume-modal-header">
          <span className="terminal-upload-modal-label codex-resume-modal-label">
            <ArrowRightLeft aria-hidden="true" />
            Move pane
          </span>
          <strong>{paneTitle}</strong>
          <small>This v1 moves only inactive panes without live CLI, browser, or agent bindings.</small>
        </div>
        <label className="provider-form-row">
          <span>Target room</span>
          <select
            aria-label="Target room"
            value={targetRoomId}
            disabled={pending || targetRooms.length === 0}
            onChange={(event) => onTargetRoomChange(event.currentTarget.value)}
          >
            {targetRooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </label>
        {error ? (
          <div className="validation-result bad" role="alert">
            {error}
          </div>
        ) : null}
        <div className="codex-resume-modal-actions">
          <button type="button" onClick={onClose} disabled={pending}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={pending || !targetRooms.length || !targetRoomId}>
            {pending ? "Moving..." : "Move pane"}
          </button>
        </div>
      </section>
    </div>
  );
}

export function formatTerminalSessionDebugInfo(metadata: TerminalSessionMetadata): { label: string; title: string } | null {
  const runtimeLabel = cliRuntimeLabel(metadata.runtimeId ?? "cli:codex") ?? "Space CLI";
  if (metadata.codexThreadId) {
    return {
      label: metadata.codexThreadId.slice(0, 8),
      title: `${runtimeLabel} session ${metadata.codexThreadId}`
    };
  }
  if (!metadata.sessionId) return null;
  const normalized = metadata.sessionId.replace(/^cli_session:/, "");
  return {
    label: normalized.slice(0, 8),
    title: `${runtimeLabel} session ${metadata.sessionId}`
  };
}

export function formatTerminalSessionClipboardText(metadata: TerminalSessionMetadata): string | null {
  const sessionId = metadata.sessionId?.trim();
  if (!sessionId) return null;
  return [
    `CLI session ID: ${sessionId}`,
    ...(metadata.codexThreadId ? [`Codex thread ID: ${metadata.codexThreadId}`] : [])
  ].join("\n");
}

function dispatchAgentPaneSettingsUpdated(paneId: string | null, session?: AgentPaneSession) {
  window.dispatchEvent(new CustomEvent(AGENT_PANE_SETTINGS_EVENT, { detail: { paneId, session } }));
}

function readStoredTerminalFontSize(): number {
  if (typeof window === "undefined") return DEFAULT_TERMINAL_FONT_SIZE;
  const storedValue = getSpaceRuntime().platform.localStorage.getItem(TERMINAL_FONT_SIZE_STORAGE_KEY);
  if (!storedValue) return DEFAULT_TERMINAL_FONT_SIZE;
  const stored = Number(storedValue);
  if (!Number.isFinite(stored)) return DEFAULT_TERMINAL_FONT_SIZE;
  return Math.min(MAX_TERMINAL_FONT_SIZE, Math.max(MIN_TERMINAL_FONT_SIZE, Math.round(stored)));
}

function readStoredBoolean(key: string): boolean {
  if (typeof window === "undefined") return false;
  return getSpaceRuntime().platform.localStorage.getItem(key) === "true";
}

function readStoredBooleanDefaultTrue(key: string): boolean {
  if (typeof window === "undefined") return true;
  const stored = getSpaceRuntime().platform.localStorage.getItem(key);
  return stored === null ? true : stored === "true";
}

function readStoredRoomTheme(): RoomTheme {
  if (typeof window === "undefined") return "graphite";
  const stored = getSpaceRuntime().platform.localStorage.getItem(ROOM_THEME_STORAGE_KEY);
  return roomThemes.some((theme) => theme.id === stored) ? (stored as RoomTheme) : "graphite";
}

const LIVE_RAIL_GRAPHIC_DISABLED_STORAGE_KEY = "space.liveRail.graphicDisabled.v1";

const ROOM_EXTRA_EMPTY_SLOTS_STORAGE_KEY = "space:room-extra-empty-slots.v1";

function readStoredRoomExtraEmptySlots(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = getSpaceRuntime().platform.localStorage.getItem(ROOM_EXTRA_EMPTY_SLOTS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") {
      const clamped: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "number" && Number.isFinite(v)) {
          clamped[k] = Math.max(0, Math.min(6, Math.round(v)));
        }
      }
      return clamped;
    }
    return {};
  } catch {
    return {};
  }
}

function paneToolbarHiddenStorageKey(mode: Pane["mode"]): string {
  if (mode === "CHAT" || mode === "TERMINAL") return SHARED_CODEX_TOOLBAR_HIDDEN_STORAGE_KEY;
  return `${PANE_TOOLBAR_HIDDEN_ACTIONS_STORAGE_KEY_PREFIX}.${mode}`;
}

function paneToolbarActionOrderStorageKey(mode: Pane["mode"]): string {
  if (mode === "CHAT" || mode === "TERMINAL") return SHARED_CODEX_TOOLBAR_ORDER_STORAGE_KEY;
  return `${PANE_TOOLBAR_ACTION_ORDER_STORAGE_KEY_PREFIX}.${mode}`;
}

const migratedCliToolbarStorages = new WeakSet<Storage>();

function migrateLegacyCliToolbarPreferences(storage: Storage): void {
  if (migratedCliToolbarStorages.has(storage)) return;
  migratedCliToolbarStorages.add(storage);
  const pairs: Array<readonly [string, string]> = [
    [`${PANE_TOOLBAR_HIDDEN_ACTIONS_STORAGE_KEY_PREFIX}.TERMINAL`, SHARED_CODEX_TOOLBAR_HIDDEN_STORAGE_KEY],
    [`${PANE_TOOLBAR_ACTION_ORDER_STORAGE_KEY_PREFIX}.TERMINAL`, SHARED_CODEX_TOOLBAR_ORDER_STORAGE_KEY]
  ];
  try {
    for (const [legacyKey, sharedKey] of pairs) {
      if (storage.getItem(sharedKey) !== null) continue;
      const legacyValue = storage.getItem(legacyKey);
      if (legacyValue !== null) storage.setItem(sharedKey, legacyValue);
    }
  } catch {
    // The toolbar still works with in-memory defaults when browser storage is unavailable.
  }
}

function dispatchTerminalPaneAction(paneId: string, action: TerminalPaneAction) {
  window.dispatchEvent(new CustomEvent(TERMINAL_PANE_ACTION_EVENT, { detail: { paneId, ...action } }));
}

function terminalPlanModeAction(runtimeId: string): TerminalPaneAction {
  if (runtimeId === "cli:claude") return { action: "ensure_plan_mode" };
  if (runtimeId === "cli:gemini" || runtimeId === "cli:qwen" || runtimeId === "cli:omp") {
    return { action: "enter_native_plan_mode", runtimeId };
  }
  return { action: "control_key", key: "shift_tab" };
}

function pickCliMemorySaveModelId(models: Model[]): string {
  const exactMatch = models.find((model) => model.id === "gpt-5-mini");
  if (exactMatch) return exactMatch.id;
  const miniCodexModel = models.find((model) => model.providerId === "codex" && /mini/i.test(model.id));
  if (miniCodexModel) return miniCodexModel.id;
  const genericMiniModel = models.find((model) => /mini/i.test(model.id));
  return genericMiniModel?.id ?? "gpt-5-mini";
}

function dispatchAgentPaneAction(paneId: string, action: AgentPaneAction | AgentPaneDetailAction) {
  const detail = typeof action === "string" ? { paneId, action } : { paneId, ...action };
  dispatchAgentPaneActionEvent(detail);
}

function dispatchAgentPaneAttachments(paneId: string, artifacts: Artifact[]) {
  dispatchAgentPaneAttachmentsEvent({ paneId, artifacts });
}

function dispatchBrowserPaneAction(paneId: string, action: BrowserPaneAction) {
  dispatchBrowserPaneActionEvent({ paneId, action });
}

function isRoomNotFoundError(error: unknown, roomId: string): boolean {
  if (!(error instanceof Error)) return false;
  return error.message.includes("NOT_FOUND") && error.message.includes(`Room ${roomId} was not found`);
}

function fallbackMemorySearchStatus(mode: MemorySearchMode): MemorySearchStatus {
  return {
    mode,
    keyword: {
      status: "VERIFIED",
      statusReason: "Keyword index is available.",
      checkedAt: null
    },
    semantic: {
      status: "DISABLED",
      statusReason: "Embedding smoke is pending.",
      checkedAt: null
    }
  };
}

function embeddingSmokeRemediation(smoke: MemoryEmbeddingSmokeCheck | null): string | null {
  if (!smoke) return null;
  if (
    smoke.provider === "codex-lb" &&
    smoke.code === "EMBEDDING_PROVIDER_SMOKE_FAILED" &&
    /HTTP\s+(404|405)\b/.test(smoke.message)
  ) {
    return "Codex-LB /v1/embeddings is not available; add a real embeddings endpoint there or switch to a dedicated direct OpenAI embedding key, then rerun smoke.";
  }
  if (smoke.code === "EMBEDDING_KEY_NAME_NOT_DEDICATED") {
    return "Use a dedicated key label that starts with space- before enabling semantic memory.";
  }
  if (smoke.code === "EMBEDDING_CREDENTIAL_MISSING" || smoke.code === "EMBEDDING_KEY_FILE_UNREADABLE") {
    return "Install the dedicated embedding credential file under /opt/spaceapp/secrets with space-readable permissions, then rerun smoke.";
  }
  return null;
}

function buildBlueprintProgressState({
  readiness,
  mcp,
  latestSmoke,
  latestMemoryEmbeddingSmoke,
  latestMemoryVectorReadiness,
  providers,
  skills,
  importCandidates,
  swarmState,
  rooms,
  panes,
  codexAppServer,
  observability,
  workerReadiness
}: BlueprintProgressProps) {
  const dependencies = readiness?.dependencies;
  const verifiedProviders = providers.filter((provider) => provider.status === "VERIFIED").length;
  const codexTurnLive = dependencies?.codexTurns === "enabled" && codexAppServer?.status === "READY";
  const mcpVerified = mcp?.gateway.status === "VERIFIED";
  const workerLive = workerReadiness?.status === "RUNNING" || dependencies?.worker === "RUNNING";
  const vectorReadinessLabel = latestMemoryVectorReadiness?.code
    ? readableCode(latestMemoryVectorReadiness.code)
    : "Vector readiness pending";
  const embeddingSmokeLabel = latestMemoryEmbeddingSmoke?.code
    ? readableCode(latestMemoryEmbeddingSmoke.code)
    : "Embedding smoke pending";
  const progressItems: BlueprintProgressItem[] = [
    {
      label: "Postgres state",
      status: dependencies?.store === "postgres" ? "LIVE" : "GATED",
      detail: dependencies ? `${dependencies.store} canonical state` : "Loading readiness"
    },
    {
      label: "Temporal workflows",
      status: dependencies?.temporal === "enabled" ? "LIVE" : "GATED",
      detail: dependencies ? `Workflow plane ${dependencies.temporal}` : "Loading workflow plane"
    },
    {
      label: "Temporal worker",
      status: workerLive ? "LIVE" : "GATED",
      detail: workerReadiness
        ? `${workerReadiness.status}; ${workerReadiness.workflowPollerCount} workflow / ${workerReadiness.activityPollerCount} activity pollers`
        : dependencies?.worker
          ? `Worker ${dependencies.worker}`
          : "Loading worker readiness"
    },
    {
      label: "Observability",
      status: observability ? "LIVE" : "GATED",
      detail: observability
        ? `${observability.totals.requestCount} requests / p95 ${formatDurationMs(observability.totals.p95Ms)}`
        : "Metrics snapshot loading"
    },
    {
      label: "Rooms and panes",
      status: "LIVE",
      detail: `${rooms.length} rooms / ${panes.length} open panes`
    },
    {
      label: "Memory registry",
      status: "LIVE",
      detail: latestMemoryEmbeddingSmoke?.code
        ? `Keyword active; ${vectorReadinessLabel}; embeddings ${embeddingSmokeLabel}`
        : `Native save/search active; ${vectorReadinessLabel}`
    },
    {
      label: "Skill proposals",
      status: "LIVE",
      detail: `${skills.length} proposals loaded; execution remains gated`
    },
    {
      label: "Import gates",
      status: "LIVE",
      detail: `${importCandidates.filter((candidate) => candidate.status === "PENDING").length} pending explicit imports`
    },
    {
      label: "Browser evidence",
      status: "LIVE",
      detail: "Screenshot, DOM, console and network smoke artifacts"
    },
    {
      label: "Review gate",
      status: "LIVE",
      detail: "Ship/block decisions, evidence IDs and rollback notes"
    },
    {
      label: "MCP execution gate",
      status: mcpVerified ? "LIVE" : "GATED",
      detail: mcp ? `${mcp.gateway.status} / ${mcp.gateway.toolCount} verified tools` : "Loading gateway"
    },
    {
      label: "Codex real turn gated",
      status: codexTurnLive ? "LIVE" : "GATED",
      detail: codexAppServer ? `${codexAppServer.status}: ${readableCode(codexAppServer.reasonCode)}` : "Loading adapter status"
    },
    {
      label: "Provider smoke gated",
      status: verifiedProviders > 0 ? "LIVE" : "GATED",
      detail: verifiedProviders > 0 ? `${verifiedProviders}/${providers.length} providers verified` : "Dedicated credentials required"
    },
    {
      label: "pgvector semantic search",
      status: latestMemoryVectorReadiness?.status === "VERIFIED" && latestMemoryEmbeddingSmoke?.status === "VERIFIED" ? "LIVE" : "GATED",
      detail: `${vectorReadinessLabel}; ${embeddingSmokeLabel}`
    },
    {
      label: "Swarm orchestration",
      status: swarmState ? "LIVE" : "NEXT",
      detail: swarmState
        ? `${swarmState.tasks.length} tasks / ${swarmState.locks.filter((lock) => lock.status === "ACTIVE").length} active locks; execution disabled`
        : "Worktree locks, mailbox and reconcile workflow"
    }
  ];
  const liveCount = progressItems.filter((item) => item.status === "LIVE").length;
  const visibleCount = progressItems.filter((item) => item.status === "LIVE" || item.status === "GATED").length;
  const completionPct = Math.round((liveCount / progressItems.length) * 100);
  const latestSmokeLabel = latestSmoke?.code ? readableCode(latestSmoke.code) : "MCP smoke not run";

  return {
    progressItems,
    liveCount,
    visibleCount,
    completionPct,
    latestSmokeLabel,
    nextItem: progressItems.find((item) => item.status === "NEXT"),
    gatedItems: progressItems.filter((item) => item.status === "GATED")
  };
}

function launchBlockerTone(severity: LaunchBlockerSeverity) {
  if (severity === "hard") return "bad";
  if (severity === "gate") return "muted";
  return "ok";
}

function buildLaunchBlockers(props: BlueprintProgressProps): LaunchBlocker[] {
  const blockers: LaunchBlocker[] = [];
  const dependencies = props.readiness?.dependencies;
  const verifiedProviders = props.providers.filter((provider) => provider.status === "VERIFIED").length;
  const vectorReady =
    props.latestMemoryVectorReadiness?.status === "VERIFIED" &&
    props.latestMemoryVectorReadiness.code === "MEMORY_VECTOR_READY";
  const embeddingReady =
    props.latestMemoryEmbeddingSmoke?.status === "VERIFIED" &&
    props.latestMemoryEmbeddingSmoke.code === "EMBEDDING_SMOKE_OK";

  if (props.storageReadiness && props.storageReadiness.status !== "VERIFIED") {
    blockers.push({
      label: "Dedicated storage volume",
      detail: `${props.storageReadiness.statusReason} App free ${formatBytes(props.storageReadiness.app.availableBytes)}; root used ${props.storageReadiness.root.usedPercent}%.`,
      severity: props.storageReadiness.status === "BLOCKED" ? "hard" : "gate"
    });
  } else if (!props.storageReadiness && props.storageWarning.trim()) {
    blockers.push({
      label: "Dedicated storage volume",
      detail: props.storageWarning,
      severity: "hard"
    });
  }

  if (!props.readiness) {
    blockers.push({
      label: "Readiness snapshot",
      detail: "The API readiness endpoint has not loaded yet.",
      severity: "gate"
    });
  } else if (!props.readiness.ok) {
    blockers.push({
      label: "API readiness",
      detail: `Ready check is not green; worker is ${dependencies?.worker ?? "unknown"}.`,
      severity: "hard"
    });
  }

  if (dependencies && dependencies.store !== "postgres") {
    blockers.push({
      label: "Postgres canonical state",
      detail: `Current store is ${dependencies.store}; production launch requires Postgres as source of truth.`,
      severity: "hard"
    });
  }

  if (dependencies && dependencies.temporal !== "enabled") {
    blockers.push({
      label: "Temporal workflow plane",
      detail: `Temporal is ${dependencies.temporal}; turns, approvals and retries require durable workflows.`,
      severity: "hard"
    });
  }

  if (props.workerReadiness && props.workerReadiness.status !== "RUNNING") {
    blockers.push({
      label: "Temporal worker pollers",
      detail: props.workerReadiness.statusReason,
      severity: "hard"
    });
  }

  if (!props.observability) {
    blockers.push({
      label: "Observability snapshot",
      detail: "Metrics snapshot has not loaded, so launch evidence is incomplete.",
      severity: "gate"
    });
  }

  if (props.codexAppServer?.status !== "READY") {
    blockers.push({
      label: "Codex App Server real turn",
      detail: props.codexAppServer?.statusReason ?? "Adapter status has not loaded.",
      severity: "gate"
    });
  }

  if (verifiedProviders === 0) {
    blockers.push({
      label: "Dedicated provider credential",
      detail: "No provider has passed dedicated credential validation and model refresh.",
      severity: "gate"
    });
  }

  if (props.mcp?.gateway.status !== "VERIFIED") {
    blockers.push({
      label: "MCP discovery and tool allowlist",
      detail: props.mcp?.gateway.statusReason ?? "Gateway status has not loaded.",
      severity: "gate"
    });
  }

  if (!vectorReady || !embeddingReady) {
    const remediation = embeddingSmokeRemediation(props.latestMemoryEmbeddingSmoke);
    blockers.push({
      label: "Semantic memory embeddings",
      detail: vectorReady
        ? remediation ?? `pgvector storage is ready, but embedding provider smoke has not passed${props.latestMemoryEmbeddingSmoke?.message ? `: ${props.latestMemoryEmbeddingSmoke.message}` : "."}`
        : props.latestMemoryVectorReadiness?.message ?? "Vector readiness has not loaded.",
      severity: "gate"
    });
  }

  if (props.swarmState?.executionStatus === "DISABLED") {
    blockers.push({
      label: "Swarm execution gate",
      detail: props.swarmState.statusReason,
      severity: "gate"
    });
  }

  return blockers;
}

function MinimizedPanePreviewCard({
  pane,
  isRunning,
  latestTurn,
  onRestore
}: {
  pane: Pane;
  isRunning: boolean;
  latestTurn?: Turn | null;
  onRestore: () => void;
}) {
  const [terminalLines, setTerminalLines] = useState<string[]>(() => {
    if (pane.mode === "TERMINAL") {
      return getTerminalPreviewLines(pane.id, 5);
    }
    return [];
  });

  useEffect(() => {
    if (pane.mode !== "TERMINAL") return;
    const update = () => {
      setTerminalLines(getTerminalPreviewLines(pane.id, 5));
    };
    update();
    const unsubscribe = subscribeTerminalPreview((updatedPaneId) => {
      if (!updatedPaneId || updatedPaneId === pane.id) {
        update();
      }
    });
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") update();
    }, 10_000);
    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [pane.id, pane.mode]);

  return (
    <div
      role="button"
      tabIndex={0}
      className={`minimized-preview-card ${isRunning ? "is-running" : ""}`}
      data-category-color={pane.categoryColor ?? undefined}
      onClick={onRestore}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onRestore();
        }
      }}
      aria-label={`Restore pane ${displayPaneTitle(pane)}`}
      title={`Click to restore ${pane.title}`}
    >
      <header className="minimized-preview-card-header">
        <div className="minimized-preview-card-identity">
          <PaneModeIcon pane={pane} />
          <span className="minimized-preview-card-title" title={pane.title}>{displayPaneTitle(pane)}</span>
        </div>
      </header>
      <div className="minimized-preview-card-body">
        {pane.mode === "TERMINAL" ? (
          terminalLines.length > 0 ? (
            <div className="minimized-preview-terminal-view">
              {terminalLines.map((line, idx) => {
                const isLast = idx === terminalLines.length - 1;
                return (
                  <div key={idx} className="minimized-preview-terminal-line" title={line}>
                    <span>{line || "\u00A0"}</span>
                    {isLast && isRunning ? (
                      <span className="minimized-preview-terminal-cursor">▋</span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="minimized-preview-placeholder">
              {isRunning ? (
                <>
                  <Loader2 className="minimized-pane-run-indicator" aria-hidden="true" />
                  <span>Agent running terminal command...</span>
                </>
              ) : (
                <span>No active terminal output</span>
              )}
            </div>
          )
        ) : pane.mode === "CHAT" ? (
          <div className="minimized-preview-chat-view">
            {latestTurn?.prompt ? (
              <div className="minimized-preview-chat-prompt">
                <span className="minimized-preview-prompt-tag">&gt;</span>
                <span className="minimized-preview-prompt-text">{latestTurn.prompt}</span>
              </div>
            ) : null}
            {latestTurn?.status ? (
              <div className="minimized-preview-chat-summary">
                Status: {latestTurn.status}
              </div>
            ) : isRunning ? (
              <div className="minimized-preview-placeholder">
                <Loader2 className="minimized-pane-run-indicator" aria-hidden="true" />
                <span>Generating response...</span>
              </div>
            ) : (
              <div className="minimized-preview-placeholder">Ready</div>
            )}
          </div>
        ) : (
          <div className="minimized-preview-generic-view">
            <span className="minimized-preview-generic-mode">{pane.mode}</span>
            <span className="minimized-preview-generic-subtitle">{pane.title}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function applyServerUserSettings(
  storage: Storage,
  settings: UserSettings,
  currentUiTheme: UiTheme,
  currentModernAppearance: ModernAppearance,
  currentModernIconPack: ModernIconPack,
  userId?: string
): { themeChanged: boolean } {
  let themeChanged = false;
  if (settings.uiTheme && settings.uiTheme !== currentUiTheme) {
    writeUiTheme(storage, settings.uiTheme);
    themeChanged = true;
  }
  if (settings.modernAppearance && settings.modernAppearance !== currentModernAppearance) {
    writeModernAppearance(storage, settings.modernAppearance);
    themeChanged = true;
  }
  if (settings.modernIconPack && settings.modernIconPack !== currentModernIconPack) {
    writeModernIconPack(storage, settings.modernIconPack);
    themeChanged = true;
  }
  if (settings.dateTime) {
    applyServerDateTimeSettings(settings.dateTime, userId);
  }
  if (settings.voice) {
    applyServerVoiceSettings(settings.voice);
  }
  if (settings.livePane) {
    applyServerLivePaneSettings(settings.livePane);
  }
  if (settings.keyboardAutocorrect) {
    applyServerKeyboardAutocorrectSettings(settings.keyboardAutocorrect);
  }
  if (typeof settings.suppressNotifications === "boolean") {
    applyServerSuppressNotifications(settings.suppressNotifications);
  }
  if (typeof settings.warmRoomEnabled === "boolean") {
    applyServerWarmRoomEnabled(settings.warmRoomEnabled);
  }
  if (typeof settings.warmRoomConnectedPaneLimit === "number") {
    applyServerWarmRoomConnectedPaneLimit(settings.warmRoomConnectedPaneLimit);
  }
  if (typeof settings.cliImagePreviewLimit === "number") {
    applyServerCliImagePreviewLimit(settings.cliImagePreviewLimit);
  }
  return { themeChanged };
}

export function App() {
  useEffect(() => bindSpaceMediaVolume(), []);
  const runtime = getSpaceRuntime();
  const runtimeKind = getSpaceRuntimeKind();
  const { ensureServerSettings } = useVoiceInput();
  const {
    windows: stickyWindows,
    openNew: openStickyNote,
    closeWindow: closeStickyWindow,
    updateWindow: updateStickyWindow,
    bringToFront: bringStickyWindowToFront
  } = useStickyNoteWindows();
  const desktopWidgets = useDesktopWidgets();

  useEffect(() => {
    const handler = (e: Event) => {
      const item = (e as CustomEvent<ClipboardItem | null>).detail;
      openStickyNote(item);
    };
    window.addEventListener("space:sticky-note:open", handler);
    return () => window.removeEventListener("space:sticky-note:open", handler);
  }, [openStickyNote]);
  migrateLegacyCliToolbarPreferences(runtime.platform.localStorage);
  const [uiTheme] = useState<UiTheme>(() => readUiTheme(runtime.platform.localStorage));
  const [roomToolbarStorageKeys] = useState(() => {
    const storageKeys = uiTheme !== "classic"
      ? modernRoomToolbarStorageKeys()
      : {
          hidden: ROOM_TOOLBAR_HIDDEN_ACTIONS_STORAGE_KEY,
          order: ROOM_TOOLBAR_ACTION_ORDER_STORAGE_KEY
        };
    if (uiTheme !== "classic") {
      migrateModernToolbarPreference(
        runtime.platform.localStorage,
        ROOM_TOOLBAR_HIDDEN_ACTIONS_STORAGE_KEY,
        storageKeys.hidden
      );
      migrateModernToolbarPreference(
        runtime.platform.localStorage,
        ROOM_TOOLBAR_ACTION_ORDER_STORAGE_KEY,
        storageKeys.order
      );
    }
    return storageKeys;
  });
  const [modernAppearance] = useState<ModernAppearance>(() => readModernAppearance(runtime.platform.localStorage));
  const [modernIconPack] = useState<ModernIconPack>(() => readModernIconPack(runtime.platform.localStorage));
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  const modernColorMode = uiTheme === "codex" || uiTheme === "motion" ? "dark" : resolveModernColorMode(modernAppearance, systemPrefersDark);
  useEffect(() => {
    document.documentElement.dataset.interfaceTheme = uiTheme;
    return () => { delete document.documentElement.dataset.interfaceTheme; };
  }, [uiTheme]);
  const [toolbarVpnRoute, setToolbarVpnRoute] = useState<CliEgressRouteId | null>(null);
  useEffect(() => {
    const body = document.body;
    const html = document.documentElement;
    if (uiTheme === "classic") {
      body.removeAttribute("data-ui-theme");
      body.removeAttribute("data-color-mode");
      body.removeAttribute("data-icon-pack");
      html.removeAttribute("data-color-mode");
      html.style.colorScheme = "dark";
      return;
    }
    body.setAttribute("data-ui-theme", "modern");
    body.setAttribute("data-color-mode", modernColorMode);
    body.setAttribute("data-icon-pack", modernIconPack);
    html.setAttribute("data-color-mode", modernColorMode);
    html.style.colorScheme = modernColorMode;
    return () => {
      if (body.getAttribute("data-ui-theme") === "modern") body.removeAttribute("data-ui-theme");
      if (body.getAttribute("data-color-mode") === modernColorMode) body.removeAttribute("data-color-mode");
      if (body.getAttribute("data-icon-pack") === modernIconPack) body.removeAttribute("data-icon-pack");
      if (html.getAttribute("data-color-mode") === modernColorMode) html.removeAttribute("data-color-mode");
    };
  }, [modernColorMode, modernIconPack, uiTheme]);
  const [auth, setAuth] = useState<AuthMe | null>(null);
  const [adminModeRequested, setAdminModeRequestedState] = useState(() => readStoredBoolean(ADMIN_MODE_REQUESTED_STORAGE_KEY));
  const setAdminModeRequested = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    setAdminModeRequestedState((current) => {
      const value = typeof next === "function" ? next(current) : next;
      try {
        runtime.platform.localStorage.setItem(ADMIN_MODE_REQUESTED_STORAGE_KEY, String(value));
      } catch {
        // storage unavailable
      }
      return value;
    });
  }, [runtime.platform.localStorage]);
  const isAdminMode = auth?.user?.role === "ADMIN" && adminModeRequested;
  const [roomExtraEmptySlots, setRoomExtraEmptySlots] = useState<Record<string, number>>(() => readStoredRoomExtraEmptySlots());
  const updateRoomExtraEmptySlots = useCallback((roomId: string, targetOrDelta: number, isAbsolute = false) => {
    setRoomExtraEmptySlots((prev) => {
      const current = prev[roomId] ?? 0;
      const nextVal = Math.max(0, Math.min(6, isAbsolute ? targetOrDelta : current + targetOrDelta));
      const next = { ...prev, [roomId]: nextVal };
      try {
        runtime.platform.localStorage.setItem(ROOM_EXTRA_EMPTY_SLOTS_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [runtime.platform.localStorage]);
  const [isDemoModeActive, setIsDemoModeActive] = useState(false);
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const voiceSettingsAuthUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!auth?.isAuthenticated) return;
    const interval = window.setInterval(() => {
      void refreshCliVpnRoutingStatus().catch(() => undefined);
    }, 20_000);
    return () => window.clearInterval(interval);
  }, [auth?.isAuthenticated]);

  useEffect(() => {
    if (!auth?.isAuthenticated) {
      setToolbarVpnRoute(null);
      return;
    }
    let active = true;
    const refresh = () => {
      void api
        .cliVpnRoutingStatus()
        .then((status) => {
          if (active) setToolbarVpnRoute(status.selectedRoute);
        })
        .catch(() => {
          if (active) setToolbarVpnRoute(null);
        });
      void api
        .cliRuntimeSettings()
        .then((settings) => {
          if (active) setCliRuntimeSettings(settings);
        })
        .catch(() => undefined);
    };
    refresh();
    window.addEventListener(CLI_VPN_ROUTING_STATUS_EVENT, refresh);
    return () => {
      active = false;
      window.removeEventListener(CLI_VPN_ROUTING_STATUS_EVENT, refresh);
    };
  }, [auth?.isAuthenticated]);

  useEffect(() => {
    const authenticatedUserId = auth?.isAuthenticated ? auth.user?.id ?? "authenticated" : null;
    if (!authenticatedUserId) {
      voiceSettingsAuthUserIdRef.current = null;
      return;
    }
    if (voiceSettingsAuthUserIdRef.current === authenticatedUserId) return;
    voiceSettingsAuthUserIdRef.current = authenticatedUserId;
    void ensureServerSettings();
  }, [auth?.isAuthenticated, auth?.user?.id, ensureServerSettings]);
  const [authBootstrapError, setAuthBootstrapError] = useState<string | null>(null);
  const [appView, setAppView] = useState<AppView>(readAppView);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomSearch, setRoomSearch] = useState("");
  const [adminRoomFilterMode, setAdminRoomFilterMode] = useState<"mine" | "all" | "user">("mine");
  const [adminSelectedUserId, setAdminSelectedUserId] = useState<string>("");
  const [adminUsersList, setAdminUsersList] = useState<AdminUserItem[]>([]);

  useEffect(() => {
    if (auth?.user?.role === "ADMIN") {
      api.listAdminUsers()
        .then((res) => {
          if (Array.isArray(res?.users)) {
            setAdminUsersList(res.users);
          }
        })
        .catch(() => {});
    }
  }, [auth?.user?.role]);

  const userEmailById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of adminUsersList) {
      map.set(u.id, u.email || u.id);
    }
    return map;
  }, [adminUsersList]);

  // Compute live room counts per user from the current rooms state
  // (overrides the DB snapshot count from listAdminUsers which may be stale)
  const liveRoomCountByUserId = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rooms) {
      if (r.ownerUserId) {
        map.set(r.ownerUserId, (map.get(r.ownerUserId) ?? 0) + 1);
      }
    }
    return map;
  }, [rooms]);

  // Merge adminUsersList with live room counts
  const adminUsersListWithLiveCounts = useMemo(() => {
    return adminUsersList.map((u) => ({
      ...u,
      roomCount: liveRoomCountByUserId.get(u.id) ?? u.roomCount,
    }));
  }, [adminUsersList, liveRoomCountByUserId]);

  const roomsPanelRef = useRef<HTMLDivElement | null>(null);
  const [showDownloadBanner, setShowDownloadBanner] = useState(true);
  const [roomListOverflow, setRoomListOverflow] = useState(false);
  const [roomListMaxHeight, setRoomListMaxHeight] = useState<number | null>(null);
  const [roomCliActivityCounts, setRoomCliActivityCounts] = useState<Record<string, number>>({});
  const [roomCliRuntimeIds, setRoomCliRuntimeIds] = useState<Record<string, string[]>>({});
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(() => readStoredSessionString(SELECTED_ROOM_ID_STORAGE_KEY));
  const [roomRuntimes, setRoomRuntimes] = useState<Record<string, RoomRuntimeSnapshot>>({});
  const [roomPaneLoadStates, setRoomPaneLoadStates] = useState<Record<string, RoomPaneLoadState>>({});
  const [displayedRoomId, setDisplayedRoomId] = useState<string | null>(selectedRoomId);
  const [preparingRoomId, setPreparingRoomId] = useState<string | null>(null);
  const [panes, setPanes] = useState<Pane[]>([]);
  const [liveRailStatus, setLiveRailStatus] = useState<"idle" | "connecting" | "active" | "listening" | "thinking" | "speaking" | "error">("idle");
  const [liveRailContextMenu, setLiveRailContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [liveDebugToast, setLiveDebugToast] = useState<{ id: number; message: string; type: "info" | "success" | "error" } | null>(null);
  const liveDebugTimerRef = useRef<number | null>(null);

  const showLiveDebug = useCallback((message: string, type: "info" | "success" | "error" = "info") => {
    console.log(`[AI-Live-Debug][${type.toUpperCase()}] ${message}`);
    if (liveDebugTimerRef.current !== null) window.clearTimeout(liveDebugTimerRef.current);
    setLiveDebugToast({ id: Date.now(), message, type });
    liveDebugTimerRef.current = window.setTimeout(() => {
      setLiveDebugToast(null);
      liveDebugTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    const handleDebug = (event: Event) => {
      const detail = (event as CustomEvent<{ message: string; type?: "info" | "success" | "error" }>).detail;
      if (detail?.message) showLiveDebug(detail.message, detail.type || "info");
    };
    window.addEventListener("space-live-debug", handleDebug);
    return () => window.removeEventListener("space-live-debug", handleDebug);
  }, [showLiveDebug]);

  const [isLiveRailGraphicDisabled, setIsLiveRailGraphicDisabled] = useState<boolean>(() => readStoredBoolean(LIVE_RAIL_GRAPHIC_DISABLED_STORAGE_KEY));
  const [activeCategoryColorByRoom, setActiveCategoryColorByRoom] = useState<Record<string, PaneCategoryColor>>({});
  const [selectedPaneId, setSelectedPaneId] = useState<string | null>(() => readStoredSessionString(SELECTED_PANE_ID_STORAGE_KEY));
  const [shellMode, setShellMode] = useState<ShellMode>(() => detectUiThemeShellMode(readViewportWidth(), uiTheme));
  const [roomNamePreview, setRoomNamePreview] = useState<string | null>(null);
  const roomNameHoldTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (roomNameHoldTimerRef.current !== null) window.clearTimeout(roomNameHoldTimerRef.current);
  }, []);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [roomEvents, setRoomEvents] = useState<SpaceEvent[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providerSettings, setProviderSettings] = useState<ProviderSettings | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [importCandidates, setImportCandidates] = useState<ImportCandidate[]>([]);
  const [swarmState, setSwarmState] = useState<SwarmState | null>(null);
  const [readiness, setReadiness] = useState<ReadyzPayload | null>(null);
  const [mcp, setMcp] = useState<McpPayload | null>(null);
  const [latestMcpSmoke, setLatestMcpSmoke] = useState<McpDiscoverySmokeCheck | null>(null);
  const [latestMemoryEmbeddingSmoke, setLatestMemoryEmbeddingSmoke] = useState<MemoryEmbeddingSmokeCheck | null>(null);
  const [latestMemoryVectorReadiness, setLatestMemoryVectorReadiness] = useState<MemoryVectorReadiness | null>(null);
  const [codexAppServer, setCodexAppServer] = useState<CodexAppServerStatus | null>(null);
  const [latestCodexHandshake, setLatestCodexHandshake] = useState<CodexAppServerHandshakeCheck | null>(null);
  const [latestCodexTurnSmoke, setLatestCodexTurnSmoke] = useState<CodexAppServerTurnSmokeCheck | null>(null);
  const [observability, setObservability] = useState<ObservabilitySnapshot | null>(null);
  const [workerReadiness, setWorkerReadiness] = useState<WorkerReadiness | null>(null);
  const [storageReadiness, setStorageReadiness] = useState<StorageReadiness | null>(null);
  const [storageWarning, setStorageWarning] = useState<string>("");
  const [dismissedStorageWarning, setDismissedStorageWarning] = useState<string | null>(() =>
    readStoredSessionString(DISMISSED_STORAGE_WARNING_STORAGE_KEY)
  );
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);
  const [clipToolNotice, setClipToolNotice] = useState<string | null>(null);
  useAutoDismiss(clipToolNotice, setClipToolNotice);
  const [watchdogAlerts, setWatchdogAlerts] = useState<Array<{ id: string; message: string; timestamp: string }>>([]);

  useEffect(() => {
    const handleWatchdogCustomEvent = (customEvent: globalThis.Event) => {
      const detail = (customEvent as CustomEvent<{ id?: string; message: string; timestamp?: string }>).detail;
      if (!detail?.message) return;
      const id = detail.id ?? `watchdog-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setWatchdogAlerts((current) => {
        if (current.some((item) => item.id === id)) return current;
        return [...current, { id, message: detail.message, timestamp: detail.timestamp ?? new Date().toISOString() }];
      });
    };
    window.addEventListener("space:room-watchdog-alert", handleWatchdogCustomEvent as EventListener);
    return () => {
      window.removeEventListener("space:room-watchdog-alert", handleWatchdogCustomEvent as EventListener);
    };
  }, []);
  const [codexEnvironmentSummary, setCodexEnvironmentSummary] = useState<CodexEnvironment | null>(null);
  const isCodexEnabled = codexEnvironmentSummary?.isCodexEnabled ?? true;
  const [cliRuntimeSettings, setCliRuntimeSettings] = useState<CliRuntimeSettingsResponse | null>(null);
  const anyCliEnabled = cliRuntimeSettings?.settings.some((setting) => setting.enabled) ?? true;
  const isHarnessEnabled = cliRuntimeSettings?.harness?.enabled ?? true;
  const [restoredDock] = useState(() => readDockSession(runtime.platform.sessionStorage, Object.keys(sideSurfaceMeta)));
  const [activeSideSurface, setActiveSideSurface] = useState<SideSurface>(() => (restoredDock?.surface as SideSurface | undefined) ?? "rooms");
  const [isRoomFocusMode, setIsRoomFocusMode] = useState(() => readStoredBoolean(ROOM_FOCUS_MODE_STORAGE_KEY));
  const [isRoomToolbarHidden, setIsRoomToolbarHidden] = useState(() => readStoredBoolean(ROOM_TOOLBAR_HIDDEN_STORAGE_KEY));
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(() => isDocumentFullscreen());

  useEffect(() => {
    const bridge = (window as any).spaceDesktop;
    let disposed = false;
    const handleFullscreenChange = () => {
      if (typeof bridge?.isFullscreen === "function") {
        void bridge.isFullscreen().then((fullscreen: boolean) => {
          if (!disposed) setIsBrowserFullscreen(fullscreen || isDocumentFullscreen());
        }).catch(() => {});
      } else {
        setIsBrowserFullscreen(isDocumentFullscreen());
      }
    };
    const unsubscribe = bridge?.onFullscreenChange?.((fullscreen: boolean) => {
      if (!disposed) setIsBrowserFullscreen(fullscreen);
    });
    if (typeof bridge?.isFullscreen === "function") {
      void bridge.isFullscreen().then((fullscreen: boolean) => {
        if (!disposed) setIsBrowserFullscreen(fullscreen);
      }).catch(() => {});
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.addEventListener("mozfullscreenchange", handleFullscreenChange);
    document.addEventListener("MSFullscreenChange", handleFullscreenChange);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "F11") {
        event.preventDefault();
        void toggleBrowserFullscreen();
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      disposed = true;
      if (typeof unsubscribe === "function") unsubscribe();
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
      document.removeEventListener("mozfullscreenchange", handleFullscreenChange);
      document.removeEventListener("MSFullscreenChange", handleFullscreenChange);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);
  const [isMobilePaneFocusMode, setIsMobilePaneFocusMode] = useState(false);
  const [isDesktopSideSurfaceOpen, setIsDesktopSideSurfaceOpen] = useState(() => restoredDock?.desktopOpen ?? !readStoredBoolean(SIDE_SURFACE_HIDDEN_STORAGE_KEY));
  const [isCompactSideSurfaceOpen, setIsCompactSideSurfaceOpen] = useState(() => restoredDock?.compactOpen ?? false);
  const compactSideSurfaceRef = useRef<HTMLElement>(null);
  const compactSideSurfaceTriggerRef = useRef<HTMLElement | null>(null);
  const [terminalFontSize, setTerminalFontSize] = useState(readStoredTerminalFontSize);
  const [cliImagePreviewLimit, setCliImagePreviewLimit] = useState(readStoredCliImagePreviewLimit);
  const [warmRoomEnabled, setWarmRoomEnabled] = useState(readStoredWarmRoomEnabled);
  const [warmConnectedPaneLimit, setWarmConnectedPaneLimit] = useState(readStoredWarmRoomConnectedPaneLimit);
  const [suppressNotifications, setSuppressNotifications] = useState(readStoredSuppressNotifications);
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.setAttribute("data-suppress-notifications", String(suppressNotifications));
    if (document.body) {
      document.body.setAttribute("data-suppress-notifications", String(suppressNotifications));
    }
  }, [suppressNotifications]);
  const [showSessionDebugIds, setShowSessionDebugIds] = useState(() => readStoredBooleanDefaultTrue(SESSION_DEBUG_IDS_STORAGE_KEY));
  const [cliDebugModeEnabled, setCliDebugModeEnabled] = useState(() => readStoredBoolean(CLI_DEBUG_MODE_STORAGE_KEY));
  const appDiagnosticsState = useDiagnosticsState();
  const [debugModePending, setDebugModePending] = useState(false);
  const canManageDiagnostics = auth?.user?.role === "ADMIN";
  const isAppDiagnosticsEnabled = Boolean(appDiagnosticsState.status?.isEnabled);
  const isDebugModeActive = canManageDiagnostics ? isAppDiagnosticsEnabled : cliDebugModeEnabled;

  const toggleDebugMode = useCallback(async () => {
    if (debugModePending) return;
    const nextEnabled = !isDebugModeActive;
    setDebugModePending(true);
    try {
      try {
        const updated = await api.updateAppDiagnosticsStatus(nextEnabled);
        await applyAppDiagnosticsStatus(updated);
      } catch (diagError) {
        console.warn("App diagnostics update error:", diagError);
      }
      setCliDebugModeEnabled(nextEnabled);
    } catch (error) {
      console.error("Failed to toggle debug mode", error);
    } finally {
      setDebugModePending(false);
    }
  }, [debugModePending, isDebugModeActive]);
  const [cliFloatsHidden, setCliFloatsHidden] = useState(() => readStoredBoolean(CLI_FLOATS_HIDDEN_STORAGE_KEY));
  const [maskSensitiveData, setMaskSensitiveData] = useState(() =>
    readStoredBoolean(SPACE_SENSITIVE_DATA_MASKED_STORAGE_KEY)
  );
  const [roomTheme, setRoomTheme] = useState<RoomTheme>(readStoredRoomTheme);
  useEffect(() => {
    const body = document.body;
    if (uiTheme === "classic") {
      body.removeAttribute("data-room-theme");
      return;
    }
    body.setAttribute("data-room-theme", roomTheme);
    return () => {
      if (body.getAttribute("data-room-theme") === roomTheme) {
        body.removeAttribute("data-room-theme");
      }
    };
  }, [roomTheme, uiTheme]);
  const [isThemeMenuOpen, setIsThemeMenuOpen] = useState(false);
  const [isPaneLayoutMenuOpen, setIsPaneLayoutMenuOpen] = useState(false);
  const [isCollapsedPaneLayoutMenuOpen, setIsCollapsedPaneLayoutMenuOpen] = useState(false);
  const [paneLayoutPending, setPaneLayoutPending] = useState(false);
  const paneLayoutSequenceRef = useRef(0);
  const [vpnCityNotice, setVpnCityNotice] = useState<string | null>(null);
  const [vpnCityPending, setVpnCityPending] = useState(false);
  useAutoDismiss(vpnCityNotice, setVpnCityNotice);
  const [paneLayoutError, setPaneLayoutError] = useState<string | null>(null);
  const [isPaneSpanAllMenuOpen, setIsPaneSpanAllMenuOpen] = useState(false);
  const [paneSpanAllPending, setPaneSpanAllPending] = useState(false);
  const paneSpanSequenceRef = useRef(0);
  const [paneSpanAllError, setPaneSpanAllError] = useState<string | null>(null);
  const [isWorkspaceTextSizePickerOpen, setIsWorkspaceTextSizePickerOpen] = useState(false);
  const [isCliLauncherOpen, setIsCliLauncherOpen] = useState(false);
  const [isChatLauncherOpen, setIsChatLauncherOpen] = useState(false);
  const [cliPaneCreationPending, setCliPaneCreationPending] = useState(false);
  const [isVibeMusicOpen, setIsVibeMusicOpen] = useState(false);
  const [isSnipToolOpen, setIsSnipToolOpen] = useState(false);
  const [isOskKeyboardOpen, setIsOskKeyboardOpen] = useState(false);
  const oskKeyboardMountedRef = useRef(false);
  const [isServerActionsMenuOpen, setIsServerActionsMenuOpen] = useState(false);
  const [manageLoginPending, setManageLoginPending] = useState(false);
  const manageLoginPendingRef = useRef(false);
  const [manageInitialAction, setManageInitialAction] = useState<string | null>(null);
  useEffect(() => {
    const open = (event: Event) => {
      if (auth?.user?.role !== "ADMIN") return;
      manageLoginPendingRef.current = false;
      setManageLoginPending(false);
      setManageInitialAction((event as CustomEvent<{action?: string}>).detail?.action ?? null);
      setIsServerActionsMenuOpen(true);
    };
    window.addEventListener("space:manage", open);
    return () => window.removeEventListener("space:manage", open);
  }, [auth?.user?.role]);

  const [isSetupConnectionsOpen, setIsSetupConnectionsOpen] = useState(false);
  const setupConnectionsMounted = useRef(false);
  if (isSetupConnectionsOpen) setupConnectionsMounted.current = true;
  const [isServerRestartDialogOpen, setIsServerRestartDialogOpen] = useState(false);
  const [adminCodexTool, setAdminCodexTool] = useState<AdminCodexTool | null>(null);
  const [adminOperationTool, setAdminOperationTool] = useState<AdminOperationTool | null>(null);
  const [isSystemServicesDialogOpen, setIsSystemServicesDialogOpen] = useState(false);
  const [isUserManagementOpen, setIsUserManagementOpen] = useState(false);
  const userManagementTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [serverRestartPending, setServerRestartPending] = useState(false);
  const [serverRestartMessage, setServerRestartMessage] = useState<string | null>(null);
  const [serverRestartError, setServerRestartError] = useState<string | null>(null);
  useAutoDismiss(serverRestartMessage, setServerRestartMessage);
  useAutoDismiss(serverRestartError, setServerRestartError);
  const [isCliRuntimeRestartAllDialogOpen, setIsCliRuntimeRestartAllDialogOpen] = useState(false);
  const [cliRuntimeRestartAllPending, setCliRuntimeRestartAllPending] = useState(false);
  const [cliRuntimeRestartAllMessage, setCliRuntimeRestartAllMessage] = useState<string | null>(null);
  const [cliRuntimeRestartAllError, setCliRuntimeRestartAllError] = useState<string | null>(null);
  useAutoDismiss(cliRuntimeRestartAllMessage, setCliRuntimeRestartAllMessage);
  useAutoDismiss(cliRuntimeRestartAllError, setCliRuntimeRestartAllError);
  const [restoreAllPending, setRestoreAllPending] = useState(false);
  const [minimizeAllPending, setMinimizeAllPending] = useState(false);
  const [isRoomRenameOpen, setIsRoomRenameOpen] = useState(false);
  const [isAgentsDashboardOpen, setIsAgentsDashboardOpen] = useState(false);
  const [agentsDashboardSummary, setAgentsDashboardSummary] = useState<AgentDashboardSummary | null>(null);
  const [isMemoryWorkspaceOpen, setIsMemoryWorkspaceOpen] = useState(false);
  const [workspaceNavigationDetail, setWorkspaceNavigationDetail] = useState<string | null>(null);
  const [workspaceUserLink, setWorkspaceUserLink] = useState<UserLink | null>(null);
  useEffect(() => {
    if (workspaceNavigationDetail !== "link-preview") setWorkspaceUserLink(null);
  }, [workspaceNavigationDetail]);
  const [workspaceMusicHost, setWorkspaceMusicHost] = useState<HTMLDivElement | null>(null);
  const workspaceMusicBack = useRef<(() => void) | null>(null);
  const [workspaceKeyboardHost, setWorkspaceKeyboardHost] = useState<HTMLDivElement | null>(null);
  const workspaceKeyboardBack = useRef<(() => void) | null>(null);
  const [resourceIndicatorsVisible, toggleResourceIndicators] = useResourceIndicators(auth?.user?.id);
  const [systemAnalyticsTab, setSystemAnalyticsTab] = useState<SystemAnalyticsTab | null>(null);
  useEffect(() => {
    if (systemAnalyticsTab) {
      openSystemHealth("analytics", systemAnalyticsTab);
      setSystemAnalyticsTab(null);
    }
  }, [systemAnalyticsTab]);


  const [activeUserLink, setActiveUserLink] = useState<UserLink | null>(null);
  const [isQuickLinksOpen, setIsQuickLinksOpen] = useState(false);
  const [roomNameDraft, setRoomNameDraft] = useState("");
  const [roomProjectPathDraft, setRoomProjectPathDraft] = useState("");
  const [roomRenamePending, setRoomRenamePending] = useState(false);
  const [roomRenameError, setRoomRenameError] = useState<string | null>(null);
  useAutoDismiss(roomRenameError, setRoomRenameError);
  const [dockExpandedRoomId, setDockExpandedRoomId] = useState<string | null>(null);
  const [dockProjectPathDrafts, setDockProjectPathDrafts] = useState<Record<string, string>>({});
  const [dockProjectSavingRoomId, setDockProjectSavingRoomId] = useState<string | null>(null);
  const [projectPresets, setProjectPresets] = useState<{ label: string; path: string }[]>(() => {
    try {
      const saved = localStorage.getItem("space:project_presets");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const filtered = parsed.filter(
            (p) =>
              p.label !== "lumora" &&
              p.label !== "workspace" &&
              !p.path?.includes("/lumora") &&
              !p.path?.includes("/workspace")
          );
          localStorage.setItem("space:project_presets", JSON.stringify(filtered));
          return filtered.length > 0 ? filtered : DEFAULT_PROJECT_PRESETS;
        }
      }
    } catch {}
    return DEFAULT_PROJECT_PRESETS;
  });
  const [isAddingPresetRoomId, setIsAddingPresetRoomId] = useState<string | null>(null);
  const [newPresetDraft, setNewPresetDraft] = useState("");

  async function ensureProjectFolder(targetPath: string) {
    if (!targetPath || !targetPath.trim()) return;
    try {
      await fetch("/api/projects/ensure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ path: targetPath.trim() })
      });
    } catch {}
  }

  async function handleAddNewPreset(roomId: string) {
    const name = newPresetDraft.trim();
    if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) return;
    const projectPath = `/opt/spaceapp/projects/${name}`;
    await ensureProjectFolder(projectPath);
    setProjectPresets((prev) => {
      if (prev.some((p) => p.label.toLowerCase() === name.toLowerCase())) return prev;
      const next = [...prev, { label: name, path: projectPath }];
      try {
        localStorage.setItem("space:project_presets", JSON.stringify(next));
      } catch {}
      return next;
    });
    setDockProjectPathDrafts((prev) => ({ ...prev, [roomId]: projectPath }));
    setIsAddingPresetRoomId(null);
    setNewPresetDraft("");
    const targetRoom = rooms.find((r) => r.id === roomId);
    if (targetRoom) {
      try {
        const updated = await api.updateRoom(roomId, {
          name: targetRoom.name,
          projectPath
        });
        setRooms((current) => current.map((r) => (r.id === roomId ? updated : r)));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save project");
      }
    }
  }

  async function saveDockProject(roomId: string) {
    if (dockProjectSavingRoomId) return;
    const targetRoom = rooms.find((r) => r.id === roomId);
    if (!targetRoom) return;
    setDockProjectSavingRoomId(roomId);
    const draft = dockProjectPathDrafts[roomId]?.trim() || null;
    try {
      if (draft) {
        await ensureProjectFolder(draft);
      }
      const updated = await api.updateRoom(roomId, {
        name: targetRoom.name,
        projectPath: draft
      });
      setRooms((current) => current.map((r) => (r.id === roomId ? updated : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update project path");
    } finally {
      setDockProjectSavingRoomId(null);
    }
  }
  const [isRoomToolbarStacked, setIsRoomToolbarStacked] = useState(false);
  const [paneMoveDialog, setPaneMoveDialog] = useState<{
    pane: Pane;
    targetRoomId: string;
    pending: boolean;
    error: string | null;
  } | null>(null);
  const [paneMoveNotice, setPaneMoveNotice] = useState<string | null>(null);
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  useAutoDismiss(accountNotice, setAccountNotice);
  useAutoDismiss(accountError, setAccountError);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const googleLinked = params.get("googleLinked");
      const googleLinkError = params.get("googleLinkError");
      if (googleLinked === "true") {
        setAccountNotice("Google account linked successfully.");
        const nextUrl = window.location.pathname;
        window.history.replaceState({}, document.title, nextUrl);
      } else if (googleLinkError) {
        setAccountError(decodeURIComponent(googleLinkError));
        const nextUrl = window.location.pathname;
        window.history.replaceState({}, document.title, nextUrl);
      }
    } catch {
      // Ignore URL parsing errors
    }
  }, []);
  const [roomReorderPending, setRoomReorderPending] = useState(false);
  const [draggedRoomId, setDraggedRoomId] = useState<string | null>(null);
  const [dragOverRoomId, setDragOverRoomId] = useState<string | null>(null);
  const dragOverRoomIdRef = useRef<string | null>(null);
  const roomPointerDragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => roomPointerDragCleanupRef.current?.(), []);
  const [paneReorderPending, setPaneReorderPending] = useState(false);
  const [draggedPaneId, setDraggedPaneId] = useState<string | null>(null);
  const [paneDragOverId, setPaneDragOverId] = useState<string | null>(null);
  const [paneDragOverPosition, setPaneDragOverPosition] = useState<PaneDropPosition>("before");
  const [dragOverSlotKey, setDragOverSlotKey] = useState<string | null>(null);
  const [lifecycleDebugSnapshot, setLifecycleDebugSnapshot] = useState<LifecycleDebugSnapshot>(() => readLifecycleDebugSnapshot());
  const [error, setError] = useState<string | null>(null);
  const [paneCreationPendingMode, setPaneCreationPendingMode] = useState<Pane["mode"] | null>(null);
  const [roomCreationPending, setRoomCreationPending] = useState(false);
  const [deletePendingRoomId, setDeletePendingRoomId] = useState<string | null>(null);
  const [paneCompletionLifecycle, setPaneCompletionLifecycle] = useState<PaneCompletionLifecycleState>(
    createPaneCompletionLifecycleState
  );
  const [paneGridWidth, setPaneGridWidth] = useState(() => readViewportWidth());
  const [paneGridHeight, setPaneGridHeight] = useState(0);
  const [pendingBrowserHandoffPaneId, setPendingBrowserHandoffPaneId] = useState<string | null>(null);
  const [activeRoomEventStreamStatus, setActiveRoomEventStreamStatus] = useState<ActiveRoomEventStreamStatus>("idle");
  const cliMemorySaveModelId = useMemo(() => pickCliMemorySaveModelId(models), [models]);
  const previousShellModeRef = useRef<ShellMode | null>(null);
  const mobilePaneFocusRoomIdRef = useRef(selectedRoomId);
  const previousSelectedRoomIdRef = useRef<string | null>(null);
  const previousSelectedPaneIdRef = useRef<string | null>(null);
  const selectedRoomIdRef = useRef(selectedRoomId);
  const selectedPaneIdRef = useRef(selectedPaneId);
  const panesRef = useRef(panes);
  const turnsRef = useRef(turns);
  const roomEventsRef = useRef(roomEvents);
  const paneCompletionLifecycleRef = useRef(paneCompletionLifecycle);
  const swarmStateRef = useRef(swarmState);
  const roomRuntimesRef = useRef(roomRuntimes);
  const activeRuntimeRoomIdRef = useRef(selectedRoomId);
  const previousWarmRoomIdRef = useRef<string | null>(null);
  const displayedRoomIdRef = useRef<string | null>(displayedRoomId);
  const preparingRoomIdRef = useRef<string | null>(null);
  const roomPresentationGenerationRef = useRef(0);
  const scheduledRoomRevealRef = useRef<{ roomId: string; generation: number } | null>(null);
  const roomPresentationFailureTimeoutRef = useRef<number | null>(null);
  const roomPresentationMetricRef = useRef<{
    roomId: string;
    generation: number;
    startedAt: number;
    readyReported: boolean;
  } | null>(null);
  const roomRevealReadyPaneIdsRef = useRef(new Map<string, Set<string>>());
  const roomRevealDebugLastMissingRef = useRef(new Map<string, string>());
  const roomTerminalBarrierWaitersRef = useRef(new Map<string, Set<() => void>>());
  const roomTerminalPrefillBarrierWaitersRef = useRef(new Map<string, Set<() => void>>());
  const roomRuntimeHydrationIdsRef = useRef(new Set<string>());
  const paneCompletionInitialReplayRoomIdsRef = useRef(new Set<string>());
  const roomPaneRequestSequenceRef = useRef(new Map<string, number>());
  const roomTurnsRequestSequenceRef = useRef(new Map<string, number>());
  const roomSwarmRequestSequenceRef = useRef(new Map<string, number>());
  const roomEventsRequestSequenceRef = useRef(new Map<string, number>());
  const roomPaneLoadPromisesRef = useRef(new Map<string, Promise<void>>());
  const roomTurnsLoadPromisesRef = useRef(new Map<string, Promise<void>>());
  const roomSwarmLoadPromisesRef = useRef(new Map<string, Promise<void>>());
  const roomEventsLoadPromisesRef = useRef(new Map<string, Promise<void>>());
  const settingsSurfaceDataPromiseRef = useRef<Promise<void> | null>(null);
  const healthSurfaceDataPromiseRef = useRef<Promise<void> | null>(null);
  const settingsSurfaceDataLoadedRef = useRef(false);
  const healthSurfaceDataLoadedRef = useRef(false);
  const roomRuntimeLastPolledAtRef = useRef(new Map<string, number>());
  const roomRefreshQueueRef = useRef(createCoalescedRefreshQueue());
  const roomCatalogRefreshQueueRef = useRef(createCoalescedRefreshQueue());
  const requestRoomCatalogRefreshRef = useRef<() => Promise<void>>(async () => undefined);
  const warmRoomIdsRef = useRef<string[]>([]);
  const appMountedRef = useRef(true);
  const roomPaneLoadStatesRef = useRef(roomPaneLoadStates);
  const clipImageInputRef = useRef<HTMLInputElement | null>(null);
  const pendingClipImageTargetRef = useRef<ClipImageTarget | null>(null);
  const isCapturingScreenRef = useRef(false);
  const boardToolbarRef = useRef<HTMLDivElement | null>(null);
  const roomToolbarActionsRef = useRef<HTMLDivElement | null>(null);
  const roomToolbarScrollRef = useRef<HTMLDivElement | null>(null);
  const roomOverflowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const cliLauncherButtonRef = useRef<HTMLButtonElement | null>(null);
  const chatLauncherButtonRef = useRef<HTMLButtonElement | null>(null);
  const cliLauncherReturnFocusRef = useRef<HTMLButtonElement | null>(null);
  const cliPaneCreationPendingRef = useRef(false);
  const paneCreationPendingRef = useRef(false);
  const roomCreationPendingRef = useRef(false);
  const workspaceTextSizeButtonRef = useRef<HTMLButtonElement | null>(null);
  const vibeMusicButtonRef = useRef<HTMLButtonElement | null>(null);
  const quickLinksButtonRef = useRef<HTMLButtonElement | null>(null);
  const paneLayoutButtonRef = useRef<HTMLButtonElement | null>(null);
  const paneLayoutCollapsedButtonRef = useRef<HTMLButtonElement | null>(null);
  const collapsedToolbarRef = useRef<HTMLDivElement | null>(null);
  const [lowerRailVisibilityMenu, setLowerRailVisibilityMenu] = useState<RailVisibilityMenuState>(null);
  const lowerRailTouchContext = useTouchContextMenu(
    (source) => source instanceof Element && !source.closest(".room-live-rail-button, .touch-context-menu-trigger")
      ? source.closest<HTMLElement>(".room-toolbar-collapsed > button, .room-toolbar-collapsed > .toolbar-overflow > button")
      : null,
    ({ x, y }) => setLowerRailVisibilityMenu((current) => current ? null : { x, y })
  );
  const lowerRailVisibility = useRailVisibility(LOWER_RAIL_HIDDEN_KEY, LOWER_RAIL_VISIBILITY_IDS, LOWER_RAIL_NON_HIDEABLE);
  const vpnCityNoticeRef = useRef<HTMLDivElement | null>(null);
  const paneSpanAllButtonRef = useRef<HTMLButtonElement | null>(null);
  const roomThemeButtonRef = useRef<HTMLButtonElement | null>(null);
  const serverActionsButtonRef = useRef<HTMLButtonElement | null>(null);
  const toolbarMetricsRef = useRef<ToolbarMetricsHandle | null>(null);
  const adminCodexToolTriggerRef = useRef<HTMLButtonElement | null>(null);
  const adminOperationToolTriggerRef = useRef<HTMLButtonElement | null>(null);
  const paneGridRef = useRef<HTMLDivElement | null>(null);
  const minimizedPaneRestoreRefs = useRef(new Map<string, HTMLButtonElement>());
  const pendingPaneHeaderFocusIdRef = useRef<string | null>(null);
  const paneColumnAnchorStartsRef = useRef<PaneColumnAnchorMap>(new Map());
  const previousPaneGridColumnCountRef = useRef<number | null>(null);
  const handledBrowserHandoffEventIdsRef = useRef(new Set<string>());
  const loadRoomRuntimeRef = useRef<(
    roomId: string,
    onPanesLoaded?: () => void,
    options?: { loadMetadata?: boolean }
  ) => Promise<void>>(async () => undefined);
  const refreshHiddenRoomRuntimeRef = useRef<(roomId: string) => Promise<void>>(async () => undefined);
  const loadRoomPanesRef = useRef<(roomId: string) => Promise<void>>(async () => undefined);
  const loadRoomTurnsRef = useRef<(roomId: string) => Promise<void>>(async () => undefined);
  const loadRoomSwarmRef = useRef<(roomId: string) => Promise<void>>(async () => undefined);
  const loadRoomEventsRef = useRef<(roomId: string) => Promise<void>>(async () => undefined);
  const requestRoomRefreshRef = useRef<(
    roomId: string,
    category: RoomRefreshCategory,
    reason: string
  ) => Promise<void>>(async () => undefined);

  selectedRoomIdRef.current = selectedRoomId;
  selectedPaneIdRef.current = selectedPaneId;
  panesRef.current = panes;
  turnsRef.current = turns;
  roomEventsRef.current = roomEvents;
  swarmStateRef.current = swarmState;
  roomRuntimesRef.current = roomRuntimes;
  roomPaneLoadStatesRef.current = roomPaneLoadStates;
  displayedRoomIdRef.current = displayedRoomId;
  preparingRoomIdRef.current = preparingRoomId;
  requestRoomCatalogRefreshRef.current = () =>
    roomCatalogRefreshQueueRef.current.request("rooms", async () => {
      const roomCatalog = await loadBoundedRoomCatalog();
      if (!appMountedRef.current) return;
      const nextRooms = sortRoomsByOrder(roomCatalog);
      setRooms((current) => reuseVersionedItems(current, nextRooms, (room) => room.updatedAt));
      const missingRoomId = selectedRoomIdRef.current;
      if (!missingRoomId || nextRooms.some((room) => room.id === missingRoomId)) return;

      const nextRoom = nextRooms[0] ?? null;
      activateRoom(nextRoom?.id ?? null);
      removeRoomRuntime(missingRoomId);
      if (nextRoom) {
        await loadRoomRuntimeRef.current(nextRoom.id);
        if (!appMountedRef.current) return;
        setError(`Room ${missingRoomId} no longer exists; switched to ${nextRoom.name}.`);
        return;
      }
      setError(`Room ${missingRoomId} no longer exists.`);
    });

  useSpaceClipboardCapture(Boolean(auth?.isAuthenticated));

  useEffect(() => {
    appMountedRef.current = true;
    return () => {
      appMountedRef.current = false;
      if (roomPresentationFailureTimeoutRef.current !== null) {
        window.clearTimeout(roomPresentationFailureTimeoutRef.current);
        roomPresentationFailureTimeoutRef.current = null;
      }
    };
  }, []);

  function closeAdminCodexTool() {
    setAdminCodexTool(null);
    window.requestAnimationFrame(() => adminCodexToolTriggerRef.current?.focus());
  }

  function closeAdminOperationTool() {
    setAdminOperationTool(null);
    window.requestAnimationFrame(() => adminOperationToolTriggerRef.current?.focus());
  }

  function closeUserManagement() {
    setIsUserManagementOpen(false);
    window.requestAnimationFrame(() => userManagementTriggerRef.current?.focus());
  }

  useLayoutEffect(() => {
    const paneId = pendingPaneHeaderFocusIdRef.current;
    const pane = panes.find((candidate) => candidate.id === paneId);
    if (!paneId || !pane || pane.isMinimized) return;
    const paneElement = Array.from(document.querySelectorAll<HTMLElement>("[data-space-pane-id]")).find(
      (element) => element.dataset.spacePaneId === paneId
    );
    if (!paneElement || paneElement.getAttribute("aria-hidden") === "true") return;
    const paneHeader = paneElement.querySelector<HTMLElement>("header");
    if (!paneHeader) return;
    paneHeader.focus();
    if (document.activeElement === paneHeader) pendingPaneHeaderFocusIdRef.current = null;
  }, [panes]);

  useEffect(() => {
    const syncViewFromLocation = () => {
      const nextView = readAppView();
      if (nextView === "help" || nextView === "benchmark") setIsVibeMusicOpen(false);
      setAppView(nextView);
    };
    window.addEventListener("popstate", syncViewFromLocation);
    return () => window.removeEventListener("popstate", syncViewFromLocation);
  }, []);

  useEffect(() => {
    document.title = appView === "help" ? "Space Help" : appView === "benchmark" ? "Space Benchmark" : "Space";
  }, [appView]);

  useEffect(() => {
    let dismissTimer: number | null = null;
    const handleClipboardNotice = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: unknown }>).detail;
      if (typeof detail?.message !== "string" || !detail.message.trim()) return;
      setClipboardNotice(detail.message);
      if (dismissTimer !== null) window.clearTimeout(dismissTimer);
      dismissTimer = window.setTimeout(() => setClipboardNotice(null), 5_000);
    };
    window.addEventListener(SPACE_CLIPBOARD_NOTICE_EVENT, handleClipboardNotice);
    return () => {
      if (dismissTimer !== null) window.clearTimeout(dismissTimer);
      window.removeEventListener(SPACE_CLIPBOARD_NOTICE_EVENT, handleClipboardNotice);
    };
  }, []);

  function roomRuntimeSnapshotsEqual(left: RoomRuntimeSnapshot | undefined, right: RoomRuntimeSnapshot): boolean {
    if (!left) return false;
    return left.roomId === right.roomId &&
      left.panes === right.panes &&
      left.turns === right.turns &&
      left.events === right.events &&
      left.swarm === right.swarm &&
      left.selectedPaneId === right.selectedPaneId &&
      left.bootstrappedPaneIds === right.bootstrappedPaneIds &&
      left.prefillReadyPaneIds === right.prefillReadyPaneIds &&
      left.lastAccessedAt === right.lastAccessedAt;
  }

  function replaceRoomRuntime(snapshot: RoomRuntimeSnapshot) {
    if (roomRuntimeSnapshotsEqual(roomRuntimesRef.current[snapshot.roomId], snapshot)) return;
    const next = { ...roomRuntimesRef.current, [snapshot.roomId]: snapshot };
    roomRuntimesRef.current = next;
    setRoomRuntimes((current) => {
      if (roomRuntimeSnapshotsEqual(current[snapshot.roomId], snapshot)) return current;
      return { ...current, [snapshot.roomId]: snapshot };
    });
  }

  function setRoomPaneLoadState(roomId: string, state: RoomPaneLoadState | null) {
    const current = roomPaneLoadStatesRef.current;
    if (state === null) {
      if (!current[roomId]) return;
      const next = { ...current };
      delete next[roomId];
      roomPaneLoadStatesRef.current = next;
      setRoomPaneLoadStates(next);
      return;
    }
    if (current[roomId] === state) return;
    const next = { ...current, [roomId]: state };
    roomPaneLoadStatesRef.current = next;
    setRoomPaneLoadStates(next);
  }

  function removeRoomRuntime(roomId: string) {
    roomRuntimeLastPolledAtRef.current.delete(roomId);
    warmRoomIdsRef.current = warmRoomIdsRef.current.filter((candidate) => candidate !== roomId);
    roomRevealReadyPaneIdsRef.current.delete(roomId);
    const barrierWaiters = roomTerminalBarrierWaitersRef.current.get(roomId);
    roomTerminalBarrierWaitersRef.current.delete(roomId);
    for (const resolve of barrierWaiters ?? []) resolve();
    const prefillBarrierWaiters = roomTerminalPrefillBarrierWaitersRef.current.get(roomId);
    roomTerminalPrefillBarrierWaitersRef.current.delete(roomId);
    for (const resolve of prefillBarrierWaiters ?? []) resolve();
    if (scheduledRoomRevealRef.current?.roomId === roomId) {
      scheduledRoomRevealRef.current = null;
    }
    roomPaneRequestSequenceRef.current.set(roomId, (roomPaneRequestSequenceRef.current.get(roomId) ?? 0) + 1);
    roomTurnsRequestSequenceRef.current.set(roomId, (roomTurnsRequestSequenceRef.current.get(roomId) ?? 0) + 1);
    roomSwarmRequestSequenceRef.current.set(roomId, (roomSwarmRequestSequenceRef.current.get(roomId) ?? 0) + 1);
    roomEventsRequestSequenceRef.current.set(roomId, (roomEventsRequestSequenceRef.current.get(roomId) ?? 0) + 1);
    roomPaneLoadPromisesRef.current.delete(roomId);
    roomTurnsLoadPromisesRef.current.delete(roomId);
    roomSwarmLoadPromisesRef.current.delete(roomId);
    roomEventsLoadPromisesRef.current.delete(roomId);
    setRoomPaneLoadState(roomId, null);
    if (!roomRuntimesRef.current[roomId]) return;
    const next = { ...roomRuntimesRef.current };
    delete next[roomId];
    roomRuntimesRef.current = next;
    setRoomRuntimes((current) => {
      if (!current[roomId]) return current;
      const retained = { ...current };
      delete retained[roomId];
      return retained;
    });
  }

  function snapshotActiveRoom(roomId: string, lastAccessedAt?: number): RoomRuntimeSnapshot {
    const existing = roomRuntimesRef.current[roomId];
    return {
      roomId,
      panes: panesRef.current,
      turns: turnsRef.current,
      events: roomEventsRef.current,
      swarm: swarmStateRef.current,
      selectedPaneId: selectedPaneIdRef.current,
      bootstrappedPaneIds: existing?.bootstrappedPaneIds ?? [],
      prefillReadyPaneIds: existing?.prefillReadyPaneIds ?? [],
      lastAccessedAt: lastAccessedAt ?? existing?.lastAccessedAt ?? Date.now()
    };
  }

  function applyRoomRuntime(snapshot: RoomRuntimeSnapshot) {
    panesRef.current = snapshot.panes;
    turnsRef.current = snapshot.turns;
    roomEventsRef.current = snapshot.events;
    swarmStateRef.current = snapshot.swarm;
    selectedPaneIdRef.current = snapshot.selectedPaneId;
    setPanes(snapshot.panes);
    setTurns(snapshot.turns);
    setRoomEvents(snapshot.events);
    setSwarmState(snapshot.swarm);
    setSelectedPaneId(snapshot.selectedPaneId);
  }

  function clearActiveRoomRuntime() {
    panesRef.current = [];
    turnsRef.current = [];
    roomEventsRef.current = [];
    swarmStateRef.current = null;
    selectedPaneIdRef.current = null;
    setPanes([]);
    setTurns([]);
    setRoomEvents([]);
    setSwarmState(null);
    setSelectedPaneId(null);
  }

  function visibleTerminalPaneIds(snapshot: RoomRuntimeSnapshot): string[] {
    const fullscreenLayout = rooms.find((room) => room.id === snapshot.roomId)?.paneLayoutColumns === 0;
    const shellVisibleIds = new Set(
      shellVisiblePaneIds(snapshot.panes, snapshot.selectedPaneId, shellMode, fullscreenLayout)
    );
    return snapshot.panes
      .filter((pane) => pane.mode === "TERMINAL" && shellVisibleIds.has(pane.id))
      .map((pane) => pane.id);
  }

  function roomTerminalBarrierReady(roomId: string): boolean {
    const snapshot = roomRuntimesRef.current[roomId];
    if (!snapshot) return false;
    const bootstrapped = new Set(snapshot.bootstrappedPaneIds);
    return visibleTerminalPaneIds(snapshot).every((paneId) => bootstrapped.has(paneId));
  }

  function notifyRoomTerminalBarrier(roomId: string) {
    if (!roomTerminalBarrierReady(roomId)) return;
    const waiters = roomTerminalBarrierWaitersRef.current.get(roomId);
    roomTerminalBarrierWaitersRef.current.delete(roomId);
    for (const resolve of waiters ?? []) resolve();
  }

  async function waitForRoomTerminalBarrier(roomId: string, timeoutMs = 5_000): Promise<void> {
    if (getSpaceRuntimeKind() === "demo" || roomTerminalBarrierReady(roomId)) return;
    await new Promise<void>((resolve) => {
      let timer = 0;
      const finish = () => {
        window.clearTimeout(timer);
        roomTerminalBarrierWaitersRef.current.get(roomId)?.delete(finish);
        resolve();
      };
      const waiters = roomTerminalBarrierWaitersRef.current.get(roomId) ?? new Set<() => void>();
      waiters.add(finish);
      roomTerminalBarrierWaitersRef.current.set(roomId, waiters);
      timer = window.setTimeout(finish, timeoutMs);
    });
  }

  function roomTerminalPrefillBarrierReady(roomId: string): boolean {
    const snapshot = roomRuntimesRef.current[roomId];
    if (!snapshot) return false;
    const readyPaneIds = new Set(snapshot.prefillReadyPaneIds);
    return snapshot.panes
      .filter((pane) => pane.mode === "TERMINAL" && !pane.isMinimized)
      .every((pane) => readyPaneIds.has(pane.id));
  }

  function notifyRoomTerminalPrefillBarrier(roomId: string) {
    if (!roomTerminalPrefillBarrierReady(roomId)) return;
    const waiters = roomTerminalPrefillBarrierWaitersRef.current.get(roomId);
    roomTerminalPrefillBarrierWaitersRef.current.delete(roomId);
    for (const resolve of waiters ?? []) resolve();
  }

  async function waitForRoomTerminalPrefillBarrier(roomId: string, timeoutMs = 2_000): Promise<boolean> {
    if (getSpaceRuntimeKind() === "demo" || roomTerminalPrefillBarrierReady(roomId)) return true;
    return new Promise<boolean>((resolve) => {
      let timer = 0;
      const finish = () => {
        window.clearTimeout(timer);
        roomTerminalPrefillBarrierWaitersRef.current.get(roomId)?.delete(finishReady);
        resolve(roomTerminalPrefillBarrierReady(roomId));
      };
      const finishReady = () => {
        window.clearTimeout(timer);
        roomTerminalPrefillBarrierWaitersRef.current.get(roomId)?.delete(finishReady);
        resolve(true);
      };
      const waiters = roomTerminalPrefillBarrierWaitersRef.current.get(roomId) ?? new Set<() => void>();
      waiters.add(finishReady);
      roomTerminalPrefillBarrierWaitersRef.current.set(roomId, waiters);
      timer = window.setTimeout(finish, timeoutMs);
    });
  }

  function clearRoomPresentationFailureTimeout() {
    if (roomPresentationFailureTimeoutRef.current === null) return;
    window.clearTimeout(roomPresentationFailureTimeoutRef.current);
    roomPresentationFailureTimeoutRef.current = null;
  }

  function recordRoomPresentationMetric(
    roomId: string,
    generation: number,
    phase: "START" | "READY" | "COMPLETE" | "ERROR"
  ) {
    const metric = roomPresentationMetricRef.current;
    if (!metric || metric.roomId !== roomId || metric.generation !== generation) return;
    if (phase === "READY") {
      if (metric.readyReported) return;
      metric.readyReported = true;
    }
    emitAppDiagnosticsPerformance({
      category: "PERFORMANCE",
      metric: "ROOM_PRESENTATION",
      roomId,
      phase,
      durationMs: Math.max(0, Date.now() - metric.startedAt),
      value: generation
    });
    if (phase === "COMPLETE" || phase === "ERROR") {
      roomPresentationMetricRef.current = null;
    }
  }

  function schedulePreparedRoomReveal(roomId: string, generation: number) {
    if (
      scheduledRoomRevealRef.current?.roomId === roomId &&
      scheduledRoomRevealRef.current.generation === generation
    ) return;
    scheduledRoomRevealRef.current = { roomId, generation };
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (
          roomPresentationGenerationRef.current !== generation ||
          preparingRoomIdRef.current !== roomId ||
          selectedRoomIdRef.current !== roomId
        ) return;
        scheduledRoomRevealRef.current = null;
        clearRoomPresentationFailureTimeout();
        recordRoomPresentationMetric(roomId, generation, "COMPLETE");
        displayedRoomIdRef.current = roomId;
        preparingRoomIdRef.current = null;
        setDisplayedRoomId(roomId);
        setPreparingRoomId(null);
      });
    });
  }

  function finishPreparingRoomWhenReady(roomId: string) {
    if (preparingRoomIdRef.current !== roomId || selectedRoomIdRef.current !== roomId) return;
    const snapshot = roomRuntimesRef.current[roomId];
    if (!snapshot || roomPaneLoadStatesRef.current[roomId] !== "loaded") return;
    // User-approved 2026-08-14: reveal as soon as pane data is loaded — panes
    // fill in afterwards. The old per-pane reveal barrier deadlocked when
    // session-less orphan panes existed (Room 6: 12/16 ready, the 4 orphans
    // never reported, 8s timeout on every open).
    recordRoomPresentationMetric(roomId, roomPresentationGenerationRef.current, "READY");
    schedulePreparedRoomReveal(roomId, roomPresentationGenerationRef.current);
  }

  function recordTerminalRevealReady(roomId: string, paneId: string, generation: number) {
    if (
      generation !== roomPresentationGenerationRef.current ||
      preparingRoomIdRef.current !== roomId ||
      selectedRoomIdRef.current !== roomId
    ) return;
    const readyPaneIds = roomRevealReadyPaneIdsRef.current.get(roomId) ?? new Set<string>();
    if (readyPaneIds.has(paneId)) return;
    readyPaneIds.add(paneId);
    roomRevealReadyPaneIdsRef.current.set(roomId, readyPaneIds);
    // DEBUG (user-requested 2026-08-14): which panes report ready.
    emitAppDiagnosticsPerformance({
      category: "PERFORMANCE",
      metric: "ROOM_REVEAL_PROGRESS",
      roomId,
      paneId,
      phase: "PANE_READY",
      durationMs: 0
    });
    finishPreparingRoomWhenReady(roomId);
  }

  function activateRoom(
    roomId: string | null,
    options: { preserveOutgoing?: boolean } = {}
  ) {
    const preserveOutgoing = options.preserveOutgoing ?? true;
    const currentRoomId = selectedRoomIdRef.current;
    const outgoingDisplayedRoomId = preserveOutgoing ? displayedRoomIdRef.current : null;
    if (preserveOutgoing && currentRoomId && activeRuntimeRoomIdRef.current === currentRoomId) {
      replaceRoomRuntime(snapshotActiveRoom(currentRoomId));
    }
    if (currentRoomId !== roomId) previousWarmRoomIdRef.current = currentRoomId;
    const supersededMetric = roomPresentationMetricRef.current;
    if (supersededMetric && supersededMetric.roomId !== roomId) {
      recordRoomPresentationMetric(
        supersededMetric.roomId,
        supersededMetric.generation,
        "ERROR"
      );
    }
    roomPresentationGenerationRef.current += 1;
    scheduledRoomRevealRef.current = null;
    clearRoomPresentationFailureTimeout();
    selectedRoomIdRef.current = roomId;
    activeRuntimeRoomIdRef.current = roomId;
    setSelectedRoomId(roomId);
    if (!roomId) {
      displayedRoomIdRef.current = null;
      preparingRoomIdRef.current = null;
      setDisplayedRoomId(null);
      setPreparingRoomId(null);
      clearActiveRoomRuntime();
      return;
    }
    recordRoomMru(runtime.platform.sessionStorage, roomId);
    const generation = roomPresentationGenerationRef.current;
    roomPresentationMetricRef.current = {
      roomId,
      generation,
      startedAt: Date.now(),
      readyReported: false
    };
    recordRoomPresentationMetric(roomId, generation, "START");
    const cached = roomRuntimesRef.current[roomId];
    const shouldHoldOutgoingRoom = Boolean(
      outgoingDisplayedRoomId &&
      outgoingDisplayedRoomId !== roomId &&
      roomRuntimesRef.current[outgoingDisplayedRoomId]
    );
    roomRevealReadyPaneIdsRef.current.set(roomId, new Set());
    if (shouldHoldOutgoingRoom) {
      preparingRoomIdRef.current = roomId;
      setPreparingRoomId(roomId);
      roomPresentationFailureTimeoutRef.current = window.setTimeout(() => {
        if (
          roomPresentationGenerationRef.current !== generation ||
          preparingRoomIdRef.current !== roomId ||
          selectedRoomIdRef.current !== roomId
        ) return;
        roomPresentationFailureTimeoutRef.current = null;
        // DEBUG (user-requested 2026-08-14): which panes blocked the reveal.
        {
          const snapshot = roomRuntimesRef.current[roomId];
          const readyPaneIds = roomRevealReadyPaneIdsRef.current.get(roomId) ?? new Set<string>();
          const visibleIds = snapshot ? visibleTerminalPaneIds(snapshot) : [];
          const missing = visibleIds.filter((paneId) => !readyPaneIds.has(paneId));
          emitAppDiagnosticsPerformance({
            category: "PERFORMANCE",
            metric: "ROOM_REVEAL_PROGRESS",
            roomId,
            phase: "TIMEOUT",
            readyCount: visibleIds.length - missing.length,
            totalCount: visibleIds.length,
            missingPaneIds: missing.join(","),
            durationMs: ROOM_PRESENTATION_FAILURE_TIMEOUT_MS
          });
        }
        // User-approved 2026-08-14: reveal the target room once the grace
        // window elapses instead of bouncing back to the previous room —
        // slow panes keep filling in after the reveal.
        recordRoomPresentationMetric(roomId, generation, "ERROR");
        displayedRoomIdRef.current = roomId;
        preparingRoomIdRef.current = null;
        setDisplayedRoomId(roomId);
        setPreparingRoomId(null);
      }, ROOM_PRESENTATION_FAILURE_TIMEOUT_MS);
    } else {
      displayedRoomIdRef.current = roomId;
      preparingRoomIdRef.current = null;
      setDisplayedRoomId(roomId);
      setPreparingRoomId(null);
      recordRoomPresentationMetric(roomId, generation, "COMPLETE");
    }
    if (cached) {
      const accessed = { ...cached, lastAccessedAt: Date.now() };
      replaceRoomRuntime(accessed);
      applyRoomRuntime(accessed);
      finishPreparingRoomWhenReady(roomId);
    } else {
      clearActiveRoomRuntime();
    }
  }

  async function loadRoomPanes(roomId: string) {
    const activeRequest = roomPaneLoadPromisesRef.current.get(roomId);
    if (activeRequest) return activeRequest;

    const request = (async () => {
      const isFirstPaneLoad = roomPaneLoadStatesRef.current[roomId] !== "loaded";
      if (isFirstPaneLoad) {
        setRoomPaneLoadState(roomId, "loading");
      }
      const sequence = (roomPaneRequestSequenceRef.current.get(roomId) ?? 0) + 1;
      roomPaneRequestSequenceRef.current.set(roomId, sequence);
      let panePayload: Awaited<ReturnType<typeof api.panes>>;
      try {
        panePayload = await api.panes(roomId);
      } catch (error) {
        if (!appMountedRef.current) return;
        if (roomPaneRequestSequenceRef.current.get(roomId) !== sequence) return;
        if (isFirstPaneLoad) {
          setRoomPaneLoadState(roomId, "error");
          if (preparingRoomIdRef.current === roomId && selectedRoomIdRef.current === roomId) {
            schedulePreparedRoomReveal(roomId, roomPresentationGenerationRef.current);
          }
        }
        throw error;
      }
      if (!appMountedRef.current) return;
      if (roomPaneRequestSequenceRef.current.get(roomId) !== sequence) return;
      const existing = roomRuntimesRef.current[roomId];
      const nextPanes = reuseVersionedItems(existing?.panes, panePayload.data, (pane) => pane.updatedAt);
      const visiblePanes = nextPanes.filter((pane) => !pane.isMinimized);
      const currentSelectedPaneId = selectedRoomIdRef.current === roomId
        ? selectedPaneIdRef.current
        : existing?.selectedPaneId ?? null;
      const nextSelectedPaneId = visiblePanes.some((pane) => pane.id === currentSelectedPaneId)
        ? currentSelectedPaneId
        : visiblePanes[0]?.id ?? null;
      const paneIds = new Set(nextPanes.map((pane) => pane.id));
      const nextBootstrappedPaneIds = (existing?.bootstrappedPaneIds ?? []).filter((paneId) => paneIds.has(paneId));
      const stableBootstrappedPaneIds = existing?.bootstrappedPaneIds &&
        nextBootstrappedPaneIds.length === existing.bootstrappedPaneIds.length
          ? existing.bootstrappedPaneIds
          : nextBootstrappedPaneIds;
      const nextPrefillReadyPaneIds = (existing?.prefillReadyPaneIds ?? []).filter((paneId) => paneIds.has(paneId));
      const stablePrefillReadyPaneIds = existing?.prefillReadyPaneIds &&
        nextPrefillReadyPaneIds.length === existing.prefillReadyPaneIds.length
          ? existing.prefillReadyPaneIds
          : nextPrefillReadyPaneIds;
      const snapshot: RoomRuntimeSnapshot = {
        roomId,
        panes: nextPanes,
        turns: existing?.turns ?? [],
        events: existing?.events ?? [],
        swarm: existing?.swarm ?? null,
        selectedPaneId: nextSelectedPaneId,
        bootstrappedPaneIds: stableBootstrappedPaneIds,
        prefillReadyPaneIds: stablePrefillReadyPaneIds,
        lastAccessedAt: selectedRoomIdRef.current === roomId ? Date.now() : existing?.lastAccessedAt ?? Date.now()
      };
      replaceRoomRuntime(snapshot);
      setRoomPaneLoadState(roomId, "loaded");
      if (selectedRoomIdRef.current !== roomId) return;
      activeRuntimeRoomIdRef.current = roomId;
      applyRoomRuntime(snapshot);
      finishPreparingRoomWhenReady(roomId);
      setError((current) => (isTransientUpstreamErrorMessage(current) ? null : current));
    })();

    roomPaneLoadPromisesRef.current.set(roomId, request);
    try {
      await request;
    } finally {
      if (roomPaneLoadPromisesRef.current.get(roomId) === request) {
        roomPaneLoadPromisesRef.current.delete(roomId);
      }
    }
  }

  async function loadRoomTurns(roomId: string) {
    const activeRequest = roomTurnsLoadPromisesRef.current.get(roomId);
    if (activeRequest) return activeRequest;

    const request = (async () => {
      const sequence = (roomTurnsRequestSequenceRef.current.get(roomId) ?? 0) + 1;
      roomTurnsRequestSequenceRef.current.set(roomId, sequence);
      const turnPayload = await api.turns({ roomId });
      if (!appMountedRef.current || roomTurnsRequestSequenceRef.current.get(roomId) !== sequence) return;
      const existing = roomRuntimesRef.current[roomId];
      if (!existing) return;
      const nextTurns = reuseVersionedItems(existing.turns, turnPayload.data, (turn) => turn.updatedAt);
      replaceRoomRuntime({
        ...existing,
        panes: selectedRoomIdRef.current === roomId ? panesRef.current : existing.panes,
        turns: nextTurns,
        selectedPaneId: selectedRoomIdRef.current === roomId ? selectedPaneIdRef.current : existing.selectedPaneId,
        lastAccessedAt: selectedRoomIdRef.current === roomId ? Date.now() : existing.lastAccessedAt
      });
      if (selectedRoomIdRef.current !== roomId) return;
      activeRuntimeRoomIdRef.current = roomId;
      turnsRef.current = nextTurns;
      setTurns(nextTurns);
      setError((current) => (isTransientUpstreamErrorMessage(current) ? null : current));
    })();

    roomTurnsLoadPromisesRef.current.set(roomId, request);
    try {
      await request;
    } finally {
      if (roomTurnsLoadPromisesRef.current.get(roomId) === request) roomTurnsLoadPromisesRef.current.delete(roomId);
    }
  }

  async function loadRoomSwarm(roomId: string) {
    const activeRequest = roomSwarmLoadPromisesRef.current.get(roomId);
    if (activeRequest) return activeRequest;

    const request = (async () => {
      const sequence = (roomSwarmRequestSequenceRef.current.get(roomId) ?? 0) + 1;
      roomSwarmRequestSequenceRef.current.set(roomId, sequence);
      const swarmPayload = await api.swarm(roomId);
      if (!appMountedRef.current || roomSwarmRequestSequenceRef.current.get(roomId) !== sequence) return;
      const existing = roomRuntimesRef.current[roomId];
      if (!existing) return;
      replaceRoomRuntime({
        ...existing,
        panes: selectedRoomIdRef.current === roomId ? panesRef.current : existing.panes,
        swarm: swarmPayload,
        selectedPaneId: selectedRoomIdRef.current === roomId ? selectedPaneIdRef.current : existing.selectedPaneId,
        lastAccessedAt: selectedRoomIdRef.current === roomId ? Date.now() : existing.lastAccessedAt
      });
      if (selectedRoomIdRef.current !== roomId) return;
      activeRuntimeRoomIdRef.current = roomId;
      swarmStateRef.current = swarmPayload;
      setSwarmState(swarmPayload);
      setError((current) => (isTransientUpstreamErrorMessage(current) ? null : current));
    })();

    roomSwarmLoadPromisesRef.current.set(roomId, request);
    try {
      await request;
    } finally {
      if (roomSwarmLoadPromisesRef.current.get(roomId) === request) roomSwarmLoadPromisesRef.current.delete(roomId);
    }
  }

  function commitPaneCompletionLifecycle(next: PaneCompletionLifecycleState) {
    if (next === paneCompletionLifecycleRef.current) return;
    paneCompletionLifecycleRef.current = next;
    setPaneCompletionLifecycle(next);
  }

  function hydratePaneCompletionEvents(roomId: string, events: readonly SpaceEvent[]) {
    commitPaneCompletionLifecycle(
      hydratePaneCompletionRoom(paneCompletionLifecycleRef.current, roomId, events)
    );
  }

  async function loadRoomEvents(roomId: string) {
    const activeRequest = roomEventsLoadPromisesRef.current.get(roomId);
    if (activeRequest) return activeRequest;

    const request = (async () => {
      const sequence = (roomEventsRequestSequenceRef.current.get(roomId) ?? 0) + 1;
      roomEventsRequestSequenceRef.current.set(roomId, sequence);
      const eventPayload = await api.events({ roomId, pageSize: 50, sortOrder: "desc" });
      if (!appMountedRef.current || roomEventsRequestSequenceRef.current.get(roomId) !== sequence) return;
      const existing = roomRuntimesRef.current[roomId];
      if (!existing) return;
      const nextEvents = reuseVersionedItems(existing.events, eventPayload.data, (event) => event.createdAt);
      hydratePaneCompletionEvents(roomId, nextEvents);
      replaceRoomRuntime({
        ...existing,
        panes: selectedRoomIdRef.current === roomId ? panesRef.current : existing.panes,
        events: nextEvents,
        selectedPaneId: selectedRoomIdRef.current === roomId ? selectedPaneIdRef.current : existing.selectedPaneId,
        lastAccessedAt: selectedRoomIdRef.current === roomId ? Date.now() : existing.lastAccessedAt
      });
      if (selectedRoomIdRef.current !== roomId) return;
      activeRuntimeRoomIdRef.current = roomId;
      roomEventsRef.current = nextEvents;
      setRoomEvents(nextEvents);
      setError((current) => (isTransientUpstreamErrorMessage(current) ? null : current));
    })();

    roomEventsLoadPromisesRef.current.set(roomId, request);
    try {
      await request;
    } finally {
      if (roomEventsLoadPromisesRef.current.get(roomId) === request) roomEventsLoadPromisesRef.current.delete(roomId);
    }
  }

  async function loadRoomMetadata(roomId: string) {
    await Promise.all([loadRoomSwarm(roomId), loadRoomTurns(roomId), loadRoomEvents(roomId)]);
  }

  async function loadRoomRuntime(
    roomId: string,
    onPanesLoaded?: () => void,
    options: { loadMetadata?: boolean } = {}
  ) {
    const startedAt = performance.now();
    const durationMs = () => Math.min(120_000, Math.max(0, performance.now() - startedAt));
    emitAppDiagnosticsPerformance({
      category: "PERFORMANCE",
      metric: "ROOM_HYDRATION",
      roomId,
      phase: "START",
      durationMs: 0
    });
    roomRuntimeHydrationIdsRef.current.add(roomId);
    try {
      roomRuntimeLastPolledAtRef.current.set(roomId, Date.now());
      await loadRoomPanes(roomId);
      emitAppDiagnosticsPerformance({
        category: "PERFORMANCE",
        metric: "ROOM_HYDRATION",
        roomId,
        phase: "PANES_READY",
        durationMs: durationMs()
      });
      if (!appMountedRef.current) return;
      onPanesLoaded?.();
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      if (!appMountedRef.current) return;
      const hiddenHydration =
        roomId !== selectedRoomIdRef.current &&
        roomId !== displayedRoomIdRef.current &&
        roomId !== preparingRoomIdRef.current;
      if (hiddenHydration) {
        const runtimeSnapshot = roomRuntimesRef.current[roomId];
        if (!runtimeSnapshot || runtimeSnapshot.panes.length === 0) {
          // Empty rooms need no prefill or metadata; finish immediately so the
          // warm pass cannot stall on them (user-reported stall, 2026-08-14).
          emitAppDiagnosticsPerformance({
            category: "PERFORMANCE",
            metric: "ROOM_HYDRATION",
            roomId,
            phase: "COMPLETE",
            durationMs: durationMs()
          });
          return;
        }
        const terminalPrefillReady = await waitForRoomTerminalPrefillBarrier(roomId, 2_000);
        if (!appMountedRef.current) return;
        emitAppDiagnosticsPerformance({
          category: "PERFORMANCE",
          metric: "ROOM_HYDRATION",
          roomId,
          phase: terminalPrefillReady ? "READY" : "ERROR",
          durationMs: durationMs()
        });
      }
      // Active/presented rooms become interactive as soon as panes (and cold terminals) are ready.
      // Metadata (swarm/turns/events) continues in the background so cold switches stay snappy.
      if (options.loadMetadata !== false) {
        if (hiddenHydration) {
          await loadRoomMetadata(roomId);
        } else {
          void loadRoomMetadata(roomId).catch(() => {
            // Metadata is best-effort after interactive readiness.
          });
        }
      }
      emitAppDiagnosticsPerformance({
        category: "PERFORMANCE",
        metric: "ROOM_HYDRATION",
        roomId,
        phase: "COMPLETE",
        durationMs: durationMs()
      });
    } catch (error) {
      emitAppDiagnosticsPerformance({
        category: "PERFORMANCE",
        metric: "ROOM_HYDRATION",
        roomId,
        phase: "ERROR",
        durationMs: durationMs()
      });
      throw error;
    } finally {
      roomRuntimeHydrationIdsRef.current.delete(roomId);
    }
  }

  async function refreshHiddenRoomRuntime(roomId: string) {
    roomRuntimeLastPolledAtRef.current.set(roomId, Date.now());
    await loadRoomPanes(roomId);
  }
  loadRoomPanesRef.current = loadRoomPanes;
  loadRoomTurnsRef.current = loadRoomTurns;
  loadRoomSwarmRef.current = loadRoomSwarm;
  loadRoomEventsRef.current = loadRoomEvents;
  loadRoomRuntimeRef.current = loadRoomRuntime;
  refreshHiddenRoomRuntimeRef.current = refreshHiddenRoomRuntime;

  requestRoomRefreshRef.current = (roomId, category, reason) => {
    const key = `${roomId}:${category}`;
    return roomRefreshQueueRef.current.request(key, async () => {
      recordLifecycleDebugEvent({
        type: "room_refresh_started",
        scope: "App",
        detail: `room=${roomId} category=${category} reason=${reason}`,
        notify: false
      });
      try {
        if (category === "panes") await loadRoomPanesRef.current(roomId);
        else if (category === "turns") await loadRoomTurnsRef.current(roomId);
        else if (category === "swarm") await loadRoomSwarmRef.current(roomId);
        else await loadRoomEventsRef.current(roomId);
        recordLifecycleDebugEvent({
          type: "room_refresh_completed",
          scope: "App",
          detail: `room=${roomId} category=${category} reason=${reason}`,
          notify: false
        });
      } catch (refreshError) {
        recordLifecycleDebugEvent({
          type: "room_refresh_failed",
          scope: "App",
          detail: `room=${roomId} category=${category} reason=${reason}`,
          notify: false
        });
        throw refreshError;
      }
    });
  };

  useEffect(() => {
    if (!selectedRoomId || activeRuntimeRoomIdRef.current !== selectedRoomId) return;
    replaceRoomRuntime(snapshotActiveRoom(selectedRoomId));
    // State synchronization intentionally follows the active facade only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panes, roomEvents, selectedPaneId, selectedRoomId, swarmState, turns]);

  const warmRoomIds = useMemo(() => {
    if (!selectedRoomId) return [];
    const candidates = rooms.flatMap((room) => {
      const cached = roomRuntimes[room.id];
      if (room.id !== selectedRoomId && !cached) return [];
      const runtimePanes = room.id === selectedRoomId ? panes : cached?.panes ?? [];
      const bootstrappedPaneIds = cached?.bootstrappedPaneIds ?? [];
      return [{
        roomId: room.id,
        attachedPaneCount: connectedPaneCount(runtimePanes, bootstrappedPaneIds),
        lastAccessedAt: cached?.lastAccessedAt ?? Date.now()
      }];
    });
    const preferredRoomIds = readRoomMru(
      runtime.platform.sessionStorage,
      new Set(rooms.map((room) => room.id))
    );
    return selectWarmRoomIds({
      enabled: warmRoomEnabled,
      roomIds: rooms.map((room) => room.id),
      activeRoomId: selectedRoomId,
      preferredRoomIds,
      previousRoomId: previousWarmRoomIdRef.current,
      maxAttachedPanes: warmConnectedPaneLimit,
      candidates
    });
  }, [panes, roomRuntimes, rooms, selectedRoomId, warmConnectedPaneLimit, warmRoomEnabled]);
  warmRoomIdsRef.current = warmRoomIds;

  const warmRoomLimitsForDevice = useMemo(() => warmRoomLimits(
    warmConnectedPaneLimit
  ), [warmConnectedPaneLimit]);

  const warmConnectedPaneTotal = useMemo(() => {
    let total = 0;
    for (const roomId of warmRoomIds) {
      const runtime = roomRuntimes[roomId];
      const runtimePanes = roomId === selectedRoomId ? panes : runtime?.panes ?? [];
      total += connectedPaneCount(runtimePanes, runtime?.bootstrappedPaneIds ?? []);
    }
    return total;
  }, [panes, roomRuntimes, selectedRoomId, warmRoomIds]);

  useEffect(() => {
    if (warmRoomEnabled) return;
    for (const roomId of Object.keys(roomRuntimesRef.current)) {
      if (roomId !== selectedRoomId && roomId !== displayedRoomId) removeRoomRuntime(roomId);
    }
    // removeRoomRuntime is intentionally kept outside the dependency list; the policy reacts only
    // to the browser-local cache setting and the requested/presented room identities.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayedRoomId, selectedRoomId, warmRoomEnabled]);

  useEffect(() => {
    const handlePaneRunLifecycle = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail = event.detail as Partial<PaneRunLifecycleDetail> | null;
      if (
        !detail ||
        typeof detail.roomId !== "string" ||
        typeof detail.paneId !== "string" ||
        typeof detail.runKey !== "string" ||
        typeof detail.occurredAt !== "string" ||
        (detail.status !== "STARTED" && detail.status !== "COMPLETED" && detail.status !== "FAILED")
      ) return;
      const lifecycleEvent: SpaceEvent = {
        id: `pane-run:${detail.paneId}:${detail.runKey}:${detail.status}`,
        roomId: detail.roomId,
        paneId: detail.paneId,
        turnId: null,
        workflowId: null,
        traceId: `pane-run:${detail.runKey}`,
        type: detail.status === "STARTED"
          ? "TURN_STARTED"
          : detail.status === "COMPLETED"
            ? "TURN_COMPLETED"
            : "TURN_FAILED",
        message: `Pane run ${detail.status.toLowerCase()}.`,
        payload: { clientTurnMarker: detail.runKey, sourceType: "PANE_RUNTIME" },
        createdAt: detail.occurredAt
      };
      commitPaneCompletionLifecycle(
        applyPaneCompletionEvents(paneCompletionLifecycleRef.current, [lifecycleEvent])
      );
    };
    window.addEventListener(PANE_RUN_LIFECYCLE_EVENT, handlePaneRunLifecycle);
    return () => window.removeEventListener(PANE_RUN_LIFECYCLE_EVENT, handlePaneRunLifecycle);
  }, []);

  function recordRoomPaneBootstrapped(roomId: string, paneId: string) {
    const runtime = roomRuntimesRef.current[roomId]
      ?? (selectedRoomIdRef.current === roomId ? snapshotActiveRoom(roomId) : null);
    if (!runtime || runtime.bootstrappedPaneIds.includes(paneId)) return;
    replaceRoomRuntime({
      ...runtime,
      bootstrappedPaneIds: [...runtime.bootstrappedPaneIds, paneId]
    });
    notifyRoomTerminalBarrier(roomId);
  }

  function recordRoomTerminalPrefillReady(roomId: string, paneId: string, ready: boolean) {
    const runtime = roomRuntimesRef.current[roomId]
      ?? (selectedRoomIdRef.current === roomId ? snapshotActiveRoom(roomId) : null);
    if (!runtime) return;
    const current = new Set(runtime.prefillReadyPaneIds);
    if (ready) current.add(paneId);
    else current.delete(paneId);
    if (current.size === runtime.prefillReadyPaneIds.length &&
      runtime.prefillReadyPaneIds.every((candidate) => current.has(candidate))) {
      if (ready) notifyRoomTerminalPrefillBarrier(roomId);
      return;
    }
    replaceRoomRuntime({
      ...runtime,
      prefillReadyPaneIds: [...current]
    });
    if (ready) notifyRoomTerminalPrefillBarrier(roomId);
  }

  async function recoverMissingRoom(missingRoomId: string) {
    const roomPayload = await api.rooms({ all: true });
    const nextRoomId = roomPayload.data[0]?.id ?? null;
    setRooms(sortRoomsByOrder(roomPayload.data));
    activateRoom(nextRoomId, { preserveOutgoing: false });
    if (nextRoomId) {
      await loadRoomRuntime(nextRoomId);
      setError(`Room ${missingRoomId} no longer exists; switched to ${roomPayload.data[0]?.name ?? "the next room"}.`);
      return;
    }
    setPanes([]);
    setSelectedPaneId(null);
    setTurns([]);
    setRoomEvents([]);
    setSwarmState(await api.swarm());
    setError(`Room ${missingRoomId} no longer exists.`);
  }

  async function refreshRoomEvents(roomId: string) {
    const eventPayload = await api.events({ roomId, pageSize: 50, sortOrder: "desc" });
    hydratePaneCompletionEvents(roomId, eventPayload.data);
    setRoomEvents([...eventPayload.data]);
  }

  const appendRoomEvent = useCallback((event: SpaceEvent, applyCompletion = true) => {
    if (applyCompletion) {
      commitPaneCompletionLifecycle(applyPaneCompletionEvents(paneCompletionLifecycleRef.current, [event]));
    }
    setRoomEvents((current) => mergeSpaceEvents(current, event));
  }, []);

  async function refresh() {
    try {
      const search = window.location.search;
      if (search) {
        const params = new URLSearchParams(search);
        if (
          params.has("login") ||
          params.has("logout") ||
          params.has("relogin") ||
          params.has("forceLogin") ||
          params.has("switch") ||
          params.has("new") ||
          params.get("prompt") === "login" ||
          params.get("action") === "logout"
        ) {
          await api.logout().catch(() => undefined);
          params.delete("login");
          params.delete("logout");
          params.delete("relogin");
          params.delete("forceLogin");
          params.delete("switch");
          params.delete("new");
          if (params.get("prompt") === "login") params.delete("prompt");
          if (params.get("action") === "logout") params.delete("action");
          const remaining = params.toString();
          const cleanUrl = window.location.pathname + (remaining ? `?${remaining}` : "");
          window.history.replaceState({}, document.title, cleanUrl);
        }
      }
    } catch {
      // Ignore
    }

    const me = await api.me();
    if (me.settings) {
      if (typeof me.settings.suppressNotifications === "boolean") {
        setSuppressNotifications(me.settings.suppressNotifications);
      }
      if (typeof me.settings.warmRoomEnabled === "boolean") {
        setWarmRoomEnabled(me.settings.warmRoomEnabled);
      }
      if (typeof me.settings.warmRoomConnectedPaneLimit === "number") {
        setWarmConnectedPaneLimit(me.settings.warmRoomConnectedPaneLimit);
      }
      if (typeof me.settings.cliImagePreviewLimit === "number") {
        setCliImagePreviewLimit(me.settings.cliImagePreviewLimit);
      }
      if (typeof me.settings.roomTheme === "string" && roomThemes.some((t) => t.id === me.settings?.roomTheme)) {
        setRoomTheme(me.settings.roomTheme as RoomTheme);
      }
      const { themeChanged } = applyServerUserSettings(
        runtime.platform.localStorage,
        me.settings,
        uiTheme,
        modernAppearance,
        modernIconPack,
        me.user?.id
      );
      if (themeChanged) {
        runtime.platform.reloadPage();
        return;
      }
    }
    const nextSetupStatus: SetupStatus =
      me.isAuthenticated && !me.isSetupRequired
        ? { setupRequired: false, expiresAt: null }
        : await api.setupStatus();
    setSetupStatus(nextSetupStatus);
    setAuth(me);
    setAuthBootstrapError(null);
    if (!me.isAuthenticated) return;
    // Prefetch only after authentication so the login surface never probes a
    // protected runtime endpoint. Multi-pane rooms still share one flight.
    api.warmCliRuntimes();
    if (me.user?.role === "ADMIN") api.warmCliRuntimeSettings();

    let roomPayload = await api.rooms({ all: true });
    const userStorageKey = me.user?.id ? `${SELECTED_ROOM_ID_STORAGE_KEY}.${me.user.id}` : SELECTED_ROOM_ID_STORAGE_KEY;
    const userSelectedRoomId = readStoredSessionString(userStorageKey) ?? (selectedRoomId && roomPayload.data.some((room) => room.id === selectedRoomId) ? selectedRoomId : null);
    if (
      userSelectedRoomId &&
      !roomPayload.data.some((room) => room.id === userSelectedRoomId) &&
      roomPayload.pagination.totalPages > 1
    ) {
      roomPayload = {
        ...roomPayload,
        data: await loadBoundedRoomCatalog()
      };
    }
    setRooms(sortRoomsByOrder(roomPayload.data));
    const myRooms = roomPayload.data.filter((room) => !room.ownerUserId || room.ownerUserId === me.user?.id);
    const selectedRoomIsMine = userSelectedRoomId ? myRooms.some((room) => room.id === userSelectedRoomId) : false;
    const selectedRoomStillExists = userSelectedRoomId ? roomPayload.data.some((room) => room.id === userSelectedRoomId) : false;
    const starterRoom = myRooms.find((room) => room.name.toLowerCase() === "getting started")
      ?? roomPayload.data.find((room) => room.name.toLowerCase() === "getting started");
    const defaultFirstRoom = starterRoom ?? myRooms[0] ?? roomPayload.data[0];
    const nextRoomId = (selectedRoomIsMine || adminModeRequested) && selectedRoomStillExists
      ? userSelectedRoomId
      : (defaultFirstRoom?.id ?? null);
    activateRoom(nextRoomId, { preserveOutgoing: selectedRoomStillExists });
    if (userSelectedRoomId && !selectedRoomStillExists && nextRoomId && roomPayload.data.length > 0) {
      setError(`Room ${userSelectedRoomId} no longer exists; switched to ${roomPayload.data[0]?.name ?? "the next room"}.`);
    }
    if (nextRoomId) {
      // User-approved 2026-08-14: background warm starts IMMEDIATELY (in
      // parallel with the active room load, after any service restart the
      // refresh is the trigger) and never blocks the bootstrap — the shell
      // becomes interactive without waiting for warm hydration.
      const startBackgroundWarm = () => {
        const validRoomIds = new Set(roomPayload.data.map((room) => room.id));
        const hydrationRoomIds = selectWarmHydrationRoomIds({
          roomIds: roomPayload.data.map((room) => room.id),
          activeRoomId: nextRoomId,
          mruRoomIds: readRoomMru(runtime.platform.sessionStorage, validRoomIds),
          maxWarmRooms: warmRoomLimits(warmConnectedPaneLimit).maxRooms
        });
        const hydrateRoomIfNotEmpty = async (roomId: string) => {
          try {
            if (
              roomPaneLoadStatesRef.current[roomId] === "loaded" ||
              roomRuntimeHydrationIdsRef.current.has(roomId)
            ) {
              return; // already warm or warming — never re-hydrate (log spam: 4-5x per room)
            }
            const panePayload = await api.panes(roomId);
            if (!appMountedRef.current) return;
            if (panePayload.data.length === 0) return;
            await loadRoomRuntime(roomId, undefined, { loadMetadata: false });
          } catch {
            // Best-effort background hydration.
          }
        };
        void hydrateWarmRoomsWithinWindow(
          hydrationRoomIds,
          hydrateRoomIfNotEmpty,
          undefined,
          WARM_ROOM_STARTUP_HYDRATION_CONCURRENCY
        ).catch(() => undefined).finally(() => {
          if (!appMountedRef.current) return;
          const otherRoomIds = roomPayload.data
            .map((room) => room.id)
            .filter((roomId) => roomId !== nextRoomId);
          void runWithConcurrency(
            otherRoomIds.map((roomId) => () => hydrateRoomIfNotEmpty(roomId)),
            4
          ).catch(() => undefined);
        });
      };
      startBackgroundWarm();
      await loadRoomRuntime(nextRoomId);
      if (!appMountedRef.current) return;
      await waitForRoomTerminalBarrier(nextRoomId);
      if (!appMountedRef.current) return;
    } else {
      setPanes([]);
      setSelectedPaneId(null);
      setTurns([]);
      setRoomEvents([]);
      setSwarmState(await api.swarm());
    }

    // Keep only shell-critical status reads in the startup path. Provider and
    // health catalogs load when their dock is opened.
    setError((current) => (isTransientUpstreamErrorMessage(current) ? null : current));

    void Promise.allSettled([api.readyz(), api.admin()]).then(([readyResult, adminResult]) => {
      if (!appMountedRef.current) return;
      if (readyResult.status === "fulfilled") setReadiness(readyResult.value);
      if (adminResult.status === "fulfilled") {
        setStorageWarning(adminResult.value.storageWarning);
        if (!adminResult.value.storageWarning) {
          setDismissedStorageWarning(null);
          writeStoredSessionString(DISMISSED_STORAGE_WARNING_STORAGE_KEY, null);
        }
      }
    });

    if (me.user?.role === "ADMIN") {
      void api.setupOverview()
        .then((overview) => {
          if (appMountedRef.current && !overview.isComplete) setIsSetupConnectionsOpen(true);
        })
        .catch(() => {
          // Onboarding discovery is best-effort and must not delay or block room hydration.
        });
    }
  }

  async function loadSettingsSurfaceData() {
    if (settingsSurfaceDataLoadedRef.current) return;
    if (settingsSurfaceDataPromiseRef.current) return settingsSurfaceDataPromiseRef.current;
    const request = Promise.all([api.providers(), api.providerSettings()]).then(([providerPayload, settings]) => {
      if (!appMountedRef.current) return;
      setProviders(providerPayload.data);
      setProviderSettings(settings);
      settingsSurfaceDataLoadedRef.current = true;
    });
    settingsSurfaceDataPromiseRef.current = request;
    try {
      await request;
    } finally {
      if (settingsSurfaceDataPromiseRef.current === request) settingsSurfaceDataPromiseRef.current = null;
    }
  }

  async function loadHealthSurfaceData() {
    if (healthSurfaceDataLoadedRef.current) return;
    if (healthSurfaceDataPromiseRef.current) return healthSurfaceDataPromiseRef.current;
    const request = Promise.allSettled([
      loadSettingsSurfaceData(),
      api.models(),
      api.mcp(),
      api.latestMcpDiscoverySmoke(),
      api.storage(),
      api.observability(),
      api.worker()
    ]).then((results) => {
      if (!appMountedRef.current) return;
      const [, modelResult, mcpResult, smokeResult, storageResult, observabilityResult, workerResult] = results;
      if (modelResult.status === "fulfilled") setModels(modelResult.value.data);
      if (mcpResult.status === "fulfilled") setMcp(mcpResult.value);
      if (smokeResult.status === "fulfilled") setLatestMcpSmoke(smokeResult.value.data);
      if (storageResult.status === "fulfilled") setStorageReadiness(storageResult.value);
      if (observabilityResult.status === "fulfilled") setObservability(observabilityResult.value);
      if (workerResult.status === "fulfilled") setWorkerReadiness(workerResult.value);
      healthSurfaceDataLoadedRef.current = results.every((result) => result.status === "fulfilled");
    });
    healthSurfaceDataPromiseRef.current = request;
    try {
      await request;
    } finally {
      if (healthSurfaceDataPromiseRef.current === request) healthSurfaceDataPromiseRef.current = null;
    }
  }

  useEffect(() => {
    refresh().catch((err: unknown) => {
      if (!appMountedRef.current) return;
      const message = err instanceof Error ? err.message : "Failed to load Space";
      setAuthBootstrapError(message);
      if (!isTransientUpstreamRuntimeError(err)) setError(message);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function syncLifecycleDebugSnapshot() {
      setLifecycleDebugSnapshot(readLifecycleDebugSnapshot());
    }
    window.addEventListener(LIFECYCLE_DEBUG_UPDATED_EVENT, syncLifecycleDebugSnapshot);
    const navigationEntry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    recordLifecycleDebugEvent({
      type: "app_boot",
      scope: "App",
      detail: `nav=${navigationEntry?.type ?? "unknown"} width=${readViewportWidth()} url=${window.location.pathname}`,
      shellMode
    });
    syncLifecycleDebugSnapshot();
    const handlePageShow = (event: PageTransitionEvent) => {
      recordLifecycleDebugEvent({
        type: "window_pageshow",
        scope: "window",
        detail: `persisted=${String(event.persisted)}`,
        shellMode: detectUiThemeShellMode(readViewportWidth(), uiTheme)
      });
    };
    const handlePageHide = (event: PageTransitionEvent) => {
      recordLifecycleDebugEvent({
        type: "window_pagehide",
        scope: "window",
        detail: `persisted=${String(event.persisted)}`,
        shellMode: detectUiThemeShellMode(readViewportWidth(), uiTheme)
      });
    };
    const handleBeforeUnload = () => {
      recordLifecycleDebugEvent({
        type: "window_beforeunload",
        scope: "window",
        detail: `url=${window.location.pathname}`,
        shellMode: detectUiThemeShellMode(readViewportWidth(), uiTheme)
      });
    };
    const handleVisibilityChange = () => {
      recordLifecycleDebugEvent({
        type: "window_visibilitychange",
        scope: "document",
        detail: `state=${document.visibilityState}`,
        shellMode: detectUiThemeShellMode(readViewportWidth(), uiTheme)
      });
    };
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener(LIFECYCLE_DEBUG_UPDATED_EVENT, syncLifecycleDebugSnapshot);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [uiTheme]);

  useEffect(() => {
    function handleResize() {
      setShellMode(detectUiThemeShellMode(readViewportWidth(), uiTheme));
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [uiTheme]);

  useEffect(() => {
    const grid = paneGridRef.current;
    if (!grid) return;

    const updatePaneGridWidth = () => {
      const nextWidth = grid.clientWidth || grid.getBoundingClientRect().width || readViewportWidth();
      setPaneGridWidth((current) => (Math.abs(current - nextWidth) > 1 ? nextWidth : current));
      const nextHeight =
        grid.clientHeight ||
        (grid.parentElement ? grid.parentElement.clientHeight : 0) ||
        grid.getBoundingClientRect().height ||
        0;
      setPaneGridHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
    };

    updatePaneGridWidth();
    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updatePaneGridWidth) : null;
    resizeObserver?.observe(grid);
    window.addEventListener("resize", updatePaneGridWidth);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updatePaneGridWidth);
    };
  }, [selectedRoomId, shellMode, panes.length, isDesktopSideSurfaceOpen, isCompactSideSurfaceOpen, isRoomFocusMode]);

  useEffect(() => {
    writeDockSession(runtime.platform.sessionStorage, { surface: activeSideSurface, desktopOpen: isDesktopSideSurfaceOpen, compactOpen: isCompactSideSurfaceOpen });
  }, [activeSideSurface, isDesktopSideSurfaceOpen, isCompactSideSurfaceOpen]);

  useEffect(() => {
    try {
      const storageKey = auth?.user?.id ? `${SELECTED_ROOM_ID_STORAGE_KEY}.${auth.user.id}` : SELECTED_ROOM_ID_STORAGE_KEY;
      if (selectedRoomId) {
        runtime.platform.sessionStorage.setItem(storageKey, selectedRoomId);
        runtime.platform.sessionStorage.setItem(SELECTED_ROOM_ID_STORAGE_KEY, selectedRoomId);
      } else {
        runtime.platform.sessionStorage.removeItem(storageKey);
        runtime.platform.sessionStorage.removeItem(SELECTED_ROOM_ID_STORAGE_KEY);
      }
    } catch {
      // Best effort only.
    }
  }, [selectedRoomId, auth?.user?.id]);

  useEffect(() => {
    if (!selectedRoomId) return;
    const stored = readStoredCategoryFilter(selectedRoomId);
    setActiveCategoryColorByRoom((current) =>
      (current[selectedRoomId] ?? null) === stored ? current : { ...current, [selectedRoomId]: stored }
    );
  }, [selectedRoomId]);

  useEffect(() => {
    try {
      if (selectedPaneId) runtime.platform.sessionStorage.setItem(SELECTED_PANE_ID_STORAGE_KEY, selectedPaneId);
      else runtime.platform.sessionStorage.removeItem(SELECTED_PANE_ID_STORAGE_KEY);
    } catch {
      // Best effort only.
    }
  }, [selectedPaneId]);

  useEffect(() => {
    function focusRequestedBrowserPane(event: Event) {
      if (!(event instanceof CustomEvent)) return;
      const detail = parseBrowserPaneActionDetail(event.detail);
      if (detail?.action !== "handoff") return;
      if (panes.some((pane) => pane.id === detail.paneId && (pane.mode === "BROWSER" || pane.mode === "YOUTUBE") && !pane.isMinimized)) {
        setSelectedPaneId(detail.paneId);
      }
    }
    window.addEventListener(BROWSER_PANE_ACTION_EVENT, focusRequestedBrowserPane);
    return () => window.removeEventListener(BROWSER_PANE_ACTION_EVENT, focusRequestedBrowserPane);
  }, [panes]);

  useEffect(() => {
    runtime.platform.localStorage.setItem(TERMINAL_FONT_SIZE_STORAGE_KEY, String(terminalFontSize));
  }, [terminalFontSize]);

  useEffect(() => {
    writeStoredCliImagePreviewLimit(cliImagePreviewLimit);
  }, [cliImagePreviewLimit]);

  useEffect(() => {
    runtime.platform.localStorage.setItem(SESSION_DEBUG_IDS_STORAGE_KEY, String(showSessionDebugIds));
  }, [showSessionDebugIds]);

  useEffect(() => {
    runtime.platform.localStorage.setItem(CLI_DEBUG_MODE_STORAGE_KEY, String(cliDebugModeEnabled));
  }, [cliDebugModeEnabled]);

  useEffect(() => {
    runtime.platform.localStorage.setItem(ROOM_THEME_STORAGE_KEY, roomTheme);
    if (auth?.isAuthenticated) {
      void api.updateUserSettings({ roomTheme }).catch(() => {});
    }
  }, [roomTheme, auth?.isAuthenticated]);

  useEffect(() => {
    if (uiTheme === "classic" || modernAppearance !== "system" || typeof window.matchMedia !== "function") return;
    const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemPrefersDark(colorScheme.matches);
    update();
    colorScheme.addEventListener?.("change", update);
    return () => colorScheme.removeEventListener?.("change", update);
  }, [modernAppearance, uiTheme]);

  useEffect(() => {
    setIsWorkspaceTextSizePickerOpen(false);
    if (shellMode === "desktop") {
      setIsCompactSideSurfaceOpen(false);
      return;
    }
    setIsThemeMenuOpen(false);
  }, [shellMode]);

  useEffect(() => {
    if (!paneMoveNotice) return;
    const timeoutId = window.setTimeout(() => setPaneMoveNotice(null), 4000);
    return () => window.clearTimeout(timeoutId);
  }, [paneMoveNotice]);

  useEffect(() => {
    setPaneMoveDialog((current) => (current?.pending ? current : null));
    setIsCliLauncherOpen(false);
  }, [selectedRoomId]);

  useEffect(() => {
    if (panes.length >= 16) setIsCliLauncherOpen(false);
  }, [panes.length]);

  useEffect(() => {
    if (!auth?.isAuthenticated) return;
    const interval = window.setInterval(() => {
      const roomIds = selectRoomRuntimePollIds({
        warmRoomIds: warmRoomIdsRef.current,
        activeRoomId: selectedRoomIdRef.current,
        lastPolledAtByRoomId: roomRuntimeLastPolledAtRef.current,
        now: Date.now()
      });
      for (const roomId of roomIds) {
        refreshHiddenRoomRuntimeRef.current(roomId).catch((err: unknown) => {
          if (!appMountedRef.current) return;
          if (isRoomNotFoundError(err, roomId)) {
            if (roomId === selectedRoomIdRef.current) {
              recoverMissingRoom(roomId).catch((recoveryError: unknown) =>
                setError(recoveryError instanceof Error ? recoveryError.message : "Room recovery failed")
              );
            } else {
              removeRoomRuntime(roomId);
            }
            return;
          }
          if (roomId !== selectedRoomIdRef.current) return;
          if (!isTransientUpstreamRuntimeError(err)) {
            setError(err instanceof Error ? err.message : "Room refresh failed");
          }
        });
      }
    }, WARM_ROOM_RUNTIME_POLL_INTERVAL_MS);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth?.isAuthenticated]);

  async function handleLogin(nextAuth: AuthMe) {
    if (nextAuth.isAuthenticated && nextAuth.settings) {
      if (typeof nextAuth.settings.suppressNotifications === "boolean") {
        setSuppressNotifications(nextAuth.settings.suppressNotifications);
      }
      if (typeof nextAuth.settings.warmRoomEnabled === "boolean") {
        setWarmRoomEnabled(nextAuth.settings.warmRoomEnabled);
      }
      if (typeof nextAuth.settings.warmRoomConnectedPaneLimit === "number") {
        setWarmConnectedPaneLimit(nextAuth.settings.warmRoomConnectedPaneLimit);
      }
      if (typeof nextAuth.settings.cliImagePreviewLimit === "number") {
        setCliImagePreviewLimit(nextAuth.settings.cliImagePreviewLimit);
      }
      if (typeof nextAuth.settings.roomTheme === "string" && roomThemes.some((t) => t.id === nextAuth.settings?.roomTheme)) {
        setRoomTheme(nextAuth.settings.roomTheme as RoomTheme);
      }
      const { themeChanged } = applyServerUserSettings(
        runtime.platform.localStorage,
        nextAuth.settings,
        uiTheme,
        modernAppearance,
        modernIconPack,
        nextAuth.user?.id
      );
      if (themeChanged) {
        runtime.platform.reloadPage();
        return;
      }
    }
    setAuth(nextAuth);
    if (nextAuth.isAuthenticated) {
      const diagnosticsStartup = startAppDiagnosticsBootstrap();
      await diagnosticsStartup.beforeMount;
      await refresh();
    }
  }

  async function handleOwnerClaim(input: SetupClaimInput) {
    const nextAuth = await api.claimSetup(input);
    setSetupStatus({ setupRequired: false, expiresAt: null });
    if (!nextAuth.isOnboardingComplete) setIsSetupConnectionsOpen(true);
    await handleLogin(nextAuth);
  }

  async function signOut() {
    await api.logout();
    if (runtimeKind === "demo") {
      setAuth(await api.me());
      setAppView("workspace");
      return;
    }
    runtime.platform.reloadPage();
  }

  function openHelp() {
    window.history.pushState({ spaceView: "help" }, "", "/help");
    setAppView("help");
  }

  function closeHelp() {
    window.history.replaceState({ spaceView: "workspace" }, "", "/");
    setAppView("workspace");
  }

  function openBenchmark() {
    window.history.pushState({ spaceView: "benchmark" }, "", "/benchmark");
    setAppView("benchmark");
  }

  function closeBenchmark() {
    window.history.replaceState({ spaceView: "workspace" }, "", "/");
    setAppView("workspace");
  }

  async function createRoom() {
    if (roomCreationPendingRef.current) return;
    roomCreationPendingRef.current = true;
    setRoomCreationPending(true);
    setError(null);
    try {
      let room: Room;
      try {
        room = await api.createRoom(
          nextGeneratedRoomName(rooms.map((room) => room.name)),
          0
        );
      } catch (err) {
        setError(`Room creation failed: ${err instanceof Error ? err.message : "Unknown error"}`);
        return;
      }
      setRooms((current) => sortRoomsByOrder([...current, room]));
      setRoomCliActivityCounts((current) => ({ ...current, [room.id]: 0 }));
      setRoomCliRuntimeIds((current) => ({ ...current, [room.id]: [] }));
      activateRoom(room.id);
      setActiveSideSurface("rooms");
      if (shellMode === "desktop") {
        setIsDesktopSideSurfaceOpen(true);
      } else {
        setIsCompactSideSurfaceOpen(true);
      }
      try {
        await loadRoomRuntime(room.id);
      } catch (err) {
        setError(`Room created, but failed to load: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    } finally {
      roomCreationPendingRef.current = false;
      setRoomCreationPending(false);
    }
  }

  async function addRoomPanes(roomId: string, input: CreateRoomPanesRequest) {
    const result = await api.createRoomPanes(roomId, input);
    const createdPane = result.data.at(-1);
    if (shellMode === "mobile" && selectedRoomIdRef.current === roomId && createdPane) {
      selectedPaneIdRef.current = createdPane.id;
      setSelectedPaneId(createdPane.id);
    }
    await loadRoomRuntime(roomId);
  }

  async function addRootAdminPane(targetRoomId?: string) {
    const roomId = targetRoomId || selectedRoomId;
    if (!roomId || panes.length >= 16) return;
    const targetRoom = rooms.find((r) => r.id === roomId);
    const targetCwd = targetRoom?.projectPath || "/etc";
    const created = await api.createPane(roomId, "CLI ROOT", "TERMINAL", {
      cwd: targetCwd,
      terminalRuntimeId: "cli:root"
    });
    setPanes((current) => [...current, created]);
    setSelectedPaneId(created.id);
    await loadRoomRuntime(roomId);
  }

  async function addFilesPane(count = 1, targetRoomId?: string) {
    const roomId = targetRoomId || selectedRoomId;
    if (!roomId || panes.length >= 16) return;
    const targetRoom = rooms.find((r) => r.id === roomId);
    if (targetRoom?.projectPath) {
      await ensureProjectFolder(targetRoom.projectPath);
    }
    const targetCount = Math.min(Math.max(1, count), 16 - panes.length);
    try {
      for (let i = 0; i < targetCount; i++) {
        const prior = (await api.panes(roomId, { includeClosed: true }).catch(() => null))?.data ?? [];
        const closedMatch = prior.find((candidate) => candidate.isClosed && candidate.mode === "FILES");
        let pane: Pane;
        if (closedMatch) {
          pane = await api.updatePane(closedMatch.id, {
            isClosed: false,
            status: "IDLE",
            cwd: targetRoom?.projectPath || undefined
          });
        } else {
          pane = await api.createPane(roomId, paneTitleForMode("FILES", panes.length + 1), "FILES", {
            cwd: targetRoom?.projectPath || undefined
          });
        }
        setPanes((current) => [...current.filter((candidate) => candidate.id !== pane.id), pane]);
        setSelectedPaneId(pane.id);
      }
      await refreshRoomEvents(roomId);
      await loadRoomRuntime(roomId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Files pane failed to open");
    }
  }

  async function addDemosPane(count = 1) {
    if (!selectedRoomId || panes.length >= 16) return;
    const targetCount = Math.min(Math.max(1, count), 16 - panes.length);
    const newPanes = Array.from({ length: targetCount }, () => ({ mode: "DEMOS" as const }));
    await addRoomPanes(selectedRoomId, { panes: newPanes });
  }

  function toggleCliLauncher() {
    if (isCliLauncherOpen) {
      setIsCliLauncherOpen(false);
      return;
    }
    if (!selectedRoomId || cliPaneCreationPendingRef.current) return;
    cliLauncherReturnFocusRef.current = cliLauncherButtonRef.current?.isConnected
      ? cliLauncherButtonRef.current
      : roomOverflowTriggerRef.current;
    setIsQuickLinksOpen(false);
    setIsVibeMusicOpen(false);
    setIsChatLauncherOpen(false);
    setIsCliLauncherOpen(true);
  }

  function openCliLauncher() {
    if (!selectedRoomId || cliPaneCreationPendingRef.current) return;
    cliLauncherReturnFocusRef.current = cliLauncherButtonRef.current?.isConnected
      ? cliLauncherButtonRef.current
      : roomOverflowTriggerRef.current;
    setIsQuickLinksOpen(false);
    setIsVibeMusicOpen(false);
    setIsCliLauncherOpen(true);
  }

  function toggleChatLauncher() {
    if (isChatLauncherOpen) {
      setIsChatLauncherOpen(false);
      return;
    }
    if (!selectedRoomId || cliPaneCreationPendingRef.current) return;
    setIsQuickLinksOpen(false);
    setIsVibeMusicOpen(false);
    setIsCliLauncherOpen(false);
    setIsChatLauncherOpen(true);
  }

  function closeChatLauncher() {
    setIsChatLauncherOpen(false);
  }

  async function addCliRuntimePane(runtime: AgentRuntime, count = 1) {
    const roomId = selectedRoomIdRef.current;
    if (!roomId) throw new Error("Select a room before adding a CLI pane.");
    if (panesRef.current.length >= 16) throw new Error("This room already has the maximum of 16 panes.");
    if (cliPaneCreationPendingRef.current) throw new Error("A CLI pane is already being created.");
    if (runtime.id === "cli:root" || !runtime.capabilities.includes("CLI") || !isCliRuntimeTerminalLaunchable(runtime)) {
      throw new Error(runtime.statusReason || "This CLI runtime is unavailable.");
    }

    const targetRoom = rooms.find((r) => r.id === roomId);
    const roomCwd = targetRoom?.projectPath || "/etc";
    cliPaneCreationPendingRef.current = true;
    setCliPaneCreationPending(true);
    const targetCount = Math.min(Math.max(1, count), 16 - panesRef.current.length);
    if (targetCount <= 0) return;
    try {
      const optimisticPanes: Pane[] = [];
      const baseOrder = panesRef.current.length;
      const nowIso = new Date().toISOString();
      const baseTimestamp = Date.now().toString(36);

      for (let i = 0; i < targetCount; i++) {
        const optimisticId = `pane:optimistic-${baseTimestamp}-${i}`;
        const optimisticTitle =
          runtime.id === "cli:codex"
            ? paneTitleForMode("TERMINAL", baseOrder + i + 1)
            : runtime.displayName;
        optimisticPanes.push({
          id: optimisticId,
          roomId,
          title: optimisticTitle,
          titleSource: "auto",
          mode: "TERMINAL",
          status: "IDLE",
          providerId: null,
          modelId: null,
          terminalRuntimeId: runtime.id === "cli:codex" ? null : runtime.id,
          reasoningEffort: "medium",
          cwd: targetRoom?.projectPath ? targetRoom.projectPath : (runtime.id === "cli:codex" ? null : "/etc"),
          order: baseOrder + i,
          columnSpan: 1,
          isMaximized: false,
          isMinimized: false,
          isClosed: false,
          split: { parentId: null, direction: null, size: null },
          categoryColor: null,
          vncTarget: null,
          createdAt: nowIso,
          updatedAt: nowIso
        });
      }

      // Show skeleton cards immediately
      if (selectedRoomIdRef.current === roomId) {
        setPanes((current) => [...current, ...optimisticPanes]);
        if (optimisticPanes[0]) {
          setSelectedPaneId(optimisticPanes[0].id);
        }
      }

      // Create all panes concurrently
      const createPromises = optimisticPanes.map(async (optPane) => {
        const created = runtime.id === "cli:codex"
          ? await api.createPane(roomId, optPane.title, "TERMINAL", targetRoom?.projectPath ? { cwd: targetRoom.projectPath } : undefined)
          : await api.createPane(roomId, runtime.displayName, "TERMINAL", {
              cwd: roomCwd,
              terminalRuntimeId: runtime.id
            });
        return { optimisticId: optPane.id, created };
      });

      const results = await Promise.allSettled(createPromises);
      const createdPanes: Pane[] = [];
      const failedOptimisticIds = new Set<string>();

      for (let i = 0; i < results.length; i++) {
        const res = results[i];
        const optPane = optimisticPanes[i];
        if (!res || !optPane) continue;
        if (res.status === "fulfilled") {
          createdPanes.push(res.value.created);
        } else {
          failedOptimisticIds.add(optPane.id);
        }
      }

      if (selectedRoomIdRef.current === roomId) {
        setPanes((current) => {
          const optimisticIds = new Set(optimisticPanes.map((p) => p.id));
          const withoutOptimistic = current.filter((pane) => !optimisticIds.has(pane.id));
          const existingIds = new Set(withoutOptimistic.map((p) => p.id));
          const toAdd = createdPanes.filter((p) => !existingIds.has(p.id));
          return [...withoutOptimistic, ...toAdd];
        });
        const firstCreated = createdPanes[0];
        if (firstCreated) {
          setSelectedPaneId(firstCreated.id);
        }
      }
      if (failedOptimisticIds.size > 0 && createdPanes.length === 0) {
        const firstError = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
        throw firstError?.reason ?? new Error("Failed to create CLI panes.");
      }
      if (selectedRoomIdRef.current === roomId) {
        void refreshRoomEvents(roomId).catch(() => setError("CLI pane created, but room activity could not be refreshed."));
      }
    } finally {
      cliPaneCreationPendingRef.current = false;
      setCliPaneCreationPending(false);
    }
  }

  async function openCliRuntimeLogin(runtime: AgentRuntime) {
    const roomId = selectedRoomIdRef.current;
    if (!roomId) throw new Error("Select a room before opening CLI login.");
    const result = await api.cliLogin(roomId, runtime.id);
    if (selectedRoomIdRef.current === roomId) {
      pendingPaneHeaderFocusIdRef.current = result.pane.id;
      setPanes((current) => current.some((pane) => pane.id === result.pane.id) ? current : [...current, result.pane]);
      setSelectedPaneId(result.pane.id);
      void refreshRoomEvents(roomId).catch(() => setError("CLI login opened, but room activity could not be refreshed."));
    }
  }

  async function openSetupConnectionLogin(connectionId: string) {
    const registry = await api.cliRuntimes();
    const connectionRuntime = registry.data.find((candidate) => candidate.id === connectionId);
    if (!connectionRuntime) {
      throw new Error("This CLI connection is not available in the current Space runtime.");
    }

    if (!selectedRoomIdRef.current) {
      const { room } = await api.setupStarterRoom();
      setRooms((current) => sortRoomsByOrder(
        current.some((candidate) => candidate.id === room.id)
          ? current.map((candidate) => candidate.id === room.id ? room : candidate)
          : [...current, room]
      ));
      activateRoom(room.id);
      await loadRoomRuntime(room.id);
    }

    await openCliRuntimeLogin(connectionRuntime);
  }

  async function selectRoom(roomId: string, options: { keepCompactSurfaceOpen?: boolean } = {}) {
    const warmRuntimeReady = Boolean(
      warmRoomIdsRef.current.includes(roomId) &&
      roomRuntimesRef.current[roomId] &&
      roomPaneLoadStatesRef.current[roomId] === "loaded"
    );
    const measurement = startRoomSwitchMeasurement({
      fromRoomId: selectedRoomIdRef.current,
      toRoomId: roomId,
      temperature: classifyRoomSwitchTemperature(roomId, warmRoomIdsRef.current)
    });
    // Activate before starting any load. A document-wide View Transition defers
    // this callback until Chrome captures all visible pane surfaces, including
    // canvases/iframes, adding work even when the target runtime is already warm.
    activateRoom(roomId);
    recordRoomSwitchMeasurementPhase(measurement, "activated");
    if (!options.keepCompactSurfaceOpen) setIsCompactSideSurfaceOpen(false);
    if (warmRuntimeReady) {
      recordRoomSwitchMeasurementPhase(measurement, "loaded");
      return;
    }
    let panesLoaded = false;
    try {
      await loadRoomRuntime(roomId, () => {
        panesLoaded = true;
        recordRoomSwitchMeasurementPhase(measurement, "loaded");
      });
    } catch (error) {
      if (!panesLoaded) recordRoomSwitchMeasurementPhase(measurement, "failed");
      throw error;
    }
  }

  useEffect(() => {
    const openRecoveryRoom = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail = parseCliRecoveryOpenedDetail(event.detail);
      if (!detail) return;
      void (async () => {
        const roomPayload = await api.rooms({ all: true });
        setRooms(sortRoomsByOrder(roomPayload.data));
        await selectRoom(detail.roomId);
        if (detail.paneId) setSelectedPaneId(detail.paneId);
      })().catch(() => setError("CLI Recovery opened, but the room could not be selected automatically."));
    };
    window.addEventListener(CLI_RECOVERY_OPENED_EVENT, openRecoveryRoom);
    return () => window.removeEventListener(CLI_RECOVERY_OPENED_EVENT, openRecoveryRoom);
  });

  useEffect(() => {
    if (!isAdminMode && selectedRoomId && rooms.length > 0) {
      const currentRoom = rooms.find((r) => r.id === selectedRoomId);
      if (currentRoom && currentRoom.ownerUserId && currentRoom.ownerUserId !== auth?.user?.id) {
        const myFirstRoom = rooms.find((r) => !r.ownerUserId || r.ownerUserId === auth?.user?.id);
        if (myFirstRoom) {
          void selectRoom(myFirstRoom.id);
        }
      }
    }
  }, [isAdminMode, selectedRoomId, rooms, auth?.user?.id]);

  async function deleteRoom(roomId: string) {
    if (deletePendingRoomId) return;
    const activeCli = roomCliActivityCounts[roomId] ?? 0;
    if (activeCli > 0) {
      const confirmed = window.confirm(
        `This room has ${activeCli} active CLI ${activeCli === 1 ? "session" : "sessions"} that will be terminated. Delete the room?`
      );
      if (!confirmed) return;
    }
    const deletedRoom = rooms.find((room) => room.id === roomId);
    const nextRooms = rooms.filter((room) => room.id !== roomId);
    const candidateRooms = !isAdminMode ? nextRooms.filter((r) => !r.ownerUserId || r.ownerUserId === auth?.user?.id) : nextRooms;
    const nextSelectedRoomId = selectedRoomId === roomId ? candidateRooms[0]?.id ?? null : selectedRoomId;
    setDeletePendingRoomId(roomId);
    setError(null);
    setRooms(nextRooms);
    setRoomCliActivityCounts((current) => {
      if (!(roomId in current)) return current;
      const next = { ...current };
      delete next[roomId];
      return next;
    });
    setRoomCliRuntimeIds((current) => {
      if (!(roomId in current)) return current;
      const next = { ...current };
      delete next[roomId];
      return next;
    });
    if (selectedRoomId === roomId) {
      activateRoom(nextSelectedRoomId);
      removeRoomRuntime(roomId);
      if (nextSelectedRoomId) {
        await loadRoomRuntime(nextSelectedRoomId);
      } else {
        setPanes([]);
        setSelectedPaneId(null);
        setTurns([]);
        setRoomEvents([]);
        setSwarmState(await api.swarm());
      }
    } else {
      removeRoomRuntime(roomId);
    }
    try {
      await api.deleteRoom(roomId);
    } catch (err) {
      if (deletedRoom) setRooms(sortRoomsByOrder([...nextRooms, deletedRoom]));
      setError(err instanceof Error ? err.message : "Room delete failed");
    } finally {
      setDeletePendingRoomId(null);
    }
  }

  function openMovePaneDialog(pane: Pane) {
    const targetRooms = rooms.filter((room) => room.id !== pane.roomId);
    if (!targetRooms.length) return;
    setError(null);
    setPaneMoveNotice(null);
    setPaneMoveDialog({
      pane,
      targetRoomId: targetRooms[0]!.id,
      pending: false,
      error: null
    });
  }

  function closeMovePaneDialog() {
    setPaneMoveDialog((current) => (current?.pending ? current : null));
  }

  async function submitPaneMove() {
    if (!paneMoveDialog || paneMoveDialog.pending) return;
    const targetRoomName = rooms.find((room) => room.id === paneMoveDialog.targetRoomId)?.name ?? "the selected room";
    setPaneMoveDialog((current) => (current ? { ...current, pending: true, error: null } : current));
    try {
      const move = await api.movePane(paneMoveDialog.pane.id, paneMoveDialog.targetRoomId);
      if (selectedRoomId === move.sourceRoomId) {
        await loadRoomRuntime(move.sourceRoomId);
      }
      setPaneMoveDialog(null);
      setPaneMoveNotice(`Moved "${move.sourcePane.title}" to "${targetRoomName}".`);
    } catch (err) {
      setPaneMoveDialog((current) =>
        current
          ? {
              ...current,
              pending: false,
              error: err instanceof Error ? err.message : "Pane move failed"
            }
          : current
      );
    }
  }

  async function addPane(mode: Pane["mode"], youtubeUrl?: string, count = 1) {
    const roomId = selectedRoomIdRef.current;
    if (
      !roomId ||
      panesRef.current.length >= 16 ||
      paneCreationPendingRef.current ||
      cliPaneCreationPendingRef.current
    ) return;
    paneCreationPendingRef.current = true;
    setPaneCreationPendingMode(mode);
    setError(null);
    const targetCount = Math.min(Math.max(1, count), 16 - panesRef.current.length);
    try {
      for (let i = 0; i < targetCount; i++) {
        const prior = (await api.panes(roomId, { includeClosed: true }).catch(() => null))?.data ?? [];
        const closedMatch = prior.find((candidate) => candidate.isClosed && candidate.mode === mode);
        let pane: Pane;
        if (closedMatch) {
          pane = await api.updatePane(closedMatch.id, { isClosed: false, status: "IDLE" });
        } else {
          pane = await api.createPane(roomId, paneTitleForMode(mode, panesRef.current.length + 1), mode);
        }
        if (mode === "YOUTUBE" && youtubeUrl) {
          registerYouTubeBrowseIntent(pane.id, youtubeUrl);
        }
        if (selectedRoomIdRef.current === roomId) {
          setPanes((current) => [...current.filter((candidate) => candidate.id !== pane.id), pane]);
          setSelectedPaneId(pane.id);
          setIsMemoryWorkspaceOpen(false);
        }
      }
      await refreshRoomEvents(roomId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pane failed to open");
    } finally {
      paneCreationPendingRef.current = false;
      setPaneCreationPendingMode(null);
    }
  }

  async function addHarnessPane(count = 1) {
    if (!selectedRoomId || panes.length >= 16) return;
    if (!isHarnessEnabled) {
      setError("DeepSeek Harness is disabled. Enable it in Settings to open a Harness pane.");
      return;
    }
    const targetCount = Math.min(Math.max(1, count), 16 - panes.length);
    try {
      for (let i = 0; i < targetCount; i++) {
        const pane = await api.createPane(selectedRoomId, paneTitleForMode("HARNESS", panes.length + 1), "HARNESS");
        setPanes((current) => [...current.filter((candidate) => candidate.id !== pane.id), pane]);
        setSelectedPaneId(pane.id);
        setIsMemoryWorkspaceOpen(false);
      }
      await refreshRoomEvents(selectedRoomId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Harness pane failed to open");
    }
  }

  async function addLivePane(count = 1): Promise<Pane | null> {
    const targetRoomId = selectedRoomId || activeRoom?.id || rooms[0]?.id;
    if (!targetRoomId) {
      showLiveDebug("Cannot open AI Live: No active room found.", "error");
      return null;
    }
    if (panes.length >= 16) {
      showLiveDebug("Room pane limit reached (16 max).", "error");
      return null;
    }
    showLiveDebug("Opening AI Live audio pane...", "info");
    const targetCount = Math.min(Math.max(1, count), 16 - panes.length);
    let lastPane: Pane | null = null;
    try {
      for (let i = 0; i < targetCount; i++) {
        const pane = await api.createPane(targetRoomId, paneTitleForMode("LIVE", panes.length + 1), "LIVE");
        setPanes((current) => [...current.filter((candidate) => candidate.id !== pane.id), pane]);
        setSelectedPaneId(pane.id);
        lastPane = pane;
      }
      await refreshRoomEvents(targetRoomId);
      showLiveDebug("AI Live pane opened successfully.", "success");
      return lastPane;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Live audio pane failed to open";
      setError(msg);
      showLiveDebug(`AI Live pane error: ${msg}`, "error");
      return null;
    }
  }

  function activateLiveFromRail() {
    showLiveDebug("AI Live button tapped...", "info");
    const targetRoomId = selectedRoomId || activeRoom?.id || rooms[0]?.id;
    if (!targetRoomId) {
      showLiveDebug("No active room found for AI Live.", "error");
      return;
    }
    if (!selectedRoomId) {
      setSelectedRoomId(targetRoomId);
    }
    window.dispatchEvent(new CustomEvent("space-live-rail-toggle"));
  }

  const toggleLiveRailGraphic = useCallback(() => {
    setIsLiveRailGraphicDisabled((prev) => {
      const next = !prev;
      try {
        getSpaceRuntime().platform.localStorage.setItem(LIVE_RAIL_GRAPHIC_DISABLED_STORAGE_KEY, String(next));
      } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    const handleToggle = () => {
      toggleLiveRailGraphic();
    };
    window.addEventListener("space-live-rail-graphic-toggle", handleToggle);
    return () => {
      window.removeEventListener("space-live-rail-graphic-toggle", handleToggle);
    };
  }, [toggleLiveRailGraphic]);

  async function addLegacyHarnessPane() {
    if (!selectedRoomId || panes.length >= 16) return;
    let createdPaneId: string | null = null;
    try {
      const pane = await api.createPane(selectedRoomId, "DeepSeek Harness", "BROWSER");
      createdPaneId = pane.id;
      await api.startBrowserSession(pane.id, {
        targetUrl: "http://127.0.0.1:3080/"
      });
      setPanes((current) => [...current.filter((candidate) => candidate.id !== pane.id), pane]);
      setSelectedPaneId(pane.id);
      await refreshRoomEvents(selectedRoomId);
    } catch (err) {
      if (createdPaneId) await api.closePane(createdPaneId).catch(() => undefined);
      setError(err instanceof Error ? err.message : "DeepSeek Harness pane failed to open");
    }
  }

  async function splitPane(sourcePane: Pane, direction: "horizontal" | "vertical") {
    if (!selectedRoomId || panes.length >= 16) return;
    const sourceTerminalRuntimeId = sourcePane.mode === "TERMINAL"
      ? sourcePane.terminalRuntimeId ?? "cli:codex"
      : null;
    if (
      !isCodexEnabled &&
      (sourcePane.mode === "CHAT" || sourceTerminalRuntimeId === "cli:codex")
    ) return;
    const pane = await api.createPane(selectedRoomId, paneTitleForMode(sourcePane.mode, panes.length + 1), sourcePane.mode, {
      providerId: sourcePane.providerId,
      modelId: sourcePane.modelId,
      terminalRuntimeId: sourceTerminalRuntimeId,
      cwd: sourcePane.mode === "TERMINAL" ? null : sourcePane.cwd,
      vncTarget: sourcePane.mode === "VNC" ? sourcePane.vncTarget : null,
      split: { parentId: sourcePane.id, direction, size: 50 }
    });
    setPanes((current) => [...current, pane]);
    setSelectedPaneId(pane.id);
    await refreshRoomEvents(selectedRoomId);
  }

  async function closePane(paneId: string) {
    await api.closePane(paneId);
    setPanes((current) => current.filter((pane) => pane.id !== paneId));
    setSelectedPaneId((current) => (current === paneId ? null : current));
    if (selectedRoomId) await loadRoomRuntime(selectedRoomId);
  }

  async function toggleMaximize(pane: Pane) {
    const willBeMaximized = !pane.isMaximized;
    setSelectedPaneId(pane.id);
    setPanes((current) =>
      current.map((item) => {
        if (item.id === pane.id) return { ...item, isMaximized: willBeMaximized };
        if (willBeMaximized && item.isMaximized) return { ...item, isMaximized: false };
        return item;
      })
    );
    try {
      const updated = await api.updatePane(pane.id, { isMaximized: willBeMaximized });
      setPanes((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      void refreshRoomEvents(pane.roomId);
    } catch (err) {
      setPanes((current) =>
        current.map((item) => (item.id === pane.id ? { ...item, isMaximized: !willBeMaximized } : item))
      );
      setError(err instanceof Error ? err.message : "Failed to toggle pane maximize");
    }
  }

  const cycleRoomCategoryColor = useStableCallback((roomId: string, deltaY: number) => {
    const colors = roomCategoryColors(panes.filter((pane) => pane.roomId === roomId));
    const current = activeCategoryColorByRoom[roomId] ?? null;
    const next = nextCategoryColor(current, colors, deltaY);
    setActiveCategoryColorByRoom((currentMap) => {
      if ((currentMap[roomId] ?? null) === next) return currentMap;
      return { ...currentMap, [roomId]: next };
    });
    writeStoredCategoryFilter(roomId, next);
    if (selectedRoomIdRef.current === roomId && next !== null) {
      const filteredVisiblePanes = panes.filter(
        (pane) => pane.roomId === roomId && !pane.isMinimized && pane.categoryColor === next
      );
      const currentSelectedPaneId = selectedPaneIdRef.current;
      if (currentSelectedPaneId && !filteredVisiblePanes.some((pane) => pane.id === currentSelectedPaneId)) {
        setSelectedPaneId(filteredVisiblePanes[0]?.id ?? null);
      }
    }
  });

  async function minimizePane(pane: Pane) {
    setError(null);
    try {
      const updated = await api.updatePane(pane.id, { isMinimized: true });
      const remainingVisible = sortPanesForGrid(panes.filter((candidate) => candidate.id !== pane.id && !candidate.isMinimized));
      const nextPane = remainingVisible.find((candidate) => candidate.order > pane.order) ?? remainingVisible[0] ?? null;
      setPanes((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setSelectedPaneId(nextPane?.id ?? null);
      setIsMobilePaneFocusMode(false);
      // With the bar parked behind the float toggle, focus goes to whichever affordance is visible.
      window.requestAnimationFrame(() => {
        const restoreChip = minimizedPaneRestoreRefs.current.get(pane.id);
        if (restoreChip) restoreChip.focus();
        else document.getElementById(MINIMIZED_PANE_BAR_TOGGLE_ID)?.focus();
      });
      await refreshRoomEvents(pane.roomId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pane minimize failed");
    }
  }

  async function restorePane(pane: Pane) {
    setError(null);
    const results = await Promise.allSettled([
      api.updatePane(pane.id, { isMinimized: false, isMaximized: false }),
      ...panes
        .filter((candidate) => candidate.id !== pane.id && candidate.isMaximized)
        .map((candidate) => api.updatePane(candidate.id, { isMaximized: false }))
    ]);
    try {
      const reconciled = await api.panes(pane.roomId);
      const restored = reconciled.data.find((candidate) => candidate.id === pane.id && !candidate.isMinimized);
      if (restored) pendingPaneHeaderFocusIdRef.current = restored.id;
      setPanes([...reconciled.data]);
      if (restored) {
        setSelectedPaneId(restored.id);
        setIsMobilePaneFocusMode(false);
      }
      if (results.some((result) => result.status === "rejected")) {
        setError("Pane restore was only partially applied. Room state was refreshed.");
      }
      await refreshRoomEvents(pane.roomId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pane restore failed");
    }
  }

  async function restoreAllPanes() {
    if (!selectedRoomId || restoreAllPending) return;
    const allWereMinimized = panes.length > 0 && panes.every((pane) => pane.isMinimized);
    const candidates = panes.filter((pane) => pane.isMinimized || pane.isMaximized).slice(0, 16);
    setRestoreAllPending(true);
    setError(null);
    const results = await Promise.allSettled(
      candidates.map((pane) => api.updatePane(pane.id, { isMinimized: false, isMaximized: false }))
    );
    try {
      const reconciled = await api.panes(selectedRoomId);
      setPanes([...reconciled.data]);
      const visiblePanes = reconciled.data.filter((pane) => !pane.isMinimized);
      setSelectedPaneId((current) => {
        if (allWereMinimized) return visiblePanes[0]?.id ?? null;
        return visiblePanes.some((pane) => pane.id === current) ? current : visiblePanes[0]?.id ?? null;
      });
      setIsMobilePaneFocusMode(false);
      if (results.some((result) => result.status === "rejected")) {
        const failedCount = results.filter((result) => result.status === "rejected").length;
        setError(`Restore all partially failed for ${failedCount} pane${failedCount === 1 ? "" : "s"}. Room state was refreshed.`);
      }
      await refreshRoomEvents(selectedRoomId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Restore all failed");
    } finally {
      setRestoreAllPending(false);
    }
  }

  async function minimizeAllPanes() {
    if (!selectedRoomId || minimizeAllPending) return;
    const candidates = panes.filter((pane) => !pane.isMinimized).slice(0, 16);
    if (candidates.length === 0) return;
    setMinimizeAllPending(true);
    setError(null);
    const results = await Promise.allSettled(
      candidates.map((pane) => api.updatePane(pane.id, { isMinimized: true }))
    );
    try {
      const reconciled = await api.panes(selectedRoomId);
      setPanes([...reconciled.data]);
      setSelectedPaneId(null);
      setIsMobilePaneFocusMode(false);
      if (results.some((result) => result.status === "rejected")) {
        const failedCount = results.filter((result) => result.status === "rejected").length;
        setError(`Minimize all partially failed for ${failedCount} pane${failedCount === 1 ? "" : "s"}. Room state was refreshed.`);
      }
      await refreshRoomEvents(selectedRoomId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Minimize all failed");
    } finally {
      setMinimizeAllPending(false);
    }
  }

  async function updatePaneColumnSpan(pane: Pane, columnSpan: number, anchorColumnStart?: number) {
    const nextColumnSpan = Math.max(1, Math.min(MAX_PANE_COLUMN_SPAN, columnSpan));
    if ((pane.columnSpan ?? 1) === nextColumnSpan) return;
    const previousColumnSpan = pane.columnSpan;
    const previousAnchorColumnStart = paneColumnAnchorStartsRef.current.get(pane.id);
    if (anchorColumnStart !== undefined) {
      paneColumnAnchorStartsRef.current.set(pane.id, anchorColumnStart);
    }
    setPanes((current) =>
      current.map((item) => (item.id === pane.id ? { ...item, columnSpan: nextColumnSpan } : item))
    );
    try {
      const updated = await api.updatePane(pane.id, { columnSpan: nextColumnSpan });
      setPanes((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      void refreshRoomEvents(pane.roomId);
    } catch (error) {
      setPanes((current) =>
        current.map((item) => (item.id === pane.id ? { ...item, columnSpan: previousColumnSpan } : item))
      );
      if (anchorColumnStart !== undefined) {
        if (previousAnchorColumnStart === undefined) {
          paneColumnAnchorStartsRef.current.delete(pane.id);
        } else {
          paneColumnAnchorStartsRef.current.set(pane.id, previousAnchorColumnStart);
        }
      }
      throw error;
    }
  }

  function handlePaneUpdated(updatedPane: Pane) {
    setPanes((current) => current.map((pane) => (pane.id === updatedPane.id ? updatedPane : pane)));
    void refreshRoomEvents(updatedPane.roomId);
  }

  const activeRoom = useMemo(() => rooms.find((room) => room.id === selectedRoomId) ?? null, [rooms, selectedRoomId]);
  const controlLayouts = useSpaceControlClient(selectedRoomId, Boolean(auth?.isAuthenticated && auth.user?.role === "ADMIN" && !auth.user?.automationScope), selectRoom, setSelectedPaneId);
  const activeRoomCategoryFilter = useMemo(
    () => (selectedRoomId ? (activeCategoryColorByRoom[selectedRoomId] ?? null) : null),
    [selectedRoomId, activeCategoryColorByRoom]
  );
  const activeRoomCategoryColors = useMemo(
    () => (activeRoom ? roomCategoryColors(panes.filter((pane) => pane.roomId === activeRoom.id)) : []),
    [activeRoom, panes]
  );
  const [floatingYouTubePaneIds, setFloatingYouTubePaneIds] = useState<Set<string>>(() => {
    try {
      const stored = localStorage.getItem("space.youtube.floating.panes.v1");
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch {
      return new Set();
    }
  });
  const toggleYouTubeFloating = useCallback((paneId: string) => {
    setFloatingYouTubePaneIds((prev) => {
      const next = new Set(prev);
      if (next.has(paneId)) {
        next.delete(paneId);
      } else {
        next.add(paneId);
      }
      try {
        localStorage.setItem("space.youtube.floating.panes.v1", JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });
  }, []);
  const visiblePanes = useMemo(() => {
    const unfiltered = panes.filter((pane) => (shellMode === "mobile" || !pane.isMinimized) && !floatingYouTubePaneIds.has(pane.id));
    return activeRoomCategoryFilter
      ? unfiltered.filter((pane) => pane.categoryColor === activeRoomCategoryFilter)
      : unfiltered;
  }, [panes, activeRoomCategoryFilter, floatingYouTubePaneIds, shellMode]);
  const minimizedPanes = useMemo(() => panes.filter((pane) => pane.isMinimized), [panes]);
  const minimizedPaneRunningCount = useMemo(
    () => minimizedPanes.filter((pane) => paneCompletionLifecycle.panes[pane.id]?.activeRunKey != null).length,
    [minimizedPanes, paneCompletionLifecycle]
  );
  const [minimizedBarExpanded, setMinimizedBarExpanded] = useState(false);
  const showMinimizedBar = shellMode !== "mobile" && minimizedPanes.length > 0 && minimizedBarExpanded;
  /** The bar hides behind one room toolbar button, so only render it where that button can live. */
  const showMinimizedBarToggle = minimizedPanes.length > 0 && shellMode !== "mobile";
  const [minimizedBarPreviewMode, setMinimizedBarPreviewMode] = useState(() => {
    try {
      return getSpaceRuntime().platform.localStorage.getItem("space.minimized.bar.preview.v1") === "true";
    } catch {
      return false;
    }
  });

  const toggleMinimizedBarPreviewMode = useCallback(() => {
    setMinimizedBarPreviewMode((prev) => {
      const next = !prev;
      try {
        getSpaceRuntime().platform.localStorage.setItem("space.minimized.bar.preview.v1", String(next));
      } catch {}
      return next;
    });
  }, []);

  const activePane = useMemo(
    () => {
      if (selectedPaneId) {
        const match = visiblePanes.find((pane) => pane.id === selectedPaneId && !pane.isMinimized);
        if (match) return match;
      }
      return visiblePanes.find((pane) => !pane.isMinimized)
        ?? visiblePanes.find((pane) => pane.id === selectedPaneId)
        ?? visiblePanes[0]
        ?? null;
    },
    [selectedPaneId, visiblePanes]
  );
  const presentationRoom = useMemo(
    () => rooms.find((room) => room.id === displayedRoomId) ?? activeRoom,
    [activeRoom, displayedRoomId, rooms]
  );
  const presentationRuntime =
    displayedRoomId && displayedRoomId !== selectedRoomId
      ? roomRuntimes[displayedRoomId] ?? null
      : null;
  const presentationPanes = presentationRuntime?.panes ?? panes;
  const presentationSelectedPaneId = presentationRuntime?.selectedPaneId ?? selectedPaneId;
  const presentationActivePane = useMemo(() => {
    const presentationVisiblePanes = presentationPanes.filter((pane) => !pane.isMinimized);
    return presentationVisiblePanes.find((pane) => pane.id === presentationSelectedPaneId)
      ?? presentationVisiblePanes[0]
      ?? null;
  }, [presentationPanes, presentationSelectedPaneId]);
  const activeTerminalPanesBootstrapped = useMemo(() => {
    if (!activeRoom) return true;
    const bootstrappedPaneIds = new Set(roomRuntimes[activeRoom.id]?.bootstrappedPaneIds ?? []);
    return panes.every(
      (pane) => pane.isMinimized || pane.mode !== "TERMINAL" || bootstrappedPaneIds.has(pane.id)
    );
  }, [activeRoom, panes, roomRuntimes]);

  function insertClipboardItem(item: ClipboardItem) {
    if (!activePane) return;
    if (activePane.mode === "CHAT") {
      dispatchAgentPaneAction(activePane.id, { action: "insert_text", text: item.text });
      return;
    }
    if (activePane.mode === "TERMINAL") {
      dispatchTerminalPaneAction(activePane.id, { action: "insert_clipboard_text", text: item.text });
    }
  }

  function insertTaskItem(item: TaskItem) {
    if (!activePane) return;
    if (activePane.mode === "CHAT") {
      dispatchAgentPaneAction(activePane.id, { action: "insert_text", text: item.objective });
      return;
    }
    if (activePane.mode === "TERMINAL") {
      dispatchTerminalPaneAction(activePane.id, { action: "start_task_item", objective: item.objective });
    }
  }

  function routeCliShortcut(command: OskCliCommand): boolean {
    if (activePane?.mode === "CHAT" && (command.id === "plan_progress" || command.id === "deploy" || command.id === "clean_worktree")) {
      setIsOskKeyboardOpen(false);
      dispatchAgentPaneActionEvent({ paneId: activePane.id, action: command.id });
      return true;
    }
    if (command.action) {
      if (activePane?.mode === "CHAT") {
        if (command.action === "permissions") setIsOskKeyboardOpen(false);
        dispatchAgentPaneActionEvent({ paneId: activePane.id, action: command.action === "plan" ? "toggle_plan" : command.action });
        return true;
      }
      if (activePane?.mode !== "TERMINAL") return true;
    }
    if (activePane?.mode !== "TERMINAL") return false;
    dispatchTerminalPaneAction(activePane.id, { action: "cli_shortcut", commandId: command.id });
    return true;
  }

  function routeOnScreenKeyboardInput(input: OnScreenKeyboardInput): boolean {
    if (!activePane) return false;
    if (activePane.mode === "TERMINAL") {
      dispatchTerminalPaneAction(activePane.id, { action: "keyboard_input", text: input.terminalData });
      return true;
    }
    if (activePane.mode === "CHAT" && input.text !== null) {
      dispatchAgentPaneAction(activePane.id, { action: "insert_text", text: input.text });
      return true;
    }
    return false;
  }

  useEffect(() => {
    if (
      !auth?.isAuthenticated ||
      auth?.user?.automationScope === "APP_DIAGNOSTICS"
    ) return;
    api.warmCliRuntimes();
  }, [auth?.isAuthenticated, auth?.user?.automationScope]);

  useEffect(() => {
    if (!activeRoom || !auth?.isAuthenticated || !activeTerminalPanesBootstrapped || isCliLauncherOpen) {
      setActiveRoomEventStreamStatus("idle");
      return;
    }
    if (!eventGateway.supported) {
      setActiveRoomEventStreamStatus("unavailable");
      recordLifecycleDebugEvent({
        type: "sse_state_changed",
        scope: "App",
        detail: `room=${activeRoom.id} state=unavailable`,
        notify: false
      });
      return;
    }
    if (!shouldOpenAppEventStreams({
      authenticated: auth.isAuthenticated,
      terminalsConnected: activeTerminalPanesBootstrapped,
      eventSourceSupported: eventGateway.supported,
      cliLauncherOpen: isCliLauncherOpen
    })) return;

    setActiveRoomEventStreamStatus("connecting");
    recordLifecycleDebugEvent({
      type: "sse_state_changed",
      scope: "App",
      detail: `room=${activeRoom.id} state=connecting`,
      notify: false
    });
    const source = eventGateway.open(api.eventStreamUrl({ roomId: activeRoom.id, replayLimit: 50 }), { withCredentials: true });
    let replaying = true;
    let baselineReplay = !paneCompletionInitialReplayRoomIdsRef.current.has(activeRoom.id);
    let replayCompletionEvents: SpaceEvent[] = [];
    const replayRefreshCategories = new Set<RoomRefreshCategory>();
    const markConnected = () => {
      setActiveRoomEventStreamStatus("connected");
      if (runtimeKind === "live") reportCoreApiSuccess();
      recordLifecycleDebugEvent({
        type: "sse_state_changed",
        scope: "App",
        detail: `room=${activeRoom.id} state=connected`,
        notify: false
      });
    };
    const markDisconnected = () => {
      setActiveRoomEventStreamStatus("disconnected");
      if (runtimeKind === "live") reportCoreApiFailure();
      recordLifecycleDebugEvent({
        type: "sse_state_changed",
        scope: "App",
        detail: `room=${activeRoom.id} state=disconnected`,
        notify: false
      });
    };
    const requestRefresh = (category: RoomRefreshCategory, reason: string) => {
      void requestRoomRefreshRef.current(activeRoom.id, category, reason).catch((refreshError: unknown) => {
        if (!appMountedRef.current || selectedRoomIdRef.current !== activeRoom.id) return;
        if (isRoomNotFoundError(refreshError, activeRoom.id)) {
          void recoverMissingRoom(activeRoom.id);
          return;
        }
        if (!isTransientUpstreamRuntimeError(refreshError)) {
          setError(refreshError instanceof Error ? refreshError.message : "Room refresh failed");
        }
      });
    };
    const handleSpaceEvent = (message: MessageEvent<string>) => {
      const event = parseStreamEvent(message.data, activeRoom.id);
      if (!event || selectedRoomIdRef.current !== activeRoom.id) return;
      if (replaying && baselineReplay) replayCompletionEvents.push(event);
      appendRoomEvent(event, !replaying || !baselineReplay);
      if (/^(PANE_|TASK_|ROOM_AGENT_|MISSION_|MODEL_)/.test(event.type)) window.dispatchEvent(new CustomEvent("space-live-context-invalidated", { detail: { roomId: activeRoom.id } }));
      if (event.type === "PANE_UPDATED" && event.payload.roomPaneLayoutChanged === true) {
        void requestRoomCatalogRefreshRef.current();
      }
      if (event.type === "ROOM_WATCHDOG_ALERT") {
        setWatchdogAlerts((current) => {
          if (current.some((item) => item.id === event.id)) return current;
          return [...current, { id: event.id, message: event.message, timestamp: event.createdAt }];
        });
      }
      for (const category of roomRefreshCategoriesForEvent(event.type)) {
        if (replaying) replayRefreshCategories.add(category);
        else requestRefresh(category, `sse:${event.type}`);
      }
    };
    const handleReplayStart = () => {
      replaying = true;
      baselineReplay = !paneCompletionInitialReplayRoomIdsRef.current.has(activeRoom.id);
      replayCompletionEvents = [];
      replayRefreshCategories.clear();
    };
    const handleReplayComplete = () => {
      if (baselineReplay) {
        commitPaneCompletionLifecycle(
          hydratePaneCompletionReplay(
            paneCompletionLifecycleRef.current,
            activeRoom.id,
            replayCompletionEvents
          )
        );
        paneCompletionInitialReplayRoomIdsRef.current.add(activeRoom.id);
      }
      replayCompletionEvents = [];
      replaying = false;
      for (const category of replayRefreshCategories) requestRefresh(category, "sse:replay-complete");
      replayRefreshCategories.clear();
    };

    source.onopen = markConnected;
    source.onerror = markDisconnected;
    source.onmessage = handleSpaceEvent;
    source.addEventListener("ready", markConnected);
    source.addEventListener("replay-start", handleReplayStart);
    source.addEventListener("replay-complete", handleReplayComplete);
    for (const eventType of streamEventTypes) {
      source.addEventListener(eventType, handleSpaceEvent as EventListener);
    }

    return () => {
      source.onopen = null;
      source.onerror = null;
      source.onmessage = null;
      source.removeEventListener("ready", markConnected);
      source.removeEventListener("replay-start", handleReplayStart);
      source.removeEventListener("replay-complete", handleReplayComplete);
      for (const eventType of streamEventTypes) {
        source.removeEventListener(eventType, handleSpaceEvent as EventListener);
      }
      source.close();
    };
  }, [activeRoom, activeTerminalPanesBootstrapped, appendRoomEvent, auth?.isAuthenticated, isCliLauncherOpen]);

  useEffect(() => {
    if (!activeRoom || !auth?.isAuthenticated || !shouldUseEventStreamFallback(activeRoomEventStreamStatus)) return;
    let disposed = false;
    const refreshFromFallback = async () => {
      try {
        await requestRoomRefreshRef.current(activeRoom.id, "panes", "sse:fallback");
        await requestRoomRefreshRef.current(activeRoom.id, "turns", "sse:fallback");
        await requestRoomRefreshRef.current(activeRoom.id, "swarm", "sse:fallback");
        await requestRoomRefreshRef.current(activeRoom.id, "events", "sse:fallback");
      } catch (refreshError) {
        if (disposed || !appMountedRef.current || selectedRoomIdRef.current !== activeRoom.id) return;
        if (isRoomNotFoundError(refreshError, activeRoom.id)) {
          void recoverMissingRoom(activeRoom.id);
          return;
        }
        if (!isTransientUpstreamRuntimeError(refreshError)) {
          setError(refreshError instanceof Error ? refreshError.message : "Room fallback refresh failed");
        }
      }
    };
    void refreshFromFallback();
    const interval = window.setInterval(() => void refreshFromFallback(), 30_000);
    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [activeRoom, activeRoomEventStreamStatus, auth?.isAuthenticated]);

  useEffect(() => {
    if (!auth?.isAuthenticated || !activeTerminalPanesBootstrapped || !eventGateway.supported) return;
    const source = eventGateway.open(api.eventStreamUrl({ replayLimit: 200 }), { withCredentials: true });
    let replaying = true;
    let replayCreatedRoom = false;
    let replayCapabilityStatusChanged = false;
    const refreshRoomCatalog = () => {
      void requestRoomCatalogRefreshRef.current().catch(() => {
        // The catalog remains usable from its last successful snapshot during temporary failures.
      });
    };
    const handleRoomCreated = (message: MessageEvent<string>) => {
      const event = parseStreamEvent(message.data);
      if (!event || event.type !== "ROOM_CREATED") return;
      if (replaying) {
        replayCreatedRoom = true;
        return;
      }
      refreshRoomCatalog();
    };
    const handleReplayStart = () => {
      replaying = true;
      replayCreatedRoom = false;
      replayCapabilityStatusChanged = false;
    };
    const handleReplayComplete = () => {
      replaying = false;
      if (replayCreatedRoom) refreshRoomCatalog();
      if (replayCapabilityStatusChanged) dispatchCliRuntimeVisibilityChange({ source: "server" });
      replayCreatedRoom = false;
      replayCapabilityStatusChanged = false;
    };
    const handleBrowserHandoff = (message: MessageEvent<string>) => {
      const event = parseStreamEvent(message.data);
      if (
        !event ||
        event.type !== "BROWSER_HANDOFF_REQUESTED" ||
        !event.paneId ||
        handledBrowserHandoffEventIdsRef.current.has(event.id)
      ) {
        return;
      }
      handledBrowserHandoffEventIdsRef.current.add(event.id);
      if (handledBrowserHandoffEventIdsRef.current.size > 500) handledBrowserHandoffEventIdsRef.current.clear();
      void api.browserHandoff(event.paneId)
        .then(async ({ handoff }) => {
          if (handoff.status !== "REQUESTED") return;
          activateRoom(handoff.roomId);
          await loadRoomRuntimeRef.current(handoff.roomId);
          setSelectedPaneId(handoff.paneId);
          setPendingBrowserHandoffPaneId(handoff.paneId);
        })
        .catch(() => {
          handledBrowserHandoffEventIdsRef.current.delete(event.id);
        });
    };
    const handleCapabilityStatusChanged = (message: MessageEvent<string>) => {
      const event = parseStreamEvent(message.data);
      if (!event || event.type !== "CAPABILITY_STATUS_CHANGED") return;
      if (replaying) {
        replayCapabilityStatusChanged = true;
        return;
      }
      dispatchCliRuntimeVisibilityChange({ source: "server" });
    };
    source.addEventListener("replay-start", handleReplayStart);
    source.addEventListener("replay-complete", handleReplayComplete);
    source.addEventListener("ROOM_CREATED", handleRoomCreated as EventListener);
    source.addEventListener("BROWSER_HANDOFF_REQUESTED", handleBrowserHandoff as EventListener);
    source.addEventListener("CAPABILITY_STATUS_CHANGED", handleCapabilityStatusChanged as EventListener);
    return () => {
      source.removeEventListener("replay-start", handleReplayStart);
      source.removeEventListener("replay-complete", handleReplayComplete);
      source.removeEventListener("ROOM_CREATED", handleRoomCreated as EventListener);
      source.removeEventListener("BROWSER_HANDOFF_REQUESTED", handleBrowserHandoff as EventListener);
      source.removeEventListener("CAPABILITY_STATUS_CHANGED", handleCapabilityStatusChanged as EventListener);
      source.close();
    };
  }, [activeTerminalPanesBootstrapped, auth?.isAuthenticated]);

  useEffect(() => {
    if (!auth?.isAuthenticated) return;
    const handleCliRuntimeVisibility = (event: Event) => {
      const change = readCliRuntimeVisibilityChange(event);
      api.invalidateCliRuntimes(change ?? undefined);
      api.invalidateCliRuntimeSettings();
      void api.cliRuntimes().catch(() => undefined);
      void api.codexEnvironment()
        .then((environment) => {
          if (appMountedRef.current) setCodexEnvironmentSummary(environment);
        })
        .catch(() => undefined);
      void api.cliRuntimeSettings()
        .then((settings) => {
          if (appMountedRef.current) setCliRuntimeSettings(settings);
        })
        .catch(() => undefined);
      const roomIds = new Set<string>([
        ...(selectedRoomIdRef.current ? [selectedRoomIdRef.current] : []),
        ...warmRoomIdsRef.current
      ]);
      for (const roomId of roomIds) {
        void requestRoomRefreshRef.current(roomId, "panes", "cli-runtime-visibility").catch(() => undefined);
      }
      void api.roomCliActivity()
        .then((payload) => {
          if (!appMountedRef.current) return;
          setRoomCliActivityCounts(Object.fromEntries(
            payload.data.map((activity) => [activity.roomId, activity.runningCliCount])
          ));
          setRoomCliRuntimeIds(Object.fromEntries(
            payload.data.map((activity) => [
              activity.roomId,
              (activity as typeof activity & { runtimeIds?: string[] }).runtimeIds ?? []
            ])
          ));
        })
        .catch(() => undefined);
    };
    window.addEventListener(CLI_RUNTIME_VISIBILITY_EVENT, handleCliRuntimeVisibility);
    return () => window.removeEventListener(CLI_RUNTIME_VISIBILITY_EVENT, handleCliRuntimeVisibility);
  }, [auth?.isAuthenticated]);

  useEffect(() => {
    if (!pendingBrowserHandoffPaneId) return;
    const pendingPane = panes.find((pane) => pane.id === pendingBrowserHandoffPaneId && (pane.mode === "BROWSER" || pane.mode === "YOUTUBE"));
    if (!pendingPane || pendingPane.isMinimized) {
      setPendingBrowserHandoffPaneId(null);
      return;
    }
    dispatchBrowserPaneAction(pendingBrowserHandoffPaneId, "handoff");
    setPendingBrowserHandoffPaneId(null);
  }, [panes, pendingBrowserHandoffPaneId]);
  const userNavigableRooms = useMemo(() => {
    if (!isAdminMode || adminRoomFilterMode === "mine") {
      return rooms.filter((r) => !r.ownerUserId || r.ownerUserId === auth?.user?.id);
    }
    if (adminRoomFilterMode === "user" && adminSelectedUserId) {
      return rooms.filter((r) => r.ownerUserId === adminSelectedUserId);
    }
    return rooms;
  }, [rooms, isAdminMode, adminRoomFilterMode, adminSelectedUserId, auth?.user?.id]);
  const activeRoomIndex = useMemo(
    () => (activeRoom ? userNavigableRooms.findIndex((room) => room.id === activeRoom.id) : -1),
    [activeRoom, userNavigableRooms]
  );
  const previousRoom = activeRoomIndex > 0 ? userNavigableRooms[activeRoomIndex - 1] ?? null : null;
  const nextRoom = activeRoomIndex >= 0 && activeRoomIndex < userNavigableRooms.length - 1 ? userNavigableRooms[activeRoomIndex + 1] ?? null : null;
  useEffect(() => {
    setIsRoomRenameOpen(false);
    setRoomRenamePending(false);
    setRoomRenameError(null);
    setRoomNameDraft(activeRoom?.name ?? "");
    setIsPaneLayoutMenuOpen(false);
    setPaneLayoutError(null);
    setIsPaneSpanAllMenuOpen(false);
    setPaneSpanAllError(null);
  }, [activeRoom?.id, activeRoom?.name]);
  useEffect(() => {
    if (workspaceNavigationDetail !== "rename-room") return;
    setRoomNameDraft(activeRoom?.name ?? "");
    setRoomRenameError(null);
  }, [workspaceNavigationDetail, activeRoom?.id, activeRoom?.name]);
  const activeRoomExtraSlots = activeRoom ? (roomExtraEmptySlots[activeRoom.id] ?? 0) : 0;
  const effectiveVisiblePaneCountForAuto = useMemo(() => {
    if (visiblePanes.length < 1) return 0;
    if (activeRoomExtraSlots <= 0) return visiblePanes.length;
    return Math.min(16, visiblePanes.length + activeRoomExtraSlots);
  }, [visiblePanes.length, activeRoomExtraSlots]);

  const paneDensity = useMemo(
    () => paneDensityFor(shellMode, effectiveVisiblePaneCountForAuto),
    [shellMode, effectiveVisiblePaneCountForAuto]
  );
  const automaticPaneGridColumnCount = useMemo(
    () =>
      resolvePaneGridColumnCount({
        shellMode,
        paneDensity,
        containerWidth: paneGridWidth,
        paneLayoutColumns: null,
        visiblePaneCount: effectiveVisiblePaneCountForAuto,
        forceTabletTwoColumns: uiTheme !== "classic"
      }),
    [paneDensity, paneGridWidth, shellMode, uiTheme, effectiveVisiblePaneCountForAuto]
  );
  const paneGridColumnCount = useMemo(
    () =>
      resolvePaneGridColumnCount({
        shellMode,
        paneDensity,
        containerWidth: paneGridWidth,
        paneLayoutColumns: activeRoom?.paneLayoutColumns ?? null,
        visiblePaneCount: effectiveVisiblePaneCountForAuto,
        forceTabletTwoColumns: uiTheme !== "classic"
      }),
    [activeRoom?.paneLayoutColumns, paneDensity, paneGridWidth, shellMode, uiTheme, effectiveVisiblePaneCountForAuto]
  );
  if (previousPaneGridColumnCountRef.current !== paneGridColumnCount) {
    previousPaneGridColumnCountRef.current = paneGridColumnCount;
    paneColumnAnchorStartsRef.current = new Map();
  } else {
    const paneIds = new Set(visiblePanes.map((pane) => pane.id));
    for (const paneId of Array.from(paneColumnAnchorStartsRef.current.keys())) {
      if (!paneIds.has(paneId)) {
        paneColumnAnchorStartsRef.current.delete(paneId);
      }
    }
  }
  const paneGridPlacements = useMemo(
    () => resolvePaneGridPlacements(visiblePanes, paneGridColumnCount, paneColumnAnchorStartsRef.current),
    [paneGridColumnCount, visiblePanes]
  );
  const activeRoomEmptySlotsMetrics = useMemo(() => {
    if (!activeRoom) return null;
    const { minCount, maxCount, targetEmptySlots } = calculatePaneGridBaseRows({
      placements: paneGridPlacements,
      visiblePaneCount: visiblePanes.length,
      columnCount: paneGridColumnCount,
      targetEmptySlots: roomExtraEmptySlots[activeRoom.id]
    });
    return {
      count: targetEmptySlots,
      min: minCount,
      max: maxCount,
      disabledReason: targetEmptySlots >= maxCount
        ? (targetEmptySlots >= 6 ? "Maximum empty slots reached (6)" : "Room is at maximum capacity (16)")
        : undefined,
      onIncrement: () => {
        if (targetEmptySlots < maxCount) {
          updateRoomExtraEmptySlots(activeRoom.id, targetEmptySlots + 1, true);
        }
      },
      onDecrement: () => {
        if (targetEmptySlots > minCount) {
          const nextVal = targetEmptySlots - 1;
          updateRoomExtraEmptySlots(activeRoom.id, nextVal, true);
          if (nextVal === 0) {
            for (const [paneId, anchor] of Array.from(paneColumnAnchorStartsRef.current.entries())) {
              if (typeof anchor === "object" && anchor.rowIndex !== undefined) {
                paneColumnAnchorStartsRef.current.delete(paneId);
              }
            }
          }
        }
      }
    };
  }, [activeRoom, paneGridColumnCount, paneGridPlacements, roomExtraEmptySlots, updateRoomExtraEmptySlots, visiblePanes.length]);
  const effectiveLayoutPaneCount = useMemo(() => {
    if (visiblePanes.length < 1) return 0;
    const emptyCount = activeRoomEmptySlotsMetrics?.count ?? 0;
    return Math.min(16, visiblePanes.length + emptyCount);
  }, [visiblePanes.length, activeRoomEmptySlotsMetrics?.count]);
  const layoutAutomaticPaneGridColumnCount = useMemo(
    () =>
      resolvePaneGridColumnCount({
        shellMode,
        paneDensity: paneDensityFor(shellMode, effectiveLayoutPaneCount),
        containerWidth: paneGridWidth,
        paneLayoutColumns: null,
        visiblePaneCount: effectiveLayoutPaneCount,
        forceTabletTwoColumns: uiTheme !== "classic"
      }),
    [effectiveLayoutPaneCount, paneGridWidth, shellMode, uiTheme]
  );
  const agentNumberByPaneId = useMemo(() => new Map(panes.map((pane, index) => [pane.id, index + 1])), [panes]);
  const isCompactShell = shellMode !== "desktop";
  const isSideSurfaceOpen = isCompactShell ? isCompactSideSurfaceOpen : isDesktopSideSurfaceOpen;
  const activeSideSurfaceLabel = sideSurfaceMeta[activeSideSurface].surfaceLabel;
  const activeSideSurfaceDockTitle = useMemo(() => {
    const raw = sideSurfaceMeta[activeSideSurface]?.surfaceLabel || activeSideSurface;
    return raw.toLowerCase().endsWith("dock") ? raw : `${raw} dock`;
  }, [activeSideSurface]);
  const activeSideSurfaceCloseLabel = `Close ${sideSurfaceMeta[activeSideSurface].label}`;
  const showInlineSideSurface = !isCompactShell && isDesktopSideSurfaceOpen;
  const showOverlaySideSurface = isCompactShell && isCompactSideSurfaceOpen;
  useEffect(() => {
    const handleLiveStatus = (event: Event) => {
      const detail = (event as CustomEvent<{ paneId?: string; rail?: boolean; status?: typeof liveRailStatus }>).detail;
      if (detail.rail && detail.status) {
        setLiveRailStatus(detail.status);
        return;
      }
      const livePane = panes.find((pane) => pane.id === detail?.paneId && pane.mode === "LIVE");
      if (livePane && detail.status) setLiveRailStatus(detail.status);
    };
    window.addEventListener("space-live-pane-status", handleLiveStatus);
    return () => window.removeEventListener("space-live-pane-status", handleLiveStatus);
  }, [panes]);

  useEffect(() => {
    const handlePaneControlAction = async (event: Event) => {
      const customEvent = event as CustomEvent<{
        action: "minimize" | "maximize" | "restore" | "close" | "refresh";
        paneId?: string;
        paneIds?: string[];
        mode?: string;
      }>;
      const detail = customEvent.detail;
      if (!detail?.action) return;

      const currentPanes = panesRef.current || panes;
      let targetPanes: Pane[] = [];

      if (detail.paneId) {
        const found = currentPanes.find((p) => p.id === detail.paneId);
        if (found) targetPanes = [found];
      } else if (detail.paneIds && detail.paneIds.length > 0) {
        targetPanes = currentPanes.filter((p) => detail.paneIds!.includes(p.id));
      } else if (detail.mode) {
        targetPanes = currentPanes.filter(
          (p) => p.mode !== "LIVE" && String(p.mode).toUpperCase() === detail.mode!.toUpperCase()
        );
      } else {
        const nonLive = currentPanes.filter((p) => p.mode !== "LIVE");
        const last = nonLive[nonLive.length - 1];
        if (last) targetPanes = [last];
      }

      if (detail.action === "minimize") {
        for (const p of targetPanes) {
          await minimizePane(p);
        }
      } else if (detail.action === "maximize") {
        for (const p of targetPanes) {
          if (!p.isMaximized) {
            await toggleMaximize(p);
          }
        }
      } else if (detail.action === "restore") {
        if (targetPanes.length > 0) {
          for (const p of targetPanes) {
            await restorePane(p);
          }
        } else {
          await restoreAllPanes();
        }
      } else if (detail.action === "close") {
        for (const p of targetPanes) {
          await closePane(p.id);
        }
      } else if (detail.action === "refresh") {
        if (selectedRoomId) {
          try {
            const reconciled = await api.panes(selectedRoomId);
            setPanes([...reconciled.data]);
          } catch {}
        }
      }
    };

    window.addEventListener("space-pane-control-action", handlePaneControlAction);
    return () => window.removeEventListener("space-pane-control-action", handlePaneControlAction);
  }, [panes, selectedRoomId]);
  useRailOrder(collapsedToolbarRef, Boolean(auth?.isAuthenticated && setupStatus) && appView === "workspace" && !(shellMode === "mobile" && isMobilePaneFocusMode && activePane) && isRoomToolbarHidden && !showOverlaySideSurface && !systemAnalyticsTab);
  useLayoutEffect(() => {
    const element = collapsedToolbarRef.current;
    if (!element) return;
    const shell = element.closest<HTMLElement>(".space-shell");
    if (!shell) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      if (rect.height > 0) {
        shell.style.setProperty("--room-toolbar-collapsed-height", `${rect.height}px`);
      }
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      shell.style.removeProperty("--room-toolbar-collapsed-height");
    };
  }, [isRoomToolbarHidden, showOverlaySideSurface, isMemoryWorkspaceOpen]);
  useEffect(() => {
    if (!isRoomToolbarHidden) setLowerRailVisibilityMenu(null);
  }, [isRoomToolbarHidden]);
  useEffect(() => {
    if (!auth?.isAuthenticated || !isSideSurfaceOpen) return;
    if (activeSideSurface === "settings") {
      void loadSettingsSurfaceData().catch(() => undefined);
    } else if (activeSideSurface === "health") {
      void loadHealthSurfaceData().catch(() => undefined);
    }
  }, [activeSideSurface, auth?.isAuthenticated, isSideSurfaceOpen]);
  const isRoomsSurfaceVisible = Boolean(auth?.isAuthenticated)
    && appView === "workspace"
    && !isMemoryWorkspaceOpen
    && systemAnalyticsTab === null
    && activeSideSurface === "rooms"
    && isSideSurfaceOpen;

  useEffect(() => {
    if (!isRoomsSurfaceVisible) return;
    let disposed = false;
    let requestPending = false;

    void requestRoomCatalogRefreshRef.current().catch(() => {
      // Keep the last successful room catalog visible through temporary API failures.
    });

    async function refreshRoomCliActivity() {
      if (requestPending) return;
      requestPending = true;
      try {
        const payload = await api.roomCliActivity();
        if (disposed) return;
        setRoomCliActivityCounts(Object.fromEntries(
          payload.data.map((activity) => [activity.roomId, activity.runningCliCount])
        ));
        setRoomCliRuntimeIds(Object.fromEntries(
          payload.data.map((activity) => [
            activity.roomId,
            (activity as typeof activity & { runtimeIds?: string[] }).runtimeIds ?? []
          ])
        ));
      } catch {
        // Keep the last successful sample through temporary API failures.
      } finally {
        requestPending = false;
      }
    }

    void refreshRoomCliActivity();
    const interval = window.setInterval(() => {
      void refreshRoomCliActivity();
    }, ROOM_CLI_ACTIVITY_POLL_INTERVAL_MS);
    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [isRoomsSurfaceVisible]);

  useEffect(() => {
    if (!showOverlaySideSurface) return;
    const trigger = compactSideSurfaceTriggerRef.current;
    const drawer = compactSideSurfaceRef.current;
    const focusableSelector = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';
    const isJSDOM = /\bjsdom\b/i.test(navigator.userAgent);
    const focusableElements = () => Array.from(drawer?.querySelectorAll<HTMLElement>(focusableSelector) ?? [])
      .filter((element) => isJSDOM || element.getClientRects().length > 0);
    window.requestAnimationFrame(() => focusableElements()[0]?.focus());
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeCompactSideSurface();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = focusableElements();
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      if (event.shiftKey && (document.activeElement === first || !drawer?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !drawer?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      if (trigger?.isConnected) window.requestAnimationFrame(() => trigger.focus());
    };
  }, [showOverlaySideSurface]);

  async function growPaneColumnSpan(pane: Pane) {
    if (shellMode === "mobile") return;
    const placement = paneGridPlacements.get(pane.id);
    if (!placement?.canGrow) return;
    await updatePaneColumnSpan(pane, (pane.columnSpan ?? 1) + 1, placement.columnStart);
  }

  async function resetPaneColumnSpan(pane: Pane) {
    if (shellMode === "mobile" || (pane.columnSpan ?? 1) <= 1) return;
    const placement = paneGridPlacements.get(pane.id);
    await updatePaneColumnSpan(pane, 1, placement?.columnStart);
  }

  async function togglePaneColumnSpan(pane: Pane) {
    if (shellMode === "mobile" || pane.isMaximized) return;
    if ((pane.columnSpan ?? 1) > 1) {
      const placement = paneGridPlacements.get(pane.id);
      await updatePaneColumnSpan(pane, 1, placement?.columnStart);
      return;
    }
    const placement = paneGridPlacements.get(pane.id);
    if (!placement?.canGrow) return;
    await updatePaneColumnSpan(pane, 2, placement.columnStart);
  }

  function sideSurfaceToggleLabel(surface: SideSurface) {
    const verb = isSideSurfaceOpen && activeSideSurface === surface
      ? (isCompactShell ? "Close" : "Hide")
      : (isCompactShell || surface === "agent-files" ? "Open" : "Show");
    return `${verb} ${sideSurfaceMeta[surface].label}`;
  }

  function closeCompactSideSurface() {
    setIsCompactSideSurfaceOpen(false);
  }

  useEffect(() => {
    if (auth?.user?.role === "ADMIN" && activeSideSurface === "health" && isSideSurfaceOpen) {
      setIsDesktopSideSurfaceOpen(false);
      setIsCompactSideSurfaceOpen(false);
      openSystemHealth();
    }
  }, [auth?.user?.role, activeSideSurface, isSideSurfaceOpen]);

  function toggleSideSurface(surface: SideSurface) {
    if (surface === "health" && auth?.user?.role === "ADMIN") { openSystemHealth(); return; }
    if (isCompactShell) {
      if (activeSideSurface === surface && isCompactSideSurfaceOpen) {
        setIsCompactSideSurfaceOpen(false);
        return;
      }
      if (document.activeElement instanceof HTMLElement) compactSideSurfaceTriggerRef.current = document.activeElement;
      setActiveSideSurface(surface);
      setIsCompactSideSurfaceOpen(true);
      return;
    }
    if (activeSideSurface !== surface) {
      setActiveSideSurface(surface);
      setIsDesktopSideSurfaceOpen(true);
      return;
    }
    setIsDesktopSideSurfaceOpen((current) => !current);
  }

  const dockOrder: SideSurface[] = ["rooms", "room-agent", "shared-chat", "media", "streaming", "agent-files", "clipboard", "tasks", "links", "settings", "cli", "agent-sessions"];
  const availableDocks = dockOrder.filter((surface) =>
    surface !== "streaming" || auth?.user?.role === "ADMIN"
  );

  function navigateDock(direction: "prev" | "next") {
    const currentIndex = availableDocks.indexOf(activeSideSurface);
    const offset = direction === "next" ? 1 : -1;
    const nextIndex = (currentIndex + offset + availableDocks.length) % availableDocks.length;
    const nextSurface = availableDocks[nextIndex];
    if (!nextSurface) return;
    setActiveSideSurface(nextSurface);
    if (isCompactShell) {
      setIsCompactSideSurfaceOpen(true);
    } else {
      setIsDesktopSideSurfaceOpen(true);
    }
  }

  function openSettingsSurface() {
    setIsCliLauncherOpen(false);
    setActiveSideSurface("settings");
    if (isCompactShell) {
      setIsCompactSideSurfaceOpen(true);
    } else {
      setIsDesktopSideSurfaceOpen(true);
    }
  }

  function manageLinks() {
    setIsQuickLinksOpen(false);
    setActiveSideSurface("links");
    if (isCompactShell) setIsCompactSideSurfaceOpen(true);
    else setIsDesktopSideSurfaceOpen(true);
  }

  function isYouTubeUrl(url: string): boolean {
    try {
      const host = new URL(url).hostname.replace(/^www\./, "");
      return host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be";
    } catch {
      return false;
    }
  }

  function openUserLink(link: UserLink) {
    setIsQuickLinksOpen(false);
    // YouTube links: route to the YouTube pane (existing or new)
    if (isYouTubeUrl(link.url)) {
      const existingYouTubePane = panesRef.current.find(
        (pane) => pane.mode === "YOUTUBE" && !pane.isMinimized && !pane.isClosed,
      );
      if (existingYouTubePane) {
        window.dispatchEvent(
          new CustomEvent("space-play-youtube-url", {
            detail: { paneId: existingYouTubePane.id, url: link.url, title: link.title },
          }),
        );
        setSelectedPaneId(existingYouTubePane.id);
      } else {
        void addPane("YOUTUBE", link.url);
      }
      return;
    }
    if (link.openMode === "NEW_TAB") {
      const opened = runtime.platform.openLink(link.url, "_blank", "noopener,noreferrer");
      if (opened) opened.opener = null;
      return;
    }
    setActiveUserLink(link);
  }

  function toggleCliFloats() {
    setCliFloatsHidden((current) => {
      const next = !current;
      try {
        runtime.platform.localStorage.setItem(CLI_FLOATS_HIDDEN_STORAGE_KEY, String(next));
      } catch {
        // Best effort only.
      }
      return next;
    });
  }

  function toggleMaskSensitiveData() {
    setMaskSensitiveData((current) => {
      const next = !current;
      try {
        runtime.platform.localStorage.setItem(SPACE_SENSITIVE_DATA_MASKED_STORAGE_KEY, String(next));
      } catch {
        // Best effort only.
      }
      return next;
    });
  }

  function openServerRestartDialog() {
    setServerRestartError(null);
    setServerRestartMessage(null);
    setIsServerRestartDialogOpen(true);
  }

  function openCliRuntimeRestartAllDialog() {
    setCliRuntimeRestartAllError(null);
    setCliRuntimeRestartAllMessage(null);
    setIsCliRuntimeRestartAllDialogOpen(true);
  }

  function closeCliRuntimeRestartAllDialog() {
    if (cliRuntimeRestartAllPending) return;
    setIsCliRuntimeRestartAllDialogOpen(false);
    window.requestAnimationFrame(() => serverActionsButtonRef.current?.focus());
  }

  async function confirmCliRuntimeRestartAll() {
    if (cliRuntimeRestartAllPending) return;
    setCliRuntimeRestartAllPending(true);
    setCliRuntimeRestartAllError(null);
    setCliRuntimeRestartAllMessage("Restarting every CLI runtime session...");
    try {
      const result = await api.cliRuntimeRestartAll();
      const restarted = result.restartedSessionIds.length;
      const failed = result.failedSessionIds.length;
      setCliRuntimeRestartAllMessage(
        failed > 0
          ? `Restart requested: ${restarted} sessions restarted across ${result.requestedRuntimes.length} runtimes, ${failed} failed.`
          : `Restart requested: ${restarted} sessions restarted across ${result.requestedRuntimes.length} runtimes.`
      );
    } catch (err) {
      setCliRuntimeRestartAllMessage(null);
      setCliRuntimeRestartAllError(err instanceof Error ? err.message : "CLI restart-all failed.");
    } finally {
      setCliRuntimeRestartAllPending(false);
    }
  }

  function closeServerRestartDialog() {
    if (serverRestartPending) return;
    setIsServerRestartDialogOpen(false);
    window.requestAnimationFrame(() => serverActionsButtonRef.current?.focus());
  }

  async function waitForServerRestart(previousApiStartedAt: string) {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      try {
        const nextReady = await api.readyz();
        setReadiness(nextReady);
        if (nextReady.ok && nextReady.apiStartedAt && nextReady.apiStartedAt !== previousApiStartedAt) return;
      } catch {
        // The API is expected to be briefly unavailable while the core services restart.
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
    }
    throw new Error("Timed out waiting for Space to become ready after restart.");
  }

  async function confirmServerRestart() {
    if (serverRestartPending) return;
    setServerRestartPending(true);
    setServerRestartError(null);
    setServerRestartMessage("Requesting server restart...");
    try {
      const accepted = await api.restartCoreServices();
      if (getSpaceRuntimeKind() === "demo") {
        setServerRestartMessage(DEMO_LOCAL_REPLY);
        return;
      }
      setServerRestartMessage("Restart request accepted. Waiting for Space to return...");
      await waitForServerRestart(accepted.apiStartedAt);
      try {
        setCodexEnvironmentSummary(await api.codexEnvironment());
      } catch {
        // Host metrics are refreshed by the existing environment poll if this immediate read races the restart.
      }
      setServerRestartMessage("Server restarted and ready.");
    } catch (restartError) {
      const message = restartError instanceof Error ? restartError.message : "Server restart failed.";
      setServerRestartError(message);
      setServerRestartMessage(null);
    } finally {
      setServerRestartPending(false);
    }
  }

  async function refreshToolbarSystemState() {
    const [environmentResult, providerSettingsResult, runtimeSettingsResult] = await Promise.allSettled([
      api.codexEnvironment(),
      api.providerSettings(),
      api.cliRuntimeSettings()
    ]);
    if (environmentResult.status === "fulfilled") setCodexEnvironmentSummary(environmentResult.value);
    if (providerSettingsResult.status === "fulfilled") setProviderSettings(providerSettingsResult.value);
    if (runtimeSettingsResult.status === "fulfilled") setCliRuntimeSettings(runtimeSettingsResult.value);
  }

  function closePaneLayoutMenu(restoreFocus = true) {
    setIsPaneLayoutMenuOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => paneLayoutButtonRef.current?.focus());
    }
  }

  async function applyPaneLayoutPreset(
    paneLayoutColumns?: Room["paneLayoutColumns"],
    paneLayoutHeight?: Room["paneLayoutHeight"],
    keepMenuOpen = false
  ) {
    if (!activeRoom) return;
    const sequence = ++paneLayoutSequenceRef.current;
    const previousRoom = activeRoom;
    const isPresetSelection = paneLayoutColumns !== undefined;
    const nextColumns = isPresetSelection ? paneLayoutColumns : activeRoom.paneLayoutColumns;
    const nextHeight = isPresetSelection ? 1 : (paneLayoutHeight !== undefined ? paneLayoutHeight : (activeRoom.paneLayoutHeight ?? 1));
    emitAppDiagnosticsPerformance({
      category: "PERFORMANCE",
      metric: "PANE_LAYOUT",
      phase: "LAYOUT_PRESET",
      roomId: activeRoom.id,
      value: nextColumns ?? -1
    });
    // Optimistic: apply the layout locally in 0ms so panes resize instantly
    setRooms((current) =>
      sortRoomsByOrder(
        current.map((room) =>
          room.id === activeRoom.id
            ? { ...room, paneLayoutColumns: nextColumns, paneLayoutHeight: nextHeight }
            : room
        )
      )
    );
    if (isPresetSelection) {
      setPanes((current) =>
        current.map((pane) =>
          pane.roomId === activeRoom.id && (pane.columnSpan !== 1 || pane.isMaximized)
            ? { ...pane, columnSpan: 1, isMaximized: false }
            : pane
        )
      );
    }
    if (!keepMenuOpen) {
      closePaneLayoutMenu();
      setIsCollapsedPaneLayoutMenuOpen(false);
    }
    setPaneLayoutError(null);
    try {
      const payload: { paneLayoutColumns?: Room["paneLayoutColumns"]; paneLayoutHeight?: Room["paneLayoutHeight"] } = {};
      if (paneLayoutColumns !== undefined) {
        payload.paneLayoutColumns = paneLayoutColumns;
        payload.paneLayoutHeight = 1;
      } else if (paneLayoutHeight !== undefined) {
        payload.paneLayoutHeight = paneLayoutHeight;
      }
      const result = await api.updateRoomPaneLayout(activeRoom.id, payload);
      if (sequence !== paneLayoutSequenceRef.current) return;
      paneColumnAnchorStartsRef.current = new Map();
      setRooms((current) =>
        sortRoomsByOrder(current.map((room) => (room.id === result.room.id ? result.room : room)))
      );
      setPanes([...result.panes]);
      setSelectedPaneId((current) =>
        result.panes.some((pane) => pane.id === current)
          ? current
          : result.panes.find((pane) => !pane.isMinimized)?.id ?? null
      );
      setPaneLayoutPending(false);
      emitAppDiagnosticsPerformance({
        category: "PERFORMANCE",
        metric: "PANE_LAYOUT",
        phase: "LAYOUT_APPLIED",
        roomId: activeRoom.id,
        value: nextColumns ?? -1
      });
      void refreshRoomEvents(activeRoom.id).catch(() => {});
    } catch (layoutError) {
      if (sequence !== paneLayoutSequenceRef.current) return;
      setRooms((current) =>
        sortRoomsByOrder(current.map((room) => (room.id === previousRoom.id ? previousRoom : room)))
      );
      setPaneLayoutError(layoutError instanceof Error ? layoutError.message : "Pane layout update failed");
      setPaneLayoutPending(false);
    }
  }

  async function rotateVpnCityFromToolbar() {
    if (vpnCityPending || !toolbarVpnRoute) return;
    setVpnCityPending(true);
    setVpnCityNotice(null);
    const providerLabel = toolbarVpnRoute === "nord" ? "NordVPN" : "Mullvad";
    try {
      const connection = toolbarVpnRoute === "nord"
        ? await api.rotateCliNordCity()
        : await api.rotateCliMullvadCity();
      setVpnCityNotice(connection.relay
        ? `${providerLabel} changed to ${connection.relay.cityName}, ${connection.relay.countryName} (${connection.egressIpv4 ?? "public IP verifying"}).`
        : `${providerLabel} city changed and the new egress was verified.`);
    } catch {
      setVpnCityNotice(`${providerLabel} city could not be changed.`);
    } finally {
      setVpnCityPending(false);
    }
  }

  async function applyPaneSpanToAll(columnSpan: number) {
    if (!activeRoom) return;
    const sequence = ++paneSpanSequenceRef.current;
    const targets = visiblePanes.filter((pane) => !activeRoom || pane.roomId === activeRoom.id || !pane.roomId);
    const resolvedTargets = targets.length > 0 ? targets : visiblePanes;
    if (resolvedTargets.length === 0) return;
    const nextColumnSpan = Math.max(1, Math.min(MAX_PANE_COLUMN_SPAN, columnSpan));
    const previousPanes = panes;
    paneColumnAnchorStartsRef.current = new Map();
    // Optimistic: update all pane widths locally in 0ms
    setPanes((current) =>
      current.map((pane) =>
        resolvedTargets.some((target) => target.id === pane.id)
          ? { ...pane, columnSpan: nextColumnSpan }
          : pane
      )
    );
    setPaneSpanAllError(null);
    try {
      const results = await Promise.allSettled(
        resolvedTargets.map((pane) => {
          if ((pane.columnSpan ?? 1) === nextColumnSpan) return Promise.resolve(pane);
          return api.updatePane(pane.id, { columnSpan: nextColumnSpan });
        })
      );
      if (sequence !== paneSpanSequenceRef.current) return;
      const updatedPanes: Pane[] = [];
      let failed = 0;
      results.forEach((result, index) => {
        const pane = resolvedTargets[index]!;
        if (result.status === "fulfilled") {
          updatedPanes.push(result.value);
        } else {
          failed += 1;
          updatedPanes.push(pane);
        }
      });
      setPanes((current) => current.map((item) => updatedPanes.find((pane) => pane.id === item.id) ?? item));
      if (failed > 0) {
        setPaneSpanAllError(`${failed} pane${failed === 1 ? "" : "s"} could not be updated.`);
      } else {
        closePaneSpanAllMenu();
      }
      void refreshRoomEvents(activeRoom.id).catch(() => {});
    } catch (spanError) {
      if (sequence !== paneSpanSequenceRef.current) return;
      setPanes(previousPanes);
      setPaneSpanAllError(spanError instanceof Error ? spanError.message : "Pane width update failed");
    } finally {
      if (sequence === paneSpanSequenceRef.current) {
        setPaneSpanAllPending(false);
      }
    }
  }

  function commonPaneColumnSpan(panes: Pane[]): number | null {
    const first = panes[0]?.columnSpan ?? 1;
    return panes.every((pane) => (pane.columnSpan ?? 1) === first) ? first : null;
  }

  function closePaneSpanAllMenu(restoreFocus = true) {
    setIsPaneSpanAllMenuOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => paneSpanAllButtonRef.current?.focus());
    }
  }

  const roomToolbarActions = useMemo<IconToolbarAction[]>(
    () => {
      const actions: IconToolbarAction[] = [
      ...(Object.entries(sideSurfaceMeta) as Array<[SideSurface, (typeof sideSurfaceMeta)[SideSurface]]>)
        .filter(([surface]) => surface !== "streaming" || auth?.user?.role === "ADMIN")
        .map(([surface, meta]) => {
          const label = sideSurfaceToggleLabel(surface);
          return {
            id: `surface-${surface}`,
            label,
            title: label,
            ariaLabel: label,
            icon: meta.icon,
            onClick: () => toggleSideSurface(surface),
            ariaPressed: isSideSurfaceOpen && activeSideSurface === surface,
            className: "toolbar-surface-toggle"
          };
        }),
      {
        id: "memory-workspace",
        label: "Open memory workspace",
        title: "Open memory workspace",
        ariaLabel: "Open memory workspace",
        icon: Network,
        onClick: () => {
          setSystemAnalyticsTab(null);
          setIsMemoryWorkspaceOpen(true);
        },
        ariaExpanded: isMemoryWorkspaceOpen
      },
      {
        id: "quick-links",
        label: "Quick Links",
        title: "Quick Links",
        ariaLabel: "Quick Links",
        icon: Star,
        onClick: () => {
          setIsVibeMusicOpen(false);
          setIsQuickLinksOpen((current) => !current);
        },
        ariaExpanded: isQuickLinksOpen,
        ariaHasPopup: "dialog"
      },
      {
        id: "sticky-note",
        label: "Sticky note",
        title: "Sticky note",
        ariaLabel: "Sticky note",
        icon: StickyNote,
        onClick: () => {
          setIsThemeMenuOpen(false);
          setIsPaneLayoutMenuOpen(false);
          setIsCollapsedPaneLayoutMenuOpen(false);
          setIsPaneSpanAllMenuOpen(false);
          setIsWorkspaceTextSizePickerOpen(false);
          setIsVibeMusicOpen(false);
          setLowerRailVisibilityMenu(null);
          openStickyNote();
        }
      },
      {
        id: "widget-clock",
        label: "Clock widget",
        title: "Float Clock widget",
        ariaLabel: "Clock widget",
        icon: Clock3,
        ariaPressed: desktopWidgets.isWidgetEnabled("clock"),
        onClick: () => {
          desktopWidgets.toggleWidget("clock");
        }
      },
      {
        id: "widget-countdown-timer",
        label: "Countdown timer",
        title: "Float Countdown Timer widget",
        ariaLabel: "Countdown timer",
        icon: Timer,
        ariaPressed: desktopWidgets.isWidgetEnabled("countdown-timer"),
        onClick: () => {
          desktopWidgets.toggleWidget("countdown-timer");
        }
      },
      {
        id: "widget-pushup-reminder",
        label: "Push-up reminder",
        title: "Float Push-up Reminder widget",
        ariaLabel: "Push-up reminder",
        icon: Dumbbell,
        ariaPressed: desktopWidgets.isWidgetEnabled("pushup-reminder"),
        onClick: () => {
          desktopWidgets.toggleWidget("pushup-reminder");
        }
      },
      {
        id: "widget-spaceapp-promo",
        label: "SpaceApp.dev promo",
        title: "Float SpaceApp.dev promo widget",
        ariaLabel: "SpaceApp.dev promo",
        icon: Rocket,
        ariaPressed: desktopWidgets.isWidgetEnabled("spaceapp-promo"),
        onClick: () => {
          desktopWidgets.toggleWidget("spaceapp-promo");
        }
      },
      {
        id: "widget-streaming-metrics",
        label: "Streaming metrics",
        title: "Float Streaming Metrics widget",
        ariaLabel: "Streaming metrics widget",
        icon: Radio,
        ariaPressed: desktopWidgets.isWidgetEnabled("streaming-metrics"),
        onClick: () => { desktopWidgets.toggleWidget("streaming-metrics"); }
      },
      {
        id: "widget-ai-quota",
        label: "AI Quota monitor",
        title: "Float AI Quota Monitor (Codex, Gemini, Claude)",
        ariaLabel: "AI Quota monitor",
        icon: Gauge,
        ariaPressed: desktopWidgets.isWidgetEnabled("ai-quota"),
        onClick: () => {
          desktopWidgets.toggleWidget("ai-quota");
        }
      },
      {
        id: "pane-layout",
        label: "Pane layout",
        title: "Pane layout",
        ariaLabel: "Pane layout",
        icon: PanelsTopLeft,
        onClick: () => {
          setPaneLayoutError(null);
          if (isRoomToolbarHidden) {
            setIsCollapsedPaneLayoutMenuOpen((current) => !current);
          } else {
            setIsPaneLayoutMenuOpen((current) => !current);
          }
        },
        ariaControls: PANE_LAYOUT_MENU_ID,
        ariaExpanded: isPaneLayoutMenuOpen,
        ariaHasPopup: "menu",
        disabled: !activeRoom || paneLayoutPending
      },
      {
        id: "theme",
        label: "Room theme",
        title: "Room theme",
        ariaLabel: "Room theme",
        icon: Palette,
        onClick: () => setIsThemeMenuOpen((current) => !current),
        ariaControls: ROOM_THEME_MENU_ID,
        ariaExpanded: isThemeMenuOpen,
        ariaHasPopup: "menu",
        disabled: !activeRoom
      },
      {
        id: "category-color-filter",
        label: activeRoomCategoryFilter
          ? `Filter panes by color: ${activeRoomCategoryFilter}`
          : "Filter panes by color",
        title: activeRoomCategoryFilter
          ? `Filter panes by color: ${activeRoomCategoryFilter}. Scroll over the icon to cycle colors.`
          : "Filter panes by color. Scroll over the icon to cycle colors.",
        ariaLabel: activeRoomCategoryFilter
          ? `Color filter: ${activeRoomCategoryFilter}`
          : "Color filter: off",
        icon: ListFilter,
        onClick: () => {
          if (activeRoom) cycleRoomCategoryColor(activeRoom.id, 1);
        },
        onWheel: (event) => {
          event.preventDefault();
          if (activeRoom) cycleRoomCategoryColor(activeRoom.id, event.deltaY);
        },
        ariaPressed: activeRoomCategoryFilter !== null,
        hideable: true,
        disabled: !activeRoom || activeRoomCategoryColors.length === 0,
        disabledReason: !activeRoom ? "Choose a room first" : "No pane colors assigned"
      },
      ...(auth?.user?.role === "ADMIN" ? [{
        id: "agents-dashboard",
        label: "Agents Dashboard",
        title: agentsDashboardSummary?.loaded
          ? `Agents Dashboard · ${agentsDashboardSummary.total} agents (${agentsDashboardSummary.working} working, ${agentsDashboardSummary.waiting} waiting, ${agentsDashboardSummary.done} done)`
          : "Agents Dashboard",
        ariaLabel: "Open agents dashboard",
        icon: LayoutDashboard,
        onClick: () => setIsAgentsDashboardOpen(true),
        hideable: true
      }, {
        id: "system-resources",
        label: "System resources",
        title: "Live system resources, CLI sessions, memory & CPU analysis",
        ariaLabel: "System resources",
        icon: Activity,
        onClick: () => openSystemResources(),
        hideable: true
      }, {
        id: "resources",
        label: "Resources",
        title: "Resources & account quotas",
        ariaLabel: "Resources",
        icon: Activity,
        onClick: () => openSystemResources(),
        hideable: true
      }] : []),
      ...(auth?.user ? [{
        id: "resource-indicators",
        label: resourceIndicatorsVisible ? "Hide resource indicators" : "Show resource indicators",
        title: "Live resource values at the top right",
        ariaLabel: resourceIndicatorsVisible ? "Hide resource indicators" : "Show resource indicators",
        icon: Cpu,
        onClick: toggleResourceIndicators,
        ariaPressed: resourceIndicatorsVisible
      }] : []),
      {
        id: "cli-floats",
        label: cliFloatsHidden ? "Show CLI floats" : "Hide CLI floats",
        title: cliFloatsHidden ? "Show CLI floats" : "Hide CLI floats",
        ariaLabel: cliFloatsHidden ? "Show CLI floats" : "Hide CLI floats",
        icon: cliFloatsHidden ? Eye : EyeOff,
        onClick: toggleCliFloats,
        ariaPressed: cliFloatsHidden
      },
      {
        id: "sensitive-data",
        label: maskSensitiveData ? "Show sensitive data" : "Hide sensitive data",
        title: maskSensitiveData ? "Show sensitive data" : "Hide sensitive data",
        ariaLabel: maskSensitiveData ? "Show sensitive data" : "Hide sensitive data",
        icon: maskSensitiveData ? EyeOff : Eye,
        onClick: toggleMaskSensitiveData,
        ariaPressed: maskSensitiveData,
        hideable: false,
        dataSensitiveIgnore: true
      },
      {
        id: "debug-mode",
        label: isDebugModeActive ? "Turn off Debug (App diagnostics)" : "Turn on Debug (App diagnostics)",
        title: isDebugModeActive ? "Turn off Debug (App diagnostics)" : "Turn on Debug (App diagnostics)",
        ariaLabel: isDebugModeActive ? "Turn off Debug (App diagnostics)" : "Turn on Debug (App diagnostics)",
        icon: Activity,
        onClick: () => void toggleDebugMode(),
        ariaPressed: isDebugModeActive,
        disabled: debugModePending,
        hideable: true
      },
      {
        id: "font-down",
        label: "Workspace text size",
        title: `Workspace text size: ${terminalFontSize} px`,
        ariaLabel: "Workspace text size",
        icon: ALargeSmall,
        onClick: () => setIsWorkspaceTextSizePickerOpen((current) => !current),
        ariaControls: WORKSPACE_TEXT_SIZE_PICKER_ID,
        ariaExpanded: isWorkspaceTextSizePickerOpen,
        ariaHasPopup: "listbox",
        disabled: !activeRoom || !panes.some((pane) => pane.mode === "TERMINAL" || pane.mode === "CHAT"),
        disabledReason: !activeRoom ? "Choose a room first" : "Open a terminal or chat pane"
      },
      {
        id: "add-chat",
        label: "Add chat pane",
        title: isCodexEnabled ? "Add chat pane" : "Enable Codex in Settings",
        ariaLabel: "Add chat pane",
        icon: MessageSquare,
        onClick: toggleChatLauncher,
        ariaControls: CHAT_LAUNCHER_MENU_ID,
        ariaExpanded: isChatLauncherOpen,
        ariaHasPopup: shellMode === "mobile" ? "dialog" as const : "menu" as const,
        disabled: !isCodexEnabled || !selectedRoomId || panes.length >= 16
      },
      {
        id: "add-cli",
        label: "Add CLI pane",
        title: "Add CLI pane",
        ariaLabel: "Add CLI pane",
        icon: Terminal,
        onClick: toggleCliLauncher,
        ariaControls: CLI_LAUNCHER_MENU_ID,
        ariaExpanded: isCliLauncherOpen,
        ariaHasPopup: shellMode === "mobile" ? "dialog" as const : "menu" as const,
        disabled: !selectedRoomId || cliPaneCreationPending
      },
      ...(auth?.user?.role === "ADMIN"
        ? [{
            id: "add-root-admin-cli",
            label: "Add CLI ROOT",
            title: "Add CLI ROOT",
            ariaLabel: "Add CLI ROOT",
            icon: ShieldCheck,
            onClick: () => void addRootAdminPane(),
            disabled: !selectedRoomId || panes.length >= 16
          },
          {
            id: "server-restart",
            label: "Manage",
            title: "Manage",
            ariaLabel: "Manage",
            icon: ServerCog,
            onClick: () => openManage(),
            ariaControls: SERVER_ACTIONS_MENU_ID,
            ariaExpanded: isServerActionsMenuOpen,
            ariaHasPopup: shellMode === "mobile" ? "dialog" as const : "menu" as const,
            hideable: false
          }]
        : []),
      {
        id: "add-browser",
        label: "Add browser pane",
        title: "Add browser pane",
        ariaLabel: "Add browser pane",
        icon: Eye,
        onClick: () => addPane("BROWSER"),
        disabled: !selectedRoomId || panes.length >= 16
      },
      {
        id: "add-files",
        label: "File Manager",
        title: "Add File Manager pane",
        ariaLabel: "Add File Manager pane",
        icon: FolderPlus,
        onClick: () => {
          if (!activeRoom) return;
          void addFilesPane();
        },
        disabled: !activeRoom || panes.length >= 16
      },
      {
        id: "add-demos",
        label: "Demo Projects",
        title: "Add Demo Projects pane",
        ariaLabel: "Add Demo Projects pane",
        icon: Boxes,
        onClick: () => {
          if (!activeRoom) return;
          void addDemosPane();
        },
        disabled: !activeRoom || panes.length >= 16
      },
      {
        id: "add-youtube",
        label: "Add YouTube pane",
        title: "Add YouTube pane",
        ariaLabel: "Add YouTube pane",
        icon: Youtube,
        onClick: () => addPane("YOUTUBE"),
        disabled: !selectedRoomId || panes.length >= 16
      },
      {
        id: "add-vnc",
        label: "Add VNC pane",
        title: "Add VNC pane",
        ariaLabel: "Add VNC pane",
        icon: Monitor,
        onClick: () => addPane("VNC"),
        disabled: !selectedRoomId || panes.length >= 16
      },
      {
        id: "add-live",
        label: "Add Live audio pane",
        title: "Add Live audio pane",
        ariaLabel: "Add Live audio pane",
        icon: Mic,
        onClick: () => void addLivePane(),
        disabled: !selectedRoomId || panes.length >= 16
      },
      {
        id: "vpn-city",
        label: `Change ${toolbarVpnRoute === "nord" ? "NordVPN" : toolbarVpnRoute === "mullvad" ? "Mullvad" : "VPN"} city`,
        title: `Change ${toolbarVpnRoute === "nord" ? "NordVPN" : toolbarVpnRoute === "mullvad" ? "Mullvad" : "VPN"} city`,
        ariaLabel: `Change ${toolbarVpnRoute === "nord" ? "NordVPN" : toolbarVpnRoute === "mullvad" ? "Mullvad" : "VPN"} city`,
        icon: Globe,
        onClick: () => void rotateVpnCityFromToolbar(),
        disabled: vpnCityPending || !toolbarVpnRoute
      },
      {
        id: "reload-room",
        label: "Reload window",
        title: "Reload window",
        ariaLabel: "Reload window",
        icon: RefreshCw,
        onClick: () => void reloadRoomWindow(),
        disabled: false
      },
      {
        id: "browser-fullscreen",
        label: isBrowserFullscreen ? "Exit full screen" : "Full screen browser",
        title: isBrowserFullscreen ? "Exit full screen (F11)" : "Full screen browser (F11)",
        ariaLabel: isBrowserFullscreen ? "Exit full screen" : "Full screen browser",
        icon: isBrowserFullscreen ? Minimize2 : Maximize2,
        onClick: () => void toggleBrowserFullscreen(),
        ariaPressed: isBrowserFullscreen,
        disabled: false
      },
      {
        id: "snip-tool",
        label: "Snip Tool",
        title: "Snip Tool (Capture, edit and share)",
        ariaLabel: "Snip Tool",
        icon: Crop,
        onClick: () => {
          setIsQuickLinksOpen(false);
          setIsThemeMenuOpen(false);
          setIsPaneLayoutMenuOpen(false);
          setIsPaneSpanAllMenuOpen(false);
          setIsWorkspaceTextSizePickerOpen(false);
          setIsServerActionsMenuOpen(false);
          setIsCliLauncherOpen(false);
          setIsVibeMusicOpen(false);
          setIsSnipToolOpen((current) => !current);
        },
        ariaPressed: isSnipToolOpen,
        disabled: !activeRoom
      },
      {
        id: "clip-tool",
        label: "Clip Tool",
        title: "Clip Tool",
        ariaLabel: "Clip Tool",
        icon: Camera,
        onClick: () => void captureRoomScreen(),
        disabled: !activeRoom
      },
      {
        id: "osk-keyboard",
        label: "On-screen keyboard",
        title: "On-screen keyboard",
        ariaLabel: "On-screen keyboard",
        icon: Keyboard,
        onClick: () => setIsOskKeyboardOpen((current) => !current),
        ariaPressed: isOskKeyboardOpen,
        ariaControls: OSK_PANEL_ID,
        ariaExpanded: isOskKeyboardOpen,
        ariaHasPopup: "dialog"
      },
      {
        id: "help",
        label: "Help",
        title: "Help",
        ariaLabel: "Help",
        icon: CircleHelp,
        onClick: openHelp
      },
      ...(auth?.user?.role === "ADMIN" ? [{
        id: "demo-mode",
        label: "Demo mode",
        title: "Explore all Space App features with an interactive guided tour",
        ariaLabel: "Demo mode",
        icon: Sparkles,
        onClick: () => setIsDemoModeActive(true),
        ariaPressed: isDemoModeActive,
        hideable: false
      }, {
        id: "token-usage",
        label: "Token usage",
        title: "Token usage history by provider and model",
        ariaLabel: "Token usage",
        icon: Database,
        onClick: () => openSystemHealth("usage")
      }, {
        id: "advanced-settings",
        label: "Advanced settings",
        title: "All advanced settings in one place",
        ariaLabel: "Advanced settings",
        icon: Settings2,
        onClick: () => {
          setAdminModeRequested(true);
          toggleSideSurface("settings");
        }
      }, {
        id: "setup-connections",
        label: "Setup wizard",
        title: "Set up tools and connections",
        ariaLabel: "Setup wizard",
        icon: SlidersHorizontal,
        onClick: () => openManage("setup-connections")
      }, {
        id: "system-analytics",
        label: "System analytics",
        title: "Live system telemetry, model performance, CPU & RAM, and CLI sessions",
        ariaLabel: "System analytics",
        icon: Monitor,
        onClick: () => {
          setIsMemoryWorkspaceOpen(false);
          setSystemAnalyticsTab("overview");
        }
      }, {
        id: "system-services",
        label: "System services",
        title: "Inspect and control systemd services, background workers, and timers",
        ariaLabel: "System services",
        icon: ServerCog,
        onClick: () => openManage("system-services")
      }] : []),
      {
        id: "benchmark",
        label: "Asteroids Benchmark",
        title: "Open the Asteroids AI Championship",
        ariaLabel: "Asteroids Benchmark",
        icon: Crosshair,
        onClick: openBenchmark
      },
      {
        id: "vibe-music",
        label: "Vibe music",
        title: "Vibe music with freeCodeCamp Code Radio",
        ariaLabel: "Music",
        icon: Music2,
        onClick: () => {
          setIsQuickLinksOpen(false);
          setIsThemeMenuOpen(false);
          setIsPaneLayoutMenuOpen(false);
          setIsPaneSpanAllMenuOpen(false);
          setIsWorkspaceTextSizePickerOpen(false);
          setIsServerActionsMenuOpen(false);
          setIsCliLauncherOpen(false);
          setIsVibeMusicOpen((current) => !current);
        },
        ariaControls: VIBE_MUSIC_PANEL_ID,
        ariaExpanded: isVibeMusicOpen,
        ariaPressed: isVibeMusicOpen,
        ariaHasPopup: "dialog",
        hideable: false
      },
      {
        id: "sign-out",
        label: "Sign out",
        title: "Sign out",
        ariaLabel: "Sign out",
        icon: LogOut,
        onClick: () => void signOut(),
        hideable: false
      },
      {
        id: "room-focus",
        label: isRoomFocusMode ? "Restore room" : "Maximize room",
        title: isRoomFocusMode ? "Restore room" : "Maximize room",
        ariaLabel: isRoomFocusMode ? "Restore room" : "Maximize room",
        icon: isRoomFocusMode ? Minimize2 : Maximize2,
        onClick: () => {
          setIsPaneLayoutMenuOpen(false);
          setIsCliLauncherOpen(false);
          toggleRoomFocusMode();
        },
        ariaPressed: isRoomFocusMode,
        hideable: false,
        disabled: !activeRoom
      },
      {
        id: "more-actions",
        label: "More room actions",
        title: "More room actions",
        ariaLabel: "More room actions",
        icon: MoreHorizontal,
        onClick: () => {},
        ariaControls: "room-actions-popup",
        ariaHasPopup: shellMode === "mobile" ? "dialog" : "menu",
        hideable: false
      }
      ];
      return actions.filter(action => !consolidatedResourceActions.has(action.id) && !consolidatedManageActions.has(action.id));
    },
    [
      activeRoom,
      isQuickLinksOpen,
      activeRoomCategoryColors,
      activeRoomCategoryFilter,
      auth?.user?.role,
      captureRoomScreen,
      cliPaneCreationPending,
      cliFloatsHidden, resourceIndicatorsVisible, toggleResourceIndicators,
      cycleRoomCategoryColor,
      isCompactShell,
      isCodexEnabled,
      isMemoryWorkspaceOpen,
      isCliLauncherOpen,
      isOskKeyboardOpen,
      isPaneLayoutMenuOpen,
      isPaneSpanAllMenuOpen,
      isSideSurfaceOpen,
      isCompactSideSurfaceOpen,
      isServerActionsMenuOpen,
      isRoomFocusMode,
      isBrowserFullscreen,
      isThemeMenuOpen,
      isVibeMusicOpen,
      isSnipToolOpen,
      isWorkspaceTextSizePickerOpen,
      panes,
      paneLayoutPending,
      reloadRoomWindow,
      rotateVpnCityFromToolbar,
      runtime,
      selectedRoomId,
      shellMode,
      terminalFontSize,
      toolbarVpnRoute,
      vpnCityPending,
      desktopWidgets,
      isDebugModeActive,
      debugModePending,
      toggleDebugMode
    ]
  );
  const serverActionCommands: ServerActionCommand[] = auth?.user?.role === "ADMIN"
    ? [
        {
          id: "user-management",
          categoryHeader: "Users & Security",
          label: "Users & permissions",
          description: "Manage Space users, modify user/admin roles, and inspect rooms and Google account links.",
          icon: Users,
          onSelect: () => {
            userManagementTriggerRef.current = serverActionsButtonRef.current;
            openManage("user-management");
          }
        },
        {
          id: "setup-connections",
          categoryHeader: "Setup & Release",
          label: "Setup & connections",
          description: "Inspect and verify live provider connections, test API credentials, and complete setup.",
          icon: LinkIcon,
          onSelect: () => openManage("setup-connections")
        },
        {
          id: "publish-space-release",
          label: "Publish Space release",
          description: "Preview git state, tag a release version, and publish commits to Gitea and GitHub.",
          icon: Rocket,
          onSelect: () => {
            adminOperationToolTriggerRef.current = serverActionsButtonRef.current;
            openManage("publish-space-release");
          }
        },
        {
          id: "restart-server",
          categoryHeader: "Services & Runtimes",
          label: "Restart server",
          description: "Restart Space web, API, and worker services while keeping active CLI and browser panes alive.",
          icon: ServerCog,
          disabled: serverRestartPending,
          onSelect: openServerRestartDialog
        },
        {
          id: "restart-all-cli-runtimes",
          label: "Restart all CLI runtimes",
          description: "Sequentially restart sessions for all CLI types (codex, claude, gemini, opencode, kimi).",
          icon: Terminal,
          disabled: cliRuntimeRestartAllPending,
          onSelect: openCliRuntimeRestartAllDialog
        },
        {
          id: "space-cli-maintenance",
          categoryHeader: "Maintenance & Speed",
          label: "Space & CLI maintenance",
          description: "Run Space health checks, doctor diagnostics, package repairs, and guarded updates with rollback.",
          icon: Wrench,
          onSelect: () => {
            adminOperationToolTriggerRef.current = serverActionsButtonRef.current;
            openManage("space-cli-maintenance");
          }
        },
        {
          id: "codex-lb-speed-control",
          label: "Codex-LB speed control",
          description: isCodexEnabled
            ? "Configure global default speed tiers (Standard or Fast) for active AI provider models."
            : "OFF · Enable Codex in Settings.",
          icon: Gauge,
          disabled: !isCodexEnabled,
          title: !isCodexEnabled ? "Enable Codex in Settings" : undefined,
          onSelect: () => {
            adminCodexToolTriggerRef.current = serverActionsButtonRef.current;
            openManage("codex-lb-speed-control");
          }
        },
        {
          id: "cli-session-cleanup",
          categoryHeader: "Cleanup & Storage",
          label: "Clean CLI sessions & storage",
          description: anyCliEnabled
            ? "Safely remove empty tasks (0 turns/messages), orphaned pane homes, and temporary store files."
            : "OFF · Enable a CLI in Settings.",
          icon: Trash2,
          disabled: !anyCliEnabled,
          title: !anyCliEnabled ? "Enable a CLI in Settings" : undefined,
          onSelect: () => {
            adminCodexToolTriggerRef.current = serverActionsButtonRef.current;
            openManage("cli-session-cleanup");
          }
        },
        {
          id: "codex-history-purge",
          label: "Purge inactive history",
          description: anyCliEnabled
            ? "Permanently remove inactive task history across CLIs not currently open in an active pane."
            : "OFF · Enable a CLI in Settings.",
          icon: Eraser,
          disabled: !anyCliEnabled,
          title: !anyCliEnabled ? "Enable a CLI in Settings" : undefined,
          onSelect: () => {
            adminCodexToolTriggerRef.current = serverActionsButtonRef.current;
            openManage("codex-history-purge");
          }
        },
        {
          id: "reclaim-safe-memory",
          label: "Reclaim safe memory",
          description: "Free system page cache and release idle runtime memory after bounded safety verification.",
          icon: RefreshCw,
          onSelect: () => toolbarMetricsRef.current?.openMemoryReclaim(serverActionsButtonRef.current)
        },
        {
          id: "system-analytics",
          categoryHeader: "Monitoring",
          label: "System analytics",
          description: "Live system telemetry, model performance, CPU & RAM, and CLI sessions.",
          icon: Activity,
          onSelect: () => {
            setIsMemoryWorkspaceOpen(false);
            setSystemAnalyticsTab("overview");
          }
        },
        {
          id: "system-services",
          label: "System services",
          description: "Inspect and control systemd services, background workers, and timers.",
          icon: Boxes,
          onSelect: () => openManage("system-services")
        },
        {
          id: "cli-update-all",
          label: "Update all CLIs",
          description: "Detect and apply available updates across all CLI runtimes.",
          icon: RefreshCw,
          onSelect: () => {
            adminOperationToolTriggerRef.current = serverActionsButtonRef.current;
            openManage("cli-update-all");
          }
        }
      ]
    : [];
  const roomToolbar = usePersistentIconToolbar({
    actions: roomToolbarActions,
    hiddenStorageKey: roomToolbarStorageKeys.hidden,
    orderStorageKey: roomToolbarStorageKeys.order
  });
  const roomToolbarRenderedActions = shellMode === "mobile"
    ? roomToolbar.visibleActions.filter((action) => action.id !== "pane-layout" && action.id !== "pane-span-all")
    : roomToolbar.visibleActions;
  const availableRoomActions = shellMode === "mobile"
    ? roomToolbar.orderedActions.filter((action) => action.id !== "pane-layout" && action.id !== "pane-span-all" && action.id !== "sticky-note" && !action.id.startsWith("widget-"))
    : roomToolbar.orderedActions;
  const roomToolbarTouchContext = useTouchContextMenu(
    (source) => source instanceof Element && !source.closest(".desktop-menu-drag-handle, .cli-launcher-drag-handle")
      ? source.closest<HTMLElement>("button[data-action-id]")
      : null,
    ({ target, x, y }) => {
      const action = availableRoomActions.find((item) => item.id === target.dataset.actionId);
      if (!action || action.id === "more-actions") return;
      roomToolbar.closeMenus();
      roomToolbar.setActionMenu({ actionId: action.id, actionLabel: action.ariaLabel, x, y });
    }
  );
  const desktopToolbarActions: IconToolbarAction[] = availableRoomActions.map(action => action.id === "add-chat" ? {
    ...action,
    onClick: () => void addPane("CHAT"),
    ariaExpanded: undefined,
    ariaControls: undefined,
    ariaHasPopup: undefined
  } : action).concat(
    roomToolbar.orderedActions.some(a => a.id === "resources") ? [] : [{
      id: "resources", label: "Resources", title: "Resources", ariaLabel: "Resources", icon: Activity,
      onClick: () => openSystemResources()
    }], {
    id: "rename-room", label: "Rename room", title: "Rename room", ariaLabel: "Rename room", icon: Pencil,
    disabled: !activeRoom, disabledReason: "Choose a room first", onClick: beginRoomRename
  }, {
    id: "previous-room", label: "Previous room", title: previousRoom?.name ?? "Previous room", ariaLabel: "Previous room", icon: ChevronLeft,
    disabled: !previousRoom, disabledReason: "This is the first room", onClick: () => { if (previousRoom) void selectRoom(previousRoom.id); }
  }, {
    id: "next-room", label: "Next room", title: nextRoom?.name ?? "Next room", ariaLabel: "Next room", icon: ChevronRight,
    disabled: !nextRoom, disabledReason: "This is the last room", onClick: () => { if (nextRoom) void selectRoom(nextRoom.id); }
  }, ...(isHarnessEnabled ? [{
    id: "add-harness", label: "DeepSeek Harness", title: "Open DeepSeek Harness",
    ariaLabel: "Open DeepSeek Harness", icon: Network,
    onClick: () => void addHarnessPane(), disabled: !selectedRoomId || panes.length >= 16
  }] as IconToolbarAction[] : []), {
    id: "live-model",
    label: "Live voice model",
    title:
      liveRailStatus === "listening"
        ? "User speaking..."
        : liveRailStatus === "speaking"
        ? "Agent speaking..."
        : liveRailStatus === "active"
        ? "Live voice active (Listening)"
        : liveRailStatus === "connecting"
        ? "Connecting Live voice model..."
        : "Start Live voice conversation",
    ariaLabel: "Live voice model",
    icon: Mic,
    onClick: activateLiveFromRail,
    ariaPressed: liveRailStatus !== "idle" && liveRailStatus !== "error",
    disabled: !selectedRoomId
  }, {
    id: "create",
    label: "Create",
    title: "Create pane",
    ariaLabel: "Create",
    icon: Plus,
    onClick: () => {
      setIsChatLauncherOpen(true);
    },
    disabled: !selectedRoomId || panes.length >= 16
  }, {
    id: "docks",
    label: "Docks",
    title: "Docks",
    ariaLabel: "Docks",
    icon: Grid2X2,
    onClick: () => {
      toggleSideSurface("tasks");
    }
  }, ...(showMinimizedBarToggle && auth?.user?.role !== "ADMIN" ? [{
    id: "minimized-bar",
    label: "Minimized panes",
    title: showMinimizedBar ? "Hide minimized pane bar" : "Show minimized pane bar",
    ariaLabel: "Minimized panes",
    icon: Minus,
    onClick: () => setMinimizedBarExpanded((value) => !value),
    ariaPressed: showMinimizedBar
  }] as IconToolbarAction[] : []), ...(auth?.user?.role === "ADMIN" ? [{
    id: "toggle-admin-mode",
    label: isAdminMode ? "Switch to User mode" : "Switch to Admin mode",
    title: isAdminMode ? "Switch to User mode" : "Switch to Admin mode",
    ariaLabel: isAdminMode ? "Switch to User mode" : "Switch to Admin mode",
    icon: isAdminMode ? ShieldCheck : UserCheck,
    onClick: () => {
      setAdminModeRequested(!isAdminMode);
      setIsServerActionsMenuOpen(false);
      if (isAdminMode && ["health", "streaming"].includes(activeSideSurface)) setIsDesktopSideSurfaceOpen(false);
    }
  }] as IconToolbarAction[] : []));
  const workspaceNavigationActions: IconToolbarAction[] = [...desktopToolbarActions, {
    id: "workspace-room", label: "Room", title: "Room settings", ariaLabel: "Room", icon: PanelTopOpen,
    onClick: () => undefined
  }, {
    id: "desktop-displays", label: "Displays", title: "Multi-Screen Displays", ariaLabel: "Displays", icon: Monitor,
    onClick: () => window.dispatchEvent(new Event("space:desktop:open-displays"))
  }];
  const workspaceDetailActionIds = [
    ...Object.keys(sideSurfaceMeta).map(surface => `surface-${surface}`),
    "pane-layout", "pane-span-all", "font-down", "theme", "resources", "system-resources", "system-analytics",
    "server-restart", "advanced-settings", "setup-connections", "system-services", "help",
    "benchmark", "token-usage", "add-chat", "add-cli", "create", "desktop-displays", "sticky-note", "quick-links",
    "vibe-music", "clip-tool", "snip-tool", "agents-dashboard", "demo-mode", "rename-room", "workspace-room"
  ];
  useEffect(() => {
    const dismiss = () => {
      roomToolbar.closeMenus();
      setIsThemeMenuOpen(false);
      setIsPaneLayoutMenuOpen(false);
      setIsCollapsedPaneLayoutMenuOpen(false);
      setIsPaneSpanAllMenuOpen(false);
      setIsWorkspaceTextSizePickerOpen(false);
      setIsServerActionsMenuOpen(false);
      setIsCliLauncherOpen(false);
      setIsQuickLinksOpen(false);
      setIsVibeMusicOpen(false);
    };
    window.addEventListener("space:navigation-open", dismiss);
    return () => window.removeEventListener("space:navigation-open", dismiss);
  }, [roomToolbar.closeMenus]);
  function runDesktopAction(action: IconToolbarAction, anchor: HTMLButtonElement, count = 1) {
    // Submenus stay anchored to the persistent navigation trigger after the menu closes.
    const refs = {
      "server-restart": serverActionsButtonRef, "add-cli": cliLauncherButtonRef,
      "add-chat": chatLauncherButtonRef, "font-down": workspaceTextSizeButtonRef,
      theme: roomThemeButtonRef, "pane-layout": paneLayoutButtonRef,
      "pane-span-all": paneSpanAllButtonRef, "vibe-music": vibeMusicButtonRef
    };
    const targetRef = refs[action.id as keyof typeof refs];
    if (targetRef) targetRef.current = anchor;
    if (action.id === "pane-layout" && isRoomToolbarHidden) paneLayoutCollapsedButtonRef.current = anchor;
    roomToolbar.closeMenus();
    if (action.id !== "theme") setIsThemeMenuOpen(false);
    if (action.id !== "pane-layout") setIsPaneLayoutMenuOpen(false);
    if (action.id !== "pane-span-all") setIsPaneSpanAllMenuOpen(false);
    if (action.id !== "font-down") setIsWorkspaceTextSizePickerOpen(false);
    if (action.id !== "server-restart") setIsServerActionsMenuOpen(false);
    if (action.id !== "add-cli") setIsCliLauncherOpen(false);
    if (action.id !== "add-chat") setIsChatLauncherOpen(false);
    if (action.id === "system-resources") openSystemResources();
    else if (action.id === "resources") openSystemResources();
    else if (action.id === "server-restart") {
      serverActionsButtonRef.current = anchor;
      openManage();
    } else if (count > 1) {
      if (action.id === "add-browser") void addPane("BROWSER", undefined, count);
      else if (action.id === "add-chat") void addPane("CHAT", undefined, count);
      else if (action.id === "add-youtube") void addPane("YOUTUBE", undefined, count);
      else if (action.id === "add-vnc") void addPane("VNC", undefined, count);
      else if (action.id === "add-live") void addLivePane(count);
      else if (action.id === "add-files") void addFilesPane(count);
      else if (action.id === "add-demos") void addDemosPane(count);
      else if (action.id === "add-harness") void addHarnessPane(count);
      else action.onClick();
    }
    else action.onClick();
  }
  function renderDesktopCreateTools({
    query,
    onClose,
    triggerRef,
    paneCount,
    onPaneCountChange,
    onNavigate
  }: {
    query: string;
    onClose: () => void;
    triggerRef: RefObject<HTMLButtonElement | null>;
    paneCount?: number;
    onPaneCountChange?: (count: number | ((prev: number) => number)) => void;
    onNavigate?: (id: string) => void;
  }) {
    return (
      <RecoverableSurface fallback={toolbarMenuLoadingFallback}>
        <LazyCliLauncherMenu
          embedded
          query={query}
          mobile={false}
          refreshOnOpen={true}
          atPaneCap={panes.length >= 16}
          isCodexEnabled={isCodexEnabled}
          onClose={onClose}
          onCreate={addCliRuntimePane}
          onLogin={openCliRuntimeLogin}
          onOpenSettings={() => { if (onNavigate) onNavigate("surface-settings"); else { onClose(); openSettingsSurface(); } }}
          triggerRef={triggerRef}
          paneCount={paneCount}
          onPaneCountChange={onPaneCountChange}
        />
      </RecoverableSurface>
    );
  }
  const renderRoomToolbarAction = (action: IconToolbarAction) => {
    const Icon = action.icon;
    return (
      <button
        key={action.id}
        ref={
          action.id === "server-restart"
            ? serverActionsButtonRef
            : action.id === "add-cli"
              ? cliLauncherButtonRef
              : action.id === "add-chat"
                ? chatLauncherButtonRef
                : action.id === "font-down"
                  ? workspaceTextSizeButtonRef
                : action.id === "theme"
                  ? roomThemeButtonRef
                : action.id === "pane-layout"
                  ? paneLayoutButtonRef
                : action.id === "pane-span-all"
                  ? paneSpanAllButtonRef
                : action.id === "vibe-music"
                  ? vibeMusicButtonRef
                  : action.id === "more-actions"
                    ? roomOverflowTriggerRef
                    : undefined
        }
        type="button"
        className={action.id === "category-color-filter"
          ? `category-color-filter${activeRoomCategoryFilter ? " is-active" : ""}`
          : action.className}
        onClick={() => {
          roomToolbar.closeMenus();
          if (action.id !== "theme") setIsThemeMenuOpen(false);
          if (action.id !== "pane-layout") setIsPaneLayoutMenuOpen(false);
          if (action.id !== "pane-span-all") setIsPaneSpanAllMenuOpen(false);
          if (action.id !== "font-down") setIsWorkspaceTextSizePickerOpen(false);
          if (action.id !== "server-restart") setIsServerActionsMenuOpen(false);
          if (action.id !== "add-cli") setIsCliLauncherOpen(false);
          if (action.id !== "add-chat") setIsChatLauncherOpen(false);
          if (action.id === "more-actions") {
            roomToolbar.setIsOverflowOpen((current) => !current);
            return;
          }
          action.onClick();
        }}
        disabled={action.disabled}
        title={action.title}
        aria-label={action.ariaLabel}
        aria-controls={action.ariaControls}
        aria-expanded={action.id === "more-actions" ? roomToolbar.isOverflowOpen : action.ariaExpanded}
        aria-haspopup={action.ariaHasPopup}
        aria-pressed={action.ariaPressed}
        onWheel={action.onWheel}
        data-action-id={action.id}
        data-category-color={action.id === "category-color-filter" ? (activeRoomCategoryFilter ?? undefined) : undefined}
        {...(action.dataSensitiveIgnore ? { "data-sensitive-ignore": "true" } : {})}
        onContextMenu={(event) => {
          event.preventDefault();
          roomToolbar.closeMenus();
          setIsThemeMenuOpen(false);
          setIsPaneLayoutMenuOpen(false);
          setIsPaneSpanAllMenuOpen(false);
          setIsWorkspaceTextSizePickerOpen(false);
          setIsServerActionsMenuOpen(false);
          setIsCliLauncherOpen(false);
          setIsChatLauncherOpen(false);
          roomToolbar.setActionMenu({
            actionId: action.id,
            actionLabel: action.ariaLabel,
            x: event.clientX,
            y: event.clientY
          });
        }}
        {...roomToolbar.getDragHandleProps(action)}
      >
        <Icon aria-hidden="true" />
        {action.id === "category-color-filter" ? (
          <span className="category-filter-dots" aria-hidden="true">
            {activeRoomCategoryColors.map((color) => (
              <i
                key={color}
                className={`category-swatch-dot ${color}${activeRoomCategoryFilter === color ? " active" : ""}`}
              />
            ))}
          </span>
        ) : null}
      </button>
    );
  };
  function updateRoomToolbarVisibility(hidden: boolean) {
    if (hidden) {
      roomToolbar.closeMenus();
      setIsQuickLinksOpen(false);
      setIsThemeMenuOpen(false);
      setIsPaneLayoutMenuOpen(false);
      setIsPaneSpanAllMenuOpen(false);
      setIsWorkspaceTextSizePickerOpen(false);
      setIsServerActionsMenuOpen(false);
      setIsCliLauncherOpen(false);
    }
    try {
      runtime.platform.localStorage.setItem(ROOM_TOOLBAR_HIDDEN_STORAGE_KEY, String(hidden));
    } catch {
      // Best effort only.
    }
    setIsRoomToolbarHidden(hidden);
  }
  useLayoutEffect(() => {
    const toolbar = boardToolbarRef.current;
    if (!toolbar || shellMode === "mobile" || !shouldMeasureToolbarLayout(uiTheme)) {
      setIsRoomToolbarStacked(false);
      return;
    }

    const measureChildrenWidth = (element: HTMLElement | null, fallbackWidthRem: number, fallbackGapRem: number) => {
      if (!element) return 0;
      const children = Array.from(element.children).filter((child): child is HTMLElement => child instanceof HTMLElement);
      if (!children.length) return 0;
      const styles = window.getComputedStyle(element);
      const parsedGap = Number.parseFloat(styles.columnGap || styles.gap || "");
      const gap = Number.isFinite(parsedGap) ? parsedGap : remToPx(fallbackGapRem);
      const childrenWidth = children.reduce(
        (total, child) => total + (child.getBoundingClientRect().width || child.offsetWidth || remToPx(fallbackWidthRem)),
        0
      );
      return childrenWidth + Math.max(0, children.length - 1) * gap;
    };

    const measureToolbar = () => {
      const availableWidth = toolbar.clientWidth;
      if (availableWidth <= 0) return;
      const titleRow = toolbar.querySelector<HTMLElement>(".board-title-row");
      const titleElement = titleRow?.querySelector<HTMLElement>("h2") ?? null;
      const titleForm = titleRow?.querySelector<HTMLElement>(".room-title-form") ?? null;
      const titleControls = titleRow?.querySelector<HTMLElement>(".board-title-controls") ?? null;
      const titleStyles = titleRow ? window.getComputedStyle(titleRow) : null;
      const parsedTitleGap = Number.parseFloat(titleStyles?.columnGap || titleStyles?.gap || "");
      const titleGap = Number.isFinite(parsedTitleGap) ? parsedTitleGap : remToPx(0.5);
      const headingWidth = titleForm
        ? titleForm.scrollWidth || remToPx(16)
        : measureSingleLineTitleWidth(titleElement, 8);
      const titleControlsWidth = measureChildrenWidth(titleControls, 2.25, 0.25);
      const titleWidth = Math.max(remToPx(10), headingWidth + (titleControlsWidth ? titleGap + titleControlsWidth : 0));
      const lbWidth = measureChildrenWidth(toolbar.querySelector<HTMLElement>(".toolbar-lb-strip"), 2.25, 0.35);
      const actionsWidth = measureChildrenWidth(roomToolbarScrollRef.current, 2.25, 0.25);
      const toolbarStyles = window.getComputedStyle(toolbar);
      const parsedToolbarGap = Number.parseFloat(toolbarStyles.columnGap || toolbarStyles.gap || "");
      const columnGap = Number.isFinite(parsedToolbarGap) ? parsedToolbarGap : remToPx(0.75);
      setIsRoomToolbarStacked(
        roomToolbarNeedsSecondRow({ availableWidth, titleWidth, lbWidth, actionsWidth, columnGap })
      );
    };

    measureToolbar();
    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureToolbar) : null;
    resizeObserver?.observe(toolbar);
    const titleRow = toolbar.querySelector<HTMLElement>(".board-title-row");
    const lbStrip = toolbar.querySelector<HTMLElement>(".toolbar-lb-strip");
    if (titleRow) resizeObserver?.observe(titleRow);
    if (lbStrip) resizeObserver?.observe(lbStrip);
    if (roomToolbarScrollRef.current) resizeObserver?.observe(roomToolbarScrollRef.current);
    window.addEventListener("resize", measureToolbar);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", measureToolbar);
    };
  }, [activeRoom?.name, isRoomRenameOpen, isRoomToolbarHidden, roomToolbarRenderedActions.length, shellMode, uiTheme]);
  function updateMobilePaneFocusMode(nextFocused: boolean) {
    if (shellMode !== "mobile") return;
    setIsCompactSideSurfaceOpen(false);
    setIsThemeMenuOpen(false);
    setIsPaneLayoutMenuOpen(false);
    setIsPaneSpanAllMenuOpen(false);
    setIsWorkspaceTextSizePickerOpen(false);
    roomToolbar.closeMenus();
    setIsMobilePaneFocusMode(nextFocused);
  }
  useDismissibleToolbarLayer({
    containerRef: boardToolbarRef,
    active: !isRoomToolbarHidden && (isThemeMenuOpen || isPaneLayoutMenuOpen || isPaneSpanAllMenuOpen || roomToolbar.isOverflowOpen || Boolean(roomToolbar.actionMenu)),
    onDismiss: () => {
      setIsThemeMenuOpen(false);
      closePaneLayoutMenu(isPaneLayoutMenuOpen);
      closePaneSpanAllMenu(isPaneSpanAllMenuOpen);
      setIsWorkspaceTextSizePickerOpen(false);
      roomToolbar.closeMenus();
    }
  });
  useDismissibleToolbarLayer({
    containerRef: collapsedToolbarRef,
    active: isRoomToolbarHidden && (isCollapsedPaneLayoutMenuOpen || isPaneSpanAllMenuOpen || Boolean(lowerRailVisibilityMenu)),
    onDismiss: () => {
      setIsCollapsedPaneLayoutMenuOpen(false);
      setIsPaneSpanAllMenuOpen(false);
      setLowerRailVisibilityMenu(null);
      window.requestAnimationFrame(() => (paneSpanAllButtonRef.current ?? paneLayoutCollapsedButtonRef.current)?.focus());
    }
  });
  useDismissibleToolbarLayer({
    containerRef: vpnCityNoticeRef,
    active: Boolean(vpnCityNotice),
    onDismiss: () => setVpnCityNotice(null)
  });
  const dockBrowserPane = useMemo(
    () => (activePane?.mode === "BROWSER" || activePane?.mode === "YOUTUBE" ? activePane : visiblePanes.find((pane) => pane.mode === "BROWSER" || pane.mode === "YOUTUBE") ?? null),
    [activePane, visiblePanes]
  );

  function runBrowserPaneAction(action: BrowserPaneAction) {
    if (!dockBrowserPane) return;
    setSelectedPaneId(dockBrowserPane.id);
    window.requestAnimationFrame(() => dispatchBrowserPaneAction(dockBrowserPane.id, action));
  }

  function beginRoomRename() {
    if (!activeRoom || roomRenamePending) return;
    setRoomNameDraft(activeRoom.name);
    setRoomProjectPathDraft(activeRoom.projectPath ?? "");
    setRoomRenameError(null);
    setIsThemeMenuOpen(false);
    setIsWorkspaceTextSizePickerOpen(false);
    roomToolbar.closeMenus();
    setIsRoomRenameOpen(true);
  }

  function cancelRoomRename() {
    setIsRoomRenameOpen(false);
    setRoomRenamePending(false);
    setRoomRenameError(null);
    setRoomNameDraft(activeRoom?.name ?? "");
    setRoomProjectPathDraft(activeRoom?.projectPath ?? "");
  }

  function toggleRoomFocusMode() {
    const nextValue = !isRoomFocusMode;
    try {
      runtime.platform.localStorage.setItem(ROOM_FOCUS_MODE_STORAGE_KEY, String(nextValue));
    } catch {
      // Best effort only.
    }
    setIsRoomFocusMode(nextValue);
  }

  async function submitRoomRename(event: FormEvent<HTMLFormElement>, onComplete?: () => void) {
    event.preventDefault();
    if (!activeRoom || roomRenamePending) return;
    const nextName = roomNameDraft.trim();
    if (!nextName) {
      setRoomRenameError("Room name is required.");
      return;
    }
    if (nextName === activeRoom.name) {
      cancelRoomRename();
      onComplete?.();
      return;
    }
    setRoomRenamePending(true);
    setRoomRenameError(null);
    try {
      const updated = await api.updateRoom(activeRoom.id, {
        name: nextName
      });
      setRooms((current) => current.map((room) => (room.id === updated.id ? updated : room)));
      setRoomNameDraft(updated.name);
      setIsRoomRenameOpen(false);
      onComplete?.();
    } catch (err) {
      setRoomRenameError(err instanceof Error ? err.message : "Room rename failed");
    } finally {
      setRoomRenamePending(false);
    }
  }

  useEffect(() => {
    if (!selectedRoomId && isRoomFocusMode) setIsRoomFocusMode(false);
  }, [isRoomFocusMode, selectedRoomId]);
  useEffect(() => {
    const didRoomChange = mobilePaneFocusRoomIdRef.current !== selectedRoomId;
    mobilePaneFocusRoomIdRef.current = selectedRoomId;
    if ((didRoomChange || shellMode !== "mobile" || !activePane) && isMobilePaneFocusMode) {
      setIsMobilePaneFocusMode(false);
    }
  }, [activePane, isMobilePaneFocusMode, selectedRoomId, shellMode]);
  useEffect(() => {
    if (!auth?.isAuthenticated) {
      setCodexEnvironmentSummary(null);
      return;
    }
    let disposed = false;
    let requestPending = false;
    const loadCodexEnvironmentSummary = async () => {
      if (requestPending || document.visibilityState === "hidden") return;
      requestPending = true;
      try {
        const [environment, runtimeSettings] = await Promise.allSettled([
          api.codexEnvironment(),
          api.cliRuntimeSettings()
        ]);
        if (disposed) return;
        if (environment.status === "fulfilled") setCodexEnvironmentSummary(environment.value);
        if (runtimeSettings.status === "fulfilled") setCliRuntimeSettings(runtimeSettings.value);
      } catch {
        // Keep room-level stats best-effort so the main shell still renders if this endpoint is unavailable.
      } finally {
        requestPending = false;
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void loadCodexEnvironmentSummary();
    };
    void loadCodexEnvironmentSummary();
    const interval = window.setInterval(() => void loadCodexEnvironmentSummary(), 30000);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [auth?.isAuthenticated]);
  useEffect(() => {
    if (previousShellModeRef.current === null) {
      previousShellModeRef.current = shellMode;
      return;
    }
    if (previousShellModeRef.current === shellMode) return;
    recordLifecycleDebugEvent({
      type: "shell_mode_changed",
      scope: "App",
      detail: `from=${previousShellModeRef.current} to=${shellMode} width=${readViewportWidth()}`,
      shellMode
    });
    previousShellModeRef.current = shellMode;
  }, [shellMode]);

  useEffect(() => {
    if (previousSelectedRoomIdRef.current === null) {
      previousSelectedRoomIdRef.current = selectedRoomId;
      return;
    }
    if (previousSelectedRoomIdRef.current === selectedRoomId) return;
    recordLifecycleDebugEvent({
      type: "room_selection_changed",
      scope: "App",
      detail: `from=${previousSelectedRoomIdRef.current ?? "none"} to=${selectedRoomId ?? "none"}`,
      shellMode,
      paneId: selectedPaneId
    });
    previousSelectedRoomIdRef.current = selectedRoomId;
  }, [selectedPaneId, selectedRoomId, shellMode]);

  useEffect(() => {
    if (previousSelectedPaneIdRef.current === null) {
      previousSelectedPaneIdRef.current = selectedPaneId;
      return;
    }
    if (previousSelectedPaneIdRef.current === selectedPaneId) return;
    recordLifecycleDebugEvent({
      type: "pane_selection_changed",
      scope: "App",
      detail: `from=${previousSelectedPaneIdRef.current ?? "none"} to=${selectedPaneId ?? "none"}`,
      shellMode,
      paneId: selectedPaneId
    });
    previousSelectedPaneIdRef.current = selectedPaneId;
  }, [selectedPaneId, shellMode]);
  const codexTurnsEnabled = readiness?.dependencies.codexTurns === "enabled";
  const latestArtifactEventId = useMemo(
    () => roomEvents.find((event) => event.type === "ARTIFACT_CREATED")?.id ?? null,
    [roomEvents]
  );
  const targetPaneFromUser = useCallback(
    (paneId: string) => {
      if (!panes.some((pane) => pane.id === paneId && !pane.isMinimized)) return;
      setSelectedPaneId(paneId);
      commitPaneCompletionLifecycle(
        acknowledgePaneCompletion(paneCompletionLifecycleRef.current, paneId)
      );
    },
    [panes]
  );
  const paneCardOnTarget = useStableCallback(targetPaneFromUser);
  const paneCardOnMove = useStableCallback(openMovePaneDialog);
  const paneCardOnPaneUpdated = useStableCallback(handlePaneUpdated);
  const paneCardOnOpenExisting = useStableCallback(async (pane: Pane) => {
    await selectRoom(pane.roomId);
    if (pane.isMinimized) {
      await restorePane(pane);
    } else {
      setSelectedPaneId(pane.id);
      setIsMobilePaneFocusMode(false);
      pendingPaneHeaderFocusIdRef.current = pane.id;
    }
  });
  const paneCardOnClose = useStableCallback(closePane);
  const paneCardOnMaximize = useStableCallback(toggleMaximize);
  const paneCardOnRestoreLayout = useStableCallback(() => {
    void applyPaneLayoutPreset(null);
  });
  const paneCardOnMinimize = useStableCallback(minimizePane);
  const paneCardOnMobilePaneFocusChange = useStableCallback(updateMobilePaneFocusMode);
  const paneCardOnGrowColumnSpan = useStableCallback(growPaneColumnSpan);
  const paneCardOnResetColumnSpan = useStableCallback(resetPaneColumnSpan);
  const paneCardOnToggleColumnSpan = useStableCallback(togglePaneColumnSpan);
  const paneCardOnSplit = useStableCallback(splitPane);
  const paneCardOnTerminalBootstrapped = useStableCallback(recordRoomPaneBootstrapped);
  const paneCardOnTerminalPrefillReadyChange = useStableCallback(recordRoomTerminalPrefillReady);
  const paneCardOnTerminalRevealReady = useStableCallback(recordTerminalRevealReady);
  const paneCardOnDragStart = useStableCallback(handlePaneDragStart);
  const paneCardOnDragEnd = useStableCallback(clearPaneReorderState);
  const paneCardOnDragOver = useStableCallback(handlePaneDragOver);
  const paneCardOnDragLeave = useStableCallback(handlePaneDragLeave);
  const paneCardOnDrop = useStableCallback(handlePaneDrop);

  const navigateFullscreenPane = useCallback(
    (direction: "previous" | "next", fromPaneId?: string) => {
      const visible = sortPanesForGrid(visiblePanes);
      if (visible.length < 2) return;
      const currentTargetId = fromPaneId ?? selectedPaneId;
      const currentIndex = Math.max(0, visible.findIndex((pane) => pane.id === currentTargetId));
      const step = direction === "next" ? 1 : -1;
      const nextPane = visible[(currentIndex + step + visible.length) % visible.length];
      if (nextPane) {
        setSelectedPaneId(nextPane.id);
        commitPaneCompletionLifecycle(
          acknowledgePaneCompletion(paneCompletionLifecycleRef.current, nextPane.id)
        );
      }
    },
    [visiblePanes, selectedPaneId]
  );
  const paneCardOnFullscreenNavigate = useStableCallback(navigateFullscreenPane);

  async function captureRoomScreen() {
    if (!activeRoom || isCapturingScreenRef.current) return;
    isCapturingScreenRef.current = true;
    try {
      const target: ClipImageTarget = {
        roomId: activeRoom.id,
        paneId: activePane?.id ?? null,
        paneMode: activePane?.mode ?? null
      };
      setError(null);
      setClipToolNotice(null);
      if (runtimeKind === "demo") {
        setClipToolNotice(DEMO_LOCAL_REPLY);
        return;
      }
      const desktopBridge = (window as any).spaceDesktop;
      if (typeof desktopBridge?.openSnippingTool === "function") {
        try {
          const opened = await desktopBridge.openSnippingTool();
          if (opened) return;
        } catch {}
      }
      if (shellMode !== "desktop") {
        openClipImagePicker(target);
        return;
      }
      if (!runtime.platform.displayMediaSupported) {
        openClipImagePicker(target);
        return;
      }
      try {
        let stream: MediaStream;
        try {
          stream = await runtime.platform.getDisplayMedia({
            video: { cursor: "always" } as MediaTrackConstraints,
            audio: false
          });
        } catch (err) {
          const name = err instanceof DOMException ? err.name : "";
          if (name === "AbortError" || name === "NotAllowedError") return;
          openClipImagePicker(target);
          return;
        }
        try {
          const video = document.createElement("video");
          video.srcObject = stream;
          video.muted = true;
          await video.play();
          await new Promise((resolve) => window.requestAnimationFrame(resolve));
          const track = stream.getVideoTracks()[0];
          const settings = track?.getSettings?.() ?? {};
          const width = settings.width ?? video.videoWidth ?? 1920;
          const height = settings.height ?? video.videoHeight ?? 1080;
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Screen capture canvas is unavailable.");
          context.drawImage(video, 0, 0, width, height);
          const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((nextBlob) => {
              if (nextBlob) resolve(nextBlob);
              else reject(new Error("Screen capture PNG export failed."));
            }, "image/png");
          });
          await routeClipImage(
            new File([blob], `space-screen-capture-${Date.now()}.png`, { type: "image/png" }),
            target
          );
        } finally {
          stream.getTracks().forEach((track) => track.stop());
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Screen capture failed");
      }
    } finally {
      setTimeout(() => {
        isCapturingScreenRef.current = false;
      }, 1200);
    }
  }

  useEffect(() => {
    if (typeof window === "undefined") return;

    let lastPrtSc = 0;
    const handlePrintScreenKey = (event: KeyboardEvent) => {
      if (event.key === "PrintScreen" || event.code === "PrintScreen") {
        event.preventDefault();
        const isDesktop = shellMode === "desktop" || Boolean((window as any).spaceDesktop);
        if (isDesktop) return;

        const now = Date.now();
        if (now - lastPrtSc > 1200) {
          lastPrtSc = now;
          void captureRoomScreen();
        }
      }
    };

    window.addEventListener("keydown", handlePrintScreenKey);

    const desktopBridge = (window as any).spaceDesktop;
    let unsubscribePrintScreen: (() => void) | undefined;
    if (typeof desktopBridge?.onPrintScreen === "function") {
      const unsub = desktopBridge.onPrintScreen(() => {
        void captureRoomScreen();
      });
      if (typeof unsub === "function") {
        unsubscribePrintScreen = unsub;
      }
    }

    return () => {
      window.removeEventListener("keydown", handlePrintScreenKey);
      unsubscribePrintScreen?.();
    };
  }, [activeRoom, activePane, shellMode]);

  function openClipImagePicker(target: ClipImageTarget) {
    pendingClipImageTargetRef.current = target;
    const input = clipImageInputRef.current;
    if (!input) {
      setError("Image picker is unavailable.");
      return;
    }
    input.value = "";
    input.click();
  }

  async function routeClipImage(file: File, target: ClipImageTarget, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!SUPPORTED_CLIP_IMAGE_TYPES.has(file.type.toLowerCase())) {
      throw new Error("Choose a PNG, JPEG, or WebP image.");
    }
    if (target.paneMode === "TERMINAL" && target.paneId) {
      dispatchTerminalPaneAction(target.paneId, { action: "attach_clip_image", file });
      return;
    }
    const uploaded = await api.uploadPaneFiles({
      roomId: target.roomId,
      paneId: target.paneId,
      source: "SCREEN_CAPTURE",
      files: [file],
      signal
    });
    signal?.throwIfAborted();
    dispatchArtifactsUpdated(target.roomId, uploaded.artifacts);
    if (target.paneMode === "CHAT" && target.paneId) {
      dispatchAgentPaneAttachments(target.paneId, uploaded.artifacts);
    }
    if (target.roomId === selectedRoomId) await refreshRoomEvents(target.roomId);
  }

  function handleClipImageSelection(file: File | null) {
    const target = pendingClipImageTargetRef.current;
    pendingClipImageTargetRef.current = null;
    if (!file || !target) return;
    setError(null);
    void routeClipImage(file, target).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Clip image upload failed");
    });
  }

  async function reloadRoomWindow() {
    setError(null);
    recordLifecycleDebugEvent({
      type: "manual_room_refresh",
      scope: "App",
      detail: `room=${activeRoom?.id ?? "none"}`,
      shellMode,
      paneId: activePane?.id ?? null
    });
    runtime.platform.reloadPage();
  }

  function clearRoomReorderState() {
    roomPointerDragCleanupRef.current?.();
    roomPointerDragCleanupRef.current = null;
    dragOverRoomIdRef.current = null;
    setDraggedRoomId(null);
    setDragOverRoomId(null);
  }

  function handleRoomRightPointerDown(event: ReactPointerEvent<HTMLElement>, roomId: string) {
    if (event.button !== 2 || roomReorderPending) return;
    event.preventDefault();
    roomPointerDragCleanupRef.current?.();
    setDraggedRoomId(roomId);
    dragOverRoomIdRef.current = roomId;
    setDragOverRoomId(roomId);
    const pointerId = event.pointerId;
    const roomAtPoint = (clientX: number, clientY: number) =>
      document.elementFromPoint?.(clientX, clientY)?.closest<HTMLElement>(".room-item[data-room-id]")?.dataset.roomId ?? null;
    const roomFromEvent = (pointerEvent: PointerEvent) =>
      pointerEvent.target instanceof Element
        ? pointerEvent.target.closest<HTMLElement>(".room-item[data-room-id]")?.dataset.roomId ?? null
        : null;
    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
    };
    const handlePointerMove = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId || (pointerEvent.buttons & 2) === 0) return;
      pointerEvent.preventDefault();
      const targetRoomId = roomFromEvent(pointerEvent) ?? roomAtPoint(pointerEvent.clientX, pointerEvent.clientY);
      if (!targetRoomId || targetRoomId === dragOverRoomIdRef.current) return;
      dragOverRoomIdRef.current = targetRoomId;
      setDragOverRoomId(targetRoomId);
    };
    const handlePointerUp = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId || pointerEvent.button !== 2) return;
      pointerEvent.preventDefault();
      const targetRoomId = roomFromEvent(pointerEvent) ?? roomAtPoint(pointerEvent.clientX, pointerEvent.clientY) ?? dragOverRoomIdRef.current ?? roomId;
      cleanup();
      roomPointerDragCleanupRef.current = null;
      void handleRoomDrop(targetRoomId, roomId);
    };
    const handlePointerCancel = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId) return;
      cleanup();
      roomPointerDragCleanupRef.current = null;
      clearRoomReorderState();
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: false });
    window.addEventListener("pointerup", handlePointerUp, { passive: false });
    window.addEventListener("pointercancel", handlePointerCancel);
    roomPointerDragCleanupRef.current = cleanup;
  }

  async function handleRoomDrop(roomId: string, sourceRoomId = draggedRoomId) {
    if (!sourceRoomId || sourceRoomId === roomId || roomReorderPending) {
      clearRoomReorderState();
      return;
    }
    const previousRooms = rooms;
    const nextRooms = reorderRoomsById(previousRooms, sourceRoomId, roomId);
    clearRoomReorderState();
    setRooms(nextRooms);
    setRoomReorderPending(true);
    setError(null);
    try {
      const reorderedRooms = await api.reorderRooms(nextRooms.map((room) => room.id));
      setRooms(sortRoomsByOrder(reorderedRooms));
    } catch (err) {
      setRooms(previousRooms);
      setError(err instanceof Error ? err.message : "Room reorder failed");
    } finally {
      setRoomReorderPending(false);
    }
  }

  function clearPaneReorderState() {
    setDraggedPaneId(null);
    setPaneDragOverId(null);
    setPaneDragOverPosition("before");
    setDragOverSlotKey(null);
  }

  function handlePaneDragStart(event: ReactDragEvent<HTMLElement>, pane: Pane) {
    if (paneReorderPending) return;
    if (typeof document !== "undefined") {
      document.querySelectorAll<HTMLDetailsElement>(".pane-title-details[open]").forEach((details) => {
        details.open = false;
      });
    }
    setPaneDragData(event, pane, activeRoom);
    setDraggedPaneId(pane.id);
  }

  function handlePaneDragOver(event: ReactDragEvent<HTMLElement>, paneId: string) {
    if (!draggedPaneId || draggedPaneId === paneId || paneReorderPending) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const isMultiColumn = paneGridColumnCount > 1;
    const clientX =
      typeof event.clientX === "number" && !Number.isNaN(event.clientX)
        ? event.clientX
        : typeof (event.nativeEvent as any)?.clientX === "number"
          ? (event.nativeEvent as any).clientX
          : 0;
    const clientY =
      typeof event.clientY === "number" && !Number.isNaN(event.clientY)
        ? event.clientY
        : typeof (event.nativeEvent as any)?.clientY === "number"
          ? (event.nativeEvent as any).clientY
          : 0;
    const isAfter = isMultiColumn
      ? (rect.width > 0 ? clientX > rect.left + rect.width / 2 : clientX > 0)
      : (rect.height > 0 ? clientY > rect.top + rect.height / 2 : clientY > 0);
    const nextPosition: PaneDropPosition = isAfter ? "after" : "before";
    setPaneDragOverId(paneId);
    setPaneDragOverPosition(nextPosition);
  }

  function handlePaneDragLeave(paneId: string) {
    if (paneDragOverId === paneId) {
      setPaneDragOverId(null);
    }
  }

  async function handlePaneDrop(targetPaneId: string, position: PaneDropPosition = paneDragOverPosition, anchorColumnStart?: number, targetRowIndex?: number) {
    if (!draggedPaneId || (draggedPaneId === targetPaneId && anchorColumnStart === undefined) || paneReorderPending) {
      clearPaneReorderState();
      return;
    }
    const movingPaneId = draggedPaneId;
    const previousPanes = panes;
    const nextPanes = targetPaneId && targetPaneId !== movingPaneId
      ? reorderPanesByTarget(previousPanes, movingPaneId, targetPaneId, position)
      : previousPanes;
    clearPaneReorderState();
    if (anchorColumnStart !== undefined) {
      paneColumnAnchorStartsRef.current.set(
        movingPaneId,
        targetRowIndex !== undefined ? { columnStart: anchorColumnStart, rowIndex: targetRowIndex } : anchorColumnStart
      );
    } else {
      paneColumnAnchorStartsRef.current.delete(movingPaneId);
    }
    setPanes([...nextPanes]);
    setPaneReorderPending(true);
    setError(null);
    try {
      const reorderedPanes = await api.reorderPanes(activeRoom?.id ?? nextPanes[0]?.roomId ?? "", nextPanes.map((pane) => pane.id));
      setPanes(reorderedPanes);
    } catch (err) {
      setPanes(previousPanes);
      setError(err instanceof Error ? err.message : "Pane reorder failed");
    } finally {
      setPaneReorderPending(false);
    }
  }

  const filteredRoomEntries = rooms.map(room => ({
    room,
    activity: workspaceRoomActivity(room.id === selectedRoomId ? panes : roomRuntimes[room.id]?.panes ?? [], paneCompletionLifecycle.panes, roomCliActivityCounts[room.id])
  })).filter(({ room }) => {
    if (!isAdminMode) {
      if (room.ownerUserId && room.ownerUserId !== auth?.user?.id) return false;
    } else {
      if (adminRoomFilterMode === "mine") {
        if (room.ownerUserId && room.ownerUserId !== auth?.user?.id) return false;
      } else if (adminRoomFilterMode === "user") {
        if (adminSelectedUserId && room.ownerUserId !== adminSelectedUserId) return false;
      }
    }
    if (roomSearch.trim()) {
      const q = roomSearch.trim().toLowerCase();
      const nameMatch = room.name.toLowerCase().includes(q);
      const ownerEmail = room.ownerUserId ? userEmailById.get(room.ownerUserId) ?? "" : "";
      return nameMatch || ownerEmail.toLowerCase().includes(q);
    }
    return true;
  });
  const isRoomListFiltered = Boolean(roomSearch.trim()) || (isAdminMode && adminRoomFilterMode !== "mine");
  const roomsSurfaceContent = (
    <div
      ref={roomsPanelRef}
      className="side-surface-panel side-surface-room-panel"
      data-show-banner={showDownloadBanner ? "true" : "false"}
    >
      <div className="rooms-controls">
      <div className="rail-actions">
        <button
          type="button"
          onClick={() => void createRoom()}
          disabled={roomCreationPending}
          aria-busy={roomCreationPending}
          title="Create empty room"
        >
          <Plus aria-hidden="true" />
          New room
        </button>
      </div>
      <label className="rooms-search">
        <Search aria-hidden="true" />
        <input type="search" aria-label="Find a room" placeholder="Find a room…" value={roomSearch} onChange={event => setRoomSearch(event.target.value)} />
      </label>
      {isAdminMode ? (
        <div className="rooms-admin-account-filter">
          <div className="rooms-filter" role="group" aria-label="Filter rooms by account">
            <button
              type="button"
              aria-pressed={adminRoomFilterMode === "mine"}
              title="Show only rooms owned by your account"
              onClick={() => setAdminRoomFilterMode("mine")}
            >
              My rooms
            </button>
            <button
              type="button"
              aria-pressed={adminRoomFilterMode === "all"}
              title="Show rooms from all accounts"
              onClick={() => setAdminRoomFilterMode("all")}
            >
              All accounts
            </button>
            <button
              type="button"
              aria-pressed={adminRoomFilterMode === "user"}
              title="Show rooms for a selected account"
              onClick={() => {
                setAdminRoomFilterMode("user");
                if (!adminSelectedUserId && adminUsersList.length > 0) {
                  const otherUser = adminUsersList.find((u) => u.id !== auth?.user?.id) ?? adminUsersList[0];
                  if (otherUser) setAdminSelectedUserId(otherUser.id);
                }
              }}
            >
              Selected account
            </button>
          </div>
          {adminRoomFilterMode === "user" ? (
            <div className="rooms-user-selector">
              <select
                className="rooms-account-select"
                aria-label="Select account to view rooms"
                value={adminSelectedUserId}
                onChange={(e) => setAdminSelectedUserId(e.target.value)}
              >
                <option value="" disabled>Choose account…</option>
                {adminUsersListWithLiveCounts.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.email || u.id} ({u.role}) — {u.roomCount ?? 0} {u.roomCount === 1 ? "room" : "rooms"}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      ) : null}
      {isRoomListFiltered ? <div className="rooms-filter-summary"><span role="status">{filteredRoomEntries.length} of {rooms.length} rooms</span>
        <button type="button" onClick={() => { setRoomSearch(""); if (isAdminMode) setAdminRoomFilterMode("mine"); }}>Clear filters</button></div> : null}
      </div>
      <div
        className={`room-list${draggedRoomId ? " is-room-dragging" : ""}`}
        data-room-count={filteredRoomEntries.length}
        data-room-overflow={roomListOverflow ? "true" : "false"}
        style={{
          "--room-count": filteredRoomEntries.length,
          ...(roomListMaxHeight !== null ? { "--room-list-max-height": `${roomListMaxHeight}px` } : {})
        } as React.CSSProperties}
      >
        {filteredRoomEntries.length === 0 ? <p className="rooms-empty" role="status">{rooms.length === 0 ? "Create a room to get started." : "No rooms match these filters."}</p> : null}
        {filteredRoomEntries.map(({ room, activity }) => {
          const isExpanded = dockExpandedRoomId === room.id;
          // "Warm" must mean truly ready: pane data loaded AND every visible
          // terminal pane bootstrapped (socket attached). Rooms whose data is
          // loaded but whose terminals are still attaching show "Warming".
          // User-approved 2026-08-14 (dock showed warm before it was true).
          const roomTerminalsBootstrapped = (roomId: string): boolean => {
            const runtime = roomRuntimes[roomId];
            if (!runtime) return false;
            const terminals = runtime.panes.filter(
              (pane) => pane.mode === "TERMINAL" && !pane.isMinimized
            );
            if (terminals.length === 0) return true;
            const bootstrapped = new Set(runtime.bootstrappedPaneIds ?? []);
            return terminals.every((pane) => bootstrapped.has(pane.id));
          };
          const warmPresentation = classifyRoomWarmPresentation({
            roomId: room.id,
            activeRoomId: selectedRoomId,
            warmRoomIds,
            hydratingRoomIds: new Set(
              Object.entries(roomPaneLoadStates)
                .filter(([roomId, state]) => (
                  state === "loading" ||
                  (state === "loaded" && !roomTerminalsBootstrapped(roomId))
                ))
                .map(([roomId]) => roomId)
            ),
            loadedRoomIds: new Set(
              Object.entries(roomPaneLoadStates)
                .filter(([roomId, state]) => (
                  state === "loaded" && roomTerminalsBootstrapped(roomId)
                ))
                .map(([roomId]) => roomId)
            )
          });
          const roomCliPresentations = [...new Set(roomCliRuntimeIds[room.id] ?? [])].flatMap((runtimeId) => {
            const presentation = cliRuntimePresentation(runtimeId);
            return presentation ? [presentation] : [];
          });
          return (
          <div
            key={room.id}
            className={[
              "room-item",
              room.id === selectedRoomId ? "selected" : "",
              isExpanded ? "is-expanded" : "",
              draggedRoomId === room.id ? "is-dragging" : "",
              dragOverRoomId === room.id && draggedRoomId !== room.id ? "is-drop-target" : ""
            ].filter(Boolean).join(" ")}
            data-room-id={room.id}
            data-warm-presentation={warmRoomEnabled ? warmPresentation : undefined}
            title={isRoomListFiltered ? room.name : `Hold the right mouse button to reorder ${room.name}`}
            onPointerDown={(event) => { if (!isRoomListFiltered) handleRoomRightPointerDown(event, room.id); }}
            onContextMenu={(event) => event.preventDefault()}
          >
            <div className="room-item-row">
              <button
                className="room-select"
                data-room-id={room.id}
                onClick={() => void selectRoom(room.id, { keepCompactSurfaceOpen: true })}
                disabled={deletePendingRoomId === room.id || roomReorderPending}
                aria-label={`Open ${room.name}`}
                aria-current={room.id === selectedRoomId ? "true" : undefined}
              >
                <span className="room-name">{room.name}</span>
                <span className="room-badge-row">
                  {room.projectPath ? (
                    <span
                      className="room-project-tag"
                      title={`Project: ${room.projectPath}`}
                      aria-label={`Project: ${room.projectPath}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setDockExpandedRoomId(current => current === room.id ? null : room.id);
                        if (!dockProjectPathDrafts[room.id]) {
                          setDockProjectPathDrafts(prev => ({ ...prev, [room.id]: room.projectPath || "" }));
                        }
                      }}
                    >
                      📁 {room.projectPath.split("/").filter(Boolean).pop() || room.projectPath}
                    </span>
                  ) : (
                    <span
                      className="room-project-tag is-empty"
                      title="No project directory configured. Click chevron or tag to set."
                      onClick={(e) => {
                        e.stopPropagation();
                        setDockExpandedRoomId(current => current === room.id ? null : room.id);
                        if (!dockProjectPathDrafts[room.id]) {
                          setDockProjectPathDrafts(prev => ({ ...prev, [room.id]: "" }));
                        }
                      }}
                    >
                      📁 No project
                    </span>
                  )}
                  <span className="room-cli-badge">
                    CLI {roomCliActivityCounts[room.id] ?? "—"}
                  </span>
                  {roomCliPresentations.length ? (
                    <span
                      className="room-cli-runtime-icons"
                      aria-label={`Active CLI types: ${roomCliPresentations.map((presentation) => presentation.shortLabel).join(", ")}`}
                    >
                      {roomCliPresentations.map((presentation) => (
                        <img
                          key={presentation.id}
                          className="room-cli-runtime-icon"
                          src={presentation.iconSrc}
                          alt=""
                          aria-hidden="true"
                          title={presentation.shortLabel}
                          data-terminal-runtime-brand={presentation.brand}
                          draggable={false}
                        />
                      ))}
                    </span>
                  ) : null}
                  {activity.attention ? <span className="room-attention-badge">Needs attention</span> : null}
                  {room.kind === "AGENT_PROOF" ? <span className="room-kind-badge">Agent Proof</span> : null}
                  {room.kind === "CLI_RECOVERY" ? <span className="room-kind-badge">CLI Recovery</span> : null}
                  {isAdminMode && adminRoomFilterMode !== "mine" ? (
                    <span
                      className={`room-owner-badge${room.ownerUserId === auth?.user?.id ? " is-mine" : ""}`}
                      title={`Owner: ${room.ownerUserId ? userEmailById.get(room.ownerUserId) ?? room.ownerUserId : "System"}`}
                    >
                      {room.ownerUserId === auth?.user?.id
                        ? "You"
                        : (room.ownerUserId ? userEmailById.get(room.ownerUserId) ?? room.ownerUserId : "System")}
                    </span>
                  ) : null}
                </span>
              </button>
              <button
                type="button"
                className={`room-dock-expand-btn${isExpanded ? " is-expanded" : ""}`}
                title={isExpanded ? "Collapse room project details" : "Open room project settings"}
                aria-label={isExpanded ? `Collapse ${room.name}` : `Configure project for ${room.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setDockExpandedRoomId(current => current === room.id ? null : room.id);
                  if (!dockProjectPathDrafts[room.id]) {
                    setDockProjectPathDrafts(prev => ({ ...prev, [room.id]: room.projectPath || "" }));
                  }
                }}
              >
                <ChevronDown aria-hidden="true" />
              </button>
              <button
                className="room-delete"
                onClick={() => deleteRoom(room.id)}
                disabled={deletePendingRoomId === room.id || roomReorderPending}
                title={`Delete ${room.name}`}
                aria-label={`Delete ${room.name}`}
              >
                <Trash2 aria-hidden="true" />
              </button>
            </div>
            {isExpanded && (
              <div className="room-dock-expansion" onClick={(e) => e.stopPropagation()}>
                <div className="room-dock-field-header">
                  <span className="room-dock-field-title">
                    <Folder aria-hidden="true" /> Project Directory:
                  </span>
                  {room.projectPath ? (
                    <button
                      type="button"
                      className="room-dock-clear-btn"
                      disabled={dockProjectSavingRoomId === room.id}
                      title="Clear project directory"
                      aria-label="Clear project directory"
                      onClick={async () => {
                        setDockProjectSavingRoomId(room.id);
                        try {
                          const updated = await api.updateRoom(room.id, { name: room.name, projectPath: null });
                          setRooms((current) => current.map((r) => (r.id === room.id ? updated : r)));
                          setDockProjectPathDrafts((prev) => ({ ...prev, [room.id]: "" }));
                        } finally {
                          setDockProjectSavingRoomId(null);
                        }
                      }}
                    >
                      <X aria-hidden="true" />
                      <span>Clear</span>
                    </button>
                  ) : null}
                </div>
                <div className="room-dock-input-row">
                  <input
                    type="text"
                    className="room-dock-project-input"
                    placeholder="e.g. /opt/spaceapp"
                    value={dockProjectPathDrafts[room.id] ?? (room.projectPath || "")}
                    disabled={dockProjectSavingRoomId === room.id}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDockProjectPathDrafts((prev) => ({ ...prev, [room.id]: val }));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void saveDockProject(room.id);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="room-dock-save-btn"
                    disabled={dockProjectSavingRoomId === room.id}
                    title="Save project directory"
                    onClick={() => void saveDockProject(room.id)}
                  >
                    <Save aria-hidden="true" />
                  </button>
                </div>
                <div className="room-dock-presets-row">
                  <span className="room-dock-presets-label">Presets:</span>
                  {projectPresets.map((preset) => {
                    const currentVal = dockProjectPathDrafts[room.id] ?? (room.projectPath || "");
                    const isActive = currentVal === preset.path || (preset.label === "lumora" && currentVal === "/srv/lumora");
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        className={`room-dock-preset-chip ${isActive ? "active" : ""}`}
                        onClick={async () => {
                          setDockProjectPathDrafts((prev) => ({ ...prev, [room.id]: preset.path }));
                          await ensureProjectFolder(preset.path);
                        }}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className="room-dock-preset-add-btn"
                    title="Add new English preset"
                    onClick={() => {
                      setIsAddingPresetRoomId(isAddingPresetRoomId === room.id ? null : room.id);
                      setNewPresetDraft("");
                    }}
                  >
                    + New
                  </button>
                </div>
                {isAddingPresetRoomId === room.id ? (
                  <div className="room-dock-new-preset-box">
                    <input
                      type="text"
                      className="room-dock-new-preset-input"
                      placeholder="preset name (e.g. space3)"
                      value={newPresetDraft}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/[^a-zA-Z0-9_-]/g, "");
                        setNewPresetDraft(cleaned);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleAddNewPreset(room.id);
                        } else if (e.key === "Escape") {
                          setIsAddingPresetRoomId(null);
                          setNewPresetDraft("");
                        }
                      }}
                      autoFocus
                    />
                    <button
                      type="button"
                      className="room-dock-new-preset-confirm-btn"
                      disabled={!newPresetDraft.trim()}
                      onClick={() => void handleAddNewPreset(room.id)}
                    >
                      Add & Create
                    </button>
                    <button
                      type="button"
                      className="room-dock-new-preset-cancel-btn"
                      onClick={() => {
                        setIsAddingPresetRoomId(null);
                        setNewPresetDraft("");
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                ) : null}
                {room.projectPath ? (
                  <div className="room-dock-actions-row">
                    <button
                      type="button"
                      className="room-dock-action-btn"
                      onClick={async () => {
                        await selectRoom(room.id);
                        if (room.projectPath) {
                          await ensureProjectFolder(room.projectPath);
                        }
                        const existingFiles = (room.id === selectedRoomId ? panes : roomRuntimes[room.id]?.panes ?? []).find((p) => !p.isClosed && p.mode === "FILES");
                        if (existingFiles) {
                          setSelectedPaneId(existingFiles.id);
                          if (room.projectPath) {
                            window.dispatchEvent(new CustomEvent("space:files:navigate", { detail: { path: room.projectPath } }));
                          }
                        } else {
                          await addFilesPane(1, room.id);
                        }
                      }}
                    >
                      <FolderOpen aria-hidden="true" /> Files
                    </button>
                    <button
                      type="button"
                      className="room-dock-action-btn"
                      onClick={async () => {
                        await selectRoom(room.id);
                        if (room.projectPath) {
                          await ensureProjectFolder(room.projectPath);
                        }
                        await addRootAdminPane(room.id);
                      }}
                    >
                      <Terminal aria-hidden="true" /> Terminal
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
          );
        })}
      </div>
      <div className="room-pane-composer-slot" inert={preparingRoomId ? true : undefined}>
        {showDownloadBanner ? (
          <a
            className="spaceapp-download-banner"
            href="https://spaceapp.dev"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Download SpaceApp from SpaceApp.dev"
          >
            <img
              src={modernColorMode === "light" ? "/brand/spaceapp-open-source-banner-light.svg" : "/brand/spaceapp-open-source-banner.webp"}
              alt="SpaceApp is open source and free to download."
              decoding="async"
            />
          </a>
        ) : null}
        <RoomPaneComposer
          mobile={shellMode === "mobile"}
          activePaneCount={presentationPanes.length}
          onApply={addRoomPanes}
          onOpenSettings={openSettingsSurface}
          room={presentationRoom}
        />
      </div>
    </div>
  );

  useLayoutEffect(() => {
    if (activeSideSurface !== "rooms") return;
    const panel = roomsPanelRef.current;
    if (!panel) return;

    const checkBannerFit = () => {
      const controls = panel.querySelector<HTMLElement>(".rooms-controls");
      const roomList = panel.querySelector<HTMLElement>(".room-list");
      const composer = panel.querySelector<HTMLElement>(".room-pane-composer");
      const mix = composer?.querySelector<HTMLElement>(".room-pane-mix");
      const banner = panel.querySelector<HTMLElement>(".spaceapp-download-banner");

      const availableHeight = panel.clientHeight;
      if (availableHeight <= 0) return;

      const controlsHeight = controls?.offsetHeight ?? 0;
      const roomChildren = roomList ? (Array.from(roomList.children) as HTMLElement[]) : [];
      let naturalRoomSpan = 0;
      if (roomChildren.length > 0) {
        const gapPx = 7.2; // 0.45rem gap in .room-list
        const sumOfCards = roomChildren.reduce((acc, el) => acc + (el.offsetHeight || 70), 0);
        naturalRoomSpan = Math.round(sumOfCards + Math.max(0, roomChildren.length - 1) * gapPx);
      }

      const isComposerCollapsed = composer?.getAttribute("data-collapsed") === "true";
      const composerNaturalHeight = isComposerCollapsed
        ? (composer?.offsetHeight ?? 44)
        : (mix && composer
            ? composer.scrollHeight - mix.clientHeight + mix.scrollHeight
            : (composer?.scrollHeight ?? 0));

      const bannerWidth = banner?.offsetWidth || (panel.clientWidth - 24);
      const bannerHeight = banner?.offsetHeight || (Math.round(bannerWidth * 34 / 121) + 2);
      const bannerTotalHeight = bannerHeight + 12;

      // Spacing: padding (0.75rem * 2 = 24px) + grid gaps (0.75rem * 2 = 24px) = 48px
      const panelSpacing = 48;
      const netAvailable = Math.max(0, availableHeight - controlsHeight - panelSpacing);

      // Check if everything fits with the download banner
      const totalNeededWithBanner = controlsHeight + naturalRoomSpan + composerNaturalHeight + bannerTotalHeight + panelSpacing;
      const bannerFits = totalNeededWithBanner <= availableHeight;

      // Available height allocated for the room list:
      const currentBannerHeight = bannerFits ? bannerTotalHeight : 0;
      const spaceForRooms = netAvailable - composerNaturalHeight - currentBannerHeight;

      // On smaller screens where composer is expanded, ensure rooms get at least minimum reasonable height
      const composerMinHeight = isComposerCollapsed ? (composer?.offsetHeight ?? 44) : 180;
      const effectiveAvailableForRooms = Math.max(
        spaceForRooms,
        Math.min(naturalRoomSpan, netAvailable - composerMinHeight)
      );
      const finalAvailableForRooms = Math.max(effectiveAvailableForRooms, 72);

      // Overflows only when natural height exceeds available space and more than 3 rooms
      const overflows = roomChildren.length > 3 && naturalRoomSpan > (finalAvailableForRooms + 2);

      setShowDownloadBanner((prev) => (prev !== bannerFits ? bannerFits : prev));
      setRoomListOverflow((prev) => (prev !== overflows ? overflows : prev));
      setRoomListMaxHeight((prev) => {
        const nextVal = overflows ? Math.round(finalAvailableForRooms) : null;
        return prev !== nextVal ? nextVal : prev;
      });

      // Synchronously set properties on roomList DOM element to avoid visual paint flicker
      if (roomList) {
        roomList.setAttribute("data-room-overflow", overflows ? "true" : "false");
        if (overflows) {
          roomList.style.setProperty("--room-list-max-height", `${Math.round(finalAvailableForRooms)}px`);
        } else {
          roomList.style.removeProperty("--room-list-max-height");
        }
      }
    };

    checkBannerFit();
    const rafId = typeof requestAnimationFrame !== "undefined" ? requestAnimationFrame(checkBannerFit) : null;

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(checkBannerFit) : null;
    observer?.observe(panel);
    const roomList = panel.querySelector<HTMLElement>(".room-list");
    if (roomList) observer?.observe(roomList);
    const composer = panel.querySelector<HTMLElement>(".room-pane-composer");
    if (composer) observer?.observe(composer);
    const mix = panel.querySelector<HTMLElement>(".room-pane-mix");
    if (mix) observer?.observe(mix);

    window.addEventListener("resize", checkBannerFit);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("resize", checkBannerFit);
    };
  }, [activeSideSurface, filteredRoomEntries.length, rooms.length, roomSearch, adminRoomFilterMode, adminSelectedUserId, preparingRoomId, presentationPanes.length]);

  function resumeAgentSessionCodexThread(threadId: string) {
    if (!activePane || !isCodexEnabled) return;
    dispatchAgentPaneAction(activePane.id, { action: "open_thread", threadId });
  }

  async function resumeAgentSession(item: AgentSessionHistoryItem): Promise<string | null> {
    if (!selectedRoomId) return "Open a room first to resume sessions.";
    if (panes.length >= 16) return "The room has reached its pane limit.";
    if (item.kind === "codex") {
      if (!item.threadId) return "This session cannot be resumed.";
      if (!isCodexEnabled) return "Codex is not enabled in this workspace.";
      try {
        const created = await api.createPane(
          selectedRoomId,
          paneTitleForMode("TERMINAL", panes.length + 1),
          "TERMINAL",
          { terminalRuntimeId: "cli:codex" }
        );
        registerCliResumeIntent(created.id, { threadId: item.threadId });
        setPanes((current) => [...current.filter((pane) => pane.id !== created.id), created]);
        setSelectedPaneId(created.id);
        return null;
      } catch (err) {
        return err instanceof Error ? err.message : "Codex CLI resume failed";
      }
    }
    const runtimeId = item.threadSource;
    if (!runtimeId) return "This session has no runtime to resume into.";
    if (!item.taskId) return "This session cannot be resumed.";
    try {
      const created = await api.createPane(
        selectedRoomId,
        paneTitleForMode("TERMINAL", panes.length + 1),
        "TERMINAL",
        { terminalRuntimeId: runtimeId }
      );
      registerCliResumeIntent(created.id, { taskId: item.taskId });
      setPanes((current) => [...current.filter((pane) => pane.id !== created.id), created]);
      setSelectedPaneId(created.id);
      return null;
    } catch (err) {
      const message = err instanceof Error ? err.message : "CLI resume failed";
      if (/take control/i.test(message)) {
        return "Open this CLI pane once, then press Resume again.";
      }
      return message;
    }
  }

  const cliDockContent = (
    <LazyCliDock
      canManage={auth?.user?.role === "ADMIN"}
      cliImagePreviewLimit={cliImagePreviewLimit}
      warmRoomEnabled={warmRoomEnabled}
      warmConnectedPaneLimit={warmConnectedPaneLimit}
      onCliImagePreviewLimitChange={setCliImagePreviewLimit}
      onWarmRoomEnabledChange={(enabled) => {
        setWarmRoomEnabled(writeStoredWarmRoomEnabled(enabled));
      }}
      onWarmConnectedPaneLimitChange={(limit) => {
        setWarmConnectedPaneLimit(writeStoredWarmRoomConnectedPaneLimit(limit));
      }}
      onOpenRestartAll={openCliRuntimeRestartAllDialog}
      restartAllPending={cliRuntimeRestartAllPending}
    />
  );
  const renderSideSurfaceContent = (surface: SideSurface, onClose?: () => void, onNavigate?: (id: string) => void) =>
    surface === "rooms" ? (
      onNavigate ? cloneElement(roomsSurfaceContent, { ref: undefined }) : roomsSurfaceContent
    ) : surface === "room-agent" ? (
      <LazyRoomAgentDock
        activeRoom={activeRoom}
        selectedBrowserPaneId={activePane?.mode === "BROWSER" && activePane.id === selectedPaneId ? activePane.id : undefined}
        isCodexEnabled={isCodexEnabled}
        refreshKey={roomEvents.at(-1)?.id ?? null}
      />
    ) : surface === "settings" ? (
      <AgentSettingsDock
        adminMode={shellMode !== "desktop" || isAdminMode}
        onOpenSetup={() => onNavigate ? onNavigate("setup-connections") : openManage("setup-connections")}
        activePane={activePane}
        currentAppearance={modernAppearance}
        currentIconPack={modernIconPack}
        currentUiTheme={uiTheme}
        isCodexEnabled={isCodexEnabled}
        canManageCliRuntimes={auth?.user?.role === "ADMIN"}
        canManageDiagnostics={auth?.user?.role === "ADMIN"}
        canManageSourceControl={auth?.user?.role === "ADMIN"}
        canManageTelegram={auth?.user?.role === "ADMIN"}
        suppressNotifications={suppressNotifications}
        providerSettings={providerSettings}
        providers={providers}
        onSuppressNotificationsChange={(suppressed) => {
          setSuppressNotifications(writeStoredSuppressNotifications(suppressed));
        }}
        onProviderSettingsRefresh={setProviderSettings}
        onUiThemeApply={async ({ appearance, iconPack, theme }) => {
          writeModernAppearance(runtime.platform.localStorage, appearance);
          writeModernIconPack(runtime.platform.localStorage, iconPack);
          writeUiTheme(runtime.platform.localStorage, theme);
          try {
            await api.updateUserSettings({
              modernAppearance: appearance,
              modernIconPack: iconPack,
              uiTheme: theme
            });
          } catch {
            // offline fallback
          }
          runtime.platform.reloadPage();
        }}
        auth={auth}
        onAuthRefresh={refresh}
      />
    ) : surface === "media" ? (
      <LazyMediaDock activeRoom={activeRoom} refreshKey={latestArtifactEventId} />
    ) : surface === "streaming" ? (
      <LazyStreamingDock />
    ) : surface === "cli" ? (
      cliDockContent
    ) : surface === "agent-sessions" ? (
      <LazyAgentSessionsDock
        activePaneLabel={activePane ? displayPaneTitle(activePane) : null}
        canResume={Boolean(selectedRoomId)}
        codexEnabled={isCodexEnabled}
        onResume={resumeAgentSession}
      />
    ) : surface === "agent-files" ? (
      <LazyAgentFilesDock activeRoom={activeRoom} refreshKey={latestArtifactEventId} />
    ) : surface === "shared-chat" ? (
      <LazySharedChatDock />
    ) : surface === "clipboard" ? (
      <LazyClipboardDock
        canInsert={activePane?.mode === "CHAT" || activePane?.mode === "TERMINAL"}
        activePaneLabel={activePane ? displayPaneTitle(activePane) : null}
        onInsert={insertClipboardItem}
        onOpenStickyNote={onNavigate ? () => onNavigate("sticky-note") : openStickyNote}
        onClose={() => {
          if (onClose) { onClose(); return; }
          setIsDesktopSideSurfaceOpen(false);
          closeCompactSideSurface();
        }}
      />
    ) : surface === "tasks" ? (
      <LazyTaskDock
        canInsert={activePane?.mode === "CHAT" || activePane?.mode === "TERMINAL"}
        activePaneLabel={activePane ? displayPaneTitle(activePane) : null}
        onInsert={insertTaskItem}
      />
    ) : surface === "links" ? (
      <LinksPanel onOpen={link => {
        if (onNavigate && link.openMode !== "NEW_TAB" && !isYouTubeUrl(link.url)) {
          setWorkspaceUserLink(link);
          onNavigate("link-preview");
        } else openUserLink(link);
      }} />
    ) : (
      <HealthDock
        readiness={readiness}
        mcp={mcp}
        latestSmoke={latestMcpSmoke}
        providers={providers}
        models={models}
        observability={observability}
        workerReadiness={workerReadiness}
        storageReadiness={storageReadiness}
      />
    );

  const sideSurfaceContent = renderSideSurfaceContent(activeSideSurface);

  const targetablePanes = useMemo(() => {
    const roomPanes = panes.filter(
      (p) => p.roomId === activeRoom?.id && !p.isClosed && !floatingYouTubePaneIds.has(p.id)
    );
    const nonMinimized = roomPanes.filter((p) => !p.isMinimized);
    return nonMinimized.length > 0 ? nonMinimized : roomPanes;
  }, [panes, activeRoom?.id, floatingYouTubePaneIds]);

  const handleSnipCapture = useStableCallback(async (file: File, targetPaneId?: string | null, captureRoomId?: string, signal?: AbortSignal) => {
    const assertCurrent = () => {
      if (signal?.aborted) throw new DOMException("Capture cancelled", "AbortError");
      if (!activeRoom || selectedRoomIdRef.current !== activeRoom.id || (captureRoomId && activeRoom.id !== captureRoomId)) {
        throw new Error("The room changed. Close Snip Tool and capture again in the current room.");
      }
    };
    assertCurrent();
    // Explicit null means Media Dock, never a fallback to a different pane.
    const resolvedPane = targetPaneId ? panes.find(p => p.id === targetPaneId && p.roomId === activeRoom!.id && !p.isClosed) : null;
    if (targetPaneId && !resolvedPane) throw new Error("The selected pane is no longer available. Choose another pane or Media Dock.");
    if (resolvedPane?.isMinimized) await restorePane(resolvedPane);
    assertCurrent();
    if (resolvedPane && !panesRef.current.some(p => p.id === resolvedPane.id && !p.isClosed && p.roomId === activeRoom!.id)) {
      throw new Error("The selected pane is no longer available. Choose another pane or Media Dock.");
    }
    if (resolvedPane) setSelectedPaneId(resolvedPane.id);
    await routeClipImage(file, {
      roomId: activeRoom!.id,
      paneId: resolvedPane?.id ?? null,
      paneMode: resolvedPane?.mode ?? null
    }, signal);
  });

  if (!auth || !setupStatus) {
    return (
      <AppIconProvider pack={modernIconPack}>
        <AuthenticationBootstrap
          error={authBootstrapError}
          onRetry={() => {
            setAuthBootstrapError(null);
            refresh().catch((err: unknown) => {
              if (!appMountedRef.current) return;
              setAuthBootstrapError(err instanceof Error ? err.message : "Owner setup status is unavailable.");
            });
          }}
        />
      </AppIconProvider>
    );
  }

  if (!auth.isAuthenticated && (setupStatus.setupRequired || auth.isSetupRequired)) {
    return (
      <AppIconProvider pack={modernIconPack}>
        <OwnerSetupScreen expiresAt={setupStatus.expiresAt} onClaim={handleOwnerClaim} />
      </AppIconProvider>
    );
  }

  if (!auth.isAuthenticated) {
    return (
      <AppIconProvider pack={modernIconPack}>
        <LoginScreen
          auth={auth}
          colorMode={uiTheme !== "classic" ? modernColorMode : null}
          modern={uiTheme !== "classic"}
          onLogin={handleLogin}
        />
      </AppIconProvider>
    );
  }

  if (isOskKeyboardOpen || workspaceKeyboardHost) oskKeyboardMountedRef.current = true;

  const vibeMusicPlayer = (
    <VibeMusicPlayer
      activeRoomId={activeRoom?.id}
      mobile={shellMode === "mobile"}
      open={isVibeMusicOpen || Boolean(workspaceMusicHost)}
      portalTarget={workspaceMusicHost}
      onOpenChange={open => { if (!open && workspaceMusicHost) workspaceMusicBack.current?.(); else setIsVibeMusicOpen(open); }}
      onOpenYouTube={(url) => { void addPane("YOUTUBE", url); }}
      roomTheme={roomTheme}
      triggerRef={vibeMusicButtonRef}
    />
  );

  const snipToolOverlay = isSnipToolOpen ? (
    <SnipToolOverlay
      isOpen={isSnipToolOpen}
      roomId={activeRoom?.id}
      onClose={() => setIsSnipToolOpen(false)}
      isMobile={shellMode === "mobile"}
      activePaneId={activePane && !activePane.isMinimized ? activePane.id : null}
      activePaneTitle={activePane ? activePane.title || activePane.mode : null}
      activePaneMode={activePane?.mode ?? null}
      availablePanes={targetablePanes.map((p) => ({
        id: p.id,
        title: p.title || p.mode,
        mode: p.mode
      }))}
      onCapture={handleSnipCapture}
    />
  ) : null;

  const oskKeyboard = oskKeyboardMountedRef.current ? (
    <RecoverableSurface fallback={null}>
      <LazyOnScreenKeyboard
        mobile={shellMode === "mobile"}
        open={isOskKeyboardOpen || Boolean(workspaceKeyboardHost)}
        portalTarget={workspaceKeyboardHost}
        onInput={routeOnScreenKeyboardInput}
        onShortcut={routeCliShortcut}
        onOpenChange={open => { if (!open && workspaceKeyboardHost) workspaceKeyboardBack.current?.(); else setIsOskKeyboardOpen(open); }}
        roomTheme={roomTheme}
      />
    </RecoverableSurface>
  ) : null;

  const stickyNoteLayer = shellMode === "mobile" ? null : (
    <StickyNoteLayer
      windows={stickyWindows}
      onClose={closeStickyWindow}
      onUpdateText={(id, text) => updateStickyWindow(id, { text })}
      onUpdateColor={(id, color) => updateStickyWindow(id, { color })}
      onUpdatePosition={(id, x, y) => updateStickyWindow(id, { x, y })}
      onBringToFront={bringStickyWindowToFront}
    />
  );

  const isHeaderDockActive = !isRoomToolbarHidden && !(shellMode === "mobile" && isMobilePaneFocusMode && Boolean(activePane));

  const desktopWidgetsLayer = shellMode === "mobile" ? null : (
    <DesktopWidgetsLayer
      widgetsController={desktopWidgets}
      isMultiColumn={paneGridColumnCount >= 2}
      isHeaderDockActive={isHeaderDockActive}
    />
  );

  if (auth?.isAuthenticated && appView === "benchmark") {
    const benchmarkContent = (
      <RecoverableSurface fallback={<div className="page-loading" role="status">Loading benchmark…</div>}>
        <LazyBenchmarkPage onBack={closeBenchmark} />
      </RecoverableSurface>
    );
    return (
      <AppIconProvider pack={modernIconPack}>
        {vibeMusicPlayer}
        {oskKeyboard}
        {stickyNoteLayer}
        {desktopWidgetsLayer}
        {uiTheme !== "classic" ? (
          <div
            className="modern-theme-page"
            data-ui-theme="modern"
            data-color-mode={modernColorMode}
            data-icon-pack={modernIconPack}
            data-room-theme={roomTheme}
          >
            {benchmarkContent}
          </div>
        ) : benchmarkContent}
      </AppIconProvider>
    );
  }

  if (auth?.isAuthenticated && appView === "help") {
    const helpContent = (
        <RecoverableSurface fallback={<div className="page-loading" role="status">Loading Help…</div>}>
          <LazyHelpPage onBack={closeHelp} />
        </RecoverableSurface>
    );
    return (
      <AppIconProvider pack={modernIconPack}>
        {vibeMusicPlayer}
        {oskKeyboard}
        {stickyNoteLayer}
        {desktopWidgetsLayer}
        {uiTheme !== "classic" ? (
          <div
            className={
              uiTheme === "codex"
                ? "modern-theme-page codex-theme-page"
                : uiTheme === "motion"
                  ? "modern-theme-page motion-theme-page"
                  : "modern-theme-page"
            }
            data-ui-theme={uiTheme}
            data-interface-theme={uiTheme}
            data-color-mode={modernColorMode}
            data-icon-pack={modernIconPack}
            data-room-theme={roomTheme}
          >
            {helpContent}
          </div>
        ) : (
          <div
            className="space-shell classic-theme-page"
            data-ui-theme="classic"
            data-interface-theme="classic"
            data-room-theme={roomTheme}
            data-icon-pack={modernIconPack}
          >
            {helpContent}
          </div>
        )}
      </AppIconProvider>
    );
  }

  const isMobilePaneFocused = shellMode === "mobile" && isMobilePaneFocusMode && Boolean(activePane);
  const showPaneNavigation = !isMobilePaneFocused && showMinimizedBar;
  const shellClassName = ["space-shell", `shell-${shellMode}`, isRoomFocusMode ? "room-focus-mode" : ""].filter(Boolean).join(" ");
  const workspaceClassName = ["workspace", showInlineSideSurface ? "" : "side-surface-hidden"].filter(Boolean).join(" ");
  const boardClassName = ["board", showPaneNavigation ? "has-pane-navigation" : ""].filter(Boolean).join(" ");
  const mountedRoomRuntimeIds = selectedRoomId
    ? Array.from(new Set(
        [selectedRoomId, displayedRoomId, preparingRoomId, ...warmRoomIds]
          .filter((roomId): roomId is string => Boolean(roomId))
      ))
    : [];

  function renderRoomRuntimeLayer(roomId: string) {
    const isActive = roomId === selectedRoomId;
    const warmRecencyRank = warmRoomIds.indexOf(roomId);
    const presentationState =
      roomId === preparingRoomId
        ? "preparing"
        : roomId === displayedRoomId
          ? preparingRoomId
            ? "held"
            : "displayed"
          : "hidden";
    const isPresented = presentationState !== "hidden";
    const isInteractive = presentationState === "displayed";
    const acceptsTerminalOutput = presentationState === "preparing" || presentationState === "displayed";
    const cached = roomRuntimes[roomId];
    if (!isActive && !cached) return null;
    const layerPanes = isActive ? panes : cached?.panes ?? [];
    const layerTurns = isActive ? turns : cached?.turns ?? [];
    const layerEvents = isActive ? roomEvents : cached?.events ?? [];
    const layerSelectedPaneId = isActive ? selectedPaneId : cached?.selectedPaneId ?? null;
    const layerPaneLoadState = roomPaneLoadStates[roomId] ?? "loading";
    const layerRoom = rooms.find((room) => room.id === roomId) ?? null;
    const roomCategoryFilter = activeCategoryColorByRoom[roomId] ?? null;
    const layerRenderPanes = roomCategoryFilter
      ? layerPanes.filter((pane) => pane.categoryColor === roomCategoryFilter)
      : layerPanes;
    const layerVisiblePanes = layerRenderPanes.filter((pane) => (shellMode === "mobile" || !pane.isMinimized) && !floatingYouTubePaneIds.has(pane.id));
    // A stored layout may outlive pane creation/closure or a shell mode change.
    // Fall back to the existing grid until it covers the current room exactly.
    const savedControlLayout = controlLayouts[roomId];
    const layerControlLayout = savedControlLayout?.mode === "CUSTOM"
      && !layerPanes.some(pane => pane.isMaximized)
      && layerRoom?.paneLayoutColumns !== 0
      && savedControlLayout.placements.length === layerPanes.length
      && layerPanes.every(pane => savedControlLayout.placements.some(placement => placement.paneId === pane.id))
      ? savedControlLayout : null;
    const layerFullscreenLayout = layerRoom?.paneLayoutColumns === 0;
    const layerShellVisiblePaneIds = new Set(
      shellVisiblePaneIds(layerPanes, layerSelectedPaneId, shellMode, layerFullscreenLayout)
    );
    const layerShellVisiblePanes = layerVisiblePanes.filter((pane) =>
      layerShellVisiblePaneIds.has(pane.id)
    );
    const layerActivePane =
      layerShellVisiblePanes.find((pane) => pane.id === layerSelectedPaneId) ??
      layerShellVisiblePanes[0] ??
      null;
    const layerDensity = isActive ? paneDensity : paneDensityFor(shellMode, layerVisiblePanes.length);
    const layerColumnCount = isActive
      ? paneGridColumnCount
      : resolvePaneGridColumnCount({
          shellMode,
          paneDensity: layerDensity,
          containerWidth: paneGridWidth,
          paneLayoutColumns: layerRoom?.paneLayoutColumns ?? null,
          visiblePaneCount: layerVisiblePanes.length,
          forceTabletTwoColumns: uiTheme !== "classic"
        });
    const layerPlacements = isActive
      ? paneGridPlacements
      : resolvePaneGridPlacements(layerVisiblePanes, layerColumnCount, new Map());
    const layerLatestTurnByPane = new Map<string, Turn>();
    for (const turn of layerTurns) {
      if (turn.paneId && !layerLatestTurnByPane.has(turn.paneId)) layerLatestTurnByPane.set(turn.paneId, turn);
    }
    const layerLatestCompletionByPane = new Map<string, SpaceEvent>();
    for (const event of layerEvents) {
      if (event.type === "TURN_COMPLETED" && event.paneId && !layerLatestCompletionByPane.has(event.paneId)) {
        layerLatestCompletionByPane.set(event.paneId, event);
      }
    }
    const layerAgentNumberByPaneId = new Map(layerPanes.map((pane, index) => [pane.id, index + 1]));
    const bootstrappedPaneIds = new Set(cached?.bootstrappedPaneIds ?? []);
    const prefillReadyPaneIds = new Set(cached?.prefillReadyPaneIds ?? []);
    const layerTerminalPrefillReady = layerRenderPanes
      .filter((pane) => pane.mode === "TERMINAL" && !pane.isMinimized)
      .every((pane) => prefillReadyPaneIds.has(pane.id));
    const unorderedTerminalBootstrapPaneIds = layerRenderPanes
      .filter((pane) => pane.mode === "TERMINAL" && !pane.isMinimized && !pane.id.startsWith("pane:optimistic-"))
      .map((pane) => pane.id);
    const priorityTerminalPaneId = layerActivePane?.mode === "TERMINAL" && !layerActivePane.id.startsWith("pane:optimistic-")
      ? layerActivePane.id
      : null;
    const terminalBootstrapPaneIds = priorityTerminalPaneId
      ? [
          priorityTerminalPaneId,
          ...unorderedTerminalBootstrapPaneIds.filter((paneId) => paneId !== priorityTerminalPaneId)
        ]
      : unorderedTerminalBootstrapPaneIds;
    const layerVisiblePaneCount = (shellMode === "mobile" || layerFullscreenLayout) && layerActivePane ? 1 : layerVisiblePanes.length;
    const layerHasMaximizedPane = shellMode !== "mobile" && layerVisiblePanes.some((pane) => pane.isMaximized);
    const layerHeight = (layerRoom?.paneLayoutHeight ?? 1) as 1 | 2 | 3 | 4;
    const {
      naturalRows: layerNaturalRows,
      naturalEmptySlots: layerNaturalEmptySlots,
      actualBaseRows: layerCalculatedBaseRows
    } = calculatePaneGridBaseRows({
      placements: layerPlacements,
      visiblePaneCount: layerVisiblePanes.length,
      columnCount: layerColumnCount,
      targetEmptySlots: roomExtraEmptySlots[roomId]
    });
    const layerActualBaseRows = layerFullscreenLayout ? 1 : layerCalculatedBaseRows;
    const layerExplicitHeight =
      layerHeight > 1 &&
      shellMode !== "mobile" &&
      !layerHasMaximizedPane &&
      !layerFullscreenLayout &&
      layerVisiblePanes.length > 0;
    const layerGridGapPx = layerDensity === "dense" || layerDensity === "tight" ? 9.6 : 12;
    const layerEffectiveContainerHeight =
      paneGridHeight > 0
        ? paneGridHeight
        : typeof window !== "undefined" && window.innerHeight > 0
          ? Math.max(window.innerHeight - 120, 480)
          : 600;
    const layerAvailableHeight = Math.max(0, layerEffectiveContainerHeight - (layerActualBaseRows - 1) * layerGridGapPx);
    const layerBaselineRowPx = Math.max(
      layerActualBaseRows > 0 ? layerAvailableHeight / layerActualBaseRows : 192,
      192
    );
    const layerRowPx = layerExplicitHeight ? Math.round(layerBaselineRowPx * layerHeight) : 0;

    const staticEmptyGridSlots: { rowIndex: number; columnStart: number }[] = [];
    if (shellMode !== "mobile" && (layerColumnCount > 1 || layerActualBaseRows > 1) && !layerHasMaximizedPane && layerVisiblePanes.length > 0) {
      const occupied = Array.from({ length: layerActualBaseRows }, () => Array(layerColumnCount).fill(false));
      for (const pane of layerVisiblePanes) {
        const placement = layerPlacements.get(pane.id);
        if (!placement) continue;
        for (let c = 0; c < placement.effectiveSpan; c++) {
          const colIdx = placement.columnStart - 1 + c;
          const rowArr = occupied[placement.rowIndex];
          if (rowArr && colIdx < layerColumnCount) {
            rowArr[colIdx] = true;
          }
        }
      }
      for (let r = 0; r < layerActualBaseRows; r++) {
        for (let c = 0; c < layerColumnCount; c++) {
          if (!occupied[r]?.[c]) {
            staticEmptyGridSlots.push({ rowIndex: r, columnStart: c + 1 });
          }
        }
      }
    }

    const emptyGridSlots: { rowIndex: number; columnStart: number; precedingPaneId: string | null }[] = [];
    if (draggedPaneId && shellMode !== "mobile" && (layerColumnCount > 1 || layerActualBaseRows > 1) && !layerHasMaximizedPane && layerVisiblePanes.length > 0) {
      const occupied = Array.from({ length: layerActualBaseRows }, () => Array(layerColumnCount).fill(false));
      for (const pane of layerVisiblePanes) {
        if (pane.id === draggedPaneId) continue;
        const placement = layerPlacements.get(pane.id);
        if (!placement) continue;
        for (let c = 0; c < placement.effectiveSpan; c++) {
          const colIdx = placement.columnStart - 1 + c;
          const rowArr = occupied[placement.rowIndex];
          if (rowArr && colIdx < layerColumnCount) {
            rowArr[colIdx] = true;
          }
        }
      }
      for (let r = 0; r < layerActualBaseRows; r++) {
        for (let c = 0; c < layerColumnCount; c++) {
          if (!occupied[r]?.[c]) {
            let precedingPaneId: string | null = null;
            let maxPos = -1;
            for (const pane of layerVisiblePanes) {
              if (pane.id === draggedPaneId) continue;
              const pl = layerPlacements.get(pane.id);
              if (!pl) continue;
              const pos = pl.rowIndex * layerColumnCount + (pl.columnStart - 1);
              const currentSlotPos = r * layerColumnCount + c;
              if (pos < currentSlotPos && pos > maxPos) {
                maxPos = pos;
                precedingPaneId = pane.id;
              }
            }
            emptyGridSlots.push({ rowIndex: r, columnStart: c + 1, precedingPaneId });
          }
        }
      }
    }

    return (
      <div
        key={roomId}
        className="room-runtime-layer"
        data-room-runtime-id={roomId}
        data-presentation-state={presentationState}
        data-reveal-state={isActive && preparingRoomId === roomId ? "preparing" : "ready"}
        data-warm-room-admission-state={
          isActive
            ? "active"
            : roomId === preparingRoomId
              ? "preparing"
              : roomId === displayedRoomId
                ? "displayed"
                : "warm"
        }
        data-warm-room-recency-rank={warmRecencyRank >= 0 ? warmRecencyRank + 1 : undefined}
        data-terminal-prefill-ready={layerTerminalPrefillReady ? "true" : "false"}
        aria-hidden={!isInteractive}
        inert={isInteractive ? undefined : true}
      >
        {layerPanes.length === 0 && layerPaneLoadState === "loading" ? (
          <div className="empty-state" role={isInteractive ? "status" : undefined}>
            <Loader2 aria-hidden="true" />
            <h3>Loading panes</h3>
          </div>
        ) : layerPanes.length === 0 && layerPaneLoadState === "error" ? (
          <div className="empty-state" role={isInteractive ? "alert" : undefined}>
            <Grid2X2 aria-hidden="true" />
            <h3>Unable to load panes</h3>
          </div>
        ) : layerPanes.length === 0 ? (
          <div
            className="empty-state room-empty-state"
            role={isInteractive ? "region" : undefined}
            aria-label={isInteractive ? "Empty room quick start" : undefined}
          >
            <Grid2X2 aria-hidden="true" />
            <h3>Start your workspace</h3>
            <p>Choose a pane to begin working in this room.</p>
            <div className="empty-state-actions" aria-label="Quick start" aria-busy={paneCreationPendingMode !== null}>
              <button
                onClick={() => void addPane("TERMINAL")}
                disabled={!isInteractive || !selectedRoomId || paneCreationPendingMode !== null || cliPaneCreationPending}
              >
                {paneCreationPendingMode === "TERMINAL" ? <Loader2 className="spin" aria-hidden="true" /> : <Terminal aria-hidden="true" />}
                {paneCreationPendingMode === "TERMINAL" ? "Opening CLI…" : "Open CLI"}
              </button>
              <button
                onClick={() => void addPane("CHAT")}
                disabled={!isInteractive || !selectedRoomId || paneCreationPendingMode !== null || cliPaneCreationPending}
              >
                {paneCreationPendingMode === "CHAT" ? <Loader2 className="spin" aria-hidden="true" /> : <MessageSquare aria-hidden="true" />}
                {paneCreationPendingMode === "CHAT" ? "Opening Chat…" : "Open Chat"}
              </button>
              <button
                onClick={() => void addPane("BROWSER")}
                disabled={!isInteractive || !selectedRoomId || paneCreationPendingMode !== null || cliPaneCreationPending}
              >
                {paneCreationPendingMode === "BROWSER" ? <Loader2 className="spin" aria-hidden="true" /> : <Eye aria-hidden="true" />}
                {paneCreationPendingMode === "BROWSER" ? "Opening Browser…" : "Open Browser"}
              </button>
            </div>
          </div>
        ) : layerRenderPanes.length === 0 ? (
          <div className="empty-state" role={isInteractive ? "status" : undefined}>
            <Palette aria-hidden="true" />
            <h3>No panes match this color</h3>
          </div>
        ) : (
          <TerminalBootstrapBoundary paneIds={terminalBootstrapPaneIds}>
            {(terminalBootstrapBarriers) => (
              <div
                ref={isActive ? paneGridRef : undefined}
                className={layerHasMaximizedPane ? "pane-grid maximized" : "pane-grid"}
                data-density={layerDensity}
                data-shell-mode={shellMode}
                data-pane-count={layerRenderPanes.length}
                data-visible-pane-count={layerVisiblePaneCount}
                data-column-count={layerColumnCount}
                data-pane-layout-columns={layerRoom?.paneLayoutColumns ?? "automatic"}
                data-pane-layout-height={layerRoom?.paneLayoutHeight ?? 1}
                data-fullscreen-layout={layerFullscreenLayout ? "true" : undefined}
                style={{
                  gridTemplateColumns: layerFullscreenLayout
                    ? "minmax(0, 1fr)"
                    : `repeat(${layerColumnCount}, minmax(0, 1fr))`,
                  ...(shellMode !== "mobile" && layerControlLayout ? {position:"relative",display:"block",minHeight:`${Math.max(30,...layerControlLayout.placements.map(p=>p.y+p.height))*12}px`} : {}),
                  ...(shellMode !== "mobile" && layerExplicitHeight && layerRowPx > 0
                    ? {
                        gridTemplateRows: `repeat(${layerActualBaseRows}, ${layerRowPx}px)`,
                        gridAutoRows: `${layerRowPx}px`
                      }
                    : {
                        gridTemplateRows: shellMode === "mobile" || layerFullscreenLayout
                          ? "minmax(0, 1fr)"
                          : `repeat(${layerActualBaseRows}, minmax(12rem, 1fr))`
                      })
                }}
              >
                {layerRenderPanes.map((pane) => {
                  const latestCompletion = layerLatestCompletionByPane.get(pane.id) ?? null;
                  const placement = layerPlacements.get(pane.id);
                  return (
                    <PaneCard
                      key={pane.id}
                      roomProjectPath={layerRoom?.projectPath}
                      controlPlacement={shellMode !== "mobile" && !pane.isMinimized ? layerControlLayout?.placements.find(p=>p.paneId===pane.id) : undefined}
                      pane={shellMode === "mobile" && pane.isMinimized ? { ...pane, isMinimized: false } : pane}
                      agentNumber={layerAgentNumberByPaneId.get(pane.id) ?? 1}
                      latestTurn={layerLatestTurnByPane.get(pane.id) ?? null}
                      latestCompletion={latestCompletion}
                      hasPendingCompletion={Boolean(
                        pendingPaneCompletionEventId(paneCompletionLifecycle, pane.id)
                      )}
                      isTarget={isPresented && layerActivePane?.id === pane.id}
                      isMoveDialogOpen={isInteractive && paneMoveDialog?.pane.id === pane.id}
                      isVisibleInShell={isPresented && (layerShellVisiblePaneIds.has(pane.id) || floatingYouTubePaneIds.has(pane.id))}
                      isFloatingYouTube={pane.mode === "YOUTUBE" && floatingYouTubePaneIds.has(pane.id)}
                      onToggleYouTubeFloating={pane.mode === "YOUTUBE" ? () => toggleYouTubeFloating(pane.id) : undefined}
                      maskSensitiveData={maskSensitiveData}
                      isTerminalOutputVisible={
                        acceptsTerminalOutput &&
                        layerShellVisiblePaneIds.has(pane.id)
                      }
                      isMobilePaneFocused={isInteractive && isMobilePaneFocused}
                      oskOpen={isOskKeyboardOpen}
                      browserObserverOnly={auth?.user?.automationScope === "APP_DIAGNOSTICS"}
                      terminalObserverOnly={auth?.user?.automationScope === "APP_DIAGNOSTICS"}
                      uiTheme={uiTheme}
                      shellMode={shellMode}
                      codexTurnsEnabled={codexTurnsEnabled}
                      codexEnvironment={codexEnvironmentSummary}
                      cliRuntimeSettings={cliRuntimeSettings}
                      canMoveToAnotherRoom={rooms.some((room) => room.id !== pane.roomId)}
                      draggedPaneId={draggedPaneId}
                      dragOverPaneId={paneDragOverId}
                      dragOverPosition={paneDragOverPosition}
                      paneReorderPending={paneReorderPending}
                      onPaneDragStart={paneCardOnDragStart}
                      onPaneDragEnd={paneCardOnDragEnd}
                      onPaneDragOver={paneCardOnDragOver}
                      onPaneDragLeave={paneCardOnDragLeave}
                      onPaneDrop={paneCardOnDrop}
                      onTarget={paneCardOnTarget}
                      onMove={paneCardOnMove}
                      onPaneUpdated={paneCardOnPaneUpdated}
                      onOpenExistingPane={paneCardOnOpenExisting}
                      onClose={paneCardOnClose}
                      onMaximize={paneCardOnMaximize}
                      onMinimize={paneCardOnMinimize}
                      onMobilePaneFocusChange={paneCardOnMobilePaneFocusChange}
                      onGrowColumnSpan={paneCardOnGrowColumnSpan}
                      onResetColumnSpan={paneCardOnResetColumnSpan}
                      onToggleColumnSpan={paneCardOnToggleColumnSpan}
                      onSplit={paneCardOnSplit}
                      isFullscreenLayout={layerFullscreenLayout}
                      fullscreenIndex={Math.max(0, layerVisiblePanes.findIndex((candidate) => candidate.id === pane.id))}
                      fullscreenCount={layerVisiblePanes.length}
                      onFullscreenNavigate={paneCardOnFullscreenNavigate}
                      onRestoreLayout={paneCardOnRestoreLayout}
                      effectiveColumnSpan={placement?.effectiveSpan ?? 1}
                      rowSpan={1}
                      columnStart={placement?.columnStart ?? 1}
                      rowIndex={placement?.rowIndex ?? 0}
                      canGrowColumnSpan={placement?.canGrow ?? false}
                      canResetColumnSpan={placement?.canReset ?? false}
                      terminalFontSize={terminalFontSize}
                      hideCliFloats={cliFloatsHidden}
                      showSessionDebugIds={showSessionDebugIds}
                      cliDebugModeEnabled={cliDebugModeEnabled}
                      onCliDebugModeChange={setCliDebugModeEnabled}
                      cliMemorySaveModelId={cliMemorySaveModelId}
                      cliImagePreviewLimit={cliImagePreviewLimit}
                      terminalBootstrapBarrier={terminalBootstrapBarriers.get(pane.id)}
                      shouldBootstrapTerminal={
                        !pane.id.startsWith("pane:optimistic-") &&
                        (!pane.isMinimized || bootstrappedPaneIds.has(pane.id) || (shellMode === "mobile" && layerShellVisiblePaneIds.has(pane.id)))
                      }
                      prefillInitialReplay={presentationState === "hidden" && !pane.isMinimized}
                      shouldLoadHarness={shouldLoadHarnessPane(presentationState, layerTerminalPrefillReady)}
                      // Only the selected room can acknowledge this reveal.
                      // Keep unrelated resident panes memoized across switches;
                      // recordTerminalRevealReady still rejects stale rooms.
                      revealGeneration={isActive ? roomPresentationGenerationRef.current : 0}
                      onTerminalBootstrapped={paneCardOnTerminalBootstrapped}
                      onTerminalPrefillReadyChange={paneCardOnTerminalPrefillReadyChange}
                      onTerminalRevealReady={paneCardOnTerminalRevealReady}
                    />
                  );
                })}
                {!draggedPaneId && staticEmptyGridSlots.map((slot) => (
                  <div
                    key={`static-empty-${slot.rowIndex}-${slot.columnStart}`}
                    className="pane-grid-empty-slot"
                    style={{
                      gridRow: slot.rowIndex + 1,
                      gridColumn: slot.columnStart
                    }}
                    aria-hidden="true"
                  />
                ))}
                {emptyGridSlots.map((slot) => {
                  const slotKey = `slot-${slot.rowIndex}-${slot.columnStart}`;
                  const isHovered = dragOverSlotKey === slotKey;
                  return (
                    <div
                      key={slotKey}
                      className={`pane-grid-drop-slot${isHovered ? " is-hovered" : ""}`}
                      style={{
                        gridRow: slot.rowIndex + 1,
                        gridColumn: slot.columnStart
                      }}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (event.dataTransfer) {
                          event.dataTransfer.dropEffect = "move";
                        }
                        setDragOverSlotKey(slotKey);
                      }}
                      onDragLeave={() => {
                        if (dragOverSlotKey === slotKey) {
                          setDragOverSlotKey(null);
                        }
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        const fallbackPane = layerVisiblePanes.find((candidate) => candidate.id !== draggedPaneId);
                        if (slot.precedingPaneId) {
                          void handlePaneDrop(slot.precedingPaneId, "after", slot.columnStart, slot.rowIndex);
                        } else if (fallbackPane) {
                          void handlePaneDrop(fallbackPane.id, "before", slot.columnStart, slot.rowIndex);
                        } else if (draggedPaneId) {
                          void handlePaneDrop(draggedPaneId, "after", slot.columnStart, slot.rowIndex);
                        }
                      }}
                    >
                      <div className="pane-grid-drop-slot-indicator">
                        <MoveHorizontal aria-hidden="true" />
                        <span>Drop pane here</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </TerminalBootstrapBoundary>
        )}
      </div>
    );
  }

  async function reopenPane(roomId: string, paneId: string) {
    try {
      const pane = await api.updatePane(paneId, { isClosed: false, isMinimized: false, status: "IDLE" });
      if (selectedRoomIdRef.current === roomId) {
        setPanes((current) => [...current.filter((candidate) => candidate.id !== pane.id), pane]);
        setSelectedPaneId(pane.id);
        setIsMobilePaneFocusMode(false);
        await refreshRoomEvents(roomId);
      } else {
        await selectRoom(roomId);
        setSelectedPaneId(pane.id);
        setIsMobilePaneFocusMode(false);
      }
      refreshToolbarSystemState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reopen window");
    }
  }

  async function reopenAllDetachedPanes() {
    try {
      const analytics = await api.systemAnalyticsCliSessions("10m").catch(() => null);
      const detached = analytics?.sessions.filter((s) => s.status === "RUNNING" && s.attachmentCount === 0) ?? [];
      if (detached.length === 0) return;
      const reopenedRoomIds = new Set<string>();
      for (const session of detached) {
        await api.updatePane(session.paneId, { isClosed: false, isMinimized: false, status: "IDLE" }).catch(() => null);
        reopenedRoomIds.add(session.roomId);
      }
      const currentRoomId = selectedRoomIdRef.current;
      if (currentRoomId && reopenedRoomIds.has(currentRoomId)) {
        await loadRoomRuntime(currentRoomId);
        await refreshRoomEvents(currentRoomId);
      } else if (detached[0]?.roomId) {
        await selectRoom(detached[0].roomId);
      }
      refreshToolbarSystemState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reopen detached windows");
    }
  }

  async function closeDetachedPane(paneId: string) {
    try {
      await api.closePane(paneId);
      setPanes((current) => current.filter((pane) => pane.id !== paneId));
      refreshToolbarSystemState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close window");
    }
  }

  const showResourceIndicatorRail = (resourceIndicatorsVisible || showMinimizedBarToggle) && (isRoomToolbarHidden || isMobilePaneFocused);
  const renderToolbarMetrics = (hideTrigger = true) => (
    <ToolbarMetrics
      hideTrigger={hideTrigger}
      ref={toolbarMetricsRef}
      presentation="drawer"
      onOpenResources={auth?.user?.role === "ADMIN" ? () => openSystemResources() : undefined}
      allowChanges={shellMode !== "desktop" || isAdminMode}
      canManage={auth?.user?.role === "ADMIN"}
      environment={codexEnvironmentSummary}
      roomName={presentationRoom?.name}
      roomId={presentationRoom?.id}
      onOpenAnalytics={(tab) => {
        setIsMemoryWorkspaceOpen(false);
        setSystemAnalyticsTab(tab);
      }}
      onChanged={refreshToolbarSystemState}
      onReopenPane={reopenPane}
      onReopenAllDetached={reopenAllDetachedPanes}
      onCloseSession={closeDetachedPane}
    />
  );

  const setupConnectionsContent = auth?.user?.role === "ADMIN" ? (
              <SettingsSections>
                <SettingsDisclosure title="GitHub & Gitea" description="Connect repositories for publishing." scope="Installation" icon={GitBranch}>
                  <RecoverableSurface fallback={settingsCardLoadingFallback}><LazySourceControlPublishingCard canManage /></RecoverableSurface>
                </SettingsDisclosure>
                <SettingsDisclosure title="Telegram notifications" description="Get updates in Telegram." scope="Installation" icon={Bell}>
                  <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyTelegramIntegrationCard canManage isCodexEnabled={isCodexEnabled} /></RecoverableSurface>
                </SettingsDisclosure>
                <SettingsDisclosure title="Codex CLI defaults" description="Set defaults for future CLI sessions." scope="New sessions" icon={Terminal}>
                  <RecoverableSurface fallback={settingsCardLoadingFallback}><LazyCodexCliDefaultsCard client={api} isCodexEnabled={isCodexEnabled} /></RecoverableSurface>
                </SettingsDisclosure>
              </SettingsSections>
            ) : undefined;

  function renderWorkspaceManageAction(id: string, back: () => void, navigate: (id: string) => void = openManage, inline = false) {
              if (id === "space-cli-maintenance" || id === "cli-update-all" || id === "publish-space-release")
                return <LazyAdminOperationsDialog embedded initialTool={id === "publish-space-release" ? "release" : id === "cli-update-all" ? "update-all" : "maintenance"} onClose={back} />;
              if (id === "codex-lb-speed-control" || id === "cli-session-cleanup" || id === "codex-history-purge")
                return <LazyAdminCodexToolsDialog embedded initialTool={id === "codex-lb-speed-control" ? "speed" : id === "cli-session-cleanup" ? "cleanup" : "history"} isCodexEnabled={isCodexEnabled} anyCliEnabled={anyCliEnabled} onClose={back} />;
              if (id === "system-services") return <LazySystemServicesDialog embedded onClose={back} />;
              if (id === "user-management") return <LazyUserManagementDialog embedded currentUserId={auth?.user?.id} onClose={back} />;
              if (id === "setup-connections") return <LazySetupConnectionsWizard embedded open onOpenMaintenance={() => navigate("space-cli-maintenance")} connectionsContent={setupConnectionsContent} checks={api} finish={api.finishSetup} loadOverview={api.setupOverview} openLogin={async connection => {
                  if (!inline) { manageLoginPendingRef.current = true; setManageLoginPending(true); }
                  try { await openSetupConnectionLogin(connection); }
                  catch (error) { manageLoginPendingRef.current = false; setManageLoginPending(false); throw error; }
                }} onOpenChange={open => {
                  if (inline) { if (!open) back(); return; }
                  if (open) { manageLoginPendingRef.current = false; setIsServerActionsMenuOpen(true); setManageLoginPending(false); }
                  else if (manageLoginPendingRef.current) setIsServerActionsMenuOpen(false);
                  else back();
                }} />;
              return null;
  }

  function renderWorkspaceAction(id: string, { onBack, onNavigate, triggerRef }: {
    onBack: () => void; onNavigate: (id: string) => void; triggerRef: RefObject<HTMLButtonElement | null>;
  }) {
    let content;
    if (id === "vibe-music") return <WorkspacePortalMount onTargetChange={setWorkspaceMusicHost} onBack={onBack} onBackRef={workspaceMusicBack} />;
    if (id === "osk-keyboard") return <WorkspacePortalMount onTargetChange={setWorkspaceKeyboardHost} onBack={onBack} onBackRef={workspaceKeyboardBack} />;
    if (id === "workspace-room") {
      content = <WorkspaceRoomSettings actions={workspaceNavigationActions} detailActionIds={workspaceDetailActionIds} onNavigate={onNavigate} />;
    } else if (id === "resources" || id === "system-resources" || id === "surface-health") {
      content = <SystemHealth userId={auth?.user?.id ?? ""} railVisible={false} environment={codexEnvironmentSummary}
        allowChanges={isAdminMode} onClose={onBack} onReopenPane={reopenPane} onReopenAllDetached={reopenAllDetachedPanes}
        onCloseSession={closeDetachedPane} />;
    } else if (id.startsWith("surface-")) {
      const surface = id.slice(8) as SideSurface;
      content = <section className="workspace-dock-detail" aria-label={sideSurfaceMeta[surface].surfaceLabel}>
        {renderSideSurfaceContent(surface, onBack, onNavigate)}
      </section>;
    } else if (id === "advanced-settings") {
      content = renderSideSurfaceContent("settings", onBack, onNavigate);
    } else if (id === "pane-layout" && activeRoom) {
      content = <LazyPaneLayoutMenu automaticColumns={layoutAutomaticPaneGridColumnCount}
        currentColumns={activeRoom.paneLayoutColumns ?? null} currentHeight={activeRoom.paneLayoutHeight ?? 1}
        emptySlots={activeRoomEmptySlotsMetrics ?? undefined} error={paneLayoutError}
        maximumColumns={shellMode === "mobile" ? 1 : shellMode === "tablet" ? 2 : 4}
        onClose={onBack} onSelect={columns => void applyPaneLayoutPreset(columns, undefined, true)}
        onSelectHeight={height => void applyPaneLayoutPreset(undefined, height, true)} pending={paneLayoutPending}
        triggerRef={triggerRef} visiblePaneCount={effectiveLayoutPaneCount} />;
    } else if (id === "pane-span-all") {
      content = <LazyPaneSpanAllMenu activeColumnCount={paneGridColumnCount}
        currentSpan={commonPaneColumnSpan(visiblePanes)} error={paneSpanAllError} onClose={onBack}
        onSelect={span => void applyPaneSpanToAll(span)} pending={paneSpanAllPending} triggerRef={triggerRef}
        visiblePaneCount={visiblePanes.length} />;
    } else if (id === "rename-room" && activeRoom) {
      content = <form className="workspace-room-rename" onSubmit={event => void submitRoomRename(event, onBack)} aria-busy={roomRenamePending}>
        <label>Room name<input aria-label="Room name" value={roomNameDraft} disabled={roomRenamePending}
          onChange={event => setRoomNameDraft(event.target.value)} required /></label>
        {roomRenameError ? <p role="alert">{roomRenameError}</p> : null}
        <button type="submit" disabled={roomRenamePending}>Save room name</button>
      </form>;
    } else if (id === "font-down") {
      content = <div className="workspace-text-size-page"><p>Text size across your workspace</p>
        <WorkspaceTextSizePicker anchorRef={triggerRef} open value={terminalFontSize} onChange={setTerminalFontSize} onClose={onBack} />
        <p className="workspace-text-preview" style={{ fontSize: terminalFontSize }}>The quick brown fox jumps over the lazy dog. 0123456789</p></div>;
    } else if (id === "theme") {
      content = <RoomThemeMenu currentTheme={roomTheme} mobile={false} onClose={onBack} onSelect={setRoomTheme} triggerRef={triggerRef} />;
    } else if (["server-restart", "setup-connections", "system-services"].includes(id)) {
      content = <LazyServerActionsMenu actions={serverActionCommands} mobile={false} onClose={onBack} triggerRef={triggerRef}
        initialAction={id === "server-restart" ? null : id} renderAction={(actionId, back, navigate) => renderWorkspaceManageAction(actionId, back, navigate, true)} />;
    } else if (["space-cli-maintenance", "cli-update-all", "publish-space-release", "codex-lb-speed-control", "cli-session-cleanup", "codex-history-purge", "user-management"].includes(id)) {
      content = renderWorkspaceManageAction(id, onBack, onNavigate, true);
    } else if (id === "memory-workspace") {
      content = <MemoryWorkspaceErrorBoundary onClose={onBack}><LazyMemoryWorkspace shellMode={shellMode}
        activeRoomId={activeRoom?.id ?? null} onClose={onBack} /></MemoryWorkspaceErrorBoundary>;
    } else if (id === "system-analytics" || id === "token-usage") {
      content = <LazySystemAnalyticsWorkspace shellMode={shellMode} initialTab={id === "token-usage" ? "models" : "overview"} onClose={onBack} />;
    } else if (id === "help") {
      content = <LazyHelpPage onBack={onBack} />;
    } else if (id === "benchmark") {
      content = <LazyBenchmarkPage onBack={onBack} />;
    } else if (id === "room-toolbar") {
      content = <div className="workspace-rail-settings" role="group" aria-label="Room toolbar icons">
        {DEFAULT_LOWER_RAIL_ITEMS.map(item => <label key={item.id}><input type="checkbox" checked={lowerRailVisibility.isVisible(item.id)}
          disabled={item.hideable === false} onChange={event => event.target.checked ? lowerRailVisibility.show(item.id) : lowerRailVisibility.hide(item.id)} />{item.label}</label>)}
      </div>;
    } else if (id === "desktop-displays") {
      content = <DesktopDisplayControls activeRoomId={activeRoom?.id} activePaneId={activePane?.id} />;
    } else if (id === "demo-mode") {
      content = <LazyDemoModeOverlay isOpen onClose={onBack} onActionPreview={onNavigate} />;
    } else if (id === "link-preview" && workspaceUserLink) {
      content = <LazyEmbeddedDashboardDialog link={workspaceUserLink} onClose={() => { setWorkspaceUserLink(null); onBack(); }} />;
    } else if (id === "quick-links") {
      content = renderSideSurfaceContent("links", onBack, onNavigate);
    } else if (id === "sticky-note") {
      content = <StickyNoteWindow id="workspace-sticky-note" onClose={onBack} />;
    } else if (id === "clip-tool" || id === "snip-tool") {
      content = <SnipToolOverlay isOpen onClose={onBack} roomId={activeRoom?.id} isMobile={shellMode === "mobile"}
        activePaneId={activePane && !activePane.isMinimized ? activePane.id : null}
        activePaneTitle={activePane?.title || activePane?.mode} activePaneMode={activePane?.mode ?? null}
        availablePanes={targetablePanes.map(p => ({ id: p.id, title: p.title || p.mode, mode: p.mode }))} onCapture={handleSnipCapture} />;
    } else if (id === "agents-dashboard") {
      content = <LazyAgentsDashboard userId={auth?.user?.id} open rooms={rooms} completions={paneCompletionLifecycle.panes}
        activePanes={panes} onOpenPane={paneCardOnOpenExisting} onClose={onBack} />;
    } else if (id === "add-chat") {
      content = <LazyChatLauncherMenu mobile={false} onClose={onBack} onSelectChat={() => void addPane("CHAT")}
        onSelectHarness={() => void addHarnessPane()} onSelectLive={() => void addLivePane()} triggerRef={triggerRef}
        chatDisabled={!isCodexEnabled || panes.length >= 16} harnessDisabled={panes.length >= 16}
        harnessHidden={!isHarnessEnabled} liveDisabled={panes.length >= 16} />;
    } else if (id === "add-cli" || id === "create") {
      content = <LazyCliLauncherMenu embedded query="" mobile={false} refreshOnOpen atPaneCap={panes.length >= 16}
        isCodexEnabled={isCodexEnabled} onClose={onBack} onCreate={addCliRuntimePane} onLogin={openCliRuntimeLogin}
        onOpenSettings={() => onNavigate("surface-settings")} triggerRef={triggerRef} />;
    }
    return <RecoverableSurface resetKey={id} fallback={sideSurfaceLoadingFallback}>{content}</RecoverableSurface>;
  }

  function renderCollapsedToolbar() {
    if (isMobilePaneFocused || !isRoomToolbarHidden || showOverlaySideSurface || systemAnalyticsTab) {
      return null;
    }
    return (
      <div
        ref={collapsedToolbarRef}
        className="room-toolbar-collapsed room-toolbar-floating-controls"
        role="region"
        aria-label="Room toolbar hidden"
        {...lowerRailTouchContext}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setIsCollapsedPaneLayoutMenuOpen(false);
          setIsPaneSpanAllMenuOpen(false);
          setIsWorkspaceTextSizePickerOpen(false);
          setIsVibeMusicOpen(false);
          setLowerRailVisibilityMenu((current) => current ? null : { x: event.clientX, y: event.clientY });
        }}
      >
        {previousRoom && lowerRailVisibility.isVisible("previous") ? (
          <button
            type="button"
            className="room-toolbar-visibility-button room-rail-secondary"
            title={`Previous room: ${previousRoom.name}`}
            data-rail-id="previous"
            aria-label="Previous room"
            onClick={() => { void selectRoom(previousRoom.id); }}
          >
            <ChevronLeft aria-hidden="true" />
          </button>
        ) : null}
        {nextRoom && lowerRailVisibility.isVisible("next") ? (
          <button
            type="button"
            className="room-toolbar-visibility-button room-rail-secondary"
            title={`Next room: ${nextRoom.name}`}
            data-rail-id="next"
            aria-label="Next room"
            onClick={() => { void selectRoom(nextRoom.id); }}
          >
            <ChevronRight aria-hidden="true" />
          </button>
        ) : null}
        {lowerRailVisibility.isVisible("rooms") ? (
          <button
            type="button"
            className={`room-toolbar-visibility-button${isSideSurfaceOpen && activeSideSurface === "rooms" ? " is-active" : ""}`}
            title={sideSurfaceToggleLabel("rooms")}
            data-rail-id="rooms"
            aria-label={sideSurfaceToggleLabel("rooms")}
            aria-pressed={isSideSurfaceOpen && activeSideSurface === "rooms"}
            onClick={() => {
              setIsThemeMenuOpen(false);
              setIsPaneLayoutMenuOpen(false);
              setIsCollapsedPaneLayoutMenuOpen(false);
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              setIsVibeMusicOpen(false);
              setLowerRailVisibilityMenu(null);
              toggleSideSurface("rooms");
            }}
          >
            <PanelLeft aria-hidden="true" />
          </button>
        ) : null}
        {lowerRailVisibility.isVisible("live-model") ? (
          <button
            type="button"
            className={`room-toolbar-visibility-button room-live-rail-button ${
              isLiveRailGraphicDisabled ? "is-graphic-disabled" : ""
            } ${
              liveRailStatus === "active" || liveRailStatus === "listening" || liveRailStatus === "thinking" || liveRailStatus === "speaking" ? "is-connected" : ""
            } ${liveRailStatus === "listening" ? "is-listening is-user-speaking" : ""} ${
              liveRailStatus === "speaking" ? "is-speaking is-agent-speaking" : ""
            } ${liveRailStatus === "connecting" ? "is-connecting" : ""}`}
            title={
              liveRailStatus === "listening"
                ? "User speaking..."
                : liveRailStatus === "speaking"
                ? "Agent speaking..."
                : liveRailStatus === "active"
                ? "Live voice active (Listening)"
                : liveRailStatus === "connecting"
                ? "Connecting Live voice model..."
                : liveRailStatus === "thinking"
                ? "Live voice is thinking..."
                : liveRailStatus === "error"
                ? "Live voice disconnected. Tap to retry."
                : "Start Live voice conversation"
            }
            data-rail-id="live-model"
            data-live-status={liveRailStatus}
            data-graphic-disabled={isLiveRailGraphicDisabled ? "true" : undefined}
            aria-label={
              liveRailStatus === "connecting"
                ? "Connecting Live voice model"
                : liveRailStatus === "listening"
                ? "User speaking"
                : liveRailStatus === "speaking"
                ? "Agent speaking"
                : liveRailStatus === "thinking"
                ? "Live voice is thinking"
                : liveRailStatus === "error"
                ? "Retry Live voice conversation"
                : "Start Live voice conversation"
            }
            aria-pressed={liveRailStatus !== "idle" && liveRailStatus !== "error"}
            aria-busy={liveRailStatus === "connecting"}
            onClick={activateLiveFromRail}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setLiveRailContextMenu((current) => current ? null : { x: event.clientX, y: event.clientY });
            }}
            disabled={!selectedRoomId && !activeRoom && rooms.length === 0}
          >
            {!isLiveRailGraphicDisabled ? (
              <>
                <span className="room-live-rail-glow" aria-hidden="true" />
                <span className="room-live-rail-sphere" aria-hidden="true">
                  <span className="room-live-rail-line line-one" />
                  <span className="room-live-rail-line line-two" />
                  <span className="room-live-rail-line line-three" />
                  <span className="room-live-rail-line line-four" />
                  <span className="room-live-rail-core" />
                </span>
              </>
            ) : null}
          </button>
        ) : null}
        {liveRailContextMenu ? (
          <LiveRailContextMenu
            x={liveRailContextMenu.x}
            y={liveRailContextMenu.y}
            isGraphicDisabled={isLiveRailGraphicDisabled}
            onToggleGraphic={toggleLiveRailGraphic}
            onClose={() => setLiveRailContextMenu(null)}
          />
        ) : null}
        {lowerRailVisibility.isVisible("create") ? (
          <DesktopNavigation createOnly actions={desktopToolbarActions}
            adminMode={isAdminMode} canAdmin={auth?.user?.role === "ADMIN"}
            onModeChange={() => undefined} onAction={runDesktopAction}
            renderCreateTools={renderDesktopCreateTools}
            emptySlots={activeRoomEmptySlotsMetrics ?? undefined} />
        ) : null}
        {lowerRailVisibility.isVisible("layout") ? (
          <button
            ref={paneLayoutCollapsedButtonRef}
            type="button"
            className="room-toolbar-visibility-button"
            title="Pane layout"
            data-rail-id="layout"
            aria-label="Pane layout"
            aria-controls="pane-layout-presets-collapsed"
            aria-expanded={isCollapsedPaneLayoutMenuOpen}
            aria-haspopup="menu"
            onClick={() => {
              setIsThemeMenuOpen(false);
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              setIsVibeMusicOpen(false);
              setIsPaneLayoutMenuOpen(false);
              setLowerRailVisibilityMenu(null);
              setIsCollapsedPaneLayoutMenuOpen((current) => !current);
            }}
            disabled={!activeRoom || paneLayoutPending}
          >
            <PanelsTopLeft aria-hidden="true" />
          </button>
        ) : null}
        {lowerRailVisibility.isVisible("sticky") ? (
          <button
            type="button"
            className="room-toolbar-visibility-button room-rail-secondary"
            title="Sticky note"
            data-rail-id="sticky"
            aria-label="Sticky note"
            onClick={() => {
              setIsThemeMenuOpen(false);
              setIsPaneLayoutMenuOpen(false);
              setIsCollapsedPaneLayoutMenuOpen(false);
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              setIsVibeMusicOpen(false);
              setLowerRailVisibilityMenu(null);
              openStickyNote();
            }}
          >
            <StickyNote aria-hidden="true" />
          </button>
        ) : null}
        {lowerRailVisibility.isVisible("keyboard") ? (
          <button
            type="button"
            className="room-toolbar-visibility-button room-rail-secondary"
            title="On-screen keyboard"
            data-rail-id="keyboard"
            aria-label="On-screen keyboard"
            aria-controls={OSK_PANEL_ID}
            aria-expanded={isOskKeyboardOpen}
            aria-haspopup="dialog"
            onClick={() => {
              setIsThemeMenuOpen(false);
              setIsPaneLayoutMenuOpen(false);
              setIsCollapsedPaneLayoutMenuOpen(false);
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              setIsVibeMusicOpen(false);
              setLowerRailVisibilityMenu(null);
              setIsOskKeyboardOpen((current) => !current);
            }}
          >
            <Keyboard aria-hidden="true" />
          </button>
        ) : null}
        {lowerRailVisibility.isVisible("music") ? (
          <button
            ref={vibeMusicButtonRef}
            type="button"
            className="room-toolbar-visibility-button room-rail-secondary"
            title="Vibe music with freeCodeCamp Code Radio"
            data-rail-id="music"
            aria-label="Music"
            aria-controls={VIBE_MUSIC_PANEL_ID}
            aria-expanded={isVibeMusicOpen}
            aria-haspopup="dialog"
            onClick={() => {
              setIsThemeMenuOpen(false);
              setIsPaneLayoutMenuOpen(false);
              setIsCollapsedPaneLayoutMenuOpen(false);
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              setLowerRailVisibilityMenu(null);
              setIsVibeMusicOpen((current) => !current);
            }}
          >
            <Music2 aria-hidden="true" />
          </button>
        ) : null}
        {lowerRailVisibility.isVisible("snip-tool") ? (
          <button
            type="button"
            className={`room-toolbar-visibility-button room-rail-secondary${isSnipToolOpen ? " is-active" : ""}`}
            title={isSnipToolOpen ? "Close Snip Tool" : "Snip Tool (Capture, edit and share)"}
            data-rail-id="snip-tool"
            aria-label="Snip Tool"
            aria-pressed={isSnipToolOpen}
            onClick={() => {
              setIsThemeMenuOpen(false);
              setIsPaneLayoutMenuOpen(false);
              setIsCollapsedPaneLayoutMenuOpen(false);
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              setIsVibeMusicOpen(false);
              setLowerRailVisibilityMenu(null);
              setIsSnipToolOpen((current) => !current);
            }}
            disabled={!activeRoom}
          >
            <Crop aria-hidden="true" />
          </button>
        ) : null}
        {lowerRailVisibility.isVisible("quick-links") ? (
          <button
            ref={quickLinksButtonRef}
            type="button"
            className={`room-toolbar-visibility-button room-rail-secondary${isQuickLinksOpen ? " is-active" : ""}`}
            title="Quick Links"
            data-rail-id="quick-links"
            aria-label="Quick Links"
            aria-controls="quick-links-popover"
            aria-haspopup="dialog"
            aria-expanded={isQuickLinksOpen}
            onClick={() => {
              setIsThemeMenuOpen(false);
              setIsPaneLayoutMenuOpen(false);
              setIsCollapsedPaneLayoutMenuOpen(false);
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              setIsVibeMusicOpen(false);
              setLowerRailVisibilityMenu(null);
              setIsQuickLinksOpen((current) => !current);
            }}
          >
            <Star aria-hidden="true" fill={isQuickLinksOpen ? "currentColor" : "none"} />
          </button>
        ) : null}
        {lowerRailVisibility.isVisible("docks") ? (
          <DesktopNavigation docksOnly actions={roomToolbarActions}
            adminMode={isAdminMode} canAdmin={auth?.user?.role === "ADMIN"}
            onModeChange={() => undefined}
            onAction={(action, anchor) => {
              setIsThemeMenuOpen(false);
              setIsPaneLayoutMenuOpen(false);
              setIsCollapsedPaneLayoutMenuOpen(false);
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              setIsVibeMusicOpen(false);
              setLowerRailVisibilityMenu(null);
              runDesktopAction(action, anchor);
            }} />
        ) : null}
        {lowerRailVisibility.isVisible("tools") ? (
          <DesktopNavigation toolsOnly actions={workspaceNavigationActions}
            adminMode={isAdminMode} canAdmin={auth?.user?.role === "ADMIN"}
            onModeChange={() => {
              setAdminModeRequested(!isAdminMode);
              setIsServerActionsMenuOpen(false);
              if (isAdminMode && ["health", "streaming"].includes(activeSideSurface)) setIsDesktopSideSurfaceOpen(false);
            }}
            onAction={(action, anchor) => {
              setIsThemeMenuOpen(false);
              if (action.id !== "pane-layout") {
                setIsPaneLayoutMenuOpen(false);
                setIsCollapsedPaneLayoutMenuOpen(false);
              }
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              if (action.id !== "vibe-music") setIsVibeMusicOpen(false);
              setLowerRailVisibilityMenu(null);
              runDesktopAction(action, anchor);
            }}
            hiddenRailIds={lowerRailVisibility.hiddenIds} />
        ) : null}
        {lowerRailVisibility.isVisible("fullscreen") ? (
          <button
            type="button"
            className={`room-toolbar-visibility-button room-rail-secondary dock-fullscreen-toggle${isBrowserFullscreen ? " is-active" : ""}`}
            title={isBrowserFullscreen ? "Exit full screen (F11)" : "Full screen browser (F11)"}
            data-rail-id="fullscreen"
            aria-label={isBrowserFullscreen ? "Exit full screen" : "Full screen browser"}
            aria-pressed={isBrowserFullscreen}
            onClick={() => {
              setIsThemeMenuOpen(false);
              setIsPaneLayoutMenuOpen(false);
              setIsCollapsedPaneLayoutMenuOpen(false);
              setIsPaneSpanAllMenuOpen(false);
              setIsWorkspaceTextSizePickerOpen(false);
              setIsVibeMusicOpen(false);
              setLowerRailVisibilityMenu(null);
              void toggleBrowserFullscreen();
            }}
          >
            {isBrowserFullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          </button>
        ) : null}
        {showMinimizedBarToggle && auth?.user?.role !== "ADMIN" && lowerRailVisibility.isVisible("minimized-bar") ? (
          <MinimizedPaneBarToggle
            count={minimizedPanes.length}
            runningCount={minimizedPaneRunningCount}
            expanded={showMinimizedBar}
            onToggle={() => setMinimizedBarExpanded((value) => !value)}
          />
        ) : null}
        <button
          type="button"
          className="room-toolbar-visibility-button"
          title="Show room toolbar"
          data-rail-id="expand"
          aria-label="Show room toolbar"
          onClick={() => updateRoomToolbarVisibility(false)}
        >
          <PanelTopOpen aria-hidden="true" />
        </button>
        {lowerRailVisibility.isVisible("more") ? (
          <div className="room-rail-more">
            <DesktopNavigation workspaceOnly actions={workspaceNavigationActions}
              renderWorkspaceAction={renderWorkspaceAction} onWorkspaceDetailChange={setWorkspaceNavigationDetail} workspaceDetailActionIds={workspaceDetailActionIds}
              renderCreateTools={renderDesktopCreateTools} hiddenRailIds={lowerRailVisibility.hiddenIds}
              adminMode={isAdminMode} canAdmin={auth?.user?.role === "ADMIN"}
              onModeChange={() => {
                setAdminModeRequested(!isAdminMode);
                setIsServerActionsMenuOpen(false);
                if (isAdminMode && ["health", "streaming"].includes(activeSideSurface)) setIsDesktopSideSurfaceOpen(false);
              }} onAction={runDesktopAction} />
          </div>
        ) : null}
        {isCollapsedPaneLayoutMenuOpen && activeRoom ? (
          <RecoverableSurface fallback={toolbarMenuLoadingFallback}>
            <LazyPaneLayoutMenu
              automaticColumns={layoutAutomaticPaneGridColumnCount}
              currentColumns={activeRoom.paneLayoutColumns ?? null}
              currentHeight={activeRoom.paneLayoutHeight ?? 1}
              error={paneLayoutError}
              maximumColumns={shellMode === "mobile" ? 1 : shellMode === "tablet" ? 2 : 4}
              menuId="pane-layout-presets-collapsed"
              onClose={() => setIsCollapsedPaneLayoutMenuOpen(false)}
              onSelect={(paneLayoutColumns) => void applyPaneLayoutPreset(paneLayoutColumns)}
              onSelectHeight={(paneLayoutHeight) => void applyPaneLayoutPreset(undefined, paneLayoutHeight, true)}
              pending={paneLayoutPending}
              triggerRef={paneLayoutCollapsedButtonRef}
              visiblePaneCount={effectiveLayoutPaneCount}
              emptySlots={activeRoomEmptySlotsMetrics ?? undefined}
            />
          </RecoverableSurface>
        ) : null}
        {isPaneSpanAllMenuOpen && activeRoom ? (
          <RecoverableSurface fallback={toolbarMenuLoadingFallback}>
            <LazyPaneSpanAllMenu
              activeColumnCount={paneGridColumnCount}
              currentSpan={commonPaneColumnSpan(visiblePanes)}
              error={paneSpanAllError}
              onClose={() => setIsPaneSpanAllMenuOpen(false)}
              onSelect={(columnSpan) => void applyPaneSpanToAll(columnSpan)}
              pending={paneSpanAllPending}
              triggerRef={paneSpanAllButtonRef}
              visiblePaneCount={visiblePanes.length}
            />
          </RecoverableSurface>
        ) : null}
        <WorkspaceTextSizePicker
          anchorRef={workspaceTextSizeButtonRef}
          open={isWorkspaceTextSizePickerOpen}
          value={terminalFontSize}
          onChange={setTerminalFontSize}
          onClose={() => setIsWorkspaceTextSizePickerOpen(false)}
        />
        {lowerRailVisibilityMenu ? (
          <RailVisibilityMenu
            anchorRef={collapsedToolbarRef}
            items={
              showMinimizedBarToggle && auth?.user?.role !== "ADMIN"
                ? [
                    ...DEFAULT_LOWER_RAIL_ITEMS.filter((item) => item.id !== "expand" && item.id !== "more"),
                    ...railVisibilityItems(["minimized-bar"], LOWER_RAIL_LABELS, LOWER_RAIL_NON_HIDEABLE),
                  ]
                : DEFAULT_LOWER_RAIL_ITEMS.filter((item) => item.id !== "expand" && item.id !== "more")
            }
            hiddenIds={lowerRailVisibility.hiddenIds}
            label="Rail icons"
            x={lowerRailVisibilityMenu.x}
            y={lowerRailVisibilityMenu.y}
            onClose={() => setLowerRailVisibilityMenu(null)}
            onHide={lowerRailVisibility.hide}
            onShow={lowerRailVisibility.show}
            onShowAll={lowerRailVisibility.showAll}
          />
        ) : null}
      </div>
    );
  }

  return (
    <CliShortcutUserContext.Provider value={auth.user?.id ?? null}>
    <AppIconProvider pack={modernIconPack}>
      <LiveSessionProvider ownerId={auth.user?.id || ""} roomId={selectedRoomId || activeRoom?.id || null} roomName={activeRoom?.name}>
      {vibeMusicPlayer}
      {oskKeyboard}
      {stickyNoteLayer}
      {desktopWidgetsLayer}
      {snipToolOverlay}
      <StreamingOverlayProvider active={auth.user?.role === "ADMIN"}>
      {setupConnectionsMounted.current ? (
        <RecoverableSurface
          fallback={(
            <div className="setup-connections-backdrop" role="status">
              Loading setup &amp; connections…
            </div>
          )}
        >
          <LazySetupConnectionsWizard
            guided={shellMode === "desktop"}
            connectionsContent={setupConnectionsContent}
            checks={api}
            open={isSetupConnectionsOpen}
            finish={api.finishSetup}
            loadOverview={api.setupOverview}
            onOpenChange={setIsSetupConnectionsOpen}
            openLogin={openSetupConnectionLogin}
            onOpenMaintenance={() => {
              setIsSetupConnectionsOpen(false);
              adminOperationToolTriggerRef.current = serverActionsButtonRef.current;
              openManage("space-cli-maintenance");
            }}
            triggerRef={serverActionsButtonRef}
          />
        </RecoverableSurface>
      ) : null}
      <AppDiagnosticsGlobalIndicators />
      <SensitiveDataMask enabled={maskSensitiveData} />
      <LiveRailSession />
      <main
      className={shellClassName}
      data-room-theme={roomTheme}
      data-sensitive-mode={maskSensitiveData ? "hidden" : undefined}
      data-ui-theme={uiTheme !== "classic" ? "modern" : undefined}
      data-interface-theme={uiTheme}
      data-color-mode={uiTheme !== "classic" ? modernColorMode : undefined}
      data-icon-pack={modernIconPack}
      data-room-id={activeRoom?.id}
      data-shell-mode={shellMode}
      data-interface-mode={isAdminMode ? "admin" : "user"}
      data-warm-room-cache-enabled={String(warmRoomEnabled)}
      data-suppress-notifications={String(suppressNotifications)}
      data-warm-room-safe-capacity={warmRoomLimitsForDevice.maxRooms}
      data-warm-room-hard-capacity={warmRoomLimitsForDevice.maxRooms}
      data-warm-room-count={warmRoomIds.length}
      data-warm-room-connected-panes={warmConnectedPaneTotal}
      data-warm-room-memory-source="fixed"
      data-warm-room-pressure="false"
      data-warm-room-overcommit="false"
      data-cli-floats-hidden={cliFloatsHidden ? "true" : "false"}
      data-workspace-rail={showResourceIndicatorRail || (isRoomToolbarHidden && !isMobilePaneFocused) ? "true" : undefined}
      data-room-toolbar-hidden={isRoomToolbarHidden ? "true" : undefined}
      data-mobile-pane-focus={isMobilePaneFocused ? "true" : undefined}
      data-browser-fullscreen={isBrowserFullscreen ? "true" : undefined}
    >
      <DesktopWindowTitlebar
        activeRoomName={activeRoom?.name}
        activeRoomId={activeRoom?.id}
        activePaneId={activePane?.id}
        isFullscreen={isBrowserFullscreen}
      />
      {!selectedRoomId && shellMode !== "desktop" && !isRoomFocusMode && !isMobilePaneFocused ? <header className="topbar">
        <div className="brand">
          <SpaceBrand />
          <div>
            <h1>
              <a
                className="brand-site-link"
                href="https://spaceapp.dev"
                target="_blank"
                rel="noopener noreferrer"
              >
                SpaceApp.dev
              </a>
            </h1>
            <span>Space agent room control plane</span>
          </div>
        </div>
        <div className="topbar-summary">
          <span>{presentationRoom?.name ?? "No room selected"}</span>
          <small>{presentationActivePane ? `Target ${displayPaneTitle(presentationActivePane)}` : "No pane target"}</small>
        </div>
        {runtimeKind === "demo" ? <DemoVersionMeta /> : <AppVersionMeta />}
      </header> : null}

      <input
        ref={clipImageInputRef}
        type="file"
        name="clip-tool-image"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0] ?? null;
          event.currentTarget.value = "";
          handleClipImageSelection(file);
        }}
      />
      {watchdogAlerts.map((alert) => (
        <div key={alert.id} className="banner bad" role="alert">
          <div className="notice-row">
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <ShieldAlert size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>{alert.message}</span>
            </div>
            <button
              type="button"
              className="notice-close"
              aria-label="Dismiss watchdog alert"
              title="Dismiss watchdog alert"
              onClick={() => setWatchdogAlerts((current) => current.filter((item) => item.id !== alert.id))}
            >
              <X aria-hidden="true" />
            </button>
          </div>
        </div>
      ))}

      <GlobalApiErrorAlert actionError={error} onDismissActionError={() => setError(null)} />
      {storageWarning && (!isRoomFocusMode || runtimeKind === "demo") && dismissedStorageWarning !== storageWarning ? (
        <div className="banner warn" role="status">
          <div className="notice-row">
            <span>{storageWarning}</span>
            <button
              type="button"
              className="notice-close"
              aria-label="Dismiss message"
              title="Dismiss message"
              onClick={() => {
                setDismissedStorageWarning(storageWarning);
                writeStoredSessionString(DISMISSED_STORAGE_WARNING_STORAGE_KEY, storageWarning);
              }}
            >
              <X aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
      {clipToolNotice ? (
        <div className="banner warn" role="status">
          <div className="notice-row"><span>{clipToolNotice}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setClipToolNotice(null)}><X aria-hidden="true" /></button></div>
        </div>
      ) : null}
      {vpnCityNotice ? (
        <div ref={vpnCityNoticeRef} className="banner ok" role="status">
          <div className="notice-row"><span>{vpnCityNotice}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setVpnCityNotice(null)}><X aria-hidden="true" /></button></div>
        </div>
      ) : null}
      {!isRoomFocusMode && clipboardNotice ? (
        <div className="banner warn" role="status">
          <div className="notice-row"><span>{clipboardNotice}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setClipboardNotice(null)}><X aria-hidden="true" /></button></div>
        </div>
      ) : null}
      {accountNotice ? (
        <div className="banner ok" role="status">
          <div className="notice-row"><span>{accountNotice}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setAccountNotice(null)}><X aria-hidden="true" /></button></div>
        </div>
      ) : null}
      {accountError ? (
        <div className="banner warn" role="alert">
          <div className="notice-row"><span>{accountError}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setAccountError(null)}><X aria-hidden="true" /></button></div>
        </div>
      ) : null}

      {auth?.user?.role === "ADMIN" && adminCodexTool ? (
        <RecoverableSurface fallback={<div role="status">Loading Codex tools…</div>}>
          <LazyAdminCodexToolsDialog
            initialTool={adminCodexTool}
            isCodexEnabled={isCodexEnabled}
            anyCliEnabled={anyCliEnabled}
            onClose={closeAdminCodexTool}
          />
        </RecoverableSurface>
      ) : null}

      {auth?.user?.role === "ADMIN" && adminOperationTool ? (
        <RecoverableSurface fallback={<div role="status">Loading admin operation…</div>}>
          <LazyAdminOperationsDialog initialTool={adminOperationTool} onClose={closeAdminOperationTool} />
        </RecoverableSurface>
      ) : null}

      {auth?.user?.role === "ADMIN" && isSystemServicesDialogOpen ? (
        <RecoverableSurface fallback={<div role="status">Loading system services…</div>}>
          <LazySystemServicesDialog onClose={() => setIsSystemServicesDialogOpen(false)} />
        </RecoverableSurface>
      ) : null}

      {auth?.user?.role === "ADMIN" && isUserManagementOpen ? (
        <RecoverableSurface fallback={<div role="status">Loading user management…</div>}>
          <LazyUserManagementDialog
            currentUserId={auth.user?.id}
            onClose={closeUserManagement}
          />
        </RecoverableSurface>
      ) : null}

      {auth?.user?.role === "ADMIN" && isDemoModeActive ? (
        <RecoverableSurface fallback={<div role="status">Loading demo mode…</div>}>
          <LazyDemoModeOverlay
            isOpen={isDemoModeActive}
            onClose={() => setIsDemoModeActive(false)}
            onActionPreview={(actionId) => {
              if (actionId === "surface-rooms" || actionId.startsWith("surface-")) {
                const surface = actionId.replace("surface-", "") as SideSurface;
                toggleSideSurface(surface);
              } else if (actionId === "memory-workspace") {
                setIsMemoryWorkspaceOpen(true);
              } else if (actionId === "system-resources") {
                openSystemResources();
              } else if (actionId === "benchmark") {
                openBenchmark();
              } else if (actionId === "vibe-music") {
                setIsVibeMusicOpen(true);
              }
            }}
          />
        </RecoverableSurface>
      ) : null}

      {auth?.user?.role === "ADMIN" && (isServerActionsMenuOpen || manageLoginPending) ? (
        <RecoverableSurface fallback={toolbarMenuLoadingFallback}>
          <LazyServerActionsMenu
            actions={serverActionCommands}
            suspended={!isServerActionsMenuOpen}
            initialAction={manageInitialAction}
            renderAction={renderWorkspaceManageAction}
            mobile={shellMode === "mobile"}
            onClose={() => setIsServerActionsMenuOpen(false)}
            triggerRef={serverActionsButtonRef}
          />
        </RecoverableSurface>
      ) : null}

      {isServerRestartDialogOpen ? (
        <div
          className="attachment-modal server-restart-modal"
          onClick={closeServerRestartDialog}
        >
          <section
            className="attachment-modal-body server-restart-modal-body"
            role="dialog"
            aria-modal="true"
            aria-label="Restart Space server"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !serverRestartPending) {
                event.preventDefault();
                closeServerRestartDialog();
              }
            }}
          >
            <header>
              <span className="server-restart-modal-icon warning">
                <ServerCog aria-hidden="true" />
              </span>
              <div>
                <h3>Restart Space server</h3>
                <p>Restarts space-worker.service, space-api.service, and space-web.service.</p>
              </div>
              <button
                type="button"
                aria-label="Close Restart Space server"
                disabled={serverRestartPending}
                onClick={closeServerRestartDialog}
              >
                <X aria-hidden="true" />
              </button>
            </header>
            <p>CLI and browser sessions stay protected because codex-pane-host, the admin host, and the browser host are not restarted.</p>
            {serverRestartMessage ? <p className="server-restart-status" role="status"><span>{serverRestartMessage}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setServerRestartMessage(null)}><X aria-hidden="true" /></button></p> : null}
            {serverRestartError ? <p className="server-restart-error" role="alert"><span>{serverRestartError}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setServerRestartError(null)}><X aria-hidden="true" /></button></p> : null}
            <div className="server-restart-modal-actions">
              <button type="button" autoFocus onClick={closeServerRestartDialog} disabled={serverRestartPending}>
                Cancel
              </button>
              <button type="button" className="danger" onClick={() => void confirmServerRestart()} disabled={serverRestartPending}>
                {serverRestartPending ? "Restarting..." : "Restart server"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {isCliRuntimeRestartAllDialogOpen ? (
        <div
          className="attachment-modal server-restart-modal"
          onClick={closeCliRuntimeRestartAllDialog}
        >
          <section
            className="attachment-modal-body server-restart-modal-body"
            role="dialog"
            aria-modal="true"
            aria-label="Restart all CLI runtimes"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !cliRuntimeRestartAllPending) {
                event.preventDefault();
                closeCliRuntimeRestartAllDialog();
              }
            }}
          >
            <header>
              <span className="server-restart-modal-icon">
                <Terminal aria-hidden="true" />
              </span>
              <div>
                <h3>Restart all CLI runtimes</h3>
                <p>Stops and restarts the sessions of every CLI type one after another.</p>
              </div>
              <button
                type="button"
                aria-label="Close Restart all CLI runtimes"
                disabled={cliRuntimeRestartAllPending}
                onClick={closeCliRuntimeRestartAllDialog}
              >
                <X aria-hidden="true" />
              </button>
            </header>
            <p>Codex, claude, gemini, opencode, kimi, and the other CLI runtimes are restarted individually; the pane host service itself is not restarted.</p>
            {cliRuntimeRestartAllMessage ? <p className="server-restart-status" role="status"><span>{cliRuntimeRestartAllMessage}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setCliRuntimeRestartAllMessage(null)}><X aria-hidden="true" /></button></p> : null}
            {cliRuntimeRestartAllError ? <p className="server-restart-error" role="alert"><span>{cliRuntimeRestartAllError}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setCliRuntimeRestartAllError(null)}><X aria-hidden="true" /></button></p> : null}
            <div className="server-restart-modal-actions">
              <button type="button" autoFocus onClick={closeCliRuntimeRestartAllDialog} disabled={cliRuntimeRestartAllPending}>
                Cancel
              </button>
              <button type="button" className="danger" onClick={() => void confirmCliRuntimeRestartAll()} disabled={cliRuntimeRestartAllPending}>
                {cliRuntimeRestartAllPending ? "Restarting..." : "Restart all CLI runtimes"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {isMemoryWorkspaceOpen ? (
        <MemoryWorkspaceErrorBoundary onClose={() => setIsMemoryWorkspaceOpen(false)}>
          <RecoverableSurface fallback={<div className="memory-workspace-loading" role="status">Loading memory workspace…</div>}>
            <LazyMemoryWorkspace
              shellMode={shellMode}
              activeRoomId={activeRoom?.id ?? null}
              onClose={() => setIsMemoryWorkspaceOpen(false)}
            />
          </RecoverableSurface>
        </MemoryWorkspaceErrorBoundary>
      ) : null}
      {auth.user?.role === "ADMIN" && (isRoomToolbarHidden || isMobilePaneFocused || isMemoryWorkspaceOpen || systemAnalyticsTab || !presentationRoom) ? renderToolbarMetrics(true) : null}
      {auth.user?.role === "ADMIN" ? (
        <RecoverableSurface fallback={isAgentsDashboardOpen ? <div role="status">Loading agents dashboard…</div> : null}>
          <LazyAgentsDashboard key={auth.user.id} userId={auth.user.id} open={isAgentsDashboardOpen} rooms={rooms} completions={paneCompletionLifecycle.panes}
            activePanes={panes} onSummaryChange={setAgentsDashboardSummary}
            onOpenPane={paneCardOnOpenExisting} onClose={() => setIsAgentsDashboardOpen(false)} />
        </RecoverableSurface>
      ) : null}
      {auth.user && <SystemHealth key={auth.user.id} userId={auth.user.id} allowChanges={shellMode !== "desktop" || isAdminMode}
        onOpenAgentsDashboard={() => setIsAgentsDashboardOpen(true)}
        agentsSummary={agentsDashboardSummary}
        railVisible={showResourceIndicatorRail} environment={codexEnvironmentSummary}
        readOnly={auth.user.role !== "ADMIN"}
        minimizedBarToggle={auth.user.role === "ADMIN" && showMinimizedBarToggle && (isRoomToolbarHidden || isMobilePaneFocused) ? (
          <MinimizedPaneBarToggle
            count={minimizedPanes.length}
            runningCount={minimizedPaneRunningCount}
            expanded={showMinimizedBar}
            onToggle={() => setMinimizedBarExpanded((value) => !value)}
          />
        ) : undefined}
        onManage={auth.user.role === "ADMIN" ? (panel) => openSystemHealth(panel === "accounts" ? "ai" : panel === "cli" ? "sessions" : "provider") : undefined}
        onReopenPane={auth.user.role === "ADMIN" ? reopenPane : undefined}
        onReopenAllDetached={auth.user.role === "ADMIN" ? reopenAllDetachedPanes : undefined}
        onCloseSession={auth.user.role === "ADMIN" ? closeDetachedPane : undefined} />}

      {renderCollapsedToolbar()}

      {!isMemoryWorkspaceOpen && !systemAnalyticsTab ? <section className={workspaceClassName}>
        {showInlineSideSurface ? (
          <aside className="side-surface side-surface-inline" aria-label={activeSideSurfaceLabel} data-surface={activeSideSurface}>
            <div className="desktop-dock-header">
              <span><strong>{activeSideSurfaceDockTitle}</strong><small>{desktopActionDescriptions[`surface-${activeSideSurface}`]}</small></span>
              <div className="dock-nav-controls">
                <button type="button" className="icon-button" aria-label="Previous dock" title="Previous dock"
                  onClick={() => navigateDock("prev")}><ChevronLeft aria-hidden="true" /></button>
                <button type="button" className="icon-button" aria-label="Next dock" title="Next dock"
                  onClick={() => navigateDock("next")}><ChevronRight aria-hidden="true" /></button>
                <button type="button" className="icon-button" aria-label={activeSideSurfaceCloseLabel}
                  title={activeSideSurfaceCloseLabel}
                  onClick={() => setIsDesktopSideSurfaceOpen(false)}><X aria-hidden="true" /></button>
              </div>
            </div>
            <RecoverableSurface resetKey={activeSideSurface} fallback={sideSurfaceLoadingFallback}>{sideSurfaceContent}</RecoverableSurface>
          </aside>
        ) : null}
        {showOverlaySideSurface ? (
          <>
            <button className="surface-dismiss-layer" type="button" aria-label={activeSideSurfaceCloseLabel} onClick={closeCompactSideSurface} />
            <aside
              ref={compactSideSurfaceRef}
              className="side-surface side-surface-drawer"
              role="dialog"
              aria-modal="true"
              aria-label={activeSideSurfaceLabel}
              data-surface={activeSideSurface}
              data-surface-mode="drawer"
            >
              <div className="surface-header">
                <span><strong>{activeSideSurfaceDockTitle}</strong><small>{desktopActionDescriptions[`surface-${activeSideSurface}`]}</small></span>
                <div className="dock-nav-controls">
                  <button type="button" className="icon-button" aria-label="Previous dock" title="Previous dock"
                    onClick={() => navigateDock("prev")}><ChevronLeft aria-hidden="true" /></button>
                  <button type="button" className="icon-button" aria-label="Next dock" title="Next dock"
                    onClick={() => navigateDock("next")}><ChevronRight aria-hidden="true" /></button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={activeSideSurfaceCloseLabel}
                    title={activeSideSurfaceCloseLabel}
                    onClick={closeCompactSideSurface}
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>
              </div>
              <RecoverableSurface resetKey={activeSideSurface} fallback={sideSurfaceLoadingFallback}>{sideSurfaceContent}</RecoverableSurface>
            </aside>
          </>
        ) : null}

        <section className={boardClassName} aria-label="Pane board">
          {!isMobilePaneFocused && !isRoomToolbarHidden ? (
            <div
              ref={boardToolbarRef}
              className="board-toolbar"
              data-room-actions-stacked={isRoomToolbarStacked ? "true" : undefined}
              data-presentation-state={preparingRoomId ? "held" : "displayed"}
              aria-disabled={preparingRoomId ? "true" : undefined}
              inert={preparingRoomId ? true : undefined}
            >
            <div className="board-toolbar-main">
              <div className="board-title-row">
                <button type="button" className="desktop-rooms-toggle"
                  aria-label={sideSurfaceToggleLabel("rooms")} title={sideSurfaceToggleLabel("rooms")}
                  aria-pressed={isSideSurfaceOpen && activeSideSurface === "rooms"}
                  onClick={() => toggleSideSurface("rooms")}><PanelLeft aria-hidden="true" /></button>
                <SpaceBrand onActivate={() => void minimizeAllPanes()} />
                <div className="board-title-heading">
                  {isRoomRenameOpen && presentationRoom ? (
                    <form className="room-title-form" onSubmit={submitRoomRename}>
                      <input
                        aria-label="Room name"
                        placeholder="Room name"
                        value={roomNameDraft}
                        disabled={roomRenamePending}
                        onChange={(event) => setRoomNameDraft(event.currentTarget.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            cancelRoomRename();
                          }
                        }}
                        autoFocus
                      />
                      <button
                        type="submit"
                        className="room-title-save"
                        title="Save room name"
                        aria-label="Save room name"
                        disabled={roomRenamePending}
                      >
                        <Save aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="room-title-cancel"
                        title="Cancel room rename"
                        aria-label="Cancel room rename"
                        onClick={cancelRoomRename}
                        disabled={roomRenamePending}
                      >
                        <Undo2 aria-hidden="true" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <h2 title={presentationRoom?.name ?? "No room"} onContextMenu={(event) => {
                        if (shellMode !== "mobile") return;
                        event.preventDefault();
                        setRoomNamePreview(presentationRoom?.name ?? "No room");
                      }} onTouchStart={shellMode === "mobile" ? () => {
                        const name = presentationRoom?.name ?? "No room";
                        roomNameHoldTimerRef.current = window.setTimeout(() => setRoomNamePreview(name), 500);
                      } : undefined} onTouchEnd={() => {
                        if (roomNameHoldTimerRef.current !== null) window.clearTimeout(roomNameHoldTimerRef.current);
                      }} onTouchMove={() => {
                        if (roomNameHoldTimerRef.current !== null) window.clearTimeout(roomNameHoldTimerRef.current);
                      }}>{presentationRoom?.name ?? "No room"}</h2>
                      {presentationRoom?.projectPath ? (
                        <button
                          type="button"
                          className="room-project-pill"
                          title={`Project: ${presentationRoom.projectPath} • Click to open/focus File Manager`}
                          aria-label={`Project: ${presentationRoom.projectPath}`}
                          onClick={async () => {
                            const existingFilesPane = panes.find((p) => !p.isClosed && p.mode === "FILES");
                            if (existingFilesPane) {
                              setSelectedPaneId(existingFilesPane.id);
                              if (presentationRoom.projectPath) {
                                window.dispatchEvent(new CustomEvent("space:files:navigate", { detail: { path: presentationRoom.projectPath } }));
                              }
                            } else {
                              await addFilesPane(1, presentationRoom.id);
                            }
                          }}
                        >
                          <Folder aria-hidden="true" />
                          <span>{presentationRoom.projectPath.split("/").filter(Boolean).pop() || presentationRoom.projectPath}</span>
                        </button>
                      ) : null}
                    </>
                  )}
                  {roomNamePreview && shellMode === "mobile" ? (
                    <button type="button" className="mobile-room-name-preview" role="tooltip" aria-label={`Full room name: ${roomNamePreview}. Tap to dismiss`} onClick={() => setRoomNamePreview(null)}>{roomNamePreview}</button>
                  ) : null}
                  {presentationRoom ? (
                    <div className="board-title-controls">
                      {!isRoomRenameOpen ? (
                        <button
                          type="button"
                          className="room-title-edit"
                          title={`Rename ${presentationRoom.name}`}
                          aria-label={`Rename ${presentationRoom.name}`}
                          onClick={beginRoomRename}
                        >
                          <Pencil aria-hidden="true" />
                        </button>
                      ) : null}
                      {userNavigableRooms.length > 1 ? (
                        <div className="room-title-nav" role="group" aria-label="Room navigation">
                          <button
                            type="button"
                            title="Previous room"
                            aria-label="Previous room"
                            disabled={!previousRoom}
                            onClick={() => {
                              if (previousRoom) {
                                void selectRoom(previousRoom.id);
                              }
                            }}
                          >
                            <ChevronLeft aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            title="Next room"
                            aria-label="Next room"
                            disabled={!nextRoom}
                            onClick={() => {
                              if (nextRoom) {
                                void selectRoom(nextRoom.id);
                              }
                            }}
                          >
                            <ChevronRight aria-hidden="true" />
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
              {roomRenameError ? <p className="room-title-error" role="alert"><span>{roomRenameError}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setRoomRenameError(null)}><X aria-hidden="true" /></button></p> : null}
              {paneMoveNotice ? (
                <div className="validation-result" role="status" aria-live="polite">
                  <div className="notice-row"><span>{paneMoveNotice}</span><button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => setPaneMoveNotice(null)}><X aria-hidden="true" /></button></div>
                </div>
              ) : null}
            </div>
            <div
              id="toolbar-docked-widgets"
              className="toolbar-docked-widgets"
              role="region"
              aria-label="Docked toolbar widgets"
            />
            <div className="toolbar-actions" ref={roomToolbarActionsRef} {...roomToolbarTouchContext}>
              {presentationRoom ? (
                renderToolbarMetrics()
              ) : null}
              <div ref={roomToolbarScrollRef} className="toolbar-actions-scroll">
                <DesktopNavigation
                  actions={workspaceNavigationActions}
                  renderWorkspaceAction={renderWorkspaceAction} onWorkspaceDetailChange={setWorkspaceNavigationDetail} workspaceDetailActionIds={workspaceDetailActionIds}
                  hiddenRailIds={lowerRailVisibility.hiddenIds}
                  adminMode={isAdminMode}
                  canAdmin={auth?.user?.role === "ADMIN"}
                  onModeChange={() => {
                    setAdminModeRequested(!isAdminMode);
                    setIsServerActionsMenuOpen(false);
                    if (isAdminMode && ["health", "streaming"].includes(activeSideSurface)) setIsDesktopSideSurfaceOpen(false);
                  }}
                  onAction={runDesktopAction}
                  renderCreateTools={renderDesktopCreateTools}
                  emptySlots={activeRoomEmptySlotsMetrics ?? undefined}
                  footer={runtimeKind === "demo" ? <DemoVersionMeta /> : <AppVersionMeta />}
                />
              </div>
              {roomToolbar.isOverflowOpen ? (
                shellMode === "mobile" ? (
                  <MobileActionSheet
                    actionSections={uiTheme !== "classic" ? groupModernRoomActions(availableRoomActions) : undefined}
                    actions={availableRoomActions}
                    hiddenActionIds={roomToolbar.hiddenActionIds}
                    label="Room actions"
                    onClose={roomToolbar.closeMenus}
                    onHideAction={roomToolbar.hideAction}
                    onShowAction={roomToolbar.showAction}
                    onRunAction={(action) => {
                      roomToolbar.closeMenus();
                      if (action.id !== "theme") setIsThemeMenuOpen(false);
                      if (action.id !== "pane-layout") setIsPaneLayoutMenuOpen(false);
                      if (action.id !== "pane-span-all") setIsPaneSpanAllMenuOpen(false);
                      if (action.id !== "font-down") setIsWorkspaceTextSizePickerOpen(false);
                      if (action.id !== "add-cli") setIsCliLauncherOpen(false);
                      action.onClick();
                    }}
                    popupId="room-actions-popup"
                    summary={<ToolbarMetricsSummary environment={codexEnvironmentSummary} />}
                    triggerRef={roomOverflowTriggerRef}
                  />
                ) : (
                  <DesktopActionManager
                    actions={availableRoomActions}
                    hiddenActionIds={roomToolbar.hiddenActionIds}
                    label="Room actions"
                    onClose={roomToolbar.closeMenus}
                    onHideAction={roomToolbar.hideAction}
                    onReorderAction={roomToolbar.moveAction}
                    onShowAction={roomToolbar.showAction}
                    popupId="room-actions-popup"
                    triggerRef={roomOverflowTriggerRef}
                  />
                )
              ) : null}
              <div className="toolbar-actions-fixed" role="group" aria-label="Room utility controls">
                {showMinimizedBarToggle ? (
                  <MinimizedPaneBarToggle
                    count={minimizedPanes.length}
                    runningCount={minimizedPaneRunningCount}
                    expanded={showMinimizedBar}
                    onToggle={() => setMinimizedBarExpanded((value) => !value)}
                  />
                ) : null}
                <button
                  type="button"
                  className="room-toolbar-visibility-button"
                  title="Hide room toolbar"
                  aria-label="Hide room toolbar"
                  onClick={() => updateRoomToolbarVisibility(true)}
                >
                  <Minus aria-hidden="true" />
                </button>
              </div>
              {shellMode !== "mobile" && isPaneLayoutMenuOpen && activeRoom ? (
                <RecoverableSurface fallback={toolbarMenuLoadingFallback}>
                  <LazyPaneLayoutMenu
                    automaticColumns={layoutAutomaticPaneGridColumnCount}
                    currentColumns={activeRoom.paneLayoutColumns ?? null}
                    currentHeight={activeRoom.paneLayoutHeight ?? 1}
                    error={paneLayoutError}
                    maximumColumns={shellMode === "tablet" ? 2 : 4}
                    onClose={() => setIsPaneLayoutMenuOpen(false)}
                    onSelect={(paneLayoutColumns) => void applyPaneLayoutPreset(paneLayoutColumns)}
                    onSelectHeight={(paneLayoutHeight) => void applyPaneLayoutPreset(undefined, paneLayoutHeight, true)}
                    pending={paneLayoutPending}
                    triggerRef={paneLayoutButtonRef}
                    visiblePaneCount={effectiveLayoutPaneCount}
                    emptySlots={activeRoomEmptySlotsMetrics ?? undefined}
                  />
                </RecoverableSurface>
              ) : null}
              {isPaneSpanAllMenuOpen && activeRoom ? (
                <RecoverableSurface fallback={toolbarMenuLoadingFallback}>
                  <LazyPaneSpanAllMenu
                    activeColumnCount={paneGridColumnCount}
                    currentSpan={commonPaneColumnSpan(visiblePanes)}
                    error={paneSpanAllError}
                    onClose={() => setIsPaneSpanAllMenuOpen(false)}
                    onSelect={(columnSpan) => void applyPaneSpanToAll(columnSpan)}
                    pending={paneSpanAllPending}
                    triggerRef={paneSpanAllButtonRef}
                    visiblePaneCount={visiblePanes.length}
                  />
                </RecoverableSurface>
              ) : null}
              {isCliLauncherOpen ? (
                <RecoverableSurface fallback={toolbarMenuLoadingFallback}>
                  <LazyCliLauncherMenu
                    refreshOnOpen={true}
                    atPaneCap={panes.length >= 16}
                    isCodexEnabled={isCodexEnabled}
                    mobile={shellMode === "mobile"}
                    onClose={() => setIsCliLauncherOpen(false)}
                    onCreate={addCliRuntimePane}
                    onLogin={openCliRuntimeLogin}
                    onOpenSettings={openSettingsSurface}
                    triggerRef={cliLauncherReturnFocusRef}
                  />
                </RecoverableSurface>
              ) : null}
              {isChatLauncherOpen ? (
                <RecoverableSurface fallback={toolbarMenuLoadingFallback}>
                  <LazyChatLauncherMenu
                    mobile={shellMode === "mobile"}
                    onClose={closeChatLauncher}
                    onSelectChat={() => void addPane("CHAT")}
                    onSelectHarness={() => void addHarnessPane()}
                    onSelectLive={() => void addLivePane()}
                    triggerRef={chatLauncherButtonRef}
                    chatDisabled={!isCodexEnabled || panes.length >= 16}
                    harnessDisabled={panes.length >= 16}
                    harnessHidden={!isHarnessEnabled}
                    liveDisabled={panes.length >= 16}
                  />
                </RecoverableSurface>
              ) : null}
              {isThemeMenuOpen ? (
                <RoomThemeMenu
                  currentTheme={roomTheme}
                  mobile={shellMode === "mobile"}
                  onClose={() => setIsThemeMenuOpen(false)}
                  onSelect={setRoomTheme}
                  triggerRef={roomThemeButtonRef}
                />
              ) : null}
              <WorkspaceTextSizePicker
                anchorRef={workspaceTextSizeButtonRef}
                open={isWorkspaceTextSizePickerOpen}
                value={terminalFontSize}
                onChange={setTerminalFontSize}
                onClose={() => setIsWorkspaceTextSizePickerOpen(false)}
              />
              {roomToolbar.actionMenu ? (
                <div
                  className="icon-context-menu"
                  role="menu"
                  aria-label={`Action menu ${roomToolbar.actionMenu.actionLabel}`}
                  style={{ left: `${roomToolbar.actionMenu.x}px`, top: `${roomToolbar.actionMenu.y}px` }}
                >
                  {roomToolbar.actionMenu.actionId === "sensitive-data" ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        if (roomToolbar.actionMenu) {
                          roomToolbar.closeMenus();
                          toggleMaskSensitiveData();
                        }
                      }}
                    >
                      {maskSensitiveData ? "Show sensitive data" : "Hide sensitive data"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        if (roomToolbar.actionMenu) {
                          roomToolbar.hideAction(roomToolbar.actionMenu.actionId);
                        }
                      }}
                    >
                      Hide
                    </button>
                  )}
                </div>
              ) : null}
            </div>
            </div>
          ) : null}
          {showPaneNavigation ? (
            <div className="pane-navigation">
              {showMinimizedBar ? (
                <section
                  className={`minimized-pane-bar${minimizedBarPreviewMode ? " is-preview-mode" : ""}`}
                  id={MINIMIZED_PANE_BAR_ID}
                  aria-label="Minimized panes"
                >
                  <div className="minimized-pane-items">
                    {visiblePanes.length === 0 ? (
                      <span className="all-panes-minimized" role="status">All panes minimized</span>
                    ) : null}
                    {minimizedPanes.map((pane) => {
                      const paneRunActive =
                        paneCompletionLifecycle.panes[pane.id]?.activeRunKey != null;
                      if (minimizedBarPreviewMode) {
                        return (
                          <MinimizedPanePreviewCard
                            key={pane.id}
                            pane={pane}
                            isRunning={paneRunActive}
                            latestTurn={turns.find((t) => t.paneId === pane.id) ?? null}
                            onRestore={() => void restorePane(pane)}
                          />
                        );
                      }
                      return (
                        <button
                          key={pane.id}
                          ref={(element) => {
                            if (element) minimizedPaneRestoreRefs.current.set(pane.id, element);
                            else minimizedPaneRestoreRefs.current.delete(pane.id);
                          }}
                          type="button"
                          className={paneRunActive ? "is-running" : undefined}
                          data-category-color={pane.categoryColor ?? undefined}
                          aria-label={`Restore pane ${displayPaneTitle(pane)}`}
                          title={pane.title}
                          onClick={() => void restorePane(pane)}
                        >
                          <PaneModeIcon pane={pane} />
                          {paneRunActive ? (
                            <>
                              <Loader2 className="minimized-pane-run-indicator" aria-hidden="true" />
                              <span className="sr-only">Agent is running</span>
                            </>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                  <div className="minimized-pane-bar-actions">
                    <button
                      type="button"
                      className={`minimized-preview-toggle${minimizedBarPreviewMode ? " is-active" : ""}`}
                      aria-label={minimizedBarPreviewMode ? "Collapse pane preview" : "Expand pane preview"}
                      title={minimizedBarPreviewMode ? "Collapse pane preview" : "Expand pane preview"}
                      aria-pressed={minimizedBarPreviewMode}
                      onClick={toggleMinimizedBarPreviewMode}
                    >
                      {minimizedBarPreviewMode ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                    </button>
                    <button
                      type="button"
                      className="minimize-all-panes"
                      aria-label="Minimize all visible panes"
                      title="Minimize all visible panes"
                      disabled={minimizeAllPending || visiblePanes.length === 0}
                      onClick={() => void minimizeAllPanes()}
                    >
                      <Minimize2 aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="restore-all-panes"
                      aria-label="Restore all minimized panes"
                      title="Restore all minimized panes"
                      aria-busy={restoreAllPending}
                      disabled={restoreAllPending}
                      onClick={() => void restoreAllPanes()}
                    >
                      <LayoutDashboard aria-hidden="true" />
                    </button>
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          <div
            className="room-runtime-stack"
            aria-busy={preparingRoomId ? "true" : "false"}
            data-presentation-generation={roomPresentationGenerationRef.current}
          >
            {mountedRoomRuntimeIds.map((roomId) => renderRoomRuntimeLayer(roomId))}
            {canPlayAsteroids({ selectedRoomId, displayedRoomId, preparingRoomId,
              loaded: Boolean(selectedRoomId && roomPaneLoadStates[selectedRoomId] === "loaded"),
              category: selectedRoomId ? activeCategoryColorByRoom[selectedRoomId] ?? null : null, panes }) ? (
                <AsteroidsGate key={selectedRoomId} />
              ) : null}
          </div>
        </section>
        {paneMoveDialog ? (
          <MovePaneDialog
            paneTitle={displayPaneTitle(paneMoveDialog.pane)}
            targetRooms={rooms.filter((room) => room.id !== paneMoveDialog.pane.roomId)}
            targetRoomId={paneMoveDialog.targetRoomId}
            pending={paneMoveDialog.pending}
            error={paneMoveDialog.error}
            onTargetRoomChange={(targetRoomId) =>
              setPaneMoveDialog((current) => (current ? { ...current, targetRoomId, error: null } : current))
            }
            onClose={closeMovePaneDialog}
            onConfirm={() => void submitPaneMove()}
          />
        ) : null}

      </section> : null}
      <QuickLinksPopover open={isQuickLinksOpen} triggerRef={quickLinksButtonRef} onClose={() => setIsQuickLinksOpen(false)} onOpen={openUserLink} onManage={manageLinks} />
      {activeUserLink && !workspaceNavigationDetail ? (
        <RecoverableSurface fallback={<div role="status">Loading dashboard…</div>}>
          <LazyEmbeddedDashboardDialog link={activeUserLink} onClose={() => setActiveUserLink(null)} />
        </RecoverableSurface>
      ) : null}
      {liveDebugToast ? (
        <aside
          className={`live-debug-toast is-${liveDebugToast.type}`}
          role="status"
          aria-live="polite"
          onClick={() => setLiveDebugToast(null)}
        >
          <span>{liveDebugToast.message}</span>
          <button
            type="button"
            aria-label="Close"
            onClick={(e) => {
              e.stopPropagation();
              setLiveDebugToast(null);
            }}
          >
            ×
          </button>
        </aside>
      ) : null}
      </main>
      <StreamingOverlay theme={uiTheme !== "classic" ? "modern" : "classic"} />
      </StreamingOverlayProvider>
      </LiveSessionProvider>
    </AppIconProvider>
    </CliShortcutUserContext.Provider>
  );
}

function LoginScreen({
  auth,
  colorMode,
  modern,
  onLogin
}: {
  auth: AuthMe;
  colorMode: ModernColorMode | null;
  modern: boolean;
  onLogin: (auth: AuthMe) => void | Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const authErr = params.get("authError");
      if (authErr) {
        setError(decodeURIComponent(authErr));
        const newUrl = window.location.pathname;
        window.history.replaceState({}, document.title, newUrl);
      }
    } catch {
      // Ignore
    }
  }, []);

  function loginErrorMessage(err: unknown): string {
    if (err instanceof SpaceApiError && err.code === "INVALID_CREDENTIALS") {
      return "Login rejected. Use the configured operator credentials, or run 'npx --yes run-spaceapp@latest owner reset-password' in your host terminal to set a new password.";
    }
    return err instanceof Error ? err.message : "Login failed";
  }

  return (
    <main
      className={modern ? "login-shell modern-theme-page" : "login-shell"}
      data-ui-theme={modern ? "modern" : undefined}
      data-color-mode={modern ? colorMode ?? undefined : undefined}
    >
      <form
        className="login-panel"
        onSubmit={(event) => {
          event.preventDefault();
          api
            .login(email, password)
            .then(onLogin)
            .catch((err: unknown) => setError(loginErrorMessage(err)));
        }}
      >
        <div className="brand login-brand">
          <Lock aria-hidden="true" />
          <div>
            <h1>Space</h1>
            <span>{auth.isSetupRequired ? "Operator setup required" : "Sign in to Space"}</span>
          </div>
        </div>

        {auth.googleAuthEnabled ? (
          <div className="google-auth-section" style={{ display: "grid", gap: "0.75rem", margin: "0.25rem 0" }}>
            <a
              href="/api/auth/google/start"
              className="button google-login-button"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "0.65rem",
                padding: "0.6rem 1rem",
                borderRadius: "6px",
                background: "#ffffff",
                color: "#1f1f1f",
                fontWeight: 500,
                fontSize: "0.85rem",
                textDecoration: "none",
                border: "1px solid #dadce0"
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                />
              </svg>
              <span>Sign in with Google</span>
            </a>
            <div
              className="login-divider"
              style={{
                display: "flex",
                alignItems: "center",
                textAlign: "center",
                color: "var(--room-muted, #a7a59e)",
                fontSize: "0.72rem",
                margin: "0.2rem 0"
              }}
            >
              <div style={{ flex: 1, borderBottom: "1px solid var(--room-border, #343638)" }} />
              <span style={{ padding: "0 0.5rem" }}>or continue with email</span>
              <div style={{ flex: 1, borderBottom: "1px solid var(--room-border, #343638)" }} />
            </div>
          </div>
        ) : null}
        <label htmlFor="operator-email">
          Email
          <input
            id="operator-email"
            name="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            type="email"
            autoComplete="username"
          />
        </label>
        <label htmlFor="operator-password">
          Password
          <input
            id="operator-password"
            name="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            autoComplete="current-password"
          />
        </label>
        {error ? <p className="form-error">{error}</p> : null}
        <button type="submit">Enter</button>

        <div
          className="login-self-hosted-hint"
          style={{
            marginTop: "1.25rem",
            padding: "0.75rem 0.85rem",
            fontSize: "0.75rem",
            lineHeight: 1.45,
            color: "var(--room-muted, #a7a59e)",
            border: "1px solid var(--room-border, rgba(255, 255, 255, 0.1))",
            borderRadius: "6px",
            background: "rgba(255, 255, 255, 0.02)",
            textAlign: "left"
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: "0.35rem", color: "var(--room-text, #e2e8f0)" }}>
            Self-hosted installation help:
          </div>
          <div style={{ marginBottom: "0.35rem" }}>
            Forgot your operator password? Run in your host terminal:
            <code
              style={{
                display: "block",
                marginTop: "0.25rem",
                padding: "0.25rem 0.4rem",
                background: "rgba(0, 0, 0, 0.35)",
                borderRadius: "4px",
                fontFamily: "monospace",
                fontSize: "0.72rem",
                color: "#67e8f9",
                wordBreak: "break-all"
              }}
            >
              npx --yes run-spaceapp@latest owner reset-password
            </code>
          </div>
          <div>
            Need a clean install from scratch? Run:
            <code
              style={{
                display: "block",
                marginTop: "0.25rem",
                padding: "0.25rem 0.4rem",
                background: "rgba(0, 0, 0, 0.35)",
                borderRadius: "4px",
                fontFamily: "monospace",
                fontSize: "0.72rem",
                color: "#67e8f9",
                wordBreak: "break-all"
              }}
            >
              npx --yes run-spaceapp@latest factory-reset
            </code>
          </div>
        </div>
      </form>
    </main>
  );
}

const providerTypeOptions: CreateProviderInput["type"][] = ["CODEX_LB", "OPENAI", "ANTHROPIC", "LOCAL", "CUSTOM"];
const providerRouteProfileOptions: NonNullable<Provider["routeProfile"]>[] = [
  "headroom",
  "direct-primary",
  "direct-auto",
  "direct-fallback",
  "openai-direct",
  "custom"
];

interface ProviderFormState {
  id: string;
  displayName: string;
  type: CreateProviderInput["type"];
  baseUrl: string;
  routeProfile: NonNullable<Provider["routeProfile"]>;
  backingProviderId: string;
  credentialRef: string;
}

const emptyProviderForm: ProviderFormState = {
  id: "",
  displayName: "",
  type: "CUSTOM",
  baseUrl: "",
  routeProfile: "custom",
  backingProviderId: "",
  credentialRef: ""
};

function providerFormFrom(provider: Provider): ProviderFormState {
  return {
    id: provider.id,
    displayName: provider.displayName,
    type: provider.type,
    baseUrl: provider.baseUrl ?? "",
    routeProfile: provider.routeProfile ?? "custom",
    backingProviderId: provider.backingProviderId ?? "",
    credentialRef: provider.credentialRef ?? ""
  };
}

function providerModelCount(provider: Provider, models: Model[]): number {
  return models.filter((model) => model.providerId === provider.id || model.providerId === provider.backingProviderId).length;
}

function providerRouteLabel(provider: Provider): string {
  return [provider.routeProfile ?? "custom", provider.backingProviderId ?? provider.type.toLowerCase()].join(" / ");
}

function providerFormPayload(form: ProviderFormState): CreateProviderInput {
  return {
    id: form.id.trim(),
    displayName: form.displayName.trim(),
    type: form.type,
    baseUrl: form.baseUrl.trim() || null,
    routeProfile: form.routeProfile,
    backingProviderId: form.backingProviderId.trim() || null,
    credentialRef: form.credentialRef.trim() || null
  };
}

function providerUpdatePayload(form: ProviderFormState): UpdateProviderInput {
  const payload = providerFormPayload(form);
  return {
    displayName: payload.displayName,
    type: payload.type,
    baseUrl: payload.baseUrl,
    routeProfile: payload.routeProfile,
    backingProviderId: payload.backingProviderId,
    credentialRef: payload.credentialRef
  };
}

function ProviderSettingsCard({
  settings,
  providers,
  models,
  onProviderSettingsRefresh,
  onProvidersRefresh,
  onModelsRefresh
}: {
  settings: ProviderSettings | null;
  providers: Provider[];
  models: Model[];
  onProviderSettingsRefresh: (settings: ProviderSettings) => void;
  onProvidersRefresh: (providers: Provider[]) => void;
  onModelsRefresh: (models: Model[]) => void;
}) {
  const [validationResults, setValidationResults] = useState<Record<string, ProviderValidationResult>>({});
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [pendingProviderId, setPendingProviderId] = useState<string | null>(null);
  const [defaultPending, setDefaultPending] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);
  const [form, setForm] = useState<ProviderFormState>(emptyProviderForm);
  const [formPending, setFormPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const defaultProvider = providers.find((provider) => provider.id === settings?.defaultProviderId) ?? null;
  function openAddProvider() {
    setEditingProvider(null);
    setForm(emptyProviderForm);
    setFormError(null);
    setFormOpen(true);
  }

  function openEditProvider(provider: Provider) {
    setEditingProvider(provider);
    setForm(providerFormFrom(provider));
    setFormError(null);
    setFormOpen(true);
  }

  async function refreshProviderCatalog() {
    const [providerPayload, modelPayload] = await Promise.all([api.providers(), api.models()]);
    onProvidersRefresh(providerPayload.data);
    onModelsRefresh(modelPayload.data);
  }

  async function selectDefaultProvider(providerId: string) {
    if (!providerId || providerId === settings?.defaultProviderId) return;
    setDefaultPending(true);
    setSettingsError(null);
    try {
      const updated = await api.updateProviderSettings({ defaultProviderId: providerId });
      onProviderSettingsRefresh(updated);
      dispatchAgentPaneSettingsUpdated(null);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : "Default provider update failed");
    } finally {
      setDefaultPending(false);
    }
  }

  async function validateProvider(provider: Provider) {
    setPendingProviderId(provider.id);
    setValidationErrors((current) => ({ ...current, [provider.id]: "" }));
    try {
      const result = await api.validateProvider(provider.id);
      setValidationResults((current) => ({ ...current, [provider.id]: result }));
      await refreshProviderCatalog();
      dispatchAgentPaneSettingsUpdated(null);
    } catch (err) {
      setValidationErrors((current) => ({
        ...current,
        [provider.id]: err instanceof Error ? err.message : "Validation failed"
      }));
    } finally {
      setPendingProviderId(null);
    }
  }

  async function saveProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormPending(true);
    setFormError(null);
    try {
      if (editingProvider) {
        await api.updateProvider(editingProvider.id, providerUpdatePayload(form));
      } else {
        await api.createProvider(providerFormPayload(form));
      }
      await refreshProviderCatalog();
      setFormOpen(false);
      setEditingProvider(null);
      setForm(emptyProviderForm);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Provider save failed");
    } finally {
      setFormPending(false);
    }
  }

  return (
    <section className="provider-settings-card" aria-label="Global provider settings">
      <div className="mcp-execution-head">
        <div>
          <strong>Default provider</strong>
          <span>{defaultProvider ? `${defaultProvider.displayName} / ${providerRouteLabel(defaultProvider)}` : "Provider settings loading"}</span>
        </div>
        <button className="compact-action" type="button" onClick={openAddProvider} title="Add provider" aria-label="Add provider">
          <Plus aria-hidden="true" />
          <span>Add provider</span>
        </button>
      </div>
      <div className="provider-settings-grid">
        <label className="provider-default-select">
          <span>Provider</span>
          <select
            aria-label="Default provider"
            name="global-default-provider"
            value={settings?.defaultProviderId ?? ""}
            onChange={(event) => void selectDefaultProvider(event.target.value)}
            disabled={defaultPending || providers.length === 0}
          >
            {providers.length ? (
              providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.displayName}
                </option>
              ))
            ) : (
              <option value="">No providers</option>
            )}
          </select>
        </label>
      </div>
      <TaskTitleSettings />
      {settingsError ? (
        <div className="validation-result bad" role="alert">
          <strong>PROVIDER_SETTINGS_ERROR</strong>
          <small>{settingsError}</small>
        </div>
      ) : null}
      <div className="provider-list" aria-label="Provider catalog">
        {providers.map((provider) => {
          const validation = validationResults[provider.id];
          const validationError = validationErrors[provider.id];
          const isPending = pendingProviderId === provider.id;
          const isDefault = provider.id === settings?.defaultProviderId;
          return (
            <article key={provider.id} className={isDefault ? "provider-row selected" : "provider-row"}>
              <div className="provider-row-main">
                <span className={`status ${statusTone(provider.status)}`}>{provider.status}</span>
                <strong>{provider.displayName}</strong>
                {isDefault ? <em>Default</em> : null}
              </div>
              <small>{provider.statusReason ?? "Verified provider"}</small>
              <small>
                {providerRouteLabel(provider)} / {providerModelCount(provider, models)} models
              </small>
              <div className="provider-row-actions">
                <button
                  className="compact-action"
                  type="button"
                  onClick={() => validateProvider(provider)}
                  disabled={isPending}
                  title={`Validate ${provider.displayName}`}
                  aria-label={`Validate ${provider.displayName}`}
                >
                  <ShieldCheck aria-hidden="true" />
                  <span>{isPending ? "Checking" : "Validate"}</span>
                </button>
                <button
                  className="compact-action"
                  type="button"
                  onClick={() => openEditProvider(provider)}
                  disabled={provider.isBuiltIn}
                  title={provider.isBuiltIn ? "Built-in provider metadata is fixed" : `Edit ${provider.displayName}`}
                  aria-label={`Edit ${provider.displayName}`}
                >
                  <Settings2 aria-hidden="true" />
                  <span>Edit</span>
                </button>
              </div>
              {validation ? (
                <div className="validation-result" role="status" aria-live="polite">
                  <div>
                    <span className={`status ${statusTone(validation.status)}`}>{validation.status}</span>
                    <strong>{validation.code}</strong>
                    <span>{validation.modelCount === null ? "models n/a" : `${validation.modelCount} models`}</span>
                  </div>
                  <small>{validation.statusReason}</small>
                </div>
              ) : null}
              {validationError ? (
                <div className="validation-result bad" role="alert">
                  <strong>VALIDATION_ERROR</strong>
                  <small>{validationError}</small>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
      {formOpen ? (
        <div className="provider-modal" role="dialog" aria-modal="true" aria-label={editingProvider ? "Edit provider" : "Add provider"}>
          <form className="provider-modal-body" onSubmit={(event) => void saveProvider(event)}>
            <div className="mcp-execution-head">
              <div>
                <strong>{editingProvider ? "Edit provider" : "Add provider"}</strong>
                <span>Save metadata, then run validation from the provider list.</span>
              </div>
              <button
                className="icon-action"
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingProvider(null);
                }}
                title="Close provider form"
                aria-label="Close provider form"
              >
                <X aria-hidden="true" />
              </button>
            </div>
            <label>
              <span>Provider id</span>
              <input
                aria-label="Provider id"
                value={form.id}
                onChange={(event) => setForm((current) => ({ ...current, id: event.target.value }))}
                disabled={Boolean(editingProvider)}
                placeholder="custom-provider"
              />
            </label>
            <label>
              <span>Display name</span>
              <input
                aria-label="Provider display name"
                value={form.displayName}
                onChange={(event) => setForm((current) => ({ ...current, displayName: event.target.value }))}
                placeholder="Custom Provider"
              />
            </label>
            <div className="provider-form-grid">
              <label>
                <span>Type</span>
                <select
                  aria-label="Provider type"
                  value={form.type}
                  onChange={(event) => setForm((current) => ({ ...current, type: event.target.value as CreateProviderInput["type"] }))}
                >
                  {providerTypeOptions.map((type) => (
                    <option key={type} value={type}>
                      {readableCode(type)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Route profile</span>
                <select
                  aria-label="Provider route profile"
                  value={form.routeProfile}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      routeProfile: event.target.value as NonNullable<Provider["routeProfile"]>
                    }))
                  }
                >
                  {providerRouteProfileOptions.map((profile) => (
                    <option key={profile} value={profile}>
                      {profile}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              <span>Base URL</span>
              <input
                aria-label="Provider base URL"
                value={form.baseUrl}
                onChange={(event) => setForm((current) => ({ ...current, baseUrl: event.target.value }))}
                placeholder="https://example.com/v1"
              />
            </label>
            <label>
              <span>Backing provider</span>
              <input
                aria-label="Provider backing provider"
                value={form.backingProviderId}
                onChange={(event) => setForm((current) => ({ ...current, backingProviderId: event.target.value }))}
                placeholder="codex-lb"
              />
            </label>
            <label>
              <span>Credential reference</span>
              <input
                aria-label="Provider credential reference"
                value={form.credentialRef}
                onChange={(event) => setForm((current) => ({ ...current, credentialRef: event.target.value }))}
                placeholder="/opt/spaceapp/secrets/space-provider.key"
              />
            </label>
            {formError ? (
              <div className="validation-result bad" role="alert">
                <strong>PROVIDER_SAVE_ERROR</strong>
                <small>{formError}</small>
              </div>
            ) : null}
            <button
              className="compact-action primary-action"
              type="submit"
              disabled={formPending || !form.id.trim() || !form.displayName.trim()}
              title={editingProvider ? "Save provider" : "Create provider"}
              aria-label={editingProvider ? "Save provider" : "Create provider"}
            >
              <CheckCircle2 aria-hidden="true" />
              <span>{formPending ? "Saving" : editingProvider ? "Save provider" : "Create provider"}</span>
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}

function VoiceSettingsCard() {
  const voiceInput = useVoiceInput();
  const settings = voiceInput.settings;
  const serverSettings = voiceInput.serverSettings;
  const loading = voiceInput.settingsLoading;
  const error = voiceInput.settingsError;

  function updateVoiceSettings(patch: Partial<VoiceComposerSettings>) {
    const next = { ...settings, ...patch };
    writeVoiceComposerSettings(next);
  }

  const availableProviders: LiveAudioProviderId[] =
    serverSettings?.providerOptions && serverSettings.providerOptions.length > 0
      ? serverSettings.providerOptions
      : ["google", "openai", "local", "vercel"];
  const currentProvider = settings.provider || "google";
  const providerDescriptor = LIVE_AUDIO_PROVIDERS[currentProvider];

  const languageOptions = serverSettings?.languageOptions ?? ["auto", "el", "en"];
  const providerModelIds = providerDescriptor?.models.map((m) => m.id);
  const modelOptions = providerModelIds && providerModelIds.length > 0 ? providerModelIds : (serverSettings?.modelOptions ?? ["gemini-3.8-live"]);

  const providerVoiceIds = providerDescriptor?.voices.map((v) => v.id);
  const voiceOptions = providerVoiceIds && providerVoiceIds.length > 0 ? providerVoiceIds : (serverSettings?.voiceOptions ?? ["Aoede"]);
  const statusLabel = serverSettings?.enabled ? "READY" : "DISABLED";
  const statusToneValue = serverSettings?.enabled ? "ok" : "warn";

  return (
    <section className="provider-settings-card settings-flat-card voice-settings-card" aria-label="Voice input settings">
      <div className="agent-settings-section-title settings-flat-heading">
        <Mic aria-hidden="true" />
        <span>
          <strong>Voice input</strong>
          <small>{serverSettings?.statusReason ?? (loading ? "Voice settings loading" : "Voice settings unavailable")}</small>
        </span>
        <div className="settings-flat-heading-actions">
          <span className={`status ${statusToneValue}`}>{statusLabel}</span>
          <SettingsActionMenu
            label="Voice input actions"
            disabled={loading}
            actions={[{
              id: "refresh",
              label: "Refresh voice status",
              icon: RefreshCw,
              onSelect: () => void voiceInput.refreshServerSettings()
            }]}
          />
        </div>
      </div>
      {error ? (
        <div className="validation-result bad" role="alert">
          <strong>VOICE_SETTINGS_ERROR</strong>
          <small>{error}</small>
        </div>
      ) : null}
      <SpaceToggle
        className="settings-flat-row settings-flat-toggle-row voice-toggle"
        name="voice-input-enabled"
        label="Voice input"
        detail={settings.enabled ? "Enabled in Chat and attached CLI panes." : "Microphone controls are hidden."}
        checked={settings.enabled}
        onChange={(enabled) => updateVoiceSettings({ enabled })}
      />
      <label className="settings-flat-row">
        <span className="settings-flat-row-copy"><strong>Voice provider</strong><small>Live speech engine provider.</small></span>
        <select
          name="voice-input-provider"
          value={currentProvider}
          onChange={(event) => {
            const provider = event.target.value as LiveAudioProviderId;
            const desc = LIVE_AUDIO_PROVIDERS[provider];
            updateVoiceSettings({
              provider,
              model: desc?.defaultModel || (provider === "google" ? "gemini-3.8-live" : "gpt-transcribe"),
              voice: desc?.defaultVoice || (provider === "google" ? "Aoede" : "alloy")
            });
          }}
        >
          {availableProviders.map((p) => (
            <option key={p} value={p}>
              {LIVE_AUDIO_PROVIDERS[p]?.displayName || p}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-flat-row">
        <span className="settings-flat-row-copy"><strong>Voice model</strong><small>Audio and speech model.</small></span>
        <select name="voice-input-model" value={settings.model} onChange={(event) => updateVoiceSettings({ model: event.target.value as VoiceComposerSettings["model"] })}>
          {modelOptions.map((model) => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-flat-row">
        <span className="settings-flat-row-copy"><strong>Voice</strong><small>Speech voice tone.</small></span>
        <select name="voice-input-voice" value={settings.voice} onChange={(event) => updateVoiceSettings({ voice: event.target.value as VoiceComposerSettings["voice"] })}>
          {voiceOptions.map((voice) => (
            <option key={voice} value={voice}>
              {voice.charAt(0).toUpperCase() + voice.slice(1)}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-flat-row">
        <span className="settings-flat-row-copy"><strong>Language</strong><small>Transcription language.</small></span>
        <select name="voice-input-language" value={settings.language} onChange={(event) => updateVoiceSettings({ language: event.target.value as VoiceComposerSettings["language"] })}>
          {languageOptions.map((language) => (
            <option key={language} value={language}>
              {language === "auto" ? "Auto" : language === "el" ? "Greek" : "English"}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-flat-row">
        <span className="settings-flat-row-copy"><strong>Insert mode</strong><small>How finished speech enters the prompt.</small></span>
        <select name="voice-input-insert-mode" value={settings.insertMode} onChange={(event) => updateVoiceSettings({ insertMode: event.target.value as VoiceComposerSettings["insertMode"] })}>
          <option value="append">Append</option>
          <option value="replace">Replace</option>
        </select>
      </label>
      <SpaceToggle
        className="settings-flat-row settings-flat-toggle-row voice-toggle"
        name="voice-input-prewarm"
        label="Pre-warm connection"
        detail="Reduce delay before the first words."
        checked={settings.prewarm}
        onChange={(prewarm) => updateVoiceSettings({ prewarm })}
      />
      <div className="voice-advanced-settings" style={{ margin: "6px 0" }}>
        <details className="settings-flat-details" style={{ cursor: "pointer" }}>
          <summary className="settings-flat-summary" style={{ color: "var(--room-text, #f4efe5)", fontSize: "0.78rem", padding: "4px 0" }}>
            <strong>Live model & delegation settings</strong>
          </summary>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px" }}>
            <label className="settings-flat-row">
              <span className="settings-flat-row-copy"><strong>Opening</strong><small>Optional first words.</small></span>
              <input
                type="text"
                name="voice-input-opening"
                value={settings.opening}
                placeholder="Optional first words..."
                onChange={(event) => updateVoiceSettings({ opening: event.target.value })}
              />
            </label>
            <label className="settings-flat-row">
              <span className="settings-flat-row-copy"><strong>Prompt</strong><small>Voice model system prompt.</small></span>
              <input
                type="text"
                name="voice-input-prompt"
                value={settings.prompt}
                placeholder="Instructions for voice model..."
                onChange={(event) => updateVoiceSettings({ prompt: event.target.value })}
              />
            </label>
            <label className="settings-flat-row">
              <span className="settings-flat-row-copy"><strong>Delegated model</strong><small>Backend model for reasoning.</small></span>
              <select
                name="voice-delegated-model"
                value={settings.delegatedModel}
                onChange={(event) => updateVoiceSettings({ delegatedModel: event.target.value })}
              >
                <option value="gpt-6-astra">gpt-6-astra</option>
                <option value="gpt-4o">gpt-4o</option>
                <option value="gpt-4o-mini">gpt-4o-mini</option>
              </select>
            </label>
            <label className="settings-flat-row">
              <span className="settings-flat-row-copy"><strong>Reasoning effort</strong><small>Delegated reasoning depth.</small></span>
              <select
                name="voice-reasoning-effort"
                value={settings.delegatedReasoningEffort}
                onChange={(event) => updateVoiceSettings({ delegatedReasoningEffort: event.target.value as VoiceComposerSettings["delegatedReasoningEffort"] })}
              >
                <option value="minimal">minimal</option>
                <option value="low">low</option>
                <option value="medium">medium</option>
                <option value="high">high</option>
                <option value="xhigh">xhigh</option>
              </select>
            </label>
            <SpaceToggle
              className="settings-flat-row settings-flat-toggle-row voice-toggle"
              name="voice-delegated-web-search"
              label="Web search"
              detail="Allow delegated model to search the web."
              checked={settings.delegatedWebSearch}
              onChange={(delegatedWebSearch) => updateVoiceSettings({ delegatedWebSearch })}
            />
            <label className="settings-flat-row">
              <span className="settings-flat-row-copy"><strong>Delegated prompt</strong><small>Instructions for backend model.</small></span>
              <input
                type="text"
                name="voice-delegated-prompt"
                value={settings.delegatedPrompt}
                placeholder="Add instructions for backend model..."
                onChange={(event) => updateVoiceSettings({ delegatedPrompt: event.target.value })}
              />
            </label>
          </div>
        </details>
      </div>
      <div className="voice-float-settings">
        <div className="settings-flat-subheading">
          <strong>Terminal controls</strong>
          <small>Choose which controls appear in CLI panes.</small>
        </div>
        <SpaceToggle
          className="settings-flat-row settings-flat-toggle-row voice-toggle"
          name="terminal-context-menu"
          label="Right-click menu"
          checked={Boolean(settings.terminalContextMenu ?? true)}
          onChange={(terminalContextMenu) => updateVoiceSettings({ terminalContextMenu })}
        />
        <SpaceToggle
          className="settings-flat-row settings-flat-toggle-row voice-toggle"
          name="float-voice-button"
          label="Voice mic"
          checked={settings.terminalVoiceButton}
          onChange={(terminalVoiceButton) => updateVoiceSettings({ terminalVoiceButton })}
        />
        <SpaceToggle
          className="settings-flat-row settings-flat-toggle-row voice-toggle"
          name="float-model-picker"
          label="Model choice"
          checked={settings.terminalModelPicker}
          onChange={(terminalModelPicker) => updateVoiceSettings({ terminalModelPicker })}
        />
        <SpaceToggle
          className="settings-flat-row settings-flat-toggle-row voice-toggle"
          name="float-turn-control"
          label="Turn control"
          checked={settings.terminalTurnControl}
          onChange={(terminalTurnControl) => updateVoiceSettings({ terminalTurnControl })}
        />
      </div>
      <p className="settings-flat-note voice-settings-help">Uses {providerDescriptor?.displayName || currentProvider} {settings.model} ({settings.voice}). Finished speech is submitted immediately.</p>
    </section>
  );
}

function AgentSettingsDock({
  adminMode,
  onOpenSetup,
  activePane: _activePane,
  canManageCliRuntimes,
  canManageDiagnostics,
  canManageSourceControl,
  canManageTelegram,
  currentAppearance,
  currentIconPack,
  currentUiTheme,
  isCodexEnabled,
  suppressNotifications,
  providerSettings,
  providers,
  onUiThemeApply,
  onSuppressNotificationsChange,
  onProviderSettingsRefresh,
  auth,
  onAuthRefresh
}: {
  adminMode: boolean;
  onOpenSetup: () => void;
  activePane?: Pane | null;
  canManageCliRuntimes: boolean;
  canManageDiagnostics: boolean;
  canManageSourceControl: boolean;
  canManageTelegram: boolean;
  currentAppearance: ModernAppearance;
  currentIconPack: ModernIconPack;
  currentUiTheme: UiTheme;
  isCodexEnabled: boolean;
  suppressNotifications: boolean;
  providerSettings: ProviderSettings | null;
  providers: Provider[];
  onUiThemeApply: (selection: { appearance: ModernAppearance; iconPack: ModernIconPack; theme: UiTheme }) => void;
  onSuppressNotificationsChange: (suppressed: boolean) => void;
  onProviderSettingsRefresh: (settings: ProviderSettings) => void;
  auth?: AuthMe | null;
  onAuthRefresh?: () => Promise<void>;
}) {
  const [providerPending, setProviderPending] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);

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
      setProviderError(err instanceof Error ? err.message : "Default provider update failed");
    } finally {
      setProviderPending(false);
    }
  }

  return (
    <div className="dock-panel agent-settings-dock basic-settings-dock">
      <SettingsSections>
      <header className="settings-dock-title settings-flat-dock-title">
        <Settings2 aria-hidden="true" />
        <span>
          <h2>{adminMode ? "Advanced settings" : "Settings"}</h2>
          <small>{adminMode ? "Preferences and advanced installation settings." : "Your everyday preferences. Open a section to change it."}</small>
        </span>
      </header>

      {adminMode && canManageCliRuntimes ? <div className="settings-setup-shortcut">
        <strong>Need to set up a tool?</strong>
        <p>The wizard guides you through tools and connections. You can return at any time.</p>
        <button type="button" onClick={onOpenSetup}>Open setup wizard</button>
      </div> : null}
      <SettingsDisclosure title="Account & Google" description="Link or manage your Google single sign-on connection." scope="Installation" icon={Users}>
        <RecoverableSurface fallback={settingsCardLoadingFallback}>
          <GoogleAccountSettingsCard auth={auth ?? null} onAuthRefresh={onAuthRefresh ?? (async () => {})} />
        </RecoverableSurface>
      </SettingsDisclosure>

      <SettingsDisclosure title="Appearance" description="Theme, colors, and icon style." scope="Your account" icon={Palette}>
      <RecoverableSurface fallback={settingsCardLoadingFallback}>
        <LazyUiThemeSettingsCard
          currentAppearance={currentAppearance}
          currentIconPack={currentIconPack}
          currentTheme={currentUiTheme}
          onChange={onUiThemeApply}
        />
      </RecoverableSurface>
      </SettingsDisclosure>

      <SettingsDisclosure title="Date & time" description="Time zone, UTC reference, and 24-hour display format." scope="Your account" icon={Clock3}>
        <DateTimeSettingsCard userId={auth?.user?.id} />
      </SettingsDisclosure>

      {canManageDiagnostics ? <SettingsDisclosure title="Diagnostics" description="Debug events and screen recording." scope="Installation" icon={Activity}>
        <AppDiagnosticsSettingsCard canManage={canManageDiagnostics} />
      </SettingsDisclosure> : null}

      {canManageCliRuntimes ? <SettingsDisclosure hidden={!adminMode} title="Default provider" description="Choose the provider for new conversations." scope="New sessions" icon={ServerCog}>
      <section className="agent-settings-card settings-flat-card settings-provider-card" aria-label="Global provider settings">
        <div className="agent-settings-section-title settings-flat-heading codex-gated-settings-title">
          <ServerCog aria-hidden="true" />
          <span>
            <strong>Default provider</strong>
            <small>{defaultProvider ? `${defaultProvider.displayName} / ${providerRouteLabel(defaultProvider)}` : "Provider settings loading"}</small>
          </span>
          {!isCodexEnabled ? <span className="status muted">OFF</span> : null}
        </div>
        <label className="provider-default-select settings-flat-row">
          <span className="settings-flat-row-copy">
            <strong>Provider</strong>
            <small>Used by new Chat and agent sessions.</small>
          </span>
          <select
            aria-label="Default provider"
            name="settings-default-provider"
            value={providerSettings?.defaultProviderId ?? ""}
            onChange={(event) => void selectDefaultProvider(event.target.value)}
            disabled={!isCodexEnabled || providerPending || providers.length === 0}
            title={!isCodexEnabled ? "Enable Codex in Settings" : undefined}
          >
            {providers.length ? (
              providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.displayName}
                </option>
              ))
            ) : (
              <option value="">No providers</option>
            )}
          </select>
        </label>
        {providerError ? (
          <div className="validation-result bad" role="alert">
            <strong>PROVIDER_SETTINGS_ERROR</strong>
            <small>{providerError}</small>
          </div>
        ) : null}
      </section>

      </SettingsDisclosure> : null}
      {canManageSourceControl ? <SettingsDisclosure hidden={!adminMode} title="GitHub & Gitea" description="Connect repositories and manage publishing credentials." scope="Installation" icon={GitBranch}>
      <RecoverableSurface fallback={settingsCardLoadingFallback}>
        <LazySourceControlPublishingCard canManage={canManageSourceControl} />
      </RecoverableSurface>
      </SettingsDisclosure> : null}

      {canManageCliRuntimes ? <SettingsDisclosure hidden={!adminMode} title="Codex CLI defaults" description="Default model and behavior for new CLI sessions." scope="New sessions" icon={Terminal}>
      <RecoverableSurface fallback={settingsCardLoadingFallback}>
        <LazyCodexCliDefaultsCard client={api} isCodexEnabled={isCodexEnabled} />
      </RecoverableSurface>
      </SettingsDisclosure> : null}

      {canManageTelegram ? <SettingsDisclosure hidden={!adminMode} title="Telegram notifications" description="Connect Telegram and choose which updates to send." scope="Installation" icon={Bell}>
      <RecoverableSurface fallback={settingsCardLoadingFallback}>
        <LazyTelegramIntegrationCard canManage={canManageTelegram} isCodexEnabled={isCodexEnabled} />
      </RecoverableSurface>
      </SettingsDisclosure> : null}

      <SettingsDisclosure title="Plugins" description="Accounts and services your agents can act through." scope="Installation" icon={Plug}>
        <PluginsSettingsCard />
      </SettingsDisclosure>

      <SettingsDisclosure title="Voice input" description="Microphone and speech preferences." scope="Your account" icon={Mic}>
      <VoiceSettingsCard />
      </SettingsDisclosure>

      <SettingsDisclosure title="Keyboard autocorrection" description="Layout detection, Alt+G suggestions, audio alert, and languages." scope="Your account" icon={Keyboard}>
        <KeyboardAutocorrectSettingsCard />
      </SettingsDisclosure>

      <SettingsDisclosure title="Notifications" description="Choose whether your account shows notices." scope="Your account" icon={Bell}>
      <section className="agent-settings-card settings-flat-card suppress-notifications-settings-card" aria-label="Notification settings">
        <div className="agent-settings-section-title settings-flat-heading">
          <Bell aria-hidden="true" />
          <span>
            <strong>Notifications</strong>
            <small>Account-wide toast and status controls.</small>
          </span>
        </div>
        <SpaceToggle
          className="settings-flat-row settings-flat-toggle-row suppress-notifications-toggle"
          name="suppress-notifications-enabled"
          label="Suppress all notifications"
          detail={suppressNotifications ? "All notices are hidden for your account." : "Notices appear normally."}
          checked={suppressNotifications}
          onChange={onSuppressNotificationsChange}
        />
      </section>

      </SettingsDisclosure>

      <SettingsDisclosure
        title="Backup & migration"
        description="Export and import rooms, panes, bookmarks, plans, and settings."
        scope="Installation"
        icon={ArrowUpDown}
      >
        <RecoverableSurface fallback={settingsCardLoadingFallback}>
          <LazyConfigurationMigrationCard />
        </RecoverableSurface>
      </SettingsDisclosure>
      </SettingsSections>
    </div>
  );
}

function BrowserDock({
  activeRoom,
  browserPane,
  canOpenBrowser,
  onOpenBrowser,
  onBookmarks,
  onImport,
  onJoin
}: {
  activeRoom: Room | null;
  browserPane: Pane | null;
  canOpenBrowser: boolean;
  onOpenBrowser: () => void;
  onBookmarks: () => void;
  onImport: () => void;
  onJoin: () => void;
}) {
  const hasBrowserPane = Boolean(browserPane);
  const disabledReason = activeRoom
    ? "Room is full; close a pane before starting another browser."
    : "Select a room before starting browser sessions.";
  const targetTitle = browserPane ? displayPaneTitle(browserPane) : null;
  return (
    <div className="dock-panel browser-dock">
      <div className="browser-dock-strip" role="group" aria-label="Browser controls">
        <button disabled={!canOpenBrowser} title={canOpenBrowser ? "Open Chrome browser pane" : disabledReason} aria-label="Open Chrome browser" onClick={onOpenBrowser}>
          <Chrome aria-hidden="true" />
        </button>
        <button
          disabled={!hasBrowserPane}
          title={hasBrowserPane ? `Open bookmarks in ${targetTitle}` : "Open a browser pane before using bookmarks."}
          aria-label="Open browser bookmarks"
          onClick={onBookmarks}
        >
          <Bookmark aria-hidden="true" />
        </button>
        <button
          disabled={!hasBrowserPane}
          title={hasBrowserPane ? `Import browser bookmarks JSON into ${targetTitle}` : "Open a browser pane before importing bookmarks."}
          aria-label="Import browser bookmarks"
          onClick={onImport}
        >
          <Upload aria-hidden="true" />
        </button>
        <button
          disabled={!hasBrowserPane}
          title={hasBrowserPane ? `Join ${targetTitle}` : "Open a browser pane before joining."}
          aria-label="Join browser session"
          onClick={onJoin}
        >
          <UserCheck aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

const PaneCard = memo(function PaneCard({
  pane,
  roomProjectPath,
  controlPlacement,
  agentNumber,
  latestTurn,
  latestCompletion,
  hasPendingCompletion,
  isTarget,
  isMoveDialogOpen,
  isVisibleInShell,
  isFloatingYouTube = false,
  onToggleYouTubeFloating,
  isTerminalOutputVisible,
  isMobilePaneFocused,
  browserObserverOnly,
  terminalObserverOnly,
  uiTheme,
  shellMode,
  oskOpen,
  maskSensitiveData,
  codexTurnsEnabled,
  codexEnvironment,
  cliRuntimeSettings,
  canMoveToAnotherRoom,
  draggedPaneId,
  dragOverPaneId,
  dragOverPosition = "before",
  paneReorderPending,
  onPaneDragStart,
  onPaneDragEnd,
  onPaneDragOver,
  onPaneDragLeave,
  onPaneDrop,
  onTarget,
  onMove,
  onPaneUpdated,
  onOpenExistingPane,
  onClose,
  onMaximize,
  onMinimize,
  onMobilePaneFocusChange,
  onGrowColumnSpan,
  onResetColumnSpan,
  onToggleColumnSpan,
  onSplit,
  isFullscreenLayout,
  fullscreenIndex,
  fullscreenCount,
  onFullscreenNavigate,
  onRestoreLayout,
  effectiveColumnSpan,
  rowSpan,
  columnStart,
  rowIndex,
  canGrowColumnSpan,
  canResetColumnSpan,
  terminalFontSize,
  hideCliFloats,
  showSessionDebugIds,
  cliDebugModeEnabled,
  onCliDebugModeChange,
  cliMemorySaveModelId,
  cliImagePreviewLimit,
  terminalBootstrapBarrier,
  shouldBootstrapTerminal,
  prefillInitialReplay,
  shouldLoadHarness,
  revealGeneration,
  onTerminalBootstrapped,
  onTerminalPrefillReadyChange,
  onTerminalRevealReady
}: {
  pane: Pane;
  roomProjectPath?: string | null;
  controlPlacement?: {x:number;y:number;width:number;height:number};
  agentNumber: number;
  latestTurn: Turn | null;
  latestCompletion: SpaceEvent | null;
  hasPendingCompletion: boolean;
  isTarget: boolean;
  isMoveDialogOpen: boolean;
  isVisibleInShell: boolean;
  isFloatingYouTube?: boolean;
  onToggleYouTubeFloating?: () => void;
  isTerminalOutputVisible: boolean;
  isMobilePaneFocused: boolean;
  browserObserverOnly: boolean;
  terminalObserverOnly: boolean;
  uiTheme: UiTheme;
  shellMode: ShellMode;
  oskOpen: boolean;
  maskSensitiveData: boolean;
  codexTurnsEnabled: boolean;
  codexEnvironment: CodexEnvironment | null;
  cliRuntimeSettings: CliRuntimeSettingsResponse | null;
  canMoveToAnotherRoom: boolean;
  draggedPaneId: string | null;
  dragOverPaneId: string | null;
  dragOverPosition?: PaneDropPosition;
  paneReorderPending: boolean;
  onPaneDragStart: (event: ReactDragEvent<HTMLElement>, pane: Pane) => void;
  onPaneDragEnd: () => void;
  onPaneDragOver: (event: ReactDragEvent<HTMLElement>, paneId: string) => void;
  onPaneDragLeave: (paneId: string) => void;
  onPaneDrop: (paneId: string, position?: PaneDropPosition) => void | Promise<void>;
  onTarget: (paneId: string) => void;
  onMove: (pane: Pane) => void;
  onPaneUpdated: (pane: Pane) => void;
  onOpenExistingPane: (pane: Pane) => Promise<void>;
  onClose: (paneId: string) => void;
  onMaximize: (pane: Pane) => void;
  onMinimize: (pane: Pane) => void;
  onMobilePaneFocusChange: (focused: boolean) => void;
  onGrowColumnSpan: (pane: Pane) => Promise<void>;
  onResetColumnSpan: (pane: Pane) => Promise<void>;
  onToggleColumnSpan: (pane: Pane) => Promise<void>;
  onSplit: (pane: Pane, direction: "horizontal" | "vertical") => void;
  isFullscreenLayout: boolean;
  fullscreenIndex: number;
  fullscreenCount: number;
  onFullscreenNavigate: (direction: "previous" | "next", fromPaneId?: string) => void;
  onRestoreLayout?: () => void;
  effectiveColumnSpan: number;
  rowSpan: number;
  columnStart: number;
  rowIndex: number;
  canGrowColumnSpan: boolean;
  canResetColumnSpan: boolean;
  terminalFontSize: number;
  hideCliFloats: boolean;
  showSessionDebugIds: boolean;
  cliDebugModeEnabled: boolean;
  onCliDebugModeChange: (enabled: boolean) => void;
  cliMemorySaveModelId: string;
  cliImagePreviewLimit: number;
  terminalBootstrapBarrier?: TerminalBootstrapBarrier;
  shouldBootstrapTerminal: boolean;
  prefillInitialReplay: boolean;
  shouldLoadHarness: boolean;
  revealGeneration: number;
  onTerminalBootstrapped: (roomId: string, paneId: string) => void;
  onTerminalPrefillReadyChange: (roomId: string, paneId: string, ready: boolean) => void;
  onTerminalRevealReady: (roomId: string, paneId: string, generation: number) => void;
}) {
  const isCoarsePointer = useMemo(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(pointer: coarse)").matches;
  }, []);
  const agentResponse = latestCompletion ? extractAgentResponseFromEvent(latestCompletion) : null;
  const completionState = hasPendingCompletion
    ? "pending"
    : latestCompletion
      ? "acknowledged"
      : "idle";
  const [youtubeVideoTitle, setYoutubeVideoTitle] = useState('');
  const youtubeToolbarStorageKey = `space.youtube.toolbar.hidden.v1:${pane.id}`;
  const [youtubeToolbarHidden, setYoutubeToolbarHidden] = useState(() => {
    try { return localStorage.getItem(youtubeToolbarStorageKey) === 'true'; } catch { return false; }
  });
  const floatLayoutStorageKey = `space.youtube.float-layout.v1:${pane.id}`;
  const [floatLayout, setFloatLayout] = useState<{ x: number; y: number; width: number; height: number }>(() => {
    try {
      const saved = localStorage.getItem(floatLayoutStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.x === "number" && typeof parsed.y === "number" && typeof parsed.width === "number" && typeof parsed.height === "number") {
          return parsed;
        }
      }
    } catch {}
    const defaultWidth = 380;
    const defaultHeight = 240;
    const x = typeof window !== "undefined" ? Math.max(16, window.innerWidth - defaultWidth - 24) : 100;
    const y = typeof window !== "undefined" ? Math.max(16, window.innerHeight - defaultHeight - 24) : 100;
    return { x, y, width: defaultWidth, height: defaultHeight };
  });
  const [isPointerActive, setIsPointerActive] = useState(false);
  const latestFloatLayoutRef = useRef(floatLayout);
  latestFloatLayoutRef.current = floatLayout;

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    initialX: number;
    initialY: number;
    latestX: number;
    latestY: number;
  } | null>(null);
  const resizeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    initialX: number;
    initialY: number;
    initialWidth: number;
    initialHeight: number;
    latestX: number;
    latestY: number;
    latestWidth: number;
    latestHeight: number;
  } | null>(null);
  const paneArticleRef = useRef<HTMLElement | null>(null);

  const youtubeDodgeShiftX = useRailMenuDodge(paneArticleRef, {
    x: floatLayout.x,
    y: floatLayout.y,
    active: isFloatingYouTube,
    isDragging: isPointerActive
  });

  useEffect(() => {
    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, []);

  useEffect(() => {
    if (!isFloatingYouTube || !paneArticleRef.current || typeof ResizeObserver === "undefined") return;
    const el = paneArticleRef.current;
    const ro = new ResizeObserver((entries) => {
      if (isPointerActive) return;
      for (const entry of entries) {
        const target = entry.target as HTMLElement;
        const width = target.offsetWidth || entry.contentRect.width;
        const height = target.offsetHeight || entry.contentRect.height;
        if (width >= 200 && height >= 140) {
          setFloatLayout((prev) => {
            if (Math.abs(prev.width - width) < 4 && Math.abs(prev.height - height) < 4) return prev;
            const updated = { ...prev, width: Math.round(width), height: Math.round(height) };
            try {
              localStorage.setItem(floatLayoutStorageKey, JSON.stringify(updated));
            } catch {}
            return updated;
          });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFloatingYouTube, floatLayoutStorageKey, isPointerActive]);

  const handleFloatHeaderPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, select, textarea, a")) return;
    e.preventDefault();
    e.stopPropagation();
    const initialVisualX = floatLayout.x - youtubeDodgeShiftX;
    setIsPointerActive(true);
    if (youtubeDodgeShiftX > 0) {
      setFloatLayout((prev) => ({ ...prev, x: initialVisualX }));
    }
    const current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      initialX: initialVisualX,
      initialY: floatLayout.y,
      latestX: initialVisualX,
      latestY: floatLayout.y
    };
    dragRef.current = current;

    if (paneArticleRef.current) {
      paneArticleRef.current.style.transition = "none";
      paneArticleRef.current.classList.add("is-pointer-active");
    }
    document.body.style.userSelect = "none";

    const onHeaderMove = (ev: PointerEvent) => {
      if (!dragRef.current || dragRef.current.pointerId !== ev.pointerId) return;
      const ref = dragRef.current;
      const dx = ev.clientX - ref.startX;
      const dy = ev.clientY - ref.startY;
      const maxX = Math.max(0, window.innerWidth - 60);
      const maxY = Math.max(0, window.innerHeight - 40);
      const nextX = Math.round(Math.min(maxX, Math.max(0, ref.initialX + dx)));
      const nextY = Math.round(Math.min(maxY, Math.max(0, ref.initialY + dy)));
      ref.latestX = nextX;
      ref.latestY = nextY;
      if (paneArticleRef.current) {
        paneArticleRef.current.style.left = `${nextX}px`;
        paneArticleRef.current.style.top = `${nextY}px`;
      }
    };

    const onHeaderUp = (ev: PointerEvent) => {
      if (!dragRef.current || dragRef.current.pointerId !== ev.pointerId) return;
      window.removeEventListener("pointermove", onHeaderMove);
      window.removeEventListener("pointerup", onHeaderUp);
      window.removeEventListener("pointercancel", onHeaderUp);

      document.body.style.userSelect = "";

      const ref = dragRef.current;
      dragRef.current = null;
      setIsPointerActive(false);

      if (paneArticleRef.current) {
        paneArticleRef.current.classList.remove("is-pointer-active");
        paneArticleRef.current.style.transition = "";
      }

      const updated = {
        ...latestFloatLayoutRef.current,
        x: ref.latestX,
        y: ref.latestY
      };
      setFloatLayout(updated);
      latestFloatLayoutRef.current = updated;
      try {
        localStorage.setItem(floatLayoutStorageKey, JSON.stringify(updated));
      } catch {}
    };

    window.addEventListener("pointermove", onHeaderMove, { passive: true });
    window.addEventListener("pointerup", onHeaderUp);
    window.addEventListener("pointercancel", onHeaderUp);

    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
  };

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const initialVisualX = floatLayout.x - youtubeDodgeShiftX;
    setIsPointerActive(true);
    if (youtubeDodgeShiftX > 0) {
      setFloatLayout((prev) => ({ ...prev, x: initialVisualX }));
    }
    const current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      initialX: initialVisualX,
      initialY: floatLayout.y,
      initialWidth: floatLayout.width,
      initialHeight: floatLayout.height,
      latestX: initialVisualX,
      latestY: floatLayout.y,
      latestWidth: floatLayout.width,
      latestHeight: floatLayout.height
    };
    resizeRef.current = current;

    if (paneArticleRef.current) {
      paneArticleRef.current.style.transition = "none";
      paneArticleRef.current.classList.add("is-pointer-active");
    }
    document.body.style.cursor = "nwse-resize";
    document.body.style.userSelect = "none";

    const onResizeMove = (ev: PointerEvent) => {
      if (!resizeRef.current || resizeRef.current.pointerId !== ev.pointerId) return;
      const ref = resizeRef.current;
      const dw = ev.clientX - ref.startX;
      const dh = ev.clientY - ref.startY;

      const minW = 240;
      const minH = 160;
      const screenW = typeof window !== "undefined" ? window.innerWidth : 1920;
      const screenH = typeof window !== "undefined" ? window.innerHeight : 1080;
      const maxW = Math.max(minW, screenW - 16);
      const maxH = Math.max(minH, screenH - 16);

      const desiredWidth = Math.max(minW, Math.min(maxW, ref.initialWidth + dw));
      const desiredHeight = Math.max(minH, Math.min(maxH, ref.initialHeight + dh));

      const margin = 8;
      const availRight = screenW - ref.initialX - margin;
      const availBottom = screenH - ref.initialY - margin;

      let nextX = ref.initialX;
      let nextWidth = desiredWidth;
      if (desiredWidth > availRight) {
        const overflowX = desiredWidth - availRight;
        nextX = Math.max(margin, ref.initialX - overflowX);
        nextWidth = Math.min(screenW - nextX - margin, desiredWidth);
      }

      let nextY = ref.initialY;
      let nextHeight = desiredHeight;
      if (desiredHeight > availBottom) {
        const overflowY = desiredHeight - availBottom;
        nextY = Math.max(margin, ref.initialY - overflowY);
        nextHeight = Math.min(screenH - nextY - margin, desiredHeight);
      }

      const finalX = Math.round(nextX);
      const finalY = Math.round(nextY);
      const finalW = Math.round(nextWidth);
      const finalH = Math.round(nextHeight);

      ref.latestX = finalX;
      ref.latestY = finalY;
      ref.latestWidth = finalW;
      ref.latestHeight = finalH;

      if (paneArticleRef.current) {
        paneArticleRef.current.style.width = `${finalW}px`;
        paneArticleRef.current.style.height = `${finalH}px`;
        paneArticleRef.current.style.left = `${finalX}px`;
        paneArticleRef.current.style.top = `${finalY}px`;
      }
    };

    const onResizeUp = (ev: PointerEvent) => {
      if (!resizeRef.current || resizeRef.current.pointerId !== ev.pointerId) return;
      window.removeEventListener("pointermove", onResizeMove);
      window.removeEventListener("pointerup", onResizeUp);
      window.removeEventListener("pointercancel", onResizeUp);

      document.body.style.cursor = "";
      document.body.style.userSelect = "";

      const ref = resizeRef.current;
      resizeRef.current = null;
      setIsPointerActive(false);

      if (paneArticleRef.current) {
        paneArticleRef.current.classList.remove("is-pointer-active");
        paneArticleRef.current.style.transition = "";
      }

      const finalLayout = {
        x: ref.latestX,
        y: ref.latestY,
        width: ref.latestWidth,
        height: ref.latestHeight
      };

      setFloatLayout(finalLayout);
      latestFloatLayoutRef.current = finalLayout;
      try {
        localStorage.setItem(floatLayoutStorageKey, JSON.stringify(finalLayout));
      } catch {}
    };

    window.addEventListener("pointermove", onResizeMove, { passive: true });
    window.addEventListener("pointerup", onResizeUp);
    window.addEventListener("pointercancel", onResizeUp);

    try {
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    } catch {}
  };
  const title = pane.mode === "YOUTUBE" && youtubeVideoTitle ? youtubeVideoTitle : displayPaneTitle(pane);
  const isTerminalPane = pane.mode === "TERMINAL";
  const usesCompactPaneActions = isTerminalPane || pane.mode === "CHAT" || pane.mode === "HARNESS" || pane.mode === "LIVE";
  const isRootPane = pane.terminalRuntimeId === "cli:root";
  const maximizeLabel = isFullscreenLayout
    ? "Restore automatic layout"
    : shellMode === "mobile"
      ? isMobilePaneFocused
        ? "Restore room"
        : "Maximize pane"
      : pane.isMaximized
        ? "Restore pane"
        : "Maximize pane";
  const showRestoreIcon = shellMode === "mobile" ? isMobilePaneFocused : pane.isMaximized;
  const agentTone = ((agentNumber - 1) % 8) + 1;
  const genericUploadInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const titleTextRef = useRef<HTMLElement | null>(null);
  const titleTouchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const paneHeaderRef = useRef<HTMLElement | null>(null);
  const paneBadgeRef = useRef<HTMLDivElement | null>(null);
  const paneFixedActionsRef = useRef<HTMLDivElement | null>(null);
  const [genericImportPending, setGenericImportPending] = useState(false);
  const [genericImportNotice, setGenericImportNotice] = useState<string | null>(null);
  const [genericImportError, setGenericImportError] = useState<string | null>(null);
  useAutoDismiss(genericImportNotice, setGenericImportNotice);
  useAutoDismiss(genericImportError, setGenericImportError);
  const [terminalSessionMetadata, setTerminalSessionMetadata] = useState<TerminalSessionMetadata | null>(null);
  const [agentPaneIdentity, setAgentPaneIdentity] = useState<AgentPaneIdentity | null>(null);
  const [cliVpnRoutingStatus, setCliVpnRoutingStatus] = useState<CliVpnRoutingStatus | null>(null);
  const [titleDraft, setTitleDraft] = useState(pane.title);
  const [titleEditOpen, setTitleEditOpen] = useState(false);
  const [titleSavePending, setTitleSavePending] = useState(false);
  const [titleGeneratePending, setTitleGeneratePending] = useState(false);
  const [badgeMenuPosition, setBadgeMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const badgeTouchContext = useTouchContextMenu(
    (source) => source instanceof Element ? source.closest<HTMLElement>(".pane-agent-badge") : null,
    ({ x, y }) => {
      if (!usesCompactPaneActions) return;
      paneToolbar.closeMenus();
      setBadgeMenuPosition({ x, y });
    }
  );
  const [categoryColorPending, setCategoryColorPending] = useState(false);
  const [resumeHistoryOpen, setResumeHistoryOpen] = useState(false);
  const [resumeHistoryMode, setResumeHistoryMode] = useState<"chat" | "cli">("cli");
  const [resumeHistoryItems, setResumeHistoryItems] = useState<TaskHistoryDialogItem[]>([]);
  const [resumeHistoryPage, setResumeHistoryPage] = useState(0);
  const [resumeHistoryHasMore, setResumeHistoryHasMore] = useState(false);
  const [resumeHistoryLoading, setResumeHistoryLoading] = useState(false);
  const [resumeHistoryLoadMorePending, setResumeHistoryLoadMorePending] = useState(false);
  const [resumeHistoryError, setResumeHistoryError] = useState<string | null>(null);
  const [resumeHistoryQuery, setResumeHistoryQuery] = useState("");
  const [resumePending, setResumePending] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [isHeaderActionsStacked, setIsHeaderActionsStacked] = useState(false);
  const [modernPrimaryActionCapacity, setModernPrimaryActionCapacity] = useState<number | null>(null);
  const [youtubeFloatFits, setYoutubeFloatFits] = useState<boolean>(true);
  const usesGenericImport = pane.mode !== "CHAT" && pane.mode !== "TERMINAL" && pane.mode !== "YOUTUBE";
  const sessionDebugInfo = terminalSessionMetadata ? formatTerminalSessionDebugInfo(terminalSessionMetadata) : null;
  const vpnRoutingPresentation = isTerminalPane
    ? paneVpnRoutingPresentation(cliVpnRoutingStatus, {
        sessionId: terminalSessionMetadata?.sessionId ?? null,
        runtimeId: terminalSessionMetadata?.runtimeId ?? null,
        purpose: terminalSessionMetadata?.purpose ?? "NORMAL"
      })
    : pane.mode === "HARNESS"
      ? harnessPaneVpnRoutingPresentation(cliRuntimeSettings)
      : null;
  const harnessStatus = pane.mode === "HARNESS" ? cliRuntimeSettings?.harness ?? null : null;
  const paneIdentityBaseTitle = pane.mode === "HARNESS" && showSessionDebugIds
    ? `${title} / Agent ${agentNumber} / DeepSeek Harness pane session ${pane.id} / service PID ${harnessStatus?.pid ?? "inactive"}`
    : showSessionDebugIds && sessionDebugInfo
      ? `${title} / Agent ${agentNumber} / ${sessionDebugInfo.title}`
      : `${title} / Agent ${agentNumber}`;
  const paneIdentityTitle = vpnRoutingPresentation && !maskSensitiveData
    ? `${paneIdentityBaseTitle} / ${vpnRoutingPresentation.label} — ${vpnRoutingPresentation.title}`
    : paneIdentityBaseTitle;
  const terminalRuntimeId = terminalSessionMetadata?.runtimeId ?? pane.terminalRuntimeId ?? "cli:codex";
  const codexMutationBlocked =
    codexEnvironment?.isCodexEnabled === false &&
    (pane.mode === "CHAT" || (isTerminalPane && terminalRuntimeId === "cli:codex"));
  const codexDisabledReason = "Enable Codex in Settings";
  const isDeepSeekTerminal = isTerminalPane && terminalRuntimeId === "cli:deepseek";
  const isTerminalLoginSession = terminalSessionMetadata?.purpose === "LOGIN";
  const canOpenCliTaskHistory = isTerminalPane && !isRootPane && !isTerminalLoginSession;
  const [paneToolbarStorageKeys] = useState(() => {
    const classicStorageKeys = {
      hidden: paneToolbarHiddenStorageKey(pane.mode),
      order: paneToolbarActionOrderStorageKey(pane.mode)
    };
    const storageKeys = uiTheme !== "classic"
      ? modernPaneToolbarStorageKeys(pane.mode)
      : classicStorageKeys;
    if (uiTheme !== "classic") {
      migrateModernToolbarPreference(
        getSpaceRuntime().platform.localStorage,
        classicStorageKeys.hidden,
        storageKeys.hidden
      );
      migrateModernToolbarPreference(
        getSpaceRuntime().platform.localStorage,
        classicStorageKeys.order,
        storageKeys.order
      );
    }
    return storageKeys;
  });
  const previousVisibilityRef = useRef(isVisibleInShell);
  const resumeHistoryRequestRef = useRef(0);
  const paneActionsRef = useRef<HTMLDivElement | null>(null);
  const paneOverflowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const paneActionsPopupId = `pane-actions-${pane.id}`;
  const paneCardStyle = useMemo(
    () =>
      ({
        "--pane-column-span": String(effectiveColumnSpan),
        ...(shellMode !== "mobile" && !isFullscreenLayout && !pane.isMaximized
          ? {
              gridColumn: `${columnStart} / span ${effectiveColumnSpan}`,
              gridRow: `${rowIndex + 1} / span ${rowSpan}`
            }
          : null),
        ...(isFullscreenLayout
          ? {
              gridColumn: "1 / -1",
              gridRow: "1 / -1",
              height: "100%",
              minHeight: 0
            }
          : null),
        ...(controlPlacement ? {position:"absolute",left:`${controlPlacement.x}%`,top:`${controlPlacement.y*12}px`,width:`${controlPlacement.width}%`,height:`${controlPlacement.height*12}px`,minHeight:0} : {}),
        ...(rowSpan > 1 ? { "--pane-row-span": String(rowSpan) } : null)
      }) as CSSProperties,
    [effectiveColumnSpan, columnStart, rowIndex, rowSpan, shellMode, isFullscreenLayout, pane.isMaximized, controlPlacement]
  );
  const handleTerminalBootstrapped = useCallback(
    (paneId: string) => onTerminalBootstrapped(pane.roomId, paneId),
    [onTerminalBootstrapped, pane.roomId]
  );
  const handleTerminalPrefillReadyChange = useCallback(
    (paneId: string, ready: boolean) => onTerminalPrefillReadyChange(pane.roomId, paneId, ready),
    [onTerminalPrefillReadyChange, pane.roomId]
  );
  const handleTerminalRevealReady = useCallback(
    (paneId: string, generation: number) => onTerminalRevealReady(pane.roomId, paneId, generation),
    [onTerminalRevealReady, pane.roomId]
  );

  useEffect(() => {
    recordLifecycleDebugEvent({
      type: "component_mounted",
      scope: "PaneCard",
      detail: `pane=${title}`,
      paneId: pane.id,
      paneMode: pane.mode,
      shellMode
    });
    return () => {
      recordLifecycleDebugEvent({
        type: "component_unmounted",
        scope: "PaneCard",
        detail: `pane=${title}`,
        paneId: pane.id,
        paneMode: pane.mode,
        shellMode
      });
    };
  }, [pane.id, pane.mode, title]);

  useEffect(() => {
    if (previousVisibilityRef.current === isVisibleInShell) return;
    recordLifecycleDebugEvent({
      type: "pane_visibility_changed",
      scope: "PaneCard",
      detail: `visible=${String(isVisibleInShell)}`,
      paneId: pane.id,
      paneMode: pane.mode,
      shellMode
    });
    previousVisibilityRef.current = isVisibleInShell;
  }, [isVisibleInShell, pane.id, pane.mode, shellMode]);

  useEffect(() => {
    if (!titleEditOpen) {
      setTitleDraft(pane.title);
    }
  }, [pane.title, titleEditOpen]);

  useEffect(() => {
    setResumeHistoryOpen(false);
    setResumeHistoryMode("cli");
    setResumeHistoryItems([]);
    setResumeHistoryPage(0);
    setResumeHistoryHasMore(false);
    setResumeHistoryLoading(false);
    setResumeHistoryLoadMorePending(false);
    setResumeHistoryError(null);
    setResumeHistoryQuery("");
    resumeHistoryRequestRef.current += 1;
    setResumePending(false);
  }, [pane.id]);

  useEffect(() => {
    if (!isTerminalPane || !terminalSessionMetadata?.sessionId) {
      setCliVpnRoutingStatus(null);
      return;
    }
    let active = true;
    const refresh = () => {
      void loadCliVpnRoutingStatus(true)
        .then((status) => {
          if (active) setCliVpnRoutingStatus(status);
        })
        .catch(() => undefined);
    };
    refresh();
    window.addEventListener(CLI_VPN_ROUTING_STATUS_EVENT, refresh);
    return () => {
      active = false;
      window.removeEventListener(CLI_VPN_ROUTING_STATUS_EVENT, refresh);
    };
  }, [isTerminalPane, terminalSessionMetadata?.sessionId]);

  useEffect(() => {
    if (!codexMutationBlocked) return;
    setResumeHistoryOpen(false);
    setTitleEditOpen(false);
  }, [codexMutationBlocked]);

  useEffect(() => {
    if (!resumeHistoryOpen) return;
    const query = resumeHistoryQuery.trim();
    const timeoutId = window.setTimeout(() => {
      void loadResumeHistory(1, { query });
    }, query ? 180 : 0);
    return () => window.clearTimeout(timeoutId);
  }, [resumeHistoryMode, resumeHistoryOpen, resumeHistoryQuery]);

  useEffect(() => {
    if (!titleEditOpen) return;
    titleInputRef.current?.focus();
    titleInputRef.current?.select();
  }, [titleEditOpen]);

  function openPaneImport() {
    if (codexMutationBlocked) return;
    setGenericImportNotice(null);
    setGenericImportError(null);
    if (pane.mode === "CHAT") {
      dispatchAgentPaneAction(pane.id, "upload");
      return;
    }
    if (pane.mode === "TERMINAL") {
      dispatchTerminalPaneAction(pane.id, { action: "upload" });
      return;
    }
    genericUploadInputRef.current?.click();
  }

  async function importGenericPaneFiles(files: File[]) {
    if (!files.length) return;
    setGenericImportPending(true);
    setGenericImportNotice(null);
    setGenericImportError(null);
    try {
      const uploaded = await api.uploadPaneFiles({ roomId: pane.roomId, paneId: pane.id, source: "USER_UPLOAD", files });
      dispatchArtifactsUpdated(pane.roomId, uploaded.artifacts);
      setGenericImportNotice(`${uploaded.artifacts.length} file${uploaded.artifacts.length === 1 ? "" : "s"} imported to ${title}.`);
    } catch (err) {
      setGenericImportError(err instanceof Error ? err.message : "Pane file import failed");
    } finally {
      setGenericImportPending(false);
    }
  }

  function cancelTitleEdit() {
    setTitleDraft(pane.title);
    setTitleEditOpen(false);
    setTitleError(null);
  }

  async function submitPaneTitle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((pane.mode !== "CHAT" && !isTerminalPane) || titleSavePending || codexMutationBlocked) return;
    const nextTitle = titleDraft.trim();
    if (!nextTitle) {
      setTitleDraft(pane.title);
      setTitleError("Pane title cannot be empty.");
      return;
    }
    if (nextTitle === pane.title) {
      setTitleEditOpen(false);
      setTitleError(null);
      return;
    }
    setTitleSavePending(true);
    setTitleError(null);
    try {
      const updated = await api.updatePane(pane.id, { title: nextTitle });
      onPaneUpdated(updated);
      setTitleDraft(updated.title);
      setTitleEditOpen(false);
    } catch (err) {
      setTitleError(err instanceof Error ? err.message : "Pane title update failed");
    } finally {
      setTitleSavePending(false);
    }
  }

  async function generatePaneTitle() {
    if ((pane.mode !== "CHAT" && !isTerminalPane) || titleGeneratePending || codexMutationBlocked) return;
    setTitleGeneratePending(true);
    setTitleError(null);
    try {
      const updated = await api.generatePaneTitle(pane.id);
      onPaneUpdated(updated);
      setTitleDraft(updated.title);
      setTitleEditOpen(false);
    } catch (err) {
      setTitleError(err instanceof Error ? err.message : "AI title generation failed");
    } finally {
      setTitleGeneratePending(false);
    }
  }

  async function loadResumeHistory(page: number, options: { append?: boolean; query?: string } = {}) {
    const setPendingState = options.append ? setResumeHistoryLoadMorePending : setResumeHistoryLoading;
    const requestId = ++resumeHistoryRequestRef.current;
    const query = options.query?.trim();
    setPendingState(true);
    if (!options.append) {
      setResumeHistoryError(null);
    }
    try {
      const history = resumeHistoryMode === "chat"
        ? await api.codexHistory({ page, pageSize: 50, dedupeTitles: true, q: query || undefined })
        : await api.unifiedCliTasks({ page, pageSize: 50, q: query || undefined });
      if (requestId !== resumeHistoryRequestRef.current) return;
      const items: TaskHistoryDialogItem[] = "threads" in history ? history.threads : history.data;
      setResumeHistoryItems((current) => (options.append ? appendUniqueTaskHistoryItems(current, items) : items));
      setResumeHistoryPage(page);
      const total = "total" in history ? history.total : history.totalItems;
      const pageSize = "pageSize" in history ? history.pageSize : history.pagination?.pageSize ?? 50;
      const totalPages = Math.ceil(total / pageSize);
      setResumeHistoryHasMore(page < totalPages);
    } catch (err) {
      if (requestId !== resumeHistoryRequestRef.current) return;
      setResumeHistoryError(err instanceof Error ? err.message : "Task history failed to load");
      if (!options.append) {
        setResumeHistoryItems([]);
        setResumeHistoryPage(0);
        setResumeHistoryHasMore(false);
      }
    } finally {
      if (requestId === resumeHistoryRequestRef.current) setPendingState(false);
    }
  }

  function openResumeTaskHistory(mode: "chat" | "cli") {
    if (mode === "cli") return;
    if (
      codexMutationBlocked ||
      (mode === "chat" && pane.mode !== "CHAT") ||
      resumePending
    ) return;
    resumeHistoryRequestRef.current += 1;
    setResumeHistoryMode(mode);
    setResumeHistoryQuery("");
    setResumeHistoryItems([]);
    setResumeHistoryPage(0);
    setResumeHistoryHasMore(false);
    setResumeHistoryLoading(true);
    setResumeHistoryError(null);
    setResumeHistoryOpen(true);
  }

  function closeResumeTaskHistory() {
    if (resumePending) return;
    resumeHistoryRequestRef.current += 1;
    setResumeHistoryOpen(false);
  }

  function changeResumeHistoryQuery(query: string) {
    resumeHistoryRequestRef.current += 1;
    setResumeHistoryQuery(query);
    setResumeHistoryItems([]);
    setResumeHistoryPage(0);
    setResumeHistoryHasMore(false);
    setResumeHistoryLoadMorePending(false);
    setResumeHistoryError(null);
    setResumeHistoryLoading(true);
  }

  async function resumeTask(item: TaskHistoryDialogItem) {
    if (codexMutationBlocked) return;
    if (resumeHistoryMode === "chat") {
      dispatchAgentPaneAction(pane.id, { action: "open_thread", threadId: item.id });
      setResumeHistoryOpen(false);
      return;
    }
    if (!canOpenCliTaskHistory || resumePending) return;
    setResumePending(true);
    setResumeHistoryError(null);
    try {
      if (!("taskId" in item)) throw new Error("This item is not a Space CLI task.");
      const resumed = await api.resumeCliSession(pane.id, { taskId: item.taskId });
      if (resumed.focusExisting) {
        await onOpenExistingPane(resumed.pane);
        setResumeHistoryOpen(false);
        return;
      }
      onPaneUpdated(resumed.pane);
      dispatchTerminalPaneAction(pane.id, {
        action: "replace_session",
        session: {
          session: resumed.session,
          runtime: resumed.runtime,
          transcript: resumed.transcript,
          websocket: resumed.websocket
        }
      });
      setResumeHistoryOpen(false);
    } catch (err) {
      setResumeHistoryError(err instanceof Error ? err.message : "CLI resume failed");
    } finally {
      setResumePending(false);
    }
  }

  function beginTitleEdit() {
    if (codexMutationBlocked) return;
    setTitleDraft(pane.title);
    setTitleEditOpen(true);
    setTitleError(null);
  }

  const canSwipeNavigate =
    !titleEditOpen &&
    fullscreenCount > 1 &&
    (shellMode === "mobile" || isFullscreenLayout || isMobilePaneFocused || pane.isMaximized);

  const handleTitleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!canSwipeNavigate) return;
    if (event.touches.length !== 1) {
      titleTouchStartRef.current = null;
      return;
    }
    const touch = event.touches[0];
    if (!touch) {
      titleTouchStartRef.current = null;
      return;
    }
    titleTouchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now()
    };
  };

  const handleTitleTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    const start = titleTouchStartRef.current;
    titleTouchStartRef.current = null;
    if (!start || !canSwipeNavigate) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    const elapsed = Date.now() - start.time;
    const SWIPE_MIN_DISTANCE = 40;
    const SWIPE_MAX_TIME = 800;
    if (
      elapsed <= SWIPE_MAX_TIME &&
      Math.abs(deltaX) >= SWIPE_MIN_DISTANCE &&
      Math.abs(deltaX) > Math.abs(deltaY) * 1.2
    ) {
      if (deltaX < 0) {
        onFullscreenNavigate("next", pane.id);
      } else {
        onFullscreenNavigate("previous", pane.id);
      }
    }
  };

  const handleTitleTouchCancel = () => {
    titleTouchStartRef.current = null;
  };

  async function applyPaneCategoryColor(color: PaneCategoryColor | null) {
    if (color === pane.categoryColor || categoryColorPending || codexMutationBlocked) return;
    setCategoryColorPending(true);
    try {
      const updated = await api.updatePane(pane.id, { categoryColor: color });
      onPaneUpdated(updated);
    } catch (err) {
      window.dispatchEvent(new CustomEvent(SPACE_CLIPBOARD_NOTICE_EVENT, {
        detail: { message: err instanceof Error ? err.message : "Pane color update failed" }
      }));
    } finally {
      setCategoryColorPending(false);
      setBadgeMenuPosition(null);
    }
  }

  async function copyPaneIdentityInfo() {
    setBadgeMenuPosition(null);
    const text = pane.mode === "CHAT"
      ? agentPaneIdentity?.sessionId
        ? [
            `Space agent session ID: ${agentPaneIdentity.sessionId}`,
            `Codex thread ID: ${agentPaneIdentity.threadId ?? "Not assigned yet"}`
          ].join("\n")
        : ""
      : pane.mode === "TERMINAL" && terminalSessionMetadata
        ? formatTerminalSessionClipboardText(terminalSessionMetadata) ?? ""
        : pane.mode === "HARNESS"
          ? [
              `Harness pane session ID: ${pane.id}`,
              `Harness service PID: ${harnessStatus?.pid ?? "inactive"}`,
              `Harness service state: ${harnessStatus?.enabled ? "ACTIVE" : "INACTIVE"}`,
              `Harness network mode: ${harnessStatus?.effectiveMode ?? "UNKNOWN"}`,
              ...(vpnRoutingPresentation && !maskSensitiveData
                ? [`Harness VPN: ${vpnRoutingPresentation.label}`, vpnRoutingPresentation.title]
                : [])
            ].join("\n")
        : "";
    if ((pane.mode === "CHAT" || pane.mode === "TERMINAL") && !text) {
      window.dispatchEvent(new CustomEvent(SPACE_CLIPBOARD_NOTICE_EVENT, {
        detail: { message: `${pane.mode === "CHAT" ? "Chat" : "CLI"} session info is still loading.` }
      }));
      return;
    }
    if (!text) return;
    try {
      await writeClipboardText(text);
      window.dispatchEvent(new CustomEvent(SPACE_CLIPBOARD_NOTICE_EVENT, {
        detail: { message: "Pane session info copied." }
      }));
    } catch {
      window.dispatchEvent(new CustomEvent(SPACE_CLIPBOARD_NOTICE_EVENT, {
        detail: { message: "Pane session info copy failed." }
      }));
    }
  }

  let rawPaneActions: IconToolbarAction[] = [
    ...(!isTerminalLoginSession && !isRootPane && pane.mode === "TERMINAL" ? [{
      id: "new-task",
      label: "New task",
      title: "Start a new CLI task",
      ariaLabel: `New task ${title}`,
      icon: Plus,
      onClick: () => dispatchTerminalPaneAction(pane.id, { action: "new_task" })
    }] : []),
    ...(!isTerminalLoginSession && !isDeepSeekTerminal ? [{
      id: "import",
      label: pane.mode === "CHAT" ? "Attach files to agent" : pane.mode === "TERMINAL" ? "Upload files to CLI" : "Import files to pane",
      title: pane.mode === "CHAT" ? "Attach files to agent" : pane.mode === "TERMINAL" ? "Upload files to CLI" : "Import files to pane",
      ariaLabel: `Import files ${title}`,
      icon: Paperclip,
      onClick: openPaneImport,
      disabled: usesGenericImport && genericImportPending
    }] : []),
    ...(pane.mode === "LIVE" ? [
      { id: "live-camera", label: "Camera", title: "Capture from camera", ariaLabel: `Camera ${title}`, icon: Camera, onClick: () => window.dispatchEvent(new CustomEvent("space-live-pane-action", { detail: { paneId: pane.id, action: "camera" } })) },
      { id: "live-screen", label: "Share screen", title: "Share screen", ariaLabel: `Share screen ${title}`, icon: Monitor, onClick: () => window.dispatchEvent(new CustomEvent("space-live-pane-action", { detail: { paneId: pane.id, action: "screen" } })) }
    ] : []),
    ...(pane.mode === "CHAT"
      ? [
          {
            id: "generate-title",
            label: "Generate pane title",
            title: "Generate pane title with AI",
            ariaLabel: `Generate pane title with AI ${title}`,
            icon: Sparkles,
            onClick: () => void generatePaneTitle(),
            disabled: titleSavePending || titleGeneratePending
          }
        ]
      : []),
    ...(pane.mode === "CHAT"
      ? [
          {
            id: "plan",
            label: "Enable Plan mode",
            title: "Enable Plan mode",
            ariaLabel: `Enable Plan mode ${title}`,
            icon: ClipboardList,
            onClick: () => dispatchAgentPaneAction(pane.id, "plan")
          },
          {
            id: "resume",
            label: "Resume task",
            title: "Resume task",
            ariaLabel: `Resume ${title}`,
            icon: Send,
            onClick: () => dispatchAgentPaneAction(pane.id, "resume")
          },
          {
            id: "stop",
            label: "Stop task",
            title: "Stop task",
            ariaLabel: `Stop ${title}`,
            icon: CircleStop,
            onClick: () => dispatchAgentPaneAction(pane.id, "interrupt")
          },
          {
            id: "memory",
            label: "Save task to memory",
            title: "Save task to memory",
            ariaLabel: `Save ${title} to memory`,
            icon: Database,
            onClick: () => dispatchAgentPaneAction(pane.id, "save_to_memory")
          },
          {
            id: "copy",
            label: "Copy Chat contents",
            title: "Copy Chat contents",
            ariaLabel: `Copy Chat contents ${title}`,
            icon: Copy,
            onClick: () => dispatchAgentPaneAction(pane.id, "copy")
          },
          {
            id: "reconnect",
            label: "Reconnect Chat",
            title: "Reconnect Chat",
            ariaLabel: `Reconnect Chat ${title}`,
            icon: RefreshCw,
            onClick: () => dispatchAgentPaneAction(pane.id, "reconnect")
          }
        ]
      : pane.mode === "TERMINAL" && !isRootPane
        ? isTerminalLoginSession
          ? [
              {
                id: "cancel-login",
                label: "Cancel CLI login",
                title: "Cancel CLI login",
                ariaLabel: `Cancel CLI login ${title}`,
                icon: CircleStop,
                onClick: () => dispatchTerminalPaneAction(pane.id, { action: "cancel_login" }),
                hideable: false
              },
              {
                id: "reconnect",
                label: "Reconnect CLI login",
                title: "Reconnect CLI login",
                ariaLabel: `Reconnect CLI login ${title}`,
                icon: RefreshCw,
                onClick: () => dispatchTerminalPaneAction(pane.id, { action: "reconnect" }),
                hideable: false
              }
            ]
          : [
            ...(isDeepSeekTerminal ? [] : [{
              id: "plan",
              label: "Enable Plan mode",
              title: "Enable Plan mode",
              ariaLabel: `Enable Plan mode ${title}`,
              icon: ClipboardList,
              onClick: () =>
                dispatchTerminalPaneAction(
                  pane.id,
                  terminalPlanModeAction(terminalRuntimeId)
                )
            }]),
            {
              id: "resume",
              label: "Resume CLI task",
              title: "Resume CLI task",
              ariaLabel: `Resume ${title}`,
              icon: History,
              onClick: () => openResumeTaskHistory("cli"),
              ariaExpanded: resumeHistoryOpen,
              disabled: true,
              hideable: false
            },
            {
              id: "stop",
              label: "Stop CLI task",
              title: "Stop CLI task",
              ariaLabel: `Stop ${title}`,
              icon: CircleStop,
              onClick: () => dispatchTerminalPaneAction(
                pane.id,
                { action: "control_key", key: isTerminalPane && terminalRuntimeId === "cli:codex" ? "escape" : "ctrl_c" }
              )
            },
            {
              id: "memory",
              label: "Save CLI task to memory",
              title: "Save CLI task to memory",
              ariaLabel: `Save ${title} to memory`,
              icon: Database,
              onClick: () =>
                dispatchTerminalPaneAction(pane.id, {
                  action: "save_to_memory",
                  modelId: cliMemorySaveModelId,
                  text: "save to memory",
                  memory: {
                    scope: "ROOM",
                    roomId: pane.roomId,
                    title: `CLI memory save request - ${title}`,
                    provenance: "space-cli-memory-save"
                  }
                })
            },
            {
              id: "copy",
              label: "Copy CLI contents",
              title: "Copy CLI contents",
              ariaLabel: `Copy CLI contents ${title}`,
              icon: Copy,
              onClick: () => dispatchTerminalPaneAction(pane.id, { action: "copy" })
            },
            {
              id: "paste",
              label: "Paste into CLI",
              title: "Paste clipboard text into CLI",
              ariaLabel: `Paste into CLI ${title}`,
              icon: Clipboard,
              onClick: () => dispatchTerminalPaneAction(pane.id, { action: "paste" })
            },
            {
              id: "reconnect",
              label: "Reconnect CLI",
              title: "Reconnect CLI",
              ariaLabel: `Reconnect CLI ${title}`,
              icon: RefreshCw,
              onClick: () => dispatchTerminalPaneAction(pane.id, { action: "reconnect" })
            }
            ]
        : pane.mode === "TERMINAL"
          ? [
              {
                id: "stop",
                label: "Stop root shell",
                title: "Stop root shell",
                ariaLabel: `Stop ${title}`,
                icon: CircleStop,
                onClick: () => dispatchTerminalPaneAction(pane.id, { action: "control_key", key: "escape" })
              },
              {
                id: "copy",
                label: "Copy CLI contents",
                title: "Copy CLI contents",
                ariaLabel: `Copy CLI contents ${title}`,
                icon: Copy,
                onClick: () => dispatchTerminalPaneAction(pane.id, { action: "copy" })
              },
              {
                id: "paste",
                label: "Paste into CLI",
                title: "Paste clipboard text into CLI",
                ariaLabel: `Paste into CLI ${title}`,
                icon: Clipboard,
                onClick: () => dispatchTerminalPaneAction(pane.id, { action: "paste" })
              },
              {
                id: "reconnect",
                label: "Reconnect CLI",
                title: "Reconnect CLI",
                ariaLabel: `Reconnect CLI ${title}`,
                icon: RefreshCw,
                onClick: () => dispatchTerminalPaneAction(pane.id, { action: "reconnect" })
              }
            ]
          : []),
    ...(!isTerminalLoginSession ? [{
      id: "move",
      label: "Move pane",
      title: canMoveToAnotherRoom ? "Move pane to another room" : "Create another room before moving a pane",
      ariaLabel: canMoveToAnotherRoom ? `Move ${title} to another room` : `Cannot move ${title} without another room`,
      icon: ArrowRightLeft,
      onClick: () => onMove(pane),
      ariaExpanded: isMoveDialogOpen,
      disabled: !canMoveToAnotherRoom
    }] : []),
    ...(pane.mode !== "TERMINAL"
      ? [
          {
            id: pane.mode === "CHAT" ? "chat-target" : "target",
            label: "Use as command target",
            title: "Use as command target",
            ariaLabel: `Target ${title}`,
            icon: Crosshair,
            onClick: () => onTarget(pane.id),
            ariaPressed: isTarget,
            className: "target-action"
          }
        ]
      : []),
    ...(!isTerminalLoginSession ? [{
      id: "add",
      label: "Add pane",
      title: "Add pane",
      ariaLabel: `Add pane from ${title}`,
      icon: Columns2,
      onClick: () => onSplit(pane, "horizontal")
    }] : []),
    ...(!isTerminalLoginSession && shellMode !== "mobile"
      ? [
          {
            id: "grow-width",
            label: "Grow pane width",
            title: canGrowColumnSpan ? "Grow pane width" : "Already uses the available columns. Choose a multi-column layout to grow this pane.",
            ariaLabel: "Grow pane width",
            icon: MoveHorizontal,
            onClick: () => void onGrowColumnSpan(pane),
            disabled: !canGrowColumnSpan
          },
          {
            id: "reset-width",
            label: "Reset pane width",
            title: canResetColumnSpan ? "Reset pane width" : "Pane width is already at its default.",
            ariaLabel: "Reset pane width",
            icon: Shrink,
            onClick: () => void onResetColumnSpan(pane),
            disabled: !canResetColumnSpan
          }
        ]
      : [])
  ];
  if (pane.mode === "YOUTUBE") {
    rawPaneActions = onToggleYouTubeFloating ? [
      {
        id: "youtube-float",
        label: isFloatingYouTube ? "Restore pane" : "Float mini player",
        title: isFloatingYouTube ? "Restore pane to grid" : "Float mini player",
        ariaLabel: isFloatingYouTube ? `Restore ${title}` : `Float ${title}`,
        icon: isFloatingYouTube ? Maximize2 : PictureInPicture2,
        onClick: onToggleYouTubeFloating
      }
    ] : [];
  }
  if (pane.mode === "BROWSER") {
    rawPaneActions = [
      {
        id: "add",
        label: "Add pane",
        title: "Add pane",
        ariaLabel: `Add pane from ${title}`,
        icon: Columns2,
        onClick: () => onSplit(pane, "horizontal")
      }
    ];
  }
  if (pane.mode === "DEMOS" || pane.mode === "FILES") {
    rawPaneActions = [
      ...(!isTerminalLoginSession ? [{
        id: "add",
        label: "Add pane",
        title: "Add pane",
        ariaLabel: `Add pane from ${title}`,
        icon: Columns2,
        onClick: () => onSplit(pane, "horizontal")
      }] : []),
      ...(!isTerminalLoginSession ? [{
        id: "move",
        label: "Move pane",
        title: canMoveToAnotherRoom ? "Move pane to another room" : "Create another room before moving a pane",
        ariaLabel: canMoveToAnotherRoom ? `Move ${title} to another room` : `Cannot move ${title} without another room`,
        icon: ArrowRightLeft,
        onClick: () => onMove(pane),
        ariaExpanded: isMoveDialogOpen,
        disabled: !canMoveToAnotherRoom
      }] : []),
      ...(!isTerminalLoginSession && shellMode !== "mobile" ? [
        {
          id: "grow-width",
          label: "Grow pane width",
          title: canGrowColumnSpan ? "Grow pane width" : "Already uses the available columns. Choose a multi-column layout to grow this pane.",
          ariaLabel: "Grow pane width",
          icon: MoveHorizontal,
          onClick: () => void onGrowColumnSpan(pane),
          disabled: !canGrowColumnSpan
        },
        {
          id: "reset-width",
          label: "Reset pane width",
          title: canResetColumnSpan ? "Reset pane width" : "Pane width is already at its default.",
          ariaLabel: "Reset pane width",
          icon: Shrink,
          onClick: () => void onResetColumnSpan(pane),
          disabled: !canResetColumnSpan
        }
      ] : [])
    ];
  }
  const codexMutationActionIds = new Set([
    "new-task",
    "import",
    "generate-title",
    "plan",
    "resume",
    "stop",
    "memory",
    "reconnect",
    "cancel-login",
    "add"
  ]);
  const paneActions: IconToolbarAction[] = rawPaneActions.map((action) =>
    codexMutationBlocked && codexMutationActionIds.has(action.id)
      ? { ...action, disabled: true, title: codexDisabledReason }
      : action
  );
  const paneTaskCommands: PaneOverflowCommand[] = pane.mode === "CHAT"
    ? [
        {
          id: "new_task",
          label: "New task",
          description: "Start a clean Codex thread",
          ariaLabel: "New task",
          icon: Plus,
          onClick: () => dispatchAgentPaneAction(pane.id, "new_task"),
          disabled: codexMutationBlocked,
          title: codexMutationBlocked ? codexDisabledReason : undefined
        },
        {
          id: "task_history",
          label: "Task history",
          description: "Open an existing Codex thread",
          ariaLabel: "Task history",
          icon: History,
          onClick: () => openResumeTaskHistory("chat"),
          disabled: resumePending || codexMutationBlocked,
          title: codexMutationBlocked ? codexDisabledReason : undefined
        },
        {
          id: "attach_folder",
          label: "Attach folder",
          description: "Add a folder to the next turn",
          ariaLabel: "Attach folder",
          icon: FolderPlus,
          onClick: () => dispatchAgentPaneAction(pane.id, "attach_folder"),
          disabled: codexMutationBlocked,
          title: codexMutationBlocked ? codexDisabledReason : undefined
        },
        {
          id: "manage_goal",
          label: "Manage goal",
          description: "Set or clear the task goal",
          ariaLabel: "Manage goal",
          icon: Crosshair,
          onClick: () => dispatchAgentPaneAction(pane.id, "manage_goal"),
          disabled: codexMutationBlocked,
          title: codexMutationBlocked ? codexDisabledReason : undefined
        }
      ]
    : [];
  const paneToolbar = usePersistentIconToolbar({
    actions: paneActions,
    hiddenStorageKey: paneToolbarStorageKeys.hidden,
    orderStorageKey: paneToolbarStorageKeys.order,
    nonPersistentActionIds: pane.mode === "CHAT" ? ["chat-target"] : [],
    preserveUnknownActionIds: pane.mode === "CHAT" || pane.mode === "TERMINAL" || pane.mode === "BROWSER" || pane.mode === "DEMOS" || pane.mode === "FILES",
    closeOverflowOnDragStart: shellMode === "mobile"
  });
  const modernPrimaryActionLimit = modernPanePrimaryActionCount(shellMode);
  const paneToolbarMenuActions = usesCompactPaneActions ? paneToolbar.orderedActions : paneToolbar.visibleActions;
  const paneToolbarPrimaryActionCount = uiTheme !== "classic"
    ? Math.min(modernPrimaryActionLimit, modernPrimaryActionCapacity ?? modernPrimaryActionLimit)
    : paneToolbarMenuActions.length;
  const paneToolbarRenderedActions = usesCompactPaneActions || pane.mode === "DEMOS" || pane.mode === "FILES"
    ? []
    : pane.mode === "YOUTUBE"
      ? (youtubeFloatFits ? paneToolbarMenuActions : [])
      : (uiTheme !== "classic"
          ? paneToolbarMenuActions.slice(0, paneToolbarPrimaryActionCount)
          : paneToolbarMenuActions);
  const paneOverflowCommands: PaneOverflowCommand[] = [
    ...paneTaskCommands,
    ...(pane.mode === "YOUTUBE" ? [
      ...(onToggleYouTubeFloating ? [{
        id: "youtube-float",
        label: isFloatingYouTube ? "Restore pane" : "Float mini player",
        ariaLabel: isFloatingYouTube ? "Restore pane" : "Float mini player",
        description: isFloatingYouTube
          ? "Restore YouTube player to grid"
          : "Float YouTube player as a draggable, resizable mini window",
        icon: isFloatingYouTube ? Maximize2 : PictureInPicture2,
        onClick: onToggleYouTubeFloating
      }] : []),
      {
        id: "youtube-toolbar",
        label: youtubeToolbarHidden ? "Show YouTube toolbar" : "Hide YouTube toolbar",
        ariaLabel: youtubeToolbarHidden ? "Show YouTube toolbar" : "Hide YouTube toolbar",
        description: "Show or hide all YouTube controls without interrupting playback",
        icon: youtubeToolbarHidden ? Eye : EyeOff,
        onClick: () => {
          const hidden = !youtubeToolbarHidden;
          setYoutubeToolbarHidden(hidden);
          try { localStorage.setItem(youtubeToolbarStorageKey, String(hidden)); } catch { /* Keep the current pane usable without storage. */ }
        }
      }, {
        id: "youtube-add-pane",
        label: "Add pane",
        ariaLabel: `Add pane from ${title}`,
      description: "Add a YouTube pane",
      icon: Columns2,
      onClick: () => onSplit(pane, "horizontal")
    }] : []),
    ...(uiTheme !== "classic" && shellMode !== "mobile" && !usesCompactPaneActions && pane.mode !== "YOUTUBE"
      ? paneToolbarMenuActions.slice(paneToolbarPrimaryActionCount).map((action) => ({
          id: `toolbar-action:${action.id}`,
          label: action.label,
          description: action.title,
          ariaLabel: action.ariaLabel,
          icon: action.icon,
          onClick: action.onClick,
          disabled: action.disabled
        }))
      : [])
  ];
  useLayoutEffect(() => {
    // Retain the last measured desktop layout while hidden. Resetting it here
    // expands the toolbar only to collapse it again on the next room reveal.
    // The visible pass below still measures current geometry before paint.
    if (!isVisibleInShell) return;
    if (shellMode === "mobile") {
      setIsHeaderActionsStacked(false);
      setModernPrimaryActionCapacity(null);
      return;
    }
    const headerElement = paneHeaderRef.current;
    const badgeElement = paneBadgeRef.current;
    const actionsElement = paneActionsRef.current;
    const fixedActionsElement = paneFixedActionsRef.current;
    if (!headerElement || !badgeElement || !actionsElement || !fixedActionsElement) {
      setIsHeaderActionsStacked(false);
      return;
    }

    const measureHeaderLayout = () => {
      const headerWidth = headerElement.clientWidth;
      if (headerWidth <= 0) {
        // A hidden ancestor has no usable geometry. ResizeObserver will
        // measure again when the header receives its visible dimensions.
        return;
      }

      const headerStyles = window.getComputedStyle(headerElement);
      const actionsStyles = window.getComputedStyle(actionsElement);
      const fixedActionsStyles = window.getComputedStyle(fixedActionsElement);
      const headerGap = Number.parseFloat(headerStyles.columnGap || headerStyles.gap || "") || remToPx(0.5);
      const actionsGap = Number.parseFloat(actionsStyles.columnGap || actionsStyles.gap || "") || remToPx(0.25);
      const fixedActionsGap = Number.parseFloat(fixedActionsStyles.columnGap || fixedActionsStyles.gap || "") || remToPx(0.25);
      const paddingLeft = Number.parseFloat(headerStyles.paddingLeft || "") || remToPx(0.55);
      const paddingRight = Number.parseFloat(headerStyles.paddingRight || "") || remToPx(0.55);
      const actionButtons = Array.from(actionsElement.children).filter((node): node is HTMLButtonElement => node instanceof HTMLButtonElement);
      const actionButtonsWidth = actionButtons.reduce((sum, button) => sum + (button.offsetWidth || remToPx(2.25)), 0);
      const actionsInlineWidth = actionButtonsWidth + Math.max(0, actionButtons.length - 1) * actionsGap;
      const fixedControls = Array.from(fixedActionsElement.children).filter(
        (node): node is HTMLElement => node instanceof HTMLElement
      );
      const fixedControlsWidth = fixedControls.reduce(
        (sum, control) => sum + (control.getBoundingClientRect().width || control.offsetWidth || remToPx(2.25)),
        0
      );
      const fixedInlineWidth = fixedControlsWidth + Math.max(0, fixedControls.length - 1) * fixedActionsGap;
      const badgeWidth = badgeElement.clientWidth || remToPx(2);
      if (pane.mode === "YOUTUBE") {
        const actionWidth = actionButtons[0]?.offsetWidth || remToPx(2.25);
        const titleInlineWidth = titleEditOpen
          ? remToPx(12)
          : Math.min(
              Math.max(measureSingleLineTitleWidth(titleTextRef.current, 8), remToPx(8)),
              remToPx(16)
            );
        const fits = !paneHeaderNeedsSecondRow({
          availableWidth: headerWidth,
          paddingLeft,
          paddingRight,
          badgeWidth,
          titleWidth: titleInlineWidth,
          actionsWidth: actionWidth,
          fixedWidth: fixedInlineWidth,
          columnGap: headerGap
        });
        setYoutubeFloatFits(fits);
        setIsHeaderActionsStacked(false);
        setModernPrimaryActionCapacity(fits ? 1 : 0);
        return;
      }
      if (uiTheme !== "classic") {
        const nextCapacity = modernPanePrimaryActionCapacity({
          availableWidth: headerWidth,
          paddingLeft,
          paddingRight,
          badgeWidth,
          titleWidth: remToPx(6),
          fixedWidth: fixedInlineWidth,
          columnGap: headerGap,
          actionWidth: actionButtons[0]?.offsetWidth || remToPx(2.05),
          actionGap: actionsGap,
          maxActions: modernPrimaryActionLimit
        });
        setModernPrimaryActionCapacity((current) => current === nextCapacity ? current : nextCapacity);
        setIsHeaderActionsStacked(false);
        return;
      }
      setModernPrimaryActionCapacity(null);
      if (!shouldMeasureToolbarLayout(uiTheme)) {
        setIsHeaderActionsStacked(false);
        return;
      }
      const titleInlineWidth = titleEditOpen
        ? remToPx(12)
        : Math.min(
            Math.max(measureSingleLineTitleWidth(titleTextRef.current, 8) + (isTerminalPane ? remToPx(1.45) : 0), remToPx(8)),
            remToPx(16)
          );
      setIsHeaderActionsStacked(
        paneHeaderNeedsSecondRow({
          availableWidth: headerWidth,
          paddingLeft,
          paddingRight,
          badgeWidth,
          titleWidth: titleInlineWidth,
          actionsWidth: actionsInlineWidth,
          fixedWidth: fixedInlineWidth,
          columnGap: headerGap
        })
      );
    };

    measureHeaderLayout();
    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureHeaderLayout) : null;
    resizeObserver?.observe(headerElement);
    resizeObserver?.observe(badgeElement);
    resizeObserver?.observe(actionsElement);
    resizeObserver?.observe(fixedActionsElement);
    if (titleTextRef.current) resizeObserver?.observe(titleTextRef.current);
    window.addEventListener("resize", measureHeaderLayout);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", measureHeaderLayout);
    };
  }, [
    isTerminalPane,
    isVisibleInShell,
    modernPrimaryActionLimit,
    pane.mode,
    paneToolbarRenderedActions.length,
    pane.title,
    shellMode,
    titleEditOpen,
    uiTheme,
    vpnRoutingPresentation?.label,
    youtubeFloatFits
  ]);
  useDismissibleToolbarLayer({
    containerRef: paneHeaderRef,
    active: paneToolbar.isOverflowOpen || Boolean(paneToolbar.actionMenu) || Boolean(badgeMenuPosition),
    onDismiss: () => {
      paneToolbar.closeMenus();
      setBadgeMenuPosition(null);
    }
  });

  return (
    <article
      ref={paneArticleRef}
      className={`${pane.isMaximized ? "pane-card is-maximized" : "pane-card"}${pane.isMinimized ? " is-minimized" : ""}${isFloatingYouTube ? " is-floating-mini-player" : ""}${isPointerActive ? " is-pointer-active" : ""}${isTarget ? " is-target" : ""}${hasPendingCompletion ? " is-completion-pending" : ""}${pane.mode === "BROWSER" ? " browser-pane-card" : ""}${pane.mode === "YOUTUBE" ? " youtube-pane-card" : ""}${pane.mode === "CHAT" ? " chat-pane-card" : ""}${isVisibleInShell ? "" : " is-shell-hidden"}${draggedPaneId === pane.id ? " is-dragging" : ""}${dragOverPaneId === pane.id && draggedPaneId !== pane.id ? ` is-drop-target is-drop-target-${dragOverPosition ?? "before"}` : ""}`}
      data-agent-tone={agentTone}
      data-space-pane-id={pane.id}
      data-space-room-id={pane.roomId}
      data-space-pane-title={pane.title}
      data-pane-mode={pane.mode}
      data-terminal-output-state={isTerminalOutputVisible ? "writable" : "buffering"}
      data-cli-vpn-routing={vpnRoutingPresentation?.tone ?? "direct"}
      data-column-span={effectiveColumnSpan}
      data-stored-column-span={pane.columnSpan}
      data-grid-column-start={columnStart}
      data-grid-row-index={rowIndex}
      data-drop-position={dragOverPaneId === pane.id && draggedPaneId !== pane.id ? (dragOverPosition ?? "before") : undefined}
      data-completion-state={completionState}
      data-minimized={pane.isMinimized ? "true" : "false"}
      data-shell-visible={isVisibleInShell ? "true" : "false"}
      aria-hidden={isVisibleInShell ? undefined : true}
      aria-label={`${title} agent ${agentNumber}`}
      style={isFloatingYouTube ? {
        position: "fixed",
        left: `${floatLayout.x}px`,
        top: `${floatLayout.y}px`,
        width: `${floatLayout.width}px`,
        height: `${floatLayout.height}px`,
        zIndex: 1200,
        minWidth: "240px",
        minHeight: "160px",
        transform: youtubeDodgeShiftX > 0 ? `translateX(-${youtubeDodgeShiftX}px)` : undefined,
        transition: isPointerActive ? "none" : "transform 0.22s cubic-bezier(0.2, 0, 0, 1)"
      } : paneCardStyle}
      onPointerDownCapture={() => onTarget(pane.id)}
      onDragOver={(event) => onPaneDragOver(event, pane.id)}
      onDragLeave={() => onPaneDragLeave(pane.id)}
      onDrop={(event) => {
        event.preventDefault();
        void onPaneDrop(pane.id, dragOverPosition);
      }}
      onFocusCapture={(event) => {
        if (event.target instanceof Element && event.target.classList.contains("xterm-helper-textarea")) {
          if (event.isTrusted) onTarget(pane.id);
          return;
        }
        onTarget(pane.id);
      }}
    >
      {usesGenericImport ? (
        <input
          ref={genericUploadInputRef}
          type="file"
          name="pane-import-files"
          multiple
          accept="*/*"
          hidden
          onChange={(event) => {
            const files = event.currentTarget.files ? Array.from(event.currentTarget.files) : [];
            event.currentTarget.value = "";
            if (files.length) void importGenericPaneFiles(files);
          }}
        />
      ) : null}
      {isFloatingYouTube ? (
        <header
          className="pane-card-header youtube-mini-float-header"
          onPointerDown={handleFloatHeaderPointerDown}
        >
          <GripVertical className="youtube-mini-float-drag-icon" aria-hidden="true" />
          <Youtube className="youtube-mini-float-icon" aria-hidden="true" />
          <span className="youtube-mini-float-title" title={title}>
            {title}
          </span>
          <div className="youtube-mini-float-actions">
            <button
              type="button"
              className="youtube-mini-float-btn"
              title={youtubeToolbarHidden ? "Show YouTube toolbar" : "Hide YouTube toolbar"}
              aria-label={youtubeToolbarHidden ? "Show YouTube toolbar" : "Hide YouTube toolbar"}
              onClick={() => {
                const hidden = !youtubeToolbarHidden;
                setYoutubeToolbarHidden(hidden);
                try { localStorage.setItem(youtubeToolbarStorageKey, String(hidden)); } catch {}
              }}
            >
              {youtubeToolbarHidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="youtube-mini-float-btn"
              title="Restore pane to grid"
              aria-label="Restore pane to grid"
              onClick={onToggleYouTubeFloating}
            >
              <Maximize2 aria-hidden="true" />
            </button>
            <button
              type="button"
              className="youtube-mini-float-btn"
              title="Close mini player"
              aria-label="Close mini player"
              onClick={onToggleYouTubeFloating}
            >
              <X aria-hidden="true" />
            </button>
          </div>
        </header>
      ) : (
        <header
          ref={paneHeaderRef}
          className={isHeaderActionsStacked ? "is-actions-stacked" : undefined}
          tabIndex={-1}
          title={title}
          draggable={!paneReorderPending && !titleEditOpen}
        onDragStart={(event) => {
          const target = event.target as HTMLElement | null;
          if (target?.closest('button, input, form, select, textarea, .pane-title-detail-content, .task-title-popover, .icon-context-menu, [role="menu"]')) {
            return;
          }
          const openDetails = paneHeaderRef.current?.querySelector<HTMLDetailsElement>('details.pane-title-details[open]');
          if (openDetails) openDetails.open = false;
          onPaneDragStart(event, pane);
        }}
        onDragEnd={onPaneDragEnd}
      >
        <div ref={paneBadgeRef} className="pane-header-identity" {...badgeTouchContext}>
          {isMobilePaneFocused && isTarget ? <SpaceBrand /> : (
            <div
              className={`pane-agent-badge${vpnRoutingPresentation ? ` has-vpn-routing is-${vpnRoutingPresentation.tone}` : ""}${draggedPaneId === pane.id ? " is-dragging" : ""}`}
              title={paneIdentityTitle}
              role="img"
              aria-label={paneIdentityTitle}
              data-category-color={pane.categoryColor ?? undefined}
              onDoubleClick={() => void onToggleColumnSpan(pane)}
              onContextMenu={usesCompactPaneActions ? (event) => {
                event.preventDefault();
                paneToolbar.closeMenus();
                setBadgeMenuPosition({ x: event.clientX, y: event.clientY });
              } : undefined}
            >
              <PaneModeIcon pane={pane} />
              {vpnRoutingPresentation ? (
                <span className="pane-agent-vpn-indicator" aria-hidden="true">VPN</span>
              ) : null}
            </div>
          )}
          {badgeMenuPosition ? (
            <div
              className="icon-context-menu"
              role="menu"
              aria-label={`Pane menu ${title}`}
              style={{ left: `${badgeMenuPosition.x}px`, top: `${badgeMenuPosition.y}px` }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => void copyPaneIdentityInfo()}
              >
                <Copy aria-hidden="true" />
                Copy session info
              </button>
              {!isTerminalLoginSession ? (
                <button
                  type="button"
                  role="menuitem"
                  disabled={titleSavePending || titleGeneratePending || codexMutationBlocked}
                  title={codexMutationBlocked ? codexDisabledReason : undefined}
                  onClick={() => {
                    setBadgeMenuPosition(null);
                    beginTitleEdit();
                  }}
                >
                  <Pencil aria-hidden="true" />
                  Edit pane title
                </button>
              ) : null}
              {!isRootPane && !isTerminalLoginSession ? (
                <button
                  type="button"
                  role="menuitem"
                  disabled={titleSavePending || titleGeneratePending || codexMutationBlocked}
                  title={codexMutationBlocked ? codexDisabledReason : undefined}
                  onClick={() => {
                    setBadgeMenuPosition(null);
                    void generatePaneTitle();
                  }}
                >
                  <Sparkles aria-hidden="true" />
                  Generate pane title
                </button>
              ) : null}
              <div className="icon-context-menu-separator" role="separator" />
              <span className="icon-context-menu-label">Color</span>
              <div className="icon-context-menu-swatches" role="group" aria-label="Pane category color">
                {paneCategoryColors.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`category-swatch ${color}${pane.categoryColor === color ? " selected" : ""}`}
                    aria-label={`Set category color ${color}`}
                    aria-pressed={pane.categoryColor === color}
                    title={color}
                    disabled={categoryColorPending}
                    onClick={() => void applyPaneCategoryColor(color)}
                  />
                ))}
                <button
                  type="button"
                  className={`category-swatch none${pane.categoryColor === null ? " selected" : ""}`}
                  aria-label="Clear category color"
                  aria-pressed={pane.categoryColor === null}
                  title="No color"
                  disabled={categoryColorPending}
                  onClick={() => void applyPaneCategoryColor(null)}
                >
                  <X aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <div
          className="pane-title-block"
          data-swipe-nav={canSwipeNavigate ? "true" : undefined}
          onTouchStart={handleTitleTouchStart}
          onTouchEnd={handleTitleTouchEnd}
          onTouchCancel={handleTitleTouchCancel}
        >
          <div className="pane-title-row">
            {titleEditOpen ? (
              <form className="pane-title-form room-title-form" onSubmit={(event) => void submitPaneTitle(event)}>
                <input
                  ref={titleInputRef}
                  className="pane-title-input"
                  aria-label="Pane title"
                  value={titleDraft}
                  disabled={titleSavePending || titleGeneratePending}
                  onChange={(event) => setTitleDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      cancelTitleEdit();
                    }
                  }}
                />
                <button
                  type="submit"
                  className="pane-title-save"
                  title="Save pane title"
                  aria-label="Save pane title"
                  disabled={titleSavePending || titleGeneratePending}
                >
                  <Save aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="pane-title-cancel"
                  title="Cancel pane title"
                  aria-label="Cancel pane title"
                  onClick={cancelTitleEdit}
                  disabled={titleSavePending || titleGeneratePending}
                >
                  <Undo2 aria-hidden="true" />
                </button>
              </form>
            ) : (
              <TaskTitleDetails pane={pane} displayTitle={title} titleRef={titleTextRef} disabled={codexMutationBlocked} onRename={beginTitleEdit} onUpdated={onPaneUpdated} />
            )}
          </div>
          {titleError ? (
            <small className="pane-title-hint" role="alert">
              {titleError}
            </small>
          ) : null}
        </div>
        <div className="pane-actions" ref={paneActionsRef}>
          {isFullscreenLayout && fullscreenCount > 1 && shellMode !== "mobile" ? (
            <div className="pane-fullscreen-nav" role="group" aria-label={`Pane navigation, pane ${fullscreenIndex + 1} of ${fullscreenCount}`}>
              <button
                type="button"
                className="pane-fullscreen-nav-button"
                title="Previous pane"
                aria-label="Previous pane"
                disabled={fullscreenCount < 2}
                onClick={() => onFullscreenNavigate("previous", pane.id)}
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              <span className="pane-fullscreen-position" aria-live="polite">
                {fullscreenIndex + 1} / {fullscreenCount}
              </span>
              <button
                type="button"
                className="pane-fullscreen-nav-button"
                title="Next pane"
                aria-label="Next pane"
                disabled={fullscreenCount < 2}
                onClick={() => onFullscreenNavigate("next", pane.id)}
              >
                <ChevronRight aria-hidden="true" />
              </button>
            </div>
          ) : null}
          {paneToolbarRenderedActions.map((action) => {
            const ActionIcon = action.icon;
            return (
              <button
                key={action.id}
                type="button"
                className={action.className}
                title={action.title}
                aria-label={action.ariaLabel}
                aria-controls={action.ariaControls}
                aria-expanded={action.ariaExpanded}
                aria-haspopup={action.ariaHasPopup}
                aria-pressed={action.ariaPressed}
                onClick={action.onClick}
                disabled={action.disabled}
                onContextMenu={(event) => {
                  if (usesCompactPaneActions || action.hideable === false) return;
                  event.preventDefault();
                  paneToolbar.closeMenus();
                  paneToolbar.setActionMenu({
                    actionId: action.id,
                    actionLabel: action.ariaLabel,
                    x: event.clientX,
                    y: event.clientY
                  });
                }}
                {...paneToolbar.getDragHandleProps(action)}
              >
                <ActionIcon aria-hidden="true" />
              </button>
            );
          })}
          {paneToolbar.actionMenu ? (
            <div
              className="icon-context-menu"
              role="menu"
              aria-label={`Action menu ${paneToolbar.actionMenu.actionLabel}`}
              style={{ left: `${paneToolbar.actionMenu.x}px`, top: `${paneToolbar.actionMenu.y}px` }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  if (paneToolbar.actionMenu) paneToolbar.hideAction(paneToolbar.actionMenu.actionId);
                }}
              >
                Hide
              </button>
            </div>
          ) : null}
        </div>
        <div ref={paneFixedActionsRef} className="pane-actions-fixed">
          <div className="pane-actions-overflow">
            <button
              ref={paneOverflowTriggerRef}
              type="button"
              title={`More pane actions ${title}`}
              aria-label={`More pane actions ${title}`}
              aria-controls={paneActionsPopupId}
              aria-expanded={paneToolbar.isOverflowOpen}
              aria-haspopup={shellMode === "mobile" ? "dialog" : "menu"}
              onClick={() => {
                paneToolbar.setActionMenu(null);
                paneToolbar.setIsOverflowOpen((current) => !current);
              }}
            >
              <MoreHorizontal aria-hidden="true" />
            </button>
            {paneToolbar.isOverflowOpen ? (
              shellMode === "mobile" ? (
                <MobileActionSheet
                  actionSections={pane.mode === "YOUTUBE" ? [] : undefined}
                  commandSectionLabel={pane.mode === "YOUTUBE" ? "Quick actions" : undefined}
                  actions={paneToolbar.orderedActions}
                  commands={paneOverflowCommands}
                  hiddenActionIds={paneToolbar.hiddenActionIds}
                  label={`Pane actions ${title}`}
                  onClose={paneToolbar.closeMenus}
                  onHideAction={paneToolbar.hideAction}
                  onRunCommand={(command) => {
                    paneToolbar.setIsOverflowOpen(false);
                    command.onClick();
                  }}
                  onShowAction={paneToolbar.showAction}
                  onRunAction={(action) => {
                    paneToolbar.setIsOverflowOpen(false);
                    action.onClick();
                  }}
                  plainActions={usesCompactPaneActions || pane.mode === "YOUTUBE" || pane.mode === "DEMOS" || pane.mode === "FILES"}
                  popupId={paneActionsPopupId}
                  triggerRef={paneOverflowTriggerRef}
                />
              ) : (
                <DesktopActionManager
                  actions={paneToolbar.orderedActions}
                  commandSectionLabel={pane.mode === "YOUTUBE" || uiTheme !== "classic" ? "Quick actions" : "Task commands"}
                  commands={paneOverflowCommands}
                  hiddenActionIds={paneToolbar.hiddenActionIds}
                  label={`Pane actions ${title}`}
                  onClose={paneToolbar.closeMenus}
                  onHideAction={paneToolbar.hideAction}
                  onReorderAction={paneToolbar.moveAction}
                  onRunAction={(action) => {
                    paneToolbar.setIsOverflowOpen(false);
                    action.onClick();
                  }}
                  onRunCommand={(command) => {
                    paneToolbar.setIsOverflowOpen(false);
                    command.onClick();
                  }}
                  onShowAction={(actionId) => {
                    if (uiTheme !== "classic") {
                      paneToolbar.showActionInPrimary(actionId, paneToolbarPrimaryActionCount);
                    } else {
                      paneToolbar.showAction(actionId);
                    }
                  }}
                  plainActions={usesCompactPaneActions || pane.mode === "YOUTUBE" || pane.mode === "DEMOS" || pane.mode === "FILES"}
                  preferPaneInside={pane.mode === "CHAT"}
                  primaryActionIds={uiTheme !== "classic" ? paneToolbarRenderedActions.map((action) => action.id) : undefined}
                  popupId={paneActionsPopupId}
                  triggerRef={paneOverflowTriggerRef}
                />
              )
            ) : null}
          </div>
          {shellMode !== "mobile" ? <button
            type="button"
            className={`pane-maximize-toggle${(showRestoreIcon || isFullscreenLayout) ? " is-active" : ""}`}
            title={maximizeLabel}
            aria-label={maximizeLabel}
            aria-pressed={showRestoreIcon || isFullscreenLayout}
            onClick={() => {
              paneToolbar.closeMenus();
              if (isFullscreenLayout) {
                onRestoreLayout?.();
                return;
              }
              onTarget(pane.id);
              onMaximize(pane);
            }}
          >
            {isFullscreenLayout ? (
              <Grid2X2 aria-hidden="true" />
            ) : showRestoreIcon ? (
              <Minimize2 aria-hidden="true" />
            ) : (
              <Maximize2 aria-hidden="true" />
            )}
          </button> : null}
          {shellMode !== "mobile" ? (
            <button
              type="button"
              title="Minimize pane"
              aria-label={`Minimize pane ${title}`}
              onClick={() => {
                paneToolbar.closeMenus();
                onMinimize(pane);
              }}
            >
              <Minus aria-hidden="true" />
            </button>
          ) : null}
          <button type="button" title="Close pane" aria-label="Close pane" onClick={() => onClose(pane.id)}>
            <X aria-hidden="true" />
          </button>
        </div>
      </header>
      )}
      <div className="pane-body">
        {usesGenericImport && (genericImportPending || genericImportNotice || genericImportError) ? (
          <div className={genericImportError ? "pane-import-alert bad" : "pane-import-alert"} role={genericImportError ? "alert" : "status"}>
            <span>{genericImportError ?? (genericImportPending ? "Importing files..." : genericImportNotice)}</span>
            {genericImportPending ? null : (
              <button type="button" className="notice-close" aria-label="Dismiss message" onClick={() => { if (genericImportError) setGenericImportError(null); else setGenericImportNotice(null); }}><X aria-hidden="true" /></button>
            )}
          </div>
        ) : null}
        {pane.mode === "CHAT" ? (
          <RecoverableSurface fallback={agentPaneLoadingFallback}>
            <LazyAgentPane
              pane={pane}
              codexEnvironment={codexEnvironment}
              workspaceTextSize={terminalFontSize}
              isVisible={isVisibleInShell && !pane.isMinimized}
              onSessionIdentityChange={setAgentPaneIdentity}
            />
          </RecoverableSurface>
        ) : pane.mode === "TERMINAL" ? (
          <TerminalPane
            pane={pane}
            terminalFontSize={terminalFontSize}
            bootstrapBarrier={terminalBootstrapBarrier}
            shouldBootstrap={shouldBootstrapTerminal}
            prefillInitialReplay={prefillInitialReplay}
            revealGeneration={revealGeneration}
            hideFloatingControls={hideCliFloats}
            isTarget={isTarget}
            isVisible={isTerminalOutputVisible}
            fullscreenLayout={isFullscreenLayout}
            cliDebugModeEnabled={cliDebugModeEnabled}
            observerOnly={terminalObserverOnly}
            maxImagePreviews={cliImagePreviewLimit}
            onCliDebugModeChange={onCliDebugModeChange}
            onSessionMetadataChange={setTerminalSessionMetadata}
            onBootstrapped={handleTerminalBootstrapped}
            onPrefillReadyChange={handleTerminalPrefillReadyChange}
            onRevealReady={handleTerminalRevealReady}
            oskOpen={oskOpen}
            mobile={shellMode === "mobile" || isCoarsePointer}
          />
        ) : pane.mode === "BROWSER" ? (
          <RecoverableSurface fallback={browserPaneLoadingFallback}>
            <LazyBrowserPane
              mobile={shellMode === "mobile" || isCoarsePointer}
              isVisible={isVisibleInShell}
              pane={pane}
              agentNumber={agentNumber}
              observerOnly={browserObserverOnly}
              uiTheme={uiTheme}
            />
          </RecoverableSurface>
        ) : pane.mode === "YOUTUBE" ? (
          <RecoverableSurface fallback={browserPaneLoadingFallback}>
            <LazyYouTubePane
              onVideoTitleChange={setYoutubeVideoTitle}
              toolbarHidden={youtubeToolbarHidden}
              pane={pane}
              agentNumber={agentNumber}
              observerOnly={browserObserverOnly}
              uiTheme={uiTheme}
              isFloating={isFloatingYouTube}
              onToggleFloat={onToggleYouTubeFloating}
            />
          </RecoverableSurface>
        ) : pane.mode === "VNC" ? (
          <RecoverableSurface fallback={browserPaneLoadingFallback}>
            <LazyVncPane pane={pane} observerOnly={browserObserverOnly} />
          </RecoverableSurface>
        ) : pane.mode === "HARNESS" && shouldLoadHarness ? (
          <RecoverableSurface fallback={browserPaneLoadingFallback}>
            <LazyHarnessPane pane={pane} workspaceTextSize={terminalFontSize} isVisible={isVisibleInShell} />
          </RecoverableSurface>
        ) : pane.mode === "HARNESS" ? (
          <div className="harness-pane" data-harness-deferred="true" aria-hidden="true" />
        ) : pane.mode === "LIVE" ? (
          <RecoverableSurface fallback={browserPaneLoadingFallback}>
            <LazyLivePane pane={pane} workspaceTextSize={terminalFontSize} mobile={shellMode === "mobile" || isCoarsePointer} />
          </RecoverableSurface>
        ) : pane.mode === "FILES" ? (
          <RecoverableSurface fallback={browserPaneLoadingFallback} resetKey={pane.id}>
            <LazyFilesPane pane={pane} uiTheme={uiTheme} mobile={shellMode === "mobile" || isCoarsePointer} projectPath={roomProjectPath} />
          </RecoverableSurface>
        ) : pane.mode === "DEMOS" ? (
          <RecoverableSurface fallback={browserPaneLoadingFallback}>
            <LazyDemosPane pane={pane} uiTheme={uiTheme} isVisible={isVisibleInShell} />
          </RecoverableSurface>
        ) : (
          <>
            <div className="pane-copy">
              <span className={`pill ${pane.status.toLowerCase()}`}>{pane.status}</span>
              <p>
                {codexTurnsEnabled
                  ? "Codex App Server turns are live through Temporal."
                  : "Dummy Temporal path ready; real Codex/model turns remain gated."}
              </p>
            </div>
            {latestTurn ? (
              <div className="turn-summary conversation-preview" aria-label={`Latest turn for ${pane.title}`}>
                <div className="turn-summary-head">
                  <span className={`status ${statusTone(latestTurn.status)}`}>{latestTurn.status}</span>
                  <strong>{latestTurn.id}</strong>
                </div>
                <div className="conversation-message user-message">
                  <span>You</span>
                  <p>{latestTurn.prompt ?? "Legacy prompt unavailable"}</p>
                </div>
                <div className="conversation-message agent-message">
                  <span>Agent</span>
                  <p>
                    {agentResponse ??
                      (latestTurn.status === "COMPLETED"
                        ? "Agent response was not captured for this older turn."
                        : latestTurn.status === "FAILED"
                          ? "Turn failed before an agent response was captured."
                          : "Waiting for agent response...")}
                  </p>
                </div>
                <small>{latestTurn.workflowId ?? "No workflow id"}</small>
              </div>
            ) : (
              <div className="turn-summary empty" role="status">
                No turns yet
              </div>
            )}
          </>
        )}
      </div>
      {resumeHistoryOpen ? (
        <TaskHistoryDialog
          mode={resumeHistoryMode}
          paneTitle={title}
          runtimeLabel={cliRuntimeLabel(terminalRuntimeId) ?? "Space CLI"}
          items={resumeHistoryItems}
          loading={resumeHistoryLoading}
          error={resumeHistoryError}
          loadMorePending={resumeHistoryLoadMorePending}
          hasMore={resumeHistoryHasMore}
          query={resumeHistoryQuery}
          onClose={closeResumeTaskHistory}
          onSelect={(item) => void resumeTask(item)}
          onLoadMore={() => void loadResumeHistory(resumeHistoryPage + 1, { append: true, query: resumeHistoryQuery })}
          onQueryChange={changeResumeHistoryQuery}
        />
      ) : null}
      {hasPendingCompletion && !hideCliFloats ? (
        <span className="pane-completion-chip" role="status" aria-label={`${title} ended`}>
          END
        </span>
      ) : null}
      {isFloatingYouTube ? (
        <div
          className="youtube-mini-float-resize-handle"
          onPointerDown={handleResizePointerDown}
          title="Drag to resize mini player"
          aria-hidden="true"
        />
      ) : null}
    </article>
  );
});

function eventTone(event: SpaceEvent) {
  if (event.type.endsWith("_FAILED") || event.type === "PANE_CLOSED") return "bad";
  if (
    event.type.endsWith("_CREATED") ||
    event.type.endsWith("_COMPLETED") ||
    event.type.endsWith("_SAVED") ||
    event.type.endsWith("_RECORDED") ||
    event.type.endsWith("_DECIDED")
  ) {
    return "ok";
  }
  return "muted";
}

function formatEventIds(event: SpaceEvent) {
  return [event.paneId, event.turnId, event.workflowId].filter(Boolean).join(" / ") || "room event";
}

function isPaneCapabilityMatrix(value: unknown): value is PaneCapabilityMatrix {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { groups?: unknown }).groups) &&
    typeof (value as { paneId?: unknown }).paneId === "string"
  );
}

function capabilityStatusTone(status: string): string {
  if (status === "VERIFIED" || status === "ENABLED") return "ok";
  if (status === "WARN") return "warn";
  if (status === "ERROR") return "bad";
  return "muted";
}

function capabilityExecutionLabel(execution: string): string {
  return execution.replace(/_/g, " ");
}

function PaneCapabilityPanel({
  title,
  matrix,
  loading,
  error
}: {
  title: string;
  matrix: PaneCapabilityMatrix | null;
  loading: boolean;
  error: string | null;
}) {
  return (
    <section className="pane-capabilities" aria-label={`Capabilities for ${title}`}>
      {matrix ? (
        matrix.groups.map((group) => (
          <div className="pane-capability-group" key={group.id} title={group.statusReason}>
            <span className={`capability-dot ${capabilityStatusTone(group.status)}`} aria-hidden="true" />
            <strong>{group.label}</strong>
            <span>{group.status.toLowerCase()}</span>
            <div>
              {group.items.slice(0, 3).map((item) => (
                <span className={`capability-chip ${capabilityStatusTone(item.status)}`} key={item.id} title={item.statusReason}>
                  {capabilityExecutionLabel(item.execution)}
                </span>
              ))}
            </div>
          </div>
        ))
      ) : (
        <div className="pane-capability-group is-empty">
          <span className={`capability-dot ${error ? "warn" : "muted"}`} aria-hidden="true" />
          <strong>Capabilities</strong>
          <span>{loading ? "loading" : "unavailable"}</span>
          <div>
            <span className="capability-chip muted">{error ?? "metadata pending"}</span>
          </div>
        </div>
      )}
    </section>
  );
}

function mergeSpaceEvents(current: SpaceEvent[], incoming: SpaceEvent | SpaceEvent[]): SpaceEvent[] {
  const next = new Map<string, SpaceEvent>();
  for (const event of current) {
    next.set(event.id, event);
  }
  for (const event of Array.isArray(incoming) ? incoming : [incoming]) {
    next.set(event.id, event);
  }
  return [...next.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, roomEventLimit);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractAgentResponseFromEvent(event: SpaceEvent): string | null {
  const metadata = isRecord(event.payload.metadata) ? event.payload.metadata : null;
  const codexAppServer = isRecord(metadata?.codexAppServer) ? metadata.codexAppServer : null;
  const agentMessageText = codexAppServer?.agentMessageText;
  if (typeof agentMessageText === "string" && agentMessageText.trim()) {
    return agentMessageText.trim();
  }
  if (event.message && event.message !== "Codex App Server turn completed.") {
    return event.message;
  }
  return null;
}

function parseStreamEvent(data: string, roomId?: string): SpaceEvent | null {
  let payload: unknown;
  try {
    payload = JSON.parse(data) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(payload)) return null;
  const type = payload.type;
  const eventRoomId = payload.roomId;
  if (typeof type !== "string" || !streamEventTypes.includes(type as SpaceEvent["type"])) return null;
  if (typeof eventRoomId !== "string" || (roomId && eventRoomId !== roomId)) return null;
  if (
    typeof payload.id !== "string" ||
    typeof payload.traceId !== "string" ||
    typeof payload.message !== "string" ||
    typeof payload.createdAt !== "string"
  ) {
    return null;
  }
  return {
    id: payload.id,
    roomId: eventRoomId,
    paneId: typeof payload.paneId === "string" ? payload.paneId : null,
    turnId: typeof payload.turnId === "string" ? payload.turnId : null,
    workflowId: typeof payload.workflowId === "string" ? payload.workflowId : null,
    traceId: payload.traceId,
    type: type as SpaceEvent["type"],
    message: payload.message,
    payload: isRecord(payload.payload) ? payload.payload : {},
    createdAt: payload.createdAt
  };
}

function eventStreamStatusLabel(status: EventStreamStatus) {
  switch (status) {
    case "connected":
      return "SSE stream connected";
    case "connecting":
      return "SSE stream connecting";
    case "reconnecting":
      return "SSE stream reconnecting";
    case "unavailable":
      return "SSE stream unavailable";
    case "idle":
      return "SSE stream idle";
  }
}

function eventStreamStatusTone(status: EventStreamStatus) {
  if (status === "connected") return "ok";
  if (status === "unavailable") return "bad";
  return "muted";
}

function lifecycleEventTone(event: LifecycleDebugEvent) {
  if (event.type === "window_beforeunload" || event.type === "window_pagehide" || event.type === "component_unmounted") return "warn";
  if (event.type === "app_boot") return "ok";
  return "muted";
}

function EventDock({
  activeRoom,
  events,
  lifecycleDebugSnapshot,
  onLifecycleDebugClear,
  onRefresh,
  onLiveEvent
}: {
  activeRoom: Room | null;
  events: SpaceEvent[];
  lifecycleDebugSnapshot: LifecycleDebugSnapshot;
  onLifecycleDebugClear: () => void;
  onRefresh: (roomId: string) => Promise<void>;
  onLiveEvent: (event: SpaceEvent) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [streamStatus, setStreamStatus] = useState<EventStreamStatus>("idle");
  const [streamError, setStreamError] = useState<string | null>(null);
  const streamHadConnectedRef = useRef(false);
  const latestEvents = useMemo(
    () => [...events].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 25),
    [events]
  );
  const latestLifecycleEvents = useMemo(
    () => [...lifecycleDebugSnapshot.events].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 18),
    [lifecycleDebugSnapshot.events]
  );

  useEffect(() => {
    if (!activeRoom) {
      streamHadConnectedRef.current = false;
      setStreamStatus("idle");
      setStreamError(null);
      return;
    }
    if (!eventGateway.supported) {
      setStreamStatus("unavailable");
      setStreamError("Browser EventSource is unavailable; use durable replay refresh.");
      return;
    }

    setStreamStatus("connecting");
    setStreamError(null);
    const source = eventGateway.open(api.eventStreamUrl({ roomId: activeRoom.id, replayLimit: 50 }), { withCredentials: true });

    const markConnected = () => {
      streamHadConnectedRef.current = true;
      setStreamStatus("connected");
      setStreamError(null);
    };
    const markReconnecting = () => {
      if (streamHadConnectedRef.current) {
        setStreamStatus("connected");
        setStreamError(null);
        return;
      }
      setStreamStatus("reconnecting");
      setStreamError(null);
    };
    const handleSpaceEvent = (message: MessageEvent<string>) => {
      const event = parseStreamEvent(message.data, activeRoom.id);
      if (!event) {
        setStreamError("Dropped malformed SSE payload; durable replay refresh remains authoritative.");
        return;
      }
      setStreamStatus("connected");
      setStreamError(null);
      onLiveEvent(event);
    };

    source.onopen = markConnected;
    source.onerror = markReconnecting;
    source.onmessage = handleSpaceEvent;
    source.addEventListener("ready", markConnected);
    for (const eventType of streamEventTypes) {
      source.addEventListener(eventType, handleSpaceEvent as EventListener);
    }

    return () => {
      source.onopen = null;
      source.onerror = null;
      source.onmessage = null;
      source.removeEventListener("ready", markConnected);
      for (const eventType of streamEventTypes) {
        source.removeEventListener(eventType, handleSpaceEvent as EventListener);
      }
      source.close();
    };
  }, [activeRoom, onLiveEvent]);

  async function refreshEvents() {
    if (!activeRoom) return;
    setPending(true);
    setError(null);
    try {
      await onRefresh(activeRoom.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Event replay refresh failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="dock-panel event-dock">
      <h2>Durable Event Log</h2>
      <section className="event-source" aria-label="Lifecycle refresh debug">
        <div className="mcp-execution-head">
          <div>
            <strong>Lifecycle refresh debug</strong>
            <span>Tracks real page loads, unloads, shell switches, pane visibility, and component remounts.</span>
          </div>
          <button className="compact-action" onClick={onLifecycleDebugClear} title="Clear lifecycle debug" aria-label="Clear lifecycle debug">
            <Trash2 aria-hidden="true" />
            <span>Clear</span>
          </button>
        </div>
        <div className="lifecycle-debug-grid">
          <div className="validation-result" role="status">
            <div>
              <span className={`status ${lifecycleDebugSnapshot.pageLoadCount > 1 ? "warn" : "ok"}`}>{lifecycleDebugSnapshot.pageLoadCount}</span>
              <strong>App boots</strong>
            </div>
            <small>Expected `1` unless the whole page actually reloaded.</small>
          </div>
          <div className="validation-result" role="status">
            <div>
              <span className={`status ${lifecycleDebugSnapshot.beforeUnloadCount > 0 ? "warn" : "ok"}`}>{lifecycleDebugSnapshot.beforeUnloadCount}</span>
              <strong>beforeunload</strong>
            </div>
            <small>Non-zero means the browser attempted to leave or reload the page.</small>
          </div>
          <div className="validation-result" role="status">
            <div>
              <span className={`status ${lifecycleDebugSnapshot.pageHideCount > 0 ? "warn" : "ok"}`}>{lifecycleDebugSnapshot.pageHideCount}</span>
              <strong>pagehide</strong>
            </div>
            <small>Useful to separate real navigations from React-only remounts.</small>
          </div>
          <div className="validation-result" role="status">
            <div>
              <span className="status muted">{lifecycleDebugSnapshot.shellModeChangeCount}</span>
              <strong>Shell mode changes</strong>
            </div>
            <small>Mobile/tablet/desktop transitions seen by the app shell.</small>
          </div>
          <div className="validation-result" role="status">
            <div>
              <span className={`status ${lifecycleDebugSnapshot.componentUnmountCount > 0 ? "warn" : "ok"}`}>{lifecycleDebugSnapshot.componentUnmountCount}</span>
              <strong>Component unmounts</strong>
            </div>
            <small>High churn here usually means pane refresh/remount, not full navigation.</small>
          </div>
          <div className="validation-result" role="status">
            <div>
              <span className={`status ${lifecycleDebugSnapshot.suspectRefreshCount > 0 ? "warn" : "ok"}`}>{lifecycleDebugSnapshot.suspectRefreshCount}</span>
              <strong>Suspect refreshes</strong>
            </div>
            <small>Derived from extra app boots plus unload/navigation signals.</small>
          </div>
        </div>
        {lifecycleDebugSnapshot.lastAppBoot ? (
          <div className="validation-result" role="status" aria-live="polite">
            <div>
              <span className="status ok">BOOT</span>
              <strong>Last app boot</strong>
              <code className="raw-code">{new Date(lifecycleDebugSnapshot.lastAppBoot.at).toLocaleTimeString()}</code>
            </div>
            <small>{lifecycleDebugSnapshot.lastAppBoot.detail}</small>
          </div>
        ) : null}
      </section>
      <section className="event-feed" aria-label="Lifecycle debug trace">
        {latestLifecycleEvents.length ? (
          latestLifecycleEvents.map((event) => (
            <article key={event.id} className="event-entry">
              <div>
                <span className={`status ${lifecycleEventTone(event)}`}>{event.type}</span>
                <time dateTime={event.at}>{new Date(event.at).toLocaleTimeString()}</time>
              </div>
              <strong>{event.scope}</strong>
              <small>{event.detail || "No detail"}</small>
              <code className="raw-code">
                {[event.shellMode, event.paneMode, event.paneId].filter(Boolean).join(" / ") || "global"}
              </code>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No lifecycle debug events recorded yet
          </div>
        )}
      </section>
      <section className="event-source" aria-label="Event replay source">
        <div className="mcp-execution-head">
          <div>
            <strong>Postgres replay source</strong>
            <span>{activeRoom ? `${activeRoom.name} / ${events.length} persisted events` : "No room selected"}</span>
          </div>
          <button className="compact-action" onClick={refreshEvents} disabled={!activeRoom || pending} title="Refresh events" aria-label="Refresh events">
            <RefreshCw aria-hidden="true" />
            <span>{pending ? "Refreshing" : "Refresh"}</span>
          </button>
        </div>
        <div className="validation-result" role="status" aria-live="polite">
          <div>
            <span className="status ok">LIVE</span>
            <strong>Durable replay active</strong>
            <code className="raw-code">GET /api/events</code>
          </div>
          <small>UI cache and SSE fan-out remain secondary to persisted room events.</small>
        </div>
        <div className="validation-result" role="status" aria-live="polite">
          <div>
            <span className={`status ${eventStreamStatusTone(streamStatus)}`}>{streamStatus.toUpperCase()}</span>
            <strong>{eventStreamStatusLabel(streamStatus)}</strong>
            <code className="raw-code">GET /api/events/stream</code>
          </div>
          <small>{activeRoom ? "Live fan-out accelerates the dock; Postgres replay remains the source of truth." : "Select a room to open the event stream."}</small>
          {streamError ? <small>{streamError}</small> : null}
        </div>
      </section>
      <section className="event-feed" aria-label="Persisted room events">
        {latestEvents.length ? (
          latestEvents.map((event) => {
            const payloadKeys = Object.keys(event.payload);
            return (
              <article key={event.id} className="event-entry">
                <div>
                  <span className={`status ${eventTone(event)}`}>{event.type}</span>
                  <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleTimeString()}</time>
                </div>
                <strong>{event.message}</strong>
                <small>{formatEventIds(event)}</small>
                <code className="raw-code" title={event.traceId}>
                  {event.traceId}
                </code>
                <small>{payloadKeys.length ? `payload: ${payloadKeys.join(", ")}` : "payload: empty"}</small>
              </article>
            );
          })
        ) : (
          <div className="empty-mini" role="status">
            No persisted events for this room
          </div>
        )}
      </section>
      {error ? (
        <div className="validation-result bad" role="alert">
          <strong>EVENT_REPLAY_ERROR</strong>
          <small>{error}</small>
        </div>
      ) : null}
    </div>
  );
}

function ContextDock({
  providers,
  skills,
  onSkillCreated
}: {
  providers: Provider[];
  skills: Skill[];
  onSkillCreated: (skill: Skill) => void;
}) {
  const [displayName, setDisplayName] = useState("");
  const [triggerDescription, setTriggerDescription] = useState("");
  const [body, setBody] = useState("");
  const [allowedTools, setAllowedTools] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function proposeSkill() {
    setPending(true);
    setError(null);
    try {
      const skill = await api.createSkill({
        displayName,
        triggerDescription,
        body,
        allowedTools: allowedTools
          .split(/[,\n]/)
          .map((tool) => tool.trim())
          .filter(Boolean)
      });
      onSkillCreated(skill);
      setDisplayName("");
      setTriggerDescription("");
      setBody("");
      setAllowedTools("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Skill proposal failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="dock-panel">
      <h2>Context</h2>
      <section>
        <h3>Providers</h3>
        {providers.map((provider) => (
          <div key={provider.id} className="dock-row">
            <span>{provider.displayName}</span>
            <span className={`status ${statusTone(provider.status)}`}>{provider.status}</span>
          </div>
        ))}
      </section>
      <section className="skill-form" aria-label="Propose skill">
        <h3>Propose Skill</h3>
        <input aria-label="Skill name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Name" />
        <input
          aria-label="Skill trigger"
          value={triggerDescription}
          onChange={(event) => setTriggerDescription(event.target.value)}
          placeholder="Trigger"
        />
        <textarea aria-label="Skill body" value={body} onChange={(event) => setBody(event.target.value)} placeholder="Body" rows={4} />
        <input
          aria-label="Skill tools"
          value={allowedTools}
          onChange={(event) => setAllowedTools(event.target.value)}
          placeholder="Allowed tools"
        />
        <button
          className="compact-action primary-action"
          onClick={proposeSkill}
          disabled={pending || !displayName.trim() || !triggerDescription.trim() || !body.trim()}
          title="Propose skill"
          aria-label="Propose skill"
        >
          <Plus aria-hidden="true" />
          <span>{pending ? "Saving" : "Propose"}</span>
        </button>
        {error ? (
          <div className="validation-result bad" role="alert">
            <strong>SKILL_ERROR</strong>
            <small>{error}</small>
          </div>
        ) : null}
      </section>
      <section className="skill-list" aria-label="Skills">
        <h3>Skills</h3>
        {skills.map((skill) => (
          <article key={skill.id} className="skill-entry">
            <div>
              <span className={`status ${statusTone(skill.status)}`}>{skill.status}</span>
              <strong>{skill.displayName}</strong>
            </div>
            <p>{skill.triggerDescription}</p>
            <small>{skill.contentHash.slice(0, 19)}</small>
          </article>
        ))}
      </section>
    </div>
  );
}

function ImportDock({
  activeRoom,
  candidates,
  onCandidateCreated,
  onCandidateUpdated,
  onSkillImported
}: {
  activeRoom: Room | null;
  candidates: ImportCandidate[];
  onCandidateCreated: (candidate: ImportCandidate) => void;
  onCandidateUpdated: (candidate: ImportCandidate) => void;
  onSkillImported: (skill: Skill) => void;
}) {
  const [sourceKind, setSourceKind] = useState<ImportSourceKind>("CODEX_MEMORY");
  const [targetKind, setTargetKind] = useState<ImportTargetKind>("MEMORY");
  const [memoryScope, setMemoryScope] = useState<MemoryEntry["scope"]>("ROOM");
  const [sourceRef, setSourceRef] = useState("operator-paste");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [provenance, setProvenance] = useState("explicit-import-gate");
  const [skillTriggerDescription, setSkillTriggerDescription] = useState("");
  const [skillVersion, setSkillVersion] = useState("0.1.0");
  const [allowedTools, setAllowedTools] = useState("");
  const [decisionReason, setDecisionReason] = useState("Not approved for import.");
  const [pending, setPending] = useState(false);
  const [decisionPendingId, setDecisionPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function stageCandidate() {
    setPending(true);
    setError(null);
    try {
      const candidate = await api.createImportCandidate({
        sourceKind,
        targetKind,
        sourceRef,
        roomId: targetKind === "MEMORY" && memoryScope === "ROOM" ? activeRoom?.id ?? null : null,
        memoryScope,
        title,
        body,
        provenance,
        skillVersion,
        skillTriggerDescription: targetKind === "SKILL" ? skillTriggerDescription : undefined,
        allowedTools: allowedTools
          .split(/[,\n]/)
          .map((tool) => tool.trim())
          .filter(Boolean)
      });
      onCandidateCreated(candidate);
      setTitle("");
      setBody("");
      setSkillTriggerDescription("");
      setAllowedTools("");
      setSourceRef("operator-paste");
      setProvenance("explicit-import-gate");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import candidate staging failed");
    } finally {
      setPending(false);
    }
  }

  async function decide(candidate: ImportCandidate, decision: "IMPORT" | "REJECT") {
    setDecisionPendingId(candidate.id);
    setError(null);
    try {
      const result = await api.decideImportCandidate(candidate.id, {
        decision,
        reason: decision === "REJECT" ? decisionReason : "Approved explicit import."
      });
      onCandidateUpdated(result.candidate);
      if (result.skill) onSkillImported(result.skill);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import candidate decision failed");
    } finally {
      setDecisionPendingId(null);
    }
  }

  const pendingCandidates = candidates.filter((candidate) => candidate.status === "PENDING");
  const decidedCandidates = candidates.filter((candidate) => candidate.status !== "PENDING").slice(0, 5);
  const stageDisabled =
    pending ||
    !title.trim() ||
    !body.trim() ||
    !sourceRef.trim() ||
    !provenance.trim() ||
    (targetKind === "MEMORY" && memoryScope === "ROOM" && !activeRoom) ||
    (targetKind === "SKILL" && !skillTriggerDescription.trim());

  return (
    <div className="dock-panel import-dock">
      <h2>Import Gate</h2>
      <section className="import-gate-status" aria-label="Import gate status">
        <div className="validation-result" role="status">
          <div>
            <span className="status ok">LIVE</span>
            <strong>Explicit copy gate active</strong>
          </div>
          <small>Codex memory/skill material must be pasted or staged here, reviewed, and imported as a native Space copy.</small>
        </div>
      </section>
      <section className="import-form" aria-label="Stage import candidate">
        <div className="inline-field">
          <select aria-label="Import source kind" value={sourceKind} onChange={(event) => setSourceKind(event.target.value as ImportSourceKind)}>
            <option value="CODEX_MEMORY">Codex memory</option>
            <option value="CODEX_SKILL">Codex skill</option>
            <option value="OPERATOR_NOTE">Operator note</option>
            <option value="MARKDOWN">Markdown</option>
          </select>
          <select aria-label="Import target kind" value={targetKind} onChange={(event) => setTargetKind(event.target.value as ImportTargetKind)}>
            <option value="MEMORY">Memory</option>
            <option value="SKILL">Skill</option>
          </select>
        </div>
        <input aria-label="Import source reference" value={sourceRef} onChange={(event) => setSourceRef(event.target.value)} placeholder="Source reference" />
        {targetKind === "MEMORY" ? (
          <div className="inline-field">
            <select aria-label="Import memory scope" value={memoryScope} onChange={(event) => setMemoryScope(event.target.value as MemoryEntry["scope"])}>
              <option value="ROOM">Room</option>
              <option value="PROJECT">Project</option>
              <option value="SYSTEM">System</option>
            </select>
            <input
              aria-label="Import provenance"
              value={provenance}
              onChange={(event) => setProvenance(event.target.value)}
              placeholder="Provenance"
            />
          </div>
        ) : (
          <>
            <input
              aria-label="Import skill trigger"
              value={skillTriggerDescription}
              onChange={(event) => setSkillTriggerDescription(event.target.value)}
              placeholder="Skill trigger"
            />
            <div className="inline-field">
              <input aria-label="Import skill version" value={skillVersion} onChange={(event) => setSkillVersion(event.target.value)} placeholder="Version" />
              <input aria-label="Import skill tools" value={allowedTools} onChange={(event) => setAllowedTools(event.target.value)} placeholder="Allowed tools" />
            </div>
          </>
        )}
        <input aria-label="Import title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Title" />
        <textarea aria-label="Import body" value={body} onChange={(event) => setBody(event.target.value)} placeholder="Copy source content here" rows={4} />
        <button
          className="compact-action primary-action"
          onClick={stageCandidate}
          disabled={stageDisabled}
          title="Stage import candidate"
          aria-label="Stage import candidate"
        >
          <Plus aria-hidden="true" />
          <span>{pending ? "Staging" : "Stage"}</span>
        </button>
      </section>
      <section className="import-decisions" aria-label="Import candidates">
        <div className="inline-field">
          <input
            aria-label="Import reject reason"
            value={decisionReason}
            onChange={(event) => setDecisionReason(event.target.value)}
            placeholder="Reject reason"
          />
        </div>
        {pendingCandidates.length ? (
          pendingCandidates.map((candidate) => (
            <article key={candidate.id} className="import-entry">
              <div>
                <span className={`status ${statusTone(candidate.status)}`}>{candidate.status}</span>
                <strong>{candidate.title}</strong>
              </div>
              <p>{candidate.body}</p>
              <small>
                {candidate.sourceKind} {"->"} {candidate.targetKind} / {candidate.sourceRef}
              </small>
              <div className="entry-actions">
                <button
                  className="compact-action primary-action"
                  onClick={() => decide(candidate, "IMPORT")}
                  disabled={decisionPendingId === candidate.id}
                  title="Import candidate"
                  aria-label={`Import ${candidate.title}`}
                >
                  <CheckCircle2 aria-hidden="true" />
                  <span>Import</span>
                </button>
                <button
                  className="compact-action"
                  onClick={() => decide(candidate, "REJECT")}
                  disabled={decisionPendingId === candidate.id || !decisionReason.trim()}
                  title="Reject candidate"
                  aria-label={`Reject ${candidate.title}`}
                >
                  <CircleStop aria-hidden="true" />
                  <span>Reject</span>
                </button>
              </div>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No pending imports
          </div>
        )}
      </section>
      {decidedCandidates.length ? (
        <section className="import-list" aria-label="Recent import decisions">
          <h3>Recent Decisions</h3>
          {decidedCandidates.map((candidate) => (
            <article key={candidate.id} className="import-entry compact">
              <div>
                <span className={`status ${statusTone(candidate.status)}`}>{candidate.status}</span>
                <strong>{candidate.title}</strong>
              </div>
              <small>{candidate.importedMemoryId ?? candidate.importedSkillId ?? candidate.statusReason}</small>
            </article>
          ))}
        </section>
      ) : null}
      {error ? (
        <div className="validation-result bad" role="alert">
          <strong>IMPORT_ERROR</strong>
          <small>{error}</small>
        </div>
      ) : null}
    </div>
  );
}

const swarmRoles: SwarmTaskRole[] = ["PLANNER", "WORKER", "REVIEWER"];
const swarmTaskStatuses: SwarmTaskStatus[] = ["READY", "RUNNING", "BLOCKED", "DONE"];
const reconcileDecisions: SwarmReconcileDecision[] = ["MERGED", "BLOCKED", "NEEDS_HUMAN"];

function taskTone(status: SwarmTaskStatus) {
  if (status === "DONE") return "ok";
  if (status === "BLOCKED" || status === "CANCELLED") return "bad";
  return "muted";
}

function SwarmDock({
  activeRoom,
  swarmState,
  onSwarmState
}: {
  activeRoom: Room | null;
  swarmState: SwarmState | null;
  onSwarmState: (state: SwarmState) => void;
}) {
  const [role, setRole] = useState<SwarmTaskRole>("WORKER");
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [assignee, setAssignee] = useState("");
  const [lockTaskId, setLockTaskId] = useState("");
  const [resource, setResource] = useState("/opt/spaceapp");
  const [holder, setHolder] = useState("worker-1");
  const [lockReason, setLockReason] = useState("Avoid concurrent writes.");
  const [messageTaskId, setMessageTaskId] = useState("");
  const [fromRole, setFromRole] = useState<SwarmTaskRole>("WORKER");
  const [toRole, setToRole] = useState<SwarmTaskRole | "">("REVIEWER");
  const [messageBody, setMessageBody] = useState("");
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [decision, setDecision] = useState<SwarmReconcileDecision>("MERGED");
  const [summary, setSummary] = useState("");
  const [nextSteps, setNextSteps] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadSwarm() {
    if (!activeRoom) return;
    onSwarmState(await api.swarm(activeRoom.id));
  }

  useEffect(() => {
    void loadSwarm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoom?.id]);

  async function runSwarmAction(action: () => Promise<void>) {
    if (!activeRoom) return;
    setPending(true);
    setError(null);
    try {
      await action();
      await loadSwarm();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Swarm action failed");
    } finally {
      setPending(false);
    }
  }

  async function createTask() {
    await runSwarmAction(async () => {
      if (!activeRoom || !title.trim() || !goal.trim()) return;
      await api.createSwarmTask({
        roomId: activeRoom.id,
        role,
        title,
        goal,
        assignee: assignee.trim() || null,
        dependsOnTaskIds: selectedTaskIds
      });
      setTitle("");
      setGoal("");
      setAssignee("");
    });
  }

  async function updateTask(task: SwarmTask, status: SwarmTaskStatus) {
    await runSwarmAction(async () => {
      await api.updateSwarmTask(task.id, {
        status,
        resultSummary: status === "DONE" ? "Marked done by operator control plane." : task.resultSummary
      });
    });
  }

  async function claimLock() {
    await runSwarmAction(async () => {
      if (!activeRoom || !resource.trim() || !holder.trim() || !lockReason.trim()) return;
      await api.claimSwarmLock({
        roomId: activeRoom.id,
        taskId: lockTaskId || null,
        resource,
        holder,
        reason: lockReason
      });
    });
  }

  async function releaseLock(lock: SwarmLock) {
    await runSwarmAction(async () => {
      await api.releaseSwarmLock(lock.id, "Released from Space Swarm dock.");
    });
  }

  async function postMessage() {
    await runSwarmAction(async () => {
      if (!activeRoom || !messageBody.trim()) return;
      await api.postSwarmMessage({
        roomId: activeRoom.id,
        taskId: messageTaskId || null,
        fromRole,
        toRole: toRole || null,
        body: messageBody
      });
      setMessageBody("");
    });
  }

  async function reconcile() {
    await runSwarmAction(async () => {
      if (!activeRoom || !selectedTaskIds.length || !summary.trim()) return;
      await api.createSwarmReconcile({
        roomId: activeRoom.id,
        taskIds: selectedTaskIds,
        decision,
        summary,
        nextSteps
      });
      setSummary("");
      setNextSteps("");
    });
  }

  function toggleTaskSelection(taskId: string) {
    setSelectedTaskIds((current) =>
      current.includes(taskId) ? current.filter((id) => id !== taskId) : [...current, taskId]
    );
  }

  const tasks = swarmState?.tasks ?? [];
  const locks = swarmState?.locks ?? [];
  const activeLocks = locks.filter((lock) => lock.status === "ACTIVE");
  const messages = swarmState?.messages ?? [];
  const reconciles = swarmState?.reconciles ?? [];

  return (
    <div className="dock-panel swarm-dock">
      <h2>Swarm</h2>
      <section className="swarm-status" aria-label="Swarm status">
        <Boxes aria-hidden="true" />
        <span>
          <strong>Control plane active</strong>
          <small>{swarmState?.statusReason ?? "Load a room to inspect swarm state."}</small>
        </span>
        <span className="status muted">{swarmState?.executionStatus ?? "DISABLED"}</span>
      </section>
      <section className="swarm-metrics" aria-label="Swarm metrics">
        <Metric label="Tasks" value={String(tasks.length)} tone="muted" />
        <Metric label="Active locks" value={String(activeLocks.length)} tone={activeLocks.length ? "bad" : "ok"} />
      </section>
      <section className="swarm-form" aria-label="Create swarm task">
        <div className="inline-field">
          <select aria-label="Swarm task role" value={role} onChange={(event) => setRole(event.target.value as SwarmTaskRole)}>
            {swarmRoles.map((item) => (
              <option key={item} value={item}>{readableCode(item)}</option>
            ))}
          </select>
          <input aria-label="Swarm assignee" value={assignee} onChange={(event) => setAssignee(event.target.value)} placeholder="Assignee" />
        </div>
        <input aria-label="Swarm task title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Task title" />
        <textarea aria-label="Swarm task goal" value={goal} onChange={(event) => setGoal(event.target.value)} placeholder="Goal" rows={3} />
        <button className="compact-action primary-action" onClick={createTask} disabled={pending || !activeRoom || !title.trim() || !goal.trim()} title="Create swarm task" aria-label="Create swarm task">
          <Plus aria-hidden="true" />
          <span>{pending ? "Working" : "Create task"}</span>
        </button>
      </section>
      {error ? (
        <div className="validation-result bad" role="alert">
          <strong>SWARM_ERROR</strong>
          <small>{error}</small>
        </div>
      ) : null}
      <section className="swarm-list" aria-label="Swarm tasks">
        {tasks.length ? tasks.map((task) => (
          <article key={task.id} className="swarm-entry">
            <div className="swarm-entry-head">
              <SpaceToggle
                className="checkbox-line"
                ariaLabel={`Select ${task.title}`}
                label={<span className={`status ${taskTone(task.status)}`}>{readableCode(task.status)}</span>}
                checked={selectedTaskIds.includes(task.id)}
                onChange={() => toggleTaskSelection(task.id)}
              />
              <strong>{task.title}</strong>
            </div>
            <p>{task.goal}</p>
            <small>{task.role} / {task.assignee ?? "unassigned"} / {task.id}</small>
            <div className="swarm-actions" role="group" aria-label={`Update ${task.title}`}>
              {swarmTaskStatuses.map((status) => (
                <button key={status} className="compact-action" onClick={() => updateTask(task, status)} disabled={pending || task.status === status} title={`Mark ${readableCode(status)}`} aria-label={`Mark ${task.title} ${readableCode(status)}`}>
                  <CheckCircle2 aria-hidden="true" />
                  <span>{readableCode(status)}</span>
                </button>
              ))}
            </div>
          </article>
        )) : (
          <div className="empty-mini" role="status">No swarm tasks</div>
        )}
      </section>
      <section className="swarm-form" aria-label="Claim swarm lock">
        <div className="inline-field">
          <select aria-label="Swarm lock task" value={lockTaskId} onChange={(event) => setLockTaskId(event.target.value)}>
            <option value="">No task</option>
            {tasks.map((task) => (
              <option key={task.id} value={task.id}>{task.title}</option>
            ))}
          </select>
          <input aria-label="Swarm lock holder" value={holder} onChange={(event) => setHolder(event.target.value)} placeholder="Holder" />
        </div>
        <input aria-label="Swarm lock resource" value={resource} onChange={(event) => setResource(event.target.value)} placeholder="/opt/spaceapp/path" />
        <input aria-label="Swarm lock reason" value={lockReason} onChange={(event) => setLockReason(event.target.value)} placeholder="Reason" />
        <button className="compact-action primary-action" onClick={claimLock} disabled={pending || !activeRoom || !resource.trim()} title="Claim swarm lock" aria-label="Claim swarm lock">
          <Lock aria-hidden="true" />
          <span>Claim lock</span>
        </button>
      </section>
      <section className="swarm-list" aria-label="Swarm locks">
        {locks.length ? locks.map((lock) => (
          <article key={lock.id} className="swarm-entry compact">
            <div className="swarm-entry-head">
              <span className={`status ${lock.status === "ACTIVE" ? "bad" : "muted"}`}>{readableCode(lock.status)}</span>
              <strong>{lock.resource}</strong>
            </div>
            <small>{lock.holder} / {lock.reason}</small>
            {lock.status === "ACTIVE" ? (
              <button className="compact-action" onClick={() => releaseLock(lock)} disabled={pending} title="Release swarm lock" aria-label={`Release ${lock.resource}`}>
                <CircleStop aria-hidden="true" />
                <span>Release</span>
              </button>
            ) : null}
          </article>
        )) : (
          <div className="empty-mini" role="status">No swarm locks</div>
        )}
      </section>
      <section className="swarm-form" aria-label="Post swarm message">
        <div className="inline-field">
          <select aria-label="Swarm message task" value={messageTaskId} onChange={(event) => setMessageTaskId(event.target.value)}>
            <option value="">Room mailbox</option>
            {tasks.map((task) => (
              <option key={task.id} value={task.id}>{task.title}</option>
            ))}
          </select>
          <select aria-label="Swarm message from role" value={fromRole} onChange={(event) => setFromRole(event.target.value as SwarmTaskRole)}>
            {swarmRoles.map((item) => (
              <option key={item} value={item}>{readableCode(item)}</option>
            ))}
          </select>
        </div>
        <select aria-label="Swarm message to role" value={toRole} onChange={(event) => setToRole(event.target.value as SwarmTaskRole | "")}>
          <option value="">Broadcast</option>
          {swarmRoles.map((item) => (
            <option key={item} value={item}>{readableCode(item)}</option>
          ))}
        </select>
        <textarea aria-label="Swarm message body" value={messageBody} onChange={(event) => setMessageBody(event.target.value)} placeholder="Message" rows={3} />
        <button className="compact-action primary-action" onClick={postMessage} disabled={pending || !activeRoom || !messageBody.trim()} title="Post swarm message" aria-label="Post swarm message">
          <Send aria-hidden="true" />
          <span>Post message</span>
        </button>
      </section>
      <section className="swarm-form" aria-label="Create swarm reconcile">
        <select aria-label="Swarm reconcile decision" value={decision} onChange={(event) => setDecision(event.target.value as SwarmReconcileDecision)}>
          {reconcileDecisions.map((item) => (
            <option key={item} value={item}>{readableCode(item)}</option>
          ))}
        </select>
        <input aria-label="Swarm reconcile summary" value={summary} onChange={(event) => setSummary(event.target.value)} placeholder="Summary" />
        <textarea aria-label="Swarm reconcile next steps" value={nextSteps} onChange={(event) => setNextSteps(event.target.value)} placeholder="Next steps" rows={2} />
        <button className="compact-action primary-action" onClick={reconcile} disabled={pending || !activeRoom || !selectedTaskIds.length || !summary.trim()} title="Create swarm reconcile" aria-label="Create swarm reconcile">
          <GitCompare aria-hidden="true" />
          <span>Reconcile {selectedTaskIds.length}</span>
        </button>
      </section>
      <section className="swarm-list" aria-label="Swarm mailbox and reconciles">
        {messages.slice(0, 4).map((message) => (
          <article key={message.id} className="swarm-entry compact">
            <div className="swarm-entry-head">
              <span className="status muted">{message.fromRole}</span>
              <strong>{message.toRole ?? "BROADCAST"}</strong>
            </div>
            <p>{message.body}</p>
          </article>
        ))}
        {reconciles.slice(0, 4).map((item) => (
          <article key={item.id} className="swarm-entry compact">
            <div className="swarm-entry-head">
              <span className={`status ${item.decision === "MERGED" ? "ok" : "bad"}`}>{readableCode(item.decision)}</span>
              <strong>{item.summary}</strong>
            </div>
            {item.nextSteps ? <p>{item.nextSteps}</p> : null}
            <small>{item.taskIds.length} reconciled tasks</small>
          </article>
        ))}
      </section>
    </div>
  );
}

function OperatorProgressBanner(props: BlueprintProgressProps) {
  const { completionPct, liveCount, progressItems, visibleCount, gatedItems, nextItem } = buildBlueprintProgressState(props);
  const storageBlocked = props.storageReadiness ? props.storageReadiness.status !== "VERIFIED" : props.storageWarning.trim().length > 0;
  const storageLabel = props.storageReadiness ? `Storage ${props.storageReadiness.status}` : "Storage gate";
  const storageDetail = props.storageReadiness
    ? `${formatBytes(props.storageReadiness.app.availableBytes)} free / root ${props.storageReadiness.root.usedPercent}% / dedicated ${
        props.storageReadiness.dedicatedAppVolume ? "yes" : "no"
      }`
    : "Dedicated /opt/spaceapp volume still blocks production-heavy launch";
  const primaryGate = gatedItems[0];

  return (
    <section className="operator-pulse" aria-label="Space build pulse">
      <div className="pulse-main">
        <span className="eyebrow">Live UI Marker</span>
        <h3>Space Build Pulse</h3>
        <p>New visible now: first-viewport progress banner for the Space Master Blueprint rollout.</p>
      </div>
      <div className="pulse-meter" aria-label="Blueprint live completion">
        <strong>{completionPct}% live</strong>
        <span>
          {liveCount}/{progressItems.length} slices active
        </span>
        <div className="pulse-bar" aria-hidden="true">
          <span style={{ width: `${completionPct}%` }} />
        </div>
      </div>
      <div className="pulse-facts" aria-label="Current Space state">
        <span>
          <strong>{visibleCount}</strong>
          visible surfaces
        </span>
        <span>
          <strong>{primaryGate?.label ?? "No active gate"}</strong>
          {primaryGate?.detail ?? "All required gates are currently clear"}
        </span>
        <span className={storageBlocked ? "pulse-warning" : ""}>
          <strong>{storageBlocked ? storageLabel : nextItem?.label ?? "Next slice"}</strong>
          {storageBlocked ? storageDetail : nextItem?.detail ?? "Backlog is empty"}
        </span>
      </div>
    </section>
  );
}

function BlueprintProgress(props: BlueprintProgressProps) {
  const { progressItems, liveCount, visibleCount, latestSmokeLabel } = buildBlueprintProgressState(props);
  const {
    latestSmoke,
    storageWarning
  } = props;

  return (
    <section className="blueprint-progress" aria-label="Blueprint progress">
      <header>
        <div>
          <span className="eyebrow">Master Blueprint</span>
          <h3>Blueprint Progress</h3>
        </div>
        <div className="blueprint-meters" aria-label="Blueprint counters">
          <Metric label="Visible surface" value={`${visibleCount}/${progressItems.length}`} tone="ok" />
          <Metric label="Live slices" value={`${liveCount}/${progressItems.length}`} tone="ok" />
          <Metric label="MCP smoke" value={latestSmokeLabel} tone={statusTone(latestSmoke?.status ?? "")} />
        </div>
      </header>
      <div className="latest-slice" role="status">
        <Sparkles aria-hidden="true" />
        <span>
          <strong>Latest visible slice</strong>
          <small>This progress board stays tucked into the dock until opened.</small>
        </span>
      </div>
      {storageWarning ? (
        <div className="storage-blocker" role="status">
          <CircleStop aria-hidden="true" />
          <span>
            <strong>Production storage blocker</strong>
            <small>{storageWarning}</small>
          </span>
        </div>
      ) : null}
      <div className="blueprint-grid">
        {progressItems.map((item) => (
          <article key={item.label} className="blueprint-cell">
            <span className={`status ${statusTone(item.status)}`}>{item.status}</span>
            <strong>{item.label}</strong>
            <small>{item.detail}</small>
          </article>
        ))}
      </div>
    </section>
  );
}

function ProgressDock(props: BlueprintProgressProps) {
  return (
    <div className="dock-panel progress-dock">
      <BlueprintProgress {...props} />
    </div>
  );
}

interface RuntimeStatusProps {
  readiness: ReadyzPayload | null;
  mcp: McpPayload | null;
  latestSmoke: McpDiscoverySmokeCheck | null;
  observability: ObservabilitySnapshot | null;
  workerReadiness: WorkerReadiness | null;
  storageReadiness: StorageReadiness | null;
}

interface HealthDockProps extends RuntimeStatusProps {
  providers: Provider[];
  models: Model[];
}

function HealthDock({
  readiness,
  mcp,
  latestSmoke,
  providers,
  models,
  observability,
  workerReadiness,
  storageReadiness
}: HealthDockProps) {
  const dependencies = readiness?.dependencies;
  const provider = providers[0] ?? null;
  const verifiedModelCount = models.filter((model) => model.status === "VERIFIED").length;
  const requestValue = observability
    ? `${observability.totals.requestCount} req / p95 ${formatDurationMs(observability.totals.p95Ms)}`
    : "Loading";
  const storageDetail = storageReadiness
    ? storageReadiness.statusReason
    : "Storage snapshot loading";
  const storageMeta = storageReadiness
    ? `${formatBytes(storageReadiness.app.availableBytes)} free / root ${storageReadiness.root.usedPercent}% / dedicated ${storageReadiness.dedicatedAppVolume ? "yes" : "no"}`
    : "Checking storage";
  const appVersion = useAppVersion();
  const versionDetail = appVersion?.athensTag
    ? `${appVersion.athensTag}`
    : appVersion?.shortCommit
      ? `commit ${appVersion.shortCommit}${appVersion.dirty ? " · dirty" : ""}`
      : "Version unavailable";
  const versionValue = appVersion?.appRelease ?? "Loading";

  return (
    <div className="dock-panel health-dock">
      <header className="settings-dock-title">
        <Activity aria-hidden="true" />
        <span>
          <h2>Space Health</h2>
          <small>Basic operating status.</small>
        </span>
      </header>
      <section className="health-grid" aria-label="Space health status">
        <HealthTile
          icon={ServerCog}
          label="Runtime"
          value={dependencies ? `${dependencies.runtimeStore} / Temporal ${dependencies.temporal}` : "Loading"}
          detail={dependencies ? `Worker ${dependencies.worker}` : "Runtime snapshot loading"}
          tone={readiness?.ok ? "ok" : "muted"}
        />
        <HealthTile
          icon={UserCheck}
          label="Worker"
          value={workerReadiness?.status ?? dependencies?.worker ?? "Loading"}
          detail={workerReadiness ? `${workerReadiness.pollerCount} pollers / ${workerReadiness.taskQueue}` : "Worker snapshot loading"}
          tone={statusTone(workerReadiness?.status ?? dependencies?.worker ?? "")}
        />
        <HealthTile
          icon={ServerCog}
          label="Provider"
          value={provider?.displayName ?? "No provider"}
          detail={provider ? `${provider.status} / ${verifiedModelCount}/${models.length} verified models` : "Provider catalog loading"}
          tone={statusTone(provider?.status ?? "")}
        />
        <HealthTile
          icon={HardDrive}
          label="Storage"
          value={storageReadiness?.status ?? "Loading"}
          detail={storageDetail}
          meta={storageMeta}
          tone={statusTone(storageReadiness?.status ?? "")}
        />
        <HealthTile
          icon={ShieldCheck}
          label="MCP"
          value={mcp?.gateway.status ?? "Loading"}
          detail={mcp ? `${mcp.gateway.serverCount} servers / ${mcp.gateway.toolCount} tools` : "MCP snapshot loading"}
          meta={latestSmoke?.code ? readableCode(latestSmoke.code) : "Smoke not run"}
          tone={statusTone(mcp?.gateway.status ?? latestSmoke?.status ?? "")}
        />
        <HealthTile
          icon={Activity}
          label="Requests"
          value={requestValue}
          detail={observability ? `${observability.totals.errorCount} errors` : "Observability snapshot loading"}
          tone={(observability?.totals.errorCount ?? 0) > 0 ? "bad" : observability ? "ok" : "muted"}
        />
        <HealthTile
          icon={GitCompare}
          label="Version"
          value={versionValue}
          detail={versionDetail}
          meta={
            appVersion?.updateAvailable && appVersion.githubLatest
              ? `Update available: ${appVersion.githubLatest}`
              : appVersion?.checkedAt
                ? "Up to date"
                : undefined
          }
          tone={appVersion?.updateAvailable ? "bad" : appVersion ? "ok" : "muted"}
        />
      </section>
    </div>
  );
}

function HealthTile({
  icon: Icon,
  label,
  value,
  detail,
  meta,
  tone
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  detail: string;
  meta?: string;
  tone: string;
}) {
  return (
    <article className="health-tile" aria-label={`${label} health`}>
      <div className="health-tile-top">
        <Icon aria-hidden="true" />
        <span className={`status ${tone}`}>{value}</span>
      </div>
      <strong>{label}</strong>
      <small>{detail}</small>
      {meta ? <small className="health-tile-meta">{meta}</small> : null}
    </article>
  );
}

function RuntimeDock(props: RuntimeStatusProps) {
  return (
    <div className="dock-panel runtime-dock">
      <RuntimeStrip {...props} />
    </div>
  );
}

function RuntimeStrip({
  readiness,
  mcp,
  latestSmoke,
  observability,
  workerReadiness,
  storageReadiness
}: RuntimeStatusProps) {
  const dependencies = readiness?.dependencies;
  const latestSmokeCode = latestSmoke?.code;
  return (
    <section className="runtime-strip" aria-label="Runtime status">
      <div className="runtime-item">
        <ServerCog aria-hidden="true" />
        <div>
          <span>Runtime</span>
          <strong>{dependencies ? `${dependencies.runtimeStore} / Temporal ${dependencies.temporal}` : "Loading"}</strong>
        </div>
      </div>
      <div className="runtime-item">
        <ShieldCheck aria-hidden="true" />
        <div>
          <span>MCP Gateway</span>
          <strong>{mcp ? `${mcp.gateway.status} / approval ${mcp.gateway.approvalMode}` : "Loading"}</strong>
        </div>
      </div>
      <div className="runtime-item">
        <Database aria-hidden="true" />
        <div>
          <span>Catalog</span>
          <strong>{mcp ? `${mcp.gateway.serverCount} servers / ${mcp.gateway.toolCount} tools` : "Loading"}</strong>
        </div>
      </div>
      <div className="runtime-item">
        <ServerCog aria-hidden="true" />
        <div>
          <span>Worker</span>
          <strong>
            {workerReadiness
              ? `${workerReadiness.status} / ${workerReadiness.pollerCount} pollers`
              : dependencies?.worker
                ? dependencies.worker
                : "Loading"}
          </strong>
          {workerReadiness ? <code className="raw-code">{workerReadiness.taskQueue}</code> : null}
        </div>
      </div>
      <div className="runtime-item">
        <Activity aria-hidden="true" />
        <div>
          <span>Observability</span>
          <strong>{observability ? `${observability.totals.requestCount} req / p95 ${formatDurationMs(observability.totals.p95Ms)}` : "Loading"}</strong>
        </div>
      </div>
      <div className="runtime-item">
        <HardDrive aria-hidden="true" />
        <div>
          <span>Storage</span>
          <strong>{storageReadiness ? `${storageReadiness.status} / ${formatBytes(storageReadiness.app.availableBytes)} free` : "Loading"}</strong>
          {storageReadiness ? (
            <code className="raw-code">
              root {storageReadiness.root.usedPercent}% / dedicated {storageReadiness.dedicatedAppVolume ? "yes" : "no"}
            </code>
          ) : null}
        </div>
      </div>
      <div className="runtime-item">
        <CircleStop aria-hidden="true" />
        <div>
          <span>Latest MCP Smoke</span>
          <strong>{latestSmokeCode ? readableCode(latestSmokeCode) : "No check yet"}</strong>
          {latestSmokeCode ? (
            <code className="raw-code" title={latestSmokeCode}>
              {latestSmokeCode}
            </code>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function formatDurationMs(value: number | null) {
  if (value === null) return "n/a";
  if (value < 10) return `${value.toFixed(1)}ms`;
  return `${Math.round(value)}ms`;
}

function formatBytes(value: number) {
  if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(1)}GB`;
  if (value >= 1024 * 1024) return `${Math.round(value / (1024 * 1024))}MB`;
  if (value >= 1024) return `${Math.round(value / 1024)}KB`;
  return `${value}B`;
}

function auditMetadataKeys(metadata: AuditEvent["metadata"]) {
  const keys = Object.keys(metadata ?? {});
  return keys.length ? `metadata: ${keys.slice(0, 6).join(", ")}${keys.length > 6 ? ", ..." : ""}` : "metadata: none";
}

function auditTarget(event: AuditEvent) {
  return `${event.targetType}${event.targetId ? ` / ${event.targetId}` : ""}`;
}

function modelCapabilities(model: Model) {
  const capabilities = [
    model.supportsTools ? "tools" : null,
    model.supportsVision ? "vision" : null,
    model.supportsRealtime ? "realtime" : null,
    model.supportsReasoning ? "reasoning" : null
  ].filter(Boolean);
  return capabilities.length ? capabilities.join(", ") : "no verified capabilities";
}

function AuditDock() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadAudit() {
    setPending(true);
    setError(null);
    try {
      const payload = await api.audit({ pageSize: 20 });
      setEvents(payload.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audit load failed");
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    void loadAudit();
  }, []);

  return (
    <div className="dock-panel event-dock">
      <h2>Audit Trail</h2>
      <section className="event-source" aria-label="Audit status">
        <div>
          <ServerCog aria-hidden="true" />
          <span>
            <strong>Admin audit log</strong>
            <small>Recent operator and system actions from canonical state.</small>
          </span>
        </div>
        <button className="compact-action" onClick={loadAudit} disabled={pending} title="Refresh audit trail" aria-label="Refresh audit trail">
          <RefreshCw aria-hidden="true" />
          <span>{pending ? "Loading" : "Refresh"}</span>
        </button>
      </section>
      <section className="event-feed" aria-label="Audit events">
        {events.length ? (
          events.map((event) => (
            <article key={event.id} className="event-entry">
              <div>
                <strong>{event.action}</strong>
                <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleTimeString()}</time>
              </div>
              <small>{auditTarget(event)}</small>
              <code className="raw-code" title={event.traceId}>
                {event.traceId}
              </code>
              <small>{auditMetadataKeys(event.metadata)}</small>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No audit events
          </div>
        )}
      </section>
      {error ? (
        <div className="validation-result bad" role="alert">
          <strong>AUDIT_ERROR</strong>
          <small>{error}</small>
        </div>
      ) : null}
    </div>
  );
}

function LaunchReadinessDock(props: BlueprintProgressProps) {
  const { progressItems, completionPct, liveCount } = buildBlueprintProgressState(props);
  const blockers = buildLaunchBlockers(props);
  const activeBlockers = blockers.filter((blocker) => blocker.severity !== "next");
  const hardBlockers = activeBlockers.filter((blocker) => blocker.severity === "hard");
  const launchPct = Math.max(0, Math.round(((progressItems.length - activeBlockers.length) / progressItems.length) * 100));
  const verifiedFoundations = progressItems.filter((item) => item.status === "LIVE").slice(0, 6);
  const launchStatus = activeBlockers.length ? "Production launch gated" : "Production launch clear";
  const [launchReadiness, setLaunchReadiness] = useState<LaunchReadiness | null>(null);
  const [readinessPending, setReadinessPending] = useState(false);
  const [readinessError, setReadinessError] = useState<string | null>(null);

  async function refreshLaunchReadiness() {
    setReadinessPending(true);
    setReadinessError(null);
    try {
      setLaunchReadiness(await api.launchReadiness());
    } catch (err) {
      setReadinessError(err instanceof Error ? err.message : "Launch readiness load failed");
    } finally {
      setReadinessPending(false);
    }
  }

  useEffect(() => {
    void refreshLaunchReadiness();
  }, []);

  const failedGoldenRequirements = launchReadiness?.requirements.filter((item) => item.status !== "PASS") ?? [];
  const shownGoldenRequirements = failedGoldenRequirements.length
    ? failedGoldenRequirements
    : launchReadiness?.requirements.slice(0, 6) ?? [];

  return (
    <div className="dock-panel launch-dock">
      <h2>Launch Readiness</h2>
      <section className="launch-summary" aria-label="Golden E2E readiness">
        <div className="mcp-execution-head">
          <div>
            <strong>Golden E2E readiness</strong>
            <span>{launchReadiness?.summary ?? "Canonical launch report loading from Space state."}</span>
          </div>
          <button
            className="compact-action"
            onClick={refreshLaunchReadiness}
            disabled={readinessPending}
            title="Refresh launch readiness"
            aria-label="Refresh launch readiness"
          >
            <RefreshCw aria-hidden="true" />
            <span>{readinessPending ? "Checking" : "Refresh"}</span>
          </button>
        </div>
        <div className="mcp-metrics">
          <Metric label="Status" value={launchReadiness?.status ?? "Loading"} tone={statusTone(launchReadiness?.status ?? "")} />
          <Metric label="Evidence" value={launchReadiness ? `${launchReadiness.passedCount}/${launchReadiness.totalCount}` : "0/0"} tone="ok" />
          <Metric label="Golden" value={launchReadiness ? `${launchReadiness.completionPct}%` : "0%"} tone={launchReadiness?.status === "READY" ? "ok" : "muted"} />
          <Metric label="Hard" value={String(launchReadiness?.hardBlockerCount ?? 0)} tone={(launchReadiness?.hardBlockerCount ?? 0) ? "bad" : "ok"} />
        </div>
        {readinessError ? (
          <div className="validation-result bad" role="alert">
            <strong>LAUNCH_READINESS_ERROR</strong>
            <small>{readinessError}</small>
          </div>
        ) : null}
        <div className="launch-blockers compact-list" aria-label="Golden E2E requirements">
          {shownGoldenRequirements.length ? (
            shownGoldenRequirements.map((requirement) => (
              <article key={requirement.id} className={`launch-blocker ${requirement.severity === "none" ? "next" : requirement.severity}`}>
                <div>
                  <span className={`status ${requirement.status === "PASS" ? "ok" : launchBlockerTone(requirement.severity === "none" ? "next" : requirement.severity)}`}>
                    {requirement.status}
                  </span>
                  <strong>{requirement.label}</strong>
                </div>
                <small>{requirement.message}</small>
              </article>
            ))
          ) : (
            <div className="empty-mini" role="status">
              Golden readiness loading
            </div>
          )}
        </div>
      </section>
      <section className="launch-summary" aria-label="Launch readiness summary">
        <div className="mcp-execution-head">
          <div>
            <strong>{launchStatus}</strong>
            <span>Live Space state, fail-closed gates and production blockers from current Space endpoints.</span>
          </div>
          <span className={`status ${activeBlockers.length ? "bad" : "ok"}`}>{activeBlockers.length ? "GATED" : "CLEAR"}</span>
        </div>
        <div className="mcp-metrics">
          <Metric label="Internal live" value={`${completionPct}%`} tone="ok" />
          <Metric label="Production gates" value={`${launchPct}%`} tone={activeBlockers.length ? "muted" : "ok"} />
          <Metric label="Live slices" value={`${liveCount}/${progressItems.length}`} tone="ok" />
          <Metric label="Hard blockers" value={String(hardBlockers.length)} tone={hardBlockers.length ? "bad" : "ok"} />
        </div>
      </section>

      <section className="storage-readiness" aria-label="Storage readiness">
        <div className="mcp-execution-head">
          <div>
            <strong>Storage readiness</strong>
            <span>{props.storageReadiness?.statusReason ?? "Storage snapshot loading"}</span>
          </div>
          <span className={`status ${statusTone(props.storageReadiness?.status ?? "")}`}>
            {props.storageReadiness?.status ?? "LOADING"}
          </span>
        </div>
        <div className="mcp-metrics">
          <Metric label="App free" value={formatBytes(props.storageReadiness?.app.availableBytes ?? 0)} tone={props.storageReadiness?.status === "VERIFIED" ? "ok" : "bad"} />
          <Metric label="Root used" value={`${props.storageReadiness?.root.usedPercent ?? 0}%`} tone={(props.storageReadiness?.root.usedPercent ?? 100) < 80 ? "ok" : "bad"} />
          <Metric label="Dedicated" value={props.storageReadiness?.dedicatedAppVolume ? "yes" : "no"} tone={props.storageReadiness?.dedicatedAppVolume ? "ok" : "bad"} />
          <Metric label="Minimum" value={formatBytes(props.storageReadiness?.minimumRecommendedFreeBytes ?? 0)} tone="muted" />
        </div>
      </section>

      <section className="launch-blockers" aria-label="Blocking gates">
        <h3>Blocking Gates</h3>
        {activeBlockers.length ? (
          activeBlockers.map((blocker) => (
            <article key={blocker.label} className={`launch-blocker ${blocker.severity}`}>
              <div>
                <span className={`status ${launchBlockerTone(blocker.severity)}`}>{blocker.severity.toUpperCase()}</span>
                <strong>{blocker.label}</strong>
              </div>
              <small>{blocker.detail}</small>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No active production blockers
          </div>
        )}
      </section>

      <section className="launch-foundations" aria-label="Verified foundations">
        <h3>Verified Foundations</h3>
        {verifiedFoundations.map((item) => (
          <article key={item.label} className="launch-foundation">
            <div>
              <CheckCircle2 aria-hidden="true" />
              <strong>{item.label}</strong>
            </div>
            <small>{item.detail}</small>
          </article>
        ))}
      </section>
    </div>
  );
}

function ObservabilityDock({
  snapshot,
  workerReadiness,
  onRefresh,
  onWorkerRefresh
}: {
  snapshot: ObservabilitySnapshot | null;
  workerReadiness: WorkerReadiness | null;
  onRefresh: (snapshot: ObservabilitySnapshot) => void;
  onWorkerRefresh: (readiness: WorkerReadiness) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refreshSnapshot() {
    setPending(true);
    setError(null);
    try {
      onRefresh(await api.observability());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Observability refresh failed");
    } finally {
      setPending(false);
    }
  }

  async function refreshWorker() {
    setPending(true);
    setError(null);
    try {
      onWorkerRefresh(await api.worker());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Worker readiness refresh failed");
    } finally {
      setPending(false);
    }
  }

  const endpoints = snapshot?.endpoints.slice(0, 8) ?? [];

  return (
    <div className="dock-panel observability-dock">
      <h2>Observability</h2>
      <section className="observability-status" aria-label="Observability status">
        <div className="mcp-execution-head">
          <div>
            <strong>Prometheus metrics live</strong>
            <span>{snapshot ? `Generated ${new Date(snapshot.generatedAt).toLocaleTimeString()}` : "Snapshot loading"}</span>
          </div>
          <button className="compact-action" onClick={refreshSnapshot} disabled={pending} title="Refresh observability" aria-label="Refresh observability">
            <RefreshCw aria-hidden="true" />
            <span>{pending ? "Refreshing" : "Refresh"}</span>
          </button>
        </div>
        <div className="mcp-metrics">
          <Metric label="Requests" value={String(snapshot?.totals.requestCount ?? 0)} tone="ok" />
          <Metric label="Errors" value={String(snapshot?.totals.errorCount ?? 0)} tone={(snapshot?.totals.errorCount ?? 0) > 0 ? "bad" : "ok"} />
          <Metric label="p95" value={formatDurationMs(snapshot?.totals.p95Ms ?? null)} tone="muted" />
          <Metric label="Uptime" value={`${snapshot?.runtime.uptimeSeconds ?? 0}s`} tone="muted" />
        </div>
        <div className="validation-result" role="status" aria-live="polite">
          <div>
            <span className="status ok">LIVE</span>
            <strong>/metrics scrape target</strong>
            <code className="raw-code">space_http_requests_total</code>
          </div>
          <small>No cookies, headers, request bodies, user ids or raw URLs are exported in metric labels.</small>
        </div>
      </section>
      <section className="observability-runtime" aria-label="Process runtime">
        <div className="mcp-metrics">
          <Metric label="RSS" value={formatBytes(snapshot?.runtime.memory.rssBytes ?? 0)} tone="muted" />
          <Metric label="Heap" value={formatBytes(snapshot?.runtime.memory.heapUsedBytes ?? 0)} tone="muted" />
          <Metric label="Node" value={snapshot?.runtime.nodeVersion ?? "loading"} tone="muted" />
          <Metric label="PID" value={String(snapshot?.runtime.pid ?? "-")} tone="muted" />
        </div>
      </section>
      <section className="observability-worker" aria-label="Temporal worker readiness">
        <div className="mcp-execution-head">
          <div>
            <strong>Temporal worker readiness</strong>
            <span>{workerReadiness?.statusReason ?? "Worker snapshot loading"}</span>
          </div>
          <button className="compact-action" onClick={refreshWorker} disabled={pending} title="Refresh worker readiness" aria-label="Refresh worker readiness">
            <RefreshCw aria-hidden="true" />
            <span>{pending ? "Checking" : "Worker"}</span>
          </button>
        </div>
        <div className="mcp-metrics">
          <Metric label="Status" value={workerReadiness?.status ?? "Loading"} tone={statusTone(workerReadiness?.status ?? "")} />
          <Metric label="Workflow" value={String(workerReadiness?.workflowPollerCount ?? 0)} tone={(workerReadiness?.workflowPollerCount ?? 0) > 0 ? "ok" : "bad"} />
          <Metric label="Activity" value={String(workerReadiness?.activityPollerCount ?? 0)} tone={(workerReadiness?.activityPollerCount ?? 0) > 0 ? "ok" : "bad"} />
          <Metric label="Queue" value={workerReadiness?.taskQueue ?? "loading"} tone="muted" />
        </div>
        <div className="validation-result" role="status" aria-live="polite">
          <div>
            <span className={`status ${statusTone(workerReadiness?.status ?? "")}`}>{workerReadiness?.status ?? "LOADING"}</span>
            <strong>{workerReadiness ? `${workerReadiness.address} / ${workerReadiness.namespace}` : "Temporal target loading"}</strong>
          </div>
          <small>
            {workerReadiness?.pollerIdentities.length
              ? workerReadiness.pollerIdentities.join(", ")
              : "No poller identity is currently visible for this task queue."}
          </small>
        </div>
      </section>
      <section className="observability-endpoints" aria-label="Endpoint metrics">
        <h3>Endpoint RED</h3>
        {endpoints.length ? (
          endpoints.map((endpoint) => (
            <article key={`${endpoint.method}:${endpoint.route}:${endpoint.statusClass}`} className="observability-row">
              <div>
                <span className={`status ${statusTone(endpoint.statusClass === "5xx" ? "ERROR" : "VERIFIED")}`}>{endpoint.statusClass}</span>
                <strong>
                  {endpoint.method} {endpoint.route}
                </strong>
              </div>
              <small>
                {endpoint.requestCount} requests / {endpoint.errorCount} errors / p95 {formatDurationMs(endpoint.durationMs.p95)}
              </small>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No endpoint samples yet
          </div>
        )}
      </section>
      {error ? (
        <div className="validation-result bad" role="alert">
          <strong>OBSERVABILITY_ERROR</strong>
          <small>{error}</small>
        </div>
      ) : null}
    </div>
  );
}

function ToolsDock({
  models,
  mcp,
  latestSmoke,
  codexAppServer,
  latestCodexHandshake,
  latestCodexTurnSmoke,
  onMcpSmoke,
  onMcpRefresh,
  onCodexHandshake,
  onCodexTurnSmoke
}: {
  models: Model[];
  mcp: McpPayload | null;
  latestSmoke: McpDiscoverySmokeCheck | null;
  codexAppServer: CodexAppServerStatus | null;
  latestCodexHandshake: CodexAppServerHandshakeCheck | null;
  latestCodexTurnSmoke: CodexAppServerTurnSmokeCheck | null;
  onMcpSmoke: (smoke: McpDiscoverySmokeCheck) => void;
  onMcpRefresh: (mcp: McpPayload) => void;
  onCodexHandshake: (check: CodexAppServerHandshakeCheck) => void;
  onCodexTurnSmoke: (check: CodexAppServerTurnSmokeCheck) => void;
}) {
  const [codexHandshakePending, setCodexHandshakePending] = useState(false);
  const [codexTurnSmokePending, setCodexTurnSmokePending] = useState(false);
  const [codexError, setCodexError] = useState<string | null>(null);
  const [mcpPending, setMcpPending] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpExecutionPendingToolId, setMcpExecutionPendingToolId] = useState<string | null>(null);
  const [mcpExecutionError, setMcpExecutionError] = useState<string | null>(null);
  const [mcpExecutionResult, setMcpExecutionResult] = useState<McpToolExecutionResult | null>(null);
  const [mcpApprovalReason, setMcpApprovalReason] = useState("Operator approved safe read-only smoke.");
  const latestSmokeCode = latestSmoke?.code ?? "MCP_DISCOVERY_NOT_RUN";
  const latestCodexHandshakeCode = latestCodexHandshake?.code ?? "CODEX_HANDSHAKE_NOT_RUN";
  const latestCodexTurnSmokeCode = latestCodexTurnSmoke?.code ?? "CODEX_TURN_SMOKE_NOT_RUN";
  const verifiedModelCount = models.filter((model) => model.status === "VERIFIED").length;

  async function runMcpSmoke() {
    setMcpPending(true);
    setMcpError(null);
    try {
      const smoke = await api.runMcpDiscoverySmoke();
      const refreshed = await api.mcp();
      onMcpSmoke(smoke);
      onMcpRefresh(refreshed);
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : "MCP discovery smoke failed");
    } finally {
      setMcpPending(false);
    }
  }

  async function runCodexHandshake() {
    setCodexHandshakePending(true);
    setCodexError(null);
    try {
      const check = await api.runCodexAppServerHandshake();
      onCodexHandshake(check);
    } catch (err) {
      setCodexError(err instanceof Error ? err.message : "Codex App Server handshake failed");
    } finally {
      setCodexHandshakePending(false);
    }
  }

  async function runCodexTurnSmoke() {
    setCodexTurnSmokePending(true);
    setCodexError(null);
    try {
      const check = await api.runCodexAppServerTurnSmoke();
      onCodexTurnSmoke(check);
    } catch (err) {
      setCodexError(err instanceof Error ? err.message : "Codex App Server turn smoke failed");
    } finally {
      setCodexTurnSmokePending(false);
    }
  }

  async function runMcpExecution(toolId: string) {
    setMcpExecutionPendingToolId(toolId);
    setMcpExecutionError(null);
    try {
      const approvalReason = mcpApprovalReason.trim();
      const result = await api.executeMcpTool({
        toolId,
        arguments: {},
        approvalReason: approvalReason.length ? approvalReason : undefined
      });
      setMcpExecutionResult(result);
    } catch (err) {
      setMcpExecutionError(err instanceof Error ? err.message : "MCP execution gate failed");
    } finally {
      setMcpExecutionPendingToolId(null);
    }
  }

  return (
    <div className="dock-panel">
      <h2>Tools</h2>
      <section className="model-registry" aria-label="Model registry">
        <div className="mcp-execution-head">
          <div>
            <strong>Model Registry</strong>
            <span>Provider-owned models stay empty or disabled until real credential smoke and model refresh pass.</span>
          </div>
          <span className={`status ${verifiedModelCount > 0 ? "ok" : "muted"}`}>{verifiedModelCount} verified</span>
        </div>
        <div className="mcp-metrics">
          <Metric label="Catalog" value={`${models.length} models`} tone={models.length ? "ok" : "muted"} />
          <Metric label="Verified" value={String(verifiedModelCount)} tone={verifiedModelCount ? "ok" : "muted"} />
        </div>
        {models.length ? (
          <div className="model-list">
            {models.map((model) => (
              <article key={model.id} className="model-row">
                <div>
                  <span className={`status ${statusTone(model.status)}`}>{model.status}</span>
                  <strong>{model.displayName}</strong>
                </div>
                <small>{model.providerId}</small>
                <small>
                  {model.contextWindow ? `${model.contextWindow.toLocaleString()} ctx` : "context n/a"} / {modelCapabilities(model)}
                </small>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-mini" role="status">
            No models loaded until a provider credential smoke passes.
          </div>
        )}
      </section>
      <section className="mcp-panel" aria-label="Codex App Server">
        <div className="mcp-panel-header">
          <div>
            <strong>Codex App Server</strong>
            <span>{codexAppServer?.statusReason ?? "Loading adapter status"}</span>
          </div>
          <span className={`status ${statusTone(codexAppServer?.status ?? "")}`}>{codexAppServer?.status ?? "LOADING"}</span>
        </div>
        <div className="mcp-metrics">
          <Metric label="Reason" value={codexAppServer?.reasonCode ?? "Loading"} tone={statusTone(codexAppServer?.status ?? "")} />
          <Metric label="Transport" value={codexAppServer?.transport ?? "Loading"} tone="muted" />
          <Metric label="Schemas" value={codexAppServer?.schemasGenerated ? "generated" : "missing"} tone={codexAppServer?.schemasGenerated ? "ok" : "muted"} />
          <Metric label="Socket" value={codexAppServer?.socketPath ? "unix" : "none"} tone="muted" />
        </div>
        <div className="mcp-execution-plane" aria-label="Codex App Server smoke gates">
          <div className="mcp-execution-head">
            <div>
              <strong>Adapter smoke gates</strong>
              <span>No Codex process is spawned unless this adapter is explicitly enabled and verified.</span>
            </div>
          </div>
          <button
            className="compact-action"
            onClick={runCodexHandshake}
            disabled={codexHandshakePending}
            title="Run Codex App Server handshake"
            aria-label="Run Codex App Server handshake"
          >
            <ShieldCheck aria-hidden="true" />
            <span>{codexHandshakePending ? "Checking" : "Handshake"}</span>
          </button>
          <button
            className="compact-action"
            onClick={runCodexTurnSmoke}
            disabled={codexTurnSmokePending}
            title="Run Codex App Server turn smoke"
            aria-label="Run Codex App Server turn smoke"
          >
            <CheckCircle2 aria-hidden="true" />
            <span>{codexTurnSmokePending ? "Checking" : "Turn smoke"}</span>
          </button>
        </div>
        <div className="validation-result" role="status" aria-live="polite">
          <div>
            <span className={`status ${statusTone(latestCodexHandshake?.status ?? "")}`}>{latestCodexHandshake?.status ?? "NO_CHECK"}</span>
            <strong>{latestCodexHandshakeCode}</strong>
            <code className="raw-code" title={latestCodexHandshake?.checkId ?? latestCodexHandshakeCode}>
              {latestCodexHandshake?.checkId ?? latestCodexHandshakeCode}
            </code>
          </div>
          <small>{latestCodexHandshake?.message ?? "Handshake smoke has not run in this view yet."}</small>
        </div>
        <div className="validation-result" role="status" aria-live="polite">
          <div>
            <span className={`status ${statusTone(latestCodexTurnSmoke?.status ?? "")}`}>{latestCodexTurnSmoke?.status ?? "NO_CHECK"}</span>
            <strong>{latestCodexTurnSmokeCode}</strong>
            <code className="raw-code" title={latestCodexTurnSmoke?.checkId ?? latestCodexTurnSmokeCode}>
              {latestCodexTurnSmoke?.checkId ?? latestCodexTurnSmokeCode}
            </code>
          </div>
          <small>{latestCodexTurnSmoke?.message ?? "Real turn smoke remains gated until the shared Codex App Server adapter is enabled."}</small>
        </div>
        {codexError ? (
          <div className="validation-result bad" role="alert">
            <strong>CODEX_APP_SERVER_ERROR</strong>
            <small>{codexError}</small>
          </div>
        ) : null}
      </section>
      <section className="mcp-panel" aria-label="MCP gateway">
        <div className="mcp-panel-header">
          <div>
            <strong>Space MCP Gateway</strong>
            <span>{mcp?.gateway.statusReason ?? "Loading gateway status"}</span>
          </div>
          <button
            className="compact-action"
            onClick={runMcpSmoke}
            disabled={mcpPending}
            title="Run MCP discovery smoke"
            aria-label="Run MCP discovery smoke"
          >
            <RefreshCw aria-hidden="true" />
            <span>{mcpPending ? "Checking" : "Smoke"}</span>
          </button>
        </div>
        <div className="mcp-metrics">
          <Metric label="Gateway" value={mcp?.gateway.status ?? "Loading"} tone={statusTone(mcp?.gateway.status ?? "")} />
          <Metric label="Approval" value={mcp?.gateway.approvalMode ?? "Loading"} tone="muted" />
          <Metric label="Servers" value={String(mcp?.gateway.serverCount ?? 0)} tone="muted" />
          <Metric label="Tools" value={String(mcp?.gateway.toolCount ?? 0)} tone="muted" />
        </div>
        <div className="mcp-execution-plane" aria-label="MCP execution gate">
          <div className="mcp-execution-head">
            <div>
              <strong>Execution gate</strong>
              <span>{mcpExecutionResult ? readableCode(mcpExecutionResult.code) : "No execution check in this view yet"}</span>
            </div>
            <button
              className="compact-action"
              onClick={() => runMcpExecution("mcp-gateway:execution-gate-smoke")}
              disabled={mcpExecutionPendingToolId !== null}
              title="Check MCP execution gate"
              aria-label="Check MCP execution gate"
            >
              <CheckCircle2 aria-hidden="true" />
              <span>{mcpExecutionPendingToolId === "mcp-gateway:execution-gate-smoke" ? "Checking" : "Gate"}</span>
            </button>
          </div>
          <label className="field-label" htmlFor="mcp-approval-reason">
            Approval reason
          </label>
          <input
            id="mcp-approval-reason"
            value={mcpApprovalReason}
            onChange={(event) => setMcpApprovalReason(event.target.value)}
            aria-label="MCP approval reason"
          />
          {mcpExecutionResult ? (
            <div className="validation-result" role="status" aria-live="polite">
              <div>
                <span className={`status ${statusTone(mcpExecutionResult.status)}`}>{mcpExecutionResult.status}</span>
                <strong>{readableCode(mcpExecutionResult.code)}</strong>
                <code className="raw-code" title={mcpExecutionResult.executionId}>
                  {mcpExecutionResult.executionId}
                </code>
              </div>
              <small>
                {mcpExecutionResult.message}
                {mcpExecutionResult.artifact ? ` Artifact ${mcpExecutionResult.artifact.id}` : ""}
              </small>
            </div>
          ) : null}
          {mcpExecutionError ? (
            <div className="validation-result bad" role="alert">
              <strong>MCP_EXECUTION_ERROR</strong>
              <small>{mcpExecutionError}</small>
            </div>
          ) : null}
        </div>
        <div className="validation-result" role="status" aria-live="polite">
          <div>
            <span className={`status ${statusTone(latestSmoke?.status ?? "")}`}>{latestSmoke?.status ?? "NO_CHECK"}</span>
            <strong>{readableCode(latestSmokeCode)}</strong>
            <code className="raw-code" title={latestSmokeCode}>
              {latestSmokeCode}
            </code>
          </div>
          <small>{latestSmoke?.message ?? "Live config has not produced a discovery smoke result in this session."}</small>
        </div>
        {mcp?.servers.map((server) => (
          <div key={server.id} className="dock-row mcp-row">
            <span>{server.displayName}</span>
            <span className={`status ${statusTone(server.status)}`}>{server.status}</span>
          </div>
        ))}
        {mcp?.tools.length ? (
          <div className="tool-list">
            {mcp.tools.map((tool) => (
              <div key={tool.id} className="tool-row">
                <strong>{tool.name}</strong>
                <span>{tool.riskLevel}</span>
                <span>{tool.approvalRequired ? "approval" : "allowlisted"}</span>
                <button
                  className="icon-action"
                  onClick={() => runMcpExecution(tool.id)}
                  disabled={mcpExecutionPendingToolId !== null}
                  title={`Execute ${tool.name}`}
                  aria-label={`Execute ${tool.name}`}
                >
                  <CheckCircle2 aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {mcpError ? (
          <div className="validation-result bad" role="alert">
            <strong>MCP_SMOKE_ERROR</strong>
            <small>{mcpError}</small>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function MemoryDock({
  activeRoom,
  latestSmoke,
  vectorReadiness,
  onSmoke
}: {
  activeRoom: Room | null;
  latestSmoke: MemoryEmbeddingSmokeCheck | null;
  vectorReadiness: MemoryVectorReadiness | null;
  onSmoke: (smoke: MemoryEmbeddingSmokeCheck) => void;
}) {
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [embeddingSmoke, setEmbeddingSmoke] = useState<MemoryEmbeddingSmokeCheck | null>(latestSmoke);
  const [query, setQuery] = useState("");
  const [searchMode, setSearchMode] = useState<MemorySearchMode>("keyword");
  const [searchStatus, setSearchStatus] = useState<MemorySearchStatus | null>(null);
  const [scope, setScope] = useState<MemoryEntry["scope"]>("ROOM");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [provenance, setProvenance] = useState("operator");
  const [pending, setPending] = useState(false);
  const [smokePending, setSmokePending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEmbeddingSmoke(latestSmoke);
  }, [latestSmoke]);

  async function loadMemory(nextQuery = query, nextMode = searchMode) {
    setError(null);
    if (scope === "ROOM" && !activeRoom) {
      setEntries([]);
      setSearchStatus(fallbackMemorySearchStatus(nextMode));
      return;
    }
    try {
      const payload = await api.memory({
        roomId: scope === "ROOM" ? activeRoom?.id ?? undefined : undefined,
        q: nextQuery || undefined,
        scope,
        searchMode: nextMode
      });
      setEntries(payload.data);
      setSearchStatus(payload.search);
    } catch (err) {
      setEntries([]);
      setSearchStatus(fallbackMemorySearchStatus(nextMode));
      setError(err instanceof Error ? err.message : "Memory load failed");
    }
  }

  useEffect(() => {
    void loadMemory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoom?.id, scope, searchMode]);

  async function saveMemory() {
    setPending(true);
    setError(null);
    try {
      const saved = await api.createMemory({
        scope,
        roomId: scope === "ROOM" ? activeRoom?.id ?? null : null,
        title,
        body,
        provenance
      });
      setEntries((current) => [saved, ...current.filter((entry) => entry.id !== saved.id)]);
      setTitle("");
      setBody("");
      setProvenance("operator");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Memory save failed");
    } finally {
      setPending(false);
    }
  }

  async function runEmbeddingSmoke() {
    setSmokePending(true);
    setError(null);
    try {
      const smoke = await api.runMemoryEmbeddingSmoke();
      setEmbeddingSmoke(smoke);
      onSmoke(smoke);
      await loadMemory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Embedding smoke failed");
    } finally {
      setSmokePending(false);
    }
  }

  const currentSearchStatus = searchStatus ?? fallbackMemorySearchStatus(searchMode);
  const semanticEmbeddingsReady = currentSearchStatus.semantic.status === "VERIFIED";
  const embeddingSmokeCode = embeddingSmoke?.code ?? "EMBEDDING_SMOKE_NOT_RUN";
  const embeddingRemediation = embeddingSmokeRemediation(embeddingSmoke);

  return (
    <div className="dock-panel memory-dock">
      <h2>Memory</h2>
      <section className="memory-search-plane" aria-label="Memory search status">
        <div>
          <Search aria-hidden="true" />
          <span>
            <strong>Keyword search active</strong>
            <small>{currentSearchStatus.keyword.statusReason}</small>
          </span>
          <em className={`status ${statusTone(currentSearchStatus.keyword.status)}`}>
            {currentSearchStatus.keyword.status}
          </em>
        </div>
        <div>
          <Database aria-hidden="true" />
          <span>
            <strong>{semanticEmbeddingsReady ? "Semantic embeddings active" : "Semantic embeddings disabled"}</strong>
            <small>{currentSearchStatus.semantic.statusReason}</small>
          </span>
          <em className={`status ${statusTone(currentSearchStatus.semantic.status)}`}>
            {currentSearchStatus.semantic.status}
          </em>
        </div>
      </section>
      <section className="embedding-smoke-panel" aria-label="Memory vector readiness">
        <div className="mcp-execution-head">
          <div>
            <strong>Vector readiness</strong>
            <span>{vectorReadiness ? readableCode(vectorReadiness.code) : "Vector readiness pending"}</span>
          </div>
          <em className={`status ${statusTone(vectorReadiness?.status ?? "")}`}>
            {vectorReadiness?.status ?? "PENDING"}
          </em>
        </div>
        <div className="mcp-metrics">
          <Metric label="pgvector" value={vectorReadiness?.extensionVersion ?? "none"} tone={vectorReadiness?.extensionInstalled ? "ok" : "muted"} />
          <Metric label="Column" value={vectorReadiness?.embeddingColumnReady ? "ready" : "missing"} tone={vectorReadiness?.embeddingColumnReady ? "ok" : "muted"} />
          <Metric label="Index" value={vectorReadiness?.vectorIndexReady ? "HNSW" : "missing"} tone={vectorReadiness?.vectorIndexReady ? "ok" : "muted"} />
          <Metric
            label="Dims"
            value={`${vectorReadiness?.embeddingDimensions ?? "?"}/${vectorReadiness?.expectedDimensions ?? 1536}`}
            tone={vectorReadiness?.embeddingDimensions === vectorReadiness?.expectedDimensions ? "ok" : "muted"}
          />
        </div>
        <div className="validation-result" role="status" aria-live="polite">
          <div>
            <span className={`status ${statusTone(vectorReadiness?.status ?? "")}`}>{vectorReadiness?.status ?? "PENDING"}</span>
            <strong>{vectorReadiness ? readableCode(vectorReadiness.code) : "Vector Readiness Pending"}</strong>
            <code className="raw-code" title={vectorReadiness?.code ?? "VECTOR_READINESS_PENDING"}>
              {vectorReadiness?.code ?? "VECTOR_READINESS_PENDING"}
            </code>
          </div>
          <small>{vectorReadiness?.message ?? "Vector storage readiness has not been checked yet."}</small>
        </div>
      </section>
      <section className="embedding-smoke-panel" aria-label="Memory embedding smoke">
        <div className="mcp-execution-head">
          <div>
            <strong>Embedding smoke gate</strong>
            <span>{embeddingSmoke ? readableCode(embeddingSmoke.code) : "No embedding smoke check yet"}</span>
          </div>
          <button
            className="compact-action"
            onClick={runEmbeddingSmoke}
            disabled={smokePending}
            title="Run embedding smoke"
            aria-label="Run embedding smoke"
          >
            <RefreshCw aria-hidden="true" />
            <span>{smokePending ? "Checking" : "Smoke"}</span>
          </button>
        </div>
        <div className="mcp-metrics">
          <Metric label="Smoke" value={embeddingSmoke?.status ?? "NO_CHECK"} tone={statusTone(embeddingSmoke?.status ?? "")} />
          <Metric
            label="Provider smoke"
            value={embeddingSmoke?.embeddingProviderReady ? "passed" : "gated"}
            tone={embeddingSmoke?.embeddingProviderReady ? "ok" : "muted"}
          />
          <Metric label="Provider" value={embeddingSmoke?.provider ?? "none"} tone="muted" />
          <Metric label="Model" value={embeddingSmoke?.model ?? "none"} tone="muted" />
          <Metric label="Dims" value={String(embeddingSmoke?.dimensions ?? 1536)} tone="muted" />
        </div>
        <div className="validation-result" role="status" aria-live="polite">
          <div>
            <span className={`status ${statusTone(embeddingSmoke?.status ?? "")}`}>{embeddingSmoke?.status ?? "NO_CHECK"}</span>
            <strong>{readableCode(embeddingSmokeCode)}</strong>
            <code className="raw-code" title={embeddingSmokeCode}>
              {embeddingSmokeCode}
            </code>
          </div>
          <small>{embeddingSmoke?.message ?? "Semantic memory stays disabled until pgvector and an embedding provider pass smoke."}</small>
          <small>OpenAI or Codex-LB provider smoke is available after dedicated key configuration.</small>
          {embeddingRemediation ? <small>{embeddingRemediation}</small> : null}
          {embeddingSmoke?.checkId ? <small>{embeddingSmoke.checkId}</small> : null}
        </div>
      </section>
      <section className="memory-controls" aria-label="Memory search">
        <div className="search-mode-toggle" role="group" aria-label="Memory search mode">
          <button
            className={searchMode === "keyword" ? "selected" : ""}
            type="button"
            aria-pressed={searchMode === "keyword"}
            onClick={() => setSearchMode("keyword")}
          >
            Keyword
          </button>
          <button
            className={searchMode === "semantic" ? "selected" : ""}
            type="button"
            aria-pressed={searchMode === "semantic"}
            onClick={() => setSearchMode("semantic")}
          >
            Semantic
          </button>
        </div>
        <div className="inline-field">
          <input
            aria-label="Search memory"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search memory"
          />
          <button className="compact-action" onClick={() => loadMemory()} title="Search memory" aria-label="Search memory">
            <RefreshCw aria-hidden="true" />
            <span>Search</span>
          </button>
        </div>
      </section>
      <section className="memory-form" aria-label="Save memory">
        <div className="inline-field">
          <select aria-label="Memory scope" value={scope} onChange={(event) => setScope(event.target.value as MemoryEntry["scope"])}>
            <option value="ROOM">Room</option>
            <option value="PROJECT">Project</option>
            <option value="SYSTEM">System</option>
          </select>
          <input
            aria-label="Memory provenance"
            value={provenance}
            onChange={(event) => setProvenance(event.target.value)}
            placeholder="Provenance"
          />
        </div>
        <input aria-label="Memory title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Title" />
        <textarea aria-label="Memory body" value={body} onChange={(event) => setBody(event.target.value)} placeholder="Body" rows={4} />
        <button
          className="compact-action primary-action"
          onClick={saveMemory}
          disabled={pending || !title.trim() || !body.trim() || !provenance.trim() || (scope === "ROOM" && !activeRoom)}
          title="Save memory"
          aria-label="Save memory"
        >
          <Plus aria-hidden="true" />
          <span>{pending ? "Saving" : "Save"}</span>
        </button>
      </section>
      {error ? (
        <div className="validation-result bad" role="alert">
          <strong>MEMORY_ERROR</strong>
          <small>{error}</small>
        </div>
      ) : null}
      <section className="memory-list" aria-label="Memory entries">
        {entries.length ? (
          entries.map((entry) => (
            <article key={entry.id} className="memory-entry">
              <div>
                <span className="status muted">{entry.scope}</span>
                <strong>{entry.title}</strong>
              </div>
              <p>{entry.body}</p>
              <small>{entry.provenance}</small>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No memory entries
          </div>
        )}
      </section>
    </div>
  );
}

function parseEvidenceIds(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[\s,]+/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

function appendEvidenceId(value: string, artifactId: string): string {
  return [...parseEvidenceIds(value), artifactId].filter((item, index, items) => items.indexOf(item) === index).join("\n");
}

function parseArtifactMetadata(value: string): Record<string, string> {
  return Object.fromEntries(
    value
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const separator = line.indexOf("=");
        if (separator === -1) return [line.slice(0, 120), "true"];
        return [line.slice(0, separator).trim().slice(0, 120), line.slice(separator + 1).trim()];
      })
      .filter(([key]) => Boolean(key))
  );
}

const artifactKinds: Artifact["kind"][] = [
  "SCREENSHOT",
  "DOM_SNAPSHOT",
  "CONSOLE_LOG",
  "NETWORK_LOG",
  "TRACE",
  "VIDEO",
  "PATCH",
  "TRANSCRIPT",
  "EXPORT"
];

const browserEvidenceViewports: BrowserEvidenceViewport[] = ["mobile", "tablet", "desktop", "wide", "ultrawide"];

function decisionTone(decision: ReviewDecision["decision"]) {
  if (decision === "SHIP") return "ok";
  if (decision === "BLOCK") return "bad";
  return "muted";
}

const reviewCheckStatuses: ReviewCheck["status"][] = ["PASS", "WARN", "FAIL", "SKIPPED", "RUNNING"];
const reviewDiffStatuses: ReviewDiffSummary["status"][] = ["MODIFIED", "ADDED", "DELETED", "RENAMED"];

function reviewCheckTone(status: ReviewCheck["status"]) {
  if (status === "PASS") return "ok";
  if (status === "FAIL") return "bad";
  return "muted";
}

function reviewGateTone(status: ReviewRoomState["gateStatus"]) {
  if (status === "PASS") return "ok";
  if (status === "FAIL") return "bad";
  return "muted";
}

function ReviewDock({ activeRoom }: { activeRoom: Room | null }) {
  const [decisions, setDecisions] = useState<ReviewDecision[]>([]);
  const [checks, setChecks] = useState<ReviewCheck[]>([]);
  const [diffs, setDiffs] = useState<ReviewDiffSummary[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [gateStatus, setGateStatus] = useState<ReviewRoomState["gateStatus"]>("EMPTY");
  const [gateReason, setGateReason] = useState("No review checks have been recorded for this room.");
  const [decision, setDecision] = useState<ReviewDecision["decision"]>("BLOCK");
  const [summary, setSummary] = useState("");
  const [rollbackNote, setRollbackNote] = useState("");
  const [evidenceIds, setEvidenceIds] = useState("");
  const [checkName, setCheckName] = useState("npm test");
  const [checkStatus, setCheckStatus] = useState<ReviewCheck["status"]>("PASS");
  const [checkCommand, setCheckCommand] = useState("npm test");
  const [checkSummary, setCheckSummary] = useState("");
  const [checkArtifactIds, setCheckArtifactIds] = useState("");
  const [checkMetadata, setCheckMetadata] = useState("source=operator");
  const [diffTitle, setDiffTitle] = useState("");
  const [diffFilePath, setDiffFilePath] = useState("");
  const [diffStatus, setDiffStatus] = useState<ReviewDiffSummary["status"]>("MODIFIED");
  const [diffAdditions, setDiffAdditions] = useState("0");
  const [diffDeletions, setDiffDeletions] = useState("0");
  const [diffPatchArtifactId, setDiffPatchArtifactId] = useState("");
  const [diffSummary, setDiffSummary] = useState("");
  const [artifactKind, setArtifactKind] = useState<Artifact["kind"]>("SCREENSHOT");
  const [artifactMimeType, setArtifactMimeType] = useState("image/png");
  const [artifactStorageUri, setArtifactStorageUri] = useState("");
  const [artifactSha256, setArtifactSha256] = useState("");
  const [artifactByteSize, setArtifactByteSize] = useState("0");
  const [artifactMetadata, setArtifactMetadata] = useState("source=operator");
  const [browserViewport, setBrowserViewport] = useState<BrowserEvidenceViewport>("desktop");
  const [pending, setPending] = useState(false);
  const [artifactPending, setArtifactPending] = useState(false);
  const [checkPending, setCheckPending] = useState(false);
  const [diffPending, setDiffPending] = useState(false);
  const [browserEvidencePending, setBrowserEvidencePending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadReviewState() {
    setError(null);
    if (!activeRoom) {
      setDecisions([]);
      setChecks([]);
      setDiffs([]);
      setArtifacts([]);
      setGateStatus("EMPTY");
      setGateReason("No room selected.");
      return;
    }
    try {
      const state = await api.reviewState({ roomId: activeRoom.id });
      setDecisions(state.decisions);
      setChecks(state.checks);
      setDiffs(state.diffs);
      setArtifacts(state.artifacts);
      setGateStatus(state.gateStatus);
      setGateReason(state.statusReason);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review load failed");
    }
  }

  useEffect(() => {
    void loadReviewState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoom?.id]);

  async function saveArtifact() {
    if (!activeRoom) return;
    setArtifactPending(true);
    setError(null);
    try {
      const saved = await api.createArtifact({
        roomId: activeRoom.id,
        kind: artifactKind,
        mimeType: artifactMimeType,
        storageUri: artifactStorageUri,
        sha256: artifactSha256,
        byteSize: Number(artifactByteSize || 0),
        metadata: parseArtifactMetadata(artifactMetadata)
      });
      setArtifacts((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      setEvidenceIds((current) => appendEvidenceId(current, saved.id));
      setArtifactStorageUri("");
      setArtifactSha256("");
      setArtifactByteSize("0");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Artifact registration failed");
    } finally {
      setArtifactPending(false);
    }
  }

  async function captureBrowserEvidence() {
    if (!activeRoom) return;
    setBrowserEvidencePending(true);
    setError(null);
    try {
      const capture = await api.captureBrowserEvidence({
        roomId: activeRoom.id,
        viewport: browserViewport
      });
      setArtifacts((current) => [
        ...capture.artifacts,
        ...current.filter((item) => !capture.artifacts.some((artifact) => artifact.id === item.id))
      ]);
      setEvidenceIds((current) => capture.artifacts.reduce((value, artifact) => appendEvidenceId(value, artifact.id), current));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Browser evidence capture failed");
    } finally {
      setBrowserEvidencePending(false);
    }
  }

  async function saveReview() {
    if (!activeRoom) return;
    setPending(true);
    setError(null);
    try {
      const saved = await api.createReview({
        roomId: activeRoom.id,
        decision,
        summary,
        rollbackNote,
        evidenceArtifactIds: parseEvidenceIds(evidenceIds)
      });
      setDecisions((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      setSummary("");
      setRollbackNote("");
      setEvidenceIds("");
      await loadReviewState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review decision failed");
    } finally {
      setPending(false);
    }
  }

  async function saveCheck() {
    if (!activeRoom) return;
    setCheckPending(true);
    setError(null);
    try {
      const saved = await api.createReviewCheck({
        roomId: activeRoom.id,
        reviewDecisionId: decisions[0]?.id ?? null,
        name: checkName,
        status: checkStatus,
        command: checkCommand.trim() || null,
        summary: checkSummary,
        artifactIds: parseEvidenceIds(checkArtifactIds),
        metadata: parseArtifactMetadata(checkMetadata)
      });
      setChecks((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      setCheckSummary("");
      setCheckArtifactIds("");
      await loadReviewState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review check failed");
    } finally {
      setCheckPending(false);
    }
  }

  async function saveDiff() {
    if (!activeRoom) return;
    setDiffPending(true);
    setError(null);
    try {
      const saved = await api.createReviewDiff({
        roomId: activeRoom.id,
        reviewDecisionId: decisions[0]?.id ?? null,
        title: diffTitle,
        filePath: diffFilePath,
        status: diffStatus,
        additions: Number(diffAdditions || 0),
        deletions: Number(diffDeletions || 0),
        patchArtifactId: diffPatchArtifactId.trim() || null,
        summary: diffSummary
      });
      setDiffs((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      setDiffTitle("");
      setDiffFilePath("");
      setDiffAdditions("0");
      setDiffDeletions("0");
      setDiffPatchArtifactId("");
      setDiffSummary("");
      await loadReviewState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review diff failed");
    } finally {
      setDiffPending(false);
    }
  }

  const canSaveArtifact =
    Boolean(activeRoom) &&
    artifactStorageUri.trim().length > 0 &&
    /^[a-f0-9]{64}$/.test(artifactSha256.trim()) &&
    Number.isFinite(Number(artifactByteSize)) &&
    Number(artifactByteSize) >= 0;
  const canSaveCheck = Boolean(activeRoom) && checkName.trim().length > 0 && checkSummary.trim().length > 0;
  const canSaveDiff = Boolean(activeRoom) && diffTitle.trim().length > 0 && diffFilePath.trim().length > 0;

  return (
    <div className="dock-panel review-dock">
      <h2>Review</h2>
      <section className="review-gate" aria-label="Review gate status">
        <CheckCircle2 aria-hidden="true" />
        <span>
          <strong>Ship/block gate active</strong>
          <small>Operator decisions are persisted, audited, and room-scoped.</small>
        </span>
      </section>
      <section className="review-aggregation" aria-label="Review aggregation status">
        <div>
          <span className={`status ${reviewGateTone(gateStatus)}`}>{readableCode(gateStatus)}</span>
          <strong>Checks and diffs ledger</strong>
          <small>{gateReason}</small>
        </div>
        <div className="review-aggregation-grid">
          <Metric label="Checks" value={String(checks.length)} tone={checks.some((item) => item.status === "FAIL") ? "bad" : checks.length ? "ok" : "muted"} />
          <Metric label="Diffs" value={String(diffs.length)} tone={diffs.length ? "ok" : "muted"} />
        </div>
      </section>
      <section className="browser-evidence-panel" aria-label="Browser evidence smoke">
        <div>
          <Eye aria-hidden="true" />
          <span>
            <strong>Browser evidence smoke</strong>
            <small>Internal Space capture creates screenshot, DOM, console and network artifacts.</small>
          </span>
        </div>
        <div className="inline-field">
          <select
            aria-label="Browser evidence viewport"
            value={browserViewport}
            onChange={(event) => setBrowserViewport(event.target.value as BrowserEvidenceViewport)}
          >
            {browserEvidenceViewports.map((viewport) => (
              <option key={viewport} value={viewport}>
                {readableCode(viewport)}
              </option>
            ))}
          </select>
          <button
            className="compact-action primary-action"
            onClick={captureBrowserEvidence}
            disabled={!activeRoom || browserEvidencePending}
            title="Capture browser evidence"
            aria-label="Capture browser evidence"
          >
            <Eye aria-hidden="true" />
            <span>{browserEvidencePending ? "Capturing" : "Capture"}</span>
          </button>
        </div>
      </section>
      <section className="artifact-form" aria-label="Register evidence artifact">
        <div className="inline-field">
          <select aria-label="Artifact kind" value={artifactKind} onChange={(event) => setArtifactKind(event.target.value as Artifact["kind"])}>
            {artifactKinds.map((kind) => (
              <option key={kind} value={kind}>
                {readableCode(kind)}
              </option>
            ))}
          </select>
          <input
            aria-label="Artifact MIME type"
            value={artifactMimeType}
            onChange={(event) => setArtifactMimeType(event.target.value)}
            placeholder="image/png"
          />
        </div>
        <input
          aria-label="Artifact storage URI"
          value={artifactStorageUri}
          onChange={(event) => setArtifactStorageUri(event.target.value)}
          placeholder="cas://sha256/..."
        />
        <div className="inline-field">
          <input
            aria-label="Artifact SHA256"
            value={artifactSha256}
            onChange={(event) => setArtifactSha256(event.target.value)}
            placeholder="64 hex sha256"
          />
          <input
            aria-label="Artifact byte size"
            value={artifactByteSize}
            onChange={(event) => setArtifactByteSize(event.target.value)}
            inputMode="numeric"
            placeholder="0"
          />
        </div>
        <textarea
          aria-label="Artifact metadata"
          value={artifactMetadata}
          onChange={(event) => setArtifactMetadata(event.target.value)}
          placeholder="viewport=1440x900"
          rows={2}
        />
        <button
          className="compact-action primary-action"
          onClick={saveArtifact}
          disabled={artifactPending || !canSaveArtifact}
          title="Register evidence artifact"
          aria-label="Register evidence artifact"
        >
          <Plus aria-hidden="true" />
          <span>{artifactPending ? "Registering" : "Register artifact"}</span>
        </button>
      </section>
      <section className="artifact-list" aria-label="Evidence artifacts">
        {artifacts.length ? (
          artifacts.map((artifact) => (
            <article key={artifact.id} className="artifact-entry">
              <div>
                <span className="status ok">{readableCode(artifact.kind)}</span>
                <strong>{artifact.id}</strong>
              </div>
              <small>{artifact.storageUri}</small>
              <div className="artifact-entry-footer">
                <small>{artifact.byteSize.toLocaleString()} bytes</small>
                <button
                  className="compact-action"
                  onClick={() => setEvidenceIds((current) => appendEvidenceId(current, artifact.id))}
                  title="Use artifact in review"
                  aria-label={`Use ${artifact.id} in review`}
                >
                  <Plus aria-hidden="true" />
                  <span>Use</span>
                </button>
              </div>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No evidence artifacts
          </div>
        )}
      </section>
      <section className="review-form" aria-label="Record review check">
        <div className="inline-field">
          <select aria-label="Review check status" value={checkStatus} onChange={(event) => setCheckStatus(event.target.value as ReviewCheck["status"])}>
            {reviewCheckStatuses.map((status) => (
              <option key={status} value={status}>
                {readableCode(status)}
              </option>
            ))}
          </select>
          <input aria-label="Review check name" value={checkName} onChange={(event) => setCheckName(event.target.value)} placeholder="npm test" />
        </div>
        <input aria-label="Review check command" value={checkCommand} onChange={(event) => setCheckCommand(event.target.value)} placeholder="npm test" />
        <textarea
          aria-label="Review check summary"
          value={checkSummary}
          onChange={(event) => setCheckSummary(event.target.value)}
          placeholder="Check summary"
          rows={2}
        />
        <input
          aria-label="Review check artifact IDs"
          value={checkArtifactIds}
          onChange={(event) => setCheckArtifactIds(event.target.value)}
          placeholder="artifact:id values"
        />
        <textarea
          aria-label="Review check metadata"
          value={checkMetadata}
          onChange={(event) => setCheckMetadata(event.target.value)}
          placeholder="suite=unit"
          rows={2}
        />
        <button
          className="compact-action primary-action"
          onClick={saveCheck}
          disabled={checkPending || !canSaveCheck}
          title="Record review check"
          aria-label="Record review check"
        >
          <CheckCircle2 aria-hidden="true" />
          <span>{checkPending ? "Recording" : "Record check"}</span>
        </button>
      </section>
      <section className="review-list" aria-label="Review checks">
        {checks.length ? (
          checks.slice(0, 6).map((item) => (
            <article key={item.id} className="review-entry">
              <div>
                <span className={`status ${reviewCheckTone(item.status)}`}>{readableCode(item.status)}</span>
                <strong>{item.name}</strong>
              </div>
              <p>{item.summary}</p>
              <small>{item.artifactIds.length} artifacts / {item.command ?? "no command"}</small>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No review checks
          </div>
        )}
      </section>
      <section className="review-form" aria-label="Record review diff">
        <div className="inline-field">
          <select aria-label="Review diff status" value={diffStatus} onChange={(event) => setDiffStatus(event.target.value as ReviewDiffSummary["status"])}>
            {reviewDiffStatuses.map((status) => (
              <option key={status} value={status}>
                {readableCode(status)}
              </option>
            ))}
          </select>
          <input aria-label="Review diff title" value={diffTitle} onChange={(event) => setDiffTitle(event.target.value)} placeholder="UI changes" />
        </div>
        <input aria-label="Review diff file path" value={diffFilePath} onChange={(event) => setDiffFilePath(event.target.value)} placeholder="apps/web/src/App.tsx" />
        <div className="inline-field">
          <input aria-label="Review diff additions" value={diffAdditions} onChange={(event) => setDiffAdditions(event.target.value)} inputMode="numeric" placeholder="0" />
          <input aria-label="Review diff deletions" value={diffDeletions} onChange={(event) => setDiffDeletions(event.target.value)} inputMode="numeric" placeholder="0" />
        </div>
        <input
          aria-label="Review diff patch artifact ID"
          value={diffPatchArtifactId}
          onChange={(event) => setDiffPatchArtifactId(event.target.value)}
          placeholder="artifact:patch"
        />
        <textarea
          aria-label="Review diff summary"
          value={diffSummary}
          onChange={(event) => setDiffSummary(event.target.value)}
          placeholder="Diff summary"
          rows={2}
        />
        <button
          className="compact-action primary-action"
          onClick={saveDiff}
          disabled={diffPending || !canSaveDiff}
          title="Record review diff"
          aria-label="Record review diff"
        >
          <GitCompare aria-hidden="true" />
          <span>{diffPending ? "Recording" : "Record diff"}</span>
        </button>
      </section>
      <section className="review-list" aria-label="Review diffs">
        {diffs.length ? (
          diffs.slice(0, 6).map((item) => (
            <article key={item.id} className="review-entry">
              <div>
                <span className="status muted">{readableCode(item.status)}</span>
                <strong>{item.title}</strong>
              </div>
              <p>{item.filePath}</p>
              <small>+{item.additions.toLocaleString()} / -{item.deletions.toLocaleString()} / {item.patchArtifactId ?? "no patch artifact"}</small>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No review diffs
          </div>
        )}
      </section>
      <section className="review-form" aria-label="Create review decision">
        <select aria-label="Review decision" value={decision} onChange={(event) => setDecision(event.target.value as ReviewDecision["decision"])}>
          <option value="BLOCK">Block</option>
          <option value="NEEDS_HUMAN">Needs human</option>
          <option value="SHIP">Ship</option>
        </select>
        <textarea
          aria-label="Review summary"
          value={summary}
          onChange={(event) => setSummary(event.target.value)}
          placeholder="Summary"
          rows={3}
        />
        <input
          aria-label="Evidence artifact IDs"
          value={evidenceIds}
          onChange={(event) => setEvidenceIds(event.target.value)}
          placeholder="artifact:id values"
        />
        <textarea
          aria-label="Rollback note"
          value={rollbackNote}
          onChange={(event) => setRollbackNote(event.target.value)}
          placeholder="Rollback note"
          rows={2}
        />
        <button
          className="compact-action primary-action"
          onClick={saveReview}
          disabled={pending || !activeRoom || !summary.trim()}
          title="Record review decision"
          aria-label="Record review decision"
        >
          <Plus aria-hidden="true" />
          <span>{pending ? "Recording" : "Record"}</span>
        </button>
      </section>
      {error ? (
        <div className="validation-result bad" role="alert">
          <strong>REVIEW_ERROR</strong>
          <small>{error}</small>
        </div>
      ) : null}
      <section className="review-list" aria-label="Review decisions">
        {decisions.length ? (
          decisions.map((item) => (
            <article key={item.id} className="review-entry">
              <div>
                <span className={`status ${decisionTone(item.decision)}`}>{readableCode(item.decision)}</span>
                <strong>{item.summary}</strong>
              </div>
              {item.rollbackNote ? <p>{item.rollbackNote}</p> : null}
              <small>{item.evidenceArtifactIds.length} evidence artifacts</small>
            </article>
          ))
        ) : (
          <div className="empty-mini" role="status">
            No review decisions
          </div>
        )}
      </section>
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong className={`status ${tone}`}>{value}</strong>
    </div>
  );
}

function DockPanel({ title, text }: { title: string; text: string }) {
  return (
    <div className="dock-panel">
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}
