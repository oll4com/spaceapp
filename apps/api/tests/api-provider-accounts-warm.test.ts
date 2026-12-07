import { describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { createApp } from "../src/app.js";
import { getApiConfig } from "../src/config.js";

// Stable 6-7/12: every first GET /api/admin/api-provider-accounts after an API restart waited 3-7 s on a cold cache.
describe("API provider accounts warm at startup", () => {
  it("asks the provider once when the app is ready, before any request", async () => {
    const provider = vi.fn(async () => ({ data: [], pagination: { page: 1, pageSize: 1, totalItems: 0, totalPages: 1 },
      source: "test", isStale: false, error: null, checkedAt: new Date(0).toISOString() }));
    const app = await createApp({ store: new InMemorySpaceStore(), config: getApiConfig({}), apiProviderAccountsProvider: provider,
      auth: { sessionSecret: "api-provider-warm-secret", devLogin: false, secureCookies: false } });
    try {
      await app.ready();
      expect(provider).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });
});
