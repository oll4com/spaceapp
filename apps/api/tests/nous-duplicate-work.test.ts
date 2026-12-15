import { describe, expect, it, vi } from "vitest";
import type { NousMessage, Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { busyPaneReason } from "../src/nous/busy-pane-guard.js";
import { waitsBehindBusyPane } from "../src/nous/requests-waiting.js";
import { quotedOperatorKeys } from "../src/nous/work-claims.js";

// Operator 5/12 nous_msg:38974bfd «Διπλή δουλειά»: the same work went to two panes (Bruno/Andy and Eva/Leo; Eva/Emma and Eva/Iris).
const owner = "user:operator";
const pane = (id: string, paneName: string): Pane =>
  ({ id, roomId: "room:main0001", paneName, title: paneName, mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane);
const asked = "Τις αποδοχές των παραγγελιών skroutz δεν γίνεται να το κάνουμε μεσω api?? Αν ναι φτιαξε το";
const message = (id: string, content: string, createdAt = new Date().toISOString()) => ({ id, kind: "OPERATOR", content, createdAt } as NousMessage);
const turn = (reason: string, replyTo: string[] = []) => ({ owner, turnId: `nous_turn:${reason}`, callId: "toolu_1", traceId: "trace:1", turn: { reason, operatorMessage: null, replyTo } });

function tools(overrides: Partial<NousToolDeps> = {}) {
  const roomTool = vi.fn<NousToolDeps["roomTool"]>(async (name) => { await new Promise((done) => setTimeout(done, 5)); return { ok: true, display: `ran ${name}`, result: `ran ${name}` }; });
  const deps = {
    world: async () => "world",
    rooms: async () => [{ id: "room:main0001", name: "Main", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room],
    listPanes: async () => [pane("pane:andy0001", "Andy"), pane("pane:leo00001", "Leo"), pane("pane:bob00001", "Bob")],
    inspectPane: async () => ({ text: "", state: "UNKNOWN", sessionId: "session:1", tasks: [] } as never),
    roomTool,
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null,
    notifications: { list: async () => [], resolve: async () => true },
    releaseTrain: vi.fn(async () => ""), setNote: vi.fn(async () => {}), ask: vi.fn() as never, withdraw: vi.fn(async () => false),
    allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})),
    paneDoneSince: async () => false,
    listConversation: async () => [message("nous_msg:67c072c3403149328d1889b9", asked)],
    ...overrides
  } as NousToolDeps;
  const send = (ctx: ReturnType<typeof turn>, to: string, text: string, extra: Record<string, unknown> = {}) =>
    createdTools.execute("space_send_to_pane", { room: "Main", panes: [to], text, ...extra }, ctx as never);
  const createdTools = createNousTools(deps);
  return { send, roomTool };
}

