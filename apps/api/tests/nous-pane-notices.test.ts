import { describe, expect, it, vi } from "vitest";
import { eventSchema, needsYouAnswerKind, type Pane, type Room } from "@space/contracts";
import { InMemorySiteSigninsRepository, InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { needsYouAsksData } from "@space/contracts";
import { baseRateRecommendation, createNousPaneNotices as createStrictPaneNotices, ledgerRecommendation, NOUS_PREDICTION_RULE, cannotWorkRules, principleAgainst, principleConflicts, principlePick, ruleRecommendation } from "../src/nous/pane-notices.js";
import { heldForNousNote, NOUS_QUESTION_REWAKE_MS, sweepCopilotQuestions } from "../src/nous/copilot-questions.js";
import { heldNeedsHands } from "../src/nous/hands-only.js";
import { cardTextMatched } from "../src/nous/predictions.js";
import { createNousTools, nousToolDefinitions, type NousToolDeps } from "../src/nous/tools.js";

/** Operator 7/12 and 12/12 (stage 6): the gates below predate `dataOwner`, `about`, `why` and `effects`; they get them unless a test asks for the strict tool. */
const createNousPaneNotices = (...[deps]: Parameters<typeof createStrictPaneNotices>) => { const notices = createStrictPaneNotices(deps);
  return { ...notices, notify: (...[ownerId, inRoom, onPane, args]: Parameters<typeof notices.notify>) => notices.notify(ownerId, inRoom, onPane, { ...args,
    items: args.items.map((item) => ({ ...(needsYouAsksData(item) ? { dataOwner: "NONE" as const } : {}), about: "A test item the operator has met before", why: "Only the operator can do this test item",
      ...(item.options ? { effects: item.options.map((option) => `Then ${option}`) } : {}), ...item })) }) }; };
// One card per pane for what only the operator's hands can do (plan clipboard:8FfXWclYUfOH).
/** 2026-11-28 REVIEW: a choice says what it is (`about`). */
const ABOUT = "A choice the operator has met before (test)";
const WHY = "Only the operator decides what his card pays for";
const EFFECTS = ["The card keeps paying USD 24 a month", "I cancel the subscription today"];
const owner = "user:operator";
const room = { id: "room:freelance01", name: "Freelance", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const pane = (id: string, paneName: string) => ({ id, roomId: room.id, paneName, title: paneName, mode: "TERMINAL", isClosed: false }) as unknown as Pane;
const andy = pane("pane:andy0001", "Andy");
const bob = pane("pane:bob00001", "Bob");

function fixture(held = false) {
  const repository = new InMemorySpaceNotificationsRepository(undefined, true);
  const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
    nous: { held: async () => held, raised: () => {} } });
  return { repository, service, notices: createNousPaneNotices({ notifications: service }) };
}

