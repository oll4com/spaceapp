// Daily Nous errors 13/11 (agent card 079c6e5a, AWS root code): a pane agent's card held for Nous is shown when Nous forwards it, refused only once shown.
import { describe, expect, it } from "vitest";
import { eventSchema, type Pane, type Room } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus, makeSpaceId } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { createNousPaneNotices } from "../src/nous/pane-notices.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator";
const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" };
const room = { id: "room:felix", name: "Felix", kind: "WORKSPACE", ownerUserId: owner } as Room;
/** Operator 12/12 (stage 6): these agents' cards name no subject, so Nous's note completes them (needs-you-nous-first.test.ts holds the refusal). */
const STATED = { about: "A test matter the operator has met before", why: "Only the operator can do this test matter" };
const pane = { id: "pane:felix-bob", roomId: room.id, title: "Bob", paneName: "Bob", mode: "TERMINAL", isClosed: false } as unknown as Pane;

describe("Nous forwarding a pane agent's card held for it", () => {
  it("shows the held card with Nous's note and pick, then refuses a second forward", async () => {
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => true, raised: () => undefined, holdsCopilotQuestions: async () => true } });
    const card = await service.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "AWS root sign-in",
      body: "Type the authenticator code for the AWS root account.", link: { roomId: room.id, paneId: pane.id }, dedupeKey: `agent:needs-you:${pane.id}`, telegram: false,
      payload: { ask: { question: "Is the code typed?", options: ["Done", "Need links/steps"], answer: { kind: "PANE" } } } });
    const shown = async () => (await service.list(owner, { status: "NEEDS_YOU", limit: 50 })).map((item) => item.id);
    expect(card.payload.heldForNous).toBeTruthy();
    expect(await shown()).not.toContain(card.id);

    const nous = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], notifications: service,
      paneNotices: createNousPaneNotices({ notifications: service }) } as unknown as NousToolDeps);
    const forward = { ...STATED, hands: "CODE", room: "Felix", pane: "Bob", reason: "The AWS root sign-in waits for your authenticator code", ref: card.id, question: "Is the code typed?",
      options: ["Done", "Need links/steps"], recommended: "Need links/steps", checked: ["Vault: no TOTP stored for the AWS root account"] };
    const answer = await nous.execute("space_focus_pane", forward, ctx);
    expect(answer).toMatchObject({ ok: true, display: "Showed the pane's held card to the operator" });
    expect(await shown()).toContain(card.id);
    const released = (await service.get(owner, card.id))!;
    expect(released.payload.heldForNous).toBeUndefined();
    expect(released.body).toMatch(/^Nous: The AWS root sign-in waits/);
    expect(released.payload.ask).toMatchObject({ recommended: "Need links/steps" });

    expect(await nous.execute("space_focus_pane", forward, ctx)).toMatchObject({ ok: false, display: "The pane's own card is open" });
  });

  // 21/11 «μου δινεις ερωτησεις χωρις να υπαρχει ερωτηση»: cards 92d96b90, 32dff8fe and fc39ac2e were released with these notes, unchecked.
  it("keeps the card held when Nous's note asks whether the operator will do it or did it, or speaks to an agent", async () => {
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => true, raised: () => undefined, holdsCopilotQuestions: async () => true } });
    const card = await service.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "spaceapp-hz switches",
      body: "The two spaceapp-hz switches are wired.", link: { roomId: room.id, paneId: pane.id }, dedupeKey: `agent:needs-you:${pane.id}`, telegram: false,
      payload: { ask: { question: "Which switch goes on first?", options: ["Left", "Right"], answer: { kind: "PANE" } } } });
    const nous = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], notifications: service,
      paneNotices: createNousPaneNotices({ notifications: service }) } as unknown as NousToolDeps);
    const notes = ["Can you turn them on now?", "Άναψαν και οι δύο διακόπτες;", "Did you turn on both switches?", "through space_remote act, hand Nik the switch list"];
    for (const reason of notes) {
      const answer = await nous.execute("space_focus_pane", { hands: "SIGN_IN", room: "Felix", pane: "Bob", reason, ref: card.id, checked: ["pane: the wiring is done"] }, ctx);
      expect(answer, reason).toMatchObject({ ok: false, display: "The pane's held card stays held" });
    }
    expect((await service.get(owner, card.id))!.payload.heldForNous).toBeTruthy();
    // The act itself passes.
    expect(await nous.execute("space_focus_pane", { ...STATED, hands: "HARDWARE", room: "Felix", pane: "Bob", reason: "Turn on both spaceapp-hz switches, left first", ref: card.id, checked: ["pane: the wiring is done"] }, ctx))
      .toMatchObject({ ok: true, display: "Showed the pane's held card to the operator" });
  });

  // 27/11 NBG Business (lesson vault-username-anonymous-field, 1029-vault-origin): a card blaming a Vault fill gap stays held; the fix is code.
  it("keeps a card whose Vault fill missed its field held until ruleDiffers says why the operator must act", async () => {
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => true, raised: () => undefined, holdsCopilotQuestions: async () => true } });
    const card = await service.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Bob needs you",
      body: "NBG Business: please sign in yourself in the browser pane. The Vault cannot fill NBG's username box.", link: { roomId: room.id, paneId: pane.id },
      dedupeKey: `agent:needs-you:${pane.id}`, telegram: false, payload: { ask: { question: "Sign in to NBG Business in Bob's browser", options: ["Done"], answer: { kind: "PANE" } } } });
    const nous = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], notifications: service,
      paneNotices: createNousPaneNotices({ notifications: service }) } as unknown as NousToolDeps);
    const forward = { ...STATED, hands: "SIGN_IN", room: "Felix", pane: "Bob", reason: "Sign in to NBG Business as INTRAT000000001 in Bob's browser", ref: card.id, checked: ["Vault: ibank item has USERNAME+PASSWORD"] };
    const held = await nous.execute("space_focus_pane", forward, ctx);
    expect(held).toMatchObject({ ok: false, refused: true, display: "The pane's held card stays held" });
    expect(held.result).toMatch(/Vault fill gap.*sealed-fill\.ts/);
    expect((await service.get(owner, card.id))!.payload.heldForNous).toBeTruthy();
    // Nous's own words meet it too, in Greek and as sealed-fill's code.
    for (const reason of ["Το Vault δεν συμπληρώνει το πεδίο Username, μπες εσύ", "Vault fill answered FIELD_NOT_FOUND on Username: sign in yourself"]) {
      expect(await nous.execute("space_focus_pane", { ...forward, reason }, ctx), reason).toMatchObject({ ok: false, display: "The pane's held card stays held" });
    }
    expect(await nous.execute("space_focus_pane", { ...forward, ruleDiffers: "the fix shipped and failed again; the bank locks after one more try" }, ctx))
      .toMatchObject({ ok: true, display: "Showed the pane's held card to the operator" });
  });
});

