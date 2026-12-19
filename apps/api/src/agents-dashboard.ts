import { hibernatedIdleSince, isHibernatedSession, type Pane, type PaneCliSession } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { isCliPane } from "./pane-guards.js";
import { isCodexAzureProfile } from "./codex-azure-profile.js";
import { geminiTurnRunning } from "./gemini-native-turns.js";
import { gatewayNoAccounts, NO_ACCOUNTS_MESSAGE, openCodeNoAccountsScreen } from "./nous/gateway-no-accounts.js";

export type DashboardStatus = "working" | "waiting" | "done" | "idle";

/**
 * Why the dashboard shows a status. Only fixed reasons, timestamps and model ids:
 * never prompt, screen, transcript or error text.
 */
export interface DashboardActivityDetail {
  status: DashboardStatus;
  /** Short fixed English reason, e.g. "Permission prompt" or "Not running". */
  reason?: string | null;
  /** When the current status began: turn start, completion or block. */
  since?: string | null;
  modelId?: string | null;
  /** The session row's model when the CLI's own record says another one answered (asked for, not running; 15/11 Cleo/Finn). */
  requestedModelId?: string | null;
  /** The pane's current CLI session (`cli_session:<id>`), so Nous and the Room Agent can name it (R9-5). */
  sessionId?: string;
  /** native: the CLI's own state; screen: terminal heuristic; session/run: Space records. */
  source: "native" | "screen" | "session" | "run";
  /** Fixed id of the screen rule that decided a screen status, for diagnostics; never screen text. */
  rule?: string;
  /** A failed OpenCode run's own error (its provider's message), at most 200 characters. */
  error?: string;
  /** "Usage limit": when its provider said the quota resets (Claude's 429 names it; null or absent: it did not say). */
  resetsAt?: string | null;
}

/**
 * WAITING_QUOTA (operator 14/11 nous_msg:5d3c312e): the pane's last turn ended on its provider's quota (Claude's 429 answer, Codex's usage
 * limit or exhausted 429 retries, a limit on screen). It waits for the reset with its work unfinished: never a finished or idle pane to close.
 */
export const waitsForQuota = (detail: Pick<DashboardActivityDetail, "reason"> | null | undefined): boolean => detail?.reason === "Usage limit";

export type DashboardCliActivity = DashboardStatus | DashboardActivityDetail | null;

