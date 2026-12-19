import type { NousDecision, NousDecisionAction } from "@space/contracts";
import { clipText } from "./tool-definitions.js";

/**
 * Slice 32 (escalation 91.2, 18/12: 8 stale asks, all withdrawn by Nous): STACKIT 14/12, 98a2aa42 asked a second mail to ISV-Sales@ 2 min after
 * the approved d4439bdb had gone out to isv-sales@ about the same missed call, then withdrew it. approvedReask needs the earlier id named.
 * A mail ask to the same recipients as an approved mail sent within the hour is held unless its body names that decision (a deliberate follow-up).
 */
export const SENT_MAIL_REASK_MS = 60 * 60_000;

const recipients = (action: NousDecisionAction) => action.type === "MAIL_SEND" ? [...action.mail.to].map((to) => to.trim().toLowerCase()).sort().join(",") : "";

/** The approved, sent mail (last SENT_MAIL_REASK_MS) to the same recipients that a new mail ask does not name, else null. */
export function sentMailReask(ask: { body: string; action: NousDecisionAction | null | undefined }, decisions: readonly NousDecision[], now: number): NousDecision | null {
  const to = ask.action ? recipients(ask.action) : "";
  if (!to) return null;
  const body = ask.body.toLowerCase();
  return decisions.find((earlier) => earlier.status === "APPROVED" && !!earlier.action && recipients(earlier.action) === to && /^Sent /.test(earlier.outcome ?? "")
    && now - Date.parse(earlier.answeredAt ?? earlier.createdAt) <= SENT_MAIL_REASK_MS
    && !body.includes(earlier.id.slice(earlier.id.indexOf(":") + 1, earlier.id.indexOf(":") + 9).toLowerCase())) ?? null;
}

/** space_ask_operator's hold for a second mail right after a sent one (sentMailReask), else null. */
export function sentMailReaskHold(ask: Parameters<typeof sentMailReask>[0], decisions: readonly NousDecision[], now: number): { display: string; text: string } | null {
  const sent = sentMailReask(ask, decisions, now);
  return sent && { display: `${sent.id} already mailed them`, text: `The operator approved ${sent.id} ("${clipText(sent.title, 80)}") at `
    + `${(sent.answeredAt ?? sent.createdAt).slice(11, 16)} UTC and it went out to the same recipients: ${clipText(sent.outcome!, 200)}. Read that mail before writing again; `
    + `when a second mail is still needed, say in the body what it adds to ${sent.id} (naming it) and ask again. Nothing asked.` };
}
