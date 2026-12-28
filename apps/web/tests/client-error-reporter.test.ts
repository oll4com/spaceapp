import { describe, expect, it, vi } from "vitest";
import { CLIENT_ERROR_REPORT_LIMIT, clientErrorReport, installClientErrorReporter } from "../src/client-error-reporter.js";

vi.mock("../src/sentry-bootstrap.js", () => ({ captureWebError: vi.fn() }));
import { captureWebError } from "../src/sentry-bootstrap.js";

const origin = "https://space.example";

function errorWithStack(name: string, message: string, stack: string) {
  const error = new Error(message);
  error.name = name;
  error.stack = stack;
  return error;
}

describe("client error reports", () => {
  it("keep only the error name and same-origin bundle locations", () => {
    const error = errorWithStack("TypeError", "secret pasted text", [
      "TypeError: secret pasted text",
      "    at render (https://space.example/assets/index-Ab12.js:10:4)",
      "    at https://cdn.other.example/lib.js?token=abc:3:9",
      "    at chrome-extension://abc/x.js:1:1"
    ].join("\n"));
    const report = clientErrorReport("error", error, origin);
    expect(report).toEqual({
      kind: "error",
      name: "TypeError",
      locations: [{ file: "/assets/index-Ab12.js", line: 10, column: 4 }, { file: "/external", line: 3, column: 9 }],
      repeats: 1
    });
    expect(JSON.stringify(report)).not.toMatch(/secret|token|cdn\.other/);
  });

  it("replace unsafe names and non-errors", () => {
    expect(clientErrorReport("rejection", "plain string reason", origin).name).toBe("UnhandledRejection");
    expect(clientErrorReport("error", errorWithStack("Error: with message", "", ""), origin).name).toBe("Error");
  });

  it("are sent once per distinct error and at most the page limit", async () => {
    const target = new EventTarget();
    const send = vi.fn().mockResolvedValue(null);
    const uninstall = installClientErrorReporter({ send, target: target as unknown as Window, origin });
    const fire = (line: number) => target.dispatchEvent(new ErrorEvent("error", {
      error: errorWithStack("TypeError", "x", ""), filename: `${origin}/assets/a.js`, lineno: line, colno: 1
    }));
    fire(1);
    fire(1);
    for (let line = 2; line <= CLIENT_ERROR_REPORT_LIMIT + 5; line += 1) fire(line);
    target.dispatchEvent(new Event("error"));
    expect(send).toHaveBeenCalledTimes(CLIENT_ERROR_REPORT_LIMIT);
    expect(send.mock.calls[0]![0]).toMatchObject({ kind: "error", name: "TypeError", locations: [{ file: "/assets/a.js", line: 1, column: 1 }] });
    uninstall();
    fire(999);
    expect(send).toHaveBeenCalledTimes(CLIENT_ERROR_REPORT_LIMIT);
  });

  it("never throw when sending fails", async () => {
    const target = new EventTarget();
    const send = vi.fn().mockRejectedValue(new Error("offline"));
    installClientErrorReporter({ send, target: target as unknown as Window, origin });
    const event = new Event("unhandledrejection") as Event & { reason?: unknown };
    event.reason = new Error("boom");
    target.dispatchEvent(event);
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("give the message only to the local desktop log, never to the server report", () => {
    const target = new EventTarget();
    const send = vi.fn().mockResolvedValue(null);
    const local = vi.fn(() => { throw new Error("desktop bridge gone"); });
    installClientErrorReporter({ send, local, target: target as unknown as Window, origin });
    const event = new Event("unhandledrejection") as Event & { reason?: unknown };
    event.reason = new Error("Request failed: 409 The browser session is closed.");
    target.dispatchEvent(event);
    expect(local).toHaveBeenCalledWith(expect.objectContaining({ kind: "rejection" }), "Request failed: 409 The browser session is closed.");
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(send.mock.calls[0]![0])).not.toContain("browser session");
  });
});

it("deduplicates a boundary error and its global report for both destinations", () => {
  vi.mocked(captureWebError).mockClear();
  const send = vi.fn().mockResolvedValue(null);
  const target = new EventTarget();
  const stop = installClientErrorReporter({ send, target: target as unknown as Window, origin });
  const error = errorWithStack("TypeError", "private", "at render (https://space.example/assets/app.js:1:2)");
  target.dispatchEvent(new CustomEvent("space:surface-error", { detail: error }));
  target.dispatchEvent(new ErrorEvent("error", { error }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(captureWebError).toHaveBeenCalledTimes(1);
  stop();
});

it("sends only real Error objects to Sentry; message-only events and string rejections still reach the API", () => {
  vi.mocked(captureWebError).mockClear();
  const send = vi.fn().mockResolvedValue(null);
  const target = new EventTarget();
  const stop = installClientErrorReporter({ send, target: target as unknown as Window, origin });
  target.dispatchEvent(new ErrorEvent("error", { message: "ResizeObserver loop completed with undelivered notifications." }));
  const rejection = new Event("unhandledrejection");
  Object.assign(rejection, { reason: "plain string" });
  target.dispatchEvent(rejection);
  expect(send).toHaveBeenCalledTimes(2);
  expect(captureWebError).not.toHaveBeenCalled();
  const error = errorWithStack("TypeError", "private", "at render (https://space.example/assets/app.js:3:4)");
  target.dispatchEvent(new ErrorEvent("error", { error }));
  expect(captureWebError).toHaveBeenCalledWith(error);
  stop();
});

it("classes a location-less error by a fixed category and never sends its message (PROBLEMS Π8)", () => {
  const send = vi.fn().mockResolvedValue(null);
  const target = new EventTarget();
  const stop = installClientErrorReporter({ send, target: target as unknown as Window, origin });
  target.dispatchEvent(new ErrorEvent("error", { message: "ResizeObserver loop completed with undelivered notifications." }));
  const chunk = new Event("unhandledrejection") as Event & { reason?: unknown };
  chunk.reason = new TypeError("Failed to fetch dynamically imported module: https://space.example/assets/Dock-abc.js");
  target.dispatchEvent(Object.assign(new Event("vite:preloadError"), { payload: chunk.reason }));
  target.dispatchEvent(chunk);
  target.dispatchEvent(new ErrorEvent("error", { error: new RangeError("Minified React error #310; visit https://react.dev/errors/310 for the full message") }));
  target.dispatchEvent(new ErrorEvent("error", { error: Object.assign(new Error("The operation was aborted."), { name: "AbortError" }) }));
  target.dispatchEvent(new ErrorEvent("error", { error: new SyntaxError("Loading chunk 4 failed, network error") }));
  expect(send.mock.calls.map(([report]) => (report as { category?: string }).category)).toEqual(["resize-observer", "chunk-load", "react", "fetch", "other"]);
  expect(JSON.stringify(send.mock.calls)).not.toContain("ResizeObserver loop");
  stop();
});
