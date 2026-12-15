import { PANE_HIBERNATED_REASON, redactPersistedTranscriptContent, type AppDiagnosticsEventBatch, type AppDiagnosticsTechnicalEvent, type PaneCliSession } from "@space/contracts";
import type { MaybePromise, SpaceStore } from "@space/runtime";
import type { FastifyRequest } from "fastify";
import type {} from "./request-context.js";
import { spaceControlInvokeHeader } from "./space-control-token.js";

/**
 * Operator 5/12 (nous_msg:214786d7, b7a07a4a): every end of a pane's CLI session leaves one `pane.ended` audit row naming who or what
 * ended it, and the same record goes into the active App diagnostics capture. Query: docs/agents/pane-end-log.md.
 */
export type PaneEndKind = "CLOSE" | "SESSION_EXIT" | "HIBERNATE" | "RESTART" | "ACCOUNT_SWITCH";
export type PaneEndActor = "OPERATOR_UI" | "AGENT_PANE" | "NOUS_TOOL" | "STANDING_ORDERS" | "HIBERNATE_SWEEP" | "ACCOUNT_SWITCH"
  | "TASK_SCHEDULER" | "SPACE_CONTROL" | "SPACE" | "PROCESS_EXIT";
export interface PaneEndIntent { kind?: PaneEndKind; actor?: PaneEndActor; traceId?: string }

/** The trace the host-exit write carries (cli-terminal.ts) when no caller asked for the stop. */
export const HOST_EXIT_TRACE = "req:cli-host-status";
const INTENT_TTL_MS = 120_000;
const TAIL_CHARS = 2_048;
// eslint-disable-next-line no-control-regex -- terminal escape sequences are control characters by definition.
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;
const PROVIDER_ERRORS: Array<[RegExp, string]> = [
  [/\b429\b|rate.?limit|too many requests/i, "RATE_LIMIT"], [/quota|usage limit|credit balance|out of credits/i, "QUOTA"],
  [/\b40[13]\b|unauthori[sz]ed|authenticat|invalid api key|log ?in again|expired token/i, "AUTH"],
  [/out of memory|\bENOMEM\b|\bOOM\b|heap limit/i, "OOM"]
];
const TRACE_ACTORS: Array<[RegExp, PaneEndActor]> = [
  [/^nous:standing/, "STANDING_ORDERS"], [/^nous:/, "NOUS_TOOL"], [/^(task_run|task_reopen|task_schedule|schedule)/, "TASK_SCHEDULER"],
  [/^req:cli-host-status$/, "PROCESS_EXIT"]
];

// Keyed by pane id (one end in flight per pane); an intent for a pane that never ends is replaced by its next one, so the map stays at most one per pane.
const intents = new Map<string, PaneEndIntent & { at: number }>();

/** Callers that stop a pane say who they are; the outermost caller notes first and its fields win, later ones only fill gaps. */
export function notePaneEndIntent(paneId: string, intent: PaneEndIntent, now = Date.now()): void {
  const current = intents.get(paneId);
  const fresh = current && now - current.at < INTENT_TTL_MS ? current : undefined;
  intents.set(paneId, { ...intent, ...Object.fromEntries(Object.entries(fresh ?? {}).filter(([, value]) => value !== undefined)), at: fresh?.at ?? now });
}

function takeIntent(paneId: string, now = Date.now()): PaneEndIntent | undefined {
  const intent = intents.get(paneId);
  intents.delete(paneId);
  return intent && now - intent.at < INTENT_TTL_MS ? intent : undefined;
}

/** Who sent an HTTP request that ends a pane: the operator's own hands, an agent pane's session, or Space Control acting for someone. */
export const requestPaneEndActor = (request: FastifyRequest): PaneEndActor =>
  request.sessionPrincipal ? "AGENT_PANE" : request.headers[spaceControlInvokeHeader] === undefined ? "OPERATOR_UI" : "SPACE_CONTROL";

export const paneEndActorFromTrace = (traceId: string | undefined): PaneEndActor | undefined =>
  traceId ? TRACE_ACTORS.find(([pattern]) => pattern.test(traceId))?.[1] : undefined;

export function classifyPaneEnd(input: { statusReason: string | null | undefined; traceId?: string; intent?: PaneEndIntent }): { kind: PaneEndKind; actor: PaneEndActor } {
  const sleeping = input.statusReason?.startsWith(PANE_HIBERNATED_REASON.slice(0, 9)) ?? false;
  const kind = input.intent?.kind ?? (sleeping ? "HIBERNATE" : "SESSION_EXIT");
  const actor = input.intent?.actor ?? (sleeping ? "HIBERNATE_SWEEP" : undefined) ?? paneEndActorFromTrace(input.intent?.traceId)
    ?? (input.intent ? "SPACE" : paneEndActorFromTrace(input.traceId)) ?? "SPACE";
  return { kind, actor };
}

export const providerErrorIn = (text: string): string | undefined => PROVIDER_ERRORS.find(([pattern]) => pattern.test(text))?.[1];

type PaneDiagnosticsEvent = Omit<Extract<AppDiagnosticsTechnicalEvent, { category: "PANE" }>, "sequence" | "occurredAt" | "category">;
export interface PaneEndLogDeps {
  store: Pick<SpaceStore, "recordAuditEvent" | "listPaneCliTranscriptChunks" | "getPane">;
  /** Writes into the active App diagnostics capture; a no-op while debug is off. */
  capture?: (event: PaneDiagnosticsEvent) => Promise<void>;
  warn: (error: unknown) => void;
  now?: () => number;
}