// Operator 5/12 nous_msg:d8ba6f30 «ολα τα Needs you θα περνανε πρωτα απο εσενα»: report 72243 was released for "save it in the Vault".
describe("5/12: an agent's token or typing card stays Nous's", () => {
  it("keeps the dev-token card held", async () => {
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => true, raised: () => undefined, holdsCopilotQuestions: async () => true } });
    const card = await service.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Bob needs you",
      body: "Create a read-only API token on dev at http://127.0.0.1:4940 (Settings > Account > API tokens) and save it in the Vault as key 'SpaceApp dev MCP read token'\n\nChecked first:\n• Vault space_vault_key_list: no such key yet",
      link: { roomId: room.id, paneId: pane.id, target: "url:http://127.0.0.1:4940" }, dedupeKey: `agent:needs-you:${pane.id}`, telegram: false, payload: { ask: { question: "Start now?", options: ["Go now"], answer: { kind: "PANE" } } } });
    const nous = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], notifications: service,
      paneNotices: createNousPaneNotices({ notifications: service }) } as unknown as NousToolDeps);
    const forward = { hands: "SIGN_IN", room: "Felix", pane: "Bob", reason: "Φτιάξε στο dev token «mcp dev check» και αποθήκευσέ το στο Vault.", ref: card.id, checked: ["Vault: no such key yet"] };
    expect(await nous.execute("space_focus_pane", forward, ctx)).toMatchObject({ ok: false, refused: true, display: "The pane's held card stays held" });
    expect((await service.get(owner, card.id))!.payload.heldForNous).toBeTruthy();
  });
});

// Operator 12/12 (card 773a76a6, Andy's campaign): "I need more information" on a copilot's CAMPAIGN_REVIEW came back as "No reply from Nous".
describe("12/12: Nous replies on a copilot's card the operator asked back on", () => {
  it("puts Nous's plain-words reply onto the same CAMPAIGN_REVIEW card, no new card", async () => {
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    const card = await service.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "MAIL_COPILOT", kind: "CAMPAIGN_REVIEW", severity: "ATTENTION",
      title: "Approve mail campaign \"Spring offers\"?", body: "Read every mail and approve in Mail Copilot → Campaigns (Go to pane).\nRecipients: 66",
      link: { roomId: room.id, paneId: pane.id, target: "campaign:mcamp:test" }, dedupeKey: "mail-copilot:campaign:mcamp:test", telegram: false,
      payload: { campaignId: "mcamp:test", ask: { question: "Read and approve mail campaign \"Spring offers\" in Mail Copilot → Campaigns", options: ["Decline"],
        answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "CAMPAIGN", itemId: "mcamp:test" } } } });
    await service.addPayload(owner, card.id, { back: [{ kind: "UNCLEAR", text: "I need more information", at: new Date().toISOString(), to: { kind: "NOUS", name: "Nous" } }] });
    const nous = createNousTools({ rooms: async () => [room], listPanes: async () => [pane],
      notifications: { ...service, list: (user: string) => service.list(user, { status: "WAITING", limit: 50 }) },
      paneNotices: createNousPaneNotices({ notifications: service }) } as unknown as NousToolDeps);
    const reply = { room: "Felix", pane: "Bob", title: "Spring offers campaign", checked: ["Mail Copilot: campaign mcamp:test, 66 recipients"],
      items: [{ hands: "SIGN_IN", text: "It mails the spring offers to the 66 customers who bought last month, one a minute from 9:00 Athens time.", question: "Approve it in Mail Copilot → Campaigns?" }] };
    expect(await nous.execute("space_notify_operator", reply, ctx)).toMatchObject({ ok: true, display: "Showed the pane's held card to the operator" });
    const after = (await service.get(owner, card.id))!;
    expect(after.body).toMatch(/^Nous: It mails the spring offers/);
    expect((after.payload.back as Array<{ repliedAt?: string }>).at(-1)!.repliedAt).toBeTruthy();
    expect((await service.list(owner, { status: "WAITING", limit: 50 })).filter((item) => item.source === "NOUS")).toHaveLength(0);
  });
});
