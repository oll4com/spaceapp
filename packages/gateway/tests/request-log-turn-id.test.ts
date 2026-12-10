import type { FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";
import { InMemoryGatewayRepository, type GatewayRequestLogInsert } from "@space/db";
import { requestOrigin } from "../src/client-detect.js";
import { RequestLogWriter } from "../src/request-log-writer.js";

const request = (headers: Record<string, string>) => ({ headers }) as unknown as FastifyRequest;
const log = (at: string, headers: Record<string, string>): GatewayRequestLogInsert => ({
  requestId: `req_${at}`, requestedAt: at, provider: "CLAUDE", accountId: null, apiKeyId: null, model: "claude-opus-5-5", reasoningEffort: null,
  serviceTier: null, transport: "http", status: "success", errorCode: null, latencyMs: 900, firstTokenMs: 200, inputTokens: 1000, cachedInputTokens: 500,
  outputTokens: 100, reasoningTokens: null, costUsd: 0.01, compressionTokensSaved: null, stickyKind: null, stickyKeyHash: null, ...requestOrigin(request(headers))
});

describe("x-space-turn-id (plan coWUp step 4: per-turn LLM calls for the Nous turn trace)", () => {
  it("logs the header's turn and reads one turn's calls back in order, inside the window only", async () => {
    const repository = new InMemoryGatewayRepository();
    const writer = new RequestLogWriter(repository);
    const turn = { "x-space-project": "nous", "x-space-turn-id": "nous_turn:0123456789abcdef01234567" };
    writer.add(log("2030-01-10T11:00:02.000Z", turn));
    writer.add(log("2030-01-10T11:00:01.000Z", turn));
    writer.add(log("2030-01-10T11:00:03.000Z", { ...turn, "x-space-turn-id": "nous_turn:other" }));
    writer.add(log("2030-01-10T11:00:04.000Z", { "x-space-project": "nous" }));
    writer.add(log("2030-01-10T12:30:00.000Z", turn));
    await writer.flush();
    const rows = await repository.turnRequestLogs("nous_turn:0123456789abcdef01234567", "2030-01-10T11:00:00.000Z", "2030-01-10T12:00:00.000Z");
    expect(rows.map((row) => [row.requestedAt, row.model, row.inputTokens, row.cachedInputTokens, row.outputTokens, row.latencyMs, row.costUsd])).toEqual([
      ["2030-01-10T11:00:01.000Z", "claude-opus-5-5", 1000, 500, 100, 900, 0.01], ["2030-01-10T11:00:02.000Z", "claude-opus-5-5", 1000, 500, 100, 900, 0.01]]);
  });

  it("drops a turn id that is not a plain id (a correlation id, never auth or free text)", () => {
    for (const bad of ["", "   ", "a b", "x\r\ny", "nous_turn:" + "x".repeat(120), "<script>"])
      expect(requestOrigin(request({ "x-space-turn-id": bad })).turnId).toBeNull();
    expect(requestOrigin(request({ "x-space-turn-id": " nous_turn:abc " })).turnId).toBe("nous_turn:abc");
    expect(requestOrigin(request({})).turnId).toBeNull();
  });
});
