import { expect, it } from "vitest";
import { workflowStartErrorCode } from "../src/api-metrics.js";
import { connectTemporalClient } from "../src/temporal-client.js";

it("names a workflow start failure from its gRPC code, never from words in its message", () => {
  const grpc = (code: number) => Object.assign(new Error("x"), { code });
  expect(workflowStartErrorCode(grpc(4))).toBe("TEMPORAL_START_TIMEOUT");
  expect(workflowStartErrorCode(new Error("wrapped", { cause: grpc(14) }))).toBe("TEMPORAL_UNAVAILABLE");
  expect(workflowStartErrorCode(new Error("connection timeout setting is invalid"))).toBe("TURN_START_FAILED");
});

it("names a Temporal server that does not answer", async () => {
  const error = await connectTemporalClient({ address: "127.0.0.1:1", namespace: "default" }).catch((failure: unknown) => failure);
  expect(workflowStartErrorCode(error)).toBe("TEMPORAL_UNAVAILABLE");
}, 15_000);
