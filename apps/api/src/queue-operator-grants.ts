import type {} from "./request-context.js";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { CliBridgeClaims } from "./mail-copilot/agent-routes.js";
import { withoutNegatedRelease } from "./nous/guardrails.js";
import { BROWSER_IDLE_DEFAULT_MINUTES, type Pane } from "@space/contracts";
import { isCliPane } from "./pane-guards.js";
import { defaultDeployQueueRoot } from "./deploy-queue.js";
import { lastSpacePromptAt, nousOpened, onSpacePrompt, spacePromptAt } from "./space-prompts.js";

/**
 * Grants for the merge queue's operator-only commands (hardening plan clipboard:sFj1wGEY473i step 5): `space-queue
 * promote`, `approve <ticket>` and setting `default-target` run only with one (scripts/space-queue-operator-grant.mjs
 * verifies it with the same key). The API signs one for the operator's own Settings → Releases actions, and for a pane
 * the server itself tells to run the command on the operator's authorization: an approved Nous decision, the "May
 * promote dev to stable" allowance, an Away PROMOTE grant, or the operator typing "promote" (2026-10-21) or `space-queue approve <ticket>` (19/12)
 * into the pane themselves. That pane fetches its grant once, within 30 minutes. Held grants and promote lines survive
 * API restarts in a state file (a promote's own stable deploy restarts the API; 2026-10-21 lost the operator's grant that way).
 * So do the prompt marks (who prompted each pane, and when; 28/11 plan clipboard:CTVaL1V3kAFM step 1): a restart made the
 * operator's own pane read as nobody's, and a pane Nous had prompted read as never prompted.
 */
export const queueOperatorGrantPath = "/api/cli/queue-operator-grant";
const keyLabel = "space-queue-operator-grant/v1";
const GRANT_TTL_SECONDS = 300;
const PENDING_MS = 30 * 60_000;

let signingSecret: string | null = null;
let stateFile: string | null = null;
type Held = { op: string; by: string; until: number };
const pending = new Map<string, Held>();

/** A person in the operator's own session; never an agent's broker, proof or automation session (hardening plan step 5). */
export const isOperatorPerson = (user: FastifyRequest["user"]): boolean =>
  user?.role === "ADMIN" && !user.automationScope && !user.brokerScope && !user.proofScope && (!user.mobile || user.mobile.person);

/**
 * Whether a line this request submits to a pane may hold a promote grant: the operator in person at their own browser, never
 * a mobile app's device session (Nous Pro security review P0-1, 2026-10-31: a phone's pane board answer "promote it" granted one).
 */
export const grantsFromOperatorLine = (request: FastifyRequest): boolean => isOperatorPerson(request.user) && !request.appSession;

/** `file` keeps held grants across restarts (null: memory only, tests). */
export function configureQueueOperatorGrants(sessionSecret: string, file: string | null = null): void {
  signingSecret = sessionSecret;
  stateFile = file;
  loadState();
  onSpacePrompt(() => saveState(Date.now()));
}

// Each held grant in the file carries a MAC, so a written-in entry holds nothing.
const heldMac = (paneId: string, held: Held) => createHmac("sha256", createHmac("sha256", signingSecret!).update(`${keyLabel}/held`).digest())
  .update(JSON.stringify([paneId, held.op, held.by, held.until])).digest("base64url");

function loadState(): void {
  if (!stateFile || !signingSecret) return;
  try {
    const saved = JSON.parse(readFileSync(stateFile, "utf8")) as { pending: [string, Held & { mac?: string }][]; lines: [string, PromoteLine][]; marks?: PromptMarks };
    for (const [paneId, { mac, ...held }] of saved.pending) if (mac === heldMac(paneId, held)) pending.set(paneId, held);
    for (const [paneId, line] of saved.lines) {
      if (typeof line.at === "number" && (line.usedAt === null || typeof line.usedAt === "number")) promoteLines.set(paneId, line);
    }
    // A file written before 28/11 has no marks.
    for (const [paneId, at] of saved.marks?.space ?? []) if (Number.isFinite(at)) spacePromptAt.set(paneId, at);
    for (const [paneId, at] of saved.marks?.operator ?? []) if (Number.isFinite(at)) operatorLineAt.set(paneId, at);
    for (const paneId of saved.marks?.first ?? []) operatorFirst.add(paneId);
  } catch { /* no file yet, or unreadable: nothing held */ }
}

