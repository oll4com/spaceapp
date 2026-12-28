import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import type { RoomAgentTimelineMessage } from "@space/contracts";
import {
  ArrowDown, Blend, Check, CircleAlert, CircleHelp, Clock, ExternalLink, Nous, ShieldAlert, AlertTriangle, X
} from "../ui-theme/app-icons.js";
import { DockIconButton } from "../dock-kit/DockKit.js";
import { useTranscriptScroll } from "../agent-pane/useTranscriptScroll.js";

type Meta = Record<string, unknown>;
const text = (meta: Meta | undefined, key: string): string | null => typeof meta?.[key] === "string" ? meta[key] as string : null;

function timeLabel(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(date);
}

/** "Today", "Yesterday" or the date: one separator where the day changes. */
export function dayLabel(value: string | null, now = new Date()): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const day = (input: Date) => new Date(input.getFullYear(), input.getMonth(), input.getDate()).getTime();
  const days = Math.round((day(now) - day(date)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }).format(date);
}

const eventIcons: Record<string, typeof Check> = {
  FINISHED: Check, WAITING: AlertTriangle, ERROR: CircleAlert, USAGE_LIMIT: Clock, SIGN_IN: ShieldAlert, STUCK: Clock, OVERLAP: Blend, QUESTION: CircleHelp
};
const eventStatusLabels: Record<string, string> = {
  OPEN: "New", HANDLED: "Handled", ESCALATED: "Needs you", RESOLVED: "Resolved", ACKED: "Seen"
};

export function roomAgentRowNeedsOperator(message: RoomAgentTimelineMessage): boolean {
  const status = text(message.meta, "status");
  // Sent to Nous: while it works on the operator's behalf the event is its own, read here and never "new".
  return text(message.meta, "severity") === "ATTENTION" && (status === "OPEN" || status === "ESCALATED") && message.meta?.sentToNous !== true;
}

