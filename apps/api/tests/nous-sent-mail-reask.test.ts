import { describe, expect, it } from "vitest";
import type { NousDecision, NousDecisionAction } from "@space/contracts";
import { SENT_MAIL_REASK_MS, sentMailReask, sentMailReaskHold } from "../src/nous/sent-mail-reask.js";

// STACKIT 14/12: d4439bdb approved 13:46 and sent to isv-sales@; 98a2aa42 asked a second mail to ISV-Sales@ at 13:48, then was withdrawn.
const now = Date.parse("2026-12-14T13:48:03.000Z");
const mail = (to: string[], subject: string) => ({ type: "MAIL_SEND", mail: { account: "crew@example.invalid", to, cc: [], bcc: [], subject, text: "Hello" } }) as unknown as NousDecisionAction;
const sent = { id: "nous_decision:d4439bdb7cc34505913b9f27", status: "APPROVED", title: "STACKIT: επαναπρογραμματισμός της κλήσης ISV",
  action: mail(["isv-sales@example.invalid"], "Re: Your onboarding meeting"), createdAt: "2026-12-14T13:44:28.000Z", answeredAt: "2026-12-14T13:46:00.000Z",
  outcome: "Sent \"Re: Your onboarding meeting\" from crew@example.invalid to isv-sales@example.invalid (thread 1a265f7e7527f5b1).", outcomeCode: "OK", refs: {} } as unknown as NousDecision;
const reask = { body: "Email για την κλήση 14/12 που χάθηκε και νέο ραντεβού.", action: mail(["ISV-Sales@example.invalid"], "Re: missed call 14/12, reschedule?") };

describe("a second mail right after a sent one is held", () => {
  it("holds a mail ask to the same recipients (any case) as an approved mail sent within the hour", () => {
    expect(sentMailReask(reask, [sent], now)?.id).toBe(sent.id);
    expect(sentMailReaskHold(reask, [sent], now)?.text).toContain("Nothing asked.");
  });

  it("lets through a follow-up naming it, other recipients, an older or unsent mail and non-mail asks", () => {
    expect(sentMailReask({ ...reask, body: "Adds the new slot to d4439bdb." }, [sent], now)).toBeNull();
    expect(sentMailReask({ ...reask, action: mail(["someone@example.invalid"], "Hi") }, [sent], now)).toBeNull();
    expect(sentMailReask(reask, [sent], Date.parse(sent.answeredAt!) + SENT_MAIL_REASK_MS + 1)).toBeNull();
    expect(sentMailReask(reask, [{ ...sent, outcome: "Failed: SMTP 550", outcomeCode: "FAILED" }], now)).toBeNull();
    expect(sentMailReask(reask, [{ ...sent, status: "OPEN", outcome: null } as unknown as NousDecision], now)).toBeNull();
    expect(sentMailReask({ ...reask, action: null }, [sent], now)).toBeNull();
  });
});
