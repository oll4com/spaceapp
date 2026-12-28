// Settings → Copilots → Use Engineer Copilot (operator 23/12): Off is the old way, as without a lead pane. Nothing that runs is cut, nothing
// that waits is lost or done twice, and On again takes new work.
import { describe, expect, it, vi } from "vitest";
import { InMemoryEngineerCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import type { Pane } from "@space/contracts";
import { createEngineerCopilotService } from "../src/engineer-copilot/service.js";
import { createEngineerPool } from "../src/engineer-copilot/pool.js";
import { githubIntake, pushIntake, submitIfLead } from "../src/engineer-copilot/intake.js";
import { submitReady } from "./support/engineer-ready.js";

const OWNER = "user:operator";
const issue = githubIntake("o/space", { number: 4, title: "Bug", url: "https://github.com/o/space/issues/4" });

function setup() {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Engineer", initialPaneCount: 0 }, undefined, OWNER);
  store.createPane({ roomId: room.id, title: "Engineer Copilot", mode: "ENGINEER_COPILOT", terminalRuntimeId: "cli:claude" });
  const service = createEngineerCopilotService({ repository: new InMemoryEngineerCopilotRepository(), store });
  const lines: Array<{ key: string; line: string; onDone: () => Promise<void>; onDiscard: () => Promise<void> }> = [];
  const send = vi.fn(async () => undefined), queue = vi.fn(async () => ({ active: [], recent: [] }));
  const pool = createEngineerPool({ service, store, queue, openTab: async (_owner, input) => store.createPane(input), reopenTab: async (_owner, tab, model) => store.updatePane(tab.id, { isClosed: false, ...model }), startCli: async () => undefined,
    closePane: async (_owner, pane: Pane) => store.updatePane(pane.id, { isClosed: true }), kickoff: { ready: async () => true, send }, log: { warn: () => undefined },
    notice: (_owner, key, line, onDone, options) => { if (key.startsWith("engineer-off:")) lines.push({ key, line, onDone: onDone!, onDiscard: options!.onDiscard }); } });
  const submit = async (n: number, areas: string[] = [`apps/api/src/a${n}.ts`]) => {
    const input = { kind: "FIX", title: `Fix ${n}`, brief: `Brief ${n}.`, source: "NOUS", sourceRef: `nous_msg:${n}`, dedupeKey: `nous_msg:${n}`, areas };
    return (areas.length ? await submitReady(service, OWNER, input) : await service.submit(OWNER, input)).project;
  };
  const workers = () => store.listPanes(room.id, false, true).filter((pane) => pane.engineerCopilotMetadata?.role === "WORKER");
  const status = async (id: string) => (await service.project(OWNER, id)).status;
  return { store, service, pool, lines, send, submit, workers, status, set: (on: boolean) => store.updateUserSettings(OWNER, { engineerCopilotEnabled: on }) };
}

describe("the Engineer Copilot switch", () => {
  it("takes no work while off, from any way in, and takes it again once on", async () => {
    const f = setup();
    f.set(false);
    await expect(f.submit(1)).rejects.toThrow("Engineer Copilot is off");
    expect(await submitIfLead(f.service, f.store, OWNER, issue)).toBeNull();
    const push = (await pushIntake(f.service, f.store, OWNER))!;
    expect(push.holds("plan:clipboard:a")).toBe(false);
    await expect(push.submit({ key: "plan:clipboard:a", title: "Plan", text: "Plan", planId: "clipboard:a" })).rejects.toThrow("Engineer Copilot is off");
    expect(await f.service.projects(OWNER)).toEqual([]);
    f.set(true);
    expect((await submitIfLead(f.service, f.store, OWNER, issue))?.duplicateOf).toBeNull();
  });

  it("lets a running project finish, answers its key with it, and hands waiting ones to Nous once", async () => {
    const f = setup();
    const running = await f.submit(1);
    await f.pool.tick();
    const [worker] = f.workers();
    await f.service.next(OWNER, worker!);
    const ready = await f.submit(2), queued = await f.submit(3, []);
    f.set(false);
    f.send.mockClear();
    await f.pool.tick();
    await f.pool.tick();
    expect(f.workers().map((pane) => pane.id)).toEqual([worker!.id]);
    expect(await f.status(running.id)).toBe("RUNNING");
    expect((await f.submit(1)).id).toBe(running.id);
    expect((await pushIntake(f.service, f.store, OWNER))!.holds("nous_msg:1")).toBe(true);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.lines.map((item) => item.key).sort()).toEqual([`engineer-off:${ready.id}`, `engineer-off:${queued.id}`].sort());
    expect(f.lines.find((item) => item.key.endsWith(ready.id))!.line).toContain("nous_msg:2");
    // Still open until the turn that read the line ended; a dropped line comes again.
    expect(await f.status(ready.id)).toBe("READY");
    await f.lines.find((item) => item.key.endsWith(queued.id))!.onDiscard();
    await f.lines.find((item) => item.key.endsWith(ready.id))!.onDone();
    expect(await f.status(ready.id)).toBe("CANCELLED");
    await f.pool.tick();
    expect(f.lines.map((item) => item.key).filter((key) => key.endsWith(queued.id))).toHaveLength(2);
    expect(f.lines.map((item) => item.key).filter((key) => key.endsWith(ready.id))).toHaveLength(1);
    // The old way took it: the push may hand it to a pane while off, and the copilot does not take it back once on.
    expect((await pushIntake(f.service, f.store, OWNER))!.holds("nous_msg:2")).toBe(false);
    f.set(true);
    expect((await pushIntake(f.service, f.store, OWNER))!.holds("nous_msg:2")).toBe(true);
  });

  it("gives a running project's waiting child back to its parent, not to Nous, and spawns no new one", async () => {
    const f = setup();
    const parent = await f.submit(1);
    await f.pool.tick();
    const worker = f.workers()[0]!;
    await f.service.next(OWNER, worker);
    const child = (await f.service.spawn(OWNER, worker, { kind: "FIX", title: "Child", brief: "Part.", key: "c", areas: ["apps/api/src/c.ts"] })).project;
    f.set(false);
    await f.pool.tick();
    expect(await f.status(child.id)).toBe("CANCELLED");
    expect(f.lines).toEqual([]);
    expect((await f.service.events(OWNER, { projectId: parent.id })).some((event) => event.payload.kind === "CHILD_STATUS" && event.payload.status === "CANCELLED")).toBe(true);
    await expect(f.service.spawn(OWNER, worker, { kind: "FIX", title: "More", brief: "Part.", key: "d", areas: ["apps/api/src/d.ts"] })).rejects.toThrow("inside your own project");
  });

  it("never cancels a project that started again before Nous's turn ended", async () => {
    const f = setup();
    const ready = await f.submit(1);
    f.set(false);
    await f.pool.tick();
    f.set(true);
    await f.pool.tick();
    await f.lines[0]!.onDone();
    expect(await f.status(ready.id)).toBe("LEASED");
  });
});
