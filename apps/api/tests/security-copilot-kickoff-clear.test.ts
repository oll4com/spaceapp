import { describe, expect, it, vi } from "vitest";
import { noteOperatorPaneInput } from "../src/queue-operator-grants.js";
import { SECURITY_KICKOFF } from "../src/security-copilot/service.js";
import { typeSecurityKickoff } from "../src/security-copilot/wiring.js";

const rule = "─".repeat(60);
const empty = [rule, "❯ ", rule].join("\n");

function terminal() {
  const typed: string[] = [];
  return {
    typed,
    runSerializedTerminalMutation: vi.fn(async <T>(_ids: string | readonly string[], run: () => Promise<T> | T) => run()),
    sendInput: vi.fn(async (_session: string, data: string) => { typed.push(data); return { turnMarker: null, markerAtMs: 0 }; }),
    observeRoomScreenUndimmed: vi.fn(async () => empty)
  };
}
const paste = (text: string) => `\u001b[200~${text}\u001b[201~`;

describe("Security Copilot kickoff (goal 5acd171d)", () => {
  it("compacts an idle Claude conversation before the kickoff (operator 19/12: keep a summary)", async () => {
    const cli = terminal();
    await typeSecurityKickoff(cli as never, { runtimeId: "cli:claude", sessionId: "cli_session:s1", paneId: "pane:sec1" });
    expect(cli.typed).toEqual([paste("/compact"), "\r", paste(SECURITY_KICKOFF), "\r"]);
  });
  it("keeps the conversation of a pane the operator prompted last", async () => {
    noteOperatorPaneInput("pane:sec2", "why did you mark that one?\r");
    const cli = terminal();
    await typeSecurityKickoff(cli as never, { runtimeId: "cli:claude", sessionId: "cli_session:s2", paneId: "pane:sec2" });
    expect(cli.typed).toEqual([paste(SECURITY_KICKOFF), "\r"]);
  });
});
