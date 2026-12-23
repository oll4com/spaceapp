import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Pane, LiveAudioProviderId } from "@space/contracts";
import {
  CASCADE_LIVE_PROVIDERS,
  getAllLiveAudioProviders,
  getModelsForProvider,
  getVoicesForModel,
  getDefaultModelForProvider,
  getDefaultVoiceForProvider,
  inferProviderFromModel
} from "@space/contracts";
import {
  loadLiveConversationSession,
  mergeTranscriptText,
  type LiveInputPart,
  type LiveSessionHandle,
  type LiveTranscriptItem
} from "./live-session-loader.js";
import { useLiveCoordinator, useLiveSessionState } from "./LiveSessionProvider.js";
import { recordLifecycleDebugEvent } from "../../lifecycle-debug.js";
import { api, type LivePersonalMemoryItem } from "../../api.js";
import { useDockConfirm } from "../dock-kit/DockKit.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { ArrowDown, ArrowUp, Camera, ChartColumn, Check, ChevronDown, Eye, FileText, Mic, MicOff, Monitor, Paperclip, Phone, PhoneOff, Search, Settings, Trash2, Volume2, X, Zap } from "../ui-theme/app-icons.js";
import { createLevelStore, type LevelStore } from "./live-level.js";
import { LIVE_STATUS_LABELS, LiveCaption, LiveOrb, useLiveCaption } from "./useLiveRail.js";
import "./live-pane.css";
import { updateLiveSessionStats } from "./live-stats.js";
import { captureLiveVisual } from "./live-visual-capture.js";
import { noteLiveUserText, noteLiveUserTurn } from "./live-command-origin.js";
import { createRealView, grabVideoFrame, type RealView, type RealViewSource, type RealViewState } from "./live-real-view.js";
import { getSpaceRuntime } from "../../runtime/SpaceRuntime.js";
import { loadLivePaneConfig, saveLivePaneConfig, type LivePaneStoredConfig } from "./live-pane-config.js";
import { createLiveRecorder, type LiveRecorderState } from "./live-recorder.js";
import { readLivePaneDot } from "../agent-pane/dot-home-events.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

function extractTargetNames(toolCall?: LiveTranscriptItem["toolCall"]): string[] {
  if (!toolCall) return [];
  if (Array.isArray(toolCall.targetNames) && toolCall.targetNames.length > 0) {
    return toolCall.targetNames;
  }
  if (!toolCall.query) return [];
  try {
    const parsed = typeof toolCall.query === "object" ? toolCall.query : JSON.parse(toolCall.query);
    if (!parsed || typeof parsed !== "object") return [];
    const names: string[] = [];
    if (typeof parsed.paneName === "string" && parsed.paneName.trim()) {
      names.push(parsed.paneName.trim());
    }
    if (Array.isArray(parsed.paneNames)) {
      for (const n of parsed.paneNames) {
        if (typeof n === "string" && n.trim() && !names.includes(n.trim())) {
          names.push(n.trim());
        }
      }
    }
    if (names.length === 0) {
      if (typeof parsed.paneId === "string" && parsed.paneId.trim()) {
        names.push(parsed.paneId.trim());
      }
      if (Array.isArray(parsed.paneIds)) {
        for (const id of parsed.paneIds) {
          if (typeof id === "string" && id.trim() && !names.includes(id.trim())) {
            names.push(id.trim());
          }
        }
      }
    }
    return names;
  } catch {
    return [];
  }
}

interface LivePaneProps {
  pane: Pane;
  workspaceTextSize?: number;
  mobile?: boolean;
  /** Reports when the pane listens for menu actions (Attach, Camera, Share screen, Real View). */
  onActionsReady?: (ready: boolean) => void;
}

const TIME_ZONE_OPTIONS = [
  { value: "Asia/Jakarta", label: "Indonesia — Jakarta (UTC+7)" },
  { value: "Europe/Athens", label: "Greece — Athens" },
  { value: "UTC", label: "UTC" },
  { value: "Europe/London", label: "United Kingdom — London" },
  { value: "Europe/Berlin", label: "Germany — Berlin" },
  { value: "America/New_York", label: "United States — New York" },
  { value: "America/Los_Angeles", label: "United States — Los Angeles" },
  { value: "Asia/Tokyo", label: "Japan — Tokyo" },
  { value: "Australia/Sydney", label: "Australia — Sydney" }
];

const INITIAL_DELEGATED_MODELS = [
  "gpt-4o",
  "gpt-4o-mini",
  "gpt-5.5",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-5.4-nano",
  "o3",
  "o4-mini",
  "chat-latest",
  "gpt-3.5-turbo",
  "gpt-5.5-pro",
  "gpt-5.4-mini",
  "gpt-5.4",
  "gpt-5.4-pro",
  "gpt-5.3-chat-latest",
  "gpt-5.3-codex",
  "gpt-5.2",
  "gpt-5.2-chat-latest",
  "gpt-5.2-codex",
  "gpt-5.2-pro",
  "gpt-5.1",
  "gpt-5.1-chat-latest",
  "gpt-5.1-codex",
  "gpt-5",
  "gpt-5-mini",
  "gpt-5-nano",
  "gpt-5-pro",
  "o3-mini",
  "o3-pro",
  "o1",
  "o1-mini",
  "o1-pro",
  "gpt-4-turbo",
  "gpt-4"
];

