import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as db from "../src/index.js";
import { readFile } from "node:fs/promises";
import { loadMigrations } from "../src/migrations.js";
import { applyMigration } from "../src/migration-runner.js";
import { integrationPostgres } from "./support/disposable-postgres.js";
// EXT-C-F15: the maintainer's socket when given, else the shared disposable PostgreSQL, with the whole migration set (the hand-built
// partial schema of five old migrations lacked clipboard_items.depends_on and later columns, so 7 of 8 cases failed on a fresh database).
const postgres = integrationPostgres(process.env.SPACE_PLAN_TEST_PG_SOCKET, "managed-plan");
describe.skipIf(postgres.skip)(
  "managed plan PostgreSQL persistence and fencing",
  () => {
    let pool: pg.Pool;
    beforeAll(async () => {
      pool = new pg.Pool({ host: await postgres.socket(), user: "postgres", database: "postgres", max: 6 });
      const client = await pool.connect();
      try {
        await client.query("CREATE TABLE IF NOT EXISTS space_schema_migrations(id text PRIMARY KEY,filename text NOT NULL,applied_at timestamptz DEFAULT now())");
        for (const migration of await loadMigrations()) {
          if (!(await client.query("SELECT id FROM space_schema_migrations WHERE id=$1", [migration.id])).rowCount) await applyMigration(client, migration);
        }
        await client.query("INSERT INTO users(id,email,role) SELECT id, replace(id,':','.') || '@plan.test', 'USER' FROM unnest($1::text[]) id ON CONFLICT DO NOTHING",
          [["user:one", "user:two", "user:store", "user:race"]]);
      } finally { client.release(); }
    }, 120_000);
    afterAll(async () => {
      await pool?.end();
      await postgres.stop();
    }, 60_000);
    it("enforces uniqueness across repository instances, durable commands, stale revision and lease fencing", async () => {
      await pool.query(
        "TRUNCATE managed_plan_execution_commands, managed_plan_executions",
      );
      const a = new db.PostgresPlanExecutionRepository(pool),
        b = new db.PostgresPlanExecutionRepository(pool);
      const input = {
        ownerUserId: "user:one",
        planId: "clipboard:one",
        paneId: "pane:one",
        sessionId: "session-one",
        threadId: "thread-one",
        cwd: "/project",
        requestId: "request-one",
        snapshot: {
          text: "Plan",
          title: null,
          stages: [
            {
              id: "stage-1",
              order: 1,
              title: "Build",
              modelId: "gpt-6.1-sol",
              reasoningEffort: "high",
              instructions: "Build it",
              completionCriteria: ["Tests pass"],
            },
          ],
        },
      };
      const created = await a.create(input);
      expect((await b.create(input)).id).toBe(created.id);
      expect(await b.get("user:two", created.id)).toBeNull();
      const starts = await Promise.allSettled([
        a.create({
          ...input,
          requestId: "request-two",
          planId: "clipboard:two",
        }),
        b.create({ ...input, requestId: "request-three", paneId: "pane:two" }),
      ]);
      expect(starts.map((r) => r.status)).toEqual(["rejected", "rejected"]);
      const leased = await a.claim(created.id, "worker-one", Date.now(), 10000);
      expect(
        await b.claim(created.id, "worker-two", Date.now(), 10000),
      ).toBeNull();
      const pendingCommand = {
        id: "command-one",
        type: "START" as const,
        stageId: "stage-1",
        turnId: null,
        selection: { modelId: "gpt-6.1-sol", reasoningEffort: "high" },
        preparedAt: new Date().toISOString(),
        status: "UNKNOWN" as const,
        baselineTurnIds: ["old-turn"],
      };
      await a.update(
        "user:one",
        created.id,
        0,
        { pendingCommand },
        leased!.lease!,
      );
      expect((await b.get("user:one", created.id))?.pendingCommand).toEqual(
        pendingCommand,
      );
      await expect(
        b.update("user:one", created.id, 0, { status: "PAUSED" }),
      ).rejects.toThrow();
      await a.release(created.id, leased!.lease!);
      const next = await b.claim(created.id, "worker-two", Date.now(), 10000);
      await expect(
        a.update(
          "user:one",
          created.id,
          1,
          { checkpoint: "Stale" },
          leased!.lease!,
        ),
      ).rejects.toThrow();
      expect(
        (
          await b.update(
            "user:one",
            created.id,
            1,
            { checkpoint: "Confirmed" },
            next!.lease!,
          )
        ).checkpoint,
      ).toBe("Confirmed");
    });
    it("saves and reads structured PLAN stages through PostgreSQL and blocks legacy completion", async () => {
      const store = new db.PostgresSpaceStore(pool);
      const stages = [
        {
          id: "build",
          order: 1,
          title: "Build",
          modelId: "gpt-6-astra",
          reasoningEffort: "high",
          instructions: "Implement",
          completionCriteria: ["Protocol tests pass"],
        },
      ];
      const plan = await store.upsertClipboardItem({
        ownerUserId: "user:store",
        text: "Structured store plan",
        source: "PLAN",
        minimumModel: "gpt-6.1-sol",
        steps: stages,
      });
      expect(
        (await store.getClipboardItem("user:store", plan.id))?.steps[0],
      ).toMatchObject(stages[0]!);
      await store.planExecutions.create({
        ownerUserId: "user:store",
        planId: plan.id,
        paneId: "pane:store",
        sessionId: "session-store",
        threadId: "thread-store",
        cwd: "/project",
        requestId: "store-request",
        snapshot: { text: plan.text, title: null, stages },
      });
      const resaved = await store.upsertClipboardItem({
        ownerUserId: "user:store",
        source: "PLAN",
        text: plan.text,
        minimumModel: "gpt-6.1-sol",
        steps: [{ ...stages[0]!, status: "COMPLETED", progress: 100 }],
      });
      expect(resaved.steps[0]?.status).toBe("PENDING");
      await expect(
        store.updateClipboardItemProgress("user:store", plan.id, {
          progressPercentage: 100,
        }),
      ).rejects.toThrow("Managed plan");
      await expect(
        store.setClipboardItemCompleted("user:store", plan.id, true),
      ).rejects.toThrow("Managed plan");
      expect(
        (await store.getClipboardItem("user:store", plan.id))
          ?.progressPercentage,
      ).toBe(0);
    });
    it("commits PLAN projection with its checkpoint and rolls both back on invalid evidence", async () => {
      const store = new db.PostgresSpaceStore(pool);
      const owner = "user:store";
      const stages = [{id:"atomic",order:1,title:"Atomic",modelId:"model-a",reasoningEffort:"high",instructions:"Work",completionCriteria:["Verified"]}];
      const plan = await store.upsertClipboardItem({ownerUserId:owner,source:"PLAN",minimumModel:"model-a",text:"Atomic projection",steps:stages});
      const execution = await store.planExecutions.create({ownerUserId:owner,planId:plan.id,paneId:"pane:atomic",sessionId:"session:atomic",threadId:"thread:atomic",cwd:"/project",requestId:"atomic-request",snapshot:{text:plan.text,title:null,stages}});
      await expect(store.planExecutions.update(owner,execution.id,0,{status:"COMPLETED",completedStageIds:["atomic"]},undefined,true)).rejects.toThrow();
      expect((await store.planExecutions.get(owner,execution.id))?.revision).toBe(0);
      const at = new Date().toISOString();
      const completed = await store.planExecutions.update(owner,execution.id,0,{status:"COMPLETED",completedStageIds:["atomic"],attempts:[{
        id:"attempt",stageId:"atomic",commandId:"command",turnId:"native-turn",modelId:"model-a",reasoningEffort:"high",
        actualSelection:{modelId:"model-a",reasoningEffort:"high",observedAt:at,source:"NATIVE_ACCEPTED_TURN_CONFIGURATION",completedAt:at,threadId:"thread:atomic",turnId:"native-turn",commandId:"command",transport:"CONTINUOUS_NATIVE_NOTIFICATIONS",providerTelemetry:false},
        status:"COMPLETED",startedAt:at,completedAt:at,result:{outcome:"COMPLETED",summary:"Verified",evidence:[{criterion:"Verified",result:"tests pass"}]}
      }]},undefined,true);
      expect((await store.getClipboardItem(owner,plan.id))).toMatchObject({isCompleted:true,progressPercentage:100});
      await expect(store.projectManagedPlanExecution(owner,execution.id,0)).rejects.toThrow();
      expect((await store.projectManagedPlanExecution(owner,execution.id,completed.revision)).steps[0]?.proof).toContain("tests pass");
    });
    it("rolls back execution, command and PLAN when the outbox write is rejected",async()=>{
      const store=new db.PostgresSpaceStore(pool);const owner="user:store";
      const stages=[{id:"outbox",order:1,title:"Outbox",modelId:"model-a",reasoningEffort:"high",instructions:"Work",completionCriteria:["Verified"]}];
      const plan=await store.upsertClipboardItem({ownerUserId:owner,source:"PLAN",text:"Outbox atomic rejection",minimumModel:"model-a",steps:stages});
      const e=await store.planExecutions.create({ownerUserId:owner,planId:plan.id,paneId:"pane:outbox",sessionId:"s:outbox",threadId:"t:outbox",cwd:"/project",requestId:"outbox-rejection",snapshot:{text:plan.text,title:null,stages}},true);
      const before=await store.getClipboardItem(owner,plan.id);
      await pool.query("ALTER TABLE managed_plan_executions ADD CONSTRAINT proof_reject_outbox CHECK (jsonb_array_length(record->'events') <= 1) NOT VALID");
      try {
        await expect(store.planExecutions.update(owner,e.id,0,{status:"BLOCKED",pendingCommand:{id:"outbox-command",type:"START",stageId:"outbox",turnId:null,selection:{modelId:"model-a",reasoningEffort:"high"},preparedAt:e.createdAt,status:"PREPARED",baselineTurnIds:[]}},undefined,true)).rejects.toThrow("proof_reject_outbox");
        expect((await store.planExecutions.get(owner,e.id))?.revision).toBe(0);
        expect((await store.planExecutions.listPendingEvents()).filter(x=>x.executionId===e.id).map(x=>x.revision)).toEqual([0]);
        expect(await store.getClipboardItem(owner,plan.id)).toEqual(before);
        expect((await pool.query("SELECT * FROM managed_plan_execution_commands WHERE execution_id=$1",[e.id])).rows).toEqual([]);
      } finally { await pool.query("ALTER TABLE managed_plan_executions DROP CONSTRAINT proof_reject_outbox"); }
      await store.planExecutions.update(owner,e.id,0,{status:"FAILED"},undefined,true);
      const restarted=new db.PostgresPlanExecutionRepository(pool);
      expect((await restarted.listActive()).some(x=>x.id===e.id)).toBe(false);
      expect((await restarted.listPendingEvents()).filter(x=>x.executionId===e.id).map(x=>x.status)).toEqual(["RUNNING","FAILED"]);
    });
    it("retries failed durable event insertion and deduplicates replay after a lost acknowledgment",async()=>{
      const store=new db.PostgresSpaceStore(pool);
      const room=await store.createRoom({kind:"AGENT_PROOF",name:"AGENT_PROOF Outbox",initialPaneCount:1});const pane=(await store.listPanes(room.id))[0]!;
      // Only pane lookup is substituted (the executions name made-up panes); event insertion, relay sequencing and replay use PostgreSQL.
      store.getPane=async()=>pane;
      const repo=new db.PostgresPlanExecutionRepository(pool);
      const e=(await repo.listPendingEvents()).find(x=>x.status==="COMPLETED")!;
      expect(e).toBeDefined();
      await pool.query("ALTER TABLE events ADD CONSTRAINT proof_reject_event CHECK (event_type <> 'PLAN_EXECUTION_UPDATED') NOT VALID");
      try { await expect(store.publishManagedPlanExecutionEvent(e)).rejects.toThrow("proof_reject_event"); }
      finally { await pool.query("ALTER TABLE events DROP CONSTRAINT proof_reject_event"); }
      expect((await repo.listPendingEvents()).some(x=>x.id===e.id)).toBe(true);
      const first=await store.publishManagedPlanExecutionEvent(e);
      const duplicate=await new db.PostgresSpaceStore(pool);
      duplicate.getPane=async()=>pane;
      expect(await duplicate.publishManagedPlanExecutionEvent(e)).toEqual(first);
      expect((await pool.query("SELECT id,relay_sequence FROM events WHERE id=$1",[first.id])).rows).toHaveLength(1);
      for(const pending of (await repo.listPendingEvents()).filter(x=>x.executionId===e.executionId)) await repo.acknowledgeEvent(pending.executionId,pending.revision);
      expect((await repo.listPendingEvents()).some(x=>x.executionId===e.executionId)).toBe(false);
    });
    it("atomically retains START plus exact interrupt, override CAS and replay through restart",async()=>{
      const store=new db.PostgresSpaceStore(pool);const owner='user:store';
      const stages=[{id:'controlled',order:1,title:'Controlled',modelId:'model-a',reasoningEffort:'high',instructions:'Work',completionCriteria:['Verified']}];
      const plan=await store.upsertClipboardItem({ownerUserId:owner,source:'PLAN',text:'Stage3 interruption durability',minimumModel:'model-a',steps:stages});
      const e=await store.planExecutions.create({ownerUserId:owner,planId:plan.id,paneId:'pane:controlled',sessionId:'session:controlled',threadId:'thread:controlled',cwd:'/project',requestId:'stage3',snapshot:{text:plan.text,title:null,stages}},true);
      const start={id:'start-controlled',type:'START' as const,stageId:'controlled',turnId:'turn-controlled',selection:{modelId:'model-a',reasoningEffort:'high'},preparedAt:e.createdAt,status:'SENT' as const,baselineTurnIds:[]};
      const started=await store.planExecutions.update(owner,e.id,0,{pendingCommand:start},undefined,true);
      const interrupt={...start,id:'interrupt-controlled',type:'INTERRUPT' as const,status:'PREPARED' as const};
      const controlled=await store.planExecutions.update(owner,e.id,started.revision,{interruptCommand:interrupt,interruptReason:'OVERRIDE',overrides:{controlled:{modelId:'model-b',reasoningEffort:'low'}}},undefined,true);
      const restarted=new db.PostgresPlanExecutionRepository(pool);
      await expect(restarted.update(owner,e.id,started.revision,{overrides:{}},undefined,true)).rejects.toThrow('stale');
      const after=await restarted.update(owner,e.id,controlled.revision,{statusReason:'Waiting for native closure.'},undefined,true);
      expect(after.interruptCommand).toEqual(interrupt);expect(after.pendingCommand).toEqual(start);expect(after.overrides.controlled?.modelId).toBe('model-b');
      expect((await pool.query('SELECT record FROM managed_plan_execution_commands WHERE execution_id=$1 ORDER BY id',[e.id])).rows.map(r=>r.record.type).sort()).toEqual(['INTERRUPT','START']);
      expect((await restarted.listPendingEvents()).filter(x=>x.executionId===e.id).map(x=>x.revision)).toEqual([0,1,2,3]);
      expect((await store.getClipboardItem(owner,plan.id))!.steps[0]!.status).toBe('IN_PROGRESS');
      await pool.query("ALTER TABLE managed_plan_executions ADD CONSTRAINT proof_reject_stage3 CHECK ((record->>'revision')::int < 4) NOT VALID");
      try {await expect(restarted.update(owner,e.id,after.revision,{interruptCommand:{...interrupt,status:'SENT'},status:'PAUSED'},undefined,true)).rejects.toThrow('proof_reject_stage3');}
      finally {await pool.query('ALTER TABLE managed_plan_executions DROP CONSTRAINT proof_reject_stage3');}
      expect((await restarted.get(owner,e.id))!.revision).toBe(3);
      expect((await pool.query('SELECT record FROM managed_plan_execution_commands WHERE execution_id=$1 AND id=$2',[e.id,interrupt.id])).rows[0]!.record.status).toBe('PREPARED');
    });
    it("migrates legacy terminal state into replayable outbox without retaining default-based attribution",async()=>{
      const row=(await pool.query("SELECT id FROM managed_plan_executions WHERE status='COMPLETED' LIMIT 1")).rows[0]!;
      await pool.query("UPDATE managed_plan_executions SET record=(record-'events'-'eventCursor') WHERE id=$1",[row.id]);
      await pool.query("UPDATE managed_plan_executions SET record=jsonb_set(record,'{attempts,0,actualSelection,source}','\"NATIVE_CURRENT_TURN\"'::jsonb) WHERE id=$1",[row.id]);
      await pool.query(await readFile(new URL("../migrations/0134_managed_plan_execution_outbox.sql",import.meta.url),"utf8"));
      const repo=new db.PostgresPlanExecutionRepository(pool);
      const events=(await repo.listPendingEvents()).filter(x=>x.executionId===row.id);
      expect(events).toHaveLength(1);expect(events[0]?.status).toBe("COMPLETED");
      const record=await repo.get(events[0]!.ownerUserId,row.id);expect(record?.attempts[0]?.actualSelection).toBeNull();
      expect((await repo.listActive()).some(x=>x.id===row.id)).toBe(false);
    });
    it("blocks a legacy completion until an overlapping execution insert commits", async () => {
      const owner = "user:race";
      const store = new db.PostgresSpaceStore(pool);
      const plan = await store.upsertClipboardItem({
        ownerUserId: owner,
        text: "Race plan",
        source: "PLAN",
        minimumModel: "gpt-6.1-sol",
      });
      const client = await pool.connect();
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [owner]);
      let settled = false;
      const legacy = store
        .updateClipboardItemProgress(owner, plan.id, {
          progressPercentage: 100,
        })
        .then(
          () => {
            settled = true;
            return "completed";
          },
          () => {
            settled = true;
            return "blocked";
          },
        );
      try {
        await expect
          .poll(
            async () =>
              Number(
                (
                  await pool.query(
                    "SELECT count(*) FROM pg_stat_activity WHERE wait_event='advisory'",
                  )
                ).rows[0]?.count,
              ),
            { timeout: 3000 },
          )
          .toBeGreaterThan(0);
        expect(settled).toBe(false);
        const record = {
          id: "plan_execution:race",
          ownerUserId: owner,
          planId: plan.id,
          paneId: "pane:race",
          sessionId: "session-race",
          requestId: "request-race",
          status: "RUNNING",
          revision: 0,
        };
        await client.query(
          "INSERT INTO managed_plan_executions(id,owner_user_id,plan_id,pane_id,session_id,request_id,status,revision,record) VALUES($1,$2,$3,$4,$5,$6,$7,0,$8::jsonb) ON CONFLICT(id) DO NOTHING",
          [
            record.id,
            owner,
            plan.id,
            record.paneId,
            record.sessionId,
            record.requestId,
            record.status,
            JSON.stringify(record),
          ],
        );
        await client.query("COMMIT");
        expect(await legacy).toBe("blocked");
        expect(
          (await store.getClipboardItem(owner, plan.id))?.isCompleted,
        ).toBe(false);
      } finally {
        await client.query("ROLLBACK");
        client.release();
        await legacy;
      }
    });
  },
);
