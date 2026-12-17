import type { Terminal } from "@xterm/xterm";

type Prepare = (painted: () => void, signal: AbortSignal) => boolean;
const resident = new Map<string, Prepare>();

export function prepareFullscreenPaint(id: string, painted: () => void, signal: AbortSignal) {
  return resident.get(id)?.(painted, signal) ?? false;
}

export function registerFullscreenPaint(id: string, getTerminal: () => Pick<Terminal, "rows" | "onRender" | "refresh"> | null,
  afterBufferedTail: (parsed: () => void) => (() => void) | null,
  prepareTail?: (signal: AbortSignal) => (() => void) | undefined) {
  let release: (() => void) | undefined;
  const prepare: Prepare = (painted, signal) => {
    const terminal = getTerminal();
    if (!terminal || signal.aborted) return false;
    const restoreTail = prepareTail?.(signal);
    let render: { dispose(): void } | undefined;
    const unsubscribe = afterBufferedTail(() => {
      // A write callback means parsed, not painted. Refresh also covers control-only writes.
      restoreTail?.();
      render = terminal.onRender(painted);
      terminal.refresh(0, terminal.rows - 1);
    });
    if (!unsubscribe) return false;
    release = painted;
    signal.addEventListener("abort", () => { unsubscribe(); render?.dispose(); release = undefined; }, { once: true });
    return true;
  };
  resident.set(id, prepare);
  return () => { if (resident.get(id) === prepare) resident.delete(id); release?.(); };
}
