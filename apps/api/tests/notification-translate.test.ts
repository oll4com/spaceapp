import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { eventSchema, NEEDS_YOU_FIXED_WORDS, needsYouCardTexts, needsYouMailTranslation, needsYouTranslation, type UiLanguage } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus, makeSpaceId } from "@space/runtime";
import { browserHandoffQuestion } from "../src/notifications/browser-handoff.js";
import { createNotificationService } from "../src/notifications/service.js";
import { CARD_TRANSLATOR_VERSION, createCardCompleter, createCardTranslator, PartialTranslation, foreignLanguage, translateCard, translateMail, translationFlaw } from "../src/notifications/translate.js";

const GREEK: Record<string, string> = {
  "Approve data delete on qm:207?": "Έγκριση διαγραφής δεδομένων στο qm:207;", "Monitoring Copilot needs you": "Το Monitoring Copilot σε χρειάζεται",
  "The backup at /var/backups/vzdump-qemu-207.vma.zst is 40 GB.": "Το αντίγραφο στο /var/backups/vzdump-qemu-207.vma.zst είναι 40 GB.",
  "Disk usage at 91 %": "Χρήση δίσκου 91 %", "Approve": "Έγκριση", "Decline": "Απόρριψη", "": ""
};

// Operator 1/11 23:09 WIB «needs you να ειναι στην γλώσσα που εχω ορισει»: a card is translated once when raised, the original kept.
describe("needs-you cards in the operator's language", () => {
  it("goal 7365014c: Space's own start-now words read as Nous asked them, whatever the model wrote", async () => {
    const record = { title: "Andy needs you", body: "Sign at https://a.test", payload: { ask: { question: "Start now?", options: ["Go now", "Later today"], answer: { kind: "PANE" } } } };
    const out = await translateCard(async (texts) => texts.map((text) => text && `EL:${text}`), record, "el");
    expect(out).toMatchObject({ question: "Ξεκινάς τώρα;", options: ["Πάμε τώρα", "Αργότερα σήμερα"], body: "EL:Sign at https://a.test" });
  });

  it("stage 3 (plan clipboard:wPbwNNNHg2q7): carries the brief's subject and why, the options keeping their place", async () => {
    const record = { title: "Andy needs you", body: "Pick one", payload: { ask: { question: "Which region?", options: ["EU", "US"], answer: { kind: "PANE" } }, brief: { subject: "Shop region", origin: { source: "AGENT", triggers: [] }, why: "The deploy waits on it", gaps: [] } } };
    const out = await translateCard(async (texts) => texts.map((text) => text && `EL:${text}`), record, "el");
    expect(out).toMatchObject({ options: ["EL:EU", "EL:US"], subject: "EL:Shop region", why: "EL:The deploy waits on it", version: CARD_TRANSLATOR_VERSION });
    expect(needsYouTranslation({ ...record, payload: { ...record.payload, translated: out } }, "el")?.subject).toBe("EL:Shop region");
    // Stage 6: one effect per option is translated with it; the card without effects kept its texts, so no translator bump.
    const stated = { ...record, payload: { ...record.payload, brief: { ...record.payload.brief, effects: ["I deploy to Frankfurt", "I deploy to Ohio"] } } };
    const withEffects = await translateCard(async (texts) => texts.map((text) => text && `EL:${text}`), stated, "el");
    expect(withEffects).toMatchObject({ options: ["EL:EU", "EL:US"], effects: ["EL:I deploy to Frankfurt", "EL:I deploy to Ohio"], subject: "EL:Shop region", why: "EL:The deploy waits on it", version: CARD_TRANSLATOR_VERSION });
    expect(out).not.toHaveProperty("effects");
  });

  it("NEEDSYOU-001: an earlier card's close reason is translated with the card, keyed by its entry, the card's texts keeping their place", async () => {
    const history = [{ how: "EARLIER", id: "n:1", at: "2026-12-12T10:00:00.000Z", question: "Q1", by: "Nous", reason: "the plan moved on" },
      { how: "EARLIER", id: "n:2", at: "2026-12-12T11:00:00.000Z", question: "Q2", answer: "yes" }];
    const record = { title: "Andy needs you", body: "Pick one", payload: { ask: { question: "Which region?", options: ["EU", "US"], answer: { kind: "PANE" } }, history } };
    const out = await translateCard(async (texts) => texts.map((text) => text && `EL:${text}`), record, "el");
    expect(out).toMatchObject({ question: "EL:Which region?", options: ["EL:EU", "EL:US"], reasons: { "n:1": "EL:the plan moved on" }, version: CARD_TRANSLATOR_VERSION });
    expect(needsYouTranslation({ ...record, payload: { ...record.payload, translated: out } }, "el")?.reasons).toEqual({ "n:1": "EL:the plan moved on" });
    // Only the reason in English still asks for a translation into Greek.
    expect(await translateCard(async (texts) => texts.map((text) => text && `EL:${text}`), { title: "Ναι", body: "", payload: { ask: { question: "Ναι;" }, history } }, "el")).toMatchObject({ reasons: { "n:1": "EL:the plan moved on" } });
  });

  const card = (body = "The backup at /var/backups/vzdump-qemu-207.vma.zst is 40 GB.\n\nChecked first:\nDisk usage at 91 %") => ({
    ownerUserId: "user:1", roomId: "room:1", paneId: "pane:1", source: "MONITORING_COPILOT" as const, kind: "MONITORING_REVIEW", severity: "ATTENTION" as const,
    title: "Monitoring Copilot needs you", body, link: { roomId: "room:1", paneId: "pane:1" }, dedupeKey: "monitoring:review:1", telegram: false,
    payload: { asker: "Monitoring 1", ask: { question: "Approve data delete on qm:207?", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION" as const, copilot: "MONITORING", item: "REVIEW" as const, itemId: "monrev:1" } } }
  });
  const setup = (language: UiLanguage | undefined) => {
    const repository = new InMemorySpaceNotificationsRepository();
    const translate = vi.fn(async (texts: string[]) => texts.map((text) => GREEK[text] ?? `EL:${text}`));
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), translate,
      userSettings: async () => ({ notifications: null, ...(language ? { uiLanguage: language } : {}) }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    return { repository, translate, service };
  };

  // 12/12 (needs-you plan stage 2): a title that only names who asks is stored as the card's subject, here its first sentence; the translation is of the stored card.
  const STORED_TITLE = "The backup at /var/backups/vzdump-qemu-207.vma.zst is 40 GB.";
  // What a version 3 translator stored: the texts without the brief's subject and why (stage 3 adds those last).
  const storedFrom = (base: ReturnType<typeof card>) => JSON.stringify(needsYouCardTexts({ ...base, title: STORED_TITLE } as never).texts.slice(0, -2));
  it("adds the Greek text beside the original, the checked header left for the dock's fold, and reuses it for the same card", async () => {
    const { service, translate } = setup("el");
    const raised = await service.raise(card());
    await vi.waitFor(async () => expect(needsYouTranslation((await service.get("user:1", raised.id))!, "el")).not.toBeNull());
    const record = (await service.get("user:1", raised.id))!;
    // OBS-006: the translator names the card, which Space Gateway's request log rows then carry.
    expect((translate.mock.calls[0] as unknown[])[2]).toBe(raised.id);
    expect([record.title, record.payload.raisedTitle]).toEqual([STORED_TITLE, "Monitoring Copilot needs you"]);
    expect(needsYouTranslation(record, "el")).toMatchObject({ title: "Το αντίγραφο στο /var/backups/vzdump-qemu-207.vma.zst είναι 40 GB.", question: "Έγκριση διαγραφής δεδομένων στο qm:207;",
      options: ["Έγκριση", "Απόρριψη"], body: "Το αντίγραφο στο /var/backups/vzdump-qemu-207.vma.zst είναι 40 GB.\n\nChecked first:\nΧρήση δίσκου 91 %" });
    // The same card raised again (its payload replaced) takes the kept translation, no second model call.
    await service.raise(card());
    await vi.waitFor(async () => expect(needsYouTranslation((await service.get("user:1", raised.id))!, "el")).not.toBeNull());
    expect(translate).toHaveBeenCalledTimes(1);
    // A changed text is not shown with the old translation.
    const changed = await service.raise(card("The backup is 41 GB now."));
    expect(needsYouTranslation(changed, "el")).toBeNull();
  });

  it("translates a card raised before the operator chose Greek when Needs you is read, once however often it is read", async () => {
    let language: UiLanguage | undefined = undefined;
    const repository = new InMemorySpaceNotificationsRepository();
    const translate = vi.fn(async (texts: string[]) => { await new Promise((resolve) => setTimeout(resolve, 10)); return texts.map((text) => GREEK[text] ?? `EL:${text}`); });
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), translate,
      userSettings: async () => ({ notifications: null, ...(language ? { uiLanguage: language } : {}) }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    const raised = await service.raise(card());
    expect(translate).not.toHaveBeenCalled();
    language = "el";
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await vi.waitFor(async () => expect(needsYouTranslation((await service.get("user:1", raised.id))!, "el")?.question).toBe("Έγκριση διαγραφής δεδομένων στο qm:207;"));
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it("makes a translation an older translator kept again once on read, showing it meanwhile (stable 1/11: campaign card ab76acad)", async () => {
    const { service, translate } = setup("el");
    const base = card();
    const old = { language: "el", from: storedFrom(base), title: "Monitoring Copilot σε χρειάζεται",
      body: "The backup is 40 GB.", question: "Approve data delete on qm:207;", options: ["Approve", "Decline"] };
    const raised = await service.raise({ ...base, payload: { ...base.payload, translated: old } });
    expect(needsYouTranslation(raised, "el")?.title).toBe("Monitoring Copilot σε χρειάζεται");
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await vi.waitFor(async () => expect(needsYouTranslation((await service.get("user:1", raised.id))!, "el")).toMatchObject({ version: CARD_TRANSLATOR_VERSION, title: "Το αντίγραφο στο /var/backups/vzdump-qemu-207.vma.zst είναι 40 GB." }));
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it("makes a current translation that still reads English again on read (stable 23/11: card 0cbcf2e5, «Kate needs you», body left English)", async () => {
    const { service, translate } = setup("el");
    const base = card();
    const english = { language: "el", from: storedFrom(base), title: "Το Monitoring Copilot σε χρειάζεται", version: 3,
      body: "Χειριστής: open the backup and check that it is on the disk before you delete it, then answer here.", question: "Έγκριση διαγραφής δεδομένων στο qm:207;", options: ["Έγκριση", "Απόρριψη"] };
    const raised = await service.raise({ ...base, payload: { ...base.payload, translated: english } });
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await vi.waitFor(async () => expect(needsYouTranslation((await service.get("user:1", raised.id))!, "el")?.body).toMatch(/^Το αντίγραφο/));
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it("logs why an older translation could not be made again and waits 10 minutes before the next try, the old text showing meanwhile", async () => {
    const repository = new InMemorySpaceNotificationsRepository();
    let at = Date.parse("2026-11-01T22:51:53.000Z");
    const translate = vi.fn(async () => { throw new Error("The card translator left out texts 4 of 5, twice."); });
    const warn = vi.fn();
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), translate, now: () => new Date(at).toISOString(), log: { warn } as never,
      userSettings: async () => ({ notifications: null, uiLanguage: "el" }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    const base = card();
    const old = { language: "el", from: storedFrom(base), title: "Monitoring Copilot σε χρειάζεται",
      body: "The backup is 40 GB.", question: "Approve data delete on qm:207;", options: ["Approve", "Decline"] };
    const raised = await service.raise({ ...base, payload: { ...base.payload, translated: old } });
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.objectContaining({ notificationId: raised.id, err: expect.objectContaining({ message: expect.stringContaining("left out texts 4 of 5") }) }), "Notification translation failed."));
    at += 3 * 60_000;
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(translate).toHaveBeenCalledTimes(1);
    expect(needsYouTranslation((await service.get("user:1", raised.id))!, "el")?.title).toBe("Monitoring Copilot σε χρειάζεται");
    at += 8 * 60_000;
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(2));
  });

  it("logs a translator that gives nothing for a card whose Greek still reads English, and tries again after 10 minutes (stable 30/11: 0cbcf2e5)", async () => {
    const repository = new InMemorySpaceNotificationsRepository();
    let at = Date.parse("2026-11-30T13:48:00.000Z");
    const translate = vi.fn(async () => null);
    const warn = vi.fn();
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), translate, now: () => new Date(at).toISOString(), log: { warn } as never,
      userSettings: async () => ({ notifications: null, uiLanguage: "el" }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    const base = card();
    const english = { language: "el", from: storedFrom(base), title: "Το Monitoring Copilot σε χρειάζεται", version: 3,
      body: "Χειριστής: open the backup and check that it is on the disk before you delete it, then answer here.", question: "Έγκριση διαγραφής δεδομένων στο qm:207;", options: ["Έγκριση", "Απόρριψη"] };
    const raised = await service.raise({ ...base, payload: { ...base.payload, translated: english } });
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.objectContaining({ notificationId: raised.id, err: expect.objectContaining({ message: expect.stringContaining("not set up") }) }), "Notification translation failed."));
    at += 11 * 60_000;
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 });
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(2));
  });

  it("translates on a Needs you read from a browser that lists Greek first while the language is unset (nous_msg:40900116)", async () => {
    const { service, translate } = setup(undefined);
    const raised = await service.raise(card());
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 }, ["en-US", "el"]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(translate).not.toHaveBeenCalled();
    await service.list("user:1", { status: "NEEDS_YOU", limit: 50 }, ["el-GR", "en"]);
    await vi.waitFor(async () => expect(needsYouTranslation((await service.get("user:1", raised.id))!, "el")).not.toBeNull());
  });

  it("translates nothing in English, nothing already Greek and nothing that needs no one", async () => {
    const english = setup(undefined);
    await english.service.raise(card());
    const greek = setup("el");
    await greek.service.raise({ ...card("Το αντίγραφο είναι 40 GB."), title: "Χρειάζεσαι", payload: { ask: { question: "Να διαγραφεί;", answer: { kind: "NOUS" as const } } } });
    await greek.service.raise({ ...card(), kind: "MAIL_RECEIVED", severity: "INFO", dedupeKey: "mail:1" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(english.translate).not.toHaveBeenCalled();
    expect(greek.translate).not.toHaveBeenCalled();
  });

  it("asks the gateway with the texts keyed by place, empty ones left out, asks a left-out text once more, and says why an answer is unusable", async () => {
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const texts = JSON.parse(JSON.parse(String(init?.body)).messages[1].content) as Record<string, string>;
      return new Response(JSON.stringify({ choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, `EL ${text}`])))}\n\`\`\`` } }] }));
    });
    const keyFile = join(await mkdtemp(join(tmpdir(), "space-card-translate-")), "gateway.key");
    await writeFile(keyFile, "sk-test\n", "utf8");
    const translate = createCardTranslator({ baseUrl: "http://127.0.0.1:4920/v1", keyFile, fetchImpl: fetchImpl as never });
    // A card with no "Checked first" (a Mail campaign review, e12d2047 on 1/11) sends no empty string the model could drop, and its keys run without
    // a gap the model could close (12/11 public-host reboot card: given 0,1,3,4,5 it renumbered them; the question read «Έγκριση», both options «Απόρριψη»).
    expect(await translate(["Approve the campaign", "Read every mail", "", "Approve", "Decline"], "el")).toEqual(["EL Approve the campaign", "EL Read every mail", "", "EL Approve", "EL Decline"]);
    expect(JSON.parse(JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)).messages[1].content)).toEqual({ 0: "Approve the campaign", 1: "Read every mail", 2: "Approve", 3: "Decline" });
    expect(String(fetchImpl.mock.calls[0]![0])).toBe("http://127.0.0.1:4920/pools/adaption/v1/chat/completions");
    expect((fetchImpl.mock.calls[0]![1]!.headers as Record<string, string>)["x-request-id"]).toBeUndefined();
    await translate(["Approve and send"], "el", "notification:0123456789abcdef01234567");
    expect((fetchImpl.mock.calls.at(-1)![1]!.headers as Record<string, string>)["x-request-id"]).toBe("notification:0123456789abcdef01234567");
    const reply = (content: string) => async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    // A text the model left out is asked once more alone; the answer keeps the rest (stable 1/11: bff6dfcb's version 1 text stayed, nothing said why).
    fetchImpl.mockClear();
    fetchImpl.mockImplementationOnce(reply("{\"0\": \"one\"}"));
    expect(await translate(["Hold", "Skip"], "el")).toEqual(["one", "EL Skip"]);
    expect(JSON.parse(JSON.parse(String(fetchImpl.mock.calls[1]![1]!.body)).messages[1].content)).toEqual({ 1: "Skip" });
    fetchImpl.mockImplementationOnce(reply("{\"0\": \"one\"}")).mockImplementationOnce(reply("{}"));
    await expect(translate(["Pause", "Resume"], "el")).rejects.toThrow("left out texts 1 of 2, twice");
    // Into Greek, a value still in English prose counts as left out and is never kept in memory (stable 23/11: card 0cbcf2e5 stored its body English).
    const prose = "Open the invite mail on your phone and pass the SMS code, then I finish the rest of it.";
    fetchImpl.mockImplementationOnce(reply(JSON.stringify({ 0: `Χειριστής: ${prose}` }))).mockImplementationOnce(reply(JSON.stringify({ 0: "Άνοιξε το mail με την πρόσκληση στο κινητό σου και δώσε τον κωδικό SMS, μετά τα υπόλοιπα τα κάνω εγώ." })));
    expect(await translate([prose], "el")).toEqual(["Άνοιξε το mail με την πρόσκληση στο κινητό σου και δώσε τον κωδικό SMS, μετά τα υπόλοιπα τα κάνω εγώ."]);
    fetchImpl.mockImplementationOnce(reply(JSON.stringify({ 0: prose }))).mockImplementationOnce(reply(JSON.stringify({ 0: prose })));
    await expect(translate(["Pass the code on the phone and tell me when it is done."], "el")).rejects.toThrow("left out texts 0 of 1, twice");
    fetchImpl.mockImplementationOnce(reply(JSON.stringify({ 0: "Πέρασε τον κωδικό στο τηλέφωνο και πες μου όταν γίνει." })));
    expect(await translate(["Pass the code on the phone and tell me when it is done."], "el")).toEqual(["Πέρασε τον κωδικό στο τηλέφωνο και πες μου όταν γίνει."]);
    // A number kept as written, and words around the object, are still the answer.
    fetchImpl.mockImplementationOnce(reply("Here it is: {\"0\": 7, \"1\": \"Όχι\"} Done."));
    expect(await translate(["7", "No"], "el")).toEqual(["7", "Όχι"]);
    // An answer cut at the token cap is not taken while another route answers (stable 6/12: groq gpt-oss stopped at 3072 tokens mid-object).
    fetchImpl.mockImplementationOnce(async () => new Response(JSON.stringify({ choices: [{ message: { content: "{\"0\": \"Άνοι" }, finish_reason: "length" }] })))
      .mockImplementationOnce(reply("{\"0\": \"Άνοιξε\"}"));
    expect(await translate(["Open it"], "el")).toEqual(["Άνοιξε"]);
    // An answer with no JSON object asks the next route (stable 8/12 02:12Z: 4,141 characters with no object lost the card's translation).
    fetchImpl.mockImplementationOnce(reply("Sorry, here: [")).mockImplementationOnce(reply("{\"0\": \"Ξεκίνα\", \"1\": \"Σταμάτα\"}"));
    expect(await translate(["Start", "Stop"], "el")).toEqual(["Ξεκίνα", "Σταμάτα"]);
    for (let route = 0; route < 8; route += 1) fetchImpl.mockImplementationOnce(reply("Sorry, here: ["));
    await expect(translate(["Open", "Close"], "el")).rejects.toThrow("not a JSON object");
    for (const status of [429, 503, 503, 429, 503, 503, 429, 503]) fetchImpl.mockImplementationOnce(async () => new Response("held", { status }));
    await expect(translate(["Open", "Close"], "el")).rejects.toThrow("no route with room: deepseek-v4.1-flash-1017 429, glm-4.7 503, gemini-3-flash-preview 503, gemini-3.5-flash-lite 429, openai/gpt-oss-120b 503, @cf/openai/gpt-oss-120b 503, gemma-4-31b-it 429, gpt-5.6-luna 503");
    // Texts translated before come from memory: a card made only of them asks nothing, a mixed one asks only its new text.
    fetchImpl.mockClear();
    expect(await translate(["Approve", "", "Decline"], "el")).toEqual(["EL Approve", "", "EL Decline"]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await translate(["Approve", "Archive"], "el")).toEqual(["EL Approve", "EL Archive"]);
    expect(JSON.parse(JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)).messages[1].content)).toEqual({ 0: "Archive" });
    // The memory is per language: the same text into English is asked.
    await translate(["Approve"], "en");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(await createCardTranslator({ baseUrl: null, keyFile, fetchImpl: fetchImpl as never })(["Approve"], "el")).toBeNull();
  });

  // Stage 8 (plan clipboard:wPbwNNNHg2q7; audit: 2 translations had letters of another alphabet inside a Greek word): such a value, a third language
  // and a value far shorter than its source are refused, the next route of the order is asked, and when every route's answer is refused the card keeps its original.
  it("stage 8: refuses a Greek value with foreign letters, in a third language or far shorter than its source, and asks the next route", async () => {
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const texts = JSON.parse(JSON.parse(String(init?.body)).messages[1].content) as Record<string, string>;
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, `EL ${text}`]))) } }] }));
    });
    const keyFile = join(await mkdtemp(join(tmpdir(), "space-card-translate-")), "gateway.key");
    await writeFile(keyFile, "sk-test\n", "utf8");
    const translate = createCardTranslator({ baseUrl: "http://127.0.0.1:4920/v1", keyFile, fetchImpl: fetchImpl as never });
    const reply = (value: string) => async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ 0: value }) } }] }));
    const source = "Open the invite mail on your phone and pass the SMS code to the pane, then tell me when it is done.";
    const good = "Άνοιξε το mail με την πρόσκληση στο κινητό σου, δώσε τον κωδικό SMS στο pane και πες μου όταν τελειώσεις.";
    // A Cyrillic "о" inside a Greek word: the next route's answer is the one kept.
    fetchImpl.mockImplementationOnce(reply("Άνοιξε το mail με την πρόσκληση στο κινητό σου, δώσε τον κωδικ\u043es στο pane και πες μου όταν τελειώσεις.")).mockImplementationOnce(reply(good));
    expect(await translate([source], "el")).toEqual([good]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // Far shorter than a source of 80+ characters, then French: each asks the next route.
    fetchImpl.mockClear();
    fetchImpl.mockImplementationOnce(reply("Εντάξει.")).mockImplementationOnce(reply("Ouvrez le mail sur votre téléphone et donnez le code au pane, puis dites-moi quand c'est fini.")).mockImplementationOnce(reply(good));
    expect(await translate([`${source} `], "el")).toEqual([good]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    // Every route's answer refused: one pass, no second ask for the same text, the card keeps its original.
    fetchImpl.mockClear();
    for (let route = 0; route < 8; route += 1) fetchImpl.mockImplementationOnce(reply("Εντάξει."));
    await expect(translate([`${source}  `], "el")).rejects.toThrow("refused: far shorter than its source");
    expect(fetchImpl).toHaveBeenCalledTimes(8);
    // Stable 13/12: in a batch, only the refused value is left out; the rest stand (the step log keeps them) and nothing is asked again.
    fetchImpl.mockClear();
    const both = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ 0: "Κράτα", 1: "Привет" }) } }] }));
    for (let route = 0; route < 8; route += 1) fetchImpl.mockImplementationOnce(both);
    const partial = await translate(["Hold", `${source}   `], "el").catch((error: unknown) => error);
    expect(partial).toBeInstanceOf(PartialTranslation);
    expect(partial).toMatchObject({ message: expect.stringContaining("refused: letters of a foreign alphabet (texts 1 of 2)"), texts: ["Κράτα", null] });
    expect(fetchImpl).toHaveBeenCalledTimes(8);
    // The source's own foreign letters, a short source and a kept name are no flaw; English output is never judged this way.
    expect(translationFlaw("Αγόρασε το 東京 παιχνίδι", "Αγόρασε το 東京 παιχνίδι σήμερα")).toBeNull();
    expect(translationFlaw("Hold", "Κράτα")).toBeNull();
    expect(translationFlaw("Open Cloudflare Tunnel", "Άνοιξε το Cloudflare Tunnel")).toBeNull();
    // Review 12/12: three or more kept product names are the source's own words, not a third language (every sign-in card would have stayed English).
    expect(translationFlaw("Sign in to Google Cloud Console", "Συνδέσου στο Google Cloud Console")).toBeNull();
    expect(translationFlaw("Approve the Hetzner Robot Webservice order?", "Έγκριση της παραγγελίας Hetzner Robot Webservice;")).toBeNull();
    expect(translationFlaw("Publish the post on LinkedIn?", "Pubblicare il post su LinkedIn adesso oppure domani mattina presto?")).toBe("a third language");
    expect(translationFlaw(source, "Привет")).toBe("letters of a foreign alphabet");
    // Stable 13/12, campaign card faa5ddc7: Vietnamese letters inside a Greek word and the model's edit marks; the source's own accents and brackets stay.
    expect(translationFlaw("66 eligible recipients from UBX", "66 đủνιοι παραλήπτες από UBX")).toBe("letters of a foreign alphabet");
    expect(translationFlaw("Read and approve mail campaign", "Διάβασε και([-έγκρινε]) την καμπάνια email")).toBe("brackets its source does not have");
    expect(translationFlaw("Order from Café Müller", "Παραγγελία από Café Müller")).toBeNull();
    expect(translationFlaw("From: ExampleStore <info@examplestore.example> [SMTP]", "Από: ExampleStore <info@examplestore.example> [SMTP]")).toBeNull();
  });

  it("22/12: the plan card's Why and Where labels read in Greek without the model", async () => {
    const asked = vi.fn(async (texts: readonly string[]) => texts.map((text) => text && `EL:${text}`));
    const record = { title: "Launch the shop", body: "Why: Λείπει η έγκριση\nWhere: Κατάστημα", payload: { ask: { question: "Να ξεκινήσει;", options: ["Go now"], answer: { kind: "NOUS" } } } };
    expect((await translateCard(asked as never, record, "el"))?.body).toBe("Γιατί: Λείπει η έγκριση\nΠού: Κατάστημα");
  });

  it("stage 8: Space's own whole-text phrases read in Greek from the table, title included, whatever the model wrote", async () => {
    const record = { title: "The browser needs you", body: "Sign at https://a.test", payload: { ask: { question: "Solve the check in the pane's browser", options: ["Go now"], answer: { kind: "PANE" } } } };
    expect(await translateCard(async (texts) => texts.map((text) => text && `EL:${text}`), record, "el")).toMatchObject({ title: "Ο browser σε χρειάζεται", question: "Λύσε τον έλεγχο στον browser του pane" });
    // Every phrase browserHandoffQuestion writes without a site is in the table.
    for (const kind of ["LOGIN", "MFA", "CAPTCHA", "OTHER"]) expect(NEEDS_YOU_FIXED_WORDS.el).toHaveProperty([browserHandoffQuestion(`${kind}:`, null)]);
  });

  it("asks the granted pools, then the free pools (Cloudflare and Adaption after groq, 30/11 and 5/12; Inception out 7/12) and Codex last; a Codex 429 rests Codex 30 minutes for every caller (plan clipboard:nsWKwUFhUFWA slice 7)", async () => {
    const answer = (texts: Record<string, string>) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, `EL ${text}`]))) } }] }));
    const asked = (init?: RequestInit) => JSON.parse(JSON.parse(String(init?.body)).messages[1].content) as Record<string, string>;
    // The pools are spent (429), and Codex answers until it refuses with 429 too.
    let codex = 200;
    const fetchImpl = vi.fn(async (url: unknown, init?: RequestInit) => String(url).includes("/pools/") ? new Response("spent", { status: 429 })
      : codex === 429 ? new Response(JSON.stringify({ error: { code: "usage_limit_reached" } }), { status: 429 }) : answer(asked(init)));
    const keyFile = join(await mkdtemp(join(tmpdir(), "space-card-translate-")), "gateway.key");
    await writeFile(keyFile, "sk-test\n", "utf8");
    const cards = createCardTranslator({ baseUrl: "http://127.0.0.1:4920/v1", keyFile, fetchImpl: fetchImpl as never });
    const steps = createCardTranslator({ baseUrl: "http://127.0.0.1:4920/v1", keyFile, fetchImpl: fetchImpl as never });
    expect(await cards(["Approve", "Decline"], "el", "notification:0123456789abcdef01234567")).toEqual(["EL Approve", "EL Decline"]);
    expect(fetchImpl.mock.calls.map(([called]) => String(called).replace("http://127.0.0.1:4920", ""))).toEqual(["/pools/adaption/v1/chat/completions", "/pools/zai/v1/chat/completions", "/pools/gemini/v1/chat/completions",
      "/pools/gemini/v1/chat/completions", "/pools/groq/v1/chat/completions", "/pools/cloudflare/v1/chat/completions", "/pools/adaption/v1/chat/completions",
      "/v1/chat/completions"]);
    const init = fetchImpl.mock.calls[7]![1]!;
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "gpt-5.6-luna", store: false });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)).store).toBeUndefined();
    // Cloudflare's default 256 tokens went to gpt-oss reasoning (5/12: content null on every full card); only that route asks for more.
    expect(JSON.parse(String(fetchImpl.mock.calls[5]![1]!.body)).max_tokens).toBe(4000);
    expect(JSON.parse(String(fetchImpl.mock.calls[6]![1]!.body)).max_tokens).toBeUndefined();
    // Groq's gpt-oss spent its 3072-token cap reasoning (6/12); only the translator's groq route asks for low reasoning.
    expect(JSON.parse(String(fetchImpl.mock.calls[4]![1]!.body)).reasoning_effort).toBe("low");
    expect(JSON.parse(String(fetchImpl.mock.calls[5]![1]!.body)).reasoning_effort).toBeUndefined();
    expect((init.headers as Record<string, string>)["x-request-id"]).toBe("notification:0123456789abcdef01234567");
    // Codex refuses one translator: the other one does not ask it either (one rest for every caller), until 30 minutes pass.
    codex = 429;
    await expect(cards(["Pause"], "el")).rejects.toThrow("gpt-5.6-luna 429");
    fetchImpl.mockClear();
    await expect(steps(["Resume"], "el")).rejects.toThrow("no route with room: deepseek-v4.1-flash-1017 429, glm-4.7 429, gemini-3-flash-preview 429, gemini-3.5-flash-lite 429, openai/gpt-oss-120b 429, @cf/openai/gpt-oss-120b 429, gemma-4-31b-it 429.");
    expect(fetchImpl.mock.calls.some(([called]) => !String(called).includes("/pools/"))).toBe(false);
    codex = 200;
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 31 * 60_000);
    expect(await steps(["Resume"], "el")).toEqual(["EL Resume"]);
    vi.restoreAllMocks();
  });
});

