import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { NousDecision } from "@space/contracts";
import type { NousCopilotItem } from "./tool-deps.js";
import { nousPace } from "./turbo.js";
import type { NousTurnItem } from "./turn-items.js";

const HOUR = 60 * 60_000;

/**
 * Plan clipboard:ctLH0WLP19Wf B7: one standing line per copilot whose open items sat `quietHours` (turbo.ts nousPace), listed again each `quietHours` while they sit.
 * shortcut: the oldest open item's age stands for the last exchange (a brief that leaves the item open does not reset it); read the step log's copilot steps if that re-lists too often.
 * Lists at each `quietHours` of that age; 1/12 stable: every API restart re-listed MAIL (02:07, 03:20, 04:31, 04:58Z), so after a restart only a crossing in the last hour lists (with no store: the store keeps the slot itself).
 */
const RESTART_WINDOW_MS = HOUR;
/** Items only the operator moves (an account that needs them, a mail campaign or a delivery waiting for their approval): 1/12 the round listed FREELANCE's account item to Nous 7 times a day and A4 called it Nous's miss. */
const OPERATOR_ONLY = new Set(["FREELANCE ACCOUNT", "MAIL CAMPAIGN", "DESIGN APPROVAL", "VIDEO APPROVAL"]);
/** A paused Mail campaign moves by its own CAMPAIGN_PAUSED card (hourly while open; resolved = left paused): 11-14/12 mcamp:S03YMG0vEEjH, card resolved 11/12 12:08Z, re-listed every 4 h for 68 h (queue.md RSI copilot-round:MAIL). */
const OWN_CARD = new Set(["MAIL CAMPAIGN_PAUSED"]);
export const nousMovesItem = (copilot: string, kind: string) => !OPERATOR_ONLY.has(`${copilot} ${kind}`) && !OWN_CARD.has(`${copilot} ${kind}`);
/** The items that are Nous's to move now. Step log 20/12 (mailrev:mSeT9rVqEf-B, open nous_decision:60f234c5): a review already waiting on an open operator decision moves only by the operator. */
export function nousOpenItems<T extends Pick<NousCopilotItem, "copilot" | "kind" | "id">>(items: readonly T[], openDecisions: readonly Pick<NousDecision, "action">[]): T[] {
  const asked = new Set(openDecisions.flatMap((decision) => decision.action?.type === "COPILOT" ? [`${decision.action.copilot}:${decision.action.itemId}`] : []));
  return items.filter((item) => nousMovesItem(item.copilot, item.kind) && !asked.has(`${item.copilot}:${item.id}`));
}
/** Where the round's slots (owner/copilot → the oldest item's age in whole hours when last seen) outlive an API restart (wiring: nous/upgrades/copilot-round.json). */
export interface CopilotRoundStore { read(): Promise<Record<string, number>>; write(slots: Record<string, number>): Promise<void> }
export const copilotRoundFileStore = (dir: string): CopilotRoundStore => ({
  read: async () => JSON.parse(await readFile(join(dir, "copilot-round.json"), "utf8").catch(() => "{}")) as Record<string, number>,
  write: async (slots) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, "copilot-round.json"), `${JSON.stringify(slots, null, 1)}\n`); }
});
export function createCopilotRound(store?: CopilotRoundStore) {
  // 3-4/12 stable: deploys minutes apart still re-listed MAIL in the restart hour (04:57/05:07Z, 05:10-05:40Z four times), so slots persist.
  let loading: Promise<Map<string, number>> | null = null;
  return async (owner: string, items: readonly NousCopilotItem[], now: number, openDecisions: readonly Pick<NousDecision, "action">[] = [], quietHours = nousPace(false).copilotQuietHours): Promise<Array<[key: string, line: string, items: NousTurnItem[]]>> => {
    const slots = await (loading ??= (store?.read() ?? Promise.resolve({})).catch(() => ({})).then((saved) => new Map(Object.entries(saved))));
    let changed = false;
    const by = nousOpenItems(items, openDecisions).reduce((map, item) => map.set(item.copilot, [...(map.get(item.copilot) ?? []), item]), new Map<string, NousCopilotItem[]>());
    const lines = [...by].flatMap(([copilot, open]): Array<[string, string, NousTurnItem[]]> => {
      const oldest = Math.min(...open.map((item) => Date.parse(item.createdAt ?? "") || now)), key = `${owner}/${copilot}`;
      const age = now - oldest, hours = Math.floor(age / HOUR), slot = Math.floor(hours / quietHours), seen = slots.get(key);
      if (seen !== hours) { slots.set(key, hours); changed = true; }
      if (slot < 1 || (seen === undefined ? age % (quietHours * HOUR) >= RESTART_WINDOW_MS : slot <= Math.floor(seen / quietHours))) return [];
      return [[`copilot-round:${copilot}`, `Copilot round: ${copilot} has ${open.length} open item${open.length === 1 ? "" : "s"}, the oldest ${Math.round((now - oldest) / 3_600_000)} h `
        + `with no move: read its items (space_copilot_items), then answer each one or brief the copilot on it (${open.map((item) => `${item.kind} ${item.id} "${item.title}"`).join("; ")}).`,
        // Step log 18/12: a words-only line was passed 5 times in 20 h (mktpost:_nFkXOmEoLNB); as items each one is held until an act names it.
        open.map((item): NousTurnItem => item.kind === "REVIEW" ? { key: `review:${item.id}`, kind: "REVIEW", line: `${copilot} review ${item.id} "${item.title}": decide it.`, review: item.id }
          : { key: `copilot:${item.id}`, kind: "QUESTION", line: `${copilot} ${item.kind} ${item.id} "${item.title}": answer it or brief the copilot on it.`, refs: [item.id] })]];
    });
    if (changed) await store?.write(Object.fromEntries(slots)).catch(() => undefined);
    return lines;
  };
}
