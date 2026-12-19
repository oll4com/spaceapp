import { afterEach, describe, expect, it, vi } from "vitest";

// Φ1-1 (plan clipboard:h1Gkm3AUkEMV): the server keeps its paths; SPACE_HOST_* or a non-Linux home move them.
const load = async (platform: string, env: Record<string, string>) => {
  vi.resetModules();
  vi.stubGlobal("process", { ...process, platform, env });
  return import("../src/host-paths");
};

describe("host paths", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the server paths on Linux, even with dev's SPACE_INSTALL_ROOT", async () => {
    const paths = await load("linux", { HOME: "/home/x", SPACE_INSTALL_ROOT: "/opt/spaceapp-dev" });
    expect([paths.SPACE_INSTALL_ROOT, paths.SPACE_AGENT_HOME, paths.SPACE_DOCS_ROOT, paths.SPACE_AGENT_USER])
      .toEqual(["/opt/spaceapp", "/var/lib/spaceapp-user", "/opt/spaceapp/docs", "spaceapp-user"]);
  });

  it("defaults under the user's home on Windows and macOS", async () => {
    const win = await load("win32", { USERPROFILE: "C:\\Users\\ann", USERNAME: "ann" });
    expect([win.SPACE_INSTALL_ROOT, win.SPACE_AGENT_HOME, win.SPACE_DOCS_ROOT, win.SPACE_AGENT_USER])
      .toEqual(["C:\\Users\\ann/.spaceapp", "C:\\Users\\ann", "C:\\Users\\ann/.spaceapp/docs", "ann"]);
    const agents = new RegExp(`${win.pathPattern(win.SPACE_INSTALL_ROOT)}/AGENTS\\.md`, "iu");
    expect([agents.test("C:\\Users\\ann/.spaceapp/AGENTS.md"), agents.test("C:\\Users\\annX.spaceapp/AGENTS.md")]).toEqual([true, false]);
    const mac = await load("darwin", { HOME: "/Users/ann", USER: "ann", SPACE_HOST_INSTALL_ROOT: "/Applications/SpaceApp" });
    expect([mac.SPACE_INSTALL_ROOT, mac.SPACE_DOCS_ROOT]).toEqual(["/Applications/SpaceApp", "/Applications/SpaceApp/docs"]);
  });

  it("takes SPACE_HOST_* on Linux too", async () => {
    const paths = await load("linux", { SPACE_HOST_INSTALL_ROOT: "/opt/s", SPACE_HOST_AGENT_USER: "u" });
    expect([paths.SPACE_INSTALL_ROOT, paths.SPACE_AGENT_USER]).toEqual(["/opt/s", "u"]);
  });
});
