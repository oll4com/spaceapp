import { describe, expect, it } from "vitest";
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
});
