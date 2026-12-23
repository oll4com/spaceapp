// Operator 21/12 («γιατι μου ερχονται διπλα τα Needs you!! τωρα απαντησα και ηρθε ξανα!!»): an INBOX and a GOAL turn asked one question in two
// wordings 38 s apart (nous_decision:b1145efb, 121e4efd). Asks of one owner run one at a time, and an ask holds on decisions its turn did not see.
import { describe, expect, it, vi } from "vitest";
import type { NousDecision } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator";
function fixture(delayMs = 0) {
  const decisions: NousDecision[] = [];
  let next = 0;
  const ask = vi.fn(async (input: Pick<NousDecision, "title" | "refs">) => {
    if (delayMs) await new Promise((tick) => setTimeout(tick, delayMs));
    const decision = { id: `nous_decision:ask${String(next++).padStart(5, "0")}`, ownerUserId: owner, category: "DIRECTION", title: input.title, body: "", options: [],
      recommendation: null, refs: input.refs, action: null, status: "OPEN", answer: null, outcome: null, createdAt: new Date().toISOString(), answeredAt: null } as NousDecision;
    decisions.unshift(decision);
    return decision;
  });
  const tools = createNousTools({ ask, decisions: async () => decisions, rooms: async () => [], listPanes: async () => [] } as unknown as NousToolDeps);
  const turn = (turnId: string, reason: string, startedAt: string) => ({ owner, turnId, callId: `toolu_${turnId}`, traceId: "trace:t", turn: { reason, operatorMessage: null, startedAt } });
  const question = (ctx: ReturnType<typeof turn>, title: string, extra: Record<string, unknown> = {}) => tools.execute("space_ask_operator", { category: "DIRECTION", title,
    body: "examplestore.example fr/de/es pages", recommendation: "Google only.", prediction: { optionId: "approve", confidence: 70 }, checked: ["The site: fr/de/es carry noindex"], ...extra }, ctx as never);
  return { decisions, ask, question, turn };
}
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

describe("one ask at a time, and none over a decision the turn did not see (21/12)", () => {
  it("the two noindex wordings: the second turn is held on the first turn's decision until it names it as another question", async () => {
    const f = fixture();
    const inbox = f.turn("nous_turn:d1a12a9e", "INBOX", ago(30_000));
    const goal = f.turn("nous_turn:5e5203ef", "GOAL", ago(5_000));
    expect(await f.question(inbox, "examplestore: σελίδες fr/de/es με googlebot-noindex αντί γενικού noindex;")).toMatchObject({ ok: true });
    const first = f.decisions[0]!.id;
    const held = await f.question(goal, "noindex στις σελίδες άλλων γλωσσών: μόνο για Google (googlebot) ή για όλους;");
    expect(held).toMatchObject({ ok: false, refused: true, display: "1 decision came since this turn started", result: expect.stringContaining(`"distinctFrom": ["${first}"]`) });
    expect(f.ask).toHaveBeenCalledTimes(1);
    // The turn's own decision is no news to it; a question the model names as another goes on.
    expect(await f.question(inbox, "examplestore: hreflang on the English pages?")).toMatchObject({ ok: true });
    expect(await f.question(goal, "Shop feed: renew the Skroutz key?", { distinctFrom: [first, f.decisions[0]!.id] })).toMatchObject({ ok: true });
  });

  it("an answer the operator gave after the turn started holds its ask too", async () => {
    const f = fixture();
    const before = f.turn("nous_turn:early", "INBOX", ago(60_000));
    await f.question(before, "examplestore: googlebot-noindex on fr/de/es?");
    Object.assign(f.decisions[0]!, { status: "ANSWERED", answer: "Google only", answeredAt: new Date().toISOString() });
    const later = f.turn("nous_turn:goal", "GOAL", ago(10_000));
    expect(await f.question(later, "noindex on the other languages: Google only?")).toMatchObject({ ok: false, result: expect.stringContaining('ANSWERED: "Google only"') });
    // A turn that started after the answer saw it in its world: no hold.
    expect(await f.question(f.turn("nous_turn:next", "GOAL", new Date(Date.now() + 1).toISOString()), "Shop feed: renew the Skroutz key?")).toMatchObject({ ok: true });
  });

  it("two turns asking at once: the checks and the insert run one after the other, so only one decision is made", async () => {
    const f = fixture(20);
    const startedAt = ago(1_000);
    const [a, b] = await Promise.all([f.question(f.turn("nous_turn:inbox", "INBOX", startedAt), "examplestore: googlebot-noindex on fr/de/es?"),
      f.question(f.turn("nous_turn:goal", "GOAL", startedAt), "noindex on the other languages: Google only?")]);
    expect([a.ok, b.ok]).toEqual([true, false]);
    expect(f.ask).toHaveBeenCalledTimes(1);
  });
});

describe("a question on a record the operator already answered (goal ee5a573e)", () => {
  const answered = async (refs: Record<string, unknown>, body = "the ad", over: Partial<NousDecision> = {}) => {
    const f = fixture();
    const ctx = f.turn("nous_turn:later", "GOAL", new Date(Date.now() + 1_000).toISOString());
    await f.question(ctx, "Golf Plus: lower the price?", { refs });
    Object.assign(f.decisions[0]!, { body, status: "ANSWERED", answer: "It stays 2,400", answeredAt: ago(28 * 3_600_000), ...over });
    return { ...f, ctx, id: f.decisions[0]!.id };
  };
  const plan = { planId: "clipboard:PW27POretOHM" };

  it("holds on the same plan in other words, and passes once it names that answer as another question", async () => {
    const f = await answered(plan);
    const again = (extra = {}) => f.question(f.ctx, "Four weeks with no buyer, what now?", { refs: plan, ...extra });
    expect(await again()).toMatchObject({ ok: false, refused: true, result: expect.stringMatching(/It stays 2,400.*"distinctFrom": \["nous_decision:ask00000"\]/s) });
    expect(f.ask).toHaveBeenCalledTimes(1);
    expect(await again({ distinctFrom: [f.id] })).toMatchObject({ ok: true });
  });

  it("reads a project id both texts write (4a68c68e after the approved 36cd7d4c)", async () => {
    const f = await answered({}, "Typed reasons, engproj:iWnhLi_gWAZQ.", { status: "APPROVED", answer: null });
    expect(await f.question(f.ctx, "Pane Watch core changes", { body: "For engproj:iWnhLi_gWAZQ." })).toMatchObject({ ok: false, refused: true });
  });

  it("lets another plan, an answer past 7 days, a withdrawn ask and an ask with no record through", async () => {
    for (const [refs, over] of [[{ planId: "clipboard:AnotherPlan1" }, {}], [plan, { answeredAt: ago(8 * 86_400_000) }], [plan, { status: "CANCELLED" }], [undefined, {}]] as const) {
      const f = await answered(plan, "the ad", over as Partial<NousDecision>);
      expect(await f.question(f.ctx, "Four weeks with no buyer, what now?", { refs })).toMatchObject({ ok: true });
    }
  });
});
