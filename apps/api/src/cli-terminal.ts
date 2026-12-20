import { withHoldCode } from "@space/contracts";
import { notePaneEndIntent } from "./pane-end-log.js";
import { droidNativeSessionIdPattern } from "./droid-native-session.js";
import { codexChoosesDefaults } from "./codex-cli-mode-defaults.js";
import { mayCreateCliSessionDirectory } from "./project-paths.js";
import { WORKTREES_ROOT, WorktreeService } from "./worktrees/worktree-service.js";
import { findCodexWriterThreads } from "./codex-thread-writer.js";
import { claudeNativeSessionId, copilotNativeSessionId, cursorNativeSessionId, grokNativeSessionId, qoderNativeSessionId, qoderNativeSessionIdPattern } from "./qoder-native-session.js";
import { loadGeminiNativeTurns, geminiTurnActivity } from "./gemini-native-turns.js";
import {
  findLatestGeminiConversationIdForWorkspace,
  geminiNativeConversationIdPattern,
  readGeminiPaneConversation,
  writeGeminiPaneConversation
} from "./gemini-native-session.js";
import { issueControlToken } from "./space-control-token.js";
import { projectRoomTerminalRuns, projectRoomTerminalScreen, restoreRoomTerminalGeometry, type TerminalRun } from "./room-terminal-screen.js";
import { CLAUDE_EFFORT_LEVELS, claudeCopilotLaunch, claudePaneModelFamily } from "./cli-native-model-picker.js";
import { readRoomHostScreenSnapshot } from "./room-host-screen.js";
import { terminalModePreamble, trackTerminalModes, type TerminalModeState } from "./terminal-mode-tracker.js";
import { randomBytes } from "node:crypto";
import { Buffer } from "node:buffer";
import { execFile } from "./safe-child-process.js";
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { WebSocket } from "ws";
import {
  CLI_UPLOAD_PATH_HOLD_MS,
  maskUploadPaths,
  splitUploadPathOutput,
  CliHostClient,
  CliHostError,
  type CliHostAttachInput,
  type CliHostAttachResult,
  type CliHostEvent,
  type CliHostEventListener,
  type CliHostHealth,
  type CliHostIdentity,
  type CliHostInputResult,
  type CliHostReapResult,
  type CliHostSessionSummary
} from "@space/cli-host";
import {
  canStartAgentRuntimeLogin,
  cliToggleRuntimeIdSchema,
  reasoningEffortSchema,
  paneCliWebSocketClientMessageSchema,
  paneCliWebSocketServerMessageSchema,
  type AgentRuntime,
  type AgentRuntimeRegistry,
  type CliTerminalTelemetryOutcome,
  type CliTerminalTelemetryReason,
  type CodexCliModeDefaultPair,
  type CreatePaneCliHostOutputInput,
  isHibernatedSession,
  type Pane,
  type PaneCliClientMode,
  type PaneCliSession,
  type PaneCliTerminalControlLease,
  type PaneCliTerminalControlState,
  type PaneCliTranscriptChunk,
  type PaneCliTurnActivityResponse,
  type PaneCliWebSocketClientMessage,
  type PaneCliWebSocketServerMessage,
  type PaneCliWebSocketToken,
  agentWritingLanguageOf,
  type AgentLanguage
} from "@space/contracts";
import {
  SpaceConflictError,
  SpaceFeatureDisabledError,
  SpaceNotFoundError,
  nowIso,
  redactMemoryText,
  type SpaceStore
} from "@space/runtime";
import type { SpaceApiConfig } from "./config.js";
import type { CredentialHost } from "./cli-auth-transfer.js";
import {
  cliAgentFilesApiBaseUrl,
  cliAgentFilesEnabled,
  issueCliAgentFilesToken
} from "./cli-agent-files.js";
import { agentTokenSecret, cliBrowserBridgeApiBaseUrl, cliBrowserBridgeEnabled, issueCliBrowserBridgeToken } from "./cli-browser-bridge.js";
import {
  codexDirectParityCodexHome,
  codexDirectParityCwd,
  codexDirectParityHome,
  isDirectOperatorParityRuntime,
  isCodexDirectParityRuntime,
  isClaudeDirectParityRuntime,
  pathInside,
  publicPaneCwd,
  resolveDirectOperatorParityCwd
} from "./cli-parity.js";
import { buildSpaceAgentBootstrapPrompt } from "./agent-bootstrap.js";
import { findCliRuntimeDescriptor } from "./cli-runtime-descriptors.js";
import { codexAzureProfileId, codexProfileArgs, isCodexAzureProfile } from "./codex-azure-profile.js";
import { findCliRunLifecycleAdapter } from "./cli-run-lifecycle-adapters.js";
import { isCliRenderProofSession } from "./cli-render-proof-fixture.js";
import { opencodeNativeSessionIdPattern } from "./opencode-native-session.js";
import { reasonixNativeSessionRefPattern, resolveReasonixNativeSessionRef } from "./reasonix-native-session.js";
import { recordCliHostHealth } from "./host-metrics.js";
import { claudeNativeSessionIdPattern, loadClaudeNativeTurns } from "./claude-native-turns.js";
import { ompNativeSessionIdPattern } from "./omp-native-model.js";
import { museNativeSessionIdPattern } from "./muse-native-session.js";
import { hermesNativeSessionIdPattern, qwenNativeSessionIdPattern } from "./task-title-native.js";
import { kimiNativeSessionIdPattern } from "./kimi-native-session.js";
import {
  activeCliSessionObserverRuntime,
  isCliRuntimeTerminalLaunchable
} from "./cli-runtimes.js";
import {
  findCurrentCodexCliTurnActivity,
  findRecentCodexCliTurnActivity,
  findCodexCliTurnFinalResult,
  findRecentNullAgentMessageDiagnostic,
  type CodexCliTurnActivity
} from "./codex-rollout-diagnostics.js";
import { codexStateDbMissing, findCodexThreadInSessions } from "./codex-sessions.js";
import { readSqliteRows } from "./sqlite-read.js";

const execFileAsync = promisify(execFile);
const codexThreadUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const codexModelIdPattern = /^[A-Za-z0-9._:-]+$/;
const codexReasoningEffortPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const codexThreadBindRetryMs = 4_000;
const codexThreadBindMaxMs = 30_000;
const cliTurnMarkerTtlMs = 15 * 60_000;
const cliStartupReadyTimeoutMs = 15_000;
// Hermes, Droid and Qoder take 10-20 s to draw their composer after a fresh start.
const cliComposerReadyTimeoutMs = 45_000;
const cliComposerQuietMs = 750;
const cliComposerSettleMaxMs = 6_000;
const cliLoginTimeoutMs = 15 * 60_000;
const cliLoginObservationIntervalMs = 1_000;
const cliCredentialObservationTimeoutMs = 5_000;
const cliCredentialSmokeTimeoutMs = 190_000;
const cliCredentialNotReadyObservation = "NOT_READY";
const cliCredentialMissingObservation = "OBSERVATION:MISSING";
const cliHostMainConnectionCount = 32;
const cliHostMetricsIntervalMs = 30_000;
const codexInputReadySettleMs = 100;
const codexModelSelectionTimeoutMs = 8_000;
const codexModelCommandSubmitDelayMs = 150;
const codexModelNavigationRepaintSettleMs = 25;
const qwenAuthBootstrapSettleMs = 250;
// Browsers get output before it is stored and readers flush first, so the window only sets the write rate: at 20 ms every TUI
// redraw was its own transaction (public-host lag 14/11, ~4 a second per pane). The host replays anything unstored from the cursor.
const cliHostOutputBatchDelayMs = 1_000;
const cliHostOutputBatchMaxBytes = 32 * 1024;
// A CLI task's preview and recency follow its output at most this often (CPU report 12/11, plan 2.2); a session's last one always lands.
const cliTaskPreviewIntervalMs = 2_000;
// Technical bound: one transaction's array parameters stay far below V8's string and Postgres's 1 GB field limits after a database
// outage; the rest of the same flush goes in the next transaction, so nothing is left out.
const cliHostOutputTransactionMaxBytes = 8 * 1024 * 1024;
const cliInputPersistenceMaxFrames = 64;
const cliInputPersistenceMaxBytes = 64 * 1024;
const cliTerminalControlLeaseTtlSeconds = 30;
const cliTerminalControlHeartbeatIntervalMs = 10_000;
const cliTerminalControlReconnectGraceSeconds = 5;
const codexHomeKey = "\u001b[H";
const codexArrowDownKey = "\u001b[B";
// eslint-disable-next-line no-control-regex -- terminal escape sequences are what this strips
const codexControlAnsiPattern = /\u001b(?:\][^\u0007]*(?:\u0007|\u001b\\)|[PX^_][\s\S]*?\u001b\\|\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/g;

function cliControlDeniedTelemetryReason(code: string): CliTerminalTelemetryReason {
  if (code === "CLI_CONTROL_REQUIRED") return "CONTROL_REQUIRED";
  if (code === "CLI_LEASE_STALE") return "LEASE_STALE";
  if (code === "CLI_CONTROL_HELD") return "CONTROL_HELD";
  if (code === "CLI_OBSERVER_MUTATION_DENIED") return "OBSERVER_DENIED";
  if (code === "CLI_PROTOCOL_REQUIRED") return "PROTOCOL_REQUIRED";
  return "UNKNOWN";
}

class CliLoginConnectionReconciledError extends Error {
  constructor() {
    super("CLI login lifecycle was reconciled from the persistent host.");
    this.name = "CliLoginConnectionReconciledError";
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function codexStartupProgressIndex(output: string): number {
  const normalized = output.replace(codexControlAnsiPattern, "").toLowerCase();
  const progressIndex = Math.max(
    normalized.lastIndexOf("starting mcp servers"),
    normalized.lastIndexOf("reconnecting"),
    normalized.lastIndexOf("connecting")
  );
  // Kept on purpose (READINESS-001, Nous 2026-11-02): older Codex builds print this line (0.144.1 does), 0.165+ do not; unused it is harmless.
  for (const match of normalized.matchAll(/starting mcp servers\s*\((\d+)\/(\d+)\)/g)) {
    if (match.index !== undefined) {
      const current = Number.parseInt(match[1]!, 10);
      const total = Number.parseInt(match[2]!, 10);
      // A complete newer Codex header supersedes old startup progress.
      // Keep a pending progress marker in the current screen blocking input.
      if (current < total && match.index > normalized.lastIndexOf("openai codex")) {
        return Number.MAX_SAFE_INTEGER;
      }
    }
  }
  return progressIndex;
}

interface CodexModelState {
  status: string;
  headerEndIndex: number;
  normalizedOutput: string;
  latestHeaderIndex: number;
  /** Start of a footer status line ("gpt-6-astra medium · /dir"), Codex 0.162+. */
  footerIndex: number | null;
}

function latestCodexModelState(output: string): CodexModelState | null {
  const normalized = output.replace(codexControlAnsiPattern, "").toLowerCase();
  const latestHeaderIndex = normalized.lastIndexOf("openai codex");
  if (latestHeaderIndex < 0) return null;
  const latestScreen = normalized.slice(latestHeaderIndex);
  let state: CodexModelState | null = null;
  for (const match of latestScreen.matchAll(
    /\bmodel:\s*([a-z0-9][a-z0-9._:-]*)(?:\s+([a-z0-9][a-z0-9._:-]*))?(?:\s+[·•]\s*\S+)?(?:\s+\/(?:[ \t]*\r?\n[ \t]*)?model\b)?/g
  )) {
    if (!match[1] || match.index === undefined) continue;
    const isLoa = match[1] === "loading" || match[1].startsWith("loa");
    state = {
      status: isLoa ? "loading" : match[1],
      headerEndIndex: latestHeaderIndex + match.index + match[0].length,
      normalizedOutput: normalized,
      latestHeaderIndex,
      footerIndex: null
    };
  }
  if (!state) {
    for (const match of latestScreen.matchAll(
      /\b([a-z0-9][a-z0-9._:-]{2,})\s+([a-z0-9][a-z0-9._-]{0,79})\s*[·•]\s*\S+/g
    )) {
      if (!match[1] || match.index === undefined) continue;
      if (match[1] === "openai" || match[1] === "starting" || match[1] === "model") continue;
      state = {
        status: match[1],
        headerEndIndex: latestHeaderIndex + match.index + match[0].length,
        normalizedOutput: normalized,
        latestHeaderIndex,
        footerIndex: latestHeaderIndex + match.index
      };
    }
  }
  return state;
}

function codexStartupBusy(output: string): boolean {
  const modelState = latestCodexModelState(output);
  const normalized = modelState?.normalizedOutput ?? output.replace(codexControlAnsiPattern, "").toLowerCase();
  return modelState?.status === "loading" || codexStartupProgressIndex(normalized) > normalized.lastIndexOf("›");
}

export function codexInputReady(output: string): boolean {
  const modelState = latestCodexModelState(output);
  if (!modelState) {
    const normalized = output.replace(codexControlAnsiPattern, "").toLowerCase();
    const promptIndex = normalized.lastIndexOf("›");
    return normalized.lastIndexOf("openai codex") < 0 &&
      promptIndex >= 0 &&
      promptIndex > codexStartupProgressIndex(normalized);
  }
  if (modelState.status === "loading") return false;
  const promptIndex = modelState.normalizedOutput.lastIndexOf("›");
  const progressIndex = codexStartupProgressIndex(modelState.normalizedOutput);
  if (promptIndex > modelState.headerEndIndex && promptIndex > progressIndex) return true;
  // Codex 0.162+ has no "model:" header line; it draws the loaded model in the
  // footer after the composer ("› Ask Codex…  gpt-6-astra medium · /dir"), so
  // the prompt precedes it. Accept that layout once the latest header's
  // composer is followed by its footer with no newer loading or startup state.
  const footerIndex = modelState.footerIndex;
  return footerIndex !== null &&
    promptIndex > modelState.latestHeaderIndex &&
    footerIndex > promptIndex &&
    footerIndex > progressIndex &&
    footerIndex > modelState.normalizedOutput.lastIndexOf("loading");
}

// What each terminal CLI shows once its composer owns input (seen in tmux on 2026-10-14). Text sent to a CLI
// that has just started arrives before that and is lost: Claude, Droid and Hermes dropped Space Control prompts.
const cliComposerReadyPatterns: Readonly<Record<string, RegExp>> = {
  // Claude 2.1.302 in a 42-column pane cuts its hints ("⏵⏵ bypass permissions on (shift+tab to"); the mode label stays.
  "cli:claude": /\? for shortcuts|shift\+tab to cycle|(?:⏵⏵|⏸) [a-z ]+ on\b/,
  "cli:qwen": /type your message/,
  "cli:cursor": /plan, search, build anything|run everything/,
  "cli:omp": /π >|⇧⇥ to change thinking/,
  "cli:droid": /\? for help/,
  "cli:hermes": /─ ready │|❯ try "/,
  "cli:grok": /│\s*❯/,
  // OpenCode (2.1.2, 2.2.5) draws `Ask anything… "<example>"` only on its home screen; a reopened session shows its prompt footer's
  // "ctrl+p commands" (panes 44+ columns wide). 7/11 Bruno/Kate: a reopened pane's scheduled task waited 45 s for the placeholder each tick.
  "cli:opencode": /ask anything|ctrl\+p commands/,
  // Qoder: composer.placeholder.message "  Type your message or @path/to/file", or the shell-mode placeholder (qodercli bundle).
  "cli:qoder": /type your message or @path\/to\/file|type your shell command/,
  // Captured in tmux on 2026-10-29 from the installed binaries (no prompt sent): Copilot 1.0.105's footer under its composer,
  // Reasonix 2.47.1's (DeepSeek) status line under its composer; each string appears once on the idle screen.
  "cli:copilot": /\/ commands · \? help/,
  "cli:deepseek": /· ready · shift\+tab/,
  // Muse 1.4.14 (tmux 2026-11-03, echo provider, --yolo as its wrapper runs it): the footer under its composer ends "· YOLO"; its login chooser has none.
  "cli:muse": /· yolo\b/,
  // Kimi Code 2.4.1 (tmux 2026-11-03, --yolo as its wrapper runs it): the composer box row; its folder-trust menu has none.
  "cli:kimi": /│ >/
};

// TUIs that redraw a ticking line every second (OpenCode's animation, Hermes' "─ ready │ … │ 5m 17s" status bar):
// the 200-chunk DB tail soon holds those deltas alone, so their room screen is read from the host's larger replay.
const hostReplayRoomScreenRuntimes: ReadonlySet<string> = new Set(["cli:opencode", "cli:hermes"]);
// Without an API transport (the last browser detached) nothing copies host output into the DB, so its tail stops
// mid-turn: Qoder pane Cody kept a 14 s spinner for 2.5 h after it had finished. Those sessions read the host too.
// Claude Code too (stable 2026-10-21 00:13-00:46 UTC: a detached pane kept "Fiddle-faddling… ↓ 805 tokens", read UNKNOWN,
// and every Space Control prompt answered "not confirmed ready for input" while Claude sat idle at an empty prompt).
const detachedHostReplayRoomScreenRuntimes: ReadonlySet<string> = new Set([...hostReplayRoomScreenRuntimes, "cli:qoder", "cli:claude"]);
// Codex rewrites only its spinner, one shimmer letter and the timer about 40 times a second, so the tail loses
// "Working (… esc to interrupt)" within ~6 s (Codex 0.145.0, 1.1.6 lab, 2026-10-18). Where its native turn tracking is
// off (public installs) the dashboard reads Codex from this screen, so there it comes from the host as well.
const codexHostReplayRoomScreen = (runtimeId: string, config: SpaceApiConfig) => runtimeId === "cli:codex" && !config.enableCodexTurns;

/** Whether the runtime's composer is open in this output; null when Space knows no marker for the runtime. */
export function cliComposerReady(runtimeId: string, output: string): boolean | null {
  if (runtimeId === "cli:gemini") return geminiInputReady(output);
  const pattern = cliComposerReadyPatterns[runtimeId];
  if (!pattern) return null;
  const text = output.replace(codexControlAnsiPattern, "").toLowerCase();
  return pattern.test(text) && !(runtimeId === "cli:deepseek" && reasonixPanelOpen(text))
    // Kimi draws its composer, then the `--session` picker over it, which owns input until a composer row follows its hint.
    && !(runtimeId === "cli:kimi" && text.lastIndexOf("esc cancel") > text.lastIndexOf("│ >"));
}

// ADAPTER-001: Reasonix (2.47-2.56) keeps its "· ready ·" status line on screen under its setup panels (connection picker,
// "Enter credential"), which own input until a bare "❯" composer row is drawn after the panel's "· Esc cancel" footer.
function reasonixPanelOpen(text: string): boolean {
  const panel = text.lastIndexOf("· esc cancel");
  if (panel < 0) return false;
  let composer = -1;
  for (const row of text.matchAll(/(?:^|\n)[ \t]*❯[ \t]*(?=\r?\n|\r|$)/g)) composer = row.index;
  return composer < panel;
}

export function geminiInputReady(output: string): boolean {
  const text = output.replace(codexControlAnsiPattern, "").toLowerCase();
  const composer = text.lastIndexOf("? for shortcuts");
  // A PTY or an authentication spinner can echo input before the native TUI
  // owns it. The composer footer is emitted only after that handoff.
  return composer >= 0 && composer > Math.max(text.lastIndexOf("signing in"), text.lastIndexOf("not signed in"));
}

function qwenAuthBootstrapReady(output: string): boolean {
  const normalized = output.replace(codexControlAnsiPattern, "").replaceAll("\r", "").toLowerCase();
  const promptIndex = normalized.lastIndexOf("type your message or @path/to/file");
  return promptIndex >= 0 && normalized.lastIndexOf("yolo mode") > promptIndex;
}

interface TicketRecord {
  paneId: string;
  sessionId: string;
  expiresAtMs: number;
}

interface CliTerminalSocketContext {
  protocolVersion: 1 | 2;
  userId: string;
  clientId: string | null;
  browserClientId: string | null;
  tabLineageId: string | null;
  pageClientId: string | null;
  clientMode: PaneCliClientMode;
  requestedLeaseId: string | null;
  proofScope: "READ_ONLY" | null;
  onOperatorInput?: (paneId: string, data: string) => void;
  leaseId: string | null;
  requestId: string;
  connectionOrder: number;
  detached: boolean;
  inputPersistenceFailed?: boolean;
}

interface CliTerminalResolvedControl {
  controlState: PaneCliTerminalControlState;
  lease: PaneCliTerminalControlLease | null;
}

interface CliHostOutputBatch {
  generationId: string;
  outputSequence: number;
  stream: "stdout" | "stderr";
  content: string;
  byteLength: number;
}

interface ManagedCliSession {
  identity: CliHostIdentity;
  attachmentId: string;
  attachmentRecovery: Promise<void> | null;
  generationId: string;
  paneId: string;
  roomId: string;
  sessionId: string;
  runtimeId: string;
  purpose: PaneCliSession["purpose"];
  credentialObservation: string | null;
  credentialSmokeRetryObservation: string | null;
  qwenAuthBootstrapTimer: ReturnType<typeof setTimeout> | null;
  qwenAuthBootstrapSent: boolean;
  cwd: string | null;
  sockets: Set<WebSocket>;
  clientSockets: Map<string, { socket: WebSocket; connectionOrder: number }>;
  socketClients: Map<WebSocket, CliTerminalSocketContext>;
  legacyControllerSocket: WebSocket | null;
  socketReplayBuffers: Map<WebSocket, string[]>;
  // shortcut: in memory only, so after an API restart a trimmed replay misses modes again until the CLI re-sets them; upgrade by persisting it with the session.
  terminalModes?: TerminalModeState;
  closed: boolean;
  // The reason the API stopped this session for; the host's later exit event must not overwrite it (a slept pane read as dead).
  stopReason?: string;
  detached: boolean;
  transportReady: boolean;
  inputReady: boolean;
  /** The composer showed once in this attachment's output: Claude draws its footer once, so a long turn pushes it out of both buffers. */
  composerSeen?: boolean;
  /** Space started this CLI again after its host lost it: the saved output and screen are the previous process's. */
  restartedAfterHostLoss?: boolean;
  codexModelControlReady: boolean;
  startupOutput: string;
  pendingHostEvents: CliHostEvent[];
  pendingHostOutput: CliHostOutputBatch | null;
  hostOutputQueue: CliHostOutputBatch[];
  hostOutputFlushTimer: ReturnType<typeof setTimeout> | null;
  /** The host-output write still waiting at the end of persistQueue: a newer flush moves its end there instead of queueing another
   * transaction (CPU report 12/11, plan 2.1). Only the chain's last op may grow, so no output passes an op queued after it. */
  waitingHostOutputWrite?: { through: CliHostOutputBatch | undefined; tail: Promise<void>; result: Promise<void> } | null;
  /** The newest non-blank output the CLI task's preview has not shown yet, when it last did, and the timer of its trailing write. */
  owedTaskPreview?: CreatePaneCliHostOutputInput | null;
  taskPreviewAtMs?: number;
  taskPreviewTimer?: ReturnType<typeof setTimeout> | null;
  pendingHiddenTail: string;
  pendingHiddenTailEvent: Extract<CliHostEvent, { type: "output" }> | null;
  pendingHiddenTailTimer: ReturnType<typeof setTimeout> | null;
  nextTranscriptSequence: number;
  persistQueue: Promise<void>;
  pendingInputPersistence: Array<{ byteLength: number; completion: Promise<void> }>;
  controlQueue: Promise<void>;
  controlOutput: string;
  controlOutputRevision: number;
  /** When live output last asked the terminal for a color (OSC 4/10/11/12 "?"). */
  colorQueryAtMs?: number;
  codexModelControlGeometry?: boolean;
  roomScreenCols: number;
  roomScreenRows: number;
  roomScreenGeometryKnown: boolean;
  roomScreenGeometryQueue: Promise<void>;
  roomScreenSnapshot?: { generationId: string; revision: number; cols: number; rows: number; unwrap: boolean; text: string; runs?: TerminalRun[][] };
  reportedNullAgentMessageTurns: Set<string>;
  nullAgentMessageCheckSinceMs: number | null;
  nullAgentMessageCheckUntilMs: number;
  nullAgentMessageCheckInputText: string | null;
  nullAgentMessageCheckTimer: ReturnType<typeof setTimeout> | null;
  codexThreadId: string | null;
  codexThreadBindSinceMs: number | null;
  codexThreadBindUntilMs: number;
  codexThreadBindTimer: ReturnType<typeof setTimeout> | null;
  turnMarkers: Map<string, CliTurnMarker>;
}

export interface CodexCliModelSelectionOption {
  id: string;
  displayName: string;
  defaultReasoningEffort: string;
  supportedReasoningEfforts: readonly string[];
}

interface CodexCliModelCommandStep {
  type: "command";
  input: "/model";
}

interface CodexCliModelSelectStep {
  type: "select";
  index: number;
  targetLabels: string[];
  menuLabels?: string[];
}

type CodexCliModelNavigationStep = CodexCliModelCommandStep | CodexCliModelSelectStep;

function isAdvancedCodexReasoningEffort(effort: string): boolean {
  return effort === "max" || effort === "ultra";
}

function uniqueLabels(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function codexReasoningEffortLabel(effort: string): string {
  const labels: Record<string, string> = {
    none: "None",
    minimal: "Minimal",
    low: "Low",
    medium: "Medium",
    high: "High",
    xhigh: "XHigh",
    max: "Max",
    ultra: "Ultra"
  };
  return labels[effort] ?? effort;
}

function modelLabels(model: CodexCliModelSelectionOption): string[] {
  return uniqueLabels([model.id, model.displayName]);
}

function reasoningLabels(effort: string): string[] {
  return uniqueLabels([
    codexReasoningEffortLabel(effort),
    effort,
    ...(effort === "xhigh" ? ["Extra high"] : [])
  ]);
}

function menuLabels(models: readonly CodexCliModelSelectionOption[]): string[] {
  return uniqueLabels(models.flatMap(modelLabels));
}

function reasoningMenuLabels(efforts: readonly string[], includeMoreReasoning: boolean): string[] {
  return uniqueLabels([
    ...efforts.flatMap(reasoningLabels),
    ...(includeMoreReasoning ? ["More reasoning"] : [])
  ]);
}

export function buildCodexCliPreThreadModelNavigation(input: {
  models: readonly CodexCliModelSelectionOption[];
  modelId: string;
  reasoningEffort: string;
}): CodexCliModelNavigationStep[] {
  const selectedModel = input.models.find((model) => model.id === input.modelId);
  if (!selectedModel || !selectedModel.supportedReasoningEfforts.includes(input.reasoningEffort)) {
    throw new SpaceConflictError("The selected model and reasoning effort are not available in the Codex terminal menu.");
  }

  const steps: CodexCliModelNavigationStep[] = [{ type: "command", input: "/model" }];
  const autoModels = input.models.filter((model) => model.id.startsWith("codex-auto-"));
  const ordinaryModels = input.models.filter((model) => !model.id.startsWith("codex-auto-"));
  const selectedAutoIndex = autoModels.findIndex((model) => model.id === input.modelId);

  if (autoModels.length && selectedAutoIndex < 0) {
    steps.push({
      type: "select",
      index: autoModels.length,
      targetLabels: ["All models"],
      menuLabels: uniqueLabels([...menuLabels(autoModels), "All models"])
    });
  }

  const selectableModels = selectedAutoIndex >= 0 ? autoModels : ordinaryModels;
  const modelIndex = selectableModels.findIndex((model) => model.id === input.modelId);
  if (modelIndex < 0) {
    throw new SpaceConflictError("The selected model is not available in the Codex terminal menu.");
  }
  steps.push({
    type: "select",
    index: modelIndex,
    targetLabels: modelLabels(selectedModel),
    menuLabels: menuLabels(selectableModels)
  });

  const hasAdvancedEffort = selectedModel.supportedReasoningEfforts.some(isAdvancedCodexReasoningEffort);
  const appliesImmediately = selectedAutoIndex >= 0
    ? !hasAdvancedEffort
    : selectedModel.supportedReasoningEfforts.length === 1 && !hasAdvancedEffort;
  if (appliesImmediately) {
    const immediateEffort = selectedAutoIndex >= 0
      ? selectedModel.defaultReasoningEffort
      : selectedModel.supportedReasoningEfforts[0];
    if (immediateEffort !== input.reasoningEffort) {
      throw new SpaceConflictError("The requested reasoning effort cannot be selected from the Codex terminal menu.");
    }
    return steps;
  }

  const standardEfforts = selectedModel.supportedReasoningEfforts.filter(
    (effort) => !isAdvancedCodexReasoningEffort(effort)
  );
  if (!isAdvancedCodexReasoningEffort(input.reasoningEffort)) {
    const effortIndex = standardEfforts.indexOf(input.reasoningEffort);
    steps.push({
      type: "select",
      index: effortIndex,
      targetLabels: reasoningLabels(input.reasoningEffort),
      menuLabels: reasoningMenuLabels(standardEfforts, hasAdvancedEffort)
    });
    return steps;
  }

  steps.push({
    type: "select",
    index: standardEfforts.length,
    targetLabels: ["More reasoning"],
    menuLabels: reasoningMenuLabels(standardEfforts, true)
  });
  const advancedEfforts = selectedModel.supportedReasoningEfforts.filter(isAdvancedCodexReasoningEffort);
  steps.push({
    type: "select",
    index: advancedEfforts.indexOf(input.reasoningEffort),
    targetLabels: reasoningLabels(input.reasoningEffort),
    menuLabels: reasoningMenuLabels(advancedEfforts, false)
  });
  return steps;
}

function codexControlRows(output: string): string[] {
  return output
    .replace(codexControlAnsiPattern, "")
    .replace(/\r(?!\n)/g, "\n")
    .split(/\r?\n/)
    // eslint-disable-next-line no-control-regex -- control characters are what this strips
    .map((row) => row.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\s+/g, " ").trimEnd())
    .filter((row) => row.trim().length > 0);
}

function rowContainsTarget(row: string, targetLabels: readonly string[]): boolean {
  return targetLabels.some((label) => {
    const escaped = escapeRegularExpression(label.trim());
    if (!escaped) return false;
    return new RegExp(`(?:^|[\\s›❯>])${escaped}(?=$|[\\s·•:;—–()…]|\\.{3})`, "i").test(row);
  });
}

export function codexControlMenuHasTarget(output: string, targetLabels: readonly string[]): boolean {
  return codexControlRows(output).some((row) => rowContainsTarget(row, targetLabels));
}

export function codexControlMenuHighlightsTarget(output: string, targetLabels: readonly string[]): boolean {
  const rows = codexControlRows(output);
  return targetLabels.some((label) => {
    const escaped = escapeRegularExpression(label.trim());
    if (!escaped) return false;
    const highlightedTargetPattern = new RegExp(
      `[›❯>]\\s+(?:\\d+\\s*[.)]\\s*)?${escaped}(?=$|[\\s·•:;—–()…]|\\.{3})`,
      "i"
    );
    // Responsive terminal repaints can join adjacent visual menu rows without a newline.
    return rows.some((row) => highlightedTargetPattern.test(row));
  });
}

interface CliTurnMarker {
  markerAtMs: number;
  turnId: string | null;
  expiresAtMs: number;
}

interface ManagedCliSessionAttach {
  managed: ManagedCliSession;
  transcriptSeed: PaneCliTranscriptChunk[] | null;
  spawned: boolean;
  restoredTransport: boolean;
  recreatedAfterHostLoss: boolean;
  replayContinuity: "COMPLETE" | "TRUNCATED";
}

interface CliSessionAllocationRecord {
  allocatedAtNs: bigint;
  recordedAtNs: bigint;
}

const cliSessionAllocationRetentionNs = 10n * 60n * 1_000_000_000n;
const maxPendingCliSessionAllocations = 2_048;

export interface CliEnvironmentContext {
  roomId?: string | null;
  paneId?: string | null;
  cliSessionId?: string | null;
  runtimeId?: string | null;
  purpose?: PaneCliSession["purpose"] | null;
  cwd?: string | null;
  sessionAllocatedMonotonicNs?: string | null;
  accountProfileId?: string | null;
  modelId?: string | null;
  reasoningEffort?: string | null;
  geminiConversationId?: string | null;
  nativeTaskRef?: string | null;
  paneMode?: Pane["mode"] | null;
  language?: AgentLanguage | null;
}

// Plan clipboard:VypZ4sl7NR04 M5 (20/11): the light copilot panes compact at 120k, others at the launcher's 400k; Design and Video
// joined them (plan clipboard:nsWKwUFhUFWA slice 2: creative panes write no code). USER-PROTECTED (docs/agents/claude-compact-window.md):
// TERMINAL never joins this set. Operator 21/11 reverted its 120k (plan clipboard:ipO4c7J656Ed step 4), which compacted a coding pane
// 2 minutes in; operator 28/11 raised the launcher's 160k to 400k after one compacted 42 s into its first turn.
// A change here reaches running panes only when CLAUDE_LAUNCH_ENV_SINCE (claude-limit-move.ts) is bumped.
const CLAUDE_COMPACT_120K_MODES: ReadonlySet<string> = new Set(["MAIL_COPILOT", "MARKETING_COPILOT", "FREELANCE_COPILOT", "JOB_APPLY", "MONITORING_COPILOT", "DESIGN", "VIDEO"]);

interface CliTerminalConnection {
  handleMessage(raw: WebSocket.RawData): Promise<void>;
  detach(): Promise<void>;
}

export interface CliLoginVerificationEvidence {
  fingerprintHash: string;
}

export interface CliTerminalManagerOptions {
  store: SpaceStore;
  /** Resumes a pane's last task in the same conversation; called only for a pane the hibernate sweep stopped (pane-hibernate-sweep.ts). */
  wakeHibernatedPane?: (pane: Pane, traceId: string) => Promise<boolean>;
  config: SpaceApiConfig;
  /** Public installs: runs credential-smoke in the CLI container (cli-auth-transfer.ts). */
  credentialHost?: Pick<CredentialHost, "execute"> | null;
  discoverRuntimes: () => Promise<AgentRuntimeRegistry>;
  discoverRuntimesForAttach?: () => Promise<AgentRuntimeRegistry>;
  findCodexThreadId?: CodexThreadFinder;
  findCodexThreadResumeSettings?: CodexThreadResumeSettingsFinder;
  findCodexCliTurnActivity?: CodexCliTurnActivityFinder;
  findCurrentCodexCliTurnActivity?: CodexCliCurrentTurnActivityFinder;
  findRecentNullAgentMessageDiagnostic?: typeof findRecentNullAgentMessageDiagnostic;
  hostClient?: CliHostGateway;
  adminHostClient?: CliHostGateway;
  startupReadyTimeoutMs?: number;
  modelSelectionTimeoutMs?: number;
  loginTimeoutMs?: number;
  loginObservationIntervalMs?: number;
  codexBuildDefaultsProvider?: () => Promise<CodexCliModeDefaultPair>;
  /** The account a pane started without a chosen account opens on (the CLI's Space Gateway profile when ready). */
  newPaneAccountProfileId?: (runtimeId: string) => Promise<string | null>;
  onLoginSucceeded?: (
    loginSession: PaneCliSession,
    evidence?: CliLoginVerificationEvidence
  ) => Promise<string>;
  onLoginFailed?: (
    loginSession: PaneCliSession,
    outcome: "CANCELLED" | "TIMEOUT" | "PROVIDER_FAILURE"
  ) => Promise<void>;
  onTelemetry?: (event: CliTerminalManagerTelemetryEvent) => void;
  onTaskInput?: (paneId: string) => void;
  /** True when this user may only watch the pane's terminal (shared rooms; operator-approved 2026-10-16). */
  observeOnly?: (pane: Pane, userId: string) => Promise<boolean>;
  /**
   * Per-user pane hosts (multi-user, operator-approved 2026-10-17): user id to that user's host socket, and the user
   * whose host runs a pane. A pane whose user has no own host keeps the default host and its lanes.
   */
  userHostSockets?: Readonly<Record<string, string>> | null;
  paneHostUser?: (paneId: string) => Promise<string | null>;
  /** With per-user hosts, whether a user without an own host may use the default one (ADMIN, OPERATOR). */
  defaultHostAllowed?: (userId: string) => Promise<boolean>;
  /** Tests replace the per-user host clients. */
  userHostClient?: (userId: string) => CliHostGateway;
  withOperatorMutation?: <T>(paneId: string, work: () => Promise<T>) => Promise<T>;
  /**
   * The exact native task to resume when a host-lost session of a runtime that declares
   * REFERENCE resume has no recorded reference. Defaults to the DeepSeek (Reasonix)
   * session index match that task-history resume uses; null restarts fresh.
   */
  resolveHostLossNativeTaskRef?: HostLossNativeTaskRefResolver;
}

export type HostLossNativeTaskRefResolver = (input: {
  session: PaneCliSession;
  firstUserMessage: string | null;
  cwd: string | null;
}) => Promise<string | null>;

const defaultHostLossNativeTaskRefResolver: HostLossNativeTaskRefResolver = async ({ session, firstUserMessage, cwd }) => {
  if (session.runtimeId !== "cli:deepseek") return null;
  const startedAtMs = Date.parse(session.startedAt);
  return resolveReasonixNativeSessionRef({
    workspace: cwd ?? session.cwd ?? "/etc",
    firstUserMessage,
    ...(Number.isFinite(startedAtMs) ? { paneStartedAtMs: startedAtMs } : {})
  });
};

export interface CliTerminalManagerTelemetryEvent {
  event:
    | "SOCKET_ATTACHED"
    | "SOCKET_DETACHED"
    | "RECONNECT_GRACE_STARTED"
    | "CONTROL_ACQUIRED"
    | "CONTROL_RENEWED"
    | "CONTROL_RELEASED"
    | "CONTROL_TAKEN_OVER"
    | "CONTROL_DENIED";
  outcome: CliTerminalTelemetryOutcome;
  reason: CliTerminalTelemetryReason;
  paneId: string;
  roomId: string;
  sessionId: string;
  runtimeId: string;
  protocolVersion?: 1 | 2;
  clientMode?: PaneCliClientMode;
  controlState?: PaneCliTerminalControlState;
  socketCount: number;
  requestId?: string;
  /** SOCKET_ATTACHED: ms from openConnection's start to each step (goal e803a663 criterion 3, operator approval 30/11). */
  attachSteps?: Record<string, number>;
}

export interface CliHostGateway {
  ping?(): Promise<{ ok: boolean; hostPid: number; startedAt: string; buildCommit: string | null; sessionCount?: number }>;
  health(): Promise<CliHostHealth>;
  inspect(identity: CliHostIdentity): Promise<CliHostSessionSummary | null>;
  attach(input: CliHostAttachInput, listener?: CliHostEventListener): Promise<CliHostAttachResult>;
  input(
    identity: CliHostIdentity,
    attachmentId: string,
    data: string,
    display?: "visible" | "hidden",
    idempotencyKey?: string,
    traceId?: string
  ): Promise<CliHostInputResult | void>;
  resize(identity: CliHostIdentity, attachmentId: string, cols: number, rows: number): Promise<void>;
  detach(identity: CliHostIdentity, attachmentId: string): Promise<boolean>;
  terminate(identity: CliHostIdentity, traceId?: string): Promise<boolean>;
  reapDetached?(): Promise<CliHostReapResult>;
  close(): Promise<void>;
}

export interface CliHostReapAggregate {
  killedSessions: Array<{ hostId: "main" | "root"; cliSessionId: string }>;
  skippedCount: number;
  failedHostCount: number;
}

interface FindSafeCodexThreadIdInput {
  codexHome?: string;
  paneId: string;
  sessionId: string;
  cwd: string | null;
  /** The session's start; without a state database only a rollout started after it can be this pane's thread. */
  startedAt?: string;
}

export type CodexThreadFinder = (input: FindSafeCodexThreadIdInput) => Promise<string | null>;

export interface FindCodexCliTurnActivityInput {
  codexHome: string;
  threadId: string;
  markerAtMs: number;
  turnId: string | null;
  inputMarker?: string;
}

export type CodexCliTurnActivityFinder = (input: FindCodexCliTurnActivityInput) => Promise<CodexCliTurnActivity>;

export type CodexCliCurrentTurnActivityFinder = (input: {
  codexHome: string;
  threadId: string;
}) => Promise<CodexCliTurnActivity>;

export interface FindSafeCodexThreadResumeSettingsInput {
  codexHome?: string;
  threadId: string;
  cwd: string | null;
}

export interface CodexThreadResumeSettings {
  modelId: string;
  reasoningEffort: string | null;
  modelProvider?: string;
}

export type CodexThreadResumeSettingsFinder = (
  input: FindSafeCodexThreadResumeSettingsInput
) => Promise<CodexThreadResumeSettings | null>;

// eslint-disable-next-line no-control-regex -- terminal escape sequences are what this strips
const codexCliAnsiEscapePattern = /\u001B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;

function escapeRegularExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findLatestCodexCliTranscriptModelSettings(
  transcript: string,
  cwd: string | null
): CodexThreadResumeSettings | null {
  if (!cwd) return null;
  const normalized = transcript.replace(codexCliAnsiEscapePattern, " ").replace(/\s+/g, " ");
  const pattern = new RegExp(
    `([A-Za-z0-9._:-]{1,160})\\s+([A-Za-z0-9][A-Za-z0-9._-]{0,79})\\s*[·•]\\s*${escapeRegularExpression(cwd)}(?:\\s|$)`,
    "gi"
  );
  let latest: CodexThreadResumeSettings | null = null;
  for (const match of normalized.matchAll(pattern)) {
    latest = { modelId: match[1]!, reasoningEffort: match[2]! };
  }
  return latest;
}

export async function resolveCodexThreadRuntimeSettings(input: {
  transcript: string;
  threadId: string;
  cwd: string | null;
  codexHome?: string;
  fallback?: CodexThreadResumeSettingsFinder;
}): Promise<CodexThreadResumeSettings | null> {
  const terminalSettings = findLatestCodexCliTranscriptModelSettings(input.transcript, input.cwd);
  if (terminalSettings) return terminalSettings;
  const fallback = input.fallback ?? findSafeCodexThreadResumeSettings;
  return fallback({
    ...(input.codexHome ? { codexHome: input.codexHome } : {}),
    threadId: input.threadId,
    cwd: input.cwd
  });
}

type CliSpawnSession = Pick<PaneCliSession, "codexThreadId" | "modelId"> & {
  accountProfileId?: PaneCliSession["accountProfileId"];
  purpose?: PaneCliSession["purpose"];
  reasoningEffort?: PaneCliSession["reasoningEffort"];
  launchMode?: PaneCliSession["launchMode"];
  codexForkThreadId?: string | null;
  codexResumeModelId?: string | null;
  codexResumeReasoningEffort?: string | null;
  codexResumeModelProvider?: string;
  nativeTaskRef?: string | null;
  sessionId?: string;
};

export function supportsNativeCliResume(runtimeId: string): boolean {
  return Boolean(findCliRuntimeDescriptor(runtimeId)?.nativeResumeArgs);
}

export function resolveCodexCliLaunchSettings(
  config: Pick<SpaceApiConfig, "cliCodexDefaultModel" | "cliCodexDefaultReasoningEffort">,
  pane: Pick<Pane, "modelId" | "reasoningEffort">,
  selection: { modelId?: string | null; reasoningEffort?: string } = {}
): { modelId: string; reasoningEffort: Pane["reasoningEffort"] } | null {
  const persistedModelId = pane.modelId && codexModelIdPattern.test(pane.modelId) ? pane.modelId : null;
  const modelId = selection.modelId ?? config.cliCodexDefaultModel ?? persistedModelId;
  const reasoningEffort =
    selection.reasoningEffort ??
    (selection.modelId !== undefined && selection.modelId !== null && persistedModelId
      ? pane.reasoningEffort
      : config.cliCodexDefaultReasoningEffort) ??
    (persistedModelId ? pane.reasoningEffort : null);
  if (!modelId || !codexModelIdPattern.test(modelId)) return null;
  const persistedReasoningEffort = reasoningEffortSchema.safeParse(reasoningEffort).data;
  if (!persistedReasoningEffort || !codexReasoningEffortPattern.test(persistedReasoningEffort)) return null;
  return { modelId, reasoningEffort: persistedReasoningEffort };
}

function parseSocketData(raw: WebSocket.RawData): string {
  if (typeof raw === "string") return raw;
  if (Buffer.isBuffer(raw)) return raw.toString("utf8");
  if (Array.isArray(raw)) return Buffer.concat(raw).toString("utf8");
  return Buffer.from(raw).toString("utf8");
}

const terminalOutputFrameMaxBytes = 8 * 1024;
const terminalReplayFramesPerYield = 16;

function chunkTerminalOutput(data: string): string[] {
  if (Buffer.byteLength(data, "utf8") <= terminalOutputFrameMaxBytes) return [data];
  const chunks: string[] = [];
  let chunkStart = 0;
  let chunkBytes = 0;
  let index = 0;
  for (const symbol of data) {
    const symbolBytes = Buffer.byteLength(symbol, "utf8");
    if (chunkBytes > 0 && chunkBytes + symbolBytes > terminalOutputFrameMaxBytes) {
      chunks.push(data.slice(chunkStart, index));
      chunkStart = index;
      chunkBytes = 0;
    }
    chunkBytes += symbolBytes;
    index += symbol.length;
  }
  if (chunkStart < data.length) chunks.push(data.slice(chunkStart));
  return chunks.length ? chunks : [data];
}

// eslint-disable-next-line no-control-regex -- terminal OSC color queries are what this matches
const cliColorQuery = /\u001b\](?:4;\d{1,3}|1[0-2]);\?/;
// eslint-disable-next-line no-control-regex -- terminal OSC color replies are what this matches
const cliColorReply = /\u001b\](?:4;\d{1,3}|1[0-2]);rgb:[0-9a-f]{1,4}(?:\/[0-9a-f]{1,4}){2}(?:\u0007|\u001b\\)/gi;
const cliColorReplyWindowMs = 1000;

