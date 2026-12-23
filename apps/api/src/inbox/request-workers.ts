/**
 * Operator 21/12 «θέλω να βλέπω σε τι ποσοστό έχει φτάσει το request … όπως επίσης ποια pane το χειρίζονται» and 22/12 (true %, steps, what it
 * is stuck on, history): a request's work from typed links only: its request records (pane, plan, tickets, release), the Engineer projects its
 * message opened and their panes' reports. Read when listed, never stored.
 */
import { INBOX_TRACK_HOLDS, type ClipboardItem, type DeployQueueTicket, type EngineerProject, type EngineerProjectStatus, type InboxThreadView, type InboxTrack, type InboxTrackHold, type InboxTrackStep, type InboxTrackStepCode,
  type InboxWorker, type Pane, type PlanWaitsOn, type Room } from "@space/contracts";
import type { PaneReport, PaneReportStatus } from "@space/db";
import { SpaceNotFoundError } from "@space/runtime";
import { paneLabel } from "../nous/digest.js";
import { readTicketStatus } from "../nous/followups.js";
import { titleOf as planTitleOf } from "../nous/plan-needs-you.js";
import { closedRequestsOf, type NousOpenRequest, openRequestsOf, PANE_SILENT_MS, requestMessageIds } from "../nous/request-done.js";

type RequestRecord = Pick<NousOpenRequest, "messageId" | "messageIds" | "pane" | "plan" | "tickets" | "release" | "openedAt" | "sentAt">;
type Report = Pick<PaneReport, "id" | "paneId" | "at" | "status" | "summary" | "planId" | "percent" | "step" | "ticket" | "needs" | "next" | "left">;
type Project = Pick<EngineerProject, "id" | "status" | "sourceRef" | "planId" | "paneId" | "tickets" | "blockedReason" | "createdAt" | "updatedAt">;
interface PlanFacts { title: string; progress: number; paneId: string | null; waitsOn: PlanWaitsOn | null; steps: NonNullable<InboxTrack["plans"]>[number]["steps"] }
export interface RequestWorkersDeps {
  /** Nous's request records: the open ones, with `closed` the closed ones too. */
  requests(owner: string, closed: boolean): Promise<RequestRecord[]>;
  projects(owner: string): Promise<Project[]>;
  plan(owner: string, id: string): Promise<PlanFacts | null>;
  /** Null when the pane is gone. */
  pane(paneId: string): Promise<{ name: string; room: string | null; closed: boolean } | null>;
  /** The newest report of each pane. */
  latest(owner: string): Promise<Report[]>;
  /** Newest first: a pane's reports, and those naming one of the plans. */
  reports(owner: string, paneId: string): Promise<Report[]>;
  planReports(owner: string, planIds: string[]): Promise<Report[]>;
  /** Null when the queue no longer keeps it. */
  ticket(id: string): Promise<DeployQueueTicket["status"] | null>;
  onStable(id: string): Promise<boolean>;
  releaseShipped(owner: string, release: string, since: string): Promise<unknown>;
  now?(): number;
}
export type RequestWork = Pick<InboxThreadView, "workers" | "track">;
/** One part of a request's work: a project, a plan, or a pane Nous sent it to. */
interface Part { paneId?: string; planId?: string; plan?: PlanFacts | null; project?: Project; percent?: number; done: boolean; doneAt?: string; since: string; last?: Report; own: Report[]; hold: NonNullable<InboxTrack["hold"]> | null }

const AUTO_SIGNS: ReadonlySet<PaneReportStatus> = new Set(["HEARTBEAT", "TURN_END"]);
const PROJECT_HOLDS: Partial<Record<EngineerProjectStatus, InboxTrackHold>> = { QUEUED: "NOT_STARTED", READY: "NOT_STARTED", BLOCKED: "BLOCKED", NEEDS_DECISION: "DECISION", FAILED: "FAILED", WAITING_QUEUE: "TICKET_QUEUED" };
const REPORT_HOLDS: Partial<Record<PaneReportStatus, InboxTrackHold>> = { BLOCKED: "BLOCKED", NEEDS_DECISION: "DECISION", QUESTION: "DECISION", NEEDS_YOU: "OPERATOR", WAITING: "WAITING", FAILED: "FAILED" };
const TICKET_ENDED_BADLY: ReadonlySet<string> = new Set(["FAILED", "CONFLICT", "CANCELLED"]);
/** Live is the last fifth of a request that must reach stable or an app release. */
const LIVE_SHARE = 0.2;
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const unique = (values: Array<string | null | undefined>) => [...new Set(values.filter((value): value is string => Boolean(value)))];

