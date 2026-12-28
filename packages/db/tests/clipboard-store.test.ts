import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PostgresSpaceStore, type PgClientLike, type PgPoolLike } from "../src/index.js";
import { planParkedSchema } from "@space/contracts";

interface QueryCall {
  sql: string;
  values: unknown[];
}

const clipboardRow = {
  id: "clipboard:postgres",
  text: "fallback",
  source: "AGENT_NOTE" as const,
  title: null,
  minimumModel: null,
  minimumReasoning: null,
  isCompleted: false,
  executionStatus: "PLANNED" as const,
  progressPercentage: 0,
  activeAgent: null,
  steps: [],
  lastProgressAt: null,
  roomId: null,
  paneId: null,
  paneTitle: null,
  dependsOn: [],
  dueAt: null,
  waitsOn: null,
  parked: null,
  occurrenceCount: 1,
  characterCount: 8,
  createdAt: "2026-07-15T10:00:00.000Z",
  lastUsedAt: "2026-07-15T10:00:00.000Z"
};

class ClipboardPgPool implements PgPoolLike, PgClientLike {
  readonly calls: QueryCall[] = [];

  async connect(): Promise<PgClientLike> {
    return this;
  }

  release(): void {}

  async query<T = unknown>(sql: string, values: unknown[] = []) {
    this.calls.push({ sql, values });
    if (sql.includes("INSERT INTO clipboard_items")) {
      return { rows: [clipboardRow as T], rowCount: 1 };
    }
    if (sql.includes("UPDATE clipboard_items")) {
      return { rows: [{ ...clipboardRow, isCompleted: true, executionStatus: "COMPLETED", progressPercentage: 100 } as T], rowCount: 1 };
    }
    if (sql.includes("SELECT count(*) AS count") && sql.includes("FROM clipboard_items")) {
      return { rows: [{ count: 1 } as T], rowCount: 1 };
    }
    if (sql.includes("DELETE FROM clipboard_items") && sql.includes("RETURNING")) {
      return { rows: [clipboardRow as T], rowCount: 1 };
    }
    if (sql.includes("DELETE FROM clipboard_items") && sql.includes("owner_user_id = $1") && !sql.includes("NOT IN")) {
      return { rows: [], rowCount: 3 };
    }
    if (sql.includes("FROM clipboard_items") && sql.includes("SELECT")) {
      return { rows: [clipboardRow as T], rowCount: 1 };
    }
    return { rows: [], rowCount: null };
  }
}

