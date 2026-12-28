import { readFile } from "node:fs/promises";
import { InMemorySpaceStore } from "@space/runtime";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { getApiConfig } from "../src/config.js";
import { isCliBridgeRoutePath } from "../src/cli-bridge-paths.js";
import { registeredRoutes } from "./route-tree.js";

// Review F13 (2026-10-14): every route that answers a request without a session is listed
// in fixtures/routes-without-session.json, so a new unauthenticated surface needs review. Its "<METHOD> *" entries are
// Fastify's built-in not-found handler (fastify/lib/four-oh-four.js, it answers 404, never data); the ":token*" demo
// preview routes check their own preview token (security addendum step 12 traced both). POST /api/public/mail/hit answers 403
// to every address but the mail relay's, validates its body and is rate limited (mail-campaigns/open-tracking.ts, 22/11).
// GET /api/public/mail/site-feed (+ site key), GET /api/public/mail/web and POST /api/public/mail/unsubscribe (+ this Space's HMAC token)
// answer 403 to every address but public-host's and are rate limited (mail-campaigns/site-feed.ts, 23/11); so do POST /api/public/mail/subscribe
// and /confirm (+ site key; mail-campaigns/site-optin.ts, 5/12).
// GET /api/nous-cloud/gateway/social/callback is a network's OAuth redirect: it only records a code for an unexpired one-use state a box key started (nous-cloud-social.ts), else 400.
// /api/internal/* routes (e.g. GET /api/internal/gateway/azure-*, 16/12) need loopback + x-space-internal-token in app.ts's preHandler; with no token set (as here) they answer 404.
// GET /api/nous-cloud/gateway/v1/live/voice/:ticket is a box's Live WebSocket: its one-use ticket comes only from the box-key session route (nous-cloud-live.ts).
const fixtureUrl = new URL("./fixtures/routes-without-session.json", import.meta.url);

it("answers 401 without a session on every route except the reviewed list", async () => {
  const app = await createApp({ store: new InMemorySpaceStore(), config: getApiConfig({ SPACE_LOG_LEVEL: "silent" }), auth: { sessionSecret: "route-inventory-secret", devLogin: false, secureCookies: false } });
  try {
    const open: string[] = [];
    const bridgeAnswers: string[] = [];
    for (const route of registeredRoutes(app.printRoutes({ commonPrefix: false }))) {
      const [method, path] = route.split(" ") as [string, string];
      const url = path.replace(/:[A-Za-z0-9_]+/g, "x").replace(/\*/g, "x");
      const body = method === "GET" || method === "DELETE" ? {} : { headers: { "content-type": "application/json" }, payload: "{}" };
      const response = await app.inject({ method: method as "GET", url, remoteAddress: "203.0.113.10", ...body });
      // CLI bridge routes check their own bridge token instead of a session: they must reject, but not with 401.
      if (isCliBridgeRoutePath(path)) bridgeAnswers.push(`${route} ${response.statusCode}`);
      else if (response.statusCode !== 401) open.push(route);
    }
    if (process.env.UPDATE_ROUTE_INVENTORY) console.log(JSON.stringify(open, null, 2));
    expect(open).toEqual(JSON.parse(await readFile(fixtureUrl, "utf8")));
    // The CDP status probe reports the refusal in its body ({ ready: false, reason }) and names no pane or session.
    const statusProbes = new Set(["GET /api/cli/browser/cdp/status"]);
    expect(bridgeAnswers.filter((answer) => Number(answer.split(" ").at(-1)) < 400 && !statusProbes.has(answer.split(" ").slice(0, 2).join(" ")))).toEqual([]);
  } finally {
    await app.close();
  }
}, 600_000);
