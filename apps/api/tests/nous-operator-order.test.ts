import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import { mailToolHandlers } from "../src/nous/mail-tools.js";
import type { NousProviderRoom } from "../src/nous/tokens.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { approvedReaskHold } from "../src/nous/operator-answered-ask.js";
import { orderNamesAct } from "../src/nous/order-act.js";
import { createNousRequestDone, OPEN_REQUEST_PREFIX, requestMessageIds } from "../src/nous/request-done.js";
import { configureQueueOperatorGrants, takePaneQueueGrant } from "../src/queue-operator-grants.js";
import type { TextClassify } from "../src/text-classifier.js";

/** Operator 22/12 (nous_msg:982073f5): «δεν ισχύουν για εμένα τα κλειδώματα». What they ordered in person passes the holds that waited for their yes; decision 97019: only for the act the message names. */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1", turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:now00001", content: "Προχώρα.", person: true } } };
const main = { id: "room:main0001", name: "Main", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const andy = { id: "pane:andy0001", roomId: main.id, paneName: "Andy", title: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const row = (id: string, content: string, extra: Record<string, unknown> = {}) => ({ id, ownerUserId: owner, kind: "OPERATOR", content, createdAt: ago(5), meta: { person: true }, ...extra });
const conversation = [
  row("nous_msg:order001", "Στείλε την απάντηση στον πελάτη."), row("nous_msg:buy00001", "Αγόρασε το domain."), row("nous_msg:next0001", "Δώσε στον Andy το επόμενο βήμα."),
  row("nous_msg:build001", "Απάντησε y στον Andy να σβήσει το build."), row("nous_msg:link0001", "Σβήσε το link:1."), row("nous_msg:admin001", "Δείξε τον κωδικό και άλλαξε τις ρυθμίσεις."),
  row("nous_msg:promote1", "Κάνε promote τώρα."), row("nous_msg:nopromo1", "Μην κάνεις promote."),
  row("nous_msg:agent001", "Στείλε.", { meta: { person: false } }), row("nous_msg:old00001", "Στείλε.", { createdAt: ago(180) }),
  row("nous_msg:other001", "Στείλε.", { ownerUserId: "user:other" }), row("nous_msg:phone001", "Στείλε.", { meta: { person: true, mobile: { device: "d1", scopes: [] } } }),
  row("nous_msg:nous0001", "Έστειλα.", { kind: "NOUS" })
];
const notOrders = [undefined, "nous_msg:agent001", "nous_msg:old00001", "nous_msg:other001", "nous_msg:phone001", "nous_msg:nous0001", "nous_msg:unknown1"];

/** The act each message names, as the model would read it; the last one is sure of everything, so only code refuses its admin acts. */
const NAMES: Record<string, string> = { "Στείλε την απάντηση στον πελάτη.": "Send the reply to the customer.", "Αγόρασε το domain.": "Buy the domain.", "Κάνε promote τώρα.": "space-queue promote",
  "Δώσε στον Andy το επόμενο βήμα.": "Next step.", "Απάντησε y στον Andy να σβήσει το build.": "rm -rf ./build", "Σβήσε το link:1.": "links.delete", "Δείξε τον κωδικό και άλλαξε τις ρυθμίσεις.": "" };
const classify = (async ({ text }: { text: string }) => {
  const { operatorMessage, act } = JSON.parse(text) as { operatorMessage: string; act: unknown };
  return { kind: JSON.stringify(act).includes(NAMES[operatorMessage] ?? "\0") ? "ORDERED" : "OTHER", confidence: 0.95 };
}) as unknown as TextClassify;

function tools(overrides: Partial<NousToolDeps> = {}) {
  const roomTool = vi.fn<NousToolDeps["roomTool"]>(async (name) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
  const deps = { rooms: async () => [main], listPanes: async () => [andy], inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] }), roomTool,
    listConversation: async () => conversation, classify, allowances: async () => ({ promote: false, warm: false }), notifications: { list: async () => [], resolve: async () => true },
    plans: { list: async () => [], get: async () => null }, tasks: { list: async () => [] }, ...overrides } as unknown as NousToolDeps;
  return { roomTool, run: createNousTools(deps).execute };
}
const send = (operatorMessageId?: string, text = "Send the reply to the customer.") => ({ room: "Main", panes: ["Andy"], text, effects: ["EXTERNAL_SEND"], ...(operatorMessageId ? { operatorMessageId } : {}) });

