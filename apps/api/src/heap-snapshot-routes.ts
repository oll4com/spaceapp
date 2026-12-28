import type {} from "./request-context.js";
import { execFile } from "./safe-child-process.js";
import { chmod, readdir, rm, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { writeHeapSnapshot } from "node:v8";
import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { SpaceStore } from "@space/runtime";
import type { HeapSnapshotSummary } from "./heap-snapshot-summary.js";
import { sendApiError } from "./http-errors.js";
import { recordAudit } from "./request-audit.js";
import { parseBody } from "./route-parsing.js";

const MB = 2 ** 20;
const PREFIX = "space-heap-";
const summaryScript = fileURLToPath(new URL(`./heap-snapshot-summary${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`, import.meta.url));
const requestSchema = z.object({
  // The snapshot pauses the API for seconds and needs about its heap again in memory and on disk: above this heap it is refused.
  maxHeapMb: z.number().int().min(64).max(16_384).default(3072),
  top: z.number().int().min(1).max(500).default(30)
}).strict();

type HeapSnapshotRun = {
  file: string; startedAt: string; heapUsedMb: number; fileMb: number; writeMs: number;
  status: "SUMMARIZING" | "READY" | "FAILED"; summary: HeapSnapshotSummary | null; error: string | null;
};

/**
 * PROBLEMS Π12 (18/12): an ADMIN heap snapshot of this API process, written to its own /tmp (PrivateTmp, mode 0600; the previous one is
 * removed) and summarized by a separate process into the biggest classes and retainers, no string contents. The POST answers once the
 * file is written; GET answers the latest run and the one before it, for comparing two runs.
 */
export function registerHeapSnapshotRoutes(app: FastifyInstance, deps: {
  store: Pick<SpaceStore, "upsertUser" | "recordAuditEvent">; routeOptions: RouteShorthandOptions;
  directory?: string; summarize?: (file: string, top: number) => Promise<HeapSnapshotSummary>;
}) {
  const directory = deps.directory ?? tmpdir();
  const summarize = deps.summarize ?? (async (file: string, top: number) => {
    const { stdout } = await promisify(execFile)(process.execPath, ["--max-old-space-size=8192", summaryScript, file, String(top)],
      { maxBuffer: 64 * MB, timeout: 30 * 60_000 });
    return JSON.parse(stdout) as HeapSnapshotSummary;
  });
  const runs: HeapSnapshotRun[] = [];
  app.get("/api/admin/heap-snapshot", deps.routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Heap snapshots require the ADMIN role.");
    return { latest: runs[0] ?? null, previous: runs[1] ?? null };
  });
  app.post("/api/admin/heap-snapshot", deps.routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Heap snapshots require the ADMIN role.");
    const input = parseBody(requestSchema, request.body ?? {});
    if (runs[0]?.status === "SUMMARIZING") return sendApiError(reply, 409, "HEAP_SNAPSHOT_BUSY", "The previous heap snapshot is still being summarized.");
    const heapUsedMb = Math.round(process.memoryUsage().heapUsed / MB);
    if (heapUsedMb > input.maxHeapMb) {
      return sendApiError(reply, 409, "HEAP_TOO_LARGE", `The heap is ${heapUsedMb} MB, over maxHeapMb ${input.maxHeapMb}; no snapshot was taken.`);
    }
    const disk = await statfs(directory);
    const freeMb = Math.floor((disk.bavail * disk.bsize) / MB);
    if (freeMb < heapUsedMb * 3) {
      return sendApiError(reply, 409, "HEAP_SNAPSHOT_NO_SPACE", `${directory} has ${freeMb} MB free, under 3 × the ${heapUsedMb} MB heap; no snapshot was taken.`);
    }
    for (const name of await readdir(directory)) if (name.startsWith(PREFIX)) await rm(join(directory, name), { force: true });
    const startedAt = new Date().toISOString();
    const began = performance.now();
    const file = writeHeapSnapshot(join(directory, `${PREFIX}${startedAt.replace(/[:.]/g, "-")}.heapsnapshot`));
    const writeMs = Math.round(performance.now() - began);
    await chmod(file, 0o600);
    const run: HeapSnapshotRun = { file, startedAt, heapUsedMb, fileMb: Math.round((await stat(file)).size / MB), writeMs,
      status: "SUMMARIZING", summary: null, error: null };
    runs.unshift(run);
    runs.length = Math.min(runs.length, 2);
    await recordAudit(deps.store, request, { action: "admin.heap_snapshot.taken", targetType: "api_process", targetId: String(process.pid),
      metadata: { heapUsedMb, fileMb: run.fileMb, writeMs } });
    request.log.info({ event: "api.heap_snapshot", heapUsedMb, fileMb: run.fileMb, writeMs }, "API heap snapshot written");
    void summarize(file, input.top).then((summary) => { run.summary = summary; run.status = "READY"; }, (error: unknown) => {
      run.status = "FAILED";
      run.error = error instanceof Error ? error.message.slice(0, 500) : "The summary failed.";
    });
    return reply.code(202).send(run);
  });
}
