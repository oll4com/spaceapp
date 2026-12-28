import { InMemorySpaceStore } from "@space/runtime";
import { expect, it } from "vitest";
import { createCliStartSlots } from "../src/cli-start-slots.js";

function setup(limit: number) {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Slots", initialPaneCount: 0 }, "trace:slots", "user:owner");
  store.updateUserSettings("user:owner", { cliPanesAtOnce: limit });
  const pane = (title: string) => store.createPane({ roomId: room.id, title, mode: "TERMINAL", terminalRuntimeId: "cli:claude", cwd: "/etc" }, "trace:slots");
  const session = (paneId: string, status: "IDLE" | "RUNNING") => store.createPaneCliSession({ paneId, roomId: room.id, runtimeId: "cli:claude",
    providerId: "anthropic", agentId: "claude", modelId: null, reasoningEffort: "medium", cwd: "/etc", codexThreadId: null, status, statusReason: "Test.", isActive: true }, "trace:slots");
  return { store, pane, session, slots: createCliStartSlots(store, 30) };
}
const full = { errorCode: "CLI_PANES_AT_ONCE", details: { running: 1, limit: 1 } };

it("gives one slot to one of two panes that start together and holds it until that CLI stops", async () => {
  const { store, pane, session, slots } = setup(1);
  const [first, second] = [pane("A"), pane("B")];
  const [a, b] = await Promise.allSettled([slots.take(first), slots.take(second)]);
  expect(a.status).toBe("fulfilled");
  expect(b).toMatchObject({ status: "rejected", reason: full });
  // Allocated but not attached yet: still counts.
  const started = session(first.id, "IDLE");
  slots.settle(first.id);
  await expect(slots.take(second)).rejects.toMatchObject(full);
  store.updatePaneCliSession(started.sessionId, { status: "RUNNING" }, "trace:slots");
  await expect(slots.take(second)).rejects.toMatchObject(full);
  // The running pane itself attaches or restarts without waiting.
  await slots.take(first);
  const waiting = slots.take(second);
  store.updatePaneCliSession(started.sessionId, { status: "EXITED", isActive: false }, "trace:slots");
  await waiting;
});

it("frees the slot of a start that failed", async () => {
  const { pane, slots } = setup(1);
  const failed = pane("A");
  await slots.take(failed);
  slots.settle(failed.id);
  await slots.take(pane("B"));
});

it("never waits without a limit", async () => {
  const { pane, session, slots } = setup(0);
  session(pane("A").id, "RUNNING");
  await slots.take(pane("B"));
});
