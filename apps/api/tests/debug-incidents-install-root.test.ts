import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { InMemoryControlRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { createSpaceControl } from "../src/space-control.js";

// Dev lost its incidents: they went to stable's read-only root, and its own var had no live-voice-logs directory.
it("writes and reads debug incidents under the instance's own install root", async () => {
  const installRoot = await mkdtemp(join(tmpdir(), "debug-incidents-"));
  try {
    const service = createSpaceControl({ installRoot, store: new InMemorySpaceStore(), repository: new InMemoryControlRepository(), publish: async () => {}, send: async () => ({}), controller: {} } as never);
    const actor = { id: "operator:one", role: "ADMIN" as const };
    const report = await service.testMcpTools(actor, "room:gone", { tools: ["space_inspect:STATE"] });
    expect(report.failedCount).toBe(1);
    const lines = (await readFile(join(installRoot, "var/live-voice-logs/debug-incidents.jsonl"), "utf8")).trim().split("\n");
    expect(lines.map(line => JSON.parse(line))).toMatchObject([{ operation: "space_test_mcp_tools", roomId: "room:gone", failedCount: 1 }]);
    expect(await service.runDebug(actor)).toMatchObject({ recentIncidentsCount: 1 });
  } finally {
    await rm(installRoot, { recursive: true, force: true });
  }
});
