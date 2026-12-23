import { describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { copilotDeps } from "../src/nous/wiring.js";

function fixture(askedBy: ((paneId: string) => string) | null) {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Mail", initialPaneCount: 0 }, "trace:room", "user:operator");
  const pane = store.createPane({ roomId: room.id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
  const events = askedBy ? [{ type: "QUESTION", paneId: askedBy(pane.id), payload: { questionId: "q1" } }] : [];
  const mail = { listEvents: vi.fn(async () => events), answerQuestion: vi.fn(async () => ({})) };
  // No Mail pane is open: ownerPanes lists open panes only.
  const deps = copilotDeps({ copilots: { mail }, store } as never, async () => [])!;
  return { pane, mail, deps };
}

describe("space_copilot_answer for MAIL with no Mail Copilot pane open", () => {
  it("records the answer on the asking pane, kept closed, for its reopening", async () => {
    const { pane, mail, deps } = fixture((id) => id);
    await deps.answerQuestion("user:operator", { copilot: "MAIL", questionId: "q1", paneId: null, answer: "Yes" });
    expect(mail.answerQuestion).toHaveBeenCalledWith("user:operator", expect.objectContaining({ id: pane.id }), { questionId: "q1", answer: "Yes" }, "NOUS", undefined);
  });

  it("says the question was not found when no pane asked it", async () => {
    const { deps } = fixture(null);
    await expect(deps.answerQuestion("user:operator", { copilot: "MAIL", questionId: "q1", paneId: null, answer: "Yes" })).rejects.toThrow(/^The question was not found\.$/);
  });

  it("asks for a Mail pane when the asking pane is gone", async () => {
    const { deps } = fixture(() => "pane:gone");
    await expect(deps.answerQuestion("user:operator", { copilot: "MAIL", questionId: "q1", paneId: null, answer: "Yes" })).rejects.toThrow(/open a Mail pane/);
  });
});
