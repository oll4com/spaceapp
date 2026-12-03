import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

// Move #5 (3/12): a tab left open overnight counts as active again when the owner comes back to it the next day.
describe("live API install activity", () => {
  it("reports once per UTC day, and again when the tab becomes visible on a new day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T22:00:00Z"));
    const fetchMock = vi.fn<typeof fetch>(async (input) => String(input) === "/api/auth/csrf"
      ? Response.json({ csrfToken: "csrf:one", headerName: "x-space-csrf-token" })
      : new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { api } = await import("../src/live-api.js");
    const reports = () => fetchMock.mock.calls.filter(([url]) => String(url) === "/api/telemetry/active").length;
    await api.reportInstallActivity();
    await api.reportInstallActivity();
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(reports()).toBe(1));
    vi.setSystemTime(new Date("2026-12-04T07:30:00Z"));
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(reports()).toBe(2));
  });
});