describe("PostgresSpaceStore clipboard history", () => {
  it("upserts and prunes under one owner transaction without interpolating clipboard text", async () => {
    const pool = new ClipboardPgPool();
    const store = new PostgresSpaceStore(pool);

    await store.upsertClipboardItem({ ownerUserId: "user:one", text: "fallback", source: "AGENT_NOTE" });

    expect(pool.calls.map((call) => call.sql.trim().split(/\s+/).slice(0, 2).join(" "))).toEqual([
      "BEGIN",
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      "INSERT INTO",
      "SELECT id,",
      "DELETE FROM",
      "COMMIT"
    ]);
    const insert = pool.calls.find((call) => call.sql.includes("INSERT INTO clipboard_items"));
    expect(insert?.sql).toContain("ON CONFLICT (owner_user_id, content_hash)");
    expect(insert?.sql).not.toContain("fallback");
    expect(insert?.values).toContain("fallback");
    const prune = pool.calls.find((call) => call.sql.includes("DELETE FROM clipboard_items"))?.sql;
    expect(prune).toContain("LIMIT 100");
    expect(prune).toContain("last_used_at < now() - make_interval(days => CASE WHEN id = $2 THEN 0 ELSE 90 END)");
    expect(prune).toContain("source IN ('COPY', 'PASTE')");
  });

  it("scopes list, get, delete, and clear queries to the authenticated owner", async () => {
    const pool = new ClipboardPgPool();
    const store = new PostgresSpaceStore(pool);

    expect(await store.listClipboardItems("user:one", { q: "fall", source: "AGENT_NOTE", page: 1, pageSize: 25 }))
      .toEqual({ items: [clipboardRow], total: 1 });
    expect(await store.getClipboardItem("user:one", clipboardRow.id)).toEqual(clipboardRow);
    expect(await store.listPlanProgress("user:one", [])).toEqual([]);
    await store.listPlanProgress("user:one", [clipboardRow.id, "clipboard:other"]);
    expect(pool.calls.at(-1)?.values).toEqual(["user:one", [clipboardRow.id, "clipboard:other"]]);
    expect(await store.deleteClipboardItem("user:one", clipboardRow.id)).toEqual(clipboardRow);
    expect(await store.clearClipboardItems("user:one")).toBe(3);

    const scopedCalls = pool.calls.filter((call) => call.sql.includes("clipboard_items"));
    expect(scopedCalls.every((call) => call.sql.includes("owner_user_id"))).toBe(true);
    expect(scopedCalls.flatMap((call) => call.values)).not.toContain("user:two");
  });

  it("updates completion state with an owner-scoped UPDATE and hides completed items on demand", async () => {
    const pool = new ClipboardPgPool();
    const store = new PostgresSpaceStore(pool);

    const updated = await store.setClipboardItemCompleted("user:one", clipboardRow.id, true);
    expect(updated).toEqual({ ...clipboardRow, isCompleted: true, executionStatus: "COMPLETED", progressPercentage: 100 });

    const update = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"));
    expect(update?.sql).toContain("is_completed = $3");
    expect(update?.sql).toContain("owner_user_id = $1 AND id = $2");
    expect(update?.values).toEqual(["user:one", clipboardRow.id, true]);

    pool.calls.length = 0;
    await store.listClipboardItems("user:one", { includeCompleted: false, page: 1, pageSize: 25 });
    const countCall = pool.calls.find((call) => call.sql.includes("SELECT count(*) AS count"));
    expect(countCall?.sql).toContain("is_completed = false");
    expect(countCall?.values).toEqual(["user:one"]);
    // nous_msg:8076f33e: open items, and closed ones under 100%, parked now, or with a step neither completed nor dropped (FAILED, as the close guard reads it; operator 21/11, 22/11).
    pool.calls.length = 0;
    await store.listClipboardItems("user:one", { unfinished: true, page: 1, pageSize: 25 });
    expect(pool.calls.find((call) => call.sql.includes("SELECT count(*) AS count"))?.sql)
      .toContain("(is_completed = false OR progress_percentage < 100 OR (parked_json IS NOT NULL AND parked_json->>'resumedAt' IS NULL) OR jsonb_path_exists(COALESCE(steps_json, '[]'::jsonb), '$[*] ? (@.status != \"COMPLETED\" && @.status != \"FAILED\" && @.status != \"CANCELLED\")'))");
  });

  it("filters plans by pane with a bound parameter", async () => {
    const pool = new ClipboardPgPool();
    const store = new PostgresSpaceStore(pool);
    await store.listClipboardItems("user:one", { source: "PLAN", includeCompleted: true, paneId: "pane:bob1234", page: 1, pageSize: 1 });
    const countCall = pool.calls.find((call) => call.sql.includes("SELECT count(*) AS count"));
    expect(countCall?.sql).toContain("owner_user_id = $1");
    expect(countCall?.sql).toContain("pane_id = $3");
    expect(countCall?.values).toEqual(["user:one", "PLAN", "pane:bob1234"]);
    await expect(store.listClipboardItems("user:one", { paneId: "pane'; DROP", page: 1, pageSize: 1 })).rejects.toThrow();
  });

  it("normalizes irregular plan steps and gracefully skips corrupt rows during listClipboardItems", async () => {
    class IrregularStepsPool extends ClipboardPgPool {
      override async query<T = unknown>(sql: string, values: unknown[] = []) {
        if (sql.includes("FROM clipboard_items") && sql.includes("SELECT count(*)")) {
          return { rows: [{ count: 2 } as T], rowCount: 1 };
        }
        if (sql.includes("FROM clipboard_items") && sql.includes("ORDER BY")) {
          const validWithIrregularSteps = {
            ...clipboardRow,
            id: "clipboard:plan-with-steps",
            source: "PLAN",
            title: "Custom & Max Plan",
            stepsJson: [
              { title: "1. Contracts & DB Schema", status: "PLANNED" },
              { title: "2. Environment Preset Logic Hook", status: "PLANNED" }
            ]
          };
          const totallyCorruptRow = {
            id: "clipboard:broken",
            // missing text and invalid source will fail clipboardItemSchema
            text: null,
            source: "INVALID_SOURCE"
          };
          return { rows: [validWithIrregularSteps as T, totallyCorruptRow as T], rowCount: 2 };
        }
        return super.query<T>(sql, values);
      }
    }

    const pool = new IrregularStepsPool();
    const store = new PostgresSpaceStore(pool);
    const result = await store.listClipboardItems("user:one", { page: 1, pageSize: 25 });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.id).toBe("clipboard:plan-with-steps");
    expect(result.items[0]?.steps).toHaveLength(2);
    expect(result.items[0]?.steps[0]).toMatchObject({
      id: "step-1",
      order: 1,
      title: "1. Contracts & DB Schema",
      status: "PENDING"
    });
    expect(result.items[0]?.steps[1]).toMatchObject({
      id: "step-2",
      order: 2,
      title: "2. Environment Preset Logic Hook",
      status: "PENDING"
    });
  });
});

