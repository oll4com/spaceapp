import { describe, expect, it, vi } from "vitest";
import { holdCodeOf, withHoldCode, type NousDecision, type NousHoldCode, type Pane, type Room } from "@space/contracts";
import { InMemoryControlRepository } from "@space/db";
import { APPROVAL_REUSE_MS, approvedRerunOutcome, createApprovedPaneDelivery, createApprovedRedeliver, deliverApprovedAnswer, undeliveredPaneApproval, type ApprovedAnswerDeps,
  type ApprovedPaneWiring } from "../src/nous/approved-pane-delivery.js";
import { createHeldDispatch, type HeldDelivery } from "../src/nous/held-dispatch.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { roomPromptFingerprint } from "../src/cli-adapters/screen.js";
import { sameDecisionAction } from "../src/nous/tool-guards.js";

// Operator nous_msg:1d430271 (3/12 13:32 BKK): an approved text that does not reach its pane is a bug, and a failed delivery never makes
// Nous ask the operator again. Eva/Paul (an idle OpenCode pane) got neither approved Warm answer: "Not answered: … prompt changed".

const room = { id: "room:main0001", name: "Main", kind: "WORKSPACE", ownerUserId: "user:operator", archivedAt: null } as unknown as Room;
const pane = (extra: Partial<Pane> = {}) => ({ id: "pane:eva00001", roomId: room.id, paneName: "Eva", title: "Paul", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, ...extra }) as unknown as Pane;
const asked = "2026-12-03T06:26:21.309Z";
const decision = (extra: Partial<NousDecision> = {}): NousDecision => ({
  id: "nous_decision:7528797ff355", ownerUserId: "user:operator", category: "DIRECTION", title: "Warm fixes for Eva/Paul", body: "b", options: [], recommendation: null, refs: {},
  action: { type: "PANE_TEXT", mode: "ANSWER", roomId: room.id, paneId: "pane:eva00001", text: "Approved: go all the way now.", fingerprint: "dc49bcc13d35f039" },
  status: "APPROVED", answer: "yes", outcome: null, createdAt: asked, answeredAt: "2026-12-03T06:26:56.398Z", ...extra
}) as NousDecision;

// A real OpenCode 2.4.4 screen, idle after its turn: the sidebar's meters and the turn's timer redraw, the question does not.
const openCode = (seconds: string, tokens: string, mcp: string) => [
  "  ┃  Reply with one short sentence ending with a question: should I proceed?",
  `     + 1 thought                                        ${tokens} tokens`,
  `     Should I proceed?                                  • space_dispatcher   ${mcp}`,
  `     Build · Big Pickle · ${seconds} · 140.7 tok/s`,
  "  ┃  Build · Big Pickle OpenCode",
  "  ╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀"
].join("\n");

type Observed = { state: string; sessionId?: string | null; promptFingerprint?: string; text?: string };
// `after`: the screen once the answer was typed (by default the question went).
function delivery(observed: Observed, started: string | null = "2026-12-03T06:21:34.000Z", after: Observed = { state: "RUNNING", promptFingerprint: "0a0a0a0a0a0a0a0a" }) {
  const calls: string[] = [];
  const deps: ApprovedAnswerDeps = {
    inspectPane: async () => ({ sessionId: "cli_session:y1sa8BDfA2IW", text: "screen", ...(calls.includes("answer") ? after : observed) }) as never,
    sessionStartedAt: async () => started,
    answerCli: vi.fn(async () => { calls.push("answer"); }),
    sendPrompt: vi.fn(async () => { calls.push("prompt"); return "Sent to Eva in Main."; }),
    hold: vi.fn(async () => { calls.push("hold"); }),
    grantPromote: vi.fn()
  };
  return { deps, calls };
}

