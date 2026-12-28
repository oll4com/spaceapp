import type { TextClassify } from "../text-classifier.js";

// Φ3 (20), plan 3.2: why a new mail must reach the operator (operator 2/12 nous_msg:453d1250), whether it is a host's system mail
// (R23-1) and whether a person's mail names a deadline (P0 1/11) is the classifier's typed kind, never its words (until 22/12 the
// MUST_SURFACE, SYSTEM_MAIL, SYSTEM_FAILURE and DEADLINE_WORDS regexes of service.ts). The operator cases are in mail-copilot-sync.test.ts.
export const ARRIVAL_KINDS = ["PAYMENT_FAILURE", "SERVICE_SUSPENSION", "BACKUP_FAILURE", "SYSTEM_BACKUP_FAILURE", "SYSTEM_FAILURE", "SYSTEM_ROUTINE",
  "MARKETPLACE_ORDER", "TAX_NOTICE", "SHOP_ORDER_ALERT", "DEADLINE", "NONE"] as const;
export type ArrivalKind = (typeof ARRIVAL_KINDS)[number];
const ARRIVAL_QUESTION = "What is this newly arrived mail? "
  + "PAYMENT_FAILURE: a payment, charge or billing failed, was declined, is past due or the payment details are invalid. "
  + "SERVICE_SUSPENSION: an account, subscription, plan or access is or will be suspended, deactivated, terminated or expire. "
  + "BACKUP_FAILURE: a backup service reports a failed backup. "
  + "SYSTEM_BACKUP_FAILURE: a server's own system mail (such as Proxmox vzdump) reports a failed or aborted backup job. "
  + "SYSTEM_FAILURE: a server's own system mail (cron, package updates, monitoring or alertmanager, smartd, fail2ban, logwatch) reports a failure, error or outage. "
  + "SYSTEM_ROUTINE: a server's own system mail reporting success or routine status. "
  + "MARKETPLACE_ORDER: a marketplace or shop platform tells a seller of a new order to ship. "
  + "TAX_NOTICE: a notice from the tax authority (AADE, TaxisNet, myAADE, myBusinessSupport). "
  + "SHOP_ORDER_ALERT: the shop's own internal order-check alert listing order problems to check. "
  + "DEADLINE: a person's mail naming a deadline, an urgent matter or something due today. "
  + "NONE: anything else (newsletters, promotions, ordinary mail).";
const SIGNALS: Record<ArrivalKind, { surface?: string; system?: string | false; deadline?: true }> = {
  PAYMENT_FAILURE: { surface: "a payment or billing failure" },
  SERVICE_SUSPENSION: { surface: "a service suspension or expiry" },
  BACKUP_FAILURE: { surface: "a backup failure" },
  SYSTEM_BACKUP_FAILURE: { surface: "a backup failure", system: "system mail reporting a failure" },
  SYSTEM_FAILURE: { system: "system mail reporting a failure" },
  SYSTEM_ROUTINE: { system: false },
  MARKETPLACE_ORDER: { surface: "a marketplace order" },
  TAX_NOTICE: { surface: "a tax-authority notice" },
  SHOP_ORDER_ALERT: { surface: "an internal shop order alert" },
  DEADLINE: { deadline: true },
  NONE: {}
};
const TAX_DOMAINS = ["aade.gr", "gsis.gr"];

export interface ArrivalSignal {
  /** Why it reaches the operator at once from any sender, else null. */
  surface: string | null;
  /** A host's system mail: why it is important (a failure), false when routine, null for any other mail. */
  system: string | false | null;
  deadline: boolean;
}

/** The signal of a new mail; unsure or no classifier answer is no signal (the sender-domain lists still hold). */
export async function arrivalSignal(mail: { from: string; subject: string; snippet: string }, classify?: TextClassify): Promise<ArrivalSignal> {
  const domain = mail.from.split("@").at(-1)?.toLowerCase() ?? "";
  const verdict = await classify?.({ question: ARRIVAL_QUESTION, kinds: ARRIVAL_KINDS, text: `From: ${mail.from}\nSubject: ${mail.subject}\n\n${mail.snippet}`.slice(0, 6000) }).catch(() => null);
  const signal = SIGNALS[verdict && verdict.confidence >= 0.8 ? verdict.kind : "NONE"];
  const tax = TAX_DOMAINS.some((entry) => domain === entry || domain.endsWith(`.${entry}`)) ? "a tax-authority notice" : null;
  return { surface: tax ?? signal.surface ?? null, system: signal.system ?? null, deadline: signal.deadline === true };
}