function SystemRow({ message, onAnswer, onDismiss, onOpenPane }: {
  message: RoomAgentTimelineMessage;
  onAnswer?: (eventId: string, input: { answer?: string; decline?: boolean }) => Promise<boolean>;
  onDismiss?: (eventId: string) => void;
  onOpenPane?: (paneId: string) => void;
}) {
  const [answering, setAnswering] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const meta = message.meta;
  const eventId = text(meta, "eventId");
  const paneId = text(meta, "paneId");
  const paneName = text(meta, "paneName");
  const status = text(meta, "status") ?? "OPEN";
  const kind = text(meta, "eventKind") ?? "FINISHED";
  const needsYou = roomAgentRowNeedsOperator(message);
  const Icon = eventIcons[kind] ?? CircleAlert;
  const earlier = typeof meta?.earlier === "number" ? meta.earlier : 0;
  async function send(input: { answer?: string; decline?: boolean }, event?: FormEvent) {
    event?.preventDefault();
    if (!onAnswer || !eventId || sending || (!input.decline && !input.answer?.trim())) return;
    setSending(true);
    try {
      if (await onAnswer(eventId, input)) { setAnswering(false); setDraft(""); }
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="room-agent-row room-agent-system-row" data-kind="SYSTEM" data-event-kind={kind} data-status={status} data-attention={needsYou ? "true" : undefined}>
      <div className="room-agent-system-head">
        <Icon aria-hidden="true" />
        <strong>{message.content}{earlier ? ` · ${earlier} earlier` : ""}</strong>
        <time dateTime={message.createdAt ?? undefined}>{timeLabel(message.createdAt)}</time>
      </div>
      {text(meta, "detail") ? <p className="room-agent-system-detail">{text(meta, "detail")}</p> : null}
      {text(meta, "decision") ? <p className="room-agent-system-decision">{text(meta, "decision")}</p> : null}
      {answering ? (
        <form className="room-agent-system-answer" onSubmit={(event) => void send({ answer: draft }, event)}>
          <input autoFocus value={draft} maxLength={2000} placeholder={`Answer for ${paneName ?? "the pane"}, e.g. 1, y or a reply`}
            aria-label={`Answer for ${paneName ?? "the pane"}`} onChange={(event) => setDraft(event.target.value)} />
          <button type="submit" className="dock-kit-chip" disabled={sending || !draft.trim()}>Send</button>
          <button type="button" className="dock-kit-chip" disabled={sending} onClick={() => setAnswering(false)}>Cancel</button>
        </form>
      ) : null}
      <div className="room-agent-system-actions">
        {meta?.sentToNous === true ? <span className="room-agent-system-status is-nous"><Nous aria-hidden="true" />Sent to Nous</span>
          : <span className="room-agent-system-status">{eventStatusLabels[status] ?? status}</span>}
        {onAnswer && eventId && paneId && needsYou && !answering ? (
          <>
            <button type="button" className="dock-kit-chip" disabled={sending} onClick={() => { setAnswering(true); setDraft(""); }}>Answer</button>
            <button type="button" className="dock-kit-chip" disabled={sending} onClick={() => void send({ decline: true })}>Decline</button>
          </>
        ) : null}
        {paneId && onOpenPane ? <DockIconButton label={`Open ${paneName ?? "pane"}`} icon={ExternalLink} onClick={() => onOpenPane(paneId)} /> : null}
        {eventId && onDismiss ? <DockIconButton label="Dismiss" icon={X} onClick={() => onDismiss(eventId)} /> : null}
      </div>
    </div>
  );
}

/** The monitor's events, oldest first, with one separator where the day changes. */
export function RoomAgentTimeline({ conversationId, messages, isVisible, empty, onAnswerEvent, onDismissEvent, olderEvents = 0, onShowEarlier, onOpenPane }: {
  conversationId: string | null;
  messages: RoomAgentTimelineMessage[];
  isVisible: boolean;
  /** Shown when there is nothing to show yet. */
  empty: ReactNode;
  onAnswerEvent?: (eventId: string, input: { answer?: string; decline?: boolean }) => Promise<boolean>;
  onDismissEvent?: (eventId: string) => void;
  /** Monitor notices older than the ones in `messages`. */
  olderEvents?: number;
  onShowEarlier?: () => void;
  onOpenPane?: (paneId: string) => void;
}) {
  const hasContent = messages.length > 0;
  const { transcriptRef, handleTranscriptScroll, showJumpToLatest, jumpToLatest } = useTranscriptScroll({
    conversationId, hasContent, contentVersion: `${messages.length}:${messages.at(-1)?.id ?? ""}`, isVisible
  });
  let lastDay: string | null = null;
  const separator = (createdAt: string | null) => {
    const day = dayLabel(createdAt);
    if (!day || day === lastDay) return null;
    lastDay = day;
    return <div className="room-agent-separator" role="separator"><span>{day}</span></div>;
  };

  return (
    <div className="room-agent-timeline-wrap">
      <div className="room-agent-transcript" ref={transcriptRef} onScroll={handleTranscriptScroll} role="log" aria-live="polite" aria-label="Room Agent events">
        {!hasContent ? empty : (
          <div className="room-agent-timeline">
            {olderEvents > 0 && onShowEarlier ? (
              <button type="button" className="dock-kit-chip room-agent-earlier" onClick={onShowEarlier}>Show earlier notices ({olderEvents})</button>
            ) : null}
            {messages.map((message) => (
              <Fragment key={message.id}>
                {separator(message.createdAt)}
                <SystemRow message={message} onAnswer={onAnswerEvent} onDismiss={onDismissEvent} onOpenPane={onOpenPane} />
              </Fragment>
            ))}
          </div>
        )}
      </div>
      {showJumpToLatest ? (
        <button type="button" className="room-agent-jump" onClick={jumpToLatest}>
          <ArrowDown aria-hidden="true" />
          <span>Jump to latest</span>
        </button>
      ) : null}
    </div>
  );
}