describe("Nous's cards to the operator", () => {
  it("plan clipboard:T2uboz26Oh3q S5: Space's gate notes go under Checked first, naming their item, never into the item the operator reads", async () => {
    const f = fixture();
    const notify = (differs: string) => f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", checked: ["Vault: one Hetzner login"],
      items: [{ hands: "SIGN_IN", text: "Pay the Hetzner invoice", ruleDiffers: differs }, { hands: "SIGN_IN", text: "Renew the Hetzner domain", triedStored: "the Vault login: Hetzner asks for a new device code" }] });
    expect((await notify("A dunning notice now names suspension on 6/11")).ok).toBe(true);
    const card = (await f.service.list(owner, { status: "OPEN", source: "NOUS", limit: 5 }))[0]!;
    expect(card.body).toBe("• A test item the operator has met before\n  Pay the Hetzner invoice\n• A test item the operator has met before\n  Renew the Hetzner domain\n\nChecked first:\n• Vault: one Hetzner login\n"
      + "• Pay the Hetzner invoice: Differs from what Space holds: A dunning notice now names suspension on 6/11\n"
      + "• Renew the Hetzner domain: Stored sign-in tried: the Vault login: Hetzner asks for a new device code");
    expect((card.payload.items as Array<{ ruleDiffers?: string }>)[0]!.ruleDiffers).toBe("A dunning notice now names suspension on 6/11");
    // The same notes are the same card; a changed note updates it, as when it was in the item.
    expect((await notify("A dunning notice now names suspension on 6/11")).display).toBe("The card for Andy in Freelance already lists this");
    expect((await notify("The suspension moved to 5/11")).display).toMatch(/^Updated/);
  });

  it("10/12 (Cleo/Cody): a sign-in hold's refusal shows its own reason, never a fixed Google-account label", async () => {
    const f = fixture();
    const reason = "Not raised: The Vault holds the login for example.invalid and it was not tried since its last reset. Nothing raised.";
    const notify = (label?: string) => createNousPaneNotices({ notifications: f.service, signinCard: async () => ({ text: `${reason}\nMore detail`, ...(label ? { label } : {}) }) }).notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", checked: ["Vault: one Hetzner login"], items: [{ hands: "SIGN_IN", text: "Pay the Hetzner invoice", ruleDiffers: "A dunning notice names suspension" }] });
    expect(await notify("Fill the page first")).toMatchObject({ ok: false, refused: true, display: "Fill the page first", result: `${reason}\nMore detail` });
    expect(await notify())
      .toMatchObject({ ok: false, refused: true, display: reason, result: `${reason}\nMore detail` });
  });

  it("operator 13/11 15:37 BKK (card 9ef2254f): a plan's card carries its plan's open pane, and a plan's question without options is refused", async () => {
    const f = fixture();
    const notices = createNousPaneNotices({ notifications: f.service, planPane: async (_owner, planId) => planId === "clipboard:S6PyXKwpBrit" ? { roomId: room.id, paneId: andy.id } : null });
    const vague = await notices.notify(owner, room, null, { plan: "clipboard:S6PyXKwpBrit", title: "Partner Advantage case", items: [{ text: "EXTERNAL decision: submit the case", question: "Submit it?" }] });
    expect(vague).toMatchObject({ ok: false, refused: true, display: "A plan card asks with its options" });
    expect((await notices.notify(owner, room, null, { plan: "clipboard:S6PyXKwpBrit", title: "Partner Advantage case",
      items: [{ text: "Submit the Partner Advantage case", question: "Θα το στείλει ο Hugo;", about: ABOUT, options: ["Approve", "Reject"], recommended: "Approve" }] })).ok).toBe(true);
    const card = (await f.service.list(owner, { status: "OPEN", source: "NOUS", limit: 5 }))[0]!;
    expect([card.paneId, card.link]).toEqual([null, { roomId: room.id, paneId: andy.id }]);
  });

  it("operator 27/11 (card 279efb10): files said to be in Agent Files are attached, and a choice with no pane names its plan", async () => {
    const { notices } = fixture();
    const item = { text: "Order the KVM server. Legal drafts terms-2026-11-27 are in Agent Files for you to read.", question: "Which server do you order?",
      about: ABOUT, options: ["Hetzner AX102", "Scaleway EM-B230E"], recommended: "Hetzner AX102" };
    const ask = (extra: Record<string, unknown>, it: Record<string, unknown> = item) => notices.notify(owner, room, null, { room: "Freelance", title: "Server order", checked: ["Dana's report: the order is an operator step"], items: [{ hands: "SIGN_IN", ...it }], ...extra });
    expect(await ask({ plan: "clipboard:plan0001abcd" })).toMatchObject({ ok: false, refused: true, display: "Attach the files it names" });
    const plain = { ...item, text: "Order the KVM server for the alpha cells." };
    expect(await ask({}, plain)).toMatchObject({ ok: false, refused: true, display: "Name the plan the question comes from" });
    expect((await ask({ plan: "clipboard:plan0001abcd" }, plain)).ok).toBe(true);
  });

  it("operator nous_msg:9e8947ef (4/12 14:17 BKK, the CV v9 card with no CV): an item asking to approve a document carries it", async () => {
    const { notices } = fixture();
    const item = { text: "Το νέο βιογραφικό v9 είναι έτοιμο.", question: "Εγκρίνεις το βιογραφικό v9 όπως είναι;", about: ABOUT, options: ["Ναι", "Θέλω αλλαγές"], recommended: "Ναι" };
    const ask = (it: Record<string, unknown>) => notices.notify(owner, room, null, { room: "Freelance", plan: "clipboard:plan0001abcd", title: "CV v9", checked: ["Cody's report: βιογραφικό v9 έτοιμο"], items: [{ hands: "SIGN_IN", ...it as typeof item }] });
    expect(await ask(item)).toMatchObject({ ok: false, refused: true, display: "Attach the document it asks about" });
    expect((await ask({ ...item, files: ["artifact:abcDEF123"] })).ok).toBe(true);
  });

  it("operator nous_msg:9e8947ef (4/12 14:17 BKK): a pane's card carrying no files gets the artifacts its pane's asking report and turn end name", async () => {
    const f = fixture();
    const reported = vi.fn(async () => ["artifact:cvV9pdf0001", "artifact:cvChangelog1", "artifact:goneGone001"]);
    const notices = createNousPaneNotices({ notifications: f.service, paneReportFiles: reported, artifactOpens: async (_owner, id) => id !== "artifact:goneGone001" });
    const item = { text: "Το νέο βιογραφικό v9 είναι έτοιμο.", question: "Εγκρίνεις το βιογραφικό v9 όπως είναι;", about: ABOUT, options: ["Ναι", "Θέλω αλλαγές"], recommended: "Ναι" };
    expect((await notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "CV v9", checked: ["Cody's report: βιογραφικό v9 έτοιμο"], items: [{ hands: "SIGN_IN", ...item }] })).ok).toBe(true);
    expect(reported).toHaveBeenCalledWith(owner, andy.id);
    const [card] = await f.repository.list(owner, { status: "WAITING" } as never);
    expect(card!.payload.items).toMatchObject([{ files: ["artifact:cvV9pdf0001", "artifact:cvChangelog1"] }]);
    expect(card!.payload.files).toEqual(["artifact:cvV9pdf0001", "artifact:cvChangelog1"]);
  });

  it("2026-11-28 REVIEW (Loom card 4e5047eb answered «ποια ειναι η Loom;»): a choice says in one line what it is, shown first on the card", async () => {
    const f = { ...fixture() }; f.notices = createStrictPaneNotices({ notifications: f.service });
    const item = { dataOwner: "NONE" as const, text: "Atlassian Loom (your Gmail): final payment notice, USD 24/month.", question: "Do you want to keep paying for Loom?", options: ["Keep", "Cancel"], recommended: "Cancel" };
    const ask = (it: Record<string, unknown>) => f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Loom payment", checked: ["Mail: final notice"], items: [{ hands: "SIGN_IN", ...it as typeof item }] });
    expect(await ask(item)).toMatchObject({ ok: false, refused: true, display: "Say what this is" });
    // Operator 7/12 (nous_msg:ed029df6): hands work (a sign-in) says what it is too.
    const signIn = { text: "Sign in to Upwork https://upwork.com/login", question: "Signed in?", options: ["Go now"], recommended: "Go now" };
    expect(await f.notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Sign in", checked: ["Vault: no login"], items: [{ hands: "SIGN_IN", ...signIn }] })).toMatchObject({ ok: false, display: "Say what this is" });
    // Operator 12/12 (stage 6): and why it needs him, and what each option sets off; the refusal names each missing field with an example.
    const loom = { ...item, about: "Loom: Atlassian's screen-recording service, billed to your Gmail card; no Space feature uses it" };
    expect(await ask(loom)).toMatchObject({ ok: false, refused: true, display: "Say what this is", result: expect.stringMatching(/^(?!.*`about` is missing).*`why` is missing.*e\.g\..*`effects` is missing or not one per option \(2 options\).*Nothing raised\.$/s) });
    expect(await ask({ ...loom, why: WHY, effects: ["The card keeps paying USD 24 a month"] })).toMatchObject({ ok: false, result: expect.stringMatching(/^(?!.*`why` is missing).*`effects` is missing or not one per option/s) });
    expect(await ask({ ...loom, about: item.question, why: WHY, effects: EFFECTS })).toMatchObject({ ok: false, result: expect.stringContaining("`about` only repeats the question") });
    expect((await f.notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Sign in", checked: ["Vault: no login"], items: [{ ...signIn, about: ABOUT, why: WHY, effects: ["You sign in there"] }] })).ok).toBe(true);
    expect((await ask({ ...loom, why: WHY, effects: EFFECTS, onPage: ["Cancel"] })).ok).toBe(true);
    expect((await f.service.list(owner, { status: "OPEN", source: "NOUS", limit: 5 })).find((one) => one.paneId === andy.id)!.payload).toMatchObject({ why: WHY, brief: { subject: loom.about, why: WHY, effects: EFFECTS }, ask: { onPage: ["Cancel"] } });
    const card = (await f.service.list(owner, { status: "OPEN", source: "NOUS", limit: 5 })).find((one) => one.paneId === andy.id)!;
    expect(card.body.startsWith("• Loom: Atlassian's screen-recording service, billed to your Gmail card; no Space feature uses it\n  Atlassian Loom")).toBe(true);
  });

  it("closedSince: the pane cards raised since a time that are closed now (13/11 REVIEW, one subject on 3 cards)", async () => {
    const f = fixture();
    await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Upwork needs you", items: [{ text: "Pass the Cloudflare check" }] });
    await f.notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Equatoria needs you", items: [{ text: "Sign the W-8BEN form" }] });
    expect(await f.notices.closedSince(owner, Date.now() - 3_600_000)).toEqual([]);
    const andyCard = (await f.service.list(owner, { status: "OPEN", source: "NOUS", limit: 5 })).find((card) => card.paneId === andy.id)!;
    await f.service.setStatus(owner, andyCard.id, "READ");
    await f.service.resolve(owner, "nous:pane:pane:andy0001", "done");
    expect((await f.notices.closedSince(owner, Date.now() - 3_600_000)).map((card) => card.paneId)).toEqual([andy.id]);
    expect(await f.notices.closedSince(owner, Date.now() + 1_000)).toEqual([]);
  });

  it("2026-12-03 REVIEW (2/12 SK885776): a copilot's card in the operator's Needs you is the ask, so Nous's own card on its subject is refused", async () => {
    const f = fixture();
    const question = "Υπάρχει σε απόθεμα ο SK885776, σε ποια τιμή και με ποιον χρόνο παράδοσης να απαντήσω στην πελάτισσα;";
    const mail = await f.service.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION", title: question,
      body: `${question}\n\nChecked first:\n• Thread: info@example.invalid`, link: { roomId: room.id, paneId: andy.id }, dedupeKey: "mail-copilot:needs-user:sk885776", payload: {}, telegram: null });
    expect((await f.notices.open(owner)).map((card) => card.id)).toContain(mail.id);
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy, bob], paneNotices: { notify, open: f.notices.open, closedSince: f.notices.closedSince } } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:sk", callId: "toolu_sk", traceId: "trace:sk" };
    const card = (pane: string, text: string, ask: string) => tools.execute("space_notify_operator", { room: "Freelance", pane, title: "Πελάτισσα example.invalid ζητά θερμοστάτη SK885776",
      checked: ["Mail: the customer's thread"], items: [{ hands: "SIGN_IN", text, question: ask, about: ABOUT, options: ["Ναι", "Όχι"], recommended: "Ναι" }] }, ctx);
    const same = await card("Andy", "Η Argyro Nathena ζητά ακόμη έναν θερμοστάτη Fan Coil SK885776", "Υπάρχει απόθεμα του SK885776, σε ποια τιμή και με ποιον χρόνο παράδοσης να της απαντήσουμε;");
    expect(same).toMatchObject({ ok: false, refused: true, display: "A copilot's card already asks this", result: expect.stringContaining("space_copilot_answer") });
    // Once the operator settled it, the next card on another subject is not held by it.
    await f.service.setStatus(owner, mail.id, "RESOLVED");
    expect((await f.notices.open(owner)).map((one) => one.id)).not.toContain(mail.id);
    expect(notify).not.toHaveBeenCalled();
  });

  it("15/12 Example Bank 30 EUR (Finn): a Mail Copilot card the operator answered «Ignore it» holds Nous's own card asking it again", async () => {
    const f = fixture();
    const mail = await f.service.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION",
      title: "Να καλυφθεί η οφειλή 30,00 EUR στον λογαριασμό Example Bank;", body: "Example Bank Alerts: νέα οφειλή 30,00 EUR", link: { roomId: room.id, paneId: andy.id },
      dedupeKey: "mail-copilot:mailevt:bank", payload: {}, telegram: null });
    await f.service.setStatus(owner, mail.id, "ACKED", { answer: { text: "Ignore it", at: new Date().toISOString(), routed: "ACK" } });
    expect((await f.notices.closedSince(owner, Date.now() - 3_600_000)).map((card) => card.id)).toEqual([mail.id]);
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy, bob], paneNotices: { notify, open: f.notices.open, closedSince: f.notices.closedSince } } as unknown as NousToolDeps);
    const out = await tools.execute("space_notify_operator", { room: "Freelance", pane: "Andy", title: "Example Bank: οφειλή 30 EUR", checked: ["Mail: Example Bank Alerts thread"],
      items: [{ hands: "SIGN_IN", ref: mail.id, text: "Example Bank: οφειλή 30 EUR", question: "Πλήρωσε 30 EUR στο e-banking Example Bank;", about: ABOUT, why: WHY, options: ["Πλήρωσα", "Αγνόησε"], effects: EFFECTS, recommended: "Πλήρωσα" }] },
      { owner, turnId: "nous_turn:pir", callId: "toolu_pir", traceId: "trace:pir" });
    expect(out).toMatchObject({ ok: false, refused: true, display: "A card asked this in the last 2 hours" });
    expect(notify).not.toHaveBeenCalled();
  });

  it("17/11 (card 1e91952e): a card resolved with no read and no answer never reached the operator, so closedSince leaves it out and the raise goes through", async () => {
    const f = fixture();
    const raise = (pane: typeof andy) => f.service.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Jack needs you", body: "hirelo1 AI interview: 4 camera/ID steps", link: { roomId: room.id, paneId: pane.id }, dedupeKey: `agent:needs-you:${pane.id}`, payload: {}, telegram: null });
    await raise(andy);
    await f.service.resolve(owner, `agent:needs-you:${andy.id}`, "the pane's done report named it");
    expect(await f.notices.closedSince(owner, Date.now() - 3_600_000)).toEqual([]);
    // Answered (ACKED with its answer) or read before it closed: it counts as asked.
    const answered = await raise(bob);
    await f.service.setStatus(owner, answered.id, "ACKED", { answer: { text: "Go now", at: new Date().toISOString(), routed: "PANE" } });
    expect((await f.notices.closedSince(owner, Date.now() - 3_600_000)).map((card) => card.paneId)).toEqual([bob.id]);
  });

  it("open and closedSince carry the pane agents' needs-you cards too, for Nous's duplicate check (13/11 Cartesia card)", async () => {
    const f = fixture();
    await f.service.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Andy needs you",
      body: "Cartesia: enter the card", link: { roomId: room.id, paneId: andy.id }, dedupeKey: `agent:needs-you:${andy.id}`, payload: {}, telegram: null });
    await f.service.raise({ ownerUserId: owner, roomId: room.id, paneId: bob.id, source: "AGENT", kind: "INFO", severity: "INFO", title: "Bob finished",
      body: "done", link: { roomId: room.id, paneId: bob.id }, dedupeKey: `agent:finished:${bob.id}`, payload: {}, telegram: null });
    expect((await f.notices.open(owner)).map((card) => [card.source, card.paneId])).toEqual([["AGENT", andy.id]]);
    await f.service.setStatus(owner, (await f.notices.open(owner))[0]!.id, "READ");
    await f.service.resolve(owner, `agent:needs-you:${andy.id}`, "answered");
    expect(await f.notices.open(owner)).toEqual([]);
    expect((await f.notices.closedSince(owner, Date.now() - 3_600_000)).map((card) => [card.source, card.paneId])).toEqual([["AGENT", andy.id]]);
  });

  it("keeps one card per pane: a new list replaces the items, unread again and alerted once; the same list changes nothing", async () => {
    const f = fixture();
    const first = await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Upwork needs you", items: [{ text: "Pass the Cloudflare check" }] });
    expect(first).toMatchObject({ ok: true, display: "Sent the operator's card for Andy in Freelance (1 item)" });
    const [card] = await f.service.list(owner, { status: "ALL", limit: 50 });
    expect(card).toMatchObject({ source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", paneId: andy.id, roomId: room.id, dedupeKey: "nous:pane:pane:andy0001",
      link: { roomId: room.id, paneId: andy.id }, body: "• A test item the operator has met before\n  Pass the Cloudflare check", status: "OPEN" });
    await f.service.setStatus(owner, card!.id, "READ");

    const same = await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Upwork needs you", items: [{ text: "Pass the Cloudflare check" }] });
    expect(same.display).toBe("The card for Andy in Freelance already lists this");
    expect(f.repository.telegram).toHaveLength(1);

    await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Upwork needs you",
      items: [{ text: "Pass the Cloudflare check" }, { text: "Finish the Upwork sign-in", ref: "notification:abc123", steps: ["Open https://www.upwork.com/ab/account-security/login in Andy's browser", "Enter the 6-digit code from Google Authenticator (space_mailbox_1@gmail.com)"] }] });
    const cards = await f.service.list(owner, { status: "ALL", limit: 50 });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ id: card!.id, status: "OPEN", body: "• A test item the operator has met before\n  Pass the Cloudflare check\n• A test item the operator has met before\n  Finish the Upwork sign-in\n  1. Open https://www.upwork.com/ab/account-security/login in Andy's browser"
      + "\n  2. Enter the 6-digit code from Google Authenticator (space_mailbox_1@gmail.com)" });
    expect(f.repository.telegram).toHaveLength(2);

    await f.notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Sign in to LinkedIn", items: [{ text: "Sign in", steps: ["Open https://www.linkedin.com/login in Bob's browser", "Sign in with Google (space_mailbox_1@gmail.com)"] }] });
    await f.notices.notify(owner, room, null, { room: "Freelance", title: "Send the invoice PDF", items: [{ text: "Download it from the bank" }] });
    expect((await f.service.list(owner, { status: "OPEN", limit: 50 })).map((item) => item.dedupeKey).sort())
      .toEqual(["nous:general", "nous:pane:pane:andy0001", "nous:pane:pane:bob00001"]);
    expect(await f.notices.summary(owner, { room: () => "Freelance", pane: (id) => id === andy.id ? "Andy" : id === bob.id ? "Bob" : null }))
      // 12/12 (needs-you plan stage 2): "Upwork needs you" is stored as the card's subject, the first `about` its items state.
      .toContain(`- [${card!.id}] A test item the operator has met before · Andy in Freelance · 2 items`);
  });

  it("links the card to the item Go to pane opens: an item's target, else the target of the card an item answers (operator 1/11 11:58 BKK)", async () => {
    const f = fixture();
    const mail = await f.service.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION", title: "Mail Copilot needs you",
      body: "Complete the Zinc check", link: { roomId: room.id, paneId: andy.id, target: "thread:space_mailbox_1@gmail.com:1a1925b124bb7cb8" }, dedupeKey: "mail:zinc", payload: {}, telegram: null });
    await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Mercor mail", items: [{ text: "Complete the Zinc check(s) link", ref: mail.id }] });
    const card = () => f.service.list(owner, { status: "ALL", source: "NOUS", limit: 5 }).then((items) => items[0]!);
    expect((await card()).link).toEqual({ roomId: room.id, paneId: andy.id, target: "thread:space_mailbox_1@gmail.com:1a1925b124bb7cb8" });
    // An item's own target wins, and a target alone is a new card (the old link would open the wrong page).
    expect((await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Mercor mail",
      items: [{ text: "Complete the Zinc check(s) link", ref: mail.id, target: "url:https://app.zinc.work/checks" }] })).display).toContain("Updated");
    expect((await card()).link.target).toBe("url:https://app.zinc.work/checks");
    // A card another pane raised is not this pane's item.
    await f.notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Mercor mail", items: [{ text: "Check it", ref: mail.id }] });
    expect((await f.service.list(owner, { status: "ALL", source: "NOUS", limit: 5 })).find((item) => item.paneId === bob.id)!.link).toEqual({ roomId: room.id, paneId: bob.id });
  });

  it("operator 12/11 23:19 BKK: an item naming a Mail review by ref or in its words opens that review without Nous naming a target", async () => {
    const f = fixture();
    await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Turso reply", items: [{ text: "Send the reply to Turso?", ref: "mailrev:exampleRev16" }] });
    expect((await f.service.list(owner, { status: "ALL", source: "NOUS", limit: 5 }))[0]!.link.target).toBe("review:mailrev:exampleRev16");
    await f.notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Turso reply", items: [{ text: "Send the reply (mailrev:exampleRev16) to Turso?" }] });
    expect((await f.service.list(owner, { status: "ALL", source: "NOUS", limit: 5 })).find((item) => item.paneId === bob.id)!.link.target).toBe("review:mailrev:exampleRev16");
  });

  it("asks its first item's question with the options and Nous's recommendation; a changed question alerts again (plan clipboard:5AQvaoSR-IZa)", async () => {
    const f = fixture();
    const items = [{ text: "Pick the Upwork profile" }, { text: "Which profile should Andy use?", question: "Which profile should Andy use?", about: ABOUT, options: ["Agency", "Freelancer"], recommended: "Freelancer" }];
    await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Upwork needs you", items });
    const [card] = await f.service.list(owner, { status: "ALL", limit: 50 });
    expect(card!.payload.ask).toEqual({ question: "Which profile should Andy use?", options: ["Agency", "Freelancer"], recommended: "Freelancer", answer: { kind: "NOUS" } });
    const changed = await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Upwork needs you",
      items: [items[0]!, { ...items[1]!, recommended: "Agency" }] });
    expect(changed.display).toContain("Updated");
    expect((await f.service.list(owner, { status: "ALL", limit: 50 }))[0]!.payload.ask).toMatchObject({ recommended: "Agency" });
    // R12-11: options with no recommended one among them raise nothing.
    expect(await f.notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Plan", items: [{ text: "Choose the plan", question: "Plan chosen?", about: ABOUT, options: ["Yes"], recommended: "No" }] }))
      .toMatchObject({ ok: false, display: "Asked without a recommended option", result: expect.stringContaining("Every decision carries a prediction") });
    expect((await f.service.list(owner, { status: "ALL", limit: 50 })).find((item) => item.paneId === bob.id)).toBeUndefined();
  });

  it("takes an item's recommended option from the operator rule that answers its question, and says which rule (R11-2 (6))", async () => {
    // REVIEW 29/10: card predictions 12 of 25; 4 cards (video watch ×2, physicians, ID.me) were answered against the recommendation.
    const repository = new InMemorySpaceNotificationsRepository(undefined, true);
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }), nous: { held: async () => false, raised: () => {} } });
    const rules = [{ id: "space_memory:rule0001", title: "Job applications: optional videos", body: "When an application offers an optional video, Skip it." },
      { id: "space_memory:rule0002", title: "Freelance pricing", body: "Quote hourly, never fixed price, for new clients." }];
    const notices = createNousPaneNotices({ notifications: service, operatorRules: async () => rules });
    const checked = ["Space Memory: the operator's video rule"];
    await notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy asks", checked,
      items: [{ hands: "SIGN_IN", text: "The Acme application offers an optional intro video.", question: "Record the optional video for the application?", about: ABOUT, options: ["Record", "Skip"], recommended: "Record" }] });
    const card = (await service.list(owner, { status: "OPEN", limit: 5 }))[0]!;
    expect(card.payload.ask).toMatchObject({ recommended: "Skip" });
    expect(card.body).toContain('(Recommended "Skip" by your rule [space_memory:rule0001] "Job applications: optional videos".)');
    expect(card.payload.recommendedBy).toEqual([{ option: "Skip", id: "space_memory:rule0001", title: "Job applications: optional videos" }]);
    // No rule answers this one: the item stays as Nous wrote it.
    await notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Bob asks", checked,
      items: [{ hands: "SIGN_IN", text: "Two sign-in methods.", question: "Which sign-in should Bob use?", options: ["Google", "Email"], recommended: "Google", steps: ["Open https://www.upwork.com/ab/account-security/login in Andy's browser", "Enter the 6-digit code from Google Authenticator (space_mailbox_1@gmail.com)"] }] });
    const other = (await service.list(owner, { status: "OPEN", limit: 5 })).find((item) => item.paneId === bob.id)!;
    expect(other.payload.ask).toMatchObject({ recommended: "Google" });
    expect(other.body).not.toContain("by your rule");
    expect(ruleRecommendation({ question: "Quote a fixed price or hourly for the new client?", options: ["Fixed price", "Hourly"] }, rules)).toEqual({ option: "Hourly", rule: { id: "space_memory:rule0002", title: "Freelance pricing" } });
    // 30/10 12:10 BKK: Dana's Braintrust card got "Done" from a Mail archive rule, a Contra card from "never ask again about 1.1.9": status options
    // and generic words never make a rule's answer.
    const misfires = [{ id: "space_memory:2526eb53", title: "Mail Copilot daily archive", body: "Every day the Mail Copilot archives what is done and asks the operator nothing." },
      { id: "space_memory:772378fb", title: "Releases", body: "Never ask again about the 1.1.9 publication: it is done." }];
    expect(ruleRecommendation({ question: "Did you finish the Braintrust ID check? Answer when it is done.", options: ["Done", "Not yet"] }, misfires)).toBeNull();
    expect(ruleRecommendation({ question: "Never asked before: is the Contra profile done?", options: ["Done", "Need help"] }, misfires)).toBeNull();
    // Operator 30/11 00:06: memory 7db4ec41 (Nous conversation paging) answered an ERP credit-notes card with «Όχι», 10d2c807 (a design spec) an AWS
    // sign-in card with "Go now": a rule about another subject, or one naming only a status or Space's own option, answers nothing.
    const paging = { id: "space_memory:7db4ec41", title: "Nous conversation: paging past 200 rows, Up walks every question, Clear never touches the database",
      body: "Clear moves a cleared-at mark and deletes no row or order documents; the notes series stays: keep them. Όχι στη διαγραφή." };
    const erp = "example.invalid ERP: issue 6 credit notes (series 1770, total €82.29) and cancel 18 order documents (series 0381)?";
    expect(ruleRecommendation({ question: erp, options: ["Ναι", "Όχι"] }, [paging])).toBeNull();
    // 4 of its 11 words in passing are not its subject.
    expect(ruleRecommendation({ question: erp, options: ["Keep them", "Cancel them"] }, [paging])).toBeNull();
    const design = { id: "space_memory:10d2c807", title: "Needs you / Nous focus redesign: design spec + mockups", body: "Go now opens the browser page of the sign-in card." };
    expect(ruleRecommendation({ question: "The AWS sign-in page in this browser asks for the MFA code", options: ["Go now", "Failed"] }, [design])).toBeNull();
    // The same rule on its own subject still answers.
    expect(ruleRecommendation({ question: "Clear the conversation rows from the database?", options: ["Clear the window only", "Delete the rows"] },
      [{ ...paging, body: "Clear the window only: the database rows stay." }])).toMatchObject({ option: "Clear the window only" });
    // A rule that agrees with Nous's own recommendation adds nothing to the card.
    await notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Bob asks again", checked,
      items: [{ hands: "SIGN_IN", text: "Another optional video.", question: "Record the optional video for the application?", about: ABOUT, options: ["Record", "Skip"], recommended: "Skip" }] });
    const agreed = (await service.list(owner, { status: "OPEN", limit: 5 })).find((item) => item.paneId === bob.id)!;
    expect(agreed.payload.ask).toMatchObject({ recommended: "Skip" });
    expect(agreed.body).not.toContain("by your rule");
  });

  it("takes an item's recommended option from the operator's last 2 agreeing answers to the same question; a rule still wins (R13-7)", async () => {
    // 29/10: cards predicted 13 of 26.
    const repository = new InMemorySpaceNotificationsRepository(undefined, true);
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }), nous: { held: async () => false, raised: () => {} } });
    const row = (title: string, answer: string, at: string) => ({ source: "NEEDS_YOU:NOUS", title, answer, at });
    const rows = [row("Watch the 3 videos for the application?", "Skip", "2026-10-28T10:00:00.000Z"), row("Watch the 5 videos for the application?", "Skip: not worth it", "2026-10-29T08:00:00.000Z"),
      row("Which sign-in should Bob use?", "Email", "2026-10-28T10:00:00.000Z"), row("Which sign-in should Bob use?", "Email", "2026-10-29T08:00:00.000Z")];
    const notices = createNousPaneNotices({ notifications: service, ledger: async () => rows });
    const checked = ["The ledger: the operator skipped the last two"];
    await notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy asks", checked,
      items: [{ hands: "SIGN_IN", text: "Videos again.", question: "Watch the 4 videos for the application?", about: ABOUT, options: ["Watch", "Skip"], recommended: "Watch" }] });
    const card = (await service.list(owner, { status: "OPEN", limit: 5 }))[0]!;
    expect(card.payload.ask).toMatchObject({ recommended: "Skip" });
    expect(card.body).toContain('(Recommended "Skip" by your last 2 answers.)');
    expect(card.payload.recommendedBy).toEqual([{ option: "Skip", answers: 2 }]);
    // Never on a hands item; two answers that disagree, or one, set nothing.
    expect(ledgerRecommendation({ text: "Two sign-in methods.", question: "Which sign-in should Bob use?", options: ["Google", "Email"] }, rows)).toBeNull();
    expect(ledgerRecommendation({ text: "x", question: "Watch the 4 videos for the application?", options: ["Watch", "Skip"] }, [rows[0]!, { ...rows[1]!, answer: "Watch" }])).toBeNull();
    expect(ledgerRecommendation({ text: "x", question: "Watch the 4 videos for the application?", options: ["Watch", "Skip"] }, [rows[0]!])).toBeNull();
    // 2026-10-30 REVIEW (cards 54 %): when the last two disagree, R16-9's base rate of that question decides (5 answers, 80 %).
    const many = [...["Skip", "Skip", "Skip", "Skip"].map((answer, index) => row(`Watch the ${index + 1} videos for the application?`, answer, `2026-10-2${index}T10:00:00.000Z`)),
      row("Watch the 9 videos for the application?", "Watch", "2026-10-29T09:00:00.000Z")];
    expect(ledgerRecommendation({ text: "x", question: "Watch the 4 videos for the application?", options: ["Watch", "Skip"] }, many)).toEqual({ option: "Skip", answers: 5 });
    expect(ledgerRecommendation({ text: "x", question: "Watch the 4 videos for the application?", options: ["Watch", "Skip"] }, many.slice(1))).toBeNull();
    // An operator rule still wins over the ledger.
    const ruled = createNousPaneNotices({ notifications: service, ledger: async () => rows,
      operatorRules: async () => [{ id: "space_memory:rule0003", title: "Videos", body: "Optional videos for applications: Watch them." }] });
    await ruled.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Bob asks", checked,
      items: [{ hands: "SIGN_IN", text: "Videos.", question: "Watch the optional videos for the application?", about: ABOUT, options: ["Watch", "Skip"], recommended: "Skip" }] });
    expect((await service.list(owner, { status: "OPEN", limit: 5 })).find((item) => item.paneId === bob.id)!.payload.ask).toMatchObject({ recommended: "Watch" });
  });

  it("never asks again what the operator answered on a card in the last 2 hours, unless the item says what changed since (R16-2)", async () => {
    // 29/10: 3 cards for the 4 allowance switches in 50 minutes (8a276b5d, b241991f, cbef6b65); the third got «Δεν καταλαβαίνω την ερώτηση σου!!».
    const repository = new InMemorySpaceNotificationsRepository(undefined, true);
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }), nous: { held: async () => false, raised: () => {} } });
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const rows = [{ source: "NEEDS_YOU:NOUS", title: "Turn on the four allowance switches in Settings?", answer: "Yes", at: ago(30), ref: "notification:8a276b5d" },
      { source: "NEEDS_YOU:NOUS", title: "Restart the Browser Host tonight?", answer: "Yes", at: ago(180), ref: "notification:old00001" }];
    const notices = createNousPaneNotices({ notifications: service, ledger: async () => rows });
    const checked = ["Settings: two of the four switches are still off", "Browser Host: idle since 02:00"];
    const ask = (question: string, since?: string) => notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Allowances", checked,
      items: [{ text: "The allowance switches.", question, about: ABOUT, options: ["Yes", "No"], recommended: "Yes", ...(since ? { since } : {}) }] });
    // W45 step 2: a hold (REFUSED), worded as final for this item.
    expect(await ask("Turn on the allowance switches in Settings now?")).toMatchObject({ ok: false, refused: true, display: "The operator already answered this",
      result: expect.stringContaining('"Yes". Nothing raised. Do not call it again with this item; state the server\'s fact instead of asking them to confirm it') });
    expect((await ask("Turn on the allowance switches in Settings now?")).result).toContain("(card notification:8a276b5d)");
    expect(await service.list(owner, { status: "OPEN", limit: 5 })).toHaveLength(0);
    // What changed since his answer, an answer older than 2 hours, or another question: raised.
    expect((await ask("Turn on the allowance switches in Settings now?", "two switches are still off after the reload")).ok).toBe(true);
    // Plan clipboard:T2uboz26Oh3q S5: what changed is the item's `since` (the card's "Since then"), not words in its text.
    const since = (await service.list(owner, { status: "OPEN", limit: 5 }))[0]!;
    expect([since.body.includes("Since your answer"), (since.payload.items as Array<{ since?: string }>)[0]!.since]).toEqual([false, "two switches are still off after the reload"]);
    expect((await ask("Restart the Browser Host tonight?")).ok).toBe(true);
  });

  it("refuses a hands item that opens no page, and offers Failed and Need links/steps on one asked with options (13/11 nous_msg:83c0acb8)", async () => {
    // Operator rule 13/11 (nous_msg:83c0acb8) supersedes cc31fdd2's steps: the card opens the page at the one step only they can do, no list.
    const { service, notices } = fixture();
    const card = (item: Record<string, unknown>) => notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you",
      checked: ["Andy's space_look: the billing page shows no linked project"], items: [{ text: "Set up Google billing", ...item }] });
    expect(await card({})).toMatchObject({ ok: false, refused: true, display: "A hands card needs its link", result: expect.stringContaining("its https link or `target`") });
    // 14/11 REVIEW (Dana's rule 4): an interview, a security key or an identity video is hands work too, so it opens its page.
    for (const text of ["Mercor Domain Expert interview", "Approve the npm sign-in with your security key", "Braintrust identity video", "Η συνέντευξη Mercor (Domain Expert)"]) {
      expect(await card({ text }), text).toMatchObject({ ok: false, refused: true, display: "A hands card needs its link" });
    }
    expect(await card({ text: "Set up Google billing at https://console.cloud.google.com/billing", question: "Billing linked?", options: ["Done", "Not yet"], recommended: "Not yet" })).toMatchObject({ ok: true });
    const raised = (await service.list(owner, { status: "OPEN", limit: 5 }))[0]!;
    expect(raised.payload.ask).toMatchObject({ options: ["Done", "Not yet", "Failed", "Need links/steps"] });
    expect((await card({ target: "tab:page-1" })).ok).toBe(true);
    // 13/11: work in a desktop ERP has no link to give; it names the tool.
    expect((await card({ text: "Install the ERP update on the office PC (login Mach 301)" })).ok).toBe(true);
    // An item that is no hands work needs none.
    expect((await notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Pick", items: [{ text: "Pick the Upwork profile" }] })).ok).toBe(true);
  });

  it("refuses an item asking the operator to act on a site or a pane that opens neither, and says what to add (14/11 correction 824bd787)", async () => {
    const { notices } = fixture();
    const card = (on: Pane | null, text: string, item: Record<string, unknown> = {}) => notices.notify(owner, room, on, { room: "Freelance",
      ...(on ? { pane: "Andy" } : { plan: "clipboard:plan0001abcd" }), title: "Needs you", checked: ["The plan: waits on this"], items: [{ text, ...item }] });
    for (const text of ["Open the examplestore product page and accept the new layout", "Δες τη σελίδα του προϊόντος και έγκρινε", "Check the result in Andy's pane"]) {
      expect(await card(null, text), text).toMatchObject({ ok: false, refused: true, display: "A card needs its link", result: expect.stringContaining("`target` (url:https://") });
    }
    // Its link, its target, or (for a pane) the card on that pane opens it; an item that acts on no site or pane needs none.
    expect((await card(null, "Open https://examplestore.example/product/x and accept the new layout")).ok).toBe(true);
    expect((await card(andy, "Check the result in this pane")).ok).toBe(true);
    expect((await card(andy, "Review the product page", { target: "url:https://examplestore.example/product/x" })).ok).toBe(true);
    expect((await card(null, "Approve the promote of dev to stable")).ok).toBe(true);
  });

  it("Nous errors 24/11 (b25510ce, 931c907c): a click on a page is an agent's, so a card asking the operator to press one is refused", async () => {
    const { notices } = fixture();
    const card = (text: string) => notices.notify(owner, room, null, { room: "Freelance", plan: "clipboard:plan0001abcd", title: "Needs you",
      checked: ["The plan: waits on this"], items: [{ hands: "SIGN_IN", text, target: "url:https://example.invalid/settings" }] });
    for (const text of ["Press «Συγχρονισμός του Vault» on the spaceapp-hz row", "Πάτα «Σύνδεση» στη σελίδα"]) {
      expect(await card(text), text).toMatchObject({ ok: false, refused: true, display: "An agent presses it" });
    }
    // A sign-in, a payment or a send stays the operator's.
    for (const text of ["Sign in and press Continue", "Press Pay on the checkout page", "Πάτα Αποστολή για να στείλεις το email"]) expect((await card(text)).ok, text).toBe(true);
    // Plan wqXAmJh1htYM (30/11): a tap on the operator's own phone or app is theirs; it still opens its page.
    const phone = (text: string, item: Record<string, unknown> = {}) => notices.notify(owner, room, null, { room: "Freelance", plan: "clipboard:plan0001abcd", title: "Needs you",
      checked: ["Teleport phone test: fast.9 runs on the box"], items: [{ text, ...item }] });
    for (const text of ["Teleport live-box test in the Nous Cloud app (https://oll4.com/cloud): ask the box Nous to open a page in a pane, tap «Go now», check it opens full screen",
      "Τεστ Browser + Teleport στο box σου, από το κινητό (https://oll4.com/cloud): πάτα «Πάω τώρα» και δες ότι ανοίγει η σελίδα",
      "Phone test: tap Go now on your phone at https://oll4.com/cloud"]) {
      expect(await phone(text, { question: "Did the page open full screen?", options: ["Done", "Failed"], recommended: "Done",
        about: "The last step of the Browser/Focus plan: only your phone can run it" }), text).toMatchObject({ ok: true });
    }
    expect(await phone("Teleport live-box test on your phone: tap Go now and check the page opens in the pane")).toMatchObject({ refused: true, display: "A card needs its link" });
  });

  it("R27-2: a hands item without options asks Go now (recommended) and on a browser pane opens its page; R27-3: a code item asks for the code", async () => {
    // Mercor card 11:52 (1/11) went unscored; the operator answered «open the page and go to the point» 2/2.
    const { service, notices } = fixture();
    const steps = ["Open https://work.mercor.com/login as space_mailbox_1@gmail.com", "Pass the sign-in check"];
    const card = (on: Pane | null, items: Array<Record<string, unknown>>) => notices.notify(owner, room, on, { room: "Freelance", pane: "Andy", title: "Needs you",
      items: items as Parameters<typeof notices.notify>[3]["items"] });
    expect(await card(andy, [{ text: "Sign in to Mercor", steps }])).toMatchObject({ ok: true });
    const cardOf = async (on: Pane) => (await service.list(owner, { status: "WAITING", limit: 20 })).find((item) => item.paneId === on.id)!;
    expect((await cardOf(andy)).payload.ask).toEqual({ question: "Sign in to Mercor", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now", answer: { kind: "NOUS" } });
    // On a browser pane Go now opens the page: a url or tab target, not the bare browser.
    const browser = { ...bob, mode: "BROWSER" } as Pane;
    expect(await card(browser, [{ text: "Sign in to Mercor", steps }])).toMatchObject({ ok: false, refused: true, display: "A hands card on a browser pane needs its page" });
    expect(await card(browser, [{ text: "Sign in to Mercor", steps, target: "browser" }])).toMatchObject({ ok: false, refused: true });
    expect(await card(browser, [{ text: "Sign in to Mercor", steps, target: "url:https://work.mercor.com/login" }])).toMatchObject({ ok: true });
    expect((await cardOf(browser)).link.target).toBe("url:https://work.mercor.com/login");
    // R27-3: the code item is the card's question, answered into the pane: no link, steps or options; one a card, on a pane.
    const code = { text: "Upwork sent a sign-in code to your phone", question: "The 6-digit Upwork code from your SMS", code: true };
    expect(await card(andy, [{ text: "Sign in to Mercor", steps }, code])).toMatchObject({ ok: true });
    expect((await cardOf(andy)).payload.ask).toEqual({ question: code.question, code: true, answer: { kind: "PANE" } });
    expect(await card(browser, [code])).toMatchObject({ ok: true });
    expect(await card(null, [code])).toMatchObject({ ok: false, refused: true, display: "A code item goes to its pane" });
    expect(await card(andy, [code, { ...code, question: "And the mail code" }])).toMatchObject({ ok: false, refused: true });
    expect(await card(andy, [{ ...code, options: ["A", "B"], recommended: "A" }])).toMatchObject({ ok: false, refused: true });
    // 30/11 REVIEW: a hands card telling them to type a one-time code got the code in its words field, so it reached Nous's chat.
    const aws = { text: "AWS root sign-in: type the 6-digit code from your phone's authenticator app on the open AWS page", target: "url:https://signin.aws.amazon.com",
      question: "The AWS page asks for the MFA code. Open the page and type it?", options: ["Done", "Not now"], recommended: "Not now" };
    expect(await card(browser, [aws])).toMatchObject({ ok: false, refused: true, display: "A one-time code goes through a code card" });
    expect(await card(browser, [{ text: "Enable MFA on the AWS root account", target: "url:https://signin.aws.amazon.com" }])).toMatchObject({ ok: true });
  });

  it("16/11 REVIEW (nous_msg:33444df3): a code card goes only while its page is open and its pane reported in the last 15 minutes", async () => {
    // A Shopify SMS code card on Dino/Bob said a code was sent; no Shopify tab was open and nothing showed it sent.
    const at = Date.parse("2026-11-15T14:20:00Z");
    let tabOpen = false; let reportAt: string | null = "2026-11-15T14:10:00Z";
    const seen: Array<[string | undefined, string]> = [];
    const notices = createNousPaneNotices({ notifications: fixture().service, now: () => at, paneReportAt: async () => reportAt,
      codePageOpen: async (_owner, _pane, target, text) => { seen.push([target, text]); return tabOpen; } });
    const code = { text: "Shopify Partners: phone verification code for +66 80 000 0000", question: "The code Shopify sent by SMS", code: true as const,
      target: "url:https://partners.shopify.com/signup" };
    const card = (on: Pane) => notices.notify(owner, room, on, { room: "Dino", pane: on.paneName!, title: "Bob needs you", items: [code] });
    expect(await card(bob)).toMatchObject({ ok: false, refused: true, display: "Reopen the page and request the code first", result: expect.stringContaining("no tab at its site is open") });
    expect(seen[0]).toEqual([code.target, `${code.text}\n${code.question}`]);
    tabOpen = true; reportAt = "2026-11-15T14:05:00Z";
    expect(await card(bob)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Bob in Freelance's newest report is 15 min old") });
    reportAt = null;
    expect(await card(bob)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("has made no report") });
    reportAt = "2026-11-15T14:06:00Z";
    expect(await card(bob)).toMatchObject({ ok: true });
    // A browser pane makes no reports: its open tab is enough.
    reportAt = null;
    expect(await card({ ...andy, mode: "BROWSER" } as Pane)).toMatchObject({ ok: true });
  });

  it("21/11 REVIEW: a hands card goes only while its page is live (a held tab; an address mid-flow with a tab at its site)", async () => {
    // 5 hands cards answered against the recommendation: SMS window closed, AWS puzzle not open, Braintrust browser closed.
    let tabOpen = false;
    const notices = createNousPaneNotices({ notifications: fixture().service, codePageOpen: async () => tabOpen });
    const card = (item: { text: string; question: string; target: string }) => notices.notify(owner, room, bob, { room: "Dino", pane: "Bob", title: "Bob needs you", items: [item] });
    const puzzle = { text: "AWS sign-up: solve the puzzle", question: "Solve the AWS captcha", target: "tab:page-aws" };
    expect(await card(puzzle)).toMatchObject({ ok: false, refused: true, display: "Bring the page back to that step first", result: expect.stringContaining("tab:page-aws") });
    expect(await card({ ...puzzle, target: "url:https://signin.aws.amazon.com/signup" })).toMatchObject({ ok: false, refused: true });
    // A sign-in at an address opens afresh at its start: it goes without a tab.
    expect(await card({ text: "Sign in to Toggl", question: "Sign in to Toggl", target: "url:https://track.toggl.com/login" })).toMatchObject({ ok: true });
    tabOpen = true;
    expect(await card(puzzle)).toMatchObject({ ok: true });
  });

  it("operator nous_msg:4b36b80e: a hands item joining the pane's card with its page leads it, its own Go now on top; every item's steps stay in the body", async () => {
    const { service, notices } = fixture();
    const finn = { ...bob, mode: "BROWSER" } as Pane;
    const older = { text: "Pick the Upwork profile", question: "Which profile should Finn use?", about: ABOUT, options: ["Agency", "Freelancer"], recommended: "Freelancer",
      target: "url:https://www.upwork.com/freelancers/settings" };
    const login = { text: "LOGIN: Google sign-in for the job site", question: "Sign in to google.com", target: "tab:page-google",
      steps: ["Open https://accounts.google.com in Finn's browser", "Sign in as space_mailbox_1@gmail.com"] };
    expect(await notices.notify(owner, room, finn, { room: "Freelance", pane: "Bob", title: "Finn needs you", items: [older] })).toMatchObject({ ok: true });
    expect(await notices.notify(owner, room, finn, { room: "Freelance", pane: "Bob", title: "Finn needs you", items: [older, login] })).toMatchObject({ ok: true, display: expect.stringContaining("Updated") });
    const [card] = await service.list(owner, { status: "WAITING", limit: 5 });
    expect(card!.link.target).toBe("tab:page-google");
    expect(card!.payload.ask).toEqual({ question: "Sign in to google.com", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now", answer: { kind: "NOUS" } });
    expect(card!.body).toBe(`• ${ABOUT}\n  Pick the Upwork profile\n• A test item the operator has met before\n  LOGIN: Google sign-in for the job site\n  1. Open https://accounts.google.com in Finn's browser\n  2. Sign in as space_mailbox_1@gmail.com`);
  });

  it("brief 20261103 (goal 7365014c): every item without options stores Go now (recommended), so its answer is scored; a card raised before is not alerted again", async () => {
    // 2/11-3/11: the Cleo/Iris 0.2.13 card and the Cleo/Dana freelance card stored no recommendation and counted as "no prediction".
    const f = fixture();
    const cardOf = async () => (await f.service.list(owner, { status: "WAITING", limit: 20 })).find((item) => item.paneId === andy.id)!;
    expect(await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", items: [{ text: "Accept the Contra offer for oll4" }] })).toMatchObject({ ok: true });
    const card = await cardOf();
    expect(card.payload.items).toEqual([{ about: "A test item the operator has met before", why: "Only the operator can do this test item", text: "Accept the Contra offer for oll4", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now" }]);
    expect(card.payload.ask).toEqual({ question: "Accept the Contra offer for oll4", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now", answer: { kind: "NOUS" } });
    expect(cardTextMatched(card.payload.ask as never, "Go now")).toBe(true);
    expect(cardTextMatched(card.payload.ask as never, "Failed")).toBe(false);
    // A real question on a later item stays the card's question.
    await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", items: [{ text: "Accept the Contra offer for oll4" },
      { text: "Rate", question: "Which rate do we bid?", about: ABOUT, options: ["$60/h", "$80/h"], recommended: "$80/h" }] });
    expect((await cardOf()).payload.ask).toMatchObject({ question: "Which rate do we bid?", recommended: "$80/h" });
    // A card raised before the change (no options stored) sent again with the same list changes nothing and alerts no one.
    const legacy = fixture();
    await legacy.service.raise({ ownerUserId: owner, roomId: room.id, paneId: bob.id, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", title: "Bob needs you",
      body: "• A test item the operator has met before\n  Test the Nous app 0.2.13 on your phone", link: { roomId: room.id, paneId: bob.id }, dedupeKey: `nous:pane:${bob.id}`, telegram: null,
      payload: { items: [{ text: "Test the Nous app 0.2.13 on your phone" }], alertAt: new Date().toISOString() } });
    const before = legacy.repository.telegram.length;
    expect((await legacy.notices.notify(owner, room, bob, { room: "Freelance", pane: "Bob", title: "Bob needs you", items: [{ text: "Test the Nous app 0.2.13 on your phone" }] })).display)
      .toBe("The card for Bob in Freelance already lists this");
    expect(legacy.repository.telegram).toHaveLength(before);
  });

  it("operator 4/11 18:42 BKK: an item asking for a value is typed on the card: answerKind text, and by default a question without options that is no hands work", async () => {
    const f = fixture();
    const cardOf = async () => (await f.service.list(owner, { status: "WAITING", limit: 20 })).find((item) => item.paneId === andy.id)!;
    const notify = (items: Array<Record<string, unknown>>) => f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you",
      items: items as Parameters<typeof f.notices.notify>[3]["items"] });
    const phone = { text: "Form A of the Hetzner claim needs the applicant's phone", question: "Which phone goes on Form A as the applicant's phone?" };
    expect(await notify([phone])).toMatchObject({ ok: true });
    expect((await cardOf()).payload.ask).toEqual({ question: phone.question, answerKind: "text", answer: { kind: "NOUS" } });
    // Asked by the item itself, without a question: its text is the question.
    expect(await notify([{ text: "The applicant's phone for Form A", answerKind: "text" }])).toMatchObject({ ok: true });
    expect((await cardOf()).payload.ask).toEqual({ question: "The applicant's phone for Form A", answerKind: "text", answer: { kind: "NOUS" } });
    // Sign-in work with a question and no options still asks Go now.
    expect(await notify([{ text: "Sign in to Mercor", question: "Sign in to Mercor now?", steps: ["Open https://work.mercor.com/login", "Pass the sign-in check"] }])).toMatchObject({ ok: true });
    expect((await cardOf()).payload.ask).toMatchObject({ options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now" });
    expect((await cardOf()).payload.ask).not.toHaveProperty("answerKind");
  });

  it("R21-3 (REVIEW 1/11: hands cards predicted 30 of 57): an agent does hands work where Space holds the login, and a hands card recommends Done only on the operator's base rate", async () => {
    // 31/10: the NVIDIA sign-in card came back "Need links/steps", Lendorra's «Βάλε agent να το κανει».
    const siteSignins = new InMemorySiteSigninsRepository();
    await siteSignins.record(owner, { site: "nvidia.com", method: "GOOGLE", googleAccountEmail: "space_mailbox_1@gmail.com", outcome: "SUCCESS" }, "test");
    const notify = async () => ({ ok: true, display: "Sent the card", result: "ok" });
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], siteSignins, vault: { agent: { call: async () => ({ status: "LISTED", items: [] }) } },
      paneNotices: { notify } } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:r213", callId: "toolu_r213", traceId: "trace:r213" };
    const steps = ["Open https://learn.nvidia.com/login in Andy's browser", "Sign in with Google as space_mailbox_1@gmail.com"];
    const card = (checked: string[], triedStored?: string) => tools.execute("space_notify_operator", { room: "Freelance", pane: "Andy", title: "Andy needs you",
      items: [{ hands: "SIGN_IN", text: "Sign in to NVIDIA DLI", steps, ...(triedStored ? { triedStored } : {}) }], checked }, ctx);
    // Since R66 (5/11) a sign-in item meets the stored sign-in first, whatever `checked` says; R21-3's hold covers the other hands work (R60 below).
    expect(await card(["Andy's report: the course page asks to log in"])).toMatchObject({ ok: false, refused: true, display: "Space holds a sign-in for this site",
      result: expect.stringContaining("site sign-in record nvidia.com (GOOGLE, 1 successful). Have a pane sign in with it") });
    expect(await card(["Andy tried the stored Google sign-in: Google asks for the code on his phone"])).toMatchObject({ refused: true, display: "Space holds a sign-in for this site" });
    // The stored method failed, with its reason (triedStored): the card goes.
    expect((await card(["Andy's report: the course page asks to log in"], "Google sign-in as space_mailbox_1@gmail.com: Google asks for the code on his phone")).ok).toBe(true);
    // Done is no recommendation for a hands card, not even after 5 "Done" answers (operator 16/11 21:55 BKK: only they say it is done).
    const rows: Array<{ source: string; title: string; answer: string; at: string }> = [];
    const notices = createNousPaneNotices({ notifications: fixture().service, ledger: async () => rows });
    const ask = () => notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", checked: ["Andy's space_look: the billing page shows no linked account"],
      items: [{ hands: "SIGN_IN", text: "Set up Google billing", steps: ["Open https://console.cloud.google.com/billing as space_mailbox_1@gmail.com", "Link the Space project"], question: "Billing linked?", options: ["Done", "Not yet"], recommended: "Done" }] });
    expect(await ask()).toMatchObject({ ok: false, refused: true, display: '"Done" is no recommendation for a hands card', result: expect.stringContaining("Need links/steps") });
    // A Greek status too (\b saw no word edge after «Έγινε» before 14/11).
    expect(await notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", checked: ["Andy's space_look: the billing page shows no linked account"],
      items: [{ hands: "SIGN_IN", text: "Σύνδεσε το Google billing", steps: ["https://console.cloud.google.com/billing"], question: "Συνδέθηκε το billing;", options: ["Έγινε", "Όχι ακόμα"], recommended: "Έγινε" }] }))
      .toMatchObject({ ok: false, refused: true, display: '"Έγινε" is no recommendation for a hands card' });
    for (let index = 0; index < 5; index += 1) rows.push({ source: "NEEDS_YOU:NOUS", title: "Billing linked?", answer: "Done", at: new Date(Date.now() - index * 60_000 - 3 * 3_600_000).toISOString() });
    expect(await ask()).toMatchObject({ ok: false, refused: true, display: '"Done" is no recommendation for a hands card' });
  });

  it("R60 (cards 2-3/11): site work an agent can do is an agent's, the operator's own part waits for a signed-in page, and the extras speak the options' language", async () => {
    // Turing ×2, Lendorra «Βάλε agent», Reddit «νέος κωδικός»; Backblaze «μην με πηγαινεις σε μια σελιδα που δεν εχεις κανει login», PayPal tax data.
    const siteSignins = new InMemorySiteSigninsRepository();
    for (const site of ["turing.com", "reddit.com", "backblaze.com", "spaceapp.example"]) await siteSignins.record(owner, { site, method: "GOOGLE", googleAccountEmail: "info@example.invalid", outcome: "SUCCESS" }, "test");
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], siteSignins, vault: { agent: { call: async () => ({ status: "LISTED", items: [] }) } },
      paneNotices: { notify } } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:r60", callId: "toolu_r60", traceId: "trace:r60" };
    const card = (text: string, checked: string[], steps = ["Open https://www.turing.com/dashboard", "Do it"], extra: Record<string, unknown> = {}) => tools.execute("space_notify_operator", { room: "Freelance", pane: "Andy", title: "Andy needs you",
      items: [{ hands: "SIGN_IN", text, ...(steps.length ? { steps } : {}), ...extra }], checked }, ctx);
    expect(await card("Turing: 3 tests by 22:05 on turing.com", ["Andy's report: three tests wait"])).toMatchObject({ ok: false, refused: true,
      result: expect.stringContaining("an agent can do this (rule 4d47dcab): Space signed in to turing.com before") });
    expect(await card("Reddit: νέος κωδικός στο reddit.com", ["Andy's report: reset mail arrived"])).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("rule 4d47dcab") });
    const backblaze = (checked: string[]) => card("Backblaze: add the card on backblaze.com billing so the backup starts", checked);
    expect(await backblaze(["the Vault has no card"])).toMatchObject({ ok: false, refused: true,
      result: expect.stringContaining("only the operator does this part, on a page an agent already signed in to") });
    // R83-1 (b094f6c3eb, 8/11): a card form ask also names the amount verified on the open page.
    const ready = ["Cody signed in to backblaze.com, the billing page is open at the card field", "Total verified on the open page: $6/month"];
    // 13/11 Cartesia: a card entry is never a list of steps, even at the card field.
    expect(await card("Backblaze: add the card on backblaze.com billing so the backup starts", ready, undefined,
      { hands: "PAYMENT", payment: { amount: 6, currency: "USD", payee: "Backblaze", at: "CARD_FORM" } })).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("never a list of steps") });
    expect((await card("Backblaze: add the card on backblaze.com billing so the backup starts", ready, [])).ok).toBe(true);
    // 13/11: root work (sudo, systemctl) is the operator's: no agent has sudo, wherever Space signed in.
    const root = (steps: string[]) => tools.execute("space_notify_operator", { room: "Freelance", pane: "Andy", title: "Andy needs you", checked: ["Andy's report: the agent is built"],
      items: [{ hands: "SIGN_IN", text: "Space backup agent on the host: upload the key and enable the service", steps: ["Open http://127.0.0.1:4911/settings/backup", ...steps] }] }, ctx);
    expect((await root(["sudo install -m 755 space-backup /usr/local/bin", "sudo systemctl enable --now space-backup"])).ok).toBe(true);
    expect(notify).toHaveBeenCalledTimes(2);

    // 1/11 X Premium: "Failed" recommended; 1/11 Twitch 2FA: Greek options got "Failed" and "Need links/steps".
    const f = fixture();
    const twitch = (options: string[], recommended: string) => f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Twitch 2FA",
      items: [{ text: "Turn on Twitch 2FA", steps: ["Open https://www.twitch.tv/settings/security", "Turn on 2FA"], question: "Twitch 2FA;", options, recommended }] });
    expect(await twitch(["Updated the card", "Failed"], "Failed")).toMatchObject({ ok: false, refused: true, display: '"Failed" is no recommendation' });
    expect((await twitch(["Πάω τώρα", "Παράλειψε το hackathon"], "Πάω τώρα")).ok).toBe(true);
    expect((await f.service.list(owner, { status: "ALL", limit: 5 }))[0]!.payload.ask).toMatchObject({ options: ["Πάω τώρα", "Παράλειψε το hackathon", "Απέτυχε", "Χρειάζομαι link/βήματα"] });
    // Φ1.3 (6): an extra counts as there only by its exact label; "Θέλω βοήθεια" is not read as "Χρειάζομαι link/βήματα".
    expect((await twitch(["Πάω τώρα", "Απέτυχε", "Θέλω βοήθεια"], "Πάω τώρα")).ok).toBe(true);
    expect((await f.service.list(owner, { status: "ALL", limit: 5 }))[0]!.payload.ask).toMatchObject({ options: ["Πάω τώρα", "Απέτυχε", "Θέλω βοήθεια", "Χρειάζομαι link/βήματα"] });
  });

  it("slice 23 (15/11, pane:P0SdxtiCR4wU with no room): a pane one room holds names its room; one no room holds is a hold that says so", async () => {
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], vault: { agent: { call: async () => ({ status: "LISTED", items: [] }) } },
      paneNotices: { notify } } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:noroom", callId: "toolu_noroom", traceId: "trace:noroom" };
    const card = (ref: string) => tools.execute("space_notify_operator", { pane: ref, title: "Needs you", checked: ["Andy's report: the proposal waits for approval"],
      items: [{ hands: "SIGN_IN", text: "Solve the CAPTCHA at https://www.upwork.com/nx/proposals" }] }, ctx);
    expect(await card(andy.id)).toMatchObject({ ok: true });
    expect(notify).toHaveBeenCalledWith(owner, expect.objectContaining({ id: room.id }), expect.objectContaining({ id: andy.id }), expect.anything());
    expect(await card("pane:P0SdxtiCR4wU")).toMatchObject({ ok: false, refused: true, result: expect.stringMatching(/^No room of yours holds pane:P0SdxtiCR4wU: /) });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("2/11 (Twitch 2FA, PayPal SMS cards whose codes also come by mail): a code card for a site whose mail reaches a connected mailbox is an agent's", async () => {
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const mailContext = vi.fn(async (_owner: string, _refs: unknown, sites: string[]) => sites.includes("twitch.tv") ? ['Mail from twitch.tv in 30 days: space_mailbox_2@gmail.com: 3 threads'] : []);
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], vault: { agent: { call: async () => ({ status: "LISTED", items: [] }) } },
      paneNotices: { notify }, mailContext } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:mailcode", callId: "toolu_mailcode", traceId: "trace:mailcode" };
    const card = (text: string, checked: string[]) => tools.execute("space_notify_operator", { room: "Freelance", pane: "Andy", title: "Andy needs you", items: [{ hands: "CODE", text, code: true }], checked }, ctx);
    expect(await card("Twitch asks for the 2FA code to sign in at https://www.twitch.tv/login", ["Andy's report: the sign-in asks for a code"])).toMatchObject({ ok: false, refused: true,
      result: expect.stringContaining("read the code with space_mail_search / space_mail_read") });
    expect(notify).not.toHaveBeenCalled();
    // Nous read the mailbox and the code is not there, or the site never mails: the card goes up.
    expect((await card("Twitch asks for the 2FA code to sign in at https://www.twitch.tv/login", ["space_mailbox_2@gmail.com inbox: no Twitch code mail in 10 minutes, Twitch sends it by SMS only"])).ok).toBe(true);
    expect((await card("Bank asks for the SMS code at https://ebanking.example-bank.gr", ["Andy's report: the bank asks for the code"])).ok).toBe(true);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("14/11 21:25 BKK (oll4.com/admin TOTP setup QR into the Vault UI, held 3 times): a setup item is no code, and ruleDiffers leaves the mail-code rule", async () => {
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const mailContext = vi.fn(async () => ['Mail from oll4.com in 30 days: space_mailbox_2@gmail.com: 13+ threads']);
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], vault: { agent: { call: async () => ({ status: "LISTED", items: [] }) } },
      paneNotices: { notify }, mailContext } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:totpsetup", callId: "toolu_totpsetup", traceId: "trace:totpsetup" };
    const card = (item: Record<string, unknown>) => tools.execute("space_notify_operator", { room: "Freelance", pane: "Andy", title: "Andy needs you", items: [{ hands: "SIGN_IN", ...item }],
      checked: ["Vault: oll4.com admin login, no authenticator key yet"] }, ctx);
    const setup = await card({ text: "Στο oll4.com/admin δώσε το QR στο Vault (στοιχείο «oll4.com admin» → Authenticator key → Read a setup QR image)",
      question: "Πέρασες το QR του oll4.com/admin στο Vault και ενεργοποιήθηκε η 2FA;" });
    expect(setup.result).toBe("ok");
    const code = { text: "oll4.com asks for the 2FA code at https://oll4.com/admin" };
    expect(await card(code)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("connected mailbox") });
    expect((await card({ ...code, ruleDiffers: "oll4.com/admin sends no code by mail: the code comes from the authenticator only" })).ok).toBe(true);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("Vault Authenticator (plan clipboard:3aH7Gpr9F-yJ): a code card for a site whose Vault login holds the authenticator key is the pane's", async () => {
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const call = vi.fn(async ({ body }: { body: { site?: string } }) => ({ status: "LISTED",
      items: body.site === "github.com" ? [{ handle: "vault_item:gh", label: "GitHub", origins: ["https://github.com"], fields: ["USERNAME", "PASSWORD", "OTP"] }] : [] }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], vault: { agent: { call } }, paneNotices: { notify } } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:totp", callId: "toolu_totp", traceId: "trace:totp" };
    const card = (text: string, checked: string[]) => tools.execute("space_notify_operator", { room: "Freelance", pane: "Andy", title: "Andy needs you", items: [{ hands: "CODE", text, code: true }], checked }, ctx);
    expect(await card("GitHub asks for the 2FA code at https://github.com/sessions/two-factor", ["Andy's report: the sign-in asks for a code"])).toMatchObject({ ok: false, refused: true,
      result: expect.stringContaining("space_vault_request_totp_fill") });
    expect(notify).not.toHaveBeenCalled();
    // The fill failed and says why, or the site's login has no key: the card goes up.
    expect((await card("GitHub asks for the 2FA code at https://github.com/sessions/two-factor", ["space_vault_request_totp_fill: BLOCKED FIELD_NOT_FOUND"])).ok).toBe(true);
    expect((await card("Bank asks for the SMS code at https://ebanking.example-bank.gr", ["Andy's report: the bank asks for the code"])).ok).toBe(true);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("4/11 REVIEW: an item recommending Done or Yes needs a checked line about the same thing, and the hold names the hit rate", async () => {
    // 3/11: 3 cards answered against "Done"/"Yes" (0.2.13 was not in Updates, the Authenticator account, a Hetzner payment).
    const rows = [{ source: "NEEDS_YOU:NOUS", title: "Installed?", predicted: "Done", answer: "Not there", match: false, at: new Date().toISOString(), ref: null },
      { source: "NEEDS_YOU:NOUS", title: "Saved?", predicted: "Yes", answer: "Yes", match: true, at: new Date().toISOString(), ref: null },
      { source: "NEEDS_YOU:NOUS", title: "Which?", predicted: "Later", answer: "Now", match: false, at: new Date().toISOString(), ref: null }];
    const notices = createNousPaneNotices({ notifications: fixture().service, ledger: async () => rows as never });
    const ask = (checked: string[]) => notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Update", checked,
      items: [{ hands: "SIGN_IN", text: "SpaceApp 0.2.13 waits for the phones", question: "Send 0.2.13 to the phones?", about: ABOUT, options: ["Yes", "No"], recommended: "Yes" }] });
    expect(await ask(["Andy's report: the release built"])).toMatchObject({ ok: false, refused: true, display: "Show what proves it first",
      result: '"Send 0.2.13 to the phones?" recommends "Yes": add to `checked` the source that shows its prerequisite and what it showed, naming the same thing '
        + '(e.g. "app Updates: lists 0.2.13"), then raise the card. Your cards recommending Done or Yes went as recommended 1 of 2 times in 90 days. Nothing raised.' });
    expect((await ask(["The app's Updates page: lists 0.2.13"])).ok).toBe(true);
    // R74 (4/11 Equatoria: «Το έκανα» recommended with nothing checked): the same in Greek.
    const greek = await notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Equatoria", checked: ["Andy's report: invite mail arrived"],
      items: [{ hands: "SIGN_IN", text: "Equatoria WeCP assessments", question: "Έκανες τα τεστ WeCP του Equatoria από τον υπολογιστή σου;", about: ABOUT, options: ["Το έκανα", "Όχι ακόμα"], recommended: "Το έκανα" }] });
    expect(greek).toMatchObject({ ok: false, refused: true, display: "Show what proves it first" });
  });

  it("R24-2 (cards 31 of 60 in 7 days): a card asking whether a card or billing setting is saved waits until a pane looked at the billing page", async () => {
    // 30-31/10: 6 of 8 such cards missed («I added payment methods, don't know what else you want», «check and tell me the exact problem»).
    let at = Date.parse("2026-11-01T08:00:00.000Z");
    const notices = createNousPaneNotices({ notifications: fixture().service, now: () => at });
    const ask = (checked: string[], question = "Card shows (masked) on Backblaze billing?") => notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", checked,
      items: [{ hands: "SIGN_IN", text: "Add the company card on Backblaze", steps: ["Open https://secure.backblaze.com/billing.htm", "Add the card ending 4242"], question, about: ABOUT, options: ["Card added", "Could not"], recommended: "Card added" }] });
    expect(await ask(["Andy's report: the charge waits"])).toMatchObject({ ok: false, refused: true, display: "Look at the billing page first",
      result: expect.stringContaining("have the pane look at it (space_look, browser content)") });
    // What the page showed raises it at once; the same question again within the hour is Nous's call and goes through.
    expect((await ask(["Andy's space_look: the Backblaze billing page shows no card"], "Card saved in Backblaze?")).ok).toBe(true);
    expect((await ask(["Andy's report: the Backblaze charge waits"])).ok).toBe(true);
    at += 2 * 3_600_000;
    expect((await ask(["Andy's report: still waiting"])).ok).toBe(false);
    // Other cards are untouched, and an operator rule never recommends the options Space adds to a hands card.
    expect((await notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", checked: ["Mercor mail of 27/10: the offer waits"],
      items: [{ hands: "SIGN_IN", text: "Mercor offer", question: "Accepted the Mercor Generalist offer?", about: ABOUT, options: ["Accepted", "Not for me"], recommended: "Accepted" }] })).ok).toBe(true);
    expect(ruleRecommendation({ question: "X Premium payment failed: what did you do?", options: ["Updated the card", "Let it lapse", "Failed", "Need links/steps"] },
      [{ id: "mem:x", title: "X Premium payment", body: "When an X Premium payment failed, the copilot reports it." }])).toBeNull();
  });

  it("R23-3 (operator «Θέλω να τα δω όλα αυτά»): a card naming an artifact that does not open for the owner is refused; one that opens is raised with it", async () => {
    const f = fixture();
    const notices = createNousPaneNotices({ notifications: f.service, artifactOpens: async (_owner, id) => id === "artifact:icon00001" });
    const card = (option: string) => notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", checked: ["Design pane: two icons delivered"],
      items: [{ hands: "SIGN_IN", text: "Pick the app icon", question: "Which icon?", about: ABOUT, options: [option, "Keep the old one"], recommended: option }] });
    expect(await card("New artifact:nope00001")).toMatchObject({ ok: false, refused: true, display: "A named artifact does not open",
      result: expect.stringContaining("artifact:nope00001 is no artifact of your rooms") });
    expect(await f.service.list(owner, { status: "ALL", limit: 50 })).toHaveLength(0);
    expect((await card("New artifact:icon00001")).ok).toBe(true);
    const [raised] = await f.service.list(owner, { status: "ALL", limit: 50 });
    expect(raised!.payload.ask).toMatchObject({ options: expect.arrayContaining(["New artifact:icon00001"]) });
  });

  it("refuses a Nous card asking now or later by day, and asks it in quiet hours (2026-10-30 REVIEW: R16-3 for Nous's own cards)", async () => {
    const { service } = fixture();
    let quiet = false;
    const notices = createNousPaneNotices({ notifications: service, quiet: async () => quiet });
    const ask = () => notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", checked: ["Andy's report: the sign-in waits"],
      items: [{ hands: "SIGN_IN", text: "Upwork sign-in.", question: "Hand over the Upwork sign-in now or tomorrow?", options: ["Now, one by one", "Tomorrow morning"], recommended: "Now, one by one", steps: ["Open https://www.upwork.com/ab/account-security/login in Andy's browser", "Enter the 6-digit code from Google Authenticator (space_mailbox_1@gmail.com)"] }] });
    expect(await ask()).toMatchObject({ ok: false, refused: true, display: "Asked when, by day", result: expect.stringContaining("Nothing raised. Do not call it again with this question") });
    expect(await service.list(owner, { status: "OPEN", limit: 5 })).toEqual([]);
    quiet = true;
    expect(await ask()).toMatchObject({ ok: true });
  });

  it("gives a card with options and no recommended one the operator's usual answer to its kind, 5 or more answers at 80 % (R16-9)", async () => {
    // 29/10: 15 of 32 card and rail answers carried no prediction (Mail NEEDS_USER «I handled it / Ignore it», unvouched reviews, questions).
    const row = (answer: string) => ({ source: "NEEDS_YOU:MAIL_COPILOT", kind: "MAIL_COPILOT:NEEDS_USER", answer });
    const rows = [row("Ignore it"), row("Ignore it"), row("Ignore it: spam"), row("I handled it"), row("Ignore it")];
    const repository = new InMemorySpaceNotificationsRepository(undefined, true);
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => false, raised: () => {}, recommend: async (card) => baseRateRecommendation(rows, card) } });
    const card = (dedupeKey: string) => service.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION",
      title: "Mail Copilot needs you", body: "A refund mail from MOBILE BUZZ.", link: {}, dedupeKey, telegram: null,
      payload: { ask: { question: "What should Mail Copilot do with this mail?", options: ["I handled it", "Ignore it"], answer: { kind: "MAIL_FIX" } } } });
    const raised = await card("mail-copilot:mailevt:buzz00001");
    expect(raised.payload).toMatchObject({ ask: { recommended: "Ignore it" }, baseRate: { option: "Ignore it", answers: 5 }, recommendedBy: [{ option: "Ignore it", answers: 5 }] });
    expect(raised.body).toContain('Recommended "Ignore it" by your last 5 answers.');
    // Daily Nous errors 18/12 (Dana's «probe» review): a review card never takes the broad base rate; its own kind's approval rate learns.
    const reviews = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(undefined, true), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => false, raised: () => {}, recommend: async () => ({ option: "Approve", answers: 37 }) } });
    const reviewed = await reviews.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION",
      title: "\"probe\"", body: "Review: probe sender only", link: {}, dedupeKey: "mail-copilot:mailrev:probe0001", telegram: null,
      payload: { ask: { question: "Review: probe sender only", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:probe0001" } } } });
    expect(reviewed.payload.baseRate).toBeUndefined();
    expect(reviewed.body).not.toContain("by your last");
    // Fewer than 5 answers, or no option at 80 %: no recommendation.
    expect(baseRateRecommendation(rows.slice(0, 4), { source: "MAIL_COPILOT", kind: "NEEDS_USER", options: ["I handled it", "Ignore it"] })).toBeNull();
    expect(baseRateRecommendation([...rows, row("I handled it")], { source: "MAIL_COPILOT", kind: "NEEDS_USER", options: ["I handled it", "Ignore it"] })).toBeNull();
    expect(baseRateRecommendation(rows, { source: "FREELANCE_COPILOT", kind: "NEEDS_USER", options: ["I handled it", "Ignore it"] })).toBeNull();
    // Goal 7365014c (ledger 21-26/11): typed orders to act count against "Ignore it"; "Ignore it: <note>" stays that option.
    const mailOptions = { source: "MAIL_COPILOT", kind: "NEEDS_USER", options: ["I handled it", "Ignore it"] };
    const typed = ["κανε επιβεβαιωση!!", "συνεχισε την διαδικασία!! δεν καταλαβαινω τι με ρωτας!!", "κανε οσα ζητησε η google!!!", "κανονισε ραντεβου τι με ρωτας? οτι κανεις παντα για τετοια θεματα!!"];
    const week = [...Array.from({ length: 6 }, () => row("Ignore it")), row("Ignore it: ελενξε το προβλημα και ενημερωσε με!!!")];
    expect(baseRateRecommendation(week, mailOptions)).toEqual({ option: "Ignore it", answers: 7 });
    expect(baseRateRecommendation([...week, ...typed.map(row)], mailOptions)).toBeNull();
    // Operator 16/11 21:55 BKK («δεν ειπα ποτε done»): a completion is never predicted, however often it was the answer.
    const done = Array.from({ length: 6 }, () => ({ source: "NEEDS_YOU:NOUS", kind: "NOUS:QUESTION", answer: "Done" }));
    expect(baseRateRecommendation(done, { source: "NOUS", kind: "QUESTION", options: ["Done", "Go now"] })).toBeNull();
    expect(baseRateRecommendation(done.map((row) => ({ ...row, answer: "Signed in" })), { source: "NOUS", kind: "QUESTION", options: ["Signed in", "Go now"] })).toBeNull();
  });

  it("23/11 REVIEW (Village Global, Moonstone): another producer's pick against the operator's rule takes the option that follows it", async () => {
    const rules = [{ id: "space_memory:763c4398", title: "Operator rule: predictions for disputed third-party money claims and third-party forms",
      body: "DISPUTED MONEY CLAIM BY A THIRD PARTY: predict and recommend **reject the deductions and insist on the full amount and the evidence**. "
        + "THIRD-PARTY FORM ASKING FOR HIS OWN BUSINESS NUMBERS (burn, runway, revenue): predict he states the status without a figure ('pre-revenue, founder-funded, no number')." }];
    const village = ["Γράψε: pre-revenue, founder-funded, δεν δίνω αριθμό", "Θα σου πω το μηνιαίο ποσό και τους μήνες runway", "Παράλειψε το Village Global"];
    const form = "Kate needs you\nVillage Global Velocity form: only the required 'Monthly burn and runway' is missing (Azure cloud burn €24.23/ημέρα).\nΤι να γράψω στο υποχρεωτικό «Monthly burn and runway» της αίτησης Village Global;";
    expect(principlePick(village[1]!, form, village, rules)).toMatchObject({ option: village[0], principle: "state the status without a figure on a third party's form", rule: { id: "space_memory:763c4398" } });
    expect(principlePick(village[0]!, form, village, rules)).toBeNull();
    expect([principleAgainst(village[1]!, form), principleAgainst("Ignore it", "A refund mail from MOBILE BUZZ.")]).toEqual([true, false]);
    expect(principlePick("I'll tell you the monthly burn", form, ["Write: pre-revenue", "I'll tell you the monthly burn"], rules)).toMatchObject({ option: "Write: pre-revenue" });
    expect(principlePick("I'll tell you the date", "Conference talk on 3 December", ["Write: pre-revenue", "I'll tell you the date"], rules)).toBeNull();
    expect(principlePick(village[1]!, form, village, [{ id: "space_memory:x", title: "Mail", body: "Archive what is done." }])).toBeNull();
    // Moonstone: the cash option follows no rule; the one that rejects the deductions is picked.
    const moonstone = ["Μεταφορά σε τράπεζα, με ρητή επιφύλαξη (όχι αποδοχή εκκαθάρισης)", "Μετρητά στο κτίριο, με ρητή επιφύλαξη", "Απόρριψη των κρατήσεων, επιμονή στα 12.000 και στο CCTV", "Καμία απάντηση ακόμα"];
    expect(principlePick(moonstone[0]!, "Τι απαντάμε στο Moonstone για την επιστροφή 6.313 THB;", moonstone, rules)).toMatchObject({ option: moonstone[2] });
    // On the card: an agent's pick is replaced and the body says by which rule; Nous's own cards are left to its tools' hold.
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(undefined, true), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => false, raised: () => {}, recommend: async () => null, principlePick: async (card) => principlePick(card.recommended, card.context, card.options, rules) } });
    const raise = (source: "AGENT" | "NOUS", dedupeKey: string) => service.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source, kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Kate needs you", body: "Village Global Velocity form: only the required 'Monthly burn and runway' is missing.", link: {}, dedupeKey, telegram: null,
      payload: { ask: { question: "Τι να γράψω στο υποχρεωτικό «Monthly burn and runway» της αίτησης Village Global;", options: village, recommended: village[1], answer: { kind: "PANE" } } } });
    const agent = await raise("AGENT", "agent:village:1");
    expect(agent.payload.ask).toMatchObject({ recommended: village[0] });
    expect(agent.body).toContain(`Recommended "${village[0]}" by your rule [space_memory:763c4398]`);
    expect(agent.payload.recommendedBy).toMatchObject([{ option: village[0], id: "space_memory:763c4398" }]);
    expect((await raise("NOUS", "nous:village:1")).payload.ask).toMatchObject({ recommended: village[1] });
  });

  it("recommends the first option, logged and never an Always answer, when neither the producer nor the base rate does (audit §4 item 8)", async () => {
    const warned: unknown[] = [];
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(undefined, true), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      log: { warn: (fields: unknown) => warned.push(fields) } as never, nous: { held: async () => false, raised: () => {}, recommend: async () => null } });
    const raised = await service.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source: "MARKETING_COPILOT", kind: "CAMPAIGN_PROPOSED", severity: "ATTENTION",
      title: "Marketing Copilot proposes a campaign", body: "Launch week.", link: {}, dedupeKey: "marketing:campaign:c1", telegram: null,
      payload: { ask: { question: "Approve the campaign?", options: ["Approve", "Decline"], answer: { kind: "NOUS" } } } });
    // Operator 19-20/12 (title kept by the test lock): no default any more; a card recommends only what its producer or the operator's answers do.
    expect(raised.payload.ask).not.toHaveProperty("recommended");
    expect(raised.payload).not.toHaveProperty("recommendedDefault");
    expect(warned).toEqual([]);
    const ask = (options: string[], key: string) => service.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Andy needs you", body: `Card ${key}: ${options.join(" or ")}.`, link: {}, dedupeKey: key, telegram: null, payload: { ask: { question: "Ready?", options, answer: { kind: "NOUS" } } } });
    expect((await ask(["Done", "Later today", "Go now"], "agent:ask:1")).payload.ask).not.toHaveProperty("recommended");
    expect((await ask(["Done", "Need links/steps"], "agent:ask:2")).payload.ask).not.toHaveProperty("recommended");
    // A producer's own "Done" is never stored by "Always answer like this" either (ebdb06cc was ACKED 27 s after its raise, 16/11).
    expect(needsYouAnswerKind({ ...raised, payload: { ...raised.payload, recommendedDefault: undefined, ask: { ...(raised.payload.ask as object), options: ["Done", "Not now"], recommended: "Done" } } })).toBeNull();
    expect(needsYouAnswerKind({ ...raised, payload: { ...raised.payload, ask: { ...(raised.payload.ask as object), recommended: "Approve" } } })).not.toBeNull();
  });

  it("reaches the operator at once even while Nous holds other notifications, and resolves the cards of closed panes", async () => {
    const f = fixture(true);
    await f.notices.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Upwork needs you", items: [{ text: "Pass the check" }] });
    await f.notices.notify(owner, room, null, { room: "Freelance", title: "A document", items: [{ text: "Get it" }] });
    expect(f.repository.telegram).toHaveLength(2);
    expect(await f.notices.reconcile(owner, new Set([bob.id]))).toBe(1);
    expect((await f.service.list(owner, { status: "OPEN", limit: 50 })).map((item) => item.dedupeKey)).toEqual(["nous:general"]);
  });

  it("is a Nous tool that reaches only the owner's rooms and panes", async () => {
    const f = fixture();
    const tools = createNousTools({ paneNotices: f.notices, rooms: async (who: string) => who === owner ? [room] : [], listPanes: async () => [andy, bob] } as unknown as NousToolDeps);
    const ctx = { owner, turnId: "nous_turn:n1", callId: "toolu_n", traceId: "trace:n" };
    const checked = ["Vault: no Upwork login", "pane reports: Andy waits on a CAPTCHA since 10:02"];
    // Ask last (goal ee5a573e): a card without what Nous checked first is refused with the rule.
    const unchecked = await tools.execute("space_notify_operator", { room: "freelance", pane: "andy", title: "Upwork needs you", items: [{ hands: "SIGN_IN", text: "Pass the CAPTCHA at https://www.upwork.com/login" }] }, ctx);
    expect(unchecked).toMatchObject({ ok: false, result: expect.stringContaining("checked: Ask last (operator goal ee5a573e") });
    expect(await tools.execute("space_notify_operator", { room: "freelance", pane: "andy", title: "Upwork needs you", items: [{ hands: "SIGN_IN", text: "Pass the CAPTCHA at https://www.upwork.com/login", about: ABOUT }], checked }, ctx))
      .toMatchObject({ ok: true, result: expect.stringMatching(/^Notification notification:/) });
    const card = (await f.service.list(owner, { status: "OPEN", limit: 10 }))[0]!;
    expect(card.body).toBe(`• ${ABOUT}\n  Pass the CAPTCHA at https://www.upwork.com/login\n\nChecked first:\n• Vault: no Upwork login\n• pane reports: Andy waits on a CAPTCHA since 10:02`);
    expect(card.payload.checked).toEqual(checked);
    // Other wording of what was checked is no new list: no second alert.
    expect((await tools.execute("space_notify_operator", { room: "Freelance", pane: "Andy", title: "Upwork needs you", items: [{ hands: "SIGN_IN", text: "Pass the CAPTCHA at https://www.upwork.com/login", about: ABOUT }], checked: ["Vault: nothing"] }, ctx)).result).toContain("Unchanged");
    expect((await tools.execute("space_notify_operator", { room: "Freelance", pane: "Zed", title: "x", items: [{ hands: "SIGN_IN", text: "y" }] }, ctx)).ok).toBe(false);
    // Queue item 36: a card without a pane (nous:general) never reached Needs you or a banner; it is refused, with the tool that fits.
    const general = await tools.execute("space_notify_operator", { room: "Freelance", title: "Send the invoice PDF", items: [{ hands: "SIGN_IN", text: "Download it" }], checked }, ctx);
    expect(general).toMatchObject({ ok: false, result: expect.stringContaining("space_ask_operator") });
    expect((await f.service.list(owner, { status: "ALL", limit: 50 })).some((item) => item.dedupeKey === "nous:general")).toBe(false);
    expect((await tools.execute("space_notify_operator", { room: "Freelance", title: "x".repeat(81), items: [{ hands: "SIGN_IN", text: "y" }] }, ctx)).ok).toBe(false);
    expect((await tools.execute("space_notify_operator", { room: "Freelance", title: "x", items: [] }, ctx)).ok).toBe(false);
    expect((await tools.execute("space_notify_operator", { room: "Freelance", pane: "Andy", title: "x", items: [{ hands: "SIGN_IN", text: "y" }] }, { ...ctx, owner: "user:other" })).ok).toBe(false);
  });
});

