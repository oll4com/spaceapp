import type { Pane, Room } from "@space/contracts";
import type { NousPaneCheck, NousPaneVerdict } from "@space/db";
import { paneLabel } from "./digest.js";
import { PANE_DUE_IDLE_MS, PANE_HOLD_MAX_MS, liveNextCheck, type NousPaneWatch } from "./pane-watch.js";

/**
 * Operator-approved 18/12 (Pane Watch 24 h on stable: 242 of 387 checks of unchanged panes came before they were due, batches at a turn's end):
 * a space_pane_checked with the verdict already recorded, on a pane Pane Watch saw no change in since Nous's last check, before that check is due,
 * records nothing and says when the pane comes back. Due is read early (the 60-minute hold caps every nextCheckAt, 30 minutes without one), so a doubt records.
 * shortcut: changedAt is the last standing tick's (about 10 min), a change since that tick is not seen yet; read it from the pane itself if that misleads Nous.
 */
export function unchangedCheck(check: NousPaneCheck | null, changedAt: string | null, verdict: NousPaneVerdict, now: number, nextCheckInMinutes?: number | null): string | null {
  if (!check || check.verdict !== verdict || !changedAt) return null;
  const checkedAt = Date.parse(check.checkedAt);
  if (Date.parse(changedAt) > checkedAt) return null;
  const next = liveNextCheck(check);
  // engproj:XvqAgFoWRgBE: a WAITING_DATE naming another date (or the first live one) is news: that date closes and reopens the pane. Under a minute apart is the same date.
  if (verdict === "WAITING_DATE" && nextCheckInMinutes && !(next !== null && Math.abs(now + nextCheckInMinutes * 60_000 - next) < 60_000)) return null;
  const due = next !== null ? Math.min(next, checkedAt + PANE_HOLD_MAX_MS) : checkedAt + PANE_DUE_IDLE_MS;
  if (!(now < due)) return null;
  const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
  return `Unchanged since your check at ${hhmm(checkedAt)} UTC (${verdict}, Pane Watch saw no change since): nothing recorded, that check stands. `
    + `It comes back at ${hhmm(due)} UTC or as soon as it changes; a different verdict is recorded at once.`;
}

/** space_pane_checked's answer when `unchangedCheck` holds, else null (no paneChangedAt dep: every check records, as before). */
export async function unchangedPaneCheck(deps: { paneWatch?: Pick<NousPaneWatch, "list">; paneChangedAt?(owner: string, paneId: string): Promise<string | null> },
  owner: string, room: Room, pane: Pane, verdict: NousPaneVerdict, nextCheckInMinutes?: number | null): Promise<{ ok: true; display: string; result: string } | null> {
  if (!deps.paneChangedAt || !deps.paneWatch) return null;
  const check = (await deps.paneWatch.list(owner).catch(() => [])).find((row) => row.paneId === pane.id) ?? null;
  const unchanged = unchangedCheck(check, await deps.paneChangedAt(owner, pane.id).catch(() => null), verdict, Date.now(), nextCheckInMinutes);
  return unchanged ? { ok: true, display: `Unchanged ${paneLabel(pane)} in ${room.name}: ${verdict} stands`, result: unchanged } : null;
}
