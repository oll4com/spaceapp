import { describe, expect, it } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { autoPaneRoom, copilotsOnlyRefusal, nextPaneRoom, placeRoom, placementLine } from "../src/nous/pane-placement.js";

const room = (id: string, extra: { copilotsOnly?: boolean; kind?: "WORKSPACE" | "AGENT_PROOF" } = {}) =>
  ({ id, name: id, paneCap: 4, kind: extra.kind ?? "WORKSPACE", copilotsOnly: extra.copilotsOnly ?? false } as const);

describe("Nous pane placement (operator 13/12)", () => {
  const rooms = [{ room: room("A"), open: 1 }, { room: room("B"), open: 3 }, { room: room("C"), open: 4 },
    { room: room("Copilots", { copilotsOnly: true }), open: 0 }, { room: room("Proof", { kind: "AGENT_PROOF" }), open: 0 }];

  it("spread (also unset) takes the emptiest room, fill the fullest with a free slot; never copilots-only, test or full rooms", () => {
    expect(placeRoom(undefined, rooms)?.room.id).toBe("A");
    expect(placeRoom("spread", rooms)?.room.id).toBe("A");
    expect(placeRoom("fill", rooms)?.room.id).toBe("B");
    expect(placeRoom("fill", [{ room: room("C"), open: 4 }])).toBeNull();
    expect(placeRoom("fill", [{ room: { ...room("NousOff"), nousExcluded: true }, open: 3 }, { room: room("A"), open: 1 }])?.room.id).toBe("A");
    expect(placementLine("fill", [{ room: room("C"), open: 4 }])).toContain("every room is full, create a new room");
  });

  it("Space's own opens create a new room only with fill and every room full", async () => {
    const full = [{ room: room("C"), open: 4 }], create = async (name: string) => room(name);
    expect((await nextPaneRoom("fill", full, create))?.id).toMatch(/^Nous /);
    expect(await nextPaneRoom("spread", full, create)).toBeNull();
    expect((await nextPaneRoom("fill", rooms, create))?.id).toBe("B");
  });

  it("a copilots-only room refuses every non-copilot pane type and takes copilots", () => {
    expect(copilotsOnlyRefusal({ name: "Copilots", copilotsOnly: true }, ["mail", "security"])).toBeNull();
    expect(copilotsOnlyRefusal({ name: "Copilots", copilotsOnly: true }, ["mail", "claude"])).toContain("no claude pane opens there");
    expect(copilotsOnlyRefusal({ name: "Work", copilotsOnly: false }, ["claude"])).toBeNull();
  });

  it("a pane Space opens by itself leaves a Copilots only room for the emptiest other room, or none when no other room takes it", async () => {
    const store = new InMemorySpaceStore();
    const owner = "user:operator";
    const copilots = store.updateRoom(store.createRoom({ name: "Copilots", initialPaneCount: 0 }, undefined, owner).id, { name: "Copilots", copilotsOnly: true });
    const work = store.createRoom({ name: "Work", initialPaneCount: 0 }, undefined, owner);
    expect(await autoPaneRoom(store, owner, work.id)).toBe(work.id);
    expect(await autoPaneRoom(store, owner, copilots.id)).toBe(work.id);
    store.updateRoom(work.id, { name: "Work", copilotsOnly: true });
    expect(await autoPaneRoom(store, owner, copilots.id)).toBeNull();
  });
});