describe("Copilot questions go to Nous first (Ask Last step 7, 2026-10-27)", () => {
  function questions(start = Date.parse("2026-10-27T15:00:00.000Z")) {
    let at = start;
    let holds = true;
    const raised: string[] = [];
    const repository = new InMemorySpaceNotificationsRepository(() => new Date(at).toISOString(), true);
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never, now: () => new Date(at).toISOString(),
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date(at).toISOString() }),
      nous: { held: async () => false, raised: (item) => raised.push(item.id), holdsCopilotQuestions: async () => holds } });
    const ask = (key: string, extra: Partial<Parameters<typeof service.raise>[0]> = {}) => service.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id,
      source: "JOB_COPILOT", kind: "QUESTION", severity: "ATTENTION", title: "Job Copilot needs you", body: "Your Jakarta postal code?", link: {}, dedupeKey: key, telegram: null, ...extra,
      // 12/12 (stage 6): these cards say what they are about and why, so their hold carries no "brief incomplete" reason (needs-you-nous-first.test.ts holds that case).
      payload: { what: "A test matter the operator has met before", why: "Only the operator knows this test answer", ...extra.payload } });
    const needsYou = async () => (await service.list(owner, { status: "NEEDS_YOU", limit: 50 })).map((item) => item.id);
    return { repository, service, notices: createNousPaneNotices({ notifications: service }), ask, needsYou, raised,
      tick: (ms: number) => { at += ms; }, now: () => at, setHolds: (value: boolean) => { holds = value; } };
  }

  it("holds a new copilot question out of Needs you, Telegram and push for Nous; a Nous card naming it is its one surface and ends it (R16-8)", async () => {
    const f = questions();
    const question = await f.ask("job-apply:question:jobq:s0O3NpRylU1i");
    expect(question.payload.heldForNous).toEqual({ until: "2026-10-27T16:00:00.000Z" });
    expect(f.raised).toEqual([question.id]);
    expect(f.repository.telegram).toEqual([]);
    expect(await f.needsYou()).toEqual([]);
    // R16-8 (19:11 BKK: the MOBILE BUZZ refund reached the operator twice): the Nous card whose item names the question is the only surface;
    // the question stays held, past its hour too, and ends when the card is answered.
    await f.notices.notify(owner, room, andy, { room: room.name, pane: "Andy", title: "Job Copilot asks", items: [{ hands: "SIGN_IN", text: "Your Jakarta postal code?", ref: question.id }],
      checked: ["Space Memory and copilot memories: no postal code"] });
    const nousCard = (await f.service.list(owner, { status: "OPEN", source: "NOUS", limit: 5 }))[0]!;
    expect(nousCard.body).toBe("• A test item the operator has met before\n  Your Jakarta postal code?\n\nChecked first:\n• Space Memory and copilot memories: no postal code\n• It answers the Job Copilot's question");
    expect((await f.service.get(owner, question.id))!.payload.heldForNous).toMatchObject({ card: nousCard.id });
    expect(await f.needsYou()).toEqual([nousCard.id]);
    const sweep = () => sweepCopilotQuestions({ notifications: f.service, sources: ["JOB_COPILOT"], holds: async () => true, now: f.now, missingSince: new Map(),
      openItemIds: async () => new Set(["jobq:s0O3NpRylU1i"]), paneKept: async () => true });
    f.tick(2 * 60 * 60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 0 });
    await f.service.setStatus(owner, nousCard.id, "ACKED");
    expect(await sweep()).toEqual({ resolved: 1, released: 0 });
    expect((await f.service.get(owner, question.id))!).toMatchObject({ status: "RESOLVED", payload: { resolvedBy: "Space", resolvedReason: `Nous asked it on its own card (${nousCard.id}), which was answered` } });
    // Off: today's behaviour, nothing held.
    f.setHolds(false);
    expect((await f.ask("job-apply:question:jobq:second0001")).payload.heldForNous).toBeUndefined();
  });

  it("operator 13/11 07:12 BKK (plan clipboard:T2uboz26Oh3q S2): a card naming no pane that answers a held card takes that card's room, pane and page", async () => {
    const f = questions();
    const question = await f.ask("job-apply:question:jobq:relayPane001", { link: { roomId: room.id, paneId: andy.id, target: "tab:page-apply" } });
    await f.notices.notify(owner, room, null, { room: room.name, title: "Job Copilot asks", items: [{ text: "Your Jakarta postal code?", ref: question.id }] });
    const relay = (await f.service.list(owner, { status: "OPEN", source: "NOUS", limit: 5 }))[0]!;
    expect([relay.roomId, relay.paneId, relay.link, relay.dedupeKey]).toEqual([room.id, andy.id, { roomId: room.id, paneId: andy.id, target: "tab:page-apply" }, `nous:pane:${andy.id}`]);
    // A card naming no pane that answers no held card stays the general card.
    await f.notices.notify(owner, room, null, { room: room.name, title: "Send the invoice PDF", items: [{ text: "Download it from the bank" }] });
    expect((await f.service.list(owner, { status: "OPEN", source: "NOUS", limit: 5 })).find((item) => item.title === "Send the invoice PDF")).toMatchObject({ paneId: null, dedupeKey: "nous:general" });
  });

  it("holds a Mail Copilot NEEDS_USER card for Nous too, never resolves it for a missing rail item, and releases it after its hour (queue item 32)", async () => {
    const f = questions();
    const card = await f.ask("mail-copilot:mailevt:sign00001", { source: "MAIL_COPILOT", kind: "NEEDS_USER", title: "Mail Copilot needs you (Mail)", body: "Only you can sign this form." });
    expect(card.payload.heldForNous).toEqual({ until: "2026-10-27T16:00:00.000Z" });
    expect(await f.needsYou()).toEqual([]);
    const missingSince = new Map<string, number>();
    const sweep = () => sweepCopilotQuestions({ notifications: f.service, sources: ["MAIL_COPILOT"], holds: async () => true, now: f.now, missingSince,
      openItemIds: async () => new Set<string>(), paneKept: async () => true });
    // No rail item names it (the Mail service resolves it when the thread is settled): minutes pass, it stays held.
    for (let minute = 0; minute < 3; minute += 1) { expect(await sweep()).toEqual({ resolved: 0, released: 0 }); f.tick(60_000); }
    f.tick(60 * 60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 1 });
    expect(await f.needsYou()).toContain(card.id);
    // Sign-in and handoff kinds of other sources are never held.
    expect((await f.ask("job-apply:signin:pane1", { kind: "SIGN_IN_NEEDED" })).payload.heldForNous).toBeUndefined();
  });

  it("lets a held question whose hour ran out reach the operator only after two Nous turns showed it, waking Nous again meanwhile (plan clipboard:7L5KyWp3kQsP step 1)", async () => {
    // 1/11 17:10 UTC: jobq:Tcoa0D_0Vp3t reached one INBOX turn that ended NOTHING_NEW, then sat 9.5 h in Needs you while Job memory held the answer.
    const f = questions();
    const question = await f.ask("job-apply:question:jobq:Tcoa0D_0Vp3t", { body: "Type the one-time SMS code sent to your phone" });
    let shown = 0;
    const rewake = vi.fn(async () => {});
    const sweep = () => sweepCopilotQuestions({ notifications: f.service, sources: ["JOB_COPILOT"], holds: async () => true, now: f.now, missingSince: new Map(),
      openItemIds: async () => new Set(["jobq:Tcoa0D_0Vp3t"]), paneKept: async () => true, shown: () => shown, rewake, needsHands: heldNeedsHands });
    // Within its hour nothing moves.
    expect(await sweep()).toEqual({ resolved: 0, released: 0 });
    f.tick(61 * 60_000);
    // Its hour ran out after one turn: Nous is woken again, the operator not yet.
    shown = 1;
    expect(await sweep()).toEqual({ resolved: 0, released: 0, rewoken: 1 });
    expect(rewake).toHaveBeenCalledWith(expect.objectContaining({ id: question.id }));
    expect((await f.service.get(owner, question.id))!.payload.heldForNous).toEqual({ hourEnded: "2026-10-27T16:00:00.000Z", until: "2026-10-27T16:11:00.000Z" });
    expect(await f.needsYou()).toEqual([]);
    // Within the longer hold nothing moves; once it ends after a second turn showed the card, it goes to the operator.
    shown = 2;
    expect(await sweep()).toEqual({ resolved: 0, released: 0 });
    f.tick(11 * 60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 1 });
    expect(await f.needsYou()).toEqual([question.id]);
    // Step 5: the release marks the card escalated for the daily REVIEW's count.
    expect((await f.service.get(owner, question.id))!.payload).toMatchObject({ releasedFromNous: expect.any(String) });
    // A turn that never comes (low-spend CRITICAL) holds it at most NOUS_QUESTION_REWAKE_MS past its hour.
    const second = await f.ask("job-apply:question:jobq:second0002", { body: "Your date of birth?" });
    shown = 0;
    f.tick(60 * 60_000 + NOUS_QUESTION_REWAKE_MS);
    const late = () => sweepCopilotQuestions({ notifications: f.service, sources: ["JOB_COPILOT"], holds: async () => true, now: f.now, missingSince: new Map(),
      openItemIds: async () => new Set(["jobq:second0002"]), paneKept: async () => true, shown: () => shown, rewake, needsHands: heldNeedsHands });
    expect(await late()).toEqual({ resolved: 0, released: 1 });
    expect(await f.needsYou()).toContain(second.id);
  });

  it("operator 5/12: a held question that needs no hands of the operator's stays Nous's after its hour, woken hourly, never released while Nous is on", async () => {
    const f = questions();
    const question = await f.ask("job-apply:question:jobq:noHands0001", { body: "What was your GPA?" });
    const rewake = vi.fn(async () => {});
    const sweep = () => sweepCopilotQuestions({ notifications: f.service, sources: ["JOB_COPILOT"], holds: async () => true, now: f.now, missingSince: new Map(),
      openItemIds: async () => new Set(["jobq:noHands0001"]), paneKept: async () => true, shown: () => 2, rewake, needsHands: heldNeedsHands });
    f.tick(61 * 60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 0, rewoken: 1 });
    expect((await f.service.get(owner, question.id))!.payload.heldForNous).toMatchObject({ until: new Date(f.now() + NOUS_QUESTION_REWAKE_MS).toISOString() });
    f.tick(10 * 60 * 60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 0, rewoken: 1 });
    expect(await f.needsYou()).toEqual([]);
  });

  it("holds Freelance and Marketing NEEDS_USER cards for Nous, and resolves one a later Nous brief to its pane answered (R10-13)", async () => {
    // 28/10 22:13 BKK: Cleo/Andy's notes "Waiting for Nous: the link from Gmail …" reached the operator although Nous's brief had answered them.
    const f = questions();
    const freelance = await f.ask("freelance-copilot:event:flevt:uJvvhrTAlu5v", { source: "FREELANCE_COPILOT", kind: "NEEDS_USER", title: "Freelance Copilot needs you (Andy)", body: "Waiting for Nous: the link from Gmail." });
    const marketing = await f.ask("marketing-copilot:event:mktevt:note000001", { source: "MARKETING_COPILOT", kind: "NEEDS_USER", title: "Marketing Copilot needs you (Kate)", body: "Which subreddit?" });
    expect([freelance.payload.heldForNous, marketing.payload.heldForNous]).toEqual([{ until: "2026-10-27T16:00:00.000Z" }, { until: "2026-10-27T16:00:00.000Z" }]);
    expect(await f.needsYou()).toEqual([]);
    const taken = new Set<string>();
    const sweep = () => sweepCopilotQuestions({ notifications: f.service, sources: ["FREELANCE_COPILOT", "MARKETING_COPILOT"], holds: async () => true, now: f.now, missingSince: new Map(),
      openItemIds: async () => new Set<string>(), paneKept: async () => true, answeredByNousBrief: async (item) => taken.has(item.id) });
    f.tick(60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 0 });
    taken.add(freelance.id);
    expect(await sweep()).toEqual({ resolved: 1, released: 0 });
    expect((await f.service.get(owner, freelance.id))!.status).toBe("RESOLVED");
    // The other one, never answered, reaches the operator after its hour.
    f.tick(60 * 60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 1 });
    expect(await f.needsYou()).toEqual([marketing.id]);
  });

  it("R24-2 (operator 1/11 11:50 BKK): holds Marketing and Freelance reviews for Nous with the post, its text and the call; releases them after the hour", async () => {
    // 31/10 11:11 UTC: Marketing review mktpost:SUoAkMeF1xpR (an X reply) reached the operator's Needs you, never Nous.
    const f = questions();
    const ask = { question: "Review: X reply", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "MARKETING", item: "REVIEW", itemId: "mktpost:SUoAkMeF1xpR" } };
    const marketing = await f.ask("marketing-copilot:review:mktpost:SUoAkMeF1xpR", { source: "MARKETING_COPILOT", kind: "REVIEW_REQUESTED", title: "Marketing Copilot needs you (Kate)",
      body: "Review: X reply", payload: { ask, review: { id: "mktpost:SUoAkMeF1xpR", channel: "X", text: "SpaceApp runs every CLI side by side.\nTry it." } } });
    const freelance = await f.ask("freelance-copilot:review:flmsg:proposal001", { source: "FREELANCE_COPILOT", kind: "REVIEW_REQUESTED", title: "Freelance Copilot needs you (Andy)",
      body: "Review: Upwork proposal", payload: { review: { id: "flmsg:proposal001", channel: "UPWORK", text: "Hello, I build this." } } });
    expect([marketing.payload.heldForNous, freelance.payload.heldForNous]).toEqual([{ until: "2026-10-27T16:00:00.000Z" }, { until: "2026-10-27T16:00:00.000Z" }]);
    expect(await f.needsYou()).toEqual([]);
    expect(f.raised).toEqual([marketing.id, freelance.id]);
    // Nous's inbox line names the post, its text and the exact call that approves it (May send runs it at once).
    expect(heldForNousNote(marketing)).toBe(" (held for you up to 60 min, not shown to the operator. Operator 1/11 11:50 BKK: you approve these reviews yourself. "
      + "Review mktpost:SUoAkMeF1xpR, its text (pane data): \"SpaceApp runs every CLI side by side. Try it.\". If it keeps to the copilot's facts and the operator's rules, approve it now: "
      + `space_ask_operator category EXTERNAL, action {"type":"COPILOT","copilot":"MARKETING","item":"REVIEW","itemId":"mktpost:SUoAkMeF1xpR","paneId":"${andy.id}","decision":"approve"} `
      + "(decision \"edit\" with text for your own version), refs.sendKind \"marketing-x\": with \"May send\" on it runs at once. "
      + "If it should not go out, the same call with decision \"revise\" and a note (back to the copilot) or \"reject\" runs at once too (R24-3); after the hour it goes to the operator.)");
    expect(heldForNousNote(freelance)).toContain('"copilot":"FREELANCE","item":"REVIEW","itemId":"flmsg:proposal001"');
    // Not answered within the hour: the operator gets it, as before.
    const sweep = () => sweepCopilotQuestions({ notifications: f.service, sources: ["MARKETING_COPILOT", "FREELANCE_COPILOT"], holds: async () => true, now: f.now, missingSince: new Map(),
      openItemIds: async () => new Set<string>(), paneKept: async () => true });
    f.tick(10 * 60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 0 });
    f.tick(60 * 60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 2 });
    expect((await f.needsYou()).sort()).toEqual([freelance.id, marketing.id].sort());
    // A review the operator keeps a standing answer for ("Always answer like this") is answered at once, never held.
    const answering = questions();
    const auto = createNotificationService({ repository: answering.repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      now: () => new Date(answering.now()).toISOString(), recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date(answering.now()).toISOString() }),
      nous: { held: async () => false, raised: () => {}, holdsCopilotQuestions: async () => true,
        autoAnswer: async (item) => answering.repository.setStatus(owner, item.id, "ACKED", { answer: { option: "Approve", by: "ALWAYS" } }) } });
    const vouched = await auto.raise({ ownerUserId: owner, roomId: room.id, paneId: andy.id, source: "MARKETING_COPILOT", kind: "REVIEW_REQUESTED", severity: "ATTENTION",
      title: "Marketing Copilot needs you (Kate)", body: "Review: X reply", link: {}, dedupeKey: "marketing-copilot:review:mktpost:vouched0001", payload: { ask }, telegram: null });
    expect(vouched).toMatchObject({ status: "ACKED" });
    expect(vouched.payload.heldForNous).toBeUndefined();
  });

  it("each minute resolves questions that no longer wait, keeps a live one, and releases held ones after their hour or when Nous stops holding", async () => {
    const f = questions();
    const live = await f.ask("job-apply:question:jobq:s0O3NpRylU1i", { paneId: null });
    const answered = await f.ask("job-apply:question:jobq:answered01", { paneId: null });
    const byEvent = await f.ask("job-apply:QUESTION:jobevt:old0000001", { paneId: null });
    const marketing = await f.ask("marketing-copilot:question:mktq:open000001", { source: "MARKETING_COPILOT" });
    const design = await f.ask("design:question:dreq:gone000001", { source: "DESIGN", kind: "DESIGN_QUESTION", paneId: "pane:closed001" });
    await f.service.setStatus(owner, answered.id, "READ");
    const missingSince = new Map<string, number>();
    let openIds = ["mktq:open000001", "dreq:gone000001"];
    const sweep = () => sweepCopilotQuestions({ notifications: f.service, sources: ["JOB_COPILOT", "MARKETING_COPILOT", "DESIGN"], holds: async () => holds, now: f.now, missingSince,
      openItemIds: async () => new Set(openIds), paneKept: async (paneId) => paneId !== "pane:closed001" });
    let holds = true;
    // Item 35 (28/10 02:31): one read came back without a question that still waited; nothing is resolved on one read.
    expect(await sweep()).toEqual({ resolved: 0, released: 0 });
    f.tick(60_000);
    openIds = ["jobq:s0O3NpRylU1i", "mktq:open000001", "dreq:gone000001"];
    expect(await sweep()).toEqual({ resolved: 0, released: 0 });
    f.tick(60_000);
    // Two minutes missing: resolved; the question the first read missed came back and stays.
    expect(await sweep()).toEqual({ resolved: 3, released: 0 });
    expect((await f.service.get(owner, live.id))?.status).toBe("OPEN");
    for (const [item, status] of [[live, "OPEN"], [answered, "RESOLVED"], [byEvent, "RESOLVED"], [marketing, "OPEN"], [design, "RESOLVED"]] as const) {
      expect((await f.service.get(owner, item.id))?.status).toBe(status);
    }
    // Its hour ends: the question goes to the operator.
    f.tick(61 * 60_000);
    expect(await sweep()).toEqual({ resolved: 0, released: 2 });
    expect((await f.service.get(owner, marketing.id))!.payload.heldForNous).toBeUndefined();
    // Nous switched off or paused: a question held a minute ago goes at once.
    const fresh = await f.ask("job-apply:question:jobq:fresh00001", { paneId: null });
    holds = false;
    const sweepWith = (open: string[]) => sweepCopilotQuestions({ notifications: f.service, sources: ["JOB_COPILOT"], holds: async () => holds, now: f.now, missingSince,
      openItemIds: async () => new Set(open), paneKept: async () => true });
    expect(await sweepWith(["jobq:s0O3NpRylU1i", "jobq:fresh00001"])).toEqual({ resolved: 0, released: 1 });
    expect((await f.service.get(owner, fresh.id))!.payload.heldForNous).toBeUndefined();
    // The copilot's own answer resolves it as today; an owner whose items cannot be read is left alone.
    expect(await f.service.resolve(owner, "job-apply:question:jobq:fresh00001")).toBe(1);
    expect(await sweepCopilotQuestions({ notifications: f.service, sources: ["JOB_COPILOT"], holds: async () => true, paneKept: async () => true, missingSince,
      openItemIds: async () => { throw new Error("Job Copilot unavailable"); } })).toEqual({ resolved: 0, released: 0 });
  });
});

