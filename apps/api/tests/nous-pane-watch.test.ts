import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { InMemoryNousPaneChecksRepository } from "@space/db";
import { boundTaskClaim, createNousPaneWatch, paneCheckedText, phoneTestWaitClaim, waitsLaterClaim, waitsOnOperatorClaim, waitsWithoutPaneClaim, paneRoundLine, paneVerdictHint, paneWatchEntries, paneWatchOverview, renderPanesNotChecked } from "../src/nous/pane-watch.js";
import { benchmarkClaim, quotaClaim } from "../src/nous/pane-later-holds.js";
import { renderNousWorld } from "../src/nous/digest.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { paneProgressSchema } from "../src/pane-reports.js";

// Nous's pane watch (plan clipboard:MAongwnxq9Ro).
const owner = "user:operator";
const now = Date.parse("2026-10-17T16:00:00.000Z");
const room = (id: string, name: string, kind = "WORKSPACE") => ({ id, name, kind, ownerUserId: owner, archivedAt: null }) as unknown as Room;
const pane = (id: string, name: string, extra: Partial<Pane> = {}) => ({ id, roomId: "room:bruno0001", paneName: name, title: name, mode: "TERMINAL", isClosed: false, ...extra }) as unknown as Pane;
const bruno = room("room:bruno0001", "Bruno");
const proof = room("room:proof0001", "Agent Proof", "AGENT_PROOF");
const andy = pane("pane:andy0001", "Andy");
const bob = pane("pane:bob00001", "Bob");
const cody = pane("pane:cody0001", "Cody");
const dana = pane("pane:dana0001", "Dana");
const sample = (panes: Pane[], activity: Record<string, string>) => ({ data: panes, activity, details: {}, sampledAt: new Date(now).toISOString() }) as never;
const clock = (iso: string) => iso.slice(11, 16);
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

