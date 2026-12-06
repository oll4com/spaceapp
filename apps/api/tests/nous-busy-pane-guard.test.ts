import { describe, expect, it } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { InMemoryControlRepository, InMemoryRoomAgentMonitorRepository } from "@space/db";
import { createRoomAgentMonitor, openOverlapNames } from "../src/room-agent-monitor.js";
import { busyPaneReason, queuedAfterTurn, queuedPromptsReader, type BusyPaneFacts } from "../src/nous/busy-pane-guard.js";

// Operator 28/11 22:16 BKK (nous_msg:347b005c): Finn mid-way through a SEN analysis, Jack and Kate after a quota handover got unrelated briefs queued.
const idle: BusyPaneFacts = { running: false, queued: 0, reports: [], plans: [], tasks: [] };
const NEW = "Research the Q4 marketing budget and report.";

describe("busy-pane guard", () => {
  it("refuses a new task to a pane with an unfinished task, whatever makes it unfinished", () => {
    expect(busyPaneReason({ ...idle, running: true }, NEW)).toBe("its turn is running");
    for (const status of ["STARTED", "PROGRESS", "HEARTBEAT", "BLOCKED", "NEEDS_DECISION", "NEEDS_YOU", "WAITING", "QUESTION"]) {
      expect(busyPaneReason({ ...idle, reports: [{ status, summary: "SEN analysis waits for the OK" }] }, NEW)).toContain("its last report is");
    }
    expect(busyPaneReason({ ...idle, plans: [{ id: "clipboard:abcDEF123456", step: "2. Write it (PENDING)" }] }, NEW)).toBe("plan clipboard:abcDEF123456 has open step 2. Write it (PENDING)");
  });

  it("lets a finished or fresh pane take new work", () => {
    expect(busyPaneReason(idle, NEW)).toBeNull();
    for (const status of ["DONE", "FAILED", "TURN_END", "TODO"]) expect(busyPaneReason({ ...idle, reports: [{ status, summary: "x" }] }, NEW)).toBeNull();
  });

  it("lets through a follow-up naming the pane's own plan or task, and a bare continue after a quota reset", () => {
    const busy: BusyPaneFacts = { ...idle, running: true, reports: [{ status: "PROGRESS", summary: "step 2", planId: "clipboard:abcDEF123456" }], tasks: [{ id: "task:sen00001" }] };
    expect(busyPaneReason(busy, "Plan clipboard:abcDEF123456: also cover step 3.")).toBeNull();
    expect(busyPaneReason(busy, "For abcDEF123456 add the chart.")).toBeNull();
    expect(busyPaneReason(busy, "Task task:sen00001: use the new price.")).toBeNull();
    expect(busyPaneReason(busy, "continue")).toBeNull();
    expect(busyPaneReason(busy, "Continue from your last step: the quota reset.")).toBeNull();
    // Unsure is a refusal: another plan's id, or a brief that only starts with "continue".
    expect(busyPaneReason(busy, "Plan clipboard:zzzZZZ999999: start it.")).not.toBeNull();
    expect(busyPaneReason(busy, `Continue with a new task:\n${NEW}`)).not.toBeNull();
  });

  it("never queues a second after-turn prompt, not even for its own task", () => {
    const queued = queuedAfterTurn([
      { status: "SCHEDULED", condition: "AFTER_TURN", command: { actions: [{ kind: "pane", operation: "prompt", target: { paneIds: ["pane:jack0001"] } }] } },
      { status: "COMPLETED", condition: "AFTER_TURN", command: { actions: [{ kind: "pane", operation: "prompt", target: { paneIds: ["pane:kate0001"] } }] } },
      { status: "SCHEDULED", condition: "AFTER_TURN", command: { actions: [{ kind: "configure", target: { paneIds: ["pane:kate0001"] } }] } },
    ]);
    expect([...queued]).toEqual([["pane:jack0001", 1]]);
    expect(busyPaneReason({ ...idle, queued: 1, tasks: [{ id: "task:own00001" }] }, "Task task:own00001: next step.")).toBe("1 prompt already queued for after its turn");
    expect(queuedAfterTurn("not a list").size).toBe(0);
  });

  // REV1128-018: room:7cfQcniiVWiI held 93 schedules (147 KB); the room tool's 40,000-character answer did not parse, so none read as queued.
  it("counts a queued prompt in a room with a long schedule history", async () => {
    const records = new InMemoryControlRepository();
    const row = (key: string, value: unknown) => records.write({ kind: "schedule", actorId: "user:op", key, roomId: "room:big", version: 0, value } as never, 0);
    for (let i = 0; i < 100; i += 1) await row(`control_schedule:old${i}`, { status: "COMPLETED", condition: "AFTER_TURN", note: "x".repeat(2_000) });
    await row("control_schedule:jack", { status: "SCHEDULED", condition: "AFTER_TURN", command: { actions: [{ kind: "pane", operation: "prompt", target: { paneIds: ["pane:jack0001"] } }] } });
    expect([...await queuedPromptsReader(records)("user:op", "room:big")]).toEqual([["pane:jack0001", 1]]);
    expect((await queuedPromptsReader(records)("user:other", "room:big")).size).toBe(0);
  });

  it("lets through Nous's answer to an open room-monitor OVERLAP notice naming the pane, and nothing else (30/11 09:40 BKK)", async () => {
    // Bruno/Oscar and Bruno/Max were refused the overlap notice, so it stayed open and repeated.
    const overlaps = [{ title: "Max and Oscar change the same files", paneIds: ["pane:oscar001", "pane:max00001"], files: ["apps/api/src/nous/tools.ts"],
      detail: "Shared files: apps/api/src/nous/tools.ts. Worktrees: wt-oscar-1 (fix/oscar-checks), wt-max-2 (dev). Tickets: Max q-20261130-021528-ed88 QUEUED." }];
    const panes = [{ id: "pane:oscar001" }, { id: "pane:max00001" }] as Pane[];
    const monitor = createRoomAgentMonitor({ repository: new InMemoryRoomAgentMonitorRepository(), listRooms: async () => [{ id: "room:bruno", name: "Bruno", kind: "WORKSPACE", archivedAt: null } as Room],
      readActivity: async () => ({ data: panes, details: {} }), readOverlaps: async () => overlaps });
    monitor.start(3_600_000);
    try {
      await monitor.scanRoom("room:bruno");
      expect(openOverlapNames("pane:oscar001")).toEqual(["apps/api/src/nous/tools.ts", "q-20261130-021528-ed88"]);
      expect(openOverlapNames("pane:other01")).toEqual([]);
      const busy: BusyPaneFacts = { ...idle, running: true, overlap: openOverlapNames("pane:oscar001") };
      expect(busyPaneReason(busy, "Overlap notice: you own apps/api/src/nous/tools.ts; Max yields, runs git merge dev and submits after you.")).toBeNull();
      expect(busyPaneReason(busy, "Overlap with Max's q-20261130-021528-ed88: submit first, then Max merges dev.")).toBeNull();
      // A brief naming only the base branch, or nothing of the notice, stays refused.
      expect(busyPaneReason(busy, `Run git merge dev, then: ${NEW}`)).toBe("its turn is running");
      expect(busyPaneReason(busy, NEW)).toBe("its turn is running");
    } finally { monitor.stop(); }
    expect(openOverlapNames("pane:oscar001")).toEqual([]);
  });

  // REV1130-002: the main checkout's worktree is "space", so /opt/spaceapp, space_open_panes or "workspace" let any brief through.
  it("bypasses only for whole file paths and ticket ids of the notice, never worktree or branch names", async () => {
    const overlaps = [{ title: "Max and Oscar change the same files", paneIds: ["pane:oscar001", "pane:max00001"], files: ["apps/api/src/nous/tools.ts"],
      detail: "Shared files: apps/api/src/nous/tools.ts. Worktrees: space (main), wt-max-2 (fix/max). Tickets: Max q-20261130-021528-ed88 QUEUED." }];
    const monitor = createRoomAgentMonitor({ repository: new InMemoryRoomAgentMonitorRepository(), listRooms: async () => [{ id: "room:bruno", name: "Bruno", kind: "WORKSPACE", archivedAt: null } as Room],
      readActivity: async () => ({ data: [{ id: "pane:oscar001" }] as Pane[], details: {} }), readOverlaps: async () => overlaps });
    monitor.start(3_600_000);
    try {
      await monitor.scanRoom("room:bruno");
      const busy: BusyPaneFacts = { ...idle, running: true, overlap: openOverlapNames("pane:oscar001") };
      for (const text of ["New task: read /opt/spaceapp/docs/x.md and report.", "Open a workspace with space_open_panes.", "Use wt-max-2 for this: " + NEW,
        "Edit apps/api/src/nous/tools.tsx instead.", "Check q-20261130-021528-ed88x."]) expect(busyPaneReason(busy, text)).toBe("its turn is running");
      expect(busyPaneReason(busy, "Overlap: you own /opt/spaceapp/apps/api/src/nous/tools.ts; Max yields.")).toBeNull();
      expect(busyPaneReason(busy, "Max's ticket (q-20261130-021528-ed88) merges first.")).toBeNull();
    } finally { monitor.stop(); }
  });
});
