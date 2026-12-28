import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, nousToolDefinitions, type NousToolDeps } from "../src/nous/tools.js";
import { CLOSEOUT_ACTION, CLOSEOUT_NEXT, CloseoutAction, type CloseoutSkip } from "../src/nous/save-request.js";
import type { NousProviderRoom } from "../src/nous/tokens.js";
import { dashboardScreenState } from "../src/cli-adapters/activity.js";

/** Operator 14/11 19:31 BKK (nous_msg:5d3c312e25ad4039b145b3bd): a pane waiting on its provider's quota is never closed as finished. */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const felix = { id: "room:felix001", name: "Felix", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const pane = (id: string, paneName: string) => ({ id, roomId: felix.id, paneName, title: paneName, mode: "TERMINAL", terminalRuntimeId: "cli:codex", isClosed: false } as unknown as Pane);
const since = "2026-11-14T12:20:00.000Z";

function tools(overrides: Partial<NousToolDeps> = {}) {
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
  const deps: NousToolDeps = {
    world: async () => "world",
    rooms: async () => [felix],
    listPanes: async () => [pane("pane:bob00001", "Bob"), pane("pane:andy0001", "Andy")],
    inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] } as never),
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
    quotaWaits: async () => [{ paneId: "pane:bob00001", label: "Bob", since, resetsAt: null }],
    ...overrides
  };
  return { tools: createNousTools(deps), roomTool };
}

describe("WAITING_QUOTA close guard", () => {
  it("refuses to close a pane stopped on its provider's quota, force or not, and names its reset", async () => {
    const f = tools({ quotaWaits: async () => [{ paneId: "pane:bob00001", label: "Bob", since, resetsAt: "2026-11-14T14:00:00.000Z" }] });
    for (const force of [false, true]) {
      expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"], force }, ctx)).toMatchObject({ ok: false, refused: true,
        result: expect.stringMatching(/^Bob waits for its provider's reset at 2026-11-14 14:00 UTC: .*not finished.*continue/) });
    }
    expect(f.roomTool).not.toHaveBeenCalled();
    // Another pane of the room closes as before.
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"] }, ctx)).toMatchObject({ ok: true });
  });

  it("refuses the same close through Space Control, and says when the CLI named no reset", async () => {
    const f = tools();
    const outcome = await f.tools.execute("space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "close", target: { paneIds: ["pane:bob00001"] }, force: true }] }, ctx);
    expect(outcome).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Bob waits for its provider's reset at a time its CLI did not name") });
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("closes a pane whose reset is days away (22/11: Opus panes on Antigravity dead for 64-70 h)", async () => {
    const f = tools({ quotaWaits: async () => [{ paneId: "pane:bob00001", label: "Bob", since, resetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString() }] });
    expect(await f.tools.execute("space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "close", target: { paneIds: ["pane:bob00001"] }, force: true }] }, ctx))
      .not.toMatchObject({ refused: true });
    expect(f.roomTool).toHaveBeenCalled();
  });

  it("closes it once it reported done or failed after it stopped", async () => {
    const paneDoneSince = vi.fn(async () => true);
    const f = tools({ paneDoneSince });
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ ok: true });
    expect(paneDoneSince).toHaveBeenCalledWith(owner, "pane:bob00001", Date.parse(since));
  });
});

/** Daily Nous errors 11-14/11: a pane whose turn still runs gets no close and no "save to memory" (force passes the close). */
describe("working pane close guard", () => {
  const running = { inspectPane: async (p: Pane) => ({ text: "", state: p.id === "pane:andy0001" ? "RUNNING" : "IDLE", sessionId: "session:1", tasks: [] } as never), quotaWaits: async () => [] };

  it("holds a close and a save request of a working pane, and lets an idle one through", async () => {
    const f = tools(running);
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"] }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Andy: the CLI turn still runs") });
    expect(await f.tools.execute("space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "close", target: { paneIds: ["pane:andy0001"] } }] }, ctx)).toMatchObject({ refused: true });
    expect(await f.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining('No "save to memory" while it works') });
    expect(f.roomTool).not.toHaveBeenCalled();
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ ok: true });
    // Operator 15/12 (F): force alone is Nous's judgment and passes no working or open-work guard; the operator's close order does.
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"], force: true }, ctx)).toMatchObject({ refused: true });
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"], force: true }, closeAndy)).toMatchObject({ ok: true });
  });
});