// Operator 21/11 nous_msg:e9b4df3e: a card's mail in neither Greek nor English is translated when the card is raised, the original kept.
describe("needs-you mail in a third language", () => {
  const FRENCH = { subject: "Vous êtes invité à accéder au portail candidat de Venture Talents", text: "Bonjour, vous pouvez maintenant accéder à votre espace candidat avec le lien ci-dessous. Merci et à bientôt.", at: "2026-11-21T10:00:00.000Z" };
  const ENGLISH = { subject: "Your invoice is ready", text: "Hello, the invoice for this month is attached to this mail. Thanks for your order.", at: null };
  const GREEK_MAIL = { subject: "Η παραγγελία σας", text: "Καλημέρα, η παραγγελία σας στάλθηκε σήμερα. Ευχαριστούμε.", at: null };
  const toGreek = vi.fn(async (texts: string[]) => texts.map((text) => `EL:${text}`));

  it("tells French from English and Greek, links and ids aside", () => {
    expect(foreignLanguage(`${FRENCH.subject}\n${FRENCH.text}`)).toBe(true);
    expect(foreignLanguage(`${ENGLISH.subject}\n${ENGLISH.text} https://portail.example.fr/candidat?token=abcdef`)).toBe(false);
    expect(foreignLanguage(`${GREEK_MAIL.subject}\n${GREEK_MAIL.text}`)).toBe(false);
    expect(foreignLanguage("Сообщение о доставке")).toBe(true);
  });

  it("stores the French subject and body translated beside the original; English and Greek stay as written", async () => {
    expect(await translateMail(toGreek, FRENCH, "el")).toEqual({ language: "el", original: FRENCH, subject: `EL:${FRENCH.subject}`, text: `EL:${FRENCH.text}` });
    toGreek.mockClear();
    expect(await translateMail(toGreek, ENGLISH, "el")).toEqual({ language: "el", original: ENGLISH });
    expect(await translateMail(toGreek, GREEK_MAIL, "en")).toEqual({ language: "en", original: GREEK_MAIL });
    expect(toGreek).not.toHaveBeenCalled();
  });

  const mailCard = {
    ownerUserId: "user:1", roomId: "room:1", paneId: "pane:1", source: "MAIL_COPILOT" as const, kind: "REVIEW_REQUESTED", severity: "ATTENTION" as const,
    title: "Mail Copilot needs you", body: "A candidate portal invite from Venture Talents.", link: { roomId: "room:1", paneId: "pane:1", target: "thread:me@example.com:t1" }, dedupeKey: "mail:review:1", telegram: false,
    payload: {}
  };
  const setup = (translate: (texts: string[]) => Promise<string[]>) => {
    const repository = new InMemorySpaceNotificationsRepository();
    const mail = vi.fn(async () => FRENCH);
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), translate,
      userSettings: async () => ({ notifications: null, uiLanguage: "en", agentLanguage: "el" }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    service.setMail(mail);
    return { service, mail };
  };

  it("translates the card's mail into the agent language when raised and keeps the original", async () => {
    const { service, mail } = setup(async (texts) => texts.map((text) => `EL:${text}`));
    const raised = await service.raise(mailCard);
    await vi.waitFor(async () => expect((await service.get("user:1", raised.id))!.payload.mailTranslated).toBeDefined());
    const record = (await service.get("user:1", raised.id))!;
    expect(mail).toHaveBeenCalledWith("user:1", expect.objectContaining({ account: "me@example.com", threadId: "t1" }));
    expect(record.payload.mailTranslated).toMatchObject({ language: "el", original: FRENCH });
    expect(needsYouMailTranslation(record, "el", FRENCH)).toEqual({ subject: `EL:${FRENCH.subject}`, text: `EL:${FRENCH.text}` });
    // A newer message in the thread is not shown with the older one's translation.
    expect(needsYouMailTranslation(record, "el", { subject: FRENCH.subject, at: "2026-11-22T10:00:00.000Z" })).toBeNull();
  });

  it("still raises the card when the translation fails, the mail shown as sent", async () => {
    const { service, mail } = setup(async () => { throw new Error("no route with room"); });
    const raised = await service.raise(mailCard);
    await vi.waitFor(() => expect(mail).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    const record = (await service.get("user:1", raised.id))!;
    expect(record.status).toBe("OPEN");
    expect(record.payload.mailTranslated).toBeUndefined();
    expect(needsYouMailTranslation(record, "el", FRENCH)).toBeNull();
  });

  it("the card writer takes the Room Agent model's answer first and the translator's gateway route when it has none (operator 20/12)", async () => {
    const fetchImpl = vi.fn<(url: unknown, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ choices: [{ message: { content: "{\"question\": \"from the gateway\"}" } }] })));
    const keyFile = join(await mkdtemp(join(tmpdir(), "space-card-writer-")), "gateway.key");
    await writeFile(keyFile, "sk-test\n", "utf8");
    const first = vi.fn(async () => "{\"question\": \"from the Room Agent\"}");
    const complete = createCardCompleter({ baseUrl: "http://127.0.0.1:4920/v1", keyFile, fetchImpl: fetchImpl as never, first });
    expect(await complete("system", "card", "notification:1")).toContain("from the Room Agent");
    expect(fetchImpl).not.toHaveBeenCalled();
    first.mockResolvedValueOnce(null as never);
    expect(await complete("system", "card", "notification:1")).toContain("from the gateway");
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]!.body)).messages).toEqual([{ role: "system", content: "system" }, { role: "user", content: "card" }]);
    first.mockRejectedValueOnce(new Error("down"));
    expect(await complete("system", "card")).toContain("from the gateway");
    expect(await createCardCompleter({ baseUrl: null, keyFile, fetchImpl: fetchImpl as never })("system", "card")).toBeNull();
    // Every route out of room: the reason reaches the caller's log.
    await expect(createCardCompleter({ baseUrl: "http://127.0.0.1:4920/v1", keyFile, fetchImpl: (async () => new Response("{}", { status: 429 })) as never })("system", "card")).rejects.toThrow("no route with room");
  });
});
