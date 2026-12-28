import { describe, expect, it, vi } from "vitest";
import { InMemoryNousRepository } from "@space/db";
import { createNousService } from "../src/nous/service.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { cardNpmRequest } from "../src/nous/release-channel.js";
import type { TextClassify } from "../src/text-classifier.js";

const owner = "user:operator", sha = "6ca743bcfd";
const train = (version = "1.2.6") => ({ product: "run-spaceapp", version, status: "OPEN", sourceSha: sha, approvedSha: sha,
  captain: { paneId: "pane:andy0001", name: "Andy" } });
const ctx = { owner, turnId: "standing-dispatch", callId: "call:channel", traceId: "trace:channel" };
const request = "Publish run-spaceapp 1.2.6 to npm now.";

function fixture(version = "1.2.6", answer = "Approved by allowance mayPublish", approvedAt = "2026-12-01T10:00:00.000Z", decision: Record<string, unknown> = {}) {
  const roomTool = vi.fn(async () => ({ ok: true, display: "sent", result: "sent" }));
  const ask = vi.fn(async () => ({ id: "nous_decision:test", status: "OPEN", title: "publish", body: "" }));
  const tools = createNousTools({ rooms: async () => [{ id: "room:main0001", name: "Main" }],
    listPanes: async () => [{ id: "pane:andy0001", roomId: "room:main0001", paneName: "Andy", title: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false }],
    roomTool, inspectPane: async () => ({ state: "IDLE", text: "" }), allowances: async () => ({ promote: false, warm: false }),
    liveTrains: async () => [train(version)], decisions: async () => [{ id: "nous_decision:earlier", status: "APPROVED", answer, createdAt: approvedAt, answeredAt: approvedAt,
      action: { type: "RELEASE_APPROVE", product: "run-spaceapp" }, ...decision }], ask,
    plans: { list: async () => [] }, tasks: { list: async () => [] }, notifications: { list: async () => [] }
  } as unknown as NousToolDeps);
  return { tools, roomTool, ask };
}

