import type { AuditEvent, Room, TaskItem } from "@space/contracts";
import type { DashboardAgentsSample } from "../room-routes.js";
import type { SpaceStore } from "@space/runtime";
import type { NousPaneCheck, NousPaneWatchRepository } from "@space/db";
import { changedSinceCheck } from "./pane-change-log.js";
import { nothingLeft, type LeftReport } from "./done-left.js";
import { armedTrigger } from "./task-waits.js";

// Pane Watch step 4 (plan clipboard:JDehxybeEgwv): one pane's history (created, changes, closes, resumes, moves) from audit_events,
// and every pane's watch row beside Nous's last check. Read only.
/** Per-click browser and upload rows: the audit log keeps them, a pane's timeline would drown in them. */
// format: id-prefix
const NOISE = /^pane\.cli\.(browser|upload)/;

export interface PaneTimelineEntry { at: string; action: string; detail: Record<string, unknown> }

export async function paneTimeline(store: Pick<SpaceStore, "listAuditEventsSince">, paneId: string, since: string): Promise<PaneTimelineEntry[]> {
  const events: AuditEvent[] = await Promise.resolve(store.listAuditEventsSince?.({ actions: [], since, targetId: paneId }) ?? []);
  return events.filter((event) => !NOISE.test(event.action)).map((event) => ({ at: event.createdAt, action: event.action, detail: event.metadata ?? {} }));
}

/** The panes whose agent added this task (space-task add). */
export async function taskMakers(store: Pick<SpaceStore, "listAuditEventsSince">, taskId: string): Promise<unknown[]> {
  const events: AuditEvent[] = await Promise.resolve(store.listAuditEventsSince?.({ actions: ["task.agent.create"], since: "1970-01-01T00:00:00.000Z", targetId: taskId }) ?? []);
  return events.map((event) => event.metadata.paneId);
}

/** One line per entry, newest first: the change's parts, a close's actor, else the action alone. */
export function paneTimelineLines(entries: PaneTimelineEntry[], clock: (iso: string) => string): string[] {
  return entries.map(({ at, action, detail }) => {
    const changed = Array.isArray(detail.changed) ? ` ${(detail.changed as string[]).join(", ")} (v${String(detail.version)}${detail.state ? `, ${String(detail.state)}` : ""})` : "";
    const by = typeof detail.closedBy === "string" ? ` by ${detail.closedBy}` : "";
    return `- ${clock(at)} ${action}${changed}${by}`;
  });
}

export interface PaneWatchChangeRow { paneId: string; roomId: string; version: number; changedAt: string; changed: string[]; checkedAt: string | null; verdict: string | null; changedSinceCheck: boolean }

/** Every watched pane with its last change and Nous's last check; unchanged since the check means Nous need not read it again. */
export async function paneWatchChanges(repository: NousPaneWatchRepository, checks: NousPaneCheck[], owner: string, at: number): Promise<PaneWatchChangeRow[]> {
  const byPane = new Map(checks.map((check) => [check.paneId, check]));
  return (await repository.list(owner)).map((row) => {
    const check = byPane.get(row.paneId) ?? null;
    return { paneId: row.paneId, roomId: row.roomId, version: row.version, changedAt: row.changedAt, changed: row.changed,
      checkedAt: check?.checkedAt ?? null, verdict: check?.verdict ?? null, changedSinceCheck: changedSinceCheck(row, check, at) };
  }).sort((left, right) => right.changedAt.localeCompare(left.changedAt));
}

const HOUR = 3_600_000;
// shortcut: a parked pane drops off a day after its date (old WAITING_DATE rows of panes long closed would list forever); the daily review reads that day.
/** Steps 9-11: closed panes Nous left on a WAITING_DATE that passed an hour or more ago and nothing reopened (a follow-up missing or failed). */
export function parkedPastDate(rooms: Array<{ room: Room; sample: DashboardAgentsSample | null }>, checks: NousPaneCheck[], at: number): NousPaneCheck[] {
  // A room whose sample failed tells nothing about its panes: none of its checks is read as closed.
  const sampled = new Map(rooms.filter(({ sample }) => sample).map(({ room, sample }) => [room.id, new Set(sample!.data.filter((pane) => !pane.isClosed).map((pane) => pane.id))]));
  return checks.filter((check) => check.verdict === "WAITING_DATE" && check.nextCheckAt && sampled.has(check.roomId) && !sampled.get(check.roomId)!.has(check.paneId)
    && at - Date.parse(check.nextCheckAt) >= HOUR && at - Date.parse(check.nextCheckAt) < 24 * HOUR);
}

/**
 * Live check 15/12: of those, only the panes Nous closed before their date. A pane the operator closed, or one closed after its date (its
 * wait over), is no parked pane. `closes` keeps each lookup per check (a close does not change while the check stands) and drops the rest.
 */
