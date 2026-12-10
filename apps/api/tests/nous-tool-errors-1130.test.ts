import { describe, expect, it } from "vitest";
import { heldToolFailures, historicalToolHold } from "../src/nous/tool-holds.js";

/** Daily Nous errors 30/11: the 08:43Z reopen refused as "reads Done", a held gate in tools.ts since d04a7f3c04, stayed charged in the score. */
describe("Nous errors 30/11: space_open_requests reads Done", () => {
  const readsDone = "nous_msg:a01d668e75eb47128f6d2239 reads Done: notification:10af042e5a044421a8ad3635 (2026-11-30 08:43 UTC) «Έλεγξα τα panes ένα-ένα.»";

  it("holds the reads-Done refusal and nothing else", () => {
    expect(heldToolFailures("space_open_requests", { calls: 1, failed: 1, refused: 0, errors: [readsDone] })).toBe(1);
    expect(historicalToolHold("space_open_requests", "nous_msg:01b4bfae: no such operator message, nothing reopened")).toBe(false);
    expect(historicalToolHold("space_open_requests", "Postgres: connection reset")).toBe(false);
  });

  it("4/12 14:13Z: a stored Gmail rate limit on space_mail_read is held, since every read path waits it out", () => {
    const limit = "operator-dev@gmail.example: operator-dev@gmail.example: Gmail rate limit reached (rateLimitExceeded: Quota exceeded for quota metric 'Total Query Cost'";
    expect(heldToolFailures("space_mail_read", { calls: 12, failed: 2, refused: 1, errors: [limit] })).toBe(1);
    expect(historicalToolHold("space_mail_read", "op@example.com: Gmail answered 500 Backend Error")).toBe(false);
  });

  it("2/12: a files_write in a folder a pane made is a held refusal, raw ENOENT or named, and another ENOENT still counts", () => {
    const raw = "ENOENT: no such file or directory, open '/proc/self/fd/88/nvidia-referral-request.md'";
    expect(heldToolFailures("space_files_write", { calls: 2, failed: 2, refused: 0, errors: [raw, raw.replace("88/nvidia", "91/anthropic")] })).toBe(2);
    expect(historicalToolHold("space_files_write", "Nous workspace/nous/openrouter-referral/ is a folder a pane made that Space may not write: write the file in another folder of yours, or have that pane run chmod 2775 on it.")).toBe(true);
    expect(historicalToolHold("space_files_write", "ENOENT: no such file or directory, open '/opt/spaceapp/var/nous-workspace/x.md'")).toBe(false);
  });

  it("4/12 14:32Z-17:18Z (×4): a Gemini open refused for no Google quota is held, as geminiQuotaHold does since 87f56af264; another open failure counts", () => {
    expect(heldToolFailures("space_open_panes", { calls: 2, failed: 2, refused: 1, errors: ["Gemini: No Google account has available Gemini quota."] })).toBe(1);
    expect(historicalToolHold("space_open_panes", "Dana: The CLI did not start within 60 s.")).toBe(false);
  });
});
