import { fireEvent, render, renderHook } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { announceFramePresses } from "../src/features/frame-press.js";
import { useDismissibleToolbarLayer } from "../src/icon-toolbar.js";
import { pressedBackdrop } from "../src/features/ui-controls/backdrop.js";

describe("outside clicks close popups (operator 22/12)", () => {
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

  it("announces a press inside an iframe, but not inside a popup's own frame", () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<iframe id="pane"></iframe><div role="dialog"><iframe id="own"></iframe></div>';
    const pressed = vi.fn();
    document.addEventListener("pointerdown", pressed);
    const stop = announceFramePresses();
    const focusFrame = (id: string) => {
      document.getElementById(id)!.focus();
      window.dispatchEvent(new Event("blur"));
      vi.runAllTimers();
    };
    focusFrame("own");
    expect(pressed).not.toHaveBeenCalled();
    focusFrame("pane");
    expect(pressed).toHaveBeenCalledTimes(1);
    stop();
    document.removeEventListener("pointerdown", pressed);
  });

  it("closes a dialog from its backdrop, not from its padding or content", () => {
    const onClose = vi.fn();
    const { container } = render(<dialog open onMouseDown={(event) => { if (pressedBackdrop(event)) onClose(); }}><input /></dialog>);
    const dialog = container.querySelector("dialog")!;
    dialog.getBoundingClientRect = () => new DOMRect(100, 100, 200, 200);
    fireEvent.mouseDown(dialog, { clientX: 105, clientY: 105 });
    fireEvent.mouseDown(container.querySelector("input")!, { clientX: 5, clientY: 5 });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(dialog, { clientX: 5, clientY: 5 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps one subscription across renders and calls the newest handler", () => {
    const subscribed = vi.spyOn(document, "addEventListener");
    const first = vi.fn();
    const second = vi.fn();
    const ref = { current: null };
    const { rerender } = renderHook(({ onDismiss }) => useDismissibleToolbarLayer({ containerRef: ref, active: true, onDismiss }), { initialProps: { onDismiss: first } });
    rerender({ onDismiss: second });
    expect(subscribed.mock.calls.filter(([type]) => type === "pointerdown")).toHaveLength(1);
    subscribed.mockRestore();
    fireEvent.pointerDown(document.body);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("closes on a press a drag handle stops, not on one in the layer or its portalled menu", () => {
    const onDismiss = vi.fn();
    function Layer() {
      const ref = useRef<HTMLDivElement>(null);
      useDismissibleToolbarLayer({ containerRef: ref, active: true, onDismiss });
      return <>
        <div ref={ref}>layer</div>
        <div data-toolbar-layer><button>portalled</button></div>
        <div onPointerDown={(event) => event.stopPropagation()}>handle</div>
      </>;
    }
    const { getByText } = render(<Layer />);
    fireEvent.pointerDown(getByText("layer"));
    fireEvent.pointerDown(getByText("portalled"));
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.pointerDown(getByText("handle"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
