import type { CliTerminalClientEventInput } from "@space/contracts";

import { api } from "./api.js";
import { isTransientUpstreamRuntimeError } from "./app-shell-utils.js";

export const CLI_CLIENT_EVENT_REPORT_BURST_LIMIT = 64;
export const CLI_CLIENT_EVENT_REPORT_INTERVAL_MS = 400;
export const CLI_CLIENT_EVENT_REPORT_QUEUE_LIMIT = 512;
const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 10_000;

interface CliClientEventReporterOptions {
  burstLimit: number;
  intervalMs: number;
  queueLimit: number;
}

export interface CliClientEventReporter {
  report(event: CliTerminalClientEventInput): void;
  pendingCount(): number;
  dispose(): void;
}

export function createCliClientEventReporter(
  send: (event: CliTerminalClientEventInput) => Promise<unknown>,
  options: CliClientEventReporterOptions = {
    burstLimit: CLI_CLIENT_EVENT_REPORT_BURST_LIMIT,
    intervalMs: CLI_CLIENT_EVENT_REPORT_INTERVAL_MS,
    queueLimit: CLI_CLIENT_EVENT_REPORT_QUEUE_LIMIT
  }
): CliClientEventReporter {
  const queue: CliTerminalClientEventInput[] = [];
  let immediateCount = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let retryDelayMs = 0;

  // An API restart (promote, ~6 s of 502s) must not lose events: the failed one goes back first in line and waits with backoff.
  const deliver = (event: CliTerminalClientEventInput) =>
    Promise.resolve()
      .then(() => send(event))
      .then(() => { retryDelayMs = 0; }, (error: unknown) => {
        if (disposed || !isTransientUpstreamRuntimeError(error)) return;
        retryDelayMs = Math.min(Math.max(retryDelayMs * 2, RETRY_FIRST_MS), RETRY_MAX_MS);
        queue.unshift(event);
        schedule();
      });

  const schedule = () => {
    if (disposed || timer !== null || queue.length === 0) return;
    timer = setTimeout(() => {
      const event = queue.shift();
      if (!event) {
        timer = null;
        return;
      }
      void deliver(event).finally(() => {
        timer = null;
        schedule();
      });
    }, retryDelayMs || options.intervalMs);
  };

  return {
    report(event) {
      // The server logs the control state it sends itself; this echo was 56% of all client-events requests (audit 18/12).
      if (disposed || (event.event === "CONTROL_STATE_CHANGED" && event.reason === "SERVER_STATE")) return;
      if (immediateCount < options.burstLimit && retryDelayMs === 0) {
        immediateCount += 1;
        void deliver(event);
        return;
      }
      if (queue.length >= options.queueLimit) queue.shift();
      queue.push(event);
      schedule();
    },
    pendingCount() {
      return queue.length;
    },
    dispose() {
      disposed = true;
      queue.length = 0;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    }
  };
}

const sendCliClientEvent = (event: CliTerminalClientEventInput) => api.reportCliClientEvent(event);
let cliClientEventReporter = createCliClientEventReporter(sendCliClientEvent);

export function reportCliClientEventBounded(event: CliTerminalClientEventInput): void {
  cliClientEventReporter.report(event);
}

export function resetCliClientEventReporter(): void {
  cliClientEventReporter.dispose();
  cliClientEventReporter = createCliClientEventReporter(sendCliClientEvent);
}
