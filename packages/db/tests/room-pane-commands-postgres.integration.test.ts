import { createRoomAgentService } from "../../../apps/api/src/room-agent.js";
import pg from "pg";
import { PANE_CATALOG_VERSION } from "@space/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PostgresSpaceStore } from "../src/space-store.js";
import { loadMigrations } from "../src/migrations.js";
import { applyMigration } from "../src/migration-runner.js";
import { integrationPostgres } from "./support/disposable-postgres.js";
const postgres = integrationPostgres(process.env.SPACE_PANE_COMMANDS_TEST_PG_SOCKET, "pane-commands");
describe.skipIf(postgres.skip)("pane command PostgreSQL atomicity", () => {
  let pool: pg.Pool, store: PostgresSpaceStore, roomId: string;
  beforeAll(async () => {
    pool = new pg.Pool({ host: await postgres.socket(), user: "postgres", database: "postgres", max: 6 });
    store = new PostgresSpaceStore(pool);
    const client = await pool.connect();
    try {
      await client.query("CREATE TABLE space_schema_migrations(id text PRIMARY KEY,filename text NOT NULL,applied_at timestamptz DEFAULT now())");
      for (const migration of await loadMigrations()) await applyMigration(client, migration);
    } finally { client.release(); }
    roomId = (await store.createRoom({ name: "Agent Proof pane command transactions", kind: "AGENT_PROOF", initialPaneCount: 0 })).id;
  }, 120_000);
  beforeEach(async () => {
    await pool.query("DELETE FROM room_pane_commands WHERE room_id = $1", [roomId]);
    await pool.query("DELETE FROM panes WHERE room_id = $1", [roomId]);
    await pool.query("DELETE FROM events WHERE room_id = $1", [roomId]);
  });
  afterAll(async () => {
    if (roomId) await pool.query("DELETE FROM rooms WHERE id = $1", [roomId]);
    await pool?.end();
    await postgres.stop();
  }, 60_000);
  const claim = { actorId: "user:operator", requestId: "command:once", payloadHash: "hash:original" };
  const inputs = (count: number) => Array.from({ length: count }, () => ({ roomId, title: "Browser", mode: "BROWSER" as const }));
  it("serializes duplicate requests across stores and survives reconstruction", async () => {
    const other = new PostgresSpaceStore(pool);
    const [first, second] = await Promise.all([store.createPanes(inputs(8), "trace:first", claim), other.createPanes(inputs(8), "trace:second", claim)]);
    expect(first).toEqual(second);
    expect(await store.listPanes(roomId)).toHaveLength(8);
    expect((await store.listEvents(roomId)).filter(event => event.type === "PANE_CREATED")).toHaveLength(8);
    expect(await new PostgresSpaceStore(pool).getPaneBatchResult(roomId, claim)).toEqual(first);
    await expect(other.createPanes(inputs(1), "trace:change", { ...claim, payloadHash: "different" })).rejects.toThrow("different payload");
  });
  it("rolls back claim, events and all panes on a mid-batch insertion failure", async () => {
    await expect(store.createPanes([inputs(1)[0]!, { roomId, title: "Invalid", mode: "INVALID" as "BROWSER" }], "trace:fail", claim)).rejects.toThrow();
    expect(await store.listPanes(roomId)).toHaveLength(0);
    expect(await store.getPaneBatchResult(roomId, claim)).toBeNull();
    expect(await store.listEvents(roomId)).toHaveLength(0);
    expect(await store.createPanes(inputs(2), "trace:retry", claim)).toHaveLength(2);
  });
  it("isolates actors and rejects overflow before committing a claim", async () => {
    await store.createPanes(inputs(8), "trace:first", claim);
    await store.createPanes(inputs(8), "trace:other", { ...claim, actorId: "user:other" });
    expect(await store.listPanes(roomId)).toHaveLength(16);
    const overflow = { ...claim, requestId: "command:overflow" };
    await expect(store.createPanes(inputs(1), "trace:full", overflow)).rejects.toThrow("capped");
    expect(await store.getPaneBatchResult(roomId, overflow)).toBeNull();
  });
  it("persists the routed decision and actor fingerprint for playback acknowledgments", async () => {
    let executions = 0;
    const options = {
      store,
      missionStopper: { pauseMission: async () => {}, resumeMission: async () => {}, stopMission: async () => {} },
      modelSelection: async () => ({ providerId: "test", modelId: "test", reasoningEffort: null, providerName: "Test", modelName: "Test", tier: "CODEX" as const }),
      executeRoutedCommand: async () => { executions += 1; return { summary: "Sending playback command", music: { type: "MUSIC", action: "NEXT", target: "AUTO" } as const }; }
    };
    const actor = { holderType: "OPERATOR", holderId: "user:operator" } as const;
    const service = createRoomAgentService(options);
    const playback = { requestId: "request:playback", catalogVersion: PANE_CATALOG_VERSION,
      action: { type: "PLAYBACK", action: "NEXT", target: "AUTO" } } as const;
    await service.executeCommand(roomId, playback, "trace:playback", actor);
    const request = await store.getRoomAgentRequest(roomId, "request:playback");
    expect(request).toMatchObject({ directAction: { type: "PLAYBACK", action: "NEXT", target: "AUTO" }, requestFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
    const recovered = createRoomAgentService({ ...options, store: new PostgresSpaceStore(pool) });
    const replayed = await recovered.executeCommand(roomId, playback, "trace:retry", actor);
    expect(replayed.directCommand?.music).toBeUndefined();
    expect(executions).toBe(1);
    await recovered.acknowledgeCommand(roomId, "request:playback", true);
    expect((await store.listSpaceAgentMessages(request!.sessionId)).some(message => message.content === "Playback control applied.")).toBe(true);
    await expect(recovered.executeCommand(roomId, { ...playback, action: { ...playback.action, action: "PREVIOUS" } }, "trace:changed", actor)).rejects.toThrow("different actor or payload");
    const typed = { ...playback, requestId: "request:typed" };
    const concurrent = await Promise.all([service, recovered].map(instance => instance.executeCommand(roomId, typed, "trace:typed", actor)));
    expect(concurrent.filter(result => result.directCommand?.music)).toHaveLength(1);
    expect(executions).toBe(2);
    const restarted = createRoomAgentService({ ...options, store: new PostgresSpaceStore(pool) });
    expect((await restarted.executeCommand(roomId, typed, "trace:restart", actor)).directCommand?.music).toBeUndefined();
    await expect(restarted.executeCommand(roomId, { ...typed, action: { ...typed.action, action: "PREVIOUS" } }, "trace:changed", actor)).rejects.toThrow("different actor or payload");
    await expect(restarted.acknowledgeCommand(roomId, typed.requestId, true, { ...actor, holderId: "other" })).rejects.toThrow("command actor");
    const typedRequest = (await store.getRoomAgentRequest(roomId, typed.requestId))!;
    // Two workers may have both observed RUNNING; only the first final write wins.
    const finals = await Promise.all([store, new PostgresSpaceStore(pool)].map((instance, index) =>
      instance.updateSpaceAgentMessage(typedRequest.responseMessageId,
        { status: index ? "FAILED" : "COMPLETED", content: index ? "Late failure" : "Applied" }, undefined, "RUNNING")));
    expect(finals[0]!.status).toBe(finals[1]!.status);
    await restarted.acknowledgeCommand(roomId, typed.requestId, true, actor);
    expect(executions).toBe(2);
  });

});
