import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { geminiQuotaHold } from "../src/nous/pane-quota-guard.js";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeMaxHasNoRoom, CONVERSATION_MAX, createHandoverSummary, createPaneConversation, createQuotaHandover, gatewayStopLine, SUMMARY_MAX, RESUME_TEXT, handoverCovers, handoverTarget, quotaPool, runtimeOfType, withRoomText, type QuotaHandoverDeps, type QuotaHandoverRecord } from "../src/nous/quota-handover.js";
import { renderNousProviderAdvice, type NousProviderRoom } from "../src/nous/tokens.js";
import { ACCOUNT_VERIFICATION_RULE } from "../src/cli-adapters/activity.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { noteSpacePrompt, spacePromptAt } from "../src/space-prompts.js";
import { noteOperatorPaneInput, operatorCloseHold } from "../src/queue-operator-grants.js";

/** Operator 14/11 19:56 BKK (nous_msg:f0d48b42f0594abea09e2bca): work on a pool with no room goes to a provider with room, never onto it. */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const felix = { id: "room:felix001", name: "Felix", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const pane = (id: string, paneName: string, runtime = "cli:codex", extra: Partial<Pane> = {}) => ({ id, roomId: felix.id, paneName, title: paneName, mode: "TERMINAL",
  terminalRuntimeId: runtime, isClosed: false, ...extra } as unknown as Pane);
const room = (key: string, name: string, nowLeft: number | null, extra: Partial<NousProviderRoom> = {}): NousProviderRoom =>
  ({ key, name, provider: null, accounts: 2, nowLeft, atReset: null, pace: null, points: null, ...extra } as NousProviderRoom);
const codexOut = [room("codex", "Codex", 0), room("claude", "Claude Max", 60), room("gemini", "Gemini (Antigravity)", 80)];
const since = "2026-11-14T12:20:00.000Z";

function tools(overrides: Partial<NousToolDeps> = {}) {
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
  const deps: NousToolDeps = {
    world: async () => "world",
    rooms: async () => [felix],
    listPanes: async () => [pane("pane:bob00001", "Bob"), pane("pane:andy0001", "Andy", "cli:claude")],
    inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] } as never),
    roomTool,
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null,
    notifications: { list: async () => [], resolve: async () => true },
    releaseTrain: vi.fn(async () => ""),
    setNote: vi.fn(async () => {}),
    ask: vi.fn() as never,
    withdraw: vi.fn(async () => false),
    allowances: async () => ({ promote: false, warm: false }),
    answerPrompt: vi.fn(async () => ({})),
    paneNotices: {} as never,
    providerRooms: async () => codexOut,
    ...overrides
  };
  return { tools: createNousTools(deps), roomTool };
}