export async function parkedByNous(store: Pick<SpaceStore, "findLatestAuditEvent">, parked: NousPaneCheck[], closes: Map<string, AuditEvent | null>): Promise<NousPaneCheck[]> {
  const kept = new Map<string, AuditEvent | null>();
  for (const check of parked) {
    const key = `${check.paneId}\n${check.checkedAt}`;
    kept.set(key, closes.has(key) ? closes.get(key)! : await Promise.resolve(store.findLatestAuditEvent?.({ action: "pane.close", targetType: "pane", targetId: check.paneId }) ?? null).catch(() => null));
  }
  closes.clear();
  for (const [key, close] of kept) closes.set(key, close);
  return parked.filter((check) => {
    const close = kept.get(`${check.paneId}\n${check.checkedAt}`);
    return close?.metadata?.closedBy === "SPACE_CONTROL" && Date.parse(close.createdAt) < Date.parse(check.nextCheckAt!);
  });
}

/** Of those, the panes whose newest own report is a done that leaves nothing are finished, not parked; an unread report keeps its pane listed. */
export async function parkedUnfinished(parked: NousPaneCheck[], lastReport: (paneId: string) => Promise<LeftReport | null>): Promise<NousPaneCheck[]> {
  const finished = await Promise.all(parked.map((check) => lastReport(check.paneId).then(nothingLeft).catch(() => false)));
  return parked.filter((_, index) => !finished[index]);
}

export function parkedPastDateLine(parked: NousPaneCheck[], roomName: (roomId: string) => string): string | null {
  if (!parked.length) return null;
  return `Parked panes past their date, still closed: ${parked.map((check) => `${check.paneId} in ${roomName(check.roomId)} (waited until ${check.nextCheckAt}: ${check.note ?? "no note"})`).join("; ")}. `
    + "Reopen each whose wait still matters with its next step (space_send_to_pane reopens a closed pane); leave the rest, they drop off a day after their date.";
}

/**
 * Operator 24/12: closed panes whose own trigger task (date-park-reopen.ts triggerParked) has not fired: named a day after Nous closed them, then once a week,
 * so a check that misses its event does not leave the work asleep. The two hours span several pane rounds (30 min), so a late round still names them.
 */
export async function lateTriggers(store: Pick<SpaceStore, "findLatestAuditEvent">, rooms: Array<{ room: Room; sample: DashboardAgentsSample | null }>, tasks: readonly TaskItem[], at: number): Promise<string | null> {
  const names = new Map(rooms.filter(({ sample }) => sample).map(({ room }) => [room.id, room.name]));
  const open = new Set(rooms.flatMap(({ sample }) => sample?.data.filter((pane) => !pane.isClosed).map((pane) => pane.id) ?? []));
  const late = await Promise.all(tasks.filter((task) => armedTrigger(task) && task.paneId && task.roomId && names.has(task.roomId) && !open.has(task.paneId)).map(async (task) => {
    const close = await Promise.resolve(store.findLatestAuditEvent?.({ action: "pane.close", targetType: "pane", targetId: task.paneId! }) ?? null).catch(() => null);
    const age = close?.metadata?.closedBy === "SPACE_CONTROL" ? at - Date.parse(close.createdAt) : 0, day = Math.floor(age / (24 * HOUR));
    return (day === 1 || (day > 0 && day % 7 === 0)) && age % (24 * HOUR) < 2 * HOUR ? [`${task.paneTitle ?? task.paneId} (${task.paneId}) in ${names.get(task.roomId!)}: "${task.title}" [${task.id}], closed ${day} d`] : [];
  }));
  return late.flat().length ? `Closed panes whose trigger has not fired: ${late.flat().join("; ")}. Check each event yourself: it happened → send the pane its next step (space_send_to_pane reopens it); not yet → leave it.` : null;
}

export const PANE_WATCH_REVIEW_ACTIONS = ["pane.watch.change", "pane.close", "pane.ended", "pane.cli.resume"];

/** Step 11: the daily review's Pane Watch section, from the window's audit rows of the owner's rooms and Nous's own pane checks. */
export function paneWatchReviewLines(input: { events: AuditEvent[]; roomIds: ReadonlySet<string>; checks: number; parked: string | null }): string[] {
  const own = input.events.filter((event) => input.roomIds.has(String(event.metadata?.roomId ?? "")));
  const count = (action: string, by?: string) => own.filter((event) => event.action === action && (by === undefined || event.metadata?.closedBy === by)).length;
  const changes = own.filter((event) => event.action === "pane.watch.change" && !(event.metadata?.changed as string[] | undefined)?.includes("new"));
  const closes = count("pane.close");
  return [
    `- Changes seen: ${changes.length} on ${new Set(changes.map((event) => event.targetId)).size} panes; your pane checks (space_pane_checked): ${input.checks}. A check of a pane unchanged since your last is the waste Pane Watch removes.`,
    `- Closes: ${closes} (${count("pane.close", "SPACE_CONTROL")} by you, ${count("pane.close", "OPERATOR_UI")} by the operator, ${closes - count("pane.close", "SPACE_CONTROL") - count("pane.close", "OPERATOR_UI")} by Space); ended: ${count("pane.ended")}; resumed: ${count("pane.cli.resume")}.`,
    `- ${input.parked ?? "No parked pane past its date."}`
  ];
}
