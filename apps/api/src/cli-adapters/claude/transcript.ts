import { claudeModelFamily } from "@space/contracts";

/** Space Gateway's pace hold answer (429 PACE_CAP) and the pace day's opening it names. */
const CLAUDE_PACE_HOLD = /Space Gateway is holding background work[\s\S]*?resumes at (\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC/;

export function claudePaceResumesAt(said: string): string | null {
  const pace = CLAUDE_PACE_HOLD.exec(said);
  return pace ? `${pace[1]}T${pace[2]}:00.000Z` : null;
}

/** Space Gateway's pool 429 names its wait only in words: "… The first one is back in 2h 5m (at 11:10)."; null without one. */
export function claudePoolWaitMs(said: string): number | null {
  const wait = /\bback in (?:(\d+)h)? ?(?:(\d+)m)?/.exec(said);
  return wait && (wait[1] || wait[2]) ? (Number(wait[1] ?? 0) * 60 + Number(wait[2] ?? 0)) * 60_000 : null;
}

export const claudePoolLimited = (said: string): boolean =>
  /\b(?:All \d+ Claude accounts in Space Gateway reached their|The Claude account in Space Gateway reached its) usage limit\./.test(said);

export const claudeInterruptRecord = (record: string): boolean => record.startsWith("[Request interrupted by user");

/** "Set model to `Haiku 5.5` for this session only with `low` effort"; picking the current model and effort again names no effort. */
export function claudeModelPickRecord(record: string): { model: string | null; effort: string | null } | null {
  if (!record.startsWith("<local-command-stdout>Set model to ")) return null;
  return { model: claudeModelFamily(record.split("</local-command-stdout>")[0]), effort: record.match(/\bwith `?(low|medium|high|xhigh|max)`? effort\b/)?.[1] ?? null };
}

/**
 * The tokens Claude Code's own idle hint names on its empty prompt ("new task? /clear to save 312.4k tokens": shown after 75 idle
 * minutes with 100k or more in context), else null.
 */
export function claudeClearHintTokens(screen: string): number | null {
  const hint = [...screen.matchAll(/new task\? \/clear to save ([\d.]+)([kM]?) tokens/g)].at(-1);
  return hint ? Math.round(Number(hint[1]) * (hint[2] === "M" ? 1e6 : hint[2] === "k" ? 1e3 : 1)) : null;
}
