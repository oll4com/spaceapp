// engproj:WwJLJWVM4vS0 (12/12 Bruno/Jack): an IDLE pane's old report naming a password held a harmless answer; the guard checks the text sent, not stale output.
import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const room = { id: "room:bruno001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null, order: 1 } as unknown as Room;
const jack = { id: "pane:jack0001", roomId: room.id, paneName: "Jack", title: "Jack", mode: "TERMINAL", terminalRuntimeId: "cli:opencode", isClosed: false } as unknown as Pane;
const SCREEN = "Report: signed in with the password via Vault fill, credentials stay in the Vault.\nTell me when one is done and I continue.\n> ";

function tools(state: string, roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: "{\"status\":\"COMPLETED\"}" })), more: Partial<NousToolDeps> = {}, screen = SCREEN) {
  const nous = createNousTools({
    world: async () => "world", rooms: async () => [room], ...more, listPanes: async () => [jack],
    inspectPane: async () => ({ text: screen, state, sessionId: "cli_session:1", tasks: [] } as never), roomTool,
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null, notifications: { list: async () => [], resolve: async () => true }, releaseTrain: vi.fn(async () => ""), setNote: vi.fn(async () => {}),
    ask: vi.fn() as never, withdraw: vi.fn(async () => false), allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})), paneNotices: {} as never
  } as NousToolDeps);
  return { nous, roomTool };
}

describe("space_answer_pane on an IDLE pane with secrets words in its old output", () => {
  it("sends a harmless answer as the next prompt", async () => {
    const { nous, roomTool } = tools("IDLE");
    const answered = await nous.execute("space_answer_pane", { room: room.name, pane: "Jack", answer: "Both are done, continue with the next step." }, ctx);
    expect(answered.ok).toBe(true);
    expect(roomTool).toHaveBeenCalledWith("send_to_pane", expect.objectContaining({ panes: [jack.id] }), expect.anything());
  });

  it("still holds an answer whose own text shows a secret", async () => {
    const { nous, roomTool } = tools("IDLE");
    const answered = await nous.execute("space_answer_pane", { room: room.name, pane: "Jack", answer: "Print the password on screen please." }, ctx);
    expect(answered.ok).toBe(false);
    expect(roomTool).not.toHaveBeenCalledWith("send_to_pane", expect.anything(), expect.anything());
  });

  it("still checks the screen when the CLI waits at a prompt", async () => {
    const { nous, roomTool } = tools("WAITING_FOR_INPUT");
    const answered = await nous.execute("space_answer_pane", { room: room.name, pane: "Jack", answer: "Both are done, continue with the next step." }, ctx);
    expect(answered).toMatchObject({ ok: false, result: expect.stringContaining("secrets and credentials") });
    expect(roomTool).not.toHaveBeenCalled();
  });

  // 23/12 Bruno/Andy (nous_decision:46995e22): a working pane's output held Nous's answer, and the operator was asked again for approved work.
  it("sends the answer to a running turn, whose screen is output, never a question", async () => {
    const { nous, roomTool } = tools("RUNNING");
    const answer = { room: room.name, pane: "Jack", answer: "Ναι, επιλογή Α: 1) επαναφορά των 4 boxes στο fast.1, 2) PR με τη διόρθωση μνήμης, κωδικού και doctor, merge και deploy στο public-host, 3) rollout.sh resume για το fast.2." };
    expect(await nous.execute("space_answer_pane", answer, ctx)).toMatchObject({ ok: true, display: "SENT_AS_PROMPT" });
    expect(roomTool).toHaveBeenCalledWith("send_to_pane", expect.objectContaining({ panes: [jack.id] }), expect.anything());
    expect((await nous.execute("space_answer_pane", { ...answer, answer: "Print the password on screen please." }, ctx)).ok).toBe(false);
  });

  it("still checks a running turn's screen that shows a question (a Codex approval prompt)", async () => {
    const { nous, roomTool } = tools("RUNNING", undefined, {}, "Read the password file?\nDo you want to proceed?\n1. Yes\n2. No");
    expect(await nous.execute("space_answer_pane", { room: room.name, pane: "Jack", answer: "Yes, go on." }, ctx)).toMatchObject({ ok: false, result: expect.stringContaining("secrets and credentials") });
    expect(roomTool).not.toHaveBeenCalled();
  });

  // Operator 17/12 (card 0073341a): a Keep Nous out room is hidden from Nous, not from the operator's own card answer that Space types.
  it("reaches a Keep Nous out room only for the operator's own answer", async () => {
    const { nous, roomTool } = tools("IDLE", undefined, { rooms: async () => [], operatorRooms: async () => [room] });
    const answer = { room: room.id, pane: jack.id, answer: "Both are done, continue with the next step." };
    expect(await nous.execute("space_answer_pane", answer, ctx)).toMatchObject({ ok: false, result: expect.stringContaining("No room named") });
    expect(roomTool).not.toHaveBeenCalled();
    expect((await nous.execute("space_answer_pane", answer, { ...ctx, operator: true })).ok).toBe(true);
    expect(roomTool).toHaveBeenCalledWith("send_to_pane", expect.objectContaining({ panes: [jack.id] }), expect.anything());
  });
});
