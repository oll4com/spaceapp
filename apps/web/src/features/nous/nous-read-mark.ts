/** A box in viewport px (getBoundingClientRect's top and bottom); `skipped`: the row is still an unpainted placeholder. */
export type ReadBox = { top: number; bottom: number; skipped?: boolean };

/**
 * The Conversation's last-read mark (operator nous_msg:443bb5d5: a yellow band on the scrollbar down to where they left off): the newest
 * time of the last row read. `ats` are the rows' newest times, oldest first; `box(i)` the row's box. A row is read once the view showed it
 * whole. `seen` keeps the rows whose end the view has shown, and the mark moves through the unbroken run of seen rows after it: opening at
 * the newest message jumps past the first unread row and leaves it unread, while a row that shifted out of view after it was seen (rows
 * above taking their real height, operator 27/11) no longer stops the band. `swept.at` is the newest row whose end the last measure showed
 * (the caller sets it to null on a jump or when it opens at the newest message): the rows after it up to the newest shown now count as
 * seen, so a fast scroll that passes rows between two frames still reads them (operator 30/11, phone).
 */
export function nextReadMark(ats: readonly string[], box: (index: number) => ReadBox, mark: string | null, view: ReadBox, seen: Set<string>,
  swept: { at: string | null } = { at: null }): string | null {
  let last = -1;
  for (let low = 0, high = ats.length - 1; low <= high;) {
    const middle = (low + high) >> 1;
    if (box(middle).bottom <= view.bottom + 1) { last = middle; low = middle + 1; } else high = middle - 1;
  }
  if (last < 0) return mark;
  // A placeholder in view (a jump or a fast scroll got there before the browser painted it) reads nothing until it is painted.
  for (let index = Math.min(last + 1, ats.length - 1); index >= 0 && box(index).bottom > view.top; index--) if (box(index).skipped) return mark;
  const from = swept.at;
  swept.at = ats[last]!;
  if (mark === null) return ats[last]!;
  for (let index = last; index >= 0 && (box(index).bottom > view.top || (from !== null && ats[index]! > from)); index--) seen.add(ats[index]!);
  let read = readRows(ats, mark);
  while (read < ats.length && seen.has(ats[read]!)) read++;
  return read && ats[read - 1]! > mark ? ats[read - 1]! : mark;
}

/** How many rows (oldest first) the mark covers. */
export const readRows = (ats: readonly string[], mark: string | null): number => mark === null ? 0 : ats.filter((at) => at <= mark).length;
