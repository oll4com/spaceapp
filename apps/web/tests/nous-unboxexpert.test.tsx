import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UBX_GOAL_ID, UBX_MONTHLY_TARGET_EUR, UBX_REFRESH_MS, type ExampleStoreReport } from "@space/contracts";
import { NousExampleStore } from "../src/features/nous/NousExampleStore.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

// Operator 20/12 (engproj:n3fnaUFNBsYp): every source shows its read state; an unread sale is "Not read", never 0.
const report: ExampleStoreReport = { schemaVersion: 1, generatedAt: "2026-12-20T12:00:00.000Z", refreshMs: UBX_REFRESH_MS, goalId: UBX_GOAL_ID,
  monthlyTargetEur: UBX_MONTHLY_TARGET_EUR, sources: [
    { id: "sales", label: "Sales and commissions", state: "OK", observedAt: "2026-12-20T01:30:00.000Z", detail: null,
      metrics: [{ id: "pending", label: "Pending", value: 157.92, unit: "EUR" }, { id: "paid", label: "Paid", value: null, unit: "EUR" }],
      tables: [{ id: "networks", label: "By network", columns: [{ id: "network", label: "Network" }, { id: "reason", label: "Reason" }],
        rows: [{ id: "b", cells: { network: "indiegala", reason: "Not read: onboarding" } }] }] },
    { id: "feeds", label: "Catalog and feeds", state: "ERROR", observedAt: null, detail: "The last daily refresh did not finish with exit 0.", metrics: [], tables: [] }
  ] };

beforeEach(() => {
  installSpaceRuntime(liveRuntime);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/nous/examplestore" ? Response.json({ report }) : Response.json({})));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows each source's read state, unknown values as a dash, and opens a table on demand", async () => {
  render(<QueryClientProvider client={new QueryClient()}><NousExampleStore active /></QueryClientProvider>);
  expect(await screen.findByText("€157.92")).toBeTruthy();
  expect(screen.getByTitle("Not measured").textContent).toBe("—");
  expect(screen.getByText("Read failed")).toBeTruthy();
  expect(screen.getByText("The last daily refresh did not finish with exit 0.")).toBeTruthy();
  expect(screen.queryByText("Not read: onboarding")).toBeNull();
  const summary = screen.getByText("By network");
  (summary.closest("details") as HTMLDetailsElement).open = true;
  fireEvent(summary.closest("details")!, new Event("toggle"));
  expect(await screen.findByText("Not read: onboarding")).toBeTruthy();
});

it("does not read while the tab is hidden", () => {
  render(<QueryClientProvider client={new QueryClient()}><NousExampleStore active={false} /></QueryClientProvider>);
  expect(fetch).not.toHaveBeenCalled();
});
