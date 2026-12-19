import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const devices = new Map<string, number>();
vi.mock("node:fs/promises", () => ({
  stat: async (path: string) => ({ dev: devices.get(path) }),
  statfs: async () => ({ blocks: 100 * 1024 ** 2, bsize: 1024, bavail: 60 * 1024 ** 2 })
}));
const { PUBLIC_APP_DATA_PATH, collectStorageReadiness, publicAppDataPath } = await import("../src/storage-readiness.js");

describe("collectStorageReadiness", () => {
  beforeEach(() => devices.clear());

  it("verifies an app whose data (/opt/spaceapp/var) sits on its own disk while the app itself is on /", async () => {
    devices.set("/", 1).set("/opt/spaceapp/var", 2);
    const result = await collectStorageReadiness();
    expect(result).toMatchObject({ status: "VERIFIED", dedicatedAppVolume: true, app: { path: "/opt/spaceapp/var" } });
  });

  it("blocks when /opt/spaceapp/var shares the root device", async () => {
    devices.set("/", 1).set("/opt/spaceapp/var", 1);
    const result = await collectStorageReadiness();
    expect(result.status).toBe("BLOCKED");
    expect(result.statusReason).toContain("Dedicated /opt/spaceapp/var volume is not detected");
  });

  it("a public install without the Docker volume (the desktop app) measures its own var folder", () => {
    expect(publicAppDataPath()).toBe(existsSync(PUBLIC_APP_DATA_PATH) ? PUBLIC_APP_DATA_PATH : "/opt/spaceapp/var");
  });

  it("a public install on one disk passes unless free space is short", async () => {
    devices.set("/", 1).set("/opt/spaceapp/var", 1);
    expect(await collectStorageReadiness({ requireDedicatedVolume: false })).toMatchObject({ status: "VERIFIED", dedicatedAppVolume: false });
  });

  // Plan RSGA3 step 5 (Docker Desktop for Mac): the public data volume is /var/lib/spaceapp, not the container's /opt/spaceapp/var.
  it("a public install measures its spaceapp-data volume", async () => {
    devices.set("/", 1).set("/opt/spaceapp/var", 1).set(PUBLIC_APP_DATA_PATH, 2);
    const result = await collectStorageReadiness({ requireDedicatedVolume: false, appDataPath: PUBLIC_APP_DATA_PATH });
    expect(result).toMatchObject({ status: "VERIFIED", dedicatedAppVolume: true, app: { path: PUBLIC_APP_DATA_PATH } });
  });
});
