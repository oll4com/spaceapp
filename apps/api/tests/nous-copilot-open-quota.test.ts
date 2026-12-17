import { describe, expect, it, vi } from "vitest";
import type { GatewayAccount, Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { nousProviderRooms, type NousProviderRoom } from "../src/nous/tokens.js";
import { handoverTarget, hasRoom } from "../src/nous/quota-handover.js";
import { copilotOpenPlan, moveOpenedCopilots } from "../src/nous/copilot-open-quota.js";

/**
 * Operator 17/12: Nous opened Mail Copilot Iris on Claude with no Claude room (03:28Z, a copilot type names no CLI, so no check ran), and
 * Space's handover moved Nik to Antigravity (06:29Z) where every Gemini week was spent: buckets last read 6-9/12 read 0% used after their reset.
 */
const now = Date.parse("2026-12-17T06:29:35Z");
const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
const win = (usedPercent: number | null, resetAt: string | null, windowMinutes: number) => ({ usedPercent, resetAt, windowMinutes });
const account = (id: string, provider: string, extra: Partial<GatewayAccount> = {}): GatewayAccount => ({
  id, provider, label: `${id}.example`, alias: null, email: `${id}@example.invalid`, planType: "max", status: "ACTIVE", statusReason: null,
  priority: 0, warmupEnabled: false, resetCreditsAvailable: null, lastRefreshAt: at(-1), lastUsedAt: null, createdAt: at(-500),
  primaryWindow: win(10, at(3), 300), secondaryWindow: win(10, at(72), 10080), ...extra
} as GatewayAccount);
const gemini = (id: string, primary: ReturnType<typeof win>, secondary: ReturnType<typeof win>, planType = "free") =>
  account(id, "ANTIGRAVITY", { planType, primaryWindow: win(null, null, 300), secondaryWindow: win(null, null, 10080),
    quotaGroups: [{ key: "gemini", primaryWindow: primary, secondaryWindow: secondary }] } as Partial<GatewayAccount>);
// 17/12 06:29Z: three free accounts last read 6-9/12 (resets 8-13/12, long past), the rest read today with the week spent.
const stale = [gemini("free-a", win(100, "2026-12-13T02:01:55Z", 300), win(100, "2026-12-13T02:01:59Z", 10080)),
  gemini("free-b", win(0, "2026-12-08T10:00:54Z", 300), win(100, "2026-12-13T02:01:56Z", 10080)),
  gemini("free-c", win(0, "2026-12-09T23:45:47Z", 300), win(100, "2026-12-12T22:11:32Z", 10080))];
const spent = [gemini("free-d", win(100, at(110), 300), win(100, at(90), 10080)), gemini("pro-a", win(0, at(6), 300), win(100, at(64), 10080), "google-ai-pro")];
const claudeSpent = account("max-a", "CLAUDE", { primaryWindow: win(100, at(5), 300), secondaryWindow: win(100, at(40), 10080) });
const codexOpen = account("codex-a", "CODEX", { planType: "pro", primaryWindow: win(20, at(4), 300), secondaryWindow: win(30, at(50), 10080) });
const room = (rooms: NousProviderRoom[], key: string) => rooms.find((entry) => entry.key === key);

describe("Antigravity buckets with no reading since their reset (operator 17/12)", () => {
  it("are no room, so the 17/12 Gemini pool had none and the handover skips it", () => {
    const rooms = nousProviderRooms([...stale, ...spent, claudeSpent, codexOpen], null, now);
    expect(room(rooms, "gemini")).toMatchObject({ accounts: 5, nowLeft: 0 });
    expect(hasRoom(room(rooms, "gemini"))).toBe(false);
    expect(hasRoom(room(rooms, "claude"))).toBe(false);
    expect(handoverTarget(rooms, false, "cli:claude")).toMatchObject({ pool: "codex", runtimeId: "cli:codex" });
    // Before the fix the stale buckets read 0% used, 100% left: the Gemini pool had room and took Nik.
    expect(nousProviderRooms(stale, null, now).find((entry) => entry.key === "gemini")).toMatchObject({ accounts: 3, nowLeft: null });
  });

  it("a bucket whose reset passed by less than its shortest window still reads 0% used: the reading is fresh enough", () => {
    const justReset = gemini("free-e", win(100, at(-1), 300), win(100, at(-2), 10080));
    expect(room(nousProviderRooms([justReset], null, now), "gemini")).toMatchObject({ nowLeft: 100 });
    // One window with a future reset is a live reading: the account counts as before.
    const half = gemini("free-f", win(40, at(2), 300), win(100, "2026-12-13T02:01:59Z", 10080));
    expect(room(nousProviderRooms([half], null, now), "gemini")).toMatchObject({ nowLeft: 60 });
  });

  it("Claude Max and Codex read as before: a reset minutes ago is room, a reading days stale is none", () => {
    const fresh = account("codex-b", "CODEX", { planType: "pro", primaryWindow: win(100, at(-0.2), 300), secondaryWindow: win(30, at(50), 10080) });
    expect(room(nousProviderRooms([fresh], null, now), "codex")).toMatchObject({ nowLeft: 70 });
    const old = account("codex-c", "CODEX", { planType: "pro", primaryWindow: win(100, at(-100), 300), secondaryWindow: win(100, at(-50), 10080) });
    expect(room(nousProviderRooms([old], null, now), "codex")).toMatchObject({ accounts: 1, nowLeft: null });
    expect(room(nousProviderRooms([account("max-b", "CLAUDE")], null, now), "claude")).toMatchObject({ nowLeft: 90 });
  });
});

const roomOf = (key: string, nowLeft: number | null, extra: Partial<NousProviderRoom> = {}) =>
  ({ key, name: key === "claude" ? "Claude Max" : key === "codex" ? "Codex" : "Gemini (Antigravity)", provider: null, accounts: 1, nowLeft, atReset: null, pace: null, points: null, ...extra }) as NousProviderRoom;
const noClaude = [roomOf("claude", 0), roomOf("codex", 70), roomOf("gemini", 0)];

describe("copilotOpenPlan", () => {
  it("does nothing when Claude has room, with no sample, or for CLI types", () => {
    for (const plan of [copilotOpenPlan(["mail"], [roomOf("claude", 50), roomOf("codex", 0)]), copilotOpenPlan(["mail"], []), copilotOpenPlan(["claude", "codex"], noClaude)])
      expect(plan).toEqual({ moves: new Map(), refusal: null });
  });

  it("with no Claude room moves mail to the other route with room, the Engineer lead to the code route", () => {
    expect(copilotOpenPlan(["mail"], noClaude).moves.get("mail")).toMatchObject({ pool: "codex", runtimeId: "cli:codex" });
    const geminiOpen = [roomOf("claude", 0), roomOf("codex", 70), roomOf("gemini", 80)];
    const plan = copilotOpenPlan(["mail", "engineer", "claude"], geminiOpen);
    expect([...plan.moves].map(([type, target]) => [type, target.runtimeId])).toEqual([["mail", "cli:gemini"], ["engineer", "cli:codex"]]);
    expect(plan.refusal).toBeNull();
    // Antigravity whose pane quota check found nothing is no room for it.
    expect(copilotOpenPlan(["mail"], [roomOf("claude", 0), roomOf("codex", 0), roomOf("gemini", 80, { paneQuota: false })]).moves.size).toBe(0);
  });

  it("refuses when no route has room, naming the copilot", () => {
    const plan = copilotOpenPlan(["mail"], [roomOf("claude", 0), roomOf("codex", 1), roomOf("gemini", null)]);
    expect(plan.refusal).toMatch(/^Mail Copilot starts on Claude Code, and Claude Max has no room now;.*No pane was opened\.$/);
  });
});

const pane = (id: string, mode: string, name: string) => ({ id, mode, paneName: name, title: name, terminalRuntimeId: "cli:claude" }) as unknown as Pane;

describe("moveOpenedCopilots", () => {
  const plan = copilotOpenPlan(["mail"], noClaude);
  const listed = async () => [pane("pane:iris0001", "MAIL_COPILOT", "Iris"), pane("pane:nik00001", "MAIL_COPILOT", "Nik"), pane("pane:bob00001", "TERMINAL", "Bob")];

  it("switches only the copilots this open made", async () => {
    const switchRuntime = vi.fn(async () => {});
    const done = await moveOpenedCopilots(plan, { ok: true, result: "Opened Iris (pane:iris0001) and Bob (pane:bob00001)." }, listed, switchRuntime);
    expect(switchRuntime).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "pane:iris0001" }), "cli:codex");
    expect(done).toEqual({ ok: true, result: "Opened Iris (pane:iris0001) and Bob (pane:bob00001).\nIris started on GPT-6 Astra (cli:codex): Claude has no room now." });
  });

  it("says the handover moves it when the switch fails or cannot run, and does nothing with no move", async () => {
    const opened = { ok: true, result: "(pane:iris0001)" };
    expect((await moveOpenedCopilots(plan, opened, listed, vi.fn(async () => { throw new Error("CLI busy"); }))).result)
      .toMatch(/\nIris could not move to GPT-6 Astra \(CLI busy\); Space's quota handover/);
    expect((await moveOpenedCopilots(plan, opened, listed, undefined)).result).toMatch(/\nIris starts on Claude Code with no room there/);
    const lister = vi.fn(listed);
    expect(await moveOpenedCopilots(copilotOpenPlan(["mail"], []), opened, lister, vi.fn())).toBe(opened);
    // A failed open moves nothing.
    const failed = { ok: false, result: "is capped at 6 active panes" };
    expect(await moveOpenedCopilots(plan, failed, lister, vi.fn())).toBe(failed);
    expect(lister).not.toHaveBeenCalled();
  });
});

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const bruno = { id: "room:bruno001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const iris = { ...pane("pane:iris0001", "MAIL_COPILOT", "Iris"), roomId: bruno.id, isClosed: false } as unknown as Pane;

function tools(rooms: NousProviderRoom[], overrides: Partial<NousToolDeps> = {}) {
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: name === "open_panes" ? "Opened Iris (pane:iris0001)." : `ran ${name}` }));
  const switchRuntime = vi.fn(async () => {});
  const deps: NousToolDeps = {
    world: async () => "world", rooms: async () => [bruno], listPanes: async () => [iris],
    inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] } as never), roomTool,
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null, notifications: { list: async () => [], resolve: async () => true }, releaseTrain: vi.fn(async () => ""), setNote: vi.fn(async () => {}),
    ask: vi.fn() as never, withdraw: vi.fn(async () => false), allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})),
    paneNotices: {} as never, quotaWaits: async () => [], providerRooms: async () => rooms, switchRuntime,
    ...overrides
  };
  return { tools: createNousTools(deps), roomTool, switchRuntime };
}

