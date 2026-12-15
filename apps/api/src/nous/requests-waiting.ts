import { createHash } from "node:crypto";
import { durationText } from "./digest.js";
import { openRequestsOf, type NousOpenRequest } from "./request-done.js";
import type { NousTurnItem } from "./turn-items.js";
import { namesRequest, OPEN_REPORTS } from "./work-claims.js";

/**
 * "Operator requests waiting" (operator 31/10 10:38 BKK «Αργείς περιμένω τόσα πράγματα»): every operator request (any age since 31/10) Nous
 * reported PENDING and nothing closed yet, with the pane doing it and that pane's state. The open requests are request-done.ts's
 * `request-done:open:` notes (Bruno/Bob, 31/10); this only renders them. Operator 31/10 10:47 BKK «Πάντα θα παίρνει νεο agent δεν θα
 * περιμένει ποτέ αλλο agent το πολύ 3 λεπτά!!»: a request whose text waits 3 minutes behind its busy pane goes to a new pane.
 */
export type WaitingRequest = Pick<NousOpenRequest, "key" | "messageId" | "summary" | "pane" | "openedAt"> & Partial<Pick<NousOpenRequest, "plan" | "tickets" | "release">>;
/** `work`: its newest report. */
export interface WaitingPane { label: string; status: string; since: string | null; work?: { status: string; summary: string } | null }
/** The oldest text waiting for a pane, and every after-turn schedule holding a text for it (its id, prompt text and source request). */
export interface QueuedText { at: string; schedules?: QueuedSchedule[]; held?: true }
/** `text`: the prompt and its source request id (what requestScheduleOf matches); `prompt`: the prompt alone (what a move sends). */
export interface QueuedSchedule { id: string; text: string; prompt: string }
export interface RequestWaits { words(messageId: string): string | null; pane(paneId: string): WaitingPane | null; queued(paneId: string): QueuedText | null }

/** The longest an operator request (or its next step) waits behind a busy pane before Nous opens a new pane for it. */
export const NOUS_OPERATOR_WAIT_MS = 180_000;

/** Every open request, oldest first (until 31/10 only those of the last 48 hours: an older one still open fell out of sight). */
export function waitingRequestsOf(notes: Array<{ key: string; text: string }>): WaitingRequest[] {
  return openRequestsOf(notes).sort((left, right) => left.openedAt.localeCompare(right.openedAt));
}

/** Texts waiting for each pane: Nous's held queue (nous_held) and Space Control's after-turn prompts still SCHEDULED; the oldest per pane. */
export function queuedTexts(records: Array<{ kind: string; actorId: string; key: string; value: unknown }>, owner: string): Map<string, QueuedText> {
  const queued = new Map<string, QueuedText>();
  const keep = (paneId: string, at: string) => {
    const entry = queued.get(paneId) ?? { at };
    if (at < entry.at) entry.at = at;
    queued.set(paneId, entry);
    return entry;
  };
  for (const record of records.filter((entry) => entry.actorId === owner)) {
    const value = record.value as { status?: string; items?: Array<{ heldAt?: string; model?: unknown; configure?: unknown }>; id?: string; condition?: string; createdAt?: string;
      sourceRequestId?: string; command?: { actions?: Array<{ kind?: string; operation?: string; text?: string; target?: { paneIds?: string[] } }> } };
    // A held model or configure change (13/11 nous_held:aqAaIJEF5B8q, Felix/Iris's model) is never a request's queued text.
    const heldText = value.items?.find((item) => !item.model && !item.configure);
    if (record.kind === "nous_held" && value.status === "HELD" && heldText?.heldAt) keep(record.key, heldText.heldAt).held = true;
    if (record.kind !== "schedule" || value.status !== "SCHEDULED" || value.condition !== "AFTER_TURN" || !value.createdAt) continue;
    for (const action of value.command?.actions ?? []) {
      if (action.kind !== "pane" || action.operation !== "prompt") continue;
      for (const paneId of action.target?.paneIds ?? []) {
        const entry = keep(paneId, value.createdAt);
        if (value.id) (entry.schedules ??= []).push({ id: value.id, text: [action.text, value.sourceRequestId].filter(Boolean).join("\n"), prompt: action.text ?? "" });
      }
    }
  }
  return queued;
}

