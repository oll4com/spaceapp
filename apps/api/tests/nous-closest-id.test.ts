// Review 2026-12-11: a stale id with a slip names the id it was meant to be.
import { describe, expect, it, vi } from "vitest";
import type { ClipboardItem, Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { closestId } from "../src/nous/closest-id.js";
import { nearPlan, noPlanNote } from "../src/nous/plan-ref.js";

describe("closestId", () => {
  it("names the one id a dropped character off (the reviewed slips)", () => {
    expect(closestId("clipboard:ProxdWUf5jV", ["clipboard:ProxdWUf5jYV", "clipboard:y4JRJDtwmdon"])).toBe("clipboard:ProxdWUf5jYV");
    expect(closestId("pane:jbmOGsRVVd9", ["pane:jfbmOGsRVVd9", "pane:3Mk1gS59r7Fy"])).toBe("pane:jfbmOGsRVVd9");
  });
  it("names none when several fit, none fit, or the id is too short to tell", () => {
    expect(closestId("pane:abcdefgh", ["pane:abcdefgX", "pane:abcdefgY"])).toBeNull();
    expect(closestId("pane:abcdefgh", ["pane:zzzzzzzz"])).toBeNull();
    expect(closestId("pane:abc", ["pane:abd"])).toBeNull();
  });
});

describe("noPlanNote", () => {
  it("suggests the near plan with its title and status", () => {
    const near = { id: "clipboard:ProxdWUf5jYV", title: "Ship it", executionStatus: "COMPLETED" } as ClipboardItem;
    expect(noPlanNote("clipboard:ProxdWUf5jV", "", near)).toMatch(/^No plan clipboard:ProxdWUf5jV\. Did you mean clipboard:ProxdWUf5jYV \("Ship it", COMPLETED\)\? Find/);
    expect(noPlanNote("clipboard:x", "")).toMatch(/^No plan clipboard:x\. Find/);
  });
});

describe("nearPlan", () => {
  it("finds a closed plan one slip off, and nothing when the list fails", async () => {
    const done = { id: "clipboard:ProxdWUf5jYV", executionStatus: "COMPLETED" } as ClipboardItem;
    expect(await nearPlan("clipboard:ProxdWUf5jV", async () => [done])).toBe(done);
    expect(await nearPlan("clipboard:ProxdWUf5jV", async () => { throw new Error("db"); })).toBeNull();
  });
});

describe("stale ids in tool calls (the reviewed slips, end to end)", () => {
  const owner = "user:operator";
  const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
  const closedPlan = { id: "clipboard:ProxdWUf5jYV", source: "PLAN", title: "Ship it", executionStatus: "COMPLETED", progressPercentage: 100, steps: [] } as unknown as ClipboardItem;
  const bruno = { id: "room:bruno001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
  const hugo = { id: "pane:jfbmOGsRVVd9", roomId: bruno.id, paneName: "Hugo", title: "Hugo", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;
  const f = createNousTools({
    world: async () => "world", rooms: async () => [bruno], listPanes: async () => [hugo],
    inspectPane: async () => ({ text: "", state: "UNKNOWN", sessionId: "session:1", tasks: [] } as never),
    roomTool: vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` })),
    plans: { list: async (_owner, all) => all ? [closedPlan] : [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null, notifications: { list: async () => [], resolve: async () => true }, releaseTrain: vi.fn(async () => ""),
    setNote: vi.fn(async () => {}), ask: vi.fn() as never, withdraw: vi.fn(async () => false),
    allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})), paneNotices: {} as never
  } as NousToolDeps);

  it("space_plan_read names the closed plan it meant", async () => {
    const read = await f.execute("space_plan_read", { plan: "clipboard:ProxdWUf5jV" } as never, ctx);
    expect(read).toMatchObject({ ok: false, result: expect.stringContaining("Did you mean clipboard:ProxdWUf5jYV (\"Ship it\", COMPLETED)?") });
  });

  it("a pane id with a dropped character names the pane it meant", async () => {
    const sent = await f.execute("space_notify_operator", { room: "Bruno", pane: "pane:jbmOGsRVVd9", title: "Sign-in", items: [{ hands: "SIGN_IN", text: "Approve" }], checked: ["Vault: none"] } as never, ctx);
    expect(sent).toMatchObject({ ok: false, result: expect.stringContaining("No room of yours holds a pane pane:jbmOGsRVVd9, open or closed: did you mean Hugo (pane:jfbmOGsRVVd9) in Bruno?") });
  });
});
