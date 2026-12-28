import { describe, expect, it } from "vitest";
import { eventSchema, needsYouAnswerKind, needsYouBrief, type ClipboardItem, type NousDecision } from "@space/contracts";
import { InMemoryNousRepository, InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { agentNeedsYouKey } from "../src/pane-reports.js";
import { closePlanWaitOnAnswer, createPlanNeedsYou, operatorWait, planNoticeKey, planWaitQuestion, waitAsksApproval, waitAsksForInfo, waitInfoFields, waitNamedIds } from "../src/nous/plan-needs-you.js";

// Operator 13/11 (nous_msg:2e24947d): every plan waiting on the operator has a Needs you item; a closed pane's asks move to their plan's.
const owner = "user:operator";
// Operator 30/11 00:06: Space's card needs the plan's open step (why) and its pane (where), so the default plan has both.
const plan = (id: string, extra: Partial<ClipboardItem> = {}) => ({ id, title: `Plan ${id}`, text: "", roomId: "room:r1", paneId: "pane:plan0", paneTitle: "Kate",
  steps: [{ id: "step-1", order: 1, title: "Pick the host", status: "BLOCKED", notes: "Two quotes are in" }], isCompleted: false,
  executionStatus: "IN_PROGRESS", waitsOn: { kind: "OPERATOR", what: "Choose the hosting plan", until: null }, ...extra }) as unknown as ClipboardItem;

function fixture(plans: ClipboardItem[]) {
  const repository = new InMemorySpaceNotificationsRepository(undefined, true);
  const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
    nous: { held: async () => false, raised: () => {} } });
  const state = { plans };
  const decisions: NousDecision[] = [];
  const needs = createPlanNeedsYou({ notifications: service, plans: async () => state.plans, decisions: async () => decisions });
  const waiting = async () => (await service.list(owner, { status: "NEEDS_YOU", limit: 200 }));
  return { service, repository, needs, state, waiting, decisions };
}