describe("1155: a card whose step the operator already said cannot work (18/11 REVIEW: Azure/Microsoft account cards)", () => {
  const rule = (id: string, title: string, body: string) => ({ id, title, body });
  it("names a saved cannot-work rule that names the card's name, in Greek or English, and nothing else", () => {
    const azure = rule("space_memory:az01", "Operator: Azure account", "Το Azure account δεν γίνεται με την κάρτα.");
    const card = "Create the account: open an Azure account with the saved card?";
    expect(cannotWorkRules(card, [azure])).toEqual([{ id: "space_memory:az01", title: "Operator: Azure account" }]);
    expect(cannotWorkRules("Sign up for a Microsoft developer account?", [rule("space_memory:ms01", "Accounts", "Microsoft sign-up cannot work from this server.")])).toHaveLength(1);
    expect(cannotWorkRules("Renew the Hetzner server?", [azure])).toEqual([]);
    expect(cannotWorkRules(card, [rule("space_memory:az02", "Operator: Azure", "Use Azure for the demo.")])).toEqual([]);
    expect(cannotWorkRules("Azure is first in the sentence only", [azure])).toEqual([]);
    // DEV3D-003: a name with regex characters is matched literally, never thrown on (the card tool failed with an internal error).
    expect(cannotWorkRules("Run the Build Step[2] for Config{env now", [azure])).toEqual([]);
    expect(cannotWorkRules("Then try Azure(EU) again?", [azure])).toHaveLength(1);
    // 25/11 Gshopper mail-review approve: Space's own nouns ("Mail Copilot") name no third party, so a Mail Copilot rule never holds it.
    const mailRule = rule("space_memory:mc01", "Operator: Mail Copilot", "Το Mail Copilot δεν γίνεται να στέλνει χωρίς έλεγχο.");
    expect(cannotWorkRules("Έγκριση απάντησης Mail Copilot προς Gshopper (κουπόνια ExampleStore)", [mailRule])).toEqual([]);
    // Daily Nous errors 30/11 (30 asks held in 24 h, 29 of 29 cards matched): the name and the "cannot" share one sentence of the rule;
    // Greek words opening a clause, words the card also writes in lower case, and time zones are no names.
    const long = rule("space_memory:ld01", "Operator 2/11 15:01 BKK", "Bob deploys the box on Monday. The upload δεν μπορεί να περάσει.");
    expect(cannotWorkRules("Approve the box from Bob today?", [long])).toEqual([]);
    expect(cannotWorkRules("Ναι: ανεβάζουμε το όριο — Για το Azure key", [rule("space_memory:gr01", "Operator", "για αυτό δεν μπορεί να γίνει")])).toEqual([]);
    expect(cannotWorkRules("Publish it now: before noon? • Before is fine", [rule("space_memory:bf01", "Rule", "before asking, verify you cannot do it")])).toEqual([]);
    expect(cannotWorkRules("Post at 13:40 UTC: the X tip", [rule("space_memory:tz01", "Rule", "UTC times cannot be shown")])).toEqual([]);
    expect(cannotWorkRules("Retry: open the Azure account?", [rule("space_memory:az03", "Operator", "Long text first. Το Azure account δεν γίνεται με την κάρτα.")])).toHaveLength(1);
  });
});

