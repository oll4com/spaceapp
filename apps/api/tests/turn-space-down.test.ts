// Φ2 (plan clipboard:eGnPLOrIPPAU): a turn Space's own restart or database stopped is known from codes, never from the error's words.
import { describe, expect, it } from "vitest";
import { NOUS_CLI_KILLED } from "@space/contracts";
import { SpaceRouteError, type SpaceRouteFailure } from "../src/nous/space-provider.js";
import { turnFailureCode } from "../src/error-cause.js";
import { spaceFailedUnderTurn } from "../src/nous/turn-space-down.js";

const routeError = (...codes: Array<string | undefined>) => new SpaceRouteError("refused", codes.map((code) => ({ route: "CLAUDE", name: "Claude", model: "claude-opus-5-5",
  kind: "other", reason: "r", resetAt: null, ...(code ? { code } : {}) }) as SpaceRouteFailure), false);

describe("spaceFailedUnderTurn", () => {
  it.each([
    ["the worker's CLI killed by a signal", Object.assign(new Error("x"), { code: NOUS_CLI_KILLED }), true],
    ["a tagged pool checkout", Object.assign(new Error("x"), { causeCode: "DATABASE_DOWN" }), true],
    ["PostgreSQL shutting down (57P01)", Object.assign(new Error("x"), { code: "57P01" }), true],
    ["too many clients (53300)", Object.assign(new Error("x"), { code: "53300" }), true],
    ["a statement timeout (57014)", Object.assign(new Error("x"), { code: "57014" }), true],
    ["a refused socket (errno, the worker or the gateway)", Object.assign(new Error("connect ECONNREFUSED /run/worker.sock"), { code: "ECONNREFUSED" }), false],
    ["the restart's words without a code", new Error("The CLI was stopped by SIGTERM (likely a server restart)."), false],
    ["a database's words without a code", new Error("timeout exceeded when trying to connect"), false],
    ["the last route killed", routeError("DATABASE_DOWN", NOUS_CLI_KILLED), true],
    ["an earlier route killed, the last its own failure", routeError(NOUS_CLI_KILLED, undefined), false],
    ["not an error", "The CLI was stopped by SIGTERM", false]
  ])("%s", (_name, error, expected) => expect(spaceFailedUnderTurn(error)).toBe(expected));

  it("names a route failure's code only for Space's own restart or database", () => {
    expect(turnFailureCode(Object.assign(new Error("x"), { code: NOUS_CLI_KILLED }))).toBe(NOUS_CLI_KILLED);
    expect(turnFailureCode(Object.assign(new Error("x"), { code: "57P03" }))).toBe("DATABASE_DOWN");
    expect(turnFailureCode(Object.assign(new Error("x"), { code: "57014" }))).toBe("QUERY_TIMEOUT");
    expect(turnFailureCode(Object.assign(new Error("x"), { code: "ECONNREFUSED" }))).toBeUndefined();
    expect(turnFailureCode(new Error("The CLI was stopped by SIGTERM"))).toBeUndefined();
  });
});
