import { useEffect, useState } from "react";
import { waitsOnOperator, type SpaceNotification } from "@space/contracts";
import { api } from "../../api.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { openNeedsYouCard, useNotificationStore } from "../notifications/notification-store.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

// Only the id form the repository writes (notification:<24 hex>): an id Nous shortened in its text is no card and would fetch a 404.
export const cardIdsIn = (text: string) => [...new Set(text.match(/(?<![\w:-])notification:[0-9a-f]{24}(?![A-Za-z0-9_-])/g) ?? [])];

/**
 * Operator 8/12 (nous_msg:4035f0c5): Nous named an answered card as open and the id led nowhere. Each card an answer names shows what it
 * is now: open (a click opens it in Needs you), answered (when and what) or closed (its outcome); the store's copy first, else one fetch.
 */
export function NousCardRef({ id }: { id: string }) {
  const language = useUiLanguage();
  const known = useNotificationStore().items.find((item) => item.id === id);
  const [fetched, setFetched] = useState<SpaceNotification | null | undefined>(undefined);
  useEffect(() => {
    if (known) return;
    let live = true;
    api.notification(id).then((result) => { if (live) setFetched(result.notification); }, () => { if (live) setFetched(null); });
    return () => { live = false; };
  }, [id, known]);
  const card = known ?? fetched;
  if (card === undefined) return <p className="nous-muted nous-card-ref">{uiText(language, "Loading the card…")}</p>;
  if (card === null) return <p className="nous-muted nous-card-ref">{uiText(language, "Card {id} was not found", { id })}</p>;
  const title = `«${card.title}»`;
  if (waitsOnOperator(card)) return (
    <p className="nous-card-ref"><button type="button" className="nous-trace-link" onClick={() => openNeedsYouCard(card)}>
      {uiText(language, "Card {title}: open in Needs you", { title })}</button></p>
  );
  const answer = card.payload.answer as { text?: unknown; at?: unknown } | undefined;
  const reason = typeof card.payload.resolvedReason === "string" ? card.payload.resolvedReason : "";
  const line = card.status === "ACKED"
    ? typeof answer?.text === "string"
      ? uiText(language, "Card {title}: answered at {time}: {answer}", { title, time: formatUserTime(typeof answer.at === "string" ? answer.at : card.ackedAt, { withDate: true }), answer: answer.text })
      : uiText(language, "Card {title}: acknowledged at {time}", { title, time: formatUserTime(card.ackedAt, { withDate: true }) })
    : card.status === "RESOLVED"
      ? uiText(language, "Card {title}: closed at {time}", { title, time: formatUserTime(card.resolvedAt, { withDate: true }) }) + (reason ? `: ${reason}` : "")
      : uiText(language, "Card {title}: not in Needs you", { title });
  return <p className="nous-muted nous-card-ref">{line}</p>;
}
