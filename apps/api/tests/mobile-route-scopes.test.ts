import { LINK_ROUTE_SCOPES, MOBILE_ROUTE_SCOPES } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { getApiConfig } from "../src/config.js";

// Nous Pro 1b (ADR-013, design §6.2): the phone's allowlist names the router's own patterns, the string the onRequest hook reads as
// routeOptions.url. A renamed or removed route would silently close the phone's door, so every entry must be a registered route.
it("every MOBILE_ROUTE_SCOPES and LINK_ROUTE_SCOPES entry is a route the API registers, by its exact pattern", async () => {
  const app = await createApp({ store: new InMemorySpaceStore(), config: getApiConfig({ SPACE_LOG_LEVEL: "silent" }), auth: { sessionSecret: "mobile-route-scopes-secret", devLogin: false, secureCookies: false } });
  try {
    await app.ready();
    // Exact strings, parameter names included: the hook compares the pattern as a string, so ":notificationId" for ":id" would deny.
    // hasRoute matches the registered pattern itself; the printed tree merges sibling names (/:roomId|:id) into one node.
    const missing = (key: string) => { const [method, url] = key.split(" ") as [string, string]; return !app.hasRoute({ method: method as "GET", url }); };
    expect([...Object.keys(MOBILE_ROUTE_SCOPES), ...Object.keys(LINK_ROUTE_SCOPES)].filter(missing)).toEqual([]);
  } finally {
    await app.close();
  }
}, 300_000);
