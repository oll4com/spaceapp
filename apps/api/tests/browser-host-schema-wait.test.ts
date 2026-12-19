import { describe, expect, it, vi } from "vitest";
import { untilSchemaReady } from "../src/browser-host-schema-wait.js";

describe("untilSchemaReady", () => {
  it("waits while the table is missing (42P01) and returns once migrations created it", async () => {
    const run = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("relation does not exist"), { code: "42P01" }))
      .mockResolvedValueOnce("recovered");
    const sleep = vi.fn(async () => undefined);
    await expect(untilSchemaReady(run, sleep)).resolves.toBe("recovered");
    expect(run).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("rethrows every other database error at once", async () => {
    const sleep = vi.fn(async () => undefined);
    await expect(untilSchemaReady(() => Promise.reject(Object.assign(new Error("denied"), { code: "42501" })), sleep)).rejects.toMatchObject({ code: "42501" });
    expect(sleep).not.toHaveBeenCalled();
  });
});
