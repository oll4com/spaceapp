import { describe, it } from "vitest";
import { expectStoredHolds } from "./support/held-facts.js";

/** Daily Nous errors 4/12: Oscar's answers (3/12, ×4) failed when the OpenCode server refused the fallback prompt; fixed since 11bb7f00e2. */
describe("Nous errors 4/12: OpenCode refused the answer's fallback prompt", () => {
  it("holds the recorded samples and nothing else", () => {
    expectStoredHolds("space_answer_pane", ["Oscar no longer waited on a prompt, so your answer went through space_send_to_pane. Not sent: Oscar: OpenCode rejected p"]);
    expectStoredHolds("space_send_to_pane", ["Not sent: Oscar: OpenCode rejected prompt injection. (read the pane (space_read_pane) before sending again)."]);
    expectStoredHolds("space_answer_pane", [], ["Oscar no longer waited on a prompt, so your answer went through space_send_to_pane. Not sent: Oscar: Postgres: connection reset"]);
  });
});