function saveState(nowMs: number): void {
  if (!stateFile || !signingSecret) return;
  const held = [...pending].filter(([, entry]) => entry.until >= nowMs).map(([paneId, entry]) => [paneId, { ...entry, mac: heldMac(paneId, entry) }]);
  try {
    const marks: PromptMarks = { space: [...spacePromptAt], operator: [...operatorLineAt], first: [...operatorFirst] };
    writeFileSync(`${stateFile}.${process.pid}.tmp`, `${JSON.stringify({ pending: held, lines: [...promoteLines], marks })}\n`, { mode: 0o600 });
    renameSync(`${stateFile}.${process.pid}.tmp`, stateFile);
  } catch (error) {
    process.stderr.write(`queue-operator-grants: held grants were not saved (${(error as Error).message}); they last until the API restarts.\n`);
  }
}

/** The operator-only queue command a text asks for: `promote` or `approve:<ticket>`; null for anything else. */
export function queueOperatorOp(raw: string): string | null {
  const text = withoutNegatedRelease(raw);
  const commands = queueCommands(text);
  const approve = commands.find(({ verb, ticket }) => verb === "approve" && ticket);
  if (approve) return `approve:${approve.ticket}`;
  return commands.some(({ verb }) => verb === "promote") ? "promote" : null;
}

/** Every `space-queue <verb> [ticket]` written in a text, in order. */
export const queueCommands = (text: string): Array<{ verb: string; ticket: string | null }> =>
  [...text.matchAll(/space-queue\s+([a-z]+(?:-[a-z]+)*)\b(?:\s+(q-\d{8}-\d{6}-[0-9a-f]{4})\b)?/gi)].map((match) => ({ verb: match[1]!.toLowerCase(), ticket: match[2] ?? null }));

