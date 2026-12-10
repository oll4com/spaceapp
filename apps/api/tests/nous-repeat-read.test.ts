import { describe, expect, it } from "vitest";
import { callKey, sameReadAnswer } from "../src/nous/repeat-read.js";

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
  it("shortens the read actions of tools that also write, never their writes (queue.md 3/12 REVIEW: space_programs read again word for word)", () => {
    const read = { ok: true, display: "Read Claude for Startups", result: board.result };
    const calls = [{ key: "k", outcome: read }];
    expect(sameReadAnswer(calls, "space_programs", "k", read, { action: "read", id: "x" }).result).toMatch(/^Unchanged: /);
    expect(sameReadAnswer(calls, "space_programs", "k", read, { action: "list" }).result).toMatch(/^Unchanged: /);
    expect(sameReadAnswer(calls, "space_release", "k", read, { op: "status" }).result).toMatch(/^Unchanged: /);
    expect(sameReadAnswer(calls, "space_programs", "k", read, { action: "upsert" })).toBe(read);
    expect(sameReadAnswer(calls, "space_release", "k", read, { op: "captain" })).toBe(read);
    expect(sameReadAnswer(calls, "space_programs", "k", read)).toBe(read);
    // Queue.md 3/12 REVIEW (steplog:repeat:space_mail_campaigns, 41 repeats): the same campaign read again in its turn; a resume or pause changes the answer.
    expect(sameReadAnswer(calls, "space_mail_campaigns", "k", read, { campaign: "mcamp:abcdef" }).result).toMatch(/^Unchanged: /);
    expect(sameReadAnswer(calls, "space_mail_campaign_resume", "k", read, { campaign: "mcamp:abcdef" })).toBe(read);
  });
  it("shortens the reads step log 9-10/12 sent again in full, never an open request close or a helper start (queue.md 9/12 REVIEW)", () => {
    const read = { ok: true, display: "Read", result: board.result };
    const calls = [{ key: "k", outcome: read }];
    for (const name of ["space_mail_search", "space_nous_decisions", "space_copilot_state", "space_ops_gateway", "space_conversation", "space_web_read"])
      expect(sameReadAnswer(calls, name, "k", read, {}).result).toMatch(/^Unchanged: /);
    expect(sameReadAnswer(calls, "space_open_requests", "k", read, { offset: 0 }).result).toMatch(/^Unchanged: /);
    expect(sameReadAnswer(calls, "space_open_requests", "k", read, { close: [{ id: "x" }] })).toBe(read);
    expect(sameReadAnswer(calls, "space_open_requests", "k", read, { closeFile: "f.jsonl" })).toBe(read);
    expect(sameReadAnswer(calls, "space_subagents", "k", read, { runId: "nous_helpers:0123456789abcdef0123" }).result).toMatch(/^Unchanged: /);
    expect(sameReadAnswer(calls, "space_subagents", "k", read, { tasks: [{ title: "t", instructions: "i" }] })).toBe(read);
  });
  it("never shortens an act, a failure or a short answer", () => {
    const sent = { ok: true, display: "Sent to Cody", result: board.result };
    expect(sameReadAnswer([{ key: "space_send_to_pane {}", outcome: sent }], "space_send_to_pane", "space_send_to_pane {}", sent)).toBe(sent);
    const failed = { ...board, ok: false };
    expect(sameReadAnswer([{ key, outcome: failed }], "space_queue_status", key, failed)).toBe(failed);
    const short = { ...board, result: "Queue empty." };
    expect(sameReadAnswer([{ key, outcome: short }], "space_queue_status", key, short)).toBe(short);
  });
  it("keys a call by its arguments whatever their order (queue.md 3/12 REVIEW: a mail thread read as {threadId, account} after {account, threadId})", () => {
    expect(callKey("space_mail_read", { threadId: "t1", account: "a@x" })).toBe(callKey("space_mail_read", { account: "a@x", threadId: "t1" }));
    expect(callKey("space_x", { b: { d: 1, c: [{ f: 1, e: 2 }] }, a: 1 })).toBe(callKey("space_x", { a: 1, b: { c: [{ e: 2, f: 1 }], d: 1 } }));
    expect(callKey("space_mail_read", { account: "a@x", threadId: "t1" })).not.toBe(callKey("space_mail_read", { account: "a@x", threadId: "t2" }));
    expect(callKey("space_x", { list: [1, 2] })).not.toBe(callKey("space_x", { list: [2, 1] }));
  });
});
