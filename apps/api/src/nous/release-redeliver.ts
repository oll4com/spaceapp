import type { NousDecision } from "@space/contracts";
import { queueOperatorOp } from "../queue-operator-grants.js";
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

/** The stable queue's ticket `id` (active or recent), and whether the queue's report could be read. */
async function stableTicket(deps: Pick<NousToolDeps, "queues">, id: string | null) {
  const stable = deps.queues ? (await deps.queues().catch(() => [])).find((queue) => queue.name === "stable")?.report : undefined;
  return { available: Boolean(stable?.available), ticket: stable && id ? [...stable.active, ...stable.recent].find((entry) => entry.id === id) : undefined };
}

/** The approved decision `text` re-delivers (its ticket still waits on the stable queue); null when none. */
export async function findApprovedResend(text: string, owner: string, deps: Pick<NousToolDeps, "decisions" | "queues">): Promise<NousDecision | null> {
  const id = queueOperatorOp(text)?.match(/^approve:(.+)$/)?.[1] ?? null;
  if (!id || !deps.decisions || (await stableTicket(deps, id)).ticket?.status !== "AWAITING_APPROVAL") return null;
  return approvedReleaseResend(text, await deps.decisions(owner, undefined, ["APPROVED"]).catch(() => []), new Set([id]));
}

const ORDER = "Have the pane submit the hotfix first (space-queue submit --worktree <wt> --target stable --hotfix), then ask once with the exact `space-queue approve <ticket>`.";
/** Why a RELEASE ask approving a hotfix is held, as [title, text]: it must name a ticket the stable queue holds awaiting approval (R10); null when fine. */
export async function hotfixAskProblem(text: string, deps: Pick<NousToolDeps, "queues">): Promise<[string, string] | null> {
  if (!/space-queue\s+approve\b/i.test(text) || !deps.queues) return null;
  const ticketId = /space-queue\s+approve\s+(q-\d{8}-\d{6}-[0-9a-f]{4})\b/i.exec(text)?.[1];
  // Daily errors 13/11 (×1 in 24 h): the ticket-first order is a gate working as designed, a refusal naming the next step.
  if (!ticketId) return ["No ticket in the approval", `The action approves no ticket. ${ORDER}`];
  const { available, ticket } = await stableTicket(deps, ticketId);
  if (available && !ticket) return [`No ticket ${ticketId} on the stable queue`, `The stable queue holds no ticket ${ticketId} yet. ${ORDER}`];
  if (ticket && ticket.status !== "AWAITING_APPROVAL") return [`${ticketId} is ${ticket.status}`, `${ticketId} is ${ticket.status}: only a hotfix waiting for approval can be approved. ${ORDER}`];
  return null;
}
