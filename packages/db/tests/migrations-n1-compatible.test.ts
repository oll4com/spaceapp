// Release N only adds to the database, so the N-1 core still runs on N's database: Nous Cloud rolls a failed box back to
// N-1 images without touching its data (plan clipboard:wlUxcV7ZoUHe §3.6, docs/agents/migrations-n1-compatible.md).
// Drops, renames, type changes and stricter constraints wait for N+1, once the whole fleet runs N.
import { describe, expect, it } from "vitest";
import { loadMigrations } from "../src/migrations.js";

/** The last migration in the last published release. The release captain moves it at `release-train published`; a stale
 * value only checks more files, never fewer. run-spaceapp 1.2.5, candidate b94451a5f5 (release-train status, 2026-11-28). */
const LAST_RELEASED_MIGRATION = "0423_nous_changes.sql";

/** A non-additive migration after LAST_RELEASED_MIGRATION, allowed on purpose. Each reason names why N-1 still works, or
 * the release the whole fleet already runs (the N+1 half of a change). */
const EXEMPT: Record<string, string> = {
  "0464_design_asset_groups.sql": "the CHECK and the partial UNIQUE index only bind group_id/group_index, which the same migration adds: N-1 never writes them, so its rows stay NULL, pass the CHECK and are outside the index",
  "0475_gateway_disabled_models.sql": "SET NOT NULL is on disabled_models, which the same migration adds with DEFAULT '{}' and fills on the one settings row: N-1 never names the column, its INSERT (settings_id only) takes the default and its UPDATEs leave it alone"
};

/** SQL without comments, string literals and dollar-quoted bodies, so only statements remain. */
function strip(sql: string): string {
  let out = "";
  for (let i = 0; i < sql.length;) {
    if (sql.startsWith("--", i)) i = sql.indexOf("\n", i) < 0 ? sql.length : sql.indexOf("\n", i);
    else if (sql.startsWith("/*", i)) i = sql.indexOf("*/", i) < 0 ? sql.length : sql.indexOf("*/", i) + 2;
    else if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) j += sql[j] === "'" ? 2 : 1;
      out += "''";
      i = j + 1;
    } else {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))?.[0];
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        out += "$$ $$";
        i = end < 0 ? sql.length : end + tag.length;
      } else out += sql[i++];
    }
  }
  return out;
}

