import { describe, expect, it, vi } from "vitest";
import type { ClipboardItem, Pane, Room, SpaceNotification } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:notice1130", callId: "toolu_notice1130", traceId: "trace:notice1130" };
const bruno = { id: "room:bruno0001", name: "Bruno", ownerUserId: owner } as Room;
const dino = { ...bruno, id: "room:dino00001", name: "Dino" } as Room;
const emma = { id: "pane:emma00001", roomId: bruno.id, paneName: "Emma", title: "Emma", mode: "TERMINAL", isClosed: false } as Pane;
const other = { ...emma, id: "pane:emma00002", roomId: dino.id } as Pane;
const plan = { id: "clipboard:plan00001", paneId: emma.id, roomId: dino.id, executionStatus: "IN_PROGRESS", title: "Browser test" } as ClipboardItem;
const card = { id: "notification:card00001", paneId: emma.id, roomId: dino.id } as SpaceNotification;
const args = { pane: "Emma", title: "Browser test", items: [{ hands: "SIGN_IN", text: "Approve the Teleport sign-in from your handset" }], checked: ["Pane report: phone test remains"] };

function setup(panes = [emma, other], overrides: Partial<NousToolDeps> = {}) {
  const notify = vi.fn(async () => ({ ok: true, display: "Card raised", result: "Card raised" }));
  const tools = createNousTools({
    rooms: async () => [bruno, dino], listPanes: async (roomId: string) => panes.filter((pane) => pane.roomId === roomId),
    plans: { get: async (_owner: string, id: string) => id === plan.id ? plan : null },
    notifications: { get: async () => null, list: async () => [] }, paneNotices: { notify }, ...overrides
  } as unknown as NousToolDeps);
  return { tools, notify };
}

describe("Daily Nous errors 30/11: notification pane context", () => {
  it("uses the plan's linked pane in its current room, ahead of a lone terminal elsewhere", async () => {
    const linked = { ...emma, mode: "BROWSER" } as Pane;
    const { tools, notify } = setup([linked, other]);
    expect(await tools.execute("space_notify_operator", { ...args, plan: plan.id }, ctx)).toMatchObject({ ok: true });
    expect(notify).toHaveBeenCalledWith(owner, bruno, linked, expect.objectContaining({ room: bruno.id, pane: emma.id }));
  });

  it.each([true, false])("uses a referenced pane-bound card (get available: %s)", async (hasGet) => {
    const { tools, notify } = setup(undefined, { notifications: { list: async () => [card], ...(hasGet ? { get: async () => card } : {}) } } as never);
    expect(await tools.execute("space_notify_operator", { ...args, items: [{ ...args.items[0], ref: card.id }] }, ctx)).toMatchObject({ ok: true });
    expect(notify).toHaveBeenCalledWith(owner, bruno, emma, expect.objectContaining({ pane: emma.id }));
  });

  it("uses the only open terminal of the name, ignoring closed terminals", async () => {
    const { tools, notify } = setup([emma, { ...other, mode: "MARKETING_COPILOT" } as Pane, { ...other, id: "pane:closed0001", isClosed: true }]);
    expect(await tools.execute("space_notify_operator", args, ctx)).toMatchObject({ ok: true });
    expect(notify).toHaveBeenCalledWith(owner, bruno, emma, expect.objectContaining({ pane: emma.id }));
  });

  it("refuses two terminals when neither context nor a unique terminal resolves them", async () => {
    const { tools, notify } = setup();
    expect(await tools.execute("space_notify_operator", args, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("room is required") });
    expect(notify).not.toHaveBeenCalled();
  });

  it("uses the one namesake terminal with an open plan or open card, and refuses when both or neither have one", async () => {
    const open = { ...card, paneId: other.id, status: "OPEN" } as SpaceNotification;
    const cases: Array<[Partial<NousToolDeps>, Pane | null]> = [
      [{ plans: { get: async () => null, list: async () => [{ ...plan, paneId: other.id }] } } as never, other],
      [{ notifications: { list: async () => [open] } } as never, other],
      [{ notifications: { list: async () => [{ ...open, status: "RESOLVED" }] } } as never, null],
      [{ notifications: { list: async () => [open, { ...open, paneId: emma.id }] } } as never, null]
    ];
    for (const [overrides, target] of cases) {
      const { tools, notify } = setup(undefined, overrides);
      const outcome = await tools.execute("space_notify_operator", args, ctx);
      if (target) expect(notify).toHaveBeenCalledWith(owner, dino, target, expect.objectContaining({ room: dino.id, pane: other.id }));
      else expect(outcome).toMatchObject({ ok: false, refused: true, result: expect.stringContaining(`Bruno (${bruno.id}), Dino (${dino.id})`) });
    }
  });

  it("refuses conflicting plan/card bindings and a plan whose pane is closed", async () => {
    for (const linked of [emma, { ...emma, isClosed: true }]) {
      const { tools, notify } = setup([linked, other], { notifications: { get: async () => ({ ...card, paneId: other.id }) } } as never);
      const input = linked.isClosed ? { ...args, plan: plan.id } : { ...args, plan: plan.id, items: [{ ...args.items[0], ref: card.id }] };
      expect(await tools.execute("space_notify_operator", input, ctx)).toMatchObject({ ok: false, refused: true });
      expect(notify).not.toHaveBeenCalled();
    }
  });

  it("preserves an explicit room and pane id", async () => {
    const { tools, notify } = setup();
    expect(await tools.execute("space_notify_operator", { ...args, room: dino.id, pane: other.id }, ctx)).toMatchObject({ ok: true });
    expect(notify).toHaveBeenCalledWith(owner, dino, other, expect.anything());
  });

  it("resolves the focus alias from its pane-bound card", async () => {
    const { tools, notify } = setup(undefined, { notifications: { get: async () => card } } as never);
    expect(await tools.execute("space_focus_pane", { hands: "SIGN_IN", pane: "Emma", ref: card.id, reason: "Approve the Teleport sign-in from your handset", checked: args.checked }, ctx)).toMatchObject({ ok: true });
    expect(notify).toHaveBeenCalledWith(owner, bruno, emma, expect.anything());
  });

  it("keeps unrelated tools ambiguous even when only one namesake is a terminal", async () => {
    const { tools } = setup([emma, { ...other, mode: "MARKETING_COPILOT" } as Pane]);
    expect(await tools.execute("space_copilot_state", { pane: "Emma" }, ctx)).toMatchObject({ ok: false, result: expect.stringContaining("room is required") });
  });

  it("refuses several namesakes in one room when neither is a unique terminal", async () => {
    const { tools, notify } = setup([emma, { ...other, roomId: bruno.id }]);
    expect(await tools.execute("space_notify_operator", args, ctx)).toMatchObject({ ok: false, refused: true });
    expect(notify).not.toHaveBeenCalled();
  });
});
