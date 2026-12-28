import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { MemoryEntry } from "@space/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryWorkspace } from "../src/features/memory-workspace/MemoryWorkspace.js";
import { api } from "../src/live-api.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

const entry = (id: string, title: string): MemoryEntry => ({
  id, title, scope: "SYSTEM", roomId: null, provenance: "/opt/spaceapp/docs/space_memory_2026-12.md", createdAt: "2026-12-20T10:00:00.000Z",
  body: `## 2026-12-20 - Space canonical memory: ${title}\n\n- Source: Space API memory.save; trace=x.\n- created_at=2026-12-20T10:00:00.000Z\n- Tags: backup, nas\n- The backup of ${title}`
});
const lane = { status: "VERIFIED" as const, statusReason: "on", checkedAt: null };
const answer = (data: MemoryEntry[], page: number, totalItems: number) => ({
  data, pagination: { page, pageSize: 20, totalItems, totalPages: Math.ceil(totalItems / 20) }, search: { mode: "keyword" as const, keyword: lane, semantic: lane }
});
const search = (value: string) => {
  fireEvent.change(screen.getByRole("searchbox", { name: "Search canonical memory" }), { target: { value } });
  fireEvent.submit(screen.getByRole("search"));
};

describe("Memory workspace entries", () => {
  beforeEach(() => {
    installSpaceRuntime(liveRuntime);
    vi.spyOn(api, "memoryCalendar").mockResolvedValue({ data: { year: 2026, month: "2026-12", selectedDate: null, availableMonths: ["2026-12"], availableYears: [2026],
      stats: { totalMemories: 0, activeDays: 0, yearMemories: 0, maxDailyCount: 1 }, heatMap: {}, records: [] } });
    vi.spyOn(api, "memoryEntry").mockImplementation(async (id) => entry(id, id === "m:new" ? "New one" : "NAS"));
    vi.spyOn(api, "memoryGraphNode").mockResolvedValue({ node: { id: "m:1", type: "MEMORY", label: "NAS in the map", sourcePath: null, recordId: "m:1" }, record: null, relatedNodes: [], relatedEdges: [], issues: [] });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(["desktop", "mobile"] as const)("searches by words and by meaning, page after page, on %s", async (shellMode) => {
    const memory = vi.spyOn(api, "memory").mockImplementation(async (query) => query?.page === 2 ? answer([entry("m:2", "Second")], 2, 21) : answer([entry("m:1", "NAS")], 1, 21));
    render(<MemoryWorkspace shellMode={shellMode} activeRoomId={null} onClose={() => undefined} />);
    search("backup");
    const results = await screen.findByLabelText("Memory search results");
    expect(await within(results).findByText("The backup of NAS")).toBeTruthy();
    expect(within(results).queryByText(/created_at=/)).toBeNull();
    fireEvent.click(within(results).getByRole("button", { name: /Load more/ }));
    expect(await within(results).findByText("Second")).toBeTruthy();
    expect(within(results).getByText("NAS")).toBeTruthy();
    fireEvent.click(within(results).getByRole("button", { name: "Meaning" }));
    await waitFor(() => expect(memory).toHaveBeenLastCalledWith({ q: "backup", searchMode: "semantic", page: 1, pageSize: 20 }));
  });

  it("opens an entry without the graph and reads its connections only when asked", async () => {
    vi.spyOn(api, "memory").mockResolvedValue(answer([entry("m:1", "NAS")], 1, 1));
    render(<MemoryWorkspace shellMode="desktop" activeRoomId={null} onClose={() => undefined} />);
    search("backup");
    fireEvent.click(await screen.findByRole("button", { name: /Inspect Details/ }));
    const detail = await screen.findByLabelText("Memory detail");
    expect(within(detail).getByText("The backup of NAS")).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(api.memoryGraphNode).not.toHaveBeenCalled();
    fireEvent.click(within(detail).getByRole("button", { name: /Show connections/ }));
    expect(await screen.findByText("NAS in the map")).toBeTruthy();
  });

  it("replaces an entry with a new one that supersedes it, and never drops typed text on Escape or a failed save", async () => {
    vi.spyOn(api, "memory").mockResolvedValue(answer([entry("m:1", "NAS")], 1, 1));
    const create = vi.spyOn(api, "createMemory").mockRejectedValueOnce(new Error("Disk is full")).mockResolvedValue(entry("m:new", "New one"));
    const onClose = vi.fn();
    render(<MemoryWorkspace shellMode="desktop" activeRoomId={null} onClose={onClose} />);
    search("backup");
    fireEvent.click(await screen.findByRole("button", { name: /Inspect Details/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Replace/ }));
    const form = screen.getByRole("form", { name: "Replace memory" });
    fireEvent.change(within(form).getByLabelText("What to remember"), { target: { value: "Corrected" } });
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    fireEvent.submit(form);
    expect((await within(form).findByRole("alert")).textContent).toContain("Disk is full");
    expect((within(form).getByLabelText("What to remember") as HTMLTextAreaElement).value).toBe("Corrected");
    fireEvent.submit(form);
    expect(await screen.findByText("The backup of New one")).toBeTruthy();
    expect(create).toHaveBeenLastCalledWith({ scope: "SYSTEM", roomId: null, title: "NAS", body: "Corrected\n\nsupersedes=m:1", provenance: "operator:memory-workspace", tags: ["backup", "nas"] });
    expect(onClose).not.toHaveBeenCalled();
    // The Calendar and the results read again after a save.
    expect(api.memory).toHaveBeenCalledTimes(2);
  });

  it("saves a new memory from any mode", async () => {
    const create = vi.spyOn(api, "createMemory").mockResolvedValue(entry("m:new", "New one"));
    render(<MemoryWorkspace shellMode="desktop" activeRoomId={null} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "New memory" }));
    const form = screen.getByRole("form", { name: "New memory" });
    fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "New one" } });
    fireEvent.change(within(form).getByLabelText("What to remember"), { target: { value: "Text" } });
    fireEvent.submit(form);
    await screen.findByLabelText("Memory detail");
    expect(create).toHaveBeenCalledWith({ scope: "SYSTEM", roomId: null, title: "New one", body: "Text", provenance: "operator:memory-workspace", tags: [] });
    await waitFor(() => expect(api.memoryCalendar).toHaveBeenCalledTimes(2));
  });
});
