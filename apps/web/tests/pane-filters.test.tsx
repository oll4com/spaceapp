import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { PaneFiltersMenu } from "../src/features/pane-filters/PaneFiltersMenu.js";
import { PANE_FILTERS_STORAGE_KEY, paneMatchesFilters, readStoredPaneFilters, type PaneFilterId, type PaneSignals } from "../src/features/pane-filters/pane-filters.js";
import { usePaneFilters } from "../src/features/pane-filters/use-pane-filters.js";

const server = vi.hoisted(() => ({ signals: { running: [], planned: null } as { running: string[]; planned: string[] | null } }));
vi.mock("../src/features/pane-filters/read-pane-signals.js", () => ({ readPaneSignals: async () => server.signals }));

const pane = (id: string, categoryColor: Pane["categoryColor"] = null, extra: Partial<Pane> = {}) => ({ id, categoryColor, isMinimized: false, ...extra }) as Pane;
const human = pane("human", "yellow");
const nous = pane("nous", "blue");
const copilot = pane("copilot", "red", { engineerCopilotMetadata: { version: 1, role: "WORKER" } as never });
const task = pane("task", "purple");
const panes = [human, nous, copilot, task];

const matching = (filters: PaneFilterId[], signals?: PaneSignals) => panes.filter((item) => paneMatchesFilters(item, filters, signals)).map((item) => item.id);

function useHarness(initial: { roomId: string; displayed?: string; panes: Pane[]; selected: string }) {
  const [state, setState] = useState(initial);
  const filters = usePaneFilters({ roomId: state.roomId, displayedRoomId: state.displayed ?? state.roomId, panes: state.panes, selectedPaneId: state.selected, selectPane: (selected) => setState((current) => ({ ...current, selected })) });
  return { state, setState, ...filters, ids: filters.shown(state.roomId, state.panes).map((item) => item.id) };
}

beforeEach(() => { window.localStorage.clear(); server.signals = { running: ["nous"], planned: null }; });
afterEach(cleanup);

