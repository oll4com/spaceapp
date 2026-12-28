import { NOTIFICATION_SOURCE_LABELS, needsYouAsk, needsYouBrief, needsYouBriefGaps, needsYouSetOff, needsYouTranslation, type SpaceNotification, type UiLanguage } from "@space/contracts";

/**
 * Stage 9 (plan clipboard:wPbwNNNHg2q7): what Telegram and a push say of a needs-you card: its subject, where it comes from and its question, never
 * its cut title alone; in the card's stored translation when it has one, read as the card's face reads it (NeedsYouBriefLines).
 */
export function needsYouAlert(card: SpaceNotification, language: UiLanguage): { subject: string; from: string; question: string; body: string } {
  const shown = needsYouTranslation(card, language);
  const brief = needsYouBrief(card);
  const { origin } = brief;
  // A subject that only repeats the question says nothing more: the title stands in.
  const subject = (needsYouBriefGaps(card).includes("SUBJECT_IS_QUESTION") ? "" : shown?.subject || brief.subject) || shown?.title || card.title;
  const from = [NOTIFICATION_SOURCE_LABELS[origin.source], origin.room, origin.pane, origin.agent !== origin.pane ? origin.agent : null, ...needsYouSetOff(brief, language)]
    .filter(Boolean).join(" · ");
  const question = shown?.question || needsYouAsk(card).question;
  const body = shown?.body ?? card.body;
  return { subject, from, question, body: body.trim() === question.trim() ? "" : body };
}
