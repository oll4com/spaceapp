import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installSpaceRuntime,
  type SpaceRuntime,
} from "../src/runtime/SpaceRuntime.js";
import {
  readStoredSessionString,
  writeStoredSessionString,
} from "../src/session-string-storage.js";

const KEY = "space.test.preference";

describe("session-string-storage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    installSpaceRuntime({
      platform: { sessionStorage: window.sessionStorage },
    } as SpaceRuntime);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null for a missing key and for an empty string", () => {
    expect(readStoredSessionString(KEY)).toBeNull();

    window.sessionStorage.setItem(KEY, "");
    expect(readStoredSessionString(KEY)).toBeNull();
  });

  it("reads back a written value unchanged", () => {
    writeStoredSessionString(KEY, "compact-mode");
    expect(readStoredSessionString(KEY)).toBe("compact-mode");
  });

  it("removes the key when writing null or an empty string", () => {
    window.sessionStorage.setItem(KEY, "initial");
    writeStoredSessionString(KEY, null);
    expect(window.sessionStorage.getItem(KEY)).toBeNull();

    window.sessionStorage.setItem(KEY, "initial");
    writeStoredSessionString(KEY, "");
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it("returns null when sessionStorage.getItem throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });

    expect(readStoredSessionString(KEY)).toBeNull();
  });

  it("does not throw when sessionStorage.setItem throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });

    expect(() => writeStoredSessionString(KEY, "value")).not.toThrow();
  });
});
