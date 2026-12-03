import type { NousTurnItem } from "./turn-items.js";

/** Plan clipboard:ctLH0WLP19Wf B6: past this many items in one turn the reads go to helpers; the A3 check (scripts/space-nous-step-log.mjs HELPER_ITEMS) reads the same number. */
export const HELPER_ITEMS = 10;

/** The turn prompt's section when work piles up (A3 red 30/11: 14-19 items at 05h, 08h, 09h with no helper); empty otherwise. */
export function helperPileText(items: readonly NousTurnItem[]): string {
  if (items.length <= HELPER_ITEMS) return "";
  return `# Work piles up\n${items.length} items to move in this turn, more than ${HELPER_ITEMS}: start helpers now (space_subagents, the independent reads at once) `
    + "for the reads and checks: reading panes, checking whether requests are finished, reading copilot queues. Keep the panes and your own calls for the acts "
    + "(sends, Dones, opens, answers) on what the helpers report.";
}