function iso(value: unknown): string | null {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : null;
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Normalize a runtime reader result; bare statuses come from screen heuristics. */
export function dashboardDetail(value: DashboardStatus | DashboardActivityDetail, fallbackSource: DashboardActivityDetail["source"] = "screen"): DashboardActivityDetail {
  if (typeof value === "string") return { status: value, source: fallbackSource };
  return { ...value, since: iso(value.since), reason: value.reason?.slice(0, 80) || null };
}

// Metadata reads only: never start a CLI, attach a transport or mount a room.
/**
 * A room's dashboard sample, kept 2.5 s; callers during a read share it (API audit 4/11: 79 s a read before the 01:33 UTC heap crash, each
 * caller of the Agents dashboard, the Live pane and every Nous world started its own). `invalidate` drops both, so a read it overtook is not kept.
 */
export function createDashboardAgentsReader<T>(load: (roomId: string) => Promise<T>, keepMs = 2500, now: () => number = Date.now) {
  const kept = new Map<string, { expires: number; data: T }>();
  const reads = new Map<string, Promise<T>>();
  return {
    read(roomId: string): Promise<T> {
      const cached = kept.get(roomId);
      if (cached && cached.expires > now()) return Promise.resolve(cached.data);
      const pending = reads.get(roomId);
      if (pending) return pending;
      const read = load(roomId);
      reads.set(roomId, read);
      void read.then((data) => { if (reads.get(roomId) === read) kept.set(roomId, { expires: now() + keepMs, data }); }, () => undefined)
        .finally(() => { if (reads.get(roomId) === read) reads.delete(roomId); });
      return read;
    },
    invalidate(roomId: string): void { kept.delete(roomId); reads.delete(roomId); }
  };
}

export async function readDashboardActivity(panes: Pane[], store: SpaceStore,
  readCliStatus: (session: PaneCliSession) => Promise<DashboardCliActivity>) {
  const activity: Record<string, DashboardStatus> = {};
  const details: Record<string, DashboardActivityDetail> = {};
  const set = (paneId: string, detail: DashboardActivityDetail) => { activity[paneId] = detail.status; details[paneId] = detail; };
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, panes.length) }, async () => {
    while (cursor < panes.length) {
      const pane = panes[cursor++]!;
      if (pane.isClosed) continue;
      if (isCliPane(pane) && pane.terminalRuntimeId !== "cli:root") {
        const session = await store.getActivePaneCliSession(pane.id);
        if (!session || session.status === "EXITED") {
          // 15/11: a slept pane read "Not running" like a dead one, so it was restarted; its next message resumes it.
          const last = session ?? (await store.listPaneCliSessions(pane.id, 1))[0], asleep = isHibernatedSession(last);
          set(pane.id, { status: "idle", reason: asleep ? "Sleeping" : "Not running", since: hibernatedIdleSince(last), source: "session" });
        } else if (session.purpose !== "NORMAL") {
          set(pane.id, { status: "idle", reason: session.purpose === "LOGIN" ? "Sign-in session" : "Not running", source: "session" });
        } else if (session.status === "ERROR") {
          set(pane.id, { status: "waiting", reason: "CLI error", since: iso(session.updatedAt), source: "session", sessionId: session.sessionId });
        } else {
          // One unreadable CLI must not fail the whole room; its pane keeps the client fallback.
          const status = await readCliStatus(session).catch(() => null);
          if (status !== null) {
            const detail = dashboardDetail(status);
            // Codex only: Claude's row is a launch guess the reader corrects (observedModel), not a request.
            const requested = session.runtimeId === "cli:codex" && detail.modelId && session.modelId && detail.modelId !== session.modelId ? { requestedModelId: session.modelId } : {};
            set(pane.id, { ...detail, modelId: detail.modelId ?? session.modelId ?? null, ...requested, sessionId: session.sessionId });
          }
        }
      } else if (pane.mode === "CHAT") {
        const session = await store.getActiveSpaceAgentSession(pane.id);
        if (!session?.isActive) continue;
        const run = await store.getLatestSpaceAgentRun(session.sessionId);
        const modelId = run?.runtimeModelAtStart ?? null;
        if (run?.status === "RUNNING" || run?.status === "QUEUED") {
          set(pane.id, { status: "working", since: iso(run.startedAt ?? run.createdAt), modelId, source: "run" });
        } else if (run?.status === "COMPLETED") {
          set(pane.id, { status: "done", since: iso(run.completedAt ?? run.updatedAt), modelId, source: "run" });
        } else if (run?.status === "FAILED") {
          set(pane.id, { status: "waiting", reason: "Run failed", since: iso(run.completedAt ?? run.updatedAt), modelId, source: "run" });
        } else if (run?.status === "INTERRUPTED") {
          set(pane.id, { status: "idle", reason: "Interrupted", since: iso(run.completedAt ?? run.updatedAt), modelId, source: "run" });
        } else {
          set(pane.id, { status: "idle", source: "run" });
        }
      }
    }
  }));
  return { activity, details };
}

/** The dashboard's reason for a pane Space Gateway's pace cap holds: "Pace cap until 21:00 UTC" (room-agent-monitor reads its prefix). */
export const PACE_CAP_REASON_PREFIX = "Pace cap until ";
export const paceHoldReason = (resumesAt: string) => `${PACE_CAP_REASON_PREFIX}${resumesAt.slice(11, 16)} UTC`;

/** Claude's turn ended but a background shell it started runs on: it takes prompts (done/idle), yet a sleep or sweep would kill that shell. */
export const BACKGROUND_SHELL_REASON = "Background shell";

