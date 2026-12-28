import { describe, expect, it } from "vitest";
import { InMemoryMonitoringCopilotRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import type { NotificationRaiseInput } from "@space/contracts";
import type { MonitoringCollector } from "../src/monitoring-copilot/collector.js";
import { createQuotaHealth, QUOTA_HEALTH_READ_MS, type QuotaHealthDeps } from "../src/monitoring-copilot/quota-health.js";
import { createMonitoringCopilotService } from "../src/monitoring-copilot/service.js";

const answer = (data: unknown[], extra: object = {}) => async () => ({ data, error: null, isStale: false, ...extra }) as never;
const credit = { left: 1, granted: 2, stale: false };
const healthy: QuotaHealthDeps = { api: answer([]), codex: answer([]), claude: answer([]), antigravity: answer([]), gatewayAccounts: async () => [], enabled: async () => true };

async function keys(deps: Partial<QuotaHealthDeps>) {
  let clock = 0;
  const read = createQuotaHealth({ ...healthy, ...deps }, () => clock);
  expect(await read()).toBeNull();
  clock += QUOTA_HEALTH_READ_MS;
  return (await read())!.map((problem) => problem.key).sort();
}

describe("quota data health", () => {
  it("names every account and API that gives no data", async () => {
    expect(await keys({
      api: answer([
        { id: "amd", label: "AMD Token Lab", status: "ERROR", detail: "The key needs replacing." },
        { id: "azure", label: "Azure", status: "CONNECTED", pooledAccounts: [{ label: "one", status: "PAUSED", credit }, { label: "two", status: "CONNECTED", credit: { ...credit, stale: true } }, { label: "three", status: "CONNECTED" }] }
      ]),
      codex: answer([{ id: "c1", label: "Codex 1", weeklyRemainingPercent: null }, { id: "c2", label: "Codex 2", weeklyRemainingPercent: 0 }]),
      claude: async () => { throw new Error("timed out"); },
      antigravity: answer([], { isStale: true }),
      gatewayAccounts: async () => [{ id: "g1", provider: "CLAUDE", label: "Claude 1", alias: null, status: "REAUTH_REQUIRED", statusReason: null }, { id: "g2", provider: "AMD_TOKEN_LAB", label: "AMD", alias: null, status: "REAUTH_REQUIRED", statusReason: null }] as never
    })).toEqual(["antigravity", "api:amd", "api:azure:1", "api:azure:2", "claude", "codex:c1", "gateway:g1"]);
  });

  it("leaves out states someone chose, spent quotas and a provider that is switched off", async () => {
    expect(await keys({
      api: answer([{ id: "x", label: "X", status: "EXHAUSTED" }, { id: "y", label: "Y", status: "UNCONFIGURED" }]),
      codex: async () => { throw new Error("off"); },
      claude: answer([{ id: "p", label: "P", status: "NOT_CONNECTED" }]),
      antigravity: answer([{ id: "u", label: "U", status: "UNLICENSED" }]),
      gatewayAccounts: async () => [{ id: "g", provider: "CODEX", label: "Codex", alias: null, status: "REAUTH_REQUIRED", statusReason: null }] as never,
      enabled: async (runtimeId) => runtimeId !== "cli:codex"
    })).toEqual([]);
  });

  it("does not report one failed read", async () => {
    let clock = 0, status = "ERROR";
    const read = createQuotaHealth({ ...healthy, api: () => answer([{ id: "x", label: "X", status }])() }, () => clock);
    await read();
    status = "CONNECTED"; clock += QUOTA_HEALTH_READ_MS;
    expect(await read()).toEqual([]);
  });
});

it("tells the Monitoring Copilot once with a card and a brief, keeps the card while unknown and closes it when the data is back", async () => {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Monitoring", initialPaneCount: 0 });
  (room as { ownerUserId?: string }).ownerUserId = "user:operator";
  store.createPane({ roomId: room.id, title: "Monitoring Copilot", mode: "MONITORING_COPILOT", terminalRuntimeId: "cli:claude" });
  const raised: NotificationRaiseInput[] = [], resolved: string[] = [];
  let problems: Array<{ key: string; title: string; body: string }> | null = [{ key: "api:amd", title: "Quotas: no data from AMD Token Lab", body: "The key needs replacing." }];
  const repository = new InMemoryMonitoringCopilotRepository();
  const service = createMonitoringCopilotService({
    repository, collector: {} as MonitoringCollector, collectorConfig: { network: null, defaults: null },
    store: { updateMonitoringCopilotMetadata: (paneId, metadata) => store.updateMonitoringCopilotMetadata(paneId, metadata), listRooms: () => [room], listPanes: (roomId, closed) => store.listPanes(roomId, closed) },
    notifications: { raise: async (input) => { raised.push(input as NotificationRaiseInput); return {} as never; }, resolve: async (_owner, key) => { resolved.push(key); return 1; } },
    quotaHealth: async () => problems
  });
  await service.watch();
  await service.watch();
  expect(raised.map((card) => [card.kind, card.dedupeKey])).toEqual([["MONITORING_QUOTA", "monitoring:quota:api:amd"]]);
  const briefs = (await repository.listEvents("user:operator", store.listPanes(room.id)[0]!.id, {})).filter((event) => event.type === "BRIEF");
  expect(briefs.map((brief) => [brief.status, brief.payload.quotaCheck])).toEqual([["PENDING", "api:amd"]]);
  problems = null;
  await service.watch();
  expect(resolved).toEqual([]);
  problems = [];
  await service.watch();
  expect(resolved).toEqual(["monitoring:quota:api:amd"]);
});
