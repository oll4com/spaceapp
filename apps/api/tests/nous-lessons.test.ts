import { describe, expect, it, vi } from "vitest";
import { NOUS_MESSAGE_MAX_CHARS } from "@space/contracts";
import { InMemoryNousRepository, type NousNote } from "@space/db";
import { createNousAppParityWatch } from "../src/nous/app-parity.js";
import { renderNousWorld } from "../src/nous/digest.js";
import { kindRead } from "./support/text-read-fake.js";
import { createNousLessons, keywordLessons, renderLessons } from "../src/nous/lessons.js";
import { createNousService, type NousRunner } from "../src/nous/service.js";
import { claimsDone } from "../src/nous/turn-claims.js";
import { createNousTools, NOUS_TOOL_RESULT_MAX_CHARS, type NousToolDeps } from "../src/nous/tools.js";

// Operator 31/10 16:25 WIB «Από εκατοντάδες σημειώσεις βλέπω μόνο τις 5 πιο πρόσφατες… φτιάξε μια νέα λογική τύπου space μνήμη»: lessons
// are recalled by relevance, every one of them, whatever their age.
const owner = "user:operator";
const fixed = { kind: "fixed-claim", what: "the pane opens" };
const OLD_LESSON = "27/10 20:46 WIB (operator «βρες τα μόνος σου πριν με ρωτήσεις»): I asked him for the Upwork postal code while the Job Copilot memory "
  + "jobmem:postal held it. Do instead: before any card about a postal code, address or residence, search space_memory_recall and the copilot memories.";
const filler = (index: number) => ({ key: `lessons-1031-other-${index}`, updatedAt: `2026-10-31T0${index % 10}:${String(index).padStart(2, "0")}:00.000Z`,
  text: `31/10 incident ${index}: a turn about the merge queue ticket number ${index} and the promote batch timing; do instead: read the queue status first.` });
async function seeded(extra: Array<Pick<NousNote, "key" | "text">> = []) {
  const repository = new InMemoryNousRepository();
  await repository.setNote(owner, "lessons-1027-postal-code", OLD_LESSON);
  for (let index = 0; index < 40; index++) await repository.setNote(owner, filler(index).key, filler(index).text);
  for (const note of extra) await repository.setNote(owner, note.key, note.text);
  await repository.setNote(owner, "plan-map", "A blocks B");
  return repository;
}
// A stand-in for bge-m3: texts on one topic point the same way (cosine 1), others are orthogonal.
const TOPICS = ["postal", "vault", "requests", "queue"];
const topicVector = (text: string) => {
  const vector = new Array(1536).fill(0);
  TOPICS.forEach((topic, index) => { if (text.toLowerCase().includes(topic)) vector[index] = 1; });
  if (vector.every((value) => value === 0)) vector[1535] = 1;
  return vector;
};
const fakeEmbed = vi.fn(async (texts: string[]) => texts.map(topicVector));

