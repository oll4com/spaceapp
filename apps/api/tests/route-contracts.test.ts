import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance, HTTPMethods, InjectOptions, LightMyRequestResponse } from "fastify";
import { PROTECTED_ROUTES } from "../src/protected-actions.js";
import type { CataloguedRoute } from "./support/route-catalog.js";
import { answerOf, buildRouteContractApp, sessionHeaders, structuredError } from "./support/route-contracts-app.js";

// ΦT5 (plan clipboard:eGnPLOrIPPAU): every HTTP route of apps/api, catalogued from fastify itself, keeps today's answers; a new route
// without a case fails coverage. Deeper cases (valid input, contract schemas) for Nous, notifications, clipboard and rooms/panes:
// route-contracts-core.test.ts. Update the lock after checking the diff: `npx vitest run tests/route-contracts.test.ts -u`.
const routes = vi.hoisted(() => [] as CataloguedRoute[]);
vi.mock("fastify", async (importOriginal) => (await import("./support/route-catalog.js")).catalogingFastify(await importOriginal<typeof import("fastify")>(), routes));

type ContractCase = "anon" | "malformed" | "admin";
type Exceptions = {
  excluded: Record<string, string>; // routes no isolated case reaches, with the reason
  skippedCases: Record<string, Partial<Record<ContractCase, string>>>; // one case of a route left out, with the reason
  open: Record<string, string>; // routes that answer a caller without a session by design, with the reason
  knownBugs: Record<string, Partial<Record<ContractCase, string>>>; // a 500 or an unstructured error, locked as it is today
  protocolShapes: Record<string, Partial<Record<ContractCase, string>>>; // an error body a third-party protocol fixes, with that protocol
};
const LOCK_FILE = "./route-contracts/answers.json";
const exceptions = JSON.parse(readFileSync(new URL("./route-contracts/exceptions.json", import.meta.url), "utf8")) as Exceptions;
// Each list only shrinks: lower its ceiling with every removal, never raise it.
// 2026-12-22: knownBugs 38 → 36, pool-models (e78cbcd7c7) and azure-limits answer 503 GATEWAY_UNAVAILABLE on purpose (guard: gateway-admin-routes.test.ts).
// 2026-12-23: knownBugs 36 → 33, /api/files/{read,raw,search} answer 400 VALIDATION_ERROR (guard: files-routes-security.test.ts).
const CEILINGS: Record<keyof Exceptions, number> = { excluded: 19, skippedCases: 3, open: 74, knownBugs: 33, protocolShapes: 20 };
const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

// format: find-my-way path syntax (":name", ":name(regex)", "*")
const concreteUrl = (url: string) => url.replace(/:\w+(\([^)]*\))?/g, "x").replace(/\*/g, "x");
const count = (list: Record<string, string | object>) => Object.values(list).reduce<number>((sum, value) => sum + (typeof value === "string" ? 1 : Object.keys(value).length), 0);

