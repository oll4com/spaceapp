import { describe, expect, it } from "vitest";
import { eventSchema, type NousDecisionAction } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { createPlanNeedsYou } from "../src/nous/plan-needs-you.js";

// 17/12 (nous_msg:3bc75a68, mailrule:ui78SX0-UyPX): the operator's Approve on a merged carried card reached only Nous; it is applied once at start.
const owner = "user:operator";
const rule = (id: string, question: string) => ({ ask: { question, options: ["Approve", "Decline"], recommended: "Approve",
  answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "RULE", itemId: id } } });

describe("Lost Needs you decisions", () => {
  it("23/12: a card from an Engineer Copilot CLI tab opens that tab inside the copilot; another pane's card keeps its link", async () => {
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(undefined, true), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    service.setEngineerLead(async (_owner, paneId) => paneId === "pane:tab" ? { id: "pane:lead", roomId: "room:lead" } : null);
    const raise = (paneId: string) => service.raise({ ownerUserId: owner, roomId: "room:r1", paneId, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", title: paneId, body: "b",
      link: { roomId: "room:r1", paneId }, dedupeKey: paneId, telegram: null });
    expect(await raise("pane:tab")).toMatchObject({ paneId: "pane:tab", link: { roomId: "room:lead", paneId: "pane:lead", target: "cli:pane:tab" } });
    expect((await raise("pane:other")).link).toMatchObject({ roomId: "room:r1", paneId: "pane:other" });
  });

  it("applies the answer to the card the operator saw, asks the merged rules again one by one, and runs once", async () => {
    const repository = new InMemorySpaceNotificationsRepository(undefined, true);
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => false, raised: () => {} } });
    const raw = async (id: string, question: string) => service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:mail", source: "MAIL_COPILOT", kind: "RULE_PROPOSED",
      severity: "ATTENTION", title: question, body: question, link: { roomId: "room:r1", paneId: "pane:mail" }, dedupeKey: `mail-copilot:${id}`, telegram: null, payload: rule(id, question) });
    const first = await raw("mailrule:gta", "Rule proposed: archive examplestore.example GTA VI keys");
    const second = await raw("mailrule:other", "Rule proposed: archive shop.example");
    const decidedNow = await raw("mailrule:done", "Rule proposed: archive done.example");
    for (const card of [first, second, decidedNow]) await service.resolve(owner, card.dedupeKey!, "moved: its pane was closed");
    // The merged card as the old carry wrote it, answered Approve and routed to Nous.
    const merged = await service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: null, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", title: first.title,
      body: "three rules", link: { roomId: "room:r1" }, dedupeKey: "nous:closed-pane:pane:mail", telegram: null,
      payload: { carried: [first, second, decidedNow].map((card) => ({ paneId: "pane:mail", dedupeKey: card.dedupeKey, id: card.id })),
        ask: { ...rule("mailrule:gta", first.title).ask, answer: { kind: "NOUS" } } } });
    await service.setStatus(owner, merged.id, "ACKED", { answer: { text: "Approve", at: new Date().toISOString(), routed: "NOUS" } });

    const proposed = new Set(["mailrule:gta", "mailrule:other"]);
    const decided: Array<Extract<NousDecisionAction, { type: "COPILOT" }>> = [];
    const needs = createPlanNeedsYou({ notifications: service, plans: async () => [], decisions: async () => [], lostDecisions: {
      decide: async (_, action) => { decided.push(action); proposed.delete(action.itemId); return "approved"; },
      rulePending: async (_, copilot, itemId) => copilot === "MAIL" && proposed.has(itemId) } });
    // Run at start, beside the deleted rooms' cards.
    expect((await needs.carryOrphans(owner)).replayed).toEqual({ decided: ["mailrule:gta"], asked: 1, failed: [] });
    expect(decided).toEqual([{ type: "COPILOT", copilot: "MAIL", item: "RULE", itemId: "mailrule:gta", paneId: null, decision: "approve" }]);
    // The rule never shown waits on its own card, still PROPOSED; the one decided elsewhere is not asked again.
    const waiting = await service.list(owner, { status: "NEEDS_YOU", limit: 200 });
    expect(waiting.map((card) => [card.dedupeKey, (card.payload.ask as { answer: unknown }).answer])).toEqual([["nous:closed-pane:pane:mail:mail-copilot:mailrule:other",
      { kind: "COPILOT_DECISION", copilot: "MAIL", item: "RULE", itemId: "mailrule:other" }]]);
    expect((await needs.carryOrphans(owner)).replayed).toEqual({ decided: [], asked: 0, failed: [] });
    expect(decided).toHaveLength(1);
  });
});
