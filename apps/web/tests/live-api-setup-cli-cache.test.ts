import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

// Plan RSGA3 step 6: the first OpenCode pane stayed black because the CLI list cached during setup still said "not ready".
describe("live API setup clears the cached CLI list", () => {
  it.each(["finish", "starter-room"] as const)("re-fetches CLI runtimes after setup %s", async (step) => {
    const runtimeCalls = vi.fn();
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === "/api/auth/csrf") return Response.json({ csrfToken: "csrf:one", headerName: "x-space-csrf-token" });
      if (url === "/api/cli/runtimes") { runtimeCalls(); return Response.json({ data: [{ id: "cli:opencode" }] }); }
      return Response.json({});
    }));
    const { api } = await import("../src/live-api.js");
    await api.cliRuntimes();
    await api.cliRuntimes({ allowStale: true });
    expect(runtimeCalls).toHaveBeenCalledTimes(1);
    if (step === "finish") await api.finishSetupRun({ id: "run:1" }, { draftRevision: 1, planDigest: "d" } as never);
    else await api.setupStarterRoom();
    await api.cliRuntimes({ allowStale: true });
    expect(runtimeCalls).toHaveBeenCalledTimes(2);
  });
});
