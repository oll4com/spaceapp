import { describe, expect, it } from "vitest";
import { sameReadAnswer } from "../src/nous/repeat-read.js";

// Plan clipboard:ctLH0WLP19Wf B3: a read answered word for word as the same call earlier in the turn gets one short line.
describe("sameReadAnswer", () => {
  const board = { ok: true, display: "Read the merge queues", result: "q-1 VERIFYING by Cody since 16:40, q-2 waiting, q-3 DEPLOYED at 16:02 ".repeat(3) };
  const key = "space_queue_status {}";
  it("shortens only an identical answer of the same read in this turn, also on the third call", () => {
    const calls = [{ key, outcome: board }];
    const again = sameReadAnswer(calls, "space_queue_status", key, board);
    expect(again).toMatchObject({ ok: true, display: "Read the merge queues (unchanged)", result: expect.stringMatching(/^Unchanged: /) });
    expect(sameReadAnswer([...calls, { key, outcome: again }], "space_queue_status", key, board).result).toMatch(/^Unchanged: /);
    const moved = { ...board, result: `${board.result} q-4 waiting` };
    expect(sameReadAnswer(calls, "space_queue_status", key, moved)).toBe(moved);
    expect(sameReadAnswer(calls, "space_queue_status", "space_queue_status {\"ticket\":\"q-1\"}", board)).toBe(board);
    expect(sameReadAnswer(undefined, "space_queue_status", key, board)).toBe(board);
  });
  it("never shortens an act, a failure or a short answer", () => {
    const sent = { ok: true, display: "Sent to Cody", result: board.result };
    expect(sameReadAnswer([{ key: "space_send_to_pane {}", outcome: sent }], "space_send_to_pane", "space_send_to_pane {}", sent)).toBe(sent);
    const failed = { ...board, ok: false };
    expect(sameReadAnswer([{ key, outcome: failed }], "space_queue_status", key, failed)).toBe(failed);
    const short = { ...board, result: "Queue empty." };
    expect(sameReadAnswer([{ key, outcome: short }], "space_queue_status", key, short)).toBe(short);
  });
});