/** Claude Code's own session status is authoritative over screen heuristics. */
export function claudeDashboardActivity(native: {
  status?: string | null; busy: boolean; waitingFor?: string | null; statusUpdatedAt?: string | null; modelId?: string | null; apiError?: boolean;
  tasks: Array<{ status: string; timing: { startedAt: string | null; completedAt: string | null } }>;
  paceHold?: { at: string | null; resumesAt: string } | null;
  rateLimit?: { at: string | null; resetsAt: string | null; paceHold?: boolean } | null;
}): DashboardActivityDetail {
  const latest = native.tasks.at(-1);
  const modelId = native.modelId ?? null;
  // 5/12 (Bruno/Finn, Alex/Andy): "shell" read as working flagged idle panes STUCK and refused their save and close.
  const shell = native.status === "shell" ? { reason: BACKGROUND_SHELL_REASON } : {};
  if (native.busy || native.status === "busy") {
    return { status: "working", since: iso(latest?.status === "RUNNING" ? latest.timing.startedAt : null) ?? iso(native.statusUpdatedAt), modelId, source: "native" };
  }
  if (native.status === "waiting") {
    return { status: "waiting", reason: waitingReason(native.waitingFor), since: iso(native.statusUpdatedAt), modelId, source: "native" };
  }
  // Space Gateway's pace hold refused the turn: it waits for the pace day's opening, it did not finish (operator 6/11, Cleo/Finn).
  if (native.paceHold) return { status: "waiting", reason: paceHoldReason(native.paceHold.resumesAt), since: iso(native.paceHold.at) ?? iso(native.statusUpdatedAt), modelId, source: "native" };
  // Claude ends a turn cut off by a server error like a finished one; the Room Agent tells it to continue.
  if (native.apiError) return { status: "waiting", reason: "API error", since: iso(native.statusUpdatedAt), modelId, source: "native" };
  // Its latest answer is its provider's 429 (14/11 Gina/Cody, the gateway's pool out): the turn stopped on the quota, it did not finish.
  if (native.rateLimit && !native.rateLimit.paceHold) {
    return { status: "waiting", reason: "Usage limit", since: iso(native.rateLimit.at) ?? iso(native.statusUpdatedAt), resetsAt: iso(native.rateLimit.resetsAt), modelId, source: "native" };
  }
  if (latest?.status === "COMPLETED") {
    return { status: "done", since: iso(latest.timing.completedAt) ?? iso(native.statusUpdatedAt), modelId, source: "native", ...shell };
  }
  return { status: "idle", reason: latest?.status === "INTERRUPTED" ? "Interrupted" : null, since: iso(native.statusUpdatedAt), modelId, source: "native", ...shell };
}

/** Claude names what it waits for in plain words; show a fixed label, never free text. */
function waitingReason(waitingFor: string | null | undefined): string {
  const value = waitingFor?.toLowerCase() ?? "";
  if (value.includes("permission")) return "Permission prompt";
  if (value.includes("plan")) return "Plan approval";
  if (value.includes("question") || value.includes("input")) return "Question for you";
  return "Needs input";
}

/** The last OpenCode message decides a non-busy session's outcome. */
export function openCodeDashboardActivity(messages: unknown[]): DashboardActivityDetail | null {
  const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const infos = messages.map(message => record(record(message).info))
    .sort((a, b) => Number(record(a.time).created ?? 0) - Number(record(b.time).created ?? 0));
  const last = infos.at(-1);
  if (!last || last.role !== "assistant") return null;
  const time = record(last.time);
  const modelId = typeof last.modelID === "string" && last.modelID ? last.modelID : null;
  if (last.error) {
    const failure = record(last.error);
    const aborted = failure.name === "MessageAbortedError";
    const data = record(failure.data);
    const message = data.message;
    if (!aborted && [failure.code, data.code, message, data.responseBody].some(gatewayNoAccounts)) {
      const provider = typeof last.providerID === "string" && /^space-gateway-[\w-]+$/.test(last.providerID) ? last.providerID : null;
      return { status: "waiting", reason: "Run failed", error: NO_ACCOUNTS_MESSAGE, since: iso(time.completed ?? time.created), source: "native",
        modelId: provider && modelId && !modelId.startsWith(`${provider}/`) ? `${provider}/${modelId}` : modelId };
    }
    return { status: aborted ? "idle" : "waiting", reason: aborted ? "Interrupted" : "Run failed", since: iso(time.completed ?? time.created), modelId, source: "native",
      ...(aborted ? {} : { error: String(typeof message === "string" && message.trim() ? message : failure.name ?? "unknown error").replace(/\s+/g, " ").trim().slice(0, 200) }) };
  }
  if (iso(time.completed) && last.finish && last.finish !== "tool-calls") {
    return { status: "done", since: iso(time.completed), modelId, source: "native" };
  }
  return null;
}

type ScreenState = "RUNNING" | "IDLE" | "WAITING_FOR_INPUT" | "UNKNOWN";
interface NativeTurnLike { status: string; aborted?: boolean; timing: { startedAt: string | null; completedAt: string | null } }

/**
 * Screen rules for the dashboard, checked in order: a question for the operator, then a busy hint, then an
 * empty composer. Busy hints win over the composer because several CLIs (Qwen, Qoder, Gemini) keep their input
 * placeholder visible while a turn runs. Busy and idle hints are read only from the bottom of the screen, where
 * every supported TUI draws its status line (Reasonix keeps six footer lines below it), so transcript text such as "- working tree clean" cannot hold an
 * agent in Working.
 */
