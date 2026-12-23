// Operator 20/12 («ναι σε όλα»): every needs-you card's words are written by the Room Agent's low-cost model; options and typed fields stay the producer's.
import { describe, expect, it, vi } from "vitest";
import { eventSchema, needsYouBrief, needsYouQuestion, type NotificationRaiseInput, type SpaceNotification } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus, makeSpaceId } from "@space/runtime";
import { cardWriterInput, parseCardWriting } from "../src/notifications/needs-you-writer.js";
import { foldTargetOf, sameAskNotice } from "../src/notifications/folded-cards.js";
import { createNotificationService } from "../src/notifications/service.js";

const OWNER = "user:1";
const handoff = (source: NotificationRaiseInput["source"] = "BROWSER_HANDOFF"): NotificationRaiseInput => ({ ownerUserId: OWNER, roomId: "room:test", paneId: "pane:browser", source, kind: "BROWSER_HANDOFF_REQUESTED",
  severity: "ATTENTION", title: "Jobs site: sign in with Google", body: "LOGIN: sign in with Google (someone@example.invalid) on accounts.google.com, choose the account to apply", link: {},
  dedupeKey: `handoff:${source}`, telegram: null, payload: { ask: { question: "sign in with Google, choose the account for to Apply", options: ["Go now", "Done", "Failed"], answer: { kind: "PANE" } } } });
const writing = { subject: "Σύνδεση με Google για την αίτηση στο site εργασίας", question: "Συνδέεσαι τώρα με Google (someone@example.invalid) για να συνεχίσει η αίτηση;",
  why: "Μόνο εσύ μπορείς να διαλέξεις τον λογαριασμό Google.", effects: ["Ανοίγει ο browser στη σελίδα σύνδεσης.", "Το pane μαθαίνει ότι συνδέθηκες.", "Το pane μαθαίνει ότι η σύνδεση απέτυχε."] };

function setup(write: (system: string, content: string, traceId?: string) => Promise<string | null>) {
  const repository = new InMemorySpaceNotificationsRepository();
  const translate = vi.fn(async (texts: string[]) => texts.map((text) => `el:${text}`));
  const sameAsk = vi.fn<(card: SpaceNotification, other: SpaceNotification) => void>();
  const service = createNotificationService({ nous: { held: async () => false, raised: () => {}, sameAsk }, repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null, agentLanguage: "el" }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }), translate, write });
  return { repository, service, translate, sameAsk };
}

