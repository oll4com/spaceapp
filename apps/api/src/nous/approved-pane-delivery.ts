import { cliToggleRuntimeIds, type NousDecision, type NousHoldCode, type NousDecisionAction, type Pane, type Room } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import type { RoomPaneObservation } from "../room-pane-control.js";
import { isCliPane } from "../pane-guards.js";
import { allowPaneQueueCommand } from "../queue-operator-grants.js";
import { paneLabel } from "./digest.js";
import type { HeldDispatch } from "./held-dispatch.js";

/**
 * Operator nous_msg:1d430271 (3/12 13:32 BKK): an approved text that does not reach its pane is a bug, and a failed delivery never
 * makes Nous ask the operator again. Two approved Warm answers to Eva/Paul (an idle OpenCode pane) ended "Not answered: … prompt
 * changed" because its screen had been redrawn (another size) in the 35 s before the yes; Nous then asked a second and a third time.
 */

/** A pane Space cannot type a prompt into: a shell terminal, or a pane with no CLI (R42; space_send_to_pane holds a send to it). */
export const noAiCliPane = (pane: Pick<Pane, "mode" | "terminalRuntimeId">): boolean =>
  pane.mode === "TERMINAL" ? !(cliToggleRuntimeIds as readonly string[]).includes(pane.terminalRuntimeId ?? "") : !isCliPane(pane);
/** E (engproj:VrLm7dDFstL7): an approved text for such a pane fails at once instead of waiting forever for a prompt that never comes. */
export const needsCliPane = (pane: Pane) => `${paneLabel(pane)} has no AI CLI (runtime ${pane.terminalRuntimeId ?? "none"}): the approved text needs a pane with a CLI; nothing typed. `
  + "Send it to a CLI pane of the room (space_send_to_pane), or start a CLI there first.";

/** How long an approval the pane never received stays Nous's to carry out without a new ask (the operator's "approved a moment ago"). */
export const APPROVAL_REUSE_MS = 24 * 60 * 60_000;
/**
 * An approved PANE_TEXT whose action did not reach the pane: a failure, the old silent refusal, a run the API restart cut, or a hold for
 * the next empty prompt, also after a reopen (the held queue writes "Delivered …" or Failed when it delivers or gives the text back, so a
 * "Held for" outcome whose item left the queue never arrived; a re-run checks the queue first and sends nothing twice).
 */
// 9/12 Bruno/Andy (decision 70a26f8b): "Reopened Andy; Held for …" was not read as held, so the queue dropped the approved text unsent and Nous could not re-run it.
const UNDELIVERED_OUTCOME = /^(?:Failed|Not answered|Not run)\b|^(?:Reopened [^;]+; )?Held for /;
/** The failure of an answer whose CLI session is gone: its question went with it, so this approval is never carried out again. */
export const SESSION_GONE = "the approved question went with that CLI session";

export const undeliveredOutcome = (outcome: string | null): outcome is string => outcome !== null && UNDELIVERED_OUTCOME.test(outcome);
/** 5/12 Felix/Finn: an "Answered …" approval whose question (same fingerprint) is still on screen did not reach it either. */
const missedOutcome = (outcome: string | null, stillOnScreen: boolean): outcome is string => undeliveredOutcome(outcome) || (stillOnScreen && /^Answered\b/.test(outcome ?? ""));
/**
 * 3/12 Bruno/Iris (idle 20 h, −96 Idle open panes): decision d11a1b90's approved answer reached the pane after its question, yet every
 * later send was refused as "its last answer asks the operator". An approved pane text Space delivered after `since` answered it.
 */
export const approvalAnsweredSince = (paneId: string, since: string, decisions: readonly NousDecision[]): boolean => decisions.some((decision) =>
  decision.status === "APPROVED" && decision.action?.type === "PANE_TEXT" && decision.action.paneId === paneId && decision.answeredAt !== null
  && Date.parse(decision.answeredAt) >= Date.parse(since) && decision.outcome !== null && !undeliveredOutcome(decision.outcome));