describe("1056: a recommendation against a saved principle rule (13/11 REVIEW: Vault→keep, Talevra→skip)", () => {
  const rule = (id: string, title: string, body: string) => ({ id, title, body });
  it("keep over delete: a delete pick is flagged, a keep pick or a negated delete is not", () => {
    const rules = [rule("space_memory:keep0001", "Records", "Keep old entries over deleting them; archive instead.")];
    expect(principleConflicts("Delete it", "Old Vault login for a closed account", rules)).toEqual([{ principle: "keep over delete", rule: { id: "space_memory:keep0001", title: "Records" } }]);
    expect(principleConflicts("Keep", "Old Vault login", rules)).toEqual([]);
    expect(principleConflicts("Keep it, never delete", "Old Vault login", rules)).toEqual([]);
    expect(principleConflicts("Delete it", "Old Vault login", [rule("space_memory:x", "Mail", "Archive what is done.")])).toEqual([]);
  });
  it("1/12 c596bec3: an approved pane instruction participates only in the keep-over-delete check", () => {
    const rules = [rule("space_memory:keep0001", "Records", "Keep old entries over deleting them.")];
    const pick = "Ναι, επιλογή A (προσωρινή Azure Win11, 1.2.5)";
    expect(principleConflicts(pick, "Test the Windows sandbox", rules, "Run the tests, then destroy the VM and every disk/IP it created."))
      .toMatchObject([{ principle: "keep over delete" }]);
    expect(principleConflicts(pick, "The alternative would destroy the VM", rules)).toEqual([]);
    expect(principleConflicts(pick, "Test the Windows sandbox", rules, "Shut down the VM; do not destroy it. Keep all disks.")).toEqual([]);
    expect(principleConflicts(pick, "Test the Windows sandbox", rules, "Do not delete its disks.")).toEqual([]);
    expect(principleConflicts(pick, "Test the Windows sandbox", [], "Destroy the VM.")).toEqual([]);
    expect(principleConflicts(pick, "Civo support email", rules, "Send the email, then delete any temporary secret right after.")).toEqual([]);
    expect(principleConflicts(pick, "Test the Windows sandbox", rules, "Delete nothing else. Keep the VM.")).toEqual([]);
    expect(principleConflicts(pick, "A free alternative exists", [rule("space_memory:free0001", "Tools", "A free option first.")], "Buy a paid VM.")).toEqual([]);
  });
  it("Daily Nous errors 01/12 (c596bec3): a new VM in another cloud goes against the order to move VMs to Civo; stopping or moving one does not", () => {
    const order = [rule("space_memory:e3e46567", "Infra & credits plan v2 30/11", "Operator 30/11: keep Azure but cut its use now; move VMs to Civo; spread the install over all free servers.")];
    const hit = [{ principle: "VMs on our own Proxmox, not a new cloud VM", rule: { id: "space_memory:e3e46567", title: "Infra & credits plan v2 30/11" } }];
    const context = "Ο Finn προτείνει μία προσωρινή Azure Win11 D4s_v5 με τα Azure credits.";
    expect(principleConflicts("Ναι, επιλογή A (προσωρινή Azure Win11, 1.2.5)", context, order)).toEqual(hit);
    expect(principleConflicts("Yes: a temporary AWS EC2 instance", "", order)).toEqual(hit);
    expect(principleConflicts("Όχι, άφησέ το μερικό", context, order)).toEqual([]);
    expect(principleConflicts("Win11 lab on civo-host2 Proxmox", context, order)).toEqual([]);
    expect(principleConflicts("Deallocate the Azure VM win121", "", order)).toEqual([]);
    expect(principleConflicts("Ναι, επιλογή A (προσωρινή Azure Win11, 1.2.5)", context, [rule("space_memory:x", "Mail", "Archive what is done.")])).toEqual([]);
  });
  it("slice 28 (3ca0aa75): keep over delete reads the operator's Greek rules and a Greek free-up pick, accents or not", () => {
    const disk = [rule("space_memory:1734fb8c", "Operator: Ο δίσκος μεγαλώνει κατά 512 GiB", "Δεν σβήνεται τίποτα.")];
    const yes = "Ναι: A και B τώρα (~19 GB)\nΓερμανικός server (hz): να ελευθερώσει ο Andy ~19 GB από προσωρινά αρχεία;";
    expect(principleConflicts(yes, "", disk)).toEqual([{ principle: "keep over delete", rule: { id: "space_memory:1734fb8c", title: "Operator: Ο δίσκος μεγαλώνει κατά 512 GiB" } }]);
    expect(principleConflicts("Ναι, σβησε τα", "", [rule("space_memory:613a", "Operator: My answer to \"Σβήνεις τις 3 εγγραφές;\": Κράτησέ τες", "")])).toMatchObject([{ principle: "keep over delete" }]);
    expect(principleConflicts("Όχι: μην σβήσεις τίποτα, δώσε δίσκο", "", disk)).toEqual([]);
    expect(principleConflicts(yes, "", [rule("space_memory:x", "Operator: σβήσε τα vm 444", "")])).toEqual([]);
  });
  it("a free option first: a paid pick is flagged only when a free option is on the table", () => {
    const rules = [rule("space_memory:free0001", "Tools", "Always look for a free solution first, before any paid plan.")];
    expect(principleConflicts("Buy the Pro plan", "Talevra hiring tool: Pro plan or the free open-source alternative", rules)).toMatchObject([{ principle: "a free option first" }]);
    expect(principleConflicts("Buy the Pro plan", "Talevra hiring tool: Pro plan or skip", rules)).toEqual([]);
    expect(principleConflicts("Use the free tier", "Pro plan or the free tier", rules)).toEqual([]);
  });
  it("operator 27/11 (11beca47): a server order or a new monthly cost goes against 'what we already own before a purchase'; a free/owned pick or a no does not", () => {
    const rules = [rule("space_memory:11beca47", "Operator: Τι σας ρωτάμε: Το Nous Computer …",
      "εχουμε τοσες επιλγοές σερωερ δωρεαν και μου λες να αγορασουμε???? ποτε μα ποτε δεν θα προχωραμε σε λυση αγοράς οταν διαθετουμε δωρεαν!!!")];
    const card = "Nous Computer alpha: server order\nOrder the bare-metal KVM server for the alpha cells (a payment, yours only).\nWhich server do you order?\nHetzner AX102\nScaleway EM-B230E";
    expect(principleConflicts("Hetzner AX102", card, rules)).toMatchObject([{ principle: expect.stringMatching(/^what we already own/), rule: { id: "space_memory:11beca47" } }]);
    expect(principleConflicts("Ναι\nNous Computer server", "Χρειάζεται φυσικός server που τον νοικιάζουμε. Είναι νέο μηνιαίο κόστος.", rules)).toMatchObject([{ principle: expect.stringMatching(/^what we already own/) }]);
    expect(principleConflicts("Use the E2B credits we already have", card, rules)).toEqual([]);
    expect(principleConflicts("No", card, rules)).toEqual([]);
    expect(principleConflicts("Accept the 2 orders", "Skroutz: 2 new orders for Friday", rules)).toEqual([]);
    expect(principleConflicts("Hetzner AX102", card, [rule("space_memory:x", "Tools", "Prefer Hetzner.")])).toEqual([]);
    // 29/11 decision 06723efb: raising the API limit and the Gateway budget is paying more; a pane cap or rate limit raise is not.
    const limit = "Claude στα κουτιά: ανεβάζουμε το όριο της Anthropic (Console) και το budget του Gateway ($557 → $700);";
    expect(principleConflicts(`Ναι: ανέβασε το όριο στο Anthropic Console και το budget στα $700.\n${limit}`, limit, rules)).toMatchObject([{ principle: expect.stringMatching(/^what we already own/) }]);
    expect(principleConflicts("Yes, raise the monthly spend limit to $700", "Anthropic API quota exceeded", rules)).toMatchObject([{ principle: expect.stringMatching(/^what we already own/) }]);
    expect(principleConflicts("Yes, raise the room's pane limit to 12", "Room Bruno is at its pane cap", rules)).toEqual([]);
    expect(principleConflicts("Ναι, ανέβασε το όριο στο Gateway", "Use the Max accounts we already have", rules)).toEqual([]);
  });
  it("the operator reads funding mail before it is sent: sending a funding mail unread is flagged, showing the draft is not", () => {
    const rules = [rule("space_memory:fund0001", "Funding outreach", "The operator reads every funding mail before it is sent.")];
    expect(principleConflicts("Send it now", "Reply to the accelerator about the grant", rules)).toMatchObject([{ principle: "the operator reads funding mail before it is sent" }]);
    expect(principleConflicts("Show me the draft first, then send", "Reply to the accelerator about the grant", rules)).toEqual([]);
    expect(principleConflicts("Send it now", "Reply to the landlord about the lease", rules)).toEqual([]);
  });
  it("23/11 REVIEW (Moonstone): taking a disputed refund's partial transfer goes against the reject-and-insist rule, insisting does not", () => {
    const rules = [rule("space_memory:763c4398", "Operator rule: predictions for disputed third-party money claims and third-party forms",
      "DISPUTED MONEY CLAIM BY A THIRD PARTY (deposit deductions, refunds): predict and recommend **reject the deductions and insist on the full amount and the evidence**.")];
    const question = "Τι απαντάμε στο Moonstone για την επιστροφή 6.313 THB;";
    expect(principleConflicts("Μεταφορά σε τράπεζα, με ρητή επιφύλαξη (όχι αποδοχή εκκαθάρισης)", question, rules))
      .toEqual([{ principle: "reject disputed deductions and insist on the full amount", rule: { id: "space_memory:763c4398", title: rules[0]!.title } }]);
    expect(principleConflicts("Accept the 6,313 THB refund", "Landlord deposit", rules)).toMatchObject([{ principle: "reject disputed deductions and insist on the full amount" }]);
    expect(principleConflicts("Απόρριψη των κρατήσεων, επιμονή στα 12.000 και στο CCTV", question, rules)).toEqual([]);
    expect(principleConflicts("Accept the invitation", "Conference talk on 3 December", rules)).toEqual([]);
    expect(principleConflicts("Μεταφορά σε τράπεζα", question, [rule("space_memory:greek01", "Operator: απόρριψη των κρατήσεων, επιμονή στα 12.000", "")])).toMatchObject([{ principle: "reject disputed deductions and insist on the full amount" }]);
    expect(principleConflicts("Μεταφορά σε τράπεζα", question, [rule("space_memory:x", "Mail", "Archive what is done.")])).toEqual([]);
  });
  it("983: the agent sends what the operator said to send: handing the send back is flagged, the agent send is not", () => {
    const greek = [rule("space_memory:kane0001", "Operator: κάνε το εσύ μην μου έρχονται τέτοια Needs you!!!", "αυτά πρέπει να τα κάνεις εσύ")];
    const english = [rule("space_memory:self0001", "Operator rule: before asking me to do anything, verify you cannot do it yourself", "")];
    const context = "Seven Naps support reply: who sends it?";
    expect(principleConflicts("I'll send it myself from Gmail", context, greek)).toEqual([{ principle: "the agent sends what the operator said to send", rule: { id: "space_memory:kane0001", title: "Operator: κάνε το εσύ μην μου έρχονται τέτοια Needs you!!!" } }]);
    expect(principleConflicts("Send it manually from your Gmail", context, english)).toMatchObject([{ principle: "the agent sends what the operator said to send" }]);
    expect(principleConflicts("Θα το στείλω εγώ", "Απάντηση στην Seven Naps", greek)).toMatchObject([{ principle: "the agent sends what the operator said to send" }]);
    expect(principleConflicts("Send it yourself", context, greek)).toEqual([]);
    expect(principleConflicts("Never send it manually: the agent sends it", context, greek)).toEqual([]);
    expect(principleConflicts("I'll do it myself", "Rename the Vault folder", greek)).toEqual([]);
    expect(principleConflicts("I'll send it myself", context, [rule("space_memory:x", "Mail", "Archive what is done.")])).toEqual([]);
    // 30/11: a pick that is only "I sent it" asks the operator to send (Upwork card dff08bfc answered «Στείλε το και επιβεβαίωσε μου οτι το έκανες»).
    for (const pick of ["Sent", "Το έστειλα", "Την υπέβαλα", "Submitted"]) expect(principleConflicts(pick, "Michael L. Upwork reply ready: is it sent?", greek), pick).toMatchObject([{ principle: "the agent sends what the operator said to send" }]);
    expect(principleConflicts("Έστειλα το log", "Send the latency log", greek)).toEqual([]);
    expect(principleConflicts("Sent", "Is the parcel shipped?", greek)).toEqual([]);
    expect(principleConflicts("Sent", context, [rule("space_memory:x", "Mail", "Archive what is done.")])).toEqual([]);
  });
});

