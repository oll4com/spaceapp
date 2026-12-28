import { promisify } from "node:util";
import type { DeployQueueReport, DeployQueueTicket } from "@space/contracts";
import { readDeployQueue } from "../deploy-queue.js";
import { defaultReleasesOptions } from "../instance-releases.js";
import { execFile } from "../safe-child-process.js";

/**
 * Operator 30/11 («ναι σε όλα»): a hygiene sweep goes only where a signal says there is something to fix, never as filler for idle
 * capacity (30/11: 15 sweeps of whole areas, none found anything; 24/11: 91 % "nothing to fix"). The signals: a merge-queue ticket that
 * FAILED and that its branch never sent again, and an open GitHub issue without a label. A rise in lint warnings fails its own batch
 * (the --max-warnings ceiling), so it arrives as a FAILED ticket.
 */
export interface SweepSignal { key: string; text: string }

/** The submitter's own time to fix and resend a failed ticket before a sweep pane takes it. */
export const FAILED_TICKET_GRACE_MS = 60 * 60_000;

const RULES = "Work in your own worktree from dev, with a test where behaviour changes; submit to the dev merge queue and report the ticket with space-progress done. "
  + "Never touch Warm, terminal resize or other operator-protected code (AGENTS.md); nothing to fix → report that in one line with space-progress done.";

/** Tickets in one of these statuses for at least graceMs whose branch was never sent again (the sweep here, the Engineer Copilot's intake). */
export function abandonedTickets(queue: Pick<DeployQueueReport, "active" | "recent">, statuses: readonly DeployQueueTicket["status"][], now: number, graceMs: number): DeployQueueTicket[] {
  const tickets = [...queue.active, ...queue.recent];
  return queue.recent.filter((ticket) => statuses.includes(ticket.status) && now - Date.parse(ticket.statusSince ?? ticket.updatedAt) >= graceMs
    && !tickets.some((other) => other.branch === ticket.branch && other.submittedAt > ticket.submittedAt));
}

/** Dev batches take 3-6 min for up to 4 tickets, so a ticket queued this long means the queue slows (19/12: 85 min waits from resolver timeouts and failing batches, unseen). */
export const QUEUE_WAIT_SIGNAL_MS = 60 * 60_000;

/** How every sweep piece's text opens. */
export const SWEEP_TEXT = "Hygiene sweep of ";
/** One sweep an hour at most while the oldest QUEUED ticket of a queue waits QUEUE_WAIT_SIGNAL_MS or longer since it was submitted. */
export function queueWaitSignals(queue: Pick<DeployQueueReport, "active">, target: "stable" | "dev", now: number): SweepSignal[] {
  const waiting = queue.active.filter((ticket) => ticket.status === "QUEUED");
  const oldest = waiting.reduce<DeployQueueTicket | undefined>((first, ticket) => (!first || ticket.submittedAt < first.submittedAt ? ticket : first), undefined);
  const waited = oldest ? now - Date.parse(oldest.submittedAt) : 0;
  if (!oldest || waited < QUEUE_WAIT_SIGNAL_MS) return [];
  return [{ key: `sweep:queue-wait:${target}:${new Date(now).toISOString().slice(0, 13)}`, text: `${SWEEP_TEXT}the ${target} merge queue: ticket ${oldest.id} has waited ${Math.round(waited / 60_000)} min since it was submitted, `
    + `${waiting.length} tickets are queued (this pane is Space's own sweep pane: it takes only sweeps). Find what slows it (space-queue status --target ${target}; `
    + `the batch logs in var/merge-queue${target === "dev" ? "-dev" : ""}/logs: resolver runs, failed batches and their retries, the slowest verify stage) and fix that cause in the queue, its scripts or the flaky test. ` + RULES }];
}

/** The sweep pieces the queue and the issues call for now; texts start with SWEEP_TEXT (utilization.ts sweepHandout). */
export function sweepSignals(queue: Pick<DeployQueueReport, "active" | "recent">, issues: Array<{ number: number; title: string }>, now: number): SweepSignal[] {
  const failed = abandonedTickets(queue, ["FAILED"], now, FAILED_TICKET_GRACE_MS);
  return [...failed.map((ticket) => ({ key: `sweep:failed:${ticket.id}`, text: `${SWEEP_TEXT}failed merge-queue ticket ${ticket.id} (this pane is Space's own sweep pane: it takes only sweeps). `
      + `Branch ${ticket.branch} («${ticket.summary}») FAILED and was never sent again: ${ticket.note ?? "no note"}. Read why (space-queue status ${ticket.id}). `
      + "If a test or check fails or flakes on dev itself, fix that; if the change itself is wrong, fix it only when it is small and its intent is clear, else report what is wrong. " + RULES })),
    ...issues.map((issue) => ({ key: `sweep:issue:${issue.number}`, text: `${SWEEP_TEXT}GitHub issue #${issue.number} «${issue.title}» (open, no label; this pane is Space's own sweep pane: it takes only sweeps). `
      + "Fix it, or label it with what it waits on (gh issue edit --add-label). " + RULES }))];
}

const run = promisify(execFile);
/** Technical: the queue directory and GitHub are read at most this often; the next read after it sees every newer signal. */
const SIGNALS_READ_MS = 10 * 60_000;
let cached: { at: number; signals: SweepSignal[] } | null = null;

/** The live signals (the merge queue's report window and `gh issue list`); a source that cannot be read gives none. */
export async function readSweepSignals(cwd = process.cwd(), now = Date.now()): Promise<SweepSignal[]> {
  if (cached && now - cached.at < SIGNALS_READ_MS) return cached.signals;
  const empty = { active: [], recent: [] };
  // Every submit goes to the dev queue (2026-10-12); reading only stable left dev's failed tickets and waits unseen until 19/12.
  const [stable, dev, issues] = await Promise.all([readDeployQueue(defaultReleasesOptions.stableQueueRoot).catch(() => empty),
    readDeployQueue(defaultReleasesOptions.devQueueRoot).catch(() => empty),
    run("gh", ["issue", "list", "--state", "open", "--search", "no:label", "--json", "number,title"], { cwd, timeout: 30_000 })
      .then(({ stdout }) => JSON.parse(stdout) as Array<{ number: number; title: string }>).catch(() => [])]);
  const both = { active: [...stable.active, ...dev.active], recent: [...stable.recent, ...dev.recent] };
  cached = { at: now, signals: [...sweepSignals(both, issues, now), ...queueWaitSignals(stable, "stable", now), ...queueWaitSignals(dev, "dev", now)] };
  return cached.signals;
}
