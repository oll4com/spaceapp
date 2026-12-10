// Review 2026-12-11: Nous dropped one character of a plan id (clipboard:ProxdWUf5jV) and of a pane id (pane:jbmOGsRVVd9); the error names the id it meant.
import { editDistance } from "./tool-guards.js";

const bare = (id: string) => id.replace(/^[a-z_]+:/i, "");

/** The one id (of 8+ characters) that is at most two characters off, else null (none or several fit). */
export function closestId(id: string, ids: string[]): string | null {
  const want = bare(id);
  if (want.length < 8) return null;
  const near = ids.filter((each) => editDistance(bare(each), want) <= 2);
  return near.length === 1 ? near[0]! : null;
}
