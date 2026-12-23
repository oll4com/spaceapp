import { useWorkspaceSurface } from "../ui-theme/WorkspaceSurface.js";
import { useMenuWheel, useRailPopover } from "../rail-popover.js";
import { Check, Grid2X2, Loader2, Minus, Plus } from "../ui-theme/app-icons.js";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import type { Room } from "@space/contracts";
import { PANE_LAYOUT_MENU_ID } from "../toolbar-menu-ids.js";
export { PANE_LAYOUT_MENU_ID } from "../toolbar-menu-ids.js";

type PaneLayoutColumns = Room["paneLayoutColumns"];
type PaneLayoutHeight = Room["paneLayoutHeight"];

export interface EmptySlotsMetrics {
  count: number;
  min: number;
  max: number;
  onIncrement: () => void;
  onDecrement: () => void;
  disabled?: boolean;
  disabledReason?: string;
}

interface PaneLayoutMenuProps {
  automaticColumns: number;
  currentColumns: PaneLayoutColumns;
  currentHeight?: PaneLayoutHeight;
  emptySlots?: EmptySlotsMetrics;
  error: string | null;
  maximumColumns: number;
  menuId?: string;
  onClose: () => void;
  onSelect: (columns: PaneLayoutColumns) => void;
  onSelectHeight?: (height: 1 | 2 | 3 | 4) => void;
  pending: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  visiblePaneCount: number;
}

const paneLayoutOptions: Array<{ label: string; value: PaneLayoutColumns }> = [
  { label: "Automatic", value: null },
  { label: "Fullscreen", value: 0 },
  { label: "1 column", value: 1 },
  { label: "2 columns", value: 2 },
  { label: "3 columns", value: 3 },
  { label: "4 columns", value: 4 }
];

type PaneLayoutPreviewMetrics = { columns: number; rows: number };

function previewMetrics(
  value: PaneLayoutColumns,
  automaticColumns: number,
  maximumColumns: number,
  visiblePaneCount: number
): PaneLayoutPreviewMetrics {
  if (value === 0) {
    return { columns: 1, rows: 1 };
  }
  const requestedColumns = value ?? automaticColumns;
  const columns = Math.max(1, Math.min(requestedColumns, maximumColumns, Math.max(visiblePaneCount, 1)));
  return {
    columns,
    rows: visiblePaneCount === 0 ? 0 : Math.ceil(visiblePaneCount / columns)
  };
}

function visiblePaneLayoutOptions(
  automaticColumns: number,
  currentColumns: PaneLayoutColumns,
  maximumColumns: number,
  visiblePaneCount: number
) {
  if (visiblePaneCount <= 1) {
    return [{ label: "Automatic", value: null, metrics: { columns: 1, rows: visiblePaneCount } }];
  }
  const options = paneLayoutOptions.map((option) => ({
    ...option,
    metrics: previewMetrics(option.value, automaticColumns, maximumColumns, visiblePaneCount)
  }));
  const signature = (option: (typeof options)[number]) =>
    option.value === 0
      ? `fullscreen-${option.metrics.rows}`
      : `${option.metrics.columns}x${option.metrics.rows}`;
  const currentSignature = signature(options.find((option) => option.value === currentColumns) ?? options[0]!);

  return options.filter((option, index) => {
    const optionSignature = signature(option);
    if (optionSignature === currentSignature) return option.value === currentColumns;
    return options.findIndex((candidate) => signature(candidate) === optionSignature) === index;
  });
}

function optionAccessibleName(label: string, visiblePaneCount: number, metrics: PaneLayoutPreviewMetrics) {
  if (label === "Fullscreen") {
    return `${label}, ${visiblePaneCount} visible pane${visiblePaneCount === 1 ? "" : "s"}, one at a time`;
  }
  return `${label}, ${visiblePaneCount} visible pane${visiblePaneCount === 1 ? "" : "s"}, ${metrics.rows} row${metrics.rows === 1 ? "" : "s"}`;
}

