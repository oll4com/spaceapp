import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { buildNativeTemplate, nativeDatabaseUrl, removeStalePidFile, startNativeCluster, stopNativeCluster } from "../src/native-cluster.js";

// Needs Postgres 17 + pgvector server binaries (SPACE_TEST_PG_BIN=<bin dir>); the server CI has none, so it skips there.
const binDir = process.env.SPACE_TEST_PG_BIN;
const root = binDir ? await mkdtemp(join(tmpdir(), "space-native-pg-")) : "";

describe.skipIf(!binDir)("native cluster", () => {
  const password = randomBytes(16).toString("hex");
  const options = { binDir: binDir!, dataDir: join(root, "data"), password };
  afterAll(async () => {
    await stopNativeCluster(options).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });

  it("creates, migrates and restarts a loopback cluster, and a template copy takes a new password", { timeout: 120_000 }, async () => {
    const first = await startNativeCluster(options);
    expect(first).toMatchObject({ source: "initdb", backup: null });
    expect(first.applied.length).toBeGreaterThan(100);
    await stopNativeCluster(options);
    expect(await startNativeCluster(options)).toMatchObject({ source: "existing", applied: [] });
    await stopNativeCluster(options);

    const template = { ...options, dataDir: join(root, "template") };
    await buildNativeTemplate(template);
    const copy = { ...options, dataDir: join(root, "copy"), templateDir: template.dataDir, password: randomBytes(16).toString("hex") };
    const started = await startNativeCluster(copy);
    expect(started).toMatchObject({ source: "template", applied: [] });
    const client = new pg.Client({ connectionString: nativeDatabaseUrl(copy.password, started.port) });
    await client.connect();
    const { rows } = await client.query("SELECT extname FROM pg_extension WHERE extname IN ('vector', 'pgcrypto') ORDER BY 1");
    await client.end();
    expect(rows.map((row) => row.extname)).toEqual(["pgcrypto", "vector"]);
    await expect(new pg.Client({ connectionString: nativeDatabaseUrl(password, started.port) }).connect()).rejects.toThrow(/password/);
    await stopNativeCluster(copy);
  });
});

describe("stale postmaster.pid", () => {
  it("goes only when it was written before the machine's last boot", async () => {
    const dir = await mkdtemp(join(tmpdir(), "space-native-pid-"));
    const file = join(dir, "postmaster.pid");
    const pidFile = (started: number) => writeFile(file, `598\n${dir}\n${started}\n49155\n\n127.0.0.1\n`);
    try {
      await pidFile(3_000);
      expect(await removeStalePidFile(dir, 2_000)).toBe(false);
      expect(existsSync(file)).toBe(true);
      await pidFile(1_000);
      expect(await removeStalePidFile(dir, 2_000)).toBe(true);
      expect(existsSync(file)).toBe(false);
      expect(await removeStalePidFile(dir, 2_000)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
