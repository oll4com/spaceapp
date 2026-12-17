import { MAIL_FLAG_YES_NO, mailFlagFixNote, needsYouAsk, type Pane, type SpaceNotification } from "@space/contracts";

type MailFix = { account: string; threadId: string; note: string };
// A NousToolOutcome, kept structural so this file imports no tool deps (dependency cycles).
type Outcome = { ok: boolean; refused?: boolean; display: string; result: string };

/** mailFixOnPane's answer when the card's Mail Copilot pane is closed. */
export const MAIL_PANE_CLOSED = /^Mail Copilot pane \S+ is closed: answer its card with one of its options\./;

export const MAIL_CARD_HINT = " A Mail Copilot Needs you card (held for you or not) is answered with question set to its notification:<id>.";

/** A waiting Mail Copilot needs-you card: it asks on the card itself (MAIL_FIX), never as a copilot question copilot_answer lists. */
export const mailFixCard = (card: SpaceNotification | null): card is SpaceNotification => Boolean(card && card.source === "MAIL_COPILOT" && card.kind === "NEEDS_USER"
  && card.paneId && (card.status === "OPEN" || card.status === "READ") && needsYouAsk(card).answer.kind === "MAIL_FIX");

/**
 * 4/12 (Mail Copilot 2's cards held for Nous could be neither answered nor closed): Nous answers one by its notification id as the board's reply box
 * does. One of its options acknowledges it; words go to the Mail Copilot of the card's own pane on its thread; either way the card closes. Null: the id is no waiting Mail Copilot card.
 */
export async function mailCardAnswer(id: string, answer: string, act: { get(id: string): Promise<SpaceNotification | null>;
  fix: ((paneId: string, fix: MailFix) => Promise<void>) | undefined; resolve(id: string, reason: string): Promise<boolean> }): Promise<Outcome | null> {
  const card = id.startsWith("notification:") ? await act.get(id).catch(() => null) : null;
  if (!mailFixCard(card)) return null;
  const ask = needsYouAsk(card), target = ask.answer;
  const option = ask.options?.find((each) => each.toLowerCase() === answer.trim().toLowerCase());
  const yesNo = MAIL_FLAG_YES_NO.some((each) => each === option);
  if (!option || yesNo) {
    if (!target.account || !target.threadId || !act.fix) return { ok: false, display: "Not answered", result: `${id} cannot take words here (no mail thread or no Mail Copilot): answer with one of its options (${(ask.options ?? []).join(" | ")}). Nothing answered.` };
    // Slice 25 (17/12 12:03Z): words for a closed Mail Copilot have no one to do them; the card stays open and its options are the next call.
    try { await act.fix(card.paneId!, { account: target.account, threadId: target.threadId, note: option ? mailFlagFixNote(ask.question, option) : answer }); } catch (error) {
      if (!MAIL_PANE_CLOSED.test(String((error as Error)?.message))) throw error;
      return { ok: false, refused: true, display: "Not answered", result: `${(error as Error).message} Its options: ${(ask.options ?? []).join(" | ") || "none"}. Nothing answered; the card stays open.` };
    }
  }
  await act.resolve(card.id, `Nous answered: ${answer}`);
  return { ok: true, display: "Answered the mail copilot's card", result: option && !yesNo ? `${id} ("${card.title}") answered "${option}"; the card is closed.`
    : `${id} ("${card.title}"): your answer went to the Mail Copilot (${card.paneId}) on thread ${target.threadId} (${target.account}) as a fix to do; the card is closed.` };
}

/** Nous's words on a card go to the Mail Copilot of the card's own pane (Mail Copilot 2 too), as its Send to AI. */
export const mailFixOnPane = (mail: { requestFix(owner: string, pane: Pane, fix: MailFix): Promise<unknown> }, ownerPanes: (owner: string, mode: Pane["mode"]) => Promise<Pane[]>) =>
  async (owner: string, paneId: string, fix: MailFix): Promise<void> => {
    const pane = (await ownerPanes(owner, "MAIL_COPILOT")).find((each) => each.id === paneId);
    if (!pane) throw new Error(`Mail Copilot pane ${paneId} is closed: answer its card with one of its options.`);
    await mail.requestFix(owner, pane, fix);
  };
