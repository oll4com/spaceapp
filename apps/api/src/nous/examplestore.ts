import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { SPACE_AGENT_HOME, UBX_GOAL_ID, UBX_MONTHLY_TARGET_EUR, UBX_PLAN_IDS, UBX_REFRESH_MS, planStepSettled, exampleStoreSnapshotSchema,
  type ClipboardItem, type NousDecision, type NousGoal, type NousOperatorRequest, type SpaceNotification,
  type ExampleStoreReport, type ExampleStoreSource } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import type { MonitoringCopilotService } from "../monitoring-copilot/service.js";
import type { MailCampaignsService } from "../mail-campaigns/service.js";
import { EXAMPLESTORE_OPTIN } from "../mail-campaigns/site-optin.js";

export const UBX_SNAPSHOT_PATH = join(SPACE_AGENT_HOME, "agent-workspace/reports/examplestore-100k/data/nous-status.json");
export const UBX_SNAPSHOT_STALE_MS = 120_000;
const REMOTE_SOURCES = [
  ["traffic", "Visitors and partner clicks"], ["sales", "Sales and commissions"], ["analytics", "Google Analytics and Search Console"],
  ["catalog", "Items and categories"], ["accounts", "Site accounts"],
  ["site", "Site health"], ["feeds", "Catalog and feeds"], ["queue", "ExampleStore deploy queue"]
] as const;
type Table = ExampleStoreSource["tables"][number];
const source = (id: string, label: string, state: ExampleStoreSource["state"], detail: string | null, at: string | null = null): ExampleStoreSource =>
  ({ id, label, state, detail, observedAt: at, metrics: [], tables: [] });
const table = (id: string, label: string, columns: Array<[string, string]>, rows: Table["rows"]): Table =>
  ({ id, label, columns: columns.map(([key, name]) => ({ id: key, label: name })), rows });

export async function readExampleStoreSnapshot(path: string, now: number): Promise<ExampleStoreSource[]> {
  try {
    const raw: unknown = JSON.parse(await readFile(path, "utf8"));
    const parsed = exampleStoreSnapshotSchema.safeParse(raw);
    if (!parsed.success) return REMOTE_SOURCES.map(([id, label]) => source(id, label, "ERROR", "Not read: the collector snapshot has an invalid schema."));
    const age = now - Date.parse(parsed.data.generatedAt);
    if (age < -UBX_SNAPSHOT_STALE_MS) return REMOTE_SOURCES.map(([id, label]) => source(id, label, "ERROR", "Not read: the collector timestamp is in the future."));
    return REMOTE_SOURCES.map(([id, label]) => {
      const found = parsed.data.sources.find((entry: ExampleStoreSource) => entry.id === id);
      if (!found) return source(id, label, "UNREAD", "Not read: the collector did not supply this source.");
      return age > UBX_SNAPSHOT_STALE_MS && found.state === "OK" ? { ...found, state: "STALE", detail: `Collector refresh overdue. ${found.detail ?? ""}`.trim() } : found;
    });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    const reason = code === "ENOENT" ? "Not read: the read-only collector has not supplied a snapshot."
      : code === "EACCES" ? "Not read: the API cannot read the collector snapshot."
      : "Not read: the collector snapshot could not be loaded.";
    return REMOTE_SOURCES.map(([id, label]) => source(id, label, "UNREAD", reason));
  }
}

export function exampleStorePlans(plans: ClipboardItem[], goal: NousGoal | null): ClipboardItem[] {
  const linked = new Set<string>([...UBX_PLAN_IDS, ...goal?.planIds ?? []]);
  for (let changed = true; changed;) {
    changed = false;
    for (const plan of plans) {
      if (linked.has(plan.id)) {
        for (const dependency of plan.dependsOn) if (!linked.has(dependency)) { linked.add(dependency); changed = true; }
      } else if (plan.dependsOn.some((id) => linked.has(id))) { linked.add(plan.id); changed = true; }
    }
  }
  return plans.filter((plan) => linked.has(plan.id));
}

