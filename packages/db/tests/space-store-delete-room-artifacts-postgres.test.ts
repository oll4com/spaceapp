import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { createSpacePgPool, PostgresSpaceStore } from "../src/space-store.js";
import { disposablePostgresImage, disposablePostgresUnavailableReason } from "./support/disposable-postgres.js";

const postgresUnavailable = disposablePostgresUnavailableReason();

// 13/12: Nous 0.7.0 vanished from Apps/Android when its build room was deleted (room_id NULL, 7-day expiry).
it.skipIf(postgresUnavailable)("keeps a deleted room's Apps/Android release APK in the owner's first room while other files still expire", async () => {
  const name = `space-room-apk-${randomUUID()}`;
  const docker = (args: string[]) => execFileSync("docker", args, { encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"] }).trim();
  let created = false;
  const root = await mkdtemp(`${tmpdir()}/space-pg-`);
  const socket = `${root}/socket`; await mkdir(socket, { mode: 0o777 });
  const pool = createSpacePgPool(`postgresql://postgres@localhost/postgres?host=${encodeURIComponent(socket)}`, { max: 4 });
  try {
    docker(["image", "inspect", disposablePostgresImage]);
    docker(["run", "--tmpfs", "/var/lib/postgresql/data", "--detach", "--rm", "--pull=never", "--name", name, "--label", "space.disposable-test=1", "--network", "none",
      "--mount", `type=bind,source=${socket},target=/var/run/postgresql`, "--env", "POSTGRES_HOST_AUTH_METHOD=trust", disposablePostgresImage, "-c", "listen_addresses="]); created = true;
    let ready = false;
    for (let i = 0; i < 60; i++) { try { if (docker(["exec", name, "cat", "/proc/1/comm"]) !== "postgres") throw Error("Initializing"); await pool.query("SELECT 1"); ready = true; break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
    if (!ready) throw Error("Owned PostgreSQL unavailable");
    await pool.query(`CREATE TABLE rooms (id text PRIMARY KEY, name text NOT NULL, description text, project_path text, kind text DEFAULT 'WORKSPACE', room_order integer UNIQUE, pane_layout_columns integer DEFAULT 1, pane_layout_height integer DEFAULT 1, pane_cap integer DEFAULT 16, trace_id text DEFAULT 'trace:test', archived_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), owner_user_id text, nous_excluded boolean NOT NULL DEFAULT false, copilots_only boolean NOT NULL DEFAULT false)`);
    await pool.query(`CREATE TABLE user_settings (user_id text PRIMARY KEY, settings jsonb NOT NULL DEFAULT '{}')`);
    await pool.query(`INSERT INTO rooms(id,name,room_order,owner_user_id) VALUES ('room:other-user','Other',0,'user:owner-b'),('room:first','First',1,'user:owner-a'),('room:second','Second',2,'user:owner-a'),('room:build','Build',3,'user:owner-a'),('room:lonely','Lonely',4,'user:owner-c')`);
    await pool.query(`CREATE TABLE panes (id text PRIMARY KEY, room_id text NOT NULL REFERENCES rooms(id) ON DELETE CASCADE)`);
    await pool.query(`INSERT INTO panes VALUES ('pane:build','room:build')`);
    await pool.query(`CREATE TABLE artifacts (id text PRIMARY KEY, room_id text REFERENCES rooms(id) ON DELETE SET NULL, pane_id text REFERENCES panes(id) ON DELETE SET NULL, metadata jsonb NOT NULL DEFAULT '{}', expires_at timestamptz, pinned_at timestamptz, deleted_at timestamptz,
      turn_id text, workflow_id text, kind text NOT NULL DEFAULT 'EXPORT', mime_type text NOT NULL DEFAULT 'application/pdf', storage_uri text NOT NULL DEFAULT 'space-artifact://agent-files/file.pdf', sha256 text NOT NULL DEFAULT repeat('0', 64), byte_size bigint NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now())`);
    await pool.query("CREATE TABLE job_apply_profiles (cv_artifact_id text, cover_letter_artifact_id text)");
    await pool.query("INSERT INTO job_apply_profiles VALUES ('a:job-cv', 'a:cover-letter'), (NULL, NULL)");
    await pool.query(`INSERT INTO artifacts(id,room_id,pane_id,metadata) VALUES
      ('a:release','room:build','pane:build','{"folder":"Apps/Android"}'),
      ('a:test-build','room:build','pane:build','{"folder":"Apps/Android/Builds"}'),
      ('a:plain-file','room:build',NULL,'{}'),
      ('a:job-cv','room:build',NULL,'{}'),
      ('a:cover-letter','room:build',NULL,'{}'),
      ('a:lonely-release','room:lonely',NULL,'{"folder":"Apps/Android"}')`);
    const store = new PostgresSpaceStore(pool);
    await store.deleteRoom("room:build");
    await store.deleteRoom("room:lonely");
    const rows = await pool.query<{ id: string; room_id: string | null; days: number | null }>(
      "SELECT id, room_id, round(extract(epoch FROM expires_at-now())/86400)::int AS days FROM artifacts ORDER BY id");
    // The release APK stays listed (owner's first room) and unexpired; a test build and other files keep the 7-day sweep; an owner without rooms left keeps the old expiry.
    expect(rows.rows).toEqual([
      { id: "a:cover-letter", room_id: null, days: 7 },
      { id: "a:job-cv", room_id: null, days: 7 },
      { id: "a:lonely-release", room_id: null, days: 7 },
      { id: "a:plain-file", room_id: null, days: 7 },
      { id: "a:release", room_id: "room:first", days: null },
      { id: "a:test-build", room_id: null, days: 7 }
    ]);
    // The sweep spares the CV and cover letter a job profile names, until the profile names other files.
    const sweep = async () => (await store.deleteExpiredBrowserArtifacts(new Date(Date.now() + 8 * 86_400_000).toISOString())).map((artifact) => artifact.id).sort();
    expect(await sweep()).toEqual(["a:lonely-release", "a:plain-file", "a:test-build"]);
    await pool.query("UPDATE job_apply_profiles SET cv_artifact_id = 'a:job-cv-2' WHERE cv_artifact_id = 'a:job-cv'");
    expect(await sweep()).toEqual(["a:job-cv"]);
  } finally {
    await pool.end();
    if (created) { try { docker(["exec", "--user", "root", name, "chmod", "0777", "/var/run/postgresql"]); } finally { docker(["rm", "--force", "--volumes", name]); } }
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
