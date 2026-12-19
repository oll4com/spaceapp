import { vi } from "vitest";

// The real sandbox check starts a Chrome (src/browser-sandbox.ts); tests that mock child_process or start sessions would
// wait on it. Every test keeps today's --no-sandbox argv; tests/browser-sandbox.test.ts tests the real module.
vi.mock("../../src/browser-sandbox.js", async (importOriginal) => {
  // The platform flags stay real: macOS Chrome needs --use-mock-keychain to load any page (SpaceApp Native Phase 5).
  const { CHROME_PLATFORM_ARGS } = await importOriginal<typeof import("../../src/browser-sandbox.js")>();
  return {
    CHROME_PLATFORM_ARGS,
    chromeSandboxCheck: () => ({
      args: async () => [...CHROME_PLATFORM_ARGS, "--no-sandbox"],
      state: () => ({ state: "NO_SANDBOX", reason: "test stub", checkedAt: null })
    })
  };
});
