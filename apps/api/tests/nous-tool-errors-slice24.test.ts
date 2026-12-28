import { withHoldCode } from "@space/contracts";
import { describe, expect, it, vi } from "vitest";
import type { Artifact, ClipboardItem, Pane, Room } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";
import { createNousFiles } from "../src/nous/files.js";
import { expectStoredHolds } from "./support/held-facts.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

/** Daily Nous errors 17/12 slice 24 (plan u12rAdMAMnkE): the 7-day samples' causes, each now done, or a hold that names the next call. */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t24", callId: "toolu_24", traceId: "trace:24" };
const room = { id: "room:ops00001", name: "Ops", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const pane = (id: string, paneName: string, terminalRuntimeId: string | null): Pane =>
  ({ id, roomId: room.id, paneName, title: paneName, mode: "TERMINAL", terminalRuntimeId, isClosed: false } as unknown as Pane);
const plan = { id: "clipboard:RSGA3-lPDc7x", source: "PLAN", title: "Competitor walkthrough", executionStatus: "IN_PROGRESS", progressPercentage: 0, steps: [] } as unknown as ClipboardItem;

function tools(overrides: Partial<NousToolDeps> = {}) {
  return createNousTools({
    world: async () => "world",
    rooms: async () => [room],
    listPanes: async () => [pane("pane:andy0001", "Andy", "cli:claude"), pane("pane:yir7ug7O1_uC", "Iris", null)],
    inspectPane: async () => ({ text: "", state: "UNKNOWN", sessionId: "session:1", tasks: [] } as never),
    roomTool: vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` })),
    plans: { list: async () => [plan], get: async (_owner: string, id: string) => id === plan.id ? plan : null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null,
    notifications: { list: async () => [], resolve: async () => true },
    releaseTrain: vi.fn(async () => ""),
    setNote: vi.fn(async () => {}),
    ask: vi.fn() as never,
    decisions: async () => [],
    withdraw: vi.fn(async () => false),
    allowances: async () => ({ promote: false, warm: false }),
    answerPrompt: vi.fn(async () => ({})),
    paneNotices: {} as never,
    ...overrides
  } as NousToolDeps);
}

describe("Daily Nous errors 17/12 slice 24", () => {
  it("reads a bare task id in space_execute as task:<id> (tasks.get ×3 'Task item was not found.')", async () => {
    const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
    await tools({ roomTool }).execute("space_execute", { room: "Ops", actions: [{ kind: "resource", operation: "tasks.get", id: "SqPeWsxcaERf", input: {} }] }, ctx);
    expect(JSON.stringify(roomTool.mock.calls)).toContain('"id":"task:SqPeWsxcaERf"');
  });

  it("reads space_git's pattern as grep, and holds a grep with no text", async () => {
    const run = vi.fn(async () => "HEAD:a.ts:1:PANE_CLOSED");
    expect(await tools({ git: { run } as never }).execute("space_git", { repo: "stable", op: "grep", pattern: "PANE_CLOSED|PANE_GONE", path: "apps/web" }, ctx)).toMatchObject({ ok: true });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ grep: "PANE_CLOSED|PANE_GONE" }));
    const empty = vi.fn(async () => { throw withHoldCode(new Error("grep needs grep: the text to find in the files (path narrows it to a folder or file)."), "SCHEMA"); });
    expect(await tools({ git: { run: empty } as never }).execute("space_git", { repo: "stable", op: "grep" }, ctx)).toMatchObject({ ok: false, refused: true });
  });

  it("holds a set-returning function in CASE: PostgreSQL's hint names the LATERAL fix", async () => {
    const query = vi.fn(async () => { throw Object.assign(new Error("Postgres: set-returning functions are not allowed in CASE (code 0A000)\nHint: You might be able to move the set-returning function into a LATERAL FROM item."), { dbCode: "0A000", dbHint: true }); });
    expect(await tools({ db: { query } as never }).execute("space_db_query", { sql: "SELECT CASE WHEN true THEN jsonb_object_keys('{}') END" }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("LATERAL") });
    // The same code with no hint is Space's own error and keeps counting.
    query.mockRejectedValue(Object.assign(new Error("Postgres: cached plan must not change result type (code 0A000)"), { dbCode: "0A000" }));
    expect(await tools({ db: { query } as never }).execute("space_db_query", { sql: "SELECT 1" }, ctx)).not.toHaveProperty("refused");
  });

  it("holds a step of a plan that has no steps, naming addSteps", async () => {
    const update = vi.fn(async () => { throw withHoldCode(new SpaceConflictError("The plan has no step 11; its steps are none. Add new steps with addSteps."), "PLAN_HAS_NO_STEPS"); });
    const plans = { list: async () => [plan], get: async () => plan, update } as never;
    expect(await tools({ plans }).execute("space_plan_update", { plan: plan.id, step: { step: 11, status: "IN_PROGRESS", notes: "rc2 built" } }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("its steps are none. Add new steps with addSteps.") });
  });

  it("holds an ask whose action types into a shell with no CLI runtime, naming the card instead", async () => {
    const ask = vi.fn();
    expect(await tools({ ask: ask as never }).execute("space_ask_operator", { category: "DIRECTION", title: "Apply the Pane Watch patch?", body: "Iris has the patch ready.",
      recommendation: "Yes.", prediction: { optionId: "approve", confidence: 80 }, checked: ["Iris's report"],
      action: { type: "PANE_TEXT", roomId: "Ops", paneId: "pane:yir7ug7O1_uC", text: "apply the patch", mode: "PROMPT" } }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("space_notify_operator") });
    expect(ask).not.toHaveBeenCalled();
  });

  it("holds a look at a pane id no room holds, and at a deleted artifact, saying it was deleted", async () => {
    expect(await tools({ browser: {} as never, vaultProtection: {} as never }).execute("space_look", { room: "Ops", pane: "pane:-mqppn4lz4eC" }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("No room of yours holds a pane pane:-mqppn4lz4eC") });
    const gone = { id: "artifact:xOCWdY-5gSix", roomId: null, kind: "IMAGE", mimeType: "image/png", metadata: { source: "AGENT_OUTPUT" },
      deletedAt: "2026-12-13T04:34:21.805Z", createdAt: "2026-12-05T10:41:35.276Z" } as unknown as Artifact;
    const files = createNousFiles({ artifactRoot: "/nonexistent", rooms: async () => [room], listArtifacts: async () => [], getArtifact: async () => gone });
    expect(await tools({ files }).execute("space_look", { artifactId: gone.id }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("It was deleted 2026-12-13") });
  });

  it("reads the recorded samples alike", () => {
    for (const [tool, error] of [
      ["space_plan_update", "The plan has no step 11; its steps are none. Add new steps with addSteps."],
      ["space_git", "grep needs grep: the text to find in the files (path narrows it to a folder or file). (Ignored pattern: not arguments of this tool"],
      ["space_db_query", "Postgres: set-returning functions are not allowed in CASE (code 0A000)\nHint: You might be able to move the set-returning function into a LATERAL FROM item."],
      ["space_ask_operator", "Iris is a terminal Space cannot type into, so this action could not run on the operator's yes. Ask without an action, or send the operator a card"],
      ["space_look", "No Agent Files or Media artifact artifact:xOCWdY-5gSix in your rooms. Newest: artifact:h33LjmYFJGIC (artifact_h33LjmYFJGIC.png)"],
      ["space_look", "No room of yours holds a pane pane:-mqppn4lz4eC, open or closed: name a pane by its name or an id the world or space_room_status shows."]
    ] as const) expectStoredHolds(tool, [error]);
    // A bare-id tasks.get sample cannot be told from a real missing task, and other 0A000s are Space's: both keep counting.
    expectStoredHolds("space_execute", [], ["FAILED tasks.get: Task item was not found.\n{\"dotId\":\"dot:x\"}"]);
    expectStoredHolds("space_db_query", [], ["Postgres: cached plan must not change result type (code 0A000)"]);
  });
});
