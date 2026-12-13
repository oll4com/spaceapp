/**
 * Duplicate work (operator 5/12 nous_msg:38974bfd «Διπλή δουλειά»): what ties a send to an operator request beyond the ids it cites,
 * and what tells that a busy pane is already on that request. CORE-016's claims (tool-kit.ts claimWork) and the request mover
 * (requests-waiting.ts) read these. Cases and evidence: ~/agent-workspace/reports/20261205-nous-duplicate-work/.
 */

/** A pane report that is not done or failed: its work is still on (busy-pane-guard.ts and the request mover). */
export const OPEN_REPORTS = new Set(["STARTED", "PROGRESS", "HEARTBEAT", "BLOCKED", "NEEDS_DECISION", "NEEDS_YOU", "WAITING", "QUESTION"]);

/** The 8-character short ids of the operator messages a text names (nous_msg:9fcf6cc9 or the full id). */
export const requestIdsIn = (text: string): string[] => [...new Set(Array.from(text.matchAll(/nous_msg:([0-9a-f]{8})/gi), (match) => match[1]!.toLowerCase()))];

/** The text names this operator message by its full or short id (nous_msg:9fcf6cc9…), or by the bare 8-character short id. */
export const namesRequest = (text: string, messageId: string): boolean => {
  const short = messageId.replace(/^nous_msg:/, "").slice(0, 8).toLowerCase();
  return short.length === 8 && new RegExp(`(?<![0-9a-f])${short}`, "i").test(text);
};

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** A quoted piece this long is the operator's words, not a common phrase. */
const QUOTE_MIN_CHARS = 24;
/** Only messages of the last 2 hours key a quote: an older message quoted in a brief is more often a standing rule cited in many briefs than the request itself. */
export const QUOTE_RECENT_MS = 2 * 3_600_000;

/**
 * 5/12 case 1: a goal turn briefed Bruno/Andy with the operator's words but no message id, so the operator turn's brief to Eva/Leo
 * (which cited the id) shared no key with it. A send that quotes a line of an operator message (24+ letters, accents and punctuation
 * ignored) of the last 2 hours is keyed by that message too.
 */
/** 7/12 (Finn held for Iris): a card answer's quoted card text ("… (the whole ask is under Details)") and Space's own note are not the operator's words. */
const ownWords = (content: string) => content.replace(/^\[[^\]]*\]\s*My answer to\b[^"]*"[\s\S]*?":\s*/, "").replace(/\n\((?:Space did not type it|From the operator's phone|Card stays open)[\s\S]*$/, "");

export function quotedOperatorKeys(text: string, messages: ReadonlyArray<{ id: string; kind: string; content: string; createdAt: string }>, now = Date.now()): string[] {
  const sent = plain(text);
  return messages.filter((message) => message.kind === "OPERATOR" && Date.parse(message.createdAt) >= now - QUOTE_RECENT_MS && ownWords(message.content).split(/[\n.!?;«»"“”]+/).map(plain)
    .some((line) => line.length >= QUOTE_MIN_CHARS && sent.includes(line))).map((message) => message.id);
}

/** Serializes one owner's check-and-claim, so two turns sending the same work at once cannot both pass the check before either records. */
export function claimLock() {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(owner: string, run: () => Promise<T>): Promise<T> => {
    const next = (tails.get(owner) ?? Promise.resolve()).then(run);
    const tail = next.catch(() => undefined);
    tails.set(owner, tail);
    void tail.then(() => { if (tails.get(owner) === tail) tails.delete(owner); });
    return next;
  };
}