describe("PostgresSpaceStore plan map (operator request 2026-10-25)", () => {
  /** The owner's open plans: the row itself and one other plan that depends on it; `managed` makes the row a managed plan. */
  class PlanPool extends ClipboardPgPool {
    constructor(private readonly managed = false) { super(); }
    override async query<T = unknown>(sql: string, values: unknown[] = []) {
      if (sql.includes("SELECT id FROM managed_plan_executions")) { this.calls.push({ sql, values }); return { rows: (this.managed ? [{ id: "exec:1" }] : []) as T[], rowCount: this.managed ? 1 : 0 }; }
      if (sql.includes('depends_on AS "dependsOn" FROM clipboard_items')) {
        this.calls.push({ sql, values });
        return { rows: [{ id: clipboardRow.id, dependsOn: [] }, { id: "clipboard:other001", dependsOn: [clipboardRow.id] }, { id: "clipboard:free0001", dependsOn: [] }] as T[], rowCount: 3 };
      }
      return super.query<T>(sql, values);
    }
  }

  it("writes depends_on, due_at and waits_on_json on a progress update and every RETURNING list carries them", async () => {
    const pool = new PlanPool();
    const store = new PostgresSpaceStore(pool);
    await store.updateClipboardItemProgress("user:one", clipboardRow.id, {
      executionStatus: "IN_PROGRESS", dependsOn: ["clipboard:free0001"], dueAt: "2026-10-30T09:00:00.000Z", waitsOn: { kind: "THIRD_PARTY", what: "the mail server", until: null }
    });
    const update = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"));
    expect(update?.sql).toContain("depends_on = $11::jsonb");
    expect(update?.values.slice(10)).toEqual(['["clipboard:free0001"]', "2026-10-30T09:00:00.000Z", '{"kind":"THIRD_PARTY","what":"the mail server","until":null}', null, null, null, null, null, null]);
    const reads = pool.calls.filter((call) => call.sql.includes("RETURNING") || call.sql.includes('steps_json AS "stepsJson"'));
    expect(reads.length).toBeGreaterThan(1);
    for (const call of reads) expect(call.sql).toContain('waits_on_json AS "waitsOn"');
    for (const call of reads) expect(call.sql).toContain('parked_json AS "parked"');
  });

  it("parks a plan as a map-only update a managed plan takes, and re-parking keeps the parked clock (operator 13/11)", async () => {
    const since = "2026-11-01T00:00:00.000Z";
    class ParkedPool extends PlanPool {
      override async query<T = unknown>(sql: string, values: unknown[] = []) {
        const result = await super.query<T>(sql, values);
        // The plan read back is parked since 1/11.
        if (sql.includes('steps_json AS "stepsJson"') && !sql.includes("UPDATE")) return { ...result, rows: (result.rows as Array<Record<string, unknown>>).map((row) => ({ ...row, parked: PARKED })) as T[] };
        return result;
      }
    }
    const PARKED = { reason: "waits", since, conditions: [{ id: "c1", who: "OPERATOR", what: "answer", check: { kind: "MANUAL" }, state: "OPEN", checkedAt: null, metAt: null, evidence: null }], resumedAt: null };
    const pool = new ParkedPool(true);
    const store = new PostgresSpaceStore(pool);
    await store.updateClipboardItemProgress("user:one", clipboardRow.id, { parked: planParkedSchema.parse({ reason: "the vendor", since: "2026-11-13T00:00:00.000Z", conditions: [{ who: "THIRD_PARTY", what: "the vendor fix" }] }) });
    const update = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"));
    expect(update?.sql).toContain("parked_json = $6::jsonb");
    expect(JSON.parse(update?.values[5] as string)).toMatchObject({ reason: "the vendor", since, conditions: [{ id: "c1", who: "THIRD_PARTY", state: "OPEN" }] });
  });

  it("reopening a closed parked plan resumes its park, so the Score counts the open plan from then (operator 4/12)", async () => {
    const PARKED = { reason: "waits", since: "2026-11-24T00:00:00.000Z", conditions: [{ id: "c1", who: "THIRD_PARTY", what: "approvals", check: { kind: "MANUAL" }, state: "OPEN", checkedAt: null, metAt: null, evidence: null }], resumedAt: null };
    class ClosedParkedPool extends PlanPool {
      override async query<T = unknown>(sql: string, values: unknown[] = []) {
        const result = await super.query<T>(sql, values);
        if (sql.includes('steps_json AS "stepsJson"') && !sql.includes("UPDATE")) return { ...result, rows: (result.rows as Array<Record<string, unknown>>).map((row) => ({ ...row, isCompleted: true, executionStatus: "COMPLETED", progressPercentage: 60, parked: PARKED })) as T[] };
        return result;
      }
    }
    const pool = new ClosedParkedPool();
    await new PostgresSpaceStore(pool).updateClipboardItemProgress("user:one", clipboardRow.id, { executionStatus: "IN_PROGRESS" });
    const update = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"));
    expect(JSON.parse(update?.values[16] as string)).toMatchObject({ since: PARKED.since, resumedAt: expect.stringMatching(/^\d{4}-/) });
  });

  it("edits a plan's title and text in place with the new content hash (Nous daily upgrade 2026-10-27)", async () => {
    const pool = new PlanPool();
    const store = new PostgresSpaceStore(pool);
    await store.updateClipboardItemProgress("user:one", clipboardRow.id, { title: "New title", text: "New text." });
    const update = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"));
    expect(update?.sql).toContain("text = COALESCE($15, text)");
    expect(update?.values.slice(13)).toEqual(["New title", "New text.", createHash("sha256").update("New text.").digest("hex"), null, null, null]);
  });

  it("re-sets a plan's minimum model as a map-only update a managed plan takes (token saving 20/11)", async () => {
    const pool = new PlanPool(true);
    const store = new PostgresSpaceStore(pool);
    await store.updateClipboardItemProgress("user:one", clipboardRow.id, { minimumModel: "claude-sonnet-5-5", minimumReasoning: "high" });
    const update = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"));
    expect(update?.sql).toContain("minimum_model = COALESCE($7, minimum_model)");
    expect(update?.sql).not.toContain("last_progress_at = clock_timestamp()");
    expect(update?.values.slice(6)).toEqual(["claude-sonnet-5-5", "high"]);
  });

  it("lets a managed plan take a map-only update and refuses a loop", async () => {
    const pool = new PlanPool(true);
    const store = new PostgresSpaceStore(pool);
    await expect(store.updateClipboardItemProgress("user:one", clipboardRow.id, { progressPercentage: 10 })).rejects.toThrow("Managed plan progress");
    await store.updateClipboardItemProgress("user:one", clipboardRow.id, { dueAt: "2026-10-30T09:00:00.000Z" });
    const update = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"));
    expect(update?.sql).toContain("SET depends_on = $3::jsonb, due_at = $4::timestamptz, waits_on_json = $5::jsonb, parked_json = $6::jsonb,");
    expect(update?.sql).not.toContain("last_progress_at = clock_timestamp()");
    await expect(store.updateClipboardItemProgress("user:one", clipboardRow.id, { dependsOn: ["clipboard:other001"] })).rejects.toThrow("would loop");
  });

  it("drops a completed plan from dependsOn as met instead of refusing it as not open (15/11 13:42Z)", async () => {
    class DonePool extends PlanPool {
      override async query<T = unknown>(sql: string, values: unknown[] = []) {
        const result = await super.query<T>(sql, values);
        return sql.includes('depends_on AS "dependsOn" FROM clipboard_items') ? { rows: [...result.rows, { id: "clipboard:done0001", dependsOn: [], done: true }] as T[], rowCount: 4 } : result;
      }
    }
    const pool = new DonePool();
    const store = new PostgresSpaceStore(pool);
    await store.updateClipboardItemProgress("user:one", clipboardRow.id, { dependsOn: ["clipboard:done0001", "clipboard:free0001"] });
    const read = pool.calls.find((call) => call.sql.includes('depends_on AS "dependsOn" FROM clipboard_items'));
    expect(read?.values).toEqual(["user:one", ["clipboard:done0001", "clipboard:free0001"]]);
    const update = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"));
    expect(update?.values[2]).toBe('["clipboard:free0001"]');
    await expect(store.updateClipboardItemProgress("user:one", clipboardRow.id, { dependsOn: ["clipboard:gone0001"] })).rejects.toThrow("is not an open plan");
  });

  // Alex/Kate 12/11: every read cut a step's notes/proof to 1,000 and every update wrote the cut steps back.
  it("keeps a step's 5,000-character notes and proof whole on read and on an update of another step", async () => {
    const long = (seed: string) => Array.from({ length: 5_000 }, (_, i) => seed[i % seed.length]).join("");
    const notes = long("Σημείωση ✓ notes \n\t ");
    const proof = long("proof — απόδειξη 42 ");
    const stepsJson = [{ id: "step-1", order: 1, title: "One", status: "COMPLETED", notes, proof }, { id: "step-2", order: 2, title: "Two" }];
    const pool = new (class extends ClipboardPgPool {
      override async query<T = unknown>(sql: string, values: unknown[] = []) {
        if (sql.includes("SELECT") && sql.includes("FROM clipboard_items")) {
          this.calls.push({ sql, values });
          return { rows: [{ ...clipboardRow, source: "PLAN", title: "Plan", stepsJson } as T], rowCount: 1 };
        }
        return super.query<T>(sql, values);
      }
    })();
    const store = new PostgresSpaceStore(pool);
    const read = (await store.getClipboardItem("user:one", clipboardRow.id))!.steps[0]!;
    expect(read.notes).toBe(notes);
    expect(read.proof).toBe(proof);
    await store.updateClipboardItemProgress("user:one", clipboardRow.id, { stepUpdate: { stepIdOrOrder: 2, status: "IN_PROGRESS" } });
    const written = JSON.parse(pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"))!.values[5] as string) as typeof stepsJson;
    expect(written[1]).toMatchObject({ id: "step-2", status: "IN_PROGRESS" });
    expect(written[0]!.notes).toBe(notes);
    expect(written[0]!.proof).toBe(proof);
  });

  it("never keeps 100% progress on a parked plan that still has open steps", async () => {
    const PARKED = { reason: "waits", since: "2026-12-04T00:00:00.000Z", conditions: [{ id: "c1", who: "PLAN", what: "other plan", check: { kind: "PLAN", planId: "clipboard:free0001" }, state: "OPEN", checkedAt: null, metAt: null, evidence: null }], resumedAt: null };
    const stepsJson = [{ id: "step-1", order: 1, title: "One", status: "PENDING", progress: 0 }, { id: "step-2", order: 2, title: "Two", status: "PENDING", progress: 0 }];
    const pool = new (class extends ClipboardPgPool {
      override async query<T = unknown>(sql: string, values: unknown[] = []) {
        if (sql.includes("SELECT") && sql.includes("FROM clipboard_items")) {
          this.calls.push({ sql, values });
          return { rows: [{ ...clipboardRow, source: "PLAN", title: "Plan", stepsJson, parked: PARKED } as T], rowCount: 1 };
        }
        return super.query<T>(sql, values);
      }
    })();
    await new PostgresSpaceStore(pool).updateClipboardItemProgress("user:one", clipboardRow.id, { executionStatus: "COMPLETED", progressPercentage: 100 });
    const update = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"));
    expect(update?.values[2]).toBe("COMPLETED");
    expect(update?.values[3]).toBe(0);
  });

  it("operator 23/12: a plan with a dated check ahead is written open with the task's step, and its checkbox is refused", async () => {
    const pool = new (class extends ClipboardPgPool {
      override async query<T = unknown>(sql: string, values: unknown[] = []) {
        if (sql.includes("FROM task_items")) {
          this.calls.push({ sql, values });
          return { rows: [{ id: "task:check001", title: "Check the refresh", nextRunAt: new Date("2030-01-02T00:00:00Z") } as T], rowCount: 1 };
        }
        if (sql.includes("SELECT") && sql.includes("FROM clipboard_items")) {
          return { rows: [{ ...clipboardRow, source: "PLAN", title: "Plan", stepsJson: [{ id: "s1", order: 1, title: "Build", status: "IN_PROGRESS", progress: 90 }] } as T], rowCount: 1 };
        }
        return super.query<T>(sql, values);
      }
    })();
    const store = new PostgresSpaceStore(pool);
    await store.updateClipboardItemProgress("user:one", clipboardRow.id, { stepUpdate: { stepIdOrOrder: 1, status: "COMPLETED" } });
    expect(pool.calls.find((call) => call.sql.includes("FROM task_items"))!.values).toEqual(["user:one", clipboardRow.id]);
    const { values } = pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"))!;
    expect(values.slice(2, 4)).toEqual(["IN_PROGRESS", 50]);
    expect(values[6]).toBe(false);
    expect(JSON.parse(values[5] as string)).toMatchObject([{ id: "s1", status: "COMPLETED" }, { id: "task:check001", order: 2, status: "BLOCKED" }]);
    expect(JSON.parse(values[12] as string)).toMatchObject({ kind: "DATE", until: "2030-01-02T00:00:00.000Z" });
    await expect(store.setClipboardItemCompleted("user:one", clipboardRow.id, true)).rejects.toThrow("task:check001");
  });

  it("an explicit percentage on a plan with steps follows the steps (report audit 8/12: 95 on a COMPLETED plan, 50 vs 63)", async () => {
    const step = (order: number, status: string, progress: number) => ({ id: `step-${order}`, order, title: `Step ${order}`, status, progress });
    const written = async (stepsJson: unknown[], progressPercentage: number) => {
      const pool = new (class extends ClipboardPgPool {
        override async query<T = unknown>(sql: string, values: unknown[] = []) {
          if (sql.includes("SELECT") && sql.includes("FROM clipboard_items")) {
            this.calls.push({ sql, values });
            return { rows: [{ ...clipboardRow, source: "PLAN", title: "Plan", stepsJson } as T], rowCount: 1 };
          }
          return super.query<T>(sql, values);
        }
      })();
      await new PostgresSpaceStore(pool).updateClipboardItemProgress("user:one", clipboardRow.id, { progressPercentage });
      return pool.calls.find((call) => call.sql.includes("UPDATE clipboard_items"))!.values;
    };
    const done = await written(Array.from({ length: 8 }, (_, i) => step(i + 1, "COMPLETED", 100)), 95);
    expect(done.slice(2, 4)).toEqual(["COMPLETED", 100]);
    const open = await written([step(1, "COMPLETED", 100), step(2, "COMPLETED", 100), step(3, "COMPLETED", 100), step(4, "IN_PROGRESS", 80), step(5, "PENDING", 0), step(6, "PENDING", 0)], 50);
    expect(open.slice(2, 4)).toEqual(["IN_PROGRESS", 63]);
  });
});

describe("PostgresSpaceStore plan steps are never lost (19/12, clipboard:G4TViMv5ia8q)", () => {
  class StepsPool extends ClipboardPgPool {
    constructor(private readonly stepsJson: unknown) { super(); }
    override async query<T = unknown>(sql: string, values: unknown[] = []) {
      if (sql.includes("SELECT id FROM managed_plan_executions")) { this.calls.push({ sql, values }); return { rows: [] as T[], rowCount: 0 }; }
      const result = await super.query<T>(sql, values);
      return sql.includes("FROM clipboard_items") || sql.includes("UPDATE clipboard_items")
        ? { ...result, rows: (result.rows as Array<Record<string, unknown>>).map((row) => ({ ...row, source: "PLAN", stepsJson: this.stepsJson })) as T[] }
        : result;
    }
  }

  it("keeps a step whose optional fields fail the schema, dropping only those fields", async () => {
    const stepsJson = [
      { id: "a", order: 1, title: "One", status: "COMPLETED", modelId: "", instructions: "", startedAt: "2026-12-18 10:34:58.430667+00", completedAt: "not a time" },
      { id: "b", order: 2, title: "Two", status: "NOT_A_STATUS", notes: "kept" }
    ];
    const item = await new PostgresSpaceStore(new StepsPool(stepsJson)).getClipboardItem("user:one", clipboardRow.id);
    expect(item?.steps).toHaveLength(2);
    expect(item?.steps[0]).toMatchObject({ id: "a", status: "COMPLETED", startedAt: "2026-12-18T10:34:58.430Z", completedAt: null });
    expect(item?.steps[0]?.modelId).toBeUndefined();
    expect(item?.steps[1]).toMatchObject({ id: "b", status: "PENDING", notes: "kept" });
  });

  it("refuses a step update when stored steps could not be read, and writes nothing", async () => {
    const pool = new StepsPool([{ id: "a", order: 1, title: "One" }, null]);
    await expect(new PostgresSpaceStore(pool).updateClipboardItemProgress("user:one", clipboardRow.id, { stepUpdate: { stepIdOrOrder: 1, status: "COMPLETED" } }))
      .rejects.toThrow("only 1 could be read");
    expect(pool.calls.some((call) => call.sql.includes("UPDATE clipboard_items"))).toBe(false);
  });

  it("records every steps change in audit_events with the previous steps as the backup", async () => {
    const stepsJson = [{ id: "a", order: 1, title: "One" }, { id: "b", order: 2, title: "Two" }];
    const pool = new StepsPool(stepsJson);
    await new PostgresSpaceStore(pool).updateClipboardItemProgress("user:one", clipboardRow.id, { stepUpdate: { stepIdOrOrder: 2, status: "COMPLETED" } });
    const audit = pool.calls.find((call) => call.sql.includes("INSERT INTO audit_events"));
    expect(audit?.values[3]).toBe(clipboardRow.id);
    expect(JSON.parse(audit?.values[4] as string)).toMatchObject({ before: 2, after: 2, previousSteps: stepsJson });
  });
});
