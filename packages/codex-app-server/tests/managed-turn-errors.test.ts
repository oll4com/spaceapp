import { afterEach, describe, expect, it, vi } from "vitest";
import { codexRetryableFailure } from "../src/managed-turn-errors.js";

describe("codexRetryableFailure", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns undefined for non-object input", () => {
    expect(codexRetryableFailure(null)).toBeUndefined();
    expect(codexRetryableFailure("rateLimitExceeded")).toBeUndefined();
    expect(codexRetryableFailure(undefined)).toBeUndefined();
  });

  it("treats a known error code as retryable with no wait given", () => {
    expect(codexRetryableFailure({ code: "rateLimitExceeded" })).toEqual({});
    expect(codexRetryableFailure({ code: "serverOverloaded" })).toEqual({});
  });

  it("reads codexErrorInfo and a numeric retryAfter in seconds from data", () => {
    expect(
      codexRetryableFailure({
        data: { codexErrorInfo: "usageLimitExceeded", retryAfter: 30 }
      })
    ).toEqual({ retryAfterMs: 30000 });
  });

  it("reads a 503 status and a numeric-string retry_after in seconds", () => {
    expect(
      codexRetryableFailure({
        data: { httpStatusCode: 503, retry_after: "1.5" }
      })
    ).toEqual({ retryAfterMs: 1500 });
  });

  it("reads a 429 status and an explicit retryAfterMs unchanged", () => {
    expect(
      codexRetryableFailure({
        data: { httpStatusCode: 429, retryAfterMs: 2500 }
      })
    ).toEqual({ retryAfterMs: 2500 });
  });

  it("treats a model-does-not-exist message as retryable", () => {
    expect(
      codexRetryableFailure({
        message: "The model gpt-x does not exist or you do not have access to it."
      })
    ).toEqual({});
  });

  it("converts a future HTTP-date retryAfter to the difference in ms", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-15T12:00:00Z"));
    const retryAfter = new Date("2026-01-15T12:00:45Z").toUTCString();
    expect(
      codexRetryableFailure({ code: "rateLimitExceeded", retryAfter })
    ).toEqual({ retryAfterMs: 45000 });
  });

  it("drops an HTTP-date retryAfter that is already in the past", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-15T12:00:00Z"));
    const retryAfter = new Date("2026-01-15T11:59:00Z").toUTCString();
    expect(
      codexRetryableFailure({ code: "rateLimitExceeded", retryAfter })
    ).toEqual({});
  });

  it("drops a negative or unparsable retryAfter but stays retryable", () => {
    expect(
      codexRetryableFailure({ code: "rateLimitExceeded", retryAfter: -5 })
    ).toEqual({});
    expect(
      codexRetryableFailure({ code: "rateLimitExceeded", retryAfter: "soon" })
    ).toEqual({});
  });

  it("never retries unknown codes or other HTTP statuses", () => {
    expect(
      codexRetryableFailure({ code: "network_error", message: "socket hang up" })
    ).toBeUndefined();
    expect(
      codexRetryableFailure({ data: { httpStatusCode: 500 } })
    ).toBeUndefined();
  });
});
