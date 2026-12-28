import type { Artifact } from "@space/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  ARTIFACTS_UPDATED_EVENT,
  dispatchArtifactsUpdated,
  isArtifactsUpdatedDetail,
} from "../src/artifact-events.js";
import {
  CLI_RECOVERY_OPENED_EVENT,
  dispatchCliRecoveryOpened,
  parseCliRecoveryOpenedDetail,
} from "../src/cli-recovery-events.js";

const artifact: Artifact = {
  id: "artifact-1",
  roomId: "room-1",
  paneId: null,
  turnId: null,
  workflowId: null,
  kind: "IMAGE",
  mimeType: "image/png",
  storageUri: "space-artifact://room-media/artifact-1",
  sha256: "a".repeat(64),
  byteSize: 128,
  metadata: {},
  expiresAt: null,
  pinnedAt: null,
  deletedAt: null,
  createdAt: "2026-12-21T00:00:00.000Z",
};

describe("parseCliRecoveryOpenedDetail", () => {
  it("returns null for null, a string and an empty object", () => {
    expect(parseCliRecoveryOpenedDetail(null)).toBeNull();
    expect(parseCliRecoveryOpenedDetail("room")).toBeNull();
    expect(parseCliRecoveryOpenedDetail({})).toBeNull();
  });

  it("returns null for undefined, numbers, booleans and arrays", () => {
    expect(parseCliRecoveryOpenedDetail(undefined)).toBeNull();
    expect(parseCliRecoveryOpenedDetail(42)).toBeNull();
    expect(parseCliRecoveryOpenedDetail(true)).toBeNull();
    expect(parseCliRecoveryOpenedDetail([])).toBeNull();
  });

  it("returns a valid detail as is and drops extra fields", () => {
    expect(parseCliRecoveryOpenedDetail({ roomId: "r", paneId: null })).toEqual({ roomId: "r", paneId: null });
    expect(parseCliRecoveryOpenedDetail({ roomId: "r", paneId: "p" })).toEqual({ roomId: "r", paneId: "p" });
    expect(parseCliRecoveryOpenedDetail({ roomId: "r", paneId: "p", extra: 1 })).toEqual({ roomId: "r", paneId: "p" });
  });

  it("returns null for a non-string paneId, a missing paneId and an explicit undefined paneId", () => {
    expect(parseCliRecoveryOpenedDetail({ roomId: "r", paneId: 5 })).toBeNull();
    expect(parseCliRecoveryOpenedDetail({ roomId: "r" })).toBeNull();
    expect(parseCliRecoveryOpenedDetail({ roomId: "r", paneId: undefined })).toBeNull();
  });

  it("returns null for a non-string or missing roomId even with a valid paneId", () => {
    expect(parseCliRecoveryOpenedDetail({ roomId: 123, paneId: "p" })).toBeNull();
    expect(parseCliRecoveryOpenedDetail({ paneId: "p" })).toBeNull();
  });
});

describe("isArtifactsUpdatedDetail", () => {
  it("rejects null and details with the wrong field types", () => {
    expect(isArtifactsUpdatedDetail(null)).toBe(false);
    expect(isArtifactsUpdatedDetail({ roomId: 1, artifacts: [] })).toBe(false);
    expect(isArtifactsUpdatedDetail({ roomId: "r", artifacts: "x" })).toBe(false);
  });

  it("rejects missing keys and non-object inputs", () => {
    expect(isArtifactsUpdatedDetail({})).toBe(false);
    expect(isArtifactsUpdatedDetail({ roomId: "r" })).toBe(false);
    expect(isArtifactsUpdatedDetail({ artifacts: [] })).toBe(false);
    expect(isArtifactsUpdatedDetail(undefined)).toBe(false);
    expect(isArtifactsUpdatedDetail("detail")).toBe(false);
    expect(isArtifactsUpdatedDetail([])).toBe(false);
  });

  it("accepts a string roomId with an empty or non-empty artifacts array", () => {
    expect(isArtifactsUpdatedDetail({ roomId: "r", artifacts: [] })).toBe(true);
    expect(isArtifactsUpdatedDetail({ roomId: "r", artifacts: [artifact] })).toBe(true);
  });
});

describe("dispatch helpers", () => {
  it("sends nothing for an empty artifacts list", () => {
    const listener = vi.fn();
    window.addEventListener(ARTIFACTS_UPDATED_EVENT, listener);
    try {
      dispatchArtifactsUpdated("r", []);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(ARTIFACTS_UPDATED_EVENT, listener);
    }
  });

  it("sends the artifacts detail to a window listener", () => {
    const listener = vi.fn();
    window.addEventListener(ARTIFACTS_UPDATED_EVENT, listener);
    try {
      dispatchArtifactsUpdated("r", [artifact]);
      expect(listener).toHaveBeenCalledTimes(1);
      const event = listener.mock.calls[0]?.[0];
      expect(event).toBeInstanceOf(CustomEvent);
      expect((event as CustomEvent).detail).toEqual({ roomId: "r", artifacts: [artifact] });
    } finally {
      window.removeEventListener(ARTIFACTS_UPDATED_EVENT, listener);
    }
  });

  it("sends the cli recovery detail with a string paneId", () => {
    const listener = vi.fn();
    window.addEventListener(CLI_RECOVERY_OPENED_EVENT, listener);
    try {
      dispatchCliRecoveryOpened({ roomId: "r", paneId: "p" });
      expect(listener).toHaveBeenCalledTimes(1);
      const event = listener.mock.calls[0]?.[0];
      expect(event).toBeInstanceOf(CustomEvent);
      expect((event as CustomEvent).detail).toEqual({ roomId: "r", paneId: "p" });
    } finally {
      window.removeEventListener(CLI_RECOVERY_OPENED_EVENT, listener);
    }
  });

  it("sends the cli recovery detail with a null paneId", () => {
    const listener = vi.fn();
    window.addEventListener(CLI_RECOVERY_OPENED_EVENT, listener);
    try {
      dispatchCliRecoveryOpened({ roomId: "r", paneId: null });
      expect(listener).toHaveBeenCalledTimes(1);
      const event = listener.mock.calls[0]?.[0];
      expect(event).toBeInstanceOf(CustomEvent);
      expect((event as CustomEvent).detail).toEqual({ roomId: "r", paneId: null });
    } finally {
      window.removeEventListener(CLI_RECOVERY_OPENED_EVENT, listener);
    }
  });
});