const REASONING_EFFORTS = [
  { value: "minimal", label: "minimal" },
  { value: "low", label: "low" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
  { value: "xhigh", label: "xhigh" }
];

function loadStoredPersonalMemories(): LivePersonalMemoryItem[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem("space_live_personal_memory") : null;
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch { /* best-effort: nothing to do if it fails */ }
  return [];
}

function saveStoredPersonalMemories(items: LivePersonalMemoryItem[]) {
  try { localStorage.setItem("space_live_personal_memory", JSON.stringify(items)); } catch { /* best-effort: nothing to do if it fails */ }
}

type ModelKind = "conversation" | "transcription";
const kindModels = (providerId: LiveAudioProviderId, kind: ModelKind) =>
  getModelsForProvider(providerId).filter((m) => m.capabilities.speechToSpeech === (kind === "conversation"));

function LiveMicLevelMeter({ store }: { store: LevelStore }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const percent = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return (
    <div className="live-mic-level" role="meter" aria-label={t("Microphone level")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <div className="live-mic-level-fill" style={{ transform: `scaleX(${percent / 100})` }} />
    </div>
  );
}

// Owns the one-second clock tick so it does not re-render the whole pane.
function LiveClockTime({ timeZone }: { timeZone: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <>{new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(now)}</>;
}

/** One collapsible group of Live settings. */
function SettingsSection({ title, open = true, onToggle, children }: { title: string; open?: boolean; onToggle?: (open: boolean) => void; children: ReactNode }) {
  return (
    <details className="live-settings-section" open={open} onToggle={(event) => onToggle?.(event.currentTarget.open)}>
      <summary>{title}<ChevronDown aria-hidden="true" /></summary>
      <div className="live-settings-fields">{children}</div>
    </details>
  );
}

function ToolTargets({ toolCall }: { toolCall?: LiveTranscriptItem["toolCall"] }) {
  const targets = extractTargetNames(toolCall);
  return targets.length === 0 ? null : (
    <span className="live-tool-target-chips">
      {targets.map((target) => <span key={target} className="live-pane-target-chip">{target}</span>)}
    </span>
  );
}

export function LivePane({ pane, workspaceTextSize = 14, mobile = false, onActionsReady }: LivePaneProps) {
  const uiLanguage = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(uiLanguage, text, vars);
  const initialConfig = useRef<LivePaneStoredConfig | null>(null);
  if (!initialConfig.current) {
    initialConfig.current = loadLivePaneConfig(pane.id);
  }
  const cfg = initialConfig.current;
  const [streamingMode, setStreamingMode] = useState(cfg.streamingMode ?? false);
  const coordinator = useLiveCoordinator();
  const sharedState = useLiveSessionState();
  const shared = !streamingMode && coordinator !== null;

  const [personalMemories, setPersonalMemories] = useState<LivePersonalMemoryItem[]>(() => loadStoredPersonalMemories());
  const memoryRevisionRef = useRef<number | undefined>(undefined);
  const [personalMemoryCollapsed, setPersonalMemoryCollapsed] = useState(cfg.personalMemoryCollapsed ?? false);
  const [newMemoryKey, setNewMemoryKey] = useState("");
  const [newMemoryValue, setNewMemoryValue] = useState("");

  const [prompt, setPrompt] = useState(cfg.prompt ?? "");
  const initialProvider: LiveAudioProviderId =
    cfg.provider ?? (cfg.voiceModel ? inferProviderFromModel(cfg.voiceModel) : "openai");
  const [provider, setProvider] = useState<LiveAudioProviderId>(initialProvider);
  const assistantName = provider === "google" ? "Gemini Live" : provider === "amazon" ? "Nova Sonic" : provider === "local" ? "Local Qwen"
    : provider === "vercel" ? "GPT-Live (Vercel)"
    : CASCADE_LIVE_PROVIDERS.has(provider) ? getAllLiveAudioProviders().find((item) => item.id === provider)?.displayName ?? provider : "GPT-Live";
  const [voiceModel, setVoiceModel] = useState(
    cfg.voiceModel ?? getDefaultModelForProvider(initialProvider)
  );
  // Conversation models answer by voice; transcription models only write what they hear.
  const [modelKind, setModelKind] = useState<ModelKind>(() =>
    getModelsForProvider(initialProvider).find((m) => m.id === voiceModel)?.capabilities.speechToSpeech === false ? "transcription" : "conversation");
  const [voice, setVoice] = useState(
    cfg.voice ?? getDefaultVoiceForProvider(initialProvider)
  );
  const [language, setLanguage] = useState<"auto" | "el" | "en">(cfg.language === "el" ? "el" : "auto");
  const [timeZone, setTimeZone] = useState(cfg.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC");
  const [opening, setOpening] = useState(cfg.opening?.trim() || "");
  const [voicePrompt, setVoicePrompt] = useState(cfg.voicePrompt ?? "");

  const [delegatedType] = useState<"responses" | "client">("responses");
  const [delegatedModel, setDelegatedModel] = useState(cfg.delegatedModel ?? "gpt-5.6-terra");
  const [modelsList, setModelsList] = useState<string[]>(() => {
    const base = [...INITIAL_DELEGATED_MODELS];
    if (cfg.delegatedModel && !base.includes(cfg.delegatedModel)) {
      base.unshift(cfg.delegatedModel);
    }
    return base;
  });
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const modelPickerRef = useRef<HTMLDivElement | null>(null);
  const [reasoningEffort, setReasoningEffort] = useState<"minimal" | "low" | "medium" | "high" | "xhigh">(
    cfg.reasoningEffort && cfg.reasoningEffort !== "medium" ? cfg.reasoningEffort : "minimal"
  );
  const [webSearch, setWebSearch] = useState(cfg.webSearch ?? true);
  const [delegatedPrompt, setDelegatedPrompt] = useState(cfg.delegatedPrompt ?? "");
  const [spaceMemoryEnabled, setSpaceMemoryEnabled] = useState(cfg.spaceMemoryEnabled ?? true);
  const [enableMcpTools, setEnableMcpTools] = useState(cfg.enableMcpTools ?? true);
  const [enableProfileMemory, setEnableProfileMemory] = useState(cfg.enableProfileMemory ?? true);
  const [voiceOnly, setVoiceOnly] = useState(cfg.voiceOnly ?? false);
  const [showToolCalls, setShowToolCalls] = useState(cfg.showToolCalls ?? false);
  const [recordSession, setRecordSession] = useState(cfg.recordSession ?? false);
  const [recording, setRecording] = useState<LiveRecorderState | null>(null);
  const recorderRef = useRef<ReturnType<typeof createLiveRecorder> | null>(null);

  const [newMemoryCategory, setNewMemoryCategory] = useState<"core" | "profile" | "preference" | "fact" | "instruction" | "note">("profile");

  const availableModels = kindModels(provider, modelKind);
  const availableVoices = getVoicesForModel(provider, voiceModel);

  const handleProviderChange = (newProvider: LiveAudioProviderId, kind = modelKind) => {
    setProvider(newProvider);
    const models = kindModels(newProvider, kind);
    const modelDef = models.find((m) => m.id === getDefaultModelForProvider(newProvider)) ?? models[0];
    setVoiceModel(modelDef?.id ?? getDefaultModelForProvider(newProvider));
    setVoice(modelDef?.defaultVoice ?? getDefaultVoiceForProvider(newProvider));
  };

  const handleKindChange = (kind: ModelKind) => {
    setModelKind(kind);
    if (kindModels(provider, kind).length) { handleProviderChange(provider, kind); return; }
    const next = getAllLiveAudioProviders().find((p) => providerStatus[p.id]?.configured !== false && kindModels(p.id, kind).length)
      ?? getAllLiveAudioProviders().find((p) => kindModels(p.id, kind).length);
    if (next) handleProviderChange(next.id, kind);
  };

  const handleModelChange = (newModelId: string) => {
    setVoiceModel(newModelId);
    const modelDef = availableModels.find((m) => m.id === newModelId);
    if (modelDef?.defaultVoice) {
      setVoice(modelDef.defaultVoice);
    }
  };

  useEffect(() => {
    if (availableVoices.length > 0 && !availableVoices.some((v) => v.id === voice)) {
      const modelDef = availableModels.find((m) => m.id === voiceModel);
      const fallbackVoice = (modelDef?.defaultVoice && availableVoices.some((v) => v.id === modelDef.defaultVoice))
        ? modelDef.defaultVoice
        : availableVoices[0]!.id;
      setVoice(fallbackVoice);
    }
  }, [availableVoices, voice, voiceModel, availableModels]);

  const [status, setStatus] = useState<"idle" | "connecting" | "active" | "listening" | "thinking" | "speaking" | "error">("idle");
  const storageKey = streamingMode
    ? `space_streaming_live_pane_transcripts_${pane.id}`
    : pane.roomId ? `space_live_room_transcripts_${pane.roomId}` : `space_live_pane_transcripts_${pane.id}`;
  const [transcripts, setTranscripts] = useState<LiveTranscriptItem[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey) || (!streamingMode && sessionStorage.getItem(`space_live_pane_transcripts_${pane.id}`));
      return raw ? (JSON.parse(raw) as LiveTranscriptItem[]) : [];
    } catch {
      return [];
    }
  });
  const liveCaption = useLiveCaption(transcripts);

  const handleClearConversationAndLogs = useCallback(async () => {
    const now = Date.now();
    if (now - (clearGuardRef.current || 0) < 1500) return;
    clearGuardRef.current = now;
    if (shared) {
      if (pane.roomId) {
        await coordinator.clearRoom(pane.roomId);
      } else {
        await coordinator.clearAll();
      }
      setTranscripts([]);
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.removeItem(storageKey);
        }
      } catch { /* best-effort: nothing to do if it fails */ }
      return;
    }
    setTranscripts([]);
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(storageKey);
      }
    } catch { /* best-effort: nothing to do if it fails */ }
    if (pane.roomId && !streamingMode) {
      void api.clearVoiceRealtimeLogs(pane.roomId);
    }
    if (typeof window !== "undefined" && !streamingMode) {
      window.dispatchEvent(new CustomEvent("space-live-clear-transcripts", {
        detail: { roomId: pane.roomId || "global" }
      }));
    }
  }, [pane.roomId, storageKey, streamingMode, shared, coordinator]);

  useEffect(() => {
    if (shared) return;
    const onClear = () => {
      void handleClearConversationAndLogs();
    };
    window.addEventListener("space-live-rail-clear-conversation", onClear);
    window.addEventListener("space-live-clear-transcripts", onClear);
    return () => {
      window.removeEventListener("space-live-rail-clear-conversation", onClear);
      window.removeEventListener("space-live-clear-transcripts", onClear);
    };
  }, [handleClearConversationAndLogs, shared]);

  const syncStateRef = useRef({
    paneId: pane.id,
    transcriptCount: transcripts.length,
    delegatedType,
    showToolCalls,
    recordSession,
    paneModelId: pane.modelId,
    paneProviderId: pane.providerId,
    paneReasoningEffort: pane.reasoningEffort,
    cfgDelegatedModel: cfg.delegatedModel
  });
  syncStateRef.current = {
    paneId: pane.id,
    transcriptCount: transcripts.length,
    delegatedType,
    showToolCalls,
    recordSession,
    paneModelId: pane.modelId,
    paneProviderId: pane.providerId,
    paneReasoningEffort: pane.reasoningEffort,
    cfgDelegatedModel: cfg.delegatedModel
  };

  useEffect(() => {
    const handleSync = (event: Event) => {
      if (streamingMode || shared) return;
      if (sessionRef.current) return;
      const customEvent = event as CustomEvent<{ roomId?: string; item?: LiveTranscriptItem; sourcePaneId?: string }>;
      if (customEvent.detail?.sourcePaneId === syncStateRef.current.paneId) return;
      const item = customEvent.detail?.item;
      if (!item) return;
      const targetRoom = customEvent.detail?.roomId;
      if (targetRoom && pane.roomId && targetRoom !== pane.roomId && targetRoom !== "global") return;
      setTranscripts((prev) => {
        if (item.isDelta) {
          const last = prev[prev.length - 1];
          if (last && last.role === item.role && (last.id === item.id || !item.id)) {
            return [
              ...prev.slice(0, -1),
              { ...last, text: mergeTranscriptText(last.text, item.text) }
            ];
          }
          const existingIdx = prev.findIndex((candidate) => candidate.id === item.id);
          if (existingIdx !== -1) {
            const next = [...prev];
            next[existingIdx] = { ...next[existingIdx]!, text: mergeTranscriptText(next[existingIdx]!.text, item.text) };
            return next;
          }
          return [...prev, { ...item, isDelta: false }];
        }
        const existingIdx = prev.findIndex((candidate) => candidate.id === item.id);
        if (existingIdx !== -1) {
          const next = [...prev];
          next[existingIdx] = { ...next[existingIdx]!, ...item, text: item.text || next[existingIdx]!.text };
          return next;
        }
        const trimmedNewText = (item.text || "").trim();
        if (trimmedNewText) {
          const recentWindow = prev.slice(-5);
          if (recentWindow.some((cand) => cand.role === item.role && cand.text.trim() === trimmedNewText)) {
            return prev;
          }
          if (item.role === "user") {
            const prefixMatchIdx = prev.findLastIndex(
              (cand) => cand.role === "user" &&
                cand.text.trim().length > 0 &&
                trimmedNewText.startsWith(cand.text.trim()) &&
                trimmedNewText.length >= cand.text.trim().length
            );
            if (prefixMatchIdx !== -1 && prev.length - prefixMatchIdx <= 3) {
              const next = [...prev];
              next[prefixMatchIdx] = { ...next[prefixMatchIdx]!, ...item, text: item.text };
              return next;
            }
          }
        }
        return [...prev, item];
      });
    };
    window.addEventListener("space-live-transcript-sync", handleSync);
    return () => {
      window.removeEventListener("space-live-transcript-sync", handleSync);
    };
  }, [pane.roomId, streamingMode, shared]);

  useEffect(() => {
    if (shared) return;
    try {
      const trimmed = transcripts.length > 200 ? transcripts.slice(-200) : transcripts;
      localStorage.setItem(storageKey, JSON.stringify(trimmed));
      if (!streamingMode) sessionStorage.setItem(`space_live_pane_transcripts_${pane.id}`, JSON.stringify(trimmed));
    } catch { /* best-effort: nothing to do if it fails */ }
  }, [storageKey, pane.id, transcripts, streamingMode, shared]);

  useEffect(() => {
    if (!shared && !streamingMode && pane.roomId && syncStateRef.current.transcriptCount === 0) {
      try {
        if (typeof api?.getVoiceRealtimeHistory === "function") {
          void api.getVoiceRealtimeHistory(pane.roomId, 30).then((res) => {
            if (res?.ok && res.items && res.items.length > 0) {
              const loaded: LiveTranscriptItem[] = res.items.map((item, idx) => ({
                id: item.id || `hist_${idx}_${Date.now()}`,
                role: item.role === "tool" ? "system" : item.role,
                text: item.text,
                timestamp: new Date(item.timestamp).toLocaleTimeString(),
                createdAtMs: item.createdAtMs
              }));
              setTranscripts(loaded);
            }
          }).catch(() => {});
        }
      } catch {
        // Runtime or api not available in some test environments
      }
    }
  }, [pane.roomId, streamingMode, shared]);
  const [error, setError] = useState<string | null>(null);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState(cfg.selectedDeviceId ?? "");
  const [muted, setMuted] = useState(false);
  // Levels of the separate streaming session; the shared session has its own.
  const [micLevel] = useState(createLevelStore);
  const [micSilent, setMicSilent] = useState(false);
  const [pendingInputs, setPendingInputs] = useState<LiveInputPart[]>([]);
  const [draft, setDraft] = useState("");
  const sendingRef = useRef(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const visualCaptureRef = useRef<AbortController | null>(null);
  useEffect(() => () => { visualCaptureRef.current?.abort(); }, [pane.id, pane.roomId]);
  // Stage 6 Real View: a continuous, user-started view of the screen or camera.
  const realViewRef = useRef<RealView | null>(null);
  const [realViewOpen, setRealViewOpen] = useState(false);
  const [realView, setRealView] = useState<RealViewState | null>(null);
  const [realViewClock, setRealViewClock] = useState(() => Date.now());
  useEffect(() => () => { realViewRef.current?.stop(); realViewRef.current = null; }, [pane.id, pane.roomId]);
  useEffect(() => {
    const recorder = createLiveRecorder({
      roomId: pane.roomId, paneId: pane.id,
      getHandle: () => (shared ? coordinator.getSnapshot()?.handle ?? null : sessionRef.current),
      // One recording per switch-on: a saved (or failed) recording turns the switch off, so nothing restarts on its own.
      onState: (next) => { setRecording(next); if (next.status === "error" || next.status === "saved") setRecordSession(false); }
    });
    recorderRef.current = recorder;
    return () => { recorder.stop(); recorderRef.current = null; };
  }, [pane.id, pane.roomId, shared, coordinator]);
  // The shared session's handle changes on a reconnect: the recording follows the new one.
  useEffect(() => { recorderRef.current?.retap(); }, [sharedState?.handle]);
  useEffect(() => {
    if (realView?.status !== "live") return;
    const timer = setInterval(() => setRealViewClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [realView?.status]);

  // This ref owns only the separate public streaming session.
  const sessionRef = useRef<LiveSessionHandle | null>(null);
  useEffect(() => {
    if (!shared || !sharedState) return;
    setStatus(sharedState.status);
    setMuted(sharedState.muted);
    setError(sharedState.error);
    setMicSilent(sharedState.micSilent);
    setTranscripts(sharedState.transcripts.filter(item => item.roomId === pane.roomId));
  }, [shared, sharedState, pane.roomId]);
  const sessionGenerationRef = useRef(0);
  const startPendingRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const { confirm, cancelConfirm, confirmDialog } = useDockConfirm();
  // A question outlives neither its voice connection nor (confirmStreamingAction) 30 seconds: a late click would act on an old request.
  useEffect(() => { if (status === "idle" || status === "error" || status === "connecting") cancelConfirm(); }, [status, cancelConfirm]);
  const reconnectInFlightRef = useRef(false);
  const reconnectWindowRef = useRef<{ startedAt: number; attempts: number }>({ startedAt: 0, attempts: 0 });
  const clearGuardRef = useRef<number>(0);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const [followFeed, setFollowFeed] = useState(true);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const settingsButtonRef = useRef<HTMLButtonElement | null>(null);
  const settingsCloseRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const {
      showToolCalls: latestShowToolCalls,
      recordSession: latestRecordSession,
      delegatedType: latestDelegatedType,
      paneModelId,
      paneProviderId,
      paneReasoningEffort
    } = syncStateRef.current;
    saveLivePaneConfig(pane.id, {
      streamingMode,
      provider,
      prompt,
      voiceModel,
      voice,
      language,
      timeZone,
      opening,
      voicePrompt,
      delegatedModel,
      reasoningEffort,
      webSearch,
      delegatedPrompt,
      spaceMemoryEnabled,
      enableMcpTools,
      enableProfileMemory,
      selectedDeviceId,
      voiceOnly,
      showToolCalls: latestShowToolCalls,
      recordSession: latestRecordSession,
      personalMemoryCollapsed,
      personalMemories
    }, true);
    updateLiveSessionStats((prev) => {
      if (!prev.sessionActive) {
        return {
          model: voiceModel,
          delegatedModel,
          delegatedReasoningEffort: reasoningEffort,
          delegatedType: latestDelegatedType,
          voice,
          language,
          webSearch
        };
      }
      return {};
    });
    if (pane.id && (paneModelId !== voiceModel || paneProviderId !== provider || paneReasoningEffort !== reasoningEffort)) {
      void api.updatePane?.(pane.id, {
        modelId: voiceModel,
        providerId: provider,
        reasoningEffort
      })?.catch?.(() => {});
    }
  }, [
    pane.id,
    streamingMode,
    provider,
    prompt,
    voiceModel,
    voice,
    language,
    timeZone,
    opening,
    voicePrompt,
    delegatedModel,
    reasoningEffort,
    webSearch,
    delegatedPrompt,
    spaceMemoryEnabled,
    enableMcpTools,
    enableProfileMemory,
    selectedDeviceId,
    voiceOnly,
    personalMemoryCollapsed,
    personalMemories
  ]);

  useEffect(() => {
    let active = true;
    try {
      if (typeof api?.getLivePersonalMemory === "function") {
        void api.getLivePersonalMemory().then((response) => {
          if (active && Array.isArray(response.items)) {
            memoryRevisionRef.current = response.revision;
            setPersonalMemories(response.items);
            saveStoredPersonalMemories(response.items);
          }
        }).catch(() => undefined);
      }
    } catch {
      // Runtime or api not available in some test environments
    }
    return () => { active = false; };
  }, []);

  async function savePersonalMemory() {
    const key = newMemoryKey.trim();
    const value = newMemoryValue.trim();
    if (!key || !value) return;
    try {
      const response = await api.saveLivePersonalMemory({ key, value, category: newMemoryCategory, expectedRevision: memoryRevisionRef.current });
      memoryRevisionRef.current = response.revision;
      setPersonalMemories((current) => {
        const next = [...current.filter((item) => item.key.toLowerCase() !== key.toLowerCase()), response.item];
        saveStoredPersonalMemories(next);
        return next;
      });
      setNewMemoryKey("");
      setNewMemoryValue("");
    } catch {
      setError("Personal memory could not be saved. Your input has been preserved.");
    }
  }

  async function deletePersonalMemory(item: LivePersonalMemoryItem) {
    try {
      const result = await api.deleteLivePersonalMemory(item.id, memoryRevisionRef.current);
      if (!result.ok) throw new Error("Delete was not confirmed.");
      memoryRevisionRef.current = result.revision;
    } catch {
      setError("Personal memory could not be deleted. Please try again.");
      return;
    }
    setPersonalMemories((current) => {
      const next = current.filter((candidate) => candidate.id !== item.id);
      saveStoredPersonalMemories(next);
      return next;
    });
  }

  useEffect(() => {
    recordLifecycleDebugEvent({
      type: "component_mounted",
      scope: "LivePane",
      detail: `pane=${pane.title}`,
      paneId: pane.id,
      paneMode: pane.mode
    });
    return () => {
      recordLifecycleDebugEvent({
        type: "component_unmounted",
        scope: "LivePane",
        detail: `pane=${pane.title}`,
        paneId: pane.id,
        paneMode: pane.mode
      });
    };
  }, [pane.id, pane.mode, pane.title]);

  useEffect(() => {
    async function getDevices() {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioInputs = devices.filter((d) => d.kind === "audioinput");
        setAudioDevices(audioInputs);
      } catch { /* best-effort: nothing to do if it fails */ }
    }
    void getDevices();
  }, []);

  // New words scroll into view only while the reader is at the end; scrolling up to read is never interrupted.
  useLayoutEffect(() => {
    const feed = feedRef.current;
    if (feed && followFeed) feed.scrollTop = feed.scrollHeight;
  }, [transcripts, followFeed, voiceOnly, showToolCalls]);

  useEffect(() => { if (settingsOpen) settingsCloseRef.current?.focus(); }, [settingsOpen]);

  useEffect(() => {
    let active = true;
    async function loadModels() {
      try {
        const res = await api.openAiModels();
        if (active && res.models && res.models.length > 0) {
          const priority = [
            "gpt-4o",
            "gpt-4o-mini",
            "gpt-5.5",
            "gpt-5.6-sol",
            "gpt-5.6-terra",
            "gpt-5.6-luna",
            "gpt-5.4-nano",
            "o3",
            "o4-mini",
            "chat-latest",
            "gpt-3.5-turbo"
          ];
          const set = new Set(res.models);
          const initialDelegatedModel = syncStateRef.current.cfgDelegatedModel;
          if (initialDelegatedModel && !set.has(initialDelegatedModel)) {
            set.add(initialDelegatedModel);
          }
          const head = priority.filter((m) => set.has(m));
          const tail = Array.from(set).filter((m) => !priority.includes(m)).sort();
          setModelsList([...head, ...tail]);
        }
      } catch {
        // Keeps initial models
      }
    }
    void loadModels();
    return () => {
      active = false;
    };
  }, []);

  // A provider Space has no credentials for is shown disabled with the API's reason, so it can never be picked and fail.
  const [providerStatus, setProviderStatus] = useState<Record<string, { configured?: boolean; missingReason?: string }>>({});
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.liveAudioProviders();
        if (active) setProviderStatus(Object.fromEntries(res.providers.map((p) => [p.id, p])));
      } catch {
        // The registry list stays selectable when the status cannot be read
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  // A saved provider that is off (no keys, or turned off in Space Gateway) moves to the first one that works, so Start never fails on it.
  useEffect(() => {
    if (providerStatus[provider]?.configured !== false || status !== "idle") return;
    const next = getAllLiveAudioProviders().find((p) => providerStatus[p.id]?.configured === true && kindModels(p.id, modelKind).length);
    if (next) handleProviderChange(next.id);
  }, [providerStatus]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the status arrives

  useEffect(() => {
    if (!modelPickerOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (modelPickerRef.current && !modelPickerRef.current.contains(event.target as Node)) {
        setModelPickerOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setModelPickerOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [modelPickerOpen]);

  const filteredModels = modelsList.filter((m) =>
    m.toLowerCase().includes(modelSearch.trim().toLowerCase())
  );

  function closeSettings() {
    setSettingsOpen(false);
    requestAnimationFrame(() => settingsButtonRef.current?.focus());
  }

  function changeStreamingMode(next: boolean) {
    if (status !== "idle" && status !== "error") return;
    if (next && provider !== "openai" && provider !== "google" && provider !== "vercel") {
      handleProviderChange("openai");
    }
    const nextKey = next
      ? `space_streaming_live_pane_transcripts_${pane.id}`
      : pane.roomId ? `space_live_room_transcripts_${pane.roomId}` : `space_live_pane_transcripts_${pane.id}`;
    try {
      const raw = localStorage.getItem(nextKey) || (!next && sessionStorage.getItem(`space_live_pane_transcripts_${pane.id}`));
      setTranscripts(raw ? JSON.parse(raw) as LiveTranscriptItem[] : []);
    } catch { setTranscripts([]); }
    setStreamingMode(next);
    setError(null);
  }

  async function handleToggleSession() {
    if (shared) {
      coordinator.configure({ provider, model: voiceModel, language, voice, opening, prompt: [prompt, voicePrompt].filter(Boolean).join("\n\n"),
        delegatedModel, delegatedType, delegatedReasoningEffort: reasoningEffort, delegatedWebSearch: webSearch, delegatedPrompt,
        audioDeviceId: selectedDeviceId || undefined, enableSpaceMemory: spaceMemoryEnabled, enableMcpTools, enableProfileMemory, timeZone });
      coordinator.toggle(); return;
    }
    if (startPendingRef.current || status === "connecting") return;
    const activeGlobal = !streamingMode && typeof window !== "undefined" ? window.__SPACE_ACTIVE_LIVE_SESSION__ : null;
    if ((status !== "idle" && status !== "error") || activeGlobal) {
      cancelPendingSession();
      if (activeGlobal?.handle) {
        try { activeGlobal.handle.close(); } catch { /* best-effort: nothing to do if it fails */ }
      }
      if (sessionRef.current && sessionRef.current !== activeGlobal?.handle) {
        try { sessionRef.current.close(); } catch { /* best-effort: nothing to do if it fails */ }
      }
      if (!streamingMode && typeof window !== "undefined") {
        window.__SPACE_ACTIVE_LIVE_SESSION__ = null;
      }
      sessionRef.current = null;
      setStatus("idle");
      micLevel.set(0);
      setMicSilent(false);
      window.dispatchEvent(new CustomEvent("space-live-pane-status", {
        detail: { paneId: pane.id, rail: true, status: "idle" }
      }));
      return;
    }

    setError(null);
    setMicSilent(false);
    const generation = ++sessionGenerationRef.current;
    const isCurrent = () => sessionGenerationRef.current === generation;
    let ended = false;
    startPendingRef.current = true;
    setStatus("connecting");
    try {
      const combinedPrompt = streamingMode ? "" : [prompt.trim(), voicePrompt.trim()].filter(Boolean).join("\n\n");
      const initialMemories = streamingMode ? [] : personalMemories.length > 0 ? personalMemories : loadStoredPersonalMemories();
      if (!streamingMode) void api.getLivePersonalMemory().then((res) => {
        if (res?.items) {
          setPersonalMemories(res.items);
          memoryRevisionRef.current = res.revision;
          saveStoredPersonalMemories(res.items);
        }
      }).catch(() => undefined);
      const openLiveConversationSession = await loadLiveConversationSession();
        if (!isCurrent()) return;
        const handle = await openLiveConversationSession(
        {
          streamingMode,
          confirmStreamingAction: async (action, name) => {
            const expiry = window.setTimeout(cancelConfirm, 30_000);
            const accepted = await confirm(
              action.action === "REPLY" ? { title: t("Send this reply on {platform}?", { platform: action.platform }), message: action.message, confirmLabel: t("Send"), cancelLabel: t("Cancel"), tone: "primary" }
                : action.action === "PAUSE" ? { title: t("Pause the streaming bot?"), confirmLabel: t("Pause"), cancelLabel: t("Cancel") }
                : action.action === "TIMEOUT" ? { title: t("Time out {name} for {minutes} minutes?", { name, minutes: action.durationSeconds / 60 }), confirmLabel: t("Time out"), cancelLabel: t("Cancel") }
                : { title: t("Undo the timeout of {name}?", { name }), confirmLabel: t("Undo"), cancelLabel: t("Cancel"), tone: "primary" });
            window.clearTimeout(expiry);
            return accepted && isCurrent();
          },
          paneId: pane.id,
          roomId: pane.roomId,
          provider,
          model: voiceModel,
          language: streamingMode ? "en" : language,
          voice,
          opening: streamingMode ? undefined : opening.trim() || undefined,
          prompt: combinedPrompt || undefined,
          delegatedModel,
          delegatedType,
          delegatedReasoningEffort: reasoningEffort,
          delegatedWebSearch: streamingMode ? false : webSearch,
          delegatedPrompt: streamingMode ? undefined : delegatedPrompt.trim() || undefined,
          audioDeviceId: (audioDevices.length === 0 || audioDevices.some((d) => d.deviceId === selectedDeviceId)) ? (selectedDeviceId || undefined) : undefined,
          enableSpaceMemory: streamingMode ? false : spaceMemoryEnabled,
          enableMcpTools: streamingMode ? false : enableMcpTools,
          enableProfileMemory: streamingMode ? false : enableProfileMemory,
          timeZone,
          calledDot: streamingMode ? undefined : readLivePaneDot(pane.id) ?? undefined,
          personalMemories: initialMemories,
          transcripts: streamingMode ? [] : transcripts
        },
        {
          onStatusChange: (newStatus) => {
            if (!isCurrent()) return;
            setStatus(newStatus);
            if (newStatus === "idle" || newStatus === "error") {
              ended = true;
              micLevel.set(0);
              setMicSilent(false);
              if (typeof window !== "undefined" && window.__SPACE_ACTIVE_LIVE_SESSION__?.handle === sessionRef.current) {
                window.__SPACE_ACTIVE_LIVE_SESSION__ = null;
              }
              sessionRef.current = null;
            }
          },
          onReconnect: (reconnect) => {
            if (!isCurrent()) return;
            const now = Date.now();
            const windowState = reconnectWindowRef.current;
            if (now - windowState.startedAt > 60_000) {
              windowState.startedAt = now;
              windowState.attempts = 0;
            }
            if (reconnectInFlightRef.current || windowState.attempts >= 3) {
              setError("Google Gemini Live could not reconnect automatically after the provider closed the session.");
              setStatus("error");
              return;
            }
            windowState.attempts += 1;
            reconnectInFlightRef.current = true;
            setStatus("connecting");
            reconnectTimerRef.current = window.setTimeout(() => {
              reconnectTimerRef.current = null;
              if (!isCurrent()) return;
              ended = false;
              void reconnect().then((nextHandle) => {
                if (!isCurrent() || ended) {
                  nextHandle.close();
                  return;
                }
                sessionRef.current = nextHandle;
                recorderRef.current?.retap();
                if (typeof window !== "undefined") {
                  window.__SPACE_ACTIVE_LIVE_SESSION__ = {
                    handle: nextHandle,
                    source: "pane",
                    paneId: pane.id,
                    roomId: pane.roomId
                  };
                }
                setError(null);
              }).catch((err) => {
                if (!isCurrent()) return;
                setError(err instanceof Error ? err.message : "Google Gemini Live reconnect failed.");
                setStatus("error");
              }).finally(() => {
                if (isCurrent()) reconnectInFlightRef.current = false;
              });
            }, Math.min(4000, 500 * windowState.attempts));
          },
          onTranscriptUpdate: (item) => {
            if (!isCurrent()) return;
            if (item.role === "user" && !item.isDelta) noteLiveUserText(item.text);
            if (typeof window !== "undefined" && !streamingMode) {
              window.dispatchEvent(new CustomEvent("space-live-transcript-sync", {
                detail: { roomId: pane.roomId || "global", item, sourcePaneId: pane.id }
              }));
            }
            setTranscripts((prev) => {
              if (item.isDelta) {
                const last = prev[prev.length - 1];
                if (last && last.role === item.role && last.id === item.id) {
                  return [
                    ...prev.slice(0, -1),
                    { ...last, text: mergeTranscriptText(last.text, item.text) }
                  ];
                }
                const existingIdx = prev.findIndex((candidate) => candidate.id === item.id);
                if (existingIdx !== -1) {
                  const existing = prev[existingIdx];
                  if (existing) {
                    const next = [...prev];
                    next[existingIdx] = { ...existing, text: mergeTranscriptText(existing.text, item.text) };
                    return next;
                  }
                }
                return [...prev, { ...item, isDelta: false }];
              }
              const existingIdx = prev.findIndex((candidate) => candidate.id === item.id);
              if (existingIdx !== -1) {
                const existing = prev[existingIdx];
                if (existing) {
                  const next = [...prev];
                  next[existingIdx] = { ...existing, ...item, text: item.text || existing.text };
                  return next;
                }
              }
              const trimmedNewText = (item.text || "").trim();
              if (trimmedNewText) {
                const recentWindow = prev.slice(-5);
                if (recentWindow.some((cand) => cand.role === item.role && cand.text.trim() === trimmedNewText)) {
                  return prev;
                }
                if (item.role === "user") {
                  const prefixMatchIdx = prev.findLastIndex(
                    (cand) => cand.role === "user" &&
                      cand.text.trim().length > 0 &&
                      trimmedNewText.startsWith(cand.text.trim()) &&
                      trimmedNewText.length >= cand.text.trim().length
                  );
                  if (prefixMatchIdx !== -1 && prev.length - prefixMatchIdx <= 3) {
                    const next = [...prev];
                    next[prefixMatchIdx] = { ...next[prefixMatchIdx]!, ...item, text: item.text };
                    return next;
                  }
                }
              }
              return [...prev, item];
            });
          },
          onRemoteStream: (stream) => {
            if (!isCurrent()) return;
            if (remoteAudioRef.current) {
              remoteAudioRef.current.srcObject = stream;
              remoteAudioRef.current.play().catch((err) => console.warn("Mounted audio play error:", err));
            }
          },
          onAudioLevel: (level, src) => {
            if (!isCurrent()) return;
            if (src === "user") {
              micLevel.set(level);
              if (level > 0.05) setMicSilent(false);
            }
          },
          onMicSilence: (isSilent) => setMicSilent(isSilent),
          onPersonalMemoryUpdate: (item) => {
            setPersonalMemories((prev) => {
              const idx = prev.findIndex((m) => m.key.toLowerCase() === item.key.toLowerCase());
              if (idx !== -1) {
                const next = [...prev];
                next[idx] = item;
                saveStoredPersonalMemories(next);
                return next;
              }
              const next = [...prev, item];
              saveStoredPersonalMemories(next);
              return next;
            });
          },
          onPersonalMemoryDeleted: (keyOrId) => {
            setPersonalMemories((prev) => {
              const target = keyOrId.trim().toLowerCase();
              const next = prev.filter((m) => m.id !== keyOrId && m.key.toLowerCase() !== target);
              saveStoredPersonalMemories(next);
              return next;
            });
          },
          onError: (errMsg) => {
            if (!isCurrent()) return;
            setError(errMsg);
            try {
              void fetch("/api/voice/client-error", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ error: errMsg, provider, model: voiceModel, event: "onError" })
              }).catch(() => {});
            } catch { /* best-effort: nothing to do if it fails */ }
          }
        }
      );
      if (!isCurrent() || ended) {
        handle.close();
        return;
      }
      sessionRef.current = handle;
      void windowActionRef.current.submitComposer();
      if (!streamingMode && typeof window !== "undefined") {
        window.__SPACE_ACTIVE_LIVE_SESSION__ = {
          handle,
          source: "pane",
          paneId: pane.id,
          roomId: pane.roomId
        };
      }
    } catch (err) {
      if (!isCurrent()) return;
      if (typeof window !== "undefined" && window.__SPACE_ACTIVE_LIVE_SESSION__?.paneId === pane.id) {
        window.__SPACE_ACTIVE_LIVE_SESSION__ = null;
      }
      const msg = err instanceof Error ? err.message : "Failed to start Live session.";
      console.error("[LivePane] Session start failed:", msg, err);
      try {
        void fetch("/api/voice/client-error", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            error: msg,
            provider,
            model: voiceModel,
            name: err instanceof Error ? err.name : undefined,
            stack: err instanceof Error ? err.stack : undefined,
            event: "catch"
          })
        }).catch(() => {});
      } catch { /* best-effort: nothing to do if it fails */ }
      setError(msg);
      setStatus("error");
    } finally {
      if (isCurrent()) startPendingRef.current = false;
    }
  }

  function cancelPendingSession() {
    sessionGenerationRef.current += 1;
    startPendingRef.current = false;
    reconnectInFlightRef.current = false;
    if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
  }

  function handleMuteToggle() {
    if (shared) { coordinator.setMuted(!coordinator.getSnapshot().muted); return; }
    if (!sessionRef.current) return;
    const next = !muted;
    sessionRef.current.setMuted(next);
    setMuted(next);
  }

  function readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error("Could not read file."));
      reader.readAsDataURL(file);
    });
  }

  async function handleFiles(files: FileList | File[]) {
    const next: LiveInputPart[] = [];
    for (const file of Array.from(files).slice(0, 4)) {
      if (file.size > 10 * 1024 * 1024) { setError("Files over 10 MB were not attached."); continue; }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        if (file.type.startsWith("image/")) next.push({ type: "image", dataUrl, filename: file.name });
        else next.push({ type: "file", dataUrl, filename: file.name, mimeType: file.type || "application/octet-stream" });
      } catch { /* best-effort: nothing to do if it fails */ }
    }
    setPendingInputs((prev) => [...prev, ...next].slice(-4));
  }

  async function captureVisual(source: "camera" | "screen") {
    if (visualCaptureRef.current) return;
    const controller = new AbortController();
    visualCaptureRef.current = controller;
    try {
      const image = await captureLiveVisual(source, controller.signal);
      if (!controller.signal.aborted) {
        if (shared ? coordinator.getSnapshot().handle : sessionRef.current) await sendToLive([image]);
        else setPendingInputs((prev) => [...prev, image].slice(-4));
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : source === "camera" ? "Camera capture was not available." : "Screen capture was not available.");
    } finally {
      if (visualCaptureRef.current === controller) visualCaptureRef.current = null;
    }
  }

  // Frames are silent context: they never start a reply, so only providers with a live video stream take them.
  const realViewSupported = shared ? coordinator.canSendVideoFrames() : Boolean(sessionRef.current?.sendVideoFrame);
  async function deliverRealViewFrame(frame: { dataUrl: string }) {
    if (shared && coordinator.getSnapshot().handle) { coordinator.sendVideoFrame(frame); return; }
    if (sessionRef.current?.sendVideoFrame) { sessionRef.current.sendVideoFrame(frame); return; }
    throw new Error("The Live conversation is not running.");
  }
  function startRealView(source: RealViewSource) {
    realViewRef.current?.stop();
    const platform = getSpaceRuntime().platform;
    const view = createRealView({
      getMedia: async (kind) => {
        const media = await (kind === "camera" ? platform.getUserMedia({ video: true, audio: false }) : platform.getDisplayMedia({ video: true, audio: false }));
        recorderRef.current?.setRealView(media);
        return media;
      },
      send: deliverRealViewFrame,
      onState: (next) => { if (realViewRef.current === view) setRealView(next); },
      grab: grabVideoFrame,
      intervalMs: 2_000
    });
    realViewRef.current = view;
    void view.start(source);
  }
  function stopRealView() { realViewRef.current?.stop(); }

  const isLive = status === "active" || status === "listening" || status === "thinking" || status === "speaking" || status === "connecting";
  useEffect(() => {
    // Ending the Live conversation ends Real View: no frames are captured without a conversation to receive them.
    if (!isLive && realViewRef.current && realView?.status === "live") realViewRef.current.stop("The Live conversation ended.");
  }, [isLive, realView?.status]);
  const wasLiveRef = useRef(false);
  useEffect(() => {
    // "Record this session" records only while the operator's switch is on and the conversation runs; the switch ends with the session.
    const recorder = recorderRef.current;
    if (!recorder) return;
    const active = recording?.status === "recording";
    if (recordSession && isLive && status !== "connecting" && !active && recording?.status !== "saving") recorder.start();
    else if (active && (!recordSession || !isLive)) recorder.stop();
    if (wasLiveRef.current && !isLive && recordSession) setRecordSession(false);
    wasLiveRef.current = isLive;
  }, [recordSession, isLive, status, recording?.status]);

  useEffect(() => {
    if (!shared) window.dispatchEvent(new CustomEvent("space-live-pane-status", { detail: { paneId: pane.id, status } }));
  }, [pane.id, status, shared]);

  const windowActionRef = useRef({ captureVisual, handleToggleSession, micLevel, submitComposer });
  windowActionRef.current = { captureVisual, handleToggleSession, micLevel, submitComposer };

  useEffect(() => {
    const onStart = (event: Event) => {
      const detail = (event as CustomEvent<{ paneId?: string; roomId?: string }>).detail;
      const matches = detail?.paneId ? detail.paneId === pane.id
        : detail?.roomId ? detail.roomId === pane.roomId : true;
      if (shared) { if (matches) void coordinator.start(); return; }
      if (matches && (status === "idle" || status === "error" || !sessionRef.current)) {
        void windowActionRef.current.handleToggleSession();
      }
    };
    const onToggle = (event: Event) => {
      const detail = (event as CustomEvent<{ paneId?: string; roomId?: string }>).detail;
      const matches = detail?.paneId ? detail.paneId === pane.id
        : detail?.roomId ? detail.roomId === pane.roomId : true;
      if (matches) {
        void windowActionRef.current.handleToggleSession();
      }
    };
    const onStop = () => {
      if (shared) return;
      cancelPendingSession();
      if (sessionRef.current) {
        try { sessionRef.current.close(); } catch { /* best-effort: nothing to do if it fails */ }
        sessionRef.current = null;
      }
      if (typeof window !== "undefined" && window.__SPACE_ACTIVE_LIVE_SESSION__?.paneId === pane.id) {
        window.__SPACE_ACTIVE_LIVE_SESSION__ = null;
      }
      setStatus("idle");
      windowActionRef.current.micLevel.set(0);
      setMicSilent(false);
    };
    const onRailStatus = (event: Event) => {
      if (shared || streamingMode) return;
      const detail = (event as CustomEvent<{ paneId?: string; rail?: boolean; status?: string }>).detail;
      if (!detail) return;
      if (detail.rail && detail.status) {
        if (detail.status === "idle" || detail.status === "error") {
          if (!sessionRef.current) {
            setStatus(detail.status as typeof status);
            windowActionRef.current.micLevel.set(0);
            setMicSilent(false);
          }
        } else if (["active", "listening", "thinking", "speaking", "connecting"].includes(detail.status)) {
          if (!sessionRef.current) {
            setStatus(detail.status as typeof status);
          }
        }
      }
    };
    const onAction = (event: Event) => {
      const detail = (event as CustomEvent<{ paneId?: string; action?: string }>).detail;
      if (detail?.paneId !== pane.id) return;
      if (detail.action === "attach") fileInputRef.current?.click();
      if (detail.action === "camera") void windowActionRef.current.captureVisual("camera");
      if (detail.action === "screen") void windowActionRef.current.captureVisual("screen");
      if (detail.action === "real-view") setRealViewOpen((open) => !open);
      if (detail.action === "record") setRecordSession((on) => !on);
    };
    window.addEventListener("space-live-pane-start", onStart);
    window.addEventListener("space-live-pane-toggle", onToggle);
    window.addEventListener("space-live-session-stop", onStop);
    window.addEventListener("space-live-pane-status", onRailStatus);
    window.addEventListener("space-live-pane-action", onAction);
    return () => {
      window.removeEventListener("space-live-pane-start", onStart);
      window.removeEventListener("space-live-pane-toggle", onToggle);
      window.removeEventListener("space-live-session-stop", onStop);
      window.removeEventListener("space-live-pane-status", onRailStatus);
      window.removeEventListener("space-live-pane-action", onAction);
    };
  }, [pane.id, pane.roomId, isLive, status, shared, streamingMode, coordinator]);

  // Declared after the listener effect, so the menu enables its actions only once they are heard.
  useEffect(() => {
    onActionsReady?.(true);
    return () => onActionsReady?.(false);
  }, [onActionsReady]);

  useEffect(() => {
    return () => {
      cancelPendingSession();
      if (sessionRef.current) {
        try { sessionRef.current.close(); } catch { /* best-effort: nothing to do if it fails */ }
        sessionRef.current = null;
      }
      if (typeof window !== "undefined" && window.__SPACE_ACTIVE_LIVE_SESSION__?.paneId === pane.id) {
        window.__SPACE_ACTIVE_LIVE_SESSION__ = null;
      }
    };
  }, [pane.id]);

  async function sendToLive(parts: LiveInputPart[]) {
    if (shared) { await coordinator.send(parts); return; }
    const handle = sessionRef.current;
    if (!handle) throw new Error("Live is not connected.");
    noteLiveUserTurn();
    noteLiveUserText(parts.map(part => part.type === "text" ? part.text : "").join(" "));
    if (handle.sendInput) await handle.sendInput(parts);
    else for (const part of parts) if (part.type === "text") handle.sendTextMessage(part.text);
  }

  /** Sends the typed text with the attachments; both stay in the composer when Live did not take them. */
  async function submitComposer() {
    const attachments = pendingInputs;
    const text = draft.trim();
    if (sendingRef.current || (!text && attachments.length === 0)) return;
    sendingRef.current = true;
    try {
      await sendToLive([...attachments, ...(text ? [{ type: "text" as const, text }] : [])]);
      setPendingInputs((current) => current.filter((part) => !attachments.includes(part)));
      setDraft((current) => current === draft ? "" : current);
      setFollowFeed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send input.");
    } finally {
      sendingRef.current = false;
    }
  }

  const selectedDeviceLabel =
    (selectedDeviceId && audioDevices.find((d) => d.deviceId === selectedDeviceId)?.label) ||
    t("System Default Microphone");
  const zoneLabel = (value: string) => {
    const option = TIME_ZONE_OPTIONS.find((candidate) => candidate.value === value);
    return option ? t(option.label) : value;
  };

  const canSend = isLive && status !== "connecting" && modelKind === "conversation";
  const runningTool = showToolCalls ? transcripts.findLast((item) => item.toolCall?.status === "running")?.toolCall : undefined;
  const visibleTranscripts = transcripts.filter((item) => item.toolCall ? showToolCalls : !voiceOnly);
  const isCompactLayout = visibleTranscripts.length > 0 && !mobile;
  const levels = shared ? coordinator.levels : { mic: micLevel, voice: micLevel };
  const speakerName = (item: LiveTranscriptItem) =>
    item.toolCall ? "Space Control MCP" : item.role === "user" ? t("You") : item.role === "assistant" ? assistantName : t("System");
  const messageTime = (item: LiveTranscriptItem) => item.createdAtMs
    ? new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(item.createdAtMs)
    : item.timestamp;
  const statusLine = (
    <span className="live-status" role="status">{isLive && muted ? t("Microphone muted") : t(LIVE_STATUS_LABELS[status])}</span>
  );
  const orbButton = (className: string) => (
    <button
      type="button"
      className={`room-live-rail-button ${className}`}
      data-live-status={status}
      onClick={() => void handleToggleSession()}
      aria-label={isLive ? t("End session") : t("Start session")}
      disabled={status === "connecting"}
      title={isLive ? t("Click to end Live session") : t("Click to start Live session")}
    >
      <LiveOrb status={status} muted={isLive && muted} level={levels.voice} />
    </button>
  );

  return (
    <section
      className="live-pane-root"
      data-mobile={mobile || undefined}
      aria-label={t("Live audio pane {title}", { title: pane.title })}
      data-live-pane-id={pane.id}
      data-live-status={status}
      style={{ "--live-text-size": `${workspaceTextSize}px` } as CSSProperties}
    >
      <main className="live-pane-main">
        <div className={`live-main-body ${visibleTranscripts.length === 0 ? "is-empty" : "has-transcripts"} ${isCompactLayout ? "is-compact-dialog" : ""}`}>
          <section className={`live-session-card ${isLive ? "is-live" : ""}`} aria-label={t("Live controls")}>
            {isCompactLayout && orbButton("live-pane-mini-orb")}
            <div className="live-session-title-group">
              <div className="live-session-card-title">
                {streamingMode ? t("Streaming Live") : voiceOnly ? t("Voice-only mode") : t("Talk to {name}", { name: assistantName })}
                {recording?.status === "recording" && <span className="live-recording-dot" role="status" aria-label={t("Recording this session")} title={t("Recording this session")} />}
              </div>
              <div className="live-session-card-subtitle">
                {isCompactLayout && <>{statusLine} · </>}<LiveClockTime timeZone={timeZone} /> · {zoneLabel(timeZone)}
              </div>
            </div>
            <div className="live-session-card-tools">
              <button type="button" className="live-voice-chip" title={t("Change the voice or model")} onClick={() => setSettingsOpen(true)}>
                {[availableModels.find((m) => m.id === voiceModel)?.label ?? voiceModel, availableVoices.find((v) => v.id === voice)?.label].filter(Boolean).join(" · ")}
              </button>
              <button
                type="button"
                className={`live-icon-btn ${voiceOnly ? "is-active" : ""}`}
                onClick={() => setVoiceOnly((prev) => !prev)}
                aria-label={voiceOnly ? t("Disable voice-only mode") : t("Enable voice-only mode")}
                title={voiceOnly ? t("Voice-only mode enabled (click to disable)") : t("Enable voice-only mode")}
              >
                <Volume2 aria-hidden="true" />
              </button>
              <button
                type="button"
                className="live-icon-btn"
                onClick={() => void handleClearConversationAndLogs()}
                aria-label={t("Clear conversation and logs")}
                title={t("Clear conversation transcript and disk logs")}
              >
                <Trash2 aria-hidden="true" />
              </button>
              <button
                ref={settingsButtonRef}
                type="button"
                className={`live-icon-btn live-settings-open ${settingsOpen ? "is-active" : ""}`}
                aria-label={t("Open live settings")}
                aria-expanded={settingsOpen}
                title={t("Settings")}
                onClick={() => setSettingsOpen(true)}
              >
                <Settings aria-hidden="true" />
              </button>
            </div>
          </section>

          {error && <div className="live-error-banner" role="alert"><strong>{t("Error:")}</strong> {t(error)}</div>}
          {recording && recording.status !== "idle" && recording.status !== "recording" && (
            <div className="live-recording-notice" role="status">
              {recording.status === "saving" ? t("Saving the recording…")
                : recording.status === "error" ? t("Recording: {reason}", { reason: recording.reason ? t(recording.reason) : t("failed.") })
                : recording.videoRequestId ? t("Video requested · the Video pane delivers it as Media of this room.")
                : <>
                    {recording.video ? t("Recording saved") : t("Recording saved (audio only: Real View was off)")} ·
                    <button type="button" onClick={() => { void recorderRef.current?.makeVideo().catch((err) => setError(err instanceof Error ? err.message : "The video request failed.")); }}>{t("Make a video from it")}</button>
                  </>}
            </div>
          )}
          {realViewOpen && (
            <div className="live-real-view" role="group" aria-label={t("Real View")}>
              <strong>{t("Real View")}</strong>
              <span className="sr-only" role="status">{realView?.status === "live" ? t("Sharing your {source} with Live.", { source: t(realView.source === "screen" ? "screen" : "camera") })
                : realView?.status === "stopped" || realView?.status === "error" ? t(realView.reason ?? "Real View stopped.") : ""}</span>
              <span className="live-real-view-status" aria-live="off">
                {!isLive ? t("Start the Live conversation to share a view.")
                  : !realViewSupported && realView?.status !== "live" ? t("Real View needs a Gemini Live voice model. Use Camera or Share screen for a single image.")
                  : realView?.status === "live" ? t("Sharing {source} · {frame} · {sent} sent, {skipped} skipped", {
                    source: t(realView.source === "screen" ? "screen" : "camera"),
                    frame: realView.lastFrameAt
                      ? t("last frame {seconds} s ago", { seconds: Math.max(0, Math.round((realViewClock - realView.lastFrameAt) / 1000)) }) : t("waiting for the first frame"),
                    sent: realView.framesSent,
                    skipped: realView.framesSkipped
                  })
                  : realView?.status === "starting" ? t("Choose what to share in the browser…")
                  : realView?.reason ? t(realView.reason) : t("Not sharing.")}
              </span>
              {(getSpaceRuntime().platform.displayMediaSupported ? ["screen", "camera"] as const : ["camera"] as const).map((source) => (
                <button key={source} type="button" className="live-btn-secondary" disabled={!isLive || !realViewSupported}
                  aria-pressed={realView?.status === "live" && realView.source === source} onClick={() => startRealView(source)}>
                  {source === "screen" ? t("Screen") : t("Camera")}
                </button>
              ))}
              <button type="button" className="live-btn-secondary" disabled={realView?.status !== "live" && realView?.status !== "starting"} onClick={stopRealView}>{t("Stop")}</button>
            </div>
          )}
          {isLive && micSilent && !muted && (
            <div className="live-mic-warning" role="alert">
              <strong>{t("No audio detected")}</strong> {t("from {device}. Check the microphone permission or mute switch.", { device: selectedDeviceLabel })}
            </div>
          )}
          {runningTool && (
            <div className="live-active-tool-banner" role="status" aria-live="polite">
              <Zap aria-hidden="true" />
              <span><strong>{t("Tool executing:")}</strong> {runningTool.name}</span>
              <ToolTargets toolCall={runningTool} />
            </div>
          )}

          {!isCompactLayout && (
            <div className="live-pane-stage">
              {orbButton("live-pane-orb-button")}
              {statusLine}
              {voiceOnly && isLive && liveCaption.item ? <LiveCaption item={liveCaption.item} visible={liveCaption.visible} className="live-pane-caption" /> : null}
              {!isLive && visibleTranscripts.length === 0 && <p className="live-stage-hint">{t("Tap the orb to talk. Once it is live you can also type, attach files or show your camera.")}</p>}
            </div>
          )}

          {visibleTranscripts.length > 0 && (
            <div className="live-feed-area">
              <div
                ref={feedRef}
                className="live-transcript-feed"
                role="log"
                aria-label={t("Chat transcript")}
                tabIndex={0}
                onScroll={(event) => {
                  const feed = event.currentTarget;
                  setFollowFeed(feed.scrollHeight - feed.scrollTop - feed.clientHeight < 24);
                }}
              >
                {visibleTranscripts.map((item, index) => {
                  const previous = visibleTranscripts[index - 1];
                  return (
                    <div key={item.id} className={`live-transcript-bubble ${item.role}`}>
                      {(!previous || speakerName(previous) !== speakerName(item)) && (
                        <div className="live-transcript-meta"><strong>{speakerName(item)}</strong> {messageTime(item)}</div>
                      )}
                      {item.toolCall || item.id.startsWith("tool_") ? (
                        <details className="live-tool-call-badge">
                          <summary>
                            <Zap aria-hidden="true" />
                            <span className="sr-only">{t("Tool details")}</span>
                            <span>{item.toolCall?.name ?? t("Control tool")}</span>
                            <ToolTargets toolCall={item.toolCall} />
                            {item.toolCall && (
                              <span className={`live-tool-status is-${item.toolCall.status}`}>
                                {item.toolCall.status === "running" ? t("● Running") : item.toolCall.status === "done" ? t("✓ Done") : t("✗ Error")}
                              </span>
                            )}
                          </summary>
                          {item.toolCall?.query && <div>{t("Arguments: {query}", { query: String(item.toolCall.query) })}</div>}
                          {item.toolCall?.resultSummary && <div>{item.toolCall.resultSummary}</div>}
                        </details>
                      ) : (
                        <div className="live-transcript-text">{item.text}</div>
                      )}
                    </div>
                  );
                })}
              </div>
              {!followFeed && (
                <button type="button" className="live-jump-latest" onClick={() => setFollowFeed(true)}>
                  <ArrowDown aria-hidden="true" />{t("Jump to latest")}
                </button>
              )}
            </div>
          )}

          <form className="live-dock" onSubmit={(event) => { event.preventDefault(); void submitComposer(); }}>
            <input
              ref={fileInputRef}
              type="file"
              hidden
              multiple
              accept="image/*,.pdf,.txt,.md,.json,.csv"
              onChange={(event) => {
                if (event.target.files) void handleFiles(event.target.files);
                event.currentTarget.value = "";
              }}
            />
            {pendingInputs.length > 0 && (
              <ul className="live-attachments" aria-label={t("Attachments")}>
                {pendingInputs.map((part, index) => part.type === "text" ? null : (
                  <li key={index}>
                    {part.type === "image" ? <img src={part.dataUrl} alt="" /> : <FileText aria-hidden="true" />}
                    <span>{part.filename ?? t("Image")}</span>
                    <button type="button" aria-label={t("Remove {name}", { name: part.filename ?? t("Image") })} onClick={() => setPendingInputs((current) => current.filter((other) => other !== part))}>
                      <X aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="live-dock-tools">
              <button type="button" className="live-icon-btn" aria-label={t("Attach files")} title={t("Attach files")} onClick={() => fileInputRef.current?.click()}>
                <Paperclip aria-hidden="true" />
              </button>
              <button type="button" className="live-icon-btn" aria-label={t("Capture from camera")} title={t("Capture from camera")} onClick={() => void captureVisual("camera")}>
                <Camera aria-hidden="true" />
              </button>
              {getSpaceRuntime().platform.displayMediaSupported && (
                <button type="button" className="live-icon-btn" aria-label={t("Capture the screen")} title={t("Capture the screen")} onClick={() => void captureVisual("screen")}>
                  <Monitor aria-hidden="true" />
                </button>
              )}
              <button type="button" className={`live-icon-btn ${realViewOpen ? "is-active" : ""}`} aria-label={t("Real View")} aria-pressed={realViewOpen} title={t("Share a continuous view")} onClick={() => setRealViewOpen((open) => !open)}>
                <Eye aria-hidden="true" />
              </button>
            </div>
            <div className="live-composer">
              <textarea
                rows={1}
                value={draft}
                aria-label={t("Message to Live")}
                placeholder={canSend ? t("Type to Live…") : modelKind === "transcription" ? t("This model only writes what it hears") : t("Start the conversation to type")}
                disabled={!canSend}
                onChange={(event) => setDraft(event.target.value)}
                onPaste={(event) => {
                  if (event.clipboardData.files.length === 0) return;
                  event.preventDefault();
                  void handleFiles(event.clipboardData.files);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  void submitComposer();
                }}
              />
              <button type="submit" className="live-send-btn" aria-label={t("Send")} title={t("Send")} disabled={!canSend || (!draft.trim() && pendingInputs.length === 0)}>
                <ArrowUp aria-hidden="true" />
              </button>
            </div>
            <div className="live-dock-voice">
              {isLive && <LiveMicLevelMeter store={levels.mic} />}
              <button
                type="button"
                className={`live-icon-btn ${muted ? "is-muted" : ""}`}
                onClick={handleMuteToggle}
                aria-label={muted ? t("Unmute microphone") : t("Mute microphone")}
                title={muted ? t("Unmute microphone") : t("Mute microphone")}
                disabled={!isLive}
              >
                {muted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
              </button>
              <button type="button" className={`live-call-btn ${isLive ? "is-end" : ""}`} aria-label={isLive ? t("End conversation") : t("Start conversation")} disabled={status === "connecting" && !shared} onClick={() => void handleToggleSession()}>
                {isLive ? <PhoneOff aria-hidden="true" /> : <Phone aria-hidden="true" />}<span>{isLive ? t("End") : t("Start")}</span>
              </button>
            </div>
          </form>
        </div>
      </main>

      <aside
        className={`live-pane-sidebar ${settingsOpen ? "is-open" : ""}`}
        aria-label={t("Live settings")}
        aria-hidden={!settingsOpen}
        onKeyDown={(event) => { if (event.key === "Escape" && !modelPickerOpen) closeSettings(); }}
      >
        <div className="live-settings-header">
          <strong>{t("Live settings")}</strong>
          <button ref={settingsCloseRef} type="button" className="live-icon-btn" aria-label={t("Close live settings")} title={t("Close live settings")} onClick={closeSettings}>
            <X aria-hidden="true" />
          </button>
        </div>
        <div className="live-pane-sidebar-content">
          {isLive && <p className="live-settings-note">{t("End the conversation to change the greyed out settings.")}</p>}

          <SettingsSection title={t("Voice model")}>
            <label className="live-field" htmlFor="live-voice-kind-select"><span>{t("Type")}</span>
              <select id="live-voice-kind-select" value={modelKind} onChange={(e) => handleKindChange(e.target.value as ModelKind)} disabled={isLive}>
                <option value="conversation">{t("Conversation (talks back)")}</option>
                <option value="transcription">{t("Transcription only (no reply)")}</option>
              </select>
            </label>
            <label className="live-field" htmlFor="live-voice-provider-select"><span>{t("Provider")}</span>
              <select id="live-voice-provider-select" value={provider} onChange={(e) => handleProviderChange(e.target.value as LiveAudioProviderId)} disabled={isLive}>
                {getAllLiveAudioProviders().filter((p) => !streamingMode || p.id === "openai" || p.id === "google" || p.id === "vercel").filter((p) => kindModels(p.id, modelKind).length > 0).map((p) => {
                  const off = providerStatus[p.id]?.configured === false;
                  return (
                    <option key={p.id} value={p.id} disabled={off}>
                      {p.displayName} ({p.transport.toUpperCase()}){off && providerStatus[p.id]?.missingReason ? ` — ${providerStatus[p.id]?.missingReason}` : ""}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="live-field" htmlFor="live-voice-model-select"><span>{t("Model")}</span>
              <select id="live-voice-model-select" value={voiceModel} onChange={(e) => handleModelChange(e.target.value)} disabled={isLive}>
                {availableModels.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            {availableVoices.length > 0 && (
              <label className="live-field" htmlFor="live-voice-select"><span>{t("Voice")}</span>
                <select id="live-voice-select" value={voice} onChange={(e) => setVoice(e.target.value)} disabled={isLive}>
                  {availableVoices.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select>
              </label>
            )}
            <label className="live-field" htmlFor="live-language-select"><span>{t("Language")}</span>
              <select id="live-language-select" value={language} onChange={(e) => setLanguage(e.target.value as "auto" | "el" | "en")} disabled={isLive}>
                <option value="auto">{t("Auto: English first, then the language you speak")}</option>
                <option value="el">{t("Greek only")}</option>
              </select>
            </label>
            <label className="live-field" htmlFor="live-opening-input"><span>{t("Opening")}</span>
              <input id="live-opening-input" type="text" placeholder={t("Optional first words")} value={opening} onChange={(e) => setOpening(e.target.value)} disabled={isLive} />
            </label>
            <label className="live-field" htmlFor="live-voice-prompt"><span>{t("Prompt")}</span>
              <textarea id="live-voice-prompt" rows={2} placeholder={t("+ Add custom voice instructions")} value={voicePrompt} onChange={(e) => setVoicePrompt(e.target.value)} disabled={isLive} />
            </label>
          </SettingsSection>

          {!streamingMode && (
            <SettingsSection title={t("Start from a prompt")}>
              <textarea
                rows={4}
                placeholder={t("Start with a single prompt to define your agent, how it should speak, and what it should do, or edit the model prompts separately...")}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={isLive}
                aria-label={t("Agent prompt")}
              />
              {!prompt && (
                <button type="button" className="live-btn-secondary" disabled={isLive} onClick={() => setPrompt("You are an expert Space system assistant with direct access to Space Memory. Answer inquiries concisely and recall memory for historical facts.")}>
                  {t("Insert an example")}
                </button>
              )}
            </SettingsSection>
          )}

          <SettingsSection title={t("Audio & time")}>
            <label className="live-field" htmlFor="live-microphone-input"><span>{t("Microphone")}</span>
              <select id="live-microphone-input" value={selectedDeviceId} onChange={(e) => setSelectedDeviceId(e.target.value)} disabled={isLive} aria-label={t("Microphone input device")}>
                <option value="">{t("System Default Microphone")}</option>
                {audioDevices.map((d, i) => (
                  <option key={d.deviceId || String(i)} value={d.deviceId}>{d.label || t("Microphone {n}", { n: i + 1 })}</option>
                ))}
              </select>
            </label>
            <label className="live-field" htmlFor="live-time-zone"><span>{t("Region time")}</span>
              <select id="live-time-zone" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} disabled={isLive}>
                {/* the browser's own zone may be missing from the list; without it the select would show Jakarta while the session uses this zone */}
                {!TIME_ZONE_OPTIONS.some((option) => option.value === timeZone) && <option value={timeZone}>{timeZone}</option>}
                {TIME_ZONE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
              </select>
            </label>
            <SpaceToggle compact label={t("Voice-only mode")} checked={voiceOnly} onChange={setVoiceOnly} />
            <SpaceToggle compact label={t("Show tool calls in chat")} checked={showToolCalls} onChange={setShowToolCalls} />
            <SpaceToggle
              compact
              label={t("Record this session")}
              checked={recordSession}
              onChange={setRecordSession}
              detail={t("Your voice, the assistant's voice and Real View go to Media when it stops (10 minutes at most).")}
            />
            <SpaceToggle
              compact
              label={t("Streaming mode")}
              checked={streamingMode}
              onChange={changeStreamingMode}
              disabled={isLive}
              detail={streamingMode ? t("Uses public stream metrics, chat activity and approved Streaming memory. Personal memory and private tools are unavailable.") : undefined}
            />
            <button
              type="button"
              className="live-btn-secondary"
              onClick={() => {
                updateLiveSessionStats((prev) => prev.sessionActive ? {} : {
                  model: voiceModel, delegatedModel, delegatedReasoningEffort: reasoningEffort, delegatedType, voice, language, webSearch
                });
                window.dispatchEvent(new Event("space-live-rail-stats-toggle"));
              }}
            >
              <ChartColumn aria-hidden="true" />{t("Show Live statistics")}
            </button>
          </SettingsSection>

          {!streamingMode && (
            <SettingsSection title={t("Space Control & Memory")}>
              <SpaceToggle compact label={t("Space Control MCP Tools")} checked={enableMcpTools} onChange={setEnableMcpTools} disabled={isLive} />
              <SpaceToggle compact label={t("Extended Profile Memory")} checked={enableProfileMemory} onChange={setEnableProfileMemory} disabled={isLive} />
              <SpaceToggle compact label={t("Space Memory Access")} checked={spaceMemoryEnabled} onChange={setSpaceMemoryEnabled} disabled={isLive} />
              {spaceMemoryEnabled && <div className="live-list-item"><code>space_recall_memory</code><span className="live-tag">Space Memory</span></div>}
            </SettingsSection>
          )}

          {provider !== "google" && provider !== "local" && !CASCADE_LIVE_PROVIDERS.has(provider) && (
            <SettingsSection title={t("Delegated model")}>
              <div className="live-field" ref={modelPickerRef}>
                <label htmlFor="live-delegated-model">{t("Model")}</label>
                <button
                  type="button"
                  id="live-delegated-model"
                  aria-haspopup="listbox"
                  aria-expanded={modelPickerOpen}
                  className="live-model-trigger"
                  onClick={() => setModelPickerOpen((prev) => !prev)}
                  disabled={isLive}
                >
                  <span>{delegatedModel}</span><ChevronDown aria-hidden="true" />
                </button>
                {modelPickerOpen && (
                  <div className="live-model-picker-menu">
                    <div className="live-model-search-box">
                      <Search aria-hidden="true" />
                      <input type="text" placeholder={t("Select a model...")} value={modelSearch} onChange={(e) => setModelSearch(e.target.value)} autoFocus />
                    </div>
                    <div className="live-model-list" role="listbox">
                      {(filteredModels.length > 0 || !modelSearch.trim() ? filteredModels : [modelSearch.trim()]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          role="option"
                          aria-selected={m === delegatedModel}
                          onClick={() => {
                            setDelegatedModel(m);
                            setModelPickerOpen(false);
                            setModelSearch("");
                          }}
                        >
                          <span>{filteredModels.length > 0 ? m : t('Use "{model}"', { model: m })}</span>{m === delegatedModel && <Check aria-hidden="true" />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <label className="live-field" htmlFor="live-reasoning-effort"><span>{t("Reasoning effort")}</span>
                <select id="live-reasoning-effort" value={reasoningEffort} onChange={(e) => setReasoningEffort(e.target.value as typeof reasoningEffort)} disabled={isLive}>
                  {REASONING_EFFORTS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </label>
              <SpaceToggle compact label={t("Web search")} checked={webSearch} onChange={setWebSearch} disabled={isLive} />
              <label className="live-field" htmlFor="live-delegated-prompt"><span>{t("Prompt")}</span>
                <textarea id="live-delegated-prompt" rows={2} placeholder={t("+ Add delegated model prompt")} value={delegatedPrompt} onChange={(e) => setDelegatedPrompt(e.target.value)} disabled={isLive} />
              </label>
            </SettingsSection>
          )}

          {!streamingMode && (
            <SettingsSection title={t("Personal Memory")} open={!personalMemoryCollapsed} onToggle={(open) => setPersonalMemoryCollapsed(!open)}>
              {personalMemories.length > 0 && (
                <ul className="live-memory-list" aria-label={t("Personal memory entries")}>
                  {personalMemories.map((item) => (
                    <li className="live-list-item" key={item.id}>
                      <span><span className="live-tag">{t(item.category || "profile")}</span> <strong>{item.key}</strong>: {item.value}</span>
                      <button type="button" className="live-icon-btn" aria-label={t("Delete personal memory {key}", { key: item.key })} title={t("Delete")} onClick={() => void deletePersonalMemory(item)} disabled={isLive}>
                        <Trash2 aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <label className="live-field" htmlFor="live-memory-category"><span>{t("Category")}</span>
                <select id="live-memory-category" value={newMemoryCategory} onChange={(e) => setNewMemoryCategory(e.target.value as typeof newMemoryCategory)} disabled={isLive}>
                  <option value="core">{t("Core (Tier 1 - Always loaded)")}</option>
                  <option value="profile">{t("Profile (Tier 2 - Extended)")}</option>
                  <option value="preference">{t("Preference")}</option>
                  <option value="fact">{t("Fact")}</option>
                  <option value="instruction">{t("Instruction")}</option>
                  <option value="note">{t("Note")}</option>
                </select>
              </label>
              <label className="live-field" htmlFor="live-memory-key"><span>{t("Key")}</span>
                <input id="live-memory-key" type="text" value={newMemoryKey} onChange={(e) => setNewMemoryKey(e.target.value)} placeholder={t("e.g. favoriteLanguage")} disabled={isLive} />
              </label>
              <label className="live-field" htmlFor="live-memory-value"><span>{t("Value")}</span>
                <input id="live-memory-value" type="text" value={newMemoryValue} onChange={(e) => setNewMemoryValue(e.target.value)} placeholder={t("e.g. Greek")} disabled={isLive} />
              </label>
              <button type="button" className="live-btn-secondary" onClick={() => void savePersonalMemory()} disabled={isLive || !newMemoryKey.trim() || !newMemoryValue.trim()}>
                {t("Save memory")}
              </button>
            </SettingsSection>
          )}
        </div>
      </aside>

      <audio ref={remoteAudioRef} autoPlay playsInline style={{ display: "none" }} />
      {/* In body: a minimized pane is display: none, where a modal question would block the app unseen. */}
      {confirmDialog ? createPortal(confirmDialog, document.body) : null}
    </section>
  );
}
