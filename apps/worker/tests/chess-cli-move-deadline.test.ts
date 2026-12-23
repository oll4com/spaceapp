import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// The real CLI runs through sudo and the broker; a node process that never answers stands in for it.
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: () => actual.spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: ["pipe", "pipe", "pipe"] }) };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  // The CLI workspace lives under the install root; only the test's temp folders are created for real.
  return { ...actual, mkdir: (path: string, options: object) => (path.startsWith(tmpdir()) ? actual.mkdir(path, options) : Promise.resolve(undefined)) };
});

const { startChessMoveServer } = await import("../src/chess-cli-move.js");

describe("chess CLI move deadline", () => {
  it("answers 502 with code TIMEOUT when the CLI does not answer in time", async () => {
    const dir = await mkdtemp(join(tmpdir(), "chess-deadline-"));
    const socketPath = join(dir, "worker.sock");
    const server = await startChessMoveServer(socketPath);
    try {
      const body = JSON.stringify({ runtimeId: "cli:claude", model: "sonnet", effort: null, claudeProfile: null, prompt: "move", timeoutMs: 1_000 });
      const answer = await new Promise<{ status: number; payload: unknown }>((resolve, reject) => {
        const call = request({ socketPath, path: "/move", method: "POST", headers: { "content-type": "application/json" } }, (response) => {
          let data = "";
          response.on("data", (chunk) => { data += chunk; });
          response.on("end", () => resolve({ status: response.statusCode ?? 0, payload: JSON.parse(data) }));
        });
        call.on("error", reject);
        call.end(body);
      });
      expect(answer).toEqual({ status: 502, payload: { error: "No answer within 1 s.", code: "TIMEOUT" } });
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
