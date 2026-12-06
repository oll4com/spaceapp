/**
 * Operator 1/12 (nous_msg:e39715bab3f8458b, «θελω να δω τα παντα πριν!!») and 3/12 (nous_msg:d2349e51: mailrev:dkRjZDkFA39c went to an example.invalid
 * customer under "May send"): mail an example.invalid account sends (its mailbox, or its From) is always the operator's to read first; no allowance,
 * "Always approve" or Away grant sends it. A leaf module: the Mail Copilot and Nous's allowances both read it.
 */
const OPERATOR_READS_ACCOUNT = /@(?:[\w-]+\.)*example.invalid>?\s*$/i;
export const operatorReadsAccount = (addresses: Array<string | null | undefined>) => addresses.some((address) => OPERATOR_READS_ACCOUNT.test(address ?? ""));
export const OPERATOR_READS_ACCOUNT_REASON = "mail to example.invalid customers is always yours to read before it goes";
export const OPERATOR_READS_ACCOUNT_HELD = `Held, nothing sent: ${OPERATOR_READS_ACCOUNT_REASON}; it goes on the operator's card.`;
