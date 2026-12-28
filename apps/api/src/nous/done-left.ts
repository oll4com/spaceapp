/**
 * Plan clipboard:eGnPLOrIPPAU Φ1.5 (operator 19/12): what a finished pane leaves comes from its own done report's left[] (space-progress --left),
 * never from reading its answer or screen; a non-empty left goes back to the pane as work, and only left [] lets its save go out.
 */
export interface LeftReport { status: string; at: string; left?: string[] | null }

/** True only for a done report whose left is [] (nothing left). */
export const nothingLeft = (last: LeftReport | null | undefined): boolean => last?.status === "DONE" && Array.isArray(last.left) && last.left.length === 0;

/** What a done report holds the save on: its left items, or (null) that it names none, a done from before left[]. */
export function leftLine(last: LeftReport): string {
  const at = `${last.at.slice(11, 16)} UTC`;
  return last.left?.length
    ? `its done report of ${at} leaves: ${last.left.map((item) => `"${item.replace(/\s+/g, " ")}"`).join(" | ")} → send it that work (space_send_to_pane); no save or close until it reports done with --left none`
    : `its done report of ${at} names no left (what is still to do) → ask it to report done again with --left "a | b" or --left none (space_send_to_pane); no save until it does`;
}
