import { useEffect, useRef, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { shouldPreserveForSnipTool } from "../snip-tool/snip-guard.js";
import { useRailPopover } from "../rail-popover.js";
import { Check, ListFilter, X } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { PANE_FILTER_GROUPS, type PaneFilterId } from "./pane-filters.js";
import "./pane-filters.css";

export interface PaneFiltersMenuState {
  filters: PaneFilterId[];
  onChange: (filters: PaneFilterId[]) => void;
  shownCount: number;
  totalCount: number;
}

/** The rail's filter menu, in the frame of the Docks menu. It stays open while filters are picked. */
export function PaneFiltersMenu({ filters, onChange, shownCount, totalCount, triggerRef, onClose }: PaneFiltersMenuState & {
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const language = useUiLanguage();
  const shell = triggerRef.current?.closest<HTMLElement>("[data-shell-mode]");
  useRailPopover(menu, triggerRef);
  useEffect(() => {
    menu.current?.focus();
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node;
      if (shouldPreserveForSnipTool(event) || menu.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [onClose, triggerRef]);
  return createPortal(
    <div ref={menu} id="pane-filters-menu" className="desktop-navigation-menu is-docks pane-filters-menu" role="dialog" tabIndex={-1}
      aria-label={uiText(language, "Pane filters")}
      data-ui-theme={shell?.dataset.uiTheme} data-color-mode={shell?.dataset.colorMode} data-room-theme={shell?.dataset.roomTheme}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
        triggerRef.current?.focus();
      }}>
      <div className="desktop-menu-header">
        <span className="pane-filters-title">
          <ListFilter aria-hidden="true" />
          <span>
            <strong>{uiText(language, "Pane filters")}</strong>
            <small aria-live="polite">{uiText(language, "{shown} of {total} panes shown", { shown: shownCount, total: totalCount })}</small>
          </span>
        </span>
        <button type="button" className="desktop-menu-close" aria-label={uiText(language, "Close")} onClick={onClose}><X aria-hidden="true" /></button>
      </div>
      <div className="desktop-menu-actions">
        {PANE_FILTER_GROUPS.map((group) => (
          <div key={group.title} role="group" aria-label={uiText(language, group.title)}>
            <p className="desktop-menu-section-label" aria-hidden="true">{uiText(language, group.title)}</p>
            {group.filters.map(({ id, label, Icon, tone }) => (
              <button key={id} type="button" className="desktop-menu-action" aria-pressed={filters.includes(id)}
                style={{ "--pane-filter-tone": tone } as CSSProperties}
                onClick={() => onChange(filters.includes(id) ? filters.filter((active) => active !== id) : [...filters, id])}>
                <span className="pane-filter-icon"><Icon aria-hidden="true" /></span>
                <span><strong>{uiText(language, label)}</strong></span>
                {filters.includes(id) ? <Check className="pane-filter-check" aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        ))}
      </div>
      <button type="button" className="pane-filters-clear" disabled={!filters.length} onClick={() => onChange([])}>{uiText(language, "Clear filters")}</button>
    </div>,
    document.body
  );
}
