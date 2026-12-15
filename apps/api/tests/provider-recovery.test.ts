import { describe, it, expect, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { InMemoryControlRepository } from "@space/db";
import { createProviderRecovery } from "../src/nous/provider-recovery.js";
import type { RoomPaneObservation } from "../src/room-pane-control.js";
const hold = { taskId: "native-turn", startedAt: "2026-10-01T03:00:00Z", stoppedAt: "2026-10-01T03:01:00Z", resetsAt: "2035-10-01T06:00:00Z" };
const pane = { id: "pane:quotaProof", roomId: "room:quotaProof", terminalRuntimeId: "cli:claude", isClosed: false } as Pane;
function fixture() {
  const records = new InMemoryControlRepository();
  const view = { sessionId: "same", nativeTaskRef: "native", state: "IDLE", promptFingerprint: "fp", usageLimited: true,
    text: "────\n❯ \n────", tasks: [{ taskId: hold.taskId }], poolHold: hold } as RoomPaneObservation;
  const accepted = vi.fn(), wake = vi.fn(async () => {});
  const deps = { records, available: vi.fn(async () => true), allowed: vi.fn(async () => true), inspect: vi.fn(async () => view), wake, log: vi.fn(),
    send: vi.fn(async (_p: Pane, _s: string, _f: string, id: string, claim: () => Promise<void>) => { await claim(); accepted(id); }) };
  const state = async () => (await records.get("pane_state", "space", `quota-handover:${pane.id}`))?.value;
  return { deps, view, state, accepted, run: createProviderRecovery(deps) };
}
describe("a confirmed Claude Gateway quota reset", () => {
  it("backfills the interrupted turn, races Space with Nous and confirms native progress, not a sent prompt", async () => {
    const f = fixture(); f.deps.available.mockResolvedValue(false);
    await f.run(pane, "space"); expect(await f.state()).toMatchObject({ status: "POOL_WAIT" }); expect(f.accepted).not.toHaveBeenCalled();
    f.deps.available.mockResolvedValue(true);
    await Promise.allSettled([f.run(pane, "nous"), f.run(pane, "space")]);
    expect(f.deps.wake).toHaveBeenCalled(); expect(f.accepted).toHaveBeenCalledTimes(1); expect(await f.state()).toMatchObject({ status: "POOL_SENT" });
    await createProviderRecovery(f.deps)(pane, "space"); expect(f.accepted).toHaveBeenCalledTimes(1);
    f.view.poolHold = null; f.view.tasks.push({ title: "continue", taskId: "next", modelsUsed: [] } as never);
    await f.run(pane, "space"); expect(await f.state()).toMatchObject({ status: "POOL_SENT" });
    f.view.tasks[1]!.modelsUsed.push({ modelId: "claude" } as never); await f.run(pane, "space"); expect(await f.state()).toMatchObject({ status: "POOL_CONFIRMED" });
  });
  it("lets Nous repair a proven pre-input refusal and never retries an ambiguous send", async () => {
    const f = fixture(); f.deps.send.mockRejectedValueOnce(new Error("fingerprint changed"));
    await expect(f.run(pane, "space")).rejects.toThrow(); expect(await f.state()).toMatchObject({ status: "POOL_READY" });
    f.deps.send.mockImplementationOnce(async (_p, _s, _f, id, claim) => { await claim(); f.accepted(id); throw new Error("lost ack"); });
    await expect(f.run(pane, "nous")).rejects.toThrow("lost ack"); await createProviderRecovery(f.deps)(pane, "space"); expect(f.accepted).toHaveBeenCalledTimes(1);
  });
  it("never waits for a successful Nous notice before delivering; replays an outstanding signal", async () => {
    const f = fixture(); f.deps.wake.mockRejectedValueOnce(new Error("unavailable")); await f.run(pane, "space");
    expect(f.accepted).toHaveBeenCalledTimes(1); await f.run(pane, "space"); expect(f.deps.wake).toHaveBeenCalledTimes(2); expect(f.accepted).toHaveBeenCalledTimes(1);
  });
  it("checks current session/task, empty composer, handover and operator guards before sending", async () => {
    for (const fresh of [{ sessionId: "new" }, { state: "RUNNING" }, { state: "WAITING_FOR_INPUT" }, { poolHold: null }, { text: "────\n❯ my draft\n────" }]) {
      const f = fixture(); f.deps.inspect.mockResolvedValue({ ...f.view, ...fresh } as RoomPaneObservation); await f.run(pane, "space", f.view); expect(f.accepted).not.toHaveBeenCalled();
    }
    const f = fixture(); f.deps.allowed.mockResolvedValue(false); await f.run(pane, "nous"); expect(f.accepted).not.toHaveBeenCalled();
    const g = fixture(); await g.deps.records.write({ kind: "pane_state", key: `quota-handover:${pane.id}`, roomId: pane.roomId, actorId: "space", version: 1,
      value: { status: "HANDED_OVER", since: hold.stoppedAt, at: hold.stoppedAt } }, 0); await g.run(pane, "space"); expect(g.accepted).not.toHaveBeenCalled();
  });
});

it("keeps a provider recovery signal across restart; two rooms in one outage wake Nous once", async () => {
  const { createRecoverySignal } = await import("../src/nous/provider-recovery-signal.js");
  const records = new InMemoryControlRepository(), notify = vi.fn(async () => {});
  const signal = () => createRecoverySignal(records, notify, () => Date.parse("2026-10-01T04:00:00Z"));
  const room = { ownerUserId: "user:one", id: "room:one" } as import("@space/contracts").Room;
  notify.mockRejectedValueOnce(new Error("offline")); await expect(signal()(room, hold.stoppedAt, "event1")).rejects.toThrow();
  await Promise.all([signal()(room, hold.stoppedAt, "event2"), signal()({ ...room, id: "room:two" }, hold.stoppedAt, "event3")]);
  expect(notify.mock.calls.map(call => (call as unknown[])[2])).toEqual(["event1", "event1"]);
});