interface Dependencies {
  store: Pick<SpaceStore, "listClipboardItems" | "listTaskItems">;
  goal(owner: string, id: string): Promise<NousGoal | null>;
  decisions(owner: string): Promise<NousDecision[]>;
  notifications(owner: string): Promise<SpaceNotification[]>;
  requests(owner: string): Promise<NousOperatorRequest[]>;
  monitoring?: Pick<MonitoringCopilotService, "alerts">;
  campaigns?: Pick<MailCampaignsService, "campaigns" | "stats" | "list">;
  publicDistribution?: boolean;
  snapshotPath?: string;
  now?(): number;
}

async function everyPage<T>(read: (page: number) => Promise<{ items: T[]; total: number }> | { items: T[]; total: number }): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const next = await read(page);
    rows.push(...next.items);
    if (!next.items.length || rows.length >= next.total) return rows;
  }
}

async function projectSources(deps: Dependencies, owner: string, at: string): Promise<ExampleStoreSource[]> {
  let plans: ClipboardItem[];
  let goal: NousGoal | null;
  try {
    const [all, linkedGoal] = await Promise.all([
      everyPage((page) => deps.store.listClipboardItems(owner, { source: "PLAN", includeCompleted: true, page, pageSize: 100 })), deps.goal(owner, UBX_GOAL_ID)
    ]);
    plans = exampleStorePlans(all, linkedGoal); goal = linkedGoal;
  } catch {
    return [source("work", "Plans, tasks and requests", "ERROR", "Not read: the project plan or goal store could not be read.")];
  }
  const planIds = new Set(plans.map((plan) => plan.id));
  const panes = new Set(plans.flatMap((plan) => plan.paneId ? [plan.paneId] : []));
  const pending = plans.filter((plan) => !plan.isCompleted && plan.executionStatus !== "COMPLETED");
  const work = source("work", "Plans, tasks and requests", plans.length || goal ? "OK" : "UNREAD",
    "Linked by the ExampleStore goal, known plan IDs, dependencies and assigned panes. Items without a project relation are not classified by their text.", at);
  work.metrics = [{ id: "plans", label: "Pending plans", value: plans.length || goal ? pending.length : null, unit: "COUNT" },
    { id: "goal", label: "Recorded goal progress", value: goal?.limit ? goal.progress : null, unit: "PERCENT" }];
  work.tables.push(table("plans", "Pending plans", [["title", "Plan"], ["progress", "%"], ["status", "Status"], ["next", "Next step"], ["pane", "Pane"], ["wait", "Waiting on"], ["dependencies", "Dependencies"]],
    pending.map((plan) => ({ id: plan.id, cells: { title: plan.title ?? plan.id, progress: plan.progressPercentage, status: plan.executionStatus,
      next: plan.steps.find((step) => !planStepSettled(step))?.title ?? null,
      pane: plan.paneTitle ?? plan.paneId, wait: plan.waitsOn ? `${plan.waitsOn.kind}: ${plan.waitsOn.what}` : null, dependencies: plan.dependsOn.join(", ") } }))));
  const results = await Promise.allSettled([
    everyPage((page) => deps.store.listTaskItems(owner, { page, pageSize: 100 })), deps.requests(owner), deps.decisions(owner), deps.notifications(owner)
  ]);
  const [tasks, requests, decisions, notifications] = results;
  if (tasks.status === "fulfilled") work.tables.push(table("tasks", "Pending tasks", [["title", "Task"], ["status", "Status"], ["pane", "Pane"]],
    tasks.value.filter((task) => task.paneId && panes.has(task.paneId) && (task.status === "OPEN" || task.status === "RUNNING"))
      .map((task) => ({ id: task.id, cells: { title: task.title, status: task.status, pane: task.paneTitle ?? task.paneId } }))));
  if (requests.status === "fulfilled") work.tables.push(table("requests", "Pending requests", [["request", "Request"], ["status", "Status"], ["plan", "Plan"]],
    requests.value.filter((request) => request.planId && planIds.has(request.planId) && request.status !== "DONE" && request.status !== "ANSWERED")
      .map((request) => ({ id: request.messageId, cells: { request: request.text, status: request.status, plan: request.planId ?? null } }))));
  if (tasks.status === "rejected" || requests.status === "rejected") { work.state = "ERROR"; work.detail = "Not all project tasks and requests could be read. Successfully read tables remain visible."; }
  const attention = source("attention", "Waiting for the operator", decisions.status === "fulfilled" && notifications.status === "fulfilled" ? "OK" : "ERROR",
    "Open decisions and cards linked by plan or pane. An unread card list is never counted as zero.", at);
  if (decisions.status === "fulfilled") attention.tables.push(table("decisions", "Open decisions", [["title", "Decision"], ["category", "Category"], ["status", "Status"]],
    decisions.value.filter((decision) => decision.refs.planId && planIds.has(decision.refs.planId) || decision.refs.paneId && panes.has(decision.refs.paneId))
      .map((decision) => ({ id: decision.id, cells: { title: decision.title, category: decision.category, status: decision.status } }))));
  if (notifications.status === "fulfilled") attention.tables.push(table("cards", "Pending cards", [["title", "Card"], ["source", "Source"], ["status", "Status"]],
    notifications.value.filter((card) => card.paneId && panes.has(card.paneId) || typeof card.payload.planId === "string" && planIds.has(card.payload.planId))
      .map((card) => ({ id: card.id, cells: { title: card.title, source: card.source, status: card.status } }))));
  const problems = source("monitoring", "Monitoring problems", "UNREAD", "Not read: Monitoring Copilot is unavailable.");
  if (deps.monitoring) {
    try {
      const alerts = (await deps.monitoring.alerts(owner, { firing: true })).filter((alert) =>
        alert.labels.site === "examplestore.example" || alert.labels.app === "examplestore" || alert.labels.vmid === "110");
      problems.state = "OK"; problems.observedAt = at; problems.detail = "Firing alerts linked by typed site, app or VM labels.";
      problems.tables.push(table("alerts", "Firing alerts", [["name", "Alert"], ["severity", "Severity"], ["summary", "Problem"], ["seen", "Last seen"]],
        alerts.map((alert) => ({ id: alert.id, cells: { name: alert.alertname, severity: alert.severity, summary: alert.summary, seen: alert.lastSeenAt } }))));
    } catch { problems.state = "ERROR"; problems.detail = "Not read: Monitoring Copilot alerts could not be loaded."; }
  }
  return [work, attention, problems];
}

