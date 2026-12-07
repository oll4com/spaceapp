import { describe, expect, it } from "vitest";
import type { NousDecision } from "@space/contracts";
import { APPROVED_REASK_MS, approvedReask } from "../src/nous/operator-answered-ask.js";

// 2026-12-03 REVIEW: nous_decision:b0ae6c76 re-asked 7528797f's yes 3.5 min later (operator nous_msg:1d430271 «προχωρησε χωρις να με ρωτησεις δευτερη φορα»).
const now = Date.parse("2026-12-03T06:29:50.000Z");
const paneText = (paneId: string) => ({ type: "PANE_TEXT", roomId: "room:eva", paneId, mode: "ANSWER", text: "Approved: go all the way now" }) as const;
const warm = { id: "nous_decision:7528797ff3554c908730a495", status: "APPROVED", title: "Warm: διορθώσεις για τα 5 προβλήματα που αναπαρήγαγε ο Cody (Eva/Paul)",
  createdAt: "2026-12-03T06:26:21.309Z", answeredAt: "2026-12-03T06:26:56.398Z", action: paneText("pane:JgacQ4gS9jmB") } as unknown as NousDecision;
const reask = { title: "Warm: το «ναι» σου για τις διορθώσεις του Paul (δεν έφτασε την πρώτη φορά)",
  body: "Ενέκρινες ήδη τις διορθώσεις Warm (απόφαση 7528797f), αλλά δεν έφτασαν στον Paul.", action: { ...paneText("pane:JgacQ4gS9jmB"), text: "The operator APPROVED it" } };

describe("an approved decision is not asked again", () => {
  it("refuses an ask naming an approval of the last day for the same target", () => {
    expect(approvedReask(reask, [warm], now)?.id).toBe(warm.id);
    expect(approvedReask({ ...reask, body: `As ${warm.id} said` , action: null }, [warm], now)?.id).toBe(warm.id);
  });

  it("lets through another target, an unnamed ask, an older or unapproved decision", () => {
    expect(approvedReask({ ...reask, action: paneText("pane:other") }, [warm], now)).toBeNull();
    expect(approvedReask({ ...reask, body: "Paul asks whether to delete the old fixtures." }, [warm], now)).toBeNull();
    expect(approvedReask(reask, [warm], Date.parse(warm.answeredAt!) + APPROVED_REASK_MS + 1)).toBeNull();
    for (const status of ["OPEN", "DECLINED", "ANSWERED", "CANCELLED"]) expect(approvedReask(reask, [{ ...warm, status } as NousDecision], now)).toBeNull();
  });
});