describe("space_open_panes and Space Control panes.open for a copilot", () => {
  it("with no Claude room open it and start it on the route with room", async () => {
    const f = tools(noClaude);
    const opened = await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "mail", count: 1 }] }, ctx);
    expect(opened).toMatchObject({ ok: true, result: expect.stringContaining("Iris started on GPT-6 Astra (cli:codex)") });
    expect(f.roomTool).toHaveBeenCalledWith("open_panes", { panes: [{ type: "mail", count: 1 }] }, expect.anything());
    expect(f.switchRuntime).toHaveBeenCalledExactlyOnceWith(owner, expect.objectContaining({ id: iris.id }), "cli:codex");
  });

  it("with Claude room opens it on Claude as before", async () => {
    const f = tools([roomOf("claude", 60), roomOf("codex", 70)]);
    expect(await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "mail", count: 1 }] }, ctx)).toMatchObject({ ok: true, result: "Opened Iris (pane:iris0001)." });
    expect(f.switchRuntime).not.toHaveBeenCalled();
  });

  it("with no room anywhere opens nothing", async () => {
    const f = tools([roomOf("claude", 0), roomOf("codex", 2), roomOf("gemini", 0)]);
    expect(await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "mail", count: 1 }] }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringMatching(/^Mail Copilot starts on Claude Code.*No pane was opened\.$/) });
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("Space Control panes.open of a copilot with no Claude room is sent to space_open_panes; with room it runs", async () => {
    const action = { kind: "resource", operation: "panes.open", input: { counts: { mail: 1 } } };
    const f = tools(noClaude);
    expect(await f.tools.execute("space_execute", { room: "Bruno", actions: [action] }, ctx))
      .toMatchObject({ refused: true, result: expect.stringMatching(/^mail would start on Claude Code.*space_open_panes.*GPT-6 Astra\. Nothing was done\.$/) });
    expect(f.roomTool).not.toHaveBeenCalled();
    const none = tools([roomOf("claude", 0), roomOf("codex", 0)]);
    expect(await none.tools.execute("space_execute", { room: "Bruno", actions: [action] }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("No pane was opened.") });
    const ok = tools([roomOf("claude", 60)]);
    await ok.tools.execute("space_execute", { room: "Bruno", actions: [action] }, ctx);
    expect(ok.roomTool).toHaveBeenCalled();
  });
});