describe("Nous's pane watch", () => {
  it("is due when never checked, after 30 minutes (60 while working) or at its next check; proof rooms and closed panes are left out", () => {
    const entries = paneWatchEntries([
      { room: bruno, sample: sample([andy, bob, cody, dana, pane("pane:gone0001", "Gone", { isClosed: true })], { "pane:bob00001": "working", "pane:cody0001": "idle", "pane:dana0001": "waiting" }) },
      { room: proof, sample: sample([pane("pane:test0001", "Test")], {}) },
      { room: room("room:dark0001", "Dark"), sample: null }
    ], [
      { paneId: bob.id, roomId: bruno.id, checkedAt: minutesAgo(45), verdict: "OK_WORKING", note: null, nextCheckAt: null },
      { paneId: cody.id, roomId: bruno.id, checkedAt: minutesAgo(45), verdict: null, note: null, nextCheckAt: null },
      { paneId: dana.id, roomId: bruno.id, checkedAt: minutesAgo(45), verdict: "WAITING_DATE", note: "Visa on 20 Oct", nextCheckAt: minutesAgo(-120) }
    ], now);
    expect(entries.map((entry) => [entry.pane.paneName, entry.overdue])).toEqual([["Andy", true], ["Bob", false], ["Cody", true], ["Dana", false]]);
    expect(paneCheckedText(entries[1], clock)).toBe("checked 15:15 (ok working)");
    expect(paneCheckedText(entries[0], clock)).toBe("never checked");
    expect(renderPanesNotChecked(entries, clock).split("\n")).toEqual([
      "## Panes not checked (never checked or due: read each, then record it with space_pane_checked)",
      "- Bruno/Andy · never checked",
      "- Bruno/Cody · idle · checked 15:15, due 15:45"
    ]);
    expect(paneRoundLine(entries)).toBe("Pane round due: 2 panes overdue (Bruno/Andy, Bruno/Cody).");
    expect(paneRoundLine(entries.filter((entry) => !entry.overdue))).toBeNull();
    // Every overdue pane is named (until 31/10 the first 10 and "…").
    const many = Array.from({ length: 12 }, () => entries[0]!);
    expect(paneRoundLine(many)).toBe(`Pane round due: 12 panes overdue (${Array(12).fill("Bruno/Andy").join(", ")}).`);
    expect(paneWatchOverview(entries)[3]).toMatchObject({ pane: "Dana", room: "Bruno", verdict: "WAITING_DATE", note: "Visa on 20 Oct", overdue: false });
    const world = renderNousWorld({ rooms: [{ room: bruno, sample: sample([andy], {}) }], notifications: [], plans: [], tasks: [], trains: "", decisions: [], notes: [],
      now: new Date(now).toISOString(), paneChecked: () => "checked 15:15 (ok working)", panesNotChecked: "## Panes not checked\n- Bruno/Andy · never checked" });
    expect(world).toContain("- Andy · shell (no AI CLI: read it, never send to it) · checked 15:15 (ok working)");
    expect(world).toContain("## Panes not checked\n- Bruno/Andy · never checked");
  });

  it("records every read and the verdicts Nous gives, only on the owner's panes", async () => {
    const repository = new InMemoryNousPaneChecksRepository();
    const watch = createNousPaneWatch({ repository, now: () => now });
    const roomTool = vi.fn(async () => ({ ok: true, display: "Read Andy's screen", result: "screen" }));
    const tools = createNousTools({ paneWatch: watch, roomTool, rooms: async (who: string) => who === owner ? [bruno] : [], listPanes: async () => [andy, bob] } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:w1", callId: "toolu_w", traceId: "trace:w" };

    await tools.execute("space_read_pane", { room: "Bruno", pane: "Andy" }, ctx);
    await tools.execute("space_inspect", { room: "Bruno", arguments: { section: "CONTENT", paneId: bob.id } }, ctx);
    await tools.execute("space_inspect", { room: "Bruno", arguments: { section: "CONTENT", paneId: "pane:other001" } }, ctx);
    expect((await repository.list(owner)).map((check) => [check.paneId, check.checkedAt, check.verdict]).sort())
      .toEqual([[andy.id, new Date(now).toISOString(), null], [bob.id, new Date(now).toISOString(), null]]);

    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Andy", verdict: "OPERATOR_TEST", note: "The operator's login test" }, ctx))
      .toMatchObject({ ok: true, display: "Checked Andy in Bruno: operator test" });
    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Bob", verdict: "WAITING_DATE" }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringMatching(/^WAITING_DATE needs nextCheckInMinutes:/) });
    await tools.execute("space_pane_checked", { room: "Bruno", pane: "Bob", verdict: "WAITING_DATE", nextCheckInMinutes: 50 }, ctx);
    const checks = new Map((await repository.list(owner)).map((check) => [check.paneId, check]));
    expect(checks.get(andy.id)).toMatchObject({ verdict: "OPERATOR_TEST", note: "The operator's login test", nextCheckAt: null });
    expect(checks.get(bob.id)).toMatchObject({ verdict: "WAITING_DATE", nextCheckAt: new Date(now + 50 * 60_000).toISOString() });
    // KEEP_OPEN (standing orders 2026-10-21): a finished pane Nous keeps open says why; with no next check it looks again in 30 minutes
    // (2026-11-06 REVIEW: 10 of 18 failed checks were KEEP_OPEN without nextCheckInMinutes).
    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Bob", verdict: "KEEP_OPEN", note: "Runs its own nightly import at 02:00" }, ctx))
      .toMatchObject({ ok: true, result: `Recorded; next check ${new Date(now + 30 * 60_000).toISOString()}.` });
    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Bob", verdict: "KEEP_OPEN", note: "Runs its own nightly import at 02:00", nextCheckInMinutes: 55 }, ctx))
      .toMatchObject({ ok: true, display: "Checked Bob in Bruno: keep open" });
    const kept = (await repository.list(owner)).find((check) => check.paneId === bob.id);
    expect(kept).toMatchObject({ verdict: "KEEP_OPEN", note: "Runs its own nightly import at 02:00", nextCheckAt: new Date(now + 55 * 60_000).toISOString() });
    expect(paneCheckedText({ room: bruno, pane: bob, state: "done", check: kept!, dueAt: kept!.nextCheckAt!, overdue: false }, clock)).toBe("checked 16:00 (keep open), keep open");
    // Operator 21/12: a wait for someone else with no date is recorded with no minutes and looks again as KEEP_OPEN does.
    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Bob", verdict: "WAITING_OTHER", note: "Waits for the vendor's reply" }, ctx))
      .toMatchObject({ ok: true, display: "Checked Bob in Bruno: waiting other", result: `Recorded; next check ${new Date(now + 30 * 60_000).toISOString()}.` });
    // A later read keeps the verdict and moves only the time.
    await watch.read(owner, bruno.id, andy.id);
    expect((await repository.list(owner)).find((check) => check.paneId === andy.id)).toMatchObject({ verdict: "OPERATOR_TEST" });
    // The operator's own pane is closed only while "Close your own panes too" is on (2026-10-24, on by default).
    let mayClose = false;
    const closer = createNousTools({ paneWatch: watch, roomTool, rooms: async () => [bruno], listPanes: async () => [andy, bob], closeOperatorPanes: async () => mayClose } as unknown as NousToolDeps);
    expect(await closer.execute("space_close_pane", { room: "Bruno", panes: ["Andy"] }, ctx)).toMatchObject({ ok: false, display: "The operator's own pane stays open" });
    expect(roomTool).not.toHaveBeenCalledWith("close_pane", expect.anything(), expect.anything());
    mayClose = true;
    expect((await closer.execute("space_close_pane", { room: "Bruno", panes: ["Andy"] }, ctx)).ok).toBe(true);
    expect(roomTool).toHaveBeenCalledWith("close_pane", { panes: [andy.id] }, expect.anything());
    expect((await tools.execute("space_pane_checked", { room: "Bruno", pane: "Andy", verdict: "OK_WORKING" }, { ...ctx, owner: "user:other" })).ok).toBe(false);
    expect((await tools.execute("space_pane_checked", { room: "Bruno", pane: "Andy", verdict: "FINE" }, ctx)).ok).toBe(false);
  });

  it("checks a pane named in a room that holds it closed twice where exactly one other room has it open; several open: its newest closed, or the error (13/11 review)", async () => {
    const repository = new InMemoryNousPaneChecksRepository();
    const cleo = room("room:cleo00001", "Cleo");
    const dino = room("room:dino00001", "Dino");
    const max = pane("pane:max00001", "Max", { roomId: cleo.id });
    const closedTwice = ["pane:max00002", "pane:max00003", "pane:eve00003", "pane:eve00004"].map((id) => pane(id, id.includes("max") ? "Max" : "Eve", { isClosed: true, updatedAt: id === "pane:eve00003" ? "2026-11-13T02:40:00.000Z" : "2026-11-13T02:50:00.000Z" }));
    const panes: Record<string, Pane[]> = { [bruno.id]: [andy, ...closedTwice], [cleo.id]: [max, pane("pane:eve00001", "Eve", { roomId: cleo.id }), pane("pane:ola00001", "Ola", { roomId: cleo.id })],
      [dino.id]: [pane("pane:eve00002", "Eve", { roomId: dino.id }), pane("pane:ola00002", "Ola", { roomId: dino.id })] };
    const tools = createNousTools({ paneWatch: createNousPaneWatch({ repository, now: () => now }), inspectPane: async () => null, rooms: async () => [bruno, cleo, dino],
      listPanes: async (roomId: string) => panes[roomId] ?? [] } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:w2", callId: "toolu_w2", traceId: "trace:w2" };
    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Max", verdict: "OPERATOR_TEST", note: "Login test" }, ctx))
      .toMatchObject({ ok: true, result: expect.stringContaining('(No open pane "Max" in Bruno: checked Max in Cleo; name that room next time.)') });
    expect(await repository.list(owner)).toMatchObject([{ paneId: max.id, roomId: cleo.id, verdict: "OPERATOR_TEST" }]);
    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Ola", verdict: "OPERATOR_TEST", note: "Login test" }, ctx))
      .toMatchObject({ ok: false, result: expect.stringContaining('"Ola" is open in Cleo (pane:ola00001), Dino (pane:ola00002)') });
    // 13/11 Eva/Bob 02:57: several open elsewhere and several closed in the named room record on its newest closed (R28-1), never an open one.
    expect(await tools.execute("space_pane_checked", { room: "Bruno", pane: "Eve", verdict: "OPERATOR_TEST", note: "Login test" }, ctx))
      .toMatchObject({ ok: true, result: expect.stringContaining('(Eve is closed (pane:eve00004); the room\'s older closed "Eve": pane:eve00003.)') });
    expect((await repository.list(owner)).find((check) => check.paneId === "pane:eve00004")).toMatchObject({ roomId: bruno.id, verdict: "OPERATOR_TEST" });
  });

  it("operator 8/11 20:04 BKK: KEEP_OPEN because the pane waits for the operator needs their Needs you card or an open decision on it", async () => {
    expect(waitsOnOperatorClaim("Cloud Identity: waits on the operator's SMS code")).not.toBeNull();
    expect(waitsOnOperatorClaim("Waits for the promote")).toBeNull();
    // Score 15/11: Nous's own wordings for the 6-scope grant wait (nous_msg:549e67fc) left the wait inside the request's time to Done.
    for (const text of ["hz proof waits on the owner's 6-scope grant (card 1e51466c)", "Full access still needs the owner’s 6-scope step-up", "Step 7 waits on operator decision fbe31df2"])
      expect(waitsOnOperatorClaim(text)).toBe(text);
    for (const text of ["Kept with him, the owner, because he wrote it", "The fix needs the owner field", "Nothing waits on the owner's grant now"]) expect(waitsOnOperatorClaim(text)).toBeNull();
    // Operator 4/12, 5/12: a phone/APK test is Nous's own on the lab VM, never the operator's wait; a phone test that ran is no wait at all.
    for (const text of ["APK 1.4.2 built and open until the phone test", "Waiting for the phone test of the new APK", "Stays open: pending your test of the APK on the phone",
      "Phone test still pending", "Κρατάω το αίτημα ανοιχτό μέχρι τη δοκιμή στο κινητό", "Περιμένει τη δοκιμή σου στο κινητό", "Η δοκιμή στο κινητό εκκρεμεί"])
      expect([waitsOnOperatorClaim(text), phoneTestWaitClaim(text)]).toEqual([null, text]);
    // Worded as the operator's wait too: callers read the test first (requests.ts, request-done, the pane verdict, the answer line).
    for (const text of ["Still waiting for the operator's test", "Waits for your Teleport test"]) expect(phoneTestWaitClaim(text)).toBe(text);
    for (const text of ["Phone test passed on the Pixel", "Η δοκιμή στο κινητό πέρασε", "Nothing waits for the phone test now", "Ran the emulator test on a phone image"])
      expect(phoneTestWaitClaim(text)).toBeNull();
    // Eva/Andy 16/11 08:41 BKK: a done report quoting the screen label ΣΕ ΠΕΡΙΜΕΝΟΥΝ unquoted was refused; labels in capitals or `code` are no claim.
    for (const text of ["Done: η ομάδα ΣΕ ΠΕΡΙΜΕΝΟΥΝ του Inbox δείχνει πλέον 0 κάρτες.", "The WAITING FOR YOU group is gone from the board.", "Renamed `waits for you` to Inbox."])
      expect(waitsOnOperatorClaim(text)).toBeNull();
    for (const text of ["Done, αλλά περιμένω τον χειριστή για το promote.", "The ΣΕ ΠΕΡΙΜΕΝΟΥΝ fix is live; step 3 is waiting for the operator."]) expect(waitsOnOperatorClaim(text)).not.toBeNull();
    expect(paneProgressSchema.safeParse({ status: "done", left: [], summary: "Η ομάδα ΣΕ ΠΕΡΙΜΕΝΟΥΝ του Inbox άδειασε (ticket q-1)." }).success).toBe(true);
    expect(paneProgressSchema.safeParse({ status: "done", left: [], summary: "Έτοιμο, περιμένει εσένα η υπογραφή." }).success).toBe(false);
    const repository = new InMemoryNousPaneChecksRepository();
    let cards: unknown[] = [];
    let decisions: unknown[] = [];
    let items: unknown[] = [];
    const tools = createNousTools({ paneWatch: createNousPaneWatch({ repository, now: () => now }), rooms: async () => [bruno], listPanes: async () => [andy, bob],
      paneNeeds: async () => cards, decisions: async (_who: string, _limit?: number, statuses?: string[]) => statuses?.includes("OPEN") ? decisions : [], copilots: { items: async () => items } } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:w2", callId: "toolu_k", traceId: "trace:k" };
    const keep = (note: string) => tools.execute("space_pane_checked", { room: "Bruno", pane: "Andy", verdict: "KEEP_OPEN", note }, ctx);
    expect(await keep("Iris: το πλάνο Cloud Identity περιμένει δικές σου ενέργειες")).toMatchObject({ ok: true,
      result: expect.stringMatching(/From your memory:[\s\S]*Raise the card first \(space_notify_operator\) or give another reason\./) });
    expect(await repository.list(owner)).toEqual([expect.objectContaining({ paneId: andy.id, verdict: "KEEP_OPEN" })]); // the verdict is recorded; the note rides on its result
    // Another pane's card or decision does not count; this pane's does; another reason needs none.
    cards = [{ id: "notif:1", paneId: bob.id }];
    decisions = [{ id: "nous_decision:1", status: "OPEN", refs: { paneId: bob.id } }];
    expect((await keep("Waits for the operator's SMS code")).result).toContain("From your memory:");
    expect(await keep("Runs its own nightly import at 02:00")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    decisions = [{ id: "nous_decision:2", status: "OPEN", refs: { paneId: andy.id } }];
    expect(await keep("Waits for the operator's SMS code")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    decisions = [];
    cards = [{ id: "notif:2", paneId: andy.id }];
    expect(await keep("Η Iris σε περιμένει για τον κωδικό SMS")).toMatchObject({ ok: true, display: "Checked Andy in Bruno: keep open" });
    // Operator 3/12 («δεν μου εχει ερθει κανενα need you»): WAITING_OPERATOR itself needs the card, whatever its note says.
    const waiting = () => tools.execute("space_pane_checked", { room: "Bruno", pane: "Andy", verdict: "WAITING_OPERATOR", note: "its last answer asks a question" }, ctx);
    expect(await waiting()).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    cards = [];
    expect(await waiting()).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*Raise the card first \(space_notify_operator\)/) });
    // Step log 4-5/12 (~20 holds, e.g. 58d227c2): an OPEN decision or card raised with no pane counts when the note names its id.
    const named = (note: string) => tools.execute("space_pane_checked", { room: "Bruno", pane: "Andy", verdict: "WAITING_OPERATOR", note }, ctx);
    decisions = [{ id: "nous_decision:58d227c2aa11bb22cc33dd44", status: "OPEN", refs: {} }];
    expect(await named("Waits on operator yes for nous_decision:58d227c2 (27 directories)")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    expect((await named("Waits on the operator's SMS code")).result).toContain("From your memory:");
    decisions = [];
    cards = [{ id: "notification:70f491cf0011223344556677", paneId: null }];
    expect(await named("Waits on notification:70f491cf (legal name)")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    // Step log 7/12 03:23Z (Eva/Cody): the refusal names the room's pane-less card, so Nous cites its id rather than raising a twin or changing the verdict.
    cards = [{ id: "notification:60466c61aa", title: "Meta apps", paneId: null, roomId: bruno.id }, { id: "notification:other", title: "Elsewhere", paneId: null, roomId: "room:x" }];
    const hinted = await named("Waits on the operator making the apps");
    expect(hinted).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*If it waits on notification:60466c61aa \("Meta apps"\), name that id in the note\./) });
    expect(hinted.result).not.toContain("notification:other");
    cards = [];
    expect((await named("Waits on nous_decision:58d227c2, answered already")).result).toContain("From your memory:");
    // Operator 8/12: an Engineer NEEDS_DECISION project shows only in its pane, so WAITING_OPERATOR needs Nous's decision on it; another copilot's item still counts.
    items = [{ copilot: "ENGINEER", kind: "NEEDS_DECISION", id: "engproj:4zQ8JNqvghIg", paneId: andy.id }];
    expect(await waiting()).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*needs your space_ask_operator naming it/) });
    decisions = [{ id: "nous_decision:aa11bb22cc33dd44ee55ff66", status: "OPEN", refs: { paneId: andy.id } }];
    expect(await waiting()).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    decisions = [];
    items = [{ copilot: "MAIL", kind: "REVIEW", id: "mailrev:abc", paneId: bob.id }];
    expect((await waiting()).result).toContain("From your memory:");
    items = [{ copilot: "MAIL", kind: "REVIEW", id: "mailrev:abc", paneId: andy.id }];
    expect(await waiting()).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
  });

  it("lessons-pane-pileup 27/11: a work pane is not kept open for a promote or a third party's reply; its own work or another pane type still is", async () => {
    for (const text of ["Waits for the promote", "Done; waiting on the operator's promote to stable", "Pending the reply from Hetzner support",
      "Περιμένει τον προμηθευτή να απαντήσει", "Waits on a third-party API key"]) expect(waitsWithoutPaneClaim(text), text).not.toBeNull();
    // Operator 3/12: a look over an hour away goes into a task bound to the pane, which reopens it.
    expect(waitsLaterClaim({ note: "Daily run at 13:20", nextCheckInMinutes: 360 })).toBe("Daily run at 13:20");
    expect(waitsLaterClaim({ note: "Waits for its build to finish", nextCheckInMinutes: 45 })).toBeNull();
    expect(waitsLaterClaim({ nextCheckInMinutes: 120 })).toBe("a look in 120 min");
    for (const text of ["Runs its own nightly import at 02:00", "Nothing waits on the promote now", "Writes the promotion banner", "Waits for its build to finish"])
      expect(waitsWithoutPaneClaim(text)).toBeNull();
    const repository = new InMemoryNousPaneChecksRepository();
    const mail = pane("pane:mail0001", "Mia", { mode: "FREELANCE_COPILOT" });
    const tools = createNousTools({ paneWatch: createNousPaneWatch({ repository, now: () => now }), rooms: async () => [bruno], listPanes: async () => [andy, mail] } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:w3", callId: "toolu_p", traceId: "trace:p" };
    const check = (name: string, verdict: string, note: string, nextCheckInMinutes = 45) => tools.execute("space_pane_checked", { room: "Bruno", pane: name, verdict, note, nextCheckInMinutes }, ctx);
    expect(await check("Andy", "KEEP_OPEN", "Waits for the promote")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*Send it exactly "save to memory" and close it/) });
    expect(await check("Andy", "WAITING_DATE", "Pending the reply from Hetzner support")).toMatchObject({ ok: true, result: expect.stringContaining("From your memory:") });
    expect(await repository.list(owner)).toEqual([expect.objectContaining({ paneId: andy.id, verdict: "WAITING_DATE" })]); // the verdict is recorded; the note rides on its result
    expect(await check("Andy", "KEEP_OPEN", "Runs its own nightly import at 02:00")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    // Operator 3/12: the same work two hours away is a task bound to the pane; only another pane type waits open.
    expect(await check("Andy", "KEEP_OPEN", "Runs its own nightly import at 02:00", 120)).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*space_task_add/) });
    expect(await check("Mia", "KEEP_OPEN", "Pending the reply from the client")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
  });

  it("4/12 nous_goal:27387eef: a load-benchmark pane that never reported finished work is kept open; one that did still saves and closes", async () => {
    expect(benchmarkClaim("The operator's 200+ pane load benchmark: nothing to save")).not.toBeNull();
    expect(benchmarkClaim("Not a benchmark pane")).toBeNull();
    const repository = new InMemoryNousPaneChecksRepository();
    let last: { status: string } | null = null;
    const tools = createNousTools({ paneWatch: createNousPaneWatch({ repository, now: () => now }), rooms: async () => [bruno], listPanes: async () => [andy],
      paneLastReport: async () => last } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:w5", callId: "toolu_b", traceId: "trace:b" };
    const keep = (note: string) => tools.execute("space_pane_checked", { room: "Bruno", pane: "Andy", verdict: "KEEP_OPEN", note, nextCheckInMinutes: 1440 }, ctx);
    expect(await keep("Load benchmark pane, idle until the benchmark ends")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    expect(await keep("Runs again tomorrow")).toMatchObject({ ok: true, result: expect.stringContaining("From your memory:") });
    last = { status: "WAITING" };
    expect(await keep("Load benchmark pane, idle until the benchmark ends")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    last = { status: "DONE" };
    expect(await keep("Load benchmark pane, idle until the benchmark ends")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*"save to memory"/) });
  });

  it("queue 3/12 REVIEW idle-panes: a finished work pane is kept for its bound task only while that task runs within the hour", async () => {
    expect(boundTaskClaim("Bound to a scheduled task (Vodafone SMS); closes after its turn runs, memory save already verified.")).toBe("Bound to a scheduled task (Vodafone SMS);");
    expect(boundTaskClaim("Runs its own nightly import at 02:00")).toBeNull();
    expect(boundTaskClaim("Multitasking is not a word here")).toBeNull();
    const repository = new InMemoryNousPaneChecksRepository();
    let tasks: unknown[] = [];
    const tools = createNousTools({ paneWatch: createNousPaneWatch({ repository, now: () => now }), rooms: async () => [bruno], listPanes: async () => [andy],
      tasks: { list: async () => tasks } } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:w4", callId: "toolu_t", traceId: "trace:t" };
    const check = (verdict: string) => tools.execute("space_pane_checked", { room: "Bruno", pane: "Andy", verdict, note: "Bound to a scheduled task (Vodafone SMS); closes after its turn runs", nextCheckInMinutes: 38 }, ctx);
    // Bruno/Bob 4/12: its recurring task runs tomorrow, so the note keeps nothing open.
    const task = (nextRunAt: number) => [{ id: "task:mXgIGFENjVTx", title: "My Vodafone", paneId: andy.id, status: "OPEN", schedule: { kind: "ONCE", nextRunAt: new Date(nextRunAt).toISOString(), lastRunAt: null } }];
    tasks = task(Date.now() + 20 * 3_600_000); // dueTasks reads the real clock
    for (const verdict of ["WAITING_DATE", "KEEP_OPEN"]) expect(await check(verdict)).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*the scheduler reopens a closed pane when its task falls due/) });
    // Bruno/Nik 4/12: its ONCE task fell due 02:30 and never typed; at 06:30 waiting will not run it, so the pane is fixed instead (the pane still is not closed under it, 13/11 MSfS).
    tasks = task(Date.now() - 4 * 3_600_000);
    for (const verdict of ["WAITING_DATE", "KEEP_OPEN"]) expect(await check(verdict)).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*still untyped[\s\S]*space_clear_pane_draft[\s\S]*space_restart_pane/) });
    expect(await repository.list(owner)).toEqual([expect.objectContaining({ paneId: andy.id, verdict: "KEEP_OPEN" })]); // the verdict is recorded; the note rides on its result
    // Its task due in 20 minutes holds it (closing would only reopen it).
    tasks = [{ ...tasks[0] as object, schedule: { kind: "DAILY", nextRunAt: new Date(Date.now() + 20 * 60_000).toISOString(), lastRunAt: null } }];
    expect(await check("WAITING_DATE")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
  });

  it("queue 3/12 REVIEW idle-panes: a finished pane is not kept for a quota it did not stop on, and a verified save closes now", async () => {
    for (const note of ["Finished. Awaits save-to-memory & close when Claude Max has room", "task done; Claude Max has no room until 3/12 09:00", "Work done; save+close after Claude reset", "Περιμένει την ποσόστωση του Codex"])
      expect(quotaClaim(note), note).not.toBeNull();
    for (const note of ["Runs its own build; tests still going", "Waits for the password reset mail", "Not a quota wait: it builds the release"]) expect(quotaClaim(note), note).toBeNull();
    const repository = new InMemoryNousPaneChecksRepository();
    let waits: Array<{ paneId: string; handedOver?: boolean }> = [];
    let saved = new Set<string>();
    const tools = createNousTools({ paneWatch: createNousPaneWatch({ repository, now: () => now }), rooms: async () => [bruno], listPanes: async () => [andy],
      tasks: { list: async () => [] }, quotaWaits: async () => waits, closeouts: { savedUnprompted: async () => saved } } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:w4", callId: "toolu_q", traceId: "trace:q" };
    const check = (verdict: string, note: string) => tools.execute("space_pane_checked", { room: "Bruno", pane: "Andy", verdict, note, nextCheckInMinutes: 30 }, ctx);
    expect(await check("BLOCKED", "Task done; Claude Max has no room until 09:00")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*did not stop on a usage limit[\s\S]*send it exactly "save to memory"/) });
    saved = new Set([andy.id]);
    expect(await check("KEEP_OPEN", "Finished. Awaits close when Claude Max has room")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*its memory save is verified: close it now/) });
    expect(await check("KEEP_OPEN", "Bound to the ΓΕΜΗ task")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*Its memory save is verified: close it now/) });
    expect(await repository.list(owner)).toEqual([expect.objectContaining({ paneId: andy.id, verdict: "KEEP_OPEN" })]); // the verdict is recorded; the note rides on its result
    // A pane stopped on its usage limit waits for its reset; one Space handed over is closed by quota-handover.
    waits = [{ paneId: andy.id }];
    expect((await check("BLOCKED", "Stopped on its usage limit until the Claude reset")).ok).toBe(true);
  });

  it("counts only a working report as a check: a finished, waiting or asking pane stays due until Nous reads it (operator 30/11 nous_msg:34afa01f)", async () => {
    const repository = new InMemoryNousPaneChecksRepository();
    let at = now - 40 * 60_000;
    const watch = createNousPaneWatch({ repository, now: () => at });
    await watch.read(owner, bruno.id, andy.id);
    await watch.checked(owner, bruno, bob, { room: "Bruno", pane: "Bob", verdict: "OK_WORKING" });
    at = now - 5 * 60_000;
    await watch.reported(owner, bruno.id, andy.id, "WAITING");
    await watch.reported(owner, bruno.id, bob.id, "DONE");
    await watch.reported(owner, bruno.id, cody.id, "TURN_END");
    await watch.reported(owner, bruno.id, dana.id, "PROGRESS");
    const due = () => repository.list(owner).then((checks) => paneWatchEntries([{ room: bruno, sample: sample([andy, bob, cody, dana], { "pane:bob00001": "idle" }) }], checks, now)
      .filter((entry) => entry.overdue).map((entry) => entry.pane.paneName));
    expect(await due()).toEqual(["Andy", "Bob", "Cody"]);
    expect((await repository.list(owner)).find((check) => check.paneId === bob.id)).toMatchObject({ verdict: null, checkedAt: new Date(now - 40 * 60_000).toISOString() });
    at = now;
    await watch.read(owner, bruno.id, andy.id);
    expect(await due()).toEqual(["Bob", "Cody"]);
  });
});

