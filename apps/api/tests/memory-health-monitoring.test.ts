import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryMonitoringCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import type { NotificationRaiseInput } from "@space/contracts";
import type { MonitoringCollector } from "../src/monitoring-copilot/collector.js";
import { MEMORY_GRAPH_LAG_MS, memoryHealthProblems, type MemoryProblem } from "../src/monitoring-copilot/memory-health.js";
import { createMonitoringCopilotService } from "../src/monitoring-copilot/service.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function memoryDir() {
  const root = await mkdtemp(join(tmpdir(), "space-memory-health-"));
  roots.push(root);
  const monthly = join(root, "space_memory_2026-12.md"), index = join(root, "space_memory.md"), graph = join(root, "graph");
  await writeFile(monthly, "# Space Memory 2026-12\n");
  await writeFile(index, "- `space_memory_2026-12.md` — current write target\n");
  await mkdir(graph);
  await writeFile(join(graph, "snapshot.json"), "{}");
  await writeFile(join(graph, "snapshot-all-months.json"), "{}");
  const options = { indexPath: index, writePath: monthly, graphRoot: graph, env: { SPACE_MEMORY_MONTHLY_PATH: monthly }, now: () => Date.now() };
  return { root, monthly, index, graph, options };
}

describe("Space Memory health checks", () => {
  it("finds nothing on healthy memory", async () => {
    const { options } = await memoryDir();
    expect(await memoryHealthProblems(options)).toEqual([]);
  });

  it("names a stale graph (5/12: the all-months refresh failed since 12/11), a stale index, a stuck lock and an API on last month's file", async () => {
    const { monthly, index, graph, options } = await memoryDir();
    const old = new Date(Date.now() - MEMORY_GRAPH_LAG_MS - 3_600_000);
    await utimes(join(graph, "snapshot-all-months.json"), old, old);
    await writeFile(index, "- `space_memory_2026-10.md` — current write target\n");
    await writeFile(`${monthly}.lock`, "123");
    await utimes(`${monthly}.lock`, old, old);
    const keys = (await memoryHealthProblems({ ...options, writePath: join(options.graphRoot, "space_memory_2026-11.md") })).map((problem) => problem.key);
    expect(keys.sort()).toEqual(["api-month", "graph:snapshot-all-months.json", "index", "lock"]);
  });

  it("reports a missing graph snapshot", async () => {
    const { graph, options } = await memoryDir();
    await rm(join(graph, "snapshot.json"));
    expect((await memoryHealthProblems(options)).map((problem) => problem.title)).toEqual(["Space Memory graph snapshot.json is missing"]);
  });
});

describe("Space Memory problems in the Monitoring Copilot watch", () => {
  it("raises one card and one brief per problem, repeats neither while it lasts, and closes the card when it clears", async () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Monitoring", initialPaneCount: 0 });
    (room as { ownerUserId?: string }).ownerUserId = "user:operator";
    store.createPane({ roomId: room.id, title: "Monitoring Copilot", mode: "MONITORING_COPILOT", terminalRuntimeId: "cli:claude" });
    const raised: NotificationRaiseInput[] = [], resolved: string[] = [];
    let problems: MemoryProblem[] = [{ key: "lock", title: "Space Memory saves are blocked by a stuck lock", body: "held since 05:00 UTC" }];
    const repository = new InMemoryMonitoringCopilotRepository();
    const service = createMonitoringCopilotService({
      repository, collector: {} as MonitoringCollector, collectorConfig: { network: null, defaults: null },
      store: { updateMonitoringCopilotMetadata: (paneId, metadata) => store.updateMonitoringCopilotMetadata(paneId, metadata), listRooms: () => [room], listPanes: (roomId, closed) => store.listPanes(roomId, closed) },
      notifications: { raise: async (input) => { raised.push(input as NotificationRaiseInput); return {} as never; }, resolve: async (_owner, key) => { resolved.push(key); return 1; } },
      memoryHealth: async () => problems
    });
    await service.watch();
    await service.watch();
    expect(raised.map((card) => [card.kind, card.severity, card.dedupeKey])).toEqual([["MONITORING_MEMORY", "ATTENTION", "monitoring:memory:lock"]]);
    const pane = store.listPanes(room.id)[0]!;
    const briefs = (await repository.listEvents("user:operator", pane.id, {})).filter((event) => event.type === "BRIEF");
    expect(briefs.map((brief) => [brief.status, brief.payload.memoryCheck])).toEqual([["PENDING", "lock"]]);
    problems = [];
    await service.watch();
    expect(resolved).toEqual(["monitoring:memory:lock"]);
  });
});
