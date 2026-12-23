import { expect, it, vi } from "vitest";
import { countMatchingPanes, readPaneSignals } from "../src/features/pane-filters/read-pane-signals.js";

vi.mock("../src/api.js", () => ({ api: { dashboardAgents: async () => ({
  data: ["busy", "shell", "done", "unread"].map((id) => ({ id, status: id === "unread" ? "RUNNING" : "IDLE", isMinimized: id === "shell" })),
  activity: { busy: "working", shell: "done", done: "done" },
  details: { shell: { status: "done", reason: "Background shell" }, done: { status: "done" } }
}) } }));

it("counts a finished turn whose background shell runs on as running, like the pane header", async () => {
  expect(await readPaneSignals("room:a", false)).toEqual({ running: ["busy", "shell", "unread"], planned: null });
});

it("counts a room's open panes that match and its minimized ones", async () => {
  expect(await countMatchingPanes("room:a", ["running"])).toBe("2/1");
  expect(await countMatchingPanes("room:a", ["stopped"])).toBe("1/1");
});