/** Panes a prompt is still to reach (standing orders never close them): Nous's held queue and every Space Control schedule still to run. */
export function promptsComing(records: Array<{ kind: string; actorId: string; key: string; value: unknown }>, owner: string): Set<string> {
  const panes = new Set<string>();
  for (const record of records.filter((entry) => entry.actorId === owner)) {
    const value = record.value as { status?: string; command?: { actions?: Array<{ target?: { paneIds?: string[] } }> } };
    if (record.kind === "nous_held" && value.status === "HELD") panes.add(record.key);
    if (record.kind === "schedule" && (value.status === "SCHEDULED" || value.status === "RUNNING")) for (const action of value.command?.actions ?? []) for (const paneId of action.target?.paneIds ?? []) panes.add(paneId);
  }
  return panes;
}

/** A text for the request's pane has waited 3 minutes while that pane works on (or waits at) something else. */
export function waitsBehindBusyPane(pane: WaitingPane | null, queued: QueuedText | null, now: number, request?: Pick<WaitingRequest, "messageId">): boolean {
  return Boolean(pane && queued && (pane.status === "working" || pane.status === "waiting") && now - Date.parse(queued.at) >= NOUS_OPERATOR_WAIT_MS)
    && !(request && queuedForOthers(request, queued))
    // 5/12 (Eva/Emma on nous_msg:9fcf6cc9, its next step moved to a new pane, Iris, which did the request again): a pane working on this request keeps its own next step.
    && !(request?.messageId && pane?.work && OPEN_REPORTS.has(pane.work.status) && namesRequest(pane.work.summary, request.messageId));
}

// 30/11 Nous Upgrades/Andy: worked on nous_msg:2c74116f sent straight to it, its queued brief named three other requests, and Nous opened Emma for it too.
const queuedForOthers = (request: Pick<WaitingRequest, "messageId">, queued: QueuedText | null): boolean => {
  const texts = queued?.schedules?.map((schedule) => schedule.text) ?? [];
  return Boolean(!queued?.held && texts.length && !requestQueuedOf(request, queued) && texts.every((text) => /nous_msg:[0-9a-f]{8}/.test(text)));
};

// A quote beside the message id, every request listed; space_open_requests reads each one whole.
const wordsOf = (request: WaitingRequest, waits: RequestWaits) => quote((request.messageId && waits.words(request.messageId)) || request.summary);
/** The operator's words as a one-line quote of 160 characters; a longer one ends with "…" (space_open_requests reads it whole). */
export const quote = (words: string) => { const line = words.replace(/\s+/g, " ").trim(); return line.length > 160 ? `${line.slice(0, 159)}…` : line; };

/**
 * The request's own queued text: a schedule whose prompt text or source carries the request's id (nous_msg:ab12cd34… or its first 8 characters).
 * Any other text queued for that pane is someone else's (13/11: a HOLD note to Bruno/Jack was named as two requests' text and cancelled).
 */
export function requestScheduleOf(request: Pick<WaitingRequest, "messageId">, queued: QueuedText | null): string | null {
  return requestQueuedOf(request, queued)?.id ?? null;
}
export function requestQueuedOf(request: Pick<WaitingRequest, "messageId">, queued: QueuedText | null): QueuedSchedule | null {
  const short = request.messageId?.replace(/^nous_msg:/, "").slice(0, 8);
  return (short && short.length === 8 && queued?.schedules?.find((schedule) => schedule.text.includes(short))) || null;
}

/** The urgent inbox line for a request waiting behind a busy pane; it advises cancelling only the request's own queued text. */
export function requestWaitLine(request: WaitingRequest, waits: RequestWaits, notMoved?: string): string {
  const pane = waits.pane(request.pane!)!;
  const queued = waits.queued(request.pane!)!;
  const scheduleId = requestScheduleOf(request, queued);
  return `Operator request ${request.messageId ? `[${request.messageId}] ` : ""}«${wordsOf(request, waits)}» has waited 3+ min behind ${pane.label} (${pane.status}`
    + `${pane.since ? ` since ${pane.since.slice(11, 16)} UTC` : ""}; its text waits since ${queued.at.slice(11, 16)} UTC)${notMoved ? `; Space could not move it: ${notMoved}` : ""}: open a new pane for it now (space_open_panes) and send it there with alsoTo: true`
    + `${scheduleId ? `, then cancel the text queued for ${pane.label} (space_execute {"kind":"watch","operation":"cancel","id":"${scheduleId}"})` : ""}`
    + ". Never wait for a busy agent more than 3 minutes (operator 31/10).";
}

