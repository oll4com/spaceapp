import { describe, expect, it } from "vitest";
import { historicalToolHold } from "../src/nous/tool-holds.js";

/** Daily Nous errors 4/12: Oscar's answers (3/12, ×4) failed when the OpenCode server refused the fallback prompt; fixed since 11bb7f00e2. */
describe("Nous errors 4/12: OpenCode refused the answer's fallback prompt", () => {
  it("holds the recorded samples and nothing else", () => {
    expect(historicalToolHold("space_answer_pane", "Oscar no longer waited on a prompt, so your answer went through space_send_to_pane. Not sent: Oscar: OpenCode rejected p")).toBe(true);
    expect(historicalToolHold("space_send_to_pane", "Not sent: Oscar: OpenCode rejected prompt injection. (read the pane (space_read_pane) before sending again).")).toBe(true);
    expect(historicalToolHold("space_answer_pane", "Oscar no longer waited on a prompt, so your answer went through space_send_to_pane. Not sent: Oscar: Postgres: connection reset")).toBe(false);
  });
});
