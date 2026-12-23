import { describe, expect, it } from "vitest";
import { renderNousWorld } from "../src/nous/digest.js";
import { createRequestWaitAlerts, NOUS_OPERATOR_WAIT_MS, operatorWaitOf, operatorWaitsFrom, queuedTexts, renderRequestsWaiting, requestScheduleOf, requestWaitLine, waitingRequestsOf, waitsBehindBusyPane,
  type QueuedText, type RequestWaits, type WaitingPane, type WaitingRequest } from "../src/nous/requests-waiting.js";

const now = Date.parse("2026-10-31T04:00:00.000Z");
const owner = "user:operator";
const note = (key: string, value: Record<string, unknown>) => ({ key, text: JSON.stringify(value), updatedAt: "2026-10-31T03:00:00.000Z" });
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

describe("Operator requests waiting (operator 31/10 «Αργείς», «το πολύ 3 λεπτά»)", () => {
  it("never lets a request wait for a busy pane more than 3 minutes", () => {
    expect(NOUS_OPERATOR_WAIT_MS).toBe(180_000);
    const busy: WaitingPane = { label: "Alex/Max", status: "working", since: minutesAgo(30) };
    expect(waitsBehindBusyPane(busy, { at: minutesAgo(3) }, now)).toBe(true);
    expect(waitsBehindBusyPane(busy, { at: minutesAgo(2.9) }, now)).toBe(false);
    expect(waitsBehindBusyPane({ ...busy, status: "waiting" }, { at: minutesAgo(5) }, now)).toBe(true);
    // An idle pane takes its text at its next empty prompt; no text queued means the pane may be working on the request itself.
    expect(waitsBehindBusyPane({ ...busy, status: "idle" }, { at: minutesAgo(5) }, now)).toBe(false);
    expect(waitsBehindBusyPane(busy, null, now)).toBe(false);
    // 30/11: the pane's queued texts all name other requests, so this one is not what waits (Andy worked on it); unnamed or held texts still count.
    const others = { at: minutesAgo(5), schedules: [{ id: "control_schedule:x", text: "Verify nous_msg:e2466f64 and nous_msg:1117b6c0", prompt: "" }] };
    expect(waitsBehindBusyPane(busy, others, now, { messageId: "nous_msg:2c74116f87fb" })).toBe(false);
    expect(waitsBehindBusyPane(busy, others, now, { messageId: "nous_msg:1117b6c0976e" })).toBe(true);
    expect(waitsBehindBusyPane(busy, { ...others, held: true }, now, { messageId: "nous_msg:2c74116f87fb" })).toBe(true);
    expect(waitsBehindBusyPane(busy, { at: minutesAgo(5), schedules: [{ id: "control_schedule:y", text: "HOLD note", prompt: "" }] }, now, { messageId: "nous_msg:2c74116f87fb" })).toBe(true);
  });

  it("finds the oldest text waiting for each pane: Nous's held queue and Space Control's after-turn prompts", () => {
    const schedule = (id: string, paneIds: string[], createdAt: string, extra: Record<string, unknown> = {}) => ({ kind: "schedule", actorId: owner, key: id,
      value: { id, status: "SCHEDULED", condition: "AFTER_TURN", createdAt, command: { actions: [{ kind: "pane", operation: "prompt", text: `text of ${id}`, target: { paneIds } }] }, ...extra } });
    const queued = queuedTexts([
      schedule("control_schedule:a", ["pane:max00001"], minutesAgo(4), { sourceRequestId: "req-1" }),
      schedule("control_schedule:e", ["pane:max00001"], minutesAgo(5)),
      schedule("control_schedule:b", ["pane:max00001"], minutesAgo(9), { status: "COMPLETED" }),
      schedule("control_schedule:c", ["pane:emma0001"], minutesAgo(9), { condition: "AT_TIME" }),
      { kind: "nous_held", actorId: owner, key: "pane:emma0001", value: { status: "HELD", items: [{ heldAt: minutesAgo(6) }, { heldAt: minutesAgo(1) }] } },
      // A held model or configure change is not a queued text (13/11 nous_held:aqAaIJEF5B8q, Felix/Iris): only the text after it counts.
      { kind: "nous_held", actorId: owner, key: "pane:iris0001", value: { status: "HELD", items: [{ heldAt: minutesAgo(40), model: { modelId: "claude-opus-5-5" } }, { heldAt: minutesAgo(2) }] } },
      { kind: "nous_held", actorId: owner, key: "pane:felix001", value: { status: "HELD", items: [{ heldAt: minutesAgo(40), configure: { kind: "configure" } }] } },
      { ...schedule("control_schedule:d", ["pane:emma0001"], minutesAgo(20)), actorId: "user:other" }
    ], owner);
    expect(Object.fromEntries(queued)).toEqual({
      "pane:max00001": { at: minutesAgo(5), schedules: [{ id: "control_schedule:a", text: "text of control_schedule:a\nreq-1", prompt: "text of control_schedule:a" },
        { id: "control_schedule:e", text: "text of control_schedule:e", prompt: "text of control_schedule:e" }] },
      "pane:emma0001": { at: minutesAgo(6), held: true },
      "pane:iris0001": { at: minutesAgo(2), held: true }
    });
  });

  it("advises cancelling only the request's own queued text: a schedule whose text or source carries the request's id (13/11: an unrelated HOLD note was named)", () => {
    const pane: WaitingPane = { label: "Andy/Bruno", status: "working", since: minutesAgo(30) };
    const request = { key: "request-done:open:af4", messageId: "nous_msg:af451f63aa0011223344556677889900", summary: "Ship it", pane: "pane:bruno001", openedAt: minutesAgo(20) };
    const hold = { id: "control_schedule:m2rFytm74rnd", text: "HOLD: the AWS case waits for Jack (nous_msg:0badc0de)" };
    const waitsWith = (queued: QueuedText): RequestWaits => ({ words: () => null, pane: () => pane, queued: () => queued });
    const unrelated = requestWaitLine(request, waitsWith({ at: minutesAgo(5), schedules: [hold] }));
    expect(unrelated).toContain("open a new pane for it now (space_open_panes) and send it there with alsoTo: true. Never wait");
    expect(unrelated).not.toContain("cancel");
    expect(requestScheduleOf(request, { at: minutesAgo(5), schedules: [hold, { id: "control_schedule:own", text: "Do nous_msg:af451f63 now" }] })).toBe("control_schedule:own");
    expect(requestScheduleOf(request, { at: minutesAgo(5), schedules: [hold, { id: "control_schedule:src", text: "Ship\nnous_msg:af451f63aa0011223344556677889900" }] })).toBe("control_schedule:src");
    expect(requestScheduleOf({ messageId: null }, { at: minutesAgo(5), schedules: [hold] })).toBeNull();
    expect(requestScheduleOf(request, null)).toBeNull();
  });

  it("lists every PENDING request still open (any age since 31/10) with the operator's words, age, pane and state, and brings ONE urgent line's text for a request behind a busy pane", () => {
    const notes = [
      note("request-done:open:aaa", { messageId: "nous_msg:emma0001", summary: "Fix the brief hold", pane: "pane:emma0001", turnId: "t1", openedAt: minutesAgo(30), reportedAt: "x" }),
      note("request-done:open:bbb", { messageId: "nous_msg:max00001", summary: "Rename the tab", pane: "pane:max00001", turnId: "t2", openedAt: minutesAgo(10), reportedAt: "x" }),
      note("request-done:open:ccc", { messageId: null, summary: "Check the mail", turnId: "t3", openedAt: minutesAgo(120), reportedAt: "x" }),
      note("request-done:open:ddd", { messageId: null, summary: "Too old", turnId: "t4", openedAt: minutesAgo(49 * 60), reportedAt: "x" }),
      note("request-done:open:eee", { messageId: null, summary: "Closed pane", pane: "pane:gone0001", turnId: "t5", openedAt: minutesAgo(60), reportedAt: "x" }),
      note("request-done:plan:fff", { planId: "clipboard:x" }),
      { key: "request-done:open:bad", text: "not json", updatedAt: "x" }
    ];
    const requests = waitingRequestsOf(notes);
    expect(requests.map((request) => request.summary)).toEqual(["Too old", "Check the mail", "Closed pane", "Fix the brief hold", "Rename the tab"]);
    requests.shift();
    const panes = new Map<string, WaitingPane>([
      ["pane:emma0001", { label: "Alex/Emma", status: "working", since: "2026-10-31T03:10:00.000Z" }],
      ["pane:max00001", { label: "Alex/Max", status: "working", since: "2026-10-31T03:50:00.000Z" }]
    ]);
    // Emma's text has waited 4 minutes behind her turn; Max works on his request with nothing queued.
    const queued = new Map<string, QueuedText>([["pane:emma0001", { at: "2026-10-31T03:56:00.000Z", schedules: [{ id: "control_schedule:a", text: "Κάνε το brief πιο γρήγορο (nous_msg:emma0001)" }] }]]);
    const words = new Map([["nous_msg:emma0001", "Κάνε το brief  πιο γρήγορο"]]);
    const waits: RequestWaits = { words: (id) => words.get(id) ?? null, pane: (id) => panes.get(id) ?? null, queued: (id) => queued.get(id) ?? null };
    expect(renderRequestsWaiting(requests, waits, now).split("\n")).toEqual([
      "## Operator requests waiting (reported PENDING and still open, oldest first: move each one on now; never let one wait for a busy pane more than 3 minutes)",
      "- «Check the mail» · 2 h ago · no owner: send it to a pane now (space_send_to_pane) and report it PENDING with that pane, or close it with its real outcome (space_open_requests close)",
      "- «Closed pane» · 1 h ago · pane:gone0001 is closed or gone",
      "- [nous_msg:emma0001] «Κάνε το brief πιο γρήγορο» · last reported: «Fix the brief hold» · 30 min ago · Alex/Emma working since 03:10 UTC · waits 3+ min behind a busy pane: open a new pane for it now",
      "- [nous_msg:max00001] «Rename the tab» · 10 min ago · Alex/Max working since 03:50 UTC"
    ]);
    expect(requestWaitLine(requests[2]!, waits)).toBe("Operator request [nous_msg:emma0001] «Κάνε το brief πιο γρήγορο» has waited 3+ min behind Alex/Emma (working since 03:10 UTC; "
      + "its text waits since 03:56 UTC): open a new pane for it now (space_open_panes) and send it there with alsoTo: true, then cancel the text queued for Alex/Emma "
      + "(space_execute {\"kind\":\"watch\",\"operation\":\"cancel\",\"id\":\"control_schedule:a\"}). Never wait for a busy agent more than 3 minutes (operator 31/10).");
    expect(renderRequestsWaiting([], waits, now)).toBe("");
  });

  it("goal e803a663: a PENDING request with no pane lists its plan, tickets or release as its owner, else the concrete next act, never only \"no pane\"", () => {
    const waits: RequestWaits = { words: () => null, pane: () => null, queued: () => null };
    const request = (summary: string, extra: Partial<WaitingRequest>): WaitingRequest => ({ key: `request-done:open:${summary}`, messageId: null, summary, openedAt: minutesAgo(10), ...extra });
    const lines = renderRequestsWaiting([request("Plan", { plan: "clipboard:abc" }), request("Ticket", { tickets: ["q-20261204-070000-abcd"] }),
      request("App", { release: "NOUS_ANDROID 0.5.0" }), request("Nobody", {})], waits, now).split("\n").slice(1);
    expect(lines).toEqual(["- «Plan» · 10 min ago · plan clipboard:abc", "- «Ticket» · 10 min ago · waits on q-20261204-070000-abcd",
      "- «App» · 10 min ago · waits on NOUS_ANDROID 0.5.0",
      "- «Nobody» · 10 min ago · no owner: send it to a pane now (space_send_to_pane) and report it PENDING with that pane, or close it with its real outcome (space_open_requests close)"]);
    expect(lines.every((line) => !line.endsWith("no pane named"))).toBe(true);
  });

  it("brings Nous ONE urgent line per request and queued text, again only for a newer text", async () => {
    const lines: Array<{ key: string; line: string }> = [];
    let queuedAt = minutesAgo(2);
    let clock = now;
    const request = { key: "request-done:open:aaa", messageId: "nous_msg:emma0001", summary: "Fix the brief hold", pane: "pane:emma0001", openedAt: minutesAgo(30) };
    const alerts = createRequestWaitAlerts({ notice: async (_owner, key, line) => { lines.push({ key, line }); },
      waits: async () => ({ requests: [request, { ...request, key: "request-done:open:none", pane: undefined }], now: clock, words: () => null,
        pane: () => ({ label: "Alex/Emma", status: "working", since: minutesAgo(40) }), queued: () => ({ at: queuedAt }) }) });
    await alerts(owner);
    expect(lines).toEqual([]);
    clock = now + 60_000;
    await alerts(owner);
    await alerts(owner);
    expect(lines).toEqual([{ key: "request-waits:request-done:open:aaa", line: expect.stringContaining("has waited 3+ min behind Alex/Emma") }]);
    queuedAt = new Date(clock - NOUS_OPERATOR_WAIT_MS - 30_000).toISOString();
    await alerts(owner);
    expect(lines).toHaveLength(2);
  });

  it("moves a request's queued text to a new pane itself after 3 min behind a busy pane (operator 16/11 05:42Z «αμεσως νεο pane»)", async () => {
    const lines: string[] = [];
    const moves: Array<{ pane?: string; id: string; prompt: string }> = [];
    let clock = now;
    let refuse: string | null = null;
    const request = { key: "request-done:open:fg", messageId: "nous_msg:236c7dd4aa", summary: "FutureGrid", pane: "pane:cody0001", openedAt: minutesAgo(30) };
    const schedules = [{ id: "control_schedule:other", text: "HOLD note", prompt: "HOLD note" },
      { id: "control_schedule:fg", text: "Apply to FutureGrid\nnous_msg:236c7dd4aa", prompt: "Apply to FutureGrid" }];
    const alerts = createRequestWaitAlerts({ notice: async (_owner, _key, line) => { lines.push(line); },
      move: async (_owner, entry, schedule) => { moves.push({ pane: entry.pane, id: schedule.id, prompt: schedule.prompt }); return refuse ? { why: refuse } : { to: "Dino/Eva (pane:eva00001)" }; },
      waits: async () => ({ requests: [request], now: clock, words: () => null, pane: () => ({ label: "Dino/Cody", status: "working", since: minutesAgo(40) }),
        queued: () => ({ at: minutesAgo(2), schedules }) }) });
    await alerts(owner);
    expect(moves).toEqual([]);
    expect(lines).toEqual([]);
    clock = now + 60_000;
    await alerts(owner);
    await alerts(owner);
    // Only the request's own text moves: the busy pane keeps its other queued items.
    expect(moves).toEqual([{ pane: "pane:cody0001", id: "control_schedule:fg", prompt: "Apply to FutureGrid" }]);
    expect(lines).toEqual(["Operator request [nous_msg:236c7dd4aa] «FutureGrid» waited 3+ min behind Dino/Cody (working): Space moved its queued text to a new pane, "
      + "Dino/Eva (pane:eva00001), and cancelled it on Dino/Cody. Check that Dino/Eva (pane:eva00001) took it; the request's pane is now Dino/Eva (pane:eva00001)."]);
    // No pane could open: today's urgent line, with why.
    refuse = "Room Dino is capped at 16 active panes. No other room has a free slot.";
    const refused = createRequestWaitAlerts({ notice: async (_owner, _key, line) => { lines.push(line); },
      move: async () => ({ why: refuse! }),
      waits: async () => ({ requests: [request], now: clock, words: () => null, pane: () => ({ label: "Dino/Cody", status: "working", since: minutesAgo(40) }),
        queued: () => ({ at: minutesAgo(2), schedules }) }) });
    await refused(owner);
    expect(lines[1]).toContain("; Space could not move it: Room Dino is capped at 16 active panes. No other room has a free slot.: open a new pane for it now (space_open_panes)");
    expect(lines[1]).toContain("cancel the text queued for Dino/Cody (space_execute {\"kind\":\"watch\",\"operation\":\"cancel\",\"id\":\"control_schedule:fg\"})");
  });

  it("says why a queued text could not move: the move failed, or no schedule names the request", async () => {
    const lines: string[] = [];
    let moves = 0;
    const alertsFor = (schedules: Array<{ id: string; text: string; prompt: string }>) => createRequestWaitAlerts({ notice: async (_owner, _key, line) => { lines.push(line); },
      move: async () => { moves += 1; throw new Error("The pane host did not answer."); },
      waits: async () => ({ requests: [{ key: "request-done:open:fg", messageId: "nous_msg:236c7dd4aa", summary: "FutureGrid", pane: "pane:cody0001", openedAt: minutesAgo(30) }],
        now: now + 60_000, words: () => null, pane: () => ({ label: "Dino/Cody", status: "working", since: minutesAgo(40) }), queued: () => ({ at: minutesAgo(2), schedules }) }) });
    await alertsFor([{ id: "control_schedule:fg", text: "Apply to FutureGrid\nnous_msg:236c7dd4aa", prompt: "Apply to FutureGrid" }])(owner);
    expect(lines[0]).toContain("; Space could not move it: The pane host did not answer.");
    await alertsFor([{ id: "control_schedule:other", text: "HOLD note", prompt: "HOLD note" }])(owner);
    expect(lines[1]).toContain("; Space could not move it: no queued schedule names this request, so its text is not known");
    expect(moves).toBe(1);
  });

  it("sits right after the goals in the world, in the part never cut", () => {
    const text = renderNousWorld({ rooms: [], notifications: [], plans: [], tasks: [], trains: "", decisions: [], notes: [], now: "2026-10-31T04:00:00.000Z",
      goals: "## Goals\n- one", requestsWaiting: "## Operator requests waiting\n- «x»" });
    expect(text.indexOf("## Operator requests waiting")).toBeGreaterThan(text.indexOf("## Goals"));
    expect(text.indexOf("## Operator requests waiting")).toBeLessThan(text.indexOf("## Rooms and panes"));
  });
});