const closeAndy = { ...ctx, turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:2", person: true, content: "close Andy" } } } as never;

/** 2026-11-15 REVIEW (operator corrections: panes closed with work left): a pane whose newest own report is not done or failed keeps its work. */
describe("open work close guard", () => {
  // Operator 3/12: a progress report unmoved two hours settles (NO_TURN_END_MS), so Andy's is 10 minutes old.
  const andyAt = new Date(Date.now() - 10 * 60_000).toISOString();
  const reports: Record<string, { status: string; at: string; summary: string }> = {
    "pane:andy0001": { status: "PROGRESS", at: andyAt, summary: "Step 2 of 4 deployed" },
    "pane:bob00001": { status: "DONE", at: "2026-11-14T20:05:00.000Z", summary: "All green" }
  };
  const base = { quotaWaits: async () => [], paneLastWorkReport: async (_owner: string, paneId: string) => reports[paneId] ?? null };

  it("holds the close of a pane whose last report is progress, through both tools; done, force and a handed-over pane pass", async () => {
    const f = tools(base);
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"] }, ctx)).toMatchObject({ ok: false, refused: true,
      result: expect.stringContaining(`Andy last reported progress at ${andyAt.slice(0, 10)} ${andyAt.slice(11, 16)} UTC ("Step 2 of 4 deployed")`) });
    expect(await f.tools.execute("space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "close", target: { paneIds: ["pane:andy0001"] } }] }, ctx)).toMatchObject({ refused: true });
    expect(f.roomTool).not.toHaveBeenCalled();
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ ok: true });
    // Operator 15/12 (F): force alone is Nous's judgment and passes no working or open-work guard; the operator's close order does.
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"], force: true }, ctx)).toMatchObject({ refused: true });
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"], force: true }, closeAndy)).toMatchObject({ ok: true });
    const moved = tools({ ...base, quotaWaits: async () => [{ paneId: "pane:andy0001", label: "Andy", since, resetsAt: null, handedOver: true }] });
    expect(await moved.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"] }, ctx)).toMatchObject({ ok: true });
  });

  it("lets an idle pane's progress through once Space's turn end followed it 30 min ago (28/11: Work/Max, Jack); needs_decision and a fresh turn end still hold", async () => {
    const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const work: Record<string, { status: string; at: string; summary: string }> = {
      "pane:andy0001": { status: "PROGRESS", at: ago(120), summary: "Mail signals: read 0" },
      "pane:bob00001": { status: "PROGRESS", at: ago(10), summary: "Step 2 of 4" }
    };
    const newest: Record<string, { status: string; source: string; at: string; summary: string }> = {
      "pane:andy0001": { status: "TURN_END", source: "AUTO", at: ago(119), summary: "ran clean" },
      "pane:bob00001": { status: "TURN_END", source: "AUTO", at: ago(9), summary: "step 2 done" }
    };
    const f = tools({ quotaWaits: async () => [], paneLastWorkReport: async (_o: string, id: string) => work[id] ?? null, paneLastReport: async (_o: string, id: string) => newest[id] ?? null });
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"] }, ctx)).toMatchObject({ ok: true });
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("Bob last reported progress") });
    work["pane:andy0001"] = { status: "NEEDS_DECISION", at: ago(10), summary: "pick one" };
    newest["pane:andy0001"] = { status: "NEEDS_DECISION", source: "AGENT", at: ago(10), summary: "pick one" };
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"] }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("Andy last reported needs_decision") });
    // Operator 28/11 nous_msg:57f3908d: the same report idle 30+ min with nothing open for the operator is finished.
    work["pane:andy0001"] = { status: "NEEDS_DECISION", at: ago(120), summary: "pick one" };
    newest["pane:andy0001"] = { status: "NEEDS_DECISION", source: "AGENT", at: ago(120), summary: "pick one" };
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"] }, ctx)).toMatchObject({ ok: true });
    // Plan clipboard:CTVaL1V3kAFM step 2: the tick's clock: the pane's state moved 10 min ago, so the old report still holds it.
    const moved = tools({ quotaWaits: async () => [], paneLastWorkReport: async (_o: string, id: string) => work[id] ?? null, paneLastReport: async (_o: string, id: string) => newest[id] ?? null,
      paneSince: async () => ago(10) });
    expect(await moved.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"] }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("Andy last reported needs_decision") });
  });
});