describe("no-room guard", () => {
  it("uses the Gemini pane quota decision for opens, token advice, task models and reset followups despite cached 100% room", async () => {
    let paneQuota = false;
    const pools = () => [room("claude", "Claude Max", 0), room("codex", "Codex", 0),
      room("gemini", "Gemini (Antigravity)", 100, { paneQuota, atReset: { percent: 100, resetAt: "2026-12-07T00:00:00.000Z" } })];
    const run = vi.fn(async () => ({ ok: true, display: "Set", result: "Set" }));
    const f = tools({ providerRooms: async () => pools(), tokenState: async () => renderNousProviderAdvice(pools(), (at) => at, "UTC"), followups: { run } as never });
    const open = () => f.tools.execute("space_open_panes", { room: "Felix", panes: [{ type: "gemini", count: 1 }] }, ctx);
    const wait = (pool: string) => f.tools.execute("space_nous_followup", { op: "add", note: `${pool} quota reset: continue the research`, inMinutes: 60, waitsOn: "QUOTA_RESET", pools: ["claude", "codex", "gemini"] }, ctx);

    expect(await open()).toMatchObject({ refused: true, display: "Gemini (Antigravity): no Google quota for gemini panes" });
    expect(f.roomTool).not.toHaveBeenCalled();
    const blocked = (await f.tools.execute("space_token_state", {}, ctx)).result;
    expect(blocked).toContain("Gemini (Antigravity) no Google quota for gemini panes");
    expect(blocked).not.toMatch(/use now [^;]*Gemini/);
    expect(blocked).not.toContain("Gemini (Antigravity) 100% left now");
    expect(blocked).toContain("research → none has room: waits for a reset;");
    expect(blocked).not.toContain("pane type gemini");
    expect(await wait("Gemini")).toMatchObject({ ok: true, result: expect.not.stringMatching(/(Run|Move) it now/) });
    expect(await wait("Claude")).toMatchObject({ ok: true, result: expect.not.stringMatching(/(Run|Move) it now/) });
    expect(run).toHaveBeenCalledTimes(2);

    paneQuota = true;
    expect(await open()).toMatchObject({ ok: true });
    expect(f.roomTool).toHaveBeenCalledExactlyOnceWith("open_panes", { panes: [{ type: "gemini", count: 1 }] }, expect.anything());
    const available = (await f.tools.execute("space_token_state", {}, ctx)).result;
    expect(available).toMatch(/use now [^;]*Gemini \(Antigravity\)/);
    expect(available).toContain("Gemini (Antigravity) 100% left now");
    expect(available).toContain("research → Gemini 4 Neon (gemini-4-neon)");
    expect(await wait("Gemini")).toMatchObject({ ok: true, result: expect.stringContaining("Run it now: Gemini (Antigravity) has room now") });
    expect(await wait("Claude")).toMatchObject({ ok: true, result: expect.stringContaining("Run it now: Gemini (Antigravity) has room now") });
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("engproj:6rLu8JS_Sxj9 (15/12): a prompt to a gemini pane whose quota ran out after it opened says so and names the close, never a refused open", async () => {
    let paneQuota = true;
    const pools = () => [room("claude", "Claude Max", 0), room("codex", "Codex", 0), room("gemini", "Gemini (Antigravity)", 100, { paneQuota })];
    const bob = pane("pane:bob00001", "Bob", "cli:gemini", { modelId: "gemini-4-hydrogen" });
    const f = tools({ providerRooms: async () => pools(), listPanes: async () => [bob] });
    expect(await f.tools.execute("space_open_panes", { room: "Felix", panes: [{ type: "gemini", count: 1 }] }, ctx)).toMatchObject({ ok: true });
    paneQuota = false;
    const sent = await f.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "start" }, ctx);
    expect(sent).toMatchObject({ refused: true, display: "Gemini (Antigravity): no Google quota for gemini panes" });
    expect(sent.result).toContain("ran out after it opened");
    expect(sent.result).toContain("space_close_pane");
    expect(sent.result).not.toContain("the open would be refused");
    expect((await f.tools.execute("space_open_panes", { room: "Felix", panes: [{ type: "gemini", count: 1 }] }, ctx)).result).toContain("the open would be refused");
  });

  it("audit r2 6/12 (13 'Gemini has room now' refusals after 19:40Z): a code wait or a ruled-out Gemini never moves to Gemini", async () => {
    const pools = [room("claude", "Claude Max", 0), room("codex", "Codex", 0), room("gemini", "Gemini (Antigravity)", 100, { paneQuota: true })];
    const run = vi.fn(async () => ({ ok: true, display: "Set", result: "Set" }));
    const f = tools({ providerRooms: async () => pools, followups: { run } as never });
    const wait = (note: string, pools: string[], reason?: string) => f.tools.execute("space_nous_followup", { op: "add", note, inMinutes: 60, waitsOn: "QUOTA_RESET", pools, ...(reason ? { reason } : {}) }, ctx);
    const clean = { ok: true, result: expect.not.stringMatching(/(Run|Move) it now/) };
    expect(await wait("After Codex 15:17 reset: switch pane to gpt-6-astra and fix Nous errors", ["claude", "codex"])).toMatchObject(clean);
    expect(await wait("Codex quota reset: continue the research", ["codex", "gemini"])).toMatchObject({ ok: true, result: expect.stringContaining("Run it now: Gemini") });
    expect(await wait("Continue the research after the quota reset", ["claude", "codex"], "Codex quota reset; space_open_panes refused Gemini")).toMatchObject(clean);
    expect(await wait("Continue the research after the quota reset", ["claude", "codex"], "Codex quota reset, Gemini barred")).toMatchObject(clean);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("opens Codex despite a Gemini local-account refusal, and reports the partial batch without retrying either type", async () => {
    const roomTool = vi.fn(async (_name: string, args: { panes: Array<{ type: string; count: number }> }) => {
      if (args.panes.some((entry) => entry.type === "gemini")) return { ok: false, display: "Open panes failed", result: "No Google account with available quota/tokens found for Gemini CLI. Fallback: wait for quota reset or check licenses.", holdCode: "GEMINI_NO_QUOTA" as const };
      return { ok: true, display: "Opened Codex", result: "Opened Cody (pane:cody0001)." };
    });
    const f = tools({ roomTool: roomTool as NousToolDeps["roomTool"], providerRooms: async () => [room("codex", "Codex", 80), room("gemini", "Gemini (Antigravity)", 80)] });
    const result = await f.tools.execute("space_open_panes", { room: "Felix", panes: [{ type: "gemini", count: 1 }, { type: "codex", count: 1 }] }, ctx);
    expect(result).toMatchObject({ ok: false, result: expect.stringContaining("Opened Cody (pane:cody0001)") });
    expect(result.result).toContain("No Google account with available quota/tokens");
    expect(result.result).toContain("Do not repeat successful opens");
    expect(result.result).toContain("Gateway pool advice");
    expect(roomTool.mock.calls.map((call) => call[1].panes)).toEqual([[{ type: "gemini", count: 1 }], [{ type: "codex", count: 1 }]]);
  });

  it("keeps each pool's quota hold in a mixed open and does not open the refused type", async () => {
    const f = tools();
    const result = await f.tools.execute("space_open_panes", { room: "Felix", panes: [{ type: "codex", count: 1 }, { type: "claude", count: 1 }] }, ctx);
    expect(result).toMatchObject({ ok: false });
    expect(result.result).toContain('Codex "avoid (no room now)"');
    expect(f.roomTool).toHaveBeenCalledExactlyOnceWith("open_panes", { panes: [{ type: "claude", count: 1 }] }, expect.anything());
  });

  it("maps runtimes and pane types onto their quota pools", () => {
    expect([quotaPool("cli:codex"), quotaPool("cli:claude"), quotaPool("cli:gemini"), quotaPool("cli:gemini", "claude-opus-4-6"), quotaPool("cli:opencode")])
      .toEqual(["codex", "claude", "gemini", "antigravity-claude", null]);
    // nous_msg:35d3e36f: a space-gateway-claude model outside Claude Code bills the Claude API key's pool.
    expect([quotaPool("cli:opencode", "space-gateway-claude/claude-opus-5-5"), quotaPool("cli:claude", "space-gateway-claude/claude-opus-5-5")]).toEqual(["anthropic", "claude"]);
    expect([runtimeOfType("codex"), runtimeOfType("codex-light"), runtimeOfType("Claude"), runtimeOfType("agy")]).toEqual(["cli:codex", "cli:codex", "cli:claude", "cli:gemini"]);
  });

  it("refuses a prompt, a standing dispatch, a model and a new pane onto Codex with no room, and names where the work goes", async () => {
    const f = tools();
    const calls: Array<[string, Record<string, unknown>, typeof ctx]> = [
      ["space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "continue" }, ctx],
      ["space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "continue", when: "after_turn" }, { ...ctx, turnId: "standing-dispatch" }],
      ["space_open_panes", { room: "Felix", panes: [{ type: "codex", count: 1 }] }, ctx],
      ["space_set_pane_model", { room: "Felix", pane: "Bob", modelId: "gpt-6-astra" }, ctx],
      ["space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "prompt", target: { paneIds: ["pane:bob00001"] }, text: "go" }] }, ctx]
    ];
    for (const [name, args, context] of calls) {
      expect(await f.tools.execute(name, args, context)).toMatchObject({ ok: false, refused: true,
        result: expect.stringMatching(/Codex "avoid \(no room now\)".*code → Claude Opus 5\.5 \(pane type claude, model claude-opus-5-5\); other work → Gemini/) });
    }
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  it("slice 24 (Dino/Oscar 15/11 09:17Z): an agy pane's pool follows the model it runs now, so Gemini passes while Claude · GPT on Antigravity is empty", async () => {
    const agyOut = [room("antigravity-claude", "Claude · GPT on Antigravity", 0), room("gemini", "Gemini (Antigravity)", 99), room("claude", "Claude Max", 60)];
    const oscar = pane("pane:oscar001", "Oscar", "cli:gemini", { modelId: "claude-opus-4-6" });
    const run = (live: string | null) => tools({ providerRooms: async () => agyOut, listPanes: async () => [oscar],
      inspectPane: async () => ({ text: "", state: "IDLE", modelId: live, tasks: [] } as never),
      paneLastWorkReport: async () => ({ status: "DONE", at: since, summary: "done", left: [] }) });
    const save = { room: "Felix", panes: ["Oscar"], text: "save to memory" };
    const gemini = run("gemini-3.8-flash-high");
    expect(await gemini.tools.execute("space_send_to_pane", save, ctx)).not.toMatchObject({ refused: true });
    expect(await gemini.tools.execute("space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "prompt", target: { paneIds: [oscar.id] }, text: "save to memory" }] }, ctx)).not.toMatchObject({ refused: true });
    for (const live of ["claude-opus-4-6", null]) // a live Claude model, or none (stored claude-opus-4-6), is still refused
      expect(await run(live).tools.execute("space_send_to_pane", save, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("Claude · GPT on Antigravity") });
    // 1-7/12: 25 such refused saves told Nous to give the work elsewhere; a save names the close that saves for the pane, a work prompt does not.
    expect((await run(null).tools.execute("space_send_to_pane", save, ctx)).result).toContain("close it with space_close_pane and `moved`");
    expect((await run(null).tools.execute("space_send_to_pane", { ...save, text: "next step" }, ctx)).result).not.toContain("space_close_pane");
  });

  // Operator 28/11 22:19 BKK (nous_msg:0ee535e0): Codex at 0% with "+1 reset" took Cody, Hugo and Iris in Bruno into 429s; a credit is no room until the operator spends it.
  it("lets work onto a pool with room, never onto one at 0% holding only reset credits", async () => {
    expect(await tools().tools.execute("space_send_to_pane", { room: "Felix", panes: ["Andy"], text: "continue" }, ctx)).not.toMatchObject({ refused: true });
    const credits = tools({ providerRooms: async () => [room("codex", "Codex", 0, { resetCredits: { credits: 1, accounts: 1, weekPercent: 100 } }), ...codexOut.slice(1)] });
    expect(await credits.tools.execute("space_open_panes", { room: "Felix", panes: [{ type: "codex", count: 1 }] }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("Codex") });
    expect(await credits.tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "Nous brief: next step" }, ctx)).toMatchObject({ refused: true });
  });

  it("a week ahead of its pace is no refusal (operator 21/11 20:00 BKK, nous_msg:eedece6d; was the daily token check of 15/11)", async () => {
    const runsOut = [room("codex", "Codex", 18, { atReset: { percent: 0, resetAt: "2026-11-21T01:45:40.000Z" } }), room("claude", "Claude Max", 50, { atReset: { percent: 20, resetAt: "2026-11-19T21:00:00.000Z" } })];
    const idle = tools({ providerRooms: async () => runsOut, paneLastWorkReport: async () => ({ status: "DONE", at: since, summary: "done" }) });
    for (const [name, args] of [["space_open_panes", { room: "Felix", panes: [{ type: "codex", count: 1 }] }], ["space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "next step" }],
      ["space_execute", { room: "Felix", actions: [{ kind: "pane", operation: "prompt", target: { paneIds: ["pane:bob00001"] }, text: "go" }] }]] as const) {
      expect(await idle.tools.execute(name, args, ctx)).not.toMatchObject({ refused: true });
    }
  });

  it("lets a quota-waiting pane close once Space handed its task over", async () => {
    const waits = (handedOver: boolean) => async () => [{ paneId: "pane:bob00001", label: "Bob", since, resetsAt: null, handedOver }];
    expect(await tools({ quotaWaits: waits(false) }).tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ refused: true });
    expect(await tools({ quotaWaits: waits(true) }).tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ ok: true });
  });

  // 1/12 step log (7/7 quota-handover closes refused): a USAGE_LIMIT pane reads waiting/busy in roomCloseouts; passing `moved` saves its newest report and closes it past closeReadyGuard, even on a longQuotaWait where the pool still has room.
  it("closes a quota-waiting pane with moved past closeReadyGuard (waiting/busy) and saves its newest report, including on a long quota wait", async () => {
    const closeouts = { roomCloseouts: async () => [{ pane: pane("pane:bob00001", "Bob"), state: "waiting", skip: "busy", closable: false, save: "not saved" }], closed: vi.fn(async () => {}) } as unknown as NousToolDeps["closeouts"];
    const save = vi.fn(async () => ({ id: "space_memory:m1" }));
    const memory = { save } as unknown as NousToolDeps["memory"];
    const waits = async () => [{ paneId: "pane:bob00001", label: "Bob", since, resetsAt: null, handedOver: true }];
    const withRoom = [room("codex", "Codex", 40), ...codexOut.slice(1)];
    const fNoRoom = tools({ closeouts, memory, quotaWaits: waits });
    expect(await fNoRoom.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ refused: true });
    const rNoRoom = await fNoRoom.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"], moved: "Cleo (pane:new00001) on Claude Opus 5.5" }, ctx);
    expect(rNoRoom.ok, rNoRoom.result).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    const fLongWait = tools({ closeouts, memory, quotaWaits: waits, providerRooms: async () => withRoom });
    const rLongWait = await fLongWait.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"], moved: "Cleo (pane:new00001) on Claude Opus 5.5" }, ctx);
    expect(rLongWait.ok, rLongWait.result).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe("Claude API key for code panes (nous_msg:a0e6a7a4da2944d0af75ce09, nous_msg:35d3e36f8d414784bde8e43f)", () => {
  const ops = (nowLeft: number, extra: Partial<NousProviderRoom> = {}) => [room("claude", "Claude Max", nowLeft, { bestAccount: "ops", ...extra }),
    room("codex", "Codex", 0), room("anthropic", "Claude API key", null, { accounts: 1, api: { balance: "$109.71", percent: 14, exhausted: false } })];
  const finn = pane("pane:finn0001", "Finn", "cli:opencode", { modelId: "space-gateway-claude/claude-opus-5-5" });
  const nik = pane("pane:nik00001", "Nik", "cli:opencode");
  const andy = pane("pane:andy0001", "Andy", "cli:claude");
  const run = (rooms: NousProviderRoom[], extra: Partial<NousToolDeps> = {}) => tools({ providerRooms: async () => rooms, listPanes: async () => [andy, finn, nik],
    paneLastWorkReport: async () => ({ status: "DONE", at: since, summary: "done" }), ...extra });
  const keyModel = { room: "Felix", pane: "Nik", modelId: "space-gateway-claude/claude-opus-5-5" };
  const prompt = (name: string) => ({ room: "Felix", panes: [name], text: "next step" });

  it("explains the unsupported API-key model on Claude Code before Max quota, without switching or holding it", async () => {
    for (const maxLeft of [0, 60]) {
      const hold = vi.fn();
      const f = run(ops(maxLeft), { held: { hold } as unknown as NousToolDeps["held"] });
      const result = await f.tools.execute("space_set_pane_model", { ...keyModel, pane: "Andy" }, ctx);
      expect(result).toMatchObject({ ok: false, refused: true, display: "API-key route unavailable in Claude Code" });
      expect(result.result).toContain("cli:opencode");
      expect(result.result).toContain("space-gateway-claude/claude-opus-5-5");
      expect(result.result).not.toContain('Claude Max "avoid');
      expect(f.roomTool).not.toHaveBeenCalled();
      expect(hold).not.toHaveBeenCalled();
    }
  });

  it("both guards share one room test: ops at 5% opens the key and closes Max, crew at 30% the other way round, never both closed", async () => {
    expect([claudeMaxHasNoRoom(ops(5)), claudeMaxHasNoRoom(ops(30)), claudeMaxHasNoRoom([]), claudeMaxHasNoRoom(ops(5, { resetCredits: { credits: 1, accounts: 1, weekPercent: 100 } }))]).toEqual([true, false, true, true]);
    const out = run(ops(5));
    expect(await out.tools.execute("space_set_pane_model", keyModel, ctx)).not.toMatchObject({ refused: true });
    expect(out.roomTool).toHaveBeenCalledTimes(1);
    expect(await out.tools.execute("space_send_to_pane", prompt("Finn"), ctx)).not.toMatchObject({ refused: true });
    expect(await out.tools.execute("space_send_to_pane", prompt("Andy"), ctx)).toMatchObject({ refused: true, display: "Claude Max: no room now" });
    const crew = run(ops(30, { bestAccount: "crew" }));
    expect(await crew.tools.execute("space_set_pane_model", keyModel, ctx)).toMatchObject({ refused: true, display: "Claude Max has room" });
    expect(await crew.tools.execute("space_send_to_pane", prompt("Andy"), ctx)).not.toMatchObject({ refused: true });
    expect(crew.roomTool).not.toHaveBeenCalledWith("configure_pane", expect.anything(), expect.anything());
  });

  it("operator 2/12 (09:23:25Z send refused Max, 09:23:40Z set_pane_model refused the key): a fresh sample flipping at the 8% edge keeps the key open after a Max refusal", async () => {
    let rooms = ops(7.6);
    const edge = run([], { providerRooms: async () => rooms });
    expect(await edge.tools.execute("space_send_to_pane", prompt("Andy"), ctx)).toMatchObject({ refused: true, display: "Claude Max: no room now" });
    rooms = ops(8.2);
    expect(await edge.tools.execute("space_set_pane_model", keyModel, ctx)).not.toMatchObject({ refused: true });
    // With no Max refusal behind it, Max at 30% still keeps the key closed (crew case above).
    expect(await run(ops(30)).tools.execute("space_set_pane_model", keyModel, ctx)).toMatchObject({ refused: true, display: "Claude Max has room" });
  });

  it("stops a key pane once the Claude API key has no balance left", async () => {
    const broke = ops(5);
    broke[2] = { ...broke[2]!, api: { balance: null, percent: 0, exhausted: true } };
    const f = run(broke);
    expect(await f.tools.execute("space_send_to_pane", prompt("Finn"), ctx)).toMatchObject({ refused: true, display: "Claude API key: no balance left" });
    expect(await f.tools.execute("space_set_pane_model", keyModel, ctx)).toMatchObject({ refused: true, display: "Claude API key: no balance left" });
  });

  it("lets work whose panes are all under an active pace-cap emergency past no room, but never onto a pool at 0% or rate limited", async () => {
    const emergency = (entry: { all?: boolean; panes?: string[] } | null) => ({ paceCapEmergency: { sends: false, on: vi.fn() as never, off: vi.fn() as never,
      active: async () => entry && { all: entry.all ?? false, panes: entry.panes ?? [], reason: "operator order", setAt: since, until: "2999-01-01T00:00:00.000Z" } } });
    const andyGo = prompt("Andy");
    expect(await run(ops(5), emergency({ panes: [andy.id] })).tools.execute("space_send_to_pane", andyGo, ctx)).not.toMatchObject({ refused: true });
    expect(await run(ops(5), emergency({ panes: [andy.id] })).tools.execute("space_execute", { room: "Felix",
      actions: [{ kind: "pane", operation: "prompt", target: { paneIds: [andy.id] }, text: "go" }] }, ctx)).not.toMatchObject({ refused: true });
    // Not every target named, a new pane under a pane list, no emergency: refused as before.
    expect(await run(ops(5), emergency({ panes: ["pane:other001"] })).tools.execute("space_send_to_pane", andyGo, ctx)).toMatchObject({ refused: true });
    expect(await run(ops(5), emergency({ panes: [andy.id] })).tools.execute("space_open_panes", { room: "Felix", panes: [{ type: "claude", count: 1 }] }, ctx)).toMatchObject({ refused: true });
    expect(await run(ops(5), emergency(null)).tools.execute("space_send_to_pane", andyGo, ctx)).toMatchObject({ refused: true });
    // An emergency for all work covers a new pane too.
    expect(await run(ops(5), emergency({ all: true })).tools.execute("space_open_panes", { room: "Felix", panes: [{ type: "claude", count: 1 }] }, ctx)).not.toMatchObject({ refused: true });
    // A pool at 0% or a rate-limited best account stays refused.
    expect(await run(ops(0), emergency({ all: true })).tools.execute("space_send_to_pane", andyGo, ctx)).toMatchObject({ refused: true, display: "Claude Max: no room now" });
    expect(await run(ops(5, { bestStatus: "RATE_LIMITED" }), emergency({ all: true })).tools.execute("space_send_to_pane", andyGo, ctx)).toMatchObject({ refused: true });
    // Runs out before its reset is no refusal at all (operator 21/11 20:00 BKK).
    const runsOut = [room("claude", "Claude Max", 40, { atReset: { percent: 0, resetAt: "2026-11-20T00:00:00.000Z" } }), room("codex", "Codex", 50)];
    expect(await run(runsOut, emergency(null)).tools.execute("space_send_to_pane", andyGo, ctx)).not.toMatchObject({ refused: true });
  });
});

describe("quota handover", () => {
  it("routes code to Claude Opus 5.5, else GPT-6 Astra while Codex has room, never Flash 3.8 or Antigravity (operator 30/11); other work to Gemini", () => {
    expect(handoverTarget(codexOut, true)).toMatchObject({ pool: "claude", modelId: "claude-opus-5-5" });
    const claudeOutGeminiReady = [room("claude", "Claude Max", 2), room("gemini", "Gemini (Antigravity)", 70), room("codex", "Codex", 40)];
    expect(handoverTarget(claudeOutGeminiReady, true)).toMatchObject({ pool: "codex", type: "codex", modelId: "gpt-6-astra", runtimeId: "cli:codex" });
    expect(withRoomText(claudeOutGeminiReady)).toContain("code → GPT-6 Astra (pane type codex, model gpt-6-astra)");
    expect(withRoomText(claudeOutGeminiReady)).toContain("never Flash 3.8 or Antigravity");
    expect(handoverTarget([room("claude", "Claude Max", 2), room("codex", "Codex", 40)], true)).toMatchObject({ pool: "codex", modelId: "gpt-6-astra" });
    // 11/12 (Bruno): a run the Gateway refused at its 90% stop or a daily cap names where the work goes; other failures say nothing.
    const stop = gatewayStopLine("Bruno", "Finn", "Z.AI has spent about $270.58 of its $300 credit; Space Gateway stops at 90% so the card is never charged.", claudeOutGeminiReady);
    expect(stop).toContain("Finn's run failed on a Space Gateway stop");
    expect(stop).toContain("code → GPT-6 Astra (pane type codex");
    expect(gatewayStopLine("Bruno", "Iris", "key opencode-free-pools has spent $59.82 of its $60.00 daily cap", claudeOutGeminiReady)).toContain("Iris");
    expect(gatewayStopLine("Bruno", "Finn", "ECONNRESET", claudeOutGeminiReady)).toBeNull();
    expect(handoverTarget(codexOut, false)).toMatchObject({ pool: "gemini" });
    // 4/12: the catalog refused Gemini while the advice showed room: the refusal is a hold naming another provider, never Gemini again.
    const geminiOut = geminiQuotaHold({ ok: false, display: "x", result: "Gemini: No Google account has available Gemini quota.", holdCode: "GEMINI_NO_QUOTA" }, claudeOutGeminiReady);
    expect(geminiOut).toMatchObject({ ok: false, refused: true, display: "Gemini: no quota now" });
    expect(geminiOut.result).toContain("other work → GPT-6 Astra (pane type codex");
    expect(geminiOut.result).not.toContain("pane type gemini");
    expect(geminiQuotaHold({ ok: false, display: "x", result: "Room is capped at 16 active panes" }, claudeOutGeminiReady)).not.toHaveProperty("refused");
    // Claude and Codex spent: code waits for a reset, even with Gemini full of room.
    expect(handoverTarget([room("claude", "Claude Max", 2), room("gemini", "Gemini (Antigravity)", 90), room("codex", "Codex", 3)], true)).toBeNull();
    // 19/12: an OpenCode Azure pane still opens then, so the text names its scope.
    expect(withRoomText([room("claude", "Claude Max", 2), room("gemini", "Gemini (Antigravity)", 2), room("codex", "Codex", 3)])).toContain("paid API routes such as Azure OpenAI are not counted");
  });

  it("puts a pool ahead of its week pace last: Codex GPT-6 Astra takes code first, Gemini other work (operator 28/11)", () => {
    const claudeAhead = room("claude", "Claude Max", 60, { pace: "AHEAD", points: 30 });
    expect(handoverTarget([claudeAhead, room("gemini", "Gemini (Antigravity)", 70), room("codex", "Codex", 40)], true)).toMatchObject({ pool: "codex", modelId: "gpt-6-astra" });
    expect(handoverTarget([claudeAhead, room("gemini", "Gemini (Antigravity)", 5), room("codex", "Codex", 40)], false)).toMatchObject({ pool: "codex", modelId: "gpt-6-astra" });
    // Still the fallback when it is the only code pool with room.
    expect(handoverTarget([claudeAhead, room("gemini", "Gemini (Antigravity)", 70), room("codex", "Codex", 3)], true)).toMatchObject({ pool: "claude" });
  });

  it("allows opening a Gemini pane and setting gemini-4-neon when Claude pools have no room and Gemini has room", async () => {
    const claudeOut = [room("claude", "Claude Max", 0), room("antigravity-claude", "Claude · GPT on Antigravity", 0), room("gemini", "Gemini (Antigravity)", 80)];
    const oscar = pane("pane:oscar001", "Oscar", "cli:gemini");
    const f = tools({ providerRooms: async () => claudeOut, listPanes: async () => [oscar] });
    expect(await f.tools.execute("space_open_panes", { room: "Felix", panes: [{ type: "gemini", count: 1 }] }, ctx)).toMatchObject({ ok: true });
    expect(await f.tools.execute("space_set_pane_model", { room: "Felix", pane: "Oscar", modelId: "gemini-4-neon" }, ctx)).toMatchObject({ ok: true });
  });

  // Plan clipboard:ctLH0WLP19Wf B4: a call without modelId and the broken gemini-4-neon-high (374 of 374 Gateway errors) are refused before they run.
  it("refuses space_set_pane_model without a modelId or on gemini-4-neon-high before it runs", async () => {
    const f = tools();
    const missing = await f.tools.execute("space_set_pane_model", { room: "Felix", pane: "Bob" }, ctx);
    expect(missing.ok).toBe(false);
    expect(missing.result).toMatch(/modelId[\s\S]*Nothing done/);
    const broken = await f.tools.execute("space_set_pane_model", { room: "Felix", pane: "Bob", modelId: "gemini-4-neon-high" }, ctx);
    expect(broken.ok).toBe(false);
    expect(broken.result).toContain("use gemini-4-neon");
    expect(f.roomTool).not.toHaveBeenCalled();
  });

  function harness(opts: { rooms?: NousProviderRoom[]; code?: boolean; idle?: boolean; cap?: number; resetsAt?: string; busy?: QuotaHandoverDeps["busy"]; runtime?: string; modelId?: string; rule?: string; id?: string; summary?: string; worker?: string; andyWorker?: string; engineerHandover?: QuotaHandoverDeps["engineerHandover"] } = {}) {
    const workerOf = (projectId?: string) => projectId ? { engineerCopilotMetadata: { version: 1, role: "WORKER", projectId } } : {};
    const bob = pane(opts.id ?? "pane:bob00001", "Bob", opts.runtime ?? "cli:codex", { cwd: "/opt/spaceapp/var/worktrees/space/wt-x", taskMetadata: { description: "Fix the parser", steps: ["read", "fix"], planId: "clipboard:plan1" }, ...workerOf(opts.worker) } as never);
    const andy = pane("pane:andy0001", "Andy", "cli:claude", workerOf(opts.andyWorker) as never);
    const panes: Pane[] = [bob, ...(opts.idle ? [andy] : [])];
    const details: Record<string, unknown> = { [bob.id]: { status: "waiting", reason: "Usage limit", since, modelId: opts.modelId ?? "gpt-6-sol", resetsAt: opts.resetsAt ?? null, rule: opts.rule }, [andy.id]: { status: "idle" } };
    const records = new Map<string, { version: number; value: QuotaHandoverRecord }>();
    const closedUnder: Array<string | undefined> = [];
    const execute = vi.fn(async (_owner: string, tool: string) => {
      if (tool === "space_open_panes" && opts.cap && panes.filter((entry) => !entry.isClosed).length >= opts.cap) {
        return { ok: false, holdCode: "ROOM_FULL" as const, result: `Room ${felix.id} is capped at ${opts.cap} active panes.\nNot enough finished panes with a verified save to close (0 of 1).` };
      }
      if (tool === "space_open_panes") panes.push(pane("pane:new00001", "Cleo", "cli:claude"));
      // The close guard (wiring quotaWaits) passes a quota-waiting pane only under its HANDED_OVER record.
      if (tool === "space_close_pane") { closedUnder.push(records.get(bob.id)?.value.status); bob.isClosed = true; }
      return { ok: true, result: `ran ${tool}` };
    });
    const notice = vi.fn(async () => {});
    const handover = createQuotaHandover({
      operatorHold: async (_owner, pane, since) => operatorCloseHold(pane, true, false, since),
      owners: async () => [owner], rooms: async () => [felix], providerRooms: async () => opts.rooms ?? codexOut,
      readActivity: async () => ({ data: panes.filter((entry) => !entry.isClosed), activity: {}, details, sampledAt: since } as never),
      listPanes: async () => [...panes], execute, reports: async () => "Bob reported: parser half done", notice,
      record: { get: async (id) => records.get(id) ?? null,
        write: async (_pane, value, expected) => { if ((records.get(_pane.id)?.version ?? 0) !== expected) return false; records.set(_pane.id, { version: expected + 1, value }); return true; } },
      isCode: () => opts.code ?? true, busy: opts.busy, ...(opts.summary !== undefined ? { summary: async () => opts.summary! } : {}),
      ...(opts.engineerHandover ? { engineerHandover: opts.engineerHandover } : {})
    });
    return { handover, execute, notice, records, bob, closedUnder };
  }

  it("Pane Watch: a recovered 429 claims its quota record once across ticks; a fresh 429 without progress never loops", async () => {
    const h = harness({ rooms: [room("codex", "Codex", 40)], busy: async () => false });
    const resume = () => h.handover.watched429(owner, h.bob, 7, since, Date.parse(since), async () => true);
    await Promise.all([resume(), resume()]);
    await resume();
    await h.handover.watched429(owner, h.bob, 9, new Date(Date.now() + 1000).toISOString(), Date.parse(since), async () => true);
    expect(h.execute).toHaveBeenCalledExactlyOnceWith(owner, "space_execute", { room: felix.id, actions: [
      { kind: "pane", operation: "continue", target: { paneIds: [h.bob.id], state: "OPEN" }, text: "continue", when: "NOW" }
    ] });
  });

  it("Pane Watch: a turn that started during the claim, a busy pane and an unavailable pool receive nothing", async () => {
    for (const [busy, left] of [[true, 40], [false, 0], [false, 40]] as const) {
      const h = harness({ rooms: [room("codex", "Codex", left)], busy: async () => busy });
      let ready = true;
      await h.handover.watched429(owner, h.bob, 7, since, Date.parse(since), async () => { const was = ready; ready = false; return was; });
      expect(h.execute).not.toHaveBeenCalled();
      if (busy || !left) expect(h.records.size).toBe(0);
      else expect(h.records.get(h.bob.id)?.value.status).toBe("RESUME_ATTEMPT");
    }
  });

  it("opens a Claude pane, sets Opus, sends the task with its plan, cwd and report, closes the exhausted pane, once", async () => {
    const h = harness();
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => call[1])).toEqual(["space_open_panes", "space_set_pane_model", "space_send_to_pane", "space_close_pane"]);
    expect(h.execute.mock.calls[0]![2]).toMatchObject({ room: felix.id, panes: [{ type: "claude", count: 1 }] });
    expect(h.execute.mock.calls[1]![2]).toMatchObject({ pane: "pane:new00001", modelId: "claude-opus-5-5", when: "after_turn" });
    const text = String((h.execute.mock.calls[2]![2] as { text: string }).text);
    for (const part of ["Fix the parser", "1. read 2. fix", "clipboard:plan1", "git -C /opt/spaceapp/var/worktrees/space/wt-x diff", "parser half done"]) expect(text).toContain(part);
    expect(h.execute.mock.calls[3]![2]).toMatchObject({ panes: ["pane:bob00001"], moved: "Cleo (pane:new00001) on Claude Opus 5.5" });
    expect(h.records.get("pane:bob00001")?.value).toMatchObject({ status: "HANDED_OVER", since, to: "pane:new00001" });
    expect(h.notice).toHaveBeenCalledWith(owner, "quota-handover:pane:bob00001", expect.stringContaining("closed Bob (reopenable"));
    h.bob.isClosed = false;
    await h.handover.tick();
    expect(h.execute).toHaveBeenCalledTimes(4);
  });

  it("gives the successor a bounded summary of the pane's own conversation, newest turns first (plan ProxdWUf5jYV step 2c)", async () => {
    const h = harness({ summary: "Goal: fix the parser in src/parse.ts; last step: tests for nested quotes" });
    await h.handover.tick();
    const text = String((h.execute.mock.calls[2]![2] as { text: string }).text);
    expect(text).toContain("Where it stopped (a summary of its own conversation):\nGoal: fix the parser in src/parse.ts");
    expect(text).toContain("parser half done");

    // The conversation: Claude's prompts with their answers, oldest first, cut from the old end at CONVERSATION_MAX.
    const big = "x".repeat(CONVERSATION_MAX / 2);
    const conversation = createPaneConversation({ store: { getActivePaneCliSession: async () => ({ sessionId: "s1", purpose: "NORMAL", runtimeId: "cli:claude" }) as never },
      activeSessionPids: async () => new Map(), claude: async () => ({ tasks: [{ taskId: "t1", title: `old ${big}` }, { taskId: "t2", title: `mid ${big}` }, { taskId: "t3", title: "fix the parser" }],
        turnResults: [{ taskId: "t3", answer: "Tests added for nested quotes." }] }) as never });
    const read = (await conversation(h.bob))!;
    expect(read.startsWith("Prompt: mid ")).toBe(true);
    expect(read.endsWith("Prompt: fix the parser\nAnswer: Tests added for nested quotes.")).toBe(true);
    expect(read.length).toBeLessThanOrEqual(CONVERSATION_MAX);

    // The summary goes through Space Gateway's background routes, cut at SUMMARY_MAX; no key or no answer is "" and never blocks the handover.
    const keyFile = join(await mkdtemp(join(tmpdir(), "handover-")), "key");
    await writeFile(keyFile, "sk-test\n");
    const asked: string[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => { asked.push(String(init?.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: "y".repeat(SUMMARY_MAX + 50) }, finish_reason: "stop" }] }), { status: 200 }); }) as typeof fetch;
    const summary = createHandoverSummary({ baseUrl: "http://127.0.0.1:4920", keyFile, conversation, fetchImpl });
    expect(await summary(h.bob)).toHaveLength(SUMMARY_MAX);
    expect(asked[0]).toContain("Tests added for nested quotes.");
    expect(await createHandoverSummary({ baseUrl: "http://127.0.0.1:4920", keyFile: null, conversation, fetchImpl })(h.bob)).toBe("");
  });

  // 1/12 step log (Andy, Iris, Hugo handed over twice): a monitor re-check shifting `since` does not start a second handover while nobody prompted the pane; a new prompt after the handover does.
  it("does not duplicate a handover when `since` shifts without a new prompt, and hands over again after a new prompt", async () => {
    let curSince = since;
    const bob = pane("pane:bob00001", "Bob", "cli:codex", { cwd: "/opt/spaceapp/var/worktrees/space/wt-x" });
    const panes: Pane[] = [bob];
    const records = new Map<string, { version: number; value: QuotaHandoverRecord }>();
    let n = 0;
    const execute = vi.fn(async (_owner: string, tool: string) => {
      if (tool === "space_open_panes") panes.push(pane(`pane:new0000${++n}`, `Cleo${n}`, "cli:claude"));
      // Close stays refused (e.g. open Needs-you card): the pane stays open and its `since` drifts on the next poll.
      if (tool === "space_close_pane") return { ok: false, result: "kept open" };
      return { ok: true, result: `ran ${tool}` };
    });
    const handover = createQuotaHandover({
      operatorHold: async (_owner, pane, since) => operatorCloseHold(pane, true, false, since),
      owners: async () => [owner], rooms: async () => [felix], providerRooms: async () => codexOut,
      readActivity: async () => ({ data: panes.filter((entry) => !entry.isClosed), activity: {}, details: { [bob.id]: { status: "waiting", reason: "Usage limit", since: curSince, modelId: "gpt-6-sol", resetsAt: null } }, sampledAt: curSince } as never),
      listPanes: async () => [...panes], execute, reports: async () => "Bob reported: half done", notice: vi.fn(async () => {}),
      record: { get: async (id) => records.get(id) ?? null,
        write: async (_pane, value, expected) => { if ((records.get(_pane.id)?.version ?? 0) !== expected) return false; records.set(_pane.id, { version: expected + 1, value }); return true; } },
      isCode: () => true
    });
    try {
      await handover.tick();
      expect(execute).toHaveBeenCalledTimes(4);
      curSince = "2026-11-14T12:24:00.000Z";
      expect(handoverCovers(records.get(bob.id)?.value, bob.id, curSince)).toBe(true);
      await handover.tick();
      expect(execute).toHaveBeenCalledTimes(4);
      noteSpacePrompt(bob.id, Date.parse(records.get(bob.id)!.value.at) + 1_000);
      expect(handoverCovers(records.get(bob.id)?.value, bob.id, curSince)).toBe(false);
      await handover.tick();
      expect(execute).toHaveBeenCalledTimes(8);
    } finally { spacePromptAt.delete(bob.id); }
  });

  it("in a room at its pane cap, closes the exhausted pane first and gives its slot to the Claude pane (Cleo 14/11: Dana, Finn on Codex 0%)", async () => {
    const h = harness({ cap: 1 });
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => call[1])).toEqual(["space_open_panes", "space_close_pane", "space_open_panes", "space_set_pane_model", "space_send_to_pane"]);
    expect(h.closedUnder).toEqual(["HANDED_OVER"]);
    expect(h.execute.mock.calls[4]![2]).toMatchObject({ panes: ["pane:new00001"] });
    expect(h.records.get("pane:bob00001")?.value).toMatchObject({ status: "HANDED_OVER", since, to: "pane:new00001" });
    expect(h.notice).toHaveBeenCalledWith(owner, "quota-handover:pane:bob00001", expect.stringContaining("closed Bob first to make room"));
  });

  // 13/12 engproj:WcKqrCAp-Kwo: Bob's project stayed on his closed pane, so Finn's space_engineer_next was refused until the lease expired into a fresh worker.
  it("moves an Engineer worker's project to the pane it opens, before the task text, and back when the send is refused", async () => {
    const moves: string[] = [];
    const engineerHandover = vi.fn(async (_owner: string, project: string, from: string, to: string) => { moves.push(`${project} ${from}->${to}`); });
    const h = harness({ idle: true, worker: "engproj:abc", engineerHandover });
    const execute = h.execute.getMockImplementation()!;
    h.execute.mockImplementation(async (owner: string, tool: string, args?: unknown) => {
      if (tool === "space_send_to_pane") moves.push("send");
      return (execute as (...a: unknown[]) => Promise<{ ok: boolean; result: string }>)(owner, tool, args);
    });
    await h.handover.tick();
    // Never the idle Andy: a refused send would leave a reused pane tagged as the project's worker.
    expect(h.execute.mock.calls.map((call) => call[1])).toEqual(["space_open_panes", "space_set_pane_model", "space_send_to_pane", "space_close_pane"]);
    expect(moves).toEqual(["engproj:abc pane:bob00001->pane:new00001", "send"]);
    expect(String((h.execute.mock.calls[2]![2] as { text: string }).text)).toContain("Engineer Copilot project engproj:abc is now this pane's");

    const refused = harness({ worker: "engproj:abc", engineerHandover });
    moves.length = 0;
    const open = refused.execute.getMockImplementation()! as (...a: unknown[]) => Promise<{ ok: boolean; result: string }>;
    refused.execute.mockImplementation(async (_owner: string, tool: string) => tool === "space_open_panes" ? open(_owner, tool)
      : { ok: tool !== "space_send_to_pane", result: tool === "space_send_to_pane" ? "send refused" : `ran ${tool}` });
    await refused.handover.tick();
    expect(moves).toEqual(["engproj:abc pane:bob00001->pane:new00001", "engproj:abc pane:new00001->pane:bob00001"]);
    expect(refused.notice).toHaveBeenCalledWith(owner, "quota-handover:pane:bob00001", expect.stringContaining("send refused"));
  });

  it("never reuses an idle Engineer worker (pane:CQMfRHZjeBGk 13/12: a fresh worker at its prompt took a handover before its kickoff)", async () => {
    const h = harness({ idle: true, andyWorker: "engproj:other" });
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => call[1])).toEqual(["space_open_panes", "space_set_pane_model", "space_send_to_pane", "space_close_pane"]);
    expect(h.execute.mock.calls[2]![2]).toMatchObject({ panes: ["pane:new00001"] });
  });

  it("reuses an idle pane of the target CLI instead of opening one", async () => {
    const h = harness({ idle: true });
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => call[1])).toEqual(["space_set_pane_model", "space_send_to_pane", "space_close_pane"]);
    expect(h.execute.mock.calls[1]![2]).toMatchObject({ panes: ["pane:andy0001"] });
  });

  // Busy-pane guard (operator 28/11 22:16 BKK): Jack and Kate took a handover, then a second unrelated brief; an idle pane with its own unfinished task refuses it.
  it("hands the task to a new pane when the idle pane's busy-pane guard refuses it", async () => {
    const h = harness({ idle: true });
    const execute = h.execute.getMockImplementation()!;
    h.execute.mockImplementation(async (owner: string, tool: string, args?: unknown) => tool === "space_send_to_pane" && (args as { panes: string[] }).panes[0] === "pane:andy0001"
      ? { ok: false, result: "Busy-pane guard: not sent to Andy (its last report is blocked)" } : (execute as (...a: unknown[]) => Promise<{ ok: boolean; result: string }>)(owner, tool, args));
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => call[1])).toEqual(["space_set_pane_model", "space_send_to_pane", "space_open_panes", "space_set_pane_model", "space_send_to_pane", "space_close_pane"]);
    expect(h.execute.mock.calls[4]![2]).toMatchObject({ panes: ["pane:new00001"] });
    expect(h.notice).toHaveBeenCalledWith(owner, "quota-handover:pane:bob00001", expect.stringContaining("(opened for it)"));
  });

  // REV1128-017: asked first, a busy idle pane keeps its model; the old order switched it, then the send refused.
  it("leaves a busy idle pane's model alone and hands the task to a new pane", async () => {
    const busy = vi.fn(async (_owner: string, _room: string, candidate: Pane) => candidate.id === "pane:andy0001");
    const h = harness({ idle: true, busy });
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => call[1])).toEqual(["space_open_panes", "space_set_pane_model", "space_send_to_pane", "space_close_pane"]);
    expect(h.execute.mock.calls[1]![2]).toMatchObject({ pane: "pane:new00001" });
    expect(String(busy.mock.calls[0]![3])).toContain("parser half done");
  });

  // 14/12 Emma: the Engineer lead's CLI went to Gemini on Claude's limit; it moves only along the code routes (Opus, then Astra; operator 5/12).
  it("switches the Engineer Copilot lead's CLI to Astra, never Gemini, when Claude has no room", async () => {
    const lead = pane("pane:emma0001", "Emma", "cli:claude", { mode: "ENGINEER_COPILOT" });
    const switched: string[] = [];
    await createQuotaHandover({
      operatorHold: async (_owner, pane, since) => operatorCloseHold(pane, true, false, since),
      owners: async () => [owner], rooms: async () => [felix], now: () => Date.parse("2026-11-14T12:30:00.000Z"),
      providerRooms: async () => [room("claude", "Claude Max", 0), room("gemini", "Gemini (Antigravity)", 80), room("codex", "Codex", 50)],
      readActivity: async () => ({ data: [lead], activity: {}, details: { [lead.id]: { status: "waiting", reason: "Usage limit", since } }, sampledAt: since } as never),
      listPanes: async () => [lead], execute: vi.fn(async () => ({ ok: true, result: "ran" })), reports: async () => "", notice: vi.fn(async () => {}),
      switchRuntime: async (_owner, target, runtimeId) => { switched.push(`${target.id}→${runtimeId}`); },
      record: { get: async () => null, write: async () => true }
    }).tick();
    expect(switched).toEqual(["pane:emma0001→cli:codex"]);
  });

  // 2/12 Dino/Bob (nous_msg:453d1250): the Mail Copilot sat 14 h at the Claude pool's limit with payment failures waiting; it keeps its pane, its CLI moves.
  it("switches a copilot's CLI (Mail, Design …) in place to the provider with room, never its own runtime, once each; on along the routes, and back home once its pool has room (Nous 2/12)", async () => {
    const mail = pane("pane:mail0001", "Bob", "cli:claude", { mode: "MAIL_COPILOT" });
    const design = pane("pane:dsgn0001", "Dana", "cli:claude", { mode: "DESIGN" });
    const details: Record<string, Record<string, unknown>> = { [mail.id]: { status: "waiting", reason: "Usage limit", since, resetsAt: "2026-11-15T02:00:00.000Z" }, [design.id]: { status: "waiting", reason: "Usage limit", since } };
    const records = new Map<string, { version: number; value: QuotaHandoverRecord }>();
    const switched: string[] = [];
    const execute = vi.fn(async () => ({ ok: true, result: "ran" }));
    const notice = vi.fn(async () => {});
    let clock = Date.parse("2026-11-14T12:30:00.000Z");
    let refuse = false;
    const make = (rooms: () => NousProviderRoom[], switchRuntime?: QuotaHandoverDeps["switchRuntime"]) => createQuotaHandover({
      operatorHold: async (_owner, pane, since) => operatorCloseHold(pane, true, false, since),
      owners: async () => [owner], rooms: async () => [felix], providerRooms: async () => rooms(), now: () => clock,
      readActivity: async () => ({ data: [mail, design], activity: {}, details, sampledAt: since } as never),
      listPanes: async () => [mail, design], execute, reports: async () => "", notice, switchRuntime,
      record: { get: async (id) => records.get(id) ?? null,
        write: async (target, value, expected) => { if ((records.get(target.id)?.version ?? 0) !== expected) return false; records.set(target.id, { version: expected + 1, value }); return true; } }
    });
    let pools = [room("claude", "Claude Max", 0), room("gemini", "Gemini (Antigravity)", 80), room("codex", "Codex", 50)];
    await make(() => pools).tick(); // no switch wired: nothing happens
    expect(records.size).toBe(0);
    const handover = make(() => pools, async (_owner, target, runtimeId) => {
      if (refuse) throw new Error("pane busy");
      switched.push(`${target.id}→${runtimeId}`);
      (target as { terminalRuntimeId: string }).terminalRuntimeId = runtimeId;
    });
    await handover.tick();
    await handover.tick(); // the dashboard still reads the old wait: no second switch
    expect(switched).toEqual(["pane:mail0001→cli:gemini", "pane:dsgn0001→cli:gemini"]);
    expect(execute).not.toHaveBeenCalled(); // no new pane, no close
    expect(records.get(mail.id)?.value).toMatchObject({ status: "HANDED_OVER", to: "cli:gemini", from: "cli:claude", until: "2026-11-15T02:00:00.000Z" });
    expect(notice).toHaveBeenCalledWith(owner, "quota-handover:pane:mail0001", expect.stringContaining("restarted its CLI on Gemini (cli:gemini)"));
    // Gemini runs out too (a new wait): on to Codex, never back onto its own runtime, and home stays Claude.
    details[mail.id] = { status: "waiting", reason: "Usage limit", since: "2026-11-14T13:00:00.000Z" };
    pools = [room("claude", "Claude Max", 0), room("gemini", "Gemini (Antigravity)", 0), room("codex", "Codex", 50)];
    await handover.tick();
    expect(switched.at(-1)).toBe("pane:mail0001→cli:codex");
    expect(records.get(mail.id)?.value).toMatchObject({ status: "HANDED_OVER", to: "cli:codex", from: "cli:claude", until: "2026-11-15T02:00:00.000Z" });
    // Claude has room again, but the pane's own reset is still ahead, or the pane is busy: it stays.
    details[mail.id] = { status: "idle" };
    details[design.id] = { status: "working" };
    pools = [room("claude", "Claude Max", 60), room("gemini", "Gemini (Antigravity)", 0), room("codex", "Codex", 50)];
    const count = switched.length;
    await handover.tick();
    expect(switched).toHaveLength(count);
    // Past its reset and at its prompt: back to Claude, once; a refused switch waits 30 minutes, not every minute.
    clock = Date.parse("2026-11-15T02:01:00.000Z");
    refuse = true;
    await handover.tick();
    await handover.tick();
    expect(notice.mock.calls.filter((call) => String(call[2]).includes("could not switch its CLI back"))).toHaveLength(1);
    refuse = false;
    clock += 31 * 60_000;
    await handover.tick();
    await handover.tick();
    expect(switched.slice(count)).toEqual(["pane:mail0001→cli:claude"]);
    expect(records.get(mail.id)?.value).toMatchObject({ status: "RETURNED", to: "cli:claude" });
    expect(notice).toHaveBeenLastCalledWith(owner, "quota-handover:pane:mail0001", expect.stringContaining("restarted its CLI back on cli:claude"));
    // A Claude pool running ahead of its week pace is no home to go back to.
    details[design.id] = { status: "idle" };
    pools = [room("claude", "Claude Max", 60, { pace: "AHEAD" } as never), room("gemini", "Gemini (Antigravity)", 80), room("codex", "Codex", 50)];
    await handover.tick();
    expect(switched.slice(count)).toEqual(["pane:mail0001→cli:claude"]);
  });

  it("gives non-code work to Gemini with no model set", async () => {
    const h = harness({ code: false });
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => call[1])).toEqual(["space_open_panes", "space_send_to_pane", "space_close_pane"]);
    expect(h.execute.mock.calls[0]![2]).toMatchObject({ panes: [{ type: "gemini", count: 1 }] });
  });

  it("leaves the pane waiting and says so once when no provider has room", async () => {
    const h = harness({ rooms: [room("codex", "Codex", 0), room("claude", "Claude Max", 3)] });
    await h.handover.tick();
    await h.handover.tick();
    expect(h.execute).not.toHaveBeenCalled();
    expect(h.notice).toHaveBeenCalledTimes(1);
    expect(h.records.get("pane:bob00001")?.value.status).toBe("NO_ROOM");
  });

  // 15/12 audit: provider-recovery's POOL_WAIT and this NO_ROOM rewrote one record every minute (Iris v166), each NO_ROOM a new Nous line.
  it("keeps provider-recovery's POOL_WAIT of the same wait and says no room once", async () => {
    const h = harness({ rooms: [room("codex", "Codex", 0), room("claude", "Claude Max", 3)] });
    const pool = () => h.records.set(h.bob.id, { version: (h.records.get(h.bob.id)?.version ?? 0) + 1, value: { status: "POOL_WAIT", since, at: new Date(Date.parse(since) + 60_000).toISOString() } });
    pool();
    await h.handover.tick();
    pool();
    await h.handover.tick();
    expect(h.notice).toHaveBeenCalledTimes(1);
    expect(h.records.get(h.bob.id)?.value.status).toBe("POOL_WAIT");
  });

  it("does nothing while the pane's own pool still has room", async () => {
    const h = harness({ rooms: [room("codex", "Codex", 40), ...codexOut.slice(1)] });
    await h.handover.tick();
    expect(h.execute).not.toHaveBeenCalled();
  });

  // 2026-12-03 REVIEW (2/12 Bruno/Nik: NO_ROOM on Codex from 10:01Z, Codex had room at 15:00Z and 20:02Z, nobody resumed it).
  it("tells a pane it left waiting with no room to continue, once, when its own pool has room again", async () => {
    const rooms = [room("codex", "Codex", 0), room("claude", "Claude Max", 3)];
    const h = harness({ rooms });
    await h.handover.tick();
    expect(h.records.get("pane:bob00001")?.value.status).toBe("NO_ROOM");
    rooms[0] = room("codex", "Codex", 60);
    await h.handover.tick();
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => [call[1], call[2]])).toEqual([["space_send_to_pane", { room: felix.id, panes: ["pane:bob00001"], text: RESUME_TEXT, when: "after_turn" }]]);
    expect(h.records.get("pane:bob00001")?.value).toMatchObject({ status: "RESUMED", since });
    expect(h.notice).toHaveBeenLastCalledWith(owner, "quota-handover:pane:bob00001", expect.stringContaining("Codex quota has room again, so Space told it to continue"));
  });

  it("tries again after a resume a guard refused (its code), never after one that may have reached the pane", async () => {
    for (const [refusal, sends] of [[{ refused: true, holdCode: "QUESTION_OPEN" }, 2], [{ refused: true, holdCode: "DRAFT_LEFT" }, 1], [{ holdCode: "CLI_ENDED" }, 1], [{}, 1]] as const) {
      const rooms = [room("codex", "Codex", 0), room("claude", "Claude Max", 3)];
      const h = harness({ rooms });
      await h.handover.tick();
      rooms[0] = room("codex", "Codex", 60);
      h.execute.mockImplementation(async () => ({ ok: false, result: "Refused.", ...refusal }));
      await h.handover.tick();
      await h.handover.tick();
      expect(h.execute).toHaveBeenCalledTimes(sends);
    }
  });

  it("resumes on its CLI's own reset time: not before it, once after it, never a pane whose task Space handed over", async () => {
    const rooms = [room("codex", "Codex", 0), room("claude", "Claude Max", 3)];
    const early = harness({ rooms, resetsAt: new Date(Date.now() + 30 * 60_000).toISOString() });
    await early.handover.tick();
    rooms[0] = room("codex", "Codex", 60);
    await early.handover.tick();
    expect(early.execute).not.toHaveBeenCalled();
    const passed = harness({ rooms, resetsAt: new Date(Date.now() - 60_000).toISOString() });
    await passed.handover.tick();
    await passed.handover.tick();
    expect(passed.execute.mock.calls.map((call) => call[1])).toEqual(["space_send_to_pane"]);
    const handed = harness({ rooms, resetsAt: new Date(Date.now() - 60_000).toISOString() });
    handed.records.set("pane:bob00001", { version: 1, value: { status: "HANDED_OVER", since, at: new Date().toISOString(), to: "pane:new00001" } });
    await handed.handover.tick();
    expect(handed.execute).not.toHaveBeenCalled();
  });

  // 4/12 Cleo: Andy, Finn, Iris, Kate (the operator's own) were handed to Codex, kept open, and never told to continue after the 09:59 reset.
  it("leaves a pane the close guard still holds for the operator at its limit waiting, tells it to continue once its reset passed, and hands it over once that hold ended", async () => {
    const rooms = [room("codex", "Codex", 0), room("claude", "Claude Max", 60)];
    const h = harness({ rooms, id: "pane:opbob001", resetsAt: new Date(Date.now() - 60_000).toISOString() });
    noteOperatorPaneInput("pane:opbob001", "fix it\r", Date.now() - 60_000);
    await h.handover.tick();
    expect(h.execute).not.toHaveBeenCalled();
    expect(h.records.get("pane:opbob001")?.value.status).toBe("NO_ROOM");
    rooms[0] = room("codex", "Codex", 60);
    await h.handover.tick();
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => [call[1], call[2]])).toEqual([["space_send_to_pane", { room: felix.id, panes: ["pane:opbob001"], text: RESUME_TEXT, when: "after_turn" }]]);
    // Operator 22/12: an hour-old line of theirs holds it neither from the handover nor from the close (4/12: handed over, yet kept open).
    const old = harness({ rooms: [room("codex", "Codex", 0), room("claude", "Claude Max", 60)], id: "pane:opbob002" });
    noteOperatorPaneInput("pane:opbob002", "fix it\r", Date.now() - 3_600_000);
    await old.handover.tick();
    expect(old.records.get("pane:opbob002")?.value.status).toBe("HANDED_OVER");
  });

  // 22/11: ~25 Antigravity panes stopped on "Individual quota reached, resets in 64-70h" while their pool read room; their work waited for days.
  it("hands over a pane whose own reset is days away even while its pool reads room, and none an hour or less away", async () => {
    const rooms = [room("codex", "Codex", 40), ...codexOut.slice(1)];
    const soon = harness({ rooms, resetsAt: new Date(Date.now() + 30 * 60_000).toISOString() });
    await soon.handover.tick();
    expect(soon.execute).not.toHaveBeenCalled();
    const days = harness({ rooms, resetsAt: new Date(Date.now() + 66 * 3_600_000).toISOString() });
    await days.handover.tick();
    expect(days.execute.mock.calls.map((call) => call[1])).toEqual(["space_open_panes", "space_set_pane_model", "space_send_to_pane", "space_close_pane"]);
    expect(days.records.get("pane:bob00001")?.value).toMatchObject({ status: "HANDED_OVER", to: "pane:new00001" });
  });

  // Goal e803a663 (4/12 Dino/Hugo, Leo; Bruno/Bob, Finn, Jack): Google's 403 VALIDATION_REQUIRED left Gemini panes idle while the Antigravity pool read room.
  it("hands a Gemini pane stopped on Google's \"Verification Required\" to another provider while its pool reads room, never to Gemini", async () => {
    const h = harness({ runtime: "cli:gemini", modelId: "gemini-3.8-flash", rule: ACCOUNT_VERIFICATION_RULE, code: false });
    await h.handover.tick();
    expect(h.execute.mock.calls.map((call) => call[1])).toEqual(["space_open_panes", "space_set_pane_model", "space_send_to_pane", "space_close_pane"]);
    expect(h.execute.mock.calls[0]![2]).toMatchObject({ panes: [{ type: "claude", count: 1 }] });
    expect(String((h.execute.mock.calls[2]![2] as { text: string }).text)).toContain("Verification Required");
    expect(h.notice).toHaveBeenCalledWith(owner, "quota-handover:pane:bob00001", expect.stringContaining("\"Verification Required\" refusal"));
    const plain = harness({ runtime: "cli:gemini", modelId: "gemini-3.8-flash", code: false });
    await plain.handover.tick();
    expect(plain.execute.mock.calls.map((call) => call[1])).not.toContain("space_open_panes");
  });
});
