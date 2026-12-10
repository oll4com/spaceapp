import type { Pane } from "@space/contracts";
import type { BriefWatchSource, WaitingBrief } from "../copilot-brief-watch.js";
import type { NousWiringOptions } from "./wiring-options.js";

/**
 * Copilot panes whose copilot still has work queued, so standing orders never read them finished: every Marketing Copilot pane while an
 * approved post is scheduled (operator rule 9/11), and every Job Copilot pane while applications are queued (29/11: Nous closed Job Copilot 68
 * as a finished pane with 89 applications queued; none was sent that day). Null when a read failed: then none of them closes.
 * Any open Marketing pane publishes a due post (duePosts is the owner's), so the post's own pane id is not asked: 29/11 16:41 UTC Space closed
 * Marketing Copilot 93 as finished 36 minutes after Nous opened it, with 2 posts scheduled under the pane of a deleted room.
 */
export async function copilotPanesWithWork(owner: string, panes: readonly Pick<Pane, "id" | "mode">[], copilots: {
  marketing?: { scheduledPosts(owner: string): Promise<unknown[]> } | undefined;
  job?: { listApplications(owner: string, filter: { status: "QUEUED"; limit: number }): Promise<unknown[]> } | undefined;
}): Promise<ReadonlySet<string> | null | undefined> {
  if (!copilots.marketing && !copilots.job) return undefined;
  try {
    const [posts, queued] = await Promise.all([copilots.marketing?.scheduledPosts(owner) ?? [], copilots.job?.listApplications(owner, { status: "QUEUED", limit: 1 }) ?? []]);
    return new Set(panes.filter((pane) => (pane.mode === "MARKETING_COPILOT" && posts.length > 0) || (pane.mode === "JOB_APPLY" && queued.length > 0)).map((pane) => pane.id));
  } catch { return null; }
}

/** One reading for Standing orders and the Score (4/12 Finn: kept open, yet charged idle): a copilot pane its queued work keeps open; null kept=read failed. */
export const copilotPaneKept = (pane: Pick<Pane, "id" | "mode">, kept: ReadonlySet<string> | null | undefined): boolean =>
  (pane.mode === "MARKETING_COPILOT" || pane.mode === "JOB_APPLY") && (kept === null || kept?.has(pane.id) === true);

/** Each brief-taking copilot mode's briefs and pause/stop hold, for the brief watch and copilotRunWorks (moved from wiring.ts). */
export function briefSources(copilots: NousWiringOptions["copilots"]): Partial<Record<Pane["mode"], BriefWatchSource>> {
  const { appStudio, security, monitoring, marketing, freelance, design, video } = copilots;
  const briefs = (events: Array<{ id: string; type: string; status: string | null; createdAt: string; updatedAt?: string }>): WaitingBrief[] =>
    events.filter((event) => event.type === "BRIEF").map(({ id, status, createdAt, updatedAt }) => ({ id, status, createdAt, updatedAt }));
  const held = (paused: boolean, run: string) => paused ? "the pane is paused" : run === "PAUSED" || run === "STOPPED" ? `its run is ${run.toLowerCase()}` : null;
  const requests = (list: Array<{ id: string; status: string; createdAt: string; updatedAt: string }>): WaitingBrief[] => list.map(({ id, status, createdAt, updatedAt }) => ({ id, status, createdAt, updatedAt }));
  const open = ["QUEUED", "TAKEN", "IN_PROGRESS"] as const;
  return {
    ...(appStudio ? { APP_STUDIO: { briefs: async (owner, pane) => briefs(await appStudio.briefs(owner, pane)),
      held: async (owner, pane) => held(appStudio.settingsOf(pane).paused, await appStudio.runStatus(owner, pane)) } } : {}),
    ...(security ? { SECURITY_COPILOT: { briefs: async (owner, pane) => briefs(await security.briefs(owner, pane)),
      held: async (owner, pane) => held(security.settingsOf(pane).paused, await security.runStatus(owner, pane)) } } : {}),
    ...(monitoring ? { MONITORING_COPILOT: { briefs: async (owner, pane) => briefs(await monitoring.briefs(owner, pane)),
      held: async (owner, pane) => held(monitoring.settingsOf(pane).paused, await monitoring.runStatus(owner, pane)) } } : {}),
    ...(marketing ? { MARKETING_COPILOT: { briefs: async (owner, pane) => briefs(await marketing.listEvents(owner, { paneId: pane.id, types: ["BRIEF"] })),
      held: async (owner, pane) => held(marketing.settingsOf(pane).paused, (await marketing.runView(owner, pane)).status) } } : {}),
    ...(freelance ? { FREELANCE_COPILOT: { briefs: async (owner, pane) => briefs(await freelance.listEvents(owner, { paneId: pane.id, types: ["BRIEF"] })),
      held: async (owner, pane) => held(freelance.settingsOf(pane).paused, (await freelance.runView(owner, pane)).status) } } : {}),
    ...(design ? { DESIGN: { briefs: async (owner, pane) => requests(await design.listRequests(owner, { designPaneId: pane.id, status: [...open] })),
      held: async (_owner, pane) => design.settingsOf(pane).paused ? "the pane is paused" : null } } : {}),
    ...(video ? { VIDEO: { briefs: async (owner, pane) => requests(await video.listRequests(owner, { videoPaneId: pane.id, status: [...open] })),
      held: async (_owner, pane) => video.settingsOf(pane).paused ? "the pane is paused" : null } } : {})
  };
}

/** A copilot pane whose run is not paused or stopped and has a brief open: it has work (engproj:VrLm7dDFstL7 B, Alex/Paul 26 pending briefs). */
export async function copilotRunWorks(source: BriefWatchSource | undefined, owner: string, pane: Pane): Promise<boolean> {
  if (!source || await source.held(owner, pane) !== null) return false;
  return (await source.briefs(owner, pane)).some((brief) => ["PENDING", "QUEUED", "TAKEN", "IN_PROGRESS"].includes(brief.status ?? ""));
}
