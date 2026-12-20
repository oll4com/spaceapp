// Operator 20/12 («ναι σε όλα»): every needs-you card's words are written by the Room Agent's low-cost model; options and typed fields stay the producer's.
import { describe, expect, it, vi } from "vitest";
import { eventSchema, needsYouBrief, needsYouQuestion, type NotificationRaiseInput } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus, makeSpaceId } from "@space/runtime";
import { parseCardWriting } from "../src/notifications/needs-you-writer.js";
import { createNotificationService } from "../src/notifications/service.js";

const OWNER = "user:1";
const handoff = (source: NotificationRaiseInput["source"] = "BROWSER_HANDOFF"): NotificationRaiseInput => ({ ownerUserId: OWNER, roomId: "room:test", paneId: "pane:browser", source, kind: "BROWSER_HANDOFF_REQUESTED",
  severity: "ATTENTION", title: "Jobs site: sign in with Google", body: "LOGIN: sign in with Google (someone@example.invalid) on accounts.google.com, choose the account to apply", link: {},
  dedupeKey: `handoff:${source}`, telegram: null, payload: { ask: { question: "sign in with Google, choose the account for to Apply", options: ["Go now", "Done", "Failed"], answer: { kind: "PANE" } } } });
const writing = { subject: "Google sign-in for the job application on the jobs site", question: "Will you sign in with Google (someone@example.invalid) so the application can go on?",
  why: "Only you can choose the Google account.", effects: ["Opens the pane's browser on the sign-in page.", "Tells the pane you signed in.", "Tells the pane the sign-in failed."] };

function setup(write: (system: string, content: string, traceId?: string) => Promise<string | null>) {
  const repository = new InMemorySpaceNotificationsRepository();
  const translate = vi.fn(async (texts: string[]) => texts.map((text) => `el:${text}`));
  const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null, agentLanguage: "el" }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }), translate, write });
  return { repository, service, translate };
}

describe("needs-you card writer", () => {
  it("writes a raised card's question, subject, why and effects with the model, keeps its options and recommends nothing nobody did", async () => {
    const write = vi.fn(async () => `Here: ${JSON.stringify(writing)}`);
    const { repository, service, translate } = setup(write);
    const raised = await service.raise(handoff());
    expect(raised.payload.ask).not.toHaveProperty("recommended");
    await vi.waitFor(async () => expect((await repository.get(OWNER, raised.id))?.payload.translated).toBeDefined());
    const card = (await repository.get(OWNER, raised.id))!;
    expect(needsYouQuestion(card)).toBe(writing.question);
    expect(card.payload.ask).toMatchObject({ question: "sign in with Google, choose the account for to Apply", options: ["Go now", "Done", "Failed"] });
    expect(needsYouBrief(card)).toMatchObject({ subject: writing.subject, why: writing.why, effects: writing.effects });
    expect(needsYouBrief(card).gaps).not.toContain("EFFECTS");
    // The model reads the card whole and is told its text is untrusted; the translation is made from the written words.
    expect(write).toHaveBeenCalledWith(expect.stringContaining("untrusted"), expect.stringContaining("someone@example.invalid"), raised.id);
    expect(translate.mock.calls.at(-1)![0]).toEqual(expect.arrayContaining([writing.question, ...writing.effects, writing.subject]));
    // Raised again with the same words: written once, no second model call.
    await service.raise(handoff());
    await vi.waitFor(() => expect(translate.mock.calls.length).toBeGreaterThanOrEqual(1));
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("keeps the producer's words when the model fails or answers no matching JSON, and never rewrites a pane's question card", async () => {
    for (const answer of [null, "not json", JSON.stringify({ ...writing, effects: ["only one"] })]) {
      const { repository, service } = setup(async () => answer);
      const raised = await service.raise(handoff());
      await vi.waitFor(async () => expect((await repository.get(OWNER, raised.id))?.payload.translated).toBeDefined());
      expect((await repository.get(OWNER, raised.id))?.payload).not.toHaveProperty("written");
    }
    const write = vi.fn(async () => JSON.stringify(writing));
    const { repository, service } = setup(write);
    const pane = await service.raise({ ...handoff("ROOM_AGENT"), kind: "QUESTION" });
    await vi.waitFor(async () => expect((await repository.get(OWNER, pane.id))?.payload.translated).toBeDefined());
    expect(write).not.toHaveBeenCalled();
  });

  it("writes on a rebuild a card raised before the writer, even when the rebuild changes nothing else", async () => {
    let answer: string | null = null;
    const { repository, service } = setup(async () => answer);
    // A card from before 20/12 that still carries raise()'s fallback Recommended.
    const old = handoff();
    const raised = await service.raise({ ...old, payload: { ...old.payload, recommendedDefault: true, ask: { ...(old.payload.ask as object), recommended: "Go now" } } });
    await vi.waitFor(async () => expect((await repository.get(OWNER, raised.id))?.payload.translated).toBeDefined());
    expect((await repository.get(OWNER, raised.id))?.payload).not.toHaveProperty("written");
    expect(raised.payload.ask).toMatchObject({ recommended: "Go now" });
    answer = JSON.stringify(writing);
    expect(await service.remake((await repository.get(OWNER, raised.id))!, async () => null)).toMatchObject({ remade: false });
    await vi.waitFor(async () => expect(needsYouQuestion((await repository.get(OWNER, raised.id))!)).toBe(writing.question));
    const card = (await repository.get(OWNER, raised.id))!;
    expect((card.payload.ask as { recommended?: string }).recommended).toBeUndefined();
    expect(card.payload.recommendedDefault).toBe(false);
  });

  it("takes only the strict JSON with one effect per option", () => {
    expect(parseCardWriting(JSON.stringify(writing), ["Go now", "Done", "Failed"])).toEqual(writing);
    expect(parseCardWriting(JSON.stringify({ ...writing, extra: 1 }), ["Go now", "Done", "Failed"])).toBeNull();
    expect(parseCardWriting(JSON.stringify({ ...writing, question: "" }), ["Go now", "Done", "Failed"])).toBeNull();
    expect(parseCardWriting(JSON.stringify({ ...writing, effects: [] }), [])).toMatchObject({ effects: [] });
  });
});
