import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { createSpacePgPool, PostgresSpaceStore } from "../src/space-store.js";
import { disposablePostgresImage } from "./support/disposable-postgres.js";
import { disposablePostgresUnavailableReason } from "./support/disposable-postgres.js";

const postgresUnavailable = disposablePostgresUnavailableReason();

it.skipIf(postgresUnavailable)("deletes interior rooms without immediate unique-index collisions and serializes room compaction", async () => {
  const name = `space-room-order-${randomUUID()}`;
  const docker = (args: string[]) => execFileSync("docker", args, {encoding:"utf8",timeout:30000,stdio:["ignore","pipe","pipe"]}).trim();
  let created = false;
  const root = await mkdtemp(`${tmpdir()}/space-pg-`);
  const socket = `${root}/socket`; await mkdir(socket,{mode:0o777});
  const pool = createSpacePgPool(`postgresql://postgres@localhost/postgres?host=${encodeURIComponent(socket)}`,{max:4});
  try {
    docker(["image","inspect",disposablePostgresImage]);
    docker(["run","--tmpfs","/var/lib/postgresql/data","--detach","--rm","--pull=never","--name",name, "--label", "space.disposable-test=1","--network","none","--mount",`type=bind,source=${socket},target=/var/run/postgresql`,"--env","POSTGRES_HOST_AUTH_METHOD=trust",disposablePostgresImage,"-c","listen_addresses="]); created=true;
    let ready=false;
    for(let i=0;i<60;i++) {try {if(docker(["exec",name,"cat","/proc/1/comm"])!=="postgres")throw Error("Initializing");await pool.query("SELECT 1");ready=true;break;}catch {await new Promise(r=>setTimeout(r,250));}}
    if(!ready)throw Error("Owned PostgreSQL unavailable");
    await pool.query(`CREATE TABLE rooms (id text PRIMARY KEY, name text NOT NULL, description text, project_path text, kind text DEFAULT 'AGENT_PROOF', room_order integer UNIQUE, pane_layout_columns integer DEFAULT 1, pane_layout_height integer DEFAULT 1, pane_cap integer DEFAULT 16, trace_id text DEFAULT 'trace:test', archived_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), owner_user_id text, nous_excluded boolean NOT NULL DEFAULT false, copilots_only boolean NOT NULL DEFAULT false)`);
    // roomSelect reads the owner's panesPerRoom (4648c2613f).
    await pool.query(`CREATE TABLE user_settings (user_id text PRIMARY KEY, settings jsonb NOT NULL DEFAULT '{}')`);
    // Reverse ID/order correlation exercises unique-index collisions during compaction.
    await pool.query(`INSERT INTO rooms(id,name,room_order) SELECT 'room:order-'||(7-n),'Synthetic '||n,n FROM generate_series(7,0,-1) n`);
    await pool.query(`CREATE TABLE panes (id text PRIMARY KEY, room_id text NOT NULL)`);
    await pool.query(`INSERT INTO panes VALUES ('pane:a','room:order-2')`);
    await pool.query(`CREATE TABLE artifacts (id text PRIMARY KEY, room_id text REFERENCES rooms(id) ON DELETE SET NULL, pane_id text REFERENCES panes(id) ON DELETE SET NULL, metadata jsonb NOT NULL DEFAULT '{}', expires_at timestamptz, pinned_at timestamptz, deleted_at timestamptz)`);
    // 4/12 (room Alex failed 3 times, "artifacts_pane_id_fkey"): as on stable, the room's artifacts SET NULL fires before its panes' cascade.
    await pool.query(`ALTER TABLE panes ADD FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE`);
    await pool.query(`INSERT INTO artifacts(id,room_id,pane_id) VALUES ('a:pane','room:order-2','pane:a')`);
    await pool.query(`INSERT INTO artifacts(id,room_id,expires_at,pinned_at) VALUES ('a:plain','room:order-2',NULL,NULL),('a:pinned','room:order-2',NULL,now()),('a:expiring','room:order-2','2030-01-01',NULL),('a:other','room:order-3',NULL,NULL)`);
    const store = new PostgresSpaceStore(pool);
    await store.deleteRoom("room:order-2");
    // A deleted room's unpinned files expire after 7 days so the expiry sweep frees them; pinned, already-expiring and other rooms' stay.
    const artifacts=await pool.query<{id:string;room_id:string|null;days:number|null}>("SELECT id,room_id,round(extract(epoch FROM expires_at-now())/86400)::int AS days FROM artifacts ORDER BY id");
    expect(artifacts.rows).toEqual([{id:"a:expiring",room_id:null,days:expect.any(Number)},{id:"a:other",room_id:"room:order-3",days:null},{id:"a:pane",room_id:null,days:7},{id:"a:pinned",room_id:null,days:null},{id:"a:plain",room_id:null,days:7}]);
    expect(artifacts.rows[0]!.days).toBeGreaterThan(365);
    await Promise.all([store.deleteRoom("room:order-4"),store.deleteRoom("room:order-6")]);
    const remaining=await pool.query<{id:string;room_order:number}>("SELECT id,room_order FROM rooms ORDER BY room_order");
    expect(remaining.rows.map(r=>r.id)).toEqual([7,5,3,1,0].map(n=>`room:order-${n}`));
    expect(remaining.rows.map(r=>r.room_order)).toEqual([0,1,2,3,4]);
  } finally {
    await pool.end();
    if(created){try{docker(["exec","--user","root",name,"chmod","0777","/var/run/postgresql"]);}finally{docker(["rm","--force","--volumes",name]);}}
    await rm(root,{recursive:true,force:true});
  }
},60000);