describe("Nous's lesson memory (repeat-mistake upgrade 31/10)", () => {
  it("13/12 helper audit: empty arguments list every lesson, with the rest readable through result pages", async () => {
    const repository = new InMemoryNousRepository();
    const total = Math.ceil(NOUS_TOOL_RESULT_MAX_CHARS / 40) + 1;
    for (let index = 0; index < total; index++) await repository.setNote(owner, `lessons-audit-${String(index).padStart(4, "0")}`, `Incident ${index}`);
    await repository.setNote(owner, "working-note", "Not a lesson");
    await repository.setNote("user:other", "lessons-other-owner", "Private to another owner");
    const embed = vi.fn(async () => { throw new Error("An index needs no embeddings"); });
    const lessons = createNousLessons({ notes: (who) => repository.listNotes(who), embed });
    const tools = createNousTools({ lessons, listNotes: (who) => repository.listNotes(who) } as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:audit1213", callId: "call:audit1213", traceId: "trace:audit1213", turn: { reason: "HELPER" } } as never;
    let page = await tools.execute("space_lessons", {}, ctx);
    expect(page).toMatchObject({ ok: true, display: `Listed ${total} lessons` });
    expect(page.result).toContain("space_notes");
    expect(page.result).toContain("space_tool_result");
    const withoutPageHint = (text: string) => text.replace(/\n…\(\d+ more of [\s\S]*$/, "");
    let indexText = withoutPageHint(page.result);
    for (let next = page.result.match(/"offset": (\d+)/); next; next = page.result.match(/"offset": (\d+)/)) {
      page = await tools.execute("space_tool_result", { call: "call:audit1213", offset: Number(next[1]) }, ctx);
      expect(page.ok).toBe(true);
      indexText += withoutPageHint(page.result);
    }
    for (let index = 0; index < total; index++) expect(indexText).toContain(`lessons-audit-${String(index).padStart(4, "0")}`);
    expect(indexText).not.toMatch(/working-note|lessons-other-owner/);
    expect(embed).not.toHaveBeenCalled();
    expect((await tools.execute("space_notes", { key: "lessons-audit-0000" }, ctx)).result).toContain("Incident 0");
  });

  it("recalls a 27/10 lesson behind 40 newer ones for a matching new message, whole, by keywords alone", async () => {
    const repository = await seeded();
    const lessons = createNousLessons({ notes: (who) => repository.listNotes(who) });
    const found = await lessons.recall(owner, "Ποιος είναι ο ταχυδρομικός κώδικας για το Upwork; postal code για τη διεύθυνση");
    expect(found.map((match) => match.key)).toEqual(["lessons-1027-postal-code"]);
    expect(renderLessons(found, "the operator's messages")).toContain(OLD_LESSON);
    // Accents folded: the operator often types without them.
    expect(keywordLessons(await repository.listNotes(owner), "βρες τα μονος σου πριν με ρωτησεις για το upwork").map((match) => match.note.key)).toEqual(["lessons-1027-postal-code"]);
    expect(await lessons.recall(owner, "Ποιος είναι ο καιρός αύριο;")).toEqual([]);
  });

  it("warns when the notes cannot be read instead of rejecting (API audit 5/11: callers fire and forget sync)", async () => {
    const warn = vi.fn();
    const lessons = createNousLessons({ notes: async () => { throw new Error("the database system is in recovery mode"); }, warn });
    await expect(lessons.sync(owner)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.any(Error), expect.stringContaining("could not be read"));
  });

  it("recalls by meaning with Space Memory's vectors, every relevant lesson and no fixed count", async () => {
    const extra = Array.from({ length: 9 }, (_, index) => ({ key: `lessons-1030-vault-${index}`, text: `Incident ${index}: the Vault unlock was put on the operator again.` }));
    const repository = await seeded(extra);
    const lessons = createNousLessons({ notes: (who) => repository.listNotes(who), embed: fakeEmbed });
    await lessons.sync(owner);
    const found = await lessons.recall(owner, "Pendings: please open the Vault so the saved logins arrive");
    expect(found.map((match) => match.key).sort()).toEqual(extra.map((note) => note.key).sort());
    expect(found.every((match) => match.similarity === 1)).toBe(true);
    // The old lesson by meaning too, among 40 newer ones.
    expect((await lessons.recall(owner, "postal question for the operator")).map((match) => match.key)).toContain("lessons-1027-postal-code");
  });

  it("lets meaning decide once lessons have vectors, recalls nothing while the first index builds, and keeps only strong keyword matches (stable 31/10: holds of 67 lessons)", async () => {
    const extra = [{ key: "lessons-1030-vault-unlock", text: "Never make his list depend on a Vault unlock." },
      { key: "lessons-1031-queue-words", text: "The merge queue ticket promote batch timing words again: read the queue status first, ticket number and promote batch." }];
    const repository = await seeded(extra);
    // Shares many words with the queue lessons, but its meaning (topic) is the Vault.
    const text = "Vault unlock pendings: the merge queue ticket promote batch timing";
    const vaultOnly = vi.fn(async (texts: string[], purpose: "document" | "query") => texts.map((entry) => purpose === "query" ? topicVector("vault") : topicVector(entry)));
    const lessons = createNousLessons({ notes: (who) => repository.listNotes(who), embed: vaultOnly });
    await lessons.sync(owner);
    expect((await lessons.recall(owner, text)).map((match) => match.key)).toEqual(["lessons-1030-vault-unlock"]);
    // The first index of this API start is still being built: no keyword noise in the meantime.
    const building = createNousLessons({ notes: (who) => repository.listNotes(who),
      embed: (texts, purpose) => purpose === "query" ? Promise.resolve(texts.map(() => topicVector("vault"))) : new Promise(() => {}) });
    expect(await building.recall(owner, text)).toEqual([]);
    // Keywords alone (no embedder): only matches scoring at least half the best one.
    const notes = [{ key: "lessons-a", text: "alpha bravo charlie delta echo foxtrot golf", updatedAt: "2026-10-31T00:00:00.000Z" },
      { key: "lessons-b", text: "alpha bravo charlie", updatedAt: "2026-10-31T00:00:00.000Z" },
      ...Array.from({ length: 8 }, (_, index) => ({ key: `lessons-z${index}`, text: `zulu yankee x-ray ${index}`, updatedAt: "2026-10-31T00:00:00.000Z" }))];
    expect(keywordLessons(notes, "alpha bravo charlie delta echo foxtrot golf").map((match) => match.note.key)).toEqual(["lessons-a"]);
  });

  it("also recalls a lesson sharing the ask's words when its meaning is near, short of the floor (stable 31/10: approval asks vs lessons-1031-allowances-ask)", async () => {
    const repository = await seeded([
      { key: "lessons-1031-allowances-ask", text: "Why do you still ask me for approvals? Every allowance is on: never ask approval for a guarded restart." }, // a note name, not a credential; gitleaks:allow
      { key: "lessons-1031-restart-words", text: "Guarded restart approval words again, about the restart approval of the pane host." }]);
    // The query points along axis 0; allowances-ask at cosine 0.5 (under the 0.55 floor), every other lesson orthogonal.
    const embed = vi.fn(async (texts: string[], purpose: "document" | "query") => texts.map((entry) => {
      const vector = new Array(1536).fill(0);
      if (purpose === "query") vector[0] = 1;
      else if (entry.startsWith("lessons-1031-allowances-ask")) { vector[0] = 0.5; vector[1] = Math.sqrt(0.75); }
      else vector[2] = 1;
      return vector;
    }));
    const lessons = createNousLessons({ notes: (who) => repository.listNotes(who), embed });
    await lessons.sync(owner);
    const found = await lessons.recall(owner, "May I run the guarded restart now? Waiting for your approval.");
    expect(found.map((match) => match.key)).toEqual(["lessons-1031-allowances-ask"]);
    expect(found[0]!.similarity).toBeCloseTo(0.5);
  });

  it("fills the turn by rank up to its context budget and names the rest instead of cutting a lesson", () => {
    const matches = Array.from({ length: 3 }, (_, index) => ({ key: `lessons-${index}`, text: `${index}`.repeat(700), updatedAt: "", similarity: 0.9 - index / 10, shared: [] }));
    const text = renderLessons(matches, "this call", 1_500);
    expect(text).toContain("0".repeat(700));
    expect(text).toContain("1".repeat(700));
    expect(text).toContain("- 1 more match (space_lessons {\"query\": …} reads them): lessons-2");
  });

  it("puts the matched lessons in the operator's turn, checks a done claim against the others, and leaves them out of the world's notes", async () => {
    const repository = await seeded([{ key: "lessons-1031-requests-count", text: "31/10 16:12: the Requests tab still showed In progress after I said fixed. "
      + "Do instead: read GET /api/nous/requests counts on stable before saying the In progress count fell." }]);
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const answers = ["Θα το βρω μόνος μου.", "Διορθώθηκε: στο Requests tab τα In progress έπεσαν, ο count είναι τώρα 11."];
    const service: ReturnType<typeof createNousService> = createNousService({ repository, runner: async (input) => {
        requests.push(input);
        const text = answers.shift() ?? "NOTHING_NEW";
        if (text.startsWith("Διορθώθηκε")) await service.callTool(owner, input.turnId, "space_reply_now", { text, claims: [{ ...fixed, what: text }] }, "reply");
        return { text, isError: false };
      },
      tools: { execute: vi.fn(async () => ({ ok: true, display: "Answered", result: "" })) } as never, world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never, saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(), resolve: vi.fn() } as never,
      executeAction: vi.fn(), limits: { inboxDebounceMs: 10 }, lessons: createNousLessons({ notes: (who) => repository.listNotes(who) }) });
    await service.send(owner, "Βάλε τον ταχυδρομικό κώδικα στο Upwork (postal code)");
    await service.idle(owner);
    expect(requests[0]!.prompt).toContain("## Your lessons about this (your memory of the operator's corrections, matched to the operator's messages");
    expect(requests[0]!.prompt).toContain(`[lessons-1027-postal-code] ${OLD_LESSON}`);
    expect(requests[0]!.prompt).not.toContain("lessons-1031-requests-count");
    await service.send(owner, "Τι έγινε με τα In progress;");
    await service.idle(owner);
    // The answer claimed a fix: the lesson about that claim comes back as an inbox line at once.
    await vi.waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(3), { timeout: 10_000 });
    expect(requests[2]!.prompt).toContain("Your answer to the operator says it is done or ready. Your lessons about this claim, which that turn did not have: [lessons-1031-requests-count]");
    const world = renderNousWorld({ rooms: [], notifications: [], plans: [], tasks: [], trains: "", decisions: [], notes: await repository.listNotes(owner), now: "2026-10-31T10:00:00.000Z" });
    expect(world).toContain("Your memory holds 42 lessons from the operator's corrections, every one kept.");
    expect(world).not.toContain("older notes not shown");
    expect(world).not.toContain("jobmem:postal");
  });

  it("fits a done claim's lessons in one inbox line and names the rest; a line past the bound says Space cut it (20/11 nous_msg:0885e76f)", async () => {
    const many = Array.from({ length: 5 }, (_, index) => ({ key: `lessons-1031-requests-${index}`, text: `31/10 #${index}: the Requests tab still showed In progress after I said fixed. `
      + `Do instead: read GET /api/nous/requests counts before saying the In progress count fell. ${"w".repeat(5_000)}` }));
    const repository = await seeded(many);
    const requests: Array<Parameters<NousRunner>[0]> = [];
    const answers = ["Διορθώθηκε: στο Requests tab τα In progress έπεσαν, ο count είναι τώρα 11."];
    const service: ReturnType<typeof createNousService> = createNousService({ repository, runner: async (input) => {
        requests.push(input);
        const text = answers.shift() ?? "NOTHING_NEW";
        if (text.startsWith("Διορθώθηκε")) await service.callTool(owner, input.turnId, "space_reply_now", { text, claims: [{ ...fixed, what: text }] }, "reply");
        return { text, isError: false };
      },
      tools: { execute: vi.fn(async () => ({ ok: true, display: "Answered", result: "" })) } as never, world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never, saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(), resolve: vi.fn() } as never,
      executeAction: vi.fn(), limits: { inboxDebounceMs: 10 }, lessons: createNousLessons({ notes: (who) => repository.listNotes(who) }) });
    await service.send(owner, "Τι έγινε;");
    await vi.waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(2), { timeout: 10_000 });
    await service.idle(owner);
    const inbox = (await repository.listMessages(owner, 50)).filter((message) => message.kind === "INBOX").map((message) => message.content);
    const claim = inbox.find((line) => line.startsWith("Your answer to the operator says it is done or ready."))!;
    expect(claim.length).toBeLessThanOrEqual(NOUS_MESSAGE_MAX_CHARS);
    expect(claim).toMatch(/more matches \(space_lessons \{"query": …\} reads them\): lessons-1031-requests-\d+/);
    expect(claim).toContain("answer NOTHING_NEW (he has the answer already).");
    expect(claim).not.toContain("Space cut this inbox line");
    await service.notice(owner, "big", "y".repeat(NOUS_MESSAGE_MAX_CHARS + 500));
    await vi.waitFor(async () => expect((await repository.listMessages(owner, 50)).some((message) => message.content.startsWith("yyy"))).toBe(true), { timeout: 10_000 });
    await service.idle(owner);
    const big = (await repository.listMessages(owner, 50)).find((message) => message.content.startsWith("yyy"))!.content;
    expect(big).toHaveLength(NOUS_MESSAGE_MAX_CHARS);
    expect(big.endsWith(`y [Space cut this inbox line at ${NOUS_MESSAGE_MAX_CHARS} chars; it is Space's own text, not the operator's]`)).toBe(true);
  });

  it("brings an ask its lessons on the result once, then not again in that turn", async () => {
    const repository = await seeded();
    const tools = createNousTools({ lessons: createNousLessons({ notes: (who) => repository.listNotes(who) }), setNote: (who, key, text) => repository.setNote(who, key, text),
      ask: async (input: { title: string }) => ({ id: "nous_decision:less01", status: "OPEN", title: input.title }) } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "turn:lessons01", callId: "call:1", traceId: "trace:1", turn: { reason: "OPERATOR", operatorMessage: null } } as never;
    const ask = { category: "DIRECTION", title: "Upwork: which postal code for the address?", body: "The Upwork profile asks for the postal code of the residence address.",
      recommendation: "Use the stored one.", options: ["10558", "Other"], checked: ["space_memory_recall postal: nothing"], prediction: { optionId: "o0", confidence: 70 } };
    const first = await tools.execute("space_ask_operator", ask, ctx);
    expect(first.display).not.toMatch(/^Held once/);
    expect(first.result).toContain("From your memory: the operator corrected you on this before.");
    expect(first.result).toContain(OLD_LESSON);
    // In the same turn the lessons are not shown again.
    expect((await tools.execute("space_ask_operator", ask, ctx)).result).not.toContain(OLD_LESSON);
  });

  it("Score 13/11: an operator turn's first space_reply_now goes out at once with its lessons; a later done claim after a plain first answer, or an inbox turn's, brings its lessons on the result", async () => {
    const match = (key: string) => ({ key, text: `${key} says check what the operator sees.`, updatedAt: "", similarity: 0.8, shared: [] });
    const recall = vi.fn(async (_owner: string, text: string) => [match(text.includes("deploy") ? "lessons-1031-deployed-claim" : "lessons-1031-fixed-claim")]);
    const replyNow = vi.fn(async () => "SENT" as const);
    const tools = createNousTools({ lessons: { recall }, replyNow } as unknown as NousToolDeps);
    const ctx = (turnId: string, reason = "OPERATOR") => ({ owner, turnId, callId: "call:s1", traceId: "trace:s1", turn: { reason, operatorMessage: null } }) as never;
    const first = await tools.execute("space_reply_now", { text: "Fixed: the pane opens again.", claims: [fixed] }, ctx("turn:s1"));
    expect(first).toMatchObject({ ok: true, display: "Answered the operator now" });
    expect(first.result).toContain("It says done or ready, and the operator corrected you on this before.");
    expect(first.result).toContain("lessons-1031-fixed-claim says check what the operator sees.");
    expect(replyNow).toHaveBeenCalledTimes(1);
    // Its lessons were shown with it: a later claim in that turn passes, as after a hold (R42).
    expect(await tools.execute("space_reply_now", { text: "Deployed to dev, done.", claims: [fixed] }, ctx("turn:s1"))).toMatchObject({ ok: true });
    // A turn whose first answer claimed nothing: its later done claim meets its lessons first, as before.
    expect(await tools.execute("space_reply_now", { text: "Looking at it now." }, ctx("turn:s3"))).toMatchObject({ ok: true });
    expect(await tools.execute("space_reply_now", { text: "Deployed to dev, done.", claims: [fixed] }, ctx("turn:s3"))).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*lessons-1031-fixed-claim says check what the operator sees/) });
    expect(replyNow).toHaveBeenCalledTimes(4);
    // An inbox turn's reply answers no waiting operator: its lessons ride on the result, as before.
    expect(await tools.execute("space_reply_now", { text: "Fixed: the pane opens again.", claims: [fixed] }, ctx("turn:s2", "INBOX"))).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*lessons-1031-fixed-claim/) });
    expect(replyNow).toHaveBeenCalledTimes(5);
  });

  it("Daily Nous errors 20/11: an order to a pane, an answer for it and a close of a Needs you item meet their lessons once (orders in their result)", async () => {
    const match = { key: "lessons-1113-forward-agent-held-card", text: "A held agent card waits for the operator: never answer it for them.", updatedAt: "", similarity: 0.8, shared: [] };
    const recall = vi.fn(async (_owner: string, text: string) => /card|code/i.test(text) ? [match] : []);
    const pane = { id: "pane:gate0001", name: "Bob", mode: "TERMINAL", isClosed: false };
    const room = { id: "room:gate0001", name: "Work", ownerUserId: owner };
    const notification: { id: string; title: string; body: null; source: string; kind: string; status?: string } = { id: "notification:gate0001", title: "Bob needs you: the AWS code card", body: null, source: "NOUS", kind: "NEEDS_YOU" };
    const resolve = vi.fn(async () => true);
    const panes = [pane];
    const tools = createNousTools({ lessons: { recall }, rooms: async () => [room], listPanes: async () => panes, inspectPane: async () => ({ state: "IDLE", text: "" }), allowances: async () => ({}),
      roomTool: async () => ({ ok: true, display: "Sent", result: "sent" }),
      notifications: { list: async () => [notification], get: async () => notification, resolve }, paneNeeds: async () => [] } as unknown as NousToolDeps);
    const ctx = (turnId: string) => ({ owner, turnId, callId: "call:g1", traceId: "trace:g1", turn: { reason: "INBOX", operatorMessage: null } }) as never;
    expect(await tools.execute("space_resolve_notification", { notification: notification.id }, ctx("turn:g1"))).toMatchObject({ ok: true, display: "Closed a notification",
      result: expect.stringMatching(new RegExp(`From your memory:[\\s\\S]*${match.text}`)) });
    // Slice 4: an item already closed is a no-op, before any gate (21/11: the same closed ask retried 8 times).
    notification.status = "RESOLVED";
    expect(await tools.execute("space_resolve_notification", { notification: notification.id }, ctx("turn:g9"))).toMatchObject({ ok: true, display: "Already closed" });
    expect(resolve).toHaveBeenCalledTimes(1);
    // 30/11: a notice that asks the operator nothing (an INFO mail) closes without the lessons hold, whatever its words match.
    Object.assign(notification, { id: "notification:gate0002", title: "Mail received: the AWS code card arrived", source: "MAIL_COPILOT", kind: "MAIL_RECEIVED", payload: {} });
    delete notification.status;
    expect(await tools.execute("space_resolve_notification", { notification: notification.id, reason: "Info only" }, ctx("turn:g8"))).toMatchObject({ ok: true, display: "Closed a notification" });
    expect(resolve).toHaveBeenCalledTimes(2);
    Object.assign(notification, { id: "notification:gate0001", title: "Bob needs you: the AWS code card", source: "NOUS", kind: "NEEDS_YOU" });
    const send = await tools.execute("space_send_to_pane", { room: room.id, panes: [pane.id], text: "Type the code from the card." }, ctx("turn:g2"));
    expect(send.display).not.toMatch(/^Held once/);
    expect(send.result).toContain(match.text);
    // 21/11: the pane met these lessons on turn g2, so the next turn's answer and order for it pass; another pane meets them once.
    expect((await tools.execute("space_answer_pane", { room: room.id, pane: pane.id, answer: "Use the code on the card" }, ctx("turn:g3"))).display).not.toMatch(/^Held once/);
    expect((await tools.execute("space_send_to_pane", { room: room.id, panes: [pane.id], text: "Type the code from the card." }, ctx("turn:g5"))).display).not.toMatch(/^Held once/);
    const other = { ...pane, id: "pane:gate0002", name: "Kate" };
    panes.push(other);
    const answer = await tools.execute("space_answer_pane", { room: room.id, pane: other.id, answer: "Use the code on the card" }, ctx("turn:g6"));
    expect(answer.display).not.toMatch(/^Held once/);
    expect(answer.result).toContain(match.text);
    // A save request is the operator's routine order: no lesson hold.
    expect((await tools.execute("space_send_to_pane", { room: room.id, panes: [pane.id], text: "Run space-memory-save about the code card." }, ctx("turn:g4"))).display).not.toMatch(/^Held once/);
  });

  it("Repeated Nous errors 21/11: an order to a pane is never held; it goes with its unseen lessons in its result", async () => {
    // 21/11: one dispatch turn was held once per pane briefed (8 holds), and later each first order of a turn, each resent unchanged 0-8 s later.
    const match = (key: string) => ({ key, text: `${key} says brief the pane its whole task.`, updatedAt: "", similarity: 0.8, shared: [] });
    const recall = vi.fn(async (_owner: string, text: string) => [match(text.includes("deploy") ? "lessons-1120-deploy-brief" : "lessons-1119-plan-brief")]);
    const panes = [{ id: "pane:order001", name: "Bob", mode: "TERMINAL", isClosed: false }, { id: "pane:order002", name: "Max", mode: "TERMINAL", isClosed: false }];
    const room = { id: "room:order001", name: "Work", ownerUserId: owner };
    const tools = createNousTools({ lessons: { recall }, rooms: async () => [room], listPanes: async () => panes, inspectPane: async () => null, paneNeeds: async () => [] } as unknown as NousToolDeps);
    const ctx = (turnId: string, callId: string) => ({ owner, turnId, callId, traceId: "trace:o1", turn: { reason: "INBOX", operatorMessage: null } }) as never;
    const toBob = { room: room.id, panes: [panes[0]!.id], text: "Take step 2 of the plan." };
    const toMax = { room: room.id, panes: [panes[1]!.id], text: "Run the deploy of step 3." };
    const first = await tools.execute("space_send_to_pane", toBob, ctx("turn:o1", "call:o1"));
    expect(first.display).not.toMatch(/^Held once/);
    expect(first.result).toContain("lessons-1119-plan-brief says brief the pane its whole task.");
    const later = await tools.execute("space_send_to_pane", toMax, ctx("turn:o1", "call:o3"));
    expect(later.display).not.toMatch(/^Held once/);
    expect(later.result).toContain("A lesson this turn had not seen is about it.");
    expect(later.result).toContain("lessons-1120-deploy-brief says brief the pane its whole task.");
    // Shown once: the same order again carries no lessons, nor does a new turn's order to that pane within 6 h (21/11 q-20261121-112622-870d).
    expect((await tools.execute("space_send_to_pane", toMax, ctx("turn:o1", "call:o4"))).result).not.toContain("lessons-1120-deploy-brief");
    expect((await tools.execute("space_send_to_pane", toMax, ctx("turn:o2", "call:o5"))).display).not.toMatch(/^Held once/);
  });

  it("brings a call its lessons once per turn and subject, even when its rewrite matches other lessons (R42)", async () => {
    // 2/11 02:10:14 then 02:10:35: one ask held with lessons-1028-bounty-money, rewritten, then held again with lessons-1031-country-per-case.
    const match = (key: string) => ({ key, text: `${key} says what to do.`, updatedAt: "", similarity: 0.8, shared: [] });
    const recall = vi.fn(async (_owner: string, text: string) => [match(text.includes("Indonesia") ? "lessons-1031-country-per-case" : "lessons-1028-bounty-money")]);
    const tools = createNousTools({ lessons: { recall }, ask: async (input: { title: string }) => ({ id: "nous_decision:r42", status: "OPEN", title: input.title }) } as unknown as NousToolDeps);
    const ctx = (turnId: string) => ({ owner, turnId, callId: "call:r42", traceId: "trace:r42", turn: { reason: "OPERATOR", operatorMessage: null } }) as never;
    const ask = (body: string, planId?: string) => ({ category: "DIRECTION", title: "GitHub Sponsors payout", body, recommendation: "Personal account.", options: ["Personal", "Company"],
      checked: ["The Sponsors page: payout unset"], prediction: { optionId: "o0", confidence: 70 }, ...(planId ? { refs: { planId } } : {}) });
    expect((await tools.execute("space_ask_operator", ask("Bounty money goes to you."), ctx("turn:r42a"))).result).toMatch(/From your memory:[\s\S]*lessons-1028-bounty-money/);
    // The rewrite matches another lesson: the same call subject in the same turn passes the lesson check.
    expect((await tools.execute("space_ask_operator", ask("Payout in Indonesia."), ctx("turn:r42a"))).result).not.toContain("From your memory:");
    // Another subject in that turn, or the same call in a new turn, meets its lessons.
    expect((await tools.execute("space_ask_operator", ask("Payout in Indonesia.", "clipboard:plan0001"), ctx("turn:r42a"))).result).toMatch(/From your memory:[\s\S]*lessons-1031-country-per-case/);
    expect((await tools.execute("space_ask_operator", ask("Bounty money goes to you."), ctx("turn:r42b"))).result).toMatch(/From your memory:[\s\S]*lessons-1028-bounty-money/);
  });

  it("refuses a twin ask before showing its lessons, so they ride on the call that goes (queue.md 3/12 REVIEW: 13 asks held twice)", async () => {
    const recall = vi.fn(async () => [{ key: "lessons-1203-twin", text: "lessons-1203-twin says what to do.", updatedAt: "", similarity: 0.8, shared: [] }]); // a note name, not a credential; gitleaks:allow
    const twin = { id: "nous_decision:twin0001", ownerUserId: owner, category: "DIRECTION", title: "GitHub Sponsors payout account", body: "", options: [], recommendation: null,
      refs: {}, action: null, status: "OPEN", answer: null, outcome: null, createdAt: new Date().toISOString(), answeredAt: null };
    let decisions = [twin];
    const ask = vi.fn(async (input: { title: string }) => ({ id: "nous_decision:new", status: "OPEN", title: input.title }));
    const tools = createNousTools({ lessons: { recall }, ask, decisions: async () => decisions } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "turn:twin", callId: "call:twin", traceId: "trace:twin", turn: { reason: "OPERATOR", operatorMessage: null } } as never;
    const call = () => tools.execute("space_ask_operator", { category: "DIRECTION", title: "GitHub Sponsors payout account", body: "Which account gets the payout?",
      recommendation: "Personal.", options: ["Personal", "Company"], checked: ["The Sponsors page: payout unset"], prediction: { optionId: "o0", confidence: 70 } }, ctx);
    expect((await call()).display).toBe("nous_decision:twin0001 already asks this");
    // The twin answered meanwhile: the lessons were never shown, so they ride on the call that goes now.
    decisions = [];
    expect(await call()).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory:[\s\S]*lessons-1203-twin says what to do\./) });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("shows an inbox batch closing a request the lessons about it, so its space_request_done passes the first time (R30-2)", async () => {
    const repository = await seeded();
    const run = vi.fn(async () => ({ ok: true, display: "Recorded the completed request in Done", result: "Notification notification:r30rec. The operator can acknowledge it with Got it." }));
    const lessons = createNousLessons({ notes: (who) => repository.listNotes(who) });
    const tools = createNousTools({ lessons, requestDone: { run } } as unknown as NousToolDeps);
    // R41: the request's id names the batch's item, so the turn's NOTHING_NEW stands (the item was held again once the 5 s floor went).
    const done = { id: "nous_msg:r30", request: "Βάλε τον ταχυδρομικό κώδικα στο Upwork", summary: "The Upwork profile now has the postal code of the residence address from the memory.", where: "no code" };
    const prompts: string[] = [];
    const outcomes: Array<{ ok: boolean; display: string }> = [];
    const service = createNousService({ repository, tools, world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      runner: async (input) => {
        prompts.push(input.prompt);
        outcomes.push(await service.callTool(owner, input.turnId, "space_request_done", done, "call:r30"));
        return { text: "NOTHING_NEW", isError: false };
      },
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never, saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(), resolve: vi.fn() } as never,
      executeAction: vi.fn(), limits: { inboxDebounceMs: 10 }, lessons });
    const line = "Request nous_msg:r30 looks finished: Upwork profile postal code of the residence address (Cleo/Finn reported done). Record it with space_request_done.";
    await service.notice(owner, "request-done:finished:r30", line, undefined, { soonMs: 10, items: [{ key: "request:r30", kind: "REQUEST", line, messageId: "nous_msg:r30" }] });
    await vi.waitFor(() => expect(outcomes).toHaveLength(1), { timeout: 10_000 });
    expect(prompts[0]).toContain("## Your lessons about this (your memory of the operator's corrections, matched to the requests this batch may close");
    expect(prompts[0]).toContain(`[lessons-1027-postal-code] ${OLD_LESSON}`);
    expect(outcomes[0]).toMatchObject({ ok: true, display: "Recorded the completed request in Done" });
    expect(run).toHaveBeenCalledTimes(1);
    // Response time 30/11 (20 of 132 held Done calls never made again): a turn whose prompt did not show the lesson records the Done and reads the lesson in its result.
    const unseen = { owner, turnId: "turn:r30-other", callId: "call:r30b", traceId: "trace:r30b", turn: { reason: "INBOX", operatorMessage: null } } as never;
    const second = await tools.execute("space_request_done", done, unseen);
    expect(second).toMatchObject({ ok: true, display: "Recorded the completed request in Done" });
    // 30/11 08:43Z: the reopen it asks for names the Done record, so the reads-Done check lets it through the first time.
    expect(second.result).toContain("A lesson this turn had not seen is about this Done. If one says it is not done, reopen it now (space_open_requests reopen with a note naming notification:r30rec and what it missed).");
    expect(second.result).toContain("[lessons-1027-postal-code]");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("holds no space_request_done whose request is already in Done (Daily Nous errors 22/11: 6 of 22 lesson holds)", async () => {
    const repository = await seeded();
    const run = vi.fn(async () => ({ ok: true, display: "This request is already in Done", result: "Already recorded" }));
    const recorded = vi.fn(async () => true);
    const tools = createNousTools({ lessons: createNousLessons({ notes: (who) => repository.listNotes(who) }), requestDone: { run, recorded } } as unknown as NousToolDeps);
    const done = { id: "nous_msg:dd22", request: "Βάλε τον ταχυδρομικό κώδικα στο Upwork", summary: "The Upwork profile now has the postal code of the residence address from the memory.", where: "no code" };
    const ctx = (turnId: string) => ({ owner, turnId, callId: `call:${turnId}`, traceId: `trace:${turnId}`, turn: { reason: "INBOX", operatorMessage: null } }) as never;
    const first = await tools.execute("space_request_done", done, ctx("turn:dd22a"));
    expect(first).toMatchObject({ ok: true, display: "This request is already in Done" });
    expect(first.result).not.toContain("[lessons-1027-postal-code]");
    expect(recorded).toHaveBeenCalledWith(owner, expect.objectContaining({ id: "nous_msg:dd22" }), "turn:dd22a");
    // Not yet recorded: the Done goes and carries the lesson; an already-recorded one carried none.
    recorded.mockResolvedValue(false);
    expect((await tools.execute("space_request_done", done, ctx("turn:dd22b"))).result).toContain("[lessons-1027-postal-code]");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("shows any inbox batch the lessons about its lines, so a lesson-gated call passes the first time (queue: ~200 'Held once: N lessons' in 21 h)", async () => {
    const repository = await seeded();
    const run = vi.fn(async () => ({ ok: true, display: "Recorded the completed request in Done", result: "ok" }));
    const lessons = createNousLessons({ notes: (who) => repository.listNotes(who) });
    const tools = createNousTools({ lessons, requestDone: { run } } as unknown as NousToolDeps);
    const done = { id: "nous_msg:q200", request: "Βάλε τον ταχυδρομικό κώδικα στο Upwork", summary: "The Upwork profile now has the postal code of the residence address from the memory.", where: "no code" };
    const prompts: string[] = [];
    const outcomes: Array<{ ok: boolean; display: string }> = [];
    const service = createNousService({ repository, tools, world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      runner: async (input) => {
        prompts.push(input.prompt);
        outcomes.push(await service.callTool(owner, input.turnId, "space_request_done", done, "call:q200"));
        return { text: "NOTHING_NEW", isError: false };
      },
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never, saveSettings: async (_owner, value) => value, notifications: { raise: vi.fn(), resolve: vi.fn() } as never,
      executeAction: vi.fn(), limits: { inboxDebounceMs: 10 }, lessons });
    // A plain pane report, no REQUEST item: before, such a batch got no lessons and its first gated call was held.
    await service.notice(owner, "pane-report:q200", "Cleo/Finn reports: the Upwork profile postal code of the residence address is set.", undefined, { soonMs: 10 });
    await vi.waitFor(() => expect(outcomes).toHaveLength(1), { timeout: 10_000 });
    expect(prompts[0]).toContain("matched to this inbox batch");
    expect(prompts[0]).toContain(`[lessons-1027-postal-code] ${OLD_LESSON}`);
    expect(outcomes[0]).toMatchObject({ ok: true, display: "Recorded the completed request in Done" });
  });

  it("adds a lesson of a known cause to that lesson as an incident, keeps a distinct one apart, and merges a group", async () => {
    const repository = await seeded([{ key: "lessons-1030-vault-unlock", text: "Never make his list depend on a Vault unlock." }]);
    const lessons = createNousLessons({ classify: kindRead("CLAIM"), notes: (who) => repository.listNotes(who), embed: fakeEmbed, setNote: (who, key, text) => repository.setNote(who, key, text) });
    await lessons.sync(owner);
    const tools = createNousTools({ lessons, classify: kindRead("CLAIM"), setNote: (who, key, text) => repository.setNote(who, key, text) } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "turn:lessons02", callId: "call:2", traceId: "trace:2", turn: { reason: "OPERATOR", operatorMessage: null } } as never;
    const merged = await tools.execute("space_note", { key: "lessons-1031-vault-again", text: "31/10 10:03: the pendings list asked for a Vault unlock again." }, ctx); // a note name, not a credential; gitleaks:allow
    expect(merged).toMatchObject({ ok: true, display: "Added the lesson to lessons-1030-vault-unlock (same cause)" });
    const notes = await repository.listNotes(owner);
    expect(notes.find((note) => note.key === "lessons-1031-vault-again")).toBeUndefined(); // a note name, not a credential; gitleaks:allow
    expect(notes.find((note) => note.key === "lessons-1030-vault-unlock")?.text).toMatch(/^Never make his list depend on a Vault unlock\.\n\n--- Incident \(\d{4}-\d{2}-\d{2}T[\d:.]+Z, saved as lessons-1031-vault-again\):\nNous observation \(no authority to change user choices\):\n31\/10 10:03/);
    expect(await tools.execute("space_note", { key: "lessons-1031-vault-other", text: "A Vault fill typed the wrong field.", distinct: true }, ctx)).toMatchObject({ display: "Saved the note lessons-1031-vault-other" }); // a note name, not a credential; gitleaks:allow
    await lessons.sync(owner);
    const vaultGroup = (await lessons.duplicates(owner)).find((group) => group.keys.includes("lessons-1030-vault-unlock"));
    expect(vaultGroup).toEqual({ keys: expect.arrayContaining(["lessons-1031-vault-other", "lessons-1030-vault-unlock"]), similarity: 1 });
    expect(vaultGroup!.keys).toHaveLength(2);
    expect((await tools.execute("space_lessons", { merge: { into: "lessons-1030-vault-unlock", from: ["lessons-1031-vault-other"] } }, ctx)).result)
      .toBe("Merged lessons-1031-vault-other into lessons-1030-vault-unlock.");
    const after = await repository.listNotes(owner);
    expect(after.find((note) => note.key === "lessons-1031-vault-other")).toBeUndefined(); // a note name, not a credential; gitleaks:allow
    expect(after.find((note) => note.key === "lessons-1030-vault-unlock")?.text).toContain("--- Incident (merged from lessons-1031-vault-other");
  });

  it("keeps an existing lesson's text when Nous saves over its key, the new text an incident the Score counts (23/11 lessons-funding-review-auto-sent)", async () => {
    const old = "Nous observation (no authority to change user choices):\n13/11: a funding review went out under maySend. Do instead: keep it on the card.";
    const repository = await seeded([{ key: "lessons-funding-review-auto-sent", text: old }]);
    const tools = createNousTools({ listNotes: (who: string) => repository.listNotes(who), setNote: (who: string, key: string, text: string) => repository.setNote(who, key, text) } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "turn:lessons04", callId: "call:4", traceId: "trace:4", turn: { reason: "OPERATOR", operatorMessage: null } } as never;
    const text = async () => (await repository.listNotes(owner)).find((note) => note.key === "lessons-funding-review-auto-sent")?.text;
    expect(await tools.execute("space_note", { key: "lessons-funding-review-auto-sent", text: "23/11: same cause, Moonstone review approved at once." }, ctx))
      .toMatchObject({ ok: true, display: "Added the lesson to lessons-funding-review-auto-sent as an incident" });
    const saved = await text();
    expect(saved).toMatch(new RegExp(`^${old.replace(/[()]/g, "\\$&")}\n\n--- Incident \\(\\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z, saved again as lessons-funding-review-auto-sent\\):\nNous observation`));
    expect(saved).toContain("Moonstone review approved at once.");
    // A save that keeps the old text (an edit that adds to it) is written as given.
    expect(await tools.execute("space_note", { key: "lessons-funding-review-auto-sent", text: `${saved}\nAlso: name the rule.` }, ctx)).toMatchObject({ display: "Saved the note lessons-funding-review-auto-sent" });
    expect(await text()).toBe(`${saved}\nAlso: name the rule.`);
    // 22/12 06:45Z: a corrected text had to be deleted and saved anew, so three October lessons counted as new; replace writes over the note.
    const write = vi.spyOn(repository, "setNote");
    expect(await tools.execute("space_note", { key: "lessons-funding-review-auto-sent", text: "Keep every funding review on the card.", replace: true }, ctx)).toMatchObject({ display: "Saved the note lessons-funding-review-auto-sent" });
    expect(await text()).toBe("Nous observation (no authority to change user choices):\nKeep every funding review on the card.");
    expect(write.mock.calls.map(([, , saved]) => saved)).not.toContain(null);
  });

  it("keeps operator instructions intact: the one in a group becomes the merge target (9/11 REVIEW), two of them are refused", async () => {
    const choice = "Operator message nous_msg:source0001: Keep my choice.";
    for (const [into, from] of [["lessons-choice", "lessons-incident"], ["lessons-incident", "lessons-choice"]]) {
      const repository = await seeded([{ key: "lessons-choice", text: choice }, { key: "lessons-incident", text: "A factual incident." }]);
      const lessons = createNousLessons({ classify: kindRead("CLAIM"), notes: (who) => repository.listNotes(who), setNote: (who, key, text) => repository.setNote(who, key, text) });
      expect((await lessons.merge(owner, into!, [from!])).text).toMatch(/^Merged lessons-incident into lessons-choice/);
      const notes = (await repository.listNotes(owner)).filter((note) => ["lessons-choice", "lessons-incident"].includes(note.key));
      expect(notes.map((note) => note.key)).toEqual(["lessons-choice"]);
      expect(notes[0]!.text).toMatch(new RegExp(`^${choice}\n\n--- Incident \\(merged from lessons-incident`));
    }
    const repository = await seeded([{ key: "lessons-choice", text: choice }, { key: "lessons-other", text: "Operator message nous_msg:source0002: Keep this too." }]);
    const before = await repository.listNotes(owner);
    const lessons = createNousLessons({ classify: kindRead("CLAIM"), notes: (who) => repository.listNotes(who), setNote: (who, key, text) => repository.setNote(who, key, text) });
    expect(await lessons.merge(owner, "lessons-choice", ["lessons-other"])).toMatchObject({ merged: false, refused: true, text: expect.stringContaining("Nothing merged: operator instructions") });
    // Plan ro5ukMcJnIk4 step 2: through space_lessons the protected-note gate is a refusal, not a tool failure.
    const tools = createNousTools({ lessons, setNote: (who, key, text) => repository.setNote(who, key, text) } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "turn:lessons03", callId: "call:3", traceId: "trace:3", turn: { reason: "OPERATOR", operatorMessage: null } } as never;
    expect(await tools.execute("space_lessons", { merge: { into: "lessons-choice", from: ["lessons-other"] } }, ctx)).toMatchObject({ ok: false, refused: true });
    expect(await repository.listNotes(owner)).toEqual(before);
  });

  it("asks a done claim for what was checked where the operator looks", async () => {
    expect(claimsDone([fixed])).toBe(true);
    expect(claimsDone([{ kind: "work-claim", what: "the pane" }])).toBe(false);
    expect(claimsDone()).toBe(false);
    const tools = createNousTools({ requestDone: { run: vi.fn(async () => ({ ok: true, display: "Recorded", result: "ok" })) } } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "turn:done01", callId: "call:3", traceId: "trace:3", turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:x", content: "", person: true } } } as never;
    const done = { request: "Διόρθωσε τα In progress", summary: "Τα In progress έπεσαν στα 11.", where: "stable" };
    expect(await tools.execute("space_request_done", done, ctx)).toMatchObject({ ok: false, refused: true, display: "Done needs what you checked" });
    expect(await tools.execute("space_request_done", { ...done, proof: [{ kind: "OTHER" }], verified: "GET /api/nous/requests?status=IN_PROGRESS on stable: counts.IN_PROGRESS 11" }, ctx)).toMatchObject({ ok: true });
    expect(await tools.execute("space_request_done", { ...done, where: "no code" }, ctx)).toMatchObject({ ok: true });
  });
});

describe("Nous app parity line (RCA 31/10, «σε όλα τα nous παντού»)", () => {
  it("names the Nous dock commits on dev once, after the first look", async () => {
    let head = "aaa";
    let at = 0;
    const git = vi.fn(async (args: string[]) => args[0] === "rev-parse" ? `${head}\n`
      : "\x1eabc1234 feat(nous): Requests status filter\napps/web/src/features/nous/NousRequests.tsx\napps/web/src/features/nous/nous.css\n\x1edef5678 fix(quota): red icon\napps/web/src/features/desktop-widgets/AiQuotaWidget.tsx\n");
    const watch = createNousAppParityWatch({ git, now: () => at });
    at = 10 * 60_000;
    expect(await watch.check()).toBeNull();
    head = "bbb";
    at += 60_000;
    expect(await watch.check()).toBeNull();
    at += 10 * 60_000;
    const line = await watch.check();
    expect(line).toContain("The Nous dock changed on dev (2 commits): abc1234 feat(nous): Requests status filter (nous/NousRequests.tsx, nous/nous.css); def5678 fix(quota): red icon (desktop-widgets/AiQuotaWidget.tsx).");
    expect(git).toHaveBeenCalledWith(expect.arrayContaining(["log", "aaa..bbb", "--", "apps/web/src/features/nous"]));
    at += 10 * 60_000;
    expect(await watch.check()).toBeNull();
  });
});
