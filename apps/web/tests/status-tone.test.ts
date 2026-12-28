import { describe, expect, it } from "vitest";
import { statusTone } from "../src/features/status-tone.js";

describe("statusTone", () => {
  it.each([
    ["VERIFIED", "ok"],
    ["EXECUTED", "ok"],
    ["TOOL_EXECUTION_OK", "ok"],
    ["LIVE", "ok"],
    ["READY", "ok"],
    ["RUNNING", "ok"],
    ["COMPLETE", "ok"],
    ["COMPLETED", "ok"],
    ["WARN", "warn"],
    ["GATED", "warn"],
    ["ERROR", "bad"],
    ["FAILED", "bad"],
    ["BLOCKED", "bad"],
  ] as const)("maps %s to %s", (status, expected) => {
    expect(statusTone(status)).toBe(expected);
  });

  it("maps unknown, empty, and lowercase statuses to muted", () => {
    expect(statusTone("UNKNOWN")).toBe("muted");
    expect(statusTone("")).toBe("muted");
    expect(statusTone("ready")).toBe("muted");
  });
});
