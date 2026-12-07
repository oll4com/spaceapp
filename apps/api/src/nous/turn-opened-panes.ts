/**
 * Queue.md 3/12 REVIEW (repeated space_open_panes, steplog:repeat:space_open_panes): the load push fed a pane a Nous turn had just opened
 * 8-23 s before that turn sent its own brief (4/12 06:25Z Dino/Hugo, 2/12 01:24Z Bruno/Bob), so the turn opened another pane for the same work.
 * A pane a Nous turn opened is that turn's until this hold ends: its brief goes within 50 s (277 opens 30/11-4/12), 5 min also covers retries after a send guard.
 */
export const TURN_OPENED_HOLD_MS = 5 * 60_000;
const openedByOwner = new Map<string, Map<string, number>>();

export function markTurnOpened(owner: string, paneIds: readonly string[], at = Date.now()): void {
  const opened = openedByOwner.get(owner) ?? openedByOwner.set(owner, new Map()).get(owner)!;
  for (const [id, when] of opened) if (at - when >= TURN_OPENED_HOLD_MS) opened.delete(id);
  for (const id of paneIds) opened.set(id, at);
}

/** True while the Nous turn that opened this pane may still send it its brief; the load push leaves it alone until then. */
export const heldForOpeningTurn = (owner: string, paneId: string, at = Date.now()) => at - (openedByOwner.get(owner)?.get(paneId) ?? -Infinity) < TURN_OPENED_HOLD_MS;

/**
 * Same REVIEW, 4/12 05:07Z Dino/Cody, 06:25Z Dino/Emma → Hugo, 07:50Z Cleo/Dana: the brief to the pane a turn had just opened met a hold-once
 * check (sign-up address, the operator's limit, the account check) and the turn opened another pane, which met the same check. Until that pane
 * gets its work, the turn's next open is held once, naming it; a second open passes (parallel distinct work).
 */
const HOLD_ONCE = /^(Held once|Check the account first)/;
type Opened = { id: string; label: string | null; at: number; held?: string; named?: boolean };
const byTurn = new Map<string, Opened[]>();

/** Called after every tool call of a Nous turn (step-log-duties.ts withDutySteps). */
export function noteTurnPanes(turnId: string, name: string, args: Record<string, unknown>, outcome: { ok: boolean; refused?: boolean; display?: string; result?: unknown },
  opened: Array<{ id: string; label: string | null }>, at = Date.now()): void {
  for (const [turn, panes] of byTurn) if (panes.every((pane) => at - pane.at >= TURN_OPENED_HOLD_MS)) byTurn.delete(turn);
  if (name === "space_open_panes" && outcome.ok) byTurn.set(turnId, [...(byTurn.get(turnId) ?? []), ...opened.map((pane) => ({ ...pane, at }))]);
  if (!/^space_(send_to_pane|copilot_brief|answer_pane)$/.test(name)) return;
  const refs = [...(Array.isArray(args.panes) ? args.panes : []), args.pane].filter((ref): ref is string => typeof ref === "string").map((ref) => ref.toLowerCase());
  const panes = (byTurn.get(turnId) ?? []).filter((pane) => refs.includes(pane.id.toLowerCase()) || (pane.label !== null && refs.includes(pane.label.toLowerCase())));
  if (outcome.ok) byTurn.set(turnId, (byTurn.get(turnId) ?? []).filter((pane) => !panes.includes(pane)));
  else if (outcome.refused && HOLD_ONCE.test(outcome.display ?? "")) for (const pane of panes) pane.held = String(outcome.result ?? outcome.display).replace(/\s+/g, " ").slice(0, 200);
}

/** The refusal for this turn's next open while a pane it opened waits for a held brief; null when none does (or it was named once already). */
export function openWhileBriefHeld(turnId: string, at = Date.now()): string | null {
  const pane = (byTurn.get(turnId) ?? []).find((entry) => entry.held && !entry.named && at - entry.at < TURN_OPENED_HOLD_MS);
  if (!pane) return null;
  pane.named = true;
  const name = pane.label ? `${pane.label} (${pane.id})` : pane.id;
  return `${name}, which this turn opened ${Math.round((at - pane.at) / 1000)} s ago, has no work yet: your send to it was held once («${pane.held}»). `
    + `A new pane meets the same check, so send ${pane.label ?? pane.id} its work again as that hold says (fixed, or unchanged if it is right). `
    + "Nothing opened; if this open is for other work, call it again.";
}
