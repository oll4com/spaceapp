import { beforeEach, expect, it, vi } from "vitest";

const fetchSharedQuotaMetrics = vi.fn(async () => ({}));
vi.mock("../src/features/desktop-widgets/shared-quota-cache.js", () => ({ fetchSharedQuotaMetrics }));
vi.mock("../src/api.js", () => ({ api: {
  setGatewayAccountPaused: vi.fn(async (id: string) => ({ id })), deleteGatewayAccount: vi.fn(async (id: string) => ({ id, deleted: true })),
  updateGatewayAccount: vi.fn(async (id: string) => ({ id }))
} }));
const { defaultGatewayClient } = await import("../src/features/space-gateway/gateway-client.js");

beforeEach(() => fetchSharedQuotaMetrics.mockClear());

it("refreshes the shared quota sample when a provider account is paused, resumed or removed (operator 17/12)", async () => {
  await defaultGatewayClient.setAccountPaused("gw_account:a", true);
  await defaultGatewayClient.deleteAccount("gw_account:a");
  await defaultGatewayClient.updateAccount("gw_account:a", { paused: false });
  expect(fetchSharedQuotaMetrics.mock.calls).toEqual([[true], [true], [true]]);
  await defaultGatewayClient.updateAccount("gw_account:a", { alias: "x" });
  expect(fetchSharedQuotaMetrics).toHaveBeenCalledTimes(3);
});
