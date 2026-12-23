import { existsSync } from "node:fs";
import { BrowserHostClient } from "@space/browser-host";
import { keepBrowserHostErrorMessages, withBrowserHostErrorText } from "./browser-host-errors.js";
import { createBrowserHostProxy, type BrowserSessionManagerWithHostHealth } from "./browser-host-proxy.js";
import type { SpaceApiConfig } from "./config.js";
import { startsServicesOnDemand, wakeNativeService } from "./native-demand.js";

/** SpaceApp Native starts the browser host with the first call that needs it; a health check only looks. */
function onDemand(socketPath: string, client: BrowserHostClient): BrowserHostClient {
  if (!startsServicesOnDemand()) return client;
  return new Proxy(client, {
    get(inner, key) {
      const value = Reflect.get(inner, key) as unknown;
      if (typeof value !== "function") return value;
      if (key === "health" || key === "close") return value.bind(inner);
      return async (...args: unknown[]) => {
        if (!existsSync(socketPath)) await wakeNativeService("browser-host");
        return value.apply(inner, args);
      };
    }
  });
}

/** The proxy's own default client and bounds, keeping the host's error messages (browser-host-errors.ts); its input goes below. */
export const messageKeepingBrowserHostClient = (config: SpaceApiConfig) => keepBrowserHostErrorMessages(onDemand(config.browserHostSocketPath, new BrowserHostClient({
  socketPath: config.browserHostSocketPath, requestTimeoutMs: 30_000, healthTimeoutMs: 3_000, closeTimeoutMs: 1_000
})));

/**
 * Operator input on its own Browser Host socket whose timeout outlasts the host's own 30 s bound, so the host answers a
 * slow input itself. The proxy's 5 s input client dropped its shared socket on a timeout and failed every other pane's
 * in-flight input (Chrome acks inputs to a background tab 5 s late: all browsers, 2026-10-20). API only, same protocol.
 */
export function withHostBoundBrowserInput(
  manager: BrowserSessionManagerWithHostHealth,
  config: SpaceApiConfig,
  client = keepBrowserHostErrorMessages(onDemand(config.browserHostSocketPath,
    new BrowserHostClient({ socketPath: config.browserHostSocketPath, requestTimeoutMs: 35_000, closeTimeoutMs: 1_000 })))
): BrowserSessionManagerWithHostHealth {
  if (config.browserHostTransport !== "unix") return manager;
  const input = createBrowserHostProxy({ config, client });
  const closeAll = manager.closeAll.bind(manager);
  // Round 9 item 4: an answer the host failed itself names its code instead of "unavailable" (browser-host-errors.ts).
  return withBrowserHostErrorText({
    ...manager,
    dispatchInput: input.dispatchInput,
    async closeAll() { await closeAll(); await input.closeAll(); }
  });
}
