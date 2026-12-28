/**
 * What a lane already raised to Nous, shown to its next turn on the same subjects. Step log 21/12: 339 of the Steward's and Desk's 1,280 raised
 * texts named only ids raised earlier that day, each in new words, so Space cannot drop them by text: the lane reads them and judges what changed.
 */
const RAISED_MS = 24 * 3_600_000;
// format: id-prefix
const REF = /\b(?:pane|clipboard|engproj|nous_decision|notification|task):[\w-]+/g;
const refsIn = (text: string): string[] => [...new Set(text.match(REF) ?? [])];

/** Each id's newest raised text; one older than a day is forgotten, so its subject goes up again. */
export type LaneRaised = Map<string, { at: number; text: string }>;

export function noteRaised(raised: LaneRaised, texts: readonly string[], now: number): void {
  for (const [ref, { at }] of raised) if (now - at >= RAISED_MS) raised.delete(ref);
  for (const text of texts) for (const ref of refsIn(text)) raised.set(ref, { at: now, text });
}

/** The prompt part for these lines (keys and texts); empty when none of their ids was raised. */
export function raisedText(raised: LaneRaised | undefined, lines: readonly string[], now: number): string {
  const rows = new Map(refsIn(lines.join("\n")).flatMap((ref) => { const entry = raised?.get(ref); return entry && now - entry.at < RAISED_MS ? [[entry.text, entry.at] as const] : []; }));
  return rows.size ? ["# You already raised these to Nous (Nous has them: raise one again only if it changed since, and then say only what changed)",
    ...[...rows].map(([text, at]) => `- ${new Date(at).toISOString().slice(11, 16)}Z: ${text}`)].join("\n") : "";
}
