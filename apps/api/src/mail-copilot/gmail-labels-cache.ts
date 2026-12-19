// Nous 18/12: the Mail Copilot read an account's whole label list on most mail reads; the list changes only when a label is made, renamed or deleted.
export type GmailLabel = { id: string; name: string; type: string };

/** How long an account's label list is answered from memory: a label Space writes forgets it at once, one made in Gmail shows within this. */
export const GMAIL_LABELS_TTL_MS = 60_000;
const lists = new Map<string, { at: number; labels: Promise<GmailLabel[]> }>();

/** `account`'s labels from `read`, kept GMAIL_LABELS_TTL_MS; reads at the same time share one call, a failed read is not kept. */
export async function cachedGmailLabels(account: string, read: () => Promise<GmailLabel[]>): Promise<GmailLabel[]> {
  let entry = lists.get(account);
  if (!entry || Date.now() - entry.at > GMAIL_LABELS_TTL_MS) {
    const created = { at: Date.now(), labels: read() };
    entry = created;
    lists.set(account, created);
    created.labels.catch(() => { if (lists.get(account) === created) lists.delete(account); });
  }
  return (await entry.labels).map((label) => ({ ...label }));
}

/** After Space makes, renames or deletes a label of `account` (lower case); without one, every account's list (the write named none). */
export function forgetGmailLabels(account?: string): void {
  if (account) lists.delete(account); else lists.clear();
}
