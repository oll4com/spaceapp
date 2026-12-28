import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
  expect(await screen.findAllByText("€157.92")).toHaveLength(2); // the overview and the source
  expect(screen.getAllByTitle("Not measured").map((entry) => entry.textContent)).toEqual(["—", "—"]);
  expect(screen.getByText("Read failed")).toBeTruthy();
  expect(screen.getByText("The last daily refresh did not finish with exit 0.")).toBeTruthy();
  expect(screen.queryByText("Not read: onboarding")).toBeNull();
  const summary = screen.getByText("By network");
  (summary.closest("details") as HTMLDetailsElement).open = true;
  fireEvent(summary.closest("details")!, new Event("toggle"));
  expect(await screen.findByText("Not read: onboarding")).toBeTruthy();
});

it("puts items, their share with views and the daily trend in the overview, and marks a delayed source", async () => {
  const day = (id: string, clicks: number) => ({ id, cells: { day: id, clicks } });
  const full: ExampleStoreReport = { ...report, sources: [
    { id: "catalog", label: "Items and categories", state: "STALE", observedAt: null, detail: null, metrics: [{ id: "items", label: "Items", value: 8379, unit: "COUNT" },
      { id: "viewed", label: "Items with views", value: 379, unit: "COUNT" }, { id: "viewed_share", label: "Items with views, share", value: 4.5, unit: "PERCENT" }],
      tables: [{ id: "categories", label: "Main categories", columns: [], rows: [{ id: "tech", cells: { name: "Electronics", items: 2408, share: 5.6 } }] }] },
    { id: "traffic", label: "Traffic", state: "ERROR", observedAt: null, detail: null, metrics: [],
      tables: [{ id: "clicks_daily", label: "By day", columns: [], rows: [day("2026-12-19", 3), day("2026-12-20", 4)] }] }
  ] };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ report: full })));
  render(<QueryClientProvider client={new QueryClient()}><NousExampleStore active /></QueryClientProvider>);
  const catalog = within(await screen.findByRole("region", { name: "Catalog" }));
  expect(catalog.getByText("8,379")).toBeTruthy();
  expect(catalog.getAllByText("Delayed")).toHaveLength(3);
  expect(within(screen.getByRole("region", { name: "Partner clicks" })).getByText("Traffic: Read failed")).toBeTruthy();
  expect(screen.getByRole("img", { name: "Items with views, 30 days: With views 379, No views 8,000" })).toBeTruthy();
  expect(screen.getByRole("img", { name: /Partner clicks 7 in total/u })).toBeTruthy();
  expect(screen.getByText("5.6% with views")).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Admitad orders by day" })).toBeNull();
});

it("does not read while the tab is hidden", () => {
  render(<QueryClientProvider client={new QueryClient()}><NousExampleStore active={false} /></QueryClientProvider>);
  expect(fetch).not.toHaveBeenCalled();
});
