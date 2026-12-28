import { siteSigninsFor } from "../site-signins.js";
import type { createNeedsYouBrowserPages } from "../needs-you-browser-page.js";
import { needsYouBack, type NeedsYouBrowserPage, type NeedsYouEvidence, type NotificationRaiseInput } from "@space/contracts";
import { allNotifications, type SigninRefusal } from "./pane-notices.js";
import { CHALLENGE_ATTEMPT_ACTION, focusNeedHold, openCaptchaHandoff, type ChallengeAttempt } from "./focus-need.js";
import { makeSpaceId } from "@space/runtime";
import type { createNousMailContext } from "./mail-context.js";
import { isBrowserPane } from "../pane-guards.js";
import { signinCardRefusal } from "../site-signin-account.js";
import { accountHold, botCheckHold, cardEntryStepsHold, answeredFailed, failedRepeatHold, vpnRouteHold, physicalAskHold, vaultReadBackHold, workingSigninHold } from "./tools.js";
import type { NousWiringOptions } from "./wiring-options.js";
import type { NousRepository } from "@space/db";

export interface SigninCardDeps {
  options: NousWiringOptions;
  repository: NousRepository;
  mailContext: ReturnType<typeof createNousMailContext> | null;
  withBrowserPage: ReturnType<typeof createNeedsYouBrowserPages>;
}

