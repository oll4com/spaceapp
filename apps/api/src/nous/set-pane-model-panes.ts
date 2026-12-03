import type { NousToolOutcome } from "./tool-deps.js";

/**
 * Daily Nous errors 30/11 (space_set_pane_model ×10 in 7 d, 8 in 24 h, all {panes: "[\"Cody\",\"Hugo\"]"} as the other pane tools take it,
 * refused as "pane: expected string"): a panes list with no pane sets each pane in turn through the whole tool path, so every guard applies.
 */
export async function eachPaneModel(raw: Record<string, unknown>, run: (args: Record<string, unknown>) => Promise<NousToolOutcome>): Promise<NousToolOutcome | null> {
  if (raw.pane !== undefined || raw.panes === undefined) return null;
  const { panes, ...rest } = raw;
  let given: unknown = panes;
  if (typeof given === "string" && /^\s*\[/.test(given)) try { given = JSON.parse(given) as unknown; } catch { /* kept as text: the schema names what is wrong */ }
  const list: unknown[] = [given].flat();
  if (list.length === 1) return run({ ...rest, pane: list[0] });
  const set: NousToolOutcome[] = [];
  for (const pane of list) set.push(await run({ ...rest, pane }));
  const ok = set.every((one) => one.ok);
  return { ok, ...(!ok && set.every((one) => one.ok || one.refused) ? { refused: true } : {}),
    display: set.map((one) => one.display).join("; "), result: set.map((one) => one.result).join("\n") };
}
