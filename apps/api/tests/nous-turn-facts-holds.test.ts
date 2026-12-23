import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import { createNousService, type NousRunner } from "../src/nous/service.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "../src/nous/tool-deps.js";
import { noteOperatorPaneInput } from "../src/queue-operator-grants.js";
import { createNousTools } from "../src/nous/tools.js";

// engproj:uEXOslOC8i22 (21/12: 232 of 653 space_send_to_pane calls refused, no stored cause).
it("stores a refusal's typed code on its row and its step, and none on a sent, failed or uncoded call", async () => {
  const outcomes: NousToolOutcome[] = [
    { ok: false, refused: true, holdCode: "OPERATOR_PANE", display: "Held", result: "Nothing sent." },
    { ok: false, refused: true, display: "Held", result: "Nothing sent." },
    { ok: false, holdCode: "NOT_FOUND", display: "Failed", result: "Not there." },
    { ok: true, display: "Sent", result: "Sent." }
  ];
  const stepLogRoot = await mkdtemp(join(tmpdir(), "nous-holds-"));
  const repository = new InMemoryNousRepository();
  const late: { service?: ReturnType<typeof createNousService> } = {};
  const runner: NousRunner = async (input) => {
    for (const index of outcomes.keys()) await late.service!.callTool("user:holds", input.turnId, "space_send_to_pane", { room: "Ops", panes: [`P${index}`], text: `x${index}` }, `toolu_${index}`);
    return { text: "Done.", isError: false };
  };
  const execute = vi.fn(async () => outcomes[execute.mock.calls.length - 1]!);
  const service = late.service = createNousService({
    repository, runner, tools: { execute } as never,
    world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
    settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never, saveSettings: async (_owner, value) => value,
    notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) } as never, executeAction: vi.fn(async () => ""),
    stepLogRoot, autonomous: false, limits: { inboxDebounceMs: 5 }
  });
  await service.send("user:holds", "Send them", { person: true });
  await service.idle("user:holds");
  const rows = repository.messages.filter((message) => message.kind === "TOOL" && message.meta.name === "space_send_to_pane");
  const expected = [["REFUSED", "OPERATOR_PANE"], ["REFUSED", undefined], ["FAILED", undefined], ["DONE", undefined]];
  expect(rows.map((row) => [row.status, row.meta.holdCode])).toEqual(expected);
  await vi.waitFor(async () => {
    const folder = join(stepLogRoot, encodeURIComponent("user:holds"));
    const steps = (await Promise.all((await readdir(folder)).map((file) => readFile(join(folder, file), "utf8")))).join("").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    expect(steps.filter((entry) => entry.step === "tool").map((entry) => [entry.status, entry.holdCode])).toEqual(expected);
  });
});

const owner = "user:operator";
const room = { id: "room:felix001", name: "Felix", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const bob = { id: "pane:bobholds1", roomId: room.id, paneName: "Bob", title: "Bob", mode: "TERMINAL", terminalRuntimeId: "cli:codex", isClosed: false } as unknown as Pane;
const theirs = { ...bob, id: "pane:opholds01" } as Pane;
noteOperatorPaneInput(theirs.id, "check this\r");
const done = { status: "DONE", source: "AGENT", at: "2026-12-21T01:00:00.000Z", summary: "Done.", body: null };
const provider = (room: object) => ({ providerRooms: async () => [{ key: "codex", name: "Codex", provider: null, accounts: 1, nowLeft: 60, atReset: null, pace: null, ...room }] });
type Case = [code: string, deps: object, args?: object, ctx?: Partial<NousToolContext>];

// The guards themselves, through the real tool: each says its own cause.
it.each<Case>([
  ["NOT_FOUND", {}, { panes: ["Nobody"] }],
  ["SCHEMA", {}, { text: "" }],
  ["QUESTION_OPEN", { paneNeeds: async () => [{ id: "notification:1", paneId: bob.id, title: "Which one?", source: "NOUS_PANE", createdAt: "2026-12-21T01:00:00.000Z" }] }],
  ["PANE_HAS_TASK", { inspectPane: async () => ({ text: "", state: "RUNNING", sessionId: "session:1", tasks: [] }) }, { text: "New task: do step 2 of clipboard:OtherPlan001." }],
  ["PANE_NOT_READY", { inspectPane: async () => ({ text: "", state: "RUNNING", sessionId: "session:1", tasks: [] }) }, { text: "save to memory" }],
  ["PANE_NOT_READY", { paneLastWorkReport: async () => ({ ...done, left: ["step 2"] }) }, { text: "save to memory" }],
  ["NO_DONE_REPORT", { paneLastWorkReport: async () => null }, { text: "save to memory" }],
  ["QUOTA_NO_ROOM", provider({ nowLeft: 0 })],
  ["NO_AI_CLI", { listPanes: async () => [{ ...bob, terminalRuntimeId: null }] }],
  ["NEEDS_APPROVAL", {}, { effects: ["DESTRUCTIVE"] }],
  ["OPERATOR_PANE", { listPanes: async () => [theirs] }],
  ["LANE_OPERATOR_PANE", { listPanes: async () => [theirs] }, {}, { turn: { reason: "LANE" } as never }],
  ["QUOTA_NO_BALANCE", provider({ api: { exhausted: true, percent: 0 } })],
  ["GEMINI_NO_QUOTA", provider({ paneQuota: false })]
])("a send refused by its guard says %s", async (code, deps, args = {}, ctx = {}) => {
  // No new pane opens, so a held send is not handed to one.
  const roomTool = vi.fn(async (name: string) => ({ ok: name !== "open_panes", display: "ran", result: "ran" }));
  const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [bob], roomTool, inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] }),
    notifications: { list: async () => [], resolve: async () => true }, allowances: async () => ({ promote: false, warm: false }), ...deps } as unknown as NousToolDeps);
  expect(await tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "Run the tests.", ...args }, { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1", ...ctx }))
    .toMatchObject({ ok: false, refused: true, holdCode: code });
  expect(roomTool.mock.calls.map(([name]) => name)).not.toContain("send_to_pane");
});

// held-dispatch.ts never types a held text again on DRAFT_LEFT ("never types a text again that stayed an unsent draft").
it("a send left as an unsent draft is refused as DRAFT_LEFT after one try", async () => {
  const receipt = JSON.stringify({ status: "FAILED", results: [{ paneId: bob.id, status: "FAILED", detail: "Kept as an unsent draft.", evidence: { code: "DRAFT_LEFT" } }] });
  const roomTool = vi.fn(async () => ({ ok: false, display: "Not sent", result: receipt, holdCode: "DRAFT_LEFT" }));
  const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [bob], roomTool, inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] }),
    notifications: { list: async () => [], resolve: async () => true }, allowances: async () => ({ promote: false, warm: false }) } as unknown as NousToolDeps);
  expect(await tools.execute("space_send_to_pane", { room: "Felix", panes: ["Bob"], text: "Run the tests." }, { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" }))
    .toMatchObject({ ok: false, refused: true, holdCode: "DRAFT_LEFT", result: expect.stringContaining("space_clear_pane_draft") });
  expect(roomTool).toHaveBeenCalledOnce();
});