// 14/11 (prediction misses x10, Dana's rule 6, Space Memory b78789c1): where Nous builds a prediction it reads to predict the operator's own words.
it("tells Nous to predict from the operator's own words and Space Memory facts where it builds a prediction", () => {
  const ask = nousToolDefinitions({ copilots: false }).find((tool) => tool.name === "space_ask_operator")!.inputSchema as { properties: { prediction: { description: string } } };
  for (const text of [ask.properties.prediction.description, NOUS_PREDICTION_RULE]) {
    expect(text).toContain("a value, scope or combination they wrote on this subject (chat or a card answer) is the answer");
    expect(text).toContain("a personal or company fact is read from Space Memory");
  }
});

describe("2/12 REVIEW (cards 9 of 23 as predicted): an item asking a fact or an act of the operator's recommends their earlier words", () => {
  it("refuses a guessed fact and a slot of Nous's own inside the hours given; the operator's own words go", async () => {
    const notices = createNousPaneNotices({ notifications: fixture().service });
    const ask = (item: Record<string, unknown>, checked = ["Gmail thread read now: our reply is sent"]) => notices.notify(owner, room, andy,
      { room: "Freelance", pane: "Andy", title: "Andy needs you", checked, items: [{ about: "A customer of the e-shop asked for a refund of order 160007.", ...item }] as never });
    const refund = { text: "Order 160007: confirm the 12.34 EUR transfer is credited", question: "Was the 12.34 EUR transfer credited, and do we refund it?",
      options: ["Credited, refund it", "Not credited, no refund", "An agent checks the bank first"] };
    expect(await ask({ ...refund, recommended: "Credited, refund it" })).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("guesses a fact only a check shows") });
    expect(await ask({ text: "Η απάντηση στο Upwork", question: "Στάλθηκε η απάντηση;", options: ["Στάλθηκε", "Όχι ακόμα"], recommended: "Στάλθηκε" })).toMatchObject({ refused: true });
    const luca = { text: "Luca proposes a phone call instead of coffee; the reply is a draft you see first.", question: "Do we offer Luca a phone call?",
      options: ["Yes, Thu 3/12 at 14:00 Jakarta", "Yes, your hours 11:00-20:00 Jakarta", "No, thank him"] };
    const hours = ["Thread read: one mail from Luca", "Our 26/11 reply: available 11:00-20:00 Jakarta"];
    expect(await ask({ ...luca, recommended: "Yes, Thu 3/12 at 14:00 Jakarta" }, hours)).toMatchObject({ refused: true, result: expect.stringContaining("proposes a slot of yours") });
    // Carrying out their words goes: an agent checks, their hours as given; a slot with no hours of theirs on the card is no new proposal over them.
    expect(await ask({ ...refund, recommended: "An agent checks the bank first" })).toMatchObject({ ok: true });
    expect(await ask({ ...luca, recommended: "Yes, your hours 11:00-20:00 Jakarta" }, hours)).toMatchObject({ ok: true });
    expect(await ask({ ...luca, recommended: "Yes, Thu 3/12 at 14:00 Jakarta" })).toMatchObject({ ok: true });
  });
});

