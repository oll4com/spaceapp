import { afterEach, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

// SpaceApp Native: the server's root is the app's data folder, but the web bundle creates rooms with its own default.
it("opens a room without a project in its own folder, whichever install root names it", async () => {
  vi.stubEnv("SPACE_HOST_INSTALL_ROOT", "/Users/me/Library/Application Support/com.spaceapp.native");
  vi.resetModules();
  const { SPACE_INSTALL_ROOT, WEB_INSTALL_ROOT } = await import("@space/contracts");
  const { publicPaneCwd } = await import("../src/cli-parity.js");
  expect(SPACE_INSTALL_ROOT).not.toBe(WEB_INSTALL_ROOT);
  expect([null, SPACE_INSTALL_ROOT, WEB_INSTALL_ROOT].map((cwd) => publicPaneCwd(cwd, "/data/workspaces", "room:a")))
    .toEqual(Array(3).fill("/data/workspaces/room-a"));
  expect(publicPaneCwd("/Users/me/alpha", "/data/workspaces", "room:a")).toBe("/Users/me/alpha");
});