const screenRules: ReadonlyArray<{ id: string; state: ScreenState; lines: number; pattern: RegExp }> = [
  { id: "approval", state: "WAITING_FOR_INPUT", lines: 24, pattern: /select (?:a |an )?(?:session|model|option)|enter to (?:confirm|select)|allow (?:once|always)|approve this|switch model\?[\s\S]{0,800}?\b1\.\s+yes,?\s+switch\b|do you want to (?:proceed|allow|run|make this edit|create|apply)|\byes,? (?:allow|and don't ask|proceed)\b|waiting for (?:your )?(?:approval|confirmation|permission)|\((?:y\/n|y\/n\/a)\)|\[y\/n\]|\bpermission (?:required|request)\b/i },
  // A menu waiting for a pick, e.g. Grok's plan upgrade question.
  { id: "choice", state: "WAITING_FOR_INPUT", lines: 6, pattern: /↑\s*\/\s*↓\s*(?:to\s+)?navigate[^\n]*\benter\s*:?\s*(?:to\s+)?(?:submit|select|confirm)\b/i },
  // Grok shows "Ctrl+c:cancel"; Gemini "esc to cancel"; Droid "Press ESC to stop"; OpenCode "esc interrupt".
  { id: "busy-key", state: "RUNNING", lines: 16, pattern: /\b(?:esc|escape)\b\s*(?:to\s+)?(?:interrupt|cancel|stop|abort)\b|\bctrl\s*\+\s*c\s*[:\s]\s*(?:to\s+)?(?:interrupt|cancel|stop|abort)\b/i },
  { id: "busy-thinking", state: "RUNNING", lines: 14, pattern: /\bthinking(?:\.{3}|…)|running\s+(?:background\s+)?(?:command|task|subagent|process)(?:\.{3}|…)/i },
  // Oh My Pi shows "⎋ Working…" and a status rail that starts "⠹ 2s >" instead of its idle "π >"; Claude's
  // spinner frames include "* Levitating…  24s" when its native status is unreadable.
  { id: "busy-spinner", state: "RUNNING", lines: 14, pattern: /^[ \t]*[\u2800-\u28ff✶✻✽✢✳◐◓◑◒⎋][ \t]*\p{L}[^\n]{0,60}?(?:…|\.{3})|^[ \t]*[\u2800-\u28ff][ \t]*\d+(?:\.\d+)?s\b|^[ \t]*[*·][ \t]*\p{L}+…[ \t]+\d+s\b|^[ \t]*[\u2800-\u28ff•●*o|/\\-][ \t]*working[ \t]*(?:$|[.…(·•])|\bworking[ \t]*[(·•][ \t]*\d+[a-z]*/imu },
  { id: "busy-task", state: "RUNNING", lines: 14, pattern: /^[ \t]*(?:[•●*o-][ \t]*)?\[(?:\d{1,2}:\d{2}:\d{2}(?:\s*[ap]m)?|task-[a-z0-9_-]+|\d+)\]\s+[^\n]+?\brunning(?:\s*\([^)]*\))?\s*$/im },
  { id: "composer", state: "IDLE", lines: 16, pattern: /ask (?:codex|opencode|gemini|claude)?(?:\s+to do)?\s+anything|ask anything|type (?:your )?message|send a message|try something|plan, search, build anything/i },
  { id: "prompt", state: "IDLE", lines: 6, pattern: /(?:^|\n)\s*(?:[│┃|]\s*)?[❯›>→]\s*[^\n]*$/m },
];

/**
 * A turn that stopped on the account's quota, plan or balance (Grok's upgrade menu, Cursor's usage limit and
 * free-plan model refusal, Droid without a subscription, DeepSeek's insufficient balance, Antigravity's "Individual quota reached"). Qoder's "Credits exhausted" is only a notice: it keeps answering on a fallback model.
 * A 429 the CLI gave up on (14/11: Codex's "■ exceeded retry limit, last status: 429" read idle and Nous closed the pane) counts only as the
 * CLI's own error line (Codex's, or Claude's and Gemini's "API Error:"), so a diff or log that quotes it does not.
 */
// nous_msg:8bd8bc39 (26/11): Space Gateway's 503 "No Antigravity account in Space Gateway can serve this model right now" is a pool out of quota too.
const usageLimitPattern = /^[ \t]*(?:[■⎿✕×✗⚠●•][ \t]*)*(?:stream error: )?exceeded retry limit, last status: 429\b|^[ \t]*(?:[■⎿✕×✗⚠●•][ \t]*)*\[?API Error:[^\n]*?(?:\b429\b|RESOURCE_EXHAUSTED|exhausted your)|\bmonthly quota\b|\byou(?:'ve| have)? (?:hit|reached|exceeded|run out of) (?:your |the )?(?:free |daily |weekly |monthly )?(?:usage|rate|quota|credit)s?(?: limit)?\b|\b(?:usage|quota) limit (?:reached|exceeded)\b|\bquota (?:reached|exceeded|exhausted)\b|\bupgrade (?:your )?plans? to continue\b|\bno active subscription\b|\binsufficient (?:balance|credits?|funds|quota)\b|\byou(?:'ve| have)? hit your (?:session |weekly |opus |sonnet )?limit\b|\/rate-limit-options\b|\bcan serve this model right now\b/im;

/**
 * Goal e803a663 (4/12 Dino/Hugo, Dino/Leo, Bruno/Bob, Bruno/Finn, Bruno/Jack): Google answered Antigravity 403 PERMISSION_DENIED
 * VALIDATION_REQUIRED "Verify your account to continue." on every pool account the Gateway tried, and agy ended its turn on
 * "Verification Required … Error ID: …": the pane read idle with its work undone. Only the operator's browser verification lifts it.
 */
const verificationPattern = /^[ \t]*(?:[■⎿✕×✗⚠●•│][ \t]*)*verification required\b[^\n]*(?:\n[^\n]*){0,6}?\berror id:|\bplease complete verification in your browser to continue\b/im;
export const ACCOUNT_VERIFICATION_RULE = "verification-required";
/** The CLI's provider refused its account until the operator verifies it in a browser: another provider takes the work, never the same pool. */
export const needsAccountVerification = (detail: Pick<DashboardActivityDetail, "rule"> | null | undefined): boolean => detail?.rule === ACCOUNT_VERIFICATION_RULE;

// Goal 401b115b (22/11 Leo, Jack: 7-9 min "Needs input" waits): Antigravity's "You are currently not signed in. Select login method:" chooser.
const signInPattern = /\bsign in at\b|\bdevice (?:login|code)\b|\blogin code\b|\b(?:log|sign) in to continue\b|\bselect login method\b/i;

/** The CLI stopped on its account's quota, plan or balance and waits at its composer (the dashboard's "Usage limit"). */
export function screenShowsAccountLimit(screen: string): boolean {
  return dashboardScreenState(screen).reason === "Usage limit";
}

/**
 * The CLI stopped at its account's usage limit. Claude's transcript says it exactly: this session's latest answer is a 429 rate
 * limit whose reset has not passed, so a limit an earlier session (before a move or restart) hit, or one already reset, no longer
 * counts while its text is still on screen. Other CLIs, and Claude reads without the field, go by the screen.
 * A limit with no reset time (Space Gateway's own pool 429 carries none) counts for UNKNOWN_RESET_MS: on 31/10 one such 429 at
 * 07:09 UTC held Cleo/Andy's Mail Copilot as "limited" until its CLI exited at 14:58, so nothing was typed into it for 8 hours.
 * Typing after it costs one fast 429 when the pool is still out, and that 429 starts the wait again.
 */
export const longQuotaWait = (resetAt: string | null | undefined, now = Date.now()): boolean =>
  Date.parse(resetAt ?? "") - now > 3_600_000;

export const UNKNOWN_RESET_MS = 5 * 60_000;
export function cliUsageLimited(screen: string, native?: { rateLimit?: { at: string | null; resetsAt: string | null } | null } | null,
  sessionStartedAt?: string | null, now = Date.now()): boolean {
  if (!native || native.rateLimit === undefined) return screenShowsAccountLimit(screen);
  const limit = native.rateLimit;
  const resetsAt = limit?.resetsAt ? Date.parse(limit.resetsAt) : limit?.at ? Date.parse(limit.at) + UNKNOWN_RESET_MS : Number.NaN;
  return Boolean(limit && !(limit.at && sessionStartedAt && Date.parse(limit.at) < Date.parse(sessionStartedAt))
    && !(resetsAt <= now));
}

const POOL_QUOTA_CODES = new Set(["usage_limit_reached", "no_accounts", "rate_limit_exceeded", "http_429"]);
/**
 * Process audit brief 7 (5/12): Space Gateway cut a Codex turn off with a pool 429 and Codex never wrote its task_complete, so the
 * pane read "working" and then STUCK. The pane's newest gateway answer (`project` = its pane id) says it: a pool-exhaustion 429 is a
 * usage-limit stop, as Claude's native `rateLimit` (pass it to `cliUsageLimited`); any later answer, even an error, ends it.
 */
export function gatewayQuotaStop(logs: Array<{ project: string | null; requestedAt: string; errorCode: string | null; errorMessage: string | null }>,
  paneId: string): { at: string; resetsAt: string | null } | null {
  const last = logs.filter((log) => log.project === paneId).sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt))[0];
  if (!last || !POOL_QUOTA_CODES.has(last.errorCode ?? "")) return null;
  const seconds = /\btry again in (\d+)\s*s/i.exec(last.errorMessage ?? "")?.[1];
  return { at: last.requestedAt, resetsAt: seconds ? new Date(Date.parse(last.requestedAt) + Number(seconds) * 1000).toISOString() : null };
}

/** "Individual quota reached ... Resets in 153h22m" (Gemini CLI, Antigravity), or Codex's "Try again at 2026-12-16 15:30:47 UTC": when the limit on screen resets, else null. */
export function screenLimitResetsAt(screen: string, now = Date.now()): string | null {
  const at = [...screen.matchAll(/\btry again at\s+(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*UTC\b/gi)].at(-1);
  if (at && Number.isFinite(Date.parse(`${at[1]}T${at[2]}Z`))) return new Date(`${at[1]}T${at[2]}Z`).toISOString();
  const match = [...screen.matchAll(/\bresets? in ((?:\d+\s*[dhms]\s*)+)/gi)].at(-1);
  let ms = 0;
  for (const part of match?.[1]?.matchAll(/(\d+)\s*([dhms])/gi) ?? []) ms += Number(part[1]) * { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }[part[2]!.toLowerCase() as "d"];
  return ms > 0 ? new Date(now + ms).toISOString() : null;
}

/** Classify a bounded room screen for the dashboard; returns the fixed id of the deciding rule. */
export function dashboardScreenState(screen: string): { state: ScreenState; rule: string; reason?: string } {
  // A finished background job keeps its "esc to interrupt" hint beside the idle composer.
  const lines = screen.replace(/waiting for background terminal[^\n]*(?:esc(?:ape)? to interrupt|\/ps to view|\/stop to close)[^\n]*/gi, "")
    .split("\n").filter(line => line.trim());
  // A quota stop right above the composer means the agent cannot continue until the operator acts.
  const verify = verificationPattern.test(lines.slice(-14).join("\n"));
  const limited = verify || usageLimitPattern.test(lines.slice(-14).join("\n"));
  // Muse and other device-code logins wait for the operator to approve a sign-in.
  const signIn = signInPattern.test(lines.slice(-14).join("\n"));
  // A CLI's dialog replaces its composer, so question words above an empty composer are transcript (14/11 Emma's report line
  // "remains on hold waiting for approval/login" read as a 13-minute wait).
  const composerAt = lines.findLastIndex(line => /^\s*(?:[│┃|]\s*)?[❯›>]\s*(?:[│┃|]\s*)?$/.test(line));
  for (const rule of screenRules) {
    const from = rule.state === "WAITING_FOR_INPUT" ? Math.max(composerAt + 1, lines.length - rule.lines) : lines.length - rule.lines;
    if (!rule.pattern.test(lines.slice(Math.max(0, from)).join("\n"))) continue;
    if (rule.state === "WAITING_FOR_INPUT") return { state: rule.state, rule: verify ? ACCOUNT_VERIFICATION_RULE : rule.id, ...(limited ? { reason: "Usage limit" } : signIn ? { reason: "Sign-in required" } : {}) };
    if (rule.state === "IDLE" && limited) break;
    return { state: rule.state, rule: rule.id };
  }
  return limited ? { state: "WAITING_FOR_INPUT", rule: verify ? ACCOUNT_VERIFICATION_RULE : "usage-limit", reason: "Usage limit" } : { state: "UNKNOWN", rule: "none" };
}

export interface CliDashboardActivityReaders {
  /** Bounded room screen text; never starts or attaches a CLI. */
  screenText(session: PaneCliSession): Promise<string>;
  codexTurn(session: PaneCliSession): Promise<{ status: "PENDING" | "RUNNING" | "COMPLETED" | "ABORTED"; lastActivityAtMs?: number; apiError?: boolean; usageLimit?: boolean; modelId?: string }>;
  /** Null when the OpenCode server is unavailable; `messages` holds at most the latest few. */
  openCode(session: PaneCliSession): Promise<{ busy: boolean; messages: () => Promise<unknown[]> } | null>;
  geminiTurns(session: PaneCliSession): Promise<NativeTurnLike[] | null>;
  claude(session: PaneCliSession): Promise<Parameters<typeof claudeDashboardActivity>[0] | null>;
  /** The model a CLI's own record says answered differs from its session row: the row is corrected. */
  observedModel?(session: PaneCliSession, modelId: string): void;
  /** The pane's newest Space Gateway answer when it is a pool 429 (`gatewayQuotaStop`), else null. */
  gatewayQuotaStop?(session: PaneCliSession): Promise<{ at: string; resetsAt: string | null } | null>;
}

const screenActivity = ({ state, rule, reason }: { state: ScreenState; rule: string; reason?: string }): DashboardActivityDetail =>
  state === "RUNNING" ? { status: "working", source: "screen", rule }
    : state === "WAITING_FOR_INPUT" ? { status: "waiting", reason: reason ?? "Needs input", source: "screen", rule }
      : { status: "idle", source: "screen", rule };

/** A screen that stops showing busy hints must stay quiet this long before the turn counts as finished. */
export const DASHBOARD_SCREEN_SETTLE_MS = 4_000;
const TRACKED_SESSION_TTL_MS = 6 * 60 * 60_000;

interface TrackedActivity { status: DashboardStatus; since: string | null; settleSince: string | null; seenAt: number }

/**
 * Remembers each session's last status so every runtime reports when its current state began, and screen-only
 * CLIs, which never announce completion, show Done once a turn they were seen working on goes quiet.
 */
function createActivityTracker(now: () => number) {
  const tracked = new Map<string, TrackedActivity>();
  return (sessionId: string, detail: DashboardActivityDetail): DashboardActivityDetail => {
    const at = now();
    if (tracked.size > 200) for (const [key, entry] of tracked) if (at - entry.seenAt > TRACKED_SESSION_TTL_MS) tracked.delete(key);
    const previous = tracked.get(sessionId);
    const atIso = new Date(at).toISOString();
    if (detail.source === "screen" && detail.status === "idle" && (previous?.status === "working" || previous?.status === "done")) {
      if (previous.status === "done") {
        tracked.set(sessionId, { ...previous, seenAt: at });
        return { ...detail, status: "done", since: previous.since };
      }
      const settleSince = previous.settleSince ?? atIso;
      if (at - Date.parse(settleSince) < DASHBOARD_SCREEN_SETTLE_MS) {
        tracked.set(sessionId, { ...previous, settleSince, seenAt: at });
        return { ...detail, status: "working", since: previous.since };
      }
      tracked.set(sessionId, { status: "done", since: settleSince, settleSince: null, seenAt: at });
      return { ...detail, status: "done", since: settleSince };
    }
    // Idle has no meaningful start; working and waiting start when first observed unless the CLI says otherwise.
    const carried = previous?.status === detail.status ? previous.since : null;
    const since = detail.since ?? carried ?? (detail.status === "working" || detail.status === "waiting" ? atIso : null);
    tracked.set(sessionId, { status: detail.status, since, settleSince: null, seenAt: at });
    return since ? { ...detail, since } : detail;
  };
}

/** One status resolver for every CLI runtime: native state first, the room screen as fallback. */
export function createCliDashboardActivityReader(read: CliDashboardActivityReaders, now: () => number = Date.now) {
  const track = createActivityTracker(now);
  const corrected = new Map<string, string>();
  const resolve = async (session: PaneCliSession): Promise<DashboardActivityDetail> => {
    const screen = async (observed?: string) => {
      const text = observed ?? await read.screenText(session).catch(() => "");
      const activity = screenActivity(dashboardScreenState(text));
      const resetsAt = activity.reason === "Usage limit" ? screenLimitResetsAt(text, now()) : null;
      return resetsAt ? { ...activity, resetsAt } : activity;
    };
    if (session.runtimeId === "cli:codex") {
      const turn = await read.codexTurn(session);
      const at = iso(turn.lastActivityAtMs);
      // 15/11 Cleo/Finn: the model its last turn ran, not the session row's (a held or refused switch left the row naming the asked one).
      const model = turn.modelId ? { modelId: turn.modelId } : {};
      if (turn.status === "RUNNING") return { status: "working", source: "native", ...model };
      // A turn ended on a transient server error (model at capacity) waits like Claude's: the Room Agent tells it to continue (R9-7).
      // 17/12 Alex/Hugo, Andy: Azure's 429 is a TPM throttle of seconds, not the Codex accounts' quota (that read waited for their 2-day reset): continue it as an API error.
      const azure = isCodexAzureProfile(session.accountProfileId);
      // 16/12 Alex/Hugo, Andy, Kate: without the reset Codex prints, resume() never told them to continue (11 h idle).
      if (turn.status === "COMPLETED") return { ...(turn.usageLimit && !azure ? { status: "waiting", reason: "Usage limit", since: at, source: "native",
        resetsAt: screenLimitResetsAt(await read.screenText(session).catch(() => ""), now()) } as const
        : turn.apiError || turn.usageLimit ? { status: "waiting", reason: "API error", since: at, source: "native" } as const : { status: "done", since: at, source: "native" } as const), ...model };
      if (turn.status === "ABORTED") return { status: "waiting", reason: "Interrupted", since: at, source: "native", ...model };
      return { ...await screen(), ...model };
    }
    if (session.runtimeId === "cli:opencode") {
      const server = await read.openCode(session).catch(() => null);
      if (server?.busy) return { status: "working", source: "native" };
      const text = await read.screenText(session).catch(() => "");
      const fromScreen = await screen(text);
      if (fromScreen.status !== "idle") return fromScreen;
      const messages = await server?.messages().catch(() => []);
      if (messages?.length) return openCodeDashboardActivity(messages) ?? { status: "idle", source: "native" };
      if (openCodeNoAccountsScreen(text)) return { status: "waiting", reason: "Run failed", error: NO_ACCOUNTS_MESSAGE, source: "screen" };
      return server ? { status: "idle", source: "native" } : fromScreen;
    }
    if (session.runtimeId === "cli:gemini") {
      const latest = (await read.geminiTurns(session).catch(() => null))?.at(-1);
      const fromScreen = await screen();
      // 22/11 Work/Emma: "Individual quota reached ... Resets in 153h22m" beside a turn its log left RUNNING read "working 3 d"; the quota stop wins.
      if (waitsForQuota(fromScreen)) return fromScreen;
      if (geminiTurnRunning(latest, fromScreen.status === "idle")) return { status: "working", since: iso(latest!.timing.startedAt), source: "native" };
      if (latest && (latest.status === "INTERRUPTED" || latest.aborted)) {
        return { status: "waiting", reason: "Interrupted", since: iso(latest.timing.completedAt), source: "native" };
      }
      if (latest?.status === "COMPLETED" && fromScreen.status === "idle") {
        return { status: "done", since: iso(latest.timing.completedAt), source: "native" };
      }
      return fromScreen;
    }
    if (session.runtimeId === "cli:claude") {
      const native = await read.claude(session).catch(() => null);
      // Space never passes Claude a model at launch, so a row written from the runtime's default ("sonnet") is a guess; the
      // transcript's model is what answered (R9-8, 28/10: Cleo/Emma's row said sonnet while every turn ran Opus 5.5).
      if (native?.modelId && native.modelId !== session.modelId && corrected.get(session.sessionId) !== native.modelId) {
        corrected.set(session.sessionId, native.modelId);
        read.observedModel?.(session, native.modelId);
      }
      if (native) return claudeDashboardActivity(native);
    }
    return screen();
  };
  // Claude's transcript names its own 429; another CLI "working" after a pool 429 with no answer since waits for the reset.
  const quotaStopped = async (session: PaneCliSession, detail: DashboardActivityDetail): Promise<DashboardActivityDetail> => {
    if (detail.status !== "working" || session.runtimeId === "cli:claude" || isCodexAzureProfile(session.accountProfileId) || !read.gatewayQuotaStop) return detail;
    const stop = await read.gatewayQuotaStop(session).catch(() => null);
    if (!stop || !cliUsageLimited("", { rateLimit: stop }, session.startedAt, now())) return detail;
    return { status: "waiting", reason: "Usage limit", since: stop.at, source: "native", resetsAt: stop.resetsAt,
      ...(detail.modelId ? { modelId: detail.modelId } : {}) };
  };
  return async (session: PaneCliSession): Promise<DashboardActivityDetail> => track(session.sessionId, await quotaStopped(session, await resolve(session)));
}
