// SQLite inspector worker: one JSON request on stdin, one JSON answer on stdout (error JSON on stderr, exit 1).
// A separate process so cancel/timeout can kill a blocked query; node:sqlite so the desktop needs no Python.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, constants as C } from "node:sqlite";

const FORBIDDEN_PATH_PREFIXES = ["/proc", "/sys", "/dev", "/etc/shadow", "/etc/sudoers", "/root"];
const WRITE_ACTIONS = new Set([
  C.SQLITE_INSERT, C.SQLITE_UPDATE, C.SQLITE_DELETE,
  C.SQLITE_CREATE_TABLE, C.SQLITE_CREATE_INDEX, C.SQLITE_CREATE_VIEW, C.SQLITE_CREATE_TRIGGER,
  C.SQLITE_DROP_TABLE, C.SQLITE_DROP_INDEX, C.SQLITE_DROP_VIEW, C.SQLITE_DROP_TRIGGER, C.SQLITE_ALTER_TABLE
]);
// Python sqlite3 opened a transaction before these, so a failing script or CSV import rolls back as before.
const LEADING_COMMENTS = String.raw`^\s*(?:(?:--[^\n]*(?:\n|$)|/\*[\s\S]*?\*/)\s*)*`;
const DML = new RegExp(`${LEADING_COMMENTS}(?:insert|update|delete|replace)\\b`, "i");
const NO_STATEMENT = new RegExp(`${LEADING_COMMENTS}$`);

const q = (name) => `"${String(name).replaceAll('"', '""')}"`;
// Python bound ints as INTEGER and bools as 0/1; node:sqlite binds every number as REAL and treats an object as named parameters.
const bind = (v) => {
  if (typeof v === "boolean") return BigInt(v);
  if (Number.isSafeInteger(v)) return BigInt(v);
  if (v !== null && typeof v === "object") throw new Error(`Error binding parameter: type '${Array.isArray(v) ? "list" : "dict"}' is not supported`);
  return v;
};
const commit = (db) => db.isTransaction && db.exec("COMMIT");
const nonEmpty = (o) => (o && Object.keys(o).length ? o : null);
const serializeValue = (v) => (v instanceof Uint8Array ? `__bytes_b64__:${Buffer.from(v).toString("base64")}` : v);
const toRow = (cols, values) => Object.fromEntries(cols.map((c, i) => [c, serializeValue(values[i])]));
const int = (v, fallback) => {
  const n = Math.trunc(Number(v ?? fallback));
  if (!Number.isFinite(n)) throw new Error(`invalid literal for int(): '${v}'`);
  return n;
};

// os.path.realpath: resolve symlinks of the existing part, keep the missing tail as written.
function realpath(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    const parent = path.dirname(p);
    return parent === p ? p : path.join(realpath(parent), path.basename(p));
  }
}

function checkPathAllowed(dbPath) {
  const realPath = realpath(path.resolve(dbPath));
  for (const prefix of FORBIDDEN_PATH_PREFIXES) {
    if (realPath.startsWith(prefix)) throw new Error(`Access to path '${realPath}' is denied for security reasons.`);
  }
  return realPath;
}

function createConnection(dbPath, isReadOnly) {
  const realPath = checkPathAllowed(dbPath);
  // errcode 8 (SQLITE_READONLY): only a writing run may create the file.
  if (isReadOnly && !fs.existsSync(realPath)) throw Object.assign(new Error(`SQLite database file not found: ${realPath}`), { errcode: 8 });
  fs.mkdirSync(path.dirname(realPath), { recursive: true });
  const db = new DatabaseSync(realPath, { readOnly: isReadOnly });
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.setAuthorizer((action) => {
    if (action === C.SQLITE_ATTACH) return C.SQLITE_DENY;
    if (isReadOnly && WRITE_ACTIONS.has(action)) return C.SQLITE_DENY;
    return C.SQLITE_OK;
  });
  return db;
}

function rows(db, sql, args = []) {
  const stmt = db.prepare(sql);
  stmt.setReturnArrays(true);
  const cols = stmt.columns().map((c) => c.name);
  return stmt.all(...args.map(bind)).map((r) => toRow(cols, r));
}

function handleTest(db) {
  return { ok: true, version: `SQLite ${db.prepare("SELECT sqlite_version() AS v").get().v}` };
}

function columnInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${q(table)})`).all().map((c) => ({
    name: c.name,
    type: c.type || "TEXT",
    dataType: (c.type || "TEXT").split("(")[0].toUpperCase(),
    nullable: !c.notnull,
    defaultValue: c.dflt_value,
    isPrimaryKey: Boolean(c.pk)
  }));
}

function handleCatalog(db, dbPath) {
  const items = db.prepare("SELECT name, type, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const tables = [];
  const views = [];
  for (const { name, type, sql } of items) {
    if (type === "view") {
      views.push({ name, schema: "main", definition: sql });
      continue;
    }
    const columns = columnInfo(db, name).map((c) => ({
      ...c,
      isAutoIncrement: c.isPrimaryKey ? (sql || "").toUpperCase().includes("AUTOINCREMENT") : false
    }));
    const foreignKeys = db.prepare(`PRAGMA foreign_key_list(${q(name)})`).all().map((fk) => ({
      name: `fk_${name}_${fk.from}_${fk.table}`,
      column: fk.from,
      referencedTable: fk.table,
      referencedColumn: fk.to,
      onUpdate: fk.on_update,
      onDelete: fk.on_delete
    }));
    const indexes = db.prepare(`PRAGMA index_list(${q(name)})`).all().map((idx) => ({
      name: idx.name,
      columns: db.prepare(`PRAGMA index_info(${q(idx.name)})`).all().map((r) => r.name),
      unique: Boolean(idx.unique)
    }));
    let rowCount = 0;
    try {
      rowCount = db.prepare(`SELECT count(*) AS n FROM ${q(name)}`).get().n;
    } catch {
      // a table the count cannot read (e.g. a virtual table without its module) still lists
    }
    tables.push({
      name,
      schema: "main",
      rowCount,
      columns,
      primaryKeys: columns.filter((c) => c.isPrimaryKey).map((c) => c.name),
      foreignKeys,
      indexes
    });
  }
  return {
    engine: "SQLITE",
    currentDatabase: path.basename(dbPath),
    capabilities: {
      schemas: false, alterColumn: false, dropColumn: true, foreignKeys: true, indexes: true,
      views: true, triggers: true, functions: false, cancelQuery: true, explain: true
    },
    schemas: [{ name: "main", tables, views }]
  };
}

const FILTER_OPS = { eq: "=", neq: "!=", gt: ">", lt: "<", gte: ">=", lte: "<=" };

function handleTableData(db, p) {
  const table = p.tableName;
  const page = Math.max(1, int(p.page, 1));
  const pageSize = Math.min(500, Math.max(1, int(p.pageSize, 50)));
  const sortDirection = String(p.sortDirection ?? "asc").toLowerCase();
  const columns = columnInfo(db, table);
  const primaryKeys = columns.filter((c) => c.isPrimaryKey).map((c) => c.name);

  const conditions = [];
  const values = [];
  if (p.filterColumn && p.filterOp) {
    const col = q(p.filterColumn);
    if (FILTER_OPS[p.filterOp]) {
      conditions.push(`${col} ${FILTER_OPS[p.filterOp]} ?`);
      values.push(p.filterValue);
    } else if (p.filterOp === "like") {
      conditions.push(`${col} LIKE ?`);
      values.push(`%${p.filterValue}%`);
    } else if (p.filterOp === "null") {
      conditions.push(`${col} IS NULL`);
    } else if (p.filterOp === "notnull") {
      conditions.push(`${col} IS NOT NULL`);
    }
  }
  const search = typeof p.search === "string" ? p.search.trim() : "";
  if (search && columns.length) {
    conditions.push(`(${columns.map((c) => `CAST(${q(c.name)} AS TEXT) LIKE ?`).join(" OR ")})`);
    values.push(...columns.map(() => `%${search}%`));
  }
  const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const totalRows = db.prepare(`SELECT count(*) AS n FROM ${q(table)} ${whereSql}`).get(...values.map(bind)).n;

  let orderSql = "";
  if (p.sortColumn && columns.some((c) => c.name === p.sortColumn)) {
    orderSql = `ORDER BY ${q(p.sortColumn)} ${sortDirection === "desc" ? "DESC" : "ASC"}`;
  } else if (primaryKeys.length) {
    orderSql = `ORDER BY ${primaryKeys.map((k) => `${q(k)} ASC`).join(", ")}`;
  }
  const data = rows(db, `SELECT * FROM ${q(table)} ${whereSql} ${orderSql} LIMIT ? OFFSET ?`, [...values, pageSize, (page - 1) * pageSize]);
  return { columns, rows: data, totalRows, page, pageSize, primaryKeys, isReadOnly: false };
}

function handleMutateRow(db, p) {
  const action = String(p.action || "").toUpperCase();
  const table = q(p.tableName || p.table);
  const values = nonEmpty(p.values) || nonEmpty(p.row) || {};
  const keys = nonEmpty(p.keys) || nonEmpty(p.primaryKey) || {};
  const run = (sql, args = []) => {
    const res = db.prepare(sql).run(...args.map(bind));
    commit(db);
    return { ok: true, affectedRows: Number(res.changes) };
  };

  if (action === "INSERT") {
    const cols = Object.keys(values);
    if (!cols.length) return run(`INSERT INTO ${table} DEFAULT VALUES`);
    return run(`INSERT INTO ${table} (${cols.map(q).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, Object.values(values));
  }
  const where = Object.keys(keys).map((k) => `${q(k)} = ?`).join(" AND ");
  if (action === "UPDATE") {
    if (!Object.keys(keys).length) throw new Error("Keys are required for UPDATE");
    if (!Object.keys(values).length) return { ok: true, affectedRows: 0 };
    const set = Object.keys(values).map((k) => `${q(k)} = ?`).join(", ");
    return run(`UPDATE ${table} SET ${set} WHERE ${where}`, [...Object.values(values), ...Object.values(keys)]);
  }
  if (action === "DELETE") {
    if (!Object.keys(keys).length) throw new Error("Keys are required for DELETE");
    return run(`DELETE FROM ${table} WHERE ${where}`, Object.values(keys));
  }
  throw new Error(`Unknown action: ${action}`);
}

