import { describe, expect, it, vi } from "vitest";

import { SpaceApiError } from "../src/api.js";
import {
  CLI_CLIENT_EVENT_REPORT_BURST_LIMIT,
  CLI_CLIENT_EVENT_REPORT_INTERVAL_MS,
  CLI_CLIENT_EVENT_REPORT_QUEUE_LIMIT,
  createCliClientEventReporter
} from "../src/cli-client-event-reporter.js";

describe("CLI client event reporter", () => {
  it("stays below the server minute limit under the supported pane burst", () => {
    const firstMinuteMaximum =
      CLI_CLIENT_EVENT_REPORT_BURST_LIMIT +
      Math.floor(60_000 / CLI_CLIENT_EVENT_REPORT_INTERVAL_MS);

    expect(CLI_CLIENT_EVENT_REPORT_QUEUE_LIMIT).toBeGreaterThanOrEqual(512);
    expect(firstMinuteMaximum).toBeLessThanOrEqual(240);
  });

  it("paces overflow and deterministically evicts the oldest queued event", async () => {
    vi.useFakeTimers();
    try {
      const sent: string[] = [];
      const reporter = createCliClientEventReporter(
        async (event) => {
          sent.push(event.paneId);
          return { accepted: true };
        },
        {
          burstLimit: 2,
          intervalMs: 100,
          queueLimit: 3
        }
      );
      const event = (paneId: string) => ({
        event: "SOCKET_READY" as const,
        outcome: "SUCCESS" as const,
        reason: "INITIAL_ATTACH" as const,
        paneId,
        sessionId: null,
        runtimeId: "cli:codex",
        controlState: "AVAILABLE" as const,
        protocolVersion: 2 as const,
        clientMode: "INTERACTIVE" as const,
        clientAt: "2026-07-24T20:00:00.000Z"
      });

      for (const paneId of ["pane:1", "pane:2", "pane:3", "pane:4", "pane:5", "pane:6"]) {
        reporter.report(event(paneId));
      }

      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toEqual(["pane:1", "pane:2"]);
      expect(reporter.pendingCount()).toBe(3);

      await vi.advanceTimersByTimeAsync(300);
      expect(sent).toEqual(["pane:1", "pane:2", "pane:4", "pane:5", "pane:6"]);
      expect(reporter.pendingCount()).toBe(0);
      reporter.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps events through an API restart (502) and sends them in order once Space answers", async () => {
    vi.useFakeTimers();
    try {
      let down = true;
      const sent: string[] = [];
      const reporter = createCliClientEventReporter(async (event) => {
        if (down) throw new SpaceApiError("Request failed: 502", { status: 502 });
        sent.push(event.paneId);
        return { accepted: true };
      }, { burstLimit: 8, intervalMs: 100, queueLimit: 16 });
      const event = (paneId: string) => ({ event: "SOCKET_READY" as const, outcome: "SUCCESS" as const, reason: "INITIAL_ATTACH" as const,
        paneId, sessionId: null, runtimeId: "cli:codex", controlState: "AVAILABLE" as const, protocolVersion: 2 as const,
        clientMode: "INTERACTIVE" as const, clientAt: "2026-07-24T20:00:00.000Z" });
      reporter.report(event("pane:1"));
      await vi.advanceTimersByTimeAsync(0);
      reporter.report(event("pane:2"));
      expect(reporter.pendingCount()).toBe(2);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sent).toEqual([]);
      down = false;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(sent).toEqual(["pane:1", "pane:2"]);
      expect(reporter.pendingCount()).toBe(0);
      reporter.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops an event the API refused (not a restart) without retrying", async () => {
    const send = vi.fn(async () => { throw new SpaceApiError("Bad request", { status: 400 }); });
    const reporter = createCliClientEventReporter(send, { burstLimit: 8, intervalMs: 100, queueLimit: 16 });
    reporter.report({ event: "SOCKET_READY", outcome: "SUCCESS", reason: "INITIAL_ATTACH", paneId: "pane:1", sessionId: null, runtimeId: "cli:codex",
      controlState: "AVAILABLE", protocolVersion: 2, clientMode: "INTERACTIVE", clientAt: "2026-07-24T20:00:00.000Z" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(send).toHaveBeenCalledTimes(1);
    expect(reporter.pendingCount()).toBe(0);
    reporter.dispose();
  });
  it("does not echo the control state the server itself sent", async () => {
    const send = vi.fn(async () => ({ accepted: true }));
    const reporter = createCliClientEventReporter(send, { burstLimit: 8, intervalMs: 100, queueLimit: 16 });
    const base = { outcome: "INFO", paneId: "pane:1", sessionId: null, runtimeId: "cli:codex", controlState: "CONTROLLER", protocolVersion: 2,
      clientMode: "INTERACTIVE", clientAt: "2026-07-24T20:00:00.000Z" } as const;
    reporter.report({ ...base, event: "CONTROL_STATE_CHANGED", reason: "SERVER_STATE" });
    reporter.report({ ...base, event: "CONTROL_GRANTED", outcome: "SUCCESS", reason: "CONTROL_ACQUIRED" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ event: "CONTROL_GRANTED" }));
    reporter.dispose();
  });
});
