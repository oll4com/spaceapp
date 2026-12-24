import { browserReconnectDelayMs } from "./browser-reconnect.js";
import { CopilotBrowserControlHint } from "../copilot-kit/browser-control-hint.js";
import { usePanePolling } from "../../use-pane-polling.js";
import { useGoogleAccountSignIn } from "./useGoogleAccountSignIn.js";
import { useBrowserAudio } from "./useBrowserAudio.js";
import { useBrowserPaneAudible } from "./browser-audio-gate.js";
import { resolveBrowserAddress } from "./browser-address.js";
import { roomPaneLimit } from "../../pane-runtime-availability.js";
import { accountEntryForProfile, accountNeedsSignIn, effectiveAccountId, googleSignInTarget as accountSignInTarget, privatePaneProfileId, type YouTubeAccounts as GoogleAccounts } from "./youtube-accounts.js";
import { avatarHue, GoogleAccountMenuItems, selectedAccountSummary } from "./GoogleAccountMenuItems.js";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  Bug,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  CircleStop,
  Globe2,
  Keyboard,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  RectangleHorizontal,
  MoreHorizontal,
  MousePointer2,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Route,
  DockExpand,
  Send,
  Smartphone,
  Square,
  Tablet,
  Trash2,
  UserCheck,
  Users,
  Video,
  X
} from "../ui-theme/app-icons.js";
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent
} from "react";
import {
  browserStreamWebSocketServerMessageSchema,
  panesTowardCap,
  type Artifact,
  type BrowserFrame,
  type BrowserSessionViewport,
  type Pane,
  type PaneBrowserSessionResponse
} from "@space/contracts";
import {
  api,
  type BrowserCaptureJobPayload,
  type BrowserCaptureSegmentListPayload,
  type BrowserCaptureTimelinePayload,
  type BrowserControlLeasePayload,
  type BrowserDiagnosticsPayload,
  type BrowserInputPayload,
  type BrowserPageListPayload,
  type BrowserPageSummaryPayload,
  type BrowserRecordingManifestPayload,
  type BrowserStatusPayload,
  type BrowserStreamMode
} from "../../api.js";
import { browserGateway, getSpaceRuntime } from "../../runtime/SpaceRuntime.js";
import { useDismissibleToolbarLayer, usePersistentIconToolbar, type IconToolbarAction } from "../../icon-toolbar.js";
import { recordLifecycleDebugEvent } from "../../lifecycle-debug.js";
import {
  migrateModernToolbarPreference,
  modernPaneToolbarStorageKeys,
  type UiTheme
} from "../../ui-theme.js";
import { BrowserCanvas, type BrowserCanvasHandle, type BrowserCanvasInput } from "./BrowserCanvas.js";
import { browserKeyboardInputs } from "../osk-keyboard/pane-keyboard-input.js";
import { useBrowserSelectOverlay } from "./BrowserSelectOverlay.js";
import { useAutoDismiss } from "../../use-auto-dismiss.js";
import {
  BROWSER_CONTROL_IDLE_RELEASE_MS,
  BROWSER_PANE_ACCOUNT_SELECTED_EVENT,
  BROWSER_PANE_ACTION_EVENT,
  MARKETING_BOOKMARKS_CHANGED_EVENT,
  parseBrowserPaneActionDetail,
  publishBrowserPaneControl,
  registerBrowserPaneEventTarget
} from "./events.js";
import type { BrowserPaneKeyboardInput } from "./events.js";
import { BrowserLiveStatus } from "./BrowserLiveStatus.js";
import { BookmarksTab } from "../marketing-copilot-pane/BookmarksTab.js";
import { serverModuleOn } from "../pane-visibility/server-modules.js";
import { BrowserRouteMenu } from "./BrowserRouteMenu.js";
import { relativeTime } from "../job-apply-pane/QueueTab.js";
import { requestNousFocus } from "../nous-focus/nous-focus-events.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { BrowserPasskeyBridge } from "./BrowserPasskeyBridge.js";

// shortcut: widths measured with a 6.5rem account email so the address keeps the 160px the browser proofs require
// (public-host F6); measure the toolbar's overflow instead if icons are added.
const NARROW_TOOLBAR_WIDTH = 780; // below: no globe; Back/Forward/Reload, the bookmark star, route, Paste, device and focus move to the menu, the account name is a short chip
import { isUnavailableV2Feature, loadSharedBrowserStatus } from "./browser-status.js";

export {
  BROWSER_PANE_ACTION_EVENT,
  parseBrowserPaneActionDetail,
  type BrowserPaneAction,
  type BrowserPaneActionDetail
} from "./events.js";

interface BrowserPaneProps {
  isVisible?: boolean;
  mobile?: boolean;
  pane: Pane;
  agentNumber: number;
  observerOnly?: boolean;
  uiTheme?: UiTheme;
}

type BrowserFrameMessage =
  | { type: "ready"; paneId: string; sessionId: string }
  | { type: "frame"; frame: BrowserFrame }
  | { type: "status"; status: string; statusReason?: string | null }
  | { type: "error"; code: string; message: string };

const defaultViewport: BrowserSessionViewport = "desktop";
const NARROW_START_WIDTH = 520;
const BROWSER_TOOLBAR_HIDDEN_ACTIONS_STORAGE_KEY = "space.browserToolbar.hiddenActionIds";
const BROWSER_TOOLBAR_ACTION_ORDER_STORAGE_KEY = "space.browserToolbar.actionOrder";

const recordingDurationOptions = [
  { label: "10s", milliseconds: 10_000 },
  { label: "30s", milliseconds: 30_000 },
  { label: "1m", milliseconds: 60_000 },
  { label: "5m", milliseconds: 300_000 },
  { label: "30m", milliseconds: 1_800_000 }
] as const;

type BrowserDebugTab = "console" | "network" | "timeline" | "artifacts" | "agents";
type BrowserSessionV2 = PaneBrowserSessionResponse["session"];

const streamModeOptions: Array<{ id: BrowserStreamMode; label: string }> = [
  { id: "AUTO", label: "Auto" },
  { id: "SILENT", label: "Silent" },
  { id: "PREVIEW", label: "Preview" },
  { id: "INTERACTIVE", label: "Interactive" },
  { id: "REALTIME", label: "Live" }
];

const emptyDiagnostics: BrowserDiagnosticsPayload = { sessionId: "browser:pending", events: [] };
/** A tab moved to a new pane in another Google account; that pane opens it there when it mounts. */
const accountTabMoves = new Map<string, { profileId: string; url: string | null }>();

function metadataText(metadata: Record<string, unknown>, key: string, fallback = "-"): string {
  const value = metadata[key];
  return typeof value === "string" || typeof value === "number" ? String(value) : fallback;
}

const viewportOptions: Array<{ id: BrowserSessionViewport; Icon: typeof Monitor }> = [
  { id: "desktop", Icon: Monitor },
  { id: "tablet", Icon: Tablet },
  { id: "mobile", Icon: Smartphone },
  { id: "wide", Icon: RectangleHorizontal }
];

const viewportSizes: Record<BrowserSessionViewport, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 834, height: 1112 },
  mobile: { width: 390, height: 844 },
  wide: { width: 1280, height: 720 }
};

const browserInputAckTimeoutMs = 2_000;

interface PendingBrowserInputAck {
  motion: boolean;
  sentAt: number;
  timeoutId: number;
}

function displayUrl(response: PaneBrowserSessionResponse | null): string {
  const value = response?.session.currentUrl ?? response?.session.targetUrl ?? "";
  return value === "about:blank" ? "" : value;
}

function isBrowserFrameMessage(value: unknown): value is BrowserFrameMessage {
  return typeof value === "object" && value !== null && "type" in value;
}

/** HTTP fallback queue: a move replaces the waiting move of the same kind, wheel deltas add up within the contract's limit. */
export function queueBrowserHttpInput(queue: BrowserInputPayload[], input: BrowserInputPayload): void {
  const last = queue.at(-1);
  const sameKind = last && last.type === input.type && "eventType" in last && "eventType" in input
    && last.eventType === input.eventType && last.leaseId === input.leaseId && last.modifiers === input.modifiers;
  if (sameKind && input.type === "TOUCH" && input.eventType === "touchMove") { queue[queue.length - 1] = input; return; }
  if (sameKind && last.type === "POINTER" && input.type === "POINTER") {
    if (input.eventType === "mouseMoved") { queue[queue.length - 1] = input; return; }
    const deltaX = (last.deltaX ?? 0) + (input.deltaX ?? 0);
    const deltaY = (last.deltaY ?? 0) + (input.deltaY ?? 0);
    if (input.eventType === "mouseWheel" && Math.abs(deltaX) <= 10000 && Math.abs(deltaY) <= 10000) {
      queue[queue.length - 1] = { ...input, deltaX, deltaY };
      return;
    }
  }
  queue.push(input);
}