describe("HTTP route contracts", () => {
  let app: FastifyInstance;
  const catalog = new Map<string, { method: string; url: string }>();
  const observed = new Map<string, Partial<Record<ContractCase, LightMyRequestResponse>>>();

  beforeAll(async () => {
    // Routes such as /api/desktop/update.ps1 read files from process.cwd(): the lock holds `npm test`'s answers (cwd apps/api) wherever vitest starts.
    vi.spyOn(process, "cwd").mockReturnValue(fileURLToPath(new URL("..", import.meta.url)));
    app = await buildRouteContractApp();
    for (const route of routes) {
      for (const method of [route.method].flat()) {
        if (method !== "HEAD") catalog.set(`${method} ${route.url}`, { method, url: route.url }); // HEAD: fastify's automatic twin of a GET
      }
    }
    for (const [key, { method, url }] of catalog) {
      if (key in exceptions.excluded) continue;
      const skipped = exceptions.skippedCases[key] ?? {};
      const target = { method: method as InjectOptions["method"], url: concreteUrl(url) };
      const cases: Partial<Record<ContractCase, LightMyRequestResponse>> = {};
      if (!skipped.anon) cases.anon = await app.inject(target);
      // The body parser refuses it before any handler or route hook runs, so no route's own code runs on it.
      if (BODY_METHODS.has(method) && !skipped.malformed) {
        cases.malformed = await app.inject({ ...target, headers: { ...sessionHeaders(), "content-type": "application/json" }, payload: "{" });
      }
      // Only GET runs a handler with a session: a mutating route without its valid input could act on the host.
      if (method === "GET" && !skipped.admin) cases.admin = await app.inject({ ...target, headers: sessionHeaders() });
      observed.set(key, cases);
    }
  }, 600_000);
  afterAll(async () => { await app?.close(); vi.restoreAllMocks(); });

  it("catalogs every route from fastify's own registration", () => {
    expect(catalog.size).toBeGreaterThan(1000);
    for (const [key, { method, url }] of catalog) expect(app.hasRoute({ method: method as HTTPMethods, url }), key).toBe(true);
  });

  it("gives every route a contract case or a reasoned exclusion, and the exceptions only shrink", () => {
    const locked = Object.keys(JSON.parse(readFileSync(new URL(LOCK_FILE, import.meta.url), "utf8")) as object);
    const missing = [...catalog.keys()].filter((key) => !(key in exceptions.excluded) && !locked.includes(key));
    expect(missing, "routes without a contract case: check their answers, then run this file with -u, or exclude one with its reason").toEqual([]);
    expect(locked.filter((key) => !catalog.has(key)), "locked routes that no longer exist").toEqual([]);
    for (const [name, list] of Object.entries(exceptions) as [keyof Exceptions, Record<string, string | Record<string, string>>][]) {
      expect(Object.keys(list).filter((key) => !catalog.has(key)), `${name}: routes that no longer exist`).toEqual([]);
      for (const [key, value] of Object.entries(list)) {
        for (const reason of typeof value === "string" ? [value] : Object.values(value)) expect(reason.trim(), `${name} ${key} needs its reason`).not.toBe("");
      }
      expect(count(list), `${name} only shrinks: lower its ceiling, never raise it`).toBeLessThanOrEqual(CEILINGS[name]);
    }
  });

  it("says of every writing route whether it needs the protection PIN", () => {
    const noPin = JSON.parse(readFileSync(new URL("./route-contracts/no-pin.json", import.meta.url), "utf8")) as string[];
    const writing = [...catalog.keys()].filter((key) => /^(POST|PUT|PATCH|DELETE) /.test(key));
    expect(writing.filter((key) => !(key in PROTECTED_ROUTES) && !noPin.includes(key)),
      "new writing routes: an irreversible or bulk delete goes into PROTECTED_ROUTES (src/protected-actions.ts), any other into route-contracts/no-pin.json").toEqual([]);
    const tenancyOnly = ["DELETE /api/account"];
    expect([...Object.keys(PROTECTED_ROUTES), ...noPin].filter((key) => !catalog.has(key) && !tenancyOnly.includes(key)), "listed routes that no longer exist").toEqual([]);
    expect(noPin.filter((key) => key in PROTECTED_ROUTES), "listed as both").toEqual([]);
  });

  it("keeps each route's answers: no session, malformed body, ADMIN GET", async () => {
    const lines = [...observed].map(([key, cases]) => `  ${JSON.stringify(key)}: ${JSON.stringify(Object.fromEntries(Object.entries(cases).map(([name, response]) => [name, answerOf(response)])))}`);
    await expect(`{\n${lines.join(",\n")}\n}\n`).toMatchFileSnapshot(LOCK_FILE);
  });

  it("refuses a caller without a session on every route that is not open by design (γ)", () => {
    const open = [...observed].filter(([, cases]) => cases.anon && ![401, 403].includes(cases.anon.statusCode)).map(([key]) => key);
    expect(open.filter((key) => !(key in exceptions.open)), "answered a caller without a session").toEqual([]);
    expect(Object.keys(exceptions.open).filter((key) => !open.includes(key)), "open routes that now refuse: remove them").toEqual([]);
  });

  it("answers wrong input with 4xx and error.code, never 500, except the known bugs, which still reproduce (β)", () => {
    const violations: string[] = [];
    for (const [key, cases] of observed) {
      for (const [name, response] of Object.entries(cases) as [ContractCase, LightMyRequestResponse][]) {
        const { statusCode } = response;
        const refused = statusCode >= 400 && statusCode < 500;
        if (statusCode === 500 || (statusCode >= 400 && !structuredError(response)) || (name === "malformed" && !refused)) violations.push(`${key} ${name}`);
      }
    }
    const listed = (list: Exceptions["knownBugs"]) => Object.entries(list).flatMap(([key, cases]) => Object.keys(cases).map((name) => `${key} ${name}`));
    const known = [...listed(exceptions.knownBugs), ...listed(exceptions.protocolShapes)];
    expect(violations.filter((entry) => !known.includes(entry)), "new 500 or unstructured error").toEqual([]);
    expect(known.filter((entry) => !violations.includes(entry)), "fixed: remove them from knownBugs or protocolShapes").toEqual([]);
  });
});
