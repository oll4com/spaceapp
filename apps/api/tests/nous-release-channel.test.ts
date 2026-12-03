import { describe, expect, it, vi } from "vitest";
import { InMemoryNousRepository } from "@space/db";
import { createNousService } from "../src/nous/service.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator", sha = "6ca743bcfd";
const train = (version = "1.2.6") => ({ product: "run-spaceapp", version, status: "OPEN", sourceSha: sha, approvedSha: sha,
  captain: { paneId: "pane:andy0001", name: "Andy" } });
const ctx = { owner, turnId: "standing-dispatch", callId: "call:channel", traceId: "trace:channel" };
const request = "Publish run-spaceapp 1.2.6 to npm now.";

function fixture(version = "1.2.6", answer = "Approved by allowance mayPublish", approvedAt = "2026-12-01T10:00:00.000Z") {
  const roomTool = vi.fn(async () => ({ ok: true, display: "sent", result: "sent" }));
  const ask = vi.fn(async () => ({ id: "nous_decision:test", status: "OPEN", title: "publish", body: "" }));
  const tools = createNousTools({ rooms: async () => [{ id: "room:main0001", name: "Main" }],
    listPanes: async () => [{ id: "pane:andy0001", roomId: "room:main0001", paneName: "Andy", title: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false }],
    roomTool, inspectPane: async () => ({ state: "IDLE", text: "" }), allowances: async () => ({ promote: false, warm: false }),
    liveTrains: async () => [train(version)], decisions: async () => [{ id: "nous_decision:earlier", status: "APPROVED", answer, createdAt: approvedAt, answeredAt: approvedAt,
      action: { type: "RELEASE_APPROVE", product: "run-spaceapp" } }], ask,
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
      category: "RELEASE", title: "Publish run-spaceapp 1.2.6", body: "The lab is green.", recommendation: "Yes", prediction: { answer: "yes", confidence: 95 },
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
    const f = fixture("1.2.6", "Approved by operator npm request nous_msg:human (run-spaceapp 1.2.6)");
    expect((await f.tools.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text: "npm publish --access public" }, ctx)).ok).toBe(true);
  });

  it("a newer channel order overrides even an explicit npm approval from before it", async () => {
    const f = fixture("1.2.6", "Approved by operator npm request nous_msg:human (run-spaceapp 1.2.6)", "2026-11-28T10:00:00.000Z");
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
    expect(approved).toMatchObject({ status: "APPROVED", answer: `Approved by operator npm request ${human.id} (run-spaceapp 1.2.6)` });
    expect(approve).toHaveBeenCalledOnce();
  });
});