/** Operator 26/11 (nous_msg:8bd8bc39): 19 panes closed in 35 s with `force`, one with a verified save. */
describe("finished + save-verified close guard", () => {
  it("refuses a bulk close of unsaved or unfinished panes, force or not, through either tool, naming each pane", async () => {
    const closeout = (p: Pane, state: string, save: string, skip: string | null, closable: boolean) => ({ pane: p, state, since, idleMinutes: 5, save, closable, skip });
    const closeouts = { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}),
      roomCloseouts: async () => [closeout(pane("pane:bob00001", "Bob"), "idle", "save not asked", null, false), closeout(pane("pane:andy0001", "Andy"), "waiting", "save not asked", "busy", false)] };
    const f = tools({ quotaWaits: async () => [], closeouts });
    for (const force of [false, true]) {
      expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"], force }, ctx)).toMatchObject({ ok: false, refused: true,
        result: expect.stringMatching(/Bob: save not asked; Andy: kept open \(busy: .*\)\. Nothing was closed/) });
    }
    expect(await f.tools.execute("space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "close", target: { paneIds: ["pane:bob00001", "pane:andy0001"] }, force: true }] }, ctx))
      .toMatchObject({ refused: true, result: expect.stringContaining("Bob: save not asked; Andy: kept open (busy: ") });
    expect(f.roomTool).not.toHaveBeenCalled();
    // Plan clipboard:u78xLyqRp6kD: a board-check or fresh pane is refused for its save, never "kept open (board-check)"; keep-open says what clears it.
    const named = tools({ quotaWaits: async () => [], closeouts: { ...closeouts, roomCloseouts: async () => [closeout(pane("pane:bob00001", "Bob"), "done", "save asked 10:00 UTC, not verified", "board-check", false),
      closeout(pane("pane:andy0001", "Andy"), "done", "save not asked", "keep-open", false)] } });
    expect(await named.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"] }, ctx)).toMatchObject({ refused: true,
      result: expect.stringContaining("Bob: save asked 10:00 UTC, not verified; Andy: kept open (keep-open: your space_pane_checked holds it until its next check; a verified save with no prompt since, or an OK_WORKING/NEEDS_ACTION verdict, clears it)") });
    // Operator 28/11 00:52 BKK: a pane whose provider has no room cannot save, so it is not held for one; a Claude pane with room still is.
    const room = (key: string, nowLeft: number) => ({ key, name: key, provider: null, accounts: 1, nowLeft, atReset: null, pace: null }) as unknown as NousProviderRoom;
    const bobSave = vi.fn(async () => ({ id: "memory:2" }));
    const mixed = tools({ quotaWaits: async () => [], closeouts, providerRooms: async () => [room("codex", 0), room("claude", 60)], memory: { recall: async () => [], save: bobSave } as never,
      listPanes: async () => [pane("pane:bob00001", "Bob"), { ...pane("pane:andy0001", "Andy"), terminalRuntimeId: "cli:claude" } as Pane] });
    expect(await mixed.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ ok: true });
    // Plan clipboard:CTVaL1V3kAFM step 4: Space saves its newest report before that close.
    expect(bobSave).toHaveBeenCalledWith(expect.objectContaining({ scope: "ROOM", roomId: felix.id, provenance: "nous:pane-close:pane:bob00001",
      body: "Bob (pane:bob00001) closed with no room on its provider; it had finished and could not save to memory itself\nIt sent no report." }), expect.any(String));
    expect(await mixed.tools.execute("space_close_pane", { room: "Felix", panes: ["Andy"], force: true }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("Andy: kept open (busy: ") });
    // The operator's own close order passes the save and quota holds through either tool; force alone does not (above).
    // Operator 28/11 15:17 BKK (nous_msg:6ccf8a58): this turn's order needs no force, and any form of κλείνω is an order.
    const ordered = { ...ctx, turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:1", person: true, content: "give their work to Claude and close those Antigravity panes" } } } as never;
    const orderedTools = tools({ closeouts, quotaWaits: async () => [{ paneId: "pane:bob00001", label: "Bob", since, resetsAt: "2026-11-14T14:00:00.000Z" }] });
    expect(await orderedTools.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"] }, ordered)).toMatchObject({ ok: true });
    expect(await orderedTools.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"], force: true }, ordered)).toMatchObject({ ok: true });
    const said = (content: string) => ({ ...ctx, turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:6ccf8a58", person: true, content } } }) as never;
    for (const content of ["Πρέπει να μπορώ να κλείσω panes ακόμα και αν δεν έχει γίνει save memory!", "κλείσ' τα όλα", "Κλείνε τον Bob", "closing Bob and Andy now"]) {
      expect(await tools({ closeouts, quotaWaits: async () => [] }).tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"] }, said(content))).toMatchObject({ ok: true });
    }
    // A "don't close" from the operator, or Nous's own (standing-order) close with no order, still waits for the save.
    for (const content of ["μην κλείνεις τον Bob", "do not close Bob", "Τι κάνει ο Bob;"]) {
      expect(await tools({ closeouts, quotaWaits: async () => [] }).tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"] }, said(content))).toMatchObject({ refused: true });
    }
    expect(await tools({ closeouts, quotaWaits: async () => [] }).tools.execute("space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "close", target: { paneIds: ["pane:bob00001", "pane:andy0001"] } }] },
      said("κλείσε Bob και Andy"))).not.toMatchObject({ refused: true });
    expect(await orderedTools.tools.execute("space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "close", target: { paneIds: ["pane:bob00001", "pane:andy0001"] }, force: true }] }, ordered))
      .not.toMatchObject({ refused: true });
    // 28/11 Work/Zoe…, Alex/Kate (case 3): the operator's order from an earlier turn, named by its message id, passes too; a Nous note or a non-close message does not.
    // REV1128-005: only a recent order naming each pane, or all panes; an old one, an unrelated "close the Hetzner ticket" or one naming other panes does not.
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    const conversation = [{ id: "nous_msg:50ad2dd4", ownerUserId: owner, kind: "OPERATOR", meta: { person: true }, content: "Give their work to Claude and close Bob and Andy!", createdAt: at(30) },
      { id: "nous_msg:allpanes", ownerUserId: owner, kind: "OPERATOR", meta: { person: true }, content: "close all panes", createdAt: at(5) },
      { id: "nous_msg:nousown1", ownerUserId: owner, kind: "NOUS", meta: {}, content: "close Bob", createdAt: at(5) },
      { id: "nous_msg:keepthem", ownerUserId: owner, kind: "OPERATOR", meta: { person: true }, content: "do not close Bob", createdAt: at(5) },
      { id: "nous_msg:hetzner1", ownerUserId: owner, kind: "OPERATOR", meta: { person: true }, content: "close the Hetzner ticket", createdAt: at(5) },
      { id: "nous_msg:onlybob1", ownerUserId: owner, kind: "OPERATOR", meta: { person: true }, content: "close Bob", createdAt: at(5) },
      { id: "nous_msg:oldorder", ownerUserId: owner, kind: "OPERATOR", meta: { person: true }, content: "close Bob and Andy", createdAt: at(3 * 60) }];
    const later = tools({ closeouts, listConversation: async () => conversation as never });
    for (const id of ["nous_msg:50ad2dd4", "nous_msg:allpanes"]) {
      expect(await later.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"], force: true, operatorMessageId: id }, ctx)).toMatchObject({ ok: true });
    }
    for (const id of ["nous_msg:nousown1", "nous_msg:keepthem", "nous_msg:hetzner1", "nous_msg:onlybob1", "nous_msg:oldorder"]) {
      expect(await later.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"], force: true, operatorMessageId: id }, ctx)).toMatchObject({ refused: true });
    }
    later.roomTool.mockClear();
    expect(await later.tools.execute("space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "close", target: { paneIds: ["pane:bob00001", "pane:andy0001"] }, force: true, operatorMessageId: "nous_msg:50ad2dd4" }] }, ctx))
      .not.toMatchObject({ refused: true });
    expect(JSON.stringify(later.roomTool.mock.calls)).not.toContain("operatorMessageId");
    // Operator 28/11 (Work/Emma, Nik, Copilots/Iris on Gemini with no room): with `moved` a no-room pane closes past its quota hold on its newest report, saved by Space.
    const gina = { ...pane("pane:gina0001", "Gina"), terminalRuntimeId: "cli:gemini", modelId: "gemini-3.8-flash" } as Pane;
    const save = vi.fn(async () => ({ id: "memory:1" }));
    const gemini = (left: number) => tools({ quotaWaits: async () => [{ paneId: gina.id, label: "Gina", since, resetsAt: null }], listPanes: async () => [gina],
      closeouts: { ...closeouts, roomCloseouts: async () => [closeout(gina, "waiting", "save not asked", "busy", false)] },
      providerRooms: async () => [{ key: "gemini", name: "Gemini (Antigravity)", provider: null, accounts: 1, nowLeft: left, atReset: null, pace: null, points: null } as never],
      paneLastWorkReport: async () => ({ status: "PROGRESS", at: since, summary: "Half of the fix done" }), memory: { recall: async () => [], save } as never });
    const out = gemini(0);
    expect(await out.tools.execute("space_close_pane", { room: "Felix", panes: ["Gina"] }, ctx)).toMatchObject({ refused: true });
    expect(await out.tools.execute("space_close_pane", { room: "Felix", panes: ["Gina"], moved: "Andy, plan clipboard:x" }, ctx)).toMatchObject({ ok: true });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ scope: "ROOM", roomId: felix.id, body: expect.stringMatching(/moved to: Andy, plan clipboard:x\nNewest report \(PROGRESS, .*\): Half of the fix done/) }), expect.any(String));
    expect(out.roomTool).toHaveBeenCalledWith("close_pane", { panes: [gina.id] }, expect.anything());
    // With room in its pool `moved` passes nothing: it runs its own save.
    const roomy = gemini(80);
    expect(await roomy.tools.execute("space_close_pane", { room: "Felix", panes: ["Gina"], moved: "Andy" }, ctx)).toMatchObject({ refused: true });
    expect(roomy.roomTool).not.toHaveBeenCalled();
    // The Gateway's 503 for an Antigravity pool with no account is a usage-limit stop the quota guard holds.
    expect(dashboardScreenState("⚠ UNAVAILABLE (code 503): No Antigravity account in Space Gateway can serve this model right now. Error ID: x\n> ").reason).toBe("Usage limit");
  });

  it("plan clipboard:CTVaL1V3kAFM step 4: a pane on a pool with no room passes only the save check, force or not, through either tool", async () => {
    const bob = pane("pane:bob00001", "Bob");
    const save = vi.fn(async () => ({ id: "memory:1" }));
    const noRoom = (state: string, skip: string | null, extra: Partial<NousToolDeps> = {}) => tools({ quotaWaits: async () => [], memory: { recall: async () => [], save } as never,
      providerRooms: async () => [{ key: "codex", name: "Codex", provider: null, accounts: 1, nowLeft: 0, atReset: null, pace: null } as unknown as NousProviderRoom],
      closeouts: { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}), roomCloseouts: async () => [{ pane: bob, state, since, idleMinutes: 5, save: "save not asked", closable: false, skip }] }, ...extra });
    const viaExecute = (dryRun?: boolean) => ({ room: "Felix", actions: [{ kind: "pane", operation: "close", target: { paneIds: [bob.id] }, force: true, ...(dryRun ? { dryRun } : {}) }] });
    // Mid-turn, with uncommitted or unmerged work in its worktree, or with open work: refused like any pane (each closed unsaved before).
    const open = { paneLastWorkReport: async () => ({ status: "PROGRESS", at: new Date(Date.now() - 300_000).toISOString(), summary: "half done" }) };
    for (const [held, text] of [[noRoom("working", "busy"), "Bob: kept open (busy: "], [noRoom("done", "pending-deliverables"), "Bob: kept open (pending-deliverables: "],
      [noRoom("idle", null, open), "Bob last reported progress"]] as const) {
      expect(await held.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"], force: true }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining(text) });
      expect(await held.tools.execute("space_execute", viaExecute(), ctx)).toMatchObject({ refused: true, result: expect.stringContaining(text) });
      expect(held.roomTool).not.toHaveBeenCalled();
    }
    expect(save).not.toHaveBeenCalled();
    // Finished with nothing keeping it: Space Control closes it too, on its newest report saved first; a dry run saves nothing.
    const order: string[] = [];
    const done = noRoom("done", null, { paneLastWorkReport: async () => ({ status: "DONE", at: since, summary: "Fix shipped" }) });
    save.mockImplementation(async () => { order.push("save"); return { id: "memory:1" }; });
    done.roomTool.mockImplementation(async (name: string) => { order.push(name); return { ok: true, display: `ran ${name}`, result: "[]" }; });
    await done.tools.execute("space_execute", viaExecute(true), ctx);
    expect(save).not.toHaveBeenCalled();
    expect(await done.tools.execute("space_execute", viaExecute(), ctx)).not.toMatchObject({ refused: true });
    expect(order.slice(-2)).toEqual(["save", "space_control"]);
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ provenance: `nous:pane-close:${bob.id}`, body: expect.stringMatching(/could not save to memory itself\nNewest report \(DONE, .*\): Fix shipped$/) }), expect.any(String));
    // Space Memory down: nothing closes unsaved.
    const down = noRoom("done", null, { memory: null });
    expect(await down.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("could not be saved") });
    expect(down.roomTool).not.toHaveBeenCalled();
    // The note of a `moved` close names the worktree the pane leaves with uncommitted or unmerged work.
    const moved = noRoom("waiting", "busy", { quotaWaits: async () => [{ paneId: bob.id, label: "Bob", since, resetsAt: null }], pendingWorktreePaths: async () => new Map([[bob.id, "/opt/spaceapp/var/worktrees/space/wt-bob"]]) });
    expect(await moved.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"], moved: "Andy" }, ctx)).toMatchObject({ ok: true });
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ body: "Bob (pane:bob00001) closed with no room on its provider; its work moved to: Andy\nIt sent no report.\nIts worktree holds uncommitted or unmerged work: /opt/spaceapp/var/worktrees/space/wt-bob" }), expect.any(String));
  });
});

