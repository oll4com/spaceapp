import type { BrowserHandoffRequest } from "@space/contracts";

/**
 * Operator 6/12 (nous_msg:39ddfd3cc72b4d1eb398e1c5, engproj:SiTKcbN6fj7O): five Google phone prompts for one YouTube Studio sign-in.
 * A pane raises one phone/2FA card per site sign-in in PHONE_ASK_WINDOW_MS; another one means the route must change, not a new tap.
 */
export const PHONE_ASK = /phone|\bpush\b|\bsms\b|\b2fa\b|\bmfa\b|2-step|two[- ]step|verify it'?s you|\btap\b|authenticator|κινητ/i;
export const PHONE_ASK_WINDOW_MS = 30 * 60_000;

const siteOf = (reason: string) => /\[site:([^\]]+)\]/.exec(reason)?.[1] ?? null;

/** The refusal for a repeated phone/2FA card of this pane and site, else null. A site unknown on either side counts as the same. */
export function phoneAskRepeat(earlier: readonly BrowserHandoffRequest[], ask: { paneId: string; kind: string; reason: string; site: string | null; account?: string | null; now: number }): string | null {
  if (ask.kind !== "MFA" && !PHONE_ASK.test(ask.reason)) return null;
  const since = ask.now - PHONE_ASK_WINDOW_MS;
  const prior = earlier.find((entry) => Date.parse(entry.requestedAt) >= since && (/^MFA: /.test(entry.reason) || PHONE_ASK.test(entry.reason))
    && (entry.paneId === ask.paneId ? !ask.site || !siteOf(entry.reason) || siteOf(entry.reason) === ask.site
      // Nous 7/12 (audit C18: 8 YouTube asks from 4 browser panes of one room on 6/12): another pane's ask counts for the same known site and account.
      : Boolean(ask.site) && siteOf(entry.reason) === ask.site && (!ask.account || entry.reason.includes(ask.account))));
  if (!prior) return null;
  return `Nothing raised: ${prior.paneId === ask.paneId ? "this pane" : `pane ${prior.paneId}`} already asked the operator for a phone/2FA tap${ask.site ? ` for ${ask.site}` : ""} at ${prior.requestedAt} (${prior.handoffRequestId}, ${prior.status}). `
    + "Only one such card per site sign-in in 30 minutes: the route must change. Do not ask again; find why the approval did not land "
    + "(a closed opener tab, another account or browser, a different sign-in method) and report it with space-progress blocked.";
}