/**
 * xterm.js answers every color query it parses, including the ones in a transcript it replays on attach or writes
 * when a hidden pane is shown, long after the CLI stopped waiting. Droid waits 500 ms once at start; a late reply
 * lands in its prompt as "11;rgb:0909/0b0b/0c0c". A reply passes only shortly after a live query.
 */
export function dropStaleCliColorReplies(data: string, queryAtMs: number | undefined, nowMs: number): string {
  return queryAtMs !== undefined && nowMs - queryAtMs <= cliColorReplyWindowMs ? data : data.replace(cliColorReply, "");
}

export function sanitizeCliTerminalInput(runtimeId: string, data: string): string {
  // Droid reads a typed "π" as macOS Option+P (its Plan view) but never a pasted one, so Greek typists could not write π.
  if (runtimeId === "cli:droid" && data === "π") return "\u001b[200~π\u001b[201~";
  return isCodexDirectParityRuntime(runtimeId) ? data.replaceAll("\0", "") : data;
}

function normalizedLocale(value: string | undefined): string {
  if (!value || value === "undefined" || value === "null") return "C.UTF-8";
  return value;
}

let passwdUidCache: Map<string, string> | null = null;

function uidForUser(user: string): string | null {
  if (!passwdUidCache) {
    passwdUidCache = new Map();
    try {
      for (const line of readFileSync("/etc/passwd", "utf8").split(/\r?\n/)) {
        const fields = line.split(":");
        if (fields.length >= 3 && fields[0] && /^[0-9]+$/.test(fields[2] ?? "")) {
          passwdUidCache.set(fields[0], fields[2]!);
        }
      }
    } catch {
      return null;
    }
  }
  return passwdUidCache.get(user) ?? null;
}

function desktopSecretServiceEnvironment(user: string): Record<string, string | undefined> {
  const uid = uidForUser(user);
  if (!uid) return {};
  const runtimeDir = `/run/user/${uid}`;
  const busPath = `${runtimeDir}/bus`;
  if (!existsSync(busPath)) return {};
  return {
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${busPath}`,
    XDG_RUNTIME_DIR: runtimeDir
  };
}

export function buildCliEnvironment(config: SpaceApiConfig, context: CliEnvironmentContext = {}): Record<string, string | undefined> {
  if (context.runtimeId === "cli:root") {
    const agentFilesToken = context.purpose === "LOGIN" ? null : issueCliAgentFilesToken(config, context);
    const commandPath = config.cliCommandPath ?? "/opt/spaceapp/bin";
    return {
      HOME: "/root",
      LANG: normalizedLocale(process.env.LANG),
      LC_ALL: normalizedLocale(process.env.LC_ALL),
      LOGNAME: "root",
      PATH: `${commandPath}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
      SHELL: "/bin/bash",
      SPACE_AGENT_CHANNEL: "CLI",
      SPACE_AGENT_FILES_ENABLED: agentFilesToken ? "true" : cliAgentFilesEnabled(config) ? "unavailable" : "false",
      SPACE_AGENT_FILES_ENDPOINT: agentFilesToken ? `${cliAgentFilesApiBaseUrl(config)}/api/cli/agent-files` : undefined,
      SPACE_AGENT_FILES_TOKEN: agentFilesToken ?? undefined,
      SPACE_AGENT_RUNTIME_ID: context.runtimeId ?? undefined,
      SPACE_CLI_RUNTIME_ID: context.runtimeId ?? undefined,
      SPACE_CLI_SESSION_ID: context.cliSessionId ?? undefined,
      SPACE_PANE_ID: context.paneId ?? undefined,
      SPACE_ROOM_ID: context.roomId ?? undefined,
      TERM: "xterm-256color",
      USER: "root"
    };
  }
  const commandPath = config.cliCommandPath ?? "/usr/local/bin";
  const runtimeDescriptor = findCliRuntimeDescriptor(context.runtimeId);
  const directCodexParity = isCodexDirectParityRuntime(context.runtimeId);
  const directOperatorParity = isDirectOperatorParityRuntime(context.runtimeId);
  const managedHome = config.codexAppServerHome ?? undefined;
  const home = directOperatorParity ? codexDirectParityHome : managedHome ?? process.env.HOME;
  const tempDir = runtimeDescriptor?.tempDir ?? (managedHome ? join(managedHome, "tmp") : undefined);
  const user = directOperatorParity ? "spaceapp-user" : process.env.USER && process.env.USER !== "root" ? process.env.USER : "space";
  const logname = directOperatorParity ? "spaceapp-user" : process.env.LOGNAME && process.env.LOGNAME !== "root" ? process.env.LOGNAME : user;
  const shell =
    process.env.SHELL && !process.env.SHELL.endsWith("/nologin") && !process.env.SHELL.endsWith("/false")
      ? process.env.SHELL
      : "/bin/bash";
  const env: Record<string, string | undefined> = {
    COLORTERM: "truecolor",
    CODEX_MCP_SESSION_ID: directOperatorParity ? context.cliSessionId ?? undefined : undefined,
    HOME: home,
    LANG: normalizedLocale(process.env.LANG),
    LC_ALL: normalizedLocale(process.env.LC_ALL),
    LOGNAME: logname,
    PATH: `${commandPath}:${process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin"}`,
    SPACE_AGENT_CHANNEL: "CLI",
    SPACE_AGENT_RUNTIME_ID: context.runtimeId ?? undefined,
    SPACE_CLI_RUNTIME_ID: context.runtimeId ?? undefined,
    SPACE_CLI_SESSION_ALLOCATED_MONOTONIC_NS: directCodexParity ? context.sessionAllocatedMonotonicNs ?? undefined : undefined,
    SPACE_CLI_SESSION_ID: context.cliSessionId ?? undefined,
    SPACE_CODEX_PER_SESSION_APP_SERVER: directCodexParity ? "1" : undefined,
    SPACE_CLI_WORKSPACE: context.cwd ?? undefined,
    // ADAPTER-012: a wrapper keeps native state that dev and stable would otherwise share (Hermes runs a dev profile).
    SPACE_CLI_INSTANCE: config.instance === "dev" ? "dev" : undefined,
    SPACE_PANE_ID: context.paneId ?? undefined,
    SPACE_ROOM_ID: context.roomId ?? undefined,
    SHELL: shell,
    TERM: "xterm-256color",
    TEMP: tempDir,
    TMP: tempDir,
    TMPDIR: tempDir,
    USER: user
  };
  if (directOperatorParity) {
    Object.assign(env, desktopSecretServiceEnvironment(user));
  }
  if (context.cwd && context.cwd !== "/opt/spaceapp" && context.cwd.startsWith("/opt/spaceapp/")) {
    env.GIT_CEILING_DIRECTORIES = "/opt/spaceapp";
  }
  if (home) {
    if (runtimeDescriptor) Object.assign(env, runtimeDescriptor.environment);
    else env.CODEX_HOME = home;
  }
  if (runtimeDescriptor?.accountProfileEnv && context.accountProfileId && context.accountProfileId !== "main") {
    // The descriptor names the variable its wrapper reads; its sudoers keeps it (cli-adapter-runtime-contract.test.ts).
    env[runtimeDescriptor.accountProfileEnv] = context.accountProfileId;
  }
  // OpenCode edits files and runs commands without asking by default; a public install asks first (walkthrough 2026-12). OpenCode 2 ignores
  // OPENCODE_PERMISSION and reads inline config (Mac lab 2026-12-15, v2.0.32); an OPENCODE_CONFIG_CONTENT set in the install wins.
  if (context.runtimeId === "cli:opencode" && config.publicDistribution && !process.env.OPENCODE_CONFIG_CONTENT) {
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ permission: { edit: "ask", bash: "ask" } });
  }
  if (context.runtimeId === "cli:claude") {
    // A pane in the operator's own folder gets no session AGENTS.md (only managed session folders do); the wrapper appends this instead.
    if (context.purpose !== "LOGIN" && !(context.cwd && pathInside(config.cliWorkspaceRoot, context.cwd))) {
      env.SPACE_AGENT_BOOTSTRAP = buildSpaceAgentBootstrapPrompt({
        channel: "CLI", roomId: context.roomId, paneId: context.paneId, cliSessionId: context.cliSessionId, runtimeId: context.runtimeId,
        publicMemoryFiles: config.publicDistribution ? { indexPath: config.spaceMemoryIndexPath, monthlyPath: config.spaceMemoryMonthlyPath } : null,
        language: context.language
      });
    }
    // Only a pane's own pick (or a full Claude id) pins its model; the runtime's generic default id never does.
    const family = claudePaneModelFamily(context.modelId);
    if (family) {
      env.SPACE_CLAUDE_MODEL = family;
      if (context.reasoningEffort && (CLAUDE_EFFORT_LEVELS as readonly string[]).includes(context.reasoningEffort)) {
        env.SPACE_CLAUDE_EFFORT = context.reasoningEffort;
      }
    }
    if (context.paneMode && CLAUDE_COMPACT_120K_MODES.has(context.paneMode)) env.SPACE_CLAUDE_COMPACT_WINDOW = "120000";
    // Operator decision nous_decision:2e16f34d (30/11): TERMINAL trial at 250k; rollback = delete this line (docs/agents/claude-compact-window.md).
    else if (context.paneMode === "TERMINAL") env.SPACE_CLAUDE_COMPACT_WINDOW = "250000";
  }
  if (
    runtimeDescriptor?.paneModelLaunchEnv &&
    context.modelId &&
    (context.modelId !== runtimeDescriptor.defaultModelId || runtimeDescriptor.launchesDefaultModel)
  ) {
    // Codex/Antigravity parity: a pane's own model pick (or a default Space owns) starts the CLI on
    // that model. The wrapper validates the id and maps it to the CLI's native --model/--effort flags.
    env.SPACE_CLI_MODEL_ID = context.modelId;
    if (context.reasoningEffort) env.SPACE_CLI_REASONING_EFFORT = context.reasoningEffort;
  }
  if (context.runtimeId === "cli:gemini") {
    if (context.modelId) env.SPACE_GEMINI_MODEL = context.modelId;
    if (context.reasoningEffort) env.SPACE_GEMINI_EFFORT = context.reasoningEffort;
    if (context.geminiConversationId) env.SPACE_GEMINI_CONVERSATION_ID = context.geminiConversationId;
  }
  if (context.runtimeId === "cli:copilot" && context.cliSessionId && context.purpose !== "LOGIN") {
    // The pane's own Copilot session: the wrapper starts or resumes it with --session-id (ADAPTER-006).
    env.SPACE_COPILOT_SESSION_ID = context.nativeTaskRef && qoderNativeSessionIdPattern.test(context.nativeTaskRef)
      ? context.nativeTaskRef
      : copilotNativeSessionId(context.cliSessionId);
  }
  if (context.runtimeId === "cli:grok" && context.cliSessionId && context.purpose !== "LOGIN") {
    // The pane's own Grok session: the wrapper starts it with --session-id or reopens it with --resume <id> (ADAPTER-006).
    env.SPACE_GROK_SESSION_ID = context.nativeTaskRef && qoderNativeSessionIdPattern.test(context.nativeTaskRef)
      ? context.nativeTaskRef
      : grokNativeSessionId(context.cliSessionId);
  }
  if (context.runtimeId === "cli:claude" && context.cliSessionId && context.purpose !== "LOGIN") {
    // The pane's own Claude session: the wrapper starts it with --session-id or reopens it with --resume <id>.
    env.SPACE_CLAUDE_SESSION_ID = context.nativeTaskRef && claudeNativeSessionIdPattern.test(context.nativeTaskRef)
      ? context.nativeTaskRef
      : claudeNativeSessionId(context.cliSessionId);
  }
  if (context.runtimeId === "cli:cursor" && context.cliSessionId && context.purpose !== "LOGIN") {
    // The pane's own Cursor chat: the wrapper starts or reopens it with --resume <id> (ADAPTER-006).
    env.SPACE_CURSOR_SESSION_ID = context.nativeTaskRef && qoderNativeSessionIdPattern.test(context.nativeTaskRef)
      ? context.nativeTaskRef
      : cursorNativeSessionId(context.cliSessionId);
  }
  if (runtimeDescriptor?.loginBootstrapRuntimeEnv && config.cliLoginBootstrap[runtimeDescriptor.key]) {
    env[runtimeDescriptor.loginBootstrapRuntimeEnv] = "1";
  }
  const cliBrowserBridgeToken = context.purpose === "LOGIN" ? null : issueCliBrowserBridgeToken(config, context);
  if (cliBrowserBridgeToken) {
    const apiBaseUrl = cliBrowserBridgeApiBaseUrl(config);
    env.SPACE_BROWSER_BRIDGE_ENABLED = "true";
    env.SPACE_BROWSER_CONTEXT_ENDPOINT = `${apiBaseUrl}/api/cli/browser/context`;
    env.SPACE_BROWSER_SESSION_ENDPOINT = `${apiBaseUrl}/api/cli/browser/session`;
    env.SPACE_BROWSER_ACTION_ENDPOINT = `${apiBaseUrl}/api/cli/browser/actions`;
    env.SPACE_BROWSER_COMMAND_ENDPOINT = `${apiBaseUrl}/api/cli/browser/commands`;
    env.SPACE_BROWSER_ACTION_TOKEN = cliBrowserBridgeToken;
    // Job, Mail, Marketing and Freelance Copilot tools share the pane bridge token; the API decides what the pane may do.
    env.SPACE_JOB_APPLY_ENDPOINT = `${apiBaseUrl}/api/cli/job-apply`;
    env.SPACE_MAIL_COPILOT_ENDPOINT = `${apiBaseUrl}/api/cli/mail-copilot`;
    env.SPACE_MARKETING_COPILOT_ENDPOINT = `${apiBaseUrl}/api/cli/marketing-copilot`;
    env.SPACE_FREELANCE_COPILOT_ENDPOINT = `${apiBaseUrl}/api/cli/freelance-copilot`;
  } else {
    env.SPACE_BROWSER_BRIDGE_ENABLED = cliBrowserBridgeEnabled(config) ? "unavailable" : "false";
  }
  // Space Control for CLI panes: Codex (phase one), Claude Code (operator decision 2026-10-14), Oh My Pi, Hermes, Droid and Qoder (operator requests 2026-10-17), OpenCode (Nous decision 2026-12-18).
  const controlToken=["cli:codex","cli:claude","cli:omp","cli:hermes","cli:droid","cli:qoder","cli:opencode"].includes(context.runtimeId ?? "")?issueControlToken(agentTokenSecret(config),context):null;
  if(controlToken){env.SPACE_CONTROL_TOKEN=controlToken;env.SPACE_CONTROL_ENDPOINT=`${cliAgentFilesApiBaseUrl(config)}/api/cli/control/mcp`;}
  const cliAgentFilesToken = context.purpose === "LOGIN" ? null : issueCliAgentFilesToken(config, context);
  if (cliAgentFilesToken) {
    env.SPACE_AGENT_FILES_ENABLED = "true";
    env.SPACE_AGENT_FILES_ENDPOINT = `${cliAgentFilesApiBaseUrl(config)}/api/cli/agent-files`;
    env.SPACE_AGENT_FILES_TOKEN = cliAgentFilesToken;
  } else {
    env.SPACE_AGENT_FILES_ENABLED = cliAgentFilesEnabled(config) ? "unavailable" : "false";
  }
  const keyFile = config.codexAppServerKeyFile ?? config.codexLbKeyFile;
  if (!directOperatorParity && keyFile) {
    env[config.codexAppServerKeyEnv] = readFileSync(keyFile, "utf8").trim();
  }
  return env;
}