/** One record per session end: the always-on audit row, plus the debug capture event while App diagnostics is on. */
export async function recordPaneEnd(deps: PaneEndLogDeps, input: {
  session: PaneCliSession; status: "EXITED" | "ERROR"; statusReason: string | null; exitCode: number | null; traceId: string; intent?: PaneEndIntent;
}): Promise<void> {
  const { session } = input;
  const { kind, actor } = classifyPaneEnd(input);
  const unexpected = actor === "PROCESS_EXIT" || input.status === "ERROR";
  // Screen tail only where nobody asked for the end: transcript chunks are stored redacted; masked again in case the rule grew.
  const tail = unexpected ? await Promise.resolve(deps.store.listPaneCliTranscriptChunks(session.sessionId, 8))
    .then((chunks) => redactPersistedTranscriptContent(chunks.map((chunk) => chunk.content).join("").replace(ANSI, "")).slice(-TAIL_CHARS))
    .catch(() => undefined) : undefined;
  const pane = await Promise.resolve(deps.store.getPane(session.paneId)).catch(() => null);
  const uptimeS = Math.max(0, Math.round(((deps.now ?? Date.now)() - Date.parse(session.startedAt)) / 1000));
  const signal = input.statusReason?.match(/signal (\w+)/)?.[1];
  const providerError = tail ? providerErrorIn(tail) : undefined;
  await deps.store.recordAuditEvent({
    actorUserId: null, traceId: input.intent?.traceId ?? input.traceId, action: "pane.ended",
    targetType: "pane", targetId: session.paneId,
    metadata: {
      kind, actor, unexpected, status: input.status, cause: input.statusReason, exitCode: input.exitCode, signal: signal ?? null,
      sessionId: session.sessionId, roomId: session.roomId, paneName: pane?.paneName ?? null, runtimeId: session.runtimeId,
      providerId: session.providerId, modelId: session.modelId, accountProfileId: session.accountProfileId, launchMode: session.launchMode,
      uptimeS, apiUptimeS: Math.round(process.uptime()), providerError: providerError ?? null, ...(tail ? { screenTail: tail } : {})
    }
  });
  await deps.capture?.({
    event: "END", paneId: session.paneId, roomId: session.roomId, sessionId: session.sessionId, kind, actor, runtimeId: session.runtimeId,
    ...(input.exitCode === null ? {} : { exitCode: input.exitCode }), ...(providerError ? { providerError } : {}), uptimeS
  }).catch(deps.warn);
}

const then = <T, R>(value: MaybePromise<T>, next: (resolved: T) => R | Promise<R>): MaybePromise<R> =>
  value instanceof Promise ? value.then(next) : next(value);

/**
 * Every path that ends a pane CLI session writes `updatePaneCliSession(…EXITED|ERROR…)` (host exit, close, sleep, restart, account switch,
 * reconcile), so the record hangs there once instead of at each caller. The first transition from a live status is logged; the write's own
 * result and errors are untouched, and an in-memory store stays synchronous.
 */
export function logPaneEnds(store: SpaceStore, deps: Omit<PaneEndLogDeps, "store">): void {
  const update = store.updatePaneCliSession.bind(store);
  const read = store.getPaneCliSession.bind(store);
  const full = { ...deps, store };
  store.updatePaneCliSession = (sessionId, patch, traceId) => {
    if (patch.status !== "EXITED" && patch.status !== "ERROR") return update(sessionId, patch, traceId);
    const status = patch.status;
    let before: MaybePromise<PaneCliSession | null>;
    try {
      before = read(sessionId);
      if (before instanceof Promise) before = before.catch(() => null);
    } catch {
      before = null;
    }
    return then(before, (session) => then(update(sessionId, patch, traceId), (result) => {
      if (session && session.purpose === "NORMAL" && session.status !== "EXITED" && session.status !== "ERROR") {
        const intent = takeIntent(session.paneId);
        void recordPaneEnd(full, { session, status, statusReason: patch.statusReason ?? result.statusReason, exitCode: patch.exitCode ?? null,
          traceId: traceId ?? HOST_EXIT_TRACE, ...(intent ? { intent } : {}) }).catch(deps.warn);
      }
      return result;
    }));
  };
}

/** Appends pane events to the active App diagnostics capture as this API's own client; one batch per event. */
export function paneDiagnosticsCapture(service: {
  getStatus(): Promise<{ isEnabled: boolean; captureId: string | null }>;
  ingestEventBatch(batch: AppDiagnosticsEventBatch): Promise<unknown>;
}): (event: PaneDiagnosticsEvent) => Promise<void> {
  const clientId = `server-api-${Date.now().toString(36)}-${process.pid}`;
  let sequence = 0;
  return async (event) => {
    const { isEnabled, captureId } = await service.getStatus();
    if (!isEnabled || !captureId) return;
    const at = new Date().toISOString(), seq = ++sequence;
    await service.ingestEventBatch({ captureId, clientId, batchId: `pane-${seq}`, firstSequence: seq, lastSequence: seq, startedAt: at, endedAt: at,
      droppedBeforeBatch: 0, events: [{ sequence: seq, occurredAt: at, category: "PANE", ...event }], snapshots: [] });
  };
}

/** F (operator 15/12): a close outside DELETE /api/panes/:id leaves the same `pane.close` audit row, naming who closed it. */
export async function auditPaneClose(store: Pick<SpaceStore, "recordAuditEvent">, pane: { id: string; roomId: string }, closedBy: PaneEndActor | "BROWSER_REAPER" | "RUNTIME_DISABLED" | "DOT" | "ROOM_AGENT", traceId: string): Promise<void> {
  // The close already happened: a failed audit row never fails it.
  try { await store.recordAuditEvent?.({ actorUserId: null, traceId, action: "pane.close", targetType: "pane", targetId: pane.id, metadata: { roomId: pane.roomId, closedBy } }); } catch { /* the close stands */ }
}
