import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { afterAll, describe, expect, it, vi } from "vitest";
import { registerHeapSnapshotRoutes } from "../src/heap-snapshot-routes.js";
import { summarizeHeapSnapshot } from "../src/heap-snapshot-summary.js";

// The JIT keeps a GC root on an array its loop still fills, so the array would no longer count under its owner (public CI 23/12).
const NO_JIT = ["--no-opt", "--no-maglev"];
const directory = mkdtempSync(join(tmpdir(), "space-heap-test-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("API heap snapshot (PROBLEMS Π12)", () => {
  it("names the object that retains a known allocation, and no string content", async () => {
    const file = join(directory, "known.heapsnapshot");
    execFileSync(process.execPath, [...NO_JIT, "-e", `class LeakyCache { constructor() { this.items = []; } }
      globalThis.leaky = new LeakyCache();
      for (let i = 0; i < 20000; i++) globalThis.leaky.items.push({ id: i, secret: "sk-secret-" + "x".repeat(40) + i });
      require("node:v8").writeHeapSnapshot(${JSON.stringify(file)});`]);
    const summary = await summarizeHeapSnapshot(file, 5);
    expect(summary.retainers[0]).toMatchObject({ name: "LeakyCache", type: "object" });
    expect(summary.retainers[0]!.retainedMb).toBeGreaterThan(1);
    expect(summary.retainers.find((retainer) => retainer.name === "Array")?.path[0]).toBe("LeakyCache.items");
    expect(summary.classes).toHaveLength(5);
    expect(summary.reachableSelfMb).toBeLessThanOrEqual(summary.totalSelfMb);
    expect(JSON.stringify(summary)).not.toContain("sk-secret");
  }, 60_000);

  it("gives the script and line of a closure that retains a big context", async () => {
    const file = join(directory, "closure.heapsnapshot");
    const script = join(directory, "repository-module.cjs");
    writeFileSync(script, `function makeRepository() {
  const rows = [];
  for (let i = 0; i < 20000; i++) rows.push({ id: i, body: "row-body-" + "x".repeat(40) + i });
  return { list: () => rows.length };
}
globalThis.repository = makeRepository();
require("node:v8").writeHeapSnapshot(${JSON.stringify(file)});
`);
    execFileSync(process.execPath, [...NO_JIT, script]);
    const summary = await summarizeHeapSnapshot(file, 10);
    const closure = summary.retainers.find((retainer) => retainer.name === "list()");
    expect(closure).toMatchObject({ name: "list()", type: "closure", at: `${script}:4:18` });
    expect(closure!.path[0]).toBe("Object.list");
    expect(summary.retainers.find((retainer) => retainer.name === "Array" && retainer.retainedMb > 1)?.path.slice(0, 2)).toEqual(["system / Context.rows", `list()@${script}:4:18.context`]);
    expect(JSON.stringify(summary)).not.toContain("row-body-");
  }, 60_000);

  it("is ADMIN only, refuses a heap over the limit, and keeps only the latest 0600 file", async () => {
    let role = "OPERATOR";
    const app = Fastify();
    app.addHook("onRequest", async (request) => { (request as unknown as { user: unknown }).user = { id: "user:admin", email: "someone@example.invalid", role }; });
    const store = { upsertUser: vi.fn(async (user: { id: string }) => user), recordAuditEvent: vi.fn(async () => undefined) };
    const summarize = vi.fn(async () => ({ nodeCount: 1, edgeCount: 0, totalSelfMb: 0, reachableSelfMb: 0, classes: [], retainers: [], top: 3 }));
    registerHeapSnapshotRoutes(app, { store: store as never, routeOptions: {}, directory, summarize });

    expect((await app.inject({ method: "POST", url: "/api/admin/heap-snapshot", payload: {} })).statusCode).toBe(403);
    role = "ADMIN";
    const refused = await app.inject({ method: "POST", url: "/api/admin/heap-snapshot", payload: { maxHeapMb: 64 } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe("HEAP_TOO_LARGE");
    expect(readdirSync(directory).filter((name) => name.startsWith("space-heap-"))).toEqual([]);

    const first = await app.inject({ method: "POST", url: "/api/admin/heap-snapshot", payload: { top: 3 } });
    expect(first.statusCode).toBe(202);
    await vi.waitFor(async () => expect((await app.inject({ method: "GET", url: "/api/admin/heap-snapshot" })).json().latest.status).toBe("READY"));
    const second = await app.inject({ method: "POST", url: "/api/admin/heap-snapshot", payload: { top: 3 } });
    expect(second.statusCode).toBe(202);
    const files = readdirSync(directory).filter((name) => name.startsWith("space-heap-"));
    expect(files).toHaveLength(1);
    expect(statSync(join(directory, files[0]!)).mode & 0o777).toBe(0o600);
    expect(summarize).toHaveBeenLastCalledWith(join(directory, files[0]!), 3);
    await vi.waitFor(async () => {
      const runs = (await app.inject({ method: "GET", url: "/api/admin/heap-snapshot" })).json();
      expect(runs.latest.status).toBe("READY");
      expect(runs.previous.file).toBe(first.json().file);
    });
    expect(store.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: "admin.heap_snapshot.taken" }));
    await app.close();
  }, 120_000);
});