function handleAlterTable(db, p) {
  const table = p.tableName;
  const done = (sql, message) => {
    db.exec(sql);
    commit(db);
    return { ok: true, message };
  };
  const colDef = (col) => `${q(col.name)} ${col.type}`;

  switch (p.action) {
    case "CREATE_TABLE": {
      const columns = p.columns ?? [];
      if (!columns.length) throw new Error("Columns required to create table");
      const defs = columns.map((col) =>
        colDef(col) + (col.isPrimaryKey ? " PRIMARY KEY" : "") + (col.nullable === false ? " NOT NULL" : "") + (col.defaultValue ? ` DEFAULT ${col.defaultValue}` : "")
      );
      return done(`CREATE TABLE ${q(table)} (${defs.join(", ")})`, `Table ${table} created`);
    }
    case "DROP_TABLE":
      return done(`DROP TABLE IF EXISTS ${q(table)}`, `Table ${table} dropped`);
    case "ADD_COLUMN": {
      const col = p.column ?? {};
      return done(`ALTER TABLE ${q(table)} ADD COLUMN ${colDef(col)}${col.defaultValue ? ` DEFAULT ${col.defaultValue}` : ""}`, `Column ${col.name} added`);
    }
    case "DROP_COLUMN":
      return done(`ALTER TABLE ${q(table)} DROP COLUMN ${q(p.columnName)}`, `Column ${p.columnName} dropped`);
    case "ADD_INDEX": {
      const idx = p.index ?? {};
      const cols = (idx.columns ?? []).map(q).join(", ");
      return done(`CREATE ${idx.unique ? "UNIQUE " : ""}INDEX ${q(idx.name)} ON ${q(table)} (${cols})`, `Index ${idx.name} created`);
    }
    case "DROP_INDEX":
      return done(`DROP INDEX IF EXISTS ${q(p.indexName)}`, `Index ${p.indexName} dropped`);
  }
  throw new Error(`Unknown alteration action: ${p.action}`);
}

function handleExecuteSql(db, p) {
  const sql = String(p.sql ?? "").trim();
  const limit = int(p.limit, 500);
  const sessionId = p.sessionId ?? `sqlite_${Date.now()}`;
  const start = Date.now();
  const statements = sql.split(";").map((s) => s.trim()).filter(Boolean);
  let columns = [];
  let result = [];
  let affectedRows = 0;

  statements.forEach((s, i) => {
    columns = [];
    result = [];
    if (NO_STATEMENT.test(s)) return;
    const isDml = DML.test(s);
    if (isDml && !db.isTransaction) db.exec("BEGIN");
    const stmt = db.prepare(s);
    stmt.setReturnArrays(true);
    columns = stmt.columns().map((c) => c.name);
    if (!columns.length) {
      const { changes } = stmt.run();
      if (isDml) affectedRows += Number(changes);
      return;
    }
    // Like cursor.fetchmany(limit) on the last statement only; a limit <= 0 fetched every row.
    const max = i === statements.length - 1 ? (limit > 0 ? limit : Infinity) : 1;
    for (const r of stmt.iterate()) {
      result.push(r);
      if (result.length >= max) break;
    }
  });
  commit(db);
  const out = result.map((r) => toRow(columns, r));
  return { sessionId, columns, rows: out, rowCount: out.length, executionTimeMs: Date.now() - start, affectedRows };
}

