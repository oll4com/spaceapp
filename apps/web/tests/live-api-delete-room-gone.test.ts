import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

// 30/11 03:25: "Delete 7 test rooms" on rooms an agent had already removed got 404 and the list took them back, twice.
describe("live API room delete", () => {
  it("counts a room that is already gone as deleted and still reports a refusal", async () => {
    let status = 404;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => String(input) === "/api/auth/csrf"
      ? Response.json({ csrfToken: "csrf:one", headerName: "x-space-csrf-token" })
      : Response.json({ error: { code: "REFUSED", message: "refused" } }, { status })));
    const { api } = await import("../src/live-api.js");
    await expect(api.deleteRoom("room:gone")).resolves.toEqual({ ok: true, roomId: "room:gone" });
    status = 409;
    await expect(api.deleteRoom("room:busy")).rejects.toMatchObject({ status: 409 });
  });
});
