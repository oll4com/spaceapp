import { describe, it } from "vitest";
import { expectStoredHolds } from "./support/held-facts.js";

/** Daily Nous errors 30/11: the 08:43Z reopen refused as "reads Done", a held gate in tools.ts since d04a7f3c04, stayed charged in the score. */
describe("Nous errors 30/11: space_open_requests reads Done", () => {
  const readsDone = "nous_msg:a01d668e75eb47128f6d2239 reads Done: notification:10af042e5a044421a8ad3635 (2026-11-30 08:43 UTC) «Έλεγξα τα panes ένα-ένα.»";

  it("holds the reads-Done refusal and nothing else", () => {
    expectStoredHolds("space_open_requests", [readsDone]);
    expectStoredHolds("space_open_requests", [], ["nous_msg:01b4bfae: no such operator message, nothing reopened"]);
    expectStoredHolds("space_open_requests", [], ["Postgres: connection reset"]);
  });

  it("4/12 14:13Z: a stored Gmail rate limit on space_mail_read is held, since every read path waits it out", () => {
    const limit = "space_mailbox_2@gmail.com: space_mailbox_2@gmail.com: Gmail rate limit reached (rateLimitExceeded: Quota exceeded for quota metric 'Total Query Cost'";
    expectStoredHolds("space_mail_read", [limit]);
    expectStoredHolds("space_mail_read", [], ["op@example.com: Gmail answered 500 Backend Error"]);
  });

  it("2/12: a files_write in a folder a pane made is a held refusal, raw ENOENT or named, and another ENOENT still counts", () => {
    const raw = "ENOENT: no such file or directory, open '/proc/self/fd/88/nvidia-referral-request.md'";
    expectStoredHolds("space_files_write", [raw, raw.replace("88/nvidia", "91/anthropic")]);
    expectStoredHolds("space_files_write", ["Nous workspace/nous/openrouter-referral/ is a folder a pane made that Space may not write: write the file in another folder of yours, or have that pane run chmod 2775 on it."]);
    expectStoredHolds("space_files_write", [], ["ENOENT: no such file or directory, open '/opt/spaceapp/var/nous-workspace/x.md'"]);
  });

  it("4/12 14:32Z-17:18Z (×4): a Gemini open refused for no Google quota is held, as geminiQuotaHold does since 87f56af264; another open failure counts", () => {
    expectStoredHolds("space_open_panes", ["Gemini: No Google account has available Gemini quota."]);
    expectStoredHolds("space_open_panes", [], ["Dana: The CLI did not start within 60 s."]);
  });
});
