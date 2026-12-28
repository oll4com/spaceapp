import type { NousDecision } from "@space/contracts";
import { queueCommands, queueOperatorOp } from "../queue-operator-grants.js";
import type { NousToolDeps } from "./tool-deps.js";

const REDELIVER_MS = 24 * 60 * 60_000;

/**
 * Operator 30/11 (one yes per release): the approved RELEASE decision whose PANE_TEXT prompt is exactly `text`, answered within 24 h,
 * approving a hotfix ticket that still waits for approval (so no pane ran it). Nous re-delivers it on that decision, never a new ask.
 */
export function approvedReleaseResend(text: string, decisions: readonly NousDecision[], awaitingTickets: ReadonlySet<string>, nowMs = Date.now()): NousDecision | null {
  const op = queueOperatorOp(text);
  if (!op?.startsWith("approve:") || !awaitingTickets.has(op.slice("approve:".length))) return null;
  return decisions.find((decision) => decision.status === "APPROVED" && decision.category === "RELEASE" && decision.action?.type === "PANE_TEXT"
    && decision.action.mode === "PROMPT" && decision.action.text.trim() === text.trim()
    && decision.answeredAt !== null && nowMs - Date.parse(decision.answeredAt) <= REDELIVER_MS) ?? null;
}

/** Ticket `id` (active or recent) on any queue, and whether every queue's report could be read; a lock change waits on dev (operator 21/12, q-20261221-022739-12fa). */
async function queueTicket(deps: Pick<NousToolDeps, "queues">, id: string | null) {
  const reports = deps.queues ? (await deps.queues().catch(() => [])).map((queue) => queue.report) : [];
  return { available: reports.length > 0 && reports.every((report) => report?.available), ticket: id ? reports.flatMap((report) => report ? [...report.active, ...report.recent] : []).find((entry) => entry.id === id) : undefined };
}

/** The approved decision `text` re-delivers (its ticket still waits on the stable queue); null when none. */
export async function findApprovedResend(text: string, owner: string, deps: Pick<NousToolDeps, "decisions" | "queues">): Promise<NousDecision | null> {
  const id = queueOperatorOp(text)?.match(/^approve:(.+)$/)?.[1] ?? null;
  if (!id || !deps.decisions || (await queueTicket(deps, id)).ticket?.status !== "AWAITING_APPROVAL") return null;
  return approvedReleaseResend(text, await deps.decisions(owner, undefined, ["APPROVED"]).catch(() => []), new Set([id]));
}

const ORDER = "Have the pane submit the hotfix first (space-queue submit --worktree <wt> --target stable --hotfix), then ask once with the exact `space-queue approve <ticket>`.";
/** Why a RELEASE ask approving a hotfix is held, as [title, text]: it must name a ticket the stable queue holds awaiting approval (R10); null when fine. */
export async function hotfixAskProblem(text: string, deps: Pick<NousToolDeps, "queues">): Promise<[string, string] | null> {
  const approvals = queueCommands(text).filter(({ verb }) => verb === "approve");
  if (!approvals.length || !deps.queues) return null;
  const ticketId = approvals.find(({ ticket }) => ticket)?.ticket;
  // Daily errors 13/11 (×1 in 24 h): the ticket-first order is a gate working as designed, a refusal naming the next step.
  if (!ticketId) return ["No ticket in the approval", `The action approves no ticket. ${ORDER}`];
  const { available, ticket } = await queueTicket(deps, ticketId);
  if (available && !ticket) return [`No ticket ${ticketId} on the queues`, `No queue holds a ticket ${ticketId} yet. ${ORDER}`];
  if (ticket && ticket.status !== "AWAITING_APPROVAL") return [`${ticketId} is ${ticket.status}`, `${ticketId} is ${ticket.status}: only a ticket waiting for approval (a hotfix or a lock change) can be approved. ${ORDER}`];
  return null;
}