describe("queue 3/12 REVIEW: a request waits on the operator's card or decision its summary names", () => {
  const waits = operatorWaitsFrom(
    [{ id: "notification:d798e5ef3be345fab5a8297c", payload: { files: [{ artifactId: "artifact:CARDfile0001", name: "x.md" }] } }],
    [{ id: "nous_decision:11a554c2a18e4757bf24f769", refs: { notificationId: "notification:a3f4191b06ed42e988c0f90a", files: ["artifact:LM1EY5ByelrZ"] } }]);
  it("by full id, 8+ hex short id or a file the card shows; never by an unrelated id", () => {
    expect(operatorWaitOf("NBG 161234 check not done: waits on operator card d798e5ef (unlock or statement). Not Done.", waits)).toBe("notification:d798e5ef3be345fab5a8297c");
    expect(operatorWaitOf("Waits on notification:d798e5ef3be345fab5a8297c.", waits)).toBe("notification:d798e5ef3be345fab5a8297c");
    expect(operatorWaitOf("HeyGen email v2 written, artifact:LM1EY5ByelrZ shared in the Nous app; not sent, waits on the operator", waits)).toBe("nous_decision:11a554c2a18e4757bf24f769");
    expect(operatorWaitOf("Decision 11a554c2 is with the operator", waits)).toBe("nous_decision:11a554c2a18e4757bf24f769");
    expect(operatorWaitOf("Google chooser: APK 0.1.22 published; ticket q-20261130-081255-19b5, commit 2b2d0d9010", waits)).toBeNull();
    // Answered (no longer listed): the request is Nous's again.
    expect(operatorWaitOf("waits on operator card d798e5ef", [])).toBeNull();
  });
});
