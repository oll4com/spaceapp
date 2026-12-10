import { readFile } from "node:fs/promises";
import { NOUS_FREE_POOLS, nousFreePoolOf, SPACE_INSTALL_ROOT, type NousFreePool } from "@space/contracts";

/** Written daily by scripts/space-nous-model-ranking.mjs (operator 8/12): the best working model of each free pool, best first. */
export const NOUS_MODEL_RANKING_PATH = `${SPACE_INSTALL_ROOT}/var/space-nous-model-ranking.json`;

export type RankedFreePool = { pool: NousFreePool; model: string };

/** NOUS_FREE_POOLS' own order and models: the catalog's default, and what Nous uses while the ranking is missing or empty. */
export const staticFreePools = (): RankedFreePool[] =>
  (Object.keys(NOUS_FREE_POOLS) as NousFreePool[]).map((pool) => ({ pool, model: NOUS_FREE_POOLS[pool].model }));

/** The free pools in the daily ranking's order, each with its ranked model, then the unranked ones in NOUS_FREE_POOLS' order. */
export async function rankedFreePools(path = NOUS_MODEL_RANKING_PATH): Promise<RankedFreePool[]> {
  let top: unknown = [];
  try { top = (JSON.parse(await readFile(path, "utf8")) as { top?: unknown }).top; } catch { /* no ranking yet */ }
  const ranked = (Array.isArray(top) ? top : []).flatMap((entry: { id?: unknown }) => {
    const id = typeof entry?.id === "string" ? entry.id : "";
    const pool = nousFreePoolOf(id);
    return pool ? [{ pool, model: id.slice(id.indexOf(":") + 1) }] : [];
  });
  // Pools the ranking could not score today (rate limited, no list) follow with their own model, so the chain never gets shorter.
  return [...ranked, ...staticFreePools().filter(({ pool }) => !ranked.some((entry) => entry.pool === pool))];
}
