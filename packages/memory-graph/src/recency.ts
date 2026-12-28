interface Dated { createdAt: string; title: string; body: string }

/**
 * A match scoring at least this share of the best one is about the same topic, so its newest observation goes first. At 0.5 (until 22/12)
 * nearly every match passed and the order was only the date: the entry looked for came first in 37% of 150 real searches, at 0.9 in 83%.
 */
const TOPIC_SHARE = 0.9;

/**
 * When an entry's facts were observed (29/11: a pane saved "PTR still unset" observed 14:21-14:29Z at 16:43Z, after the 16:42Z
 * "rDNS set (verified)", and outranked it): the latest UTC time its text names on its save day up to the save, else the save time.
 * shortcut: a "HH:MMZ" naming another day reads as the save day; add a dated observed_at= on saves if that misorders entries.
 */
export function memoryAsOf(entry: Dated): string {
  const saved = Date.parse(entry.createdAt);
  if (!Number.isFinite(saved)) return entry.createdAt;
  const day = entry.createdAt.slice(0, 10);
  const named = [...`${entry.title}\n${entry.body}`.matchAll(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?:Z|\s?UTC)\b/g)]
    .map(m => Date.parse(`${day}T${m[1]!.padStart(2, "0")}:${m[2]}:00Z`)).filter(at => at <= saved);
  return named.length ? new Date(Math.max(...named)).toISOString() : entry.createdAt;
}

/**
 * Relevance-ranked matches with the ones about the topic newest observation first (stale "pending" never above a newer "done"), then the rest
 * by rank. `topic` is the score without its bonuses (exact phrase, age): they rank a match, they do not make it another topic.
 */
export function newestOnTopicFirst<T extends Dated>(ranked: ReadonlyArray<{ doc: T; score: number; topic?: number }>): T[] {
  const evidence = (row: { score: number; topic?: number }) => row.topic ?? row.score;
  const floor = ranked.reduce((best, row) => Math.max(best, evidence(row)), 0) * TOPIC_SHARE;
  const topic = ranked.filter(row => evidence(row) >= floor).map(row => ({ doc: row.doc, at: Date.parse(memoryAsOf(row.doc)) || 0 }))
    .sort((a, b) => b.at - a.at).map(row => row.doc);
  return [...topic, ...ranked.filter(row => evidence(row) < floor).map(row => row.doc)];
}

/** "2026-11-29 14:29Z (saved 16:43Z)": when the entry's facts were observed, and its save time when later. */
export function memoryWhen(entry: Dated): string {
  if (!Number.isFinite(Date.parse(entry.createdAt))) return entry.createdAt ?? "";
  const at = memoryAsOf(entry), time = (iso: string) => `${iso.slice(11, 16)}Z`;
  return `${at.slice(0, 10)} ${time(at)}${at.slice(0, 16) === entry.createdAt.slice(0, 16) ? "" : ` (saved ${time(entry.createdAt)})`}`;
}

export const NEWEST_FIRST_NOTE = "Newest observation first on each topic: where entries disagree, the first one is current and the ones below it are older history.";
