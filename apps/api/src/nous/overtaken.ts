import type { NousDecision } from "@space/contracts";
import { restartCommit, restartHostOf, type RestartHost } from "./allowances.js";

// W45 step 3 (plan clipboard:6UFy8Pm_4MiE): most stale decisions of the week were asks events had overtaken (a restart done, a reply sent,
// the pane's work done) that Nous withdrew by hand hours later. Each is read from a fact Space can check; none runs an action.

export interface OvertakenFacts {
  /** A reply or forward that went out in the thread after `since` (none, or unreadable: empty). */
  threadReplies?(account: string, threadId: string, since: string): Promise<Array<{ action: string; occurredAt: string; actor: string }>>;
  /** The running host's start and build (null: unknown). */
  host?(host: RestartHost): Promise<{ startedAt: string; buildCommit?: string | null } | null>;
  /** Whether `commit` is in `ref` of the Space repository (null: git cannot tell). */
  contains?(commit: string, ref: string): Promise<boolean | null>;
  /** Whether the room still exists (null: cannot tell now). */
  roomExists?(roomId: string): Promise<boolean | null>;
  /** One pane's reports, newest first. */
  paneReports?(paneId: string): Promise<Array<{ at: string; status: string; source: string; summary: string; body: string | null; planId: string | null; percent: number | null }>>;
  /** Whether the plan is still open (parked counts as open; null: cannot tell now). */
  planOpen?(planId: string): Promise<boolean | null>;
}

const HOST_NAME: Record<RestartHost, string> = { BROWSER_HOST: "Browser Host", PANE_HOST: "pane host" };
const GATED = new Set(["EXTERNAL", "RELEASE", "DESTRUCTIVE"]);
const BLOCKED = /\b(block|wait|awaiting|pending|needs? (?:the )?(?:operator|approval|decision|answer)|until (?:the )?operator)/i;
const VOID = /\b(not needed|no longer needed|unneeded|void|superseded|obsolete|moot|overtaken|withdraw|cancel)/i;
const utc = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

/** Why an open decision no longer needs the operator, or null when nothing Space can check says so. */
export async function overtakenEvidence(decision: NousDecision, facts: OvertakenFacts): Promise<string | null> {
  const asked = Date.parse(decision.createdAt);
  const thread = decision.refs?.mailThread;
  // The same fact queue item 27 holds an approved send on: approving it would send nothing.
  if (decision.category === "EXTERNAL" && thread && facts.threadReplies) {
    const [reply] = await facts.threadReplies(thread.account, thread.threadId, decision.createdAt);
    if (reply) return `a ${reply.action.toLowerCase()} went out in the ${thread.account} thread at ${utc(reply.occurredAt)}`;
  }
  const host = restartHostOf(decision);
  if (host && facts.host) {
    const running = await facts.host(host);
    if (running && Date.parse(running.startedAt) > asked) {
      // A crash restart onto an older build is no restart for the named commit.
      const commit = decision.action?.type === "PANE_TEXT" ? restartCommit(decision.action.text) : null;
      const has = commit ? (running.buildCommit && facts.contains ? await facts.contains(commit, running.buildCommit) : null) : true;
      if (has) return `the ${HOST_NAME[host]} restarted at ${utc(running.startedAt)}${commit ? ` on a build holding ${commit}` : ""}`;
    }
  }
  // Daily Nous errors 14/11 (3fe69f59: room deleted 02:27, approved 03:57, "Failed: Room … was not found."): a deleted room's ask can never run.
  if (decision.action?.type === "PANE_TEXT" && facts.roomExists && await facts.roomExists(decision.action.roomId) === false) return `its room ${decision.action.roomId} was deleted`;
  // Inbox upgrade step 3 (plan clipboard:LkwKdOOh2mXK, «Έφτιαξες το κλειδί Gateway;» open in a done plan's request): a question (no action) of a
  // closed plan has nothing left to wait for.
  const plan = decision.refs?.planId;
  if (!decision.action && plan && facts.planOpen && await facts.planOpen(plan) === false) return `its plan ${plan} is closed`;
  if (decision.action?.type === "PANE_TEXT" && facts.paneReports) {
    const short = decision.id.split(":").at(-1)!.slice(0, 8);
    const names = new RegExp(`\\b${short}`, "i");
    const reports = (await facts.paneReports(decision.action.paneId)).filter((report) => Date.parse(report.at) > asked);
    const text = (report: (typeof reports)[number]) => `${report.summary}\n${report.body ?? ""}`;
    // Nous 5/12 (b1c84969, EXTERNAL withdrawn by a DONE whose own text said it was blocked on it): the newest report naming the decision as what it waits on keeps it open.
    const latest = reports.find((report) => names.test(text(report)));
    if (latest && BLOCKED.test(text(latest))) return null;
    // An operator-gated ask goes only when the report says the decision itself is void; a plan at 100 % or a mention is no answer.
    const gated = GATED.has(decision.category ?? "");
    const done = reports.find((report) => report.status === "DONE" && report.source === "AGENT"
      && (gated ? names.test(text(report)) && VOID.test(text(report)) : names.test(text(report)) || (plan && report.planId === plan && report.percent === 100)));
    if (done) return `the pane reported done at ${utc(done.at)}: ${done.summary.slice(0, 160)}`;
  }
  return null;
}
