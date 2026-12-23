import { expect, it } from "vitest";
import { isBrowserHostAway, isUnavailableV2Feature } from "../src/features/browser-pane/browser-status.js";
import { plainError, SpaceApiError } from "../src/runtime/SpaceRuntime.js";

it("drops only the error's own code from its words", () => {
  expect(plainError(new SpaceApiError("STEP_UP_REQUIRED: Confirm it is you.", { code: "STEP_UP_REQUIRED", status: 401, plainMessage: "Confirm it is you." }))).toBe("Confirm it is you.");
  expect(plainError(new SpaceApiError("TODO: fix the form", { status: 400 }))).toBe("TODO: fix the form");
  expect(plainError("lost", "That link did not work.")).toBe("That link did not work.");
});

it("reads a missing browser host and an older one from the status, not from the words", () => {
  const failure = (status: number, words = "x") => new SpaceApiError(words, { status });
  expect([0, 502, 503].map((status) => isBrowserHostAway(failure(status)))).toEqual([true, true, true]);
  expect(isBrowserHostAway(failure(409, "The network route changed; fetch it again."))).toBe(false);
  expect([404, 405, 501].map((status) => isUnavailableV2Feature(failure(status)))).toEqual([true, true, true]);
  expect(isUnavailableV2Feature(new Error("legacy browser host"))).toBe(false);
});