describe("Plan Needs you", () => {
  it("operator 13/11 23:56 WIB (nous_msg:4258ef8d): a plan waiting on the operator with no card gets Space's card; a real card is shown instead", async () => {
    const f = fixture([plan("clipboard:mmmeF0-e3x4G"), plan("clipboard:planBBBB", { paneId: "pane:p1" }), plan("clipboard:planCCCC", { waitsOn: null })]);
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:p1", source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", title: "Sign in",
      body: "Sign in to Hetzner", link: { roomId: "room:r1", paneId: "pane:p1" }, dedupeKey: "nous:pane:pane:p1", telegram: null, payload: {} });
    expect(await f.needs.sync(owner)).toEqual({ raised: 1, resolved: 0, missing: [] });
    const own = (await f.waiting()).filter((card) => card.dedupeKey?.startsWith("nous:plan:"));
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ dedupeKey: planNoticeKey("clipboard:mmmeF0-e3x4G"), paneId: null, roomId: "room:r1", title: "Plan clipboard:mmmeF0-e3x4G",
      payload: { planId: "clipboard:mmmeF0-e3x4G", derived: true, ask: { question: "Choose the hosting plan", options: ["Done", "Do it yourself"] } } });
    // Operator 30/11 (plan clipboard:_PGpeausc0_y): Space's plan card recommends nothing, so "Always answer like this" never answers it.
    expect((own[0]!.payload.ask as { recommended?: string }).recommended).toBeUndefined();
    expect(own[0]!.payload.recommendedDefault).toBeUndefined();
    expect(needsYouAnswerKind(own[0]!)).toBeNull();
    // Unchanged: nothing new; a new wait raises it again with the new text.
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: [] });
    f.state.plans = [plan("clipboard:mmmeF0-e3x4G", { waitsOn: { kind: "OPERATOR", what: "Pay the invoice", until: null } as never })];
    expect(await f.needs.sync(owner)).toEqual({ raised: 1, resolved: 0, missing: [] });
    expect((await f.waiting()).find((card) => card.dedupeKey === planNoticeKey("clipboard:mmmeF0-e3x4G"))?.payload.what).toBe("Pay the invoice");
    // Nous's real card for the plan replaces Space's (same key, not derived) and stays: never both.
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: null, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Invoice",
      body: "Pay the Hetzner invoice", link: { roomId: "room:r1" }, dedupeKey: planNoticeKey("clipboard:mmmeF0-e3x4G"), telegram: null,
      payload: { planId: "clipboard:mmmeF0-e3x4G", ask: { question: "Pay invoice 4411 (EUR 38)?", options: ["Approve", "Reject"], recommended: "Approve", answer: { kind: "NOUS" } } } });
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: [] });
    const left = (await f.waiting()).filter((card) => card.dedupeKey?.startsWith("nous:plan:"));
    expect(left.map((card) => [card.dedupeKey, Boolean(card.payload.derived)])).toEqual([[planNoticeKey("clipboard:mmmeF0-e3x4G"), false]]);
  });

  it("operator 29/11 (nous_msg:81dbd065): a wait asking for information is a typed answer, no Done / Need help / Not now and no recommendation", async () => {
    const what = "Αρχικό βάρος, ύψος, ηλικία για προσαρμογή του πλάνου";
    expect(waitAsksForInfo(what)).toBe(true);
    expect(waitAsksForInfo("Ποιο είναι το βάρος σου;")).toBe(true);
    expect(waitAsksForInfo("What is your budget?")).toBe(true);
    for (const action of ["Choose the hosting plan", "Sign in to Gmail, then approve the draft", "Sign the contract and pay the invoice", "Promote dev to stable"]) expect(waitAsksForInfo(action)).toBe(false);
    const f = fixture([plan("clipboard:weightLoss01", { waitsOn: { kind: "OPERATOR", what, until: null } as never })]);
    expect((await f.needs.sync(owner)).raised).toBe(1);
    const [card] = await f.waiting();
    expect(card!.payload.ask).toEqual({ question: what, options: ["Do it yourself"], answerKind: "text",
      fields: [{ label: "Αρχικό βάρος", type: "text" }, { label: "Ύψος", type: "text" }, { label: "Ηλικία", type: "text" }], answer: { kind: "NOUS" } });
    // Unchanged: raised once.
    expect((await f.needs.sync(owner)).raised).toBe(0);
  });

  it("operator 30/11 (nous_msg:81dbd065): a wait asking 2+ values or questions is one box each; one value keeps the single field", async () => {
    expect(waitInfoFields("Αρχικό βάρος, ύψος, ηλικία για προσαρμογή του πλάνου")?.map((field) => field.label)).toEqual(["Αρχικό βάρος", "Ύψος", "Ηλικία"]);
    expect(waitInfoFields("What is your budget? Which city do you prefer?")?.map((field) => field.label)).toEqual(["What is your budget?", "Which city do you prefer?"]);
    expect(waitInfoFields("Πόσο ζυγίζεις; Πόσο χρονών είσαι;")).toHaveLength(2);
    expect(waitInfoFields("What is your budget?")).toBeUndefined();
    const f = fixture([plan("clipboard:weightLoss02", { waitsOn: { kind: "OPERATOR", what: "Weight, height, age", until: null } as never })]);
    await f.needs.sync(owner);
    const [card] = await f.waiting();
    expect((card!.payload.ask as { fields?: unknown }).fields).toEqual([{ label: "Weight", type: "text" }, { label: "Height", type: "text" }, { label: "Age", type: "text" }]);
    expect((await f.needs.sync(owner)).raised).toBe(0);
    // Stage 7 (12/12: one plan card raised again every 30 s for 134 minutes): Postgres jsonb hands the fields back as {type, label}; that is no change.
    const ask = card!.payload.ask as { fields: Array<{ label: string; type: string }> };
    await f.service.addPayload(owner, card!.id, { ask: { ...ask, fields: ask.fields.map(({ label, type }) => ({ type, label })) } });
    expect((await f.needs.sync(owner)).raised).toBe(0);
  });

  it("a decision that asks for the plan resolves Space's card, and so does the wait clearing", async () => {
    const f = fixture([plan("clipboard:-VCYK0c2heK9"), plan("clipboard:9ehKTs9DuKtQ")]);
    expect((await f.needs.sync(owner)).raised).toBe(2);
    f.decisions.push({ id: "decision:d1", refs: { planId: "clipboard:-VCYK0c2heK9" } } as unknown as NousDecision);
    f.state.plans = [plan("clipboard:-VCYK0c2heK9"), plan("clipboard:9ehKTs9DuKtQ", { waitsOn: { kind: "NOUS", what: "Nous checks", until: null } as never })];
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 2, missing: [] });
    expect(await f.waiting()).toEqual([]);
  });

  it("a closed plan still parked on an open OPERATOR condition gets Space's card; a met condition resolves it", async () => {
    const condition = { id: "c1", who: "OPERATOR", what: "Sign the contract", check: { kind: "MANUAL" }, checkedAt: null, metAt: null, evidence: null };
    const parked = (state: string) => ({ reason: "Waits", since: "2026-11-13T05:00:00.000Z", resumedAt: null, conditions: [{ ...condition, state }] });
    const f = fixture([plan("clipboard:a1HyMJ9g-0eC", { waitsOn: null, isCompleted: true, executionStatus: "COMPLETED", parked: parked("OPEN") } as never)]);
    expect((await f.needs.sync(owner)).raised).toBe(1);
    expect((await f.waiting())[0]!.payload.what).toBe("Sign the contract");
    f.state.plans = [{ ...f.state.plans[0]!, parked: parked("MET") } as never];
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 1, missing: [] });
  });

  it("stable 30/11 card b262e6ef: a plan parked until the operator asks again raises no card, and the one raised for it resolves", async () => {
    const parked = (what: string) => ({ reason: "Waits", since: "2026-11-30T05:55:00.000Z", resumedAt: null,
      conditions: [{ id: "c1", who: "OPERATOR", what, check: { kind: "MANUAL" }, state: "OPEN", checkedAt: null, metAt: null, evidence: null }] });
    const closed = { waitsOn: null, isCompleted: true, executionStatus: "COMPLETED" };
    for (const what of ["Operator re-asks for the ERP credit notes / cancellations", "The operator asks for them again", "Ο χειριστής τα ζητήσει ξανά", "Αν ο χειριστής τα ξαναζητήσει"]) {
      expect(operatorWait(plan("clipboard:2wAZ5mSwsj_m", { ...closed, parked: parked(what) } as never)), what).toBeNull();
    }
    expect(operatorWait(plan("clipboard:2wAZ5mSwsj_m", { ...closed, parked: parked("Approve the 6 credit notes") } as never))).toBe("Approve the 6 credit notes");
    const f = fixture([plan("clipboard:2wAZ5mSwsj_m", { ...closed, parked: parked("Approve the 6 credit notes") } as never)]);
    expect((await f.needs.sync(owner)).raised).toBe(1);
    f.state.plans = [{ ...f.state.plans[0]!, parked: parked("Operator re-asks for the ERP credit notes / cancellations") } as never];
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 1, missing: [] });
  });

  it("operator 14/11 00:41 WIB (nous_msg:f8a4d2df): an item answered before the fix (left READ) or dismissed goes, and Space raises none again for that wait", async () => {
    const f = fixture([plan("clipboard:-VCYK0c2heK9"), plan("clipboard:9ehKTs9DuKtQ")]);
    expect((await f.needs.sync(owner)).raised).toBe(2);
    const [first, second] = await f.waiting();
    await f.service.setStatus(owner, first!.id, "READ", { answer: { text: "Need help from an agent", at: "2026-11-13T17:40:00.000Z", routed: "NOUS" } });
    await f.service.setStatus(owner, second!.id, "ACKED");
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 1, missing: [] });
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: [] });
    expect(await f.waiting()).toEqual([]);
  });

  it("a raise that fails is named as missing (the Score lever asks Nous to raise it)", async () => {
    const f = fixture([plan("clipboard:planAAAA")]);
    const needs = createPlanNeedsYou({ notifications: { list: f.service.list, resolve: f.service.resolve, raise: async () => { throw new Error("db down"); } },
      plans: async () => f.state.plans, decisions: async () => [] });
    expect(await needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: ["clipboard:planAAAA"] });
    expect(needs.missing(owner, "clipboard:planAAAA")).toBe("Space's raise failed");
  });

  it("operator 30/11 00:06 (card 8a19976d, no link, no explanation): Space's card says why, where and which page, or is not raised", async () => {
    const what = "[mail3] SES account: operator phone MFA or IAM user on https://console.aws.amazon.com/iam/";
    const page = { roomId: "room:r1", paneId: "pane:browser", target: "tab:aws" };
    const ses = plan("clipboard:sesPlan01", { waitsOn: { kind: "OPERATOR", what, until: null } as never,
      steps: [{ id: "step-1", order: 1, title: "Read DNS", status: "COMPLETED" }, { id: "step-8", order: 8, title: "[mail3] Step 8: 10,000/day", status: "BLOCKED", notes: "SES gates the daily volume" }] as never });
    const f = fixture([ses, plan("clipboard:noPane01", { paneId: null }), plan("clipboard:noStep01", { steps: [] as never })]);
    const asks: unknown[] = [];
    const needs = createPlanNeedsYou({ notifications: f.service, plans: async () => f.state.plans, decisions: async () => [],
      page: async (_owner, ask) => { asks.push(ask); return page; } });
    expect(await needs.sync(owner)).toEqual({ raised: 1, resolved: 0, missing: ["clipboard:noPane01", "clipboard:noStep01"] });
    expect(asks).toEqual([expect.objectContaining({ roomId: "room:r1", paneId: "pane:plan0", target: "url:https://console.aws.amazon.com/iam/" })]);
    const [card] = await f.waiting();
    expect(card).toMatchObject({ link: { roomId: "room:r1", paneId: "pane:plan0" }, payload: { browserPage: page, why: 'Step 8 "[mail3] Step 8: 10,000/day"' } });
    expect(card!.body).toBe(`SES account: operator phone MFA or IAM user on https://console.aws.amazon.com/iam/\n\nWhy: Step 8 "[mail3] Step 8: 10,000/day"\n\nWhere: Kate, page https://console.aws.amazon.com/iam/`);
    expect(needs.missing(owner, "clipboard:noPane01")).toBe("the plan has no pane to act in");
    expect(needs.missing(owner, "clipboard:noStep01")).toBe("no open step or plan text says why it waits on you");
    // A page no browser can show: nothing vague is raised, and a vague card from before 30/11 (no why) goes.
    const g = fixture([ses]);
    await g.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: null, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION", title: "SES", body: what,
      link: { roomId: "room:r1" }, dedupeKey: planNoticeKey(ses.id), telegram: null, payload: { planId: ses.id, derived: true, what, ask: { question: what, options: ["Done"], answer: { kind: "NOUS" } } } });
    const blind = createPlanNeedsYou({ notifications: g.service, plans: async () => [ses], decisions: async () => [], page: async () => null });
    expect(await blind.sync(owner)).toEqual({ raised: 0, resolved: 1, missing: [ses.id] });
    expect(await g.waiting()).toEqual([]);
    expect(blind.missing(owner, "clipboard:sesPlan01")).toBe("no browser pane can show https://console.aws.amazon.com/iam/");
  });

  it("a pane closing keeps the plan's item: Space's card stays, a pane's card moves to the plan", async () => {
    const f = fixture([plan("clipboard:planAAAA", { paneId: "pane:p1" }), plan("clipboard:planBBBB", { paneId: "pane:p2" })]);
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:p2", source: "AGENT", kind: "NEEDS_HANDS", severity: "ATTENTION", title: "Press the key",
      body: "Press the YubiKey", link: { roomId: "room:r1", paneId: "pane:p2" }, dedupeKey: agentNeedsYouKey("pane:p2"), telegram: null, payload: {} });
    expect((await f.needs.sync(owner)).raised).toBe(1);
    for (const pane of ["pane:p1", "pane:p2"]) {
      await f.needs.carry(owner, pane);
      await f.service.resolve(owner, agentNeedsYouKey(pane), "its pane is gone");
    }
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: [] });
    expect((await f.waiting()).map((card) => [card.dedupeKey, card.title]).sort()).toEqual([[planNoticeKey("clipboard:planAAAA"), "Plan clipboard:planAAAA"],
      [planNoticeKey("clipboard:planBBBB"), "Press the key"]]);
  });

  it("fix 2: a closing pane's open cards move to its plan's item instead of vanishing", async () => {
    const f = fixture([plan("clipboard:planAAAA", { paneId: "pane:p1", waitsOn: null })]);
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:p1", source: "AGENT", kind: "NEEDS_HANDS", severity: "ATTENTION", title: "Pay the invoice",
      body: "The Hetzner invoice needs your card", link: { roomId: "room:r1", paneId: "pane:p1", target: "url:https://accounts.hetzner.example/invoice" }, dedupeKey: agentNeedsYouKey("pane:p1"), telegram: null, payload: {} });
    expect(await f.needs.carry(owner, "pane:p1")).toBe(1);
    await f.service.resolve(owner, agentNeedsYouKey("pane:p1"), "its pane is gone");
    const left = await f.waiting();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ dedupeKey: planNoticeKey("clipboard:planAAAA"), paneId: null, title: "Pay the invoice", payload: { planId: "clipboard:planAAAA", derived: false } });
    // Operator-approved 17/12: the moved card keeps the page it opens, so Go still lands on it.
    expect(left[0]!.link).toMatchObject({ roomId: "room:r1", target: "url:https://accounts.hetzner.example/invoice" });
    // A carried card stays while the plan is open, whatever its waitsOn says.
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: [] });
  });

  it("operator 16/11 21:55 WIB: a closing pane's copilot question moves too, opened (READ) or not, and only once; one Nous holds stays", async () => {
    const f = fixture([plan("clipboard:planAAAA", { paneId: "pane:p1", waitsOn: null })]);
    const question = await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:p1", source: "MAIL_COPILOT", kind: "QUESTION", severity: "ATTENTION",
      title: "Mail Copilot asks", body: "Reply to the landlord?", link: { roomId: "room:r1", paneId: "pane:p1" }, dedupeKey: "mail-copilot:question:q1", telegram: null, payload: {} });
    await f.service.setStatus(owner, question.id, "READ");
    const held = await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:p1", source: "MAIL_COPILOT", kind: "REVIEW_REQUESTED", severity: "ATTENTION",
      title: "Mail Copilot review", body: "Approve the draft", link: { roomId: "room:r1", paneId: "pane:p1" }, dedupeKey: "mail-copilot:review:r1", telegram: null,
      payload: { heldForNous: { until: new Date(Date.now() + 3_600_000).toISOString() } } });
    expect(await f.needs.carry(owner, "pane:p1")).toBe(1);
    // Operator-approved 22/12: the same card moves, read as it was.
    expect(await f.service.get(owner, question.id)).toMatchObject({ status: "READ", createdAt: question.createdAt, dedupeKey: planNoticeKey("clipboard:planAAAA") });
    expect((await f.service.get(owner, held.id))?.status).not.toBe("RESOLVED");
    expect((await f.waiting()).find((card) => card.dedupeKey === planNoticeKey("clipboard:planAAAA"))).toMatchObject({ title: "Mail Copilot asks", payload: { derived: false } });
    // PANE_CLOSED fires on every update of a closed pane: nothing moves twice.
    expect(await f.needs.carry(owner, "pane:p1")).toBe(0);
  });

  it("operator-approved 22/12: a closed pane's card moves in place with no alert, a re-ask under its own key refreshes it, and that key closes it", async () => {
    const f = fixture([]);
    const ask = { ownerUserId: owner, roomId: "room:r1", paneId: "pane:mail", source: "MAIL_COPILOT" as const, kind: "NEEDS_USER", severity: "ATTENTION" as const, title: "Sign the lease?", body: "The landlord waits",
      link: { roomId: "room:r1", paneId: "pane:mail" }, dedupeKey: "mail-copilot:thread:t1", telegram: null, payload: { ask: { question: "Sign the lease?", options: ["Sign", "Wait"], answer: { kind: "PANE" } } } };
    const card = await f.service.raise(ask);
    const own = await f.service.raise({ ...ask, paneId: "pane:cli", source: "AGENT", kind: "NEEDS_YOU", title: "Press the key", link: { roomId: "room:r1", paneId: "pane:cli" }, dedupeKey: agentNeedsYouKey("pane:cli") });
    const alerts = f.repository.telegram.length;
    expect([await f.needs.carry(owner, "pane:mail"), await f.needs.carry(owner, "pane:cli")]).toEqual([1, 1]);
    expect(await f.service.get(owner, card.id)).toMatchObject({ status: "OPEN", createdAt: card.createdAt, paneId: null, source: "NOUS", dedupeKey: "nous:closed-pane:pane:mail", payload: { ask: { answer: { kind: "NOUS" } } } });
    expect(f.repository.telegram).toHaveLength(alerts);
    // The pane's own key is its next ask's, another matter: closing it leaves the moved card.
    expect(await f.service.resolve(owner, agentNeedsYouKey("pane:cli"), "its pane is gone")).toBe(0);
    // The two Mail threads of 22/12 (cards 8646f6e0 and a0d34bd1): asked again by the new pane, one card and not two.
    const again = await f.service.raise({ ...ask, paneId: "pane:mail2", body: "The landlord wrote again" });
    expect(again).toMatchObject({ id: card.id, paneId: "pane:mail2", source: "MAIL_COPILOT", dedupeKey: ask.dedupeKey, body: "The landlord wrote again" });
    expect((await f.waiting()).map((entry) => entry.id).sort()).toEqual([card.id, own.id].sort());
    await f.needs.carry(owner, "pane:mail2");
    expect(await f.service.resolve(owner, ask.dedupeKey, "the thread was answered")).toBe(1);
    expect((await f.waiting()).map((entry) => entry.id)).toEqual([own.id]);
  });

  it("22/12: at start a moved card closes when its ask waits again on another card, never for the card it was moved from", async () => {
    const f = fixture([]);
    const base = { ownerUserId: owner, roomId: "room:r1", source: "MAIL_COPILOT" as const, kind: "NEEDS_USER", severity: "ATTENTION" as const, title: "Sign?", body: "", link: {}, telegram: null, payload: { ownTopic: true } };
    const [twin, original] = [await f.repository.raise({ ...base, paneId: "pane:new", dedupeKey: "mail-copilot:thread:t1" }), await f.repository.raise({ ...base, paneId: "pane:old", dedupeKey: "mail-copilot:thread:t2" })];
    const moved = async (key: string, id: string) => (await f.repository.raise({ ...base, paneId: null, source: "NOUS", kind: "NEEDS_HANDS", dedupeKey: `nous:plan:clipboard:${key}`, payload: { carried: [{ paneId: "pane:old", dedupeKey: `mail-copilot:thread:${key}`, id }] } })).notification;
    const [first, second] = [await moved("t1", "notification:gone"), await moved("t2", original.notification.id)];
    expect(await f.service.dropCarriedDuplicates(owner)).toBe(1);
    expect((await f.service.get(owner, first.id))?.status).toBe("RESOLVED");
    expect([(await f.service.get(owner, second.id))?.status, (await f.service.get(owner, twin.notification.id))?.status]).toEqual(["OPEN", "OPEN"]);
  });

  it("operator 8/12: a deleted room's cards (pane_id nulled, never carried) move to Needs you when they ask; older ones without an ask resolve", async () => {
    const f = fixture([]);
    const gone = { ownerUserId: owner, roomId: null, paneId: null, source: "MAIL_COPILOT" as const, kind: "NEEDS_USER", severity: "ATTENTION" as const,
      link: { roomId: "room:gone", paneId: "pane:gone" }, telegram: null };
    const asks = await f.service.raise({ ...gone, title: "Send the paid order?", body: "G. confirmed", dedupeKey: "mail-copilot:mailevt:a",
      payload: { ask: { question: "Send the paid order now?", answer: { kind: "NOUS" } } } });
    const old = await f.service.raise({ ...gone, title: "Mail Copilot needs you", body: "October run", dedupeKey: "mail-copilot:mailevt:b", payload: {} });
    expect(await f.waiting()).toEqual([]);
    expect(await f.needs.carryOrphans(owner)).toEqual({ carried: 1, resolved: 1 });
    expect(await f.service.get(owner, old.id)).toMatchObject({ status: "RESOLVED", payload: { resolvedReason: "its room was deleted before its ask was carried" } });
    expect(await f.waiting()).toMatchObject([{ id: asks.id, dedupeKey: "nous:closed-pane:pane:gone", title: "Send the paid order?" }]);
    expect(await f.needs.carryOrphans(owner)).toEqual({ carried: 0, resolved: 0 });
  });

  it("request 1feac683 (28/11 \"Andy needs sign-in\" carried from a deleted room): a closing pane's Room Agent card closes with it, its agent's ask still moves", async () => {
    const f = fixture([]);
    const screen = await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:p1", source: "ROOM_AGENT", kind: "SIGN_IN", severity: "ATTENTION", title: "Andy needs sign-in",
      body: "", link: { roomId: "room:r1", paneId: "pane:p1" }, dedupeKey: "room-agent-event:room_agent_event:e1", telegram: false, payload: { eventId: "room_agent_event:e1", status: "OPEN" } });
    expect(await f.needs.carry(owner, "pane:p1")).toBe(0);
    expect(await f.service.get(owner, screen.id)).toMatchObject({ status: "RESOLVED", payload: { resolvedReason: "its pane was closed" } });
    expect(await f.waiting()).toEqual([]);
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:p2", source: "AGENT", kind: "NEEDS_HANDS", severity: "ATTENTION", title: "Press the key",
      body: "Press the YubiKey", link: { roomId: "room:r1", paneId: "pane:p2" }, dedupeKey: agentNeedsYouKey("pane:p2"), telegram: null, payload: {} });
    expect(await f.needs.carry(owner, "pane:p2")).toBe(1);
  });

  it("operator 16/11 21:55 WIB: no plan card while a card on the plan's pane asks, even one Nous holds, or one its wait names by short id", async () => {
    const f = fixture([plan("clipboard:planAAAA", { paneId: "pane:p1" })]);
    const held = await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:p1", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Sign in",
      body: "Sign in on hz", link: { roomId: "room:r1", paneId: "pane:p1" }, dedupeKey: agentNeedsYouKey("pane:p1"), telegram: null,
      payload: { heldForNous: { until: new Date(Date.now() + 3_600_000).toISOString() } } });
    expect((await f.needs.sync(owner)).raised).toBe(0);
    await f.service.resolve(owner, held.dedupeKey!, "test");
    expect((await f.needs.sync(owner)).raised).toBe(1);
    const elsewhere = await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:p9", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Vault",
      body: "Turn Vault sync on", link: { roomId: "room:r1", paneId: "pane:p9" }, dedupeKey: agentNeedsYouKey("pane:p9"), telegram: null, payload: {} });
    f.state.plans = [plan("clipboard:planBBBB", { waitsOn: { kind: "OPERATOR", what: `Card ${elsewhere.id.slice("notification:".length, "notification:".length + 8)}: Vault sync`, until: null } as never })];
    expect(await f.needs.sync(owner)).toMatchObject({ raised: 0 });
    // 2026-11-27 REVIEW (plan I86UpEfZU2ke): a wait naming an open decision by short id is asked by that decision, not by a second card.
    f.decisions.push({ id: "nous_decision:61db5eaf239b4eaba6b57d97", refs: {}, status: "OPEN" } as NousDecision);
    f.state.plans = [plan("clipboard:planCCCC", { waitsOn: { kind: "OPERATOR", what: "Απόφαση 61db5eaf (Azure 1b) ανοιχτή από 24/11", until: null } as never })];
    expect(await f.needs.sync(owner)).toMatchObject({ raised: 0 });
  });

  it("fix 3: Space's old text item clears, and a plan card clears when its plan closes", async () => {
    const f = fixture([plan("clipboard:planAAAA", { waitsOn: { kind: "NOUS", what: "Nous checks the prices", until: null } as never })]);
    for (const id of ["clipboard:planAAAA", "clipboard:planBBBB"]) {
      await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: null, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", title: id, body: "Pick",
        link: {}, dedupeKey: planNoticeKey(id), telegram: null, payload: { planId: id, ask: { question: "Pick?", options: ["Approve", "Reject"], recommended: "Approve", answer: { kind: "NOUS" } } } });
    }
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 1, missing: [] });
    expect((await f.waiting()).map((card) => card.dedupeKey)).toEqual([planNoticeKey("clipboard:planAAAA")]);
  });

  it("inbox upgrade step 3 (plan clipboard:LkwKdOOh2mXK): Nous's pane card asked for a closed plan closes with it; one for an open plan stays", async () => {
    const f = fixture([plan("clipboard:planAAAA", { waitsOn: null })]);
    for (const [pane, id] of [["pane:p1", "clipboard:planAAAA"], ["pane:p2", "clipboard:planBBBB"]]) {
      await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: pane, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", title: `Card ${id}`, body: "Solve it",
        link: { roomId: "room:r1", paneId: pane }, dedupeKey: `nous:pane:${pane}`, telegram: null, payload: { items: [{ text: "Solve it" }], checked: [], planId: id } });
    }
    expect((await f.needs.sync(owner)).resolved).toBe(1);
    expect((await f.waiting()).map((card) => card.dedupeKey)).toEqual(["nous:pane:pane:p1"]);
  });

  it("operator 13/11 15:37 WIB: an answered decision of plan S6PyXKwpBrit ends its wait on the operator, and its text item goes", async () => {
    const f = fixture([plan("clipboard:S6PyXKwpBrit", { waitsOn: { kind: "OPERATOR", what: "EXTERNAL decision (13/11 12:50 WIB): submit the case", until: null } })]);
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: null, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION", title: "EXTERNAL decision",
      body: "submit the case", link: {}, dedupeKey: planNoticeKey("clipboard:S6PyXKwpBrit"), payload: { planId: "clipboard:S6PyXKwpBrit", derived: true }, telegram: null });
    const repository = new InMemoryNousRepository();
    const store = { getClipboardItem: (_owner: string, id: string) => f.state.plans.find((entry) => entry.id === id) ?? null,
      updateClipboardItemProgress: (_owner: string, id: string, patch: { waitsOn?: null }) => { f.state.plans = f.state.plans.map((entry) => entry.id === id ? { ...entry, ...patch } : entry); return null; } };
    closePlanWaitOnAnswer(repository, store as never);
    const ask = (planId: string) => repository.createDecision({ ownerUserId: owner, category: "EXTERNAL", title: "Submit the case?", body: "", options: [], recommendation: null,
      action: null, refs: { planId } } as never);
    const other = await ask("clipboard:other0001");
    await repository.answerDecision(owner, other.id, { status: "APPROVED", answer: null });
    expect(f.state.plans[0]!.waitsOn).not.toBeNull();
    const decision = await ask("clipboard:S6PyXKwpBrit");
    expect((await repository.answerDecision(owner, decision.id, { status: "APPROVED", answer: null }))?.status).toBe("APPROVED");
    expect(f.state.plans[0]!.waitsOn).toBeNull();
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 1, missing: [] });
    expect(await f.waiting()).toEqual([]);
  });

  it("26/11 (plan m9BqtYYcfwzX): a wait naming several decisions ends only when none of them is still open", async () => {
    const f = fixture([plan("clipboard:m9BqtYYcfwzX")]);
    const repository = new InMemoryNousRepository();
    const store = { getClipboardItem: (_owner: string, id: string) => f.state.plans.find((entry) => entry.id === id) ?? null,
      updateClipboardItemProgress: (_owner: string, id: string, patch: object) => { f.state.plans = f.state.plans.map((entry) => entry.id === id ? { ...entry, ...patch } : entry); return null; } };
    closePlanWaitOnAnswer(repository, store as never);
    const ask = () => repository.createDecision({ ownerUserId: owner, category: "DIRECTION", title: "Tokens", body: "", options: [], recommendation: null,
      action: null, refs: { planId: "clipboard:m9BqtYYcfwzX" } } as never);
    const [first, second] = [await ask(), await ask()];
    f.state.plans = [plan("clipboard:m9BqtYYcfwzX", { waitsOn: { kind: "OPERATOR", what: `Answer the 2 decisions ${first.id} and ${second.id}`, until: null } })];
    await repository.answerDecision(owner, first.id, { status: "APPROVED", answer: null });
    expect(f.state.plans[0]!.waitsOn).not.toBeNull();
    await repository.answerDecision(owner, second.id, { status: "DECLINED", answer: null });
    expect(f.state.plans[0]!.waitsOn).toBeNull();
  });

  it("operator 13/11 nous_msg:0fa7d370 (Partner Advantage, decision c65eeee0): an approved decision meets the parked plan's operator condition and resolves Nous's card", async () => {
    const parked = { reason: "Waits on the operator", since: "2026-11-13T05:00:00.000Z", resumedAt: null, conditions: [
      { id: "c1", who: "OPERATOR", what: "Submit the case", check: { kind: "MANUAL" }, state: "OPEN", checkedAt: null, metAt: null, evidence: null },
      { id: "c2", who: "PLAN", what: "Plan clipboard:dep00001 is done", check: { kind: "PLAN", planId: "clipboard:dep00001" }, state: "OPEN", checkedAt: null, metAt: null, evidence: null }] };
    const f = fixture([plan("clipboard:S6PyXKwpBrit", { waitsOn: null, parked } as never), plan("clipboard:carried01", { parked } as never)]);
    const raise = (planId: string, payload: Record<string, unknown>) => f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: null, source: "NOUS", kind: "NEEDS_YOU",
      severity: "ATTENTION", title: "Partner Advantage", body: "Submit the case?", link: {}, dedupeKey: planNoticeKey(planId), payload: { planId, ...payload }, telegram: null });
    await raise("clipboard:S6PyXKwpBrit", { derived: false });
    await raise("clipboard:carried01", { derived: false, carried: [{ paneId: "pane:gone", dedupeKey: "nous:pane:pane:gone", id: "notification:x" }] });
    const repository = new InMemoryNousRepository();
    const store = { getClipboardItem: (_owner: string, id: string) => f.state.plans.find((entry) => entry.id === id) ?? null,
      updateClipboardItemProgress: (_owner: string, id: string, patch: object) => { f.state.plans = f.state.plans.map((entry) => entry.id === id ? { ...entry, ...patch } : entry); return null; } };
    closePlanWaitOnAnswer(repository, store as never, f.service);
    const ask = (planId: string) => repository.createDecision({ ownerUserId: owner, category: "EXTERNAL", title: "Submit the case?", body: "", options: [], recommendation: null,
      action: null, refs: { planId } } as never);
    const conditions = (id: string) => f.state.plans.find((entry) => entry.id === id)!.parked!.conditions;
    // A cancelled decision leaves the wait and the card.
    await repository.answerDecision(owner, (await ask("clipboard:S6PyXKwpBrit")).id, { status: "CANCELLED", answer: null });
    expect(conditions("clipboard:S6PyXKwpBrit")[0]!.state).toBe("OPEN");
    expect((await f.waiting()).length).toBe(2);
    const approved = await ask("clipboard:S6PyXKwpBrit");
    await repository.answerDecision(owner, approved.id, { status: "APPROVED", answer: null });
    expect(conditions("clipboard:S6PyXKwpBrit").map((entry) => [entry.id, entry.state, entry.evidence])).toEqual([["c1", "MET", `Decision ${approved.id} approved`], ["c2", "OPEN", null]]);
    // A card carried from a closed pane holds that pane's own ask: its plan's condition is met, the card stays.
    await repository.answerDecision(owner, (await ask("clipboard:carried01")).id, { status: "APPROVED", answer: null });
    expect(conditions("clipboard:carried01")[0]!.state).toBe("MET");
    expect((await f.waiting()).map((card) => card.dedupeKey)).toEqual([planNoticeKey("clipboard:carried01")]);
  });

  it("2026-11-25 REVIEW: resolves agent/closed-pane cards of completed plans, skips carrying completed-plan cards, and marks carried Start now? cards recommendedDefault", async () => {
    const f = fixture([plan("clipboard:openPlan1", { paneId: "pane:pOpen", waitsOn: null })]);
    // Open agent Start now? card on a completed plan (not in open plans) -> sync resolves it.
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:pDone", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Done pane needs you",
      body: "Turn on switches", link: { roomId: "room:r1", paneId: "pane:pDone" }, dedupeKey: agentNeedsYouKey("pane:pDone"), telegram: null,
      payload: { planId: "clipboard:donePlan1", ask: { question: "Start now?", options: ["Go now", "Later today"], recommended: "Go now", answer: { kind: "PANE" } } } });
    // Closing pane with a card bound to a completed plan -> carry skips it (never creates a closed-pane card).
    expect(await f.needs.carry(owner, "pane:pDone")).toBe(0);
    expect((await f.needs.sync(owner)).resolved).toBe(1);
    expect(await f.waiting()).toEqual([]);
    // Closing pane with an open Start now? card on an open plan -> carried card marks recommendedDefault: true (no live pane target).
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:pOpen", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Open pane needs you",
      body: "Turn on switches", link: { roomId: "room:r1", paneId: "pane:pOpen" }, dedupeKey: agentNeedsYouKey("pane:pOpen"), telegram: null,
      payload: { planId: "clipboard:openPlan1", ask: { question: "Start now?", options: ["Go now", "Later today"], recommended: "Go now", answer: { kind: "PANE" } } } });
    expect(await f.needs.carry(owner, "pane:pOpen")).toBe(1);
    await f.service.resolve(owner, agentNeedsYouKey("pane:pOpen"), "its pane is gone");
    const carried = (await f.waiting()).find((card) => card.dedupeKey === planNoticeKey("clipboard:openPlan1"));
    expect(carried?.payload).toMatchObject({ recommendedDefault: true, ask: { question: "Start now?", answer: { kind: "NOUS" } } });
    expect((carried?.payload.ask as Record<string, unknown>).recommended).toBeUndefined();
  });

  it("12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): a carried card is titled by its subject and its brief names the pane that asked", async () => {
    const f = fixture([plan("clipboard:openPlan2", { paneId: "pane:pAsk", waitsOn: null })]);
    const brief = { subject: "The lab's power switches", origin: { source: "AGENT", room: "Lab", pane: "Power work", agent: "Kate", triggers: [] }, why: "", gaps: [] };
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:pAsk", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Turn on switches 3 and 4",
      body: "Turn on switches 3 and 4, then say done", link: { roomId: "room:r1", paneId: "pane:pAsk" }, dedupeKey: agentNeedsYouKey("pane:pAsk"), telegram: null,
      payload: { planId: "clipboard:openPlan2", brief, ask: { question: "Turn on switches 3 and 4?", options: ["Done", "Later"], answer: { kind: "PANE" } } } });
    expect(await f.needs.carry(owner, "pane:pAsk")).toBe(1);
    const carried = (await f.waiting()).find((card) => card.dedupeKey === planNoticeKey("clipboard:openPlan2"))!;
    expect(carried.title).toBe("The lab's power switches");
    expect(needsYouBrief(carried).origin).toMatchObject({ source: "NOUS", room: "Lab", pane: "Power work", agent: "Kate" });
  });

  it("operator 30/11 10:10 WIB (b1e8cc16, «δεν καταλαβαινω τι θελεις να κανω»): no twin of a closed card, the waiting step as Why, answers that fit the ask", async () => {
    const steps = [{ id: "s5", order: 5, title: "Weekly count", status: "BLOCKED", notes: "W47: 3,507 page views", instructions: "Every Monday" },
      { id: "s18", order: 18, title: "Pinterest batch", status: "BLOCKED" }, { id: "s72", order: 72, title: "Applications in batches of 10-15", status: "IN_PROGRESS",
        notes: "GoAffPro 8 stores wait", instructions: "Apply to 10-15 programs" }];
    const what = "Operator's order to open 8 new GoAffPro accounts (card notification:c154350bd0d7435886ac5696), then Bob runs step 72";
    const f = fixture([plan("clipboard:g8S69Tp0HRwg", { steps: steps as never, waitsOn: { kind: "OPERATOR", what, until: null } as never })]);
    // The card it names is closed: no card, and Nous hears why (the Score's lever).
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: ["clipboard:g8S69Tp0HRwg"] });
    expect(f.needs.missing(owner, "clipboard:g8S69Tp0HRwg")).toBe("the wait names c154350b, which is no longer open");
    // Bob's ask open again: it is the plan's item, Space raises nothing beside it.
    const bob = await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:bob", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Bob needs you",
      body: "May Bob open 8 GoAffPro accounts?", link: { roomId: "room:r1", paneId: "pane:bob" }, dedupeKey: "agent:needs-you:pane:bob", telegram: null, payload: {} });
    f.state.plans = [plan("clipboard:g8S69Tp0HRwg", { steps: steps as never, waitsOn: { kind: "OPERATOR", what: what.replace("c154350bd0d7435886ac5696", bob.id.split(":")[1]!), until: null } as never })];
    expect(await f.needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: [] });
    // Without a named card: an order to give is an approval, and Why is step 72 (named), never step 5 (first BLOCKED) or its notes.
    f.state.plans = [plan("clipboard:g8S69Tp0HRwg", { steps: steps as never, waitsOn: { kind: "OPERATOR", what: "Operator's order to open 8 new GoAffPro accounts, then Bob runs step 72", until: null } as never })];
    expect((await f.needs.sync(owner)).raised).toBe(1);
    const card = (await f.waiting()).find((item) => item.dedupeKey === planNoticeKey("clipboard:g8S69Tp0HRwg"))!;
    expect(card.payload).toMatchObject({ why: 'Step 72 "Applications in batches of 10-15": Apply to 10-15 programs',
      ask: { question: "Operator's order to open 8 new GoAffPro accounts, then Bob runs step 72", options: ["Approve", "Decline", "Do it yourself"] } });
    expect((card.payload.ask as { recommended?: string }).recommended).toBeUndefined();
  });

  it("30/11: answers follow the ask, the question drops internal tags, and an old three-button card is raised again with the new answers", async () => {
    expect(waitAsksApproval("Approval of the personalization plan")).toBe(true);
    expect(waitAsksApproval("Ο χειριστής διαβάζει τα 7 drafts πριν σταλεί οποιοδήποτε")).toBe(true);
    expect(waitAsksApproval("Press Sync the Vault on the spaceapp-hz row")).toBe(false);
    expect(waitAsksApproval("Operator answers whether Nous may ask to save and close an operator-prompted pane idle 12 h (step 2); code only if yes")).toBe(true);
    expect(planWaitQuestion("[mail3] SES account: phone MFA (you mark it) (reason: step 8 waits)")).toBe("SES account: phone MFA");
    expect(waitNamedIds("Answer decision 61db5eaf; κάρτα e13f3e9c, nous_decision:74bb860cab")).toEqual(["61db5eaf", "e13f3e9c", "74bb860c"]);
    const f = fixture([plan("clipboard:oldCard01")]);
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: null, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Plan clipboard:oldCard01",
      body: "Choose the hosting plan", link: { roomId: "room:r1" }, dedupeKey: planNoticeKey("clipboard:oldCard01"), telegram: null,
      payload: { planId: "clipboard:oldCard01", derived: true, what: "Choose the hosting plan", why: "Step 1", ask: { question: "This plan waits on you: Choose the hosting plan",
        options: ["Done", "Need help from an agent", "Not now"], answer: { kind: "NOUS" } } } });
    expect((await f.needs.sync(owner)).raised).toBe(1);
    expect((await f.waiting())[0]!.payload.ask).toEqual({ question: "Choose the hosting plan", options: ["Done", "Do it yourself"], answer: { kind: "NOUS" } });
  });

  it("30/11 phase 2: Nous's structured ask (waitsOn.ask) is the card: its question, its answers and its step, whatever the wait's words", async () => {
    const steps = [{ id: "s5", order: 5, title: "Weekly count", status: "BLOCKED" }, { id: "s72", order: 72, title: "Applications", status: "IN_PROGRESS", instructions: "Apply in batches" }];
    const waitsOn = (answer: string) => ({ kind: "OPERATOR", what: "Low mode until the operator lifts it", until: null, ask: { question: "Θα ανοίξει ο Bob 8 λογαριασμούς GoAffPro;", answer, step: 72 } });
    const f = fixture([plan("clipboard:askPlan01", { steps: steps as never, waitsOn: waitsOn("APPROVE") as never })]);
    expect((await f.needs.sync(owner)).raised).toBe(1);
    const [card] = await f.waiting();
    expect(card!.payload).toMatchObject({ why: 'Step 72 "Applications": Apply in batches', ask: { question: "Θα ανοίξει ο Bob 8 λογαριασμούς GoAffPro;", options: ["Approve", "Decline", "Do it yourself"] } });
    expect(card!.body.startsWith("Θα ανοίξει ο Bob 8 λογαριασμούς GoAffPro;\n\nWhy: Step 72")).toBe(true);
    // A new answer kind for the same words raises the card again with it.
    f.state.plans = [plan("clipboard:askPlan01", { steps: steps as never, waitsOn: { ...waitsOn("TEXT"), ask: { question: "Ποιο email;", answer: "TEXT", step: 72 } } as never })];
    expect((await f.needs.sync(owner)).raised).toBe(1);
    expect((await f.waiting())[0]!.payload.ask).toEqual({ question: "Ποιο email;", options: ["Do it yourself"], answerKind: "text", answer: { kind: "NOUS" } });
    // Addendum 30/11 (c): a code card takes the code, no options, and the code goes to the plan's pane.
    f.state.plans = [plan("clipboard:askPlan01", { steps: steps as never, waitsOn: { ...waitsOn("CODE"), ask: { question: "Ο κωδικός SMS της Wise", answer: "CODE", step: 72 } } as never })];
    expect((await f.needs.sync(owner)).raised).toBe(1);
    const [codeCard] = await f.waiting();
    expect(codeCard!.payload).toMatchObject({ codePane: "pane:plan0", ask: { question: "Ο κωδικός SMS της Wise", code: true } });
    expect((codeCard!.payload.ask as { options?: unknown }).options).toBeUndefined();
    // (b) a hands card: its exact page and its numbered steps.
    f.state.plans = [plan("clipboard:askPlan01", { steps: steps as never, waitsOn: { ...waitsOn("DONE"), ask: { question: "Πλήρωσε το τιμολόγιο Hetzner", answer: "DONE", step: 72,
      url: "https://accounts.hetzner.com/invoice", steps: ["Άνοιξε το τιμολόγιο", "Πάτα Pay"] } } as never })];
    const pages: unknown[] = [];
    const g = createPlanNeedsYou({ notifications: f.service, plans: async () => f.state.plans, decisions: async () => [], page: async (_owner, ask) => { pages.push(ask); return { roomId: "room:r1", paneId: "pane:b", target: "tab:t1" }; } });
    expect((await g.sync(owner)).raised).toBe(1);
    expect(pages).toEqual([expect.objectContaining({ target: "url:https://accounts.hetzner.com/invoice" })]);
    const [hands] = await f.waiting();
    expect(hands!.body.startsWith("Πλήρωσε το τιμολόγιο Hetzner\n\n1. Άνοιξε το τιμολόγιο\n2. Πάτα Pay\n\nWhy: Step 72")).toBe(true);
    expect(hands!.payload.ask).toMatchObject({ options: ["Done", "Do it yourself"] });
  });

  it("operator 22/12 (nous_decision:7e4616e0): a plan with no pane gets a card only for its structured ask, the page as a link in the text; a code still needs a pane", async () => {
    const noPane = (id: string, ask?: Record<string, unknown>) => plan(id, { paneId: null, paneTitle: null, waitsOn: { kind: "OPERATOR", what: "ERP credit notes", until: null, ...(ask ? { ask } : {}) } as never });
    const url = "https://erp.example.test/credit-notes";
    const f = fixture([noPane("clipboard:askLink1", { question: "Post the credit notes", answer: "DONE", url, steps: ["Open the list", "Press Post"] }),
      noPane("clipboard:askYes01", { question: "Post them today?", answer: "APPROVE" }), noPane("clipboard:noAsk001"),
      noPane("clipboard:askCode1", { question: "The ERP sign-in code", answer: "CODE", url })]);
    expect(await f.needs.sync(owner)).toEqual({ raised: 2, resolved: 0, missing: ["clipboard:noAsk001", "clipboard:askCode1"] });
    const cards = await f.waiting();
    const link = cards.find((card) => card.payload.planId === "clipboard:askLink1")!;
    expect(link.body).toBe(`Post the credit notes\n\nPage: ${url}\n\n1. Open the list\n2. Press Post\n\nWhy: Step 1 "Pick the host"`);
    expect(link).toMatchObject({ paneId: null, link: { roomId: "room:r1" }, payload: { ask: { question: "Post the credit notes", options: ["Done", "Do it yourself"], answer: { kind: "NOUS" } } } });
    expect(link.payload.browserPage).toBeUndefined();
    expect(cards.find((card) => card.payload.planId === "clipboard:askYes01")!.body).toBe('Post them today?\n\nWhy: Step 1 "Pick the host"');
    expect(f.needs.missing(owner, "clipboard:noAsk001")).toBe("the plan has no pane to act in");
    expect(f.needs.missing(owner, "clipboard:askCode1")).toBe("a code has no pane to go to");
    expect(await f.needs.sync(owner)).toMatchObject({ raised: 0, resolved: 0 });
  });

  it("17/12 regression: a COPILOT_DECISION card carried from a closed pane keeps its target so the operator's Approve reaches decideCopilot", async () => {
    const f = fixture([plan("clipboard:ruleApprove1", { paneId: "pane:mailPane", waitsOn: null })]);
    // A Mail Copilot rule-approval card with COPILOT_DECISION target on a pane that is about to close.
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:mailPane", source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION",
      title: "Αρχειοθέτηση examplestore.example", body: "Rule proposed: archive every mail from the sender examplestore.example into the archive folder",
      link: { roomId: "room:r1", paneId: "pane:mailPane" }, dedupeKey: "mail-copilot:rule:mailrule:test123", telegram: null,
      payload: { ask: { question: "Approve this mail rule?", options: ["Approve", "Decline"],
        answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "RULE", itemId: "mailrule:test123" } } } });
    // A second rule card of the same pane: each is carried alone (17/12: six merged rule cards, one Approve decided only the first).
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:mailPane", source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION",
      title: "Archive shop.example", body: "Label invoices from shop.example",
      link: { roomId: "room:r1", paneId: "pane:mailPane" }, dedupeKey: "mail-copilot:rule:mailrule:other456", telegram: null,
      payload: { ask: { question: "Approve the other rule?", options: ["Approve", "Decline"],
        answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "RULE", itemId: "mailrule:other456" } } } });
    expect(await f.needs.carry(owner, "pane:mailPane")).toBe(2);
    expect((await f.waiting()).map((card) => card.dedupeKey).sort()).toEqual(["nous:closed-pane:pane:mailPane:mail-copilot:rule:mailrule:other456",
      "nous:closed-pane:pane:mailPane:mail-copilot:rule:mailrule:test123"]);
    const carried = (await f.waiting()).find((card) => card.dedupeKey === "nous:closed-pane:pane:mailPane:mail-copilot:rule:mailrule:test123");
    expect(carried).toMatchObject({ paneId: null, payload: { carried: [{ dedupeKey: "mail-copilot:rule:mailrule:test123" }] } });
    expect(carried!.payload.planId).toBeUndefined();
    // A newer card that reads alike never closes a carried rule card as its duplicate.
    await f.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: null, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", title: "Rule",
      body: "Rule proposed: archive every mail from the sender examplestore.example into the archive folder", link: { roomId: "room:r1" },
      dedupeKey: "nous:plan:clipboard:other", telegram: null, payload: {} });
    await f.service.dropCarriedDuplicates!(owner);
    expect((await f.waiting()).filter((card) => card.dedupeKey?.startsWith("nous:closed-pane:"))).toHaveLength(2);
    // The carried card MUST keep COPILOT_DECISION so answerNeedsYou routes to decideCopilot, not Nous.
    expect(carried!.payload.ask).toMatchObject({
      question: "Approve this mail rule?",
      answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "RULE", itemId: "mailrule:test123" },
    });
    // A PANE-targeted card (like Start now?) should still become NOUS since the pane is gone.
    const f2 = fixture([plan("clipboard:paneTarget1", { paneId: "pane:pGone", waitsOn: null })]);
    await f2.service.raise({ ownerUserId: owner, roomId: "room:r1", paneId: "pane:pGone", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Pane needs you", body: "Start now?",
      link: { roomId: "room:r1", paneId: "pane:pGone" }, dedupeKey: agentNeedsYouKey("pane:pGone"), telegram: null,
      payload: { planId: "clipboard:paneTarget1", ask: { question: "Start now?", options: ["Go now"], recommended: "Go now", answer: { kind: "PANE" } } } });
    expect(await f2.needs.carry(owner, "pane:pGone")).toBe(1);
    await f2.service.resolve(owner, agentNeedsYouKey("pane:pGone"), "its pane is gone");
    const paneCarried = (await f2.waiting()).find((card) => card.dedupeKey === planNoticeKey("clipboard:paneTarget1"));
    expect(paneCarried!.payload.ask).toMatchObject({ answer: { kind: "NOUS" } });
  });
});