function scrollPaneIntoView(element: HTMLElement | null) {
  if (typeof element?.scrollIntoView !== "function") return;
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function BrowserPane({ pane, agentNumber, observerOnly = false, uiTheme = "classic", isVisible = true, mobile = false }: BrowserPaneProps) {
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;
  // Callbacks outlive the render that made them, so `t` reads the language through a ref.
  const t = (text: string, vars?: Record<string, string | number>) => uiText(languageRef.current, text, vars);
  const reconnectMessage = () => t("Browser frame stream disconnected; reconnecting.");
  // The session's status as the runtime indicator's accessible name; the values stay the API's.
  const sessionStatusWord = (value: string) => ({ STARTING: t("STARTING"), READY: t("READY"), NAVIGATING: t("NAVIGATING"), ERROR: t("ERROR"), CLOSED: t("CLOSED") } as Record<string, string>)[value] ?? value;
  // A viewport's name for its button and menu entry ("Tablet view"); the ids stay the API's.
  const viewName = (id: BrowserSessionViewport) => ({ desktop: t("PC view"), tablet: t("Tablet view"), mobile: t("Mobile view"), wide: t("Wide view") })[id];
  // Capture job words as the debugger lists them; the values stay the API's.
  const captureJobWord = (value: string) => ({ SCREENSHOT: t("SCREENSHOT"), RECORDING: t("RECORDING"), QUEUED: t("QUEUED"), RUNNING: t("RUNNING"), COMPLETED: t("COMPLETED"), FAILED: t("FAILED"), CANCELLED: t("CANCELLED") } as Record<string, string>)[value] ?? value;
  // A capture job's status as a verb, so the notice reads right for a screenshot and for a recording.
  const captureStatusWord = (status: string) => ({ QUEUED: t("queued"), RUNNING: t("running"), COMPLETED: t("completed"), FAILED: t("failed"), CANCELLED: t("cancelled") } as Record<string, string>)[status] ?? status.toLowerCase();
  const [status, setStatus] = useState<BrowserStatusPayload | null>(null);
  const [response, setResponse] = useState<PaneBrowserSessionResponse | null>(null);
  const [frame, setFrame] = useState<BrowserFrame | null>(null);
  const browserSelect = useBrowserSelectOverlay({ paneId: pane.id, sendInput: (input) => void sendCanvasInput(input), onFrame: (next) => appendFrame(next) });
  const [url, setUrl] = useState("");
  const [handoff, setHandoff] = useState(false);
  const copilotControlHint = useContext(CopilotBrowserControlHint);
  const browserControlLabel = copilotControlHint
    ? handoff ? t("Return to agent") : copilotControlHint.reason ? t("Take control: {reason}", { reason: copilotControlHint.reason }) : t("Take control")
    : handoff ? t("Release browser control") : t("Join browser session");
  const [browserAgent, setBrowserAgent] = useState<BrowserPageListPayload["agent"]>(null);
  const [googleAccounts, setGoogleAccounts] = useState<GoogleAccounts | null>(null);
  const [googleAccountMenuOpen, setGoogleAccountMenuOpen] = useState(false);
  const googleAccountPickerRef = useRef<HTMLDivElement | null>(null);
  const googleAccountButtonRef = useRef<HTMLButtonElement | null>(null);
  const [googleSignInTarget, setGoogleSignInTarget] = useState<string | null>(null);
  const [tabMenu, setTabMenu] = useState<{ page: BrowserPageSummaryPayload; x: number; y: number } | null>(null);
  const tabMenuRef = useRef<HTMLDivElement | null>(null);
  const [controlLease, setControlLease] = useState<BrowserControlLeasePayload | null>(null);
  const [streamMode, setStreamMode] = useState<BrowserStreamMode>("AUTO");
  const [blankTabRequested, setBlankTabRequested] = useState(false);
  const [pages, setPages] = useState<BrowserPageSummaryPayload[]>([]);
  const emptyBrowser = !blankTabRequested && pages.length === 1 && pages[0]?.url === "about:blank";
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const activeTab = pages.find((page) => activePageId ? page.pageId === activePageId : page.isActive);
  // A Browser Host with per-tab accounts reports `account` on every tab (null: the pane's account).
  const tabAccounts = pane.mode !== "FREELANCE_COPILOT" && pages.length > 0 && pages.every((page) => page.account !== undefined);
  // The menu shows (and changes) the account of the tab in view once the pane has more than one tab or that tab has its own.
  const tabScoped = tabAccounts && Boolean(activeTab) && (pages.length > 1 || Boolean(activeTab?.account));
  const menuAccounts = googleAccounts && activeTab?.account
    ? { ...googleAccounts, selectedProfileId: activeTab.account.profileId, effectiveProfileId: activeTab.account.profileId } : googleAccounts;
  const googleAccountSummary = menuAccounts ? selectedAccountSummary(menuAccounts, t) : null;
  const tabAccountLabel = (account: NonNullable<BrowserPageSummaryPayload["account"]>) =>
    account.label ?? (googleAccounts ? accountEntryForProfile(googleAccounts, account.profileId, t)?.title : undefined) ?? t("Other account");
  const pageListRef = useRef<BrowserPageListPayload | null>(null);
  const pageSessionIdRef = useRef<string | null>(null);
  const pageRequestRef = useRef(0);
  const pageFlightRef = useRef<{ sessionId: string | null; request: number; promise: Promise<BrowserPageListPayload | null> } | null>(null);
  const pageMutationRef = useRef(false);
  const [canvasHistoryLength, setCanvasHistoryLength] = useState(0);
  const [selectedFrameIndex, setSelectedFrameIndex] = useState<number | null>(null);
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugTab, setDebugTab] = useState<BrowserDebugTab>("console");
  const [diagnostics, setDiagnostics] = useState<BrowserDiagnosticsPayload>(emptyDiagnostics);
  const [diagnosticsPending, setDiagnosticsPending] = useState(false);
  const [diagnosticsLive, setDiagnosticsLive] = useState(true);
  const [diagnosticsFilter, setDiagnosticsFilter] = useState("");
  const diagnosticsLoadingRef = useRef(false);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  const [captureJobs, setCaptureJobs] = useState<BrowserCaptureJobPayload[]>([]);
  const [recordingControlsOpen, setRecordingControlsOpen] = useState(false);
  const [recordingDurationMs, setRecordingDurationMs] = useState(60_000);
  const [recordingActionPending, setRecordingActionPending] = useState(false);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [artifactsPending, setArtifactsPending] = useState(false);
  const [selectedRecordingJobId, setSelectedRecordingJobId] = useState<string | null>(null);
  const [loadedRecordingManifest, setLoadedRecordingManifest] = useState<{
    artifactId: string;
    payload: BrowserRecordingManifestPayload;
  } | null>(null);
  const [recordingManifestPendingId, setRecordingManifestPendingId] = useState<string | null>(null);
  const [recordingManifestFailedId, setRecordingManifestFailedId] = useState<string | null>(null);
  const [recordingTimeline, setRecordingTimeline] = useState<{ jobId: string; payload: BrowserCaptureTimelinePayload } | null>(null);
  const [recordingSegments, setRecordingSegments] = useState<{ jobId: string; payload: BrowserCaptureSegmentListPayload } | null>(null);
  const [recordingTimelinePending, setRecordingTimelinePending] = useState(false);
  const [persistedRecordingFrame, setPersistedRecordingFrame] = useState(0);
  const [focusMode, setFocusMode] = useState(false);
  // Start compact until the pane has been measured so its address stays usable
  // during the first paint in narrow rooms and after a page reload.
  const [toolbarWidth, setToolbarWidth] = useState(() => typeof ResizeObserver === "undefined" ? 1000 : 0);
  const [fitPane, setFitPane] = useState(false);
  const [streamDimensions, setStreamDimensions] = useState<{ width: number; height: number } | null>(null);
  const frameShellRef = useRef<HTMLDivElement | null>(null);
  const resizeBusyRef = useRef(false);
  const streamedViewportRef = useRef<{ width: number; height: number } | undefined>(undefined);
  const [textInput, setTextInput] = useState("");
  const [textInputOpen, setTextInputOpen] = useState(false);
  // Design Mode (goal e803 gap #4): armed = the next click reads the element instead of reaching the page; swallow = drop that click's release.
  const pickRef = useRef<"off" | "armed" | "swallow">("off");
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<{ selector: string; html: string; htmlChars: number; prompt: string } | null>(null);
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [routeOpen, setRouteOpen] = useState(false);
  const [viewportMenuOpen, setViewportMenuOpen] = useState(false);
  const [bookmarkUrls, setBookmarkUrls] = useState<ReadonlySet<string>>(() => new Set());
  // The bookmark routes come with the Marketing Copilot module; without it every bookmark control could only fail.
  const bookmarksOn = serverModuleOn("marketing-copilot");
  // Reloaded when the Bookmarks list closes too: a bookmark deleted there frees the page's star.
  useEffect(() => {
    if (observerOnly || bookmarksOpen || !bookmarksOn) return;
    let live = true;
    const load = () => void api.marketingBookmarks().then(({ bookmarks }) => { if (live) setBookmarkUrls(new Set(bookmarks.map((bookmark) => bookmark.url))); }).catch(() => undefined);
    load();
    window.addEventListener(MARKETING_BOOKMARKS_CHANGED_EVENT, load);
    return () => { live = false; window.removeEventListener(MARKETING_BOOKMARKS_CHANGED_EVENT, load); };
  }, [observerOnly, bookmarksOpen, bookmarksOn]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useAutoDismiss(error, setError);
  useAutoDismiss(captureNotice, setCaptureNotice);
  const canvasRef = useRef<BrowserCanvasHandle | null>(null);
  const paneRef = useRef<HTMLElement | null>(null);
  const urlDraftRef = useRef<string | null>(null);
  const browserToolbarRef = useRef<HTMLDivElement | null>(null);
  const handoffInputRef = useRef<HTMLInputElement | null>(null);
  const persistedRecordingVideoRef = useRef<HTMLVideoElement | null>(null);
  const controlLeaseRef = useRef<BrowserControlLeasePayload | null>(null);
  const latestControlLeaseRef = useRef<BrowserControlLeasePayload | null>(null);
  const lastOperatorInputAtRef = useRef(Date.now());
  // Operator 2026-10-27: during a sign-in, code or CAPTCHA handoff (the server says so), being on the pane is not idle: the tab
  // shown, the pane in view and focused or maximized; idle counts once they leave it.
  const presenceHoldRef = useRef(false);
  const onPaneRef = useRef<() => boolean>(() => false);
  onPaneRef.current = () => document.visibilityState === "visible" && isVisible && !pane.isMinimized
    && (pane.isMaximized || Boolean(paneRef.current?.contains(document.activeElement)));
  const releaseControlRef = useRef<() => Promise<void>>(async () => undefined);
  const controlAcquirePromiseRef = useRef<Promise<BrowserControlLeasePayload | null> | null>(null);
  const legacyControlRef = useRef(false);
  const legacyPointerDownRef = useRef<{ x: number; y: number; button: string } | null>(null);
  const browserStreamSocketRef = useRef<WebSocket | null>(null);
  const browserStreamAttemptedSessionsRef = useRef(new Set<string>());
  const browserInputSequenceRef = useRef(0);
  const pendingBrowserInputAcksRef = useRef(new Map<string, PendingBrowserInputAck>());
  // The click-to-Live switch reconnects the stream, so it waits for the click's acks (a reconnect dropped them, stable 21/12).
  const liveAfterAcksRef = useRef<(() => void) | null>(null);
  const coalescedBrowserInputRef = useRef<BrowserInputPayload | null>(null);
  const coalescedBrowserInputFrameRef = useRef<number | null>(null);
  const httpBrowserInputRef = useRef<{ busy: boolean; queue: BrowserInputPayload[] }>({ busy: false, queue: [] });

  useEffect(() => {
    const paneElement = paneRef.current;
    if (!paneElement || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const bounds = paneElement.getBoundingClientRect();
      const toolbarBottom = paneElement.querySelector(".browser-pane-toolbar")?.getBoundingClientRect().bottom ?? bounds.top + 74;
      setToolbarWidth(Math.round(bounds.width));
      paneElement.style.setProperty("--browser-pane-width", `${bounds.width}px`);
      paneElement.style.setProperty("--browser-menu-height", `${Math.max(64, bounds.bottom - toolbarBottom - 10)}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(paneElement);
    const toolbarElement = paneElement.querySelector(".browser-pane-toolbar");
    if (toolbarElement) observer.observe(toolbarElement);
    measure();
    return () => observer.disconnect();
  }, []);
  const compactToolbar = toolbarWidth < 1000;
  const narrowToolbar = toolbarWidth < NARROW_TOOLBAR_WIDTH;
  const session = (response?.session as BrowserSessionV2 | undefined) ?? null;
  const sessionStatusRef = useRef(session?.status);
  sessionStatusRef.current = session?.status;
  const audible = useBrowserPaneAudible(paneRef, isVisible);
  const { audioState, resumeAudio } = useBrowserAudio(pane.id, session?.sessionId, audible && !observerOnly && session?.status !== "CLOSED");
  // A new session in a pane narrower than NARROW_START_WIDTH starts in the mobile view: 1440x900 would show at about a quarter of its size.
  const startViewport = (): BrowserSessionViewport => {
    const width = paneRef.current?.getBoundingClientRect().width ?? 0;
    return mobile || (width > 0 && width < NARROW_START_WIDTH) ? "mobile" : defaultViewport;
  };
  const viewport = session?.viewport ?? startViewport();
  const viewBeforePhoneRef = useRef<{ viewport: BrowserSessionViewport; dimensions?: { width: number; height: number } } | null>(null);
  const activeFrame = frame ?? response?.frame ?? null;
  const statusText = session?.statusReason ?? status?.statusReason ?? t("Browser session");
  const canUseSession = Boolean(session && status?.enabled);
  const stopped = !session || session.status === "CLOSED" || session.status === "ERROR";
  const pasteDisabled = observerOnly || !session || session.status === "CLOSED" || pending;
  const activeRecordingJob = captureJobs.find(
    (job) => job.options.kind === "RECORDING" && (job.status === "QUEUED" || job.status === "RUNNING")
  ) ?? null;
  const recording = Boolean(activeRecordingJob);
  const persistedRecordings = useMemo(() => artifacts.flatMap((videoArtifact) => {
    const jobId = typeof videoArtifact.metadata.browserCaptureJobId === "string"
      ? videoArtifact.metadata.browserCaptureJobId
      : null;
    const filename = typeof videoArtifact.metadata.filename === "string" ? videoArtifact.metadata.filename : null;
    if (
      videoArtifact.kind !== "VIDEO" ||
      videoArtifact.mimeType !== "video/webm" ||
      !jobId ||
      (filename !== null && filename !== "recording.webm")
    ) return [];
    const manifestArtifact = artifacts.find((candidate) =>
      candidate.kind === "EXPORT" &&
      candidate.mimeType === "application/json" &&
      candidate.metadata.browserCaptureJobId === jobId
    ) ?? null;
    return [{ jobId, videoArtifact, manifestArtifact }];
  }), [artifacts]);
  const selectedPersistedRecording = persistedRecordings.find((recordingItem) => recordingItem.jobId === selectedRecordingJobId)
    ?? persistedRecordings[0]
    ?? null;
  const recordingManifest = selectedPersistedRecording?.manifestArtifact && loadedRecordingManifest?.artifactId === selectedPersistedRecording.manifestArtifact.id
    ? loadedRecordingManifest.payload
    : null;
  const persistedTimeline = selectedPersistedRecording && recordingTimeline?.jobId === selectedPersistedRecording.jobId
    ? recordingTimeline.payload
    : null;
  const persistedSegments = selectedPersistedRecording && recordingSegments?.jobId === selectedPersistedRecording.jobId
    ? recordingSegments.payload.segments
    : [];
  const persistedFrameCount = persistedTimeline?.frames.length ?? recordingManifest?.frameCount ?? 0;
  const timelineEvents = persistedTimeline?.events ?? diagnostics.events;

  function appendFrame(nextFrame: BrowserFrame | null) {
    if (!nextFrame) return;
    setFrame(nextFrame);
    setSelectedFrameIndex(null);
  }

  function updateBrowserStreamTelemetry(state: string, input: { fps?: number; mode?: string } = {}) {
    const element = paneRef.current;
    if (!element) return;
    element.dataset.browserStreamState = state;
    if (input.fps !== undefined) element.dataset.browserStreamFps = String(input.fps);
    if (input.mode !== undefined) element.dataset.browserStreamMode = input.mode;
  }

  function updateBrowserInputTelemetry(lastAck?: "ok" | "failed" | "timeout") {
    const element = paneRef.current;
    if (!element) return;
    element.dataset.browserInputPending = String(pendingBrowserInputAcksRef.current.size);
    element.dataset.browserInputPeakPending = String(Math.max(Number(element.dataset.browserInputPeakPending ?? 0), pendingBrowserInputAcksRef.current.size));
    if (lastAck) element.dataset.browserInputLastAck = lastAck;
  }

  function runLiveAfterAcks() {
    const live = liveAfterAcksRef.current;
    if (!live || pendingBrowserInputAcksRef.current.size > 0) return;
    liveAfterAcksRef.current = null;
    live();
  }

  function clearPendingBrowserInputAcks(lastAck?: "timeout") {
    for (const pendingAck of pendingBrowserInputAcksRef.current.values()) {
      window.clearTimeout(pendingAck.timeoutId);
    }
    pendingBrowserInputAcksRef.current.clear();
    updateBrowserInputTelemetry(lastAck);
    // A closed socket switches now; a stopped or unmounted browser drops the switch.
    if (lastAck) runLiveAfterAcks();
    else liveAfterAcksRef.current = null;
  }

  function sendBrowserInputNow(input: BrowserInputPayload): boolean {
    const socket = browserStreamSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    browserInputSequenceRef.current += 1;
    const requestId = `browser-input:${Date.now().toString(36)}:${browserInputSequenceRef.current.toString(36)}`;
    const sentAt = performance.now();
    const timeoutId = window.setTimeout(() => {
      const pendingAck = pendingBrowserInputAcksRef.current.get(requestId);
      if (!pendingAck) return;
      pendingBrowserInputAcksRef.current.delete(requestId);
      updateBrowserInputTelemetry("timeout");
      if (pendingAck.motion) flushCoalescedBrowserInput();
      runLiveAfterAcks();
    }, browserInputAckTimeoutMs);
    pendingBrowserInputAcksRef.current.set(requestId, { sentAt, timeoutId, motion: (input.type === "POINTER" && (input.eventType === "mouseMoved" || input.eventType === "mouseWheel")) || (input.type === "TOUCH" && input.eventType === "touchMove") });
    updateBrowserInputTelemetry();
    try {
      socket.send(JSON.stringify({ type: "input", requestId, input }));
      return true;
    } catch {
      window.clearTimeout(timeoutId);
      pendingBrowserInputAcksRef.current.delete(requestId);
      updateBrowserInputTelemetry();
      return false;
    }
  }

  function flushCoalescedBrowserInput(): void {
    if (coalescedBrowserInputFrameRef.current !== null) {
      window.cancelAnimationFrame(coalescedBrowserInputFrameRef.current);
      coalescedBrowserInputFrameRef.current = null;
    }
    const pendingInput = coalescedBrowserInputRef.current;
    coalescedBrowserInputRef.current = null;
    if (pendingInput) sendBrowserInputNow(pendingInput);
  }

  function discardCoalescedBrowserInput(): void {
    if (coalescedBrowserInputFrameRef.current !== null) {
      window.cancelAnimationFrame(coalescedBrowserInputFrameRef.current);
      coalescedBrowserInputFrameRef.current = null;
    }
    coalescedBrowserInputRef.current = null;
  }

  function sendRealtimeBrowserInput(input: BrowserInputPayload): boolean {
    const socket = browserStreamSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    const coalescible =
      (input.type === "POINTER" && (input.eventType === "mouseMoved" || input.eventType === "mouseWheel")) ||
      (input.type === "TOUCH" && input.eventType === "touchMove");
    if (!coalescible) {
      flushCoalescedBrowserInput();
      return sendBrowserInputNow(input);
    }
    const previous = coalescedBrowserInputRef.current;
    if (previous) {
      const sameKind = previous.type === input.type && "eventType" in previous && "eventType" in input && previous.eventType === input.eventType && previous.leaseId === input.leaseId;
      if (sameKind && previous.type === "POINTER" && input.type === "POINTER" && input.eventType === "mouseWheel" && previous.modifiers === input.modifiers) {
        const deltaX = (previous.deltaX ?? 0) + (input.deltaX ?? 0);
        const deltaY = (previous.deltaY ?? 0) + (input.deltaY ?? 0);
        // Preserve distance, modifiers and ordering. Split only at the wire
        // contract's limit; never replace wheel deltas with the last event.
        if (Math.abs(deltaX) <= 10000 && Math.abs(deltaY) <= 10000) input = { ...input, deltaX, deltaY };
        else flushCoalescedBrowserInput();
      } else if (!sameKind || (previous.type === "POINTER" && input.type === "POINTER" && previous.modifiers !== input.modifiers)) flushCoalescedBrowserInput();
    }
    coalescedBrowserInputRef.current = input;
    if (coalescedBrowserInputFrameRef.current === null) {
      coalescedBrowserInputFrameRef.current = window.requestAnimationFrame(() => {
        coalescedBrowserInputFrameRef.current = null;
        const pendingInput = coalescedBrowserInputRef.current;
        coalescedBrowserInputRef.current = null;
        if (pendingInput) {
          if ([...pendingBrowserInputAcksRef.current.values()].some((ack) => ack.motion)) coalescedBrowserInputRef.current = pendingInput;
          else sendBrowserInputNow(pendingInput);
        }
      });
    }
    return true;
  }

  function syntheticPage(nextSession: BrowserSessionV2): BrowserPageSummaryPayload[] {
    if (nextSession.status === "CLOSED") return [];
    if (nextSession.pages !== undefined) return nextSession.pages;
    return [
      {
        pageId: nextSession.activePageId ?? `legacy:${nextSession.sessionId}`,
        kind: "PAGE",
        title: nextSession.title ?? t("Browser"),
        url: nextSession.currentUrl ?? nextSession.targetUrl,
        isActive: true,
        openerPageId: null,
        canGoBack: false,
        canGoForward: false
      }
    ];
  }

  useEffect(() => {
    const jobId = selectedPersistedRecording?.jobId ?? null;
    if (!jobId) {
      setRecordingTimeline(null);
      setRecordingSegments(null);
      setRecordingTimelinePending(false);
      return;
    }
    let cancelled = false;
    setRecordingTimelinePending(true);
    Promise.all([
      api.browserCaptureTimeline(pane.id, jobId),
      api.browserCaptureSegments(pane.id, jobId)
    ]).then(([timeline, segments]) => {
      if (cancelled) return;
      setRecordingTimeline({ jobId, payload: timeline });
      setRecordingSegments({ jobId, payload: segments });
      setPersistedRecordingFrame(0);
    }).catch(() => {
      if (cancelled) return;
      setRecordingTimeline(null);
      setRecordingSegments(null);
    }).finally(() => {
      if (!cancelled) setRecordingTimelinePending(false);
    });
    return () => { cancelled = true; };
  }, [pane.id, selectedPersistedRecording?.jobId]);

  useEffect(() => {
    recordLifecycleDebugEvent({
      type: "component_mounted",
      scope: "BrowserPane",
      detail: `pane=${pane.title}`,
      paneId: pane.id,
      paneMode: pane.mode
    });
    return () => {
      recordLifecycleDebugEvent({
        type: "component_unmounted",
        scope: "BrowserPane",
        detail: `pane=${pane.title}`,
        paneId: pane.id,
        paneMode: pane.mode
      });
    };
  }, [pane.id, pane.mode, pane.title]);

  function applyResponse(next: PaneBrowserSessionResponse) {
    const nextSession = next.session as BrowserSessionV2;
    if (pageSessionIdRef.current !== nextSession.sessionId || nextSession.status === "CLOSED") {
      pageSessionIdRef.current = nextSession.sessionId;
      pageListRef.current = null;
      pageRequestRef.current += 1;
    }
    // Session snapshots can predate a tab mutation or a Chrome restore. Once
    // available, only the page-list endpoint owns the tab strip's identities.
    const knownPages = pageListRef.current;
    setResponse(knownPages ? { ...next, session: { ...nextSession, pages: knownPages.pages, activePageId: knownPages.activePageId } } : next);
    if (nextSession.status === "CLOSED") setFrame(null);
    else appendFrame(next.frame);
    if (urlDraftRef.current === null) setUrl(nextSession.status === "CLOSED" ? "" : displayUrl(next));
    setStreamMode(nextSession.streamMode ?? "AUTO");
    const nextPages = knownPages?.pages ?? syntheticPage(nextSession);
    setPages(nextPages);
    setActivePageId(knownPages ? knownPages.activePageId : nextSession.activePageId ?? nextPages.find((page) => page.isActive)?.pageId ?? nextPages[0]?.pageId ?? null);
    if (nextSession.status !== "CLOSED") void loadPages();
  }

  function loadPages(): Promise<BrowserPageListPayload | null> {
    const sessionId = pageSessionIdRef.current;
    const pending = pageFlightRef.current;
    if (pending?.sessionId === sessionId && pending.request === pageRequestRef.current) return pending.promise;
    const request = ++pageRequestRef.current;
    const promise = api.browserPages(pane.id).then((next) => {
      if (request !== pageRequestRef.current || sessionId !== pageSessionIdRef.current) return null;
      if (next.sessionId !== sessionId) {
        if (sessionId) void followServerSession(sessionId);
        return null;
      }
      applyPagePayload(next);
      return next;
    }).catch(() => {
      // The held session may be gone (stopped, replaced, lost by the Browser Host): read the server's instead of retrying it forever.
      if (sessionId && request === pageRequestRef.current && sessionId === pageSessionIdRef.current) void followServerSession(sessionId);
      return null;
    }).finally(() => {
      if (pageFlightRef.current?.promise === promise) pageFlightRef.current = null;
    });
    pageFlightRef.current = { sessionId, request, promise };
    return promise;
  }

  usePanePolling(async () => {
    if (!pageMutationRef.current) await loadPages();
  }, 5000, isVisible && !pane.isMinimized && Boolean(session && session.status !== "CLOSED"), false);

  // An agent can replace this browser (another Google account) or start it again after it closed: the view follows the
  // server's session instead of keeping the old one's "No open tabs" (2026-10-22). Reads only; never starts Chrome.
  // A view whose own start failed holds no session at all (503 browser limit after the Browser Host restart, 4/11 Sentry
  // billing pane): it follows the session an agent starts later instead of staying "Offline".
  async function followServerSession(heldSessionId: string | null) {
    const next = await api.browserSession(pane.id).catch(() => null);
    if (!next || pageSessionIdRef.current !== heldSessionId) return;
    // The same session closed on the server (an agent or the reaper stopped it): show it closed, not a live view that never streams.
    if (next.session.sessionId === heldSessionId && (next.session.status !== "CLOSED" || sessionStatusRef.current === "CLOSED")) return;
    if (!heldSessionId && (next.session.status === "CLOSED" || next.session.status === "ERROR")) return;
    if (!heldSessionId) setError(null);
    applyResponse(next);
  }

  usePanePolling(async () => {
    await followServerSession(pageSessionIdRef.current);
  }, 5000, isVisible && !pane.isMinimized && Boolean(status?.enabled) && !pending && (!session || session.status === "CLOSED"), false);

  async function loadArtifacts() {
    setArtifactsPending(true);
    try {
      const next = await api.artifacts({ roomId: pane.roomId, paneId: pane.id, pageSize: 100, sortOrder: "desc" });
      setArtifacts(next.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser artifacts failed to load"));
    } finally {
      setArtifactsPending(false);
    }
  }

  // Loaded with the pane and again whenever the menu opens, so sign-in states stay current.
  // A selection made meanwhile wins over an older answer.
  const googleAccountsRequestRef = useRef(0);
  function loadGoogleAccounts() {
    if (observerOnly || (pane.mode !== "BROWSER" && pane.mode !== "JOB_APPLY" && pane.mode !== "MARKETING_COPILOT" && pane.mode !== "FREELANCE_COPILOT") || typeof api.browserAccounts !== "function") return () => undefined;
    const request = ++googleAccountsRequestRef.current;
    api.browserAccounts(pane.id).then((accounts) => { if (googleAccountsRequestRef.current === request) setGoogleAccounts(accounts); }).catch(() => undefined);
    return () => { if (googleAccountsRequestRef.current === request) googleAccountsRequestRef.current += 1; };
  }
  useEffect(() => loadGoogleAccounts(), [pane.id, pane.mode, observerOnly]);

  // Another account for the tab in view: it changes account in place and the other tabs keep the pane's
  // (operator request 2026-10-15). A Browser Host from before per-tab accounts moves it to a new Browser pane
  // next to this one instead. Freelance Copilot tabs stay: they must leave through the platform's egress route.
  async function chooseGoogleAccount(profileId: string) {
    if (tabScoped && googleAccounts && activeTab && session && session.status !== "CLOSED") {
      const paneAccount = effectiveAccountId(googleAccounts);
      if (profileId === (activeTab.account?.profileId ?? paneAccount)) return setGoogleAccountMenuOpen(false);
      const status = googleAccounts.profiles.find((profile) => profile.profileId === profileId)?.browserStatus;
      return switchTabAccount(activeTab.pageId, profileId === paneAccount ? null : profileId, accountNeedsSignIn(status));
    }
    const activePage = activeTab;
    if (pane.mode === "FREELANCE_COPILOT" || !googleAccounts || profileId === effectiveAccountId(googleAccounts) || emptyBrowser || pages.length < 2
      || !activePage || activePage.pageId.startsWith("legacy:") || !session || session.status === "CLOSED") return selectGoogleAccount(profileId);
    if (pending || observerOnly || pageMutationRef.current) return;
    setGoogleAccountMenuOpen(false);
    pageMutationRef.current = true;
    pageRequestRef.current += 1;
    setPending(true);
    setError(null);
    try {
      // shortcut: checks the 16-pane maximum, not a lower room paneCap; read the room when lower caps are used.
      if (panesTowardCap((await api.panes(pane.roomId)).data) >= roomPaneLimit(null)) throw new Error(t("This room already has the maximum of {count} panes.", { count: roomPaneLimit(null) }));
      const title = `Browser · ${accountEntryForProfile(googleAccounts, profileId)?.title ?? "account"}`.slice(0, 120);
      const created = await api.createPane(pane.roomId, title, "BROWSER", { split: { parentId: pane.id, direction: "horizontal", size: 50 } });
      accountTabMoves.set(created.id, { profileId, url: activePage.url && activePage.url !== "about:blank" ? activePage.url : null });
      applyPagePayload(await api.closeBrowserPage(pane.id, activePage.pageId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The tab could not move to a new pane."));
    } finally {
      pageMutationRef.current = false;
      setPending(false);
    }
  }

  async function switchTabAccount(pageId: string, profileId: string | null, signIn: boolean) {
    if (pending || observerOnly || pageMutationRef.current) return;
    setGoogleAccountMenuOpen(false);
    pageMutationRef.current = true;
    pageRequestRef.current += 1;
    setPending(true);
    setError(null);
    try {
      applyPagePayload(await api.setBrowserPageAccount(pane.id, pageId, profileId, signIn ? { signIn: true } : {}));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The tab could not change its Google account."));
    } finally {
      pageMutationRef.current = false;
      setPending(false);
    }
  }

  async function selectGoogleAccount(profileId: string | null, reconnect = false, openUrl: string | null = null) {
    if (pending || observerOnly) return;
    setGoogleAccountMenuOpen(false);
    googleAccountsRequestRef.current += 1;
    setPending(true);
    setError(null);
    try {
      const selected = reconnect && profileId ? await api.selectBrowserAccount(pane.id, profileId, { signIn: true }) : await api.selectBrowserAccount(pane.id, profileId);
      controlLeaseRef.current = null;
      legacyControlRef.current = false;
      setControlLease(null);
      setHandoff(false);
      pageSessionIdRef.current = null;
      pageListRef.current = null;
      pageRequestRef.current += 1;
      setResponse(null);
      setFrame(null);
      setPages([]);
      setActivePageId(null);
      urlDraftRef.current = null;
      const targetUrl = reconnect ? accountSignInTarget(selected.targetUrl, `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent("https://www.google.com/")}`)
        : openUrl ? accountSignInTarget(selected.targetUrl, openUrl) : selected.targetUrl;
      setUrl(targetUrl);
      setGoogleAccounts((current) => current ? { ...current, selectedProfileId: selected.selectedProfileId, effectiveProfileId: selected.selectedProfileId } : current);
      setGoogleSignInTarget(profileId ? targetUrl : null);
      window.dispatchEvent(new CustomEvent(BROWSER_PANE_ACCOUNT_SELECTED_EVENT, { detail: { paneId: pane.id, profileId: selected.selectedProfileId } }));
      applyResponse(await api.startBrowserSession(pane.id, { viewport, targetUrl, ownerAgentId: `agent:${agentNumber}` }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("The Google account could not be opened."));
    } finally { setPending(false); }
  }

  useGoogleAccountSignIn({
    paneId: pane.id, targetUrl: googleSignInTarget, session, enabled: !observerOnly && !pending,
    acquireControl: acquireControlForInput, onFrame: appendFrame, onError: setError
  });

  async function loadOrStart(showPending = true) {
    if (showPending) setPending(true);
    setError(null);
    try {
      const nextStatus = await loadSharedBrowserStatus();
      setStatus(nextStatus);
      const startNew = () => {
        if (mobile) viewBeforePhoneRef.current = { viewport: defaultViewport };
        return api.startBrowserSession(pane.id, { viewport: startViewport(), targetUrl: "about:blank", ownerAgentId: `agent:${agentNumber}` });
      };
      if (!nextStatus.enabled) {
        setResponse(null);
        setFrame(null);
        return;
      }
      try {
        let nextResponse = await api.browserSession(pane.id);
        // A closed browser (its last tab, Stop, the 30-minute reaper) stays closed on reload, as the API's session route says:
        // +, an address or Start browser starts it (F6, 13/11). Its viewport waits too: the viewport route 404s on it.
        if (!observerOnly && nextResponse.session.status === "ERROR") {
          nextResponse = await startNew();
        }
        applyResponse(nextResponse);
        recordLifecycleDebugEvent({
          type: "session_sync",
          scope: "BrowserPane",
          detail: `status=${nextResponse.session.status} viewport=${nextResponse.session.viewport}`,
          paneId: pane.id,
          paneMode: pane.mode
        });
      } catch {
        if (observerOnly) {
          setResponse(null);
          setFrame(null);
          recordLifecycleDebugEvent({
            type: "session_sync",
            scope: "BrowserPane",
            detail: "observer session unavailable",
            paneId: pane.id,
            paneMode: pane.mode
          });
          return;
        }
        const nextResponse = await startNew();
        applyResponse(nextResponse);
        recordLifecycleDebugEvent({
          type: "session_sync",
          scope: "BrowserPane",
          detail: `started viewport=${nextResponse.session.viewport} status=${nextResponse.session.status}`,
          paneId: pane.id,
          paneMode: pane.mode
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser session failed to load"));
    } finally {
      if (showPending) setPending(false);
    }
  }

  useEffect(() => {
    const move = accountTabMoves.get(pane.id);
    accountTabMoves.delete(pane.id);
    if (move) void selectGoogleAccount(move.profileId, false, move.url).then(() => { loadGoogleAccounts(); return loadOrStart(false); });
    else void loadOrStart();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.id]);

  // A hidden page (phone screen off, app in the background) needs no frames: the stream reconnects when it shows again.
  // Neither does a pane the operator does not see (another warm room, minimized): hidden panes decoded up to 35 frames a
  // second each (Windows 2/11). The canvas keeps its last frame. Warm change approved by the operator 2/11.
  const [pageHidden, setPageHidden] = useState(() => typeof document !== "undefined" && document.visibilityState === "hidden");
  useEffect(() => {
    const update = () => setPageHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  // A phone borrows the page's view while it shows the pane and gives it back after: the desktop kept a phone-shaped page
  // between black bars. Warm change approved by the operator 23/12.
  // shortcut: a phone that loses its network first leaves the mobile view, keep the borrowed view on the server if that happens often.
  const shownOnPhone = mobile && !observerOnly && isVisible && !pageHidden && !pane.isMinimized;
  useEffect(() => {
    if (!shownOnPhone || !session || session.status === "CLOSED" || session.viewport === "mobile") return;
    viewBeforePhoneRef.current = { viewport: session.viewport, dimensions: response?.viewportDimensions };
    let cancelled = false;
    void api.setBrowserViewport(pane.id, "mobile").then((next) => {
      if (!cancelled) applyResponse(next);
    }).catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : t("Browser viewport update failed")); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownOnPhone, pane.id, session?.sessionId, session?.viewport, session?.status]);
  useEffect(() => {
    if (!shownOnPhone) return;
    return () => {
      const view = viewBeforePhoneRef.current;
      viewBeforePhoneRef.current = null;
      if (view) void api.setBrowserViewport(pane.id, view.viewport, view.dimensions).then(applyResponse, () => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownOnPhone, pane.id]);
  // Live only for the pane in front of the operator (operator 2/11: "Live only when it is focused on me"): out of their
  // view a pane an agent drives gets Preview (1 fps), any other pane no frames at all.
  const agentDriving = Boolean(browserAgent?.active);
  const streamPausedWhileHidden = (pageHidden || !isVisible || pane.isMinimized || (!audible && !agentDriving)) && !observerOnly;
  const liveStreamMode: BrowserStreamMode = audible || observerOnly || streamMode === "SILENT" ? streamMode : "PREVIEW";

  useEffect(() => {
    const fallbackTicket = response?.websocket ?? null;
    const sessionId = session?.sessionId ?? null;
    if (!fallbackTicket || !sessionId || session?.status === "CLOSED" || liveStreamMode === "SILENT" || streamPausedWhileHidden) {
      updateBrowserStreamTelemetry(liveStreamMode === "SILENT" ? "silent" : "idle");
      return;
    }
    let disposed = false;
    let activeSocket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;
    let connectionAttempt = 0;
    const isFirstConnectionForSession = !browserStreamAttemptedSessionsRef.current.has(sessionId);
    browserStreamAttemptedSessionsRef.current.add(sessionId);

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      const delayMs = browserReconnectDelayMs(reconnectAttempt, 250);
      reconnectAttempt += 1;
      updateBrowserStreamTelemetry("reconnecting");
      setError((current) => current ?? reconnectMessage());
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delayMs);
    };

    const connect = async () => {
      const isInitialAttempt = connectionAttempt === 0;
      connectionAttempt += 1;
      updateBrowserStreamTelemetry("ticket");
      let ticket = observerOnly ? fallbackTicket : null;
      try {
        if (!ticket) ticket = (await api.browserStreamTicket(pane.id)).websocket;
      } catch {
        if (isInitialAttempt && isFirstConnectionForSession) ticket = fallbackTicket;
        else {
          // A 404 means the reaper or an agent closed this session: follow it so a closed browser stops asking for tickets (25 × 404, 18/12).
          void followServerSession(sessionId);
          scheduleReconnect();
          return;
        }
      }
      if (disposed) return;
      if (ticket.paneId !== pane.id || ticket.sessionId !== sessionId) {
        // An agent replaced this browser: follow its session silently; the reconnect notice clears once it streams (26/11).
        void followServerSession(sessionId);
        scheduleReconnect();
        return;
      }
      const realtimeUrl = api.browserStreamWebSocketUrl?.(ticket, liveStreamMode) ?? null;
      const socketUrl = realtimeUrl ?? api.browserFrameWebSocketUrl(ticket);
      if (!socketUrl) {
        scheduleReconnect();
        return;
      }
      const realtime = Boolean(realtimeUrl);
      const socket = browserGateway.connect(socketUrl);
      activeSocket = socket;
      socket.binaryType = "blob";
      updateBrowserStreamTelemetry("connecting");
      socket.addEventListener("open", () => {
        if (!disposed) updateBrowserStreamTelemetry("open");
      });
      socket.addEventListener("message", (event) => {
        if (event.data instanceof Blob) {
          const acknowledge = () => {
            if (!disposed && socket.readyState === WebSocket.OPEN && new URL(socketUrl, window.location.href).searchParams.get("frameAck") === "1") {
              socket.send(JSON.stringify({ type: "frameAck" }));
            }
          };
          if (canvasRef.current) canvasRef.current.present(event.data, new Date().toISOString(), streamedViewportRef.current, acknowledge);
          else acknowledge();
          return;
        }
        try {
          const decoded = JSON.parse(String(event.data)) as unknown;
          const realtimeMessage = browserStreamWebSocketServerMessageSchema.safeParse(decoded);
          if (realtimeMessage.success) {
            const message = realtimeMessage.data;
            if (message.type === "ready") {
              if (message.paneId !== pane.id || message.sessionId !== sessionId) {
                setError(t("Browser frame stream connected to a different session."));
                socket.close(1008, "Browser stream identity mismatch");
                return;
              }
              if (realtime) browserStreamSocketRef.current = socket;
              reconnectAttempt = 0;
              updateBrowserStreamTelemetry(realtime ? "ready" : "legacy-ready", {
                fps: message.framesPerSecond,
                mode: message.resolvedMode
              });
              setError((current) => current === reconnectMessage() ? null : current);
              return;
            }
            if (message.type === "viewport") {
              streamedViewportRef.current = message.dimensions;
              setStreamDimensions((previous) => previous?.width === message.dimensions.width && previous.height === message.dimensions.height ? previous : message.dimensions);
              return;
            }
            if (message.type === "inputAck") {
              const pendingAck = pendingBrowserInputAcksRef.current.get(message.requestId);
              if (pendingAck) {
                window.clearTimeout(pendingAck.timeoutId);
                pendingBrowserInputAcksRef.current.delete(message.requestId);
                const roundTripMs = Math.max(0, Math.round(performance.now() - pendingAck.sentAt));
                if (paneRef.current) paneRef.current.dataset.browserInputRttMs = String(roundTripMs);
                if (pendingAck.motion) flushCoalescedBrowserInput();
                if (paneRef.current) paneRef.current.dataset.browserInputRttAt = String(performance.now());
                updateBrowserInputTelemetry(message.ok ? "ok" : "failed");
                runLiveAfterAcks();
              }
              if (!message.ok) setError(message.error.message);
              return;
            }
            if (message.type !== "error") return;
            setError(message.message);
            return;
          }
          if (!isBrowserFrameMessage(decoded)) throw new Error("invalid browser stream message");
          if (decoded.type === "ready") {
            if (decoded.paneId !== pane.id || decoded.sessionId !== sessionId) {
              socket.close(1008, "Browser frame identity mismatch");
              return;
            }
            reconnectAttempt = 0;
            updateBrowserStreamTelemetry("legacy-ready");
          } else if (decoded.type === "frame") {
            appendFrame(decoded.frame);
          } else if (decoded.type === "error") {
            setError(decoded.message);
          }
        } catch {
          setError(t("Browser frame stream returned invalid data."));
        }
      });
      socket.addEventListener("error", () => {
        if (disposed) return;
        updateBrowserStreamTelemetry("error");
        socket.close();
      });
      socket.addEventListener("close", () => {
        if (browserStreamSocketRef.current === socket) browserStreamSocketRef.current = null;
        discardCoalescedBrowserInput();
        if (pendingBrowserInputAcksRef.current.size > 0) clearPendingBrowserInputAcks("timeout");
        if (!disposed) scheduleReconnect();
      });
    };

    void connect();
    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (browserStreamSocketRef.current === activeSocket) browserStreamSocketRef.current = null;
      discardCoalescedBrowserInput();
      clearPendingBrowserInputAcks();
      activeSocket?.close();
      updateBrowserStreamTelemetry("closed");
    };
    // Browser input refs intentionally keep high-frequency ACKs outside React state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.id, response?.websocket?.token, session?.sessionId, session?.status, liveStreamMode, streamPausedWhileHidden]);

  useEffect(() => {
    controlLeaseRef.current = controlLease?.status === "ACTIVE" ? controlLease : null;
    latestControlLeaseRef.current = controlLease;
    publishBrowserPaneControl(pane.id, controlLease?.status === "ACTIVE");
  }, [controlLease, pane.id]);

  useEffect(() => () => publishBrowserPaneControl(pane.id, false), [pane.id]);

  useEffect(() => {
    if (!debugOpen || debugTab !== "timeline") return;
    const updateHistoryLength = () => setCanvasHistoryLength(canvasRef.current?.historyLength() ?? 0);
    updateHistoryLength();
    const interval = window.setInterval(updateHistoryLength, 250);
    return () => window.clearInterval(interval);
  }, [debugOpen, debugTab]);

  usePanePolling(async () => {
    if (!session || browserStreamSocketRef.current?.readyState === WebSocket.OPEN) return;
    const next = await api.browserFrame(pane.id, session.sessionId);
    appendFrame(next);
  }, streamMode === "INTERACTIVE" ? 1500 : 5000,
  isVisible && !pane.isMinimized && !streamPausedWhileHidden && Boolean(session && session.status !== "CLOSED") && streamMode !== "SILENT", false);

  useEffect(() => {
    if (!controlLease) return;
    const interval = window.setInterval(() => {
      // Renewals keep the lease id and only extend expiresAt, so this effect does not
      // restart; read the latest lease instead of the one captured when it started.
      const lease = latestControlLeaseRef.current;
      if (!lease) return;
      if (Date.parse(lease.expiresAt) <= Date.now()) {
        setControlLease(null);
        setHandoff(false);
        return;
      }
      const present = onPaneRef.current();
      if (presenceHoldRef.current && present) lastOperatorInputAtRef.current = Date.now();
      // Holding the browser without using it (a handoff that ended unnoticed) would keep the agent locked out.
      if (lease.status === "ACTIVE" && Date.now() - lastOperatorInputAtRef.current >= BROWSER_CONTROL_IDLE_RELEASE_MS) {
        void releaseControlRef.current();
        return;
      }
      api.heartbeatBrowserControl(pane.id, { leaseId: lease.leaseId, ttlSeconds: 60, present })
        .then((next) => {
          presenceHoldRef.current = Boolean(next.presenceHold);
          if (next.lease.status === "ACTIVE") {
            setControlLease(next.lease);
          } else {
            setControlLease(null);
            setHandoff(false);
          }
        })
        .catch((error: unknown) => {
          if (typeof error === "object" && error !== null && "status" in error && error.status === 409) {
            setControlLease(null);
            setHandoff(false);
          }
        });
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [controlLease?.leaseId, pane.id]);

  useEffect(() => {
    const activeJobs = captureJobs.filter((job) => job.status === "QUEUED" || job.status === "RUNNING");
    if (activeJobs.length === 0) return;
    const interval = window.setInterval(() => {
      void Promise.all(activeJobs.map((job) => api.browserCapture(pane.id, job.jobId).then((next) => next.job).catch(() => job))).then((updated) => {
        setCaptureJobs((current) => current.map((job) => updated.find((next) => next.jobId === job.jobId) ?? job));
        if (updated.some((job) => job.status === "COMPLETED" && job.artifactIds.length > 0)) void loadArtifacts();
      });
    }, 1500);
    return () => window.clearInterval(interval);
  }, [captureJobs, pane.id]);

  useEffect(() => {
    if (!selectedPersistedRecording) {
      setSelectedRecordingJobId(null);
      setLoadedRecordingManifest(null);
      return;
    }
    if (selectedRecordingJobId !== selectedPersistedRecording.jobId) {
      setSelectedRecordingJobId(selectedPersistedRecording.jobId);
    }
  }, [selectedPersistedRecording, selectedRecordingJobId]);

  useEffect(() => {
    const manifestArtifact = selectedPersistedRecording?.manifestArtifact ?? null;
    if (!manifestArtifact) {
      setLoadedRecordingManifest(null);
      setRecordingManifestPendingId(null);
      setRecordingManifestFailedId(null);
      return;
    }
    if (loadedRecordingManifest?.artifactId === manifestArtifact.id) return;
    let cancelled = false;
    setLoadedRecordingManifest(null);
    setRecordingManifestPendingId(manifestArtifact.id);
    setRecordingManifestFailedId(null);
    setPersistedRecordingFrame(0);
    api.browserRecordingManifest(manifestArtifact.id)
      .then((payload) => {
        if (!cancelled) setLoadedRecordingManifest({ artifactId: manifestArtifact.id, payload });
      })
      .catch((err) => {
        if (!cancelled) {
          setRecordingManifestFailedId(manifestArtifact.id);
          setError(err instanceof Error ? err.message : t("Browser recording manifest failed to load"));
        }
      })
      .finally(() => {
        if (!cancelled) setRecordingManifestPendingId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [loadedRecordingManifest?.artifactId, selectedPersistedRecording?.manifestArtifact]);

  useEffect(() => {
    function syncFullscreenState() {
      if (!document.fullscreenElement) setFocusMode(false);
    }
    document.addEventListener("fullscreenchange", syncFullscreenState);
    return () => document.removeEventListener("fullscreenchange", syncFullscreenState);
  }, []);

  async function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!url.trim() || pending) return;
    setPending(true);
    setError(null);
    try {
      const submittedAddress = url.trim();
      const targetUrl = resolveBrowserAddress(submittedAddress, t);
      let next = !session || session.status === "CLOSED"
        ? await api.startBrowserSession(pane.id, { viewport, targetUrl, ownerAgentId: `agent:${agentNumber}` })
        : await api.navigateBrowser(pane.id, targetUrl);
      // Restoring an older session may select its previous page first.
      if (next.session.targetUrl !== targetUrl && next.session.currentUrl !== targetUrl) next = await api.navigateBrowser(pane.id, targetUrl);
      if (urlDraftRef.current?.trim() === submittedAddress) urlDraftRef.current = null;
      applyResponse(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser navigation failed"));
    } finally {
      setPending(false);
    }
  }

  async function setViewport(nextViewport: BrowserSessionViewport) {
    if (pending) return;
    setFitPane(false);
    setPending(true);
    setError(null);
    try {
      applyResponse(await api.setBrowserViewport(pane.id, nextViewport));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser viewport update failed"));
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    const surface = frameShellRef.current;
    if (!fitPane || !handoff || !session || session.status === "CLOSED" || !surface || typeof ResizeObserver === "undefined") return;
    let disposed = false;
    let timer: number;
    let lastSize = "";
    const resize = async () => {
      if (disposed || document.visibilityState === "hidden") return;
      if (resizeBusyRef.current) { timer = window.setTimeout(() => void resize(), 250); return; }
      const canvas = surface.querySelector("canvas");
      const bounds = canvas?.getBoundingClientRect();
      if (!bounds || bounds.width < 50 || bounds.height < 50) return;
      const scale = Math.min(1, 2560 / bounds.width, 1600 / bounds.height);
      const dimensions = { width: Math.max(240, Math.round(bounds.width * scale)), height: Math.max(180, Math.round(bounds.height * scale)) };
      const key = `${dimensions.width}:${dimensions.height}`;
      if (key === lastSize) return;
      resizeBusyRef.current = true;
      try {
        const next = await api.setBrowserViewport(pane.id, "desktop", dimensions);
        if (!disposed) {
          lastSize = key;
          // Preserve the existing stream ticket and socket during a resize.
          setResponse((previous) => previous?.session.sessionId === next.session.sessionId
            ? { ...previous, session: next.session, viewportDimensions: next.viewportDimensions }
            : previous);
        }
      } catch (error) {
        if (!disposed) { setFitPane(false); setError(error instanceof Error ? error.message : t("Browser resize failed")); }
      } finally { resizeBusyRef.current = false; }
    };
    const schedule = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void resize(), 250); };
    const observer = new ResizeObserver(schedule);
    observer.observe(surface);
    schedule();
    return () => { disposed = true; window.clearTimeout(timer); observer.disconnect(); };
  }, [fitPane, handoff, pane.id, session?.sessionId, session?.status]);

  /** `quiet` (a click switching to Live): the canvas stays interactive and a refusal shows no error. */
  async function setStream(nextMode: BrowserStreamMode, quiet = false) {
    if (!session || (pending && !quiet) || nextMode === streamMode) return;
    const previous = streamMode;
    setStreamMode(nextMode);
    if (!quiet) { setPending(true); setError(null); }
    try {
      applyResponse(await api.updateBrowserSession(pane.id, { streamMode: nextMode }));
    } catch (err) {
      if (!isUnavailableV2Feature(err)) {
        setStreamMode(previous);
        if (!quiet) setError(err instanceof Error ? err.message : t("Browser stream mode update failed"));
        return;
      }
      setStreamMode(nextMode);
      setCaptureNotice(t("Using {mode} through the legacy frame fallback.", { mode: t(streamModeOptions.find((option) => option.id === nextMode)?.label ?? nextMode) }));
      if (!response) setStreamMode(previous);
    } finally {
      if (!quiet) setPending(false);
    }
  }

  function applyPagePayload(next: BrowserPageListPayload) {
    if (next.sessionId !== pageSessionIdRef.current) return;
    pageRequestRef.current += 1;
    pageListRef.current = next;
    setBrowserAgent(next.agent ?? null);
    setPages(next.pages);
    setActivePageId(next.activePageId);
    const active = next.pages.find((page) => page.pageId === next.activePageId);
    if (!next.pages.length) {
      setFrame(null);
      setSelectedFrameIndex(null);
      controlLeaseRef.current = null;
      if (urlDraftRef.current === null) setUrl("");
    }
    setResponse((previous) => previous?.session.sessionId === next.sessionId ? {
      ...previous,
      ...(!next.pages.length ? { frame: null, websocket: null } : {}),
      session: { ...previous.session, pages: next.pages, activePageId: next.activePageId,
        ...(!next.pages.length ? { status: "CLOSED", isActive: false, currentUrl: null, targetUrl: "about:blank", title: null } : {}),
        ...(active ? { currentUrl: active.url, title: active.title } : {}) }
    } : previous);
    if (active?.url && urlDraftRef.current === null) setUrl(active.url === "about:blank" ? "" : active.url);
  }

  async function activatePage(pageId: string) {
    if (!session || session.status === "CLOSED" || observerOnly || pending || pageMutationRef.current || pageId === activePageId || pageId.startsWith("legacy:")) return;
    pageMutationRef.current = true;
    pageRequestRef.current += 1;
    setPending(true);
    setError(null);
    try {
      applyPagePayload(await api.activateBrowserPage(pane.id, pageId));
    } catch (err) {
      const refreshed = await loadPages();
      if (!refreshed || refreshed.pages.some((page) => page.pageId === pageId)) {
        setError(err instanceof Error ? err.message : t("Browser tab failed to activate"));
      }
    } finally {
      pageMutationRef.current = false;
      setPending(false);
    }
  }

  // Go to pane (Needs you, operator 1/11 11:58 WIB): the page the request is about: its open tab, else a new tab, so the agent's own tab stays.
  async function showPage(target: { url?: string; pageId?: string }) {
    if (observerOnly) return;
    const list = await api.browserPages(pane.id).catch(() => null);
    // The tab lives in a session this view does not hold yet (an agent started it after this view's start failed).
    if (list && list.sessionId !== pageSessionIdRef.current) await followServerSession(pageSessionIdRef.current);
    // A tab that is gone opens the card's address, never just the active tab (operator 9/11 13:31 WIB).
    const open = list?.pages.find((page) => page.pageId === target.pageId) ?? (target.url ? list?.pages.find((page) => page.url === target.url) : undefined);
    try {
      if (open) { if (open.pageId !== list!.activePageId) applyPagePayload(await api.activateBrowserPage(pane.id, open.pageId)); }
      else if (list && target.url) applyPagePayload(await api.createBrowserPage(pane.id, { url: target.url, activate: true }));
      // No browser running: the address waits in the bar for the operator's Enter.
      else if (target.url) { urlDraftRef.current = target.url; setUrl(target.url); }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The page could not be shown"));
    }
  }

  async function createPage() {
    if (observerOnly || pending || pageMutationRef.current || !status?.enabled) return;
    setBlankTabRequested(true);
    if (emptyBrowser && session && session.status !== "CLOSED") return;
    pageMutationRef.current = true;
    pageRequestRef.current += 1;
    setPending(true);
    setError(null);
    try {
      if (!session || session.status === "CLOSED") {
        urlDraftRef.current = null;
        applyResponse(await api.startBrowserSession(pane.id, { viewport, targetUrl: "about:blank", streamMode, ownerAgentId: `agent:${agentNumber}` }));
      } else applyPagePayload(await api.createBrowserPage(pane.id, { activate: true }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser tab failed to open"));
    } finally {
      pageMutationRef.current = false;
      setPending(false);
    }
  }

  async function closePage(pageId: string) {
    if (!session || session.status === "CLOSED" || observerOnly || pending || pageMutationRef.current || pageId.startsWith("legacy:")) return;
    pageMutationRef.current = true;
    pageRequestRef.current += 1;
    setPending(true);
    setError(null);
    try {
      applyPagePayload(await api.closeBrowserPage(pane.id, pageId));
    } catch (err) {
      const refreshed = await loadPages();
      if (!refreshed || refreshed.pages.some((page) => page.pageId === pageId)) {
        setError(err instanceof Error ? err.message : t("Browser tab failed to close"));
      }
    } finally {
      pageMutationRef.current = false;
      setPending(false);
    }
  }

  async function capture(kind: "SCREENSHOT" | "RECORDING", maxDurationMs = recordingDurationMs) {
    if (!session || pending || recordingActionPending || (kind === "RECORDING" && activeRecordingJob)) return;
    setPending(true);
    if (kind === "RECORDING") setRecordingActionPending(true);
    setCaptureNotice(null);
    try {
      const options =
        kind === "SCREENSHOT"
          ? { kind, format: "PNG" as const, target: "VIEWPORT" as const, selector: null, quality: null }
          : { kind, format: "WEBM" as const, maxDurationMs, maxBytes: 1024 * 1024 * 1024, frameIntervalMs: 100 };
      const next = await api.createBrowserCapture(pane.id, { options });
      setCaptureJobs((current) => [next.job, ...current.filter((job) => job.jobId !== next.job.jobId)].slice(0, 20));
      setCaptureNotice(kind === "SCREENSHOT" ? t("Screenshot {status}.", { status: captureStatusWord(next.job.status) }) : t("Recording {status}.", { status: captureStatusWord(next.job.status) }));
    } catch (err) {
      if (!isUnavailableV2Feature(err)) {
        setError(err instanceof Error ? err.message : t("Browser capture failed"));
        return;
      }
      try {
        const result = await api.browserAction(
          pane.id,
          kind === "SCREENSHOT"
            ? { type: "screenshot", sessionId: session.sessionId }
            : { type: "record", sessionId: session.sessionId, durationMs: maxDurationMs, intervalMs: 500, format: "webm" }
        );
        appendFrame(result.frame);
        setCaptureNotice(kind === "SCREENSHOT" ? t("Screenshot captured with the legacy browser runtime.") : t("Recording captured with the legacy browser runtime."));
      } catch (err) {
        setError(err instanceof Error ? err.message : t("Browser capture failed"));
      }
    } finally {
      setPending(false);
      if (kind === "RECORDING") setRecordingActionPending(false);
    }
  }

  function replaceCaptureJob(nextJob: BrowserCaptureJobPayload) {
    setCaptureJobs((current) => [nextJob, ...current.filter((job) => job.jobId !== nextJob.jobId)].slice(0, 20));
  }

  async function stopRecording() {
    if (!activeRecordingJob || recordingActionPending) return;
    setRecordingActionPending(true);
    setCaptureNotice(null);
    try {
      const next = await api.stopBrowserCapture(pane.id, activeRecordingJob.jobId);
      replaceCaptureJob(next.job);
      setCaptureNotice(t("Recording {status} and saved.", { status: captureStatusWord(next.job.status) }));
      if (next.job.artifactIds.length > 0) await loadArtifacts();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser recording could not be stopped"));
    } finally {
      setRecordingActionPending(false);
    }
  }

  async function cancelRecording() {
    if (!activeRecordingJob || recordingActionPending) return;
    setRecordingActionPending(true);
    setCaptureNotice(null);
    try {
      const next = await api.cancelBrowserCapture(pane.id, activeRecordingJob.jobId);
      replaceCaptureJob(next.job);
      setCaptureNotice(t("Recording cancelled and discarded."));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser recording could not be cancelled"));
    } finally {
      setRecordingActionPending(false);
    }
  }

  async function loadDiagnostics() {
    if (!session || diagnosticsLoadingRef.current) return;
    diagnosticsLoadingRef.current = true;
    setDiagnosticsPending(true);
    setError(null);
    try {
      setDiagnostics(await api.browserDiagnostics(pane.id, { includeNetwork: true, limit: 100 }));
    } catch {
      try {
        const result = await api.browserAction(pane.id, {
          type: "diagnostics",
          sessionId: session.sessionId,
          includeNetwork: true,
          limit: 100
        });
        setDiagnostics({
          sessionId: session.sessionId,
          events: result.text
            ? [{
                eventId: `legacy:${Date.now()}`,
                sessionId: session.sessionId,
                pageId: null,
                sequence: 0,
                type: "CONSOLE",
                level: "INFO",
                message: result.text,
                frameIndex: null,
                metadata: {},
                occurredAt: new Date().toISOString()
              }]
            : []
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : t("Browser diagnostics failed"));
      }
    } finally {
      diagnosticsLoadingRef.current = false;
      setDiagnosticsPending(false);
    }
  }

  useEffect(() => {
    if (!debugOpen || !diagnosticsLive || !session || session.status === "CLOSED" || !["console", "network"].includes(debugTab)) return;
    let cancelled = false;
    let timer: number;
    const refresh = async () => {
      if (cancelled) return;
      if (document.visibilityState !== "hidden") await loadDiagnostics();
      if (!cancelled) timer = window.setTimeout(() => void refresh(), 2000);
    };
    void refresh();
    return () => { cancelled = true; window.clearTimeout(timer); };
    // Reads only this pane; a ref prevents overlapping manual/live requests.
  }, [debugOpen, diagnosticsLive, debugTab, pane.id, session?.sessionId, session?.status]);

  useEffect(() => {
    if (!debugOpen || debugTab !== "timeline") {
      setSelectedFrameIndex(null);
      canvasRef.current?.showHistory(null);
    }
  }, [debugOpen, debugTab]);

  async function toggleDebug() {
    const next = !debugOpen;
    setDebugOpen(next);
    if (next) await Promise.all([loadDiagnostics(), loadArtifacts()]);
  }

  async function selectDebugTab(tab: BrowserDebugTab) {
    setDebugTab(tab);
    if (tab === "artifacts") await loadArtifacts();
  }

  async function toggleArtifactPin(artifact: Artifact) {
    const pinned = artifact.pinnedAt !== null;
    try {
      const updated = await api.updateArtifactRetention(
        artifact.id,
        pinned
          ? { pinnedAt: null, expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString() }
          : { pinnedAt: new Date().toISOString() }
      );
      setArtifacts((current) => current.map((item) => item.id === updated.id ? updated : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser artifact retention update failed"));
    }
  }

  function seekPersistedRecordingFrame(frameIndex: number) {
    const video = persistedRecordingVideoRef.current;
    if (!video || persistedFrameCount <= 0) return;
    if (!video.paused) video.pause();
    const boundedIndex = Math.min(persistedFrameCount - 1, Math.max(0, frameIndex));
    const persistedFrame = persistedTimeline?.frames[boundedIndex];
    if (persistedFrame) {
      video.currentTime = persistedFrame.elapsedMs / 1000;
    } else if (recordingManifest && Number.isFinite(recordingManifest.fps) && recordingManifest.fps > 0) {
      video.currentTime = boundedIndex / recordingManifest.fps;
    }
    setPersistedRecordingFrame(boundedIndex);
  }

  function stepPersistedRecording(direction: -1 | 1) {
    seekPersistedRecordingFrame(persistedRecordingFrame + direction);
  }

  async function toggleFocusMode() {
    if (focusMode) {
      if (document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen();
      setFocusMode(false);
      return;
    }
    setFocusMode(true);
    if (paneRef.current?.requestFullscreen) {
      try {
        await paneRef.current.requestFullscreen();
      } catch {
        // CSS focus mode remains available when the browser blocks fullscreen.
      }
    }
  }

  // Restart: a stuck browser (a dead page, a frozen stream) stops and opens again on the page it showed. The pane keeps
  // its account profile, so sign-ins and cookies stay.
  async function restartBrowser() {
    if (pending) return;
    const list = pageListRef.current;
    const shown = (list?.pages.find((page) => page.pageId === list.activePageId) ?? list?.pages.find((page) => page.kind === "PAGE"))?.url;
    if (session && session.status !== "CLOSED") await stopSession();
    setPending(true);
    setError(null);
    try {
      const submittedAddress = url.trim();
      const targetUrl = shown && /^https?:/.test(shown) ? shown : submittedAddress ? resolveBrowserAddress(submittedAddress, t) : "about:blank";
      let next = await api.startBrowserSession(pane.id, { viewport, targetUrl, ownerAgentId: `agent:${agentNumber}` });
      if (next.session.targetUrl !== targetUrl && next.session.currentUrl !== targetUrl) next = await api.navigateBrowser(pane.id, targetUrl);
      if (urlDraftRef.current?.trim() === submittedAddress) urlDraftRef.current = null;
      applyResponse(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser restart failed"));
    } finally {
      setPending(false);
    }
  }

  async function navigateHistory(action: "BACK" | "FORWARD" | "RELOAD") {
    if (!session) return;
    const lease = await acquireControlForInput();
    if (!lease) return;
    const payload: BrowserInputPayload = { type: "NAVIGATION", action, leaseId: lease.leaseId };
    if (sendRealtimeBrowserInput(payload)) return;
    try {
      appendFrame((await api.browserInput(pane.id, payload)).frame);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Page reload failed"));
    }
  }

  async function refreshFrame() {
    if (!session) return;
    setPending(true);
    setError(null);
    try {
      appendFrame(await api.browserFrame(pane.id, session.sessionId));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser refresh failed"));
    } finally {
      setPending(false);
    }
  }

  function openBookmarks() {
    if (!session) {
      setError(t("Start a browser session before using bookmarks."));
      return;
    }
    scrollPaneIntoView(paneRef.current);
    setBookmarksOpen(true);
  }

  /** `renew` asks the server even while a lease is held: an explicit join (the control icon, a copilot's
   * "Take control") must reach it, so a handoff the agent requested meanwhile is accepted. */
  async function acquireControlForInput(renew = false, interaction = true, current = session): Promise<BrowserControlLeasePayload | null> {
    if (!current || current.status === "CLOSED" || observerOnly) return null;
    // A hover is forwarded but is not an interaction: it does not keep the browser from the agent.
    if (interaction) lastOperatorInputAtRef.current = Date.now();
    const currentLease = controlLeaseRef.current;
    const held = currentLease?.status === "ACTIVE" && currentLease.sessionId === current.sessionId && Date.parse(currentLease.expiresAt) > Date.now() + 1000;
    if (held && !renew) return currentLease;
    if (!held) controlLeaseRef.current = null;
    if (controlAcquirePromiseRef.current) return controlAcquirePromiseRef.current;
    const acquisition = api.acquireBrowserControl(pane.id, {
      holderType: "OPERATOR",
      holderId: "space-user",
      reason: "Direct browser interaction",
      ttlSeconds: 60
    }).then((next) => {
      legacyControlRef.current = false;
      controlLeaseRef.current = next.lease;
      setControlLease(next.lease);
      setHandoff(true);
      return next.lease;
    }).catch((err: unknown) => {
      if (isUnavailableV2Feature(err)) {
        legacyControlRef.current = true;
        setHandoff(true);
        return null;
      }
      legacyControlRef.current = false;
      setError(err instanceof Error ? err.message : t("Browser control could not be acquired"));
      return null;
    }).finally(() => {
      controlAcquirePromiseRef.current = null;
    });
    controlAcquirePromiseRef.current = acquisition;
    return acquisition;
  }

  async function joinSession(fromCard = false) {
    if (!session) {
      setError(t("Start a browser session before joining."));
      return;
    }
    scrollPaneIntoView(paneRef.current);
    setPending(true);
    setError(null);
    let current = session;
    // A browser closed for the night keeps its handoff on the card: Take control reopens it on its last page (the API restores it)
    // and the API moves the handoff to it.
    if (current.status === "CLOSED" && !observerOnly) {
      try {
        const next = await api.startBrowserSession(pane.id, { viewport, ownerAgentId: `agent:${agentNumber}` });
        applyResponse(next);
        current = next.session as BrowserSessionV2;
      } catch (err) {
        setError(err instanceof Error ? err.message : t("Browser restart failed"));
        setPending(false);
        return;
      }
    }
    const lease = await acquireControlForInput(true, true, current);
    if (!lease && !legacyControlRef.current) {
      setPending(false);
      return;
    }
    setHandoff(true);
    setPending(false);
    // A copilot's operator works in the page itself (a login, a CAPTCHA): keys go to the focused live view and the
    // toolbar's "Type into page" stays one click away. Operator 18/12: a Go to a handoff card (`fromCard`) never opens the box by itself either.
    if (fromCard || pane.mode === "JOB_APPLY" || pane.mode === "MARKETING_COPILOT" || pane.mode === "FREELANCE_COPILOT") {
      window.setTimeout(() => canvasRef.current?.focus(), 0);
      return;
    }
    setTextInputOpen(true);
    window.setTimeout(() => handoffInputRef.current?.focus(), 0);
  }

  async function releaseControl() {
    discardCoalescedBrowserInput();
    if (controlLease) {
      setPending(true);
      try {
        const next = await api.releaseBrowserControl(pane.id, { leaseId: controlLease.leaseId });
        setControlLease(next.lease);
      } catch (err) {
        // 409: the lease already ended (the server's idle release or its expiry), so the agent has the browser again.
        if (!(typeof err === "object" && err !== null && "status" in err && err.status === 409)) {
          setError(err instanceof Error ? err.message : t("Browser control release failed"));
          setPending(false);
          return;
        }
      }
      setPending(false);
    }
    controlLeaseRef.current = null;
    legacyControlRef.current = false;
    setControlLease(null);
    setHandoff(false);
    setTextInputOpen(false);
  }
  releaseControlRef.current = releaseControl;

  /** Saves a tab's page with the Google account it is open in (its own, else the pane's) to the Bookmarks every browser pane shares. */
  async function saveTabToBookmarks(page: BrowserPageSummaryPayload) {
    setTabMenu(null);
    const paneAccount = googleAccounts ? effectiveAccountId(googleAccounts) : privatePaneProfileId;
    // The private pane profile belongs to this pane only, so a bookmark keeps it as "the pane's account".
    const profileId = page.account?.profileId ?? (paneAccount === privatePaneProfileId ? null : paneAccount);
    const accountLabel = page.account ? tabAccountLabel(page.account) : profileId && googleAccounts ? accountEntryForProfile(googleAccounts, profileId)?.title ?? null : null;
    // Without the site's unread counter ("(1) Home / X").
    const title = page.title?.trim().replace(/^\(\d+\+?\)\s*/, "").slice(0, 200);
    try {
      await api.createMarketingBookmark({ url: page.url!, ...(title ? { title } : {}), profileId, accountLabel });
      window.dispatchEvent(new CustomEvent(MARKETING_BOOKMARKS_CHANGED_EVENT, { detail: { paneId: pane.id } }));
      setCaptureNotice(accountLabel ? t("Saved to Bookmarks with {account}.", { account: accountLabel }) : t("Saved to Bookmarks."));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("The bookmark could not be saved."));
    }
  }

  async function stopSession() {
    setPending(true);
    setError(null);
    try {
      await api.stopBrowserSession(pane.id);
      pageSessionIdRef.current = null;
      pageListRef.current = null;
      pageRequestRef.current += 1;
      setResponse(null);
      setFrame(null);
      setPages([]);
      setActivePageId(null);
      browserStreamSocketRef.current = null;
      discardCoalescedBrowserInput();
      clearPendingBrowserInputAcks();
      controlLeaseRef.current = null;
      legacyControlRef.current = false;
      setControlLease(null);
      setHandoff(false);
      setTextInputOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Browser stop failed"));
    } finally {
      setPending(false);
    }
  }

  /** Every caller fires and forgets (`void`), so a failed send shows its error instead of an unhandled rejection
   * (2/11 08:05Z: the toolbar's Paste over the legacy path). */
  function canvasInput(input: BrowserCanvasInput) {
    // Operator 13/12: a click or tap inside the browser switches it to Live (35 fps), its best frames; after the release so the click is not cut.
    if (!observerOnly && streamMode !== "REALTIME" && ((input.type === "POINTER" && input.eventType === "mouseReleased") || (input.type === "TOUCH" && input.eventType === "touchEnd"))) {
      const live = () => void setStream("REALTIME", true);
      // Without an open stream socket the release goes over HTTP with no ack to wait for.
      if (browserStreamSocketRef.current?.readyState === WebSocket.OPEN) {
        liveAfterAcksRef.current = live;
        // A release that sends nothing (picking) leaves no ack to wait for.
        window.setTimeout(runLiveAfterAcks, 0);
      } else live();
    }
    const mode = pickRef.current;
    // Hover and scroll still reach the page while picking, so the operator can find the element.
    if (mode === "off" || (input.type === "POINTER" && (input.eventType === "mouseWheel" || input.eventType === "mouseMoved"))) return void sendCanvasInput(input);
    const point = input.type === "POINTER" && input.eventType === "mousePressed" ? input : input.type === "TOUCH" && input.eventType === "touchStart" ? input.touchPoints[0] : undefined;
    if (mode === "armed" && point) {
      pickRef.current = "swallow";
      setPicking(false);
      void pickAt(point.x, point.y);
    } else if (mode === "swallow" && ((input.type === "POINTER" && input.eventType === "mouseReleased") || (input.type === "TOUCH" && input.touchPoints.length === 0))) {
      pickRef.current = "off";
    }
  }

  function togglePicking() {
    const next = pickRef.current !== "armed";
    pickRef.current = next ? "armed" : "off";
    setPicking(next);
    setPicked(null);
    setPickNotice(null);
  }

  async function pickAt(x: number, y: number) {
    try {
      const result = await api.pickBrowserElement(pane.id, { x, y });
      if ("none" in result) setError(t("There is no element at that spot."));
      else setPicked(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Picking the element failed"));
    }
  }

  async function copyPick() {
    if (!picked) return;
    try { await navigator.clipboard.writeText(picked.prompt); setPickNotice(t("Copied")); }
    catch { setPickNotice(t("Copy failed; select the text and copy it.")); }
  }

  async function sendPick() {
    if (!picked || !browserAgent) return;
    try { await api.sendPanePrompt(browserAgent.paneId, picked.prompt); setPickNotice(t("Sent to {pane}", { pane: browserAgent.paneName ?? browserAgent.title })); }
    catch (err) { setPickNotice(err instanceof Error ? err.message : t("Send failed")); }
  }

  async function sendCanvasInput(input: BrowserCanvasInput) {
    try { await sendCanvasInputNow(input); }
    catch (err) { setError(err instanceof Error ? err.message : t("Browser input failed")); }
  }

  async function sendCanvasInputNow(input: BrowserCanvasInput) {
    if (!session) return;
    // A bare hover is not an interaction: it must not take the browser from an agent (Job Copilot) and keep it
    // through the lease heartbeat. Hover reaches the page only while a click, scroll or key already holds control.
    const hover = input.type === "POINTER" && input.eventType === "mouseMoved" && input.button === "none";
    if (hover) {
      const held = controlLeaseRef.current;
      if (!held || held.status !== "ACTIVE" || held.sessionId !== session.sessionId || Date.parse(held.expiresAt) <= Date.now()) return;
    }
    const lease = await acquireControlForInput(false, !hover);
    if (lease) {
      if ((input.type === "POINTER" && input.eventType === "mouseReleased") || (input.type === "TOUCH" && input.eventType === "touchEnd")) browserSelect.afterRelease(session.sessionId);
      const payload = { ...input, leaseId: lease.leaseId } as BrowserInputPayload;
      if (sendRealtimeBrowserInput(payload)) return;
      // Without the stream socket, inputs go over HTTP one at a time in order, moves coalesced: one POST per
      // pointer event queued 174 requests of 3-6 s each (stable 2026-10-24).
      const http = httpBrowserInputRef.current;
      queueBrowserHttpInput(http.queue, payload);
      if (http.busy) return;
      http.busy = true;
      try {
        for (let next = http.queue.shift(); next; next = http.queue.shift()) {
          const result = await api.browserInput(pane.id, next);
          appendFrame(result.frame);
        }
        return;
      } catch (err) {
        http.queue.length = 0;
        if (!isUnavailableV2Feature(err)) {
          setError(err instanceof Error ? err.message : t("Browser input failed"));
          return;
        }
        legacyControlRef.current = true;
      } finally {
        http.busy = false;
      }
    }
    if (!legacyControlRef.current) return;
    if (input.type === "POINTER" && input.eventType === "mousePressed") {
      legacyPointerDownRef.current = { x: input.x, y: input.y, button: input.button };
      return;
    }
    if (input.type === "POINTER" && input.eventType === "mouseReleased") {
      const pressed = legacyPointerDownRef.current;
      legacyPointerDownRef.current = null;
      if (!pressed || pressed.button !== "left" || input.button !== "left") return;
      appendFrame((await api.browserAction(pane.id, { type: "click", x: input.x, y: input.y, sessionId: session.sessionId })).frame);
      return;
    }
    if (input.type === "POINTER" && input.eventType === "mouseWheel") {
      appendFrame((await api.browserAction(pane.id, {
        type: "scroll",
        deltaX: input.deltaX ?? 0,
        deltaY: input.deltaY ?? 0,
        sessionId: session.sessionId
      })).frame);
      return;
    }
    if (input.type === "TOUCH" && input.eventType !== "touchEnd" && input.touchPoints[0]) {
      legacyPointerDownRef.current = { x: input.touchPoints[0].x, y: input.touchPoints[0].y, button: "left" };
      return;
    }
    if (input.type === "TOUCH" && input.eventType === "touchEnd") {
      const pressed = legacyPointerDownRef.current;
      legacyPointerDownRef.current = null;
      if (pressed) appendFrame((await api.browserAction(pane.id, { type: "click", x: pressed.x, y: pressed.y, sessionId: session.sessionId })).frame);
      return;
    }
    if (input.type === "KEY" && (input.eventType === "keyDown" || input.eventType === "char") && input.text) {
      appendFrame((await api.browserAction(pane.id, { type: "type", text: input.text, sessionId: session.sessionId })).frame);
    }
  }

  async function sendKeyboardInput(input: BrowserPaneKeyboardInput) {
    for (const key of browserKeyboardInputs(input)) {
      const lease = controlLeaseRef.current;
      if (observerOnly || pending || !session || session.status === "CLOSED" || lease?.holderType !== "OPERATOR" ||
        lease.status !== "ACTIVE" || lease.sessionId !== session.sessionId || Date.parse(lease.expiresAt) <= Date.now()) return;
      await sendCanvasInput(key);
    }
  }

  /** The toolbar's Paste: clipboard text into the page's focused field. When the app may not read the clipboard
   * (or it holds no text), the text box opens, where Ctrl+V always works. */
  async function pasteClipboard() {
    const text = await getSpaceRuntime().platform.clipboard?.readText().catch(() => "");
    if (text) {
      await sendCanvasInput({ type: "KEY", eventType: "char", key: "Unidentified", text, modifiers: 0 });
      canvasRef.current?.focus();
      return;
    }
    if (!(await acquireControlForInput()) && !legacyControlRef.current) return;
    setTextInputOpen(true);
    window.setTimeout(() => handoffInputRef.current?.focus(), 0);
  }

  async function sendPageKey(key: "Enter" | "Backspace") {
    const base = { type: "KEY" as const, key, code: key, modifiers: 0 };
    await sendCanvasInput({ ...base, eventType: "keyDown", ...(key === "Enter" ? { text: "\r" } : {}) });
    await sendCanvasInput({ ...base, eventType: "keyUp" });
  }

  async function sendText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !textInput.trim()) return;
    const text = textInput;
    setTextInput("");
    const lease = await acquireControlForInput();
    if (lease) {
      const payload: BrowserInputPayload = {
        type: "KEY",
        eventType: "char",
        key: text.length === 1 ? text : "Unidentified",
        text,
        leaseId: lease.leaseId
      };
      if (sendRealtimeBrowserInput(payload)) return;
      try {
        const result = await api.browserInput(pane.id, payload);
        appendFrame(result.frame);
        return;
      } catch (err) {
        if (!isUnavailableV2Feature(err)) {
          setError(err instanceof Error ? err.message : t("Browser text input failed"));
          return;
        }
        legacyControlRef.current = true;
      }
    }
    if (!legacyControlRef.current) return;
    const result = await api.browserAction(pane.id, { type: "type", text, sessionId: session.sessionId });
    appendFrame(result.frame);
  }

  useEffect(() => {
    function handleBrowserPaneAction(event: Event) {
      if (!(event instanceof CustomEvent)) return;
      const detail = parseBrowserPaneActionDetail(event.detail);
      if (!detail || detail.paneId !== pane.id) return;
      if (detail.action === "keyboard_input" && detail.keyboardInput) {
        void sendKeyboardInput(detail.keyboardInput);
        return;
      }
      if (detail.action === "bookmarks") {
        openBookmarks();
        return;
      }
      if (detail.action === "handoff") {
        void joinSession(true);
        return;
      }
      // Job Copilot "Return to agent": the operator gives the browser back without the toolbar.
      if (detail.action === "release") {
        void releaseControl();
        return;
      }
      if (detail.action === "show_page") {
        void showPage(detail);
        return;
      }
      // A copilot opened a tab through the API (a Marketing bookmark): show it in the strip now, not at the next poll.
      if (detail.action === "tabs") {
        void loadPages();
        return;
      }
      // Freelance Copilot Setup changed the pane's routes: Chrome restarts with them on the same page.
      if (detail.action === "restart") {
        void restartBrowser();
        return;
      }
      // Job Copilot Setup chooses the pane's Google account outside the toolbar.
      if (detail.action === "account" && detail.profileId) {
        void selectGoogleAccount(detail.profileId, detail.signIn === true);
      }
    }
    window.addEventListener(BROWSER_PANE_ACTION_EVENT, handleBrowserPaneAction);
    const unregisterTarget = registerBrowserPaneEventTarget(pane.id);
    return () => {
      unregisterTarget();
      window.removeEventListener(BROWSER_PANE_ACTION_EVENT, handleBrowserPaneAction);
    };
  });

  const browserToolbarActions = useMemo<IconToolbarAction[]>(
    () => [
      ...(bookmarksOn ? [{
        id: "bookmarks",
        label: t("Browser bookmarks"),
        title: session ? t("Browser bookmarks") : t("Start a browser session before using bookmarks."),
        ariaLabel: t("Browser bookmarks {title}", { title: pane.title }),
        icon: Bookmark,
        onClick: () => setBookmarksOpen((open) => !open),
        disabled: !session || pending,
        ariaExpanded: bookmarksOpen,
        className: bookmarksOpen ? "selected" : ""
      }] : []),
      {
        id: "refresh",
        label: t("Refresh browser frame"),
        title: t("Refresh browser frame"),
        ariaLabel: t("Refresh browser frame {title}", { title: pane.title }),
        icon: RefreshCw,
        onClick: () => void refreshFrame(),
        disabled: !session || pending
      },
      {
        id: "reconnect",
        label: t("Restart browser"),
        title: t("Restart this pane's browser on the same page and account (sign-ins stay)"),
        ariaLabel: t("Restart browser {title}", { title: pane.title }),
        icon: RotateCcw,
        onClick: () => void restartBrowser(),
        disabled: !status?.enabled || pending
      },
      {
        id: "type-text",
        label: t("Type text"),
        title: t("Type text into browser"),
        ariaLabel: t("Type text into browser {title}", { title: pane.title }),
        icon: Keyboard,
        onClick: () => void joinSession(),
        disabled: !session || pending,
        ariaExpanded: textInputOpen,
        className: textInputOpen ? "selected" : ""
      },
      {
        id: "pick-element",
        label: t("Pick element"),
        title: t("Pick element: click one in the page to get its selector, HTML and styles for an agent"),
        ariaLabel: t("Pick element {title}", { title: pane.title }),
        icon: MousePointer2,
        onClick: togglePicking,
        disabled: !session || pending || observerOnly,
        ariaPressed: picking,
        className: picking ? "selected" : ""
      },
      {
        id: "screenshot",
        label: t("Capture screenshot"),
        title: t("Capture browser screenshot"),
        ariaLabel: t("Capture browser screenshot {title}", { title: pane.title }),
        icon: Camera,
        onClick: () => void capture("SCREENSHOT"),
        disabled: !session || pending
      },
      {
        id: "record",
        label: recording ? t("Recording") : t("Record browser"),
        title: t("Record browser session"),
        ariaLabel: t("Record browser session {title}", { title: pane.title }),
        icon: Video,
        onClick: () => setRecordingControlsOpen((current) => recording ? true : !current),
        disabled: !session || pending || recordingActionPending,
        ariaExpanded: recordingControlsOpen,
        ariaPressed: recording,
        className: `${recording ? "recording" : ""}${recordingControlsOpen ? " selected" : ""}`.trim()
      },
      {
        id: "debug",
        label: t("Browser debugger"),
        title: t("Open browser debugger"),
        ariaLabel: t("Open browser debugger {title}", { title: pane.title }),
        icon: Bug,
        onClick: () => void toggleDebug(),
        disabled: !session,
        ariaExpanded: debugOpen,
        className: debugOpen ? "selected" : ""
      },
      {
        id: "stop",
        label: t("Stop browser session"),
        title: t("Stop browser session"),
        ariaLabel: t("Stop browser session {title}", { title: pane.title }),
        icon: CircleStop,
        onClick: () => void stopSession(),
        disabled: !session || pending
      }
    ],
    [bookmarksOn, bookmarksOpen, debugOpen, language, observerOnly, pane.title, pending, picking, recording, recordingActionPending, recordingControlsOpen, session, status?.enabled, textInputOpen]
  );
  const [browserToolbarStorageKeys] = useState(() => {
    const storageKeys = uiTheme !== "classic"
      ? modernPaneToolbarStorageKeys(pane.mode)
      : {
          hidden: BROWSER_TOOLBAR_HIDDEN_ACTIONS_STORAGE_KEY,
          order: BROWSER_TOOLBAR_ACTION_ORDER_STORAGE_KEY
        };
    if (uiTheme !== "classic") {
      migrateModernToolbarPreference(
        getSpaceRuntime().platform.localStorage,
        BROWSER_TOOLBAR_HIDDEN_ACTIONS_STORAGE_KEY,
        storageKeys.hidden
      );
      migrateModernToolbarPreference(
        getSpaceRuntime().platform.localStorage,
        BROWSER_TOOLBAR_ACTION_ORDER_STORAGE_KEY,
        storageKeys.order
      );
    }
    return storageKeys;
  });
  const browserToolbar = usePersistentIconToolbar({
    actions: browserToolbarActions,
    hiddenStorageKey: browserToolbarStorageKeys.hidden,
    orderStorageKey: browserToolbarStorageKeys.order,
    preserveUnknownActionIds: uiTheme !== "classic"
  });
  useDismissibleToolbarLayer({
    containerRef: googleAccountPickerRef,
    active: googleAccountMenuOpen,
    onDismiss: () => setGoogleAccountMenuOpen(false)
  });
  useDismissibleToolbarLayer({ containerRef: tabMenuRef, active: Boolean(tabMenu), onDismiss: () => setTabMenu(null) });
  useDismissibleToolbarLayer({
    containerRef: browserToolbarRef,
    active: Boolean(picked) || bookmarksOpen || routeOpen || recordingControlsOpen || textInputOpen || viewportMenuOpen || browserToolbar.isOverflowOpen || Boolean(browserToolbar.actionMenu),
    onDismiss: () => {
      setPicked(null);
      setViewportMenuOpen(false);
      setBookmarksOpen(false);
      setRouteOpen(false);
      setRecordingControlsOpen(Boolean(activeRecordingJob));
      setTextInputOpen(false);
      browserToolbar.closeMenus();
    }
  });
  const closeToolbarMenus = () => { setViewportMenuOpen(false); browserToolbar.closeMenus(); };
  const navigationButtons = (inMenu: boolean) => ([
    ["BACK", t("Back"), t("Go back {title}", { title: pane.title }), ArrowLeft],
    ["FORWARD", t("Forward"), t("Go forward {title}", { title: pane.title }), ArrowRight],
    ["RELOAD", t("Reload page"), t("Reload page {title}", { title: pane.title }), RotateCw]
  ] as const).map(([action, label, ariaLabel, Icon]) => (
    <button key={action} type="button" role={inMenu ? "menuitem" : undefined} title={label} aria-label={ariaLabel}
      disabled={!session || pending || (action === "BACK" && activeTab?.canGoBack === false) || (action === "FORWARD" && activeTab?.canGoForward === false)}
      onClick={() => { closeToolbarMenus(); void navigateHistory(action); }}>
      <Icon aria-hidden="true" />{inMenu ? <span>{label}</span> : null}
    </button>
  ));
  const pageSaved = Boolean(activeTab?.url && bookmarkUrls.has(activeTab.url));
  // A saved page's star opens the list (to manage it) instead of saving a duplicate.
  const bookmarkPage = () => { closeToolbarMenus(); if (pageSaved) setBookmarksOpen(true); else if (activeTab?.url) void saveTabToBookmarks(activeTab); };
  const bookmarkLabel = pageSaved ? t("Saved in bookmarks {title}", { title: pane.title }) : t("Save page to bookmarks {title}", { title: pane.title });
  const toggleRoute = () => { closeToolbarMenus(); setBookmarksOpen(false); setRouteOpen((open) => !open); };
  const fitToPane = () => {
    closeToolbarMenus();
    if (fitPane) { setFitPane(false); return; }
    void acquireControlForInput().then(() => setFitPane(true)).catch((error) => setError(error instanceof Error ? error.message : t("Browser control unavailable")));
  };
  const viewportMenuItems = <>
    {viewportOptions.map(({ id, Icon }) => <button key={id} type="button" role="menuitem" aria-label={t("{action} {title}", { action: viewName(id), title: pane.title })} aria-pressed={viewport === id && !fitPane} disabled={!canUseSession || pending}
      onClick={() => { closeToolbarMenus(); void setViewport(id); }}><Icon aria-hidden="true" /><span>{viewName(id)}</span></button>)}
    <button type="button" role="menuitem" aria-label={t("Fit browser to pane {title}", { title: pane.title })} title={t("Resize the web page to fill this pane")} aria-pressed={fitPane} disabled={!canUseSession || pending}
      onClick={fitToPane}><DockExpand aria-hidden="true" /><span>{t("Fit pane")}</span></button>
  </>;
  const ViewportIcon = fitPane ? DockExpand : viewportOptions.find((option) => option.id === viewport)?.Icon ?? Monitor;
  const filteredEvents = diagnostics.events.filter((entry) =>
    !diagnosticsFilter || `${entry.level} ${entry.message} ${JSON.stringify(entry.metadata)}`.toLowerCase().includes(diagnosticsFilter.toLowerCase())
  );
  const consoleEvents = filteredEvents.filter((entry) => entry.type === "CONSOLE" || entry.type === "ERROR");
  const networkEvents = filteredEvents.filter((entry) => entry.type === "NETWORK");

  return (
    <section
      ref={paneRef}
      className={`browser-pane${focusMode ? " browser-pane-focus" : ""}${debugOpen ? " debugger-open" : ""}`}
      aria-label={t("{title} browser session", { title: pane.title })}
      data-browser-agent={agentNumber}
      data-browser-audio-state={audioState}
      data-browser-session-status={session?.status ?? "NONE"}
    >
      {pane.title === "DeepSeek Harness" ? (
      <div className="browser-pane-legacy-harness-notice" role="note" data-legacy-harness="true">
          <span>{t("Legacy Harness (Browser) — Convert to Harness")}</span>
        </div>
      ) : null}
      <div className="browser-tab-strip" role="tablist" aria-label={t("Browser tabs {title}", { title: pane.title })}>
        <div className="browser-tab-scroll">
          {(emptyBrowser ? [] : pages).map((page) => {
            const selected = activePageId ? page.pageId === activePageId : page.isActive;
            return (
              <div key={page.pageId} data-browser-page-id={page.pageId} className={`browser-tab${selected ? " selected" : ""}`}
                onContextMenu={bookmarksOn && !observerOnly && /^https?:\/\//i.test(page.url ?? "") ? (event) => {
                  event.preventDefault();
                  setTabMenu({ page, x: event.clientX, y: event.clientY });
                } : undefined}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-label={[page.title ?? page.url ?? t("Browser tab"), page.account ? tabAccountLabel(page.account) : null].filter(Boolean).join(" · ")}
                  title={[page.url ?? page.title ?? t("Browser tab"), page.account ? t("Google account: {account}", { account: tabAccountLabel(page.account) }) : null].filter(Boolean).join("\n")}
                  disabled={observerOnly || pending || session?.status === "CLOSED" || page.pageId.startsWith("legacy:")}
                  onClick={() => void activatePage(page.pageId)}
                >
                  {page.account ? <span className="account-menu-avatar browser-tab-account" aria-hidden="true"
                    style={{ "--account-hue": avatarHue(tabAccountLabel(page.account)) } as CSSProperties}>
                    {tabAccountLabel(page.account).charAt(0).toUpperCase()}</span> : <Globe2 aria-hidden="true" />}
                  <span>{page.title ?? page.url ?? t("New tab")}</span>
                </button>
                {!page.pageId.startsWith("legacy:") ? (
                  <button
                    type="button"
                    className="browser-tab-close"
                    aria-label={t("Close browser tab {tab}", { tab: page.title ?? page.url ?? t("tab") })}
                    title={t("Close tab")}
                    disabled={observerOnly || pending || session?.status === "CLOSED"}
                    onClick={() => void closePage(page.pageId)}
                  >
                    <X aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
        <button type="button" className="browser-new-tab" aria-label={t("New browser tab {title}", { title: pane.title })} title={t("New tab")} onClick={() => void createPage()} disabled={observerOnly || !status?.enabled || pending}>
          <Plus aria-hidden="true" />
        </button>
        {tabMenu ? (
          <div ref={tabMenuRef} className="icon-context-menu" role="menu" aria-label={t("Tab menu {tab}", { tab: tabMenu.page.title ?? tabMenu.page.url ?? t("tab") })}
            style={{ left: `${tabMenu.x}px`, top: `${tabMenu.y}px` }}>
            <button type="button" role="menuitem" onClick={() => void saveTabToBookmarks(tabMenu.page)}><BookmarkPlus aria-hidden="true" /> {t("Save to bookmarks")}</button>
          </div>
        ) : null}
      </div>
      <div className={`browser-pane-toolbar${compactToolbar ? " browser-toolbar-compact" : ""}${narrowToolbar ? " browser-toolbar-narrow" : ""}`} data-toolbar-width={toolbarWidth}>
      {!narrowToolbar ? <div className="browser-nav" role="group" aria-label={t("Page navigation {title}", { title: pane.title })}>{navigationButtons(false)}</div> : null}
      {googleAccounts?.profiles.length ? <div ref={googleAccountPickerRef} className="browser-account-picker"
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setGoogleAccountMenuOpen(false); }}
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setGoogleAccountMenuOpen(false); googleAccountButtonRef.current?.focus(); } }}>
        <button ref={googleAccountButtonRef} type="button" className={`browser-account-trigger${effectiveAccountId(menuAccounts ?? googleAccounts) !== privatePaneProfileId ? " selected" : ""}`}
          data-account-status={googleAccountSummary?.tone}
          aria-label={t("Google account for {title}", { title: pane.title })} aria-haspopup="menu" aria-expanded={googleAccountMenuOpen}
          title={t("Google account: {account}", { account: [googleAccountSummary?.name, googleAccountSummary?.status].filter(Boolean).join(" · ") })}
          disabled={pending || observerOnly} onClick={() => {
            browserToolbar.closeMenus();
            if (!googleAccountMenuOpen) loadGoogleAccounts();
            setGoogleAccountMenuOpen(!googleAccountMenuOpen);
          }}><Users aria-hidden="true" />{googleAccountSummary ? <span className="browser-account-email">{googleAccountSummary.name}</span> : null}</button>
        {googleAccountMenuOpen ? <div className="browser-account-menu" role="menu" aria-label={t("Google accounts for {title}", { title: pane.title })}>
          <GoogleAccountMenuItems accounts={menuAccounts ?? googleAccounts} onSelect={(profileId) => void chooseGoogleAccount(profileId)}
            onSignIn={(profileId) => void (tabScoped && activeTab?.account ? switchTabAccount(activeTab.pageId, profileId, true) : selectGoogleAccount(profileId, true))}
            scope={tabScoped ? t("This tab") : undefined} />
        </div> : null}
      </div> : null}
        <form onSubmit={navigate} className="browser-url-form">
          <Globe2 aria-hidden="true" />
          <input name="browser-url" value={url} onChange={(event) => { urlDraftRef.current = event.target.value; setUrl(event.target.value); }} aria-label={t("Browser URL {title}", { title: pane.title })} placeholder={t("Search or enter address")} autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={observerOnly} />
          {!narrowToolbar && bookmarksOn ? <button type="button" className={`browser-bookmark-star${pageSaved ? " selected" : ""}`} title={bookmarkLabel} aria-label={bookmarkLabel}
            aria-pressed={pageSaved} disabled={observerOnly || !activeTab?.url} onClick={bookmarkPage}><Bookmark aria-hidden="true" /></button> : null}
          <button type="submit" title={t("Navigate browser")} aria-label={t("Navigate browser {title}", { title: pane.title })} disabled={observerOnly || pending || !url.trim()}>
            <Send aria-hidden="true" />
          </button>
        </form>
        <div className="browser-compact-controls">
          <div ref={browserToolbarRef} className="browser-pane-actions" aria-label={t("Browser toolbar actions {title}", { title: pane.title })}>
            {!narrowToolbar ? <>
              <button type="button" className={routeOpen ? "selected" : ""} title={t("Network route: this server, or a VPN route such as Greece")}
                aria-label={t("Network route {title}", { title: pane.title })} aria-expanded={routeOpen} disabled={!status?.enabled} onClick={toggleRoute}>
                <Route aria-hidden="true" />
              </button>
              <button type="button" title={t("Paste clipboard text into the page")} aria-label={t("Paste into browser {title}", { title: pane.title })}
                onClick={() => { closeToolbarMenus(); void pasteClipboard(); }} disabled={pasteDisabled}>
                <Clipboard aria-hidden="true" />
              </button>
              <div className="pane-actions-overflow browser-viewport-menu">
                <button type="button" className={viewportMenuOpen ? "selected" : ""}
                  title={fitPane ? t("Fit pane") : viewName(viewport)}
                  aria-label={t("Device view {title}", { title: pane.title })} aria-haspopup="menu" aria-expanded={viewportMenuOpen}
                  disabled={!canUseSession || pending}
                  onClick={() => { browserToolbar.closeMenus(); setBookmarksOpen(false); setRouteOpen(false); setViewportMenuOpen((open) => !open); }}>
                  <ViewportIcon aria-hidden="true" />
                </button>
                {viewportMenuOpen ? <div className="icon-overflow-menu browser-tools-menu" role="menu" aria-label={t("Device view {title}", { title: pane.title })}>
                  {viewportMenuItems}
                </div> : null}
              </div>
              <button type="button" className={`browser-control-toggle${handoff ? " selected" : ""}`} title={browserControlLabel}
                aria-label={t("{action} {title}", { action: browserControlLabel, title: pane.title })} aria-pressed={handoff}
                onClick={() => { closeToolbarMenus(); void (handoff ? releaseControl() : joinSession()); }} disabled={!session || pending}>
                {pending ? <Loader2 className="spin" aria-hidden="true" /> : <UserCheck aria-hidden="true" />}
              </button>
              <button type="button"
                className={`browser-focus-toggle dock-fullscreen-toggle${focusMode ? " selected is-active" : ""}`}
                title={focusMode ? t("Exit browser focus mode") : t("Expand browser view")}
                aria-label={t("{action} {title}", { action: focusMode ? t("Exit browser focus mode") : t("Expand browser view"), title: pane.title })}
                aria-pressed={focusMode} onClick={() => { closeToolbarMenus(); void toggleFocusMode(); }} disabled={!session}>
                {focusMode ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
              </button>
            </> : null}
            <div className="pane-actions-overflow browser-toolbar-overflow">
            <button
              type="button"
              title={t("More browser actions {title}", { title: pane.title })}
              aria-label={t("More browser actions {title}", { title: pane.title })}
              aria-expanded={browserToolbar.isOverflowOpen}
              onClick={() => {
                setGoogleAccountMenuOpen(false);
                setBookmarksOpen(false);
                setRouteOpen(false);
                setViewportMenuOpen(false);
                if (!activeRecordingJob) setRecordingControlsOpen(false);
                setTextInputOpen(false);
                browserToolbar.setActionMenu(null);
                browserToolbar.setIsOverflowOpen((current) => !current);
              }}
              {...browserToolbar.overflowDropProps}
            >
              <MoreHorizontal aria-hidden="true" />
            </button>
            {browserToolbar.isOverflowOpen ? (
              <div className="icon-overflow-menu browser-tools-menu" role="menu" aria-label={t("Browser actions {title}", { title: pane.title })}>
                <BrowserLiveStatus compact paneRef={paneRef} sessionId={session?.status === "CLOSED" ? null : session?.sessionId ?? null} paused={selectedFrameIndex !== null} handoff={handoff} />
                <label className="browser-menu-stream">
                  <span
                    className={`browser-runtime-indicator ${pending ? "working" : session?.status.toLowerCase() ?? (status?.enabled ? "ready" : "disabled")}`}
                    role="status"
                    aria-label={`${pending ? t("Working") : session?.status ? sessionStatusWord(session.status) : status?.enabled ? t("Ready") : t("Disabled")}: ${statusText}`}
                    title={statusText}
                  />
                  {t("Stream mode")}
                  <select name="browser-stream-mode" value={streamMode} aria-label={t("Stream mode {title}", { title: pane.title })} disabled={!session || pending}
                    onChange={(event) => void setStream(event.target.value as BrowserStreamMode)}>
                    {streamModeOptions.map((option) => <option key={option.id} value={option.id}>{t(option.label)}</option>)}
                  </select>
                </label>
                {narrowToolbar ? <>
                  {navigationButtons(true)}
                  {bookmarksOn ? <button type="button" role="menuitem" aria-label={bookmarkLabel} aria-pressed={pageSaved} disabled={observerOnly || !activeTab?.url}
                    onClick={bookmarkPage}><Bookmark aria-hidden="true" /><span>{pageSaved ? t("Saved in bookmarks") : t("Save page to bookmarks")}</span></button> : null}
                  <button type="button" role="menuitem" aria-label={t("Network route {title}", { title: pane.title })} aria-expanded={routeOpen} disabled={!status?.enabled}
                    onClick={toggleRoute}><Route aria-hidden="true" /><span>{t("Network route")}</span></button>
                  <button type="button" role="menuitem" aria-label={t("Paste into browser {title}", { title: pane.title })} disabled={pasteDisabled}
                    onClick={() => { browserToolbar.closeMenus(); void pasteClipboard(); }}><Clipboard aria-hidden="true" /><span>{t("Paste")}</span></button>
                  <span className="browser-tools-menu-label" role="presentation">{t("Viewport")}</span>
                  {viewportMenuItems}
                  <button type="button" role="menuitem" aria-label={t("{action} {title}", { action: browserControlLabel, title: pane.title })} aria-pressed={handoff} disabled={!session || pending}
                    onClick={() => { browserToolbar.closeMenus(); void (handoff ? releaseControl() : joinSession()); }}>{pending ? <Loader2 className="spin" aria-hidden="true" /> : <UserCheck aria-hidden="true" />}<span>{browserControlLabel}</span></button>
                  <button type="button" role="menuitem" aria-label={t("{action} {title}", { action: focusMode ? t("Exit browser focus mode") : t("Expand browser view"), title: pane.title })} disabled={!session}
                    onClick={() => { browserToolbar.closeMenus(); toggleFocusMode(); }}><Maximize2 aria-hidden="true" /><span>{focusMode ? t("Exit focus mode") : t("Expand browser view")}</span></button>
                </> : null}
                {browserToolbar.visibleActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      role="menuitem"
                      aria-label={action.ariaLabel}
                      aria-expanded={action.ariaExpanded}
                      aria-pressed={action.ariaPressed}
                      disabled={action.disabled}
                      onClick={() => {
                        browserToolbar.setIsOverflowOpen(false);
                        if (action.id !== "bookmarks") setBookmarksOpen(false);
                        if (action.id !== "record" && !activeRecordingJob) setRecordingControlsOpen(false);
                        if (action.id !== "type-text") setTextInputOpen(false);
                        action.onClick();
                      }}
                      onContextMenu={(event) => {
                        if (action.hideable === false) return;
                        event.preventDefault();
                        browserToolbar.closeMenus();
                        browserToolbar.setActionMenu({
                          actionId: action.id,
                          actionLabel: action.ariaLabel,
                          x: event.clientX,
                          y: event.clientY
                        });
                      }}
                    >
                      <Icon aria-hidden="true" />
                      <span>{action.label}</span>
                    </button>
                  );
                })}
                {browserToolbar.hiddenActions.length ? (
                  <>
                    <span className="browser-tools-menu-label" role="presentation">{t("Hidden tools")}</span>
                    {browserToolbar.hiddenActions.map((action) => {
                      const Icon = action.icon;
                      return (
                        <button
                          key={action.id}
                          type="button"
                          role="menuitem"
                          className="browser-tool-hidden"
                          aria-label={action.ariaLabel}
                          disabled={action.disabled}
                          onClick={() => {
                            browserToolbar.setIsOverflowOpen(false);
                            action.onClick();
                          }}
                        >
                          <Icon aria-hidden="true" />
                          <span>{action.label}</span>
                        </button>
                      );
                    })}
                    <button type="button" role="menuitem" onClick={browserToolbar.restoreHiddenActions}>
                      <span>{t("Show all icons")}</span>
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
          {bookmarksOpen ? (
            <div className="browser-bookmark-popover toolbar-floating-menu jc-pane" role="dialog" aria-label={t("Saved browser bookmarks {title}", { title: pane.title })}>
              <BookmarksTab paneId={pane.id} popover onOpened={() => setBookmarksOpen(false)} />
            </div>
          ) : null}
          {picked ? (
            <div className="browser-pick-popover toolbar-floating-menu jc-pane" role="dialog" aria-label={t("Picked element {title}", { title: pane.title })}>
              <div className="browser-pick-heading">
                <code>{picked.selector}</code>
                <button type="button" aria-label={t("Close picked element")} onClick={() => setPicked(null)}><X aria-hidden="true" /></button>
              </div>
              <pre>{picked.html}{picked.htmlChars > picked.html.length ? "…" : ""}</pre>
              <div className="browser-pick-actions">
                <button type="button" onClick={() => void copyPick()}><Clipboard aria-hidden="true" /> {t("Copy")}</button>
                {browserAgent && browserAgent.paneId !== pane.id ? (
                  <button type="button" onClick={() => void sendPick()}><Send aria-hidden="true" /> {t("Send to {pane}", { pane: browserAgent.paneName ?? browserAgent.title })}</button>
                ) : null}
                {pickNotice ? <span role="status">{pickNotice}</span> : null}
              </div>
            </div>
          ) : null}
          {routeOpen ? <BrowserRouteMenu paneId={pane.id} title={pane.title} onChanged={() => void loadPages()} /> : null}
          {textInputOpen ? (
            <form className="browser-text-popover toolbar-floating-menu" onSubmit={sendText} aria-label={t("Browser text controls {title}", { title: pane.title })}>
              <input
                ref={handoffInputRef}
                value={textInput}
                onChange={(event) => setTextInput(event.target.value)}
                onKeyDown={(event) => {
                  // An empty box passes Enter and Backspace to the page: a phone can submit or correct a field without a canvas keyboard.
                  if (textInput || event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Backspace")) return;
                  event.preventDefault();
                  void sendPageKey(event.key);
                }}
                aria-label={t("Browser text input {title}", { title: pane.title })}
                placeholder={t("Type into page")}
                disabled={!handoff || !session}
              />
              <button
                type="submit"
                title={t("Type into browser")}
                aria-label={t("Type into browser {title}", { title: pane.title })}
                disabled={!handoff || !session || !textInput}
              >
                <Send aria-hidden="true" />
              </button>
            </form>
          ) : null}
          {recordingControlsOpen ? (
            <div
              className="browser-recording-popover toolbar-floating-menu"
              role="dialog"
              aria-label={t("Browser recording controls {title}", { title: pane.title })}
            >
              <div className="browser-recording-heading">
                <strong>{t("Record browser")}</strong>
                <button
                  type="button"
                  aria-label={t("Close browser recording controls {title}", { title: pane.title })}
                  title={activeRecordingJob ? t("Stop or cancel the active recording first") : t("Close recording controls")}
                  disabled={Boolean(activeRecordingJob)}
                  onClick={() => setRecordingControlsOpen(false)}
                >
                  <X aria-hidden="true" />
                </button>
              </div>
              <div className="browser-recording-durations" aria-label={t("Recording duration")}>
                {recordingDurationOptions.map((option) => (
                  <button
                    key={option.milliseconds}
                    type="button"
                    aria-label={t("{duration} recording duration", { duration: option.label })}
                    aria-pressed={recordingDurationMs === option.milliseconds}
                    disabled={Boolean(activeRecordingJob) || recordingActionPending}
                    onClick={() => setRecordingDurationMs(option.milliseconds)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {activeRecordingJob ? (
                <div className="browser-recording-progress">
                  <div>
                    <span>{activeRecordingJob.status === "QUEUED" ? t("Queued") : t("Recording")}</span>
                    <span>{activeRecordingJob.progressPercent}%</span>
                  </div>
                  <progress
                    aria-label={t("Browser recording progress")}
                    aria-valuenow={Math.min(100, Math.max(0, activeRecordingJob.progressPercent))}
                    max={100}
                    value={Math.min(100, Math.max(0, activeRecordingJob.progressPercent))}
                  />
                </div>
              ) : null}
              <div className="browser-recording-actions">
                {activeRecordingJob ? (
                  <>
                    <button
                      type="button"
                      className="browser-recording-stop"
                      aria-label={t("Stop and save browser recording {title}", { title: pane.title })}
                      disabled={recordingActionPending}
                      onClick={() => void stopRecording()}
                    >
                      <Square aria-hidden="true" />
                      <span>{t("Stop & save")}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={t("Cancel browser recording {title}", { title: pane.title })}
                      disabled={recordingActionPending}
                      onClick={() => void cancelRecording()}
                    >
                      <Trash2 aria-hidden="true" />
                      <span>{t("Discard")}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="browser-recording-start"
                    aria-label={t("Start browser recording {title}", { title: pane.title })}
                    disabled={recordingActionPending || pending}
                    onClick={() => void capture("RECORDING", recordingDurationMs)}
                  >
                    {recordingActionPending ? <Loader2 className="spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
                    <span>{t("Start recording")}</span>
                  </button>
                )}
              </div>
            </div>
          ) : null}
          {browserToolbar.actionMenu ? (
            <div
              className="icon-context-menu"
              role="menu"
              aria-label={t("Action menu {action}", { action: browserToolbar.actionMenu.actionLabel })}
              style={{ left: `${browserToolbar.actionMenu.x}px`, top: `${browserToolbar.actionMenu.y}px` }}
            >
              <button type="button" role="menuitem" onClick={() => browserToolbar.hideAction(browserToolbar.actionMenu!.actionId)}>
                {t("Hide")}
              </button>
            </div>
          ) : null}
        </div>
      </div>
      </div>

      <div className={`browser-workspace${debugOpen ? " with-debugger" : ""}`}>
        <div ref={frameShellRef} className="browser-frame-shell" data-empty={emptyBrowser || stopped ? "true" : undefined}>
          <BrowserCanvas
            key={session?.status === "CLOSED" ? "empty" : session?.sessionId ?? "empty"}
            ref={canvasRef}
            historyLimit={debugOpen && debugTab === "timeline" ? 48 : 1}
            onPresented={() => {
              if (paneRef.current) paneRef.current.dataset.browserPresentedFrames = String(Number(paneRef.current.dataset.browserPresentedFrames ?? 0) + 1);
            }}
            ariaLabel={t("{title} browser frame", { title: pane.title })}
            viewportSize={streamDimensions ?? response?.viewportDimensions ?? viewportSizes[viewport]}
            interactive={!observerOnly && Boolean(session && session.status !== "CLOSED") && !pending}
            source={emptyBrowser ? undefined : activeFrame?.screenshotDataUrl}
            capturedAt={activeFrame?.capturedAt}
            onInput={canvasInput}
            overlay={browserSelect.render}
          />
          {emptyBrowser || stopped || !activeFrame?.screenshotDataUrl ? (
            <div className="browser-frame-empty" role="status">
              {pending || (!status && !error) || (!stopped && !emptyBrowser) ? <><Loader2 className="spin" aria-hidden="true" /><span>{t("Loading browser...")}</span></> : (
                <>
                  <Globe2 aria-hidden="true" />
                  <span>{status?.enabled === false ? status.statusReason : stopped ? t("Browser is stopped.") : t("No open tabs. Use + to open a new tab.")}</span>
                  {stopped && !observerOnly && status?.enabled !== false ? <button type="button" onClick={() => void restartBrowser()} disabled={!status}><Play aria-hidden="true" />{t("Start browser")}</button> : null}
                </>
              )}
            </div>
          ) : null}
          {browserAgent && browserAgent.paneId !== pane.id && !handoff && !emptyBrowser && session?.status !== "CLOSED" ? (
            <button
              type="button"
              className="browser-agent-label"
              data-active={browserAgent.active ? "true" : "false"}
              title={browserAgent.active ? t("Handled by {pane} in room {room}. Click to go to that pane.", { pane: browserAgent.paneName ?? browserAgent.title, room: browserAgent.roomName }) : t("Last handled {time} by {pane} in room {room}. Click to go to that pane.", { time: relativeTime(browserAgent.drivenAt), pane: browserAgent.paneName ?? browserAgent.title, room: browserAgent.roomName })}
              onClick={() => requestNousFocus({ roomId: browserAgent.roomId, paneId: browserAgent.paneId, immediate: true })}
            >
              {browserAgent.active ? "" : `${t("Last:")} `}{[browserAgent.roomName, browserAgent.paneName, browserAgent.title, browserAgent.active ? null : relativeTime(browserAgent.drivenAt)].filter(Boolean).join(" · ")}
            </button>
          ) : null}
          {selectedFrameIndex !== null ? <span className="browser-frame-paused">{t("Frame {n} / {total}", { n: selectedFrameIndex + 1, total: canvasHistoryLength })}</span> : null}
        </div>

        {debugOpen ? (
          <aside className="browser-debug-drawer" aria-label={t("Browser debugger {title}", { title: pane.title })}>
            <div className="browser-debug-tabs" role="tablist" aria-label={t("Browser debug views")}>
              {(["console", "network", "timeline", "artifacts", "agents"] as BrowserDebugTab[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={debugTab === tab}
                  onClick={() => void selectDebugTab(tab)}
                >
                  {({ console: t("Console"), network: t("Network"), timeline: t("Timeline"), artifacts: t("Artifacts"), agents: t("Agents") } as Record<BrowserDebugTab, string>)[tab]}
                </button>
              ))}
              <button type="button" className="browser-debug-close" aria-label={t("Close browser debugger")} title={t("Close debugger")} onClick={() => setDebugOpen(false)}>
                <X aria-hidden="true" />
              </button>
            </div>
            <div className="browser-debug-body">
              {["console", "network"].includes(debugTab) ? (
                <div className="browser-devtools-controls">
                  <input aria-label={t("Filter browser diagnostics")} placeholder={t("Filter events")} value={diagnosticsFilter} onChange={(event) => setDiagnosticsFilter(event.target.value)} />
                  <button type="button" aria-pressed={diagnosticsLive} onClick={() => setDiagnosticsLive((value) => !value)}>{t("Live")}</button>
                  <button type="button" aria-label={t("Refresh browser diagnostics")} disabled={diagnosticsPending} onClick={() => void loadDiagnostics()}><RefreshCw aria-hidden="true" /></button>
                </div>
              ) : null}
              {diagnosticsPending && !diagnostics.events.length ? <span role="status">{t("Loading diagnostics...")}</span> : null}
              {debugTab === "agents" ? (
                <div className="browser-agent-tools">
                  <strong>{t("One browser, shared with your agents")}</strong>
                  <p>{t("Agents in this room can inspect and operate this session. Take control to type or sign in; release control when the agent can continue.")}</p>
                  <dl><dt>{t("Pane")}</dt><dd>{pane.id}</dd><dt>{t("Session")}</dt><dd>{session?.sessionId ?? t("No session")}</dd></dl>
                  <p><code>space_browser_context</code> {t("discovers this room's browsers.")}</p>
                  <p><code>space_browser_devtools</code> {t("reads console errors and network events, including while you hold control.")}</p>
                  <p><code>space_browser_tabs</code>, <code>space_browser_extract_text</code> {t("and")} <code>space_browser_screenshot</code> {t("inspect the page.")}</p>
                  <p><code>space_browser_click</code>, <code>space_browser_type</code>, <code>space_browser_scroll</code> {t("and")} <code>space_browser_navigate</code> {t("operate the same session.")}</p>
                  <p><code>space_browser_request_handoff</code> {t("asks you to complete login, CAPTCHA or MFA inside this browser.")}</p>
                </div>
              ) : null}
              {debugTab === "console" ? (
                consoleEvents.length ? consoleEvents.map((entry) => (
                  <div key={entry.eventId} className={`browser-debug-entry ${entry.level.toLowerCase()}`}>
                    <span>{entry.level}</span><p>{Array.isArray(entry.metadata.values)
                      ? entry.metadata.values.map((value) => typeof value === "string" ? value : JSON.stringify(value)).join(" ")
                      : entry.message}</p><time>{new Date(entry.occurredAt).toLocaleTimeString()}</time>
                  </div>
                )) : <span>{t("No console events")}</span>
              ) : null}
              {debugTab === "network" ? (
                networkEvents.length ? networkEvents.map((entry) => (
                  <div key={entry.eventId} className="browser-debug-entry network">
                    <span>{metadataText(entry.metadata, "method")}</span><strong>{metadataText(entry.metadata, "status")}</strong><p title={metadataText(entry.metadata, "url")}>{metadataText(entry.metadata, "url", entry.message)}</p>
                  </div>
                )) : <span>{t("No network events")}</span>
              ) : null}
              {debugTab === "timeline" ? (
                <>
                  <div className="browser-frame-controls">
                    <button
                      type="button"
                      aria-label={t("Previous browser frame")}
                      title={t("Previous frame")}
                      disabled={canvasHistoryLength === 0 || selectedFrameIndex === 0}
                      onClick={() => setSelectedFrameIndex((current) => {
                        const next = current === null ? Math.max(0, canvasHistoryLength - 2) : Math.max(0, current - 1);
                        canvasRef.current?.showHistory(next);
                        return next;
                      })}
                    >
                      <ChevronLeft aria-hidden="true" />
                    </button>
                    <input
                      type="range"
                      min="0"
                      max={Math.max(0, canvasHistoryLength - 1)}
                      value={selectedFrameIndex ?? Math.max(0, canvasHistoryLength - 1)}
                      aria-label={t("Browser frame timeline")}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        setSelectedFrameIndex(next);
                        canvasRef.current?.showHistory(next);
                      }}
                      disabled={canvasHistoryLength < 2}
                    />
                    <button
                      type="button"
                      aria-label={t("Next browser frame")}
                      title={t("Next frame")}
                      disabled={selectedFrameIndex === null || selectedFrameIndex >= canvasHistoryLength - 1}
                      onClick={() => setSelectedFrameIndex((current) => {
                        const next = current === null || current >= canvasHistoryLength - 1 ? null : current + 1;
                        canvasRef.current?.showHistory(next);
                        return next;
                      })}
                    >
                      <ChevronRight aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => {
                      setSelectedFrameIndex(null);
                      canvasRef.current?.showHistory(null);
                    }} disabled={selectedFrameIndex === null}>{t("Live")}</button>
                  </div>
                  {timelineEvents.length ? timelineEvents.map((entry) => (
                    <div key={entry.eventId} className="browser-debug-entry timeline">
                      <span>{entry.type}</span><p>{entry.message}</p><strong>{entry.frameIndex === null ? "" : `F${entry.frameIndex + 1}`}</strong><time>{new Date(entry.occurredAt).toLocaleTimeString()}</time>
                    </div>
                  )) : <span>{t("No timeline events")}</span>}
                </>
              ) : null}
              {debugTab === "artifacts" ? (
                <>
                  {captureJobs.map((job) => (
                    <div key={job.jobId} className="browser-debug-entry artifact-job">
                      <span>{captureJobWord(job.options.kind)}</span><p>{job.statusReason ?? `${captureJobWord(job.status)} / ${job.progressPercent}%`}</p>
                      <span>{job.artifactIds.length === 1 ? t("1 file") : t("{count} files", { count: job.artifactIds.length })}</span>
                    </div>
                  ))}
                  {persistedRecordings.length > 1 ? (
                    <div className="browser-recording-selector" aria-label={t("Persisted browser recordings")}>
                      {persistedRecordings.map((recordingItem) => (
                        <button
                          key={recordingItem.jobId}
                          type="button"
                          aria-pressed={selectedPersistedRecording?.jobId === recordingItem.jobId}
                          onClick={() => setSelectedRecordingJobId(recordingItem.jobId)}
                        >
                          {recordingItem.jobId}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {selectedPersistedRecording?.manifestArtifact && !recordingManifest && recordingManifestFailedId !== selectedPersistedRecording.manifestArtifact.id ? (
                    <span role="status">
                      {recordingManifestPendingId === selectedPersistedRecording.manifestArtifact.id
                        ? t("Loading recording timeline...")
                        : t("Recording timeline unavailable")}
                    </span>
                  ) : null}
                  {selectedPersistedRecording && (
                    !selectedPersistedRecording.manifestArtifact ||
                    recordingManifest ||
                    recordingManifestFailedId === selectedPersistedRecording.manifestArtifact.id
                  ) ? (
                    <section className="browser-persisted-recording" aria-label={t("Recording {id}", { id: selectedPersistedRecording.jobId })}>
                      <video
                        key={selectedPersistedRecording.jobId}
                        ref={persistedRecordingVideoRef}
                        src={api.artifactFileUrl(selectedPersistedRecording.videoArtifact.id)}
                        controls
                        playsInline
                        preload="metadata"
                        aria-label={t("Persisted browser recording {id}", { id: selectedPersistedRecording.jobId })}
                        onTimeUpdate={(event) => {
                          if (persistedTimeline?.frames.length) {
                            const currentMs = event.currentTarget.currentTime * 1000;
                            let nearest = 0;
                            let distance = Math.abs(persistedTimeline.frames[0]!.elapsedMs - currentMs);
                            for (let index = 1; index < persistedTimeline.frames.length; index += 1) {
                              const nextDistance = Math.abs(persistedTimeline.frames[index]!.elapsedMs - currentMs);
                              if (nextDistance < distance) {
                                nearest = index;
                                distance = nextDistance;
                              }
                            }
                            setPersistedRecordingFrame(nearest);
                          } else if (recordingManifest) {
                            setPersistedRecordingFrame(Math.min(
                              Math.max(0, recordingManifest.frameCount - 1),
                              Math.max(0, Math.round(event.currentTarget.currentTime * recordingManifest.fps))
                            ));
                          }
                        }}
                      />
                      <div className="browser-persisted-recording-controls">
                        <button
                          type="button"
                          aria-label={t("Previous persisted recording frame")}
                          title={t("Previous frame")}
                          disabled={persistedFrameCount <= 0 || persistedRecordingFrame <= 0}
                          onClick={() => stepPersistedRecording(-1)}
                        >
                          <ChevronLeft aria-hidden="true" />
                        </button>
                        <span>
                          {t("Frame {n}", { n: persistedFrameCount > 0 ? Math.min(persistedFrameCount, persistedRecordingFrame + 1) : "-" })}
                          {persistedFrameCount > 0 ? ` / ${persistedFrameCount}` : ""}
                        </span>
                        <button
                          type="button"
                          aria-label={t("Next persisted recording frame")}
                          title={t("Next frame")}
                          disabled={persistedFrameCount <= 0 || persistedRecordingFrame >= persistedFrameCount - 1}
                          onClick={() => stepPersistedRecording(1)}
                        >
                          <ChevronRight aria-hidden="true" />
                        </button>
                      </div>
                      <div className="browser-persisted-recording-timeline">
                        <input
                          type="range"
                          min="0"
                          max={Math.max(0, persistedFrameCount - 1)}
                          value={Math.min(Math.max(0, persistedFrameCount - 1), persistedRecordingFrame)}
                          aria-label={t("Persisted recording timeline")}
                          disabled={persistedFrameCount < 2}
                          onChange={(event) => seekPersistedRecordingFrame(Number(event.target.value))}
                        />
                        <small>
                          {recordingTimelinePending
                            ? t("Loading segments...")
                            : persistedSegments.length > 0
                              ? t("{ready}/{total} segments ready", { ready: persistedSegments.filter((segment) => segment.status === "FINALIZED").length, total: persistedSegments.length })
                              : t("Segment timeline unavailable")}
                        </small>
                      </div>
                    </section>
                  ) : null}
                  {artifactsPending ? <span role="status">{t("Loading browser artifacts...")}</span> : null}
                  {!artifactsPending && artifacts.map((artifact) => (
                    <div key={artifact.id} className="browser-debug-entry artifact">
                      <span>{artifact.kind}</span>
                      <p>
                        <a href={api.artifactFileUrl(artifact.id)} target="_blank" rel="noreferrer" title={t("Open browser artifact")}>
                          {typeof artifact.metadata.artifactFile === "string" ? artifact.metadata.artifactFile : artifact.id}
                        </a>
                        <small>{artifact.pinnedAt ? t("Pinned") : artifact.expiresAt ? t("Expires {time}", { time: new Date(artifact.expiresAt).toLocaleString() }) : t("No expiry")}</small>
                      </p>
                      <button
                        type="button"
                        aria-label={artifact.pinnedAt ? t("Unpin browser artifact {id}", { id: artifact.id }) : t("Pin browser artifact {id}", { id: artifact.id })}
                        aria-pressed={Boolean(artifact.pinnedAt)}
                        title={artifact.pinnedAt ? t("Unpin artifact") : t("Pin artifact")}
                        onClick={() => void toggleArtifactPin(artifact)}
                      >
                        {artifact.pinnedAt ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
                      </button>
                    </div>
                  ))}
                  {!artifactsPending && captureJobs.length === 0 && artifacts.length === 0 ? <span>{t("No browser artifacts")}</span> : null}
                </>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      {captureNotice ? (
        <div className="browser-pane-notice" role="status">
          <span>{captureNotice}</span>
          <button type="button" className="browser-pane-notice-close" aria-label={t("Dismiss message")} onClick={() => setCaptureNotice(null)}>
            <X aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {handoff && controlLease?.status === "ACTIVE" ? <BrowserPasskeyBridge paneId={pane.id} t={t} /> : null}
      {audioState === "blocked" ? <button type="button" className="browser-pane-notice" onClick={resumeAudio}>{t("Resume audio")}</button> : null}
      {error ? (
        <div className="browser-pane-error" role="alert">
          <span>{error}</span>
          <button type="button" className="browser-pane-notice-close" aria-label={t("Dismiss message")} onClick={() => setError(null)}>
            <X aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </section>
  );
}
