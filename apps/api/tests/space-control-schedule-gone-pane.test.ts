import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore, SpaceNotFoundError } from "@space/runtime";
import { InMemoryControlRepository } from "@space/db";
import { createSpaceControl } from "../src/space-control.js";

const actor = { id: "operator:one", role: "ADMIN" as const };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Live 28-30/11: control_schedule:0DeY-pSVTdhY stayed RUNNING behind a held prompt for a closed pane, rewritten every tick.
function zombie() {
  const store = new InMemorySpaceStore();
  const repository = new InMemoryControlRepository();
  const room = store.createRoom({ name: "Gone pane", initialPaneCount: 0, kind: "AGENT_PROOF" });
  const [pane] = store.createPanes([{ roomId: room.id, title: "A", mode: "TERMINAL" as const, terminalRuntimeId: "cli:codex" }]);
  const controller = {
    catalog: vi.fn(async () => ({ types: [], unavailable: [] })), inspect: vi.fn(async () => { throw new Error("a closed pane is never inspected"); }),
    configure: vi.fn(), command: vi.fn(), start: vi.fn(), resume: vi.fn(), interrupt: vi.fn()
  };
  const send = vi.fn(async () => ({ submitted: true }));
  const service = createSpaceControl({ store, repository, controller, send, publish: vi.fn(async () => {}), resolveActor: async () => actor } as never);
  const at = new Date(Date.now() - 60_000).toISOString();
  const scheduleId = "control_schedule:zombie";
  const action = { kind: "pane", operation: "prompt", text: "note", when: "NOW", target: { paneIds: [pane!.id], state: "ALL" } };
  const command = { roomId: room.id, requestId: `schedule:${scheduleId}`, actions: [action] };
  const opKey = hash([room.id, command.requestId]);
  const parentKey = "parent-op";
  const seed = async (status: "SCHEDULED" | "RUNNING") => {
    await repository.write({ kind: "schedule", actorId: actor.id, key: scheduleId, roomId: room.id, version: 1, value: {
      id: scheduleId, actorId: actor.id, roomId: room.id, dueAt: at, command, status, condition: "AFTER_TURN", createdAt: at, reason: null,
      parentOperationId: parentKey, ...(status === "RUNNING" ? { operationId: opKey } : {}),
      expectedTasks: { [pane!.id]: "native:one" }, expectedModels: { [pane!.id]: "test" }, stopVersions: { [pane!.id]: 0 } } }, 0);
    const op = (id: string, cmd: object, evidence: object) => ({ id, actorId: actor.id, roomId: room.id, requestId: (cmd as { requestId: string }).requestId, payloadHash: "x",
      status: "RUNNING", createdAt: at, updatedAt: at, cancelRequested: false, command: cmd, nextIndex: 1,
      results: [{ index: 0, paneId: pane!.id, status: "PENDING", detail: "Held behind the pane's pending model change.", evidence }] });
    await repository.write({ kind: "operation", actorId: actor.id, key: parentKey, roomId: room.id, version: 1,
      value: op(parentKey, { ...command, requestId: "nous:turn", actions: [{ ...action, when: "AFTER_TURN" }] }, { scheduleId }) }, 0);
    if (status === "RUNNING") await repository.write({ kind: "operation", actorId: actor.id, key: opKey, roomId: room.id, version: 1,
      value: op(opKey, command, { heldId: "nous_held:x" }) }, 0);
  };
  const read = async (kind: "schedule" | "operation", key: string) => (await repository.get(kind, actor.id, key))!;
  return { store, repository, room, service, pane: pane!, send, seed, read, scheduleId, opKey, parentKey };
}

describe("schedules whose target pane is gone", () => {
  it("cancels a RUNNING schedule of a closed pane, settles its operations and stops rewriting it", async () => {
    const z = zombie();
    await z.seed("RUNNING");
    const real = z.store.getPane.bind(z.store);
    vi.spyOn(z.store, "getPane").mockImplementation((id: string) => ({ ...real(id), isClosed: true }));

    await z.service.tick();

    const schedule = (await z.read("schedule", z.scheduleId)).value as { status: string; reason: string };
    expect(schedule.status).toBe("CANCELLED");
    expect(schedule.reason).toBe(`Target pane ${z.pane.id} was closed or deleted; the scheduled control stopped.`);
    const own = (await z.read("operation", z.opKey)).value as { status: string; results: Array<{ status: string }> };
    expect(own.status).toBe("CANCELLED");
    expect(own.results.map((r) => r.status)).toEqual(["CANCELLED"]);
    const parent = (await z.read("operation", z.parentKey)).value as { status: string; results: Array<{ status: string; detail: string }> };
    expect(parent.status).toBe("CANCELLED");
    expect(parent.results[0]!.detail).toBe(schedule.reason);
    expect(z.send).not.toHaveBeenCalled();

    const version = (await z.read("schedule", z.scheduleId)).version;
    await z.service.tick();
    await z.service.tick();
    expect((await z.read("schedule", z.scheduleId)).version).toBe(version);
  });

  it("cancels a SCHEDULED schedule whose pane was deleted", async () => {
    const z = zombie();
    await z.seed("SCHEDULED");
    vi.spyOn(z.store, "getPane").mockImplementation((id: string) => { throw new SpaceNotFoundError(`Pane ${id} was not found.`); });

    await z.service.tick();

    expect(((await z.read("schedule", z.scheduleId)).value as { status: string }).status).toBe("CANCELLED");
    expect(z.send).not.toHaveBeenCalled();
  });

  it("leaves the schedule alone when the pane read fails for another reason", async () => {
    const z = zombie();
    await z.seed("RUNNING");
    vi.spyOn(z.store, "getPane").mockImplementation(() => { throw new Error("database unavailable"); });

    await z.service.tick();

    expect(((await z.read("schedule", z.scheduleId)).value as { status: string }).status).toBe("RUNNING");
  });

  // Live 26-30/11: 115 receipts stayed RUNNING on open panes after their held prompt was sent; nothing settled them.
  it("settles an open pane's held prompt once it left the held queue, then its schedule and parent", async () => {
    const z = zombie();
    await z.seed("RUNNING");
    const queue = (items: object[]) => z.repository.write({ kind: "nous_held", actorId: actor.id, key: z.pane.id, roomId: z.room.id, version: items.length ? 1 : 2,
      value: { status: items.length ? "HELD" : "EMPTY", roomId: z.room.id, roomName: "r", paneId: z.pane.id, paneName: "A", items } }, items.length ? 0 : 1);
    await queue([{ id: "nous_held:x", text: "note", priority: "light", heldAt: new Date().toISOString(), attempts: 0, behindModel: true }]);

    await z.service.tick();
    expect(((await z.read("operation", z.opKey)).value as { status: string }).status).toBe("RUNNING");

    await queue([]);
    await z.service.tick();
    await z.service.tick();

    const own = (await z.read("operation", z.opKey)).value as { status: string; results: Array<{ status: string }> };
    expect(own.status).toBe("COMPLETED");
    expect(own.results.map((r) => r.status)).toEqual(["COMPLETED"]);
    expect(((await z.read("schedule", z.scheduleId)).value as { status: string }).status).toBe("COMPLETED");
    expect(((await z.read("operation", z.parentKey)).value as { status: string }).status).toBe("COMPLETED");
    expect(z.send).not.toHaveBeenCalled();
  });
});
