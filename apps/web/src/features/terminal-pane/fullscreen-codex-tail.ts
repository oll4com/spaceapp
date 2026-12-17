// xterm reports layout/redraw scrolls through the same onScroll as user scrolls.
export function createFullscreenCodexTail(host: HTMLElement, atBottom: () => boolean, scrollToBottom: () => void) {
  let visible = false;
  let leftAtBottom = false;
  let pending: { restore: () => void; cancel: () => void } | undefined;

  function visibility(next: boolean) {
    if (visible && !next) {
      leftAtBottom = atBottom();
      pending?.cancel();
    }
    visible = next;
  }

  function prepare(signal: AbortSignal) {
    pending?.cancel();
    if (visible || !leftAtBottom || signal.aborted) return;
    const gestures = new AbortController();
    function cancel() {
      gestures.abort();
      signal.removeEventListener("abort", cancel);
      pending = undefined;
    }
    const restore = () => {
      if (pending?.restore !== restore || !visible) return;
      cancel();
      if (!atBottom()) scrollToBottom();
    };
    pending = { restore, cancel };
    signal.addEventListener("abort", cancel, { once: true });
    const options = { capture: true, passive: true, signal: gestures.signal };
    host.addEventListener("wheel", e => { if (e.deltaY && !e.ctrlKey) cancel(); }, options);
    host.addEventListener("pointerdown", e => {
      if (e.button === 1 || (e.target instanceof Element && e.target.closest(".scrollbar"))) cancel();
    }, options);
    host.addEventListener("keydown", e => {
      if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"].includes(e.key)) cancel();
    }, options);
    return restore;
  }

  return { visibility, prepare, get restore() { return pending?.restore; }, cancel: () => pending?.cancel() };
}