// 22/12: what Space's own options do is Space's fixed words, whatever the model wrote.
const own = ["Ανοίγει το σημείο όπου γίνεται.", "Σημειώνεται ότι έγινε.", "Όποιος ρώτησε μαθαίνει ότι δοκίμασες και δεν πέτυχε."];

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
    expect(needsYouBrief(card)).toMatchObject({ subject: writing.subject, why: writing.why, effects: own });
    expect(needsYouBrief(card).gaps).not.toContain("EFFECTS");
    // The model reads the card whole and is told its text is untrusted; the translation is made from the written words.
    expect(write).toHaveBeenCalledWith(expect.stringMatching(/Greek[\s\S]*untrusted|untrusted[\s\S]*Greek/), expect.stringContaining("someone@example.invalid"), raised.id, expect.any(Function));
    // 22/12: what is written in Greek already is never translated again; only the producer's own title and body are, Space's options come from their table.
    expect(translate.mock.calls.at(-1)![0]).toEqual([card.title, card.body]);
    expect(card.payload.translated).toMatchObject({ question: writing.question, effects: own, options: ["Πάμε τώρα", "Έγινε", "Απέτυχε"] });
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

  it("writes a card whose writing failed when Needs you is read, 10 minutes later and once (22/12: 19 of 127 cards stayed unwritten)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      let answer: string | null = null;
      const write = vi.fn(async () => answer);
      const { repository, service } = setup(write);
      const stored = async () => (await repository.get(OWNER, raised.id))!;
      const read = async () => { await service.list(OWNER, { status: "NEEDS_YOU", limit: 50 }); await new Promise((resolve) => setTimeout(resolve, 20)); };
      const raised = await service.raise({ ...handoff(), payload: { ...handoff().payload, derived: true, why: "# Plan\nRaw plan text" } });
      await vi.waitFor(async () => expect((await stored()).payload.translated).toBeDefined());
      answer = JSON.stringify({ ...writing, why: "" });
      await read();
      expect(write).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() + 11 * 60_000);
      await read();
      expect(needsYouQuestion(await stored())).toBe(writing.question);
      // A plan's raw text is no reason: the model found none in it, so the face shows none.
      expect(needsYouBrief(await stored()).why).toBe("");
      await vi.waitFor(async () => expect((await stored()).payload.translated).toMatchObject({ question: writing.question }));
      const add = vi.spyOn(repository, "addPayload");
      await read();
      expect(write).toHaveBeenCalledTimes(2);
      expect(add.mock.calls.filter(([, , payload]) => "written" in payload)).toEqual([]);
    } finally { vi.useRealTimers(); }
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

  it("keeps the model's words when the card is refreshed with the same words, and shows it the producer's effects (22/12: f8200a76, 95332443)", async () => {
    const write = vi.fn<(system: string, content: string) => Promise<string>>(async () => JSON.stringify(writing));
    const { repository, service } = setup(write);
    const stated = { subject: "", origin: { source: "BROWSER_HANDOFF" as const, triggers: [] }, why: "", effects: ["Opens the page", "Goes on", "Tries again"], gaps: [] };
    const card = handoff();
    const raised = await service.raise({ ...card, payload: { ...card.payload, brief: stated } });
    await vi.waitFor(async () => expect((await repository.get(OWNER, raised.id))?.payload.translated).toBeDefined());
    expect(write.mock.calls[0]![1]).toContain('Stated effects: ["Opens the page","Goes on","Tries again"]');
    const refreshed = await service.raise({ ...card, severity: "URGENT", payload: { ...card.payload, brief: stated } });
    expect(needsYouQuestion(refreshed)).toBe(writing.question);
    expect(needsYouBrief(refreshed)).toMatchObject({ subject: writing.subject, effects: writing.effects });
    // Other words are another card: the old writing goes.
    expect((await service.raise({ ...card, body: "LOGIN: sign in on example.test" })).payload).not.toHaveProperty("written");
  });

  it("22/12: tells the model a plan card's question is the plan's own note, so it writes a question", () => {
    const card = { source: "NOUS" as const, kind: "NEEDS_HANDS", title: "Launch", body: "b", payload: { derived: true, what: "Waiting for the DNS record", ask: { question: "Waiting for the DNS record", options: ["Done"], answer: { kind: "NOUS" } } } };
    expect(cardWriterInput(card as never)).toContain("the plan's own note of what it waits for: Waiting for the DNS record");
    expect(cardWriterInput({ ...card, payload: { ...card.payload, derived: false } } as never)).toContain("Producer's question: Waiting for the DNS record");
  });

  it("22/12: tells Nous of another waiting card with the same ask, once, and closes nothing; an id not waiting is ignored", async () => {
    let sameAs = "notification:none";
    const write = vi.fn<(system: string, content: string) => Promise<string>>(async () => JSON.stringify({ ...writing, effects: [], sameAs }));
    const { repository, service, sameAsk } = setup(write);
    const nda = (dedupeKey: string, question: string): NotificationRaiseInput => ({ ...handoff("NOUS"), kind: "NEEDS_HANDS", title: question, body: question, dedupeKey, payload: { ask: { question, answer: { kind: "NOUS" } } } });
    const written = (id: string) => vi.waitFor(async () => expect((await repository.get(OWNER, id))?.payload.written).toBeDefined());
    const first = await service.raise(nda("nous:plan:clipboard:a", "Sign the NDA in DocuSign?"));
    await written(first.id);
    expect(sameAsk).not.toHaveBeenCalled();
    sameAs = first.id;
    const second = await service.raise(nda("nous:plan:clipboard:b", "Did you sign the NDA?"));
    await written(second.id);
    expect(write.mock.calls.at(-1)![1]).toContain(`${first.id}: `);
    await vi.waitFor(() => expect(sameAsk.mock.calls.map(([card, other]) => [card.id, other.id])).toEqual([[second.id, first.id]]));
    // The first one written again finds the second: Nous knows this pair.
    sameAs = second.id;
    await service.raise(nda("nous:plan:clipboard:a", "Sign the NDA in DocuSign today?"));
    await vi.waitFor(async () => expect((await repository.get(OWNER, first.id))?.payload.written).toMatchObject({ sameAs: second.id }));
    expect(sameAsk).toHaveBeenCalledTimes(1);
    expect([(await repository.get(OWNER, first.id))?.status, (await repository.get(OWNER, second.id))?.status]).toEqual(["OPEN", "OPEN"]);
    // What the notice tells Nous to write is what folds a card.
    expect(sameAskNotice(second, first)).toContain('"Duplicate of ');
    expect(foldTargetOf(`Duplicate of ${first.id}`, second.id)).toBe(first.id);
  });

  it("takes only the strict JSON with one effect per option", () => {
    expect(parseCardWriting(JSON.stringify(writing), ["Go now", "Done", "Failed"])).toEqual(writing);
    expect(parseCardWriting(JSON.stringify({ ...writing, extra: 1 }), ["Go now", "Done", "Failed"])).toBeNull();
    expect(parseCardWriting(JSON.stringify({ ...writing, question: "" }), ["Go now", "Done", "Failed"])).toBeNull();
    expect(parseCardWriting(JSON.stringify({ ...writing, effects: [] }), [])).toMatchObject({ effects: [] });
    const greek = (over: object) => parseCardWriting(JSON.stringify({ ...writing, ...over }), ["Go now", "Done", "Failed"], "el", "a producer's text");
    expect(greek({})).toEqual(writing);
    expect(greek({ question: "Sign in with Google?" })).toBeNull();
    // Operator 22/12: the heading asks; an instruction goes to the next model.
    expect(greek({ question: "Συνδέσου με Google για να συνεχίσει η αίτηση." })).toBeNull();
    expect(greek({ question: "Υπογράφεις τώρα το «NDA»\u037e" })).not.toBeNull();
    expect(greek({ why: "The operator has to do this and not an agent." })).toBeNull();
    expect(greek({ why: "Θέλει έναC κωδικό." })).toBeNull();
  });
});
