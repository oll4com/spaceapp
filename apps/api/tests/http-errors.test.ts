import { describe, expect, it } from "vitest";
import { apiErrorText } from "../src/http-errors.js";

describe("apiErrorText", () => {
  it("returns the API message when there are no validation details", () => {
    expect(apiErrorText({ error: { message: "Invalid request data." } }, 400)).toBe("Invalid request data.");
  });

  it("includes field errors and joins multiple messages for the same field", () => {
    expect(apiErrorText({
      error: {
        message: "Invalid request data.",
        details: { fieldErrors: { title: ["Required"], due: ["Invalid", "Too late"] } }
      }
    }, 400)).toBe("Invalid request data. title: Required; due: Invalid, Too late");
  });

  it("lists form errors before field errors", () => {
    expect(apiErrorText({
      error: {
        message: "Invalid request data.",
        details: { formErrors: ["Invalid form"], fieldErrors: { title: ["Required"] } }
      }
    }, 400)).toBe("Invalid request data. Invalid form; title: Required");
  });

  it("falls back to the HTTP status when the body is empty", () => {
    expect(apiErrorText({}, 400)).toBe("Protected control failed (HTTP 400).");
  });
});