/** The outcome mark of a re-run (createApprovedRedeliver). */
export const RERUN_MARK = "(re-run on the operator's approval";
const sameText = (left: string, right: string) => left.replace(/\s+/g, " ").trim().toLowerCase() === right.replace(/\s+/g, " ").trim().toLowerCase();

/** What Nous is about to send, answer or ask for one pane; `fingerprint` when it answers the question on screen. */
export interface PaneTextWant { roomId: string; paneId: string; text: string; fingerprint?: string }

/**
 * The newest approved non-RELEASE PANE_TEXT decision for this pane, answered within the reuse window, whose text never reached it and
 * which is the same thing Nous wants now: the same text and, when Nous answers a question on screen, an answer to that same question
 * (a lone "yes" approved for another question never stands for this one). RELEASE keeps its own resend rules (release-redeliver.ts).
 */
export function undeliveredPaneApproval(want: PaneTextWant, decisions: readonly NousDecision[], nowMs = Date.now()): NousDecision | null {
  return decisions.filter((decision) => decision.status === "APPROVED" && decision.category !== "RELEASE" && decision.action?.type === "PANE_TEXT"
    && decision.action.paneId === want.paneId && sameText(decision.action.text, want.text)
    && (!want.fingerprint || (decision.action.mode === "ANSWER" && decision.action.fingerprint === want.fingerprint))
    && missedOutcome(decision.outcome, Boolean(want.fingerprint)) && !decision.outcome.includes(SESSION_GONE) && decision.answeredAt !== null && nowMs - Date.parse(decision.answeredAt) <= APPROVAL_REUSE_MS)
    .sort((left, right) => Date.parse(right.answeredAt!) - Date.parse(left.answeredAt!))[0] ?? null;
}

export interface ApprovedRedeliverDeps {
  getDecision(owner: string, id: string): Promise<NousDecision | null>;
  /** The server's executeAction with retry on (a missing fingerprint is no longer "the same question"). */
  executeAction(decision: NousDecision, retry: true): Promise<string>;
  setOutcome(owner: string, id: string, outcome: string): Promise<unknown>;
  audit(owner: string, traceId: string, id: string, metadata: Record<string, unknown>): Promise<unknown>;
  /** Whether this decision's text still waits in the pane's held queue; null when there is no held queue. */
  queued: ((owner: string, paneId: string, decisionId: string) => Promise<boolean>) | null;
}

/**
 * Re-runs an approved pane text its pane never got, on that approval (no new ask); the outcome and the audit cite the approval.
 * Throws when the decision is not such an approval or the re-run fails again.
 */
export function createApprovedRedeliver(deps: ApprovedRedeliverDeps) {
  const running = new Set<string>();
  return async (owner: string, id: string, traceId: string): Promise<{ decision: NousDecision; outcome: string }> => {
    const decision = await deps.getDecision(owner, id);
    if (decision?.status !== "APPROVED" || decision.action?.type !== "PANE_TEXT"
      || !missedOutcome(decision.outcome, decision.action.mode === "ANSWER" && Boolean(decision.action.fingerprint)) || decision.outcome.includes(SESSION_GONE)) {
      throw new Error(`Decision ${id} is not an approved pane text its pane missed.`);
    }
    if (running.has(id)) return { decision, outcome: "Already being carried out on this approval; nothing sent twice." };
    if (deps.queued && await deps.queued(owner, decision.action.paneId, id)) return { decision, outcome: `${decision.outcome} It still waits there; nothing sent twice.` };
    running.add(id);
    try {
      const outcome = await deps.executeAction(decision, true).catch((error: unknown) => `Failed: ${error instanceof Error ? error.message : String(error)}`);
      const marked = `${outcome.slice(0, 1_800)} ${RERUN_MARK} of ${decision.answeredAt?.slice(0, 16).replace("T", " ") ?? "?"} UTC, no new ask)`;
      await deps.setOutcome(owner, id, marked);
      const paneId = decision.action.paneId;
      await Promise.resolve().then(() => deps.audit(owner, traceId, id, { paneId, previousOutcome: decision.outcome, outcome: marked, approvedAt: decision.answeredAt }))
        .catch(() => undefined);
      if (/^Failed\b/.test(outcome)) throw new Error(marked);
      return { decision, outcome: marked };
    } finally { running.delete(id); }
  };
}

