import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { closeoutSkipReason } from "../src/nous/standing-orders.js";
import type { BoardPaneInput } from "../src/nous/pane-board.js";
import { noteOperatorPaneInput, operatorCloseHold, operatorPaneReason, operatorWorkHold } from "../src/queue-operator-grants.js";
import { noteSpacePrompt } from "../src/space-prompts.js";

/** Operator 21/11 23:27 BKK nous_msg:63896af5: Nous never closes nor lists as finished a pane the operator opened or prompted. */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const dino = { id: "room:dino0001", name: "Dino", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const MIN = 60_000;
const pane = (id: string, paneName: string, ageMs: number) =>
  ({ id, roomId: dino.id, paneName, title: paneName, mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, createdAt: new Date(Date.now() - ageMs).toISOString() } as unknown as Pane);

function tools(panes: Pane[], states: Record<string, string> = {}, extra: Partial<NousToolDeps> = {}) {
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}`, ...(name === "open_panes" ? { paneIds: ["pane:new0000a"] } : {}) }));
  const deps: NousToolDeps = {
    world: async () => "world",
    rooms: async () => [dino],
    listPanes: async () => panes,
    inspectPane: async (p: Pane) => ({ text: "", state: states[p.id] ?? "IDLE", sessionId: "session:1", tasks: [] } as never),
    roomTool,
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null,
    notifications: { list: async () => [], resolve: async () => true },
    releaseTrain: vi.fn(async () => ""),
    setNote: vi.fn(async () => {}),
    ask: vi.fn() as never,
    withdraw: vi.fn(async () => false),
    allowances: async () => ({ promote: false, warm: false }),
    answerPrompt: vi.fn(async () => ({})),
    paneNotices: {} as never,
    quotaWaits: async () => [],
    ...extra
  };
  return { tools: createNousTools(deps), roomTool };
}

const refused = { ok: false, refused: true, result: expect.stringContaining("the operator works there") };

describe("operator's panes close guard", () => {
  it("refuses an operator-opened fresh pane (space_close_pane and Space Control), unless the operator's own message asks for the close", async () => {
    const finn = pane("pane:finn0001", "Finn", 1 * MIN);
    const f = tools([finn]);
    expect(await f.tools.execute("space_close_pane", { room: "Dino", panes: ["Finn"], force: true }, ctx)).toMatchObject(refused);
    expect(await f.tools.execute("space_execute", { room: "Dino", actions: [{ kind: "pane", operation: "close", target: { paneIds: [finn.id] }, force: true }] }, ctx)).toMatchObject(refused);
    // DEV3D-020: a close named only by runtime and state reaches the same pane in Space Control, so it meets the same guard.
    expect(await f.tools.execute("space_execute", { room: "Dino", actions: [{ kind: "pane", operation: "close", target: { runtimeId: "cli:claude", state: "OPEN" }, force: true }] }, ctx)).toMatchObject(refused);
    // Their complaint is no close order.
    const complaint = { ...ctx, turn: { reason: "OPERATOR", operatorMessage: { person: true, content: "σταματα ν αμου κλεινεις πραθυρα" } } } as never;
    expect(await f.tools.execute("space_close_pane", { room: "Dino", panes: ["Finn"] }, complaint)).toMatchObject(refused);
    expect(f.roomTool).not.toHaveBeenCalled();
    const order = { ...ctx, turn: { reason: "OPERATOR", operatorMessage: { person: true, content: "Κλείσε το Finn" } } } as never;
    expect(await f.tools.execute("space_close_pane", { room: "Dino", panes: ["Finn"] }, order)).toMatchObject({ ok: true });
  });

  it("plan clipboard:CTVaL1V3kAFM step 5: their close order from an earlier turn closes their pane with force, when it names the pane or its room", async () => {
    const finn = pane("pane:finn0005", "Finn", MIN), kate = pane("pane:kate0005", "Kate", MIN);
    const said = (id: string, content: string, kind = "OPERATOR") => ({ id: `nous_msg:${id}`, ownerUserId: owner, kind, meta: kind === "OPERATOR" ? { person: true } : {}, content });
    const conversation = [said("closefinn", "Κλείσε το Finn όταν τελειώσει"), said("closeroom", "close every pane in Dino"), said("closeother", "close the other panes, dino's too"),
      said("nousnote", "close Finn", "NOUS"), said("keepfinn", "do not close Finn")];
    const f = tools([finn, kate], {}, { listConversation: async () => conversation as never });
    const close = (panes: string[], id: string, force = true) => f.tools.execute("space_close_pane", { room: "Dino", panes, force, operatorMessageId: `nous_msg:${id}` }, ctx);
    const viaExecute = (paneId: string, id: string) => f.tools.execute("space_execute", { room: "Dino", actions: [{ kind: "pane", operation: "close", target: { paneIds: [paneId] }, force: true, operatorMessageId: `nous_msg:${id}` }] }, ctx);
    // A Nous note, their "do not close", an order that names neither (the match is as written: "dino" is not the room), another pane's order, or no force: refused.
    for (const id of ["nousnote", "keepfinn", "closeother"]) expect(await close(["Finn"], id)).toMatchObject(refused);
    expect(await close(["Kate"], "closefinn")).toMatchObject({ ...refused, result: expect.stringMatching(/^Kate \(.*names the pane \(its name or pane:<id>\) or its room as written, passed as operatorMessageId with force/) });
    expect(await close(["Finn"], "closefinn", false)).toMatchObject(refused);
    expect(await viaExecute(kate.id, "closefinn")).toMatchObject(refused);
    expect(await viaExecute(finn.id, "keepfinn")).toMatchObject(refused);
    expect(f.roomTool).not.toHaveBeenCalled();
    expect(await viaExecute(finn.id, "closefinn")).not.toMatchObject({ refused: true });
    expect(JSON.stringify(f.roomTool.mock.calls)).toContain(finn.id);
    expect(JSON.stringify(f.roomTool.mock.calls)).not.toContain("operatorMessageId");
    expect(await close(["Finn"], "closefinn")).toMatchObject({ ok: true });
    expect(await close(["Finn", "Kate"], "closeroom")).toMatchObject({ ok: true });
  });

  // 28/11 nous_msg:0ee535e0: Nous opened Cody, Hugo and Iris (Codex) in Bruno; "close all codex panes" with force was refused as the operator's panes.
  it("their earlier order naming the panes' type closes fresh panes of that type, never one they prompted or of another type", async () => {
    const codex = (id: string, name: string) => ({ ...pane(id, name, MIN), terminalRuntimeId: "cli:codex" }) as Pane;
    const cody = codex("pane:cody0028", "Cody"), iris = codex("pane:iris0028", "Iris"), jack = pane("pane:jack0028", "Jack", MIN);
    noteOperatorPaneInput(iris.id, "fix this\r");
    const conversation = [{ id: "nous_msg:closecodex", ownerUserId: owner, kind: "OPERATOR", meta: { person: true }, content: "κλείσε όλα τα Codex panes τώρα" }];
    const f = tools([cody, iris, jack], {}, { listConversation: async () => conversation as never });
    const close = (panes: string[]) => f.tools.execute("space_close_pane", { room: "Dino", panes, force: true, operatorMessageId: "nous_msg:closecodex" }, ctx);
    expect(await close(["Jack"])).toMatchObject(refused);
    expect(await close(["Iris"])).toMatchObject({ ...refused, result: expect.stringMatching(/^Iris \(the operator (?:prompted it last|gave it its first prompt)\)/) });
    expect(f.roomTool).not.toHaveBeenCalled();
    expect(await close(["Cody"])).toMatchObject({ ok: true });
  });

  it("with Close your own panes too off, refuses a pane the operator prompted last, or gave its first prompt, however old", async () => {
    const bob = pane("pane:bob00002", "Bob", 5 * 60 * MIN);
    const ada = pane("pane:ada00002", "Ada", 5 * 60 * MIN);
    noteSpacePrompt(bob.id, Date.now() - 10 * MIN);
    noteOperatorPaneInput(bob.id, "fix it\r", Date.now() - 5 * MIN);
    noteOperatorPaneInput(ada.id, "start\r", Date.now() - 20 * MIN);
    noteSpacePrompt(ada.id, Date.now() - 10 * MIN);
    const f = tools([bob, ada]);
    expect(await f.tools.execute("space_close_pane", { room: "Dino", panes: ["Bob"] }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("prompted it last") });
    expect(await f.tools.execute("space_close_pane", { room: "Dino", panes: ["Ada"] }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("first prompt") });
    expect(f.roomTool).not.toHaveBeenCalled();
    // The load hand-out (nous_msg:694ff0a9) may give work to a prompted pane after the operator's grace; a fresh pane they opened stays theirs.
    expect([operatorPaneReason(bob, Date.now(), true), operatorPaneReason(ada, Date.now(), true)]).toEqual([null, null]);
    expect(operatorPaneReason(pane("pane:new00002", "New", MIN), Date.now(), true)).toContain("Space never prompted it");
  });

  // Operator 3/12 23:19 BKK nous_msg:d88f2456: one line they typed into a Nous pane hours before kept it "the operator's" (17 close refusals that day).
  it("with Close your own panes too on, a pane they prompted closes once its turn settled an hour ago; while it runs, recently, or with the setting off it stays theirs", async () => {
    const now = Date.now();
    const hugo = pane("pane:hugo0312", "Hugo", 6 * 60 * MIN), leo = pane("pane:leo00312", "Leo", 6 * 60 * MIN), cody = pane("pane:cody0312", "Cody", 6 * 60 * MIN);
    for (const p of [hugo, leo, cody]) noteSpacePrompt(p.id, now - 5 * 60 * MIN);
    noteOperatorPaneInput(hugo.id, "ok\r", now - 3 * 60 * MIN);
    noteOperatorPaneInput(cody.id, "ok\r", now - 3 * 60 * MIN);
    noteOperatorPaneInput(leo.id, "go on\r", now - 20 * MIN);
    const since = (minutes: number) => new Date(now - minutes * MIN).toISOString();
    const settled: Record<string, string> = { [hugo.id]: since(170), [leo.id]: since(10), [cody.id]: since(170) };
    const deps = (closeOwn: boolean) => ({ closeOperatorPanes: async () => closeOwn, paneSince: async (_room: string, id: string) => settled[id]! });
    const close = (f: ReturnType<typeof tools>, name: string) => f.tools.execute("space_close_pane", { room: "Dino", panes: [name] }, ctx);
    const off = tools([hugo], {}, deps(false));
    expect(await close(off, "Hugo")).toMatchObject({ ...refused, result: expect.stringContaining("Hugo (the operator prompted it last)") });
    const on = tools([hugo, leo, cody], { [cody.id]: "RUNNING" }, deps(true));
    expect(await close(on, "Leo")).toMatchObject({ ...refused, result: expect.stringContaining("Leo (the operator prompted it last)") });
    expect(await close(on, "Cody")).toMatchObject({ ...refused, result: expect.stringContaining("Cody (the operator prompted it last)") });
    expect(on.roomTool).not.toHaveBeenCalled();
    expect(await close(on, "Hugo")).toMatchObject({ ok: true });
    // The standing orders read the same hold; a fresh pane they opened stays theirs either way.
    expect([operatorCloseHold(hugo, true, false, settled[hugo.id]!, now), operatorCloseHold(hugo, false, false, settled[hugo.id]!, now)]).toEqual([null, "the operator prompted it last"]);
    expect(operatorCloseHold(pane("pane:new00312", "New", MIN), true, false, null, now)).toContain("Space never prompted it");
    // Operator 13/12: the owner's "Close unused browsers and CLI panes after" (default 15 min) sets the hold: Leo, settled 10 min ago, is free at 5.
    expect([operatorCloseHold(leo, true, false, settled[leo.id]!, now), operatorCloseHold(leo, true, false, settled[leo.id]!, now, 5 * MIN)]).toEqual(["the operator prompted it last", null]);
    expect(await close(tools([leo], {}, { ...deps(true), paneIdleMs: async () => 5 * MIN }), "Leo")).toMatchObject({ ok: true });
  });

  // 22/12: the operator's idle panes come to Nous's own Standing orders turn (stewardStanding), so that turn meets the same guards.
  it("a Standing orders turn neither closes nor texts a pane of theirs that is fresh, just prompted or running, nor any with Close your own panes too off", async () => {
    const now = Date.now(), standing = { ...ctx, turn: { reason: "STANDING" } } as never;
    const fresh = pane("pane:fre02212", "Fay", MIN), recent = pane("pane:rec02212", "Rex", 6 * 60 * MIN), running = pane("pane:run02212", "Ria", 6 * 60 * MIN), old = pane("pane:old02212", "Oto", 6 * 60 * MIN);
    for (const p of [recent, running, old]) noteSpacePrompt(p.id, now - 5 * 60 * MIN);
    noteOperatorPaneInput(recent.id, "ok\r", now - 5 * MIN);
    noteOperatorPaneInput(running.id, "ok\r", now - 3 * 60 * MIN);
    noteOperatorPaneInput(old.id, "ok\r", now - 3 * 60 * MIN);
    const f = (closeOwn: boolean) => tools([fresh, recent, running, old], { [running.id]: "RUNNING" }, { closeOperatorPanes: async () => closeOwn, paneSince: async (_room, id) => new Date(now - (id === recent.id ? 2 : 170) * MIN).toISOString() });
    const on = f(true), off = f(false);
    for (const [set, name] of [[on, "Fay"], [on, "Rex"], [on, "Ria"], [off, "Oto"]] as const)
      expect(await set.tools.execute("space_close_pane", { room: "Dino", panes: [name] }, standing), name).toMatchObject(refused);
    for (const name of ["Rex", "Ria"])
      expect(await on.tools.execute("space_send_to_pane", { room: "Dino", panes: [name], text: "Run the next step now" }, standing), name).toMatchObject({ refused: true });
    expect([on, off].flatMap((set) => set.roomTool.mock.calls.filter(([name]) => name !== "open_panes"))).toEqual([]);
    expect(await on.tools.execute("space_close_pane", { room: "Dino", panes: ["Oto"] }, standing)).toMatchObject({ ok: true });
  });

  it("upgrade:2026-12-13 REVIEW: Nous's work for the operator's pane goes to a new pane of its CLI, never to theirs, and a resend opens no second one", async () => {
    const eve = pane("pane:eve0000b", "Eve", 5 * 60 * MIN), bob = pane("pane:bob0000b", "Bob", 0);
    noteOperatorPaneInput(eve.id, "fix it\r", Date.now() - 2 * MIN);
    let opened = false;
    const f = tools([], {}, { listPanes: async () => [eve, ...opened ? [bob] : []] });
    f.roomTool.mockImplementation(async (name: string) => { if (name === "open_panes") opened = true; return { ok: true, display: `ran ${name}`, result: `ran ${name}`, ...(name === "open_panes" ? { paneIds: [bob.id] } : {}) }; });
    const sent = await f.tools.execute("space_send_to_pane", { room: "Dino", panes: ["Eve"], text: "Run the next step of the plan now", newWork: true }, ctx);
    expect(sent).toMatchObject({ ok: true, result: expect.stringContaining("Eve busy, so Space opened Bob in Dino for this work.") });
    expect(f.roomTool).toHaveBeenCalledWith("open_panes", { panes: [{ type: "claude", count: 1 }] }, expect.anything());
    expect(f.roomTool).toHaveBeenLastCalledWith("send_to_pane", expect.objectContaining({ panes: [bob.id] }), expect.anything());
    expect(JSON.stringify(f.roomTool.mock.calls)).not.toContain(eve.id);
  });

  it("14/12 Kate, Zoe: the next step of the plan the operator's pane runs goes to that pane, never to a new one; other work still does", async () => {
    const zoe = pane("pane:zoe0014a", "Zoe", 5 * 60 * MIN);
    noteOperatorPaneInput(zoe.id, "ναι, προχώρα\r", Date.now() - 2 * MIN);
    const plan = { id: "clipboard:KK_oGmmJpBN3", paneId: zoe.id, kind: "PLAN" };
    const f = tools([zoe], {}, { plans: { list: async () => [plan], get: async () => null, update: vi.fn() as never } as never });
    for (const text of ["Plan KK_oGmmJpBN3 step 3: άνοιξε το browser pane και συνέχισε", "Πλάνο clipboard:KK_oGmmJpBN3, βήμα 3: εικονίδια και εκπτώσεις"]) {
      expect(await f.tools.execute("space_send_to_pane", { room: "Dino", panes: ["Zoe"], text }, ctx)).toMatchObject({ ok: true });
    }
    expect(f.roomTool.mock.calls.map(([name, args]) => [name, (args as { panes?: unknown }).panes])).toEqual([["send_to_pane", [zoe.id]], ["send_to_pane", [zoe.id]]]);
    expect(await f.tools.execute("space_send_to_pane", { room: "Dino", panes: ["Zoe"], text: "Run the next step of the plan now" }, ctx)).toMatchObject({ ok: false, refused: true });
  });

  it("14/12 Telegram Cody→Finn: a reply on the plan goes to its one owner, and keeping one pane is an assignment, not a close", async () => {
    const cody = pane("pane:cody014a", "Cody", 5 * 60 * MIN), finn = pane("pane:finn014a", "Finn", 5 * 60 * MIN);
    noteOperatorPaneInput(cody.id, "φτιαξε τα bots\r", Date.now() - 2 * MIN);
    noteOperatorPaneInput(finn.id, "πρεπει να μεινει το ενα απο τα 2\r", Date.now() - 2 * MIN);
    const plan = { id: "clipboard:DRPk21upxlq0", paneId: finn.id, kind: "PLAN" };
    const f = tools([cody, finn], {}, { plans: { list: async () => [plan], get: async () => null, update: vi.fn() as never } as never });
    expect(await f.tools.execute("space_send_to_pane", { room: "Dino", panes: ["Finn"], text: "Πλάνο clipboard:DRPk21upxlq0: συνέχισε το Telegram bot" }, ctx)).toMatchObject({ ok: true });
    // Aimed at Cody, it goes to Finn, the plan's owner: no new pane opens beside them.
    expect(await f.tools.execute("space_send_to_pane", { room: "Dino", panes: ["Cody"], text: "Πλάνο clipboard:DRPk21upxlq0: συνέχισε το Telegram bot" }, ctx)).toMatchObject({ ok: true, result: expect.stringContaining("went to Finn") });
    expect(f.roomTool.mock.calls.map(([name, args]) => [name, (args as { panes?: unknown }).panes])).toEqual([["send_to_pane", [finn.id]], ["send_to_pane", [finn.id]]]);
    const keepOne = await f.tools.execute("space_close_pane", { room: "Dino", panes: ["Cody"] }, ctx);
    expect(keepOne).toMatchObject({ ...refused, result: expect.stringContaining("assigns the work, it closes nothing") });
    expect(f.roomTool.mock.calls).toHaveLength(2);
  });

  it("operator 22/12: Nous's work stays out of a pane while the operator works there and 5 minutes after, and no older line of theirs holds it", async () => {
    const eve = pane("pane:eve0000a", "Eve", 5 * 60 * MIN), ian = pane("pane:ian0000a", "Ian", 5 * 60 * MIN), ned = pane("pane:ned0000a", "Ned", MIN);
    noteOperatorPaneInput(eve.id, "fix it\r", Date.now() - 40 * MIN);
    noteSpacePrompt(ian.id, Date.now() - 50 * MIN);
    const since: Record<string, number> = { [eve.id]: 2 * MIN, [ian.id]: 45 * MIN, [ned.id]: MIN };
    const states: Record<string, string> = {};
    const f = tools([eve, ian, ned], states, { paneSince: async (_room, id) => new Date(Date.now() - since[id]!).toISOString() });
    const send = (panes: string[], turn: object = ctx) => f.tools.execute("space_send_to_pane", { room: "Dino", panes, text: "Run the next step of the plan now", newWork: true }, turn as never);
    const viaExecute = (target: object) => f.tools.execute("space_execute", { room: "Dino", actions: [{ kind: "pane", operation: "prompt", target, text: "Run the next step of the plan now" }] }, ctx);
    const theirs = { ok: false, refused: true, result: expect.stringMatching(/^Not sent to Eve \(the operator prompted it last\): the operator works there.*open a new pane for it with space_open_panes\. Nothing was (sent|done)\.$/) };
    // Settled 2 min ago: refused through either tool, by id or by runtime; the pane Nous prompted and the fresh one it opened take the work.
    expect(await send(["Eve"])).toMatchObject(theirs);
    expect(await viaExecute({ paneIds: [eve.id] })).toMatchObject(theirs);
    expect(await viaExecute({ runtimeId: "cli:claude" })).toMatchObject(theirs);
    // The send tried a new pane for the work (none showed up in this fixture); nothing reached Eve.
    expect(f.roomTool.mock.calls.map(([name]) => name)).toEqual(["open_panes"]);
    const mixed = await send(["Eve", "Ian", "Ned"]);
    expect(mixed).toMatchObject({ ok: true, result: expect.stringMatching(/^Not sent to Eve \(/) });
    expect(JSON.stringify(f.roomTool.mock.calls)).not.toContain(eve.id);
    // Their own message's turn sends there, and so does the answer to its open question.
    const calls = f.roomTool.mock.calls.length;
    expect(await send(["Eve"], { ...ctx, turn: { reason: "OPERATOR", operatorMessage: { person: true, content: "πες στο Eve να συνεχίσει" } } })).toMatchObject({ ok: true });
    expect(await send(["Eve"], { ...ctx, answering: true })).toMatchObject({ ok: true });
    expect(f.roomTool.mock.calls.length).toBe(calls + 2);
    // Their turn still runs, however long ago it started: held. Settled past the 5 minutes: a pane like any other, though they prompted it last.
    since[eve.id] = 20 * MIN; states[eve.id] = "RUNNING";
    expect(await send(["Eve"])).toMatchObject(theirs);
    states[eve.id] = "IDLE";
    expect(await send(["Eve"])).toMatchObject({ ok: true });
    // Space's prompt is now its newest: their first prompt of long ago holds nothing, even while Nous's own turn runs.
    noteSpacePrompt(eve.id);
    expect(operatorWorkHold(eve.id, true, null)).toBeNull();
    expect(operatorCloseHold(eve, true, true, null)).toBeNull();
    // The clock is the later of the pane settling and their last line; a pane they never prompted is never held.
    const now = Date.now() + 2 * MIN;
    noteOperatorPaneInput(eve.id, "and this\r", now - MIN);
    expect([operatorWorkHold(eve.id, false, new Date(now - 60 * MIN).toISOString(), now), operatorWorkHold(eve.id, false, null, now + 6 * MIN), operatorWorkHold(ned.id, true, null, now)])
      .toEqual(["the operator prompted it last", null, null]);
  });

  it("engproj:XvqAgFoWRgBE: their earlier close order may name the pane by its whole id; one over 2 h old, or of another id, closes nothing they work in", async () => {
    const emma = pane("pane:emma2212", "Emma", 5 * 60 * MIN);
    noteOperatorPaneInput(emma.id, "fix it\r", Date.now() - MIN);
    const message = (id: string, content: string, minutes: number) => ({ id, ownerUserId: owner, kind: "OPERATOR", meta: { person: true }, content, createdAt: new Date(Date.now() - minutes * MIN).toISOString() });
    const conversation = [message("nous_msg:byid2212", "κλείσε το pane:emma2212", 10), message("nous_msg:old2212", "κλείσε το pane:emma2212", 121), message("nous_msg:other2212", "κλείσε το pane:emma2212-x", 10)];
    const f = tools([emma], {}, { listConversation: async () => conversation as never });
    const close = (id: string) => f.tools.execute("space_close_pane", { room: "Dino", panes: [emma.id], force: true, operatorMessageId: id }, ctx);
    for (const id of ["nous_msg:old2212", "nous_msg:other2212"]) expect(await close(id), id).toMatchObject(refused);
    expect(f.roomTool).not.toHaveBeenCalled();
    expect(await close("nous_msg:byid2212")).toMatchObject({ ok: true });
  });

  it("still closes a finished pane Nous opened and prompted, and standing orders list only that one", async () => {
    const zed = pane("pane:zed00003", "Zed", 2 * MIN);
    const finn = pane("pane:finn0003", "Finn", 2 * MIN);
    noteSpacePrompt(zed.id, Date.now() - MIN);
    const f = tools([zed, finn]);
    expect(await f.tools.execute("space_close_pane", { room: "Dino", panes: ["Zed"] }, ctx)).toMatchObject({ ok: true });
    expect(f.roomTool).toHaveBeenCalledTimes(1);
    const now = Date.now();
    const base = { since: () => new Date(now - 31 * MIN).toISOString(), tasks: [], executions: [], summaries: [], now, finishedAfterMs: 30 * MIN, operatorPane: (p: Pane) => operatorPaneReason(p, now) };
    const input = (p: Pane): BoardPaneInput => ({ room: dino, pane: p, state: "done", model: null, report: null, plan: null, check: null, notifications: [], decisions: [], copilotItems: [] }) as BoardPaneInput;
    expect(closeoutSkipReason(input(finn), base as never)).toBe("operator-pane");
    expect(closeoutSkipReason(input(zed), base as never)).toBeNull();
    // engproj:XvqAgFoWRgBE (Cody): a dated wait closes for its reopen task though the operator prompted it last and its last report waits.
    const dated = { ...input(zed), report: { status: "WAITING", at: new Date(now - 5 * MIN).toISOString() }, check: { verdict: "WAITING_DATE", nextCheckAt: new Date(now + 300 * MIN).toISOString() } } as never;
    const promptedLast = { ...base, operatorPane: undefined, operatorPromptedLast: () => true };
    expect(closeoutSkipReason(dated, promptedLast as never)).toBeNull();
    expect(closeoutSkipReason({ ...(dated as object), check: null } as never, promptedLast as never)).toBe("awaits-operator");
  });

  it("closes the stopped panes by state while another pane still works (DEV3D-045)", async () => {
    const zed = pane("pane:zed00004", "Zed", 20 * MIN), ann = pane("pane:ann00004", "Ann", 20 * MIN);
    noteSpacePrompt(zed.id, Date.now() - 10 * MIN);
    noteSpacePrompt(ann.id, Date.now() - 10 * MIN);
    const f = tools([zed, ann], { [ann.id]: "RUNNING" });
    expect(await f.tools.execute("space_execute", { room: "Dino", actions: [{ kind: "pane", operation: "close", target: { runtimeId: "cli:claude", state: "STOPPED" } }] }, ctx)).toMatchObject({ ok: true });
    expect(JSON.stringify(f.roomTool.mock.calls)).toContain(zed.id);
    expect(JSON.stringify(f.roomTool.mock.calls)).not.toContain(ann.id);
  });
});
