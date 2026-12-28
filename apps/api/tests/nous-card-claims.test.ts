import { describe, expect, it } from "vitest";
import type { SpaceNotification } from "@space/contracts";
import { correctCardClaims as correct } from "../src/nous/card-claims.js";
import { kindRead } from "./support/text-read-fake.js";

const correctCardClaims = (text: string, getCard: Parameters<typeof correct>[1]) => correct(text, getCard, kindRead("WAITING", "is already open", "still waits", "is open", "waits."));

const card = (id: string, status: SpaceNotification["status"], payload: Record<string, unknown> = {}): SpaceNotification => ({
  id, ownerUserId: "user:operator", roomId: "room:bruno01", paneId: "pane:iris0001", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
  title: "Iris asks", body: "Which one?", link: {}, dedupeKey: null, status, payload,
  createdAt: "2026-12-08T14:38:00.000Z", updatedAt: "2026-12-08T15:07:00.000Z", readAt: null,
  ackedAt: status === "ACKED" ? "2026-12-08T15:07:10.000Z" : null, resolvedAt: status === "RESOLVED" ? "2026-12-08T16:00:00.000Z" : null
} as SpaceNotification);

describe("correctCardClaims (nous_msg:4035f0c5: 'the card is already open in Needs you' about an answered card)", () => {
  const cards = new Map([
    ["notification:dcfa2bb8aa", card("notification:dcfa2bb8aa", "ACKED", { answer: { text: "Use the second", at: "2026-12-08T15:07:00.000Z" } })],
    ["notification:open000001", card("notification:open000001", "OPEN")],
    ["notification:shut000001", card("notification:shut000001", "RESOLVED", { resolvedReason: "its page is no longer open" })]
  ]);
  const get = async (id: string) => cards.get(id) ?? null;

  it("rewrites a claim about an ACKED card to the operator's answer and keeps the rest", async () => {
    const result = await correctCardClaims("Iris waits on you. The card is already open in Needs you (notification:dcfa2bb8aa). I keep watching.", get);
    expect(result.corrected).toEqual(["notification:dcfa2bb8aa"]);
    expect(result.text).toBe("Iris waits on you. Card notification:dcfa2bb8aa is no longer in Needs you: you answered it at 2026-12-08 15:07 UTC: «Use the second». I keep watching.");
  });

  it("keeps claims about open cards, unknown ids and sentences that claim nothing; a resolved card gets its outcome", async () => {
    const text = "- notification:open000001 is open in Needs you.\nnotification:gone000001 waits.\nI answered notification:dcfa2bb8aa for you";
    expect(await correctCardClaims(text, get)).toEqual({ text, corrected: [] });
    const shut = await correctCardClaims("- notification:shut000001 still waits for you.", get);
    expect(shut.text).toBe("- Card notification:shut000001 is no longer in Needs you: it was closed at 2026-12-08 16:00 UTC: its page is no longer open.");
    // With no model answer the message stays as written, every character of it.
    const odd = "...\n\n- notification:shut000001 still waits for you?!  \n";
    expect(await correct(odd, get)).toEqual({ text: odd, corrected: [] });
    // A lookup that fails never drops or changes the message.
    expect((await correctCardClaims("notification:open000001 is open.", async () => { throw new Error("db down"); })).text).toBe("notification:open000001 is open.");
  });
});