async function campaignSource(deps: Dependencies, owner: string, at: string): Promise<ExampleStoreSource> {
  const result = source("campaigns", "Mail campaigns", "UNREAD", "Not read: Mail campaigns is unavailable.");
  if (!deps.campaigns) return result;
  try {
    const senderIds = new Set(["msender:xSCl6N3IieNN", "msender:TnTiHG7XstdF"]);
    const campaigns = (await deps.campaigns.campaigns(owner)).filter((campaign) => senderIds.has(campaign.senderId));
    const stats = await Promise.allSettled(campaigns.map((campaign) => deps.campaigns!.stats(owner, campaign.id)));
    result.state = stats.some((entry) => entry.status === "rejected") ? "ERROR" : "OK";
    result.observedAt = at;
    // One unread campaign makes a total unknown, never smaller.
    const total = (read: (value: Awaited<ReturnType<MailCampaignsService["stats"]>>) => number) =>
      stats.reduce<number | null>((sum, entry) => sum === null || entry.status === "rejected" ? null : sum + read(entry.value), 0);
    const newsletter = await deps.campaigns.list(owner, EXAMPLESTORE_OPTIN.listId).catch(() => null);
    result.metrics = [{ id: "subscribers", label: "Newsletter subscribers", value: newsletter?.health.sendable ?? null, unit: "COUNT" },
      { id: "sent", label: "Campaign mails sent", value: total((value) => value.byStatus.SENT ?? 0), unit: "COUNT" },
      { id: "replied", label: "Campaign replies", value: total((value) => value.replied), unit: "COUNT" }];
    result.detail = "Selected by the project's sender IDs and account ownership. Sent means accepted by the transport; delivery is not inferred from sent counts.";
    result.tables.push(table("campaigns", "Campaigns and deliverability", [["name", "Campaign"], ["status", "Status"], ["sent", "Sent"], ["queued", "Queued"], ["bounced", "Bounces"], ["replied", "Replies"], ["complained", "Complaints"], ["read", "Read status"]], campaigns.map((campaign, index) => {
      const read = stats[index]!;
      const value = read.status === "fulfilled" ? read.value : null;
      return { id: campaign.id, cells: { name: campaign.name, status: campaign.status, sent: value ? value.byStatus.SENT ?? 0 : null,
        queued: value ? value.byStatus.PENDING ?? 0 : null, bounced: value ? value.bounced.hard + value.bounced.soft : null,
        replied: value?.replied ?? null, complained: value?.complained ?? null, read: value ? "Read" : "Not read: campaign stats failed" } };
    })));
    return result;
  } catch { return { ...result, state: "ERROR", detail: "Not read: Mail campaigns could not be loaded." }; }
}