/** `notDone`: the Requests tab's Not done count (requests.ts), which space_open_requests lists as notDone. */
export function renderRequestsWaiting(requests: WaitingRequest[], waits: RequestWaits, now: number, notDone = 0): string {
  if (!requests.length && !notDone) return "";
  const line = (request: WaitingRequest) => {
    // 14/12 (DestockPlus): the operator's first words alone hid "both listings submitted", and a turn sent the request to a new pane again.
    const said = request.messageId ? waits.words(request.messageId) : null;
    const head = `- ${request.messageId ? `[${request.messageId}] ` : ""}«${wordsOf(request, waits)}»${said && said !== request.summary ? ` · last reported: «${quote(request.summary)}»` : ""}`
      + ` · ${durationText(now - Date.parse(request.openedAt))} ago`;
    // Goal e803a663: with no pane, the line names its other owner or the next act, never only "no pane".
    if (!request.pane) return `${head} · ${request.plan ? `plan ${request.plan}` : request.tickets?.length ? `waits on ${request.tickets.join(", ")}` : request.release ? `waits on ${request.release}`
      : "no owner: send it to a pane now (space_send_to_pane) and report it PENDING with that pane, or close it with its real outcome (space_open_requests close)"}`;
    const pane = waits.pane(request.pane);
    if (!pane) return `${head} · ${request.pane} is closed or gone`;
    const queued = waits.queued(request.pane);
    return `${head} · ${pane.label} ${pane.status}${pane.since ? ` since ${pane.since.slice(11, 16)} UTC` : ""}`
      + `${waitsBehindBusyPane(pane, queued, now, request) ? " · waits 3+ min behind a busy pane: open a new pane for it now" : ""}`;
  };
  return ["## Operator requests waiting (reported PENDING and still open, oldest first: move each one on now; never let one wait for a busy pane more than 3 minutes)",
    ...requests.map(line), ...(notDone ? [`Not done in the Requests tab: ${notDone} (space_open_requests notDone)`] : [])].join("\n");
}

/** The inbox line after Space moved the request's queued text to a new pane itself (operator 16/11 05:42Z). */
export function requestMovedLine(request: WaitingRequest, waits: RequestWaits, to: string): string {
  const pane = waits.pane(request.pane!)!;
  return `Operator request ${request.messageId ? `[${request.messageId}] ` : ""}«${wordsOf(request, waits)}» waited 3+ min behind ${pane.label} (${pane.status}): `
    + `Space moved its queued text to a new pane, ${to}, and cancelled it on ${pane.label}. Check that ${to} took it; the request's pane is now ${to}.`;
}

/**
 * Each minute, per request whose queued text has waited 3 minutes behind a busy pane: Space moves that text to a new pane itself (`move`:
 * operator 16/11 05:42Z «δεν θα περιμενει ποτε!!! αμεσως νεο pane»; FutureGrid waited 80 min behind Dino/Cody while only Nous was told), then
 * ONE urgent inbox line (soonMs, not the inbox batch) says where it went, or why it could not move and asks Nous to open the pane.
 * shortcut: remembered in memory, so an API restart may bring one more line for a request still waiting; persist it if that shows.
 */
/** The pane a move opened: the last "Opened 1 pane: … (pane:…)" (a full room first names the panes it closed; notes such as the effort note follow it: 11/12, 4 moves failed). */
export const openedPaneId = (result: string): string | null => [...result.matchAll(/Opened 1 pane: [^\n]*?\((pane:[^)]+)\)/g)].at(-1)?.[1] ?? null;

