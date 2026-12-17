import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { BrainCircuit } from "../ui-theme/app-icons.js";
import { shouldPreserveForSnipTool } from "../snip-tool/snip-guard.js";

export type ModelMenuState = { open: boolean; setOpen: (open: boolean) => void };

type Props = {
  children: ((menu: ModelMenuState) => ReactNode) | null;
  attached: boolean;
  error: string | null;
  effort: string | null;
  retry: () => Promise<unknown>;
};

/** A click while discovery is pending should survive the transition to the real catalog, not disappear into a retry. */
export function ModelCatalogDisclosure({ children, attached, error, effort, retry }: Props) {
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const showStatus = !children && open;
  useEffect(() => {
    if (!showStatus) return;
    const outside = (e: PointerEvent) => {
      if (!shouldPreserveForSnipTool(e) && e.target instanceof Node && !root.current?.contains(e.target)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape, true); };
  }, [showStatus]);
  if (children) return children({ open, setOpen });
  const refresh = async () => {
    if (!attached || refreshing) return;
    setRefreshing(true);
    try { await retry(); } finally { setRefreshing(false); }
  };
  return <div className="terminal-model-picker" ref={root}>
    <button type="button" ref={trigger} className={`terminal-model-chip${effort ? " has-reasoning" : ""}`}
      data-effort={effort?.toLowerCase()} disabled={!attached} aria-label="Model availability" aria-expanded={open}
      aria-controls={open ? panel : undefined} title={error ?? "Loading models…"}
      onClick={() => { setOpen(!open); if (!open && error) void refresh(); }}><BrainCircuit aria-hidden="true" /></button>
    {open ? <div id={panel} className="terminal-model-popover terminal-model-popover-quick" role="region" aria-label="Model availability">
      <span role="status">{error ?? "Loading models…"}{error && refreshing ? " Retrying…" : ""}</span>
      {error && <button type="button" className="terminal-model-feedback-retry" disabled={!attached || refreshing} onClick={() => void refresh()}>Retry model list</button>}
    </div> : null}
  </div>;
}