describe("paneVerdictHint (queue 5/12 REVIEW: repeated 'is not working' refusals)", () => {
  const opened = { createdAt: new Date(now - 10 * 60_000).toISOString() };
  it("names the OK_WORKING space_pane_checked refuses on an idle unused or finished CLI pane", () => {
    expect(paneVerdictHint(pane("p1", "Max", opened), "idle", undefined, now)).toMatch(/^no work since it opened: OK_WORKING is refused/);
    expect(paneVerdictHint(pane("p1", "Max", opened), "done", { status: "DONE" }, now)).toMatch(/^finished: OK_WORKING is refused/);
    expect(paneVerdictHint(pane("p1", "Max", opened), "waiting", { status: "FAILED" }, now)).toMatch(/^finished/);
  });
  it("stays silent where the guard lets OK_WORKING through", () => {
    expect(paneVerdictHint(pane("p1", "Max", opened), "working", { status: "DONE" }, now)).toBeNull();
    expect(paneVerdictHint(pane("p1", "Max", { createdAt: new Date(now - 60_000).toISOString() }), "idle", undefined, now)).toBeNull();
    expect(paneVerdictHint(pane("p1", "Max", opened), "idle", { status: "TURN_END" }, now)).toBeNull();
    expect(paneVerdictHint(pane("p1", "Max", { ...opened, mode: "MAIL_COPILOT" }), "idle", undefined, now)).toBeNull();
  });
  it("names the operator's pane the save guard keeps instead of 'save and close it' (4-5/12: 37 operator-pane save refusals)", () => {
    const why = "the operator prompted it last";
    expect(paneVerdictHint(pane("p1", "Kate", opened), "done", { status: "DONE" }, now, why)).toBe(`the operator works there now (${why}): "save to memory" and close are refused until they stop; look again then`);
    expect(paneVerdictHint(pane("p1", "Kate", opened), "idle", { status: "TURN_END" }, now, why)).toMatch(/^the operator works there now/);
    expect(paneVerdictHint(pane("p1", "Kate", opened), "working", { status: "DONE" }, now, why)).toBeNull();
    expect(paneVerdictHint(pane("p1", "Kate", opened), "done", { status: "DONE" }, now, null)).toMatch(/^finished/);
  });
});