/** Plan clipboard:CTVaL1V3kAFM step 9: a refusal read "kept open (plan-open)" and named no way on. */
describe("every reason a pane is kept open names its next step", () => {
  const bob = pane("pane:bob00001", "Bob");
  const reasons = Object.keys(CLOSEOUT_NEXT) as CloseoutSkip[];

  it("the step is a tool Nous has, or a clear wait", () => {
    const names = new Set(nousToolDefinitions({ copilots: true }).map((tool) => tool.name));
    expect(reasons).toHaveLength(20);
    for (const reason of reasons) {
      const named = CLOSEOUT_NEXT[reason].match(/space_[a-z_]+/g) ?? [];
      for (const name of named) expect(names.has(name), `${reason}: ${name}`).toBe(true);
      if (!named.length) expect(CLOSEOUT_NEXT[reason], reason).toMatch(/wait for the (operator|turn|holder|post)|try again later/);
    }
  });

  it("the close and the save refusals print it; a reason whose step is the save lets the save through", async () => {
    for (const reason of reasons) {
      const f = tools({ quotaWaits: async () => [], closeouts: { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}),
        roomCloseouts: async () => [{ pane: bob, state: "done", since, idleMinutes: 40, save: "save not asked", closable: false, skip: reason }] } });
      const savePasses = reason === "fresh" || reason === "board-check";
      // 7/12: a finished pane whose only hold is the unasked save gets "save to memory" from the close itself; Space closes it once verified.
      expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"], force: true }, ctx), reason).toMatchObject(savePasses
        ? { ok: true, result: expect.stringContaining('Asked Bob to "save to memory": close it (space_close_pane) once its save is verified') }
        : { refused: true, result: expect.stringContaining(`Bob: kept open (${reason}: ${CLOSEOUT_NEXT[reason]})`) });
      if (savePasses) expect(f.roomTool, reason).not.toHaveBeenCalledWith("close_pane", expect.anything(), expect.anything());
      const save = await f.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx);
      // Nous's own keep-open mark does not hold its later save (operator 28/11).
      if (savePasses || reason === "keep-open") { expect(save, reason).toMatchObject({ ok: true }); expect(save, reason).not.toHaveProperty("holdCode"); }
      else expect(save, reason).toMatchObject({ refused: true, result: expect.stringContaining(`Bob is kept open (${reason}: ${CLOSEOUT_NEXT[reason]})`) });
      expect(f.roomTool.mock.calls.length > 0, reason).toBe(savePasses || reason === "keep-open");
    }
  });

  it("engproj:I9sb11xsgjyb: every refusal carries PANE_NOT_READY and each pane's typed code and next action", async () => {
    // Written out, not read back from CLOSEOUT_ACTION; operator rule: a pane waiting on the operator, a date or a plan is never closed, it stays KEEP_OPEN.
    const expected: Record<CloseoutSkip, CloseoutAction> = { "always-on": CloseoutAction.KEEP_OPEN, "browser-held": CloseoutAction.WAIT, busy: CloseoutAction.WAIT,
      unknown: CloseoutAction.CHECK, fresh: CloseoutAction.SAVE, "operator-test": CloseoutAction.KEEP_OPEN, "keep-open": CloseoutAction.KEEP_OPEN,
      "waiting-operator": CloseoutAction.KEEP_OPEN, "card-check": CloseoutAction.CHECK, task: CloseoutAction.WAIT, managed: CloseoutAction.WAIT,
      "plan-open": CloseoutAction.KEEP_OPEN, "board-waits": CloseoutAction.WAIT, "board-check": CloseoutAction.SAVE, "operator-park": CloseoutAction.CLOSE,
      "awaits-operator": CloseoutAction.KEEP_OPEN, scheduled: CloseoutAction.KEEP_OPEN, prompted: CloseoutAction.WAIT, "operator-pane": CloseoutAction.KEEP_OPEN,
      "pending-deliverables": CloseoutAction.SEND_WORK };
    expect(CLOSEOUT_ACTION).toEqual(expected);
    const closeouts = (rows: Array<{ pane: Pane; state: string; skip: CloseoutSkip | null }> | null) => ({ saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}),
      // standing-orders.ts: an operator-park pane is closable (its CLOSE needs no save); every other skip holds it.
      roomCloseouts: async () => rows?.map((row) => ({ ...row, since, idleMinutes: 40, save: "save not asked", closable: row.skip === "operator-park" })) ?? null as never });
    for (const reason of reasons) {
      const f = tools({ quotaWaits: async () => [], closeouts: closeouts([{ pane: bob, state: "done", skip: reason }]) });
      const meta = { closeout: [{ paneId: bob.id, code: reason, action: expected[reason] }] };
      const closed = await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"], force: true }, ctx);
      if (reason !== "operator-park") expect(f.roomTool, reason).not.toHaveBeenCalledWith("close_pane", expect.anything(), expect.anything());
      // fresh and board-check: the close asks their save instead of refusing (unchanged), so they carry no hold.
      if (reason === "fresh" || reason === "board-check") { expect(closed, reason).toMatchObject({ ok: true }); expect(closed, reason).not.toHaveProperty("holdCode"); continue; }
      // operator-park: the close passes and the save is held, naming CLOSE (close it without the save, operator 15/12 E).
      if (reason === "operator-park") {
        expect(closed, reason).toMatchObject({ ok: true });
        expect(f.roomTool, reason).toHaveBeenCalledWith("close_pane", expect.anything(), expect.anything());
        expect(await tools({ quotaWaits: async () => [], closeouts: closeouts([{ pane: bob, state: "done", skip: reason }]) }).tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx), reason)
          .toMatchObject({ refused: true, holdCode: "PANE_NOT_READY", meta });
        continue;
      }
      expect(closed, reason).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY", meta, result: expect.stringContaining(`Bob: kept open (${reason}: ${CLOSEOUT_NEXT[reason]})`) });
      if (reason !== "keep-open") expect(await f.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx), reason).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY", meta });
      expect(f.roomTool, reason).not.toHaveBeenCalled();
    }
    // A finished pane with no skip lacks only its save; a working one is busy; unreadable state is unread for every pane.
    const andy = pane("pane:andy0001", "Andy");
    const mixed = tools({ quotaWaits: async () => [], closeouts: closeouts([{ pane: bob, state: "idle", skip: null }, { pane: andy, state: "waiting", skip: null }]) });
    expect(await mixed.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"], force: true }, ctx)).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY",
      result: expect.stringContaining("Not finished with a verified memory save: Bob: save not asked; Andy: waiting. Nothing was closed."), meta: { closeout: [{ paneId: bob.id, code: "save-missing", action: CloseoutAction.SAVE }, { paneId: andy.id, code: "busy", action: CloseoutAction.WAIT }] } });
    expect(await mixed.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY",
      result: expect.stringContaining(`Andy is waiting (${CLOSEOUT_NEXT.busy}): not finished or ready to close.`), meta: { closeout: [{ paneId: andy.id, code: "busy", action: CloseoutAction.WAIT }] } });
    expect(mixed.roomTool).not.toHaveBeenCalled();
    const unread = tools({ quotaWaits: async () => [], closeouts: closeouts(null) });
    expect(await unread.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob", "Andy"] }, ctx)).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY",
      result: expect.stringContaining("Space could not read the panes' finished and save state, so nothing was closed. Try again later."), meta: { closeout: [{ paneId: bob.id, code: "unread", action: CloseoutAction.CHECK }, { paneId: andy.id, code: "unread", action: CloseoutAction.CHECK }] } });
    expect(unread.roomTool).not.toHaveBeenCalled();
    // Across states the close and the save name the same code: a working fresh or parked pane waits (never SAVE or CLOSE), a working pane kept open stays KEEP_OPEN.
    for (const [skip, code, action] of [["fresh", "busy", CloseoutAction.WAIT], ["board-check", "busy", CloseoutAction.WAIT], ["operator-park", "busy", CloseoutAction.WAIT], ["waiting-operator", "waiting-operator", CloseoutAction.KEEP_OPEN]] as const) {
      const f = tools({ quotaWaits: async () => [], closeouts: closeouts([{ pane: bob, state: "waiting", skip }]) });
      const meta = { closeout: [{ paneId: bob.id, code, action }] };
      expect(await f.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx), skip).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY", meta,
        result: expect.stringContaining(`Bob is waiting (${CLOSEOUT_NEXT.busy}): not finished or ready to close.`) });
      expect(f.roomTool, skip).not.toHaveBeenCalled();
      // An operator-park pane is closable in any state (standing-orders.ts), so only its save is held.
      if (skip !== "operator-park") expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"], force: true }, ctx), skip).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY", meta });
    }
    // engproj:9x9t2Pm1rktR: fresh and board-check whose save was asked under 30 minutes ago wait for it; one asked longer ago is asked again (SAVE).
    for (const reason of ["fresh", "board-check"] as const) for (const pending of [true, false]) {
      const asked = tools({ quotaWaits: async () => [], closeouts: { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}),
        roomCloseouts: async () => [{ pane: bob, state: "done", since, idleMinutes: 40, save: "save asked 10:00 UTC, not verified", closable: false, skip: reason, ...(pending ? { saveAskedAt: since } : {}) }] } });
      expect(await asked.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx), reason).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY",
        result: expect.stringContaining("Not finished with a verified memory save: Bob: save asked 10:00 UTC, not verified. Nothing was closed."),
        meta: { closeout: [pending ? { paneId: bob.id, code: "save-pending", action: CloseoutAction.WAIT } : { paneId: bob.id, code: reason, action: CloseoutAction.SAVE }] } });
      expect(asked.roomTool, reason).not.toHaveBeenCalled();
    }
    // A save refused for an unfinished own report: progress is work still running (busy: WAIT), BLOCKED waits for the operator (KEEP_OPEN).
    const working = tools({ quotaWaits: async () => [], paneLastReport: async (_owner: string, paneId: string) => paneId === andy.id ? { status: "PROGRESS", at: new Date(Date.now() - 600_000).toISOString(), summary: "Step 2 of 4" } as never : null });
    expect(await working.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY",
      result: expect.stringContaining('Andy reported progress ("Step 2 of 4"): not finished or ready to close.'), meta: { closeout: [{ paneId: andy.id, code: "busy", action: CloseoutAction.WAIT }] } });
    expect(working.roomTool).not.toHaveBeenCalled();
    const blocked = tools({ quotaWaits: async () => [], paneLastReport: async (_owner: string, paneId: string) => paneId === andy.id ? { status: "BLOCKED", at: new Date(Date.now() - 600_000).toISOString(), summary: "Needs a key" } as never : null });
    expect(await blocked.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY",
      result: expect.stringContaining('Andy reported blocked ("Needs a key"): not finished or ready to close.'), meta: { closeout: [{ paneId: andy.id, code: "awaits-operator", action: CloseoutAction.KEEP_OPEN }] } });
    expect(blocked.roomTool).not.toHaveBeenCalled();
    // engproj:9x9t2Pm1rktR: a pane held for the operator keeps that code past its own progress report; a save to two held panes names both; open work is typed too.
    const both = tools({ quotaWaits: async () => [], closeouts: closeouts([{ pane: bob, state: "done", skip: "waiting-operator" }, { pane: andy, state: "done", skip: "scheduled" }]),
      paneLastReport: async (_owner: string, paneId: string) => paneId === andy.id ? { status: "PROGRESS", at: new Date(Date.now() - 600_000).toISOString(), summary: "Step 2 of 4" } as never : null });
    expect(await both.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob", "Andy"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY",
      result: expect.stringMatching(/Bob is kept open[\s\S]*Andy reported progress/), meta: { closeout: [{ paneId: bob.id, code: "waiting-operator", action: CloseoutAction.KEEP_OPEN }, { paneId: andy.id, code: "scheduled", action: CloseoutAction.KEEP_OPEN }] } });
    const open = tools({ quotaWaits: async () => [], paneLastWorkReport: async () => ({ status: "PROGRESS", at: new Date(Date.now() - 60_000).toISOString(), summary: "Step 1" }) as never });
    expect(await open.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, holdCode: "PANE_NOT_READY",
      meta: { closeout: [{ paneId: bob.id, code: "plan-open", action: CloseoutAction.KEEP_OPEN, reportStatus: "PROGRESS", reportAt: expect.any(String) }] } });
    // Operator 21/12: a plan-open refusal names the plan step or the report that holds the pane, in the close and the save alike.
    for (const [planOpen, text] of [[{ planId: "clipboard:a", stepOrder: 2, stepStatus: "BLOCKED" }, "clipboard:a step 2 is BLOCKED"], [{ planId: "clipboard:a", stepOrder: null, stepStatus: null }, "clipboard:a is unfinished and has no steps"],
      [{ reportStatus: "BLOCKED", reportAt: since }, `its last own report is BLOCKED at ${since.slice(0, 16).replace("T", " ")} UTC`], [{ reportStatus: null, reportAt: null }, "no own report of it could be read"]] as const) {
      const held = tools({ quotaWaits: async () => [], closeouts: { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}),
        roomCloseouts: async () => [{ pane: bob, state: "done", since, idleMinutes: 40, save: "save not asked", closable: false, skip: "plan-open", planOpen }] } });
      const refusal = { refused: true, holdCode: "PANE_NOT_READY", result: expect.stringContaining(text), meta: { closeout: [{ paneId: bob.id, code: "plan-open", action: CloseoutAction.KEEP_OPEN, ...planOpen }] } };
      expect(await held.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx), text).toMatchObject(refusal);
      expect(await held.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx), text).toMatchObject(refusal);
      expect(held.roomTool, text).not.toHaveBeenCalled();
    }
  });

  it("operator 18/12: a save the second reading holds is not sent, from the send or the close; a passed one goes", async () => {
    const closeouts = { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}),
      roomCloseouts: async () => [{ pane: bob, state: "done", since, idleMinutes: 40, save: "save not asked", closable: false, skip: "fresh" as const }] };
    // Φ1.5 (operator 19/12): the reading of its answer is gone; the pane's own done report's left[] holds the save, the close and a forced close alike.
    const done = (left: string[] | null) => async () => ({ status: "DONE", at: since, summary: "Fix shipped", left });
    const held = tools({ quotaWaits: async () => [], closeouts, paneLastWorkReport: done(["fix the tsc error"]) });
    expect(await held.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("leaves: \"fix the tsc error\"") });
    expect(await held.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ ok: false });
    expect(await held.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"], force: true }, ctx)).toMatchObject({ ok: false });
    expect(held.roomTool).not.toHaveBeenCalled();
    const unnamed = tools({ quotaWaits: async () => [], closeouts, paneLastWorkReport: done(null) });
    expect(await unnamed.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("names no left") });
    // Φ1.5 (2): the save reads the pane state table; a CLI pane with no work report of its own is NO_DONE and is asked for its done report first.
    const silent = tools({ quotaWaits: async () => [], closeouts, paneLastWorkReport: async () => null });
    expect(await silent.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("no work report of its own") });
    const passed = tools({ quotaWaits: async () => [], closeouts, paneLastWorkReport: done([]) });
    expect(await passed.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "save to memory" }, ctx)).toMatchObject({ ok: true });
  });
});