describe("run-spaceapp publication channel (lesson 1/12 10:31Z)", () => {
  it("holds patch publication before the captain's allowance approval, on every standing dispatch retry", async () => {
    const f = fixture();
    for (const text of [request, "run-spaceapp 1.2.6: publish it now; the green lab allowance approved it.", "npm publish --access public"])
      for (let retry = 0; retry < 2; retry++) expect(await f.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text }, ctx))
        .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("fast bundle") });
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("checks all Space Control prompts before any action in the batch", async () => {
    const f = fixture();
    expect(await f.tools.execute("space_execute", { room: "Main", actions: [
      { kind: "pane", operation: "prompt", target: { paneIds: ["pane:andy0001"] }, text: "Read the lab report." },
      { kind: "pane", operation: "prompt", target: { paneIds: ["pane:andy0001"] }, text: request }
    ] }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("fast bundle") });
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("holds RELEASE_APPROVE before asking or consuming an allowance, without a retry escape", async () => {
    const f = fixture();
    for (let retry = 0; retry < 2; retry++) expect(await f.tools.execute("space_ask_operator", {
      category: "RELEASE", title: "Publish run-spaceapp 1.2.6", body: "The lab is green.", recommendation: "Yes", prediction: { optionId: "approve", confidence: 95 },
      action: { type: "RELEASE_APPROVE", product: "run-spaceapp" }, checked: ["The train: green lab proof"]
    }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("fast bundle") });
    expect(f.ask).not.toHaveBeenCalled();
  });

  it("allows fast-channel work and a minor public release, and preserves an explicit person's npm exception", async () => {
    const fast = fixture();
    expect((await fast.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"],
      text: "run-spaceapp 1.2.6: build and lab the signed fast bundle; no npm publish, no GitHub release, no GHCR push." }, ctx)).ok).toBe(true);
    const minor = fixture("1.3.0");
    expect((await minor.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, ctx)).ok).toBe(true);
    const explicit = fixture();
    expect((await explicit.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: request }, {
      ...ctx, turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:human", content: request, person: true } }
    })).ok).toBe(true);
    const forged = fixture();
    expect(await forged.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: request }, {
      ...ctx, turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:auto", content: request, person: false } }
    })).toMatchObject({ ok: false, refused: true });
  });

  it("accepts a recorded explicit npm approval, but no allowance masquerading as that request", async () => {
    const f = fixture("1.2.6", "Approved by operator npm request nous_msg:human (run-spaceapp 1.2.6)", undefined, { refs: { answeredBy: "NPM_REQUEST", npmRequest: { messageId: "nous_msg:human", product: "run-spaceapp", version: "1.2.6" } } });
    expect((await f.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, ctx)).ok).toBe(true);
    // Φ1.3 (6): the request is the typed refs.npmRequest; the same words from an allowance, or a request for another version, are not.
    const masked = fixture("1.2.6", "Approved by operator npm request nous_msg:human (run-spaceapp 1.2.6)", undefined, { refs: { answeredBy: "ALLOWANCE" } });
    expect(await masked.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, ctx)).toMatchObject({ ok: false, refused: true });
    const other = fixture("1.2.6", "Approved", undefined, { refs: { answeredBy: "NPM_REQUEST", npmRequest: { messageId: "nous_msg:human", product: "run-spaceapp", version: "1.2.5" } } });
    expect(await other.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, ctx)).toMatchObject({ ok: false, refused: true });
  });

  it("an operator's yes in words to a Nous decision, naming npm and this version, is the npm request (nous_decision:ab4f7138 13/12)", async () => {
    // Φ1.3: words to a decision are never read as the npm request (they reach Nous); only the tapped RELEASE card or the operator's own message counts.
    const send = { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, at = "2026-12-13T02:47:55.485Z";
    for (const answer of ["Ναι, ζητώ το run-spaceapp 1.2.7 στο npm (μετά το πλήρες matrix)", "Όχι, δεν θέλω το run-spaceapp 1.2.7 στο npm", "Ναι, ζητώ το run-spaceapp 1.2.70 στο npm"]) {
      const held = fixture("1.2.7", answer, at, { status: "ANSWERED", action: null });
      expect(await held.tools.execute("space_send_to_pane", send, ctx)).toMatchObject({ ok: false, refused: true });
    }
    // Φ1.3 (6): the tap is the operator's (refs.answeredBy) on a card whose action names npm and this version; the title is never read.
    const tap = (refs: Record<string, unknown>, version: string) => fixture("1.2.7", "Approved", at, { title: "Publish run-spaceapp 1.2.7 to npm", refs,
      action: { type: "RELEASE_APPROVE", product: "run-spaceapp", channel: "NPM", version } });
    expect((await tap({ answeredBy: "OPERATOR" }, "1.2.7").tools.execute("space_send_to_pane", send, ctx)).ok).toBe(true);
    for (const [refs, version] of [[{ answeredBy: "ALLOWANCE" }, "1.2.7"], [{ answeredBy: "OPERATOR" }, "1.2.6"], [{ answeredBy: "ALWAYS" }, "1.2.7"]] as const)
      expect(await tap(refs, version).tools.execute("space_send_to_pane", send, ctx)).toMatchObject({ ok: false, refused: true });
    expect(await fixture("1.2.7", "Approved", at, { title: "Publish run-spaceapp 1.2.7 to npm", refs: { answeredBy: "OPERATOR" } }).tools.execute("space_send_to_pane", send, ctx))
      .toMatchObject({ ok: false, refused: true });
  });

  it("a yes naming only npm takes the product and version from the decision title; quotes and another version stay held", async () => {
    const send = { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, at = "2026-12-13T02:47:55.485Z";
    const asked = (title: string) => ({ status: "ANSWERED", action: null, title });
    const question = asked("Θέλεις το run-spaceapp 1.2.7 στο npm; (patch· ο κανόνας 29/11 θέλει δικό σου αίτημα)");
    // Φ1.3: a yes in words is held whatever the title names; the operator taps the RELEASE card instead.
    for (const [answer, decision] of [["Ναι, στο npm", question], ["Ναι, στο npm", asked("Θέλεις το run-spaceapp 1.2.6 στο npm;")], ["Ναι, ζητώ το run-spaceapp 1.2.6 στο npm", question],
      ["Ναι, «run-spaceapp 1.2.7 στο npm»", question]] as const)
      expect(await fixture("1.2.7", answer, at, decision).tools.execute("space_send_to_pane", send, ctx)).toMatchObject({ ok: false, refused: true });
  });

  it("a newer channel order overrides even an explicit npm approval from before it", async () => {
    const f = fixture("1.2.6", "Approved by operator npm request nous_msg:human (run-spaceapp 1.2.6)", "2026-11-28T10:00:00.000Z", { refs: { answeredBy: "NPM_REQUEST", npmRequest: { messageId: "nous_msg:human", product: "run-spaceapp", version: "1.2.6" } } });
    expect(await f.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("fast bundle") });
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it.each(["Do not publish run-spaceapp 1.2.6 to npm.", "Publish run-spaceapp 1.2.60 to npm.",
    "Should we publish run-spaceapp 1.2.6 to npm?", "The pane wrote: «Publish run-spaceapp 1.2.6 to npm.»"])("does not treat %s as a human exception", async (content) => {
    const f = fixture();
    expect(await f.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: request }, {
      ...ctx, turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:human", content, person: true } }
    })).toMatchObject({ ok: false, refused: true });
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("the service refuses green-lab and previous-candidate bypasses before changing the train or creating a card", async () => {
    const repository = new InMemoryNousRepository(), approve = vi.fn(async () => {}), raise = vi.fn(async () => ({}));
    const current = { ...train(), approvedSha: null as string | null, lab: { sourceSha: sha, allCasesPass: true, freshInstall: true,
      ciGreen: true, versionVerified: true, rollbackKeepsData: true, warm: "NONE", previousVersion: "1.2.5" } };
    const service = createNousService({ repository, runner: vi.fn(), world: vi.fn(), settings: async () => ({ enabled: false, mayPublish: true }),
      notifications: { raise }, executeAction: vi.fn(), mayPublish: { facts: async () => ({ train: current }), approve }
    } as never);
    const input = { ownerUserId: owner, category: "RELEASE" as const, title: "Publish run-spaceapp 1.2.6", body: "Green lab.",
      options: [], recommendation: "Yes", refs: {}, action: { type: "RELEASE_APPROVE" as const, product: "run-spaceapp" } };
    await expect(service.ask(input)).rejects.toThrow(/fast bundle/);
    current.approvedSha = "a".repeat(40);
    await expect(service.ask(input)).rejects.toThrow(/fast bundle/);
    expect(approve).not.toHaveBeenCalled();
    expect(raise).not.toHaveBeenCalled();
    expect(await repository.listDecisions(owner, {})).toEqual([]);
    const automation = await repository.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: request, meta: { person: false } });
    await expect(service.ask(input, { operatorMessageId: automation.id })).rejects.toThrow(/fast bundle/);
    const human = await repository.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: request, meta: { person: true } });
    const approved = await service.ask(input, { operatorMessageId: human.id });
    expect(approved).toMatchObject({ status: "APPROVED", answer: `Approved by operator npm request ${human.id} (run-spaceapp 1.2.6)`,
      refs: { answeredBy: "NPM_REQUEST", npmRequest: { messageId: human.id, product: "run-spaceapp", version: "1.2.6" } } });
    expect(approve).toHaveBeenCalledOnce();
  });

  it("the service asks the RELEASE card once the operator answered a Nous decision with npm and this version in words", async () => {
    const repository = new InMemoryNousRepository();
    const service = createNousService({ repository, runner: vi.fn(), world: vi.fn(), settings: async () => ({ enabled: false, mayPublish: false }),
      notifications: { raise: vi.fn(async () => ({})) }, executeAction: vi.fn(), mayPublish: { facts: async () => ({ train: train("1.2.7") }), approve: vi.fn() }
    } as never);
    const input = { ownerUserId: owner, category: "RELEASE" as const, title: "Publish run-spaceapp 1.2.7", body: "Matrix green.",
      options: [], recommendation: "Yes", refs: {}, action: { type: "RELEASE_APPROVE" as const, product: "run-spaceapp" } };
    await expect(service.ask(input)).rejects.toThrow(/fast bundle/);
    const asked = await repository.createDecision({ ...input, category: "DIRECTION", title: "Θέλεις το run-spaceapp 1.2.7 στο npm;", action: null });
    await repository.answerDecision(owner, asked.id, { status: "ANSWERED", answer: "Ναι, ζητώ το run-spaceapp 1.2.7 στο npm (μετά το πλήρες matrix)" });
    // Φ1.3: those words reach Nous but are no npm request; the operator's own message is (see the green-lab test above).
    await expect(service.ask(input)).rejects.toThrow(/fast bundle/);
  });

  it("a RELEASE card naming npm and this exact version may be asked; only the operator's own tap approves it, never mayPublish (Φ1.3 (6))", async () => {
    const repository = new InMemoryNousRepository(), approve = vi.fn(async () => {});
    const service = createNousService({ repository, runner: vi.fn(), world: vi.fn(), settings: async () => ({ enabled: false, mayPublish: true }),
      notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => 0) }, executeAction: vi.fn(async () => "Published."), mayPublish: { facts: async () => ({ train: train("1.2.7") }), approve }
    } as never);
    const input = (version: string) => ({ ownerUserId: owner, category: "RELEASE" as const, title: "Publish run-spaceapp 1.2.7 to npm", body: "Matrix green.",
      options: [], recommendation: "Yes", refs: {}, action: { type: "RELEASE_APPROVE" as const, product: "run-spaceapp", channel: "NPM" as const, version } });
    await expect(service.ask(input("1.2.6"))).rejects.toThrow(/fast bundle/);
    const card = await service.ask(input("1.2.7"));
    expect(card).toMatchObject({ status: "OPEN" });
    expect(approve).not.toHaveBeenCalled();
    const tapped = await service.answer(owner, card.id, { answer: "APPROVE" });
    expect(tapped).toMatchObject({ status: "APPROVED", refs: { answeredBy: "OPERATOR" } });
    const tools = createNousTools({ rooms: async () => [{ id: "room:main0001", name: "Main" }],
      listPanes: async () => [{ id: "pane:andy0001", roomId: "room:main0001", paneName: "Andy", title: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false }],
      roomTool: vi.fn(async () => ({ ok: true, display: "sent", result: "sent" })), inspectPane: async () => ({ state: "IDLE", text: "" }), allowances: async () => ({ promote: false, warm: false }),
      liveTrains: async () => [train("1.2.7")], decisions: async () => repository.listDecisions(owner, {}), ask: vi.fn(),
      plans: { list: async () => [] }, tasks: { list: async () => [] }, notifications: { list: async () => [] } } as unknown as NousToolDeps);
    expect((await tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, ctx)).ok).toBe(true);
  });

  describe("the operator's answer to a card naming npm and this version (nous_msg:674813f3, 23/12)", () => {
    const card = (text: string, pick = "Do it yourself") => `[Plan SpaceApp release · clipboard:plan01] My answer to "${text}": ${pick}\n(He wants an agent to do it.)`;
    const yes = card("Ναι για το rollout του 1.3.1-fast.2 στα 5 boxes (αφού μπει το patch στον provisioner) και ναι για δημοσίευση του 1.3.1 στο npm. Χωρίς γνωστή ημερομηνία.");
    async function answered(messages: Array<[content: string, meta?: Record<string, unknown>]>, kinds: Record<string, string>, version = "1.3.1") {
      const repository = new InMemoryNousRepository();
      for (const [content, meta] of messages) await repository.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content, meta: { person: true, ...meta } });
      const classify = vi.fn(async ({ text }: { text: string }) => { const kind = kinds[JSON.parse(text).message]; return kind ? { kind, confidence: 0.95 } : null; });
      const npmCard = (user: string, live: { product: string; version?: string }) => cardNpmRequest(repository, classify as unknown as TextClassify, user, live);
      const tools = createNousTools({ rooms: async () => [{ id: "room:main0001", name: "Main" }],
        listPanes: async () => [{ id: "pane:andy0001", roomId: "room:main0001", paneName: "Andy", title: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false }],
        roomTool: async () => ({ ok: true, display: "sent", result: "sent" }), inspectPane: async () => ({ state: "IDLE", text: "" }), allowances: async () => ({ promote: false, warm: false }),
        liveTrains: async () => [train(version)], decisions: async () => [], npmCard, plans: { list: async () => [] }, tasks: { list: async () => [] }, notifications: { list: async () => [] } } as unknown as NousToolDeps);
      const send = async () => (await tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, ctx)).ok;
      return { repository, classify, npmCard, send };
    }

    it("passes, is kept on the message, and passes in the next turn without another reading", async () => {
      const f = await answered([[yes, { via: "PANE_BOARD" }]], { [yes]: "YES" });
      expect(await f.send()).toBe(true);
      const [message] = await f.repository.listOperatorMessages(owner, { limit: 1 });
      expect(message!.meta).toEqual({ person: true, via: "PANE_BOARD", npmRequest: { messageId: message!.id, product: "run-spaceapp", version: "1.3.1" } });
      expect(await f.send()).toBe(true);
      expect(f.classify).toHaveBeenCalledOnce();
    });

    it("another version is refused without a reading, also once a yes is kept", async () => {
      const f = await answered([[yes]], { [yes]: "YES" }, "1.3.2");
      expect(await f.send()).toBe(false);
      expect(f.classify).not.toHaveBeenCalled();
      const kept = await answered([[yes, { npmRequest: { messageId: "nous_msg:x", product: "run-spaceapp", version: "1.3.1" } }]], {}, "1.3.2");
      expect(await kept.send()).toBe(false);
    });

    it("an accepted card that says no npm, a question, an unread card, an automatic or phone answer and a plain message are refused", async () => {
      const no = card("Rollout του 1.3.1-fast.2 στα boxes, όχι npm για το 1.3.1."), question = card("Να βγει το 1.3.1 στο npm;", "Ναι"), plain = "Το 1.3.1 στο npm, ναι";
      for (const [messages, kinds] of [[[[no]], { [no]: "NO" }], [[[question]], { [question]: "OTHER" }], [[[yes]], {}], [[[yes, { person: false }]], { [yes]: "YES" }],
        [[[yes, { mobile: { device: "phone" } }]], { [yes]: "YES" }], [[[plain]], { [plain]: "YES" }]] as Array<[Array<[string, Record<string, unknown>?]>, Record<string, string>]>)
        expect(await (await answered(messages, kinds)).send()).toBe(false);
    });

    it("a later no withdraws a kept yes; a later remark does not", async () => {
      const kept: [string, Record<string, unknown>] = [yes, { npmRequest: { messageId: "nous_msg:x", product: "run-spaceapp", version: "1.3.1" } }];
      const stop = "Μην βγάλεις το 1.3.1 στο npm ακόμα.", remark = "Το 1.3.1 στο npm τι μέγεθος θα έχει;";
      expect(await (await answered([kept, [stop]], { [stop]: "NO" })).send()).toBe(false);
      expect(await (await answered([kept, [remark]], { [remark]: "OTHER" })).send()).toBe(true);
    });

    it("the release approval it carries is recorded as the operator's npm request", async () => {
      const f = await answered([[yes]], { [yes]: "YES" }), approve = vi.fn(async () => {});
      const facts = async () => ({ train: { ...train("1.3.1"), approvedSha: null, lab: { sourceSha: sha, allCasesPass: true, freshInstall: true, ciGreen: true, versionVerified: true,
        rollbackKeepsData: true, warm: "NONE", previousVersion: "1.3.0" } } });
      const service = createNousService({ repository: f.repository, runner: vi.fn(), world: vi.fn(), settings: async () => ({ enabled: false, mayPublish: true }),
        notifications: { raise: vi.fn(async () => ({})) }, executeAction: vi.fn(), mayPublish: { facts, approve, npmCard: f.npmCard } } as never);
      const decision = await service.ask({ ownerUserId: owner, category: "RELEASE", title: "Publish run-spaceapp 1.3.1", body: "Green lab.", options: [], recommendation: "Yes", refs: {},
        action: { type: "RELEASE_APPROVE", product: "run-spaceapp" } });
      const [message] = await f.repository.listOperatorMessages(owner, { limit: 1 });
      expect(decision).toMatchObject({ status: "APPROVED", refs: { answeredBy: "NPM_REQUEST", npmRequest: { messageId: message!.id, product: "run-spaceapp", version: "1.3.1" } } });
      expect(approve).toHaveBeenCalledOnce();
    });
  });
});