describe("an approved pane answer reaches its pane (Fix 1)", () => {
  it("an idle OpenCode pane's fingerprint no longer drifts with its timers, meters and MCP status", () => {
    expect(roomPromptFingerprint(openCode("5.5s", "13,724", "Connected"))).toBe(roomPromptFingerprint(openCode("1m 2s", "14,060", "Connecting")));
  });

  it("types the approved text as the prompt of the same idle CLI session whose screen was redrawn (Eva/Paul 3/12)", async () => {
    const { deps, calls } = delivery({ state: "IDLE", promptFingerprint: "1c380784e6353d7a" });
    const outcome = await deliverApprovedAnswer(deps, decision(), room, pane());
    expect(calls).toEqual(["prompt"]);
    expect(deps.sendPrompt).toHaveBeenCalledWith(room, expect.objectContaining({ id: "pane:eva00001" }), "Approved: go all the way now.");
    expect(outcome).toEqual({ outcomeCode: "OK", outcome: expect.stringMatching(/^Eva's screen changed since the ask \(same CLI session, idle at its prompt\), so the approved text went as its prompt: Sent to Eva/) });
    // Φ3 (51): the prompt held for a busy pane keeps its HELD code under the line that names the changed screen, so the queue does not drop it.
    vi.mocked(deps.sendPrompt).mockResolvedValueOnce({ outcome: "Held for Eva's prompt: typed after its turn.", outcomeCode: "HELD" });
    expect(await deliverApprovedAnswer(deps, decision(), room, pane())).toMatchObject({ outcomeCode: "HELD" });
  });

  it("answers the same question as before; a working pane keeps it for the next empty prompt", async () => {
    const same = delivery({ state: "WAITING_FOR_INPUT", promptFingerprint: "dc49bcc13d35f039" });
    expect(await deliverApprovedAnswer(same.deps, decision(), room, pane())).toEqual({ outcome: "Answered Eva's prompt in Main.", outcomeCode: "ANSWERED" });
    expect(same.deps.answerCli).toHaveBeenCalledWith(expect.anything(), { sessionId: "cli_session:y1sa8BDfA2IW", answer: "Approved: go all the way now.", fingerprint: "dc49bcc13d35f039" }, "nous:nous_decision:7528797ff355");
    // The question went between the read and the keystroke: the text still reaches the pane by its state.
    const raced = delivery({ state: "IDLE", promptFingerprint: "dc49bcc13d35f039" });
    raced.deps.answerCli = vi.fn(async () => { throw withHoldCode(new Error("Inspect it again."), "PROMPT_CHANGED"); });
    expect(await deliverApprovedAnswer(raced.deps, decision(), room, pane())).toMatchObject({ outcome: expect.stringContaining("idle at its prompt), so the approved text went as its prompt") });
    expect(raced.calls).toEqual(["prompt"]);
    // A working pane is never sent an after-turn prompt that could land in the question its turn ends with.
    const working = delivery({ state: "RUNNING", promptFingerprint: "1c380784e6353d7a" });
    expect(await deliverApprovedAnswer(working.deps, decision(), room, pane())).toMatchObject({ outcomeCode: "HELD", outcome: expect.stringMatching(/^Held for Eva's next empty prompt: it is working/) });
    expect(working.calls).toEqual(["hold"]);
  });

  // Review 2: held behind another question, the answer would be typed at whatever empty prompt follows it, maybe hours later.
  it("never types the approved text into another question or holds it behind one: Failed, but not as a gone session", async () => {
    for (const state of ["WAITING_FOR_INPUT", "UNKNOWN"]) {
      const { deps, calls } = delivery({ state, promptFingerprint: "ffffffffffffffff" });
      const failed = await deliverApprovedAnswer(deps, decision(), room, pane()).then(() => null, (error: Error) => error);
      expect(failed?.message).toMatch(/^Eva shows another question than the one the operator approved this answer for .*nothing typed/);
      expect(holdCodeOf(failed)).toBeNull();
      expect(calls).toEqual([]);
    }
    // A re-run of an approval with no fingerprint never takes today's question for the one the operator saw.
    const unpinned = delivery({ state: "WAITING_FOR_INPUT", promptFingerprint: "ffffffffffffffff" });
    const bare = decision({ action: { type: "PANE_TEXT", mode: "ANSWER", roomId: room.id, paneId: "pane:eva00001", text: "1" } });
    await expect(deliverApprovedAnswer(unpinned.deps, bare, room, pane(), true)).rejects.toThrow(/shows another question/);
    expect(unpinned.calls).toEqual([]);
  });

  it("gives a RELEASE answer its promote grant only on the exact question, never from a changed screen", async () => {
    const changed = delivery({ state: "IDLE", promptFingerprint: "1c380784e6353d7a" });
    await deliverApprovedAnswer(changed.deps, decision({ category: "RELEASE" }), room, pane());
    expect(changed.deps.grantPromote).not.toHaveBeenCalled();
    const same = delivery({ state: "WAITING_FOR_INPUT", promptFingerprint: "dc49bcc13d35f039" });
    await deliverApprovedAnswer(same.deps, decision({ category: "RELEASE" }), room, pane());
    expect(same.deps.grantPromote).toHaveBeenCalledTimes(1);
  });

  it("fails loudly (throws, so the decision reads Failed) only for an ended or a different CLI session, re-run or not", async () => {
    await expect(deliverApprovedAnswer(delivery({ state: "EXITED", promptFingerprint: "x" }).deps, decision(), room, pane())).rejects.toThrow(/not running/);
    await expect(deliverApprovedAnswer(delivery({ state: "IDLE", sessionId: null }).deps, decision(), room, pane())).rejects.toThrow(/not running/);
    await expect(deliverApprovedAnswer(delivery({ state: "IDLE", promptFingerprint: "x" }).deps, decision(), room, pane({ isClosed: true }))).rejects.toThrow(/not running/);
    const restarted = delivery({ state: "IDLE", promptFingerprint: "x" }, "2026-12-03T06:40:00.000Z");
    await expect(deliverApprovedAnswer(restarted.deps, decision(), room, pane())).rejects.toMatchObject({ holdCode: "SESSION_GONE", message: expect.stringMatching(/another CLI session.*the approved question went with that CLI session/) });
    await expect(deliverApprovedAnswer(restarted.deps, decision(), room, pane(), true)).rejects.toThrow(/another CLI session/);
    expect(restarted.calls).toEqual([]);
  });
});

// 5/12 Felix/Finn (decision 6fac7cc9): "Answered Finn's prompt in Felix." was written while the form stayed open, and nothing re-ran it.
describe("an answer counts as delivered only when its question left the screen", () => {
  it("fails (re-runnable) when the same question is still on screen after the keys", async () => {
    const open = { state: "WAITING_FOR_INPUT", promptFingerprint: "dc49bcc13d35f039" };
    const { deps } = delivery(open, undefined, open);
    const failed = await deliverApprovedAnswer(deps, decision(), room, pane()).then(() => null, (error: Error) => error);
    expect(failed?.message).toMatch(/^Eva's question was still on screen after the approved answer was typed/);
    expect(holdCodeOf(failed)).toBeNull();
  });

  it("re-runs an 'Answered' approval only while its question is on screen, and types nothing once it is gone", async () => {
    const answered = decision({ outcome: "Answered Eva's prompt in Main.", outcomeCode: "ANSWERED" });
    const fp = "dc49bcc13d35f039", want = { roomId: room.id, paneId: "pane:eva00001", text: "Approved: go all the way now." };
    const now = Date.parse("2026-12-03T06:40:00.000Z");
    expect(undeliveredPaneApproval({ ...want, fingerprint: fp }, [answered], now)?.id).toBe(answered.id);
    expect(undeliveredPaneApproval({ ...want, fingerprint: "ffffffffffffffff" }, [answered], now)).toBeNull();
    const gone = delivery({ state: "IDLE", promptFingerprint: "ffffffffffffffff" });
    expect(await deliverApprovedAnswer(gone.deps, answered, room, pane(), true)).toMatch(/question is no longer on screen: the earlier answer took it; nothing typed again/);
    expect(gone.calls).toEqual([]);
    const still = delivery({ state: "WAITING_FOR_INPUT", promptFingerprint: fp });
    expect(await deliverApprovedAnswer(still.deps, answered, room, pane(), true)).toEqual({ outcome: "Answered Eva's prompt in Main.", outcomeCode: "ANSWERED" });
    expect(still.calls).toEqual(["answer"]);
  });

  it("an approved '1' for one question of a pane is not the same action as '1' for its next question (R11-4)", () => {
    const one = (fingerprint?: string) => ({ type: "PANE_TEXT" as const, mode: "ANSWER" as const, roomId: room.id, paneId: "pane:eva00001", text: "1", ...(fingerprint ? { fingerprint } : {}) });
    expect(sameDecisionAction(one("a865bbf0a27540a3"), one("56b2c3570a65ce78"))).toBe(false);
    expect(sameDecisionAction(one("a865bbf0a27540a3"), one("a865bbf0a27540a3"))).toBe(true);
    expect(sameDecisionAction(one("a865bbf0a27540a3"), one())).toBe(true);
  });
});

describe("the held queue carries an approved text to an empty prompt only", () => {
  it("waits without using up its tries while the pane is not idle, then writes the decision's outcome", async () => {
    const sent: HeldDelivery[] = [];
    let waits: string | null = "Waits for an empty prompt: the pane is WAITING_FOR_INPUT now.";
    const settled = vi.fn(async () => undefined);
    const held = createHeldDispatch({ repository: new InMemoryControlRepository(), level: async () => "CALM", notice: async () => undefined, settled, now: () => "2026-12-03T06:30:00.000Z",
      deliver: async (item) => { sent.push(item); return waits ? { ok: false, result: waits, holdCode: "AWAITS_PROMPT" as const } : { ok: true, result: "sent" }; } });
    const eva = { roomId: room.id, roomName: "Main", paneId: "pane:eva00001", paneName: "Eva" };
    await held.hold("user:operator", eva, "Approved: go all the way now.", "light", undefined, undefined, "nous_decision:7528797ff355");
    for (let i = 0; i < 5; i++) await held.tick();
    expect(sent.every((item) => item.approved === "nous_decision:7528797ff355")).toBe(true);
    expect(await held.queued("user:operator", "pane:eva00001", "nous_decision:7528797ff355")).toBe(true);
    expect(settled).not.toHaveBeenCalled();
    waits = null;
    expect(await held.tick()).toEqual({ delivered: 1, failed: 0 });
    expect(settled).toHaveBeenCalledWith("user:operator", "nous_decision:7528797ff355", "Delivered to Main/Eva at its next empty prompt (held since 06:30 UTC).", "OK");
    expect(await held.queued("user:operator", "pane:eva00001", "nous_decision:7528797ff355")).toBe(false);
  });

  it("drops a text whose decision no longer waits for it (loudly when it failed), and settles a drafted text as a draft, never Failed", async () => {
    const settled = vi.fn(async () => undefined);
    const notice = vi.fn(async () => undefined);
    let answer: { ok: boolean; result: string; dropped?: boolean; holdCode?: NousHoldCode } = { ok: true, result: "gone", dropped: true };
    const held = createHeldDispatch({ repository: new InMemoryControlRepository(), level: async () => "CALM", notice, settled, now: () => "2026-12-03T06:30:00.000Z", deliver: async () => answer });
    const eva = { roomId: room.id, roomName: "Main", paneId: "pane:eva00001", paneName: "Eva" };
    await held.hold("user:operator", eva, "Approved: go all the way now.", "light", undefined, undefined, "nous_decision:7528797ff355");
    expect(await held.tick()).toEqual({ delivered: 0, failed: 0 });
    expect(await held.queued("user:operator", "pane:eva00001", "nous_decision:7528797ff355")).toBe(false);
    expect(settled).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
    // A drop that failed its decision (the CLI session is gone) is named to Nous, never only written in the list.
    answer = { ok: false, result: "the approved answer of decision nous_decision:7528797ff355 failed: Eva's CLI is not running", dropped: true };
    await held.hold("user:operator", eva, "Approved: go all the way now.", "light", undefined, undefined, "nous_decision:7528797ff355");
    expect(await held.tick()).toEqual({ delivered: 0, failed: 0 });
    expect(notice).toHaveBeenCalledWith("user:operator", expect.stringMatching(/^held-failed:/), "Main/Eva: the approved answer of decision nous_decision:7528797ff355 failed: Eva's CLI is not running");
    expect(await held.queued("user:operator", "pane:eva00001", "nous_decision:7528797ff355")).toBe(false);
    answer = { ok: false, result: "Eva: the text was left as an unsent draft in its composer.", holdCode: "DRAFT_LEFT" };
    await held.hold("user:operator", eva, "Approved: go all the way now.", "light", undefined, undefined, "nous_decision:7528797ff355");
    await held.tick();
    expect(settled).toHaveBeenCalledWith("user:operator", "nous_decision:7528797ff355", expect.stringMatching(/^Left as an unsent draft in Main\/Eva's composer \(held since 06:30 UTC\)/), "UNCONFIRMED");
  });
});

describe("the held queue's check of an approved item (wiring)", () => {
  function env(decided: NousDecision | null, observed: { state: string; sessionId?: string | null }, extra: Partial<Pane> = {}, started: string | null = "2026-12-03T06:21:34.000Z") {
    const setDecisionOutcome = vi.fn(async () => undefined);
    const wiring: ApprovedPaneWiring = {
      store: { getPane: async () => pane(extra), getActivePaneCliSession: async () => ({ sessionId: "cli_session:y1sa8BDfA2IW", startedAt: started }), listPaneCliSessions: async () => [],
        recordAuditEvent: async () => undefined } as never,
      repository: { getDecision: async () => decided, setDecisionOutcome, listDecisions: async () => [] },
      inspectPane: async () => ({ sessionId: "cli_session:y1sa8BDfA2IW", text: "screen", ...observed }) as never,
      answerCli: vi.fn(), held: null, executeAction: vi.fn(), warn: vi.fn()
    };
    return { delivery: createApprovedPaneDelivery(wiring), setDecisionOutcome };
  }
  const waiting = decision({ outcome: "Held for Eva's next empty prompt: it is working, so …", outcomeCode: "HELD" });

  it("lets it go at an idle prompt, keeps it waiting otherwise, and drops it once the decision no longer waits for it", async () => {
    expect(await env(waiting, { state: "IDLE" }).delivery.heldCheck("user:operator", waiting.id, "pane:eva00001")).toBeNull();
    expect(await env(decision(), { state: "IDLE" }).delivery.heldCheck("user:operator", waiting.id, "pane:eva00001")).toBeNull();
    expect(await env(waiting, { state: "WAITING_FOR_INPUT" }).delivery.heldCheck("user:operator", waiting.id, "pane:eva00001")).toEqual({ ok: false, result: "Waits for an empty prompt: the pane is WAITING_FOR_INPUT now.", holdCode: "AWAITS_PROMPT" });
    for (const gone of [{ ...waiting, status: "DECLINED" as const }, decision({ outcome: "Delivered to Main/Eva at its next empty prompt (held since 06:30 UTC).", outcomeCode: "OK" }), null]) {
      expect(await env(gone, { state: "IDLE" }).delivery.heldCheck("user:operator", waiting.id, "pane:eva00001")).toMatchObject({ ok: true, dropped: true });
    }
  });

  it("fails an answer whose CLI session is gone, once, and lets a prompt to a closed pane use its tries", async () => {
    const restarted = env(waiting, { state: "IDLE" }, {}, "2026-12-03T06:40:00.000Z");
    expect(await restarted.delivery.heldCheck("user:operator", waiting.id, "pane:eva00001")).toMatchObject({ ok: false, dropped: true, result: expect.stringMatching(/^the approved answer of decision .* failed: Eva runs another CLI session/) });
    expect(restarted.setDecisionOutcome).toHaveBeenCalledWith("user:operator", waiting.id, expect.stringMatching(/^Failed: Eva runs another CLI session/), "SESSION_GONE");
    const closed = env(waiting, { state: "IDLE" }, { isClosed: true });
    expect(await closed.delivery.heldCheck("user:operator", waiting.id, "pane:eva00001")).toMatchObject({ ok: false, dropped: true });
    const prompt = decision({ outcome: "Held for Eva's prompt: typed after its turn (3 tries), the decision stays approved.", outcomeCode: "HELD", action: { type: "PANE_TEXT", mode: "PROMPT", roomId: room.id, paneId: "pane:eva00001", text: "Go." } });
    const closedPrompt = env(prompt, { state: "IDLE" }, { isClosed: true });
    expect(await closedPrompt.delivery.heldCheck("user:operator", prompt.id, "pane:eva00001")).toBeNull();
    expect(closedPrompt.setDecisionOutcome).not.toHaveBeenCalled();
  });

  it("keeps an approved prompt held after a reopen at a CLI not yet idle, lets it go at the idle prompt, and settles it (9/12 Bruno/Andy)", async () => {
    const reopened = decision({ outcome: "Reopened Eva; Held for Eva's prompt: typed after its turn (3 tries), the decision stays approved.", outcomeCode: "HELD",
      action: { type: "PANE_TEXT", mode: "PROMPT", roomId: room.id, paneId: "pane:eva00001", text: "Go." } });
    expect(await env(reopened, { state: "STARTING" }).delivery.heldCheck("user:operator", reopened.id, "pane:eva00001")).toEqual({ ok: false, result: "Waits for an empty prompt: the pane is STARTING now.", holdCode: "AWAITS_PROMPT" });
    const idle = env(reopened, { state: "IDLE" });
    expect(await idle.delivery.heldCheck("user:operator", reopened.id, "pane:eva00001")).toBeNull();
    await idle.delivery.heldSettled("user:operator", reopened.id, "Delivered.", "OK");
    expect(idle.setDecisionOutcome).toHaveBeenCalledWith("user:operator", reopened.id, "Delivered.", "OK");
  });

  it("writes the held queue's outcome only while the decision still waits for the text", async () => {
    const open = env(waiting, { state: "IDLE" });
    await open.delivery.heldSettled("user:operator", waiting.id, "Delivered to Main/Eva at its next empty prompt (held since 06:30 UTC).", "OK");
    expect(open.setDecisionOutcome).toHaveBeenCalledTimes(1);
    const withdrawn = env({ ...waiting, status: "DECLINED" }, { state: "IDLE" });
    await withdrawn.delivery.heldSettled("user:operator", waiting.id, "Delivered.", "OK");
    const answered = env(decision({ outcome: "Answered Eva's prompt in Main.", outcomeCode: "ANSWERED" }), { state: "IDLE" });
    await answered.delivery.heldSettled("user:operator", waiting.id, "Delivered.", "OK");
    expect(withdrawn.setDecisionOutcome).not.toHaveBeenCalled();
    expect(answered.setDecisionOutcome).not.toHaveBeenCalled();
  });
});

describe("a missed approval is carried out, never asked again (Fix 2)", () => {
  const now = Date.parse("2026-12-03T06:40:00.000Z");
  const want = { roomId: room.id, paneId: "pane:eva00001", text: "Approved: go all the way now." };
  it("finds the newest approval of the pane's last 24 h for the same text whose text did not arrive", () => {
    const missed = decision({ outcome: "Not answered: Eva's prompt changed after you decided.", outcomeCode: "FAILED" });
    expect(undeliveredPaneApproval(want, [missed], now)?.id).toBe(missed.id);
    expect(undeliveredPaneApproval({ ...want, text: "  approved: GO all the way   now. " }, [missed], now)?.id).toBe(missed.id);
    // A HELD outcome the held queue never settled did not arrive (9/12 Bruno/Andy); a re-run checks the queue first.
    for (const outcomeCode of ["FAILED", "NOT_RUN", "HELD"] as const) expect(undeliveredPaneApproval(want, [decision({ outcome: "x", outcomeCode })], now)).not.toBeNull();
    // Delivered, maybe delivered, settled or gone with its CLI session: never again. The words decide nothing.
    for (const outcomeCode of ["OK", "ANSWERED", "UNCONFIRMED", "NOT_SENT", "DONE", "VOID", "SESSION_GONE", null] as const) {
      expect(undeliveredPaneApproval(want, [decision({ outcome: "Failed: x", outcomeCode })], now)).toBeNull();
    }
    expect(undeliveredPaneApproval({ ...want, paneId: "pane:other001" }, [missed], now)).toBeNull();
    expect(undeliveredPaneApproval(want, [{ ...missed, status: "DECLINED" }], now)).toBeNull();
    expect(undeliveredPaneApproval(want, [missed], Date.parse(missed.answeredAt!) + APPROVAL_REUSE_MS + 1)).toBeNull();
    // Another text, another question on screen, or a RELEASE (its own resend rules) is not this approval.
    expect(undeliveredPaneApproval({ ...want, text: "yes" }, [missed], now)).toBeNull();
    expect(undeliveredPaneApproval({ ...want, fingerprint: "ffffffffffffffff" }, [missed], now)).toBeNull();
    expect(undeliveredPaneApproval({ ...want, fingerprint: "dc49bcc13d35f039" }, [missed], now)?.id).toBe(missed.id);
    expect(undeliveredPaneApproval({ ...want, fingerprint: "dc49bcc13d35f039" }, [decision({ outcome: "Failed: x", outcomeCode: "FAILED", action: { type: "PANE_TEXT", mode: "PROMPT", roomId: room.id, paneId: "pane:eva00001", text: want.text } })], now)).toBeNull();
    expect(undeliveredPaneApproval(want, [{ ...missed, category: "RELEASE" }], now)).toBeNull();
  });

  it("re-runs the approved action, cites the approval in the outcome and the audit, and never twice while held", async () => {
    let stored = decision({ outcome: "Not answered: Eva's prompt changed after you decided.", outcomeCode: "FAILED" });
    const audit = vi.fn(async () => undefined);
    const executeAction = vi.fn(async () => "Sent to Eva in Main.");
    let queued = false;
    const redeliver = createApprovedRedeliver({ getDecision: async () => stored, executeAction, setOutcome: async (_owner, _id, outcome, outcomeCode) => { stored = { ...stored, outcome, outcomeCode }; },
      audit, queued: async (_owner, _pane, id) => queued && id === stored.id });
    const done = await redeliver("user:operator", stored.id, "trace:1");
    expect(executeAction).toHaveBeenCalledWith(expect.objectContaining({ id: stored.id }), true);
    expect(done.outcome).toBe("Sent to Eva in Main. (re-run on the operator's approval of 2026-12-03 06:26 UTC, no new ask)");
    expect(audit).toHaveBeenCalledWith("user:operator", "trace:1", stored.id, expect.objectContaining({ paneId: "pane:eva00001", previousOutcome: "Not answered: Eva's prompt changed after you decided.", approvedAt: "2026-12-03T06:26:56.398Z" }));
    await expect(redeliver("user:operator", stored.id, "trace:2")).rejects.toThrow(/not an approved pane text its pane missed/);
    stored = decision({ outcome: "Held for Eva's next empty prompt: it shows another question, so …", outcomeCode: "HELD" });
    queued = true;
    expect((await redeliver("user:operator", stored.id, "trace:3")).outcome).toContain("It still waits there; nothing sent twice.");
    expect(executeAction).toHaveBeenCalledTimes(1);
    queued = false;
    executeAction.mockRejectedValueOnce(new Error("Eva is closed and did not reopen"));
    await expect(redeliver("user:operator", stored.id, "trace:4")).rejects.toThrow(/^Failed: Eva is closed and did not reopen \(re-run on the operator's approval/);
    expect(stored).toMatchObject({ outcome: expect.stringMatching(/^Failed: Eva is closed/), outcomeCode: "FAILED" });
    audit.mockImplementationOnce(() => { throw new Error("audit down"); });
    stored = decision({ outcome: "Failed: x", outcomeCode: "FAILED" });
    await expect(redeliver("user:operator", stored.id, "trace:5")).resolves.toMatchObject({ outcome: expect.stringMatching(/^Sent to Eva/) });
    // 9/12 Bruno/Andy: the queue dropped the reopened pane's approved prompt; the decision's own text goes again on that approval.
    stored = decision({ outcome: "Reopened Eva; Held for Eva's prompt: typed after its turn (3 tries), the decision stays approved.", outcomeCode: "HELD", action: { type: "PANE_TEXT", mode: "PROMPT", roomId: room.id, paneId: "pane:eva00001", text: "Go." } });
    await expect(redeliver("user:operator", stored.id, "trace:6")).resolves.toMatchObject({ outcome: expect.stringMatching(/^Sent to Eva/) });
    expect(executeAction).toHaveBeenLastCalledWith(expect.objectContaining({ action: expect.objectContaining({ text: "Go." }) }), true);
  });
});

describe("Nous's tools carry out a missed approval instead of asking again (Fix 2)", () => {
  const ctx = { owner: "user:operator", turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
  const approvedText = "Run space-queue promote --wait.";
  function tools(withApproval: boolean, screen = "Edit apps/web/src/features/rooms/use-warm-rooms.ts?\n❯ 1. Yes  2. No", fingerprint = "fp-1") {
    const missed = decision({ outcome: "Not answered: Eva's prompt changed after you decided.", outcomeCode: "FAILED", answeredAt: new Date(Date.now() - 60_000).toISOString(),
      action: { type: "PANE_TEXT", mode: "ANSWER", roomId: room.id, paneId: "pane:eva00001", text: approvedText, fingerprint } });
    const ask = vi.fn(async (input: Parameters<NousToolDeps["ask"]>[0]) => ({ ...input, id: "nous_decision:abcdef123456", status: "OPEN" as const, answer: null, outcome: null, createdAt: new Date().toISOString(), answeredAt: null }));
    const redeliver = vi.fn(async () => ({ decision: missed, outcome: "Sent to Eva in Main. (re-run on the operator's approval of 2026-12-03 06:26 UTC, no new ask)" }));
    const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
    const deps: NousToolDeps = {
      world: async () => "world",
      rooms: async () => [room],
      listPanes: async () => [pane()],
      inspectPane: async () => ({ text: screen, state: "WAITING_FOR_INPUT", sessionId: "cli_session:y1sa8BDfA2IW", promptFingerprint: "fp-1", tasks: [] } as never),
      roomTool,
      plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
      tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
      clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
      memory: null,
      notifications: { list: async () => [], resolve: async () => true },
      releaseTrain: vi.fn(async () => "No release trains yet."),
      setNote: vi.fn(async () => {}),
      ask,
      withdraw: vi.fn(async () => true),
      copilots: { items: async () => [], answerQuestion: vi.fn() as never, state: vi.fn(async () => '{"run":{"status":"RUNNING"}}') },
      allowances: async () => ({ promote: false, warm: false }),
      answerPrompt: vi.fn(async () => ({})),
      approvedRerun: (owner, want, traceId, note) => approvedRerunOutcome({ decisions: async () => withApproval ? [missed] : [], redeliver, label: async () => "Eva" }, owner, want, traceId, note)
    };
    return { tools: createNousTools(deps), ask, redeliver, roomTool, deps };
  }
  const askArgs = (text = approvedText) => ({ category: "DIRECTION", title: "Warm fixes again", body: "The approved Warm answer did not reach Eva/Paul.", recommendation: "Yes.", prediction: { optionId: "approve", confidence: 90 },
    checked: ["nous_decision:7528797ff355: approved"], action: { type: "PANE_TEXT", mode: "PROMPT", roomId: room.id, paneId: "pane:eva00001", text } });

  it("space_ask_operator for the same text and pane re-runs the approval and creates no new decision", async () => {
    const f = tools(true);
    const result = await f.tools.execute("space_ask_operator", askArgs(), ctx);
    expect(f.ask).not.toHaveBeenCalled();
    expect(f.redeliver).toHaveBeenCalledWith("user:operator", "nous_decision:7528797ff355", "trace:1");
    expect(result).toMatchObject({ ok: true, display: "Carried out the operator's approval for Eva" });
    expect(result.result).toContain("decision nous_decision:7528797ff355");
    expect(result.result).toContain("No new decision was created");
    // With nothing missed, or for another text, the ask goes to the operator as before.
    const none = tools(false);
    await none.tools.execute("space_ask_operator", askArgs(), ctx);
    expect(none.ask).toHaveBeenCalledTimes(1);
    const other = tools(true);
    await other.tools.execute("space_ask_operator", askArgs("Delete the old Warm branch."), ctx);
    expect(other.ask).toHaveBeenCalledTimes(1);
    expect(other.redeliver).not.toHaveBeenCalled();
  });

  it("space_answer_pane and space_send_to_pane re-run the approval where they would send Nous to ask", async () => {
    const answer = tools(true, "Bash: npm publish --access public\nDo you want to proceed?\n❯ 1. Yes");
    expect(await answer.tools.execute("space_answer_pane", { room: "Main", pane: "Eva", answer: approvedText }, ctx)).toMatchObject({ ok: true, display: "Carried out the operator's approval for Eva" });
    expect(answer.deps.answerPrompt).not.toHaveBeenCalled();
    expect(answer.ask).not.toHaveBeenCalled();
    // The same words for another question on screen are not that approval: the hold sends Nous to ask.
    const otherQuestion = tools(true, "Bash: npm publish --access public\nDo you want to proceed?\n❯ 1. Yes", "fp-0");
    expect(await otherQuestion.tools.execute("space_answer_pane", { room: "Main", pane: "Eva", answer: approvedText }, ctx)).toMatchObject({ ok: false, refused: true });
    expect(otherQuestion.redeliver).not.toHaveBeenCalled();
    const send = tools(true);
    expect(await send.tools.execute("space_send_to_pane", { room: "Main", panes: ["Eva"], text: approvedText }, ctx)).toMatchObject({ ok: true, display: "Carried out the operator's approval for Eva" });
    expect(send.roomTool).not.toHaveBeenCalledWith("send_to_pane", expect.anything(), expect.anything());
    // Without a missed approval the hold still names space_ask_operator.
    const held = tools(false);
    const refused = await held.tools.execute("space_send_to_pane", { room: "Main", panes: ["Eva"], text: approvedText }, ctx);
    expect(refused).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("space_ask_operator") });
  });

  it("a re-run that fails again says so and still asks nothing", async () => {
    const f = tools(true);
    f.redeliver.mockRejectedValueOnce(new Error("Failed: Eva is closed and did not reopen (re-run on the operator's approval of 2026-12-03 06:26 UTC, no new ask)"));
    const result = await f.tools.execute("space_ask_operator", askArgs(), ctx);
    expect(result).toMatchObject({ ok: false, display: "The approved text did not reach Eva" });
    expect(result.result).toMatch(/Do not ask the operator again.*Nothing asked\.$/s);
    expect(f.ask).not.toHaveBeenCalled();
  });
});
