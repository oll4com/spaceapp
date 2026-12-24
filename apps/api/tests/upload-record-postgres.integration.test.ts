import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSpacePgPool, PostgresSpaceStore } from "../../../packages/db/src/space-store.js";
import { loadMigrations } from "../../../packages/db/src/migrations.js";
import { applyMigration } from "../../../packages/db/src/migration-runner.js";
import { inspectUploadRecord, recordUploadedArtifact } from "../src/upload-record.js";
import { integrationPostgres } from "../../../packages/db/tests/support/disposable-postgres.js";

const postgres = integrationPostgres(process.env.SPACE_UPLOAD_RECORD_TEST_PG_SOCKET, "upload-record");

describe.skipIf(postgres.skip)("artifact confirmation across a real PostgreSQL transport loss", () => {
  let observer: pg.Pool;
  let socket: string;
  beforeAll(async () => {
    // No DATABASE_URL fallback: this fixture must never use a live store.
    socket = await postgres.socket();
    observer = new pg.Pool({ host: socket, user: "postgres", database: "postgres", max: 1 });
    const client = await observer.connect();
    try {
      await client.query("CREATE TABLE IF NOT EXISTS space_schema_migrations(id text PRIMARY KEY, filename text NOT NULL, applied_at timestamptz DEFAULT now())");
      for (const migration of await loadMigrations()) {
        if (!(await client.query("SELECT id FROM space_schema_migrations WHERE id=$1", [migration.id])).rowCount) {
          await applyMigration(client, migration);
        }
      }
    } finally { client.release(); }
  }, 60_000);
  afterAll(async () => { await observer?.end(); await postgres.stop(); }, 60_000);

  it.each(["COMMIT", "INSERT"] as const)("reconciles after dropping the server's %s acknowledgement", async dropTag => {
    const root = await mkdtemp(join(tmpdir(), "pg-ack-"));
    const connections = new Set<Socket>();
    let dropped = 0;
    let commitsObserved = 0;
    let acceptedConnections = 0;
    // PostgreSQL server frames: tag byte + int32 length (including length field).
    // Withhold CommandComplete and cut the transport. COMMIT has already
    // happened on the server; INSERT is still inside the open transaction.
    const proxy = createServer(downstream => {
      acceptedConnections++;
      const upstream = createConnection(join(socket, ".s.PGSQL.5432"));
      connections.add(downstream); connections.add(upstream);
      const close = () => { downstream.destroy(); upstream.destroy(); };
      for (const peer of [downstream, upstream]) {
        peer.on("error", close);
        peer.on("close", () => { connections.delete(peer); close(); });
      }
      downstream.pipe(upstream);
      let pending = Buffer.alloc(0);
      upstream.on("data", chunk => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 5) {
          const size = pending.readInt32BE(1) + 1;
          if (size < 5 || size > 16 * 1024 * 1024) { close(); return; }
          if (pending.length < size) return;
          const frame = pending.subarray(0, size);
          pending = pending.subarray(size);
          const tag = frame[0] === 67 ? frame.subarray(5, -1).toString("utf8") : "";
          if (tag === "COMMIT") commitsObserved++;
          if (tag.split(" ")[0] === dropTag) { dropped++; close(); return; }
          downstream.write(frame);
        }
      });
    });
    let writer: pg.Pool | undefined;
    const traceId = `trace:pg-ack-${randomUUID()}`;
    const uri = `space-artifact://fixture/${randomUUID()}/file.txt`;
    const body = "Synthetic retained upload bytes.";
    try {
      await new Promise<void>((resolve, reject) => {
        proxy.once("error", reject);
        proxy.listen(join(root, ".s.PGSQL.5432"), resolve);
      });
      writer = createSpacePgPool(`postgresql://postgres@localhost/postgres?host=${encodeURIComponent(root)}`,
        { max: 1, connectionTimeoutMillis: 3000 });
      const store = new PostgresSpaceStore(writer);
      await writeFile(join(root, "file.txt"), body);
      await expect(recordUploadedArtifact(store, { roomId: null, paneId: null, kind: "EXPORT",
        mimeType: "text/plain", storageUri: uri, byteSize: Buffer.byteLength(body),
        sha256: createHash("sha256").update(body).digest("hex"), metadata: {} },
      traceId, join(root, "file.txt"))).rejects.toMatchObject({ code: "UPLOAD_RECORD_UNCERTAIN", statusCode: 503 });
      expect(dropped).toBe(1);
      expect(acceptedConnections).toBe(1);
      expect(commitsObserved).toBe(dropTag === "COMMIT" ? 1 : 0);
      const journals = (await readdir(root)).filter(name => name.startsWith(".upload-record-"));
      expect(journals).toHaveLength(1);
      const result = await inspectUploadRecord(root, join(root, journals[0]!), async storageUri => {
        const query = await observer.query('SELECT id,sha256,byte_size AS "byteSize" FROM artifacts WHERE storage_uri=$1 AND deleted_at IS NULL', [storageUri]);
        return query.rows.map(row => ({ ...row, byteSize: Number(row.byteSize) }));
      });
      expect(result.status).toBe(dropTag === "COMMIT" ? "CONFIRMED" : "AWAITING_CONFIRMATION");
      expect(result.artifactIds).toHaveLength(dropTag === "COMMIT" ? 1 : 0);
      expect(result.fileValid).toBe(true);
      expect(await readFile(join(root, "file.txt"), "utf8")).toBe(body);
      const events = await observer.query("SELECT count(*)::int AS count FROM events WHERE trace_id=$1 AND event_type='ARTIFACT_CREATED'", [traceId]);
      expect(events.rows[0].count).toBe(dropTag === "COMMIT" ? 1 : 0);
      // Inspection is read-only, and the unsuccessful writer was never retried.
      expect(dropped).toBe(1);
      expect((await readdir(root)).filter(name => name.startsWith(".upload-record-"))).toEqual(journals);
    } finally {
      for (const peer of connections) peer.destroy();
      await writer?.end();
      await new Promise<void>(resolve => proxy.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
      // Only the synthetic identities owned by this test are removed.
      await observer.query("DELETE FROM events WHERE trace_id=$1", [traceId]);
      await observer.query("DELETE FROM artifacts WHERE storage_uri=$1", [uri]);
    }
  }, 20_000);
});