/** Splits on commas outside parentheses: the clauses of one ALTER TABLE. */
function clauses(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === "," && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

const name = (raw: string) => raw.replace(/"/g, "").toLowerCase().replace(/^public\./, "");
const ident = String.raw`((?:"[^"]+"|[\w$]+)(?:\.(?:"[^"]+"|[\w$]+))?)`;

/** Objects the given migrations create: N-1 never uses them, so changing them is not a break. */
export function createdObjects(sqls: string[]): Set<string> {
  const created = new Set<string>();
  const pattern = new RegExp(String.raw`\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:UNLOGGED\s+|TEMP(?:ORARY)?\s+)?(?:TABLE|VIEW|MATERIALIZED\s+VIEW|TYPE|FUNCTION|SEQUENCE)\s+(?:IF\s+NOT\s+EXISTS\s+)?${ident}`, "gi");
  for (const sql of sqls) for (const match of strip(sql).matchAll(pattern)) created.add(name(match[1]!));
  return created;
}

/** What in one migration the N-1 core may not survive. Empty means additive. */
export function nonAdditive(sql: string, created: ReadonlySet<string> = new Set()): string[] {
  const found: string[] = [];
  const text = strip(sql);
  // shortcut: a CHECK dropped and re-added under its name is taken as a widened list (the house pattern); review that it only widens.
  const replaced = new Set([...text.matchAll(new RegExp(String.raw`\bDROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?${ident}`, "gi"))].map((match) => name(match[1]!)));
  for (const raw of text.split(";")) {
    const statement = raw.replace(/\s+/g, " ").trim();
    if (!statement) continue;
    const drop = new RegExp(String.raw`^DROP (TABLE|VIEW|MATERIALIZED VIEW|TYPE|FUNCTION|SEQUENCE|SCHEMA) (?:IF EXISTS )?${ident}`, "i").exec(statement);
    if (drop && !created.has(name(drop[2]!))) found.push(`DROP ${drop[1]!.toUpperCase()} ${name(drop[2]!)}`);
    if (/^ALTER (TABLE|VIEW|MATERIALIZED VIEW|TYPE|SEQUENCE|FUNCTION|SCHEMA)\b.*\bRENAME\b/i.test(statement)) found.push(`RENAME: ${statement.slice(0, 120)}`);
    if (/^ALTER TYPE\b.*\bDROP VALUE\b/i.test(statement)) found.push(`DROP VALUE: ${statement.slice(0, 120)}`);
    const unique = new RegExp(String.raw`^CREATE UNIQUE INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?(?:${ident} )?ON (?:ONLY )?${ident}`, "i").exec(statement);
    if (unique && !created.has(name(unique[2]!))) found.push(`UNIQUE INDEX on ${name(unique[2]!)}`);
    const alter = new RegExp(String.raw`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${ident} (.*)$`, "i").exec(statement);
    if (!alter || created.has(name(alter[1]!)) || /^RENAME\b/i.test(alter[2]!)) continue;
    const table = name(alter[1]!);
    for (const clause of clauses(alter[2]!)) {
      if (/^DROP (?!CONSTRAINT\b)/i.test(clause)) found.push(`${table}: ${clause}`);
      else if (/^ALTER (COLUMN )?\S+ (SET DATA )?TYPE\b/i.test(clause)) found.push(`${table}: ${clause}`);
      else if (/^ALTER (COLUMN )?\S+ SET NOT NULL\b/i.test(clause)) found.push(`${table}: ${clause}`);
      else if (/^ALTER (COLUMN )?\S+ DROP DEFAULT\b/i.test(clause)) found.push(`${table}: ${clause}`);
      else if (/^ADD (COLUMN )?/i.test(clause) && !/^ADD (CONSTRAINT|CHECK|UNIQUE|PRIMARY KEY|FOREIGN KEY|EXCLUDE)\b/i.test(clause)
        && /\bNOT NULL\b/i.test(clause) && !/\b(DEFAULT|GENERATED)\b/i.test(clause)) found.push(`${table}: ${clause}`);
      // NOT VALID only skips the existing rows; N-1's new writes are checked all the same.
      else if (/^ADD (CONSTRAINT \S+ )?(CHECK|UNIQUE|PRIMARY KEY|FOREIGN KEY|EXCLUDE)\b/i.test(clause)
        && !(/^ADD CONSTRAINT \S+ CHECK\b/i.test(clause) && replaced.has(name(clause.split(" ")[2]!)))) found.push(`${table}: ${clause}`);
      else if (/^(ENABLE|FORCE) ROW LEVEL SECURITY\b/i.test(clause)) found.push(`${table}: ${clause}`);
    }
  }
  return found;
}

describe("migrations stay N-1 compatible (release N only adds)", () => {
  it("every migration after the last release is additive or exempted with a reason", async () => {
    const pending = (await loadMigrations()).filter((migration) => migration.filename > LAST_RELEASED_MIGRATION);
    const created = createdObjects(pending.map((migration) => migration.sql));
    const offenders = pending.map((migration) => ({ file: migration.filename, found: nonAdditive(migration.sql, created) }))
      .filter(({ file, found }) => found.length && !EXEMPT[file]);
    expect(offenders, "Release N only adds (docs/agents/migrations-n1-compatible.md): move it to N+1 or exempt it with a reason").toEqual([]);
    for (const [file, reason] of Object.entries(EXEMPT)) {
      expect(reason.trim(), `${file}: exemption reason`).not.toBe("");
      expect(pending.some((migration) => migration.filename === file), `${file}: exempted but not pending (remove it)`).toBe(true);
    }
  });

  it("catches each non-additive change and passes additive ones", () => {
    const breaks = [
      "DROP TABLE old_rows;",
      "ALTER TABLE users DROP COLUMN legacy;",
      "ALTER TABLE users DROP legacy, ADD COLUMN x text;",
      "ALTER TABLE users RENAME COLUMN a TO b;",
      "ALTER TABLE users RENAME TO people;",
      "ALTER TABLE users ALTER COLUMN age TYPE bigint;",
      "ALTER TABLE users ALTER COLUMN email SET NOT NULL;",
      "ALTER TABLE users ALTER COLUMN kind DROP DEFAULT;",
      "ALTER TABLE users ADD COLUMN kind text NOT NULL;",
      "ALTER TABLE users ADD CONSTRAINT users_kind_check CHECK (kind IN ('A', 'B')) NOT VALID;",
      "ALTER TABLE users ADD CONSTRAINT users_room_fk FOREIGN KEY (room_id) REFERENCES rooms(id);",
      "ALTER TABLE users ADD UNIQUE (email);",
      "CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (email);",
      "ALTER TABLE users ENABLE ROW LEVEL SECURITY;",
      "DROP FUNCTION IF EXISTS space_old(text);"
    ];
    for (const sql of breaks) expect(nonAdditive(sql), sql).not.toEqual([]);
    const additive = [
      "CREATE TABLE IF NOT EXISTS t (id text PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('A')));",
      "ALTER TABLE users ADD COLUMN IF NOT EXISTS note text;",
      "ALTER TABLE users ADD COLUMN IF NOT EXISTS shown integer NOT NULL DEFAULT 0, ADD COLUMN y text REFERENCES rooms(id);",
      "CREATE INDEX IF NOT EXISTS users_note_idx ON users (note);",
      "ALTER TABLE users DROP CONSTRAINT IF EXISTS users_kind_check, ALTER COLUMN kind DROP NOT NULL;",
      "ALTER TABLE users DROP CONSTRAINT IF EXISTS users_kind_check;\nALTER TABLE users ADD CONSTRAINT users_kind_check CHECK (kind IN ('A', 'B', 'C'));",
      "DROP INDEX IF EXISTS users_old_idx; DROP POLICY IF EXISTS p ON users;",
      "-- DROP TABLE users; in a comment\nUPDATE users SET note = 'DROP TABLE users;' WHERE note IS NULL;",
      "CREATE OR REPLACE FUNCTION f() RETURNS void AS $fn$ BEGIN DROP TABLE x; END $fn$ LANGUAGE plpgsql;"
    ];
    for (const sql of additive) expect(nonAdditive(sql), sql).toEqual([]);
    const fresh = "CREATE TABLE t (id text); ALTER TABLE t ADD COLUMN k text NOT NULL; ALTER TABLE t ENABLE ROW LEVEL SECURITY; DROP TABLE t;";
    expect(nonAdditive(fresh, createdObjects([fresh]))).toEqual([]);
  });
});
