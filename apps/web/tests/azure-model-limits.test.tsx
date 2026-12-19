import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AzureModelLimits } from "../src/features/space-gateway/AzureModelLimits.js";
import type { SpaceGatewayClient } from "../src/features/space-gateway/gateway-client.js";

afterEach(() => cleanup());

it("lists an Azure account's model limits and narrows to the ones below 1M or throttled in the last day", async () => {
  const seenAt = new Date().toISOString(), row = { accountId: "gw_account:a", account: "Azure 2", requestsPerMinute: 1000, seenAt, throttledAt: null };
  const azureLimits = vi.fn(async () => ({ data: [
    { ...row, model: "gpt-6.2-sol", tokensPerMinute: 1_000_000 },
    { ...row, model: "gpt-6.3-astra", tokensPerMinute: 250_000, requestsPerMinute: 250 },
    { ...row, model: "gpt-6-luna", tokensPerMinute: 1_000_000, throttledAt: seenAt },
    { ...row, accountId: "gw_account:b", model: "gpt-5.6-sol", tokensPerMinute: 10_000 }
  ] }));
  render(<AzureModelLimits client={{ azureLimits } as unknown as SpaceGatewayClient} accountId="gw_account:a" />);
  expect(await screen.findByText("Model limits (3, 2 with problems)")).toBeTruthy();
  expect(screen.getAllByRole("row")).toHaveLength(4);
  fireEvent.click(screen.getByRole("switch", { name: /Problems only/ }));
  expect(screen.getAllByRole("row").slice(1).map((tr) => tr.querySelector("code")?.textContent)).toEqual(["gpt-6-luna", "gpt-6.3-astra"]);
});