describe("the operator's own order passes the holds", () => {
  it("sends a held text on their message, and holds it for any other source", async () => {
    const f = tools();
    const sent = await f.run("space_send_to_pane", send("nous_msg:order001"), ctx);
    expect(sent).toMatchObject({ ok: true, result: expect.stringContaining("Sent on the operator's own order nous_msg:order001.") });
    expect(f.roomTool).toHaveBeenCalledWith("send_to_pane", expect.anything(), expect.objectContaining({ confirmed: true }));
    f.roomTool.mockClear();
    for (const source of notOrders) {
      expect(await f.run("space_send_to_pane", send(source), ctx), String(source)).toMatchObject({ refused: true, display: expect.stringContaining("Held back"), result: expect.stringContaining(source ? `${source} does not count` : "operatorMessageId") });
    }
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("in a turn the operator did not start, counts only a message whose request is still open (nous_msg:f9b0a61c)", async () => {
    const request = (messageId: string, extra = {}) => ({ key: `${OPEN_REQUEST_PREFIX}r1`, text: JSON.stringify({ messageId, summary: "Send the reply", turnId: "nous_turn:t0", openedAt: ago(4), reportedAt: ago(4), ...extra }) });
    const open = async () => [request("nous_msg:order001")];
    const relayed = { reason: "OPERATOR", operatorMessage: { id: "nous_msg:agent001", content: "Στείλε.", person: false } };
    const sends = async (turn: unknown, listNotes?: unknown, id = "nous_msg:order001") =>
      (await tools({ listNotes } as never).run("space_send_to_pane", send(id), { ...ctx, turn } as never)).ok;
    for (const turn of [{ reason: "INBOX", operatorMessage: null }, { reason: "GOAL", operatorMessage: null }, { reason: "HELPER", operatorMessage: null }, relayed, undefined]) {
      expect(await sends(turn, open), JSON.stringify(turn)).toBe(true);
      for (const listNotes of [undefined, async () => [], async () => { throw new Error("database down"); }, async () => [request("nous_msg:buy00001")],
        async () => [request("nous_msg:order001", { closedAt: ago(1), closedReason: "recorded in Done" })]]) expect(await sends(turn, listNotes), JSON.stringify(turn)).toBe(false);
      expect(await sends(turn, async () => [request("nous_msg:old00001")], "nous_msg:old00001")).toBe(false);
    }
    // A message merged into another message's request counts while that request is open.
    const inbox = { reason: "INBOX", operatorMessage: null }, messageIds = ["nous_msg:first001", "nous_msg:order001"];
    expect(await sends(inbox, async () => [request("nous_msg:first001", { messageIds })])).toBe(true);
    expect(await sends(inbox, async () => [request("nous_msg:first001", { messageIds, closedAt: ago(1), closedReason: "recorded in Done" })])).toBe(false);
    expect(await sends(inbox, async () => [request("nous_msg:first001", { messageIds: ["nous_msg:first001", "nous_msg:other001"] })])).toBe(false);
    const otherAct = await tools({ listNotes: open } as never).run("space_send_to_pane", send("nous_msg:order001", "Mail the price list to every client."), { ...ctx, turn: { reason: "INBOX", operatorMessage: null } } as never);
    expect(otherAct).toMatchObject({ refused: true });
    for (const turn of [ctx.turn, { reason: "DECISION", operatorMessage: null }]) expect(await sends(turn), turn.reason).toBe(true);
  });

  it("a message space_nous_outcome merged into an open request passes an INBOX turn until that request closes", async () => {
    const notes = new InMemoryNousRepository(), plan = "clipboard:merge0001", listNotes = (who: string) => notes.listNotes(who);
    const requestDone = createNousRequestDone({ notes, notifications: { list: async () => [] }, plan: async () => null, notice: async () => undefined } as unknown as Parameters<typeof createNousRequestDone>[0]);
    const f = tools({ requestDone, listNotes });
    const report = (id: string, content: string, summary: string) => f.run("space_nous_outcome", { requests: [{ summary, outcome: "PENDING", plan }] },
      { ...ctx, turnId: `nous_turn:${id.slice(-8)}`, turn: { reason: "OPERATOR", replyTo: [id], operatorMessage: { id, content, person: true } } } as never);
    const sends = () => f.run("space_send_to_pane", send("nous_msg:order001"), { ...ctx, turnId: "nous_turn:inbox", turn: { reason: "INBOX", operatorMessage: null } } as never);
    expect(await report("nous_msg:next0001", "Δώσε στον Andy το επόμενο βήμα.", "Give Andy the next step")).toMatchObject({ ok: true });
    expect(await sends()).toMatchObject({ refused: true });
    expect(await report("nous_msg:order001", "Στείλε την απάντηση στον πελάτη.", "Send the customer the reply")).toMatchObject({ ok: true });
    const open = await requestDone.openList(owner);
    expect(open.map(requestMessageIds)).toEqual([["nous_msg:next0001", "nous_msg:order001"]]);
    expect(await sends()).toMatchObject({ ok: true });
    expect(await requestDone.closeMany(owner, [{ key: open[0]!.key, outcome: "DROPPED", note: "the operator no longer wants this one" }])).toMatchObject({ closed: 1 });
    f.roomTool.mockClear();
    expect(await sends()).toMatchObject({ refused: true, result: expect.stringContaining("nous_msg:order001 does not count") });
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("their order outranks Never buy", async () => {
    const f = tools({ allowances: async () => ({ promote: false, warm: false, neverBuy: true }) });
    const buy = { ...send("nous_msg:buy00001", "Buy the domain."), effects: ["PURCHASE"] };
    expect((await f.run("space_send_to_pane", buy, ctx)).ok).toBe(true);
    expect(await f.run("space_send_to_pane", { ...buy, operatorMessageId: undefined }, ctx)).toMatchObject({ refused: true, display: expect.stringContaining("Never buy") });
  });

  it("a promote goes with its grant only on a message that orders a promote", async () => {
    configureQueueOperatorGrants("test-signing-secret-0001");
    const f = tools();
    const text = "Run space-queue promote --wait now.";
    for (const source of ["nous_msg:order001", "nous_msg:nopromo1"]) expect(await f.run("space_send_to_pane", send(source, text), ctx)).toMatchObject({ refused: true });
    expect(takePaneQueueGrant(andy.id, "promote")).toBeNull();
    expect((await f.run("space_send_to_pane", send("nous_msg:promote1", text), ctx)).ok).toBe(true);
    const grant = takePaneQueueGrant(andy.id, "promote")!;
    expect(JSON.parse(Buffer.from(grant.split(".")[0]!, "base64url").toString())).toMatchObject({ op: "promote", by: "nous-order:nous_msg:promote1" });
  });

  it("uses a pool kept back for pace while it has anything left; an empty one stays refused", async () => {
    const pool = (nowLeft: number) => [{ key: "claude", name: "Claude Max", bestAccount: "ops", nowLeft, weekLeft: nowLeft, roomPercent: nowLeft, bestStatus: "HEALTHY", accounts: 1, usable: 1, resetCredits: null }] as unknown as NousProviderRoom[];
    const next = (operatorMessageId?: string) => ({ ...send(operatorMessageId, "Next step."), effects: [] });
    const low = tools({ providerRooms: async () => pool(3) });
    expect(await low.run("space_send_to_pane", next(), ctx)).toMatchObject({ refused: true, display: "Claude Max: no room now" });
    expect((await low.run("space_send_to_pane", next("nous_msg:next0001"), ctx)).ok).toBe(true);
    expect(await low.run("space_send_to_pane", next("nous_msg:order001"), ctx)).toMatchObject({ refused: true });
    expect(await tools({ providerRooms: async () => pool(0) }).run("space_send_to_pane", next("nous_msg:next0001"), ctx)).toMatchObject({ refused: true });
  });

  it("answers a protected prompt and runs a destructive batch on their message only", async () => {
    const answerPrompt = vi.fn(async () => ({}));
    const f = tools({ answerPrompt, inspectPane: async () => ({ text: "Run rm -rf ./build? (y/n)", state: "WAITING_FOR_INPUT", sessionId: "session:1", tasks: [] }) as never });
    const answer = { room: "Main", pane: "Andy", answer: "y" };
    expect(await f.run("space_answer_pane", answer, ctx)).toMatchObject({ refused: true });
    expect(await f.run("space_answer_pane", { ...answer, operatorMessageId: "nous_msg:order001" }, ctx)).toMatchObject({ refused: true });
    expect((await f.run("space_answer_pane", { ...answer, operatorMessageId: "nous_msg:build001" }, ctx)).ok).toBe(true);
    const batch = { room: "Main", actions: [{ kind: "resource", operation: "links.delete", id: "link:1" }] };
    expect(await f.run("space_execute", batch, ctx)).toMatchObject({ refused: true, display: expect.stringContaining("Held back") });
    expect(await f.run("space_execute", { ...batch, operatorMessageId: "nous_msg:order001" }, ctx)).toMatchObject({ refused: true, display: expect.stringContaining("Held back") });
    expect((await f.run("space_execute", { ...batch, operatorMessageId: "nous_msg:link0001" }, ctx)).display).not.toContain("Held back");
  });

  it("is no order for another act, and the hold says not to cite it again (97019)", async () => {
    const f = tools();
    expect(await f.run("space_send_to_pane", send("nous_msg:order001", "Mail the price list to every client."), ctx))
      .toMatchObject({ refused: true, result: expect.stringContaining("nous_msg:order001 does not count as their order for this act") });
    expect(await f.run("space_send_to_pane", { ...send("nous_msg:order001", "Buy the domain."), effects: ["PURCHASE"] }, ctx)).toMatchObject({ refused: true });
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("never passes an admin act, whatever the message says (97019)", async () => {
    const f = tools({ inspectPane: async () => ({ text: "Read ./secrets/key? (y/n)", state: "WAITING_FOR_INPUT", sessionId: "session:1", tasks: [] }) as never });
    const operatorMessageId = "nous_msg:admin001";
    expect(await f.run("space_send_to_pane", { ...send(operatorMessageId, "Print the password of the server."), effects: [] }, ctx)).toMatchObject({ refused: true });
    expect(await f.run("space_send_to_pane", { ...send(operatorMessageId, "Change the login."), effects: ["ACCOUNT_CHANGE"] }, ctx)).toMatchObject({ refused: true });
    expect(await f.run("space_answer_pane", { room: "Main", pane: "Andy", answer: "y", operatorMessageId }, ctx)).toMatchObject({ refused: true });
    for (const operation of ["settings.update", "settings.rollback", "access.cli"]) {
      expect(await f.run("space_execute", { room: "Main", operatorMessageId, actions: [{ kind: "resource", operation, id: "x" }] }, ctx), operation).toMatchObject({ refused: true, display: expect.stringContaining("Held back") });
    }
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("counts only a sure ORDERED reading; unread, unsure or admin is no order (97019)", async () => {
    const act = { tool: "space_send_to_pane", text: "Send the reply." };
    const reads = (answer: unknown) => (async () => answer) as unknown as TextClassify;
    expect(await orderNamesAct("Στείλε το.", act, reads({ kind: "ORDERED", confidence: 0.9 }))).toBe(true);
    for (const answer of [null, { kind: "ORDERED", confidence: 0.6 }, { kind: "ADMIN", confidence: 0.99 }, { kind: "OTHER", confidence: 0.99 }]) expect(await orderNamesAct("Στείλε το.", act, reads(answer))).toBe(false);
    expect(await orderNamesAct("Στείλε το.", act)).toBe(false);
  });

  it("counts their answer to a card as an order for the act it names, and never an answer Space gave for them (nous_decision:7534eea5)", async () => {
    const answer = '[Main · Andy] My answer to "Yes to sending the reply to the customer.": Do it yourself', asked: string[] = [];
    const reads = (async ({ question, text }: { question: string; text: string }) => {
      asked.push(question);
      const { operatorMessage, act } = JSON.parse(text) as { operatorMessage: string; act: { text?: string } };
      return { kind: operatorMessage === answer && act.text === "Send the reply to the customer." ? "ORDERED" : "OTHER", confidence: 0.95 };
    }) as unknown as TextClassify;
    const f = tools({ classify: reads, listConversation: async () => [row("nous_msg:card0001", answer), row("nous_msg:auto0001", answer, { meta: { person: false } })] as never });
    expect(await f.run("space_send_to_pane", send("nous_msg:card0001"), ctx)).toMatchObject({ ok: true });
    expect(asked[0]).toContain("answers a card");
    f.roomTool.mockClear();
    expect(await f.run("space_send_to_pane", send("nous_msg:card0001", "Send the reply to every customer."), ctx)).toMatchObject({ refused: true });
    expect(await f.run("space_send_to_pane", send("nous_msg:auto0001"), ctx)).toMatchObject({ refused: true });
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  // 24/12 (nous_decision:a2eb09f2): the ask was refused as already approved and the send as not approved, so an approved card with no action could never run.
  describe("their yes to a destructive card with no action", () => {
    const id = "nous_decision:a2eb09f2fe0a4060a09f3e1e", text = "Delete the dist folders of the two Affinera worktrees.";
    const yes = { id, ownerUserId: owner, category: "DESTRUCTIVE", status: "APPROVED", title: "Delete the dist folders of the two Affinera worktrees?", body: "The disk is full.", options: [],
      recommendation: "Delete them.", refs: { answeredBy: "OPERATOR" }, action: null, answer: null, outcome: null as string | null, createdAt: ago(20), answeredAt: ago(10) };
    const names = (async ({ text: read }: { text: string }) => {
      const { operatorMessage, act } = JSON.parse(read) as { operatorMessage: string; act: { text?: string } };
      return { kind: operatorMessage === `My answer to "${yes.title}\n${yes.body}\n${yes.recommendation}": Approve` && act.text === text ? "ORDERED" : "OTHER", confidence: 0.95 };
    }) as unknown as TextClassify;
    const fixture = (extra: Record<string, unknown> = {}, classify = names) => {
      const stored = { ...yes, ...extra };
      const decisionSent = vi.fn(async (_owner: string, _id: string, outcome: string) => { stored.outcome = outcome; });
      return { decisionSent, ...tools({ classify, decision: (async () => stored) as never, decisionSent, listPanes: async () => [andy, { ...andy, id: "pane:bob00001", paneName: "Bob", title: "Bob" }] }) };
    };
    const destroy = (extra: Record<string, unknown> = {}) => ({ room: "Main", panes: ["Andy"], text, effects: ["DESTRUCTIVE"], operatorDecisionId: id, ...extra });

    it("sends the act it names to one pane, once", async () => {
      const f = fixture();
      expect(await f.run("space_send_to_pane", destroy(), ctx)).toMatchObject({ ok: true, result: expect.stringContaining(`Sent on the operator's approved decision ${id}.`) });
      expect(f.roomTool).toHaveBeenCalledWith("send_to_pane", expect.anything(), expect.objectContaining({ confirmed: true }));
      expect(f.decisionSent).toHaveBeenCalledExactlyOnceWith(owner, id, "Sent to Andy in Main.");
      f.roomTool.mockClear();
      expect(await f.run("space_send_to_pane", destroy(), { ...ctx, turnId: "nous_turn:t2" })).toMatchObject({ refused: true });
      expect(f.roomTool).not.toHaveBeenCalled();
    });

    it("keeps the yes for another try when the send fails", async () => {
      const f = fixture();
      f.roomTool.mockResolvedValue({ ok: false, display: "Not sent", result: "The pane is gone." });
      expect((await f.run("space_send_to_pane", destroy(), ctx)).ok).toBe(false);
      expect(f.decisionSent).not.toHaveBeenCalled();
    });

    it("is no proof for another act, more panes, or a yes that is not the operator's own, unused and fresh", async () => {
      const refused = async (stored: Record<string, unknown>, call: Record<string, unknown> = {}) => {
        const f = fixture(stored);
        expect(await f.run("space_send_to_pane", destroy(call), ctx), JSON.stringify([stored, call])).toMatchObject({ refused: true });
        expect(f.roomTool).not.toHaveBeenCalled();
        expect(f.decisionSent).not.toHaveBeenCalled();
      };
      for (const stored of [{ status: "OPEN" }, { status: "DECLINED" }, { refs: { answeredBy: "ALLOWANCE" } }, { refs: {} }, { category: "EXTERNAL" }, { outcome: "Sent to Andy in Main." },
        { answeredAt: ago(25 * 60) }, { action: { type: "PANE_TEXT", roomId: main.id, paneId: andy.id, mode: "PROMPT", text } }]) await refused(stored);
      for (const call of [{ text: "Delete the whole Affinera repository." }, { panes: ["Andy", "Bob"] }, { effects: ["DESTRUCTIVE", "IRREVERSIBLE"] }, { effects: ["PURCHASE"] }, { operatorDecisionId: undefined }]) await refused({}, call);
    });

    it("counts a picked option that orders the act, once, and reads the real answer (nous_decision:7bcefbaf)", async () => {
      const later = "Wait for the 72 hour sample, then delete", go = "Yes, delete them", no = "No, keep them";
      const answered = (answer: string, extra: Record<string, unknown> = {}) => {
        const read: string[] = [];
        const classify = (async ({ text: input }: { text: string }) => {
          const { operatorMessage } = JSON.parse(input) as { operatorMessage: string };
          read.push(operatorMessage);
          return { kind: operatorMessage.includes(`": ${go}`) ? "ORDERED" : "OTHER", confidence: 0.95 };
        }) as unknown as TextClassify;
        return { read, ...fixture({ status: "ANSWERED", options: [later, go, no], answer, ...extra }, classify) };
      };
      for (const answer of [go, `${go}: only these two`]) {
        const f = answered(answer);
        expect(await f.run("space_send_to_pane", destroy(), ctx), answer).toMatchObject({ ok: true });
        expect(f.read).toEqual([`My answer to "${yes.title}\n${yes.body}\n${yes.recommendation}": ${answer}`]);
        expect(f.decisionSent).toHaveBeenCalledExactlyOnceWith(owner, id, "Sent to Andy in Main.");
        expect(await f.run("space_send_to_pane", destroy(), { ...ctx, turnId: "nous_turn:t2" })).toMatchObject({ refused: true });
        expect(f.roomTool).toHaveBeenCalledTimes(1);
      }
      const refused = async (f: ReturnType<typeof answered>, reads: number) => {
        expect(await f.run("space_send_to_pane", destroy(), ctx)).toMatchObject({ refused: true });
        expect(f.read).toHaveLength(reads);
        expect(f.roomTool).not.toHaveBeenCalled();
        expect(f.decisionSent).not.toHaveBeenCalled();
      };
      for (const answer of [no, later]) await refused(answered(answer), 1);
      await refused(answered("Yes, delete them all"), 0);
      for (const extra of [{ answer: null }, { refs: { answeredBy: "ALLOWANCE" } }, { refs: {} }, { answeredAt: ago(25 * 60) }, { category: "EXTERNAL" }, { status: "DECLINED" }]) await refused(answered(go, extra), 0);
    });

    it("the refused second ask says how to carry the yes out", () => {
      const ask = { title: "Delete the dist folders", body: `The operator approved ${id}.`, action: null };
      expect(approvedReaskHold(ask, [yes as never], Date.now())?.text).toContain(`space_send_to_pane with "effects": ["DESTRUCTIVE"], "operatorDecisionId": "${id}", to one pane`);
      expect(approvedReaskHold(ask, [{ ...yes, outcome: "Sent to Andy in Main." } as never], Date.now())?.text).not.toContain("operatorDecisionId");
    });

    it.each(["DESTRUCTIVE", "EXTERNAL", "RELEASE"])("no %s card is asked whose yes would run nothing", async (category) => {
      const ask = vi.fn(async (input: { title: string }) => ({ id: "nous_decision:new00001", status: "OPEN", title: input.title }));
      const f = tools({ ask: ask as never, decisions: async () => [], classify: undefined, listConversation: async () => [] });
      const card = { category, title: "Clear the old build output?", body: "It takes 2 GB.", recommendation: "Yes.", checked: ["The disk: 2 GB of old output"], prediction: { optionId: "approve", confidence: 80 } };
      expect(await f.run("space_ask_operator", card, ctx)).toMatchObject({ refused: true, display: "A yes would run nothing" });
      expect(ask).not.toHaveBeenCalled();
      expect(await f.run("space_ask_operator", { ...card, options: ["Clear it", "Keep it"], prediction: { optionId: "o0", confidence: 80 } }, ctx)).toMatchObject({ ok: true });
      expect(await f.run("space_ask_operator", { ...card, title: "Clear Andy's build output?", action: { type: "PANE_TEXT", roomId: main.id, paneId: andy.id, mode: "PROMPT", text } }, ctx)).toMatchObject({ ok: true });
    });
  });

  it("moves a mail as the operator on their order, as the agent otherwise", async () => {
    const modify = vi.fn(async () => ({})), read = async () => ({ subject: "Offer", messages: [] });
    const mail = mailToolHandlers({ mail: { modify, read } } as never, undefined, async (_ctx, id, act) => id && act.subject === "Offer" ? { id } : null);
    const archive = { account: "someone@example.invalid", threadId: "t1", action: "archive" as const };
    await mail.space_mail_modify(archive, ctx as never);
    await mail.space_mail_modify({ ...archive, operatorMessageId: "nous_msg:order001" }, ctx as never);
    expect(modify.mock.calls.map((call) => (call as unknown[])[3])).toEqual([false, true]);
  });

  it("trashes mail only in a turn the operator started or on their order", async () => {
    const modify = vi.fn(async () => ({})), read = async () => ({ subject: "Offer", messages: [] });
    const mail = mailToolHandlers({ mail: { modify, read } } as never, undefined, async (_ctx, id, act) => id && act.subject === "Offer" ? { id } : null);
    const trash = { account: "someone@example.invalid", threadId: "t1", action: "trash" as const };
    const inTurn = (reason: string) => ({ ...ctx, turn: { reason, operatorMessage: null } }) as never;
    expect(await mail.space_mail_modify(trash, inTurn("INBOX"))).toMatchObject({ ok: false, refused: true });
    expect(await mail.space_mail_modify({ ...trash, action: "label", labels: ["TRASH"] }, inTurn("GOAL"))).toMatchObject({ refused: true });
    expect(modify).not.toHaveBeenCalled();
    for (const reason of ["OPERATOR", "DECISION"]) expect((await mail.space_mail_modify(trash, inTurn(reason))).ok).toBe(true);
    expect((await mail.space_mail_modify({ ...trash, operatorMessageId: "nous_msg:order001" }, inTurn("INBOX"))).ok).toBe(true);
    expect((await mail.space_mail_modify({ ...trash, action: "archive" }, inTurn("INBOX"))).ok).toBe(true);
  });
});