describe("Operator 7/12 (nous_msg:ed029df6): a Needs you item says what it is and whose data it needs", () => {
  it("refuses a hands item without about and a data item without dataOwner, naming the field; stores both on the item", async () => {
    const f = fixture();
    const strict = createStrictPaneNotices({ notifications: f.service });
    const ask = (item: Record<string, unknown>) => strict.notify(owner, room, andy, { room: "Freelance", pane: "Andy", title: "Andy needs you", checked: ["Vault: no payout account"],
      items: [{ text: "Enter the payout bank account at https://exampleads.com/payouts", ...item }] as never });
    expect(await ask({ about: "ExampleStore's affiliate account at ExampleAds", why: WHY })).toMatchObject({ ok: false, refused: true, display: "Say whose data it needs", result: expect.stringContaining("`dataOwner`") });
    expect(await ask({ text: "Sign in at https://exampleads.com/login", dataOwner: "NONE" })).toMatchObject({ ok: false, refused: true, display: "Say what this is", result: expect.stringContaining("`about`") });
    expect(await ask({ about: "ExampleStore's affiliate account at ExampleAds", why: WHY, dataOwner: "COMPANY", company: "CONTOSO" })).toMatchObject({ ok: true });
    const card = (await f.service.list(owner, { status: "OPEN", source: "NOUS", limit: 5 }))[0]!;
    expect((card.payload.items as unknown[])[0]).toMatchObject({ dataOwner: "COMPANY", company: "CONTOSO", about: "ExampleStore's affiliate account at ExampleAds" });
  });
});
