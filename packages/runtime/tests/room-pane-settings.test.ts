import { describe, expect, it } from "vitest";
import { CLI_BROWSER_TITLE, SLOT_BROWSER_TITLE, holdCodeOf } from "@space/contracts";
import { InMemorySpaceStore } from "../src/index.js";

describe("Settings → Workspace → Rooms pane limits", () => {
  it("refuses a Browser pane over Browser panes per room and any pane over Panes per room", () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Alpha" }, undefined, "user_owner");
    store.createPane({ roomId: room.id, title: "B1", mode: "BROWSER" });
    store.createPane({ roomId: room.id, title: "B2", mode: "BROWSER" });
    expect(() => store.createPane({ roomId: room.id, title: "B3", mode: "BROWSER" })).toThrow(/Browser panes per room/);
    store.updateUserSettings("user_owner", { browserPanesPerRoom: 3, panesPerRoom: 3 });
    store.createPane({ roomId: room.id, title: "B3", mode: "BROWSER" });
    expect(() => store.createPane({ roomId: room.id, title: "T", mode: "TERMINAL" })).toThrow(/capped at 3 active panes/);
  });

  it("opens an agent's own browser in a full room, up to Browser panes per room (operator 22/12)", () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Luna" }, undefined, "user_owner");
    store.updateUserSettings("user_owner", { panesPerRoom: 2 });
    store.createPane({ roomId: room.id, title: "T1", mode: "TERMINAL" });
    store.createPane({ roomId: room.id, title: CLI_BROWSER_TITLE, mode: "BROWSER" });
    store.createPane({ roomId: room.id, title: "T2", mode: "TERMINAL" });
    const refusal = (title: string, mode: "BROWSER" | "TERMINAL") => {
      try { store.createPane({ roomId: room.id, title, mode }); return null; } catch (error) { return holdCodeOf(error); }
    };
    expect(refusal("Mine", "BROWSER")).toBe("ROOM_FULL");
    expect(refusal(CLI_BROWSER_TITLE, "TERMINAL")).toBe("ROOM_FULL");
    expect(refusal(SLOT_BROWSER_TITLE, "BROWSER")).toBeNull();
    expect(refusal(CLI_BROWSER_TITLE, "BROWSER")).toBe("BROWSER_PANES_FULL");
  });
});
