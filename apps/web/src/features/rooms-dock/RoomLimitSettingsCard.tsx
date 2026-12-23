import { useEffect, useState } from "react";
import { MAX_BROWSER_PANES_PER_ROOM, MAX_PANES_PER_ROOM, MAX_TABS_PER_BROWSER, MAX_ROOM_LIMIT, MAX_ROOMS } from "@space/contracts";
import { api } from "../../api.js";
import { SettingsLabel } from "../settings/SettingsLabel.js";
import { useUiText } from "../ui-language/ui-language.js";

type RoomLimits = { roomLimit: number; panesPerRoom: number; browserPanesPerRoom: number; tabsPerBrowser: number; cliPanesAtOnce: number };
const range = (max: number) => Array.from({ length: max }, (_, index) => index + 1);
const ROWS: Array<{ key: keyof RoomLimits; label: string; help: string; unit: string; options: number[] }> = [
  { key: "roomLimit", label: "Room limit", help: "How many rooms of your own you can open. With Warm on, this is also how many visited rooms this browser can keep ready, including the active room. Agent test rooms do not count toward your creation limit.",
    unit: "{count} rooms", options: range(MAX_ROOM_LIMIT) },
  { key: "panesPerRoom", label: "Panes per room", help: "How many open panes each room can hold. Browser panes your agents open for themselves do not count here. Panes already open stay; only new ones wait for a free slot.",
    unit: "{count} panes", options: range(MAX_PANES_PER_ROOM) },
  { key: "browserPanesPerRoom", label: "Browser panes per room", help: "How many Browser panes each room can hold. Above one, an agent opens its own Browser pane when another agent is using the first.",
    unit: "{count} browsers", options: range(MAX_BROWSER_PANES_PER_ROOM) },
  { key: "tabsPerBrowser", label: "Tabs per browser", help: "How many tabs each Browser pane can hold, yours and your agents' together. A new tab waits until one closes; tabs already open stay.",
    unit: "{count} tabs", options: range(MAX_TABS_PER_BROWSER) },
  { key: "cliPanesAtOnce", label: "CLI panes at once", help: "How many CLI panes may run at the same time. Past that, a CLI pane you open waits until another one stops or sleeps. Running panes are never stopped, and panes that Nous or a message wakes do not wait.",
    unit: "{count} panes", options: [0, ...range(16)] }
];

/** Half the memory at 500 MB per CLI (plan h1Gkm3AUkEMV measured 200–500), at most two per core. */
export const suggestedCliPanes = (totalBytes: number, coreCount: number) => Math.max(1, Math.min(Math.floor(totalBytes / 2 / 500e6), coreCount * 2));

/** Settings → Workspace → Rooms: how many rooms of their own the user may open (test rooms never count), and the panes and Browser panes each holds. */
export function RoomLimitSettingsCard({ onRoomLimitSaved }: { onRoomLimitSaved?: (limit: number) => void }) {
  const t = useUiText();
  const [limits, setLimits] = useState<RoomLimits | null>(null);
  const [suggested, setSuggested] = useState<number | null>(null);
  const [savingRoomLimit, setSavingRoomLimit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.userSettings().then((saved) => {
      if (live) setLimits({ roomLimit: saved.roomLimit ?? MAX_ROOMS, panesPerRoom: saved.panesPerRoom ?? MAX_PANES_PER_ROOM, browserPanesPerRoom: saved.browserPanesPerRoom ?? 2,
        tabsPerBrowser: saved.tabsPerBrowser ?? MAX_TABS_PER_BROWSER, cliPanesAtOnce: saved.cliPanesAtOnce ?? 0 });
    }).catch(() => { if (live) setError("Your settings could not load. Reopen Settings to try again."); });
    // Without host figures the choice stays, only its suggestion is missing.
    api.codexEnvironment().then(({ hostStats }) => {
      if (live && hostStats?.memory.totalBytes && hostStats.cpu.coreCount) setSuggested(suggestedCliPanes(hostStats.memory.totalBytes, hostStats.cpu.coreCount));
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  async function choose(key: keyof RoomLimits, next: number) {
    const previous = limits;
    if (!previous || (key === "roomLimit" && savingRoomLimit)) return;
    if (key === "roomLimit") setSavingRoomLimit(true);
    setLimits({ ...previous, [key]: next });
    setError(null);
    try {
      const saved = await api.updateUserSettings({ [key]: next });
      if (key === "roomLimit") onRoomLimitSaved?.(saved.roomLimit);
    } catch (cause) {
      setLimits(current => current && { ...current, [key]: previous[key] });
      setError(cause instanceof Error ? cause.message : "The room limit could not be saved. Try again.");
    } finally {
      if (key === "roomLimit") setSavingRoomLimit(false);
    }
  }

  return <section className="agent-settings-card settings-flat-card" aria-label="Room settings">
    {ROWS.map((row, index) => <label key={row.key} className="settings-flat-row">
      <SettingsLabel label={row.label} help={row.help}>
        {error && index === 0 ? <span role="alert">{t(error)}</span> : null}
      </SettingsLabel>
      <select aria-label={row.label} value={limits?.[row.key] ?? ""} disabled={limits === null || (row.key === "roomLimit" && savingRoomLimit)} onChange={(event) => void choose(row.key, Number(event.target.value))}>
        {limits === null ? <option value="">{t("Loading…")}</option> : null}
        {(row.key === "cliPanesAtOnce" ? [0, ...range(Math.max(16, suggested ?? 0, limits?.cliPanesAtOnce ?? 0))] : row.options).map((option) => <option key={option} value={option}>
          {option === 0 ? t("No limit") : t(row.key === "cliPanesAtOnce" && option === suggested ? "{count} panes (suggested for this computer)" : row.unit, { count: option })}
        </option>)}
      </select>
    </label>)}
  </section>;
}
