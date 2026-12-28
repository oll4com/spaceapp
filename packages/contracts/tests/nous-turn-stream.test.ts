import { describe, expect, it } from "vitest";
import { createNousTurnReader, NOUS_CLI_KILLED, NOUS_TURN_MAX_OUTPUT_BYTES, type NousTurnEvent } from "../src/nous-turn-stream.js";

const result = (extra: Record<string, unknown> = {}) => JSON.stringify({ type: "result", subtype: "success", result: "Done.", num_turns: 3, total_cost_usd: 0.42, modelUsage: { "claude-sonnet-5-5": { inputTokens: 10 } }, ...extra });
const delta = (text: string) => JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });

describe("a Nous turn's output, read the same in the worker and from the CLI container", () => {
  it("streams the draft and gives the result record, across chunk borders", () => {
    const events: NousTurnEvent[] = [];
    const reader = createNousTurnReader(true, (event) => events.push(event));
    const out = [JSON.stringify({ type: "stream_event", event: { type: "message_start" } }), delta("Όλα "), delta("κινούνται."), result()].join("\n") + "\n";
    for (let at = 0; at < out.length; at += 7) {
      // Answered only once the result record's line is whole (the worker then stops a CLI that lingers).
      expect(reader.answered()).toBe(at >= out.length - 1);
      expect(reader.push(out.slice(at, at + 7))).toBeNull();
    }
    expect(reader.answered()).toBe(true);
    expect(events).toEqual([{ start: true }, { text: "Όλα " }, { text: "κινούνται." }]);
    expect(reader.finish(0, "")).toEqual({ text: "Done.", isError: false, turns: 3, costUsd: 0.42, tokens: { "claude-sonnet-5-5": { inputTokens: 10 } }, sessionId: null });
  });

  it("reads a plain JSON answer, and stops one over the limit", () => {
    const plain = createNousTurnReader(false);
    expect(plain.push(`${result({ is_error: true, subtype: "error_max_turns", result: "" })}\n`)).toBeNull();
    expect(plain.finish(1, "")).toMatchObject({ text: "Claude Code stopped (error_max_turns).", isError: true });
    expect(createNousTurnReader(false).push("x".repeat(NOUS_TURN_MAX_OUTPUT_BYTES + 1))).toBe("Claude Code's answer exceeded the output limit.");
  });

  it("drops an oversized tool line but fails on an oversized result record", () => {
    const reader = createNousTurnReader(true);
    expect(reader.push(`{"type":"user","image":"${"A".repeat(NOUS_TURN_MAX_OUTPUT_BYTES)}"}\n${result()}\n`)).toBeNull();
    expect(reader.finish(0, "").text).toBe("Done.");
    expect(createNousTurnReader(true).push(`{"type":"result","result":"${"B".repeat(NOUS_TURN_MAX_OUTPUT_BYTES)}"}\n`)).toBe("Claude Code's answer exceeded the output limit.");
  });

  it("names a quota stop, else the first line that says something", () => {
    const quota = createNousTurnReader(true);
    quota.push(`${result()}\n`);
    expect(() => quota.finish(1, 'warn\n{"code":"usage_limit_reached","message":"Claude Code has no available tokens/quota right now: the account quota is exhausted."}\n'))
      .toThrow(expect.objectContaining({ code: "usage_limit_reached", message: expect.stringMatching(/^Claude Code has no available tokens\/quota/) }));
    // The CLI VPN broker's line may follow a plain one.
    expect(() => createNousTurnReader(true).finish(1, 'Waiting for the selected VPN connection...\n{"code":"VPN_NOT_READY","message":"The VPN is not ready."}\n'))
      .toThrow(expect.objectContaining({ code: "VPN_NOT_READY", message: "The VPN is not ready." }));
    // A finished turn may quote a quota report: only a failed run is a quota stop.
    const done = createNousTurnReader(true);
    done.push(`${result()}\n`);
    expect(done.finish(0, '{"code":"usage_limit_reached","message":"quoted"}').text).toBe("Done.");
    expect(() => createNousTurnReader(true).finish(77, "sudo: unable to mkdir /run/sudo\nClaude Code is not signed in.\n")).toThrow("Claude Code is not signed in.");
    expect(() => createNousTurnReader(false).finish(9, "")).toThrow(/^The CLI exited with code 9 before it returned a result\.$/);
  });

  it("names Claude Code's API failure by its status, or as a lost connection", () => {
    const failed = (extra: Record<string, unknown>) => {
      const reader = createNousTurnReader(true);
      reader.push(`${result({ is_error: true, terminal_reason: "api_error", ...extra })}\n`);
      return reader.finish(1, "").code;
    };
    expect(failed({ api_error_status: 429 })).toBe("http_429");
    expect(failed({ api_error_status: null, api_error: "connection_failed" })).toBe("GATEWAY_UNREACHABLE");
    expect(failed({ api_error_status: null })).toBe("CONNECTION_LOST");
    expect(failed({ terminal_reason: "completed" })).toBeUndefined();
  });

  it("never quotes the turn's own stream-json when the CLI was killed mid-stream", () => {
    // 12/11 05:37Z: a host restart killed Claude Code inside a tool call; the chat showed this cut line.
    const cut = `${delta("n- The resize restarts hypervisor.")}\n{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":", \\"pane`;
    const killed = (code: number | null, stderr = "", signal: string | null = null) => {
      const reader = createNousTurnReader(true);
      reader.push(cut);
      try { reader.finish(code, stderr, signal); } catch (error) { codes.push((error as { code?: string }).code); return (error as Error).message; }
      return "no error";
    };
    const codes: Array<string | undefined> = [];
    // sudo itself refused: its line follows the exit code.
    expect(() => createNousTurnReader(true).finish(1, "sudo: a password is required\n")).toThrow("The CLI exited with code 1 before it returned a result. sudo: a password is required");
    expect(killed(143, "sudo: unable to mkdir /run/sudo/ts: Read-only file system\n")).toBe("The CLI was stopped by SIGTERM (likely a server restart) before it returned a result.");
    expect(killed(null, "", "SIGKILL")).toBe("The CLI was stopped by SIGKILL (likely a server restart) before it returned a result.");
    expect(killed(1)).toBe("The CLI exited with code 1 before it returned a result.");
    expect(killed(1, "API Error: 500 Internal server error\n")).toBe("API Error: 500 Internal server error");
    // Φ2: the kill is a code the API reads (spaceFailedUnderTurn), never its words.
    expect(NOUS_CLI_KILLED).toBe("CLI_KILLED");
    expect(codes).toEqual([NOUS_CLI_KILLED, NOUS_CLI_KILLED, undefined, undefined]);
    // A success record followed by a failed exit is still a failure, said plainly.
    const late = createNousTurnReader(true);
    late.push(`${result()}\n`);
    expect(() => late.finish(2, "")).toThrow(/^The CLI exited with code 2\.$/);
  });

  it("keeps normalized Codex usage and refuses truncated or failed successful-looking output", () => {
    const reader = createNousTurnReader(true);
    reader.push(`${result({ provider: "codex", modelUsage: { "gpt-6-astra": { inputTokens: 12, outputTokens: 40 } } })}\n`);
    expect(reader.finish(0, "")).toMatchObject({ isError: false, tokens: { "gpt-6-astra": { inputTokens: 12, outputTokens: 40 } } });
    const truncated = createNousTurnReader(true);
    truncated.push('{"type":"item.completed","item":{"type":"agent_message","text":"partial"}}\n');
    expect(() => truncated.finish(0, "")).toThrow();
    const failed = createNousTurnReader(true);
    failed.push(`${result({ provider: "codex" })}\n`);
    expect(() => failed.finish(9, "")).toThrow();
    const error = createNousTurnReader(true);
    error.push(`${result({ provider: "codex", is_error: true, subtype: "error_max_turns", result: "" })}\n`);
    expect(error.finish(1, "")).toMatchObject({ isError: true, text: "Codex stopped (error_max_turns)." });
  });
});
