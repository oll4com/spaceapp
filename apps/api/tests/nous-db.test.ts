// Nous reads Space's own database (operator order 2026-10-24): one read per call, never a write, secrets hidden.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbFailureLines } from "../src/nous/daily-review.js";
import { createNousTools, nousDbFailureMeta, nousToolDefinitions, type NousToolDeps } from "../src/nous/tools.js";
import { nousDbCastQuery, nousDbTextCastQuery, nousDbCorrectedQuery, nousDbQualifiedQuery, createNousDb, NOUS_DB_COLUMN_NOTES, NOUS_DB_GUESSED_TABLES, NOUS_DB_TABLE_USE, nousDbFlagNote, nousDbOwnerNote, NOUS_DB_COMMON_TABLES, nousDbColumnsText, nousDbNearestTables, nousDbRows, nousDbStatement, nousDbSyntaxLine, nousDbPool, nousDbSlowPlanLines } from "../src/nous/db.js";
import { applyPendingMigrations } from "../../../packages/db/src/migration-runner.js";
import { loadMigrations } from "../../../packages/db/src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "../../../packages/db/tests/support/disposable-postgres.js";

describe("space_db_query statements", () => {
  // Φ2: db.ts puts CONNECTION_DROPPED on a read whose connection emitted an error; node's socket errors carry their errno code.
  const droppedConnections = [Object.assign(new Error("Connection terminated unexpectedly"), { dbCode: "CONNECTION_DROPPED" }), Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
    Object.assign(new Error("socket hang up"), { code: "ECONNRESET" })];
  const call = { owner: "user:operator", turnId: "t", callId: "c", traceId: "x" };

  it.each(droppedConnections)("retries a dropped connection once and returns the read: %s", async (error) => {
    const query = vi.fn().mockRejectedValueOnce(error).mockResolvedValue("Space database: one row");
    const tools = createNousTools({ db: { query } } as unknown as NousToolDeps);
    expect(await tools.execute("space_db_query", { sql: "SELECT 1" }, call)).toMatchObject({ ok: true, result: "Space database: one row" });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]).toEqual(query.mock.calls[0]);
  });

  it.each(droppedConnections)("holds after the connection drops twice, without a counted failure: %s", async (error) => {
    const query = vi.fn().mockRejectedValue(error);
    const tools = createNousTools({ db: { query } } as unknown as NousToolDeps);
    const outcome = await tools.execute("space_db_query", { sql: "SELECT 1" }, call);
    expect(outcome).toMatchObject({ ok: false, refused: true, meta: { dbCode: "CONNECTION_DROPPED" } });
    expect(outcome.result).toContain("after one retry");
    expect(outcome.result).toContain("space_db_query");
    expect(query).toHaveBeenCalledTimes(2);
  });

  // Slice 19 r2: a timeout answers "narrow it" (db.ts), a refusal not counted as a Nous error.
  it("does not retry a statement timeout, and refuses a timeout after a connection retry", async () => {
    for (const firstDrop of [false, true]) {
      const query = vi.fn().mockRejectedValue(Object.assign(new Error("Postgres: canceling statement due to statement timeout (code 57014)"), { dbCode: "57014" }));
      if (firstDrop) query.mockRejectedValueOnce(droppedConnections[0]);
      const tools = createNousTools({ db: { query } } as unknown as NousToolDeps);
      const outcome = await tools.execute("space_db_query", { sql: "SELECT 1" }, call);
      expect(outcome).toMatchObject({ ok: false, meta: { dbCode: "57014", dbSql: "SELECT 1" } });
      expect(outcome.refused).toBe(true);
      expect(query).toHaveBeenCalledTimes(firstDrop ? 2 : 1);
    }
  });

  it("names where a timed-out read spends its time from PostgreSQL's plan (14/11, 57014 ×3 in 7 d)", () => {
    // The plan of the reproduced 8/11 06:08 read: per operator message, EXISTS over space_notifications and nous_messages by ILIKE.
    const seq = (relation: string, subplan: string, filter: string) => ({ "Node Type": "Seq Scan", "Parent Relationship": "SubPlan", "Subplan Name": subplan, "Relation Name": relation, "Plan Rows": 80, Filter: filter });
    const plan = { "Node Type": "Limit", "Plan Rows": 60, Plans: [{ "Node Type": "Result", "Parent Relationship": "Outer", "Plan Rows": 2115, Plans: [
      { "Node Type": "Sort", "Parent Relationship": "Outer", "Plan Rows": 2115, Plans: [{ "Node Type": "Index Scan", "Parent Relationship": "Outer", "Relation Name": "nous_messages", "Plan Rows": 2115 }] },
      seq("space_notifications", "SubPlan 1", "((payload)::text ~~* (('%'::text || m.id) || '%'::text))"),
      seq("nous_messages", "SubPlan 2", "((kind = 'TOOL'::text) AND ((meta)::text ~~* (('%'::text || m.id) || '%'::text)))")] }] };
    const lines = nousDbSlowPlanLines(plan, new Map([["nous_messages", 202_110], ["space_notifications", 14_361]]));
    expect(lines[0]).toBe("Where the time goes (PostgreSQL's plan of this query): SubPlan 2 (a subquery in SELECT or WHERE) reads all of nous_messages (≈202,110 rows) once for each of ≈60 rows, "
      + "testing ((kind = 'TOOL'::text) AND ((meta)::text ~~* (('%'::text || m.id) || '%'::text))). SubPlan 1 (a subquery in SELECT or WHERE) reads all of space_notifications (≈14,361 rows) once for each of ≈60 rows, "
      + "testing ((payload)::text ~~* (('%'::text || m.id) || '%'::text)).");
    expect(lines[1]).toContain("join it in FROM");
    // A nested loop's inner whole-table scan repeats per outer row; under a Materialize it is read once.
    const loop = (inner: object) => ({ "Node Type": "Nested Loop", "Plan Rows": 500, Plans: [{ "Node Type": "Seq Scan", "Relation Name": "rooms", "Plan Rows": 40 }, inner] });
    const scan = { "Node Type": "Seq Scan", "Relation Name": "audit_events", "Plan Rows": 9, Filter: "(metadata ~~* '%pane%'::text)" };
    expect(nousDbSlowPlanLines(loop(scan), new Map([["audit_events", 294_516]]))[0]).toContain("The inner side of a nested-loop join reads all of audit_events (≈294,516 rows) once for each of ≈40 rows");
    expect(nousDbSlowPlanLines(loop({ "Node Type": "Materialize", Plans: [scan] }), new Map([["audit_events", 294_516]]))[0]).toBe(
      "Where the time goes (PostgreSQL's plan of this query): it reads all of audit_events (≈294,516 rows), testing (metadata ~~* '%pane%'::text).");
    // Small tables name nothing: the generic line stays the whole answer.
    expect(nousDbSlowPlanLines(loop(scan), new Map([["audit_events", 300]]))).toEqual([]);
  });

  it("wraps reads in a row limit, keeps EXPLAIN and SHOW, and refuses writes and side-effect calls", () => {
    expect(nousDbStatement({ sql: "select id from panes;", limit: 5 })).toEqual({ text: "SELECT * FROM (\nselect id from panes\n) AS nous_query LIMIT 6", limit: 5 });
    expect(nousDbStatement({ sql: "EXPLAIN SELECT 1" }).text).toBe("EXPLAIN SELECT 1");
    expect(() => nousDbStatement({ sql: "DELETE FROM panes" })).toThrow("reads only");
    // Queue item 45a: a leading comment is dropped, not refused; one that hides a write still fails.
    expect(nousDbStatement({ sql: "-- panes of Cleo\n/* newest */ SELECT id FROM panes" }).text).toBe("SELECT * FROM (\nSELECT id FROM panes\n) AS nous_query LIMIT 101");
    expect(() => nousDbStatement({ sql: "/* hi */ DELETE FROM panes" })).toThrow("reads only");
    expect(() => nousDbStatement({ sql: "/* a /* nested */ */ SELECT 1" })).toThrow("reads only");
    // R19-2 (29/10: 3 reads failed at ";"): a final ; with a comment after it, or doubled, is dropped too; one inside stays (two statements).
    expect(nousDbStatement({ sql: "SELECT id FROM panes; -- open ones\n" }).text).toBe("SELECT * FROM (\nSELECT id FROM panes\n) AS nous_query LIMIT 101");
    expect(nousDbStatement({ sql: "SELECT id FROM panes;;" }).text).toBe("SELECT * FROM (\nSELECT id FROM panes\n) AS nous_query LIMIT 101");
    // Goal 401b115b (9/11): a block comment or a zero-width character after the final ; too.
    expect(nousDbStatement({ sql: "SHOW search_path; /* done */\u200b\n" }).text).toBe("SHOW search_path");
    expect(() => nousDbStatement({ sql: "SELECT 1; /* then */ SELECT 2" })).toThrow("one statement per call");
    // R59 (2026-11-04 REVIEW: 6 of 24 failed reads were ";" syntax): a ; inside the text is refused before PostgreSQL, one inside a
    // string, quoted name, dollar quote or comment is no statement end.
    expect(() => nousDbStatement({ sql: "SELECT 1; SELECT 2" })).toThrow("space_db_query reads only one statement per call");
    expect(nousDbFailureMeta(thrown(() => nousDbStatement({ sql: "SELECT 1; SELECT 2" })))).toEqual({ dbCode: "REFUSED" });
    expect(nousDbStatement({ sql: `SELECT ';' AS a, ";" FROM panes WHERE x = 'it''s; fine' -- a; b\n AND $q$c;d$q$ <> '' /* e; f */;` }).text)
      .toContain(`SELECT ';' AS a, ";" FROM panes WHERE x = 'it''s; fine' -- a; b\n AND $q$c;d$q$ <> '' /* e; f */\n)`);
    expect(() => nousDbStatement({ sql: "SELECT pg_terminate_backend(42)" })).toThrow("only reads");
    expect(() => nousDbStatement({ sql: "select set_config('statement_timeout', '0', false)" })).toThrow("only reads");
    // DEV3D-047: a quoted name, a comment before (, a U& escape or dynamic SQL reset the reader role.
    for (const sql of [`SELECT pg_catalog."set_config"('role','none',true), query_to_xml('select password_hash from accounts', true, false, '')`,
      "SELECT set_config/**/('role','none',true)", "SELECT '/*', set_config --x\n('role','none',true)", `SELECT U&"set\\0063onfig"('role','none',true)`,
      "SELECT query_to_xml('select 1', true, false, '')", "SELECT * FROM ts_stat('select 1')"]) expect(() => nousDbStatement({ sql })).toThrow("only reads");
    expect(nousDbStatement({ sql: `SELECT "set_config_note" FROM t WHERE c = '--'` }).text).toContain(`"set_config_note"`);
  });

  it("R78 (5/11, Nous's transcripts): reads a query in parentheses, corrects that day's column guesses and names a plan's JSON columns", () => {
    expect(nousDbStatement({ sql: "(SELECT a FROM x) UNION ALL (SELECT b FROM y) ORDER BY 1", limit: 5 }).text)
      .toBe("SELECT * FROM (\n(SELECT a FROM x) UNION ALL (SELECT b FROM y) ORDER BY 1\n) AS nous_query LIMIT 6");
    expect(() => nousDbStatement({ sql: "(DELETE FROM panes)" })).toThrow("reads only");
    const columns = new Map([["nous_turn_facts", ["turn_id", "reason", "started_at"]], ["task_items", ["id", "recurrence"]], ["nous_score_snapshots", ["at", "score", "parts"]]]);
    for (const [sql, column, fixed] of [["SELECT kind FROM nous_turn_facts", "kind", "SELECT reason FROM nous_turn_facts"],
      ["SELECT schedule_json FROM task_items", "schedule_json", "SELECT recurrence FROM task_items"],
      ["SELECT taken_at FROM nous_score_snapshots", "taken_at", "SELECT at FROM nous_score_snapshots"],
      ["SELECT payload FROM nous_score_snapshots", "payload", "SELECT parts FROM nous_score_snapshots"]]) {
      expect(nousDbCorrectedQuery(sql!, `column "${column}" does not exist`, undefined, columns)?.sql).toBe(fixed);
    }
    expect(NOUS_DB_COLUMN_NOTES.clipboard_items!.metadata).toContain("waits_on_json");
  });

  it("tool error samples (8/11): a guessed is_* flag names the table's real state columns, user_settings its settings JSON", () => {
    expect(nousDbFlagNote("rooms", "is_active", ["id", "status", "archived_at"]))
      .toEqual(["rooms has no is_active flag: its state is status (SELECT DISTINCT status FROM rooms lists its values) or archived_at (NULL while it has not happened)."]);
    expect(nousDbFlagNote("notes", "is_active", ["id", "text"])).toEqual([]);
    // Queue 21/11 (42703 artifacts.owner_user_id): an owner is the room's.
    expect(nousDbOwnerNote("artifacts", "owner_user_id", ["id", "room_id", "kind", "metadata"]))
      .toEqual(["artifacts has no owner_user_id: a row belongs to its room's owner, JOIN rooms r ON r.id = artifacts.room_id and read r.owner_user_id."]);
    expect(nousDbOwnerNote("rooms", "user_id", ["id", "owner_user_id"])).toEqual([]);
    expect(nousDbOwnerNote("notes", "owner_user_id", ["id", "text"])).toEqual([]);
    expect(NOUS_DB_COLUMN_NOTES.user_settings!.key).toContain("jsonb_object_keys(settings)");
  });

  it("R83 (7 d to 8/11): corrects the column guesses still failing after R78", () => {
    const columns = new Map([["nous_notes", ["id", "text"]], ["space_gateway_request_logs", ["id", "api_key_id", "status", "error_code"]],
      ["space_gateway_accounts", ["account_id", "provider", "label", "status"]], ["nous_pane_summaries", ["pane_id", "generated_at"]],
      ["security_copilot_findings", ["id", "priority"]], ["user_settings", ["user_id", "settings"]]]);
    for (const [sql, column, fixed] of [["SELECT content FROM nous_notes", "content", "SELECT text FROM nous_notes"],
      ["SELECT status_code FROM space_gateway_request_logs", "status_code", "SELECT status FROM space_gateway_request_logs"],
      ["SELECT key_id FROM space_gateway_request_logs", "key_id", "SELECT api_key_id FROM space_gateway_request_logs"],
      ["SELECT name FROM space_gateway_accounts", "name", "SELECT label FROM space_gateway_accounts"],
      ["SELECT updated_at FROM nous_pane_summaries", "updated_at", "SELECT generated_at FROM nous_pane_summaries"],
      ["SELECT severity FROM security_copilot_findings", "severity", "SELECT priority FROM security_copilot_findings"],
      ["SELECT value FROM user_settings", "value", "SELECT settings FROM user_settings"]]) {
      expect(nousDbCorrectedQuery(sql!, `column "${column}" does not exist`, undefined, columns)?.sql).toBe(fixed);
    }
  });

  it("R84 12/11 (42703 in 7 d still failing after R83): corrects each guess one column fits, names where the data is for the rest", () => {
    // The real columns the failed reads' answers listed.
    const columns = new Map([["nous_messages", ["id", "kind", "content", "meta"]], ["marketing_copilot_posts", ["id", "channel", "title", "body"]],
      ["space_gateway_request_logs", ["id", "status", "error_code", "error_message"]], ["space_gateway_accounts", ["account_id", "label", "email", "credentials_expires_at", "last_refresh_at"]],
      ["space_gateway_api_keys", ["key_id", "name", "is_active", "allowed_models", "enforced_model", "expires_at"]], ["vault_audit", ["id", "seq", "event", "created_at"]],
      ["nous_followups", ["id", "note", "due_at"]], ["artifacts", ["id", "kind", "metadata"]], ["site_sign_ins", ["owner_user_id", "site", "account_label", "record"]],
      ["vault_items", ["id", "vault_id", "label", "origins", "fields", "status"]]]);
    for (const [sql, message, fixed] of [["SELECT body FROM nous_messages", 'column "body" does not exist', "SELECT content FROM nous_messages"],
      ["SELECT p.message FROM marketing_copilot_posts p", "column p.message does not exist", "SELECT p.body FROM marketing_copilot_posts p"],
      ["SELECT error FROM space_gateway_request_logs", 'column "error" does not exist', "SELECT error_message FROM space_gateway_request_logs"],
      ["SELECT account_name FROM space_gateway_accounts", 'column "account_name" does not exist', "SELECT label FROM space_gateway_accounts"],
      ["SELECT refresh_token_expires_at FROM space_gateway_accounts", 'column "refresh_token_expires_at" does not exist', "SELECT credentials_expires_at FROM space_gateway_accounts"],
      ["SELECT models FROM space_gateway_api_keys", 'column "models" does not exist', "SELECT allowed_models FROM space_gateway_api_keys"],
      ["SELECT v.detail FROM vault_audit v", "column v.detail does not exist", "SELECT v.event FROM vault_audit v"],
      ["SELECT metadata FROM vault_audit", 'column "metadata" does not exist', "SELECT event FROM vault_audit"],
      ["SELECT text FROM nous_followups", 'column "text" does not exist', "SELECT note FROM nous_followups"],
      ["SELECT original_filename FROM artifacts", 'column "original_filename" does not exist', "SELECT (metadata->>'originalFilename') FROM artifacts"],
      ["SELECT s.method FROM site_sign_ins s", "column s.method does not exist", "SELECT (s.record->>'method') FROM site_sign_ins s"],
      // Daily Nous errors 13/11 01:30 UTC: a Vault item's title is its label.
      ["SELECT title FROM vault_items", 'column "title" does not exist', "SELECT label FROM vault_items"]]) {
      expect(nousDbCorrectedQuery(sql!, message!, undefined, columns)?.sql).toBe(fixed);
    }
    // No column fits: no corrected run, a note naming where it is.
    expect(nousDbCorrectedQuery("SELECT url FROM browser_handoff_requests", 'column "url" does not exist', undefined,
      new Map([["browser_handoff_requests", ["handoff_request_id", "session_id", "status"]]]))).toBeNull();
    expect(NOUS_DB_COLUMN_NOTES.browser_handoff_requests!.target_url).toContain("JOIN pane_browser_sessions s USING (session_id)");
    expect(NOUS_DB_COLUMN_NOTES.browser_handoff_requests!.resolved_at).toContain("COALESCE(completed_at, cancelled_at, expired_at)");
    expect(NOUS_DB_COLUMN_NOTES.space_gateway_api_keys!.provider).toContain("space_gateway_request_logs.provider WHERE api_key_id = key_id");
    expect(NOUS_DB_COLUMN_NOTES.audit_events!.room_id).toContain("metadata->>'roomId'");
    expect(NOUS_DB_COLUMN_NOTES.design_requests!.room_id).toContain("requester->>'roomId'");
    expect(NOUS_DB_COLUMN_NOTES.nous_goal_events!.progress).toContain("nous_goals.progress");
    // 2026-12-03 REVIEW (e.send_id ×3 on 3/12): a send's opens and clicks are in mail_open_hits by token.
    expect(NOUS_DB_COLUMN_NOTES.mail_campaign_events!.send_id).toContain("mail_open_hits h JOIN mail_open_messages m ON m.token = h.token");
    expect(NOUS_DB_COLUMN_NOTES.mail_campaign_sends!.token).toBe(NOUS_DB_COLUMN_NOTES.mail_open_hits!.campaign_id);
  });

  it("9/11 REVIEW: a pane's type is its mode, and auth_sessions and pg_stat_statements say where their data is", () => {
    expect(nousDbCorrectedQuery("SELECT p.type FROM panes p", 'column p.type does not exist', undefined, new Map([["panes", ["id", "mode", "is_closed"]]]))?.sql)
      .toBe("SELECT p.mode FROM panes p");
    expect(NOUS_DB_TABLE_USE.auth_sessions).toContain("audit_events");
    expect(NOUS_DB_GUESSED_TABLES).toContain("no pg_stat_statements (the extension is not installed");
  });

  it("Φ2: names a dropped connection from pg's client error event, never from the error's words", async () => {
    const { EventEmitter } = await import("node:events");
    const pool = (drop: boolean) => ({ connect: vi.fn(async () => {
      const client = Object.assign(new EventEmitter(), { release: vi.fn(), query: vi.fn(async (sql: unknown) => {
        if (typeof sql !== "object") return { rows: [{ name: "public" }], fields: [] };
        if (drop) client.emit("error", new Error("socket closed"));
        throw new Error("Connection terminated unexpectedly");
      }) });
      return client;
    }) }) as unknown as pg.Pool;
    const meta = (error: unknown) => nousDbFailureMeta(error).dbCode;
    expect(meta(await createNousDb({ pool: pool(true) }).query({ sql: "SELECT 1" }).catch((error: unknown) => error))).toBe("CONNECTION_DROPPED");
    // The same words without the event are an ordinary failed read, not a drop to retry.
    expect(meta(await createNousDb({ pool: pool(false) }).query({ sql: "SELECT 1" }).catch((error: unknown) => error))).not.toBe("CONNECTION_DROPPED");
    const query = vi.fn().mockRejectedValue(new Error("Connection terminated unexpectedly"));
    expect(await createNousTools({ db: { query } } as unknown as NousToolDeps).execute("space_db_query", { sql: "SELECT 1" }, call)).not.toMatchObject({ meta: { dbCode: "CONNECTION_DROPPED" } });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("DEV3D-016: runs no read when the reader role cannot be granted", async () => {
    const query = vi.fn().mockRejectedValue(Object.assign(new Error('role "space_nous_reader" does not exist'), { code: "42704" }));
    const pool = { connect: vi.fn().mockResolvedValue({ query, release: vi.fn() }) } as unknown as pg.Pool;
    await expect(createNousDb({ pool }).query({ sql: "SELECT 1" })).rejects.toThrow('space_db_query is unavailable: this API\'s database user cannot read as space_nous_reader (role "space_nous_reader" does not exist)');
    expect(query.mock.calls.map((call) => String(call[0]))).not.toContain("BEGIN READ ONLY");
  });

  it("shows rows as JSON lines, hides secret-named columns and says when more rows exist", () => {
    const text = nousDbRows(["id", "password_hash", "created_at"], [["u1", "argon2…", new Date("2026-10-24T00:00:00.000Z")], ["u2", null, null]], 1);
    expect(text).toBe('1 row (more exist: raise limit or narrow the query); columns: id, password_hash, created_at\n{"id":"u1","password_hash":"[hidden]","created_at":"2026-10-24T00:00:00.000Z"}');
  });

  it("ranks the nearest table names by shared name parts", () => {
    expect(nousDbNearestTables("nous_turns", ["panes", "nous_turn_facts", "nous_messages", "turn_log"])).toEqual(["nous_turn_facts", "turn_log", "nous_messages"]);
    expect(nousDbNearestTables("xyz", ["panes"])).toEqual([]);
    // R84 12/11: a shared generic prefix (space_) ranks below a shared rare part.
    expect(nousDbNearestTables("space_appointments", ["space_dots", "space_push_devices", "appointments", "space_agent_runs"])[0]).toBe("appointments");
    expect(NOUS_DB_TABLE_USE.space_appointments).toBe("appointments");
    expect(NOUS_DB_GUESSED_TABLES).toContain("no freelance_copilot_proposals (freelance_copilot_messages with kind 'PROPOSAL')");
    expect(NOUS_DB_GUESSED_TABLES).toContain("no nous_memories (Space Memory is files: space_memory_recall)");
    expect(nousDbNearestTables("cli_sessions", ["panes", "pane_agent_sessions", "pane_cli_sessions", "session_revocations"])[0]).toBe("pane_cli_sessions");
  });

  it("casts a json argument of a text function to text in the corrected query (R12-8)", () => {
    // 7 days to 29/10: 4 reads failed "function left(jsonb, integer) does not exist".
    expect(nousDbCastQuery("SELECT id, left(payload, 80) FROM nous_messages WHERE LEFT(meta->'a', 3) = 'x'", "function left(jsonb, integer) does not exist"))
      .toBe("SELECT id, left((payload)::text, 80) FROM nous_messages WHERE LEFT((meta->'a')::text, 3) = 'x'");
    expect(nousDbCastQuery("SELECT left(name, 'x') FROM notes", "function left(text, unknown) does not exist")).toBeNull();
    expect(nousDbCastQuery("SELECT 1", "function left(jsonb, integer) does not exist")).toBeNull();
    expect(nousDbCastQuery("SELECT jsonb_array_length(tags) FROM notes", "function jsonb_array_length(text[]) does not exist")).toBe("SELECT cardinality(tags) FROM notes");
  });

  it("reads a json number in a numeric function as a number, and casts a json operand of LIKE/ILIKE to text (R25)", () => {
    // 7 days to 1/11: "function avg(jsonb) does not exist" was answered with avg((cost_usd)::text), which fails too.
    expect(nousDbCastQuery("SELECT round(avg(cost_usd)::numeric, 2) FROM nous_turn_facts", "function avg(jsonb) does not exist"))
      .toBe("SELECT round(avg((to_jsonb(cost_usd)#>>'{}')::numeric)::numeric, 2) FROM nous_turn_facts");
    // 29-31/10, 3 reads: "operator does not exist: jsonb ~~* unknown", and PostgreSQL's position is the word ILIKE.
    const like = "SELECT id FROM nous_messages WHERE meta ILIKE '%mail%'";
    expect(nousDbTextCastQuery(like, "42883", like.indexOf("ILIKE")))
      .toBe("SELECT id FROM nous_messages WHERE (meta)::text ILIKE ('%mail%')::text");
  });

  it("takes each table's own synonym, casts operator and UNION mismatches to text, and marks a corrected read on its row (R13-1)", async () => {
    const columns = new Map([["pane_reports", ["id", "pane_id", "at", "status"]], ["nous_turn_facts", ["turn_id", "status", "started_at", "ended_at"]],
      ["space_gateway_api_keys", ["key_id", "name"]], ["nous_goals", ["id", "text", "status"]], ["job_applications", ["id", "company", "role"]]]);
    // R19-2: a goal's title is its text; a job application's is still its role.
    expect(nousDbCorrectedQuery("SELECT g.title FROM nous_goals g", "column g.title does not exist", undefined, columns)?.sql).toBe("SELECT g.text FROM nous_goals g");
    expect(nousDbCorrectedQuery("SELECT title FROM job_applications", 'column "title" does not exist', undefined, columns)?.sql).toBe("SELECT role FROM job_applications");
    // R20-2 (48 h to 30/10: title guessed on tables that have a name or subject; nous_followups.at and .fire_at, whose time is due_at).
    const more = new Map([["space_gateway_api_keys", ["key_id", "name"]], ["mail_copilot_reviews_x", ["id", "subject", "text"]], ["nous_followups", ["id", "note", "due_at", "created_at"]],
      ["task_items", ["id", "title", "next_run_at"]]]);
    expect(nousDbCorrectedQuery("SELECT title FROM space_gateway_api_keys", 'column "title" does not exist', undefined, more)?.sql).toBe("SELECT name FROM space_gateway_api_keys");
    expect(nousDbCorrectedQuery("SELECT title FROM mail_copilot_reviews_x", 'column "title" does not exist', undefined, more)?.sql).toBe("SELECT subject FROM mail_copilot_reviews_x");
    expect(nousDbCorrectedQuery("SELECT f.fire_at FROM nous_followups f", "column f.fire_at does not exist", undefined, more)?.sql).toBe("SELECT f.due_at FROM nous_followups f");
    expect(nousDbCorrectedQuery("SELECT at FROM nous_followups", 'column "at" does not exist', undefined, more)?.sql).toBe("SELECT due_at FROM nous_followups");
    expect(nousDbCorrectedQuery("SELECT fire_at FROM task_items", 'column "fire_at" does not exist', undefined, more)?.sql).toBe("SELECT next_run_at FROM task_items");
    // R74 (2026-11-05 REVIEW): a task's schedule is its recurrence.
    expect(nousDbCorrectedQuery("SELECT schedule FROM task_items", 'column "schedule" does not exist', undefined, new Map([["task_items", ["id", "recurrence", "next_run_at"]]]))?.sql)
      .toBe("SELECT recurrence FROM task_items");
    // Score 5/11: the guesses of 4/11 each read the column its table has.
    const guessed = new Map([["space_notifications", ["id", "title", "payload"]], ["audit_events", ["id", "action", "metadata"]],
      ["nous_score_snapshots", ["at", "score", "parts"]], ["job_applications", ["id", "status"]], ["cli_tasks", ["task_id", "created_at"]]]);
    for (const [sql, column, fixed] of [["SELECT metadata FROM space_notifications", "metadata", "SELECT payload FROM space_notifications"],
      ["SELECT detail FROM audit_events", "detail", "SELECT metadata FROM audit_events"], ["SELECT details FROM nous_score_snapshots", "details", "SELECT parts FROM nous_score_snapshots"],
      ["SELECT total FROM nous_score_snapshots", "total", "SELECT score FROM nous_score_snapshots"], ["SELECT stage FROM job_applications", "stage", "SELECT status FROM job_applications"],
      ["SELECT id FROM cli_tasks", "id", "SELECT task_id FROM cli_tasks"]]) {
      expect(nousDbCorrectedQuery(sql!, `column "${column}" does not exist`, undefined, guessed)?.sql).toBe(fixed);
    }
    // Two tables reading detail differently: no guess.
    expect(nousDbCorrectedQuery("SELECT detail FROM audit_events a JOIN space_notifications n ON n.id = a.target_id", 'column "detail" does not exist', undefined, guessed)).toBeNull();
    expect(nousDbCorrectedQuery("SELECT created_at FROM pane_reports", 'column "created_at" does not exist', undefined, columns)?.sql).toBe("SELECT at FROM pane_reports");
    expect(nousDbCorrectedQuery("SELECT f.created_at FROM nous_turn_facts f", "column f.created_at does not exist", undefined, columns)?.sql).toBe("SELECT f.started_at FROM nous_turn_facts f");
    expect(nousDbCorrectedQuery("SELECT id, name FROM space_gateway_api_keys", 'column "id" does not exist', undefined, columns)?.sql).toBe("SELECT key_id, name FROM space_gateway_api_keys");
    // Two tables, two different synonyms: no guess.
    expect(nousDbCorrectedQuery("SELECT created_at FROM pane_reports r JOIN nous_turn_facts f ON true", 'column "created_at" does not exist', undefined, columns)).toBeNull();
    const sql = "SELECT * FROM t WHERE t.meta->>'n' = 5";
    expect(nousDbTextCastQuery(sql, "42883", sql.indexOf("="))).toBe("SELECT * FROM t WHERE (t.meta->>'n')::text = (5)::text");
    // R84 12/11: a JSON operator on text casts the text to jsonb, never both sides to text (that failed again).
    const chain = "SELECT value->>'a'->>'b' FROM t";
    expect(nousDbTextCastQuery(chain, "42883", chain.lastIndexOf("->>"))).toBe("SELECT (value->>'a')::jsonb ->> 'b' FROM t");
    const column = "SELECT content ->> 'kind' FROM nous_notes WHERE id = 1";
    expect(nousDbTextCastQuery(column, "42883", column.indexOf("->>"))).toBe("SELECT (content)::jsonb ->> 'kind' FROM nous_notes WHERE id = 1");
    const union = "SELECT a, b FROM x UNION SELECT c, d FROM y";
    expect(nousDbTextCastQuery(union, "42804", union.indexOf("d FROM"))).toBe("SELECT a, (b)::text FROM x UNION SELECT c, (d)::text FROM y");
    expect(nousDbTextCastQuery(union, "42601", 3)).toBeNull();
    // 42804 is any type mismatch: a query with no UNION is not cast.
    expect(nousDbTextCastQuery(sql, "42804", sql.indexOf("5"))).toBeNull();
    // A CASE mismatch inside a UNION column: cast once, and the cast column failing again is not cast twice (no endless retries).
    const caseUnion = "SELECT CASE WHEN x THEN id ELSE name END FROM t UNION ALL SELECT 1 FROM u";
    const once = nousDbTextCastQuery(caseUnion, "42804", caseUnion.indexOf("name"));
    expect(once).toBe("SELECT (CASE WHEN x THEN id ELSE name END)::text FROM t UNION ALL SELECT (1)::text FROM u");
    expect(nousDbTextCastQuery(once!, "42804", once!.indexOf("name"))).toBeNull();
    // Daily Nous errors 30/11 (42846): an array cast to jsonb reads through to_jsonb(); PostgreSQL places the error at the ::.
    const tags = "SELECT id FROM nous_programs p WHERE p.tags::jsonb ? 'perks'";
    expect(nousDbTextCastQuery(tags, "42846", tags.indexOf("::"))).toBe("SELECT id FROM nous_programs p WHERE to_jsonb(p.tags) ? 'perks'");
    const call = "SELECT array_agg(tags) :: JSONB FROM nous_programs";
    expect(nousDbTextCastQuery(call, "42846", call.indexOf("::"))).toBe("SELECT to_jsonb(array_agg(tags)) FROM nous_programs");
    const integer = "SELECT id::integer FROM t";
    expect(nousDbTextCastQuery(integer, "42846", integer.indexOf("::"))).toBeNull();
    const tools = createNousTools({ db: { query: async (_args: unknown, heard: (value: { code: string; query: string }) => void) => { heard({ code: "42703", query: "SELECT at FROM pane_reports" }); return "Space database: characters 0-90 of 90 (end).\n\nCorrected and run: SELECT at FROM pane_reports\n(PostgreSQL first said: column \"created_at\" does not exist (code 42703))\n0 rows; columns: at"; } } } as unknown as NousToolDeps);
    expect(await tools.execute("space_db_query", { sql: "SELECT created_at FROM pane_reports" }, { owner: "user:operator", turnId: "nous_turn:d", callId: "toolu_d", traceId: "trace:d" }))
      .toMatchObject({ ok: true, display: "Read the database (corrected query)", meta: { dbCorrected: { code: "42703", query: "SELECT at FROM pane_reports" } } });
  });

  it("corrects the one wrong column PostgreSQL reported when exactly one real column fits (R10-9)", () => {
    const columns = new Map([["pane_cli_sessions", ["session_id", "pane_id", "started_at", "updated_at", "ended_at"]], ["panes", ["id", "room_id", "is_closed"]],
      ["security_copilot_events", ["id", "type", "status"]], ["job_applications", ["id", "company", "role", "status"]]]);
    // 28/10: s.created_at and s.id on pane_cli_sessions, kind on *_copilot_events, title on job_applications.
    expect(nousDbCorrectedQuery("SELECT s.created_at, p.id FROM pane_cli_sessions s JOIN panes p ON p.id = s.pane_id", "column s.created_at does not exist", undefined, columns))
      .toEqual({ from: "s.created_at", to: "s.started_at", sql: "SELECT s.started_at, p.id FROM pane_cli_sessions s JOIN panes p ON p.id = s.pane_id" });
    expect(nousDbCorrectedQuery("SELECT s.id FROM pane_cli_sessions s", "column s.id does not exist", undefined, columns)?.sql).toBe("SELECT s.session_id FROM pane_cli_sessions s");
    expect(nousDbCorrectedQuery("SELECT kind, count(*) FROM security_copilot_events GROUP BY kind", 'column "kind" does not exist', undefined, columns)?.sql)
      .toBe("SELECT type, count(*) FROM security_copilot_events GROUP BY type");
    expect(nousDbCorrectedQuery("SELECT title FROM job_applications", 'column "title" does not exist', undefined, columns)?.to).toBe("role");
    // PostgreSQL's own hint wins; nothing fits: no guess.
    expect(nousDbCorrectedQuery("SELECT bodyy FROM notes", 'column "bodyy" does not exist', 'Perhaps you meant to reference the column "notes.body".', new Map([["notes", ["id", "body"]]]))?.sql)
      .toBe("SELECT body FROM notes");
    expect(nousDbCorrectedQuery("SELECT p.closed FROM panes p", "column p.closed does not exist", undefined, columns)?.to).toBe("p.is_closed");
    expect(nousDbCorrectedQuery("SELECT p.colour FROM panes p", "column p.colour does not exist", undefined, columns)).toBeNull();
    // 31/10 REVIEW: a plan's status, a pane's name, a turn's estimated cost.
    const more = new Map([["clipboard_items", ["id", "title", "execution_status"]], ["panes", ["id", "pane_name", "title"]], ["nous_turn_facts", ["turn_id", "cost_usd"]]]);
    expect(nousDbCorrectedQuery("SELECT c.status FROM clipboard_items c", "column c.status does not exist", undefined, more)?.sql).toBe("SELECT c.execution_status FROM clipboard_items c");
    expect(nousDbCorrectedQuery("SELECT name FROM panes", 'column "name" does not exist', undefined, more)?.to).toBe("pane_name");
    expect(nousDbCorrectedQuery("SELECT sum(estimated_cost_usd) FROM nous_turn_facts", 'column "estimated_cost_usd" does not exist', undefined, more)?.to).toBe("cost_usd");
    expect(nousToolDefinitions({ copilots: false }).find((tool) => tool.name === "space_db_query")?.description).toContain("no nous_held_texts (space_control_records with kind 'nous_held'), no vault_audit_events (vault_audit)");
    // 2026-11-02 REVIEW (22023 jsonb_array_elements on nous_turn_facts.tools, 42P01 job_copilot_events): both named in the description.
    const description = nousToolDefinitions({ copilots: false }).find((tool) => tool.name === "space_db_query")?.description;
    expect(description).toContain("its tools is an object {tool: {calls, failed, refused}} (jsonb_each, not jsonb_array_elements)");
    expect(description).toContain("no job_copilot_events (job_apply_events: type, message, payload)");
    // R55/R59 (2026-11-04 REVIEW, 42P01): the four tables guessed in 7 days, each with where its rows are.
    expect(description).toContain("no nous_request_done (space_notifications with kind 'REQUEST_DONE'");
    expect(description).toContain("no marketing_posts (marketing_copilot_posts)");
    expect(description).toContain("no space_control_schedules (space_control_records with kind 'schedule')");
    expect(description).toContain("no pane_prompt_queue (space_control_records with kind 'schedule' and value->>'condition' = 'AFTER_TURN'");
    // R74 (2026-11-05 REVIEW: tasks guessed twice on 4/11): Space tasks are task_items.
    expect(description).toContain("no tasks (task_items)");
    expect(description).toContain("nous_notes with key LIKE 'request-done:open:%' for open requests");
    expect(description).toContain("space_request_done reads and closes the open operator requests");
  });

  it("R25-1 (7 days to 1/11, 42703 the top class): PostgreSQL's hint for another alias never overrides the synonyms; payload and status by table", () => {
    const columns = new Map([["pane_cli_sessions", ["session_id", "pane_id", "started_at"]], ["panes", ["id", "room_id", "status", "created_at"]], ["rooms", ["id"]],
      ["nous_pane_closeouts", ["pane_id", "state", "closed_at"]], ["space_gateway_accounts", ["account_id", "provider", "created_at"]],
      ["space_gateway_request_logs", ["id", "account_id", "requested_at"]], ["space_control_records", ["kind", "record_key", "value", "updated_at"]]]);
    // The hints PostgreSQL gave on stable for these joins.
    expect(nousDbCorrectedQuery("SELECT s.created_at FROM pane_cli_sessions s JOIN panes p ON p.id = s.pane_id", "column s.created_at does not exist",
      'Perhaps you meant to reference the column "p.created_at".', columns)?.sql).toBe("SELECT s.started_at FROM pane_cli_sessions s JOIN panes p ON p.id = s.pane_id");
    expect(nousDbCorrectedQuery("SELECT s.id FROM pane_cli_sessions s JOIN panes p ON p.id = s.pane_id JOIN rooms r ON r.id = p.room_id", "column s.id does not exist",
      'Perhaps you meant to reference the column "p.id" or the column "r.id".', columns)?.to).toBe("s.session_id");
    expect(nousDbCorrectedQuery("SELECT c.status FROM nous_pane_closeouts c JOIN panes p ON p.id = c.pane_id", "column c.status does not exist",
      'Perhaps you meant to reference the column "p.status".', columns)?.to).toBe("c.state");
    expect(nousDbCorrectedQuery("SELECT l.created_at FROM space_gateway_request_logs l JOIN space_gateway_accounts a ON a.account_id = l.account_id", "column l.created_at does not exist",
      'Perhaps you meant to reference the column "a.created_at".', columns)?.to).toBe("l.requested_at");
    // 1/11 02:30: a.kind with the hint "l.id" became a.id, another column; nothing fits, so no guess.
    expect(nousDbCorrectedQuery("SELECT a.kind FROM space_gateway_accounts a JOIN space_gateway_request_logs l ON l.account_id = a.account_id", "column a.kind does not exist",
      'Perhaps you meant to reference the column "l.id".', columns)).toBeNull();
    // A hint for the same reference still wins.
    expect(nousDbCorrectedQuery("SELECT p.statuss FROM panes p", "column p.statuss does not exist", 'Perhaps you meant to reference the column "p.status".', columns)?.to).toBe("p.status");
    expect(nousDbCorrectedQuery("SELECT payload FROM space_control_records WHERE kind = 'nous_held'", 'column "payload" does not exist', undefined, columns)?.sql)
      .toBe("SELECT value FROM space_control_records WHERE kind = 'nous_held'");
  });

  it("R40-1 (48 h to 2/11: the 42703 guesses still failing on stable): payload on audit_events, text on posts and events, status inside a record's value", () => {
    const columns = new Map([["audit_events", ["id", "action", "metadata", "created_at"]], ["marketing_copilot_posts", ["id", "title", "body", "status"]],
      ["job_apply_events", ["id", "type", "message", "payload"]], ["space_control_records", ["kind", "record_key", "value", "updated_at"]]]);
    expect(nousDbCorrectedQuery("SELECT action, payload FROM audit_events", 'column "payload" does not exist', undefined, columns)?.to).toBe("metadata");
    expect(nousDbCorrectedQuery("SELECT id, text FROM marketing_copilot_posts", 'column "text" does not exist', undefined, columns)?.to).toBe("body");
    expect(nousDbCorrectedQuery("SELECT text FROM job_apply_events", 'column "text" does not exist', undefined, columns)?.to).toBe("message");
    expect(nousDbCorrectedQuery("SELECT record_key, status FROM space_control_records WHERE status = 'FAILED'", 'column "status" does not exist', undefined, columns)?.sql)
      .toBe("SELECT record_key, (value->>'status') FROM space_control_records WHERE (value->>'status') = 'FAILED'");
    // R46 (2026-11-03 REVIEW: 42703 on platform): the Freelance and Marketing copilots keep a lead's, post's or rule's platform as channel.
    const copilots = new Map([["freelance_copilot_leads", ["id", "channel", "status"]], ["marketing_copilot_posts", ["id", "channel", "status"]]]);
    expect(nousDbCorrectedQuery("SELECT platform, count(*) FROM freelance_copilot_leads GROUP BY platform", 'column "platform" does not exist', undefined, copilots)?.sql)
      .toBe("SELECT channel, count(*) FROM freelance_copilot_leads GROUP BY channel");
    expect(nousDbCorrectedQuery("SELECT p.platform FROM marketing_copilot_posts p", "column p.platform does not exist", undefined, copilots)?.to).toBe("p.channel");
  });

  it("R21-1 (24 h to 1/11, 42703 ×15): record_key, shared_at and event by table, an Agent File's name and folder in its metadata, and never a quoted word", () => {
    const columns = new Map([["space_control_records", ["kind", "actor_id", "record_key", "room_id", "value", "updated_at"]], ["nous_file_shares", ["id", "artifact_id", "shared_at"]],
      ["vault_audit", ["id", "event", "created_at"]], ["artifacts", ["id", "room_id", "kind", "metadata", "created_at"]]]);
    expect(nousDbCorrectedQuery("SELECT id, kind FROM space_control_records WHERE kind = 'nous_held'", 'column "id" does not exist', undefined, columns)?.sql)
      .toBe("SELECT record_key, kind FROM space_control_records WHERE kind = 'nous_held'");
    expect(nousDbCorrectedQuery("SELECT created_at FROM nous_file_shares", 'column "created_at" does not exist', undefined, columns)?.to).toBe("shared_at");
    expect(nousDbCorrectedQuery("SELECT action FROM vault_audit", 'column "action" does not exist', undefined, columns)?.to).toBe("(event->>'action')");
    expect(nousDbCorrectedQuery("SELECT id, title FROM artifacts WHERE metadata->>'name' IS NULL ORDER BY title", 'column "title" does not exist', undefined, columns)?.sql)
      .toBe("SELECT id, (metadata->>'originalFilename') FROM artifacts WHERE metadata->>'name' IS NULL ORDER BY (metadata->>'originalFilename')");
    expect(nousDbCorrectedQuery("SELECT a.collection FROM artifacts a", "column a.collection does not exist", undefined, columns)?.sql).toBe("SELECT (a.metadata->>'folder') FROM artifacts a");
    // A table that keeps no such metadata gets no path.
    expect(nousDbCorrectedQuery("SELECT collection FROM vault_audit", 'column "collection" does not exist', undefined, columns)).toBeNull();
    const description = nousToolDefinitions({ copilots: false }).find((tool) => tool.name === "space_db_query")?.description;
    expect(description).toContain("artifacts has no title, name or collection (an Agent File's name is metadata->>'originalFilename', its folder metadata->>'folder')");
    expect(description).toContain("space_control_records has record_key and updated_at (no id, created_at)");
    expect(description).toContain("nous_turn_facts has turn_id and cost_usd (no id, estimated_cost_usd)");
    expect(description).toContain("space_gateway_api_keys has key_id (no id)");
    // R70 (28/10-4/11, guesses Space corrected): the ledger's and goal events' at ×10, space_control_records payload ×5, job_apply_events status ×3.
    expect(description).toContain("nous_decision_ledger and nous_goal_events have at, nous_turn_facts started_at (no created_at)");
    expect(description).toContain("its item in value (no payload)");
  });

  it("R50 (7 d to 3/11: 33 of 126 failed reads still failing on the current code): ambiguous columns, three guessed names and table ties", () => {
    // 42702 ×7: Nous means the table it reads, the first in FROM/JOIN order that has the column; never inside a subquery or a string.
    expect(nousDbQualifiedQuery("SELECT at, status, summary FROM pane_reports pr JOIN panes p ON p.id=pr.pane_id WHERE p.pane_name='Andy' AND status <> 'status' ORDER BY at DESC", "status", "pr"))
      .toBe("SELECT at, pr.status, summary FROM pane_reports pr JOIN panes p ON p.id=pr.pane_id WHERE p.pane_name='Andy' AND pr.status <> 'status' ORDER BY at DESC");
    expect(nousDbQualifiedQuery("SELECT p.id AS id FROM panes p JOIN rooms r ON r.id = p.room_id", "id", "p")).toBeNull();
    expect(nousDbQualifiedQuery("SELECT id, body FROM space_notifications n, LATERAL (SELECT n.body) b", "body", "n")).toBeNull();
    // 42703: the guesses with a real counterpart (status in a job event's payload, a pane check's time, a key's id).
    const columns = new Map([["job_apply_events", ["id", "type", "message", "payload", "created_at"]], ["nous_pane_checks", ["owner_user_id", "pane_id", "checked_at", "verdict", "next_check_at"]],
      ["space_gateway_api_keys", ["key_id", "name", "key_prefix"]], ["space_gateway_request_logs", ["id", "api_key_id", "requested_at"]]]);
    expect(nousDbCorrectedQuery("SELECT type, status, message FROM job_apply_events WHERE status ILIKE '%OPEN%'", 'column "status" does not exist', undefined, columns)?.sql)
      .toBe("SELECT type, (payload->>'status'), message FROM job_apply_events WHERE (payload->>'status') ILIKE '%OPEN%'");
    expect(nousDbCorrectedQuery("SELECT c.* FROM nous_pane_checks c ORDER BY c.pane_id, c.created_at DESC", "column c.created_at does not exist", undefined, columns)?.to).toBe("c.checked_at");
    expect(nousDbCorrectedQuery("SELECT k.name FROM space_gateway_request_logs l LEFT JOIN space_gateway_api_keys k ON k.api_key_id=l.api_key_id", "column k.api_key_id does not exist", undefined, columns)?.sql)
      .toBe("SELECT k.name FROM space_gateway_request_logs l LEFT JOIN space_gateway_api_keys k ON k.key_id=l.api_key_id");
    // 42P01: a tie goes to the one table sharing the missing name's first part; a tie it does not break stays unswapped.
    expect(nousDbNearestTables("vault_audit_events", ["audit_events", "vault_audit", "vault_handoff_keys"], 2, true)).toEqual(["vault_audit"]);
    expect(nousDbNearestTables("job_copilot_events", ["mail_copilot_events", "job_apply_events", "security_copilot_events", "job_applications"], 2, true)).toEqual(["job_apply_events"]);
    expect(nousDbNearestTables("mail_copilot_reviews", ["mail_copilot_actions", "mail_copilot_events", "ab"], 2, true)).toHaveLength(2);
  });

  it("R50-1/R50-2 (48 h to 3/11): a record's JSON called data, and a trailing no-op SELECT 1", () => {
    const columns = new Map([["space_control_records", ["kind", "record_key", "value", "updated_at"]], ["job_apply_events", ["id", "type", "payload"]]]);
    expect(nousDbCorrectedQuery("SELECT r.record_key, r.data->>'text' FROM space_control_records r", "column r.data does not exist", undefined, columns)?.sql)
      .toBe("SELECT r.record_key, r.value->>'text' FROM space_control_records r");
    expect(nousDbCorrectedQuery("SELECT data FROM job_apply_events", 'column "data" does not exist', undefined, columns)?.to).toBe("payload");
    for (const sql of ["SELECT id,name FROM rooms WHERE archived_at IS NULL; SELECT 1", "SELECT id,name FROM rooms WHERE archived_at IS NULL;\nselect 1;"]) {
      expect(nousDbStatement({ sql }).text, sql).toBe("SELECT * FROM (\nSELECT id,name FROM rooms WHERE archived_at IS NULL\n) AS nous_query LIMIT 101");
    }
    expect(nousDbStatement({ sql: "SELECT 1" }).text).toContain("SELECT 1\n) AS nous_query");
    expect(() => nousDbStatement({ sql: "SELECT 1; SELECT 12" })).toThrow("one statement per call"); // R59: refused before PostgreSQL
  });

  it("R66 (3/11 23:43 UTC, after R60): a decision's result is its outcome", () => {
    const columns = new Map([["nous_decisions", ["id", "title", "status", "answer", "outcome", "created_at"]]]);
    expect(nousDbCorrectedQuery("SELECT id, left(coalesce(result::text,''),300) r FROM nous_decisions WHERE id = 'nous_decision:a'", 'column "result" does not exist', undefined, columns)?.sql)
      .toBe("SELECT id, left(coalesce(outcome::text,''),300) r FROM nous_decisions WHERE id = 'nous_decision:a'");
  });

  it("R52-1 (3/11 17:11 UTC): a table's own <name>_id is its id, never a column of another table", () => {
    const columns = new Map([["panes", ["id", "room_id", "pane_name", "provider_id"]], ["nous_decisions", ["id", "status"]], ["rooms", ["id", "name"]]]);
    expect(nousDbCorrectedQuery("SELECT c.pane_id, c.pane_name FROM panes c", "column c.pane_id does not exist", undefined, columns)?.sql).toBe("SELECT c.id, c.pane_name FROM panes c");
    expect(nousDbCorrectedQuery("SELECT decision_id FROM nous_decisions", 'column "decision_id" does not exist', undefined, columns)?.to).toBe("id");
    expect(nousDbCorrectedQuery("SELECT r.pane_id FROM rooms r", "column r.pane_id does not exist", undefined, columns)).toBeNull();
  });

  it("keeps a failed read's PostgreSQL code and guessed name on its tool row, and the REVIEW counts them by code (R11-2 (5))", async () => {
    // Φ1.1 8: db.ts puts the code and the guessed name on the error; an error without them is "other", whatever its words.
    expect(nousDbFailureMeta(dbError("Postgres: column s.created_at does not exist (code 42703)", "42703", "s.created_at"))).toEqual({ dbCode: "42703", dbGuess: "s.created_at" });
    expect(nousDbFailureMeta(dbError('Postgres: relation "cli_sessions" does not exist (code 42P01)', "42P01", "cli_sessions"))).toEqual({ dbCode: "42P01", dbGuess: "cli_sessions" });
    expect(nousDbFailureMeta(new Error('Postgres: column reference "status" is ambiguous (code 42702)'))).toEqual({ dbCode: "other" });
    expect(nousDbFailureMeta("Only one statement per call.")).toEqual({ dbCode: "other" });
    const tools = createNousTools({ db: { query: async () => { throw dbError('Postgres: column "kind" does not exist (code 42703)', "42703", "kind"); } } } as unknown as NousToolDeps);
    expect(await tools.execute("space_db_query", { sql: "SELECT kind FROM security_copilot_events" }, { owner: "user:operator", turnId: "t", callId: "c", traceId: "x" }))
      .toMatchObject({ ok: false, display: "Reading the database failed", meta: { dbCode: "42703", dbGuess: "kind" } });
    // Daily Nous errors 14/11 (18:06 42702, 20:16 21000): the answer says the forms to use, so these are refusals too; a timeout too (slice 19 r2).
    for (const [error, code, refused] of [['Postgres: column reference "status" is ambiguous (code 42702)', "42702", true], ["Postgres: more than one row returned by a subquery used as an expression (code 21000)", "21000", true], ["Postgres: canceling statement due to statement timeout (code 57014)", "57014", true], ['Postgres: invalid input syntax for type timestamp with time zone: "2026-11-16 04:3x" (code 22007)', "22007", true], ["Postgres: ORDER BY position 2 is not in select list (code 42P10)", "42P10", true]] as const) {
      const failing = createNousTools({ db: { query: async () => { throw dbError(error, code); } } } as unknown as NousToolDeps);
      expect((await failing.execute("space_db_query", { sql: "SELECT 1" }, { owner: "user:operator", turnId: "t", callId: "c", traceId: "x" })).refused).toBe(refused);
    }
    expect(dbFailureLines([{ dbCode: "42703", dbGuess: "kind" }, { dbCode: "42703", dbGuess: "kind" }, { dbCode: "42703", dbGuess: "s.id" }, { dbCode: "42P01", dbGuess: "cli_sessions" }]))
      .toEqual(["- 42703 (wrong column): 3; guessed: kind ×2, s.id", "- 42P01 (no such table): 1; guessed: cli_sessions"]);
    expect(dbFailureLines([])).toEqual(["- No database read failed."]);
  });

  it("records a code on every failed read, and names a syntax error's token and the query around it (R17-3)", async () => {
    // 48 h to 30/10: ~25 failed reads carried no meta.dbCode; 42601 was the second code.
    expect(nousDbFailureMeta(thrown(() => nousDbStatement({ sql: "DELETE FROM panes" })))).toEqual({ dbCode: "REFUSED" });
    expect(nousDbFailureMeta(thrown(() => nousDbStatement({ sql: "SELECT pg_terminate_backend(42)" })))).toEqual({ dbCode: "REFUSED" });
    const tools = createNousTools({ db: { query: async () => "" } } as unknown as NousToolDeps);
    expect(await tools.execute("space_db_query", { limit: 5 }, { owner: "user:operator", turnId: "t", callId: "c", traceId: "x" })).toMatchObject({ ok: false, meta: { dbCode: "REFUSED" } });
    // R20-2: a read with no database here carries a code too (UNAVAILABLE).
    const at = { owner: "user:operator", turnId: "t", callId: "c", traceId: "x" };
    expect(await createNousTools({} as NousToolDeps).execute("space_db_query", { sql: "SELECT 1" }, at)).toMatchObject({ ok: false, meta: { dbCode: "UNAVAILABLE" } });
    const { text } = nousDbStatement({ sql: "SELECT id FROM notes ORDER id" });
    expect(nousDbSyntaxLine(text, text.indexOf("id\n"), "id")).toBe('Syntax error at "id", character 28 of your query: SELECT id FROM notes ORDER ⟪here⟫id');
    expect(nousDbSyntaxLine(text, text.length - 3, null)).toBe("Syntax error at the end of your query: …SELECT id FROM notes ORDER id");
    const two = "SELECT * FROM (\nSELECT 1; SELECT 2\n) AS nous_query LIMIT 101"; // R59 refuses it first; PostgreSQL's answer stays a fallback
    expect(nousDbSyntaxLine(two, two.indexOf(";"), ";")).toMatch(/at ";", character 9 of your query: SELECT 1⟪here⟫; SELECT 2 One statement per call: send each statement as its own space_db_query\.$/);
    // queue.md 3/11: a keyword as a bare select-list alias ("created_at at") says to write AS "at"; ORDER id above stays without it.
    const alias = nousDbStatement({ sql: "SELECT id, max(created_at) at FROM notes GROUP BY id" }).text;
    expect(nousDbSyntaxLine(alias, alias.indexOf(" at ") + 1, "at")).toMatch(/⟪here⟫at FROM notes.* "at" is an SQL keyword: as a column alias write AS "at"\.$/);
    expect(nousDbSyntaxLine(text, text.indexOf("id\n"), "id")).not.toContain("SQL keyword");
  });

  it("lists real columns for the tool description, whole tables only, within the budget", () => {
    const tables = [{ table_name: "panes", columns: "id, is_closed" }, { table_name: "rooms", columns: "id, name" }];
    expect(nousDbColumnsText(tables)).toBe("Real columns (use these names; other tables: information_schema.columns): panes(id, is_closed); rooms(id, name);");
    expect(nousDbColumnsText(tables, 100)).not.toContain("rooms(");
    expect(nousDbColumnsText([])).toBe("");
  });

  it("answers the column list without it when the pool stalls (Response time 23/11: tools/list waited 8 min)", async () => {
    let calls = 0;
    const pool = { query: () => { calls += 1; return new Promise(() => {}); } } as unknown as pg.Pool;
    const db = createNousDb({ pool, columnsWaitMs: 20 });
    await expect(db.columns()).resolves.toBe("");
    await expect(db.columns()).resolves.toBe("");
    expect(calls).toBe(1);
  });
});

