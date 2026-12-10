import { describe, expect, it } from "vitest";
import { claimedLeft } from "../src/mail-copilot/inbox-census.js";
import { inboxReport } from "../src/mail-copilot/service.js";

describe("Mail Copilot report vs the live INBOX (nous_msg:66a235d1)", () => {
  it("reads the number a done report leaves to the operator, in the agents' own words of 5/12", () => {
    expect(claimedLeft("Inbox: 1 archived, 0 left for you")).toBe(0);
    expect(claimedLeft("Mail run: 14 items closed (12 archived, 2 left for you: Temporal CLA sign)")).toBe(2);
    expect(claimedLeft("Inbox: 0 archived, 0 kept for you. 1 item: spam stayed in Spam.")).toBe(0);
    expect(claimedLeft("Mail run finished: queue empty. Kept for you: 1 pending review (info@example.invalid)")).toBe(1);
    expect(claimedLeft("Mail run finished: 1 item, archived. Nothing kept in the inbox.")).toBe(0);
    expect(claimedLeft("Inbox: 0 αρχειοθετήθηκαν, 1 έμεινε για σένα: Microsoft Support")).toBe(1);
    expect(claimedLeft("Inbox: 0 αρχειοθετήθηκαν, 1 κρατήθηκε για εσάς: info@example.invalid")).toBe(1);
    // "INBOX now (Gmail): ... (N in all)" without "left for you" is still checked; explicit "left for you" wins when both appear.
    expect(claimedLeft("INBOX now (Gmail): info@example.invalid 14, space_mailbox_1@gmail.com 8 (22 in all).")).toBe(22);
    expect(claimedLeft("INBOX now (Gmail): info@example.invalid 14 (14 in all). 0 left for you.")).toBe(0);
    // 6/12 pane reports in Greek: «σύνολο» and «Εισερχόμενα».
    expect(claimedLeft("Inbox τώρα (Gmail): info@example.invalid 15, space_mailbox_1@gmail.com 7, operator@example.invalid 3, space_mailbox_2@gmail.com 13 (38 σύνολο).")).toBe(38);
    expect(claimedLeft("Εισερχόμενα τώρα (Gmail): info@example.invalid 15, space_mailbox_2@gmail.com 12 (37 σύνολο). Από αυτό το πέρασμα: αρχειοθετήθηκαν 9.")).toBe(37);
    // 8/12 engproj:1eQejTWdGtt4: a report that starts with the run's report line is judged on Gmail's total, not on this run's own «2 έμειναν».
    const line = inboxReport([{ account: "info@example.invalid", threads: 18, error: null }, { account: "space_mailbox_2@gmail.com", threads: 39, error: null }],
      { failed: [], listed: { "info@example.invalid": 18, "space_mailbox_2@gmail.com": 39 }, kept: {} }).text;
    expect(claimedLeft(`${line} Αυτή η εκτέλεση: 3 αρχειοθετήθηκαν, 2 έμειναν για εσάς: Skroutz.`)).toBe(57);
    // No count of what is left: not judged.
    expect(claimedLeft("1 stayed in Spam, 3 archived")).toBeNull();
    expect(claimedLeft("Mail run Fuz6q6CKgmSa: queue empty, 0 items to decide, nothing archived.")).toBeNull();
  });
});
