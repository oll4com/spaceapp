import { describe, expect, it } from "vitest";
import { databaseDown, errorCause, errorCauseCode, withCauseCode } from "../src/error-cause.js";

// Φ2: a failed tool's cause comes from codes (PostgreSQL SQLSTATE, node errno, Space's causeCode), never from the error's words.
const coded = (fields: Record<string, unknown>, message = "x") => Object.assign(new Error(message), fields);

describe("errorCauseCode", () => {
  it.each([
    [coded({ code: "57014" }), "QUERY_TIMEOUT"],
    [coded({ dbCode: "57014" }), "QUERY_TIMEOUT"],
    [coded({ code: "57P01" }), "DATABASE_DOWN"],
    [coded({ code: "57P03" }), "DATABASE_DOWN"],
    [coded({ code: "53300" }), "DATABASE_DOWN"],
    [coded({ code: "08006" }), "DATABASE_DOWN"],
    [coded({ code: "ECONNREFUSED" }), "DATABASE_DOWN"],
    [coded({ dbCode: "57P01" }), "DATABASE_DOWN"],
    [coded({ dbCode: "CONNECTION_DROPPED" }), "DATABASE_DOWN"],
    [coded({ dbCode: "DATABASE_DOWN" }), "DATABASE_DOWN"],
    [databaseDown(new Error("timeout exceeded when trying to connect")), "DATABASE_DOWN"],
    [coded({ code: "ROOM_LOCK_TIMEOUT" }), "ROOM_LOCK"],
    [withCauseCode(new Error("x"), "ROOM_LOCK"), "ROOM_LOCK"],
    [coded({ holdCode: "CLI_ENDED" }), "RUNTIME_NOT_READY"],
    [withCauseCode(new Error("x"), "RUNTIME_NOT_READY"), "RUNTIME_NOT_READY"]
  ])("reads %o as %s", (error, cause) => {
    expect(errorCauseCode(error)).toBe(cause);
  });

  it.each(["Connection terminated unexpectedly", "timeout exceeded when trying to connect", "statement timeout (code 57014)", "Pane controller is unavailable.",
    "ROOM_LOCK_TIMEOUT: Lock acquisition timed out"])("never reads the words of %j", (message) => {
    expect(errorCauseCode(new Error(message))).toBeNull();
    expect(errorCause(new Error(message))).toBe("");
  });

  it("keeps a coded error's own code: databaseDown tags only a codeless one", () => {
    expect(errorCauseCode(databaseDown(coded({ code: "28P01" })))).toBeNull();
    expect(errorCauseCode(databaseDown(coded({ code: "57014" })))).toBe("QUERY_TIMEOUT");
    expect(errorCauseCode(null)).toBeNull();
    expect(errorCauseCode("Connection terminated")).toBeNull();
  });

  it("names each cause and when to retry", () => {
    expect(errorCause(coded({ code: "57014" }))).toContain("query too slow");
    expect(errorCause(coded({ code: "57014" }))).not.toContain("database unavailable");
    expect(errorCause(coded({ code: "57P01" }))).toContain("Cause: database unavailable");
    expect(errorCause(coded({ code: "ROOM_LOCK_TIMEOUT" }))).toContain("Cause: room lock held");
    expect(errorCause(coded({ holdCode: "CLI_ENDED" }))).toMatch(/Cause: runtime not ready.*Retry in 30 seconds/);
  });
});