export function createRequestWaitAlerts(deps: {
  waits(owner: string): Promise<(RequestWaits & { requests: WaitingRequest[]; now: number }) | null>;
  notice(owner: string, key: string, line: string, items: NousTurnItem[]): Promise<void>;
  /** Opens a new pane like the busy one, sends it the prompt and cancels the schedule; `to` names the new pane, `why` a refusal. */
  move?(owner: string, request: WaitingRequest, schedule: QueuedSchedule): Promise<{ to: string } | { why: string }>;
}) {
  const alerted = new Set<string>();
  return async (owner: string): Promise<void> => {
    const waits = await deps.waits(owner);
    for (const request of waits?.requests.filter((entry) => entry.pane) ?? []) {
      const queued = waits!.queued(request.pane!);
      const key = `${request.key}|${queued?.at}`;
      if (alerted.has(key) || !waitsBehindBusyPane(waits!.pane(request.pane!), queued, waits!.now, request)) continue;
      alerted.add(key);
      // Hold A (plan clipboard:ZWJJdBgHm64Z): the turn that carries this line moves the request before it may answer NOTHING_NEW.
      const schedule = requestQueuedOf(request, queued);
      const moved = !deps.move ? null : !schedule?.prompt ? { why: "no queued schedule names this request, so its text is not known" }
        : await deps.move(owner, request, schedule).catch((error: unknown) => ({ why: error instanceof Error ? error.message : String(error) }));
      const line = moved && "to" in moved ? requestMovedLine(request, waits!, moved.to) : requestWaitLine(request, waits!, moved?.why);
      await deps.notice(owner, `request-waits:${request.key}`, line, [{ key: `request:${request.key}`, kind: "REQUEST", line, requestKey: request.key, pane: request.pane!,
        paneName: waits!.pane(request.pane!)!.label, ...(request.messageId ? { messageId: request.messageId } : {}) }]);
    }
  };
}

/** The meta key a requests sweep's inbox line carries for its state, so an API restart does not sweep the same requests again (standing-orders.ts). */
export const sweepSeenKey = (state: string) => `requestsSweep:${createHash("sha256").update(state).digest("hex").slice(0, 16)}`;

/** A card or decision still waiting on the operator, with the ids that name it: its own, its decision's, its notification's and the files it shows. */
export interface OperatorWait { id: string; names: readonly string[] }
const idPart = (id: string) => id.slice(id.indexOf(":") + 1).toLowerCase();
/**
 * queue 3/12 REVIEW (pending request age without an act: HeyGen v2 pushed each sweep while its decision card, showing artifact:LM1EY5ByelrZ, waited):
 * the operator's waiting card or decision a request's own summary names (full id, an 8+ hex short id, or a file it shows); null when none.
 */
export function operatorWaitOf(summary: string, waits: readonly OperatorWait[]): string | null {
  const tokens = (summary.match(/[\w:./~-]{8,}/g) ?? []).map((token) => token.replace(/[.:]+$/, ""));
  const named = (token: string, name: string) => token === name || (/^[0-9a-f]{8,}$/i.test(idPart(token)) && idPart(name).startsWith(idPart(token)));
  return waits.find((wait) => tokens.some((token) => wait.names.some((name) => named(token, name))))?.id ?? null;
}
const filesOf = (files: unknown): string[] => Array.isArray(files) ? files.flatMap((file: unknown) => typeof file === "string" ? [file]
  : typeof (file as { artifactId?: unknown } | null)?.artifactId === "string" ? [(file as { artifactId: string }).artifactId] : []) : [];
/** The waits operatorWaitOf reads: Needs you cards still waiting (their files) and open decisions (their card and files). */
export function operatorWaitsFrom(cards: ReadonlyArray<{ id: string; payload: Record<string, unknown> }>,
  decisions: ReadonlyArray<{ id: string; refs: { notificationId?: string | undefined; files?: string[] | undefined } }>): OperatorWait[] {
  return [...cards.map((card) => ({ id: card.id, names: [card.id, ...filesOf(card.payload.files)] })),
    ...decisions.map((decision) => ({ id: decision.id, names: [decision.id, ...(decision.refs.notificationId ? [decision.refs.notificationId] : []), ...filesOf(decision.refs.files)] }))];
}
