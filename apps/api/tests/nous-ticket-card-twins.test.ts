// Daily Nous errors 30/11 11:52Z: card 91f547c7 (hands, ticket q-20261130-111732-9467) stayed open after decision 8015840f ran that ticket's approve; answered «Failed».
import { describe, expect, it, vi } from "vitest";
import type { SpaceNotification } from "@space/contracts";
import { closeTicketCardsAskedAgain } from "../src/nous/decision-checks.js";

const card = (id: string, extra: Partial<SpaceNotification> = {}) => ({ id, source: "NOUS", kind: "NEEDS_HANDS", status: "OPEN", title: "Qwen pins hotfix needs your own approve command",
  body: "In the Dino/Jack pane type `! space-queue approve q-20261130-111732-9467`.", payload: { ask: { question: "Run the approve yourself?", options: ["Go now", "Failed"] } }, ...extra }) as unknown as SpaceNotification;

describe("a new ask naming a merge-queue ticket", () => {
  it("closes Nous's open hands card on that ticket as replaced, and no other card", async () => {
    const cards = [card("notification:same"), card("notification:other", { body: "Approve q-20261130-999999-abcd." }), card("notification:answered", { payload: { answer: { text: "Go now" } } } as never),
      card("notification:mail", { source: "MAIL_COPILOT" } as never)];
    const resolve = vi.fn(async () => true);
    const note = await closeTicketCardsAskedAgain({ list: async () => cards, resolve }, "user:op", { id: "nous_decision:8015840f", status: "OPEN" },
      "Again yes for the Qwen pins hotfix\nrun exactly: space-queue approve q-20261130-111732-9467");
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledWith("user:op", "notification:same", "replaced by nous_decision:8015840f, which asks the same ticket");
    expect(note).toContain("notification:same");
  });

  it("closes nothing for an ask without a ticket or one the operator's rule declined", async () => {
    const resolve = vi.fn(async () => true);
    expect(await closeTicketCardsAskedAgain({ list: async () => [card("notification:same")], resolve }, "user:op", { id: "nous_decision:a", status: "OPEN" }, "Compaction window 250k?")).toBe("");
    expect(await closeTicketCardsAskedAgain({ list: async () => [card("notification:same")], resolve }, "user:op", { id: "nous_decision:b", status: "DECLINED" }, "q-20261130-111732-9467")).toBe("");
    expect(resolve).not.toHaveBeenCalled();
  });
});
