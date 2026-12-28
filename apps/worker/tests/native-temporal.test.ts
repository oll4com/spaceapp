import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, Connection } from "@temporalio/client";
import { describe, expect, it } from "vitest";
import { freeLoopbackPort } from "@space/db/native-cluster";
import { nativeTemporalStatus, startNativeTemporal, stopNativeTemporal } from "../src/native-temporal.js";

// Needs the temporal CLI binary (SPACE_TEST_TEMPORAL_BIN=<path>); the server CI has none, so it skips there.
const bin = process.env.SPACE_TEST_TEMPORAL_BIN;
describe.skipIf(!bin)("native Temporal on demand", () => {
  it("starts once, counts open workflows, keeps them across a stop and start, and leaves no process", { timeout: 120_000 }, async () => {
    const options = { bin: bin!, dataDir: await mkdtemp(join(tmpdir(), "space-native-temporal-")) };
    try {
      const first = await startNativeTemporal(options);
      expect(first.started).toBe(true);
      expect(await startNativeTemporal(options)).toEqual({ ...first, started: false });
      expect(await nativeTemporalStatus(options)).toEqual({ running: true, port: first.port, openWorkflows: 0 });
      const connection = await Connection.connect({ address: `127.0.0.1:${first.port}` });
      await new Client({ connection }).workflow.start("NoWorker", { taskQueue: "nobody", workflowId: "native-temporal-probe" });
      await connection.close();
      expect(await stopNativeTemporal(options)).toEqual({ stopped: true });
      expect(await nativeTemporalStatus(options)).toEqual({ running: false });
      await startNativeTemporal(options);
      expect((await nativeTemporalStatus(options)).openWorkflows).toBe(1);
      // A crashed run left it up on another port than the one this launch gave the API.
      const port = await freeLoopbackPort();
      expect(await startNativeTemporal({ ...options, port })).toMatchObject({ port, started: true });
      expect(await nativeTemporalStatus(options)).toEqual({ running: true, port, openWorkflows: 1 });
    } finally {
      await stopNativeTemporal(options);
      await rm(options.dataDir, { recursive: true, force: true });
    }
  });
});