function handleExport(db, p) {
  const fmt = String(p.format || "SQL").toUpperCase();
  const table = p.table || p.tableName;
  const all = (sql) => {
    const stmt = db.prepare(sql);
    stmt.setReturnArrays(true);
    return { cols: stmt.columns().map((c) => c.name), data: stmt.all() };
  };

  if (fmt === "CSV") {
    if (!table) throw new Error("Table required for CSV export");
    const { cols, data } = all(`SELECT * FROM ${q(table)}`);
    const lines = [cols.map((c) => `"${c}"`).join(",")];
    for (const r of data) lines.push(r.map((v) => (v === null ? "" : `"${String(v).replaceAll('"', '""')}"`)).join(","));
    return { data: lines.join("\n") };
  }

  const lines = ["-- SpaceApp Database Export", "-- Engine: SQLite", `-- Timestamp: ${new Date().toLocaleString("sv-SE")}`, ""];
  if (table) {
    const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table);
    if (schema?.sql) lines.push(`${schema.sql};`, "");
    const { cols, data } = all(`SELECT * FROM ${q(table)}`);
    const colsStr = cols.map(q).join(", ");
    for (const r of data) {
      const vals = r.map((v) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`));
      lines.push(`INSERT INTO ${q(table)} (${colsStr}) VALUES (${vals.join(", ")});`);
    }
  }
  return { data: lines.join("\n") };
}

function handleImport(db, p) {
  const fmt = String(p.format || "SQL").toUpperCase();
  const content = p.content || p.data || "";
  const table = p.table || p.tableName;

  if (fmt === "SQL") {
    db.exec(content);
    commit(db);
    return { ok: true, importedRows: 0, message: "SQL executed successfully" };
  }
  if (fmt === "CSV") {
    if (!table) throw new Error("Target table required for CSV import");
    // eslint-disable-next-line no-control-regex -- the line breaks of Python's str.splitlines() include \x1c-\x1e
    const lines = content.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/).filter((l) => l.trim());
    if (lines.length < 2) return { ok: true, importedRows: 0 };
    const unquote = (v) => v.trim().replace(/^["']+|["']+$/g, "");
    const headers = lines[0].split(",").map(unquote);
    const stmt = db.prepare(`INSERT INTO ${q(table)} (${headers.map(q).join(", ")}) VALUES (${headers.map(() => "?").join(", ")})`);
    db.exec("BEGIN");
    for (const line of lines.slice(1)) {
      const vals = line.split(",").map(unquote);
      // node:sqlite binds missing parameters as NULL; Python refused the row
      if (vals.length !== headers.length) throw new Error(`Incorrect number of bindings supplied. The current statement uses ${headers.length}, and there are ${vals.length} supplied.`);
      stmt.run(...vals);
    }
    commit(db);
    const count = lines.length - 1;
    return { ok: true, importedRows: count, message: `Imported ${count} rows` };
  }
  throw new Error(`Unknown format: ${fmt}`);
}

const HANDLERS = {
  test: (db) => handleTest(db),
  catalog: (db, _p, dbPath) => handleCatalog(db, dbPath),
  table_data: handleTableData,
  mutate_row: handleMutateRow,
  alter_table: handleAlterTable,
  execute_sql: handleExecuteSql,
  export: handleExport,
  import: handleImport
};

try {
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) raw += chunk;
  if (!raw.trim()) {
    process.stderr.write("No JSON input provided on stdin\n");
    process.exit(1);
  }
  const { action, dbPath, isReadOnly = false, params = {} } = JSON.parse(raw);
  if (!dbPath) throw new Error("dbPath is required");
  const db = createConnection(dbPath, Boolean(isReadOnly));
  try {
    if (!Object.hasOwn(HANDLERS, action)) throw new Error(`Unsupported action: ${action}`);
    process.stdout.write(JSON.stringify(HANDLERS[action](db, params ?? {}, dbPath)));
  } finally {
    db.close();
  }
} catch (err) {
  process.stderr.write(`${JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err), errcode: err?.errcode })}\n`);
  process.exitCode = 1;
}
