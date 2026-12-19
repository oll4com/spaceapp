import { describe, expect, it } from "vitest";
import type { FastifyRequest } from "fastify";
import { latestRunStart, requestRunStarter } from "../src/copilot-run-starter.js";
import { spaceControlInvokeHeader } from "../src/space-control-token.js";

const request = (extra: object) => ({ headers: {}, ...extra }) as unknown as FastifyRequest;

describe("copilot run starter (operator 19/12)", () => {
  it("tells the operator's Start from Space Control's and an agent's", () => {
    expect(requestRunStarter(request({}))).toBe("OPERATOR");
    expect(requestRunStarter(request({ headers: { [spaceControlInvokeHeader]: "1" } }))).toBe("SPACE_CONTROL");
    expect(requestRunStarter(request({ sessionPrincipal: { id: "x" } }))).toBe("AGENT");
    expect(requestRunStarter(request({ user: { brokerScope: "ADMIN_ACTION:x" } }))).toBe("AGENT");
  });
  it("reads the active run's latest start, never another run's or an unmarked one", async () => {
    const event = (runId: string, payload: Record<string, unknown>) => async () => [{ runId, payload, createdAt: "2026-12-19T10:00:00.000Z" }];
    expect(await latestRunStart("r1", event("r1", { startedBy: "SCHEDULE" }))).toEqual({ by: "SCHEDULE", at: "2026-12-19T10:00:00.000Z" });
    expect(await latestRunStart("r1", event("r0", { startedBy: "SCHEDULE" }))).toBeNull();
    expect(await latestRunStart("r1", event("r1", { byOperator: true }))).toBeNull();
    expect(await latestRunStart(null, event("r1", { startedBy: "OPERATOR" }))).toBeNull();
  });
});