describe("pane filters", () => {
  it("joins the filters of one group and narrows across groups", () => {
    const signals = { running: ["human", "nous"], planned: ["nous", "task"] };
    expect(matching([], signals)).toEqual(["human", "nous", "copilot", "task"]);
    expect(matching(["running"], signals)).toEqual(["human", "nous"]);
    expect(matching(["running", "stopped"], signals)).toHaveLength(4);
    expect(matching(["operator", "copilot"], signals)).toEqual(["human", "copilot"]);
    expect(matching(["running", "nous", "copilot"], signals)).toEqual(["nous"]);
    expect(matching(["no-plan", "stopped"], signals)).toEqual(["copilot"]);
    // Not read yet: only what the pane itself says filters.
    expect(matching(["running", "plan", "nous"])).toEqual(["nous"]);
  });

  it("remembers each room's filters and ignores a broken store", () => {
    const { result } = renderHook(() => useHarness({ roomId: "room:a", panes, selected: "nous" }));
    act(() => result.current.setFilters(["nous"]));
    act(() => result.current.setState({ roomId: "room:b", panes, selected: "human" }));
    expect(result.current.filters).toEqual([]);
    expect(result.current.ids).toHaveLength(4);
    act(() => result.current.setFilters(["operator", "copilot"]));
    act(() => result.current.setState({ roomId: "room:a", panes, selected: "nous" }));
    expect(result.current.ids).toEqual(["nous"]);
    expect(readStoredPaneFilters()).toEqual({ "room:a": ["nous"], "room:b": ["operator", "copilot"] });
    window.localStorage.setItem(PANE_FILTERS_STORAGE_KEY, "{\"room:a\":[\"nous\",\"other\"],\"room:b\":5}");
    expect(readStoredPaneFilters()).toEqual({ "room:a": ["nous"], "room:b": [] });
    window.localStorage.setItem(PANE_FILTERS_STORAGE_KEY, "{");
    expect(readStoredPaneFilters()).toEqual({});
  });

  it("moves the selection to a matching pane, then keeps the pane in use when it stops matching", async () => {
    const { result } = renderHook(() => useHarness({ roomId: "room:a", panes, selected: "human" }));
    act(() => result.current.setFilters(["running"]));
    expect(result.current.ids).toHaveLength(4);
    await waitFor(() => expect(result.current.ids).toEqual(["nous"]));
    expect(result.current.state.selected).toBe("nous");
    server.signals = { running: ["task"], planned: null };
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(result.current.ids).toEqual(["nous", "task"]));
    expect(result.current.matchCount).toBe("1/0"); // the kept pane does not match
    act(() => result.current.setState((current) => ({ ...current, panes: current.panes.map((item) => item.id === "task" ? { ...item, isMinimized: true } : item) })));
    expect(result.current.matchCount).toBe("0/1");
    act(() => result.current.setState((current) => ({ ...current, panes })));
    act(() => result.current.setState((current) => ({ ...current, selected: "task" })));
    expect(result.current.ids).toEqual(["task"]);
  });

  it("hides the pane in use that stopped matching once its room leaves the screen (operator 22/12)", async () => {
    const roomA = { roomId: "room:a", displayed: "room:a", panes: [human, copilot], selected: "human" };
    const roomB = { roomId: "room:b", displayed: "room:b", panes: [nous], selected: "nous" };
    server.signals = { running: ["copilot"], planned: null };
    const { result } = renderHook(() => useHarness(roomA));
    const shownInA = () => result.current.shown("room:a", roomA.panes).map((item) => item.id);
    act(() => result.current.setFilters(["stopped"]));
    await waitFor(() => expect(shownInA()).toEqual(["human"]));
    server.signals = { running: ["human"], planned: null };
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(shownInA()).toEqual(["human", "copilot"])); // its prompt runs, the operator is still in the room
    act(() => result.current.setState({ ...roomB, displayed: "room:a" }));
    expect(shownInA()).toEqual(["human", "copilot"]); // still on screen while the next room prepares
    act(() => result.current.setState(roomB));
    expect(shownInA()).toEqual(["copilot"]);

    // A prompt sent just before leaving: the last read still says stopped, the first read back hides the pane.
    server.signals = { running: [], planned: null };
    act(() => result.current.setState(roomA));
    await waitFor(() => expect(shownInA()).toEqual(["human", "copilot"]));
    act(() => result.current.setState(roomA));
    act(() => result.current.setState(roomB));
    server.signals = { running: ["human"], planned: null };
    act(() => result.current.setState(roomA));
    expect(shownInA()).toEqual(["human", "copilot"]);
    await waitFor(() => expect(shownInA()).toEqual(["copilot"]));
  });

  it("shows a pane that was opened on purpose, not the fallback after a minimize", () => {
    const { result } = renderHook(() => useHarness({ roomId: "room:a", panes: [...panes, pane("nous-2", "blue")], selected: "nous" }));
    act(() => result.current.setFilters(["nous"]));
    act(() => result.current.setState((current) => ({ ...current, selected: "human" })));
    expect(result.current.ids).toEqual(["human", "nous", "nous-2"]);
    act(() => result.current.setState((current) => ({ ...current, selected: "nous" })));
    expect(result.current.ids).toEqual(["nous", "nous-2"]);
    act(() => result.current.setState((current) => ({ ...current, selected: "copilot", panes: current.panes.map((item) => item.id === "nous" ? { ...item, isMinimized: true } : item) })));
    expect(result.current.state.selected).toBe("nous-2");
  });

  it("toggles several filters in the menu, which stays open, and clears them", () => {
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<PaneFiltersMenu filters={["running"]} onChange={onChange} shownCount={2} totalCount={4} triggerRef={{ current: null }} onClose={onClose} />);
    expect(screen.getByText("2 of 4 panes shown")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Running" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Nous" }));
    expect(onChange).toHaveBeenLastCalledWith(["running", "nous"]);
    fireEvent.click(screen.getByRole("button", { name: "Running" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    fireEvent.pointerDown(screen.getByRole("dialog", { name: "Pane filters" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Pane filters" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
