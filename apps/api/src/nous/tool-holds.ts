import type { NousTurnFacts } from "@space/contracts";

type NousToolCounts = NousTurnFacts["tools"][string];
/** A tool's error texts in one turn; rows before 8/11 kept only the first, as `error`. Samples a hold refused are in `heldErrors` (migration 0489). */
export const toolErrorSamples = (tool: NousToolCounts): string[] => tool.errors ?? (tool.error ? [tool.error] : []);

/** tools.ts space_db_query: a failed read whose answer names the fix (db.ts) is a hold; slice 24 (17/12 01:59Z 0A000): a set-returning function in CASE carries PostgreSQL's hint (LATERAL), a Space 0A000 none. */
export const dbReadHold = (code: string, hinted: boolean) => code === "57014" || /^(?:42(?:P01|P10|703|702|601|883|804|501)|22P02|22007|2201B|21000)$/.test(code)
  || (code === "0A000" && hinted);
