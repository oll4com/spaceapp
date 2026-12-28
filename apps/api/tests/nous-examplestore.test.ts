import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clipboardItemSchema, UBX_GOAL_ID, UBX_PLAN_IDS, UBX_REFRESH_MS, exampleStoreReportSchema, type ExampleStoreSnapshot } from "@space/contracts";
import { createExampleStore, readExampleStoreSnapshot, registerExampleStoreRoute, exampleStorePlans, UBX_SNAPSHOT_STALE_MS } from "../src/nous/examplestore.js";
import { nousToolDefinitions } from "../src/nous/tool-definitions.js";
import { wireExampleStore } from "../src/nous/examplestore-wiring.js";

const NOW = Date.parse("2026-12-20T13:00:00Z");
const AT = new Date(NOW).toISOString();
const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true }))); });
async function snapshot(data?: unknown) {
  const folder = await mkdtemp(join(tmpdir(), "space-ubx-")); folders.push(folder);
  const path = join(folder, "snapshot.json");
  if (data !== undefined) await writeFile(path, JSON.stringify(data));
  return path;
}
const plan = (id: string, dependsOn: string[] = []) => clipboardItemSchema.parse({ id, text: "Project work", title: id,
  source: "PLAN", dependsOn, occurrenceCount: 1, characterCount: 12, createdAt: AT, lastUsedAt: AT });
const data: ExampleStoreSnapshot = { schemaVersion: 1, generatedAt: AT, sources: [{ id: "sales", label: "Sales", state: "UNREAD", observedAt: null,
  detail: "Not read: network account unavailable", metrics: [{ id: "approved", label: "Approved", value: null, unit: "EUR" }], tables: [] }] };
const dependencies = () => ({ now: () => NOW, store: { listClipboardItems: vi.fn(async () => ({ items: [], total: 0 })),
  listTaskItems: vi.fn(async () => ({ items: [], total: 0 })) }, goal: vi.fn(async () => null), decisions: vi.fn(async () => []),
  notifications: vi.fn(async () => []), requests: vi.fn(async () => []) });