export function PaneLayoutMenu({
  automaticColumns,
  currentColumns,
  currentHeight = 1,
  emptySlots,
  error,
  maximumColumns,
  menuId = PANE_LAYOUT_MENU_ID,
  onClose,
  onSelect,
  onSelectHeight,
  pending,
  triggerRef,
  visiblePaneCount
}: PaneLayoutMenuProps) {
  const embedded = useWorkspaceSurface();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [optimisticHeight, setOptimisticHeight] = useState<number | null>(null);

  useEffect(() => {
    setOptimisticHeight(null);
  }, [currentHeight]);

  const effectiveHeight = optimisticHeight ?? currentHeight ?? 1;

  const emptySlotsCount = emptySlots?.count ?? 0;
  const canMinus = emptySlots ? emptySlots.count > emptySlots.min && !pending : false;
  const canPlus = emptySlots ? emptySlots.count < emptySlots.max && !pending : false;
  const emptySlotsReason = emptySlots?.disabledReason;
  // visiblePaneCount includes the empty slots, because both take a place in the grid.
  const paneCount = Math.max(0, visiblePaneCount - emptySlotsCount);

  useRailPopover(menuRef, triggerRef, !embedded);
  useMenuWheel(menuRef, '[role="menuitemradio"]', true, triggerRef, !embedded);
  const visibleOptions = useMemo(
    () => visiblePaneLayoutOptions(automaticColumns, currentColumns, maximumColumns, visiblePaneCount),
    [automaticColumns, currentColumns, maximumColumns, visiblePaneCount]
  );

  useEffect(() => {
    // Only when a floating menu opens: later changes must not take focus from the control in use.
    if (embedded) return;
    const menu = menuRef.current;
    (menu?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menu?.querySelector<HTMLButtonElement>('[role="menuitemradio"]'))?.focus();
  }, [embedded]);

  function closeAndRestoreFocus() {
    onClose();
    triggerRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeAndRestoreFocus();
      return;
    }

    const options = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
    const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") nextIndex = (currentIndex + 1 + options.length) % options.length;
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + options.length) % options.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = options.length - 1;
    if (nextIndex !== null) {
      event.preventDefault();
      options[nextIndex]?.focus();
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && currentIndex >= 0 && !pending) {
      event.preventDefault();
      onSelect(visibleOptions[currentIndex]?.value ?? null);
    }
  }

  return (
    <div
      ref={menuRef}
      id={menuId}
      className={`pane-layout-menu${embedded ? " workspace-inline-control" : " toolbar-floating-menu"}`}
      role="menu"
      aria-label="Pane layout presets"
      aria-busy={pending}
      onKeyDown={handleKeyDown}
    >
      <header className="pane-layout-header">
        <div className="pane-layout-header-title">
          <strong>Pane layout</strong>
          <span className="pane-layout-pane-count">{paneCount} visible pane{paneCount === 1 ? "" : "s"}</span>
        </div>
        <div className="pane-layout-height-control" role="group" aria-label="Height multiplier">
          <span className="pane-layout-height-label">Height</span>
          <div className="pane-layout-height-buttons">
            {([1, 2, 3, 4] as const).map((height) => {
              const isSelected = effectiveHeight === height;
              return (
                <button
                  key={height}
                  type="button"
                  className={`pane-layout-height-btn${isSelected ? " selected" : ""}`}
                  aria-pressed={isSelected}
                  aria-label={`Height ${height}`}
                  title={currentColumns === 0 ? "Fullscreen always fills the room height" : height === 1 ? "Normal row height" : `Rows ${height} times as tall`}
                  disabled={pending || currentColumns === 0}
                  onClick={() => {
                    const nextHeight = isSelected && height !== 1 ? 1 : height;
                    setOptimisticHeight(nextHeight);
                    onSelectHeight?.(nextHeight);
                  }}
                >
                  {height}
                </button>
              );
            })}
          </div>
        </div>
      </header>
      {emptySlots ? (
        <div
          className={`pane-layout-empty-slots desktop-empty-slots-action${emptySlots.disabled || (!canMinus && !canPlus) ? " is-disabled" : ""}`}
          role="button"
          tabIndex={0}
          aria-label="Empty slots"
          title={emptySlotsReason ?? (emptySlots.count >= emptySlots.max ? "Maximum empty slots reached" : "Adjust empty slots in room")}
          onKeyDown={(e) => {
            // The − and + buttons inside handle their own keys.
            if (e.target !== e.currentTarget) return;
            if (["ArrowRight", "ArrowLeft"].includes(e.key)) e.stopPropagation();
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (canPlus && emptySlots) emptySlots.onIncrement();
            } else if (e.key === "ArrowRight" || e.key === "+") {
              e.preventDefault();
              if (canPlus && emptySlots) emptySlots.onIncrement();
            } else if (e.key === "ArrowLeft" || e.key === "-") {
              e.preventDefault();
              if (canMinus && emptySlots) emptySlots.onDecrement();
            }
          }}
          onClick={() => {
            if (canPlus && emptySlots) emptySlots.onIncrement();
          }}
        >
          <Grid2X2 aria-hidden="true" />
          <span>
            <strong>Empty slots</strong>
            <small>{emptySlotsReason ? emptySlotsReason : `${emptySlotsCount} in room`}</small>
          </span>
          <span className="desktop-action-trailing" onClick={(e) => e.stopPropagation()}>
            <div
              className="cli-launcher-count-stepper"
              role="spinbutton"
              aria-valuenow={emptySlotsCount}
              aria-valuemin={emptySlots.min}
              aria-valuemax={emptySlots.max}
              aria-label="Empty slots count"
              onWheel={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.deltaY < 0 && canPlus) emptySlots?.onIncrement();
                else if (e.deltaY > 0 && canMinus) emptySlots?.onDecrement();
              }}
            >
              <button
                type="button"
                className="cli-count-btn cli-count-btn-minus"
                aria-label="Decrease empty slots"
                title="Decrease empty slots"
                disabled={!canMinus}
                onClick={(e) => {
                  e.stopPropagation();
                  emptySlots?.onDecrement();
                }}
              >
                <Minus aria-hidden="true" />
              </button>
              <span
                className="cli-count-value"
                title={`Empty slots (${emptySlots.min}-${emptySlots.max})`}
              >
                {emptySlotsCount}
              </span>
              <button
                type="button"
                className="cli-count-btn cli-count-btn-plus"
                aria-label="Increase empty slots"
                title="Increase empty slots"
                disabled={!canPlus}
                onClick={(e) => {
                  e.stopPropagation();
                  emptySlots?.onIncrement();
                }}
              >
                <Plus aria-hidden="true" />
              </button>
            </div>
          </span>
        </div>
      ) : null}
      <div className="pane-layout-options">
        {visibleOptions.map((option) => {
          const isCurrent = option.value === currentColumns;
          const metrics = option.metrics;
          const previewStyle = { "--pane-layout-preview-columns": metrics.columns } as CSSProperties;
          return (
            <button
              key={option.value ?? "automatic"}
              type="button"
              role="menuitemradio"
              aria-checked={isCurrent}
              aria-label={optionAccessibleName(option.label, paneCount, metrics)}
              className={isCurrent ? "selected" : undefined}
              data-preview-columns={metrics.columns}
              data-preview-rows={metrics.rows}
              disabled={pending}
              onClick={() => onSelect(option.value)}
            >
              <span
                className={option.value === 0 ? "pane-layout-preview is-fullscreen" : "pane-layout-preview"}
                style={previewStyle}
                aria-hidden="true"
              >
                {Array.from({ length: option.value === 0 ? 1 : visiblePaneCount }, (_, index) => (
                  <span key={index} className={index >= paneCount && option.value !== 0 ? "is-empty" : undefined} data-testid="pane-layout-preview-pane" />
                ))}
              </span>
              <span className="pane-layout-option-copy">
                <strong>{option.label}</strong>
                <small>{metrics.columns} × {metrics.rows || 0}</small>
              </span>
              <Check className="pane-layout-check" aria-hidden="true" />
            </button>
          );
        })}
        {visiblePaneCount <= 1 ? <p className="pane-layout-hint">{visiblePaneCount === 0 ? "Add panes to choose a layout." : "One pane fills the room. Add a pane or an empty slot to choose a layout."}</p> : null}
      </div>
      {pending ? (
        <p className="pane-layout-status" role="status" aria-live="polite">
          <Loader2 aria-hidden="true" /> Applying layout…
        </p>
      ) : null}
      {error ? <p className="pane-layout-error" role="alert">{error}</p> : null}
    </div>
  );
}