// Operator nous_msg:05e5af9f81ec45caa1f50f1b: a sign-in card naming a Google account the tab does not run in moves the tab, or is refused.
export async function nousSigninCard({ options, repository, mailContext, withBrowserPage }: SigninCardDeps, input: NotificationRaiseInput): Promise<SigninRefusal | null> {
  const { store } = options;
  const card = { text: `${input.kind}\n${input.title}\n${input.body}`, target: input.link?.target ?? null,
    checked: Array.isArray(input.payload?.checked) ? input.payload.checked as string[] : [],
    evidence: Array.isArray(input.payload?.evidence) ? input.payload.evidence as NeedsYouEvidence[] : [],
    code: Array.isArray(input.payload?.items) && (input.payload.items as Array<{ code?: unknown }>).some((item) => item?.code === true) };
  // A sign-in, bot-check or handoff card waits until something shows the site's account; null means no list (no Vault or agent access off), which cannot be told apart (plan clipboard:1NF6u6gcCwtj).
  const vaultItems = async (owner: string, site: string) => {
    if (!options.vault) return null;
    const listed = await options.vault.agent.call({ owner, paneId: "nous", roomId: "", path: "list", body: { site }, traceId: "account-hold" }) as { items?: Array<{ handle: string; fields?: string[]; card?: string }> };
    return Array.isArray(listed.items) ? listed.items : null;
  };
  // A card is listed for every site: it is no login there.
  const vaultLogins = async (owner: string, site: string) => (await vaultItems(owner, site))?.filter((item) => !item.card).length ?? null;
  const noAccount = await accountHold({ ...(mailContext ? { mail: (owner: string, site: string) => mailContext.site(owner, site) } : {}), signins: siteSigninsFor(store),
    ...(options.vault ? { vaultLogins: async (owner: string, site: string) => await vaultLogins(owner, site) ?? 1 } : {}) }, input.ownerUserId, card); // cannot be told: the card passes
  if (noAccount) return { text: noAccount, label: "No account shows at that site yet" };
  // 7/11 REVIEW item 1: a bot check comes last, once every field is filled.
  const formFirst = botCheckHold(card);
  if (formFirst) return { text: formFirst, label: "Fill the page first" };
  const physical = physicalAskHold(card);
  if (physical) return { text: physical };
  // A card answer's device is on the card (`payload.answer.form`, or `payload.back` since a "Failed" keeps it open; the ledger row's ref); read only for the "Failed" rows.
  const weekAnswers = async () => Promise.all((await repository.listLedger(input.ownerUserId, new Date(Date.now() - 7 * 86_400_000).toISOString()))
    .map(async (row) => !row.ref || !row.source.startsWith("NEEDS_YOU:") || !answeredFailed(row.answer) ? row : { ...row,
      form: await Promise.resolve(options.notifications.get(input.ownerUserId, row.ref)).then((found) => (found?.payload.answer as { form?: string } | undefined)?.form ?? (found ? needsYouBack(found).at(-1)?.form : null) ?? null).catch(() => null) }));
  const failedBefore = await failedRepeatHold(card, weekAnswers);
  if (failedBefore) return { text: failedBefore };
  const vpnFirst = vpnRouteHold(card);
  if (vpnFirst) return { text: vpnFirst };
  // The card carries the agent's report file too (13/11: Jack's Cartesia steps were in it).
  const cardSteps = cardEntryStepsHold({ text: card.text, ...(typeof input.payload?.report === "string" ? { report: input.payload.report } : {}) });
  if (cardSteps) return { text: cardSteps };
  // Operator rule 13/11 nous_msg:83c0acb8: focus only for a CAPTCHA the solver could not pass or data the agent cannot know (focus-need.ts).
  const notNeeded = await focusNeedHold({
    latestAttempt: async (paneId) => {
      const event = await store.findLatestAuditEvent?.({ action: CHALLENGE_ATTEMPT_ACTION, targetType: "pane", targetId: paneId });
      return event ? { ...event.metadata as Omit<ChallengeAttempt, "at">, at: event.createdAt } : null;
    },
    agentCards: (owner, paneId) => allNotifications(options.notifications.list, owner, { status: "ALL", source: "AGENT", kind: "NEEDS_YOU", paneId }), captchaHandoff: async (paneId) => openCaptchaHandoff(await store.listBrowserHandoffRequests(input.roomId ?? undefined), paneId),
    vaultCards: async (owner) => (await vaultItems(owner, ""))?.filter((item) => item.card).length ?? null,
    vaultCardTried: async (owner, paneId, since) => {
      const cards = new Set((await vaultItems(owner, ""))?.filter((item) => item.card).map((item) => item.handle));
      const { entries } = await options.vault!.agent.call({ owner, paneId, roomId: "", path: "audit", body: { limit: 50 }, traceId: "account-hold" }).catch(() => ({})) as { entries?: Array<{ at: string; action: string; itemId: string | null }> };
      return Boolean(entries?.some((entry) => entry.action === "FILL" && entry.itemId && cards.has(entry.itemId) && Date.parse(entry.at) >= since));
    } }, input);
  if (notNeeded) return { text: notNeeded, label: "Not needed: focus only when needed" };
  // A sign-in the Vault holds waits for the agent's fill and masked readout; no reset or recovery card while the stored sign-in works, unless the operator's order in `checked` overrides (nous_msg:fe72e061).
  const working = await workingSigninHold(siteSigninsFor(store), input.ownerUserId, card,
    async (site) => (await vaultItems(input.ownerUserId, site))?.some((item) => item.fields?.includes("OTP")) ?? null);
  if (working) return { text: working };
  const readBack = await vaultReadBackHold({ signins: siteSigninsFor(store), vaultLogins }, input.ownerUserId, card);
  if (readBack) return { text: readBack };
  const accounts = options.paneBrowserAccounts?.current; const listPages = options.browser?.listPages;
  if (!accounts || !listPages || !input.roomId || !input.paneId) return null;
  if ((await store.getControlActor(input.ownerUserId))?.role !== "ADMIN") return null;
  const page = (await withBrowserPage(input)).payload?.browserPage as NeedsYouBrowserPage | undefined;
  const pane = await Promise.resolve().then(() => store.getPane(page?.paneId ?? input.paneId!)).catch(() => null);
  if (!pane || !isBrowserPane(pane)) return null;
  // shortcut: a url: target is checked against the browser's active tab, not the tab showing that url; match by url if cards go wrong.
  const target = page ? page.target : input.link?.target;
  const session = await store.getActivePaneBrowserSession(pane.id);
  const held = Boolean(session && (await store.getActiveBrowserControlLease(session.sessionId) || await store.getActiveBrowserHandoffRequest(session.sessionId)));
  const wrongAccount = await signinCardRefusal({ accounts, listPages: (target) => listPages(target) }, input.ownerUserId, pane, target?.startsWith("tab:") ? target.slice(4) : null,
    `${input.title}\n${input.body}`, !held, makeSpaceId("trace"), { holderType: "AGENT", holderId: input.source === "NOUS" ? "nous" : `pane:${input.paneId}` });
  return wrongAccount ? { text: wrongAccount } : null;
}
