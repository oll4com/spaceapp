import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { vi } from "vitest";
import { eventSchema, makeSpaceId, type ControlOperation, type NousSettingsInput, type Pane } from "@space/contracts";
import { InMemoryNousRepository, InMemorySpaceNotificationsRepository } from "@space/db";
import { createCanonicalSpaceMemoryBridge, InMemorySpaceStore, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../../src/notifications/service.js";
import { createNousRequests } from "../../src/nous/requests.js";
import type { NousToolOutcome } from "../../src/nous/tools.js";
import { registerNous, type NousWiring } from "../../src/nous/wiring.js";
import { createRoomAgentTools } from "../../src/room-agent-tools.js";
import type { RoomPaneObservation } from "../../src/room-pane-control.js";
import type { DashboardActivityDetail } from "../../src/agents-dashboard.js";
import { paneProgressSchema } from "../../src/pane-reports.js";

// ΦT4 (plan clipboard:eGnPLOrIPPAU): Nous end to end on its real wiring (registerNous, createNousTools, createRoomAgentTools, the
// notification service, in-memory stores); only the model (a script of tool calls) and the pane host (a state table) are fakes.
export const OWNER = "user:operator";
export const T0 = "2026-12-19T09:00:00.000Z";

export type PaneState = RoomPaneObservation["state"];
export interface ScenarioPane { name: string; runtime?: string; state?: PaneState; quota?: boolean }
export interface ScenarioSetup { rooms: Array<{ name: string; panes: ScenarioPane[] }>; plans?: Array<{ title: string; body: string }>; settings?: NousSettingsInput }
/** One tool call the scripted model makes; args may read the world (ids made earlier in the scenario). */
export interface ScriptedCall { name: string; args: Record<string, unknown> | ((world: Scenario) => Promise<Record<string, unknown>> | Record<string, unknown>) }
/** One model run: its calls in order and its final text. */
export interface ScriptedTurn { calls: ScriptedCall[]; text?: string }

interface HostPane { state: PaneState; sessionId: string | null; prompts: string[]; quota: boolean }
type TraceEvent = Record<string, unknown>;

export type Scenario = Awaited<ReturnType<typeof createScenario>>;

/** The status a call's outcome has: ok, refused (a hold) or failed. */
export const callStatus = (outcome: NousToolOutcome) => outcome.ok ? "ok" : outcome.refused ? "refused" : "failed";

export async function createScenario(setup: ScenarioSetup) {
  // The rooms and panes exist since the day before (not panes the operator just opened).
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(Date.parse(T0) - 86_400_000) });
  const root = await mkdtemp(join(tmpdir(), "nous-scenario-"));
  const memoryPaths = { indexPath: join(root, "space_memory.md"), monthlyPath: join(root, "space_memory_2026-12.md"), lockPath: join(root, "memory.lock") };
  await writeFile(memoryPaths.indexPath, "# Test memory\n");
  await writeFile(memoryPaths.monthlyPath, "# Test monthly memory\n");
  const store = new InMemorySpaceStore();
  const repository = new InMemoryNousRepository();
  const notificationsRepository = new InMemorySpaceNotificationsRepository();
  const eventBus = new SpaceEventBus();
  const notifications = createNotificationService({ repository: notificationsRepository, eventBus, userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
  const host = new Map<string, HostPane>();
  let operations = 0;
  const events: TraceEvent[] = [];
  const script: ScriptedTurn[] = [];
  const rooms = new Map<string, string>();
  for (const room of setup.rooms) {
    const made = await store.createRoom({ name: room.name, initialPaneCount: 0 }, "trace:scenario", OWNER);
    rooms.set(room.name, made.id);
    for (const pane of room.panes) await addPane(made.id, pane);
  }
  for (const plan of setup.plans ?? []) await store.upsertClipboardItem({ ownerUserId: OWNER, source: "PLAN", title: plan.title, content: plan.body } as never);
  vi.setSystemTime(new Date(T0));

  async function addPane(roomId: string, pane: ScenarioPane) {
    const made = await store.createPane({ roomId, title: pane.name, paneName: pane.name, mode: "TERMINAL", terminalRuntimeId: pane.runtime ?? "cli:claude" } as never);
    host.set(made.id, { state: pane.state ?? "IDLE", sessionId: `cli_session:${made.id.slice("pane:".length)}`, prompts: [], quota: pane.quota ?? false });
    return made;
  }
  const hostOf = (paneId: string) => host.get(paneId) ?? { state: "EXITED" as const, sessionId: null, prompts: [], quota: false };
  const observe = (pane: Pane): RoomPaneObservation => {
    const live = hostOf(pane.id);
    return { paneId: pane.id, paneName: pane.paneName, title: pane.title, runtimeId: pane.terminalRuntimeId, sessionId: live.sessionId, state: live.state,
      nativeTaskRef: null, modelId: null, nativeMode: null, checkedAt: new Date().toISOString(), tasks: [], text: "", usageLimited: live.quota };
  };
  const detail = (pane: Pane): DashboardActivityDetail => {
    const live = hostOf(pane.id);
    return live.quota ? { status: "waiting", reason: "Usage limit", source: "session", since: T0, resetsAt: null }
      : { status: live.state === "RUNNING" ? "working" : live.state === "WAITING_FOR_INPUT" ? "waiting" : "idle", source: "native", since: T0 };
  };

  // The pane host: Space Control's execute on the store's panes; a prompt runs the pane, a close closes it.
  const roomTools = createRoomAgentTools({
    listPanes: async (roomId) => store.listPanes(roomId, true),
    describeRoom: async (roomId) => (await store.listPanes(roomId)).map((pane) => `${pane.paneName}: ${hostOf(pane.id).state}`).join("\n"),
    inspectPane: async (pane) => observe(pane),
    interruptPane: async (pane) => { hostOf(pane.id).state = "IDLE"; return { stopped: true }; },
    answerCli: async (pane, input) => { hostOf(pane.id).prompts.push(`answer:${input.answer ?? input.key ?? ""}`); return {}; },
    controlExecute: async (actorId, command) => {
      const results: Array<{ paneId: string; status: string; detail: string | null }> = [];
      for (const action of command.actions as Array<{ operation: string; target: { paneIds: string[] }; text?: string; when?: string }>) {
        for (const paneId of action.target.paneIds) {
          const live = hostOf(paneId);
          if (action.operation === "prompt") {
            const queued = action.when !== "NOW" && live.state === "RUNNING";
            live.prompts.push(action.text ?? "");
            if (!queued) live.state = "RUNNING";
            results.push({ paneId, status: queued ? "PENDING" : "COMPLETED", detail: null });
          } else if (action.operation === "close" || action.operation === "reopen") {
            await store.updatePane(paneId, { isClosed: action.operation === "close" } as never);
            results.push({ paneId, status: "COMPLETED", detail: null });
          } else results.push({ paneId, status: "COMPLETED", detail: null });
        }
      }
      return { id: `operation:${++operations}`, actorId, roomId: command.roomId, requestId: command.requestId, status: "COMPLETED", results } as unknown as ControlOperation;
    },
    controlCall: async () => ({}),
    openPanes: async (input) => {
      const opened: Array<{ id: string; name: string }> = [];
      for (const [type, count] of Object.entries(input.counts)) for (let index = 0; index < count; index += 1) {
        const name = `New${(await store.listPanes(input.roomId, true)).length + 1}`;
        opened.push({ id: (await addPane(input.roomId, { name, runtime: `cli:${type}` })).id, name });
      }
      return opened;
    },
    search: async () => ""
  });

  const tick = () => { vi.setSystemTime(Date.now() + 1_000); };
  const outcomes: Array<{ name: string; outcome: NousToolOutcome }> = [];
  let wiring: NousWiring;
  let app: FastifyInstance;
  const api = {
    store, repository, notificationsRepository, host, rooms, events,
    /** The room's pane by name (the newest open one first). */
    async pane(room: string, name: string) {
      const panes = await store.listPanes(rooms.get(room)!, true);
      return panes.find((pane) => pane.paneName === name && !pane.isClosed) ?? panes.find((pane) => pane.paneName === name)!;
    },
    async decisions() { return repository.listDecisions(OWNER, { limit: 200 }); },
    /** The operator's chat messages, oldest first. */
    async operatorMessages() { return (await repository.listOperatorMessages(OWNER, { limit: 500 })).reverse(); },
    /** Queues the model's next runs. */
    script(...turns: ScriptedTurn[]) { script.push(...turns); },
    /** The operator writes in the chat; the turns it starts run to the end. */
    async say(text: string) { tick(); events.push({ event: "operator", text }); await wiring.service.send(OWNER, text, { person: true }); await wiring.service.idle(OWNER); },
    /** The operator answers a decision on its card. */
    async answer(decisionId: string, input: { answer: "APPROVE" | "DECLINE" | "ANSWER"; text?: string }) {
      tick();
      events.push({ event: "card answer", decision: decisionId, ...input });
      const answered = await wiring.service.answer(OWNER, decisionId, input);
      events.push({ event: "decision", decision: decisionId, status: answered.status, outcome: answered.outcome ?? null });
      await wiring.service.idle(OWNER);
    },
    /** A pane changes state on the host (its turn starts, ends or hits the quota). */
    setPane(paneId: string, change: Partial<Pick<HostPane, "state" | "quota">>) { tick(); Object.assign(hostOf(paneId), change); events.push({ event: "pane", pane: paneId, ...change }); },
    /** The pane reports through space-progress (the route's own call); its inbox line comes with `inbox` (the instance jobs are off here). */
    async progress(room: string, paneName: string, input: Record<string, unknown>) {
      tick();
      const pane = await api.pane(room, paneName);
      const report = await wiring.paneReports.report(await store.getRoom(pane.roomId), pane, paneProgressSchema.parse(input));
      events.push({ event: "pane report", pane: pane.id, status: report.status, summary: report.summary });
    },
    /**
     * An inbox line, as an instance job writes it (autonomous jobs are off here, so their timers never make a trace vary); the turn it
     * starts runs to the end.
     */
    async inbox(key: string, line: string) {
      tick();
      events.push({ event: "inbox", key, line });
      const from = events.length;
      await wiring.service.notice(OWNER, key, line, undefined, { soonMs: 10, asap: true });
      await until(() => events.slice(from).some((event) => event.event === "turn"));
      await wiring.service.idle(OWNER);
    },
    /** The API restarts: a new wiring over the same stores (what Postgres keeps); turns in flight and in-memory state are gone. */
    async restart() { events.push({ event: "api restart" }); await app.close(); await start(); },
    /** The golden trace: every event and call in order, the counts and the final state, ids and times normalized. */
    async golden() { return normalize({ events, counts: counts(), state: await state() }, await ids()); },
    /** Moves the scenario clock one step, so records sort by when they were made. */
    tick,
    async close() { await app.close(); vi.useRealTimers(); await rm(root, { recursive: true, force: true }); }
  };

  async function start() {
    app = Fastify();
    wiring = registerNous(app, {
      config: { instance: "dev", browserEvidenceArtifactRoot: join(root, "artifacts"), spaceMemoryIndexPath: memoryPaths.indexPath, spaceMemoryMonthlyPath: memoryPaths.monthlyPath,
        spaceMemoryLockPath: memoryPaths.lockPath },
      apiBaseUrl: "http://127.0.0.1", autonomous: false, auth: { sessionSecret: "nous-scenario-secret-with-enough-length" }, store, routeOptions: {}, repository,
      canonicalMemory: createCanonicalSpaceMemoryBridge(memoryPaths), ownRoot: join(root, "nous"), filesRoot: join(root, "files"),
      parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query),
      readActivity: async (roomId) => { const data = await store.listPanes(roomId); const details = Object.fromEntries(data.map((pane) => [pane.id, detail(pane)]));
        return { data, details, activity: Object.fromEntries(data.map((pane) => [pane.id, details[pane.id]!.status])), sampledAt: new Date().toISOString() }; },
      roomTools, inspectPane: async (pane) => observe(pane), answerCli: roomTools.execute as never, releaseTrain: async () => "No release trains yet.",
      notifications: notifications as never, copilots: {}, eventBus,
      runner: async (input) => {
        tick();
        const turn = script.shift();
        const calls: TraceEvent[] = [];
        events.push({ event: "turn", reason: input.reason, scripted: Boolean(turn), calls });
        for (const call of turn?.calls ?? []) {
          tick();
          const args = typeof call.args === "function" ? await call.args(api as Scenario) : call.args;
          const outcome = await wiring.service.callTool(OWNER, input.turnId, call.name, args, `toolu_${outcomes.length + 1}`);
          outcomes.push({ name: call.name, outcome });
          calls.push({ name: call.name, status: callStatus(outcome), display: outcome.display });
        }
        return { text: turn?.text ?? "NOTHING_NEW", isError: false };
      }
    } as Parameters<typeof registerNous>[1]);
    await app.ready();
  }

  function counts() {
    const by = (status: string) => outcomes.filter((entry) => callStatus(entry.outcome) === status).length;
    return { calls: outcomes.length, ok: by("ok"), refused: by("refused"), failed: by("failed") };
  }

  const requests = createNousRequests({ repository, notifications, plans: async (owner, ids) => store.listPlanProgress(owner, ids) });
  async function state() {
    const panes = (await Promise.all([...rooms.values()].map((roomId) => store.listPanes(roomId, true)))).flat();
    const cards = await notificationsRepository.list(OWNER, { status: "ALL", limit: 200 } as never);
    const plans = await store.listClipboardItems(OWNER, { source: "PLAN", includeCompleted: true, page: 1, pageSize: 100 } as never);
    return {
      cards: cards.sort(made).map((card) => ({ id: card.id, source: card.source, kind: card.kind, status: card.status, title: card.title, roomId: card.roomId, paneId: card.paneId })),
      decisions: (await api.decisions()).sort(made).map((decision) => ({ id: decision.id, category: decision.category, status: decision.status, title: decision.title,
        action: decision.action?.type ?? null, answer: decision.answer ?? null })),
      requests: (await requests.page(OWNER, { limit: 100 })).requests.sort(made).map((request) => ({ messageId: request.messageId, text: request.text, status: request.status,
        doneSummary: request.doneSummary ?? null })),
      // What the operator reads in the chat.
      answers: (await repository.listMessages(OWNER, 500, 0)).filter((message) => message.kind === "ANSWER").sort(made).map((message) => message.content),
      panes: panes.sort(made).map((pane) => ({ id: pane.id, roomId: pane.roomId, name: pane.paneName, closed: pane.isClosed, state: hostOf(pane.id).state, prompts: hostOf(pane.id).prompts })),
      plans: plans.items.sort(made).map((plan) => ({ id: plan.id, title: plan.title, completed: plan.completed ?? null }))
    };
  }

  /** Every id a record of the scenario holds, read from its known field. */
  async function ids() {
    const found = new Set<string | null | undefined>();
    for (const roomId of rooms.values()) { found.add(roomId); for (const pane of await store.listPanes(roomId, true)) { found.add(pane.id); found.add(hostOf(pane.id).sessionId); } }
    for (const decision of await api.decisions()) found.add(decision.id);
    for (const card of await notificationsRepository.list(OWNER, { status: "ALL", limit: 200 } as never)) found.add(card.id);
    for (const message of await repository.listMessages(OWNER, 500, 0)) { found.add(message.id); found.add(message.turnId); }
    for (const plan of (await store.listClipboardItems(OWNER, { source: "PLAN", includeCompleted: true, page: 1, pageSize: 100 } as never)).items) found.add(plan.id);
    found.delete(null); found.delete(undefined);
    return [...found] as string[];
  }

  await start();
  await wiring!.service.saveSettings(OWNER, { enabled: true, ...setup.settings });
  return api;
}