export interface ApprovedRerunDeps {
  decisions(owner: string): Promise<NousDecision[]>;
  redeliver(owner: string, decisionId: string, traceId: string): Promise<{ decision: NousDecision; outcome: string }>;
  label(paneId: string): Promise<string>;
}

/**
 * Operator nous_msg:1d430271 «εχεις την εγκριση μου προχωρησε το χωρις να με ρωτησεις δευτερη φορα»: where the same text for the same
 * pane would go to the operator again (an ask, or a hold that sends Nous to ask), the approval of the last 24 h that never reached that
 * pane is carried out instead and no decision is created. Null when there is none. `failNote` ends a failed re-run's line.
 */
export async function approvedRerunOutcome(deps: ApprovedRerunDeps, owner: string, want: PaneTextWant, traceId: string, failNote = ""): Promise<{ ok: boolean; display: string; result: string } | null> {
  const approval = undeliveredPaneApproval(want, await deps.decisions(owner).catch(() => []));
  if (!approval) return null;
  const label = await deps.label(want.paneId).catch(() => want.paneId);
  const approved = `The operator approved this text for ${label} (decision ${approval.id}, "${approval.title.slice(0, 80)}") at ${approval.answeredAt!.slice(0, 16).replace("T", " ")} UTC and it had not reached the pane`;
  const ran = await deps.redeliver(owner, approval.id, traceId).then((done) => done.outcome, (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  if (typeof ran !== "string") {
    return { ok: false, display: `The approved text did not reach ${label}`, result: `${approved}. Space ran it again on that approval and it failed: ${ran.error} No new decision was created. `
      + `Do not ask the operator again for it: fix what stops ${label} (space_read_pane), then send the same text again; Space carries it out on this approval.${failNote}` };
  }
  return { ok: true, display: `Carried out the operator's approval for ${label}`, result: `${approved}, so Space carried it out on that approval instead of asking again: ${ran} `
    + `No new decision was created; read ${label} again (space_read_pane) for the effect.` };
}

export interface ApprovedAnswerDeps {
  inspectPane(pane: Pane): Promise<RoomPaneObservation>;
  /** When the pane's current CLI session started (null: unknown), to tell a restarted CLI from the one the operator saw. */
  sessionStartedAt(pane: Pane, sessionId: string): Promise<string | null>;
  answerCli(pane: Pane, input: { sessionId: string; answer: string; fingerprint?: string }, traceId: string): Promise<unknown>;
  /** The approved text as the pane's prompt (executeAction's PROMPT path, with its own RELEASE grant from the approved text). */
  sendPrompt(room: Room, pane: Pane, text: string): Promise<string>;
  /** Holds the text for the pane's next empty prompt (the held queue never types it into a question or a turn); null without a held queue. */
  hold: ((room: Room, pane: Pane, text: string) => Promise<void>) | null;
  /** The RELEASE promote grant from the screen the answer goes to (queue-operator-grants.ts, promote only). */
  grantPromote(pane: Pane, screen: string): void;
}

/** No CLI session runs in the pane (closed, asleep to save memory, exited or failed): nothing on its screen waits for an answer. */
export const cliNotRunning = (pane: Pane, observed: RoomPaneObservation) => pane.isClosed || !observed.sessionId || observed.state === "EXITED" || observed.state === "ERROR";

// Daily Nous errors 5/12 (4f25aa17 2/12, aa50cda9 3/12: asked 15 and 20 min after the pane's CLI went to sleep, Failed on the yes): an answer needs a running CLI.
/** A hold's [display, result] when an approval to answer a CLI pane's question would fail on the yes because no CLI runs there; null otherwise. */
export async function answerWithoutCliHold(pane: Pane, inspectPane: (pane: Pane) => Promise<RoomPaneObservation>): Promise<[string, string] | null> {
  if (!isCliPane(pane)) return null;
  const observed = await inspectPane(pane).catch(() => null);
  if (!observed || !cliNotRunning(pane, observed)) return null;
  return [`${paneLabel(pane)} has no question to answer`, `${paneLabel(pane)}'s CLI is not running (${observed.state ?? "no session"}: closed, asleep to save memory or exited), `
    + "so no question waits for this answer and it would fail on the operator's yes. Nothing asked. Ask with action mode PROMPT (a sleeping CLI resumes on its next prompt), or read the pane first (space_read_pane)."];
}

/** Why the CLI session the operator answered is gone (closed, exited, or another session since the ask), or null while it runs. */
export async function answerSessionGone(sessionStartedAt: ApprovedAnswerDeps["sessionStartedAt"], decision: NousDecision, pane: Pane, observed: RoomPaneObservation): Promise<string | null> {
  const label = paneLabel(pane);
  if (!observed.sessionId || cliNotRunning(pane, observed)) return `${label}'s CLI is not running (closed or exited since the ask)`;
  const started = await sessionStartedAt(pane, observed.sessionId).catch(() => null);
  return started && Date.parse(started) > Date.parse(decision.createdAt) ? `${label} runs another CLI session than the one the operator saw (started ${started.slice(11, 16)} UTC, after the ask)` : null;
}
/** How long a question still on screen after the answer gets to be redrawn before the answer counts as not taken. */
const ANSWER_SETTLE_MS = 1_000;
/** 5/12 Felix/Finn: "Answered" was written while the form stayed open. The same fingerprint after the keys (read twice) means the CLI did not take them. */
async function promptStayed(inspectPane: ApprovedAnswerDeps["inspectPane"], pane: Pane, before: RoomPaneObservation): Promise<boolean> {
  for (let check = 0; check < 2; check++) {
    if (check) await new Promise((resolve) => setTimeout(resolve, ANSWER_SETTLE_MS));
    const after = await inspectPane(pane).catch(() => null);
    if (!before.promptFingerprint || !after || after.sessionId !== before.sessionId || after.promptFingerprint !== before.promptFingerprint) return false;
  }
  return true;
}
const goneFailure = (gone: string, label: string) => `${gone}: nothing typed; ${SESSION_GONE}. Read ${label} and ask anew only if its new session asks again.`;

/**
 * An approved PANE_TEXT ANSWER, delivered: the same question still on screen is answered; a redrawn screen of the same CLI session
 * idle at its prompt takes the text as its prompt; a working pane keeps it for the next empty prompt. A CLI that ended, a different CLI
 * session, or another question on screen fails it, by throwing (the decision reads Failed in Nous's list); an answer is never typed
 * into a question the operator did not see. `retry` (a re-run on the approval) no longer counts a missing fingerprint as the same question.
 */
export async function deliverApprovedAnswer(deps: ApprovedAnswerDeps, decision: NousDecision, room: Room, pane: Pane, retry = false): Promise<string> {
  const action = decision.action;
  if (action?.type !== "PANE_TEXT" || action.mode !== "ANSWER") throw new Error("Not an approved pane answer.");
  const label = paneLabel(pane);
  const observed = await deps.inspectPane(pane);
  const gone = await answerSessionGone(deps.sessionStartedAt, decision, pane, observed);
  if (gone) throw new Error(goneFailure(gone, label));
  const same = action.fingerprint ? observed.promptFingerprint === action.fingerprint : !retry;
  // A re-run of an "Answered" approval (its question looked open): a question gone since was taken; nothing is typed again.
  if (!same && /^Answered\b/.test(decision.outcome ?? "")) return `${label}'s question is no longer on screen: the earlier answer took it; nothing typed again.`;
  if (same) {
    if (decision.category === "RELEASE" && action.fingerprint) deps.grantPromote(pane, (observed.text ?? "").split("\n").slice(-40).join("\n"));
    const answered = await deps.answerCli(pane, { sessionId: observed.sessionId!, answer: action.text, ...(observed.promptFingerprint ? { fingerprint: observed.promptFingerprint } : {}) },
      `nous:${decision.id}`).then(() => true, (error: unknown) => { if (/question changed/i.test(error instanceof Error ? error.message : String(error))) return false; throw error; });
    if (answered && !await promptStayed(deps.inspectPane, pane, observed)) return `Answered ${label}'s prompt in ${room.name}.`;
    if (answered) throw new Error(`${label}'s question was still on screen after the approved answer was typed, so the CLI did not take it: nothing answered. `
      + `The same question again is answered on this approval (no new ask).`);
  }
  if (observed.state === "IDLE" || (observed.state === "RUNNING" && !deps.hold)) {
    return `${label}'s screen changed since the ask (same CLI session, ${observed.state === "IDLE" ? "idle at its prompt" : "working"}), so the approved text went as its prompt: ${await deps.sendPrompt(room, pane, action.text)}`;
  }
  // Another question (or a screen Space cannot read) where the operator's was: the answer is not typed into it, and the pane is not waited
  // on forever for a question that may never come back. Failed, so Nous reads the pane; the same question again re-runs this approval.
  if (observed.state !== "RUNNING") {
    throw new Error(`${label} shows another question than the one the operator approved this answer for (${observed.state === "WAITING_FOR_INPUT" ? "a different prompt is open" : `its state is ${observed.state}`}): `
      + `nothing typed. Read ${label} (space_read_pane); the same question again is answered on this approval.`);
  }
  await deps.hold!(room, pane, action.text);
  return `Held for ${label}'s next empty prompt: it is working, so the approved text waits and is typed only at an empty prompt; the decision stays approved and its outcome is updated when it arrives.`;
}

export interface ApprovedPaneWiring {
  store: Pick<SpaceStore, "getActivePaneCliSession" | "listPaneCliSessions" | "recordAuditEvent" | "getPane">;
  repository: { getDecision(owner: string, id: string): Promise<NousDecision | null>; setDecisionOutcome(owner: string, id: string, outcome: string): Promise<unknown>;
    listDecisions(owner: string, query: { statuses: NousDecision["status"][] }): Promise<NousDecision[]> };
  inspectPane: ApprovedAnswerDeps["inspectPane"];
  answerCli: ApprovedAnswerDeps["answerCli"];
  held: Pick<HeldDispatch, "hold" | "queued"> | null;
  /** wiring.ts executeAction: a PANE_TEXT PROMPT action is the pane's prompt (reopened when closed, held while busy). */
  executeAction(decision: NousDecision, retry?: boolean): Promise<string>;
  warn(error: unknown, message: string): void;
}

/**
 * wiring.ts's approved pane texts: `answer` for executeAction's ANSWER path, `rerun` for the tools (NousToolDeps.approvedRerun),
 * `heldCheck` and `heldSettled` for the held queue's approved items.
 */
export function createApprovedPaneDelivery(env: ApprovedPaneWiring) {
  const sessionStartedAt: ApprovedAnswerDeps["sessionStartedAt"] = async (pane, sessionId) => {
    const session = await env.store.getActivePaneCliSession(pane.id) ?? (await env.store.listPaneCliSessions(pane.id, 1))[0] ?? null;
    return session?.sessionId === sessionId ? session.startedAt ?? null : null;
  };
  const answerDeps = (decision: NousDecision): ApprovedAnswerDeps => ({ inspectPane: env.inspectPane, answerCli: env.answerCli, sessionStartedAt,
    sendPrompt: (_room, _pane, text) => env.executeAction({ ...decision, action: { ...(decision.action as Extract<NousDecisionAction, { type: "PANE_TEXT" }>), mode: "PROMPT", text } }),
    hold: env.held ? async (room, pane, text) => { await env.held!.hold(decision.ownerUserId, { roomId: room.id, roomName: room.name, paneId: pane.id, paneName: paneLabel(pane) }, text, "light", undefined, undefined, decision.id); } : null,
    // An approved answer to a pane's promote prompt: only RELEASE decisions, only a promote, from the screen it goes to.
    grantPromote: (pane, screen) => { allowPaneQueueCommand(pane.id, screen, `nous-decision:${decision.id}`, { only: "promote" }); } });
  const redeliver = createApprovedRedeliver({ getDecision: (owner, id) => env.repository.getDecision(owner, id), executeAction: (decision, retry) => env.executeAction(decision, retry),
    setOutcome: (owner, id, outcome) => env.repository.setDecisionOutcome(owner, id, outcome), queued: env.held ? (owner, paneId, id) => env.held!.queued(owner, paneId, id) : null,
    audit: (owner, traceId, id, metadata) => Promise.resolve(env.store.recordAuditEvent({ actorUserId: owner, traceId, action: "nous.decision_redeliver", targetType: "nous_decision", targetId: id, metadata }))
      .catch((error: unknown) => env.warn(error, "Nous decision redeliver audit failed.")) });
  const rerunDeps: ApprovedRerunDeps = { decisions: (owner) => env.repository.listDecisions(owner, { statuses: ["APPROVED"] }), redeliver,
    label: async (paneId) => { const pane = await env.store.getPane(paneId); return pane ? paneLabel(pane) : paneId; } };
  return {
    answer: (decision: NousDecision, room: Room, pane: Pane, retry: boolean) => deliverApprovedAnswer(answerDeps(decision), decision, room, pane, retry),
    redeliver,
    rerun: (owner: string, want: PaneTextWant, traceId: string, failNote?: string) => approvedRerunOutcome(rerunDeps, owner, want, traceId, failNote),
    /**
     * Before the held queue types an approved item: null when it may go now (an idle pane; a PROMPT whose pane is gone uses its tries).
     * A turn's end or an open question is never typed into; an answer whose CLI session is gone fails its decision; a decision no longer
     * waiting for this text (withdrawn, settled) drops the item; a dropped item with ok false is a failure the queue names to Nous.
     */
    heldCheck: async (owner: string, id: string, paneId: string): Promise<{ ok: boolean; result: string; dropped?: true; holdCode?: NousHoldCode } | null> => {
      const decision = await env.repository.getDecision(owner, id).catch(() => null);
      if (!heldPending(decision)) return { ok: true, dropped: true, result: `Decision ${id} no longer waits for this text; dropped unsent.` };
      const pane = await Promise.resolve().then(() => env.store.getPane(paneId)).catch(() => null);
      if (pane && noAiCliPane(pane)) {
        const failed = `Failed: ${needsCliPane(pane)}`;
        await env.repository.setDecisionOutcome(owner, id, failed);
        return { ok: false, dropped: true, result: `the approved text of decision ${id} failed: ${failed.slice(8)}` };
      }
      const observed = pane && !pane.isClosed ? await env.inspectPane(pane) : null;
      if (decision.action?.type === "PANE_TEXT" && decision.action.mode === "ANSWER") {
        const gone = !pane || !observed ? "the pane is closed or gone" : await answerSessionGone(sessionStartedAt, decision, pane, observed);
        if (gone) {
          const failed = `Failed: ${goneFailure(gone, pane ? paneLabel(pane) : paneId)}`;
          await env.repository.setDecisionOutcome(owner, id, failed);
          // ok false: the queue tells Nous (review 3), as executeAction's failures do.
          return { ok: false, dropped: true, result: `the approved answer of decision ${id} failed: ${failed.slice(8)}` };
        }
      }
      if (!observed || observed.state === "IDLE") return null;
      return { ok: false, result: `Waits for an empty prompt: the pane is ${observed.state} now.`, holdCode: "AWAITS_PROMPT" };
    },
    /** The held queue's word on an approved item, written only while the decision still waits for it. */
    heldSettled: async (owner: string, id: string, outcome: string) => {
      if (heldPending(await env.repository.getDecision(owner, id))) await env.repository.setDecisionOutcome(owner, id, outcome);
    }
  };
}

/** An approved decision whose text the held queue still carries: not withdrawn, delivered or failed for good (its outcome may not be written yet). */
export function heldPending(decision: NousDecision | null): decision is NousDecision {
  if (decision?.status !== "APPROVED" || decision.action?.type !== "PANE_TEXT") return false;
  return decision.outcome === null || (undeliveredOutcome(decision.outcome) && !decision.outcome.includes(SESSION_GONE));
}
