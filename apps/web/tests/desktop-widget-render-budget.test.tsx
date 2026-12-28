import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { DesktopWidgetsLayer, preloadDesktopWidgets } from "../src/features/desktop-widgets/DesktopWidgetsLayer.js";
import { useDesktopWidgets, loadWidgetStates, saveWidgetStates } from "../src/features/desktop-widgets/widget-storage.js";

beforeAll(() => preloadDesktopWidgets());
afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); });

it("does not remeasure or reschedule unchanged widgets on unrelated app renders", () => {
  vi.useFakeTimers();
  const states = loadWidgetStates();
  states.clock = { ...states.clock, enabled: true, x: 100, y: 100 };
  saveWidgetStates(states);
  function App({ tick }: { tick: number }) {
    const controller = useDesktopWidgets();
    return <><output>{tick}</output><DesktopWidgetsLayer widgetsController={controller} isHeaderDockActive={false} /></>;
  }
  const view = render(<App tick={0} />);
  act(() => vi.advanceTimersByTime(250));
  const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get");
  const frame = vi.spyOn(window, "requestAnimationFrame");
  for (let tick = 1; tick <= 20; tick++) view.rerender(<App tick={tick} />);
  expect(width).not.toHaveBeenCalled();
  expect(frame).not.toHaveBeenCalled();
  view.unmount();
});

it("still shows, moves and closes widgets after controller actions", () => {
  let controller: ReturnType<typeof useDesktopWidgets>;
  function App() {
    controller = useDesktopWidgets();
    return <DesktopWidgetsLayer widgetsController={controller} />;
  }
  const view = render(<App />);
  expect(view.container.querySelector("aside")).toBeNull();
  act(() => controller.toggleWidget("clock", true));
  expect(view.container.querySelector("aside")).not.toBeNull();
  act(() => controller.setPosition("clock", 100, 100, false));
  expect(view.container.querySelector("aside")!.style.transform).toContain("100px, 100px");
  act(() => controller.closeWidget("clock"));
  expect(view.container.querySelector("aside")).toBeNull();
});

it("watches the page for the toolbar once, however many widgets are open", () => {
  const observe = vi.spyOn(MutationObserver.prototype, "observe");
  const states = loadWidgetStates();
  for (const id of ["clock", "countdown-timer", "spaceapp-promo"] as const) states[id] = { ...states[id], enabled: true };
  saveWidgetStates(states);
  function App() {
    return <DesktopWidgetsLayer widgetsController={useDesktopWidgets()} />;
  }
  const view = render(<App />);
  expect(view.container.querySelectorAll("aside")).toHaveLength(3);
  expect(observe.mock.calls.filter(([target, options]) => target === document.body && options?.subtree)).toHaveLength(1);
});

it("counts real time down in a throttled tab and writes storage only now and then", () => {
  vi.useFakeTimers();
  const states = loadWidgetStates();
  states["countdown-timer"] = { ...states["countdown-timer"], enabled: true };
  saveWidgetStates(states);
  function App() {
    return <DesktopWidgetsLayer widgetsController={useDesktopWidgets()} />;
  }
  const view = render(<App />);
  fireEvent.click(screen.getByText("5m"));
  fireEvent.click(screen.getByLabelText("Start timer"));
  const write = vi.spyOn(Storage.prototype, "setItem");
  act(() => vi.advanceTimersByTime(14_000));
  expect(screen.getByText("04:46")).toBeTruthy();
  expect(write).not.toHaveBeenCalled();
  // One late tick after a minute in the background.
  vi.setSystemTime(Date.now() + 60_000);
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByText("03:45")).toBeTruthy();
  view.unmount();
  expect(localStorage.getItem("space.desktop-widgets.config.countdown-timer")).toContain('"remainingSeconds":225');
});

it("paints nothing while idle: no blur and no endless animation in the widget styles", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../src/features/desktop-widgets/desktop-widgets.css"), "utf8");
  expect(css).not.toMatch(/backdrop-filter|\binfinite\b|transition: width 0\.3s/);
});