/** Waits on real time (the scenario's Date is fake) for a turn the service schedules on a timer. */
async function until(done: () => boolean, ms = 5_000) {
  for (let waited = 0; !done() && waited < ms; waited += 10) await new Promise((resolve) => setTimeout(resolve, 10));
}

/** Records in the order they were made (the scenario clock moves one second a step), then by their content. */
const made = (left: { createdAt?: string }, right: { createdAt?: string }) => String(left.createdAt).localeCompare(String(right.createdAt))
  || JSON.stringify({ ...left, id: "", createdAt: "", updatedAt: "" }).localeCompare(JSON.stringify({ ...right, id: "", createdAt: "", updatedAt: "" }));

/**
 * Names each known id by its prefix and the order it first appears in the document (`<pane:2>`), in values and inside texts.
 * Exact id values only, never a pattern over the text.
 */
function normalize(document: unknown, known: string[]): unknown {
  const names = new Map<string, string>();
  const name = (text: string) => {
    for (const id of known.filter((candidate) => text.includes(candidate)).sort((left, right) => text.indexOf(left) - text.indexOf(right))) {
      if (names.has(id)) continue;
      // format: id-prefix
      const prefix = id.slice(0, id.indexOf(":") + 1) || "id:";
      names.set(id, `<${prefix}${[...names.keys()].filter((seen) => seen.startsWith(prefix)).length + 1}>`);
    }
    let out = text;
    // Longest first, so an id inside a longer one keeps the longer one's name.
    for (const id of [...names.keys()].sort((left, right) => right.length - left.length)) out = out.split(id).join(names.get(id)!);
    return out;
  };
  const walk = (value: unknown): unknown => typeof value === "string" ? name(value) : Array.isArray(value) ? value.map(walk)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item)])) : value;
  return walk(document);
}