export function buildCliSpawnArgs(
  runtime: AgentRuntime,
  session?: CliSpawnSession | null,
  options: { codexChoosesDefaults?: boolean; devInstance?: boolean; publicDistribution?: boolean } = {}
): string[] {
  const runtimeDescriptor = findCliRuntimeDescriptor(runtime.id);
  if (session?.purpose === "LOGIN") {
    if (runtimeDescriptor?.loginAction !== "login") {
      throw new SpaceFeatureDisabledError(
        "CLI_LOGIN_UNAVAILABLE",
        `CLI runtime ${runtime.id} does not support terminal login.`
      );
    }
    return [runtimeDescriptor.loginAction];
  }
  // Dev shares stable's OpenCode server and store, and its database is a copy of stable's: a recorded native session
  // or the newest one in the directory (`--continue`) can be a stable pane's task, so dev always starts a new one.
  if (options.devInstance && runtime.id === "cli:opencode" && session?.launchMode === "RESUME") return [];
  if (
    session?.launchMode === "RESUME" &&
    runtime.id === "cli:opencode" &&
    session.nativeTaskRef &&
    opencodeNativeSessionIdPattern.test(session.nativeTaskRef)
  ) {
    return ["--session", session.nativeTaskRef];
  }
  if (
    session?.launchMode === "RESUME" &&
    runtime.id === "cli:deepseek" &&
    session.nativeTaskRef &&
    reasonixNativeSessionRefPattern.test(session.nativeTaskRef)
  ) {
    // Reasonix resolves `--resume <ref>` against its legacy JSONL session store,
    // the only store its own resume resolver enumerates (it writes new sessions
    // into its linear/v4 store). See reasonix-native-session.ts.
    return ["--resume", session.nativeTaskRef];
  }
  if (
    runtime.id === "cli:gemini" &&
    (session?.launchMode === "RESUME" || session?.codexThreadId || session?.nativeTaskRef)
  ) {
    return ["--continue"];
  }
  if (
    session?.launchMode === "RESUME" &&
    runtime.id === "cli:claude" &&
    session.nativeTaskRef &&
    claudeNativeSessionIdPattern.test(session.nativeTaskRef)
  ) {
    // A bare --resume opens Claude's session picker; the recorded native session resumes exactly.
    return ["--resume", session.nativeTaskRef];
  }
  if (session?.launchMode === "RESUME" && runtime.id === "cli:droid" &&
      session.nativeTaskRef && droidNativeSessionIdPattern.test(session.nativeTaskRef)) {
    return ["--resume", session.nativeTaskRef];
  }
  if (
    session?.launchMode === "RESUME" &&
    runtime.id === "cli:qwen" &&
    session.nativeTaskRef &&
    qwenNativeSessionIdPattern.test(session.nativeTaskRef)
  ) {
    // The ref is the session the metadata bridge bound to this pane's process; without one,
    // Qwen falls back to its provider-selection `--continue` below.
    return ["--resume", session.nativeTaskRef];
  }
  if (
    session?.launchMode === "RESUME" &&
    runtime.id === "cli:omp" &&
    session.nativeTaskRef &&
    ompNativeSessionIdPattern.test(session.nativeTaskRef)
  ) {
    // The session the pane's omp process ran (its terminal breadcrumb, recorded by the task titles); without one,
    // omp falls back to its provider-selection `--continue` below.
    return ["--resume", session.nativeTaskRef];
  }
  if (
    session?.launchMode === "RESUME" &&
    runtime.id === "cli:muse" &&
    session.nativeTaskRef &&
    museNativeSessionIdPattern.test(session.nativeTaskRef)
  ) {
    // The session the pane's Muse held open (recorded by the task titles); without one, `resume --last` below.
    return ["resume", session.nativeTaskRef];
  }
  if (
    session?.launchMode === "RESUME" &&
    runtime.id === "cli:hermes" &&
    session.nativeTaskRef &&
    hermesNativeSessionIdPattern.test(session.nativeTaskRef)
  ) {
    // The session the pane's Hermes TUI ran (recorded by the task titles); without one, `--continue` below.
    return ["--resume", session.nativeTaskRef];
  }
  if (session?.launchMode === "RESUME" && runtime.id === "cli:kimi" && session.nativeTaskRef && kimiNativeSessionIdPattern.test(session.nativeTaskRef)) {
    // The session the pane's Kimi leased for a turn (recorded by the task titles); without one, the `--session` picker below.
    return ["--session", session.nativeTaskRef];
  }
  if (runtime.id === "cli:qoder" && session?.sessionId) {
    // Qoder runs in a session Space can name: resume that exact one rather than the folder's latest.
    const ref = session.nativeTaskRef && qoderNativeSessionIdPattern.test(session.nativeTaskRef)
      ? session.nativeTaskRef
      : qoderNativeSessionId(session.sessionId);
    return session.launchMode === "RESUME" ? ["-r", ref] : ["--session-id", ref];
  }
  if (session?.launchMode === "RESUME" && runtimeDescriptor?.nativeResumeArgs) {
    return [...runtimeDescriptor.nativeResumeArgs];
  }
  if (runtime.id === "cli:codex" || runtime.commandName === "codex") {
    const profile = codexProfileArgs(session?.accountProfileId);
    // A public install pins Codex in its image, so Codex's own "Update available" menu only blocks a pane's start
    // (Codex 0.145.0, 1.1.6 lab); updates come with SpaceApp releases there.
    const pinned = options.publicDistribution ? ["--config", "check_for_update_on_startup=false"] : [];
    const threadId = session?.codexForkThreadId ?? session?.codexThreadId;
    if (threadId) {
      const isFork = Boolean(session?.codexForkThreadId);
      const args = [...profile, isFork ? "fork" : "resume"];
      const modelId = isFork
        ? session?.codexResumeModelId ?? session?.modelId
        : session?.codexResumeModelId;
      const reasoningEffort = isFork
        ? session?.codexResumeReasoningEffort ?? session?.reasoningEffort
        : session?.codexResumeReasoningEffort;
      if (modelId && codexModelIdPattern.test(modelId)) {
        args.push("--model", modelId);
        if (
          reasoningEffort &&
          codexReasoningEffortPattern.test(reasoningEffort)
        ) {
          args.push("--config", `model_reasoning_effort=${reasoningEffort}`);
        }
      }
      args.push(...pinned, "--no-alt-screen", threadId);
      return args;
    }
    // Public installs have no Codex app-server to ask: without a pane selection Codex starts on its own default.
    if (options.codexChoosesDefaults && !session?.modelId) return [...pinned, "--no-alt-screen"];
    if (
      !session?.modelId ||
      !codexModelIdPattern.test(session.modelId) ||
      !session.reasoningEffort ||
      !codexReasoningEffortPattern.test(session.reasoningEffort)
    ) {
      throw new SpaceFeatureDisabledError(
        "CLI_CODEX_DEFAULTS_UNRESOLVED",
        "A fresh Codex CLI session requires a resolved model and reasoning effort."
      );
    }
    return [
      ...profile,
      "--model",
      session.modelId,
      "--config",
      `model_reasoning_effort=${session.reasoningEffort}`,
      ...pinned,
      "--no-alt-screen"
    ];
  }
  return [];
}

export function buildCliProcessLaunch(
  config: Pick<SpaceApiConfig, "cliVpnEnabled" | "cliVpnLauncherPath">,
  runtime: Pick<AgentRuntime, "id" | "detectedCommandPath">,
  args: string[]
): { command: string; args: string[] } {
  const runtimeId = cliToggleRuntimeIdSchema.safeParse(runtime.id);
  if (config.cliVpnEnabled && runtimeId.success) {
    return {
      command: config.cliVpnLauncherPath,
      args: [runtimeId.data, ...args]
    };
  }
  return { command: runtime.detectedCommandPath ?? "", args };
}

function isCliSessionRuntimeAttachable(runtime: AgentRuntime, session: Pick<PaneCliSession, "purpose">): boolean {
  return session.purpose === "LOGIN"
    ? (canStartAgentRuntimeLogin(runtime) || isCliRuntimeTerminalLaunchable(runtime)) &&
      findCliRuntimeDescriptor(runtime.id)?.loginAction === "login"
    : isCliRuntimeTerminalLaunchable(runtime);
}

function sqliteQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function safeCodexRuntimeKey(paneId: string, sessionId: string): string {
  return `${paneId}--${sessionId}`.replace(/[^A-Za-z0-9_.-]/g, "_");
}

export function codexPrivateAppServerSocketPath(session: Pick<PaneCliSession, "paneId" | "sessionId">): string {
  return join(
    codexDirectParityCodexHome,
    "space-app-servers",
    safeCodexRuntimeKey(session.paneId, session.sessionId),
    "app-server.sock"
  );
}

export async function findSafeCodexThreadId(input: FindSafeCodexThreadIdInput): Promise<string | null> {
  if (!input.cwd) return null;
  const codexHome = input.codexHome ?? codexDirectParityCodexHome;
  const stateDbPath = join(codexHome, "state_5.sqlite");
  const writerThreads = await findCodexWriterThreads({ ...input, codexHome });
  const rolloutRoot = `${join(codexHome, "space-codex-homes", safeCodexRuntimeKey(input.paneId, input.sessionId), "sessions")}/`;
  const quotedRolloutRoot = sqliteQuote(rolloutRoot);
  const sql = `
    SELECT id
    FROM threads
    WHERE coalesce(archived, 0) = 0
      AND thread_source = 'user'
      AND agent_path IS NULL
      AND ${writerThreads.length
        ? `id IN (${writerThreads.map(sqliteQuote).join(", ")})`
        : `substr(rollout_path, 1, length(${quotedRolloutRoot})) = ${quotedRolloutRoot}`}
    ORDER BY
      (cwd = ${sqliteQuote(input.cwd)}) DESC,
      coalesce(recency_at_ms, updated_at_ms, created_at_ms, 0) DESC,
      coalesce(updated_at_ms, created_at_ms, 0) DESC,
      id DESC
    LIMIT 1
  `;
  try {
    const rows = readSqliteRows<{ id?: unknown }>(stateDbPath, sql);
    const ids = rows.map((row) => (typeof row.id === "string" ? row.id : "")).filter((id) => codexThreadUuidPattern.test(id));
    return ids.length === 1 ? ids[0] ?? null : null;
  } catch {
    // A public install's API sees only Codex's sessions/ (1.1.7): the thread comes from the rollouts themselves.
    const sinceMs = Date.parse(input.startedAt ?? "");
    if (!Number.isFinite(sinceMs) || !(await codexStateDbMissing(codexHome))) return null;
    return findCodexThreadInSessions({ codexHome, cwd: input.cwd, sinceMs });
  }
}

export async function findSafeCodexThreadResumeSettings(
  input: FindSafeCodexThreadResumeSettingsInput
): Promise<CodexThreadResumeSettings | null> {
  if (!input.cwd || !codexThreadUuidPattern.test(input.threadId)) return null;
  const codexHome = input.codexHome ?? codexDirectParityCodexHome;
  const stateDbPath = join(codexHome, "state_5.sqlite");
  const sql = `
    SELECT model, reasoning_effort, model_provider
    FROM threads
    WHERE id = ${sqliteQuote(input.threadId)}
      AND cwd = ${sqliteQuote(input.cwd)}
      AND coalesce(archived, 0) = 0
      AND thread_source = 'user'
      AND agent_path IS NULL
    LIMIT 2
  `;
  try {
    const rows = readSqliteRows<{ model?: unknown; reasoning_effort?: unknown; model_provider?: unknown }>(stateDbPath, sql);
    if (rows.length !== 1) return null;
    const modelId = rows[0]?.model;
    const reasoningEffort = rows[0]?.reasoning_effort;
    const provider = typeof rows[0]?.model_provider === "string" ? { modelProvider: rows[0].model_provider } : {};
    if (typeof modelId !== "string" || !codexModelIdPattern.test(modelId)) return null;
    if (reasoningEffort === null || reasoningEffort === undefined || reasoningEffort === "") {
      return { modelId, reasoningEffort: null, ...provider };
    }
    if (typeof reasoningEffort !== "string" || !codexReasoningEffortPattern.test(reasoningEffort)) return null;
    return { modelId, reasoningEffort, ...provider };
  } catch {
    return null;
  }
}

export async function findAvailableCodexThreadId(input: {
  store: SpaceStore;
  paneId: string;
  sessionId: string;
  cwd: string | null;
  startedAt?: string;
  findThreadId?: CodexThreadFinder;
}): Promise<string | null> {
  const findThreadId = input.findThreadId ?? findSafeCodexThreadId;
  const codexThreadId = await findThreadId({
    paneId: input.paneId,
    sessionId: input.sessionId,
    cwd: input.cwd,
    ...(input.startedAt ? { startedAt: input.startedAt } : {})
  });
  if (!codexThreadId) return null;
  const ownership = await input.store.getPaneCliCodexThreadOwnership(codexThreadId);
  if (ownership && ownership.cliSessionId !== input.sessionId) return null;
  const owner = await input.store.getActivePaneCliSessionByCodexThreadId(codexThreadId);
  return !owner || owner.sessionId === input.sessionId ? codexThreadId : null;
}

function socketIsOpen(socket: WebSocket): boolean {
  return socket.readyState === 1;
}

function cliHostSessionUnavailable(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException & { code?: string }).code;
  return code === "ENOENT" || code === "ECONNREFUSED" || code === "CLI_HOST_SESSION_NOT_FOUND";
}

function cliHostLaneIndex(sessionId: string, laneCount: number): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < sessionId.length; index += 1) {
    hash ^= sessionId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % laneCount;
}

export class CliTerminalManager {
  private readonly tickets = new Map<string, TicketRecord>();
  private readonly sessions = new Map<string, ManagedCliSession>();
  private readonly startedAtMs = Date.now();
  // When a web client last left or failed to attach each session's terminal (lastClientAt).
  // shortcut: one entry per session since this API started (no pruning); prune on session close if API uptimes grow to weeks.
  private readonly lastClientDetachAt = new Map<string, number>();
  /** Sessions a server-side replacement is ending: their exit status waits for the successor's id (holdExitForReplacement). */
  private readonly replacements = new Map<string, { managed: ManagedCliSession; held: PaneCliWebSocketServerMessage | null; timer: ReturnType<typeof setTimeout> }>();
  // Detached Claude panes are read by the room monitor, the limit-move check, task schedules and Nous: one live host read per
  // pane and view serves ~2 s of callers, and a host slower than 1.5 s leaves them the DB tail.
  private readonly detachedRoomScreenReads = new Map<string, { expires: number; value: Promise<{ text: string; revision: number; runs?: TerminalRun[][] } | null> }>();
  private readonly terminalMutationQueues = new Map<string, Promise<void>>();
  private readonly sessionAttachPromises = new Map<string, Promise<ManagedCliSessionAttach>>();
  private readonly sessionAllocations = new Map<string, CliSessionAllocationRecord>();
  private readonly loginTimeoutTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly loginObservationTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly hostClient: CliHostGateway;
  private readonly hostClients: readonly CliHostGateway[];
  private readonly adminHostClient: CliHostGateway;
  private readonly userHosts = new Map<string, CliHostGateway>();
  private readonly paneHostUsers = new Map<string, Promise<string | null>>();
  private readonly resolvedPaneHostUsers = new Map<string, string | null>();
  private readonly defaultHostUsers = new Map<string, Promise<boolean>>();
  private nextSocketConnectionOrder = 0;

  constructor(private readonly options: CliTerminalManagerOptions) {
    this.hostClient = options.hostClient ?? new CliHostClient({
      socketPath: options.config.cliHostSocketPath,
      onTransportClosed: () => this.handleHostTransportClosed(0)
    });
    this.hostClients = options.hostClient
      ? [this.hostClient]
      : [
          this.hostClient,
          ...Array.from(
            { length: cliHostMainConnectionCount - 1 },
            (_, index) => new CliHostClient({
              socketPath: options.config.cliHostSocketPath,
              onTransportClosed: () => this.handleHostTransportClosed(index + 1)
            })
          )
        ];
    for (const [userId, socketPath] of Object.entries(options.userHostSockets ?? {})) {
      this.userHosts.set(userId, options.userHostClient?.(userId) ?? new CliHostClient({
        socketPath,
        onTransportClosed: () => this.handleHostTransportClosed(null, userId)
      }));
    }
    this.adminHostClient = options.adminHostClient ?? new CliHostClient({
      socketPath: options.config.cliAdminHostSocketPath,
      onTransportClosed: () => this.handleHostTransportClosed(-1)
    });
    if (options.config.cliEnabled) {
      // Host metrics for /metrics (host-metrics.ts); a failed check records the host as down.
      this.hostMetricsTimer = setInterval(() => void this.sampleHostMetrics(), cliHostMetricsIntervalMs);
      this.hostMetricsTimer.unref?.();
    }
  }

  private hostMetricsTimer: ReturnType<typeof setInterval> | null = null;

  async sampleHostMetrics(): Promise<void> {
    recordCliHostHealth("cli-main", await this.hostHealth("cli:codex").catch(() => null));
    if (this.options.config.cliRootEnabled) {
      recordCliHostHealth("cli-admin", await this.hostHealth("cli:root").catch(() => null));
    }
  }

  private reportTelemetry(
    managed: ManagedCliSession,
    event: CliTerminalManagerTelemetryEvent["event"],
    outcome: CliTerminalTelemetryOutcome,
    reason: CliTerminalTelemetryReason,
    details: Partial<Pick<
      CliTerminalManagerTelemetryEvent,
      "protocolVersion" | "clientMode" | "controlState" | "requestId" | "attachSteps"
    >> = {}
  ): void {
    try {
      this.options.onTelemetry?.({
        event,
        outcome,
        reason,
        paneId: managed.paneId,
        roomId: managed.roomId,
        sessionId: managed.sessionId,
        runtimeId: managed.runtimeId,
        socketCount: managed.sockets.size,
        ...details
      });
    } catch {
      // Telemetry is best-effort and must never disturb an active terminal.
    }
  }

  hostPing(runtimeId = "cli:codex"): Promise<boolean> {
    const host = this.hostForRuntime(runtimeId);
    if (host.ping) {
      return host.ping().then((res) => res?.ok === true);
    }
    return host.health().then(() => true);
  }

  hostHealth(runtimeId = "cli:codex"): Promise<CliHostHealth> {
    return this.hostForRuntime(runtimeId).health();
  }

  async inspectSessionHost(session: PaneCliSession): Promise<CliHostSessionSummary | null> {
    const identity = await this.buildHostIdentity(session);
    return this.inspectHostSession(this.hostForRuntime(session.runtimeId, session.sessionId), identity);
  }

  /** The dev instance shares the host's memory with stable, so it starts only a few CLIs at a time. */
  private async assertHostSessionCapacity(host: CliHostGateway): Promise<void> {
    const limit = this.options.config.cliMaxRunningSessions;
    if (!limit) return;
    const running = (await host.health()).sessions.filter((session) => session.status === "RUNNING").length;
    if (running >= limit) {
      throw new SpaceConflictError(`This Space instance runs at most ${limit} CLI sessions at a time. Close a CLI pane to start another.`);
    }
  }

  private async inspectHostSession(host: CliHostGateway, identity: CliHostIdentity): Promise<CliHostSessionSummary | null> {
    try {
      return await host.inspect(identity);
    } catch (error) {
      if (!(error instanceof CliHostError) || error.code !== "CLI_HOST_IDENTITY_MISMATCH") throw error;
      const existing = (await host.health()).sessions.find((candidate) => candidate.cliSessionId === identity.cliSessionId);
      // Moving a pane updates its database room, while the independent PTY
      // retains its launch identity. Only that room difference is recoverable.
      if (
        !existing ||
        existing.paneId !== identity.paneId ||
        existing.runtimeId !== identity.runtimeId ||
        existing.roomId === identity.roomId
      ) throw error;
      return host.inspect({ ...identity, roomId: existing.roomId });
    }
  }

  async reconcileNormalSessionHostState(session: PaneCliSession): Promise<PaneCliSession> {
    if (session.purpose !== "NORMAL") return session;
    let inspected: CliHostSessionSummary | null;
    try {
      inspected = await this.inspectSessionHost(session);
    } catch (error) {
      if (cliHostSessionUnavailable(error)) return session;
      throw error;
    }
    if (!inspected || inspected.status === "RUNNING") return session;
    return this.persistClosedNormalHostSession(session, inspected);
  }

  recordSessionAllocation(sessionId: string, allocatedAtNs = process.hrtime.bigint()): void {
    if (!sessionId || allocatedAtNs < 0n) throw new Error("CLI session allocation marker is invalid.");
    const recordedAtNs = process.hrtime.bigint();
    this.pruneSessionAllocations(recordedAtNs);
    this.sessionAllocations.delete(sessionId);
    while (this.sessionAllocations.size >= maxPendingCliSessionAllocations) {
      const oldestSessionId = this.sessionAllocations.keys().next().value;
      if (typeof oldestSessionId !== "string") break;
      this.sessionAllocations.delete(oldestSessionId);
    }
    this.sessionAllocations.set(sessionId, { allocatedAtNs, recordedAtNs });
  }

  scheduleLoginTimeout(session: PaneCliSession): void {
    this.clearLoginTimeout(session.sessionId);
    if (session.purpose !== "LOGIN" || !session.isActive || session.status === "EXITED" || session.status === "ERROR") return;
    const timeoutMs = this.options.loginTimeoutMs ?? cliLoginTimeoutMs;
    const startedAtMs = Date.parse(session.startedAt);
    const elapsedMs = Number.isFinite(startedAtMs) ? Math.max(0, Date.now() - startedAtMs) : 0;
    const timer = setTimeout(() => {
      this.loginTimeoutTimers.delete(session.sessionId);
      const managed = this.sessions.get(session.sessionId) ?? null;
      void this.failLoginSession(session.sessionId, "TIMEOUT", managed, true).catch(() => undefined);
    }, Math.max(0, timeoutMs - elapsedMs));
    timer.unref?.();
    this.loginTimeoutTimers.set(session.sessionId, timer);
  }

  private clearLoginTimeout(sessionId: string): void {
    const timer = this.loginTimeoutTimers.get(sessionId);
    if (timer) clearTimeout(timer);
    this.loginTimeoutTimers.delete(sessionId);
  }

  private clearLoginObservation(sessionId: string): void {
    const timer = this.loginObservationTimers.get(sessionId);
    if (timer) clearTimeout(timer);
    this.loginObservationTimers.delete(sessionId);
  }

  private clearQwenAuthBootstrap(managed: ManagedCliSession): void {
    if (managed.qwenAuthBootstrapTimer !== null) clearTimeout(managed.qwenAuthBootstrapTimer);
    managed.qwenAuthBootstrapTimer = null;
  }

  private scheduleQwenAuthBootstrap(managed: ManagedCliSession): void {
    if (
      managed.closed ||
      managed.purpose !== "LOGIN" ||
      managed.runtimeId !== "cli:qwen" ||
      managed.qwenAuthBootstrapSent ||
      managed.qwenAuthBootstrapTimer !== null ||
      !qwenAuthBootstrapReady(managed.controlOutput)
    ) {
      return;
    }
    const generationId = managed.generationId;
    managed.qwenAuthBootstrapTimer = setTimeout(() => {
      managed.qwenAuthBootstrapTimer = null;
      if (
        managed.closed ||
        managed.qwenAuthBootstrapSent ||
        managed.generationId !== generationId ||
        !qwenAuthBootstrapReady(managed.controlOutput)
      ) {
        return;
      }
      managed.qwenAuthBootstrapSent = true;
      void this.hostForRuntime(managed.runtimeId, managed.sessionId).input(
        managed.identity,
        managed.attachmentId,
        "/auth\r",
        "hidden",
        `qwen-auth-bootstrap:${managed.sessionId}:${generationId}`
      ).catch(() => undefined);
    }, qwenAuthBootstrapSettleMs);
    managed.qwenAuthBootstrapTimer.unref?.();
  }

  private controlledCredentialActionEnvironment(
    environment: Readonly<Record<string, string>> = {}
  ): NodeJS.ProcessEnv {
    return {
      HOME: process.env.HOME ?? "/var/lib/spaceapp-user",
      LANG: "C.UTF-8",
      LC_ALL: "C.UTF-8",
      PATH: process.env.PATH ?? "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      TERM: "xterm-256color",
      ...environment
    };
  }

  private async readCredentialObservation(runtime: AgentRuntime): Promise<string | null> {
    const descriptor = findCliRuntimeDescriptor(runtime.id);
    if (!descriptor?.credentialObservationAction || !runtime.detectedCommandPath) return null;
    try {
      const launch = buildCliProcessLaunch(this.options.config, runtime, [descriptor.credentialObservationAction]);
      const { stdout } = await execFileAsync(launch.command, launch.args, {
        encoding: "utf8",
        env: this.controlledCredentialActionEnvironment(descriptor.environment),
        timeout: cliCredentialObservationTimeoutMs,
        maxBuffer: 256
      });
      if (
        stdout === `${cliCredentialNotReadyObservation}\n` ||
        stdout === `${cliCredentialNotReadyObservation}\r\n`
      ) {
        return cliCredentialNotReadyObservation;
      }
      return /^(?:OBSERVATION:[0-9a-f]{64}|OBSERVATION:MISSING)\r?\n$/.test(stdout)
        ? stdout.trim()
        : null;
    } catch {
      return null;
    }
  }

  private async runCredentialSmoke(runtime: AgentRuntime): Promise<boolean> {
    const descriptor = findCliRuntimeDescriptor(runtime.id);
    if (!descriptor?.credentialSmokeMarker || !runtime.detectedCommandPath) return false;
    try {
      const execOptions = {
        encoding: "utf8" as const,
        env: this.controlledCredentialActionEnvironment(descriptor.environment),
        timeout: cliCredentialSmokeTimeoutMs,
        maxBuffer: 1_024
      };
      const launch = buildCliProcessLaunch(this.options.config, runtime, ["credential-smoke"]);
      // Public installs: the CLIs and their logins live in the CLI container, not here.
      const { stdout } = this.options.credentialHost
        ? await this.options.credentialHost.execute(runtime.detectedCommandPath, ["credential-smoke"], execOptions)
        : await execFileAsync(launch.command, launch.args, execOptions);
      return stdout === `${descriptor.credentialSmokeMarker}\n` || stdout === `${descriptor.credentialSmokeMarker}\r\n`;
    } catch {
      return false;
    }
  }

  private scheduleLoginObservation(managed: ManagedCliSession, runtime: AgentRuntime): void {
    this.clearLoginObservation(managed.sessionId);
    if (managed.closed || !managed.credentialObservation) return;
    const timer = setTimeout(() => {
      this.loginObservationTimers.delete(managed.sessionId);
      void this.observeLoginCredentials(managed, runtime).catch(() => {
        if (!managed.closed) this.scheduleLoginObservation(managed, runtime);
      });
    }, this.options.loginObservationIntervalMs ?? cliLoginObservationIntervalMs);
    timer.unref?.();
    this.loginObservationTimers.set(managed.sessionId, timer);
  }

  private async observeLoginCredentials(managed: ManagedCliSession, runtime: AgentRuntime): Promise<void> {
    if (managed.closed) return;
    const observation = await this.readCredentialObservation(runtime);
    if (
      !observation ||
      observation === cliCredentialMissingObservation ||
      observation === managed.credentialSmokeRetryObservation
    ) {
      this.scheduleLoginObservation(managed, runtime);
      return;
    }
    if (!await this.runCredentialSmoke(runtime)) {
      if (managed.credentialSmokeRetryObservation !== observation) {
        this.broadcast(managed, {
          type: "output",
          stream: "stdout",
          data: "\r\nCredential verification did not succeed. Update the provider setup and retry in this terminal.\r\n"
        });
      }
      managed.credentialSmokeRetryObservation = observation;
      this.scheduleLoginObservation(managed, runtime);
      return;
    }
    const verifiedObservation = await this.readCredentialObservation(runtime);
    if (verifiedObservation !== observation) {
      this.broadcast(managed, {
        type: "output",
        stream: "stdout",
        data: "\r\nCredentials changed during verification. SpaceApp is retrying with the latest provider state.\r\n"
      });
      managed.credentialSmokeRetryObservation = observation;
      this.scheduleLoginObservation(managed, runtime);
      return;
    }
    managed.credentialObservation = verifiedObservation;
    managed.credentialSmokeRetryObservation = null;
    await this.completeObservedLogin(managed);
  }

  private async completeObservedLogin(managed: ManagedCliSession): Promise<void> {
    if (!this.closeManagedLoginSession(managed)) return;
    try {
      await this.hostForRuntime(managed.runtimeId, managed.sessionId).terminate(managed.identity);
    } catch (error) {
      if (!cliHostSessionUnavailable(error)) {
        // Credential verification already succeeded; a concurrently exiting TUI is safe to reconcile below.
      }
    }
    await this.finishObservedLogin(managed);
  }

  private async finishObservedLogin(managed: ManagedCliSession): Promise<void> {
    try {
      await this.options.store.updatePaneCliSession(
        managed.sessionId,
        {
          status: "EXITED",
          statusReason: "CLI credentials verified; starting a normal session in this pane.",
          exitCode: 0,
          isActive: false,
          endedAt: nowIso()
        },
        "req:cli-login-verification"
      );
      const loginSession = await this.options.store.getPaneCliSession(managed.sessionId);
      if (!loginSession || !this.options.onLoginSucceeded) throw new Error("CLI login completion handler is unavailable.");
      const fingerprintHash = managed.credentialObservation?.match(
        /^OBSERVATION:([0-9a-f]{64})$/
      )?.[1];
      if (!fingerprintHash) throw new Error("CLI credential fingerprint evidence is unavailable.");
      const sessionId = await this.options.onLoginSucceeded(loginSession, { fingerprintHash });
      this.broadcast(managed, { type: "session_replaced", sessionId });
      return;
    } catch {
      // Report a fixed failure below without exposing provider output or credential material.
    }
    try {
      await this.options.store.updatePaneCliSession(
        managed.sessionId,
        {
          status: "ERROR",
          statusReason: "CLI credentials changed, but their smoke verification could not complete.",
          isActive: false
        },
        "req:cli-login-verification"
      );
    } catch {
      // The fixed client-facing error below remains safe if status persistence is unavailable.
    }
    try {
      this.broadcast(managed, {
        type: "status",
        status: "ERROR",
        statusReason: "CLI credentials changed, but their smoke verification could not complete.",
        exitCode: null
      });
    } catch {
      // The login session is already closed; there is no additional state to expose.
    }
  }

  async reapDetachedSessions(): Promise<CliHostReapAggregate> {
    const hosts = [
      { hostId: "main" as const, enabled: this.options.config.cliEnabled, client: this.hostClient },
      ...[...this.userHosts.values()].map((client) => ({ hostId: "main" as const, enabled: this.options.config.cliEnabled, client })),
      { hostId: "root" as const, enabled: this.options.config.cliRootEnabled, client: this.adminHostClient }
    ].filter((host) => host.enabled);
    const settled = await Promise.all(hosts.map(async (host) => {
      if (!host.client.reapDetached) throw new Error(`CLI host ${host.hostId} does not support detached-session reaping.`);
      return { hostId: host.hostId, result: await host.client.reapDetached() };
    }).map(async (request) => {
      try {
        return { ok: true as const, value: await request };
      } catch {
        return { ok: false as const };
      }
    }));
    return {
      killedSessions: settled.flatMap((entry) => entry.ok
        ? entry.value.result.killedSessions.map((session) => ({ hostId: entry.value.hostId, cliSessionId: session.cliSessionId }))
        : []),
      skippedCount: settled.reduce((count, entry) => count + (entry.ok ? entry.value.result.skippedCount : 0), 0),
      failedHostCount: settled.filter((entry) => !entry.ok).length
    };
  }

