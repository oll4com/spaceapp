import { EventEmitter } from "node:events";
import { setImmediate as nextLoop } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { CliTerminalManager } from "../src/cli-terminal.js";
import { PaneClosedConflictError } from "../src/pane-guards.js";
import { registerPaneCliTerminalRoutes } from "../src/pane-cli-routes.js";

// Sentry API-2T: a bad ticket rejected first, so nothing awaited the closed pane's rejection.
it.each([
  ["a bad ticket", false, "CLI WebSocket token is invalid or expired."],
  ["a valid ticket", true, "Pane is closed."]
])("closes a closed pane's socket without an unhandled rejection: %s", async (_name, valid, message) => {
  const closed = new PaneClosedConflictError("Pane is closed.");
  const store = { getPane: async () => { throw closed; } } as never;
  const cliTerminalManager = new CliTerminalManager({ store, config: {} } as never);
  const token = valid ? cliTerminalManager.issueTicket("pane:closed", "cli_session:closed", 60_000).token : "x".repeat(43);
  const get = vi.fn();
  registerPaneCliTerminalRoutes({ get, post: vi.fn() } as never, {
    store,
    cliTerminalManager
  } as never);
  const connect = get.mock.calls.find(([path]) => path === "/api/panes/:id/cli/terminal")!.at(-1);
  const socket = Object.assign(new EventEmitter(), { readyState: 1, send: vi.fn(), close: vi.fn() });
  const log = { warn: vi.fn() };
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  try {
    connect(socket, { params: { id: "pane:closed" }, query: { sessionId: "cli_session:closed", token }, user: { id: "user:test" }, log });
    await nextLoop();
    await nextLoop();
  } finally {
    process.off("unhandledRejection", unhandled);
  }
  expect(unhandled).not.toHaveBeenCalled();
  expect(log.warn).toHaveBeenCalledWith({ err: closed, paneId: "pane:closed" }, "CLI terminal pane check failed.");
  expect(socket.send).toHaveBeenCalledWith(expect.stringContaining(message));
  expect(socket.close).toHaveBeenCalledWith(1008, "CLI terminal unavailable");
});
