import type { Pane } from "@space/contracts";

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