  private hostForRuntime(runtimeId: string, sessionId?: string): CliHostGateway {
    if (runtimeId === "cli:root") return this.adminHostClient;
    const lane = !sessionId || this.hostClients.length === 1
      ? this.hostClient
      : this.hostClients[cliHostLaneIndex(sessionId, this.hostClients.length)] ?? this.hostClient;
    return sessionId && this.options.userHostSockets ? this.userRoutedHost(lane) : lane;
  }

  /** The pane's user, looked up once per pane; null keeps the default host. */
  private paneHostUser(paneId: string): Promise<string | null> {
    let user = this.paneHostUsers.get(paneId);
    if (!user) {
      // A failed lookup refuses this call and is tried again next time; it never falls back to the default host
      // (operator-approved 2026-10-17).
      user = (this.options.paneHostUser?.(paneId) ?? Promise.resolve(null))
        .then((resolved) => { this.resolvedPaneHostUsers.set(paneId, resolved); return resolved; },
          (error: unknown) => { this.paneHostUsers.delete(paneId); throw error; });
      this.paneHostUsers.set(paneId, user);
    }
    return user;
  }

  /**
   * Every session call goes to the host of its pane's user (by the identity's pane), else to the default lane. A USER
   * without an own host gets no CLI rather than the owner's container and keys (operator-approved 2026-10-17).
   */
  private userRoutedHost(lane: CliHostGateway): CliHostGateway {
    const pick = async (identity: CliHostIdentity) => {
      const user = await this.paneHostUser(identity.paneId);
      const own = user ? this.userHosts.get(user) : undefined;
      if (own || !user) return own ?? lane;
      let allowed = this.defaultHostUsers.get(user);
      if (!allowed) {
        allowed = (this.options.defaultHostAllowed?.(user) ?? Promise.resolve(false)).catch(() => false);
        this.defaultHostUsers.set(user, allowed);
      }
      if (!await allowed) {
        throw new SpaceFeatureDisabledError("CLI_USER_HOST_MISSING", "This user has no CLI container yet. The owner adds it with: run-spaceapp user add <user-id>.");
      }
      return lane;
    };
    return {
      ...(lane.ping ? { ping: () => lane.ping!() } : {}),
      ...(lane.reapDetached ? { reapDetached: () => lane.reapDetached!() } : {}),
      health: () => lane.health(),
      inspect: async (identity) => (await pick(identity)).inspect(identity),
      attach: async (input, listener) => (await pick(input.identity)).attach(input, listener),
      input: async (identity, ...rest) => (await pick(identity)).input(identity, ...rest),
      resize: async (identity, ...rest) => (await pick(identity)).resize(identity, ...rest),
      detach: async (identity, attachmentId) => (await pick(identity)).detach(identity, attachmentId),
      terminate: async (identity, traceId) => (await pick(identity)).terminate(identity, traceId),
      close: () => lane.close()
    };
  }

  private pruneSessionAllocations(nowNs = process.hrtime.bigint()): void {
    for (const [sessionId, allocation] of this.sessionAllocations) {
      if (nowNs - allocation.recordedAtNs <= cliSessionAllocationRetentionNs) break;
      this.sessionAllocations.delete(sessionId);
    }
  }

  private sessionAllocationMonotonicNs(sessionId: string): string | undefined {
    this.pruneSessionAllocations();
    return this.sessionAllocations.get(sessionId)?.allocatedAtNs.toString();
  }

  /** Removing a room share ends that user's terminals in the room at once (operator-approved 2026-10-16). */
  closeUserRoomSockets(userId: string, roomId: string): number {
    let closed = 0;
    for (const managed of this.sessions.values()) {
      if (managed.roomId !== roomId) continue;
      for (const [socket, client] of managed.socketClients) {
        if (client.userId !== userId || !socketIsOpen(socket)) continue;
        socket.close(1008, "Room share removed");
        closed += 1;
      }
    }
    return closed;
  }

  issueTicket(paneId: string, sessionId: string, ttlMs: number): PaneCliWebSocketToken {
    this.pruneTickets();
    const token = randomBytes(32).toString("base64url");
    const expiresAtMs = Date.now() + ttlMs;
    this.tickets.set(token, { paneId, sessionId, expiresAtMs });
    return {
      paneId,
      sessionId,
      token,
      expiresAt: new Date(expiresAtMs).toISOString()
    };
  }

  handleSocket(socket: WebSocket, input: {
    paneId: string;
    pane: Pane | Promise<Pane>;
    sessionId: string;
    token: string;
    clientId?: string;
    protocolVersion?: 2;
    browserClientId?: string;
    tabLineageId?: string;
    pageClientId?: string;
    clientMode?: PaneCliClientMode;
    requestedLeaseId?: string;
    initialCols?: number;
    initialRows?: number;
    userId: string;
    proofScope?: "READ_ONLY";
    proofSession?: boolean;
    /** Set only for the operator in person (isOperatorPerson): what they type (queue-operator-grants.ts noteOperatorPaneInput). */
    onOperatorInput?: (paneId: string, data: string) => void;
    requestId: string;
    /** The route's request log: attach failures are logged there (ids, code, capped message; never terminal text). */
    log?: { warn(fields: Record<string, unknown>, message: string): void };
  }) {
    const connectionPromise = this.openConnection(socket, {
      ...input,
      connectionOrder: ++this.nextSocketConnectionOrder
    });
    let operationQueue = Promise.resolve();
    let detachQueued = false;

    socket.on("message", (raw) => {
      operationQueue = operationQueue
        .then(async () => (await connectionPromise).handleMessage(raw))
        .catch((error: unknown) => this.closeWithError(socket, error, input));
    });
    const queueDetach = () => {
      if (detachQueued) return;
      detachQueued = true;
      operationQueue = operationQueue
        .then(async () => (await connectionPromise).detach())
        .catch(() => undefined);
    };
    socket.on("close", queueDetach);
    socket.on("error", queueDetach);
    void connectionPromise.catch((error: unknown) => this.closeWithError(socket, error, input));
  }

  async interrupt(
    sessionId: string,
    transcript?: { content: string; traceId: string },
    // OBS-006: the request that stopped the CLI, for the pane host's terminate line when no transcript line names it.
    traceId = transcript?.traceId,
    stopReason?: string
  ): Promise<boolean> {
    const managed = this.sessions.get(sessionId);
    if (managed && !managed.closed) {
      if (managed.purpose === "LOGIN") {
        return this.failLoginSession(sessionId, "CANCELLED", managed, true);
      }
      if (stopReason) managed.stopReason = stopReason;
      await this.flushHostOutput(managed);
      await Promise.all((managed.pendingInputPersistence ?? []).map((pending) => pending.completion));
      if (transcript) {
        await this.appendTranscript(managed, "system", transcript.content, transcript.traceId);
      }
      let interrupted: boolean;
      try {
        interrupted = await this.terminateManagedHostSession(managed, traceId);
      } catch (error) {
        if (!cliHostSessionUnavailable(error)) throw error;
        interrupted = false;
        await this.closeUnavailableHostSession(managed);
      }
      await managed.persistQueue;
      return interrupted;
    }
    const session = await this.options.store.getPaneCliSession(sessionId);
    if (!session) return false;
    if (session.purpose === "LOGIN") {
      return this.failLoginSession(sessionId, "CANCELLED", null, true);
    }
    let interrupted: boolean;
    try {
      const host = this.hostForRuntime(session.runtimeId, session.sessionId);
      interrupted = await this.terminateHostSession(host, await this.buildHostIdentity(session), traceId);
    } catch (error) {
      if (!cliHostSessionUnavailable(error)) throw error;
      interrupted = false;
    }
    if (transcript) {
      await this.options.store.appendPaneCliTranscriptChunkAtNextSequence(
        {
          sessionId: session.sessionId,
          paneId: session.paneId,
          roomId: session.roomId,
          stream: "system",
          content: transcript.content
        },
        transcript.traceId
      );
    }
    return interrupted;
  }

  async detachSession(session: PaneCliSession): Promise<boolean> {
    const managed = this.sessions.get(session.sessionId);
    if (managed && !managed.closed) {
      return this.terminateManagedHostSession(managed);
    }
    const host = this.hostForRuntime(session.runtimeId, session.sessionId);
    const identity = await this.buildHostIdentity(session);
    try {
      return await this.terminateHostSession(host, identity);
    } catch (error) {
      if (!cliHostSessionUnavailable(error)) throw error;
      return false;
    }
  }

  /**
   * A server-side replacement (task resume, account switch, usage-limit move, policy restart) is about to end this session. Its open
   * terminals get the successor's id (session_replaced, announceReplacement) instead of the exit, so they attach to it by themselves;
   * 28/10 six panes moved off a usage limit kept showing the exit until the operator pressed Reconnect. Without a successor within
   * 30 s the held exit goes out as before.
   */
  holdExitForReplacement(sessionId: string): void {
    const managed = this.sessions.get(sessionId);
    if (!managed || this.replacements.has(sessionId)) return;
    const timer = setTimeout(() => this.announceReplacement(sessionId, null), 30_000);
    timer.unref?.();
    this.replacements.set(sessionId, { managed, held: null, timer });
  }

  announceReplacement(sessionId: string, successorId: string | null): void {
    const entry = this.replacements.get(sessionId);
    if (!entry) return;
    this.replacements.delete(sessionId);
    clearTimeout(entry.timer);
    if (successorId) this.broadcast(entry.managed, { type: "session_replaced", sessionId: successorId });
    else if (entry.held) this.broadcast(entry.managed, entry.held);
  }

  /** An ended session's status for its terminals, held while a replacement is announced. */
  private broadcastExit(managed: ManagedCliSession, message: PaneCliWebSocketServerMessage) {
    const replacing = this.replacements.get(managed.sessionId);
    if (replacing) replacing.held = message;
    else this.broadcast(managed, message);
  }

  async replaceSessionForPolicyRestart(
    sessionId: string,
    runtime: AgentRuntime,
    traceId: string,
    createReplacement: () => Promise<PaneCliSession>
  ): Promise<PaneCliSession> {
    this.holdExitForReplacement(sessionId);
    try {
      return await this.replaceHeldSession(sessionId, runtime, traceId, createReplacement);
    } catch (error) {
      // No successor: the held exit goes out at once.
      this.announceReplacement(sessionId, null);
      throw error;
    }
  }

  private async replaceHeldSession(
    sessionId: string,
    runtime: AgentRuntime,
    traceId: string,
    createReplacement: () => Promise<PaneCliSession>
  ): Promise<PaneCliSession> {
    const interrupted = await this.interrupt(sessionId, {
      content: "CLI session stopped for an explicit network policy restart.",
      traceId
    });
    if (!interrupted) {
      const previous = await this.options.store.getPaneCliSession(sessionId);
      if (previous) {
        const inspected = await this.inspectSessionHost(previous).catch((error: unknown) => {
          if (cliHostSessionUnavailable(error)) return null;
          throw error;
        });
        if (inspected?.status === "RUNNING") {
          throw new SpaceConflictError(`CLI session ${sessionId} is still running and was not replaced.`);
        }
      }
    }

    const replacement = await createReplacement();
    await this.getOrSpawnSession(replacement, runtime, traceId);
    this.announceReplacement(sessionId, replacement.sessionId);
    return replacement;
  }

  listRuntimes(): Promise<AgentRuntimeRegistry> {
    return this.options.discoverRuntimes();
  }

  /** When a terminal client (a browser pane) was last attached to this session: now while one is, else its last detach or failed attach, else this API's start. */
  lastClientAt(sessionId: string): number {
    // The sweep applies reconnect grace to this time so a visible pane whose socket dropped or failed to reattach stays awake.
    if ((this.sessions.get(sessionId)?.sockets.size ?? 0) > 0) return Date.now();
    return this.lastClientDetachAt.get(sessionId) ?? this.startedAtMs;
  }

  async activeSessionPids(sessions: readonly PaneCliSession[]): Promise<Map<string, number>> {
    const resolved = await Promise.all(sessions.map(async (session) => {
      try {
        // A moved pane's PTY keeps its launch room: without the recovery its Claude status was never read (Cleo/Dana 2026-10-21).
        const summary = await this.inspectSessionHost(session);
        return summary?.status === "RUNNING" ? [session.sessionId, summary.pid] as const : null;
      } catch {
        return null;
      }
    }));
    return new Map(resolved.filter((item): item is readonly [string, number] => item !== null));
  }

  private readonly hibernatedPanesWaking = new Map<string, Promise<boolean>>();

  /** Plan clipboard:YqhRIXfLAnfK step 2β: a pane the hibernate sweep stopped resumes on its next message; one wake per pane at a time. */
  wakeHibernatedPane(pane: Pane, traceId: string): Promise<boolean> {
    const wakeHook = this.options.wakeHibernatedPane;
    if (!wakeHook) return Promise.resolve(false);
    const pending = this.hibernatedPanesWaking.get(pane.id);
    if (pending) return pending;
    const wake = (async () => isHibernatedSession((await this.options.store.listPaneCliSessions(pane.id, 1))[0]) && wakeHook(pane, traceId))()
      .finally(() => this.hibernatedPanesWaking.delete(pane.id));
    this.hibernatedPanesWaking.set(pane.id, wake);
    return wake;
  }

  async ensurePaneTransportReady(
    pane: Pane,
    traceId: string,
    selection: { modelId?: string | null; reasoningEffort?: string; accountProfileId?: string | null; launchMode?: "FRESH" | "RESUME" } = {}
  ): Promise<PaneCliSession> {
    if (pane.mode !== "TERMINAL" && pane.mode !== "JOB_APPLY" && pane.mode !== "MAIL_COPILOT" && pane.mode !== "MARKETING_COPILOT" && pane.mode !== "FREELANCE_COPILOT" && pane.mode !== "DESIGN" && pane.mode !== "APP_STUDIO" && pane.mode !== "VIDEO" && pane.mode !== "SECURITY_COPILOT" && pane.mode !== "MONITORING_COPILOT" && pane.mode !== "ENGINEER_COPILOT") throw new SpaceConflictError(`Pane ${pane.id} is not a terminal pane.`);
    const runtimeId = pane.terminalRuntimeId ?? "cli:codex";
    const registry = await this.options.discoverRuntimes();
    const runtime = registry.data.find((candidate) => candidate.id === runtimeId);
    if (!runtime) throw new SpaceNotFoundError(`CLI runtime ${runtimeId} was not found.`);
    if (!runtime.capabilities.includes("CLI")) {
      throw new SpaceConflictError(`Runtime ${runtime.id} does not support CLI sessions.`);
    }
    if (!isCliRuntimeTerminalLaunchable(runtime) || !runtime.detectedCommandPath) {
      throw new SpaceFeatureDisabledError("CLI_RUNTIME_DISABLED", runtime.statusReason, { runtimeId: runtime.id });
    }
    let session = await this.options.store.getActivePaneCliSession(pane.id);
    // A hibernated pane continues its conversation on the next message; an explicit launch mode is the caller's own choice.
    if (!session && !selection.launchMode && await this.wakeHibernatedPane(pane, traceId)) session = await this.options.store.getActivePaneCliSession(pane.id);
    if (!session) {
      let modelId = pane.modelId ?? runtime.defaultModelId;
      let reasoningEffort = pane.reasoningEffort;
      // Without a Codex app-server to ask (public installs, dev) Codex resolves its own defaults at launch.
      if (isCodexDirectParityRuntime(runtime.id) && !codexChoosesDefaults(this.options.config)) {
        const buildDefaults = this.options.codexBuildDefaultsProvider
          ? await this.options.codexBuildDefaultsProvider()
          : {
              modelId: this.options.config.cliCodexDefaultModel,
              reasoningEffort: this.options.config.cliCodexDefaultReasoningEffort
            };
        const resolved = resolveCodexCliLaunchSettings(
          {
            cliCodexDefaultModel: buildDefaults.modelId,
            cliCodexDefaultReasoningEffort: buildDefaults.reasoningEffort
          },
          pane,
          selection
        );
        if (!resolved) {
          throw new SpaceFeatureDisabledError(
            "CLI_CODEX_DEFAULTS_UNRESOLVED",
            "Codex CLI launch defaults could not be resolved."
          );
        }
        modelId = resolved.modelId;
        reasoningEffort = resolved.reasoningEffort;
        if (pane.modelId !== modelId || pane.reasoningEffort !== reasoningEffort) {
          await this.options.store.updatePane(pane.id, { modelId, reasoningEffort }, traceId);
        }
      }
      let targetPaneCwd = pane.cwd;
      if (!targetPaneCwd || targetPaneCwd === "/etc") {
        try {
          const room = await this.options.store.getRoom(pane.roomId);
          if (room?.projectPath) targetPaneCwd = room.projectPath;
        } catch { /* a failed room read keeps the pane cwd */ }
      }
      if (this.options.config.publicDistribution) targetPaneCwd = publicPaneCwd(targetPaneCwd, this.options.config.cliWorkspaceRoot, pane.roomId);
      let cwd = isDirectOperatorParityRuntime(runtime.id)
        ? resolveDirectOperatorParityCwd(targetPaneCwd, this.options.config.cliWorkspaceRoot)
        : targetPaneCwd ?? this.options.config.cliWorkspaceRoot;
      // SEC-009: a missing folder is created only where a CLI session may create one; otherwise the session
      // starts in the managed workspace root instead of creating an arbitrary path.
      const { config } = this.options;
      // A reclaimed worktree comes back as a checkout, not as the empty folder made below.
      await new WorktreeService().restoreWorktree(cwd);
      if (!existsSync(cwd) && !await mayCreateCliSessionDirectory({
        cwd, role: null, projectsRoot: config.projectsRoot, installRoot: config.installRoot,
        worktreesRoot: WORKTREES_ROOT, workspaceRoot: config.cliWorkspaceRoot
      })) cwd = config.cliWorkspaceRoot;
      try {
        await mkdir(cwd, { recursive: true, mode: 0o750 });
      } catch { /* best effort: an existing or uncreatable cwd is handled by the spawn */ }
      const allocatedAtNs = process.hrtime.bigint();
      const copilot = claudeCopilotLaunch(runtime.id, pane);
      session = await this.options.store.createPaneCliSession({
        paneId: pane.id,
        roomId: pane.roomId,
        runtimeId: runtime.id,
        providerId: runtime.providerId,
        agentId: runtime.agentId,
        modelId: copilot?.modelId ?? modelId,
        reasoningEffort: copilot?.reasoningEffort ?? reasoningEffort,
        launchMode: selection.launchMode ?? "FRESH",
        cwd,
        codexThreadId: null,
        accountProfileId: selection.accountProfileId !== undefined
          ? selection.accountProfileId
          : await this.options.newPaneAccountProfileId?.(runtime.id).catch(() => null) ?? null,
        status: "IDLE",
        statusReason: "CLI session allocated by Room Agent; preparing the independent pane host."
      }, traceId);
      this.recordSessionAllocation(session.sessionId, allocatedAtNs);
    }
    await this.sendInput(session.sessionId, "", traceId, null, `room-agent-create:${pane.id}`);
    const managed = this.sessions.get(session.sessionId);
    if (!managed) throw new SpaceConflictError(`CLI session ${session.sessionId} detached before its transport became ready.`);
    return (await this.options.store.getPaneCliSession(session.sessionId)) ?? session;
  }

  /** `styled` adds each line's colour runs (`runs`), from the same replay as `text`. */
  /** `signal` stops the read (host replay and projection) when its caller gives up. */
  async observeRoomScreen(sessionId: string, unwrap = false, styled = false, signal?: AbortSignal): Promise<{ text: string; revision: number; runs?: TerminalRun[][] }> {
    const managed = this.sessions.get(sessionId);
    // A detached session's DB tail is drawn at the PTY's own stored size: at 100 columns a wider Claude screen read as two columns
    // (cursor moves past column 100 clamp there; round 4, 00:50 item b).
    let stored: PaneCliSession["terminalGeometry"] | undefined;
    if (!managed) {
      const session = await this.options.store.getPaneCliSession(sessionId);
      stored = session?.terminalGeometry;
      if (session && (detachedHostReplayRoomScreenRuntimes.has(session.runtimeId) || codexHostReplayRoomScreen(session.runtimeId, this.options.config)) && session.purpose === "NORMAL") {
        const geometry = session.terminalGeometry;
        // A closed observer WebSocket need not leave an API-managed transport.
        // Read the independent host without spawning or taking browser control.
        const snapshot = !geometry ? null : session.runtimeId === "cli:claude" ? await this.readDetachedRoomHostScreen(session, unwrap, false, styled)
          : await readRoomHostScreenSnapshot(this.hostForRuntime(session.runtimeId, sessionId), await this.buildHostIdentity(session),
            geometry.cols, geometry.rows, unwrap, geometry.generationId, false, styled, signal).catch(() => null);
        signal?.throwIfAborted();
        // Hermes, Qoder and Claude keep the DB tail as their fallback: an empty screen would read as idle.
        if (snapshot || session.runtimeId === "cli:opencode") return snapshot ?? { text: "", revision: 0 };
      }
    }
    if (managed?.runtimeId === "cli:opencode" && !managed.roomScreenGeometryKnown) return { text: "", revision: managed.controlOutputRevision };
    const cols = managed?.roomScreenCols ?? stored?.cols ?? 100, rows = managed?.roomScreenRows ?? stored?.rows ?? 30;
    // Speed audit 21/11: check the in-memory screen snapshot before flushing host output or reading DB transcript chunks.
    if (managed) {
      const revision = managed.controlOutputRevision;
      const cached = managed.roomScreenSnapshot;
      if (cached && cached.generationId === managed.generationId && cached.revision === revision && cached.cols === cols && cached.rows === rows && cached.unwrap === unwrap && (!styled || cached.runs)) {
        return { text: cached.text, revision, ...(styled ? { runs: cached.runs } : {}) };
      }
    }
    // OpenCode emits small animation deltas which can evict an unchanged
    // composer from the DB tail. Its existing host has a larger bounded replay.
    // This observer is separate from browser attachment/replay ownership.
    let screen: { text: string; runs?: TerminalRun[][] } | null = null;
    // DEV3D-011: taken before the host read, so output arriving during it leaves the cached screen one revision behind (re-read next time).
    let revision = managed?.controlOutputRevision;
    if (managed && (hostReplayRoomScreenRuntimes.has(managed.runtimeId) || codexHostReplayRoomScreen(managed.runtimeId, this.options.config)) && managed.purpose === "NORMAL" && managed.roomScreenGeometryKnown) {
      screen = await readRoomHostScreenSnapshot(this.hostForRuntime(managed.runtimeId, sessionId), managed.identity, cols, rows, unwrap, managed.generationId, false, styled, signal).catch(() => null);
    }
    const hostReadFailed = managed?.runtimeId === "cli:opencode" && screen === null;
    if (hostReadFailed) return { text: "", revision: managed!.controlOutputRevision };
    if (!screen) {
      if (managed) await this.flushHostOutput(managed);
      const chunks = await this.options.store.listPaneCliTranscriptChunks(sessionId, 256);
      const output = chunks.filter((chunk) => chunk.stream !== "stdin" && chunk.stream !== "system").slice(-256);
      revision ??= chunks.at(-1)?.sequence ?? 0;
      const chunkText = output.map(chunk => chunk.content);
      screen = styled ? await projectRoomTerminalRuns(chunkText, cols, rows, unwrap, false, signal) : { text: await projectRoomTerminalScreen(chunkText, cols, rows, unwrap, false, signal) };
    }
    const finalRevision = revision ?? 0;
    const { text, runs } = screen;
    if (managed && !hostReadFailed) managed.roomScreenSnapshot = { generationId: managed.generationId, revision: finalRevision, cols, rows, unwrap, text, ...(runs ? { runs } : {}) };
    return { text, revision: finalRevision, ...(runs ? { runs } : {}) };
  }