/** Signs a five-minute grant for exactly `op`; `by` names the authorization (kept in the queue's audit log). */
export function signQueueOperatorGrant(op: string, by: string, nowMs = Date.now()): string {
  if (!signingSecret || signingSecret.length < 16) throw new Error("Queue operator grants are not configured.");
  const key = createHmac("sha256", signingSecret).update(keyLabel).digest();
  const body = Buffer.from(JSON.stringify({ op, by, exp: Math.floor(nowMs / 1000) + GRANT_TTL_SECONDS, nonce: randomUUID() })).toString("base64url");
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

/**
 * The server is about to have this pane run `text` on the operator's authorization: hold the grant it asks for. `only`
 * limits it to one operation (a pane's own screen never earns more than the promote the operator's allowance covers).
 */
export function allowPaneQueueCommand(paneId: string, text: string, by: string, options: { only?: "promote"; nowMs?: number } = {}): string | null {
  const op = queueOperatorOp(text);
  if (!op || (options.only && op !== options.only)) return null;
  const nowMs = options.nowMs ?? Date.now();
  pending.set(paneId, { op, by, until: nowMs + PENDING_MS });
  saveState(nowMs);
  return op;
}

const typedLines = new Map<string, string>();
const PROMOTE_WORD = /\bpromote\b|προ[ωώ]θ/i;
// shortcut: a negation anywhere in the line withholds the grant; the pane's agent still reads what the operator meant.
const NEGATION = /\b(no|not|never|don['’]?t|wait)\b|(?:^|[\s,.!;:?"'«»()])(μη|μην|όχι|οχι|δεν|ποτέ|ποτε|περίμενε|περιμενε)(?=[\s,.!;:?"'«»()]|$)/i;
// Escape sequences (bracketed paste markers, arrows) and command flags are not words of the sentence: the Promote
// shortcut's own text ends "(space-queue promote --wait)", and "--wait" withheld every grant it asked for (2026-10-21).
// eslint-disable-next-line no-control-regex -- matching terminal escape and control characters is the point
const TERMINAL_CONTROL = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[@-_]|[\x00-\x08\x0b-\x1f\x7f]/g;
const COMMAND_FLAG = /(^|\s)--[a-z][\w-]*/gi;

/** Whether a line asks to promote: null when it does not; else the negation word that withholds the grant, or null. */
export function promoteLineVerdict(raw: string): { negation: string | null } | null {
  const line = raw.replace(TERMINAL_CONTROL, "");
  if (!PROMOTE_WORD.test(line)) return null;
  const negation = NEGATION.exec(line.replace(COMMAND_FLAG, "$1"));
  return { negation: negation ? negation[1] ?? negation[2]! : null };
}

/** Where the operator in person submitted a line: terminal keys, the pane's local draft, or the Nous pane board reply. */
export type OperatorLineSource = "pane-prompt" | "local-composer" | "pane-board";
// The last promote line per pane, so a refusal names why (the line itself is never kept).
type PromoteLine = { at: number; negation: string | null; usedAt: number | null };
const promoteLines = new Map<string, PromoteLine>();

/**
 * A line the operator in person submitted to a pane (the caller checks `grantsFromOperatorLine`): one that asks to promote with
 * no negation holds the promote grant for that pane, so the pane may run `space-queue promote` once within 30 minutes.
 */
export function noteOperatorPromoteLine(paneId: string, line: string, source: OperatorLineSource, nowMs = Date.now()): void {
  if (line.trim()) noteOperatorLine(paneId, nowMs, line);
  // Operator 19/12: their own `space-queue approve <ticket>` line approves exactly that ticket, as a promote line does.
  const approve = queueOperatorOp(line.replace(TERMINAL_CONTROL, ""));
  if (approve?.startsWith("approve:")) {
    pending.set(paneId, { op: approve, by: `operator:${source}`, until: nowMs + PENDING_MS });
    saveState(nowMs);
    return;
  }
  const verdict = promoteLineVerdict(line);
  if (!verdict) return;
  promoteLines.delete(paneId);
  promoteLines.set(paneId, { at: nowMs, negation: verdict.negation, usedAt: null });
  if (promoteLines.size > 1000) promoteLines.delete(promoteLines.keys().next().value!);
  if (!verdict.negation) {
    pending.set(paneId, { op: "promote", by: `operator:${source}`, until: nowMs + PENDING_MS });
    // Operator 19/12 (option A): the same line lets this pane approve the stable hotfixes it submitted itself, for 30 minutes.
    pending.set(paneId + OWN_HOTFIX, { op: "approve-own", by: `operator:${source}`, until: nowMs + PENDING_MS });
  }
  saveState(nowMs);
}

/**
 * Operator turns (7/11 01:08 BKK, plan clipboard:1NF6u6gcCwtj): a prompt the operator in person typed or sent into a pane (every caller of
 * noteOperatorPromoteLine checks `grantsFromOperatorLine`; Nous, agents and the scheduler never reach it) makes that pane a priority pane,
 * which Space Gateway's pace cap never holds, until its turn stops working plus OPERATOR_TURN_GRACE_MS (Nous's paceExemptions).
 */
export const OPERATOR_TURN_GRACE_MS = 5 * 60_000;
const operatorLineAt = new Map<string, number>();
// Panes whose first prompt was the operator's line, before any of Space's (operatorPaneReason).
const operatorFirst = new Set<string>();
// The prompt marks as the state file keeps them: Space's last prompt and the operator's last line per pane, and `operatorFirst`.
// shortcut: a deleted pane's marks stay (about 60 bytes each; 522 pane rows on 28/11), drop them on pane delete if the file passes a megabyte.
type PromptMarks = { space: [string, number][]; operator: [string, number][]; first: string[] };
const operatorLineListeners = new Set<() => void>();
/** How long a line the operator typed into a pane counts as their order there (operatorLinesSince; mail-copilot/operator-line-order.ts). */
export const OPERATOR_ORDER_MS = 2 * 3_600_000;
// The operator's own lines per pane in the last OPERATOR_ORDER_MS, lowercased, in memory only (never logged or saved; a restart forgets them).
const operatorLines = new Map<string, Array<{ at: number; text: string }>>();
function noteOperatorLine(paneId: string, nowMs: number, text: string): void {
  // Only a pane's first line in a minute pushes the list again (each Enter would otherwise).
  const fresh = nowMs - (operatorLineAt.get(paneId) ?? -Infinity) >= 60_000;
  if (lastSpacePromptAt(paneId) === -Infinity) operatorFirst.add(paneId);
  operatorLineAt.set(paneId, nowMs);
  for (const [id, lines] of operatorLines) {
    const kept = lines.filter((line) => nowMs - line.at < OPERATOR_ORDER_MS);
    if (kept.length) operatorLines.set(id, kept); else operatorLines.delete(id);
  }
  operatorLines.set(paneId, [...(operatorLines.get(paneId) ?? []), { at: nowMs, text: text.toLowerCase() }]);
  saveState(nowMs);
  if (fresh) for (const listener of operatorLineListeners) listener();
}
// Operator 8/11 20:08 BKK: who prompted each pane last (Space's prompts: space-prompts.ts).
/** Whether the operator in person sent this pane its newest prompt (the pane works or answered for them). */
export const operatorPromptedLast = (paneId: string): boolean => (operatorLineAt.get(paneId) ?? -Infinity) > lastSpacePromptAt(paneId);
/** `operatorPromptedLast` while it still says something: a line older than OPERATOR_ORDER_MS holds nothing (operator 22/12), for readers that know no turn state. */
export const operatorPromptedRecently = (paneId: string, nowMs = Date.now()): boolean =>
  operatorPromptedLast(paneId) && nowMs - operatorLineAt.get(paneId)! < OPERATOR_ORDER_MS;
/** What the operator in person typed into this pane in the last OPERATOR_ORDER_MS, while they (not Space) prompted it last; [] otherwise. */
export const operatorLinesSince = (paneId: string, nowMs = Date.now()): string[] => !operatorPromptedLast(paneId) ? []
  : (operatorLines.get(paneId) ?? []).filter((line) => nowMs - line.at < OPERATOR_ORDER_MS).map((line) => line.text);
/** The panes the operator in person sent a line to within OPERATOR_TURN_GRACE_MS: no Space Link acts on them (mobile/channel.ts dispatch). */
export const operatorHeldPanes = (nowMs = Date.now()): string[] => [...operatorLineAt].filter(([, at]) => nowMs - at < OPERATOR_TURN_GRACE_MS).map(([paneId]) => paneId);
/** When this pane last got a prompt from anyone (the operator in person or Space), -Infinity when it never got one. */
export const lastPromptAt = (paneId: string): number => Math.max(operatorLineAt.get(paneId) ?? -Infinity, lastSpacePromptAt(paneId));
/** Who prompted the pane, however long ago: it holds a pane only with "Close your own panes too" off (operatorPaneReason); every other hold is operatorWorkHold's. */
export const operatorPromptReason = (paneId: string): string | null =>
  operatorPromptedLast(paneId) ? "the operator prompted it last" : operatorFirst.has(paneId) ? "the operator gave it its first prompt" : null;
/**
 * Plan clipboard:CTVaL1V3kAFM decision A (operator 28/11: Nous's work went into the operator's own pane with no guard): why this pane takes no
 * work from Nous now, null when it may. Only a pane they prompted last, while its turn runs and OPERATOR_TURN_GRACE_MS after it settled or they
 * last typed there; then it is a pane like any other, so the board lists no pane the send refuses. Operator 22/12: a line they once typed (their
 * first prompt, a last prompt of days ago) is no standing rule; standing rules are settings, saved memory and lessons.
 */
export function operatorWorkHold(paneId: string, working: boolean, since: string | null, nowMs = Date.now(), graceMs = OPERATOR_TURN_GRACE_MS): string | null {
  const settled = Math.max(Date.parse(since ?? "") || -Infinity, operatorLineAt.get(paneId) ?? -Infinity);
  return operatorPromptedLast(paneId) && (working || nowMs - settled < graceMs) ? "the operator prompted it last" : null;
}
/** How long after its turn settled, or they last typed there, a pane the operator prompted stays theirs to close (operatorCloseHold). */
// Operator 13/12: the owner's "Close unused browsers and CLI panes after" (browserIdle) sets it; this is its default.
export const OPERATOR_PANE_IDLE_MS = BROWSER_IDLE_DEFAULT_MINUTES * 60_000;
/**
 * Operator 3/12 23:19 BKK nous_msg:d88f2456 («Κανένα άλλο pane δεν είναι δικό μου … έπρεπε να μπορείς να τα κλείσεις ακόμα και δικά μου»): one line
 * they typed once kept a Nous pane "the operator's" for good (17 close refusals that day). With "Close your own panes too" on (`closeOwn`), a pane
 * they prompted is theirs only while its turn runs and OPERATOR_PANE_IDLE_MS after; off, or a fresh pane they opened, as operatorPaneReason.
 */
export function operatorCloseHold(pane: Pick<Pane, "id" | "mode" | "createdAt">, closeOwn: boolean, working: boolean, since: string | null, nowMs = Date.now(), idleMs = OPERATOR_PANE_IDLE_MS): string | null {
  const why = operatorPaneReason(pane, nowMs);
  return why && closeOwn && operatorPromptReason(pane.id) ? operatorWorkHold(pane.id, working, since, nowMs, idleMs) : why;
}
/** A CLI pane Space never prompted is the operator's this long after it opened (operatorPaneReason). */
export const OPERATOR_FRESH_PANE_MS = 30 * 60_000;
/**
 * Operator 21/11 23:27 BKK nous_msg:63896af5 («σταματα ν αμου κλεινεις πραθυρα antigravity που δουλευω εγω στο room dino»: Dino/Finn closed 75 s after
 * the operator opened it, at "Needs input"): why this pane is the operator's own, null when it is not. A fresh pane they opened, or with "Close your
 * own panes too" off any pane they prompted; with it on, operatorCloseHold bounds the prompt to their time on the pane.
 */
export function operatorPaneReason(pane: Pick<Pane, "id" | "mode" | "createdAt">, nowMs = Date.now(), afterOperatorGrace = false): string | null {
  // afterOperatorGrace: the load hand-out (nous_msg:694ff0a9) may give work to a pane the operator prompted once their turn's grace passed.
  const prompted = afterOperatorGrace ? null : operatorPromptReason(pane.id);
  if (prompted) return prompted;
  const age = nowMs - Date.parse(pane.createdAt);
  if (isCliPane(pane) && !nousOpened.has(pane.id) && lastSpacePromptAt(pane.id) === -Infinity && age < OPERATOR_FRESH_PANE_MS) return `opened ${Math.max(0, Math.round(age / 60_000))} min ago and Space never prompted it`;
  return null;
}
/** Called when a pane gets the operator's first line in a minute (Nous pushes the priority panes at once); returns the unsubscribe. */
export function onOperatorLine(listener: () => void): () => void {
  operatorLineListeners.add(listener);
  return () => { operatorLineListeners.delete(listener); };
}
/**
 * The panes on an operator's turn now. `alive` holds each turn's last sign of life between calls: the operator's line, then every call that
 * finds the pane still working; a turn not seen working for OPERATOR_TURN_GRACE_MS has ended (a later Nous prompt there is not the operator's).
 */
export async function operatorTurnPanes(alive: Map<string, number>, working: (paneIds: string[]) => Promise<ReadonlySet<string>>, nowMs = Date.now()): Promise<string[]> {
  for (const [paneId, at] of operatorLineAt) if (at > (alive.get(paneId) ?? -Infinity) && nowMs - at < OPERATOR_TURN_GRACE_MS) alive.set(paneId, at);
  for (const [paneId, last] of alive) if (nowMs - last >= OPERATOR_TURN_GRACE_MS) alive.delete(paneId);
  if (!alive.size) return [];
  const busy = await working([...alive.keys()]).catch(() => new Set<string>());
  for (const paneId of alive.keys()) if (busy.has(paneId)) alive.set(paneId, nowMs);
  return [...alive.keys()];
}

/** Keystrokes the operator types into a pane from their own browser (the caller checks `grantsFromOperatorLine`): each submitted line. */
export function noteOperatorPaneInput(paneId: string, data: string, nowMs = Date.now()): void {
  let line = typedLines.get(paneId) ?? "";
  for (const ch of data) {
    if (ch === "\r") {
      noteOperatorPromoteLine(paneId, line, "pane-prompt", nowMs);
      line = "";
    } else if (ch === "\x7f" || ch === "\b") line = line.slice(0, -1);
    else if (ch === "\x03" || ch === "\x15") line = "";
    else line = (line + ch).slice(-2000);
  }
  typedLines.set(paneId, line);
}

/** This pane's held grant for `op`, once. */
export function takePaneQueueGrant(paneId: string, op: string, nowMs = Date.now()): string | null {
  const held = pending.get(paneId);
  if (!held || held.op !== op || held.until < nowMs) return null;
  pending.delete(paneId);
  const line = promoteLines.get(paneId);
  if (held.by.startsWith("operator:") && line) line.usedAt = nowMs;
  saveState(nowMs);
  return signQueueOperatorGrant(op, held.by, nowMs);
}

const OWN_HOTFIX = "#own-hotfix";

/** A grant for `approve:<ticket>` when the operator's promote line in this pane still holds and this pane submitted that waiting hotfix; never a lock change. */
export async function ownHotfixApprovalGrant(paneId: string, op: string, nowMs = Date.now(), queueRoot = defaultDeployQueueRoot): Promise<string | null> {
  const held = pending.get(paneId + OWN_HOTFIX);
  const ticketId = /^approve:(q-\d{8}-\d{6}-[0-9a-f]{4})$/.exec(op)?.[1];
  if (!held || held.until < nowMs || !ticketId) return null;
  // shortcut: ticket files are agent-writable, so `submitter` is the submitter's own claim; check a queue-owned record once tickets/ is locked down.
  type Ticket = { status?: unknown; lockChange?: unknown; submitter?: { paneId?: unknown } } | null;
  const ticket = await readFile(join(queueRoot, "tickets", `${ticketId}.json`), "utf8").then((text) => JSON.parse(text) as Ticket, () => null);
  if (ticket?.status !== "AWAITING_APPROVAL" || ticket.lockChange === true || ticket.submitter?.paneId !== paneId) return null;
  return signQueueOperatorGrant(op, `${held.by}:own-hotfix`, nowMs);
}

const utcClock = (ms: number) => new Date(ms).toISOString().slice(11, 16);

/** Why this pane holds no grant for `op`, as exactly as the server knows it. */
export function paneQueueGrantRefusal(paneId: string, op: string, nowMs = Date.now()): string {
  const held = pending.get(paneId);
  if (held && held.until >= nowMs && held.op !== op) return `this pane holds a grant for ${held.op}, not ${op}`;
  if (op !== "promote") return "no approved Nous decision, Settings → Releases action, `space-queue approve <ticket>` line you typed into this pane, or promote line you typed here for a hotfix this pane submitted, in the last 30 minutes authorized it";
  const line = promoteLines.get(paneId);
  if (!line) return "no line you typed or sent into this pane from your own browser asked to promote";
  const when = `your line at ${utcClock(line.at)} UTC`;
  if (line.negation) return `${when} had the word "${line.negation}"`;
  if (line.usedAt !== null) return `${when} was already used by the promote at ${utcClock(line.usedAt)} UTC (one promote per line)`;
  if (line.at + PENDING_MS < nowMs) return `${when} is older than 30 minutes`;
  return `${when} asked to promote, but another grant replaced it`;
}

export function registerQueueOperatorGrantRoute(app: FastifyInstance, deps: {
  routeOptions: Record<string, unknown>;
  requireBridge(request: FastifyRequest, reply: FastifyReply): Promise<{ claims: CliBridgeClaims } | null>;
  queueRoot?: string;
}): void {
  app.post(queueOperatorGrantPath, deps.routeOptions, async (request, reply) => {
    const bridge = await deps.requireBridge(request, reply);
    if (!bridge) return reply;
    const op = (request.body as { op?: unknown } | undefined)?.op;
    // format: id-prefix
    if (typeof op !== "string" || !/^(?:promote|approve:q-\d{8}-\d{6}-[0-9a-f]{4}|default-target:(?:dev|stable))$/.test(op)) {
      return reply.code(400).send({ error: { code: "INVALID_OP", message: "op is promote, approve:<ticket> or default-target:<dev|stable>." } });
    }
    const grant = takePaneQueueGrant(bridge.claims.paneId, op) ?? await ownHotfixApprovalGrant(bridge.claims.paneId, op, Date.now(), deps.queueRoot);
    if (!grant) {
      const reason = paneQueueGrantRefusal(bridge.claims.paneId, op);
      request.log.info({ event: "queue_operator_grant.refused", paneId: bridge.claims.paneId, op, reason }, "No operator grant for the pane.");
      return reply.code(403).send({ error: { code: "NO_OPERATOR_GRANT", message: `No operator grant for this pane: ${reason}.`, reason } });
    }
    return { grant };
  });
}
