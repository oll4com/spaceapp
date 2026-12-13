import { Fragment, useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

export interface RadioTile { value: string; name: string; detail?: string; /** A heading shown before the first tile of each group. */ group?: string; art: ReactNode }

const STEPS: Record<string, number | undefined> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
/** Arrow keys move to the next or previous tile and pick it, Home and End the first and last, as native radios do. */
function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = radios.indexOf(event.target as HTMLElement);
  const step = STEPS[event.key];
  const next = event.key === "Home" ? radios[0] : event.key === "End" ? radios.at(-1) : step && at >= 0 ? radios[(at + step + radios.length) % radios.length] : undefined;
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.click();
}

/** A radiogroup of picture tiles with one tab stop: the checked tile, or the first when none is checked. */
export function RadioTiles({ label, value, tiles, onChange, className }: { label: string; value: string; tiles: RadioTile[]; onChange(value: string): void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // A list that scrolls (the formats) opens at its checked tile.
  useEffect(() => {
    const checked = ref.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (ref.current && checked) ref.current.scrollTop = checked.offsetTop - ref.current.clientHeight / 2;
  }, []);
  const tabStop = tiles.some((tile) => tile.value === value) ? value : tiles[0]?.value;
  return (
    <div ref={ref} role="radiogroup" aria-label={label} className={`dz-tiles${className ? ` ${className}` : ""}`} onKeyDown={onKeyDown}>
      {tiles.map((tile, index) => (
        <Fragment key={tile.value}>
          {tile.group && tile.group !== tiles[index - 1]?.group ? <span className="dz-tiles-group">{tile.group}</span> : null}
          <button type="button" role="radio" aria-checked={tile.value === value} tabIndex={tile.value === tabStop ? 0 : -1} className="dz-tile" onClick={() => onChange(tile.value)}>
            <span className="dz-tile-art" aria-hidden="true">{tile.art}</span>
            <span>{tile.name}</span>
            {tile.detail ? <>{" "}<small>{tile.detail}</small></> : null}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
