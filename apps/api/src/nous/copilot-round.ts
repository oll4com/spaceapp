import type { NousCopilotItem } from "./tool-deps.js";

/** A copilot's named time with no exchange; the A4 check (scripts/space-nous-step-log.mjs COPILOT_QUIET_MS) reads the same 4 hours. */
export const COPILOT_QUIET_MS = 4 * 60 * 60_000;

/**
 * Plan clipboard:ctLH0WLP19Wf B7: one standing line per copilot whose open items sat COPILOT_QUIET_MS, listed again each COPILOT_QUIET_MS while they sit.
 * shortcut: the oldest open item's age stands for the last exchange (a brief that leaves the item open does not reset it); read the step log's copilot steps if that re-lists too often.
 * Lists at each COPILOT_QUIET_MS of that age; 1/12 stable: every API restart re-listed MAIL (02:07, 03:20, 04:31, 04:58Z), so after a restart only a crossing in the last hour lists.
 */
const RESTART_WINDOW_MS = 60 * 60_000;
/** Items only the operator moves (an account that needs them, a mail campaign or a delivery waiting for their approval): 1/12 the round listed FREELANCE's account item to Nous 7 times a day and A4 called it Nous's miss. */
const OPERATOR_ONLY = new Set(["FREELANCE ACCOUNT", "MAIL CAMPAIGN", "DESIGN APPROVAL", "VIDEO APPROVAL"]);
export const nousMovesItem = (copilot: string, kind: string) => !OPERATOR_ONLY.has(`${copilot} ${kind}`);
export function createCopilotRound() {
  const slots = new Map<string, number>();
  return (owner: string, items: readonly NousCopilotItem[], now: number): Array<[key: string, line: string]> => {
    const by = items.filter((item) => nousMovesItem(item.copilot, item.kind)).reduce((map, item) => map.set(item.copilot, [...(map.get(item.copilot) ?? []), item]), new Map<string, NousCopilotItem[]>());
    return [...by].flatMap(([copilot, open]) => {
      const oldest = Math.min(...open.map((item) => Date.parse(item.createdAt ?? "") || now)), key = `${owner}/${copilot}`;
      const age = now - oldest, slot = Math.floor(age / COPILOT_QUIET_MS), seen = slots.get(key);
      slots.set(key, slot);
      if (slot < 1 || (seen === undefined ? age % COPILOT_QUIET_MS >= RESTART_WINDOW_MS : slot <= seen)) return [];
      return [[`copilot-round:${copilot}`, `Copilot round: ${copilot} has ${open.length} open item${open.length === 1 ? "" : "s"}, the oldest ${Math.round((now - oldest) / 3_600_000)} h `
        + `with no move: read its items (space_copilot_items), then answer each one or brief the copilot on it (${open.map((item) => `${item.kind} ${item.id} "${item.title}"`).join("; ")}).`]];
    });
  };
}
