// Engineer Copilot worker pool and model pin (plan clipboard:Gi_zzOto4H1X S4, operator 5/12 nous_msg:b777c810: many projects at once, default 10):
// 12 READY with limit 10 opens 10 in one tick; every worker is a CLI tab inside the lead pane, one per project (operator 23/12); no quota opens 0
// and gives the reason; a restart opens no second tab for a LEASED project; a closed project's tab closes; Engineer panes launch on Opus.
import { describe, expect, it, vi } from "vitest";
import { InMemoryEngineerCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { engineerCopilotPaneMetadataSchema, type Pane } from "@space/contracts";
import { createEngineerCopilotService } from "../src/engineer-copilot/service.js";
import { createEngineerPool, type EngineerPoolDeps } from "../src/engineer-copilot/pool.js";
import { engineerLead } from "../src/engineer-copilot/intake.js";
import { submitReady } from "./support/engineer-ready.js";
import { claudeCopilotLaunch } from "../src/cli-adapters/model-picker.js";
import { promptFrom } from "../src/task-title-service.js";
import type { NousProviderRoom } from "../src/nous/tokens.js";

const OWNER = "user:operator";
const pool = (rooms: NousProviderRoom[] = [], parallelLimit = 10) => {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Engineer", initialPaneCount: 0 }, undefined, OWNER);
  const lead = store.updateEngineerCopilotMetadata(store.createPane({ roomId: room.id, title: "Engineer Copilot", mode: "ENGINEER_COPILOT", terminalRuntimeId: "cli:claude" }).id,
    engineerCopilotPaneMetadataSchema.parse({ version: 1, settings: { paused: false, parallelLimit } }));
  const service = createEngineerCopilotService({ repository: new InMemoryEngineerCopilotRepository(), store });
  const started: Pane[] = [];
  const runCli = (pane: Pane) => { store.createPaneCliSession({ paneId: pane.id, roomId: pane.roomId, runtimeId: pane.terminalRuntimeId!, providerId: "claude", agentId: "claude", status: "RUNNING", purpose: "NORMAL" }); };
  const sleepCli = (pane: Pane) => { const session = store.getActivePaneCliSession(pane.id); if (session) store.updatePaneCliSession(session.sessionId, { status: "EXITED" }); };
  runCli(lead);
  const deps: Omit<EngineerPoolDeps, "service" | "store"> = {
    openTab: async (_owner, input) => store.createPane(input), reopenTab: async (_owner, tab, model) => store.updatePane(tab.id, { isClosed: false, ...model }),
    startCli: async (_owner, pane) => { started.push(pane); sleepCli(pane); runCli(pane); },
    closePane: async (_owner, pane) => { sleepCli(pane); return store.updatePane(pane.id, { isClosed: true }); },
    kickoff: { ready: async () => true, send: vi.fn(async () => undefined) }, providerRooms: async () => rooms, log: { warn: () => undefined } };
  const workers = () => store.listRooms(OWNER).flatMap((r) => store.listPanes(r.id, false, true)).filter((pane) => pane.engineerCopilotMetadata?.role === "WORKER");
  const submit = async (n: number) => { for (let i = 0; i < n; i += 1) await submitReady(service, OWNER, { kind: "FIX", title: `Fix ${i}`, brief: `Fix ${i}.`, source: "NOUS", areas: [`apps/api/src/a${i}.ts`] }); };
  return { store, room, lead, service, deps, started, sleepCli, workers, submit, make: () => createEngineerPool({ ...deps, service, store }) };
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

  it("23/12: every worker is a tab in the lead's room, past its pane count and in a Copilots only room, and no list shows it", async () => {
    const f = pool([], 20);
    f.store.updateRoom(f.room.id, { name: "Engineer", copilotsOnly: true });
    await f.submit(18);
    expect((await f.make().tick())[0]!.opened).toHaveLength(18);
    expect(f.store.listRooms(OWNER)).toHaveLength(1);
    expect(f.store.listPanes(f.room.id, false).map((pane) => pane.id)).toEqual([f.lead.id]);
    expect(f.workers()).toHaveLength(18);
    expect(new Set(f.workers().map((pane) => pane.roomId))).toEqual(new Set([f.room.id]));
  });

  it("23/12: the lead's closing closes its tabs, their projects wait, and the next lead reopens the same tab", async () => {
    const f = pool();
    await f.submit(1);
    const { tick } = f.make();
    await tick();
    const [tab] = f.workers();
    await f.service.next(OWNER, tab!);
    f.store.updatePane(f.lead.id, { isClosed: true });
    expect((await tick())[0]).toMatchObject({ closed: [tab!.id], opened: [] });
    expect((await f.service.projects(OWNER))[0]).toMatchObject({ status: "READY", attempts: 0 });
    f.store.updatePane(f.lead.id, { isClosed: false });
    expect((await tick())[0]!.opened).toEqual([tab!.id]);
    expect(f.workers().map((pane) => pane.id)).toEqual([tab!.id]);
  });

  it("23/12: a tab that waits for an answer takes a slot while its CLI runs, none while it sleeps, and wakes for the answer", async () => {
    const f = pool([], 1), later = () => new Promise((resolve) => setTimeout(resolve, 5));
    await f.submit(2);
    const { tick } = f.make();
    await tick();
    const [tab] = f.workers(), other = (await f.service.projects(OWNER, ["READY"]))[0]!;
    await f.service.next(OWNER, tab!);
    const { question } = await f.service.ask(OWNER, tab!, "Which bound?");
    await f.service.report(OWNER, tab!, { message: "asking", status: "NEEDS_DECISION" });
    expect((await tick())[0]).toMatchObject({ opened: [], reason: expect.stringContaining("1 more CLI tabs wait for an answer") });
    f.sleepCli(tab!);
    expect((await tick())[0]!.opened).toHaveLength(1);
    await later();
    await f.service.answer(OWNER, question.id, "Measure it.", { role: "LEAD", paneId: f.lead.id });
    vi.mocked(f.deps.kickoff.send).mockClear();
    await tick();
    expect(f.started.filter((pane) => pane.id === tab!.id)).toHaveLength(1); // the limit is full: it sleeps on
    await f.service.setStatus(OWNER, other.id, "CANCELLED", { role: "LEAD", paneId: null }, "Not needed.");
    await tick();
    expect(f.started.filter((pane) => pane.id === tab!.id)).toHaveLength(2);
    await tick();
    expect(vi.mocked(f.deps.kickoff.send).mock.calls.filter(([pane]) => pane.id === tab!.id).map(([, line]) => line)).toEqual([expect.stringContaining("is answered")]);
  });

  it("23/12: a running tab at its limit goes on in the same tab on the model with room, from its second tick", async () => {
    const f = pool([provider("claude", 80), provider("codex", 80)]);
    await f.submit(1);
    const stalled = async (pane: Pane) => pane.modelId === "claude:opus" ? { reason: "weekly limit", limited: true, until: Date.now() + 60_000 } : null;
    const { tick } = createEngineerPool({ ...f.deps, stalled: async (pane) => (await f.service.projects(OWNER))[0]!.status === "RUNNING" ? stalled(pane) : null, service: f.service, store: f.store });
    await tick();
    const [tab] = f.workers();
    await f.service.next(OWNER, tab!);
    expect((await tick())[0]).toMatchObject({ opened: [], closed: [] });
    expect((await tick())[0]).toMatchObject({ opened: [tab!.id], closed: [tab!.id] });
    expect(f.workers()).toEqual([expect.objectContaining({ id: tab!.id, modelId: "gpt-6-astra", terminalRuntimeId: "cli:codex" })]);
    expect((await f.service.projects(OWNER))[0]).toMatchObject({ status: "LEASED", attempts: 0 });
  });

  it("23/12: an open tab whose lease ran out keeps its project and is asked once at its prompt", async () => {
    const f = pool();
    await f.submit(1);
    const { tick } = f.make();
    await tick();
    const [tab] = f.workers(), { project } = await f.service.next(OWNER, tab!);
    vi.spyOn(f.service, "expireLeases").mockResolvedValueOnce({ requeued: [], blocked: [], kept: [project] });
    await tick();
    await tick();
    expect(vi.mocked(f.deps.kickoff.send).mock.calls.map(([pane, line]) => [pane.id, line])).toEqual([[tab!.id, expect.stringContaining("is still yours")]]);
    expect(f.workers()).toHaveLength(1);
  });

  it("23/12: starts the CLI of a lead that is down while projects wait for its check", async () => {
    const f = pool();
    f.sleepCli(f.lead);
    await f.service.submit(OWNER, { kind: "FIX", title: "New", brief: "New.", source: "NOUS" });
    const { tick } = f.make();
    await tick();
    expect(f.started.map((pane) => pane.id)).toEqual([f.lead.id]);
    await tick();
    expect(f.deps.kickoff.send).toHaveBeenCalledWith(expect.objectContaining({ id: f.lead.id }), expect.stringContaining("your check"));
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

  it("leases a project that requires a model only on it: held READY with a notice on Opus, opened on Astra while Claude has no room; others still open", async () => {
    const f = pool();
    const notice = vi.fn();
    await f.submit(1);
    const { project } = await submitReady(f.service, OWNER, { kind: "FIX", title: "Astra only", brief: "Needs Astra.", source: "NOUS", areas: ["apps/api/src/z.ts"] });
    await f.service.triage(OWNER, f.lead, project.id, { model: "gpt-6-astra" });
    const [result] = await createEngineerPool({ ...f.deps, notice, service: f.service, store: f.store }).tick();
    expect(result!.opened).toHaveLength(1);
    expect(result!.reason).toContain(`${project.id} waits for gpt-6-astra`);
    expect(f.started.map((pane) => pane.modelId)).toEqual(["claude:opus"]);
    expect((await f.service.projects(OWNER, ["READY"])).map((item) => item.id)).toEqual([project.id]);
    expect(notice).toHaveBeenCalledTimes(1);
    const full = await f.service.lease(OWNER, { parallelLimit: 1, model: "claude:opus", claudeShut: false });
    expect(full.modelHeld?.map((hold) => [hold.project.id, hold.code])).toEqual([[project.id, "MODEL_PIN"]]);
    const astra = pool([provider("claude", 0), provider("codex", 80)]);
    const { project: needed } = await submitReady(astra.service, OWNER, { kind: "FIX", title: "Astra only", brief: "Needs Astra.", source: "NOUS", areas: ["apps/api/src/z.ts"] });
    await astra.service.triage(OWNER, astra.lead, needed.id, { model: "gpt-6-astra" });
    const { project: opus } = await submitReady(astra.service, OWNER, { kind: "FIX", title: "Opus only", brief: "Needs Opus.", source: "NOUS", areas: ["apps/api/src/y.ts"] });
    await astra.service.triage(OWNER, astra.lead, opus.id, { model: "claude:opus" });
    expect((await astra.make().tick())[0]!.opened).toHaveLength(1);
    expect(astra.started[0]).toMatchObject({ modelId: "gpt-6-astra", terminalRuntimeId: "cli:codex" });
    expect((await astra.service.projects(OWNER, ["READY"])).map((item) => item.id)).toEqual([opus.id]);
    expect((await astra.service.lease(OWNER, { parallelLimit: 10, model: "gpt-6-astra", claudeShut: true })).modelHeld?.map((hold) => hold.code)).toEqual(["MODEL_UNAVAILABLE"]);
    // Claude has room again after a restart: the LEASED Astra project without a pane goes back to READY, never onto Opus.
    const restarted = pool();
    const { project: leasedAstra } = await submitReady(restarted.service, OWNER, { kind: "FIX", title: "Astra only", brief: "Needs Astra.", source: "NOUS", areas: ["apps/api/src/z.ts"] });
    await restarted.service.triage(OWNER, restarted.lead, leasedAstra.id, { model: "gpt-6-astra" });
    await restarted.service.lease(OWNER, { parallelLimit: 10, model: "gpt-6-astra", claudeShut: true });
    expect((await restarted.make().tick())[0]!.opened).toEqual([]);
    expect((await restarted.service.projects(OWNER, ["READY"])).map((item) => item.id)).toEqual([leasedAstra.id]);
    // A refused move back to READY is noticed, never swallowed, and the tick still leases other ready work.
    await restarted.service.lease(OWNER, { parallelLimit: 10, model: "gpt-6-astra", claudeShut: true });
    await restarted.submit(1);
    vi.spyOn(restarted.service, "setStatus").mockRejectedValueOnce(new Error("refused"));
    const orphanNotice = vi.fn();
    const [refused] = await createEngineerPool({ ...restarted.deps, notice: orphanNotice, service: restarted.service, store: restarted.store }).tick();
    expect(orphanNotice).toHaveBeenCalledWith(OWNER, expect.any(String), `Engineer Copilot project ${leasedAstra.id} requires gpt-6-astra but could not go back to READY: refused`);
    expect(refused!.opened).toHaveLength(1);
  });

  it("opens every worker red and marks its kickoff as the Engineer Copilot's, a Nous project's too (operator 19/12)", async () => {
    const f = pool();
    await f.submit(1);
    await submitReady(f.service, OWNER, { kind: "FIX", title: "Operator fix", brief: "Fix it.", source: "OPERATOR", areas: ["apps/api/src/b.ts"] });
    const tick = f.make().tick;
    await tick();
    await tick();
    const send = vi.mocked(f.deps.kickoff.send);
    expect(f.workers().map((pane) => pane.categoryColor)).toEqual(["red", "red"]);
    expect(f.workers().map((pane) => promptFrom(pane.id, send.mock.calls.find(([worker]) => worker.id === pane.id)![1]))).toEqual(["ENGINEER_COPILOT", "ENGINEER_COPILOT"]);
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

  it("22/12: types one line when a worker's question is answered, and keeps the lease while its ticket waits in the queue", async () => {
    const f = pool();
    await f.submit(1);
    const tick = createEngineerPool({ ...f.deps, service: f.service, store: f.store, queue: async () => ({ active: [{ id: "q-1" }], recent: [] }) as never }).tick;
    await tick();
    const [worker] = f.workers(), later = () => new Promise((resolve) => setTimeout(resolve, 5));
    await f.service.next(OWNER, worker!);
    const { question } = await f.service.ask(OWNER, worker!, "Which bound?");
    await tick();
    expect(f.deps.kickoff.send).not.toHaveBeenCalled();
    await later();
    await f.service.answer(OWNER, question.id, "Measure it.", { role: "LEAD", paneId: f.lead.id });
    await tick();
    await tick();
    expect(vi.mocked(f.deps.kickoff.send).mock.calls.map(([pane, line]) => [pane.id, line])).toEqual([[worker!.id, expect.stringContaining("is answered")]]);
    await later();
    const { project } = await f.service.report(OWNER, worker!, { message: "Sent", ticket: "q-1" });
    await later();
    await tick();
    expect((await f.service.projects(OWNER))[0]!.leaseUntil! > project.leaseUntil!).toBe(true);
  });

  it("23/12: Nous answers a project by its id, never one that waits for the operator or has ended", async () => {
    const f = pool();
    await f.submit(1);
    await f.make().tick();
    const [project] = await f.service.projects(OWNER, ["RUNNING", "LEASED"]);
    const { question } = await f.service.ask(OWNER, f.workers()[0]!, "Which port?");
    expect(await f.service.answerProject(OWNER, project!.id, "4940")).toMatchObject({ id: project!.id });
    expect((await f.service.events(OWNER, { projectId: project!.id, types: ["ANSWER"] }))[0]).toMatchObject({ message: "4940", payload: { by: "NOUS", questionId: question.id } });
    await f.service.setStatus(OWNER, project!.id, "CANCELLED", { role: "LEAD", paneId: f.lead.id }, "Not needed.");
    expect(await f.service.answerProject(OWNER, project!.id, "again")).toBeNull();
  });

  it("22/12: resumes an answered project once the areas another project held are free, and never on an older answer", async () => {
    const f = pool(), later = () => new Promise((resolve) => setTimeout(resolve, 5)), by = { role: "LEAD" as const, paneId: f.lead.id };
    await f.submit(1);
    const { tick } = f.make();
    await tick();
    const [worker] = f.workers(), status = async (id: string) => (await f.service.project(OWNER, id)).status;
    const { id } = (await f.service.projects(OWNER))[0]!;
    await f.service.next(OWNER, worker!);
    const { question } = await f.service.ask(OWNER, worker!, "Submit it?");
    await f.service.report(OWNER, worker!, { message: "asking", status: "NEEDS_DECISION" });
    const { project: other } = await submitReady(f.service, OWNER, { kind: "FIX", title: "Same file", brief: "Same file.", source: "NOUS", areas: ["apps/api/src/a0.ts"] });
    await tick();
    await later();
    await f.service.answer(OWNER, question.id, "Yes.", by);
    await tick();
    expect(await status(id)).toBe("NEEDS_DECISION");
    await f.service.setStatus(OWNER, other.id, "CANCELLED", by, "Not needed.");
    await tick();
    expect(await status(id)).toBe("RUNNING");
    // It stops again with no new question: the old answer does not resume it.
    await later();
    await f.service.report(OWNER, worker!, { message: "Needs the operator", status: "NEEDS_DECISION" });
    await tick();
    expect(await status(id)).toBe("NEEDS_DECISION");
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
    const settings = (paused: boolean) => f.store.updateEngineerCopilotMetadata(f.lead.id, engineerCopilotPaneMetadataSchema.parse({ version: 1, settings: { paused, parallelLimit: 10 } }));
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
    expect(f.workers()).toEqual([expect.objectContaining({ id: opus!.id, modelId: "gpt-6-astra", terminalRuntimeId: "cli:codex" })]);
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
