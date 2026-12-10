import { siteSigninDomain } from "@space/contracts";
import type { SiteSigninsRepository } from "@space/db";
import { OPERATOR_HANDS, RESET_ASK, resetRefusal } from "../signin-readback.js";
import { namedSites, workingSigninHold } from "./tool-guards.js";

/**
 * Lesson lessons-reset-already-ordered (1/12 nous_decision:a956d38b, eBay: «Ναι εννοείτε τι με ρωτάς»): the 7/11 rule (nous_msg:fe72e061) bars a reset
 * only while the stored sign-in works. A decision asking leave to reset a Vault login whose stored sign-in failed since its last SUCCESS is refused:
 * the Vault already lets the agent reset it.
 */
export async function failedSigninResetAskHold(signins: Pick<SiteSigninsRepository, "list"> | undefined, owner: string,
  ask: { title: string; text: string; site?: string }): Promise<string | null> {
  // Only an ask about the reset itself; a step the operator's own hands do (a code, the phone) stays theirs to be asked.
  if (!signins || !RESET_ASK.test(ask.title) || OPERATOR_HANDS.test(ask.title)) return null;
  const sites = [...new Set(namedSites(ask.site, ask.site ? [] : [ask.title, ask.text]).flatMap((host) => { try { return [siteSigninDomain(host)]; } catch { return []; } }))];
  if (!sites.length) return null;
  const records = await signins.list(owner).catch(() => []);
  for (const site of sites) {
    const record = records.find((entry) => entry.site === site && entry.accountLabel === "main");
    if (!record?.vaultHandle || !record.lastFailureAt || resetRefusal(record).refusal) continue;
    if (record.lastSuccessAt && Date.parse(record.lastFailureAt) <= Date.parse(record.lastSuccessAt)) continue;
    return `${site}: the stored sign-in (${record.vaultHandle}) failed at ${record.lastFailureAt.slice(0, 16).replace("T", " ")} UTC`
      + `${record.lastSuccessAt ? ` after its last SUCCESS ${record.lastSuccessAt.slice(0, 10)}` : ""}, so the Vault lets the agent reset it with no order: `
      + "the operator's 7/11 rule bars a reset only while the stored sign-in works (1/12 nous_decision:a956d38b, «why are you asking me»). "
      + "Have the pane reset it through the Vault and save the new password there; ask only for a step the operator's own hands do (a code, the phone). Nothing asked.";
  }
  return null;
}

/** space_ask_operator's reset checks in one place: none while the stored sign-in works (nous_msg:fe72e061), none after it failed (above). */
export async function resetAskHold(signins: Pick<SiteSigninsRepository, "list"> | undefined, owner: string,
  ask: { title: string; text: string; site?: string; checked?: readonly string[]; category?: string }): Promise<{ display: string; text: string } | null> {
  // 9/12: a RELEASE push whose text only mentions «σύνδεση ή κωδικό» asks no sign-in; only a real reset ask is held there.
  const working = ask.category === "RELEASE" && !RESET_ASK.test(ask.text) ? null : await workingSigninHold(signins, owner, { text: ask.text, ...(ask.site ? { site: ask.site } : {}), ...(ask.checked ? { checked: ask.checked } : {}) });
  if (working) return { display: "The stored sign-in works", text: working.replace("Nothing raised.", "Nothing asked.") };
  const failed = await failedSigninResetAskHold(signins, owner, ask);
  return failed ? { display: "The Vault may reset this already", text: failed } : null;
}
