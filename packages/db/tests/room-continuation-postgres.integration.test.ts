import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCodexAppServerTurnWorkflowId, roomAgentSupervisorQueueItemSchema } from "@space/contracts";
import { PostgresSpaceStore } from "../src/space-store.js";
import { loadMigrations } from "../src/migrations.js";
import { applyMigration } from "../src/migration-runner.js";
import { integrationPostgres } from "./support/disposable-postgres.js";

// A disposable PostgreSQL: a maintainer's loopback address or reports-folder socket, else a container.
const address = process.env.SPACE_CONTINUATION_TEST_DATABASE_URL;
const socket = process.env.SPACE_CONTINUATION_TEST_PG_SOCKET;
const postgres = integrationPostgres(socket, "room-continuation");
describe.skipIf(!address && postgres.skip)("Room Agent continuation PostgreSQL transactions", () => {
  let pool: pg.Pool;
  let store: PostgresSpaceStore;
  beforeAll(async () => {
    if (socket || !address) {
      pool = new pg.Pool({ host: await postgres.socket("continuation-pg-socket"), database: "postgres", user: "postgres", max: 5 });
    } else {
      const target = new URL(address!);
      if (target.hostname !== "127.0.0.1" || !target.port || target.port === "5432") throw Error("Disposable loopback test database required.");
      pool = new pg.Pool({ connectionString: address, max: 5 });
    }
    store = new PostgresSpaceStore(pool);
    const client = await pool.connect();
    try {
      await client.query("CREATE TABLE IF NOT EXISTS space_schema_migrations (id text PRIMARY KEY, filename text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
      for (const migration of await loadMigrations()) {
        if (!(await client.query("SELECT id FROM space_schema_migrations WHERE id = $1", [migration.id])).rowCount) await applyMigration(client, migration);
      }
    } finally { client.release(); }
  }, 60_000);
  afterAll(async () => { await pool?.end(); await postgres.stop(); }, 60_000);

  async function setup() {
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF continuation transaction", initialPaneCount: 0 });
    const pane = await store.getOrCreateRoomAgentPane(room.id);
    const session = await store.createSpaceAgentSession({ paneId: pane.id, roomId: room.id, title: "Room Agent",
      selectedProviderId: null, selectedModelId: null, selectedModelConfigId: null,
      selectedProviderName: null, selectedModelName: null, selectedReasoningKey: null });
    const missionId = `mission:${room.id}`;
    function input(suffix: string, sourceRunId?: string) {
      const id = `${room.id}-${suffix}`;
      const queueItem = roomAgentSupervisorQueueItemSchema.parse({ missionId, turn: {
        roomId: room.id, paneId: pane.id, prompt: "Allocate panes then send stories.", roomAgentOperatorRequest: "Allocate panes then send stories.",
        modelId: "gpt-5.6-sol", reasoningEffort: "high", agentSessionId: session.sessionId,
        agentRunId: `run:${id}`, agentUserMessageId: `message:context-${id}`, agentAssistantMessageId: `message:response-${id}`,
        roomAgentMissionId: missionId, traceId: `trace:${id}`,
        ...(sourceRunId ? { roomAgentContinuation: { sourceRunId, generation: 1 } } : {})
      } });
      return { requestId: `request:${id}`, clientRequestId: `client:${id}`, content: "Continue the request.",
        supervisorWorkflowId: `room-supervisor:${room.id}`, childWorkflowId: buildCodexAppServerTurnWorkflowId(queueItem.turn),
        promptMessageId: queueItem.turn.agentUserMessageId!, responseMessageId: queueItem.turn.agentAssistantMessageId!,
        runId: queueItem.turn.agentRunId!, queueItem };
    }
    const initial = await store.enqueueRoomAgentMission(input("initial"));
    await store.updateRoomAgentMission(missionId, { status: "RUNNING" });
    await store.updateSpaceAgentRun(initial.run.runId, { status: "COMPLETED" });
    return { room, session, missionId, initial, input };
  }

  it("atomically reuses one continuation under concurrent activity retries", async () => {
    const c = await setup();
    const input = c.input("continuation", c.initial.run.runId);
    const results = await Promise.all(Array.from({ length: 4 }, () => store.enqueueRoomAgentMission(input)));
    expect(results.filter(r => r.created)).toHaveLength(1);
    expect(new Set(results.map(r => r.run.runId)).size).toBe(1);
    expect(results.every(r => r.signaledAt !== null)).toBe(true);
    expect(results[0]!.promptMessage.role).toBe("tool");
    expect(await store.listSpaceAgentMessages(c.session.sessionId)).toHaveLength(4);
    expect((await store.getRoomAgentTurn(c.missionId))?.run.runId).toBe(input.runId);
    const roomAgentOutcome = { status: "VERIFIED" as const, executedActionCount: 1, pendingActionIds: ["action:allocation"], statusReason: "Checking remaining work." };
    await store.completeSpaceAgentRun({ runId: input.runId, sessionId: c.session.sessionId,
      responseMessageId: input.responseMessageId, responseContent: "Allocated panes", finalResponse: "Allocated panes",
      codexThreadId: null, codexTurnId: null, sourceType: "ROOM_AGENT", traceId: input.queueItem.turn.traceId,
      completedAt: new Date().toISOString(), roomAgentOutcome });
    expect((await store.getRoomAgentTurn(c.missionId, input.runId))?.roomAgentOutcome).toEqual(roomAgentOutcome);
    expect((await store.getSpaceAgentSession(c.session.sessionId))?.isActive).toBe(true);
    await store.reconcileStaleSpaceAgentSessions();
    expect((await store.getActiveSpaceAgentSession(c.session.paneId))?.sessionId).toBe(c.session.sessionId);
    await store.updateSpaceAgentRun(input.runId, { status: "INTERRUPTED" });
    expect((await store.enqueueRoomAgentMission(input)).run.status).toBe("INTERRUPTED");
  });

  it("round-trips interrupted task timing and every native model interval", async () => {
    const c = await setup();
    const at = new Date().toISOString();
    const timing = { startedAt: at, completedAt: at, durationMs: 0, source: "NATIVE" as const, observedAt: at };
    const modelsUsed = ["first-model", "second-model"].map(modelId => ({ modelId, providerId: "codex", reasoningEffort: "high",
      turnId: "native:interrupted", startedAt: at, completedAt: at, source: "NATIVE" as const }));
    await store.upsertRoomAgentTaskRun({ runId: `task:${c.room.id}`, missionId: c.missionId, roomId: c.room.id,
      stepId: "interrupted", paneId: c.session.paneId, label: "Cancelled task", instruction: "Wait", status: "BLOCKED", state: "INTERRUPTED",
      modelId: "first-model", reasoningEffort: "high", qualityScore: null, qualityUnavailableReason: "Cancelled by operator.", reliabilityScore: 0,
      combinedScore: null, rubric: null, queueMs: 0, firstResponseMs: null, executionMs: 0, totalMs: 0, retries: 0, recoveries: 0, stalls: 0,
      queuedAt: at, startedAt: at, firstResponseAt: null, completedAt: at, timing, modelsUsed, verificationSummary: "Cancelled by operator." });
    expect(await store.getRoomAgentTaskRun(c.missionId, "interrupted")).toMatchObject({ state: "INTERRUPTED", timing, modelsUsed });
    const persisted = await pool.query("SELECT result_payload FROM room_agent_task_runs WHERE mission_id=$1 AND step_id='interrupted'", [c.missionId]);
    expect(persisted.rows[0].result_payload).toMatchObject({ state: "BLOCKED", interrupted: true, timing, modelsUsed });
  });

  it.each(["STOP", "PAUSE", "NEW_REQUEST"])("does not enqueue stale work after %s commits", async (kind) => {
    const c = await setup();
    if (kind === "NEW_REQUEST") await store.enqueueRoomAgentMission(c.input("newer"));
    else await store.updateRoomAgentMission(c.missionId, { status: kind === "STOP" ? "INTERRUPTED" : "PAUSED" });
    await expect(store.enqueueRoomAgentMission(c.input("continuation", c.initial.run.runId))).rejects.toThrow(/superseded|stopped/);
    expect(await store.getRoomAgentTurn(c.missionId, c.input("continuation").runId)).toBeNull();
  });

  it("checks the latest request rather than the last updated older run", async () => {
    const c = await setup();
    const newer = await store.enqueueRoomAgentMission(c.input("newer"));
    await store.updateSpaceAgentRun(c.initial.run.runId, { status: "COMPLETED", completedAt: new Date().toISOString() });
    expect((await store.getRoomAgentTurn(c.missionId))?.run.runId).toBe(newer.run.runId);
    await store.updateRoomAgentMission(c.missionId, { status: "COMPLETED" }, undefined,
      { expectedRunId: c.initial.run.runId, expectedStatus: "RUNNING" });
    expect((await store.getRoomAgentMission(c.room.id, c.missionId))?.status).toBe("RUNNING");
  });

  it("does not overwrite a terminal operator state with delayed completion", async () => {
    const c = await setup();
    await store.updateRoomAgentMission(c.missionId, { status: "INTERRUPTED", statusReason: "Operator stopped." });
    await store.updateRoomAgentMission(c.missionId, { status: "COMPLETED", statusReason: "Late result" }, undefined,
      { expectedRunId: c.initial.run.runId, expectedStatus: "RUNNING" });
    expect((await store.getRoomAgentMission(c.room.id, c.missionId))?.statusReason).toBe("Operator stopped.");
  });

  it("rechecks STOP after waiting for the locked mission, leaving no orphan run", async () => {
    const c = await setup();
    const operator = await pool.connect();
    await operator.query("BEGIN");
    try {
      await operator.query("SELECT mission_id FROM room_agent_missions WHERE mission_id = $1 FOR UPDATE", [c.missionId]);
      const pending = store.enqueueRoomAgentMission(c.input("continuation", c.initial.run.runId));
      const rejected = expect(pending).rejects.toThrow(/superseded|stopped/);
      await operator.query("UPDATE room_agent_missions SET status = 'INTERRUPTED' WHERE mission_id = $1", [c.missionId]);
      await operator.query("COMMIT");
      await rejected;
      expect(await store.listSpaceAgentMessages(c.session.sessionId)).toHaveLength(2);
    } finally { await operator.query("ROLLBACK"); operator.release(); }
  });
});
