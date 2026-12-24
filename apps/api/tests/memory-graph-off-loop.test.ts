import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createMemoryGraphService } from "../src/memory-graph-service.js";

vi.mock("@space/memory-graph", async (original) => ({
  ...(await original<typeof import("@space/memory-graph")>()),
  buildMemoryGraphSnapshot: () => { throw new Error("built on the API event loop"); }
}));

it("builds the current snapshot in a child process, from its one monthly file (23/12: 3.8 minutes of frozen API)", async () => {
  const root = await mkdtemp(join(tmpdir(), "space-memory-api-off-loop-"));
  const indexPath = join(root, "space_memory.md");
  const monthlyPath = join(root, "space_memory_2026-07.md");
  await writeFile(indexPath, "# Memory\n");
  await writeFile(monthlyPath, "# July\n\n## 2026-07-13 08:00 EEST - Current fact\n\n- body\n");
  await writeFile(join(root, "space_memory_2026-06.md"), "# June\n\n## 2026-06-13 08:00 EEST - Older fact\n\n- body\n");

  const { snapshot, isStale } = await createMemoryGraphService({ rootDir: join(root, "graph"), indexPath, monthlyPath }).getSnapshot();
  expect(isStale).toBe(false);
  expect(snapshot.nodes.filter((node) => node.type === "SOURCE").map((node) => node.sourcePath).sort()).toEqual([indexPath, monthlyPath].sort());
});
