import { useEffect, useState } from "react";
import { MAX_BROWSER_PANES_PER_ROOM, MAX_PANES_PER_ROOM, MAX_TABS_PER_BROWSER, MAX_ROOM_LIMIT, MAX_ROOMS } from "@space/contracts";
import { api } from "../../api.js";
import { SettingsLabel } from "../settings/SettingsLabel.js";

type RoomLimits = { roomLimit: number; panesPerRoom: number; browserPanesPerRoom: number; tabsPerBrowser: number };
const range = (max: number) => Array.from({ length: max }, (_, index) => index + 1);
const ROWS: Array<{ key: keyof RoomLimits; label: string; help: string; unit: string; options: number[] }> = [
  { key: "roomLimit", label: "Room limit", help: "How many rooms of your own you can open. Test rooms that agents open for their checks never count.",
    unit: "rooms", options: range(MAX_ROOM_LIMIT) },
  { key: "panesPerRoom", label: "Panes per room", help: "How many open panes each room can hold. Panes already open stay; only new ones wait for a free slot.",
    unit: "panes", options: range(MAX_PANES_PER_ROOM) },
  { key: "browserPanesPerRoom", label: "Browser panes per room", help: "How many Browser panes each room can hold. Above one, an agent opens its own Browser pane when another agent is using the first.",
    unit: "browsers", options: range(MAX_BROWSER_PANES_PER_ROOM) },
  { key: "tabsPerBrowser", label: "Tabs per browser", help: "How many tabs each Browser pane can hold, yours and your agents' together. A new tab waits until one closes; tabs already open stay.",
    unit: "tabs", options: range(MAX_TABS_PER_BROWSER) }
];

/** Settings → Workspace → Rooms: how many rooms of their own the user may open (test rooms never count), and the panes and Browser panes each holds. */
export function RoomLimitSettingsCard() {
  const [limits, setLimits] = useState<RoomLimits | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.userSettings().then((saved) => {
      if (live) setLimits({ roomLimit: saved.roomLimit ?? MAX_ROOMS, panesPerRoom: saved.panesPerRoom ?? MAX_PANES_PER_ROOM, browserPanesPerRoom: saved.browserPanesPerRoom ?? 2,
        tabsPerBrowser: saved.tabsPerBrowser ?? MAX_TABS_PER_BROWSER });
    }).catch(() => { if (live) setError("Your settings could not load. Reopen Settings to try again."); });
    return () => { live = false; };
  }, []);

  async function choose(key: keyof RoomLimits, next: number) {
    const previous = limits;
    if (!previous) return;
    setLimits({ ...previous, [key]: next });
    setError(null);
    try {
      await api.updateUserSettings({ [key]: next });
    } catch (cause) {
      setLimits(previous);
      setError(cause instanceof Error ? cause.message : "The room limit could not be saved. Try again.");
    }
  }

  return <section className="agent-settings-card settings-flat-card" aria-label="Room settings">
    {ROWS.map((row, index) => <label key={row.key} className="settings-flat-row">
      <SettingsLabel label={row.label} help={row.help}>
        {error && index === 0 ? <span role="alert">{error}</span> : null}
      </SettingsLabel>
      <select aria-label={row.label} value={limits?.[row.key] ?? ""} disabled={limits === null} onChange={(event) => void choose(row.key, Number(event.target.value))}>
        {limits === null ? <option value="">Loading…</option> : null}
        {row.options.map((option) => <option key={option} value={option}>{option} {row.unit}</option>)}
      </select>
    </label>)}
  </section>;
}