export function createRequestWorkers(deps: RequestWorkersDeps) {
  // The Inbox is read at every change: a pane's reports are read again only once it has a newer one.
  const lists = new Map<string, { newest: string; reports: Promise<Report[]> }>();
  return async (owner: string, threads: readonly InboxThreadView[], detail = false): Promise<Map<string, RequestWork>> => {
    const found = new Map<string, RequestWork>();
    const wanted = threads.filter((thread) => thread.refs.requestId && (detail || !thread.closedAt));
    if (!wanted.length) return found;
    const [requests, projects, latest] = await Promise.all([deps.requests(owner, detail), deps.projects(owner), deps.latest(owner)]);
    const latestOf = new Map(latest.map((report) => [report.paneId, report]));
    const once = <T>(read: (id: string) => Promise<T>) => { const kept = new Map<string, Promise<T | null>>(); return (id: string) => kept.get(id) ?? kept.set(id, read(id).catch(() => null)).get(id)!; };
    const planOf = once((id) => deps.plan(owner, id));
    const paneOf = once((id) => deps.pane(id));
    const ticketOf = once(async (id) => ({ id, status: await deps.ticket(id), stable: await deps.onStable(id) }));
    const reportsOf = async (paneId: string) => {
      const newest = latestOf.get(paneId)?.id;
      if (!newest) return [];
      const key = `${owner}\u0000${paneId}`;
      if (lists.get(key)?.newest !== newest) lists.set(key, { newest, reports: deps.reports(owner, paneId) });
      return lists.get(key)!.reports.catch(() => { lists.delete(key); return []; });
    };
    const now = deps.now?.() ?? Date.now();

    async function partOf(link: { paneId?: string; planId?: string; project?: Project; since: string }, planIds: string[]): Promise<Part | null> {
      const { project, planId, since } = link;
      const plan = planId ? await planOf(planId) : null;
      if (planId && !plan && !link.paneId && !project) return null;
      // A plan whose request pane closed goes on in the pane it moved to.
      const gone = link.paneId && plan?.paneId ? (await paneOf(link.paneId))?.closed !== false : false;
      const paneId = (gone ? plan?.paneId : link.paneId ?? plan?.paneId) ?? undefined;
      // A report that names another plan is other work of the same pane; so is an unnamed one from before the request.
      const reports = paneId ? await reportsOf(paneId) : [];
      const own = reports.filter((report) => !AUTO_SIGNS.has(report.status) && (report.planId ? planIds.includes(report.planId) : report.at >= since));
      const [last] = own;
      const end = own.find((report) => report.status === "DONE" || report.status === "FAILED");
      const done = project ? project.status === "DONE" : plan ? plan.progress >= 100 : end?.status === "DONE" && !end.left?.length;
      const percent = done ? 100 : plan?.progress ?? own.find((report) => report.percent !== null)?.percent ?? undefined;
      const part: Part = { ...(paneId ? { paneId } : {}), ...(planId ? { planId, plan } : {}), ...(project ? { project } : {}), ...(percent !== undefined ? { percent } : {}), done, since, own, hold: null, ...(last ? { last } : {}) };
      if (done) { const doneAt = project?.updatedAt ?? end?.at; return { ...part, ...(doneAt ? { doneAt } : {}) }; }
      const pane = paneId ? await paneOf(paneId) : null;
      const newest = paneId ? latestOf.get(paneId) : undefined;
      const hold = (code: InboxTrackHold, detail?: string | null, at?: string) => ({ ...part, hold: { code, ...(pane ? { who: pane.name } : {}), ...(detail ? { detail } : {}), ...(at ? { since: at } : {}) } });
      const projectHold = project && PROJECT_HOLDS[project.status];
      if (projectHold) return hold(projectHold, project.blockedReason, project.updatedAt);
      if (plan?.waitsOn) return hold(plan.waitsOn.kind === "OPERATOR" ? "OPERATOR" : plan.waitsOn.kind === "PROMOTE" ? "PROMOTE" : "WAITING", plan.waitsOn.what);
      if (!paneId) return hold("NOT_STARTED", plan?.title);
      if (!pane || pane.closed) return hold("PANE_CLOSED", last?.summary, last?.at);
      const reportHold = last && REPORT_HOLDS[last.status];
      if (reportHold && newest?.status !== "HEARTBEAT") return hold(reportHold, last.needs || last.summary, last.at);
      if (newest?.planId && !planIds.includes(newest.planId)) return hold("PANE_ELSEWHERE", newest.summary, newest.at);
      const sign = newest && newest.at > since ? newest.at : since;
      return hold(now - Date.parse(sign) >= PANE_SILENT_MS ? "PANE_SILENT" : "WORKING", last?.summary, sign);
    }

    async function workOf(thread: InboxThreadView): Promise<RequestWork | null> {
      const records = requests.filter((entry) => requestMessageIds(entry).some((id) => id === thread.refs.requestId));
      const linked = projects.filter((project) => project.sourceRef?.split("#")[0] === thread.refs.requestId && project.status !== "CANCELLED");
      const planIds = unique([...records.map((entry) => entry.plan), thread.refs.planId, ...linked.map((project) => project.planId)]);
      const opened = records.map((entry) => entry.openedAt).sort()[0];
      const inProjects = new Set(linked.map((project) => project.planId));
      const parts = (await Promise.all([
        ...linked.map((project) => partOf({ project, since: project.createdAt, ...(project.paneId ? { paneId: project.paneId } : {}), ...(project.planId ? { planId: project.planId } : {}) }, planIds)),
        ...planIds.filter((id) => !inProjects.has(id)).map((planId) => {
          const record = records.find((entry) => entry.plan === planId);
          return partOf({ planId, since: record?.openedAt ?? thread.createdAt, ...(record?.pane ? { paneId: record.pane } : {}) }, planIds);
        })
      ])).filter((part): part is Part => part !== null);
      // A record's pane is the work itself only without projects: with them it is the lead that handed it on.
      const paneRecords = new Map(records.filter((entry) => entry.pane && !entry.plan && !parts.some((part) => part.paneId === entry.pane)).map((entry) => [entry.pane!, entry]));
      const direct = (await Promise.all([...paneRecords.values()].map((entry) => partOf({ paneId: entry.pane!, since: entry.sentAt ?? entry.openedAt }, planIds)))).filter((part): part is Part => part !== null);
      if (!linked.length) parts.push(...direct);

      const workers = new Map<string, InboxWorker>();
      for (const part of linked.length ? [...parts, ...direct] : [...direct, ...parts.filter((entry) => !direct.includes(entry))]) {
        const pane = part.paneId && !workers.get(part.paneId)?.planId ? await paneOf(part.paneId) : null;
        if (pane) workers.set(part.paneId!, { paneId: part.paneId!, pane: pane.name, ...(pane.room ? { room: pane.room } : {}), ...(part.plan ? { planId: part.planId!, plan: part.plan.title } : {}),
          ...(part.percent !== undefined ? { progress: part.percent } : {}), ...(part.last ? { status: part.last.status } : {}), ...(pane.closed ? { closed: true } : {}) });
      }

      const status = thread.refs.requestStatus;
      const finished = status === "DONE" || status === "ANSWERED";
      const release = records.find((entry) => entry.release);
      const tickets = finished ? [] : (await Promise.all(unique([...records.flatMap((entry) => entry.tickets ?? []), ...linked.flatMap((project) => project.tickets)]).map(ticketOf))).flatMap((ticket) => ticket ?? []);
      // A failed ticket that was sent again no longer counts.
      const standing = tickets.filter((ticket) => ticket.stable || !TICKET_ENDED_BADLY.has(ticket.status ?? ""));
      const shipped = release && !finished ? Boolean(await deps.releaseShipped(owner, release.release!, release.openedAt).catch(() => null)) : false;
      const landing = [...standing.map((ticket) => ticket.stable ? 100 : ticket.status === "DEPLOYED" ? 50 : 0), ...(release ? [shipped ? 100 : 0] : []), ...(tickets.length && !standing.length ? [0] : [])];
      const worked = parts.length ? parts.every((part) => part.done) : tickets.length > 0;
      const work = parts.length ? mean(parts.map((part) => part.percent ?? 0)) : worked ? 100 : 0;
      const live = mean(landing);
      const percent = finished ? 100 : Math.min(99, Math.floor(landing.length ? work * (1 - LIVE_SHARE) + live * LIVE_SHARE : work));

      const ids = (list: typeof tickets) => list.map((ticket) => ticket.id).join(", ");
      const queued = standing.filter((ticket) => !ticket.stable && ticket.status !== null && ticket.status !== "DEPLOYED");
      // Not on stable yet; the queue dropped a finished ticket's file (null).
      const onDev = standing.filter((ticket) => !ticket.stable && (ticket.status === null || ticket.status === "DEPLOYED"));
      const holdOf = (): NonNullable<InboxTrack["hold"]> => {
        const ask = thread.openAsks.find((event) => event.ask?.forOperator);
        const wait = parts.find((part) => part.plan?.waitsOn?.kind === "OPERATOR")?.plan?.waitsOn?.what;
        if (status === "WAITS_FOR_YOU" || ask) return { code: "OPERATOR", ...(ask ? { detail: ask.title, since: ask.at } : wait ? { detail: wait } : {}) };
        const [held] = parts.flatMap((part) => part.hold ?? []).sort((left, right) => INBOX_TRACK_HOLDS.indexOf(left.code) - INBOX_TRACK_HOLDS.indexOf(right.code));
        if (held) return held;
        if (!records.length && status === "NOT_DONE") return { code: "NOT_TRACKED" };
        if (tickets.length && !standing.length) return { code: "TICKET_FAILED", detail: ids(tickets) };
        if (queued.length) return { code: "TICKET_QUEUED", detail: ids(queued) };
        if (onDev.length) return { code: "PROMOTE", detail: ids(onDev) };
        if (release && !shipped) return { code: "RELEASE", detail: release.release! };
        if (parts.length || tickets.length || release) { const since = parts.flatMap((part) => part.doneAt ?? []).sort().at(-1); return { code: "NOT_CONFIRMED", ...(since ? { since } : {}) }; }
        return { code: records.length ? "NO_OWNER" : "NOT_TAKEN", ...(opened ? { since: opened } : {}) };
      };

      const assigned = parts.length > 0 || landing.length > 0;
      const steps: Array<{ code: InboxTrackStepCode; done: boolean; at?: string; percent?: number }> = [
        { code: "SENT", done: true, at: thread.createdAt },
        { code: "TAKEN", done: records.length > 0 || assigned, ...(opened ? { at: opened } : {}) },
        { code: "ASSIGNED", done: assigned, ...(parts.length ? { at: parts.map((part) => part.since).sort()[0]! } : {}) },
        { code: "WORK", done: worked, percent: Math.floor(work), ...(worked && parts.length ? { at: parts.flatMap((part) => part.doneAt ?? []).sort().at(-1) } : {}) },
        ...(landing.length ? [{ code: "LIVE" as const, done: live >= 100, percent: Math.floor(live) }] : []),
        { code: "CONFIRMED", done: false, ...(thread.closedAt ? { at: thread.closedAt } : {}) }
      ];
      const current = steps.findIndex((step) => !step.done);
      const track: InboxTrack = { percent, ...(!finished && parts.some((part) => part.percent === undefined) ? { unreported: true } : {}), hold: finished || thread.closedAt ? null : holdOf(),
        steps: steps.map((step, index): InboxTrackStep => ({ code: step.code, state: finished || step.done ? "DONE" : index === current ? "NOW" : "TODO",
          ...(step.at ? { at: step.at } : {}), ...(step.percent !== undefined && !finished ? { percent: step.percent } : {}) })) };
      if (detail) {
        const from = opened ?? thread.createdAt;
        const reports = new Map<string, Report>();
        for (const report of [...parts, ...direct].flatMap((part) => part.own)) reports.set(report.id, report);
        // A project's or re-sent request's pane counts from its own start; the history keeps what it reported before that too.
        for (const entry of paneRecords.values()) for (const report of await reportsOf(entry.pane!)) if (!AUTO_SIGNS.has(report.status) && report.at >= from && !report.planId) reports.set(report.id, report);
        for (const report of planIds.length ? await deps.planReports(owner, planIds).catch(() => []) : []) if (!AUTO_SIGNS.has(report.status)) reports.set(report.id, report);
        track.history = await Promise.all([...reports.values()].sort((left, right) => right.at.localeCompare(left.at)).map(async (report) => ({ id: report.id, at: report.at,
          pane: (await paneOf(report.paneId))?.name ?? report.paneId, status: report.status, summary: report.summary, ...(report.percent !== null ? { percent: report.percent } : {}), ...(report.step !== null ? { step: report.step } : {}),
          ...(report.ticket ? { ticket: report.ticket } : {}), ...(report.needs ? { needs: report.needs } : {}), ...(report.next ? { next: report.next } : {}) })));
        track.plans = (await Promise.all(planIds.map(async (id) => { const plan = await planOf(id); return plan ? [{ id, title: plan.title, steps: plan.steps }] : []; }))).flat();
      }
      return { track, ...(workers.size ? { workers: [...workers.values()] } : {}) };
    }

    await Promise.all(wanted.map(async (thread) => { const work = await workOf(thread); if (work) found.set(thread.id, work); }));
    return found;
  };
}