describe("ExampleStore read model", () => {
  it("keeps unavailable sales unknown and marks an overdue collector separately from source reads", async () => {
    const file = await snapshot({ ...data, sources: [...data.sources, { ...data.sources[0], id: "traffic", label: "Traffic", state: "OK", observedAt: AT }] });
    const sources = await readExampleStoreSnapshot(file, NOW + UBX_SNAPSHOT_STALE_MS + 1);
    expect(sources.find((entry) => entry.id === "sales")).toMatchObject({ state: "UNREAD", metrics: [{ value: null }] });
    expect(sources.find((entry) => entry.id === "traffic")).toMatchObject({ state: "STALE", observedAt: AT });
    expect(sources.find((entry) => entry.id === "site")).toMatchObject({ state: "UNREAD", observedAt: null });
  });

  it("rejects invalid snapshots and future timestamps without exposing input or exception text", async () => {
    const path = await snapshot({ ...data, credential: "private-value" });
    const invalid = await readExampleStoreSnapshot(path, NOW);
    expect(invalid.every((entry) => entry.state === "ERROR")).toBe(true);
    expect(JSON.stringify(invalid)).not.toContain("private-value");
    await writeFile(path, JSON.stringify({ ...data, generatedAt: new Date(NOW + 10 * UBX_SNAPSHOT_STALE_MS).toISOString() }));
    expect((await readExampleStoreSnapshot(path, NOW)).every((entry) => entry.state === "ERROR")).toBe(true);
  });

  it("never reads operator files or stores for another owner or a public installation, even after caching private data", async () => {
    const deps = { ...dependencies(), snapshotPath: await snapshot(data) };
    const service = createExampleStore(deps);
    await service.report("user:operator");
    deps.store.listClipboardItems.mockClear();
    const other = await service.report("user:another");
    expect(other.sources.map((entry) => entry.id)).toEqual(["access"]);
    expect(deps.store.listClipboardItems).not.toHaveBeenCalled();
    expect(JSON.stringify(other)).not.toContain("network account");
    const publicDeps = { ...dependencies(), publicDistribution: true };
    await createExampleStore(publicDeps).report("user:operator");
    expect(publicDeps.goal).not.toHaveBeenCalled();
  });

  it("uses ID relationships through all dependency levels and ignores matching words", () => {
    const first = plan(UBX_PLAN_IDS[0], ["clipboard:dependency"]);
    const child = plan("clipboard:child", [first.id]);
    const dependency = plan("clipboard:dependency");
    const unrelated = { ...plan("clipboard:unrelated"), title: "ExampleStore" };
    expect(exampleStorePlans([unrelated, child, dependency, first], null).map((entry) => entry.id)).toEqual([child.id, dependency.id, first.id]);
  });

  it("pages all plans, shares concurrent reads, and preserves task read failures", async () => {
    const deps = dependencies();
    deps.store.listClipboardItems.mockImplementation(async (_owner?: unknown, query?: { page?: number }) => ({
      items: query?.page === 1 ? [plan("clipboard:unrelated")] : [plan(UBX_PLAN_IDS[0])], total: 2
    }));
    deps.store.listTaskItems.mockRejectedValue(new Error("do not expose"));
    const service = createExampleStore({ ...deps, snapshotPath: await snapshot(data) });
    const [first, second] = await Promise.all([service.report("user:operator"), service.report("user:operator")]);
    expect(first).toBe(second);
    expect(deps.store.listClipboardItems).toHaveBeenCalledTimes(2);
    expect(first.sources.find((entry) => entry.id === "work")?.state).toBe("ERROR");
    expect(JSON.stringify(first)).not.toContain("do not expose");
    expect(exampleStoreReportSchema.parse(first)).toMatchObject({ goalId: UBX_GOAL_ID, refreshMs: UBX_REFRESH_MS });
  });

  it("totals the campaigns and leaves a total unknown when one campaign was not read", async () => {
    const stats = { byStatus: { SENT: 5 }, bounced: { hard: 0, soft: 0 }, replied: 1, complained: 0 };
    const campaigns = { campaigns: vi.fn(async () => ["a", "b"].map((id) => ({ id, name: id, status: "SENT", senderId: "msender:xSCl6N3IieNN" }))),
      stats: vi.fn(async () => stats), list: vi.fn(async () => ({ health: { sendable: 7 } })) };
    const values = async () => {
      const report = await createExampleStore({ ...dependencies(), campaigns: campaigns as never, snapshotPath: await snapshot(data) }).report("user:operator");
      return report.sources.find((entry) => entry.id === "campaigns")!.metrics.map((metric) => metric.value);
    };
    expect(await values()).toEqual([7, 10, 2]);
    campaigns.stats.mockRejectedValueOnce(new Error("down"));
    campaigns.list.mockRejectedValueOnce(new Error("down"));
    expect(await values()).toEqual([null, null, null]);
  });

  it("keeps the authenticated API and the shared service on the same report with no-store caching", async () => {
    const service = createExampleStore({ ...dependencies(), snapshotPath: await snapshot(data) });
    const app = Fastify();
    registerExampleStoreRoute(app, service, { routeOptions: {}, owner: async (request) => {
      if (request.headers.authorization !== "test-person") throw Object.assign(new Error("Sign in"), { statusCode: 401 });
      return "user:operator";
    } });
    try {
      expect((await app.inject({ url: "/api/nous/examplestore" })).statusCode).toBe(401);
      const response = await app.inject({ url: "/api/nous/examplestore", headers: { authorization: "test-person" } });
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json().report).toEqual(await service.report("user:operator"));
    } finally { await app.close(); }
  });

  it("names each table with its row count and gives a source's rows on demand (22/12: 128k characters a read)", async () => {
    const table = { id: "stores", label: "Clicks by store", columns: [{ id: "store", label: "Store" }], rows: [{ id: "a", cells: { store: "Shop A" } }, { id: "b", cells: { store: "Shop B" } }] };
    const service = createExampleStore({ ...dependencies(), snapshotPath: await snapshot({ ...data, sources: [{ ...data.sources[0], tables: [table] }] }) } as never);
    const report = await service.report("user:operator");
    const all = JSON.parse((await service.status("user:operator")).result);
    expect(all.sources.map((entry: { id: string }) => entry.id)).toEqual(report.sources.map((entry) => entry.id));
    expect(all.sources.find((entry: { id: string }) => entry.id === "sales")).toEqual({ ...report.sources.find((entry) => entry.id === "sales"), tables: [{ id: "stores", label: "Clicks by store", rows: 2 }] });
    for (const entry of report.sources) expect(JSON.parse((await service.status("user:operator", entry.id)).result)).toEqual(entry);
    const ids = report.sources.map((entry) => entry.id);
    expect(nousToolDefinitions({ copilots: true }).find((tool) => tool.name === "space_ubx_status")!.description).toContain(`(${ids.slice(0, -1).join(", ")} or ${ids.at(-1)})`);
    expect(await service.status("user:operator", "nope")).toMatchObject({ ok: false, result: expect.stringContaining("sales") });
  });

  it("reads the operator's requests once per report, however many there are (39 full derives, 22/12)", async () => {
    const deps = dependencies(), app = Fastify();
    const all = Array.from({ length: 250 }, (_, index) => ({ messageId: `nous_msg:${index}`, planIds: [] }));
    const requests = {
      page: vi.fn(async (_owner: string, { before, limit }: { before?: string; limit: number }) => {
        const rest = all.slice(before ? all.findIndex((row) => row.messageId === before) + 1 : 0);
        return { requests: rest.slice(0, limit), hasMore: rest.length > limit };
      }),
      since: vi.fn(async () => all)
    };
    const service = wireExampleStore(app, { store: deps.store, notifications: { list: async () => [] }, copilots: {}, config: {}, routeOptions: {} } as never,
      { listDecisions: deps.decisions } as never, { get: deps.goal }, requests as never, async () => "user:operator");
    try {
      await service.report("user:operator");
      expect(requests.page.mock.calls.length + requests.since.mock.calls.length).toBe(1);
      expect(requests.since).toHaveBeenCalledWith("user:operator", "");
    } finally { await app.close(); }
  });
});
