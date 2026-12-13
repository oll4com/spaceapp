import { describe, expect, it } from "vitest";
import type { Pane, TaskItem } from "@space/contracts";
import { refuseLeavingMailPane } from "../src/mail-copilot/mail-pane-tasks.js";

const panes: Record<string, Pane> = {
  "pane:andy": { id: "pane:andy", mode: "MAIL_COPILOT", paneName: "Andy", title: "Mail Copilot 1" } as Pane,
  "pane:dino": { id: "pane:dino", mode: "MAIL_COPILOT", paneName: "Dino", title: "Mail Copilot 2" } as Pane,
  "pane:nik": { id: "pane:nik", mode: "TERMINAL", paneName: "Nik", title: "Nik" } as Pane
};
const store = (paneId: string | null) => ({
  getTaskItem: () => ({ id: "task:round3", paneId } as TaskItem),
  getPane: (id: string) => { if (!panes[id]) throw new Error("No pane"); return panes[id]!; }
});

describe("mail work stays in a Mail Copilot pane (operator 13/12)", () => {
  it("refuses moving a Mail Copilot pane's task to a plain pane or unbinding it, allows another Mail Copilot pane", async () => {
    await expect(refuseLeavingMailPane(store("pane:andy"), "user:op", "task:round3", "pane:nik")).rejects.toThrow(/Mail Copilot pane Andy/);
    await expect(refuseLeavingMailPane(store("pane:andy"), "user:op", "task:round3", null)).rejects.toThrow(/only inside a Mail Copilot pane/);
    await expect(refuseLeavingMailPane(store("pane:andy"), "user:op", "task:round3", "pane:dino")).resolves.toBeUndefined();
  });
  it("leaves tasks of other panes, unbound tasks and gone panes alone", async () => {
    await expect(refuseLeavingMailPane(store("pane:nik"), "user:op", "task:round3", null)).resolves.toBeUndefined();
    await expect(refuseLeavingMailPane(store(null), "user:op", "task:round3", "pane:nik")).resolves.toBeUndefined();
    await expect(refuseLeavingMailPane(store("pane:gone"), "user:op", "task:round3", "pane:nik")).resolves.toBeUndefined();
  });
});