/** The wiring's sources: the store, Nous's notes and the ones above as they are. */
export function requestWorkersOf(deps: {
  store: { getClipboardItem(owner: string, id: string): ClipboardItem | null | Promise<ClipboardItem | null>; getPane(id: string): Pane | Promise<Pane>; getRoom(id: string): Room | Promise<Room> };
  notes(owner: string): Promise<Array<{ key: string; text: string }>>;
  paneReports: { latest(owner: string): Promise<Report[]>; list(owner: string, paneId: string): Promise<Report[]> };
  listForPlans: RequestWorkersDeps["planReports"];
} & Pick<RequestWorkersDeps, "projects" | "onStable" | "releaseShipped">) {
  const { store, notes, paneReports } = deps;
  return createRequestWorkers({ projects: deps.projects, onStable: deps.onStable, releaseShipped: deps.releaseShipped, planReports: deps.listForPlans,
    latest: (owner) => paneReports.latest(owner), reports: (owner, paneId) => paneReports.list(owner, paneId), ticket: (id) => readTicketStatus(id),
    requests: async (owner, closed) => { const list = await notes(owner); return [...openRequestsOf(list), ...(closed ? closedRequestsOf(list) : [])]; },
    plan: async (owner, id) => {
      const plan = await store.getClipboardItem(owner, id);
      return plan ? { title: planTitleOf(plan).replace(/^#+\s*/, ""), progress: plan.progressPercentage, paneId: plan.paneId ?? null, waitsOn: plan.waitsOn,
        steps: plan.steps.map((step) => { const at = step.completedAt ?? step.startedAt; return { title: step.title, status: step.status, progress: step.progress, ...(at ? { at } : {}) }; }) } : null;
    },
    pane: async (paneId) => {
      try {
        const pane = await store.getPane(paneId);
        return { name: paneLabel(pane), room: await Promise.resolve(store.getRoom(pane.roomId)).then((room) => room.name, () => null), closed: pane.isClosed };
      } catch (error) { if (error instanceof SpaceNotFoundError) return null; throw error; }
    } });
}