const unavailable = disposablePostgresUnavailableReason();
/** A read's error as db.ts throws it: its PostgreSQL code and guessed name on the error (Φ1.1 8). */
const dbError = (message: string, dbCode?: string, dbGuess?: string) => Object.assign(new Error(message), dbCode ? { dbCode } : {}, dbGuess ? { dbGuess } : {});
const thrown = (run: () => unknown): unknown => { try { run(); } catch (error) { return error; } return null; };
describe.skipIf(unavailable !== null)(`space_db_query on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;

  beforeAll(async () => {
    server = await startDisposablePostgres("nous-db");
    await server.createDatabase("space_nous_db");
    pool = server.pool("space_nous_db", 2);
    // DEV3D-016: the reader role, twice (a promote may run it again; the role is cluster-wide).
    const reader = (await loadMigrations()).find((migration) => migration.id.startsWith("0356_"))!;
    for (let run = 0; run < 2; run += 1) await pool.query(reader.sql);
    await pool.query("CREATE TABLE notes(id int, body text); CREATE TABLE note_tags(note_id int, tag text); INSERT INTO notes VALUES (1, 'one'), (2, 'two'), (3, 'three')");
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); }, 120_000);

  it("reads, and never writes: a write inside a read, a second statement and a commit all fail", async () => {
    const db = createNousDb({ pool });
    expect(await db.query({ sql: "SELECT id, body FROM notes ORDER BY id", limit: 2 })).toContain('2 rows (more exist');
    await expect(db.query({ sql: "WITH gone AS (DELETE FROM notes RETURNING id) SELECT * FROM gone" })).rejects.toThrow("Postgres:");
    await expect(db.query({ sql: "SELECT 1; DELETE FROM notes" })).rejects.toThrow("one statement per call");
    await expect(db.query({ sql: "SELECT 1) AS x; COMMIT; DELETE FROM notes; SELECT (1" })).rejects.toThrow("one statement per call");
    expect((await pool.query("SELECT count(*)::int AS n FROM notes")).rows[0].n).toBe(3);
  });

  it("DEV3D-016: reads as space_nous_reader, so a whole row or an alias of a secret column fails closed and a normal read still works", async () => {
    await pool.query("CREATE TABLE accounts(id int, email text, password_hash text); INSERT INTO accounts VALUES (1, 'a@example.test', 'hash-SECRET')");
    const db = createNousDb({ pool });
    for (const sql of ["SELECT to_jsonb(t) AS row FROM accounts t", "SELECT t::text AS row FROM accounts t", "SELECT password_hash AS plain FROM accounts", "SELECT * FROM accounts"]) {
      const answer = await db.query({ sql }).catch((error: Error) => error.message);
      expect(answer).toContain("(code 42501)");
      expect(answer).toContain("Readable columns of accounts: id, email");
      expect(answer).not.toContain("hash-SECRET");
    }
    expect(await db.query({ sql: "SELECT id, email FROM accounts" })).toContain('{"id":1,"email":"a@example.test"}');
    expect(await db.query({ sql: "SELECT to_jsonb(n) AS row FROM notes n WHERE id = 1" })).toContain('\\"body\\":\\"one\\"');
    expect(await db.query({ sql: "SELECT current_user AS who" })).toContain('"who":"space_nous_reader"');
    // A table made after the first sync is granted on its first denied read.
    await pool.query("CREATE TABLE late_notes(id int); INSERT INTO late_notes VALUES (7)");
    expect(await db.query({ sql: "SELECT id FROM late_notes" })).toContain('{"id":7}');
  });

  it("joins mail opens to their mail by the public pixel token, which still prints as [hidden] (42501 23/11 00:03Z)", async () => {
    await pool.query(`CREATE TABLE mail_open_messages(token text, subject text); CREATE TABLE mail_open_hits(token text, kind text);
      INSERT INTO mail_open_messages VALUES ('tok-PIXEL', 'Hello'); INSERT INTO mail_open_hits VALUES ('tok-PIXEL', 'OPEN'), ('tok-PIXEL', 'CLICK')`);
    const db = createNousDb({ pool });
    expect(await db.query({ sql: "SELECT m.subject, count(*)::int AS hits FROM mail_open_messages m JOIN mail_open_hits h ON h.token = m.token GROUP BY m.subject" }))
      .toContain('{"subject":"Hello","hits":2}');
    const whole = await db.query({ sql: "SELECT * FROM mail_open_messages" });
    expect(whole).toContain('"token":"[hidden]"');
    expect(whole).not.toContain("tok-PIXEL");
  });

  it("K1 M4: reads a row-level-secured table as tenant:local, every row of a single-user install and no other tenant's", async () => {
    const tenant = "tenant_id = current_setting('space.tenant_id', true)";
    await pool.query(`CREATE TABLE tenant_notes(id int, tenant_id text); INSERT INTO tenant_notes VALUES (1, 'tenant:local'), (2, 'tenant:other');
      ALTER TABLE tenant_notes ENABLE ROW LEVEL SECURITY; CREATE POLICY tenant_isolation ON tenant_notes USING (${tenant}) WITH CHECK (${tenant})`);
    const answer = await createNousDb({ pool }).query({ sql: "SELECT id FROM tenant_notes ORDER BY id" });
    expect(answer).toContain('{"id":1}');
    expect(answer).not.toContain('{"id":2}');
  });

  it("answers a statement timeout with the plan's per-row whole-table read (reproduced 8/11 06:08 shape, 57014)", async () => {
    await pool.query(`CREATE TABLE big_messages(id text, kind text, meta jsonb, created_at timestamptz DEFAULT now());
      INSERT INTO big_messages SELECT 'm' || g, CASE WHEN g % 50 = 0 THEN 'OPERATOR' ELSE 'TOOL' END, jsonb_build_object('result', repeat('x', 200) || g) FROM generate_series(1, 40000) g;
      ANALYZE big_messages`);
    const db = createNousDb({ pool, timeoutMs: 150 });
    const slow = await db.query({ sql: "SELECT m.id, EXISTS (SELECT 1 FROM big_messages r WHERE r.kind = 'TOOL' AND r.meta::text ILIKE '%' || m.id || '%') AS has_receipt FROM big_messages m WHERE m.kind = 'OPERATOR' ORDER BY m.created_at DESC" })
      .catch((error: Error) => error.message);
    expect(slow).toContain("statement timeout (code 57014)");
    expect(slow).toContain("The read ran past 0.15 s");
    // Slice 19 (57014 ×5 in the Score): the refusal names a LIMIT and a time bound.
    expect(slow).toMatch(/add a LIMIT .*created_at > now\(\)|created_at > now\(\).*add a LIMIT/);
    expect(slow).toMatch(/SubPlan \d \(a subquery in SELECT or WHERE\) reads all of big_messages \(≈40,000 rows\) once for each of ≈\d/);
    expect(slow).toContain("join it in FROM");
    // The plan ran on the same destroyed connection: the next read still answers.
    expect(await db.query({ sql: "SELECT count(*) AS n FROM notes" })).toContain('"n":"3"');
  }, 30_000);

  it("runs a read once more when it timed out waiting with no slow plan (slice 12, 57014 on a lock)", async () => {
    const holder = await pool.connect();
    await holder.query("BEGIN; LOCK TABLE notes IN ACCESS EXCLUSIVE MODE");
    const release = setTimeout(() => void holder.query("COMMIT").finally(() => holder.release()), 400);
    const answer = await createNousDb({ pool, timeoutMs: 150 }).query({ sql: "SELECT count(*) AS n FROM notes" });
    clearTimeout(release);
    expect(answer).toContain("run once more it answered");
    expect(answer).toContain('"n":"3"');
  }, 30_000);

  it("says what was wrong: message, code and hint, the table's real columns or the nearest table names", async () => {
    const db = createNousDb({ pool });
    const column = await db.query({ sql: "SELECT n.title FROM public.notes n JOIN note_tags t ON t.note_id = n.id" }).catch((error: Error) => error.message);
    expect(column).toContain('Postgres: column n.title does not exist (code 42703)');
    expect(column).toContain("Columns of notes: id, body");
    expect(column).toContain("Columns of note_tags: note_id, tag");
    // Goal 401b115b (9/11: metadata ×3): a table after a comma in FROM is named too.
    const listed = await db.query({ sql: "SELECT t.metadata FROM notes n, note_tags t WHERE t.note_id = n.id" }).catch((error: Error) => error.message);
    expect(listed).toContain("Columns of note_tags: note_id, tag");
    const table = await db.query({ sql: "SELECT * FROM note" }).catch((error: Error) => error.message);
    expect(table).toContain('relation "note" does not exist (code 42P01)');
    expect(table).toContain("Nearest tables: notes, note_tags");
    // Daily Nous errors 14/11 (20:16 21000): a many-row subquery names IN, = ANY, LIMIT 1 and the aggregates.
    expect(await db.query({ sql: "SELECT (SELECT id FROM notes) AS one" }).catch((error: Error) => error.message)).toContain("compare with IN (SELECT ...) or = ANY(ARRAY(SELECT ...))");
    // Queue 18/12 REVIEW (42P10): ORDER BY past the select list says to add the column or order by an alias.
    expect(await db.query({ sql: "SELECT id FROM notes ORDER BY 2" }).catch((error: Error) => error.message)).toContain("add that column to the select list");
    expect(await db.query({ sql: "SELECT DISTINCT id FROM notes ORDER BY body" }).catch((error: Error) => error.message)).toContain("order by an alias the select list defines");
    // R36-b (1/11 20:32 UTC): a memory table that does not exist names space_memory_recall.
    expect(await db.query({ sql: "SELECT * FROM space_memory" }).catch((error: Error) => error.message)).toContain("Space Memory is files, not a table: read it with space_memory_recall");
    expect(table).not.toContain("space_memory_recall");
    // R10-9, R13-1: when one column fits, the corrected query is run once and its rows answer, under what was corrected.
    const hinted = await db.query({ sql: "SELECT bodyy FROM notes ORDER BY 1" });
    expect(hinted).toContain('Corrected and run: SELECT body FROM notes ORDER BY 1\n(PostgreSQL first said: column "bodyy" does not exist (code 42703))\n3 rows; columns: body');
    expect(column).not.toContain("Corrected query");
    // R12-8, R13-1: a text function on a json column, an operator or a UNION over two types: cast to text and run.
    await pool.query("CREATE TABLE IF NOT EXISTS note_meta(id int, meta jsonb); INSERT INTO note_meta VALUES (1, '{\"a\": 1}')");
    expect(await db.query({ sql: "SELECT left(meta, 20) FROM note_meta" })).toContain("Corrected and run: SELECT left((meta)::text, 20) FROM note_meta");
    expect(await db.query({ sql: "SELECT n.id FROM notes n JOIN note_tags t ON n.id = t.tag" })).toContain("Corrected and run: SELECT n.id FROM notes n JOIN note_tags t ON (n.id)::text = (t.tag)::text");
    const union = await db.query({ sql: "SELECT id, body AS what FROM notes UNION ALL SELECT id, meta AS what FROM note_meta" });
    expect(union).toContain("Corrected and run: SELECT id, (body)::text AS what FROM notes UNION ALL SELECT id, (meta)::text AS what FROM note_meta");
    expect(union).toContain("(code 42804)");
    // R25: avg over a json number and ILIKE on jsonb are corrected and run.
    await pool.query(`INSERT INTO note_meta VALUES (2, '0.5'), (3, '"1.5"')`);
    expect(await db.query({ sql: "SELECT avg(meta) FROM note_meta WHERE id > 1" })).toContain("Corrected and run: SELECT avg((to_jsonb(meta)#>>'{}')::numeric) FROM note_meta WHERE id > 1");
    expect(await db.query({ sql: "SELECT id FROM note_meta WHERE meta ILIKE '%a%'" })).toContain("Corrected and run: SELECT id FROM note_meta WHERE (meta)::text ILIKE ('%a%')::text");
    // A synonym the table has (created_at → at).
    await pool.query("CREATE TABLE IF NOT EXISTS note_events(id int, at timestamptz)");
    const heard = vi.fn();
    expect(await db.query({ sql: "SELECT created_at FROM note_events" }, heard)).toContain("Corrected and run: SELECT at FROM note_events");
    expect(heard).toHaveBeenCalledWith({ code: "42703", query: "SELECT at FROM note_events" });
    // Round 9b item 3 (operator 28/10 15:04 BKK): an ambiguous column names each table and alias that has it, and the forms to use.
    await pool.query("CREATE TABLE IF NOT EXISTS note_links(id int, note_id int)");
    // With a subquery nothing is guessed (an outer alias would change what the inner query reads).
    const ambiguous = await db.query({ sql: "SELECT id FROM notes n JOIN note_links AS l ON l.note_id = n.id JOIN note_tags t ON t.note_id = n.id WHERE n.id IN (SELECT note_id FROM note_tags)" }).catch((error: Error) => error.message);
    expect(ambiguous).toContain('column reference "id" is ambiguous (code 42702)');
    expect(ambiguous).toContain("id is a column of notes (as n), note_links (as l): use n.id or l.id.");
    // R50 (42702 ×7 in 7 d to 3/11): otherwise the first table in FROM/JOIN order that has it is meant; each ambiguous column in turn, run once.
    await pool.query("CREATE TABLE IF NOT EXISTS note_copies(id int, body text); INSERT INTO note_copies VALUES (1, 'copy')");
    expect(await db.query({ sql: "SELECT id FROM notes n JOIN note_links AS l ON l.note_id = n.id JOIN note_tags t ON t.note_id = n.id" }))
      .toContain('Corrected and run: SELECT n.id FROM notes n JOIN note_links AS l ON l.note_id = n.id JOIN note_tags t ON t.note_id = n.id\n(PostgreSQL first said: column reference "id" is ambiguous (code 42702))');
    expect(await db.query({ sql: "SELECT note_id FROM note_tags JOIN note_links ON true" })).toContain("Corrected and run: SELECT note_tags.note_id FROM note_tags JOIN note_links ON true");
    expect(await db.query({ sql: "SELECT id, body FROM notes n JOIN note_copies c ON c.id = n.id ORDER BY id" }))
      .toContain("Corrected and run: SELECT n.id, n.body FROM notes n JOIN note_copies c ON c.id = n.id ORDER BY n.id\n(PostgreSQL first said: column reference \"id\" is ambiguous (code 42702))\n1 row; columns: id, body");
    // R13-1: one table nearer than all others is read. R51-1: when the corrected query fails too, its error leads (the real table's
    // columns), then the query Space ran and the first error.
    expect(await db.query({ sql: "SELECT note_id FROM note_link" })).toContain("Corrected and run: SELECT note_id FROM note_links\n(PostgreSQL first said: relation \"note_link\" does not exist (code 42P01))");
    const stillError = await db.query({ sql: "SELECT bogus FROM note_link" }).catch((error: Error) => error), still = String((stillError as Error).message);
    expect(still).toMatch(/^Postgres: column "bogus" does not exist \(code 42703\)\nColumns of note_links: id, note_id\n\(Space corrected your query and ran: SELECT bogus FROM note_links\nPostgreSQL first said: relation "note_link" does not exist \(code 42P01\)/);
    expect(nousDbFailureMeta(stillError)).toEqual({ dbCode: "42703", dbGuess: "bogus" });
  });

  it("R21-1: corrects every wrong column of one query, one PostgreSQL answer at a time, and runs it once; a correction that fails answers what is still wrong (R51-1)", async () => {
    const db = createNousDb({ pool });
    await pool.query("CREATE TABLE IF NOT EXISTS note_records(record_key text, updated_at timestamptz, value jsonb); INSERT INTO note_records VALUES ('k1', now(), '{}')");
    const both = await db.query({ sql: "SELECT id, created_at FROM note_records ORDER BY created_at" });
    expect(both).toContain('Corrected and run: SELECT record_key, updated_at FROM note_records ORDER BY updated_at\n(PostgreSQL first said: column "id" does not exist (code 42703))\n1 row');
    const left = await db.query({ sql: "SELECT id, colour FROM note_records" }).catch((error: Error) => error.message);
    expect(left).toMatch(/^Postgres: column "colour" does not exist \(code 42703\)\nColumns of note_records: record_key, updated_at, value\n/);
    expect(left).toContain('(Space corrected your query and ran: SELECT record_key, colour FROM note_records\nPostgreSQL first said: column "id" does not exist (code 42703)');
  });

  it("13/11 08:38 UTC (text ->> twice in one query): casts every JSON operator on text, one PostgreSQL answer at a time", async () => {
    const both = await createNousDb({ pool }).query({ sql: "SELECT coalesce(x ->> 'by', x ->> 'source') AS who FROM (VALUES ('{\"source\":\"rail\"}'::text)) v(x)" });
    expect(both).toContain("Corrected and run: SELECT coalesce((x)::jsonb ->> 'by', (x)::jsonb ->> 'source') AS who");
    expect(both).toContain('{"who":"rail"}');
  });

  it("names a syntax error's token and position on PostgreSQL itself (R17-3)", async () => {
    const syntaxError = await createNousDb({ pool }).query({ sql: "SELECT id FROM notes WHERE id = 1 ORDER id" }).catch((error: Error) => error), syntax = String((syntaxError as Error).message);
    expect(syntax).toContain("(code 42601)");
    expect(syntax).toContain('Syntax error at "id", character 41 of your query: SELECT id FROM notes WHERE id = 1 ORDER ⟪here⟫id');
    expect(nousDbFailureMeta(syntaxError)).toEqual({ dbCode: "42601" });
  });

  it("R45: a regex repeat over PostgreSQL's 255 names the repeat and what reads instead (2201B ×2 in 48 h to 3/11)", async () => {
    const regex = await createNousDb({ pool }).query({ sql: "SELECT x FROM (VALUES ('a')) v(x) WHERE x ~ '^.{300,}$' OR x ~ 'a{2,9}'" }).catch((error: Error) => error.message);
    expect(regex).toContain("invalid repetition count(s) (code 2201B)");
    expect(regex).toContain("A regex repeat counts to 255 at most in PostgreSQL ({300,} here): compare length(<column>) >= 300 for a length, or split it into repeats of 255 or fewer.");
    expect(regex).not.toContain("{2,9}");
    // Goal 401b115b (9/11): a brace meant as text ({3,2} reversed counts) says how to escape it.
    const brace = await createNousDb({ pool }).query({ sql: "SELECT x FROM (VALUES ('a')) v(x) WHERE x ~ 'a{3,2}'" }).catch((error: Error) => error.message);
    expect(brace).toContain("invalid repetition count(s) (code 2201B)\nA { followed by a digit starts a repeat {n} or {n,m} with n ≤ m ≤ 255: to match a brace as text escape it");
  });

  it("a partial timestamp literal names the whole form and the range for an hour (queue.md 8/12, 22007)", async () => {
    // Daily Nous errors 7/12: an hour-only literal is completed to the hour's start and run, every such literal at once.
    const hour = await createNousDb({ pool }).query({ sql: "SELECT '2026-11-16 04:30'::timestamptz BETWEEN '2026-11-16 04' AND '2026-11-16T05' AS inside" });
    expect(hour).toContain("Corrected and run: SELECT '2026-11-16 04:30'::timestamptz BETWEEN '2026-11-16 04:00' AND '2026-11-16T05:00' AS inside");
    expect(hour).toContain("(code 22007)");
    expect(hour).toContain("true");
    const partial = await createNousDb({ pool }).query({ sql: "SELECT now() > '2026-11-16 04:3x'::timestamptz" }).catch((error: Error) => error.message);
    expect(partial).toContain("(code 22007)");
    expect(partial).toContain(`"2026-11-16 04:3x" is no whole timestamp with time zone: write the date with hours and minutes ('2026-11-16 04:00') or ISO 8601`);
  });

  it("ILIKE ~ (a LIKE joined to a regex) runs as ~* (queue.md 9/12 REVIEW, 42725)", async () => {
    const both = await createNousDb({ pool }).query({ sql: "SELECT x FROM (VALUES ('my DOB here'), ('dobby')) v(x) WHERE x ILIKE ~ '.*\\mdob\\M.*' AND x NOT LIKE ~ 'zz'" });
    expect(both).toContain("Corrected and run: SELECT x FROM (VALUES ('my DOB here'), ('dobby')) v(x) WHERE x ~* '.*\\mdob\\M.*' AND x !~ 'zz'");
    expect(both).toContain("(code 42725)");
    expect(both).toContain('1 row; columns: x\n{"x":"my DOB here"}');
  });

  it("R52-2/3/4 (3/11): a column of no Space table, a value that does not cast, and Space Control's items name what to do", async () => {
    const db = createNousDb({ pool });
    const catalog = await db.query({ sql: "SELECT id FROM generate_series(1, 2) g" }).catch((error: Error) => error.message);
    expect(catalog).toContain("generate_series is no Space table (a catalog view, function, CTE or subquery alias): list a relation's columns with SELECT column_name FROM information_schema.columns WHERE table_name = '<name>'.");
    const integer = await db.query({ sql: "SELECT x::int FROM (VALUES ('1'), ('prizes-2')) v(x)" }).catch((error: Error) => error.message);
    expect(integer).toContain(`A value of the column you cast is not integer ("prizes-2"): cast only the rows that are, WHERE pg_input_is_valid(<column>, 'integer'), or compare it as text.`);
    const json = await db.query({ sql: "SELECT x::json FROM (VALUES ('ONCE')) v(x)" }).catch((error: Error) => error.message);
    expect(json).toContain("A value of the column you cast is not json: cast only the rows that are, WHERE pg_input_is_valid(<column>, 'json')");
    const control = await db.query({ sql: "SELECT * FROM space_control_schedules" }).catch((error: Error) => error.message);
    expect(control).toContain("Space Control's schedules, watches, operations and audit are rows of space_control_records: WHERE kind = 'schedule'");
    // R59 (2026-11-04 REVIEW): a table Nous guessed before answers where its rows are, first, and is never swapped for a near name.
    const queue = await db.query({ sql: "SELECT * FROM pane_prompt_queue" }).catch((error: Error) => error.message);
    expect(queue).toContain("pane_prompt_queue is no table: use space_control_records with kind 'schedule' and value->>'condition' = 'AFTER_TURN'");
    expect(queue).not.toContain("Corrected");
    const done = await db.query({ sql: "SELECT * FROM public.nous_request_done" }).catch((error: Error) => error.message);
    expect(done).toContain("nous_request_done is no table: use space_notifications with kind 'REQUEST_DONE'");
  });

  it("R60 (7 d to 4/11: 8 failed reads our own corrections caused): a vault event's fields, a cast type kept, mixed numeric casts, JSON compared with a word", async () => {
    // vault_audit keeps actor, action, result and itemId inside event: R21-1's action → event compared the whole JSON with 'LIST' (22P02 ×2).
    const vault = new Map([["vault_audit", ["id", "vault_id", "owner_user_id", "seq", "event", "prev_hash", "hash", "created_at"]], ["vault_items", ["id", "label", "status"]]]);
    expect(nousDbCorrectedQuery("SELECT * FROM vault_audit WHERE action NOT IN ('LIST','STATUS')", 'column "action" does not exist', undefined, vault)?.sql)
      .toBe("SELECT * FROM vault_audit WHERE (event->>'action') NOT IN ('LIST','STATUS')");
    expect(nousDbCorrectedQuery("SELECT v.id, (SELECT count(*) FROM vault_audit a WHERE a.item_id = v.id) FROM vault_items v", "column a.item_id does not exist", undefined, vault)?.sql)
      .toBe("SELECT v.id, (SELECT count(*) FROM vault_audit a WHERE (a.event->>'itemId') = v.id) FROM vault_items v");
    // 29/10 04:24: text → message also renamed the cast type, payload::message (42704).
    const events = new Map([["mail_copilot_events", ["id", "type", "message", "payload", "created_at"]]]);
    expect(nousDbCorrectedQuery("SELECT left(text, 200), payload::text AS p FROM mail_copilot_events", 'column "text" does not exist', undefined, events)?.sql)
      .toBe("SELECT left(message, 200), payload::text AS p FROM mail_copilot_events");
    const db = createNousDb({ pool });
    // 1/11 03:38: avg(jsonb) cast every avg's argument with #>>, also the numeric one (42883 numeric #>> unknown).
    await pool.query("CREATE TABLE IF NOT EXISTS note_meta(id int, meta jsonb); CREATE TABLE IF NOT EXISTS note_recur(id int, recurrence jsonb); INSERT INTO note_recur VALUES (1, '{\"kind\": \"DAILY\"}')");
    expect(await db.query({ sql: "SELECT avg(meta), avg(id) FROM note_meta WHERE id > 1" }))
      .toContain("Corrected and run: SELECT avg((to_jsonb(meta)#>>'{}')::numeric), avg((to_jsonb(id)#>>'{}')::numeric) FROM note_meta WHERE id > 1");
    // 3/11 18:40: a jsonb column compared with a word has no cast to blame.
    const compared = await db.query({ sql: "SELECT id FROM note_recur WHERE recurrence IS NOT NULL AND recurrence <> 'ONCE'" }).catch((error: Error) => error.message);
    expect(compared).toContain("recurrence is JSON, so 'ONCE' is read as JSON, not as text: compare one of its fields (recurrence->>'<field>') or its whole value as text (recurrence #>> '{}').");
    expect(compared).not.toContain("the column you cast");
    // 3/11 20:17: control_schedule is Space Control's too.
    expect(await db.query({ sql: "SELECT * FROM control_schedule" }).catch((error: Error) => error.message)).toContain("Space Control's schedules, watches, operations and audit are rows of space_control_records");
  });

  it("R41: names another account's notification by its id, never the owner's own", async () => {
    await pool.query("CREATE TABLE space_notifications(id text, owner_user_id text, source text, kind text, status text, created_at timestamptz); "
      + "INSERT INTO space_notifications VALUES ('notification:emu1', 'user:emu', 'SYSTEM', 'TEST', 'OPEN', '2026-10-30T11:02:00Z'), "
      + "('notification:own1', 'user:operator', 'SYSTEM', 'TEST', 'OPEN', '2026-10-30T11:02:00Z')");
    const db = createNousDb({ pool });
    expect(await db.notificationElsewhere("user:operator", "notification:emu1")).toEqual({ source: "SYSTEM", kind: "TEST", status: "OPEN", createdAt: "2026-10-30T11:02:00.000Z" });
    expect(await db.notificationElsewhere("user:operator", "notification:own1")).toBeNull();
  });

  it("R66 (7 d to 4/11: a post's account ×6, an application's payload ×2, a gateway account's kind ×2): a guess no column fits names where the data is", async () => {
    await server.createDatabase("space_nous_db_r66");
    const schemaPool = server.pool("space_nous_db_r66", 2);
    try {
      const client = await schemaPool.connect();
      try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
      const db = createNousDb({ pool: schemaPool });
      // 3/11 23:40 UTC, word for word.
      await expect(db.query({ sql: "SELECT id, channel, kind, status, scheduled_at, target, account, created_at, updated_at, left(body,200) AS b FROM marketing_copilot_posts WHERE id = 'mktpost:FXtekInmGgmV'" }))
        .rejects.toThrow("the account and browser profile a site is posted from are in site_sign_ins (site, account_label, record), read with space_site_signin_get");
      // 3/11 23:34 UTC: platform and text are corrected first, then meta is what is still wrong.
      await expect(db.query({ sql: "SELECT id, status, platform, left(text,200) t FROM marketing_copilot_posts WHERE text ILIKE '%jul1ano%' OR (meta::text ILIKE '%jul1ano%')" }))
        .rejects.toThrow("marketing_copilot_posts has no account, metadata or meta column");
      await expect(db.query({ sql: "SELECT company, role, left(coalesce(payload::text,''),3000) p FROM job_applications WHERE company ILIKE '%IP Fabric%'" }))
        .rejects.toThrow("are rows of job_apply_events WHERE application_id = job_applications.id");
      await expect(db.query({ sql: "SELECT a.id, a.provider, a.kind FROM space_gateway_accounts a WHERE a.provider ILIKE '%claude%'" }))
        .rejects.toThrow("an account's kind is its provider (CLAUDE for the Claude subscriptions, ANTHROPIC_API for the Claude API key");
    } finally {
      await schemaPool.end();
    }
  }, 120_000);

  it("knows the real columns of the tables it reads most before the first query (stable 2026-10-27: four guessed names failed)", async () => {
    await server.createDatabase("space_nous_db_schema");
    const schemaPool = server.pool("space_nous_db_schema", 2);
    try {
      const client = await schemaPool.connect();
      try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
      const columns = await createNousDb({ pool: schemaPool }).columns();
      expect(columns.length).toBeLessThanOrEqual(3_600);
      for (const table of NOUS_DB_COMMON_TABLES) expect(columns).toContain(` ${table}(`);
      expect(columns).toMatch(/ nous_messages\([^)]*\bkind\b/);
      expect(columns).toMatch(/ pane_reports\([^)]*\bat\b/);
      expect(columns).toMatch(/ security_copilot_events\([^)]*\btype\b/);
      expect(columns).toMatch(/ panes\([^)]*\bis_closed\b/);
    } finally {
      await schemaPool.end();
    }
  }, 120_000);
});

describe("nousDbPool", () => {
  // API audit 12/11: an idle connection's 57P01 at a PostgreSQL shutdown (09:50:55) had no listener and shut the API down.
  it("keeps an idle connection's error from becoming an uncaught exception", async () => {
    const pool = nousDbPool("postgres://nobody@127.0.0.1:1/none");
    expect(() => pool.emit("error", Object.assign(new Error("terminating connection due to administrator command"), { code: "57P01" }))).not.toThrow();
    await pool.end();
  });

  // Code scanning 854/855: trailing comments after the final ; were stripped by an exponential pattern.
  it("strips trailing comments in linear time", () => {
    const started = performance.now();
    for (const sql of [`select 1;${"--".repeat(4000)}\nx`, `select 1;/*${"*//*".repeat(1900)}\nx`]) expect(() => nousDbStatement({ sql })).toThrow();
    expect(performance.now() - started).toBeLessThan(500);
    expect(nousDbStatement({ sql: "select id from panes; -- hi\n/* x */ ;", limit: 5 }).text).toContain("select id from panes\n)");
  });
});