export function createExampleStore(deps: Dependencies) {
  const now = deps.now ?? Date.now;
  let cache: { at: number; pending: Promise<ExampleStoreReport> } | null = null;
  const service = {
    async status(owner: string, id?: string) { return ubxStatus(await service.report(owner), id); },
    async report(owner: string): Promise<ExampleStoreReport> {
      const generatedAt = new Date(now()).toISOString();
      const base = { schemaVersion: 1, generatedAt, refreshMs: UBX_REFRESH_MS, goalId: UBX_GOAL_ID, monthlyTargetEur: UBX_MONTHLY_TARGET_EUR } as const;
      // The live site belongs to this operator; other accounts and public installs never read its files.
      if (owner !== "user:operator" || deps.publicDistribution) return { ...base, sources: [source("access", "ExampleStore", "UNREAD", "This account has no connected ExampleStore project.")] };
      if (cache && now() - cache.at < UBX_REFRESH_MS) return cache.pending;
      const pending = Promise.all([readExampleStoreSnapshot(deps.snapshotPath ?? UBX_SNAPSHOT_PATH, now()), projectSources(deps, owner, generatedAt), campaignSource(deps, owner, generatedAt)])
        .then(([remote, local, campaigns]) => ({ ...base, sources: [...remote, campaigns, ...local] }));
      cache = { at: now(), pending };
      return pending;
    }
  };
  return service;
}

/** Token cost 22/12: the whole report was 128k characters, so all 117 reads of 3 days paid for its first 40k, cut mid-table, and missed the last sources. */
function ubxStatus(report: ExampleStoreReport, id?: string): { ok: boolean; display: string; result: string } {
  if (id === undefined) return { ok: true, display: "Read ExampleStore status", result: JSON.stringify({ ...report,
    sources: report.sources.map((entry) => ({ ...entry, tables: entry.tables.map((part) => ({ id: part.id, label: part.label, rows: part.rows.length })) })) }) };
  const found = report.sources.find((entry) => entry.id === id);
  return found ? { ok: true, display: `Read ExampleStore ${found.label}`, result: JSON.stringify(found) }
    : { ok: false, display: "No such ExampleStore source", result: `source is one of: ${report.sources.map((entry) => entry.id).join(", ")}` };
}

export function registerExampleStoreRoute(app: FastifyInstance, service: ReturnType<typeof createExampleStore>, deps: {
  routeOptions: Record<string, unknown>; owner(request: FastifyRequest): Promise<string>
}): void {
  app.get("/api/nous/examplestore", deps.routeOptions, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return { report: await service.report(await deps.owner(request)) };
  });
}
