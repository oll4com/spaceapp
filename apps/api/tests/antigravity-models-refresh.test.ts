import { expect, it, vi } from "vitest";
import type { GatewayAccount } from "@space/contracts";
import { createAntigravityModelsRefresh } from "../src/gateway/antigravity-models-refresh.js";

const now = Date.parse("2026-12-23T16:00:00Z");
const window = (usedPercent: number, resetAt: string) => ({ usedPercent, resetAt, windowMinutes: null });
const account = (id: string, planType: string, primary: ReturnType<typeof window>, secondary: ReturnType<typeof window>) =>
  ({ id, provider: "ANTIGRAVITY", planType, status: "ACTIVE", quotaGroups: [{ key: "gemini", primaryWindow: primary, secondaryWindow: secondary }] }) as unknown as GatewayAccount;
const past = "2026-12-23T13:58:47Z", later = "2026-12-26T22:11:22Z";

it("reads the Antigravity models again when an account's quota returns, once, and not while everything is spent", () => {
  const refresh = vi.fn(async () => { throw new Error("agy is busy"); });
  const look = createAntigravityModelsRefresh(refresh, () => now);
  const spent = account("one", "google-ai-pro", window(100, later), window(100, later));
  look([spent]); look([spent]);
  expect(refresh).not.toHaveBeenCalled();
  // 23/12: a used-up window whose reset has passed kept its 100% sample while the account already served.
  const back = account("two", "google-ai-pro", window(100, past), window(3, later));
  look([spent, back]); look([spent, back]);
  expect(refresh).toHaveBeenCalledTimes(1);
  look([spent]); look([account("one", "google-ai-pro", window(0, later), window(40, later))]);
  expect(refresh).toHaveBeenCalledTimes(2);
});
