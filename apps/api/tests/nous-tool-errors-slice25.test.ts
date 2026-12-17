import { describe, expect, it, vi } from "vitest";
import { makeNeedsYouAsk, type ClipboardItem, type Room, type SpaceNotification } from "@space/contracts";
import { mailCardAnswer, mailFixOnPane } from "../src/nous/mail-card-answer.js";
import { historicalToolHold } from "../src/nous/tool-holds.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

/** Daily Nous errors 18/12 slice 25 (plan E5R_IPYV95RB): the 24 h failures after slice 24, each now a hold that names the next call. */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t25", callId: "toolu_25", traceId: "trace:25" };
const room = { id: "room:ops00001", name: "Ops", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const plan = { id: "clipboard:Fb5AjZPjzSnF", source: "PLAN", title: "public-host workspace", executionStatus: "IN_PROGRESS", progressPercentage: 0, steps: [], text: "" } as unknown as ClipboardItem;
const projects = [{ id: "engproj:V6rCO_UwOe25", title: "public-host: workspace off the system disk", status: "QUEUED", planId: plan.id }];

function tools(overrides: Partial<NousToolDeps> = {}) {
  return createNousTools({
    world: async () => "world", rooms: async () => [room], listPanes: async () => [],
    inspectPane: async () => ({ text: "", state: "UNKNOWN", sessionId: "session:1", tasks: [] } as never),
    roomTool: vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` })),
    plans: { list: async () => [plan], get: async (_owner: string, id: string) => id === plan.id ? plan : null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null, notifications: { list: async () => [], resolve: async () => true },
    copilots: { engineerProjects: async () => projects } as never,
    releaseTrain: vi.fn(async () => ""), setNote: vi.fn(async () => {}), ask: vi.fn() as never, decisions: async () => [], withdraw: vi.fn(async () => false),
    allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})), paneNotices: {} as never,
    ...overrides
  } as NousToolDeps);
}

const card = { id: "notification:8736165a9a9345d49a629fd7", source: "MAIL_COPILOT", kind: "NEEDS_USER", status: "OPEN", paneId: "pane:UWL_UiDibp98", title: "Mail Copilot needs you",
  payload: { ask: makeNeedsYouAsk("What should Mail Copilot do with this mail?", { kind: "MAIL_FIX", account: "someone@example.invalid", threadId: "t1" }, ["I handled it", "Ignore it"]) } } as unknown as SpaceNotification;

describe("slice 25 tool errors", () => {
  it("space_plan_read of an Engineer project's id is a hold naming its plan; an unknown id still fails", async () => {
    const held = await tools().execute("space_plan_read", { plan: "clipboard:V6rCO_UwOe25" }, ctx);
    expect(held).toMatchObject({ ok: false, refused: true });
    expect(held.result).toContain("its plan is clipboard:Fb5AjZPjzSnF");
    expect(await tools().execute("space_plan_read", { plan: "clipboard:zzzzzzzzzzzz" }, ctx)).toMatchObject({ ok: false });
    expect((await tools().execute("space_plan_read", { plan: "clipboard:zzzzzzzzzzzz" }, ctx)).refused).toBeFalsy();
  });

  it("words for a card whose Mail Copilot pane is closed are held with the card's options, and the card stays open", async () => {
    const resolve = vi.fn(async () => true);
    const fix = mailFixOnPane({ requestFix: vi.fn() }, async () => []);
    const outcome = await mailCardAnswer(card.id, "No change now", { get: async () => card, fix: (paneId, mail) => fix(owner, paneId, mail), resolve });
    expect(outcome).toMatchObject({ ok: false, refused: true });
    expect(outcome!.result).toContain("Its options: I handled it | Ignore it");
    expect(resolve).not.toHaveBeenCalled();
    // Any other failure of the fix still throws.
    await expect(mailCardAnswer(card.id, "No change now", { get: async () => card, fix: async () => { throw new Error("Gmail down"); }, resolve })).rejects.toThrow("Gmail down");
  });

  it("the 24 h samples are holds in the score; a plain missing plan still counts", () => {
    expect(historicalToolHold("space_plan_read", "No plan clipboard:Ngk1z0dVwsC_. It is the Engineer Copilot project engproj:Ngk1z0dVwsC_ (\"Nous app: pace cap\", DONE): follow it with space_copilot_items, it has no…")).toBe(true);
    expect(historicalToolHold("space_copilot_answer", "Mail Copilot pane pane:UWL_UiDibp98 is closed: answer its card with one of its options.")).toBe(true);
    expect(historicalToolHold("space_plan_read", "No plan clipboard:9Spu7v5ChOXV. Find a plan with space_plans or space_clipboard (q: words of its title) and use the id it lists.")).toBe(false);
  });
});
