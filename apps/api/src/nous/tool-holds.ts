import type { NousTurnFacts } from "@space/contracts";

type NousToolCounts = NousTurnFacts["tools"][string];
/** A tool's error texts in one turn; rows before 8/11 kept only the first, as `error`. Samples a hold refused are in `heldErrors` (migration 0489). */
export const toolErrorSamples = (tool: NousToolCounts): string[] => tool.errors ?? (tool.error ? [tool.error] : []);

/** PostgreSQL 0A000 when a query puts jsonb_object_keys() or another set-returning function inside CASE or COALESCE. */
export const SET_RETURNING_IN_EXPR = /set-returning functions are not allowed in (?:CASE|COALESCE)\b/;
/** tools.ts space_db_query: a failed read whose answer names the fix (db.ts) is a hold; slice 24 (17/12 01:59Z 0A000): PostgreSQL's hint names LATERAL. */
export const dbReadHold = (code: string, message: string) => code === "57014" || /^(?:42(?:P01|P10|703|702|601|883|804|501)|22P02|22007|2201B|21000)$/.test(code)
  || (code === "0A000" && SET_RETURNING_IN_EXPR.test(message));
