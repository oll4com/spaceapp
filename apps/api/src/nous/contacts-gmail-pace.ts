import { GmailMailboxError } from "../job-apply/gmail-mailbox.js";
import type { GmailMetadataReader } from "../mail-copilot/gmail-client.js";

// Contacts' background reads share the account's Gmail quota (15,000 units a minute per user) with Mail Copilot and the jobs:
// they pace by unit cost and wait out a rate limit quietly (operator 3/12, nous_msg:276b9068f1a74e458dabcaaf).
const UNITS = { profile: 1, sendAs: 1, listThreads: 10, thread: 10, message: 5, history: 2 } as const;
export const CONTACTS_GMAIL_UNITS_PER_SECOND = 50;
const MAX_BACKOFF_MS = 60_000;

/** Gmail is still rate limited past the round's deadline: the account's round ends without an error and resumes at `until`. */
export class GmailBusy extends Error {
  constructor(readonly until: number) { super("Gmail is busy."); }
}

/** The reader, paced per account; a rate limit stops every read of the account until Retry-After, else 2, 4, 8 … 60 s. */
export function pacedGmailReader(reader: GmailMetadataReader, input: { deadline: number; unitsPerSecond?: number; now?: () => number; sleep?: (ms: number) => Promise<void> }): GmailMetadataReader {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const msPerUnit = 1000 / (input.unitsPerSecond ?? CONTACTS_GMAIL_UNITS_PER_SECOND);
  let nextSlot = 0;
  /** Rate limits this round: the backoff only grows (a round is at most CONTACTS_ROUND_MS long). */
  let strikes = 0;
  let busy: GmailBusy | null = null;
  async function paced<T>(units: number, run: () => Promise<T>): Promise<T> {
    for (;;) {
      if (busy) throw busy;
      const at = Math.max(now(), nextSlot);
      nextSlot = at + units * msPerUnit;
      if (at > now()) await sleep(at - now());
      if (busy) throw busy;
      try {
        return await run();
      } catch (error) {
        if (!(error instanceof GmailMailboxError) || !error.rateLimited) throw error;
        const until = now() + (error.retryAfterMs ?? Math.min(2000 * 2 ** strikes++, MAX_BACKOFF_MS));
        nextSlot = Math.max(nextSlot, until);
        if (until > input.deadline) throw (busy = new GmailBusy(until));
      }
    }
  }
  return {
    profile: () => paced(UNITS.profile, () => reader.profile()),
    sendAs: () => paced(UNITS.sendAs, () => reader.sendAs()),
    listThreads: (query) => paced(UNITS.listThreads, () => reader.listThreads(query)),
    thread: (id, headers) => paced(UNITS.thread, () => reader.thread(id, headers)),
    message: (id) => paced(UNITS.message, () => reader.message(id)),
    history: (query) => paced(UNITS.history, () => reader.history(query))
  };
}