describe("duplicate work (operator 5/12)", () => {
  it("case 1: a goal turn never sends the work of the message the operator turn answers, quoted without its id, and alsoTo does not pass it", async () => {
    const f = tools({ operatorTurnMessages: () => ["nous_msg:67c072c3403149328d1889b9"] });
    const goalBrief = `Operator request (nous_msg, 5/12 12:29 WIB, Greek): «${asked}». Build an API auto-acceptor.`;
    expect(await f.send(turn("GOAL"), "Andy", goalBrief)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("the operator's turn running now answers nous_msg:67c072c3") });
    expect(await f.send(turn("GOAL"), "Andy", goalBrief, { alsoTo: true })).toMatchObject({ ok: false, refused: true });
    // The operator turn itself sends it.
    expect((await f.send(turn("OPERATOR", ["nous_msg:67c072c3403149328d1889b9"]), "Leo", "Task: operator message nous_msg:67c072c3403149328d1889b9, build the acceptor.")).ok).toBe(true);
    expect(f.roomTool).toHaveBeenCalledTimes(1);
  });

  it("case 1 without a live operator turn: the quoted words and the cited id are one piece of work", async () => {
    const f = tools();
    expect((await f.send(turn("GOAL"), "Andy", `Operator request: «${asked.toUpperCase()}» build it.`)).ok).toBe(true);
    expect(await f.send(turn("OPERATOR"), "Leo", "Task (Opus). Operator message nous_msg:67c072c3403149328d1889b9: build it."))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Andy got the same work from you") });
  });

  it("two turns sending the same work at once: exactly one pane gets it", async () => {
    const f = tools();
    const text = "Fix apps/api/src/nous/allowances.ts for nous_msg:674f34892ccb49f0a5b73b79.";
    const [first, second] = await Promise.all([f.send(turn("GOAL"), "Andy", text), f.send(turn("INBOX"), "Bob", text)]);
    expect([first.ok, second.ok].sort()).toEqual([false, true]);
    expect(f.roomTool).toHaveBeenCalledTimes(1);
  });

  it("a send that fails releases its claim, and a short id holds the same work as the full id", async () => {
    const f = tools();
    f.roomTool.mockResolvedValueOnce({ ok: false, display: "failed", result: "Pane has no active session." });
    expect((await f.send(turn("GOAL"), "Andy", "Your task: nous_msg:9fcf6cc9 lumora locks.")).ok).toBe(false);
    expect((await f.send(turn("GOAL"), "Bob", "Your task: nous_msg:9fcf6cc9 lumora locks.")).ok).toBe(true);
    expect(await f.send(turn("INBOX"), "Leo", "Operator order nous_msg:9fcf6cc9f2a3409096d7fe2a: remove the lumora locks."))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Bob got the same work") });
  });

  it("case 2: a busy pane's own request (named in its open report) is its own task, never handed to a new pane", () => {
    const facts = { running: true, queued: 0, plans: [], tasks: [], reports: [{ status: "STARTED", summary: "Skroutz/lumora locks removal (nous_msg:9fcf6cc9): reading code" }] };
    expect(busyPaneReason(facts, "Your current task (nous_msg:9fcf6cc9 / fix/skroutz-lumora-locks): two OVERLAP notices.")).toBeNull();
    expect(busyPaneReason(facts, "New task: nous_msg:67c072c3403149328d1889b9 build the acceptor.")).toContain("its turn is running");
    expect(busyPaneReason({ ...facts, reports: [{ status: "DONE", summary: "nous_msg:9fcf6cc9 done" }] }, "Your current task (nous_msg:9fcf6cc9)")).toContain("its turn is running");
  });

  it("case 2: the request mover leaves a request's next step with the pane working on that request", () => {
    const now = Date.parse("2026-12-05T05:19:00Z");
    const queued = { at: "2026-12-05T05:14:03Z" };
    const request = { messageId: "nous_msg:9fcf6cc9f2a3409096d7fe2a" };
    const emma = { label: "Eva/Emma", status: "working", since: null, work: { status: "STARTED", summary: "Skroutz/lumora locks removal (nous_msg:9fcf6cc9): reading code" } };
    expect(waitsBehindBusyPane(emma, queued, now, request)).toBe(false);
    expect(waitsBehindBusyPane({ ...emma, work: { status: "STARTED", summary: "Other work (nous_msg:aaaabbbb)" } }, queued, now, request)).toBe(true);
    expect(waitsBehindBusyPane({ ...emma, work: { status: "DONE", summary: "nous_msg:9fcf6cc9 finished" } }, queued, now, request)).toBe(true);
  });

  it("keys a quote by the operator message only for a long line of the last 2 hours", () => {
    const now = Date.parse("2026-12-05T05:30:00Z");
    const recent = message("nous_msg:67c072c3403149328d1889b9", asked, "2026-12-05T05:28:00Z");
    expect(quotedOperatorKeys(`«Τις αποδοχές των παραγγελιών Skroutz δεν γίνεται να το κάνουμε μέσω API;»`, [recent], now)).toEqual([recent.id]);
    expect(quotedOperatorKeys(`«${asked}»`, [{ ...recent, createdAt: "2026-12-05T03:00:00Z" }], now)).toEqual([]);
    expect(quotedOperatorKeys("Αν ναι φτιαξε το", [recent], now)).toEqual([]);
    expect(quotedOperatorKeys(`«${asked}»`, [{ ...recent, kind: "ANSWER" }], now)).toEqual([]);
  });
  it("7/12: a card answer reaches the pane that raised the card; another card's quoted card text keys nothing", async () => {
    const card = (q: string, a: string) => `[Main · X] My answer to "${q} … (the whole ask is under Details)": ${a}`;
    const iris = message("nous_msg:c83928182ebb464bb5138851", card("Act only you can do, in the browser pane: press Create.", "the teleport does not work!!"));
    const finn = message("nous_msg:8ae5b7de1d16482d86745917", card("Two identity checks (KYC) in your name: Stripe business verification.", "There is a problem: open the browser")
      + "\n(Space did not type it: Not sent: Iris got the same work)");
    expect(quotedOperatorKeys(`Operator's answer to your needs-you (KYC … (the whole ask is under Details)): open the browser`, [iris, finn])).toEqual([]);
    expect(quotedOperatorKeys("Their words: the teleport does not work, fix it", [iris])).toEqual([iris.id]);
    const f = tools({ listConversation: async () => [iris, finn] });
    expect((await f.send(turn("OPERATOR"), "Andy", `Operator order ${iris.id}: fix the teleport.`)).ok).toBe(true);
    const answer = { ...turn("ANSWER"), turnId: "needs-you", answering: true };
    expect((await f.send(answer as never, "Leo", `Operator's answer to your needs-you (Two identity checks (KYC) … (the whole ask is under Details)): ${iris.id} open the browser`)).ok).toBe(true);
    // A real duplicate is still held.
    expect(await f.send(turn("GOAL"), "Bob", `Do ${iris.id}.`)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("got the same work") });
  });

  it("14/12 DestockPlus: a request whose own pane reported done is not sent to another pane again, unless alsoTo", async () => {
    const request = { messageId: "nous_msg:eea57484ed454c6e9d0781f5", summary: "Both listings submitted, URLs on 15/12", pane: "pane:max00001", turnId: "t",
      openedAt: "2026-12-14T06:12:00.000Z", reportedAt: "2026-12-14T06:30:00.000Z", sentAt: "2026-12-14T06:18:00.000Z" };
    const done = vi.fn(async (_owner: string, paneId: string, since: string) => paneId === "pane:max00001" && since === request.sentAt ? "pane:max00001 reported done 06:27 UTC: both listings submitted" : null);
    const f = tools({ listNotes: async () => [{ key: "request-done:open:a", text: JSON.stringify(request), updatedAt: "x" }], paneDoneReport: done });
    const brief = "nous_msg:eea57484ed454c6e9d0781f5: publish the 2 listings and send the URLs.";
    expect(await f.send(turn("INBOX"), "Leo", brief)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("reported done 06:27 UTC: both listings submitted") });
    expect((await f.send(turn("INBOX"), "Leo", brief, { alsoTo: true })).ok).toBe(true);
    // Other work, and nothing done on the request's pane, pass.
    expect((await f.send(turn("INBOX"), "Bob", "nous_msg:aaaabbbbcccc: check the mail.")).ok).toBe(true);
  });
});
