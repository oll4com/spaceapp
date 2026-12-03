import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { HELPER_ITEMS, helperPileText } from "../src/nous/helper-pile.js";
import { nousToolDefinitions } from "../src/nous/tool-definitions.js";
import type { NousTurnItem } from "../src/nous/turn-items.js";

const items = (count: number): NousTurnItem[] => Array.from({ length: count }, (_, index) => ({ key: `request:${index}`, kind: "REQUEST", line: `request ${index}` }));

it("asks for helpers only when a turn carries more items than HELPER_ITEMS, the number the A3 check reads (plan ctLH0WLP19Wf B6)", () => {
  expect(helperPileText(items(HELPER_ITEMS))).toBe("");
  expect(helperPileText(items(HELPER_ITEMS + 4))).toMatch(/^# Work piles up\n14 items to move in this turn, more than 10: start helpers now \(space_subagents/);
  expect(readFileSync(new URL("../../../scripts/space-nous-step-log.mjs", import.meta.url), "utf8")).toContain(`export const HELPER_ITEMS = ${HELPER_ITEMS};`);
});

it("opens a pane only for work handed in the same turn (plan ctLH0WLP19Wf B11)", () => {
  expect(nousToolDefinitions({ copilots: true }).find((tool) => tool.name === "space_open_panes")?.description).toContain("Open one only for work you hand it in this same turn (space_send_to_pane right after)");
});
