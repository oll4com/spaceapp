import type { InboxThread, Pane, Room } from "@space/contracts";
import type { PaneCompletionLifecycleState } from "../../pane-completion-lifecycle.js";

export type WorkspaceRoomFilter = "all" | "running" | "attention";
/** A room's Inbox Thread that waits on the operator: its title is a reason on the room's dot, URGENT turns the dot red, its pane is where the dot goes. */
export type RoomAttentionThread = Pick<InboxThread, "title" | "priority" | "refs">;
/**
 * `notificationCount`: open notifications of the room (the Notification Center); they count as attention like a blocked pane.
 * `reasons` (one line each) and `urgent` describe the attention; `paneId` is the first pane that needs the operator.
 */
export function workspaceRoomActivity(panes: readonly Pane[], completions: PaneCompletionLifecycleState["panes"], runningCliCount = 0, notificationCount = 0, threads: readonly RoomAttentionThread[] = []) {
  const live = panes.filter(pane => !pane.isClosed);
  const paneIssues = live.flatMap(pane => {
    const reason = pane.status === "ERROR" ? "failed" : pane.status === "BLOCKED" ? "waiting for you" : completions[pane.id]?.pendingCompletionEventId ? "finished, not seen yet" : null;
    return reason ? [{ pane, reason: `${pane.title}: ${reason}` }] : [];
  });
  const attention = notificationCount > 0 || paneIssues.length > 0;
  const reasons = [...paneIssues.map(issue => issue.reason), ...threads.map(thread => thread.title)];
  if (attention && !reasons.length) reasons.push(`${notificationCount} waiting for you`);
  return {
    running: runningCliCount > 0 || live.some(pane => pane.status === "RUNNING" || Boolean(completions[pane.id]?.activeRunKey)),
    attention,
    reasons: attention ? reasons : [],
    urgent: attention && (paneIssues.some(issue => issue.pane.status === "ERROR") || threads.some(thread => thread.priority === "URGENT")),
    paneId: attention ? paneIssues[0]?.pane.id ?? threads.find(thread => thread.refs.paneId)?.refs.paneId ?? null : null
  };
}
export function workspaceRoomMatches(room: Room, query: string, filter: WorkspaceRoomFilter, activity: ReturnType<typeof workspaceRoomActivity>) {
  return room.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) &&
    (filter === "all" || (filter === "running" ? activity.running : activity.attention));
}
