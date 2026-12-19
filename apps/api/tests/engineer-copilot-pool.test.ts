// Engineer Copilot worker pool and model pin (plan clipboard:Gi_zzOto4H1X S4, operator 5/12 nous_msg:b777c810: many projects at once, default 10):
// 12 READY with limit 10 opens 10 in one tick; 16 opens a second room; no quota opens 0 and gives the reason; a restart opens no second pane
// for a LEASED project; a closed project's worker closes; Engineer panes launch on Opus whatever lower model is picked.
import { describe, expect, it, vi } from "vitest";
import { InMemoryEngineerCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { engineerCopilotPaneMetadataSchema, type Pane } from "@space/contracts";
import { createEngineerCopilotService } from "../src/engineer-copilot/service.js";
import { createEngineerPool, type EngineerPoolDeps } from "../src/engineer-copilot/pool.js";
import { engineerLead } from "../src/engineer-copilot/intake.js";
import { claudeCopilotLaunch } from "../src/cli-native-model-picker.js";
import { isNousPrompt } from "../src/task-title-service.js";
import type { NousProviderRoom } from "../src/nous/tokens.js";

const OWNER = "user:operator";
const pool = (rooms: NousProviderRoom[] = [], parallelLimit = 10) => {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Engineer", initialPaneCount: 0 }, undefined, OWNER);
  const lead = store.updateEngineerCopilotMetadata(store.createPane({ roomId: room.id, title: "Engineer Copilot", mode: "ENGINEER_COPILOT", terminalRuntimeId: "cli:claude" }).id,
    engineerCopilotPaneMetadataSchema.parse({ version: 1, settings: { paused: false, parallelLimit, autoTriageSmall: true } }));
  const service = createEngineerCopilotService({ repository: new InMemoryEngineerCopilotRepository(), store });
  const started: Pane[] = [];
  const deps: Omit<EngineerPoolDeps, "service" | "store"> = {
    openPane: async (_owner, input) => store.createPane(input), startCli: async (_owner, pane) => { started.push(pane); },
    closePane: async (_owner, pane) => store.updatePane(pane.id, { isClosed: true }),
    kickoff: { ready: async () => true, send: vi.fn(async () => undefined) }, providerRooms: async () => rooms, log: { warn: () => undefined } };
  const workers = () => store.listRooms(OWNER).flatMap((r) => store.listPanes(r.id, false)).filter((pane) => pane.engineerCopilotMetadata?.role === "WORKER");
  const submit = async (n: number) => { for (let i = 0; i < n; i += 1) await service.submit(OWNER, { kind: "FIX", title: `Fix ${i}`, brief: `Fix ${i}.`, source: "NOUS", areas: [`apps/api/src/a${i}.ts`] }); };
  return { store, room, lead, service, deps, started, workers, submit, make: () => createEngineerPool({ ...deps, service, store }) };
};
const provider = (key: string, nowLeft: number) => ({ key, name: key, provider: null, accounts: 1, nowLeft, atReset: null, pace: null, points: null }) as unknown as NousProviderRoom;

describe("Engineer Copilot pool", () => {
  it("never treats a lead in an Agent Proof room as the owner's: no intake, no lease, no worker", async () => {
    const f = pool();
    f.store.updatePane(f.lead.id, { isClosed: true });
    const proofRoom = f.store.createRoom({ name: "Agent Proof", initialPaneCount: 0, kind: "AGENT_PROOF" }, undefined, OWNER);
    f.store.createPane({ roomId: proofRoom.id, title: "Engineer Copilot", mode: "ENGINEER_COPILOT", terminalRuntimeId: "cli:claude" });
    await f.submit(2);
    expect(await f.make().tick()).toEqual([]);
    expect(f.workers()).toHaveLength(0);
    expect(await engineerLead(f.store, OWNER)).toBeNull();
  });

  it("opens 10 Opus workers in one tick for 12 READY projects with the default limit 10", async () => {
    const f = pool();
    await f.submit(12);
    const [result] = await f.make().tick();
    expect(result).toMatchObject({ opened: expect.any(Array), reason: expect.stringContaining("parallel limit is 10") });
    expect(result!.opened).toHaveLength(10);
    expect(f.workers()).toHaveLength(10);
    expect(f.started.every((pane) => pane.modelId === "claude:opus" && pane.terminalRuntimeId === "cli:claude")).toBe(true);
    expect(await f.service.projects(OWNER, ["READY"])).toHaveLength(2);
  });

  it("puts the 16th worker in a second Engineer room", async () => {
    const f = pool([], 16);
    await f.submit(16);
    const [result] = await f.make().tick();
    expect(result!.opened).toHaveLength(16);
    const rooms = f.store.listRooms(OWNER);
    expect(rooms.map((room) => room.name)).toEqual(["Engineer", "Engineer Copilot 2"]);
    expect(f.store.listPanes(f.room.id, false).filter((pane) => pane.engineerCopilotMetadata?.role === "WORKER")).toHaveLength(15);
    expect(f.store.listPanes(rooms[1]!.id, false)).toHaveLength(1);
  });

  it("opens no worker in the lead's room when it is Copilots only: the worker goes to an Engineer Copilot room", async () => {
    const f = pool();
    f.store.updateRoom(f.room.id, { name: "Engineer", copilotsOnly: true });
    await f.submit(1);
    const [result] = await f.make().tick();
    expect(result!.opened).toHaveLength(1);
    expect(f.store.listPanes(f.room.id, false).filter((pane) => pane.engineerCopilotMetadata?.role === "WORKER")).toHaveLength(0);
    expect(f.store.listRooms(OWNER).map((room) => room.name)).toEqual(["Engineer", "Engineer Copilot 2"]);
  });

  it("with Nous placement fill, fills the operator's fullest room before opening an Engineer Copilot room", async () => {
    const f = pool();
    f.store.updateRoom(f.room.id, { name: "Alex", copilotsOnly: true });
    const bruno = f.store.createRoom({ name: "Bruno", initialPaneCount: 0 }, undefined, OWNER);
    for (let i = 0; i < 13; i += 1) f.store.createPane({ roomId: bruno.id, title: `P${i}`, mode: "TERMINAL", terminalRuntimeId: "cli:claude" });
    await f.store.updateUserSettings(OWNER, { nous: { panePlacement: "fill" } });
    await f.submit(4);
    const [result] = await f.make().tick();
    expect(result!.opened).toHaveLength(4);
    expect(f.store.listPanes(bruno.id, false)).toHaveLength(16);
    expect(f.store.listRooms(OWNER).map((room) => room.name)).toEqual(["Alex", "Bruno", "Engineer Copilot 2"]);
  });

  it("opens nothing and gives the reason while Claude and Codex have no room, and Astra only while Claude has none", async () => {
    const shut = pool([provider("claude", 0), provider("codex", 0)]);
    await shut.submit(3);
    expect((await shut.make().tick())[0]).toMatchObject({ opened: [], reason: expect.stringContaining("no room") });
    expect(await shut.service.projects(OWNER, ["READY"])).toHaveLength(3);
    const astra = pool([provider("claude", 0), provider("codex", 80)]);
    await astra.submit(1);
    expect((await astra.make().tick())[0]!.opened).toHaveLength(1);
    expect(astra.started[0]).toMatchObject({ modelId: "gpt-6-astra", terminalRuntimeId: "cli:codex" });
  });

  it("colors a Nous project's worker blue and marks its kickoff as Nous's; another source's worker stays plain (operator 19/12)", async () => {
    const f = pool();
    await f.submit(1);
    await f.service.submit(OWNER, { kind: "FIX", title: "Operator fix", brief: "Fix it.", source: "OPERATOR", areas: ["apps/api/src/b.ts"] });
    const tick = f.make().tick;
    await tick();
    await tick();
    const send = vi.mocked(f.deps.kickoff.send);
    const byTitle = (title: string) => f.workers().find((pane) => pane.title.includes(title))!;
    const kickoffOf = (pane: Pane) => send.mock.calls.find(([worker]) => worker.id === pane.id)![1];
    const nous = byTitle("Fix 0"), operator = byTitle("Operator fix");
    expect([nous.categoryColor, operator.categoryColor]).toEqual(["blue", null]);
    expect([isNousPrompt(nous.id, kickoffOf(nous)), isNousPrompt(operator.id, kickoffOf(operator))]).toEqual([true, false]);
  });

  it("opens no second pane for a LEASED project after a restart, kicks it off once, and closes a finished project's worker", async () => {
    const f = pool();
    await f.submit(1);
    const first = f.make();
    await first.tick();
    await first.tick();
    expect(f.workers()).toHaveLength(1);
    const restarted = f.make();
    await restarted.tick();
    await restarted.tick();
    expect(f.workers()).toHaveLength(1);
    expect(f.deps.kickoff.send).toHaveBeenCalledTimes(2); // once per pool process while the project is LEASED
    const [project] = await f.service.projects(OWNER);
    await f.service.setStatus(OWNER, project!.id, "CANCELLED", { role: "LEAD", paneId: null }, "Not needed.");
    expect((await restarted.tick())[0]!.closed).toHaveLength(1);
    expect(f.workers()).toHaveLength(0);
  });

  it("warns once per pane and reason while a finished project's worker refuses its close, and closes it once allowed", async () => {
    const f = pool();
    await f.submit(1);
    const warn = vi.fn();
    let refusal: string | null = "This pane stays open: it waits for the operator.";
    const make = () => createEngineerPool({ ...f.deps, service: f.service, store: f.store, log: { warn },
      closePane: async (owner, pane) => { if (refusal) throw new Error(refusal); return f.deps.closePane(owner, pane); } });
    const engineer = make();
    await engineer.tick();
    const [project] = await f.service.projects(OWNER);
    await f.service.setStatus(OWNER, project!.id, "CANCELLED", { role: "LEAD", paneId: null }, "Not needed.");
    for (let i = 0; i < 3; i += 1) await engineer.tick();
    expect(warn).toHaveBeenCalledTimes(1);
    refusal = "Another reason.";
    await engineer.tick();
    expect(warn).toHaveBeenCalledTimes(2);
    refusal = null;
    expect((await engineer.tick())[0]!.closed).toHaveLength(1);
    expect(f.workers()).toHaveLength(0);
  });

  it("tells an idle lead about QUEUED projects once per change of that set, never while it is busy", async () => {
    const f = pool();
    let idle = false;
    const send = vi.fn(async () => undefined);
    const tick = createEngineerPool({ ...f.deps, kickoff: { ready: async () => idle, send }, service: f.service, store: f.store }).tick;
    const { project } = await f.service.submit(OWNER, { kind: "IMPROVEMENT", title: "No areas", brief: "Triage me.", source: "NOUS" });
    expect(project.status).toBe("QUEUED");
    await tick();
    expect(send).not.toHaveBeenCalled();
    idle = true;
    await tick();
    await tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ id: f.lead.id }), expect.stringContaining(project.id));
    await f.service.submit(OWNER, { kind: "IMPROVEMENT", title: "Second", brief: "Triage me too.", source: "NOUS" });
    await tick();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("Stop (paused) opens no worker and asks the lead to triage nothing; Start nudges it again", async () => {
    const f = pool();
    const send = vi.fn(async () => undefined);
    const tick = createEngineerPool({ ...f.deps, kickoff: { ready: async () => true, send }, service: f.service, store: f.store }).tick;
    const settings = (paused: boolean) => f.store.updateEngineerCopilotMetadata(f.lead.id, engineerCopilotPaneMetadataSchema.parse({ version: 1, settings: { paused, parallelLimit: 10, autoTriageSmall: true } }));
    settings(true);
    await f.submit(2);
    const { project } = await f.service.submit(OWNER, { kind: "IMPROVEMENT", title: "No areas", brief: "Triage me.", source: "NOUS" });
    await tick();
    expect(send).not.toHaveBeenCalled();
    expect(f.workers()).toHaveLength(0);
    settings(false);
    await tick();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: f.lead.id }), expect.stringContaining(project.id));
    expect(f.workers()).toHaveLength(2);
  });

  it("a worker held by its limit before space_engineer_next frees its project at once, uncounted, closes, and the same tick reopens it on Astra", async () => {
    const f = pool([provider("claude", 80), provider("codex", 80)]);
    await f.submit(1);
    const stalled = vi.fn(async (pane: Pane) => pane.modelId === "claude:opus" ? { reason: "pace cap", limited: true, until: Date.now() + 60_000 } : null);
    const tick = createEngineerPool({ ...f.deps, stalled, service: f.service, store: f.store }).tick;
    await tick();
    const [opus] = f.workers();
    expect(opus).toMatchObject({ modelId: "claude:opus" });
    const [result] = await tick();
    expect(result!.closed).toEqual([opus!.id]);
    expect(f.workers()).toEqual([expect.objectContaining({ modelId: "gpt-6-astra", terminalRuntimeId: "cli:codex" })]);
    expect(await f.service.projects(OWNER)).toEqual([expect.objectContaining({ status: "LEASED", attempts: 0 })]);
    await tick();
    expect(f.workers()).toHaveLength(1);
  });

  it("pins Engineer lead and worker launches to Opus and keeps other copilots' picks", () => {
    const worker = { mode: "TERMINAL", modelId: "claude:sonnet", reasoningEffort: "medium", engineerCopilotMetadata: { role: "WORKER" } };
    expect(claudeCopilotLaunch("cli:claude", worker)).toEqual({ modelId: "claude:opus", reasoningEffort: "high" });
    expect(claudeCopilotLaunch("cli:claude", { ...worker, mode: "ENGINEER_COPILOT", engineerCopilotMetadata: null })).toEqual({ modelId: "claude:opus", reasoningEffort: "high" });
    expect(claudeCopilotLaunch("cli:claude", { ...worker, modelId: "claude:opus", reasoningEffort: "max" })).toEqual({ modelId: "claude:opus", reasoningEffort: "max" });
    expect(claudeCopilotLaunch("cli:claude", { ...worker, engineerCopilotMetadata: null })).toBeNull();
  });
});