  private readDetachedRoomHostScreen(session: PaneCliSession, unwrap: boolean, omitFaint: boolean, styled = false): Promise<{ text: string; revision: number; runs?: TerminalRun[][] } | null> {
    const geometry = session.terminalGeometry!;
    const key = `${session.sessionId}|${geometry.generationId}|${geometry.cols}x${geometry.rows}|${unwrap}|${omitFaint}|${styled}`;
    const now = Date.now();
    const cached = this.detachedRoomScreenReads.get(key);
    if (cached && cached.expires > now) return cached.value;
    for (const [entryKey, entry] of this.detachedRoomScreenReads) if (entry.expires <= now) this.detachedRoomScreenReads.delete(entryKey);
    const value = (async () => {
      const read = readRoomHostScreenSnapshot(this.hostForRuntime(session.runtimeId, session.sessionId), await this.buildHostIdentity(session),
        geometry.cols, geometry.rows, unwrap, geometry.generationId, omitFaint, styled).catch(() => null);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 1_500); timer.unref?.(); });
      try { return await Promise.race([read, timeout]); } finally { clearTimeout(timer); }
    })();
    this.detachedRoomScreenReads.set(key, { expires: now + 2_000, value });
    return value;
  }

  /** The room screen with faint cells blanked, read on demand for draft checks; never cached. */
  async observeRoomScreenUndimmed(sessionId: string): Promise<string> {
    const managed = this.sessions.get(sessionId);
    let stored: PaneCliSession["terminalGeometry"] | undefined;
    if (!managed) {
      // A detached session's DB tail stopped when its last browser left: read its host, as observeRoomScreen does.
      const session = await this.options.store.getPaneCliSession(sessionId);
      const geometry = stored = session?.terminalGeometry;
      if (session && geometry && detachedHostReplayRoomScreenRuntimes.has(session.runtimeId) && session.purpose === "NORMAL") {
        const snapshot = await this.readDetachedRoomHostScreen(session, true, true);
        if (snapshot) return snapshot.text;
      }
    }
    const cols = managed?.roomScreenCols ?? stored?.cols ?? 100, rows = managed?.roomScreenRows ?? stored?.rows ?? 30;
    // Active host-replay TUIs (OpenCode, Hermes, public Codex) keep their live screen on the host; read it directly without hitting DB transcript chunks.
    if (managed && (hostReplayRoomScreenRuntimes.has(managed.runtimeId) || codexHostReplayRoomScreen(managed.runtimeId, this.options.config)) && managed.purpose === "NORMAL" && managed.roomScreenGeometryKnown) {
      const snapshot = await readRoomHostScreenSnapshot(this.hostForRuntime(managed.runtimeId, sessionId), managed.identity, cols, rows, true, managed.generationId, true, false).catch(() => null);
      if (snapshot) return snapshot.text;
    }
    if (managed) await this.flushHostOutput(managed);
    const chunks = await this.options.store.listPaneCliTranscriptChunks(sessionId, 256);
    const output = chunks.filter((chunk) => chunk.stream !== "stdin" && chunk.stream !== "system").slice(-256);
    return projectRoomTerminalScreen(output.map(chunk => chunk.content), cols, rows, true, true);
  }

  /**
   * Nudge a fullscreen TUI into repainting its current frame without typing.
   * A same-dimensions resize only repaints changed regions, which is not
   * enough when the bounded replay holds deltas alone: briefly shrinking a
   * column forces a full reflow with text, then restores the geometry. Best
   * effort: returns false when the session dimensions are unknown or the
   * host call fails.
   */
  async refreshRoomScreen(sessionId: string): Promise<boolean> {
    try {
      const managed = this.sessions.get(sessionId);
      if (managed) {
        if (!managed.roomScreenCols || !managed.roomScreenRows) return false;
        return await this.nudgeHostRepaint(managed.runtimeId, sessionId,
          managed.identity, managed.roomScreenCols, managed.roomScreenRows);
      }
      const session = await this.options.store.getPaneCliSession(sessionId);
      const geometry = session?.terminalGeometry;
      if (!session || !geometry) return false;
      return await this.nudgeHostRepaint(session.runtimeId, sessionId,
        await this.buildHostIdentity(session), geometry.cols, geometry.rows);
    } catch {
      return false;
    }
  }

  private async nudgeHostRepaint(runtimeId: string, sessionId: string,
    identity: CliHostIdentity, cols: number, rows: number): Promise<boolean> {
    // Empty replay: only the attachment is needed for the resize nudges.
    const observer = await this.hostForRuntime(runtimeId, sessionId)
      .attach({ identity, afterSequence: Number.MAX_SAFE_INTEGER }).catch(() => null);
    if (!observer) return false;
    try {
      const shrunk = Math.max(10, cols - 1);
      await this.hostForRuntime(runtimeId, sessionId)
        .resize(identity, observer.attachmentId, shrunk, rows).catch(() => null);
      await new Promise((resolve) => setTimeout(resolve, 750));
      await this.hostForRuntime(runtimeId, sessionId)
        .resize(identity, observer.attachmentId, cols, rows).catch(() => null);
      await new Promise((resolve) => setTimeout(resolve, 750));
    } finally {
      await this.hostForRuntime(runtimeId, sessionId)
        .detach(identity, observer.attachmentId).catch(() => null);
    }
    const managed = this.sessions.get(sessionId);
    if (managed) managed.roomScreenSnapshot = undefined;
    return true;
  }

  /**
   * space_screenshot's opt-in fitTerminals (Nous Warm approval 2026-10-23, "May approve Warm"): resizes a pane's active CLI
   * PTY once to the grid the capture's layout shows, through a temporary host attachment as nudgeHostRepaint does. The fit
   * holds until a controlling client resizes again. Browser attach is untouched: observers still never resize.
   * Returns null when the pane has no active CLI to fit.
   */
  async fitPaneTerminal(paneId: string, cols: number, rows: number): Promise<{ sessionId: string; before: string | null; after: string } | null> {
    const session = await this.options.store.getActivePaneCliSession(paneId);
    if (!session?.isActive || session.status === "EXITED" || session.status === "ERROR") return null;
    const managed = this.sessions.get(session.sessionId);
    // Codex's model control holds its own minimum geometry while it runs.
    if (managed?.codexModelControlGeometry) return null;
    const known = managed?.roomScreenGeometryKnown ? { cols: managed.roomScreenCols, rows: managed.roomScreenRows } : session.terminalGeometry;
    const identity = managed?.identity ?? await this.buildHostIdentity(session);
    const host = this.hostForRuntime(session.runtimeId, session.sessionId);
    const observer = await host.attach({ identity, afterSequence: Number.MAX_SAFE_INTEGER });
    try {
      await host.resize(identity, observer.attachmentId, cols, rows);
    } finally {
      await host.detach(identity, observer.attachmentId).catch(() => null);
    }
    if (managed) {
      managed.roomScreenCols = cols;
      managed.roomScreenRows = rows;
      managed.roomScreenGeometryKnown = true;
      managed.roomScreenSnapshot = undefined;
    }
    const generationId = managed?.generationId ?? session.terminalGeometry?.generationId;
    if (generationId) await this.options.store.updatePaneCliTerminalGeometry(session.sessionId, { generationId, cols, rows });
    return { sessionId: session.sessionId, before: known ? `${known.cols}x${known.rows}` : null, after: `${cols}x${rows}` };
  }

  async ensurePaneControlReady(
    pane: Pane,
    traceId: string,
    selection: { modelId?: string | null; reasoningEffort?: string; accountProfileId?: string | null; launchMode?: "FRESH" | "RESUME" } = {}
  ): Promise<PaneCliSession> {
    const session = await this.ensurePaneTransportReady(pane, traceId, selection);
    const managed = this.sessions.get(session.sessionId);
    if (!managed) throw new SpaceConflictError(`CLI session ${session.sessionId} detached before it became ready for input.`);
    // Starting or resuming a pane must not wait for the composer: it may open on a sign-in screen.
    await this.waitForInputReady(managed, false);
    return (await this.options.store.getPaneCliSession(session.sessionId)) ?? session;
  }

  async sendInput(
    sessionId: string,
    data: string,
    traceId: string,
    turnMarker: string | null = null,
    inputIdempotencyKey?: string,
    /** A prompt waits for the CLI's composer; answers, keys and commands go to whatever is on screen. "question": an answer to the question on screen,
     *  which skips Gemini's startup gate too (its composer opens only once its trust or sign-in question is answered). */
    waitForComposer: boolean | "question" = false,
    /** Ends the composer wait of a caller that gave up (its watchdog), so it releases the pane's lock and types nothing. */
    signal?: AbortSignal
  ): Promise<{ turnMarker: string | null; markerAtMs: number }> {
    const session = await this.options.store.getPaneCliSession(sessionId);
    if (!session) throw new SpaceNotFoundError(`CLI session ${sessionId} was not found.`);
    if (session.purpose !== "NORMAL") {
      throw new SpaceConflictError("CLI login sessions accept input only from their authenticated terminal WebSocket.");
    }
    if (!session.isActive || session.status === "EXITED") {
      throw withHoldCode(new SpaceConflictError(`CLI session ${sessionId} is not active.`), "CLI_ENDED");
    }
    const registry = await this.options.discoverRuntimes();
    const runtime = registry.data.find((candidate) => candidate.id === session.runtimeId);
    if (!runtime) throw new SpaceNotFoundError(`CLI runtime ${session.runtimeId} was not found.`);
    if (!isCliSessionRuntimeAttachable(runtime, session) || !runtime.detectedCommandPath) {
      throw new SpaceFeatureDisabledError("CLI_RUNTIME_DISABLED", runtime.statusReason, { runtimeId: runtime.id });
    }

    const activateTransport = (candidate: ManagedCliSession) => {
      candidate.transportReady = true;
      const pendingHostEvents = candidate.pendingHostEvents.splice(0);
      for (const event of pendingHostEvents) this.handleHostEvent(candidate, event);
      if (candidate.closed) throw withHoldCode(new SpaceConflictError(`CLI session ${sessionId} closed before input could be sent.`), "NO_SESSION");
    };
    let managed = (await this.getOrSpawnSession(session, runtime, traceId)).managed;
    activateTransport(managed);
    const roomPromptPaste = turnMarker !== null && data.includes(`<space-room-action marker="${turnMarker}">`);
    // Codex treats a raw multiline burst and the immediately following Enter
    // as one paste, and Claude Code can keep it as an unsent draft. Delimit the
    // Room Agent prompt explicitly, then let its paste buffer settle before
    // acknowledging content to the submit phase.
    const sanitizedData = sanitizeCliTerminalInput(managed.runtimeId, data);
    const terminalData = roomPromptPaste ? `\u001b[200~${sanitizedData}\u001b[201~` : sanitizedData;
    if (data.length > 0 && terminalData.length === 0) {
      return { turnMarker: null, markerAtMs: Date.now() };
    }
    // An interrupt key goes to whatever is on screen: a busy Codex shows no ready composer, so waiting for one
    // timed out and the stop never reached it (stable live proof 2026-10-16).
    const interruptKey = terminalData === "\u001b" || terminalData === "\u0003";
    if (terminalData.length > 0 && !interruptKey) await this.waitForInputReady(managed, waitForComposer, signal);
    await this.flushHostOutput(managed);
    await Promise.all((managed.pendingInputPersistence ?? []).map((pending) => pending.completion));

    const sendToHost = (candidate: ManagedCliSession) => {
      signal?.throwIfAborted();
      const host = this.hostForRuntime(candidate.runtimeId, candidate.sessionId);
      return host.input(candidate.identity, candidate.attachmentId, terminalData, "visible", inputIdempotencyKey, traceId);
    };
    let inputResult;
    try {
      inputResult = await sendToHost(managed);
    } catch (error) {
      if (!(error instanceof CliHostError) || error.code !== "CLI_HOST_ATTACHMENT_NOT_FOUND") throw error;
      managed.detached = true;
      managed.transportReady = false;
      if (this.sessions.get(session.sessionId) === managed) this.sessions.delete(session.sessionId);
      managed = (await this.getOrSpawnSession(session, runtime, traceId)).managed;
      activateTransport(managed);
      if (terminalData.length > 0 && !interruptKey) await this.waitForInputReady(managed, waitForComposer, signal);
      await this.flushHostOutput(managed);
      inputResult = await sendToHost(managed);
    }
    const markerAtMs = inputResult?.acceptedAtMs ?? Date.now();
    if (session.purpose === "NORMAL" && turnMarker) {
      this.pruneTurnMarkers(managed);
      managed.turnMarkers.set(turnMarker, {
        markerAtMs,
        turnId: null,
        expiresAtMs: markerAtMs + cliTurnMarkerTtlMs
      });
    }
    if (session.purpose === "NORMAL" && inputResult?.accepted !== false) {
      await this.appendTranscript(managed, "stdin", terminalData, traceId);
    }
    if (session.purpose === "NORMAL" && inputResult?.accepted !== false && terminalData.trim()) {
      this.scheduleCodexNullAgentMessageCheck(managed, markerAtMs - 1000, terminalData);
      this.scheduleCodexThreadBind(managed, markerAtMs - 1000);
      if (managed.runtimeId === "cli:gemini") {
        this.scheduleGeminiConversationBind(managed);
      }
    }
    if (terminalData.trim()) {
      await this.options.store.touchPaneCliSessionActivity(sessionId, traceId);
    }
    if (roomPromptPaste) await new Promise((resolve) => setTimeout(resolve, 200));
    return { turnMarker, markerAtMs };
  }

  async updateCodexPreThreadModelSettings(input: {
    sessionId: string;
    models: readonly CodexCliModelSelectionOption[];
    modelId: string;
    reasoningEffort: string;
    traceId: string;
  }): Promise<void> {
    return this.updateCodexNativeModelSettings({ ...input, expectedThreadId: null });
  }

  async updateCodexNativeModelSettings(input: {
    sessionId: string;
    expectedThreadId: string | null;
    models: readonly CodexCliModelSelectionOption[];
    modelId: string;
    reasoningEffort: string;
    traceId: string;
  }): Promise<void> {
    const session = await this.options.store.getPaneCliSession(input.sessionId);
    if (!session) throw new SpaceNotFoundError(`CLI session ${input.sessionId} was not found.`);
    if (!session.isActive || session.status === "EXITED" || session.status === "ERROR") {
      throw withHoldCode(new SpaceConflictError(`CLI session ${input.sessionId} is not active.`), "CLI_ENDED");
    }
    if (!isCodexDirectParityRuntime(session.runtimeId) || session.codexThreadId !== input.expectedThreadId) {
      throw new SpaceConflictError("Codex model control requires the expected active native thread.");
    }
    const registry = await this.options.discoverRuntimes();
    const runtime = registry.data.find((candidate) => candidate.id === session.runtimeId);
    if (!runtime) throw new SpaceNotFoundError(`CLI runtime ${session.runtimeId} was not found.`);
    if (!isCliRuntimeTerminalLaunchable(runtime) || !runtime.detectedCommandPath) {
      throw new SpaceFeatureDisabledError("CLI_RUNTIME_DISABLED", runtime.statusReason, { runtimeId: runtime.id });
    }

    const managed = (await this.getOrSpawnSession(session, runtime, input.traceId)).managed;
    if (!managed.transportReady) {
      managed.transportReady = true;
      const pendingHostEvents = managed.pendingHostEvents.splice(0);
      for (const event of pendingHostEvents) this.handleHostEvent(managed, event);
    }
    if (managed.closed) throw new SpaceConflictError(`CLI session ${input.sessionId} closed before model control started.`);
    await this.waitForCodexModelControlReady(managed);

    const navigation = buildCodexCliPreThreadModelNavigation(input);
    const operation = managed.controlQueue.then(async () => {
      const host = this.hostForRuntime(managed.runtimeId, managed.sessionId);
      let inputIndex = 0;
      const sendHiddenInput = async (data: string) => {
        const current = await this.options.store.getPaneCliSession(input.sessionId);
        if (!current?.isActive || current.codexThreadId !== input.expectedThreadId || managed.closed) {
          throw new SpaceConflictError("The native Codex session changed during model control.");
        }
        const result = await host.input(
          managed.identity,
          managed.attachmentId,
          data,
          "hidden",
          `space-model-select:${input.sessionId}:${input.traceId}:${inputIndex++}`.slice(0, 240)
        );
        if (result?.accepted === false) {
          throw new SpaceConflictError("Codex terminal input was not accepted during model control.");
        }
      };
      const expandMenu = managed.roomScreenCols < 100 || managed.roomScreenRows < 30;
      try {
        if (expandMenu) {
          managed.codexModelControlGeometry = true;
          await host.resize(managed.identity, managed.attachmentId,
            Math.max(100, managed.roomScreenCols), Math.max(30, managed.roomScreenRows));
          await delay(codexModelNavigationRepaintSettleMs);
        }
        for (const step of navigation) {
          if (step.type === "command") {
            managed.controlOutput = "";
            const outputRevisionBeforeCommand = managed.controlOutputRevision;
            const commandSentAtMs = Date.now();
            await sendHiddenInput(step.input);
            await this.waitForCodexControlOutputAfter(managed, outputRevisionBeforeCommand);
            // Codex treats a slash command and Enter arriving in one burst as pasted multiline text.
            const remainingSubmitDelayMs = codexModelCommandSubmitDelayMs - (Date.now() - commandSentAtMs);
            if (remainingSubmitDelayMs > 0) await delay(remainingSubmitDelayMs);
            await sendHiddenInput("\r");
            continue;
          }

          await this.waitForCodexControlMenu(managed, step.menuLabels ?? step.targetLabels);
          if (codexControlMenuHighlightsTarget(managed.controlOutput, step.targetLabels)) {
            managed.controlOutput = "";
            await sendHiddenInput("\r");
            continue;
          }

          managed.controlOutput = "";
          await sendHiddenInput(codexHomeKey);
          // Let the TUI render Home before sending indexed navigation. Rapid key bursts
          // can be coalesced into cursor-position-only deltas that omit the target label.
          await delay(codexModelNavigationRepaintSettleMs);
          for (let offset = 0; offset < step.index; offset += 1) {
            const outputRevisionBeforeArrow = managed.controlOutputRevision;
            await sendHiddenInput(codexArrowDownKey);
            await this.waitForCodexControlOutputAfter(managed, outputRevisionBeforeArrow);
            await delay(codexModelNavigationRepaintSettleMs);
          }
          await this.waitForCodexControlHighlight(managed, step.targetLabels);
          managed.controlOutput = "";
          await sendHiddenInput("\r");
        }
        await this.waitForCodexModelChange(managed, input.modelId, input.reasoningEffort);
      } catch (error) {
        await sendHiddenInput("\u001b\u001b\u001b").catch(() => undefined);
        if (error instanceof SpaceConflictError) throw error;
        throw new SpaceConflictError("Codex did not apply the requested native model settings.");
      } finally {
        if (expandMenu) {
          managed.codexModelControlGeometry = false;
          if (!managed.closed) {
            await host.resize(managed.identity, managed.attachmentId,
              managed.roomScreenCols, managed.roomScreenRows);
          }
        }
      }
    });
    managed.controlQueue = operation.catch(() => undefined);
    await operation;
  }

  async getTurnActivity(
    sessionId: string,
    marker: string,
    recovery?: { markerAtMs: number; turnId?: string | null; inputMarker?: string }
  ): Promise<PaneCliTurnActivityResponse & { lastActivityAtMs?: number }> {
    const unavailable = { marker, status: "UNAVAILABLE" as const, turnId: null };
    let managed = this.sessions.get(sessionId);
    const persisted = managed && managed.runtimeId !== "cli:gemini" ? null : await this.options.store.getPaneCliSession(sessionId);
    if (persisted?.runtimeId === "cli:gemini") {
      if (persisted.purpose !== "NORMAL" || !persisted.isActive || persisted.status === "EXITED") return unavailable;
      const tracked = recovery ?? this.sessions.get(sessionId)?.turnMarkers.get(marker);
      if (!tracked) return unavailable;
      const native = await this.readGeminiTurns(persisted);
      if (!native) return unavailable;
      const activity = geminiTurnActivity(native.turns, marker, tracked);
      if (activity.turnId && !tracked.turnId) tracked.turnId = activity.turnId;
      return activity;
    }
    if ((!managed || managed.closed) && recovery) {
      const session = persisted ?? await this.options.store.getPaneCliSession(sessionId);
      if (!session || !session.isActive || session.status === "EXITED") return unavailable;
      const registry = await this.options.discoverRuntimes();
      const runtime = registry.data.find((candidate) => candidate.id === session.runtimeId);
      if (!runtime || !isCliRuntimeTerminalLaunchable(runtime) || !runtime.detectedCommandPath) return unavailable;
      managed = (await this.getOrSpawnSession(session, runtime, "req:cli-turn-recovery")).managed;
      managed.transportReady = true;
    }
    if (!managed || managed.closed || !isCodexDirectParityRuntime(managed.runtimeId)) return unavailable;

    this.pruneTurnMarkers(managed);
    if (!managed.turnMarkers.has(marker) && recovery) {
      managed.turnMarkers.set(marker, {
        markerAtMs: recovery.markerAtMs,
        turnId: recovery.turnId ?? null,
        expiresAtMs: Math.max(Date.now() + 60_000, recovery.markerAtMs + cliTurnMarkerTtlMs)
      });
    }
    const tracked = managed.turnMarkers.get(marker);
    if (!tracked) return unavailable;

    if (!managed.codexThreadId) {
      const session = await this.options.store.getPaneCliSession(sessionId);
      if (!session) return unavailable;
      const bound = await this.bindCodexThreadIdBeforeResume(session, "req:cli-turn-activity");
      managed.codexThreadId = bound.codexThreadId;
      if (!managed.codexThreadId) return { marker, status: "PENDING", turnId: null };
    }

    try {
      const findActivity = this.options.findCodexCliTurnActivity ?? findRecentCodexCliTurnActivity;
      const activity = await findActivity({
        codexHome: codexDirectParityCodexHome,
        threadId: managed.codexThreadId,
        markerAtMs: tracked.markerAtMs,
        turnId: tracked.turnId,
        inputMarker: recovery?.inputMarker
      });
      tracked.turnId = activity.turnId ?? tracked.turnId;
      return {
        marker,
        status: activity.status,
        turnId: tracked.turnId,
        ...(activity.lastActivityAtMs === undefined ? {} : { lastActivityAtMs: activity.lastActivityAtMs })
      };
    } catch {
      return unavailable;
    }
  }

  async getTurnFinalResult(sessionId: string, turnId: string): Promise<string | null> {
    const session = await this.options.store.getPaneCliSession(sessionId);
    if (session?.runtimeId === "cli:gemini" && session.purpose === "NORMAL" && session.isActive) {
      const native = await this.readGeminiTurns(session);
      return native?.turns.find(turn => turn.taskId === turnId && turn.status === "COMPLETED")?.finalResponse ?? null;
    }
    if (!session || session.purpose !== "NORMAL" || !isCodexDirectParityRuntime(session.runtimeId)) return null;
    const threadId = session.codexThreadId ?? this.sessions.get(sessionId)?.codexThreadId;
    if (!threadId) return null;
    return findCodexCliTurnFinalResult({ codexHome: codexDirectParityCodexHome, threadId, turnId });
  }

  private async readGeminiTurns(session: PaneCliSession) {
    const host = await this.inspectSessionHost(session).catch(() => null);
    // Prompt delivery waits on this read; never answer it from the shared cache.
    return loadGeminiNativeTurns({ paneId: session.paneId, sessionId: session.sessionId, rootPid: host?.pid ?? null }, { fresh: true }).catch(() => null);
  }

  /** Claude's own transcript has a turn begun at or after `sinceMs` (R9-9: its session is authoritative over the rebuilt room screen). */
  async claudeTurnStartedSince(sessionId: string, sinceMs: number): Promise<boolean> {
    const session = await this.options.store.getPaneCliSession(sessionId);
    if (!session || session.purpose !== "NORMAL" || !isClaudeDirectParityRuntime(session.runtimeId)) return false;
    const host = await this.inspectSessionHost(session).catch(() => null);
    const native = await loadClaudeNativeTurns({ paneId: session.paneId, sessionId, rootPid: host?.pid ?? null }, { fresh: true }).catch(() => null);
    return native?.tasks.some((task) => Date.parse(task.timing.startedAt ?? "") >= sinceMs) ?? false;
  }

  async getCurrentTurnActivity(sessionId: string): Promise<CodexCliTurnActivity> {
    let session = await this.options.store.getPaneCliSession(sessionId);
    if (!session || !session.isActive || session.status === "EXITED" || !isCodexDirectParityRuntime(session.runtimeId)) {
      return { status: "PENDING", turnId: null };
    }
    if (!session.codexThreadId) {
      session = await this.bindCodexThreadIdBeforeResume(session, "req:cli-current-turn-activity");
    }
    if (!session.codexThreadId) return { status: "PENDING", turnId: null };
    return (this.options.findCurrentCodexCliTurnActivity ?? findCurrentCodexCliTurnActivity)({
      codexHome: codexDirectParityCodexHome,
      threadId: session.codexThreadId
    });
  }

  async closeAll(): Promise<void> {
    if (this.hostMetricsTimer) clearInterval(this.hostMetricsTimer);
    this.hostMetricsTimer = null;
    for (const timer of this.loginTimeoutTimers.values()) clearTimeout(timer);
    this.loginTimeoutTimers.clear();
    for (const timer of this.loginObservationTimers.values()) clearTimeout(timer);
    this.loginObservationTimers.clear();
    const managedSessions = [...this.sessions.values()];
    for (const managed of managedSessions) {
      this.clearQwenAuthBootstrap(managed);
      await this.detachTransport(managed).catch(() => undefined);
      await managed.persistQueue.catch(() => undefined);
      for (const socket of managed.sockets) {
        if (socketIsOpen(socket)) socket.close(1001, "API server closing");
      }
    }
    this.sessions.clear();
    this.tickets.clear();
    await Promise.all(
      [...new Set([...this.hostClients, this.adminHostClient, ...this.userHosts.values()])].map((client) => client.close())
    );
  }

  /** A lost default lane (hostIndex) or a lost per-user host (userId) closes the sockets of the sessions it ran. */
  private handleHostTransportClosed(hostIndex: number | null, userId?: string): void {
    const managedSessions = [...this.sessions.values()];
    for (const managed of managedSessions) {
      if (managed.closed) continue;
      const user = managed.runtimeId === "cli:root" ? null : this.resolvedPaneHostUsers.get(managed.paneId) ?? null;
      const onUserHost = user !== null && this.userHosts.has(user);
      if (userId !== undefined ? !onUserHost || user !== userId : onUserHost) continue;
      const lane = managed.runtimeId === "cli:root" ? -1 : this.hostClients.length === 1
        ? 0
        : cliHostLaneIndex(managed.sessionId, this.hostClients.length);
      if (userId === undefined && lane !== hostIndex) continue;
      // The host process is gone (e.g. guarded service restart). Do NOT mark
      // the session EXITED in the store: keeping it RUNNING lets clients
      // reattach after the host returns and recreate the process with exact
      // resume settings. Close the browser sockets so they reconnect.
      this.clearQwenAuthBootstrap(managed);
      managed.closed = true;
      if (this.sessions.get(managed.sessionId) === managed) this.sessions.delete(managed.sessionId);
      for (const socket of managed.sockets) {
        if (socketIsOpen(socket)) socket.close(1001, "CLI host process restarted; reconnecting");
      }
    }
  }

  private async openConnection(
    socket: WebSocket,
    input: {
      paneId: string;
      pane: Pane | Promise<Pane>;
      sessionId: string;
      token: string;
      clientId?: string;
      protocolVersion?: 2;
      browserClientId?: string;
      tabLineageId?: string;
      pageClientId?: string;
      clientMode?: PaneCliClientMode;
      requestedLeaseId?: string;
      initialCols?: number;
      initialRows?: number;
      userId: string;
      proofScope?: "READ_ONLY";
      proofSession?: boolean;
      onOperatorInput?: (paneId: string, data: string) => void;
      requestId: string;
      connectionOrder: number;
    }
  ): Promise<CliTerminalConnection> {
    const startedAt = performance.now();
    const attachSteps: Record<string, number> = {};
    const mark = (step: string) => { attachSteps[step] = Math.round(performance.now() - startedAt); };
    this.consumeTicket(input.token, input.paneId, input.sessionId);
    const pane = await input.pane;
    const session = await this.options.store.getPaneCliSession(input.sessionId);
    if (!session) {
      throw new SpaceNotFoundError(`CLI session ${input.sessionId} was not found.`);
    }
    if (session.paneId !== pane.id || session.roomId !== pane.roomId) {
      throw new SpaceConflictError("CLI session does not belong to this pane.");
    }
    if (!session.isActive || session.status === "EXITED" || session.status === "ERROR") {
      throw new SpaceConflictError("CLI session is not active.");
    }
    mark("session");

    // In a shared room a user who does not own the pane attaches like a read-only proof: no input, no control, never
    // starts the owner's CLI (operator-approved 2026-10-16).
    // A proof session (user:operator-proof) controls only in an Agent Proof room; in an operator room it observes and
    // never resizes the operator's PTY (security addendum clipboard:tmmVA6-ezGzD, Nous Warm approval 2026-10-19).
    const proofObserver = input.proofSession === true && (await this.options.store.getRoom(pane.roomId))?.kind !== "AGENT_PROOF";
    const proofScope = input.proofScope ?? (proofObserver || await this.options.observeOnly?.(pane, input.userId) ? "READ_ONLY" as const : undefined);
    const readOnlyObserver = proofScope === "READ_ONLY";
    mark("scope");
    const runtime = readOnlyObserver
      ? activeCliSessionObserverRuntime(this.options.config, session.runtimeId)
      : (await (this.options.discoverRuntimesForAttach ?? this.options.discoverRuntimes)()).data.find((candidate) => candidate.id === session.runtimeId);
    if (!runtime) {
      throw new SpaceNotFoundError(`CLI runtime ${session.runtimeId} was not found.`);
    }
    if (
      !isCliSessionRuntimeAttachable(runtime, session) ||
      (!readOnlyObserver && !runtime.detectedCommandPath)
    ) {
      throw new SpaceFeatureDisabledError("CLI_RUNTIME_DISABLED", runtime?.statusReason ?? "CLI runtime is not enabled.", {
        runtimeId: session.runtimeId
      });
    }
    mark("runtime");

    // Synthetic proof sessions may attach only to their already running fixture.
    // A missing host process must never launch the real Codex/Gemini/OpenCode CLI.
    const syntheticRenderProof = await isCliRenderProofSession(this.options.store, session);

    let attach: ManagedCliSessionAttach;
    try {
      attach = await this.getOrSpawnSession(
        session,
        runtime,
        input.requestId,
        socket,
        input.initialCols !== undefined && input.initialRows !== undefined
          ? { cols: input.initialCols, rows: input.initialRows }
          : undefined,
        { existingOnly: readOnlyObserver || syntheticRenderProof }
      );
    } catch (error) {
      if (!(error instanceof CliLoginConnectionReconciledError)) throw error;
      return {
        handleMessage: async () => undefined,
        detach: async () => undefined
      };
    }
    mark("attach");
    const managed = attach.managed;
    const protocolVersion = input.protocolVersion === 2 ? 2 : 1;
    const client: CliTerminalSocketContext = {
      protocolVersion,
      userId: input.userId,
      clientId: input.clientId ?? null,
      browserClientId: input.browserClientId ?? input.clientId ?? null,
      tabLineageId: input.tabLineageId ?? null,
      pageClientId: input.pageClientId ?? null,
      clientMode: readOnlyObserver
        ? "OBSERVER"
        : input.clientMode ?? "INTERACTIVE",
      requestedLeaseId: input.requestedLeaseId ?? null,
      proofScope: proofScope ?? null,
      onOperatorInput: input.onOperatorInput,
      leaseId: null,
      requestId: input.requestId,
      connectionOrder: input.connectionOrder,
      detached: false
    };
    managed.socketClients.set(socket, client);
    try {
      const control = await this.enqueueTerminalMutation(
        managed.sessionId,
        () => this.resolveInitialControl(managed, client)
      );
      mark("control");
      const shouldReplay = !attach.spawned || attach.restoredTransport || attach.recreatedAfterHostLoss;
      if (shouldReplay) managed.socketReplayBuffers.set(socket, []);
      managed.sockets.add(socket);
      if (protocolVersion === 1 && !readOnlyObserver && (
        !managed.legacyControllerSocket ||
        !socketIsOpen(managed.legacyControllerSocket) ||
        (managed.socketClients.get(managed.legacyControllerSocket)?.connectionOrder ?? -1) <= input.connectionOrder
      )) {
        managed.legacyControllerSocket = socket;
      }
      if (input.clientId) {
        const current = managed.clientSockets.get(input.clientId);
        if (!current || current.connectionOrder <= input.connectionOrder) {
          managed.clientSockets.set(input.clientId, { socket, connectionOrder: input.connectionOrder });
        }
      }
      this.reportTelemetry(
        managed,
        "SOCKET_ATTACHED",
        "SUCCESS",
        attach.spawned ? "INITIAL_ATTACH" : "SESSION_REFRESH",
        {
          protocolVersion,
          clientMode: client.clientMode,
          controlState: control.controlState,
          requestId: input.requestId,
          attachSteps
        }
      );
      this.sendReady(socket, managed, client, control);
      if (shouldReplay) await this.replayTranscript(managed, socket, attach.transcriptSeed ?? undefined);
      managed.transportReady = true;
      const pendingHostEvents = managed.pendingHostEvents.splice(0);
      for (const event of pendingHostEvents) this.handleHostEvent(managed, event);
      if (!managed.closed) {
        this.send(socket, {
          type: "status",
          status: "RUNNING",
          statusReason:
            attach.replayContinuity === "TRUNCATED"
              ? "CLI terminal reconnected with a truncated replay."
              : attach.restoredTransport
                ? "CLI terminal transport restored after API restart; persisted transcript replayed."
                : attach.recreatedAfterHostLoss
                  ? "CLI host process recreated with exact resume after host loss."
                  : "Attached to CLI process.",
          replayContinuity: attach.replayContinuity
        });
      }

      return {
        handleMessage: (raw) => this.enqueueTerminalMutation(
          managed.sessionId,
          () => this.handleClientMessage(managed, socket, client, raw)
        ),
        detach: async () => {
          await Promise.all(managed.pendingInputPersistence.map((pending) => pending.completion));
          await this.detachClient(managed, socket, client);
          if (managed.sockets.size === 0) await this.detachTransport(managed);
        }
      };
    } catch (error) {
      await this.detachClient(managed, socket, client);
      if (managed.sockets.size === 0) await this.detachTransport(managed).catch(() => undefined);
      throw error;
    }
  }

  private unregisterSocket(managed: ManagedCliSession, socket: WebSocket, clientId?: string): void {
    managed.sockets.delete(socket);
    if (managed.sockets.size === 0) this.lastClientDetachAt.set(managed.sessionId, Date.now());
    managed.socketReplayBuffers.delete(socket);
    managed.socketClients.delete(socket);
    if (managed.legacyControllerSocket === socket) {
      managed.legacyControllerSocket = [...managed.socketClients.entries()]
        .filter(([, client]) => client.protocolVersion === 1 && !client.detached)
        .sort((left, right) => right[1].connectionOrder - left[1].connectionOrder)[0]?.[0] ?? null;
    }
    if (clientId && managed.clientSockets.get(clientId)?.socket === socket) {
      managed.clientSockets.delete(clientId);
    }
  }

  private consumeTicket(token: string, paneId: string, sessionId: string) {
    this.pruneTickets();
    const ticket = this.tickets.get(token);
    this.tickets.delete(token);
    if (!ticket || ticket.paneId !== paneId || ticket.sessionId !== sessionId || ticket.expiresAtMs <= Date.now()) {
      throw new SpaceFeatureDisabledError("CLI_WS_TOKEN_INVALID", "CLI WebSocket token is invalid or expired.", {
        paneId,
        sessionId
      });
    }
  }

  private pruneTickets() {
    const now = Date.now();
    for (const [token, ticket] of this.tickets) {
      if (ticket.expiresAtMs <= now) {
        this.tickets.delete(token);
      }
    }
  }

  private async getOrSpawnSession(
    session: PaneCliSession,
    runtime: AgentRuntime,
    traceId: string,
    initialSocket?: WebSocket,
    initialGeometry?: { cols: number; rows: number },
    options: { existingOnly?: boolean } = {}
  ): Promise<ManagedCliSessionAttach> {
    const inFlight = this.sessionAttachPromises.get(session.sessionId);
    if (inFlight) {
      const attached = await inFlight;
      return { ...attached, transcriptSeed: null, spawned: false };
    }
    const existing = this.sessions.get(session.sessionId);
    if (existing && !existing.closed && !existing.detached) {
      return {
        managed: existing,
        transcriptSeed: null,
        spawned: false,
        restoredTransport: false,
        recreatedAfterHostLoss: false,
        replayContinuity: "COMPLETE"
      };
    }

    const attach = this.createOrRestoreSession(
      session,
      runtime,
      traceId,
      initialSocket,
      initialGeometry,
      options
    );
    this.sessionAttachPromises.set(session.sessionId, attach);
    try {
      return await attach;
    } finally {
      if (this.sessionAttachPromises.get(session.sessionId) === attach) {
        this.sessionAttachPromises.delete(session.sessionId);
      }
    }
  }

  private async createOrRestoreSession(
    session: PaneCliSession,
    runtime: AgentRuntime,
    traceId: string,
    initialSocket?: WebSocket,
    initialGeometry?: { cols: number; rows: number },
    options: { existingOnly?: boolean } = {}
  ): Promise<ManagedCliSessionAttach> {
    const transcript = session.purpose === "LOGIN"
      ? []
      : await this.options.store.listPaneCliTranscriptChunks(session.sessionId);
    const startupOutput = transcript
      .filter((chunk) => chunk.stream === "stdout" || chunk.stream === "stderr")
      .map((chunk) => chunk.content)
      .join("")
      .slice(-16_000);
    const codexForkThreadId = options.existingOnly
      ? null
      : await this.codexHistoryTransferForkThreadId(session);
    const baseSession = codexForkThreadId ? { ...session, codexThreadId: null } : session;
    const baseIdentity = await this.buildHostIdentity(baseSession);
    const hostClient = this.hostForRuntime(session.runtimeId, session.sessionId);
    const inspected = await this.inspectHostSession(hostClient, baseIdentity);
    if (!inspected && options.existingOnly) {
      throw new SpaceNotFoundError(
        `Running CLI host session ${session.sessionId} was not found for an existing-only attachment.`
      );
    }
    const restoredTransport = inspected?.status === "RUNNING";
    if (inspected && !restoredTransport) {
      if (session.purpose === "LOGIN") {
        await this.reconcileClosedLoginHostSession(session, inspected, initialSocket);
        throw new CliLoginConnectionReconciledError();
      }
      await this.persistClosedNormalHostSession(session, inspected);
      throw withHoldCode(Object.assign(new SpaceConflictError(`CLI host session ${session.sessionId} is ${inspected.status}.`), { hostState: inspected.status }), "CLI_ENDED");
    }
    const credentialObservation = session.purpose === "LOGIN"
      ? await this.readCredentialObservation(runtime)
      : null;
    if (
      session.purpose === "LOGIN" &&
      findCliRuntimeDescriptor(runtime.id)?.credentialObservationAction &&
      !credentialObservation
    ) {
      throw new SpaceFeatureDisabledError(
        "CLI_LOGIN_OBSERVATION_UNAVAILABLE",
        `CLI runtime ${runtime.id} could not start its controlled credential observation.`
      );
    }
    const restoringAfterHostLoss = !inspected && session.status === "RUNNING";
    const boundSession = codexForkThreadId
      ? baseSession
      : restoringAfterHostLoss
        ? session.runtimeId === "cli:gemini"
          ? await this.bindGeminiConversationIdBeforeResume(session, traceId)
          : await this.bindCodexThreadIdBeforeResume(session, traceId)
        : session;
    const taskRevision = session.cliTaskRevisionId
      ? await this.options.store.getCliTaskRevision(session.cliTaskRevisionId)
      : null;
    let nativeTaskRef = taskRevision?.nativeTaskRef ?? null;
    // A runtime that declares REFERENCE resume but has no provider-selection form
    // (DeepSeek) resumes a host-lost session only with its exact native task.
    const declaresReference = findCliRuntimeDescriptor(session.runtimeId)?.declaresNativeReference === true;
    if (restoringAfterHostLoss && declaresReference && !nativeTaskRef &&
      !supportsNativeCliResume(session.runtimeId) && !boundSession.codexThreadId) {
      nativeTaskRef = await (this.options.resolveHostLossNativeTaskRef ?? defaultHostLossNativeTaskRefResolver)({
        session, firstUserMessage: taskRevision?.firstUserMessage || null, cwd: taskRevision?.cwd ?? session.cwd
      }).catch(() => null);
    }
    if (!inspected && !restoringAfterHostLoss && session.launchMode !== "RESUME" && session.runtimeId === "cli:claude" &&
      taskRevision && !nativeTaskRef) {
      // Kept from the start (the wrapper names the session after it): a reopen resumes it by id even if no poll recorded it.
      try {
        await this.options.store.updateCliTaskRevision(taskRevision.revisionId,
          { nativeTaskRef: claudeNativeSessionId(session.sessionId) }, traceId);
      } catch { /* the poll recorder still keeps the ref after the first turn */ }
    }
    const baseSpawnSession: CliSpawnSession = codexForkThreadId
      ? await this.withCodexHistoryForkSettings(session, codexForkThreadId)
      : restoringAfterHostLoss
        ? await this.withCodexResumeSettings(boundSession)
        : boundSession;
    const effectiveLaunchMode =
      restoringAfterHostLoss && (
        supportsNativeCliResume(session.runtimeId) || Boolean(boundSession.codexThreadId) ||
        (declaresReference && Boolean(nativeTaskRef))
      )
        ? "RESUME" as const
        : baseSpawnSession.launchMode;
    const spawnSession: CliSpawnSession = {
      ...baseSpawnSession,
      launchMode: effectiveLaunchMode,
      nativeTaskRef: nativeTaskRef ?? (boundSession.runtimeId === "cli:gemini" ? boundSession.codexThreadId : null)
    };
    let paneMode: Pane["mode"] | null = null;
    let language: AgentLanguage | null = null;
    if (session.runtimeId === "cli:claude") try { paneMode = (await this.options.store.getPane(session.paneId)).mode; } catch { /* the launcher's 400k */ }
    if (session.runtimeId === "cli:claude") try {
      const owner = (await this.options.store.getRoom(session.roomId)).ownerUserId;
      if (owner) language = agentWritingLanguageOf(await this.options.store.getUserSettings(owner));
    } catch { /* unread settings: no language rule, as before */ }
    const env = buildCliEnvironment(this.options.config, {
      roomId: session.roomId,
      paneId: session.paneId,
      cliSessionId: session.sessionId,
      runtimeId: session.runtimeId,
      purpose: session.purpose,
      cwd: session.cwd ?? this.options.config.cliWorkspaceRoot,
      sessionAllocatedMonotonicNs: inspected ? undefined : this.sessionAllocationMonotonicNs(session.sessionId),
      accountProfileId: session.accountProfileId,
      modelId: boundSession.modelId,
      reasoningEffort: boundSession.reasoningEffort,
      geminiConversationId: boundSession.codexThreadId ?? spawnSession.nativeTaskRef ?? undefined,
      nativeTaskRef: spawnSession.nativeTaskRef,
      paneMode,
      language
    });
    if (env.TMPDIR && !isDirectOperatorParityRuntime(session.runtimeId)) {
      await mkdir(env.TMPDIR, { recursive: true });
    }
    const identity: CliHostIdentity = {
      cliSessionId: boundSession.sessionId,
      paneId: boundSession.paneId,
      roomId: inspected?.roomId ?? boundSession.roomId,
      runtimeId: boundSession.runtimeId,
      codexThreadId: spawnSession.codexThreadId,
      modelId: spawnSession.codexResumeModelId ?? spawnSession.modelId,
      reasoningEffort: spawnSession.codexResumeReasoningEffort ?? boundSession.reasoningEffort
    };
    const pendingHostEvents: CliHostEvent[] = [];
    let managed: ManagedCliSession | null = null;
    const listener: CliHostEventListener = (event) => {
      if (!managed || !managed.transportReady) pendingHostEvents.push(event);
      else this.handleHostEvent(managed, event);
    };
    const afterSequence = inspected
      ? await this.options.store.getPaneCliHostOutputCursor(session.sessionId, inspected.generationId)
      : -1;
    // Existing host sessions attach without launching a provider. In particular,
    // synthetic proof PTYs intentionally have no provider model to validate.
    const processLaunch = inspected ? undefined : buildCliProcessLaunch(
      this.options.config,
      runtime,
      buildCliSpawnArgs(runtime, spawnSession, {
        codexChoosesDefaults: codexChoosesDefaults(this.options.config), publicDistribution: this.options.config.publicDistribution === true, devInstance: this.options.config.instance === "dev"
      })
    );
    const attachInput: CliHostAttachInput = {
      identity,
      spawn: processLaunch
        ? {
            command: processLaunch.command,
            args: processLaunch.args,
            cwd: session.cwd ?? this.options.config.cliWorkspaceRoot,
            env,
            cols: initialGeometry?.cols ?? 100,
            rows: initialGeometry?.rows ?? 30
          }
        : undefined,
      afterSequence,
      traceId
    };
    if (processLaunch) await this.assertHostSessionCapacity(hostClient);
    let replayContinuity: ManagedCliSessionAttach["replayContinuity"] = "COMPLETE";
    let hostAttach: CliHostAttachResult;
    try {
      hostAttach = await hostClient.attach(attachInput, listener);
    } catch (error) {
      if (!(error instanceof CliHostError) || error.code !== "CLI_HOST_REPLAY_GAP" || !inspected) throw error;
      replayContinuity = "TRUNCATED";
      hostAttach = await hostClient.attach(
        {
          identity,
          afterSequence: Math.max(-1, inspected.nextOutputSequence - 1),
          traceId
        },
        listener
      );
    }
    this.sessionAllocations.delete(session.sessionId);
    const eventsAfterReplay = [...hostAttach.replay, ...pendingHostEvents];
    pendingHostEvents.splice(0, pendingHostEvents.length, ...eventsAfterReplay);
    const restoredInputReady = session.runtimeId === "cli:gemini"
      ? Boolean(inspected && geminiInputReady(startupOutput))
      // A CLI already running in the host keeps accepting input; a new one waits for its composer.
      : cliComposerReady(session.runtimeId, "") !== null ? Boolean(inspected)
      : !isCodexDirectParityRuntime(session.runtimeId) ||
      Boolean(
        inspected &&
        !codexStartupBusy(startupOutput) &&
        Date.now() - Date.parse(inspected.startedAt) >= (this.options.startupReadyTimeoutMs ?? cliStartupReadyTimeoutMs)
      );
    const restoredCodexModelControlReady =
      !isCodexDirectParityRuntime(session.runtimeId) ||
      Boolean(
        inspected &&
        !codexStartupBusy(startupOutput) &&
        (
          codexInputReady(startupOutput) ||
          findLatestCodexCliTranscriptModelSettings(startupOutput, session.cwd)
        ) &&
        Date.now() - Date.parse(inspected.startedAt) >= (this.options.startupReadyTimeoutMs ?? cliStartupReadyTimeoutMs)
      );
    const roomGeometry = restoreRoomTerminalGeometry(hostAttach.session.generationId, Boolean(inspected), session.terminalGeometry, initialGeometry);
    if (!inspected && session.purpose === "NORMAL" && roomGeometry) {
      await this.options.store.updatePaneCliTerminalGeometry(session.sessionId, { generationId: hostAttach.session.generationId, ...roomGeometry });
    }
    managed = {
      identity: {
        cliSessionId: hostAttach.session.cliSessionId,
        paneId: hostAttach.session.paneId,
        roomId: hostAttach.session.roomId,
        runtimeId: hostAttach.session.runtimeId,
        codexThreadId: hostAttach.session.codexThreadId,
        modelId: hostAttach.session.modelId,
        reasoningEffort: hostAttach.session.reasoningEffort
      },
      attachmentId: hostAttach.attachmentId,
      attachmentRecovery: null,
      generationId: hostAttach.session.generationId,
      paneId: session.paneId,
      roomId: session.roomId,
      sessionId: session.sessionId,
      runtimeId: session.runtimeId,
      purpose: session.purpose,
      credentialObservation,
      credentialSmokeRetryObservation: null,
      qwenAuthBootstrapTimer: null,
      qwenAuthBootstrapSent: false,
      cwd: session.cwd,
      sockets: new Set(initialSocket ? [initialSocket] : []),
      clientSockets: new Map(),
      socketClients: new Map(),
      legacyControllerSocket: null,
      socketReplayBuffers: new Map(),
      closed: false,
      detached: false,
      transportReady: false,
      inputReady: restoredInputReady,
      restartedAfterHostLoss: restoringAfterHostLoss,
      codexModelControlReady: restoredCodexModelControlReady,
      startupOutput,
      pendingHostEvents,
      pendingHostOutput: null,
      hostOutputQueue: [],
      hostOutputFlushTimer: null,
      pendingHiddenTail: "",
      pendingHiddenTailEvent: null,
      pendingHiddenTailTimer: null,
      nextTranscriptSequence: (transcript.at(-1)?.sequence ?? -1) + 1,
      persistQueue: Promise.resolve(),
      pendingInputPersistence: [],
      controlQueue: Promise.resolve(),
      controlOutput: "",
      controlOutputRevision: 0,
      roomScreenCols: roomGeometry?.cols ?? 100,
      roomScreenRows: roomGeometry?.rows ?? 30,
      roomScreenGeometryKnown: roomGeometry !== null,
      roomScreenGeometryQueue: Promise.resolve(),
      reportedNullAgentMessageTurns: new Set(),
      nullAgentMessageCheckSinceMs: null,
      nullAgentMessageCheckUntilMs: 0,
      nullAgentMessageCheckInputText: null,
      nullAgentMessageCheckTimer: null,
      codexThreadId: spawnSession.codexThreadId,
      codexThreadBindSinceMs: null,
      codexThreadBindUntilMs: 0,
      codexThreadBindTimer: null,
      turnMarkers: new Map()
    };
    const attachedManaged = managed as ManagedCliSession;
    this.sessions.set(session.sessionId, attachedManaged);
    if (session.purpose === "LOGIN") {
      this.scheduleLoginTimeout(session);
      this.scheduleLoginObservation(attachedManaged, runtime);
    }
    if (codexForkThreadId && !attachedManaged.codexThreadId) {
      const startedAtMs = Date.parse(hostAttach.session.startedAt);
      this.startImmediateCodexThreadBind(
        attachedManaged,
        Number.isFinite(startedAtMs) ? startedAtMs - 1_000 : Date.now() - 1_000
      );
    }

    await this.options.store.updatePaneCliSession(
      session.sessionId,
      {
        status: "RUNNING",
        // The mode the session was allocated with stays on record (a RESUME session spawned with its native ref is
        // still a resume); only a host-loss restore that resumed exactly upgrades it.
        launchMode: restoringAfterHostLoss ? "RESUME" : session.launchMode,
        statusReason:
          replayContinuity === "TRUNCATED"
            ? "CLI terminal reattached after earlier unpersisted output exceeded the host replay window."
            : restoredTransport
              ? "CLI terminal transport reattached to the independent pane host."
              : codexForkThreadId
                ? "CLI process forked from selected Codex history because its original app-server is unavailable."
                : session.launchMode === "RESUME"
                  ? "CLI process attached in native task resume mode."
                : restoringAfterHostLoss
                  ? (session.runtimeId === "cli:codex"
                      ? "CLI host process was recreated with exact Codex thread, model, and reasoning resume settings."
                      : `${runtime.displayName} host process recreated with exact resume after host loss.`)
                  : "CLI process attached to the independent pane host.",
        isActive: true
      },
      traceId
    );
    await this.appendTranscript(
      attachedManaged,
      "system",
      replayContinuity === "TRUNCATED"
        ? `${runtime.displayName} terminal reconnected; earlier unpersisted output was outside the host replay window.`
        : restoredTransport
          ? `${runtime.displayName} terminal transport reattached to the independent pane host.`
          : codexForkThreadId
            ? `${runtime.displayName} forked the selected history into a recoverable local task.`
            : restoringAfterHostLoss
              ? `${runtime.displayName} host process recreated with exact resume after host loss.`
              : `${runtime.displayName} process attached to the independent pane host.`,
      traceId
    );

    return {
      managed: attachedManaged,
      transcriptSeed: transcript,
      spawned: !inspected,
      restoredTransport,
      recreatedAfterHostLoss: restoringAfterHostLoss,
      replayContinuity
    };
  }

  private async bindCodexThreadIdBeforeResume(session: PaneCliSession, traceId: string): Promise<PaneCliSession> {
    if (!isCodexDirectParityRuntime(session.runtimeId) || session.codexThreadId) return session;
    const codexThreadId = await findAvailableCodexThreadId({
      store: this.options.store,
      paneId: session.paneId,
      sessionId: session.sessionId,
      cwd: session.cwd ?? codexDirectParityCwd,
      startedAt: session.startedAt,
      findThreadId: this.options.findCodexThreadId
    });
    if (!codexThreadId) return session;
    try {
      await this.options.store.claimPaneCliCodexThread(session.sessionId, codexThreadId, "AUTO", traceId);
      return (await this.options.store.getPaneCliSession(session.sessionId)) ?? session;
    } catch (error) {
      if (error instanceof SpaceConflictError) {
        return session;
      }
      throw error;
    }
  }

  private async bindGeminiConversationIdBeforeResume(session: PaneCliSession, traceId: string): Promise<PaneCliSession> {
    if (session.runtimeId !== "cli:gemini") return session;
    let conversationId = session.codexThreadId && geminiNativeConversationIdPattern.test(session.codexThreadId)
      ? session.codexThreadId
      : null;
    if (!conversationId && session.cliTaskRevisionId) {
      const revision = await this.options.store.getCliTaskRevision(session.cliTaskRevisionId);
      if (revision?.nativeTaskRef && geminiNativeConversationIdPattern.test(revision.nativeTaskRef)) {
        conversationId = revision.nativeTaskRef;
      }
    }
    if (!conversationId) {
      conversationId = await readGeminiPaneConversation(session.paneId);
    }
    if (!conversationId && session.cwd) {
      conversationId = await findLatestGeminiConversationIdForWorkspace(session.cwd, session.accountProfileId);
    }
    if (conversationId && geminiNativeConversationIdPattern.test(conversationId)) {
      await writeGeminiPaneConversation(session.paneId, conversationId);
      try {
        await this.options.store.claimPaneCliCodexThread(session.sessionId, conversationId, "AUTO", traceId);
        return (await this.options.store.getPaneCliSession(session.sessionId)) ?? session;
      } catch (error) {
        if (error instanceof SpaceConflictError) {
          return session;
        }
        throw error;
      }
    }
    return session;
  }

  private scheduleGeminiConversationBind(managed: ManagedCliSession): void {
    if (managed.closed || managed.codexThreadId) return;
    const bind = async () => {
      let conversationId = await readGeminiPaneConversation(managed.paneId);
      if (!conversationId && managed.cwd) {
        conversationId = await findLatestGeminiConversationIdForWorkspace(managed.cwd, null);
      }
      if (conversationId && geminiNativeConversationIdPattern.test(conversationId)) {
        try {
          await this.options.store.claimPaneCliCodexThread(
            managed.sessionId,
            conversationId,
            "AUTO",
            "req:cli-gemini-conversation-bind"
          );
          managed.codexThreadId = conversationId;
        } catch {
          // Non-blocking conflict or failure
        }
      }
    };
    setTimeout(() => { void bind().catch(() => undefined); }, 3000).unref?.();
  }

  private async codexHistoryTransferForkThreadId(session: PaneCliSession): Promise<string | null> {
    // Explicit native resume already resolved a persisted thread. The current
    // per-session app-server can load it; legacy history ownership must not
    // silently convert the requested continuation into a new native task.
    if (session.launchMode === "RESUME") return null;
    if (!isCodexDirectParityRuntime(session.runtimeId) || !session.codexThreadId) return null;
    const ownership = await this.options.store.getPaneCliCodexThreadOwnership(session.codexThreadId);
    return ownership?.source === "HISTORY_TRANSFER" && ownership.cliSessionId === session.sessionId
      ? session.codexThreadId
      : null;
  }

  private async withCodexHistoryForkSettings(
    session: PaneCliSession,
    codexForkThreadId: string
  ): Promise<CliSpawnSession> {
    const settings = await this.withCodexResumeSettings(session);
    // A thread forked onto the other provider (the pane's provider switch) runs the session's model: the thread's is not served there.
    const crossProvider = settings.codexResumeModelProvider !== undefined &&
      (settings.codexResumeModelProvider === codexAzureProfileId) !== isCodexAzureProfile(session.accountProfileId);
    return {
      ...(crossProvider ? session : settings),
      codexThreadId: null,
      codexForkThreadId
    };
  }

  private async withCodexResumeSettings(session: PaneCliSession): Promise<CliSpawnSession> {
    if (!isCodexDirectParityRuntime(session.runtimeId) || !session.codexThreadId) return session;
    const findResumeSettings = this.options.findCodexThreadResumeSettings ?? findSafeCodexThreadResumeSettings;
    try {
      const settings = await findResumeSettings({
        threadId: session.codexThreadId,
        cwd: session.cwd ?? codexDirectParityCwd
      });
      if (!settings) return session;
      return {
        ...session,
        codexResumeModelId: settings.modelId,
        codexResumeReasoningEffort: settings.reasoningEffort,
        codexResumeModelProvider: settings.modelProvider
      };
    } catch {
      return session;
    }
  }

  private enqueueTerminalMutation<T>(
    sessionId: string,
    operation: () => Promise<T> | T
  ): Promise<T> {
    const previous = this.terminalMutationQueues.get(sessionId) ?? Promise.resolve();
    const next = previous.then(operation);
    const settled = next.then(() => undefined, () => undefined);
    this.terminalMutationQueues.set(sessionId, settled);
    void settled.then(() => {
      if (this.terminalMutationQueues.get(sessionId) === settled) {
        this.terminalMutationQueues.delete(sessionId);
      }
    });
    return next;
  }

  runSerializedTerminalMutation<T>(
    sessionIds: string | readonly string[],
    operation: () => Promise<T> | T
  ): Promise<T> {
    const orderedSessionIds = [...new Set(typeof sessionIds === "string" ? [sessionIds] : sessionIds)].sort();
    const run = (index: number): Promise<T> => {
      const sessionId = orderedSessionIds[index];
      return sessionId
        ? this.enqueueTerminalMutation(sessionId, () => run(index + 1))
        : Promise.resolve().then(operation);
    };
    return run(0);
  }

  private leaseBelongsToClient(
    lease: PaneCliTerminalControlLease,
    client: CliTerminalSocketContext
  ): boolean {
    return client.protocolVersion === 2 &&
      client.browserClientId !== null &&
      client.tabLineageId !== null &&
      client.pageClientId !== null &&
      lease.userId === client.userId &&
      lease.browserClientId === client.browserClientId &&
      lease.tabLineageId === client.tabLineageId &&
      lease.pageClientId === client.pageClientId;
  }

  private async createControlLease(
    managed: ManagedCliSession,
    client: CliTerminalSocketContext,
    expectedActiveLeaseId: string | null
  ): Promise<PaneCliTerminalControlLease> {
    if (!client.browserClientId || !client.tabLineageId || !client.pageClientId) {
      throw new SpaceConflictError("Protocol-v2 CLI control requires page identity.");
    }
    // Moving a pane updates its persisted session's room without replacing the
    // running host. Its cached launch identity still names the source room;
    // control leases must use the current room or the store rejects a live session.
    const session = await this.options.store.getPaneCliSession(managed.sessionId);
    if (!session || session.paneId !== managed.paneId) {
      throw new SpaceNotFoundError(`CLI session ${managed.sessionId} was not found.`);
    }
    return this.options.store.createPaneCliTerminalControlLease({
      sessionId: managed.sessionId,
      paneId: managed.paneId,
      roomId: session.roomId,
      userId: client.userId,
      browserClientId: client.browserClientId,
      tabLineageId: client.tabLineageId,
      pageClientId: client.pageClientId,
      expectedActiveLeaseId,
      ttlSeconds: cliTerminalControlLeaseTtlSeconds
    });
  }

  private async resolveInitialControl(
    managed: ManagedCliSession,
    client: CliTerminalSocketContext
  ): Promise<CliTerminalResolvedControl> {
    if (client.protocolVersion !== 2) return { controlState: "AVAILABLE", lease: null };
    if (client.clientMode === "OBSERVER" || client.proofScope === "READ_ONLY") {
      return { controlState: "OBSERVER", lease: null };
    }

    let active = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
    if (active) {
      if (client.requestedLeaseId !== active.leaseId || !this.leaseBelongsToClient(active, client)) {
        this.reportTelemetry(managed, "CONTROL_DENIED", "DENIED", "CONTROL_HELD", {
          protocolVersion: client.protocolVersion,
          clientMode: client.clientMode,
          controlState: "HELD_BY_OTHER",
          requestId: client.requestId
        });
        return { controlState: "HELD_BY_OTHER", lease: active };
      }
      try {
        active = await this.options.store.updatePaneCliTerminalControlLease(active.leaseId, {
          expectedStatus: "ACTIVE",
          ttlSeconds: cliTerminalControlLeaseTtlSeconds
        });
        client.leaseId = active.leaseId;
        this.reportTelemetry(managed, "CONTROL_RENEWED", "SUCCESS", "CONTROL_RENEWED", {
          protocolVersion: client.protocolVersion,
          clientMode: client.clientMode,
          controlState: "CONTROLLER",
          requestId: client.requestId
        });
        return { controlState: "CONTROLLER", lease: active };
      } catch {
        const latest = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
        this.reportTelemetry(managed, "CONTROL_DENIED", "DENIED", latest ? "RACE_LOST" : "LEASE_STALE", {
          protocolVersion: client.protocolVersion,
          clientMode: client.clientMode,
          controlState: latest ? "HELD_BY_OTHER" : "AVAILABLE",
          requestId: client.requestId
        });
        return latest
          ? { controlState: "HELD_BY_OTHER", lease: latest }
          : { controlState: "AVAILABLE", lease: null };
      }
    }

    try {
      const acquired = await this.createControlLease(managed, client, null);
      client.leaseId = acquired.leaseId;
      this.reportTelemetry(managed, "CONTROL_ACQUIRED", "SUCCESS", "CONTROL_ACQUIRED", {
        protocolVersion: client.protocolVersion,
        clientMode: client.clientMode,
        controlState: "CONTROLLER",
        requestId: client.requestId
      });
      return { controlState: "CONTROLLER", lease: acquired };
    } catch (error) {
      const raced = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
      if (!raced) throw error;
      this.reportTelemetry(managed, "CONTROL_DENIED", "DENIED", "RACE_LOST", {
        protocolVersion: client.protocolVersion,
        clientMode: client.clientMode,
        controlState: "HELD_BY_OTHER",
        requestId: client.requestId
      });
      return { controlState: "HELD_BY_OTHER", lease: raced };
    }
  }

  private sendReady(
    socket: WebSocket,
    managed: ManagedCliSession,
    client: CliTerminalSocketContext,
    control: CliTerminalResolvedControl
  ): void {
    if (client.protocolVersion !== 2) {
      this.send(socket, {
        type: "ready",
        paneId: managed.paneId,
        sessionId: managed.sessionId,
        runtimeId: managed.runtimeId
      });
      return;
    }
    this.send(socket, {
      type: "ready",
      paneId: managed.paneId,
      sessionId: managed.sessionId,
      runtimeId: managed.runtimeId,
      protocolVersion: 2,
      clientMode: client.clientMode,
      controlState: control.controlState,
      ...(control.controlState === "CONTROLLER" && control.lease
        ? {
            leaseId: control.lease.leaseId,
            expiresAt: control.lease.expiresAt
          }
        : {}),
      ...(control.controlState === "HELD_BY_OTHER" && control.lease
        ? {
            holderPageClientId: control.lease.pageClientId,
            expiresAt: control.lease.expiresAt
          }
        : {}),
      heartbeatIntervalMs: cliTerminalControlHeartbeatIntervalMs
    });
    this.sendControlState(socket, control.controlState, control.lease);
  }

  private sendControlState(
    socket: WebSocket,
    controlState: PaneCliTerminalControlState,
    lease: PaneCliTerminalControlLease | null
  ): void {
    this.send(socket, {
      type: "control_state",
      controlState,
      ...(lease
        ? {
            leaseId: lease.leaseId,
            holderPageClientId: controlState === "HELD_BY_OTHER" ? lease.pageClientId : undefined,
            expiresAt: lease.expiresAt
          }
        : {})
    });
  }

  private async broadcastControlStates(managed: ManagedCliSession): Promise<void> {
    const active = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
    for (const [socket, client] of managed.socketClients) {
      if (client.protocolVersion !== 2 || !socketIsOpen(socket)) continue;
      if (client.clientMode === "OBSERVER" || client.proofScope === "READ_ONLY") {
        client.leaseId = null;
        this.sendControlState(socket, "OBSERVER", null);
      } else if (active && this.leaseBelongsToClient(active, client)) {
        client.leaseId = active.leaseId;
        this.sendControlState(socket, "CONTROLLER", active);
      } else {
        client.leaseId = null;
        this.sendControlState(socket, active ? "HELD_BY_OTHER" : "AVAILABLE", active);
      }
    }
  }

  private sendControlDenied(
    managed: ManagedCliSession,
    client: CliTerminalSocketContext,
    socket: WebSocket,
    code: string,
    message: string
  ): void {
    this.reportTelemetry(managed, "CONTROL_DENIED", "DENIED", cliControlDeniedTelemetryReason(code), {
      protocolVersion: client.protocolVersion,
      clientMode: client.clientMode,
      controlState: client.clientMode === "OBSERVER"
        ? "OBSERVER"
        : client.leaseId
          ? "CONTROLLER"
          : "AVAILABLE",
      requestId: client.requestId
    });
    this.send(socket, { type: "control_denied", code, message });
  }

  private async activeLeaseForClient(
    managed: ManagedCliSession,
    client: CliTerminalSocketContext,
    leaseId: string
  ): Promise<PaneCliTerminalControlLease | null> {
    const active = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
    return active && active.leaseId === leaseId && this.leaseBelongsToClient(active, client)
      ? active
      : null;
  }

  private async handleControlMessage(
    managed: ManagedCliSession,
    socket: WebSocket,
    client: CliTerminalSocketContext,
    message: Extract<PaneCliWebSocketClientMessage, {
      type: "control_upgrade" | "control_request" | "control_takeover" | "control_heartbeat" | "control_release";
    }>
  ): Promise<void> {
    if (client.protocolVersion !== 2) {
      this.sendControlDenied(managed, client, socket, "CLI_PROTOCOL_REQUIRED", "CLI control requires protocol version 2.");
      return;
    }
    if (message.type === "control_upgrade") {
      if (client.proofScope === "READ_ONLY") {
        this.sendControlDenied(managed, client, socket, "CLI_OBSERVER_MUTATION_DENIED", "Observer clients cannot request terminal control.");
        return;
      }
      client.clientMode = "INTERACTIVE";
      this.send(socket, { type: "control_upgraded" });
      return;
    }
    if (client.clientMode === "OBSERVER" || client.proofScope === "READ_ONLY") {
      this.sendControlDenied(managed, client, socket, "CLI_OBSERVER_MUTATION_DENIED", "Observer clients cannot request terminal control.");
      return;
    }

    if (message.type === "control_request") {
      const active = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
      if (active) {
        if (!this.leaseBelongsToClient(active, client)) {
          this.sendControlDenied(managed, client, socket, "CLI_CONTROL_HELD", "CLI terminal control is held by another page.");
          this.sendControlState(socket, "HELD_BY_OTHER", active);
          return;
        }
        const renewed = await this.options.store.updatePaneCliTerminalControlLease(active.leaseId, {
          expectedStatus: "ACTIVE",
          ttlSeconds: cliTerminalControlLeaseTtlSeconds
        });
        client.leaseId = renewed.leaseId;
        this.reportTelemetry(managed, "CONTROL_RENEWED", "SUCCESS", "CONTROL_RENEWED", {
          protocolVersion: client.protocolVersion,
          clientMode: client.clientMode,
          controlState: "CONTROLLER",
          requestId: client.requestId
        });
        this.send(socket, { type: "control_granted", leaseId: renewed.leaseId, expiresAt: renewed.expiresAt });
        await this.broadcastControlStates(managed);
        return;
      }
      try {
        const acquired = await this.createControlLease(managed, client, null);
        client.leaseId = acquired.leaseId;
        this.reportTelemetry(managed, "CONTROL_ACQUIRED", "SUCCESS", "CONTROL_ACQUIRED", {
          protocolVersion: client.protocolVersion,
          clientMode: client.clientMode,
          controlState: "CONTROLLER",
          requestId: client.requestId
        });
        this.send(socket, { type: "control_granted", leaseId: acquired.leaseId, expiresAt: acquired.expiresAt });
        await this.broadcastControlStates(managed);
      } catch (error) {
        const raced = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
        if (!raced) throw error;
        this.sendControlDenied(managed, client, socket, "CLI_CONTROL_HELD", "CLI terminal control is held by another page.");
        this.sendControlState(socket, "HELD_BY_OTHER", raced);
      }
      return;
    }

    if (message.type === "control_takeover") {
      const previous = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
      if (!previous || previous.leaseId !== message.expectedLeaseId) {
        this.sendControlDenied(managed, client, socket, "CLI_LEASE_STALE", "CLI terminal control changed before takeover.");
        return;
      }
      let acquired: PaneCliTerminalControlLease;
      try {
        acquired = await this.createControlLease(managed, client, previous.leaseId);
      } catch (error) {
        const latest = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
        if (!latest || latest.leaseId !== previous.leaseId) {
          this.sendControlDenied(managed, client, socket, "CLI_LEASE_STALE", "CLI terminal control changed before takeover.");
          return;
        }
        throw error;
      }
      for (const [currentSocket, current] of managed.socketClients) {
        if (current.leaseId !== previous.leaseId && !this.leaseBelongsToClient(previous, current)) continue;
        current.leaseId = null;
        this.send(currentSocket, {
          type: "control_revoked",
          leaseId: previous.leaseId,
          reason: "TAKEN_OVER"
        });
      }
      client.leaseId = acquired.leaseId;
      this.reportTelemetry(managed, "CONTROL_TAKEN_OVER", "SUCCESS", "TAKEN_OVER", {
        protocolVersion: client.protocolVersion,
        clientMode: client.clientMode,
        controlState: "CONTROLLER",
        requestId: client.requestId
      });
      this.send(socket, { type: "control_granted", leaseId: acquired.leaseId, expiresAt: acquired.expiresAt });
      await this.broadcastControlStates(managed);
      return;
    }

    const active = await this.activeLeaseForClient(managed, client, message.leaseId);
    if (!active) {
      client.leaseId = null;
      this.sendControlDenied(managed, client, socket, "CLI_LEASE_STALE", "CLI terminal control lease is stale.");
      return;
    }
    if (message.type === "control_heartbeat") {
      try {
        const renewed = await this.options.store.updatePaneCliTerminalControlLease(active.leaseId, {
          expectedStatus: "ACTIVE",
          ttlSeconds: cliTerminalControlLeaseTtlSeconds
        });
        client.leaseId = renewed.leaseId;
        this.reportTelemetry(managed, "CONTROL_RENEWED", "SUCCESS", "CONTROL_RENEWED", {
          protocolVersion: client.protocolVersion,
          clientMode: client.clientMode,
          controlState: "CONTROLLER",
          requestId: client.requestId
        });
      } catch {
        client.leaseId = null;
        this.sendControlDenied(managed, client, socket, "CLI_LEASE_STALE", "CLI terminal control lease is stale.");
      }
      return;
    }

    try {
      await this.options.store.updatePaneCliTerminalControlLease(active.leaseId, {
        expectedStatus: "ACTIVE",
        status: "RELEASED"
      });
    } catch {
      client.leaseId = null;
      this.sendControlDenied(managed, client, socket, "CLI_LEASE_STALE", "CLI terminal control lease is stale.");
      return;
    }
    this.reportTelemetry(managed, "CONTROL_RELEASED", "SUCCESS", "CONTROL_RELEASED", {
      protocolVersion: client.protocolVersion,
      clientMode: client.clientMode,
      controlState: "AVAILABLE",
      requestId: client.requestId
    });
    for (const current of managed.socketClients.values()) {
      if (current.leaseId === active.leaseId) current.leaseId = null;
    }
    await this.broadcastControlStates(managed);
  }

  private async authorizeHostMutation(
    managed: ManagedCliSession,
    socket: WebSocket,
    client: CliTerminalSocketContext,
    leaseId: string | undefined,
    mutation: "input" | "resize" | "interrupt"
  ): Promise<boolean> {
    if (client.protocolVersion === 1) {
      // An observer or read-only client never mutates the terminal on protocol v1 either (operator-approved 2026-10-17).
      if (client.clientMode === "OBSERVER" || client.proofScope === "READ_ONLY") {
        this.sendControlDenied(managed, client, socket, "CLI_OBSERVER_MUTATION_DENIED", "Observer clients cannot change this terminal.");
        return false;
      }
      if (await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId)) {
        this.sendControlDenied(managed, client, socket, "CLI_CONTROL_REQUIRED", "Terminal control is held by a protocol-v2 page.");
        return false;
      }
      if (mutation === "resize" && managed.legacyControllerSocket !== socket) return false;
      if (mutation !== "resize") managed.legacyControllerSocket = socket;
      return true;
    }
    if (client.clientMode === "OBSERVER" || client.proofScope === "READ_ONLY" || !leaseId) {
      this.sendControlDenied(managed, client, socket, "CLI_CONTROL_REQUIRED", "Take control before mutating the terminal.");
      return false;
    }
    const active = await this.activeLeaseForClient(managed, client, leaseId);
    if (!active) {
      client.leaseId = null;
      this.sendControlDenied(managed, client, socket, "CLI_CONTROL_REQUIRED", "Take control before mutating the terminal.");
      return false;
    }
    client.leaseId = active.leaseId;
    return true;
  }

  private async detachClient(
    managed: ManagedCliSession,
    socket: WebSocket,
    client: CliTerminalSocketContext
  ): Promise<void> {
    if (client.detached) return;
    client.detached = true;
    const leaseId = client.leaseId;
    this.unregisterSocket(managed, socket, client.clientId ?? undefined);
    this.reportTelemetry(managed, "SOCKET_DETACHED", "INFO", "CLIENT_DETACH", {
      protocolVersion: client.protocolVersion,
      clientMode: client.clientMode,
      controlState: client.clientMode === "OBSERVER"
        ? "OBSERVER"
        : leaseId
          ? "CONTROLLER"
          : "AVAILABLE",
      requestId: client.requestId
    });
    if (
      leaseId &&
      ![...managed.socketClients.values()].some((current) =>
        current.leaseId === leaseId &&
        current.userId === client.userId &&
        current.pageClientId === client.pageClientId
      )
    ) {
      const active = await this.options.store.getActivePaneCliTerminalControlLease(managed.sessionId);
      if (active && active.leaseId === leaseId && this.leaseBelongsToClient(active, client)) {
        try {
          await this.options.store.updatePaneCliTerminalControlLease(active.leaseId, {
            expectedStatus: "ACTIVE",
            ttlSeconds: cliTerminalControlReconnectGraceSeconds
          });
          this.reportTelemetry(managed, "RECONNECT_GRACE_STARTED", "INFO", "RECONNECT_GRACE", {
            protocolVersion: client.protocolVersion,
            clientMode: client.clientMode,
            controlState: "CONTROLLER",
            requestId: client.requestId
          });
        } catch {
          // A concurrent release or takeover already settled authority.
        }
      }
    }
  }

  private async handleClientMessage(
    managed: ManagedCliSession,
    socket: WebSocket,
    client: CliTerminalSocketContext,
    raw: WebSocket.RawData
  ): Promise<void> {
    if (client.detached || client.inputPersistenceFailed) return;
    if (managed.closed) {
      this.send(socket, { type: "error", code: "CLI_SESSION_CLOSED", message: "CLI session is closed." });
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(parseSocketData(raw));
    } catch {
      this.send(socket, { type: "error", code: "BAD_MESSAGE", message: "WebSocket message must be valid JSON." });
      return;
    }
    const parsed = paneCliWebSocketClientMessageSchema.safeParse(payload);
    if (!parsed.success) {
      this.send(socket, { type: "error", code: "BAD_MESSAGE", message: "WebSocket message failed schema validation." });
      return;
    }
    if (parsed.data.type === "ping") {
      this.send(socket, { type: "pong" });
      return;
    }
    if (
      parsed.data.type === "control_upgrade" ||
      parsed.data.type === "control_request" ||
      parsed.data.type === "control_takeover" ||
      parsed.data.type === "control_heartbeat" ||
      parsed.data.type === "control_release"
    ) {
      await this.handleControlMessage(managed, socket, client, parsed.data);
      return;
    }
    if (parsed.data.type === "input") {
      const message = parsed.data;
      if (!await this.authorizeHostMutation(managed, socket, client, message.leaseId, "input")) return;
      const sanitizedInput = sanitizeCliTerminalInput(managed.runtimeId, message.data);
      const terminalData = message.display === "hidden" ? dropStaleCliColorReplies(sanitizedInput, managed.colorQueryAtMs, Date.now()) : sanitizedInput;
      if (!terminalData) return;
      if (message.display !== "hidden" && managed.purpose === "NORMAL") client.onOperatorInput?.(managed.paneId, terminalData);
      const receivedAtMs = Date.now();
      const diagnosticSinceMs = receivedAtMs - 1000;
      const hiddenInput = message.display === "hidden";
      // eslint-disable-next-line no-control-regex -- Ctrl-C and Escape are the keys that supersede a schedule
      const supersedesSchedule = managed.purpose === "NORMAL" && /[\r\n\x03\x1b]/.test(terminalData);
      const byteLength = Buffer.byteLength(terminalData, "utf8");
      const deferPersistence = managed.purpose === "NORMAL" && !supersedesSchedule && !message.turnMarker &&
        byteLength <= cliInputPersistenceMaxBytes;
      const pendingInputs = managed.pendingInputPersistence ?? (managed.pendingInputPersistence = []);
      if (deferPersistence) {
        // Keep normal typing independent of storage latency, but bound the
        // accepted input waiting to be saved if storage stalls.
        while (pendingInputs.length > 0 && (
          pendingInputs.length >= cliInputPersistenceMaxFrames ||
          pendingInputs.reduce((bytes, pending) => bytes + pending.byteLength, 0) + byteLength > cliInputPersistenceMaxBytes
        )) {
          await pendingInputs[0]!.completion;
          if (client.inputPersistenceFailed) return;
          if (!await this.authorizeHostMutation(managed, socket, client, message.leaseId, "input")) return;
        }
      } else {
        const waitedForInput = pendingInputs.length > 0;
        await Promise.all(pendingInputs.map((pending) => pending.completion));
        if (client.inputPersistenceFailed) return;
        if (waitedForInput && !await this.authorizeHostMutation(managed, socket, client, message.leaseId, "input")) return;
      }
      const outputPersistence = this.flushHostOutput(managed);
      if (deferPersistence) {
        void outputPersistence.catch(() => this.failInputPersistence(socket, client));
      } else {
        await outputPersistence;
      }
      const writeInput = () => this.withFreshHostAttachment(managed, () =>
        this.hostForRuntime(managed.runtimeId, managed.sessionId).input(
          managed.identity,
          managed.attachmentId,
          terminalData,
          message.display
        )
      );
      // Only authorized operator submissions/stops supersede queued controls.
      // Run the actual native write in the same critical section as invalidation.
      const inputResult = supersedesSchedule && this.options.withOperatorMutation
        ? await this.options.withOperatorMutation(managed.paneId, writeInput)
        : await writeInput();
      const markerAtMs = inputResult?.acceptedAtMs ?? receivedAtMs;
      if (managed.purpose === "NORMAL" && message.turnMarker && inputResult?.accepted !== false) {
        this.pruneTurnMarkers(managed);
        managed.turnMarkers.set(message.turnMarker, {
          markerAtMs,
          turnId: null,
          expiresAtMs: markerAtMs + cliTurnMarkerTtlMs
        });
        if (findCliRunLifecycleAdapter(managed.runtimeId)?.tracksRunStarts) {
          await this.options.store.createCodexCliTurnMarker({
            sessionId: managed.sessionId,
            roomId: managed.roomId,
            paneId: managed.paneId,
            clientTurnMarker: message.turnMarker,
            submittedAt: new Date(markerAtMs).toISOString()
          });
        }
        this.scheduleCodexThreadBind(managed, diagnosticSinceMs);
      }
      if (!hiddenInput && managed.purpose !== "LOGIN") {
        if (deferPersistence) {
          // Capture the output preceding this input now. Draining the entire
          // output queue later could move subsequent output ahead of it.
          const flushThrough = managed.hostOutputQueue.at(-1);
          const transcriptPersistence = this.enqueuePersistence(managed, async () => {
            if (flushThrough) await this.persistHostOutputThrough(managed, flushThrough);
            await this.appendTranscriptNow(managed, "stdin", terminalData, "req:cli-terminal");
          }, managed.persistQueue, false);
          this.trackInputPersistence(managed, socket, client, byteLength, [outputPersistence, transcriptPersistence]);
        } else {
          await this.appendTranscript(managed, "stdin", terminalData);
        }
        if (/[\r\n]/.test(terminalData)) this.options.onTaskInput?.(managed.paneId);
      } else if (deferPersistence) {
        this.trackInputPersistence(managed, socket, client, byteLength, [outputPersistence]);
      }
      if (!hiddenInput && managed.purpose !== "LOGIN" && terminalData.trim()) {
        this.scheduleCodexNullAgentMessageCheck(managed, diagnosticSinceMs, terminalData);
        this.scheduleCodexThreadBind(managed, diagnosticSinceMs);
      }
      return;
    }
    if (parsed.data.type === "resize") {
      const message = parsed.data;
      if (!await this.authorizeHostMutation(managed, socket, client, message.leaseId, "resize")) return;
      const geometryChanged = !managed.roomScreenGeometryKnown || managed.roomScreenCols !== message.cols || managed.roomScreenRows !== message.rows;
      if (!managed.codexModelControlGeometry && !geometryChanged && message.force) {
        const nudgeCols = message.cols > 10 ? message.cols - 1 : message.cols + 1;
        await this.withFreshHostAttachment(managed, () =>
          this.hostForRuntime(managed.runtimeId, managed.sessionId).resize(
            managed.identity,
            managed.attachmentId,
            nudgeCols,
            message.rows
          )
        ).catch(() => null);
        await new Promise((resolve) => setTimeout(resolve, 35));
      }
      await this.withFreshHostAttachment(managed, () =>
        this.hostForRuntime(managed.runtimeId, managed.sessionId).resize(
          managed.identity,
          managed.attachmentId,
          managed.codexModelControlGeometry ? Math.max(100, message.cols) : message.cols,
          managed.codexModelControlGeometry ? Math.max(30, message.rows) : message.rows
        )
      );
      managed.roomScreenCols = message.cols;
      managed.roomScreenRows = message.rows;
      managed.roomScreenGeometryKnown = true;
      if (managed.purpose === "NORMAL" && geometryChanged) {
        const geometry = { generationId: managed.generationId, cols: message.cols, rows: message.rows };
        managed.roomScreenGeometryQueue = managed.roomScreenGeometryQueue.catch(() => undefined)
          .then(() => this.options.store.updatePaneCliTerminalGeometry(managed.sessionId, geometry));
        await managed.roomScreenGeometryQueue;
      }
      return;
    }
    if (!await this.authorizeHostMutation(managed, socket, client, parsed.data.leaseId, "interrupt")) return;
    const pendingInputs = managed.pendingInputPersistence ?? [];
    const waitedForInput = pendingInputs.length > 0;
    await Promise.all(pendingInputs.map((pending) => pending.completion));
    if (client.inputPersistenceFailed) return;
    if (waitedForInput && !await this.authorizeHostMutation(managed, socket, client, parsed.data.leaseId, "interrupt")) return;
    await this.flushHostOutput(managed);
    if (managed.purpose === "LOGIN") {
      await this.failLoginSession(managed.sessionId, "CANCELLED", managed, true);
      return;
    }
    const stop = async () => {
      await this.appendTranscript(managed, "system", "Interrupt requested from terminal WebSocket.");
      notePaneEndIntent(managed.paneId, { actor: "OPERATOR_UI" });
      try {
        await this.terminateManagedHostSession(managed);
      } catch (error) {
        if (!cliHostSessionUnavailable(error)) throw error;
        await this.closeUnavailableHostSession(managed);
      }
    };
    if (this.options.withOperatorMutation) await this.options.withOperatorMutation(managed.paneId, stop);
    else await stop();
  }

  private failInputPersistence(socket: WebSocket, client: CliTerminalSocketContext): void {
    if (client.inputPersistenceFailed) return;
    client.inputPersistenceFailed = true;
    // Storage errors can contain input or SQL parameters; never send them to
    // the terminal. A failed writer cannot keep accepting unsaved input.
    this.closeWithError(socket, new Error("CLI terminal input could not be saved. Reconnect before sending more input."));
  }

  private trackInputPersistence(
    managed: ManagedCliSession,
    socket: WebSocket,
    client: CliTerminalSocketContext,
    byteLength: number,
    operations: Promise<void>[]
  ): void {
    const pendingInputs = managed.pendingInputPersistence;
    const pending = { byteLength, completion: Promise.resolve() };
    pendingInputs.push(pending);
    pending.completion = Promise.all(operations.map((operation) =>
      operation.catch(() => this.failInputPersistence(socket, client))
    )).then(() => {
      pendingInputs.splice(pendingInputs.indexOf(pending), 1);
    });
  }

  private async withFreshHostAttachment<T>(managed: ManagedCliSession, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof CliHostError) || error.code !== "CLI_HOST_ATTACHMENT_NOT_FOUND") throw error;
      await this.recoverHostAttachment(managed);
      return operation();
    }
  }

  private async recoverHostAttachment(managed: ManagedCliSession): Promise<void> {
    if (managed.attachmentRecovery) return managed.attachmentRecovery;
    const recovery = this.replaceHostAttachment(managed);
    managed.attachmentRecovery = recovery;
    try {
      await recovery;
    } finally {
      if (managed.attachmentRecovery === recovery) managed.attachmentRecovery = null;
    }
  }

  private async replaceHostAttachment(managed: ManagedCliSession): Promise<void> {
    if (managed.closed) throw new SpaceConflictError(`CLI session ${managed.sessionId} closed before its attachment could recover.`);
    const host = this.hostForRuntime(managed.runtimeId, managed.sessionId);
    await this.flushHostOutput(managed);
    await host.detach(managed.identity, managed.attachmentId).catch(() => false);
    const inspected = await host.inspect(managed.identity);
    if (!inspected || inspected.status !== "RUNNING") {
      throw new SpaceNotFoundError(`Running CLI host session ${managed.sessionId} was not found during attachment recovery.`);
    }

    managed.transportReady = false;
    const pendingHostEvents: CliHostEvent[] = [];
    const listener: CliHostEventListener = (event) => {
      if (!managed.transportReady) pendingHostEvents.push(event);
      else this.handleHostEvent(managed, event);
    };
    const afterSequence = await this.options.store.getPaneCliHostOutputCursor(managed.sessionId, inspected.generationId);
    let replayContinuity: ManagedCliSessionAttach["replayContinuity"] = "COMPLETE";
    let attached: CliHostAttachResult;
    try {
      attached = await host.attach({ identity: managed.identity, afterSequence }, listener);
    } catch (error) {
      if (!(error instanceof CliHostError) || error.code !== "CLI_HOST_REPLAY_GAP") throw error;
      replayContinuity = "TRUNCATED";
      attached = await host.attach(
        { identity: managed.identity, afterSequence: Math.max(-1, inspected.nextOutputSequence - 1) },
        listener
      );
    }
    if (managed.closed) {
      await host.detach(managed.identity, attached.attachmentId).catch(() => false);
      throw new SpaceConflictError(`CLI session ${managed.sessionId} closed during attachment recovery.`);
    }

    const generationChanged = managed.generationId !== attached.session.generationId;
    managed.identity = {
      cliSessionId: attached.session.cliSessionId,
      paneId: attached.session.paneId,
      roomId: attached.session.roomId,
      runtimeId: attached.session.runtimeId,
      codexThreadId: attached.session.codexThreadId,
      modelId: attached.session.modelId,
      reasoningEffort: attached.session.reasoningEffort
    };
    managed.attachmentId = attached.attachmentId;
    managed.generationId = attached.session.generationId;
    if (generationChanged) {
      this.clearQwenAuthBootstrap(managed);
      managed.qwenAuthBootstrapSent = false;
      managed.controlOutput = "";
    }
    managed.detached = false;
    managed.transportReady = true;
    this.sessions.set(managed.sessionId, managed);
    for (const event of [...attached.replay, ...pendingHostEvents]) this.handleHostEvent(managed, event);
    await this.flushHostOutput(managed);
    this.broadcast(managed, {
      type: "status",
      status: "RUNNING",
      statusReason: "CLI terminal attachment recovered without restarting the process.",
      replayContinuity
    });
  }

  private serialize(message: PaneCliWebSocketServerMessage): string[] {
    if (message.type === "output" && message.data.length > 0) {
      return chunkTerminalOutput(message.data).map((chunk) =>
        JSON.stringify(paneCliWebSocketServerMessageSchema.parse({ ...message, data: chunk }))
      );
    }
    return [JSON.stringify(paneCliWebSocketServerMessageSchema.parse(message))];
  }

  private sendSerialized(socket: WebSocket, frames: readonly string[]): void {
    if (!socketIsOpen(socket)) return;
    for (const frame of frames) socket.send(frame);
  }

  private send(socket: WebSocket, message: PaneCliWebSocketServerMessage) {
    this.sendSerialized(socket, this.serialize(message));
  }

  private broadcast(managed: ManagedCliSession, message: PaneCliWebSocketServerMessage) {
    const frames = this.serialize(message);
    for (const socket of managed.sockets) {
      const replayBuffer = managed.socketReplayBuffers.get(socket);
      if (replayBuffer) replayBuffer.push(...frames);
      else this.sendSerialized(socket, frames);
    }
  }

  private async replayTranscript(
    managed: ManagedCliSession,
    socket: WebSocket,
    transcriptSeed?: readonly PaneCliTranscriptChunk[]
  ): Promise<void> {
    const needsInitialFlush = Boolean(managed.pendingHostOutput || managed.hostOutputQueue?.length);
    const initialFlush = this.flushHostOutput(managed);
    const replayPrerequisite = needsInitialFlush ? initialFlush : managed.persistQueue;
    const transcriptReplay = this.enqueuePersistence(managed, async () => {
      const transcript = transcriptSeed ?? await this.options.store.listPaneCliTranscriptChunks(managed.sessionId);
      // A CLI sets mouse/alt-screen modes once at start; a tail without that output restores them first (nous_msg:8cc047a3abc64287982d92d5).
      // The persisted state at the tail's start survives an API restart; the live tracker is the fallback.
      const firstSequence = transcript[0]?.sequence ?? 0;
      const openModes = firstSequence > 0
        ? (await this.options.store.getPaneCliTerminalModes(managed.sessionId, firstSequence)) || terminalModePreamble(managed.terminalModes)
        : "";
      if (openModes) this.sendSerialized(socket, this.serialize({ type: "output", stream: "stdout", data: openModes }));
      let framesSinceYield = 0;
      let replayPendingTail = "";
      for (const chunk of transcript) {
        if (chunk.stream !== "stdout" && chunk.stream !== "stderr") continue;
        if (!chunk.content) continue;
        const raw = replayPendingTail ? `${replayPendingTail}${chunk.content}` : chunk.content;
        const { visible: content, held } = splitUploadPathOutput(raw);
        replayPendingTail = held;
        if (!content) continue;
        const frames = this.serialize({ type: "output", stream: chunk.stream, data: content });
        this.sendSerialized(socket, frames);
        framesSinceYield += frames.length;
        if (framesSinceYield >= terminalReplayFramesPerYield) {
          framesSinceYield = 0;
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }
      if (replayPendingTail) {
        const frames = this.serialize({ type: "output", stream: "stdout", data: maskUploadPaths(replayPendingTail) });
        this.sendSerialized(socket, frames);
      }
    }, replayPrerequisite, false);
    await transcriptReplay;
    const replayBuffer = managed.socketReplayBuffers.get(socket) ?? [];
    managed.socketReplayBuffers.delete(socket);
    this.sendSerialized(socket, replayBuffer);
  }

  private closeWithError(socket: WebSocket, error: unknown,
    origin?: { sessionId: string; paneId: string; log?: { warn(fields: Record<string, unknown>, message: string): void } }) {
    // 18/12 12:14: a browser that failed to reattach (token expired after an API restart) still shows the pane.
    if (origin && (this.sessions.get(origin.sessionId)?.sockets.size ?? 0) === 0) this.lastClientDetachAt.set(origin.sessionId, Date.now());
    // 18/12: each message already queued on a failed socket failed again (11 log lines in 11 ms, one socket); report once, while it is open.
    if (!socketIsOpen(socket)) return;
    const message = error instanceof Error ? error.message : "CLI terminal attach failed.";
    // Until 2026-10-21 these reached only the socket. Ids, the error's code and its message: never input, transcript or screen text.
    const code = (error as { code?: unknown } | null)?.code;
    origin?.log?.warn({ event: "cli_terminal.attach_failed", sessionId: origin.sessionId, paneId: origin.paneId,
      code: typeof code === "string" ? code.slice(0, 64) : null, message: redactMemoryText(message).slice(0, 200) }, "CLI terminal attach failed.");
    this.send(socket, { type: "error", code: "CLI_TERMINAL_ATTACH_FAILED", message });
    if (socketIsOpen(socket)) {
      socket.close(1008, "CLI terminal unavailable");
    }
  }

  private async appendTranscript(
    managed: ManagedCliSession,
    stream: "stdin" | "stdout" | "stderr" | "system",
    content: string,
    traceId = "req:cli-terminal"
  ): Promise<void> {
    if (managed.purpose === "LOGIN") return;
    return this.enqueuePersistence(managed, () => this.appendTranscriptNow(managed, stream, content, traceId));
  }

  private async appendTranscriptNow(
    managed: ManagedCliSession,
    stream: "stdin" | "stdout" | "stderr" | "system",
    content: string,
    traceId: string
  ): Promise<void> {
    if (managed.purpose === "LOGIN") return;
    for (const chunk of chunkTerminalOutput(content)) {
      const redacted = redactMemoryText(chunk);
      if (!redacted) continue;
      const sequence = managed.nextTranscriptSequence;
      const input = { sessionId: managed.sessionId, paneId: managed.paneId, roomId: managed.roomId, stream, content: redacted,
        byteLength: Buffer.byteLength(redacted, "utf8") };
      try {
        await this.options.store.appendPaneCliTranscriptChunk({ ...input, sequence }, traceId);
        managed.nextTranscriptSequence = sequence + 1;
      } catch (error) {
        // A detaching transport's last host-output flush (numbered by the DB) can take the sequence this attachment
        // cached from its transcript read (stable 2026-10-21): continue after the newest chunk instead of failing the attach.
        const taken = error as { code?: unknown; constraint?: unknown } | null;
        if (taken?.code !== "23505" || taken.constraint !== "idx_pane_cli_transcript_chunks_session_sequence") throw error;
        managed.nextTranscriptSequence = (await this.options.store.appendPaneCliTranscriptChunkAtNextSequence(input, traceId)).sequence + 1;
      }
    }
  }

  private bufferHostOutput(managed: ManagedCliSession, event: Extract<CliHostEvent, { type: "output" }>): void {
    if (managed.purpose === "LOGIN") return;
    const content = redactMemoryText(event.data) || "[redacted CLI host output]";
    const byteLength = Buffer.byteLength(content, "utf8");
    const pending = managed.pendingHostOutput;
    if (
      pending &&
      (
        pending.generationId !== event.generationId ||
        pending.stream !== event.stream ||
        pending.byteLength + byteLength > cliHostOutputBatchMaxBytes
      )
    ) {
      void this.flushHostOutput(managed).catch(() => undefined);
    }

    if (managed.pendingHostOutput) {
      managed.pendingHostOutput.content += content;
      managed.pendingHostOutput.byteLength += byteLength;
      managed.pendingHostOutput.outputSequence = event.sequence;
    } else {
      managed.pendingHostOutput = {
        generationId: event.generationId,
        outputSequence: event.sequence,
        stream: event.stream,
        content,
        byteLength
      };
    }

    if (managed.pendingHostOutput.byteLength >= cliHostOutputBatchMaxBytes) {
      void this.flushHostOutput(managed).catch(() => undefined);
      return;
    }
    if (managed.hostOutputFlushTimer === null) {
      managed.hostOutputFlushTimer = setTimeout(() => {
        void this.flushHostOutput(managed).catch(() => undefined);
      }, cliHostOutputBatchDelayMs);
    }
  }

  private flushHostOutput(managed: ManagedCliSession): Promise<void> {
    if (managed.purpose === "LOGIN") {
      if (managed.hostOutputFlushTimer !== null) clearTimeout(managed.hostOutputFlushTimer);
      managed.hostOutputFlushTimer = null;
      managed.pendingHostOutput = null;
      managed.hostOutputQueue.length = 0;
      return Promise.resolve();
    }
    if (managed.hostOutputFlushTimer !== null) {
      clearTimeout(managed.hostOutputFlushTimer);
      managed.hostOutputFlushTimer = null;
    }
    const pending = managed.pendingHostOutput;
    const hostOutputQueue = managed.hostOutputQueue ?? (managed.hostOutputQueue = []);
    if (pending) {
      managed.pendingHostOutput = null;
      hostOutputQueue.push(pending);
    }
    const flushThrough = hostOutputQueue.at(-1);
    if (!flushThrough && !managed.owedTaskPreview) return Promise.resolve();
    const waiting = managed.waitingHostOutputWrite;
    if (waiting && waiting.tail === managed.persistQueue) {
      waiting.through = flushThrough ?? waiting.through;
      return waiting.result;
    }
    const write = { through: flushThrough, tail: managed.persistQueue, result: Promise.resolve() };
    write.result = this.enqueuePersistence(managed, () => {
      if (managed.waitingHostOutputWrite === write) managed.waitingHostOutputWrite = null;
      return this.persistHostOutputThrough(managed, write.through);
    }, managed.persistQueue, false);
    write.tail = managed.persistQueue;
    managed.waitingHostOutputWrite = write;
    return write.result;
  }

  /** Writes the queue's batches through `flushThrough` (none when it is gone or absent) and the task preview when due. */
  private async persistHostOutputThrough(
    managed: ManagedCliSession,
    flushThrough: CliHostOutputBatch | undefined
  ): Promise<void> {
    const hostOutputQueue = managed.hostOutputQueue ?? (managed.hostOutputQueue = []);
    let end = flushThrough ? hostOutputQueue.indexOf(flushThrough) + 1 : 0;
    do {
      let count = 0;
      for (let bytes = 0; count < end; count += 1) {
        bytes += hostOutputQueue[count]!.byteLength;
        if (count > 0 && bytes > cliHostOutputTransactionMaxBytes) break;
      }
      const inputs = hostOutputQueue.slice(0, count).map((queued) => {
        const content = redactMemoryText(queued.content);
        return { sessionId: managed.sessionId, paneId: managed.paneId, roomId: managed.roomId, generationId: queued.generationId,
          outputSequence: queued.outputSequence, stream: queued.stream, content, byteLength: Buffer.byteLength(content, "utf8") };
      });
      managed.owedTaskPreview = inputs.findLast((input) => /\S/.test(input.content)) ?? managed.owedTaskPreview;
      const preview = this.dueTaskPreview(managed);
      if (!count && !preview) return;
      const sequence = await this.options.store.appendPaneCliHostOutputChunks(inputs, preview, "req:cli-host-output");
      if (preview) {
        managed.taskPreviewAtMs = Date.now();
        if (managed.owedTaskPreview === preview) managed.owedTaskPreview = null;
      }
      managed.nextTranscriptSequence = Math.max(managed.nextTranscriptSequence, sequence + 1);
      hostOutputQueue.splice(0, count);
      end -= count;
    } while (end > 0);
  }

  /** The owed preview once its 2 s have passed or the session ends; otherwise a timer writes it then. */
  private dueTaskPreview(managed: ManagedCliSession): CreatePaneCliHostOutputInput | null {
    const owed = managed.owedTaskPreview;
    if (!owed) return null;
    const wait = (managed.taskPreviewAtMs ?? 0) + cliTaskPreviewIntervalMs - Date.now();
    if (wait <= 0 || managed.closed || managed.detached) return owed;
    managed.taskPreviewTimer ??= setTimeout(() => {
      managed.taskPreviewTimer = null;
      // A newer attachment of the session owns its preview now: this one's older text must not replace the newer's.
      if ((this.sessions.get(managed.sessionId) ?? managed) !== managed) managed.owedTaskPreview = null;
      void this.flushHostOutput(managed).catch(() => undefined);
    }, wait);
    return null;
  }

  private enqueuePersistence(
    managed: ManagedCliSession,
    operation: () => Promise<unknown>,
    prerequisite: Promise<unknown> = managed.persistQueue,
    drainHostOutput = true
  ): Promise<void> {
    const next = prerequisite.then(async () => {
      if (drainHostOutput) {
        const flushThrough = managed.hostOutputQueue?.at(-1);
        if (flushThrough) await this.persistHostOutputThrough(managed, flushThrough);
      }
      await operation();
    });
    managed.persistQueue = next.catch(() => undefined);
    return next;
  }

  private emitHostOutput(
    managed: ManagedCliSession,
    event: Extract<CliHostEvent, { type: "output" }>,
    data: string
  ): void {
    if (!data) return;
    managed.terminalModes = trackTerminalModes(managed.terminalModes, data);
    managed.controlOutput = `${managed.controlOutput}${data}`.slice(-16_000);
    managed.controlOutputRevision += 1;
    // 14/11 10:24 UTC: an attach replayed ~40k chunks of a Gemini pane, each re-scanning all 16 kB, and held the API loop 2.55 s.
    // A marker arrives in the newest output, so its tail (1 kB for one split across chunks) gates the full check.
    if (!managed.inputReady && !managed.composerSeen) {
      managed.composerSeen = cliComposerReady(managed.runtimeId, managed.controlOutput.slice(-(data.length + 1024))) === true
        && cliComposerReady(managed.runtimeId, managed.controlOutput) === true;
    }
    if (cliColorQuery.test(data)) managed.colorQueryAtMs = Date.now();
    this.scheduleQwenAuthBootstrap(managed);
    if (!managed.codexModelControlReady && isCodexDirectParityRuntime(managed.runtimeId)) {
      managed.startupOutput = `${managed.startupOutput}${data}`.slice(-16_000);
    }
    this.broadcast(managed, { type: "output", stream: event.stream, data });
    this.bufferHostOutput(managed, { ...event, data });
  }

  private flushHeldHostOutput(managed: ManagedCliSession): void {
    if (managed.pendingHiddenTailTimer !== null) {
      clearTimeout(managed.pendingHiddenTailTimer);
      managed.pendingHiddenTailTimer = null;
    }
    const tail = managed.pendingHiddenTail;
    const event = managed.pendingHiddenTailEvent;
    managed.pendingHiddenTail = "";
    managed.pendingHiddenTailEvent = null;
    if (tail && event) this.emitHostOutput(managed, event, maskUploadPaths(tail));
  }

  private handleHostEvent(managed: ManagedCliSession, event: CliHostEvent): void {
    if (managed.closed) return;
    if (event.type === "output") {
      if (managed.pendingHiddenTailTimer !== null) {
        clearTimeout(managed.pendingHiddenTailTimer);
        managed.pendingHiddenTailTimer = null;
      }
      const raw = managed.pendingHiddenTail ? `${managed.pendingHiddenTail}${event.data}` : event.data;
      managed.pendingHiddenTail = "";
      managed.pendingHiddenTailEvent = null;
      // Upload paths are masked in place; bytes are never removed or dropped
      // because TUIs with relative cursor rendering corrupt otherwise.
      const { visible, held } = splitUploadPathOutput(raw);
      if (held) {
        managed.pendingHiddenTail = held;
        managed.pendingHiddenTailEvent = event;
        managed.pendingHiddenTailTimer = setTimeout(() => {
          if (!managed.closed) this.flushHeldHostOutput(managed);
        }, CLI_UPLOAD_PATH_HOLD_MS);
      }
      this.emitHostOutput(managed, event, visible);
      return;
    }
    this.flushHeldHostOutput(managed);
    if (managed.purpose === "LOGIN") {
      if (event.status === "EXITED" && event.exitCode === 0) {
        this.handleSuccessfulLoginExit(managed);
      } else {
        void this.failLoginSession(managed.sessionId, "PROVIDER_FAILURE", managed, false).catch(() => undefined);
      }
      return;
    }
    managed.closed = true;
    this.sessions.delete(managed.sessionId);
    managed.controlOutput = "";
    managed.startupOutput = "";
    void this.flushHostOutput(managed).catch(() => undefined);
    const persisted = this.enqueuePersistence(managed, async () => {
      await this.options.store.updatePaneCliSession(
        managed.sessionId,
        {
          status: event.status,
          statusReason: managed.stopReason ?? event.statusReason,
          exitCode: event.exitCode,
          isActive: false,
          endedAt: nowIso()
        },
        "req:cli-host-status"
      );
      await this.appendTranscriptNow(managed, "system", event.statusReason, "req:cli-host-status");
    });
    void persisted.catch(() => undefined);
    this.broadcastExit(managed, {
      type: "status",
      status: event.status,
      statusReason: event.statusReason,
      exitCode: event.exitCode
    });
  }

  private closeManagedLoginSession(managed: ManagedCliSession): boolean {
    if (managed.closed) return false;
    managed.closed = true;
    this.clearLoginTimeout(managed.sessionId);
    this.clearLoginObservation(managed.sessionId);
    this.clearQwenAuthBootstrap(managed);
    if (this.sessions.get(managed.sessionId) === managed) this.sessions.delete(managed.sessionId);
    managed.controlOutput = "";
    managed.startupOutput = "";
    managed.pendingHostOutput = null;
    managed.hostOutputQueue.length = 0;
    if (managed.hostOutputFlushTimer !== null) clearTimeout(managed.hostOutputFlushTimer);
    managed.hostOutputFlushTimer = null;
    return true;
  }

  private handleSuccessfulLoginExit(managed: ManagedCliSession): void {
    if (!this.closeManagedLoginSession(managed)) return;
    const persisted = (async () => {
      await this.options.store.updatePaneCliSession(
        managed.sessionId,
        {
          status: "EXITED",
          statusReason: "CLI login completed; verifying credentials.",
          exitCode: 0,
          isActive: false,
          endedAt: nowIso()
        },
        "req:cli-login-verification"
      );
      const loginSession = await this.options.store.getPaneCliSession(managed.sessionId);
      if (!loginSession || !this.options.onLoginSucceeded) {
        throw new Error("CLI login completion handler is unavailable.");
      }
      const sessionId = await this.options.onLoginSucceeded(loginSession);
      this.broadcast(managed, { type: "session_replaced", sessionId });
    })();
    void persisted.catch(async () => {
      try {
        await this.options.store.updatePaneCliSession(
          managed.sessionId,
          {
            status: "ERROR",
            statusReason: "CLI login completed, but its credential smoke could not be verified.",
            isActive: false
          },
          "req:cli-login-verification"
        );
      } catch {
        // The fixed client-facing error below remains safe even if status persistence is unavailable.
      }
      this.broadcast(managed, {
        type: "status",
        status: "ERROR",
        statusReason: "CLI login completed, but its credential smoke could not be verified.",
        exitCode: null
      });
    });
  }

  private async reconcileClosedLoginHostSession(
    session: PaneCliSession,
    hostSession: CliHostSessionSummary,
    socket?: WebSocket
  ): Promise<void> {
    this.clearLoginTimeout(session.sessionId);
    const completedSuccessfully = hostSession.status === "EXITED" && hostSession.exitCode === 0;
    if (completedSuccessfully) {
      await this.options.store.updatePaneCliSession(
        session.sessionId,
        {
          status: "EXITED",
          statusReason: "CLI login completed; verifying credentials after terminal reconnect.",
          exitCode: 0,
          isActive: false,
          endedAt: hostSession.endedAt ?? nowIso()
        },
        "req:cli-login-verification"
      );
      try {
        if (!this.options.onLoginSucceeded) throw new Error("CLI login completion handler is unavailable.");
        const normalSessionId = await this.options.onLoginSucceeded(session);
        if (socket) this.send(socket, { type: "session_replaced", sessionId: normalSessionId });
        return;
      } catch {
        await this.options.store.updatePaneCliSession(
          session.sessionId,
          {
            status: "ERROR",
            statusReason: "CLI login completed, but its credential smoke could not be verified.",
            isActive: false
          },
          "req:cli-login-verification"
        );
        if (socket) {
          this.send(socket, {
            type: "status",
            status: "ERROR",
            statusReason: "CLI login completed, but its credential smoke could not be verified.",
            exitCode: null
          });
        }
        return;
      }
    }

    const statusReason = session.runtimeId === "cli:kimi"
      ? "Kimi Code OAuth is stored, but functional subscription access could not be verified. Check subscription entitlement and retry in this pane."
      : "CLI login did not complete. Retry login in this pane.";
    await this.options.store.updatePaneCliSession(
      session.sessionId,
      {
        status: "ERROR",
        statusReason,
        exitCode: null,
        isActive: false,
        endedAt: hostSession.endedAt ?? nowIso()
      },
      "req:cli-login-lifecycle"
    );
    await this.options.onLoginFailed?.(session, "PROVIDER_FAILURE");
    if (socket) {
      this.send(socket, { type: "status", status: "ERROR", statusReason, exitCode: null });
    }
  }

  private async persistClosedNormalHostSession(
    session: PaneCliSession,
    hostSession: CliHostSessionSummary
  ): Promise<PaneCliSession> {
    return this.options.store.updatePaneCliSession(
      session.sessionId,
      {
        status: hostSession.status,
        statusReason: hostSession.statusReason ?? "CLI process exited.",
        exitCode: hostSession.exitCode,
        isActive: false,
        endedAt: hostSession.endedAt ?? nowIso()
      },
      "req:cli-host-status-reconcile"
    );
  }

  private async failLoginSession(
    sessionId: string,
    outcome: "CANCELLED" | "TIMEOUT" | "PROVIDER_FAILURE",
    managed: ManagedCliSession | null,
    terminateHost: boolean
  ): Promise<boolean> {
    if (managed && !this.closeManagedLoginSession(managed)) return false;
    this.clearLoginTimeout(sessionId);
    this.clearLoginObservation(sessionId);
    const session = await this.options.store.getPaneCliSession(sessionId);
    if (!session || session.purpose !== "LOGIN" || !session.isActive) return false;

    let terminated = false;
    if (terminateHost) {
      try {
        terminated = await this.hostForRuntime(session.runtimeId, session.sessionId).terminate(
          managed?.identity ?? await this.buildHostIdentity(session)
        );
      } catch (error) {
        if (!cliHostSessionUnavailable(error)) throw error;
      }
    }

    const statusReason = outcome === "CANCELLED"
      ? "CLI login cancelled by operator."
      : outcome === "TIMEOUT"
        ? "CLI login timed out after 15 minutes. Retry login in this pane."
        : session.runtimeId === "cli:kimi"
          ? "Kimi Code OAuth is stored, but functional subscription access could not be verified. Check subscription entitlement and retry in this pane."
          : "CLI login did not complete. Retry login in this pane.";
    const status = outcome === "CANCELLED" ? "EXITED" : "ERROR";
    await this.options.store.updatePaneCliSession(
      session.sessionId,
      {
        status,
        statusReason,
        exitCode: null,
        isActive: false,
        endedAt: nowIso()
      },
      "req:cli-login-lifecycle"
    );
    if (managed) {
      this.broadcast(managed, { type: "status", status, statusReason, exitCode: null });
    }
    await this.options.onLoginFailed?.(session, outcome);
    return terminated;
  }

  private async terminateManagedHostSession(managed: ManagedCliSession, traceId?: string): Promise<boolean> {
    const host = this.hostForRuntime(managed.runtimeId, managed.sessionId);
    const interrupted = await this.terminateHostSession(host, managed.identity, traceId);
    if (interrupted || managed.closed) return interrupted;

    const hostSession = await host.inspect(managed.identity);
    if (managed.closed) return interrupted;
    if (!hostSession) {
      await this.closeUnavailableHostSession(managed);
      return interrupted;
    }
    if (hostSession.status !== "RUNNING") {
      this.handleHostEvent(managed, {
        type: "status",
        status: hostSession.status,
        statusReason: hostSession.statusReason ?? "CLI process exited.",
        exitCode: hostSession.exitCode ?? (hostSession.status === "EXITED" ? 0 : 1),
        signal: hostSession.signal
      });
    }
    return interrupted;
  }

  private async terminateHostSession(host: CliHostGateway, identity: CliHostIdentity, traceId?: string): Promise<boolean> {
    // Someone asked for this stop, so its end is not a PROCESS_EXIT (pane-end-log.ts); a caller that noted itself first keeps its actor.
    notePaneEndIntent(identity.paneId, { traceId: traceId ?? "req:cli-terminate" });
    try {
      return await host.terminate(identity, traceId);
    } catch (error) {
      if (!(error instanceof CliHostError) || error.code !== "CLI_HOST_IDENTITY_MISMATCH") throw error;
      const hostSession = (await host.health()).sessions.find(
        (candidate) => candidate.cliSessionId === identity.cliSessionId
      );
      if (
        !hostSession ||
        hostSession.paneId !== identity.paneId ||
        hostSession.runtimeId !== identity.runtimeId ||
        hostSession.roomId === identity.roomId
      ) {
        throw error;
      }
      return host.terminate({
        cliSessionId: hostSession.cliSessionId,
        paneId: hostSession.paneId,
        roomId: hostSession.roomId,
        runtimeId: hostSession.runtimeId,
        codexThreadId: hostSession.codexThreadId,
        modelId: hostSession.modelId,
        reasoningEffort: hostSession.reasoningEffort
      }, traceId);
    }
  }

  private async closeUnavailableHostSession(managed: ManagedCliSession): Promise<void> {
    if (managed.closed) return;
    const statusReason = "CLI host session was unavailable when interrupt was requested.";
    managed.closed = true;
    if (this.sessions.get(managed.sessionId) === managed) this.sessions.delete(managed.sessionId);
    this.broadcastExit(managed, {
      type: "status",
      status: "EXITED",
      statusReason,
      exitCode: null
    });
    await this.flushHostOutput(managed);
    await this.enqueuePersistence(managed, async () => {
      await this.options.store.updatePaneCliSession(
        managed.sessionId,
        {
          status: "EXITED",
          statusReason,
          exitCode: null,
          isActive: false,
          endedAt: nowIso()
        },
        "req:cli-host-status"
      );
      await this.appendTranscriptNow(managed, "system", statusReason, "req:cli-host-status");
    });
  }

  private async detachTransport(managed: ManagedCliSession): Promise<void> {
    if (managed.detached) return;
    managed.detached = true;
    if (this.sessions.get(managed.sessionId) === managed) this.sessions.delete(managed.sessionId);
    await this.flushHostOutput(managed);
    try {
      await this.hostForRuntime(managed.runtimeId, managed.sessionId).detach(managed.identity, managed.attachmentId);
    } finally {
      managed.transportReady = false;
      await this.flushHostOutput(managed);
    }
  }

  private async waitForInputReady(managed: ManagedCliSession, waitForComposer: boolean | "question" = true, signal?: AbortSignal): Promise<void> {
    // 28/11 Nous Cloud box (Bob, "Do you trust this folder?"): an answer waited here for the composer its own question holds back, until the 8 s watchdog.
    if (waitForComposer === "question") return;
    if (managed.runtimeId === "cli:gemini" && !managed.inputReady) {
      const deadline = Date.now() + (this.options.startupReadyTimeoutMs ?? cliStartupReadyTimeoutMs);
      while (!managed.closed && Date.now() < deadline) {
        if (geminiInputReady(managed.startupOutput + managed.controlOutput)) {
          managed.inputReady = true;
          return;
        }
        await delay(25);
      }
      throw new SpaceConflictError("Gemini has not opened its native composer; no input was sent. Wait for sign-in and try again.");
    }
    if (waitForComposer && !managed.inputReady && cliComposerReady(managed.runtimeId, "") !== null) {
      const deadline = Date.now() + (this.options.startupReadyTimeoutMs ?? cliComposerReadyTimeoutMs);
      let screenReadAt = 0;
      const composerOpen = async () => {
        // After host loss only the new process's own output counts: the old footer let scheduled tasks reach a booting
        // Claude Code as early input, its Enter was dropped and the text stayed a draft (stable 2026-10-22/23).
        const saved = managed.restartedAfterHostLoss ? "" : managed.startupOutput;
        if (managed.composerSeen || cliComposerReady(managed.runtimeId, saved + managed.controlOutput)) return true;
        if (managed.restartedAfterHostLoss || Date.now() - screenReadAt < 1000) return false;
        screenReadAt = Date.now();
        // A CLI already idle when this attachment began never redraws its composer: read its saved screen.
        return Boolean(cliComposerReady(managed.runtimeId, (await this.observeRoomScreen(managed.sessionId).catch(() => null))?.text ?? ""));
      };
      while (!managed.closed && Date.now() < deadline) {
        signal?.throwIfAborted();
        if (await composerOpen()) {
          // The first frame shows the composer while the CLI is still mounting its input: Claude Code then keeps
          // typed text as "early input" and drops its Enter. Wait until the output has been quiet for 750 ms.
          const settleUntil = Math.min(deadline, Date.now() + cliComposerSettleMaxMs);
          let revision = managed.controlOutputRevision, quietSince = Date.now();
          while (!managed.closed && Date.now() < settleUntil && Date.now() - quietSince < cliComposerQuietMs) {
            await delay(50);
            if (managed.controlOutputRevision !== revision) { revision = managed.controlOutputRevision; quietSince = Date.now(); }
          }
          managed.inputReady = true;
          return;
        }
        await delay(50);
      }
      throw withHoldCode(new SpaceConflictError("The CLI has not opened its input yet (still starting, or waiting for sign-in or a question); no input was sent."), "PANE_NOT_READY");
    }
    if (managed.inputReady || !isCodexDirectParityRuntime(managed.runtimeId)) return;
    const timeoutMs = this.options.startupReadyTimeoutMs ?? cliStartupReadyTimeoutMs;
    if (timeoutMs <= 0) return;
    await this.waitForStableCodexReady(managed, timeoutMs);
  }

  private async waitForCodexModelControlReady(managed: ManagedCliSession): Promise<void> {
    if (managed.codexModelControlReady) return;
    await this.waitForStableCodexReady(
      managed,
      this.options.startupReadyTimeoutMs ?? cliStartupReadyTimeoutMs
    );
  }

  private async waitForStableCodexReady(managed: ManagedCliSession, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let readySinceMs: number | null = null;
    while (!managed.codexModelControlReady && !managed.closed && Date.now() < deadline) {
      const nowMs = Date.now();
      if (codexInputReady(managed.startupOutput)) {
        readySinceMs ??= nowMs;
        if (nowMs - readySinceMs >= codexInputReadySettleMs) {
          managed.inputReady = true;
          managed.codexModelControlReady = true;
          managed.startupOutput = "";
          return;
        }
      } else {
        readySinceMs = null;
      }
      await delay(Math.min(25, Math.max(1, deadline - nowMs)));
    }
    if (managed.codexModelControlReady) return;
    if (managed.closed) throw new SpaceConflictError(`CLI session ${managed.sessionId} closed before it became ready for input.`);
    throw new SpaceConflictError(`CLI session ${managed.sessionId} did not become ready for input before the startup timeout.`);
  }

  private codexControlWasRejected(output: string): boolean {
    return output.includes("Model selection is disabled") ||
      output.includes("Models are being updated") ||
      output.includes("Failed to save default model");
  }

  private async waitForCodexControlState(
    managed: ManagedCliSession,
    predicate: (output: string) => boolean,
    timeoutMessage: string
  ): Promise<void> {
    const deadline = Date.now() + (this.options.modelSelectionTimeoutMs ?? codexModelSelectionTimeoutMs);
    while (!managed.closed && Date.now() < deadline) {
      if (this.codexControlWasRejected(managed.controlOutput)) {
        throw withHoldCode(new SpaceConflictError("Codex rejected the requested pre-thread model settings."), "MODEL_REFUSED");
      }
      if (predicate(managed.controlOutput)) return;
      await delay(25);
    }
    if (managed.closed) throw new SpaceConflictError(`CLI session ${managed.sessionId} closed during model control.`);
    throw new SpaceConflictError(timeoutMessage);
  }

  private waitForCodexControlMenu(managed: ManagedCliSession, menuLabels: readonly string[]): Promise<void> {
    return this.waitForCodexControlState(
      managed,
      (output) => codexControlMenuHasTarget(output, menuLabels),
      "Codex did not display the expected pre-thread model menu."
    );
  }

  private waitForCodexControlOutputAfter(managed: ManagedCliSession, revision: number): Promise<void> {
    return this.waitForCodexControlState(
      managed,
      (output) => managed.controlOutputRevision > revision && output.length > 0,
      "Codex did not render terminal output after the /model command."
    );
  }

  private waitForCodexControlHighlight(managed: ManagedCliSession, targetLabels: readonly string[]): Promise<void> {
    return this.waitForCodexControlState(
      managed,
      (output) => codexControlMenuHighlightsTarget(output, targetLabels),
      "Codex did not highlight the requested pre-thread model setting."
    );
  }

  private waitForCodexModelChange(managed: ManagedCliSession, modelId: string, reasoningEffort: string): Promise<void> {
    const normalizedModelId = modelId.toLocaleLowerCase("en-US");
    const normalizedReasoningEffort = reasoningEffort.toLocaleLowerCase("en-US");
    return this.waitForCodexControlState(
      managed,
      (output) => {
        const normalized = codexControlRows(output).join(" ").toLocaleLowerCase("en-US");
        return normalized.includes("model changed")
          && normalized.includes(`${normalizedModelId} ${normalizedReasoningEffort}`);
      },
      "Codex did not confirm the requested pre-thread model settings."
    );
  }

  private pruneTurnMarkers(managed: ManagedCliSession) {
    const now = Date.now();
    for (const [marker, tracked] of managed.turnMarkers) {
      if (tracked.expiresAtMs <= now) managed.turnMarkers.delete(marker);
    }
  }

  private async buildHostIdentity(session: PaneCliSession): Promise<CliHostIdentity> {
    return {
      cliSessionId: session.sessionId,
      paneId: session.paneId,
      roomId: session.roomId,
      runtimeId: session.runtimeId,
      codexThreadId: session.codexThreadId,
      modelId: session.modelId,
      reasoningEffort: session.reasoningEffort
    };
  }

  private scheduleCodexNullAgentMessageCheck(managed: ManagedCliSession, sinceMs: number, inputText: string): void {
    if (!isCodexDirectParityRuntime(managed.runtimeId)) return;
    const trimmedInput = inputText.trim();
    if (trimmedInput.length >= 3) {
      managed.nullAgentMessageCheckInputText = trimmedInput.slice(0, 500);
    }
    managed.nullAgentMessageCheckSinceMs =
      managed.nullAgentMessageCheckSinceMs === null ? sinceMs : Math.min(managed.nullAgentMessageCheckSinceMs, sinceMs);
    managed.nullAgentMessageCheckUntilMs = Math.max(managed.nullAgentMessageCheckUntilMs, Date.now() + 10 * 60_000);
    if (!managed.nullAgentMessageCheckTimer) {
      this.armCodexNullAgentMessageCheck(managed, 25_000);
    }
  }

  private armCodexNullAgentMessageCheck(managed: ManagedCliSession, delayMs: number): void {
    managed.nullAgentMessageCheckTimer = setTimeout(() => {
      managed.nullAgentMessageCheckTimer = null;
      void this.runCodexNullAgentMessageCheck(managed).catch(() => undefined);
    }, delayMs);
    managed.nullAgentMessageCheckTimer.unref?.();
  }

  private async runCodexNullAgentMessageCheck(managed: ManagedCliSession): Promise<void> {
    const sinceMs = managed.nullAgentMessageCheckSinceMs;
    if (managed.closed || sinceMs === null) {
      managed.nullAgentMessageCheckSinceMs = null;
      managed.nullAgentMessageCheckUntilMs = 0;
      managed.nullAgentMessageCheckInputText = null;
      return;
    }
    await this.surfaceCodexNullAgentMessageDiagnostic(managed, sinceMs);
    if (!managed.closed && Date.now() < managed.nullAgentMessageCheckUntilMs) {
      this.armCodexNullAgentMessageCheck(managed, 15_000);
      return;
    }
    managed.nullAgentMessageCheckSinceMs = null;
    managed.nullAgentMessageCheckUntilMs = 0;
    managed.nullAgentMessageCheckInputText = null;
  }

  private scheduleCodexThreadBind(managed: ManagedCliSession, sinceMs: number): void {
    if (!isCodexDirectParityRuntime(managed.runtimeId) || managed.codexThreadId) return;
    managed.codexThreadBindSinceMs =
      managed.codexThreadBindSinceMs === null ? sinceMs : Math.min(managed.codexThreadBindSinceMs, sinceMs);
    managed.codexThreadBindUntilMs = Math.max(managed.codexThreadBindUntilMs, Date.now() + codexThreadBindMaxMs);
    if (!managed.codexThreadBindTimer) {
      this.armCodexThreadBind(managed);
    }
  }

  private startImmediateCodexThreadBind(managed: ManagedCliSession, sinceMs: number): void {
    this.scheduleCodexThreadBind(managed, sinceMs);
    if (managed.codexThreadBindTimer) {
      clearTimeout(managed.codexThreadBindTimer);
      managed.codexThreadBindTimer = null;
    }
    void this.runCodexThreadBind(managed).catch(() => undefined);
  }

  private armCodexThreadBind(managed: ManagedCliSession): void {
    managed.codexThreadBindTimer = setTimeout(() => {
      managed.codexThreadBindTimer = null;
      void this.runCodexThreadBind(managed).catch(() => undefined);
    }, codexThreadBindRetryMs);
    managed.codexThreadBindTimer.unref?.();
  }

  private async runCodexThreadBind(managed: ManagedCliSession): Promise<void> {
    const sinceMs = managed.codexThreadBindSinceMs;
    if (managed.closed || managed.codexThreadId || sinceMs === null) {
      managed.codexThreadBindSinceMs = null;
      managed.codexThreadBindUntilMs = 0;
      return;
    }
    const codexThreadId = await findAvailableCodexThreadId({
      store: this.options.store,
      paneId: managed.paneId,
      sessionId: managed.sessionId,
      cwd: managed.cwd ?? codexDirectParityCwd,
      findThreadId: this.options.findCodexThreadId
    });
    if (codexThreadId) {
      try {
        await this.options.store.claimPaneCliCodexThread(
          managed.sessionId,
          codexThreadId,
          "AUTO",
          "req:cli-codex-thread-bind"
        );
        managed.codexThreadId = codexThreadId;
      } catch (error) {
        if (!(error instanceof SpaceConflictError)) {
          throw error;
        }
      }
      managed.codexThreadBindSinceMs = null;
      managed.codexThreadBindUntilMs = 0;
      return;
    }
    if (!managed.closed && Date.now() < managed.codexThreadBindUntilMs) {
      this.armCodexThreadBind(managed);
      return;
    }
    managed.codexThreadBindSinceMs = null;
    managed.codexThreadBindUntilMs = 0;
  }

  private async surfaceCodexNullAgentMessageDiagnostic(managed: ManagedCliSession, sinceMs: number): Promise<void> {
    if (managed.closed || !managed.codexThreadId) return;
    const diagnostic = await (
      this.options.findRecentNullAgentMessageDiagnostic ?? findRecentNullAgentMessageDiagnostic
    )({
      codexHome: codexDirectParityCodexHome,
      threadId: managed.codexThreadId,
      cwd: codexDirectParityCwd,
      inputText: managed.nullAgentMessageCheckInputText,
      sinceMs
    });
    if (!diagnostic) return;
    const diagnosticKey = diagnostic.turnId ?? `${diagnostic.rolloutPath}:${diagnostic.completedAt ?? "unknown"}`;
    if (managed.reportedNullAgentMessageTurns.has(diagnosticKey)) return;
    managed.reportedNullAgentMessageTurns.add(diagnosticKey);
    await this.appendTranscript(managed, "system", diagnostic.message, "req:cli-null-agent-message");
    await this.options.store.updatePaneCliSession(
      managed.sessionId,
      {
        status: "RUNNING",
        statusReason: diagnostic.message,
        isActive: true
      },
      "req:cli-null-agent-message"
    );
    this.broadcast(managed, {
      type: "status",
      status: "RUNNING",
      statusReason: diagnostic.message,
      exitCode: null
    });
    this.broadcast(managed, {
      type: "error",
      code: "CODEX_EMPTY_ASSISTANT_MESSAGE",
      message: diagnostic.message
    });
  }
}
