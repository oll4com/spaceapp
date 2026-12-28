import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryMonitoringCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import type { NotificationRaiseInput } from "@space/contracts";
import type { MonitoringCollector } from "../src/monitoring-copilot/collector.js";
import { createNousLogHealth, NOUS_PROBLEM_WINDOW_MS, NOUS_STALL_MS } from "../src/monitoring-copilot/nous-log-health.js";
import { createMonitoringCopilotService } from "../src/monitoring-copilot/service.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

const T0 = Date.parse("2026-12-08T10:00:00.000Z");
const line = (step: Record<string, unknown>) => `${JSON.stringify(step)}\n`;

async function stepLog() {
  const root = await mkdtemp(join(tmpdir(), "space-nous-log-health-"));
  roots.push(root);
  const folder = join(root, encodeURIComponent("user:operator"));
  await mkdir(folder);
  return { root, day: join(folder, "2026-12-08.jsonl"), yesterday: join(folder, "2026-12-07.jsonl") };
}

describe("Nous step-log problems (operator 8/12)", () => {
  it("names failed turns and tool calls for an hour, a stalled tick while Nous is on, and reads only what was added", async () => {
    const { root, day } = await stepLog();
    let now = T0;
    let enabled = true;
    const health = createNousLogHealth({ root, now: () => now, nous: async () => ({ enabled, tickMinutes: 10 }) });
    await writeFile(day, line({ at: "2026-12-08T09:58:00.000Z", step: "tick" })
      + line({ at: "2026-12-08T09:59:00.000Z", step: "turn.end", turnId: "nous_turn:a", status: "DONE" })
      + line({ at: "2026-12-08T09:59:10.000Z", step: "tool", turnId: "nous_turn:a", name: "space_send_to_pane", status: "REFUSED", result: "held" })
      + line({ at: "2026-12-08T09:59:20.000Z", step: "tool", turnId: "nous_turn:a", name: "space_send_to_pane", status: "FAILED", result: "Request ID was reused with a different payload." })
      + line({ at: "2026-12-08T09:59:30.000Z", step: "turn.end", turnId: "nous_turn:b", status: "FAILED", error: "Gemini returned HTTP 403." }));
    const first = await health("user:operator");
    expect(first.map((problem) => problem.key)).toEqual(["tool:space_send_to_pane", "turn-failed"]);
    expect(first[1]!.body).toContain("Gemini returned HTTP 403.");
    expect(first[1]!.body).toContain("--turn nous_turn:b");
    // A later failure is counted once (only the new bytes are read), the card keeps one key.
    await appendFile(day, line({ at: "2026-12-08T10:00:30.000Z", step: "turn.end", turnId: "nous_turn:c", status: "FAILED", error: "HTTP 503" }));
    now = T0 + 60_000;
    expect((await health("user:operator")).find((problem) => problem.key === "turn-failed")!.title).toBe("2 Nous turns failed in the last hour");
    // An hour after the last failure it clears; with no tick for NOUS_STALL_MS Nous is stalled, unless it is off.
    now = Date.parse("2026-12-08T10:00:30.000Z") + NOUS_PROBLEM_WINDOW_MS;
    expect((await health("user:operator")).map((problem) => problem.key)).toEqual(["stalled"]);
    enabled = false;
    expect(await health("user:operator")).toEqual([]);
    enabled = true;
    now += NOUS_STALL_MS - 60_000;
    expect(await health("user:operator")).toEqual([]);
    await appendFile(day, line({ at: new Date(now).toISOString(), step: "tick" }));
    now += NOUS_STALL_MS - 60_000;
    expect(await health("user:operator")).toEqual([]);
  });

  it("finishes the old day's file at midnight before reading the new one", async () => {
    const { root, day, yesterday } = await stepLog();
    let now = Date.parse("2026-12-07T23:59:00.000Z");
    const health = createNousLogHealth({ root, now: () => now, nous: async () => ({ enabled: true, tickMinutes: 10 }) });
    await writeFile(yesterday, line({ at: "2026-12-07T23:58:00.000Z", step: "tick" }));
    expect(await health("user:operator")).toEqual([]);
    await appendFile(yesterday, line({ at: "2026-12-07T23:59:50.000Z", step: "tool", name: "space_web_read", status: "FAILED", result: "timeout" }));
    await writeFile(day, line({ at: "2026-12-08T00:00:10.000Z", step: "tick" }));
    now = Date.parse("2026-12-08T00:01:00.000Z");
    expect((await health("user:operator")).map((problem) => problem.key)).toEqual(["tool:space_web_read"]);
  });

  it("raises a MONITORING_NOUS card and a brief per problem in the watch, and closes it when it clears", async () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Monitoring", initialPaneCount: 0 });
    (room as { ownerUserId?: string }).ownerUserId = "user:operator";
    store.createPane({ roomId: room.id, title: "Monitoring Copilot", mode: "MONITORING_COPILOT", terminalRuntimeId: "cli:claude" });
    const raised: NotificationRaiseInput[] = [], resolved: string[] = [];
    let problems = [{ key: "turn-failed", title: "1 Nous turn failed in the last hour", body: "Last at 09:59 UTC: HTTP 403." }];
    let cardStatus = "OPEN";
    const repository = new InMemoryMonitoringCopilotRepository();
    const service = createMonitoringCopilotService({
      repository, collector: {} as MonitoringCollector, collectorConfig: { network: null, defaults: null },
      store: { updateMonitoringCopilotMetadata: (paneId, metadata) => store.updateMonitoringCopilotMetadata(paneId, metadata), listRooms: () => [room], listPanes: (roomId, closed) => store.listPanes(roomId, closed) },
      notifications: { raise: async (input) => { raised.push(input as NotificationRaiseInput); return {} as never; }, resolve: async (_owner, key) => { resolved.push(key); return 1; },
        unresolvedBySource: async () => raised.slice(-1).map((card) => ({ ...card, status: cardStatus, link: { target: "event:first" } })) as never },
      nousHealth: async () => problems
    });
    await service.watch();
    await service.watch();
    expect(raised.map((card) => [card.kind, card.severity, card.dedupeKey])).toEqual([["MONITORING_NOUS", "ATTENTION", "monitoring:nous:turn-failed"]]);
    const pane = store.listPanes(room.id)[0]!;
    const briefs = (await repository.listEvents("user:operator", pane.id, {})).filter((event) => event.type === "BRIEF");
    expect(briefs.map((brief) => [brief.status, brief.payload.nousCheck])).toEqual([["PENDING", "turn-failed"]]);
    // A later count refreshes the unread card in place (same key and link, no new brief); an acknowledged card is left alone.
    problems = [{ ...problems[0]!, title: "2 Nous turns failed in the last hour" }];
    await service.watch();
    expect(raised.map((card) => [card.title, card.dedupeKey, card.link?.target])).toEqual([["1 Nous turn failed in the last hour", "monitoring:nous:turn-failed", raised[0]!.link?.target],
      ["2 Nous turns failed in the last hour", "monitoring:nous:turn-failed", "event:first"]]);
    cardStatus = "ACKED";
    problems = [{ ...problems[0]!, title: "3 Nous turns failed in the last hour" }];
    await service.watch();
    expect(raised).toHaveLength(2);
    expect((await repository.listEvents("user:operator", pane.id, {})).filter((event) => event.type === "BRIEF")).toHaveLength(1);
    problems = [];
    await service.watch();
    expect(resolved).toEqual(["monitoring:nous:turn-failed"]);
    // 22/12: back while its brief waits, it raises its card again and briefs nobody twice.
    problems = [{ key: "turn-failed", title: "4 Nous turns failed in the last hour", body: "HTTP 403." }];
    await service.watch();
    expect(raised).toHaveLength(3);
    expect((await repository.listEvents("user:operator", pane.id, { types: ["BRIEF"] }))).toHaveLength(1);
  });
});
