import { Bot } from "../ui-theme/app-icons.js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Room, RoomAgentSession } from "@space/contracts";
import { api } from "../../api.js";
import { useIsDockActive } from "../docks/dock-active-context.js";
import { DockNotice, DockState, useDockConfirm } from "../dock-kit/DockKit.js";
import { RoomAgentHeader } from "./RoomAgentHeader.js";
import { RoomAgentTimeline } from "./RoomAgentTimeline.js";
import { startVisiblePoll } from "../../use-pane-polling.js";
import "./room-agent-dock.css";

interface RoomAgentDockProps {
  activeRoom: Room | null;
  refreshKey?: string | null;
  /** Opens (and restores) a pane of the room, as the Agents Dashboard does. */
  onOpenPane?: (paneId: string) => void;
}

const roomAgentSessionCache = new Map<string, RoomAgentSession>();
const POLL_MS = 20_000;
/** Monitor cards the server sends by default (ROOM_AGENT_FEED_PAGE); "Show earlier" asks for as many again. */
const EVENT_PAGE = 100;

/** What the room monitor saw in the open room: the room in one line, its events, and the monitor's switches. */
export function RoomAgentDock({ activeRoom, refreshKey = null, onOpenPane }: RoomAgentDockProps) {
  const activeRoomId = activeRoom?.id ?? null;
  const isDockActive = useIsDockActive();
  const { confirm, confirmDialog } = useDockConfirm();
  const [session, setSession] = useState<RoomAgentSession | null>(() =>
    activeRoom?.id ? roomAgentSessionCache.get(activeRoom.id) ?? null : null
  );
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [switchingMonitor, setSwitchingMonitor] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeRoomIdRef = useRef<string | null>(activeRoom?.id ?? null);
  const loadSequenceRef = useRef(0);
  const clearSequenceRef = useRef(0);
  const shownEventsRef = useRef(EVENT_PAGE);
  activeRoomIdRef.current = activeRoom?.id ?? null;

  const loadSession = useCallback(async (roomId: string, showLoading = false) => {
    const sequence = ++loadSequenceRef.current;
    if (showLoading) setLoading(true);
    try {
      const next = await api.roomAgent(roomId, shownEventsRef.current > EVENT_PAGE ? shownEventsRef.current : undefined);
      if (activeRoomIdRef.current !== roomId || loadSequenceRef.current !== sequence) return;
      roomAgentSessionCache.set(roomId, next);
      setSession(next);
      setError(null);
    } catch (loadError) {
      if (activeRoomIdRef.current !== roomId || loadSequenceRef.current !== sequence) return;
      setError(loadError instanceof Error ? loadError.message : "Room Agent is unavailable.");
    } finally {
      if (activeRoomIdRef.current === roomId && loadSequenceRef.current === sequence) setLoading(false);
    }
  }, []);

  const applySession = useCallback((roomId: string, next: RoomAgentSession) => {
    // An action's answer carries the first page only; a longer list is read again whole.
    if (shownEventsRef.current > EVENT_PAGE) { void loadSession(roomId); return; }
    roomAgentSessionCache.set(roomId, next);
    setSession(next);
  }, [loadSession]);

  useEffect(() => {
    setError(null);
    clearSequenceRef.current += 1;
    shownEventsRef.current = EVENT_PAGE;
    setClearing(false);

    if (activeRoomId === null) {
      loadSequenceRef.current += 1;
      setSession(null);
      return;
    }
    const cached = roomAgentSessionCache.get(activeRoomId);
    setSession(cached ?? null);
    void loadSession(activeRoomId, !cached);
  }, [activeRoomId, loadSession]);

  useEffect(() => {
    if (activeRoomId !== null && refreshKey) void loadSession(activeRoomId);
  }, [activeRoomId, refreshKey, loadSession]);

  useEffect(() => {
    if (activeRoomId === null || !isDockActive) return;
    return startVisiblePoll(() => void loadSession(activeRoomId), POLL_MS);
  }, [activeRoomId, loadSession, isDockActive]);

  async function clearHistory() {
    if (!activeRoom || clearing) return;
    const roomId = activeRoom.id;
    const accepted = await confirm({
      title: "Clear Room Agent history?",
      message: "The events shown here are cleared. Running work is not touched.",
      confirmLabel: "Clear history"
    });
    if (!accepted || activeRoomIdRef.current !== roomId) return;
    const sequence = ++clearSequenceRef.current;
    setClearing(true);
    setError(null);
    try {
      const next = await api.clearRoomAgentTranscript(roomId);
      if (activeRoomIdRef.current !== roomId || clearSequenceRef.current !== sequence) return;
      applySession(roomId, next);
    } catch (clearError) {
      if (activeRoomIdRef.current !== roomId || clearSequenceRef.current !== sequence) return;
      setError(clearError instanceof Error ? clearError.message : "The Room Agent history could not be cleared.");
    } finally {
      if (clearSequenceRef.current === sequence) setClearing(false);
    }
  }

  async function setMonitor(settings: { enabled?: boolean; autopilot?: boolean }) {
    if (!activeRoom) return;
    const roomId = activeRoom.id;
    setSwitchingMonitor(true);
    try {
      const next = await api.setRoomAgentMonitor(roomId, settings);
      if (activeRoomIdRef.current === roomId) applySession(roomId, next);
    } catch (monitorError) {
      if (activeRoomIdRef.current === roomId) setError(monitorError instanceof Error ? monitorError.message : "The room monitor could not be switched.");
    } finally {
      setSwitchingMonitor(false);
    }
  }

  async function answerEvent(eventId: string, input: { answer?: string; decline?: boolean }): Promise<boolean> {
    if (!activeRoom) return false;
    const roomId = activeRoom.id;
    try {
      const next = await api.answerRoomAgentEvent(roomId, eventId, input);
      if (activeRoomIdRef.current !== roomId) return false;
      applySession(roomId, next);
      return true;
    } catch (answerError) {
      if (activeRoomIdRef.current === roomId) setError(answerError instanceof Error ? answerError.message : "The answer could not be sent.");
      return false;
    }
  }

  async function dismissEvent(eventId: string, allFinished = false) {
    if (!activeRoom) return;
    const roomId = activeRoom.id;
    try {
      const next = await api.acknowledgeRoomAgentEvent(roomId, eventId, allFinished);
      if (activeRoomIdRef.current === roomId) applySession(roomId, next);
    } catch (dismissError) {
      if (activeRoomIdRef.current === roomId) setError(dismissError instanceof Error ? dismissError.message : "The event could not be dismissed.");
    }
  }

  const messages = session?.messages ?? [];
  const newestFinished = messages.findLast((message) => message.meta?.eventKind === "FINISHED");
  const firstLoadFailed = Boolean(activeRoom && !session && error);
  const empty = !activeRoom ? (
    <DockState kind="empty" icon={Bot} title="Select a room to see its Room Agent." detail="The Room Agent watches the panes of the room you have open." />
  ) : firstLoadFailed ? (
    <DockState kind="error" title="The Room Agent could not be reached" detail={error}
      action={{ label: "Try again", onClick: () => { setError(null); void loadSession(activeRoom.id, true); } }} />
  ) : !session ? (
    <DockState kind="loading" title="Connecting to the Room Agent…" />
  ) : session.monitor?.enabled === false ? (
    <DockState kind="empty" icon={Bot} title="Monitoring is off in this room." detail="Turn it on in the Room Agent settings to see what panes finish or need." />
  ) : (
    <DockState kind="empty" icon={Bot} title="Nothing to report." detail="What panes finish, ask or get stuck on shows here." />
  );

  return (
    <section className="dock-panel room-agent-dock" aria-label="Room Agent monitor">
      <RoomAgentHeader room={activeRoom} session={session} loading={loading} clearing={clearing}
        canClear={messages.length > 0} onClear={() => void clearHistory()}
        onDismissFinished={newestFinished ? () => void dismissEvent(newestFinished.id, true) : undefined}
        onOpenPane={onOpenPane} onMonitorChange={(settings) => void setMonitor(settings)} switchingMonitor={switchingMonitor} />

      <RoomAgentTimeline
        conversationId={activeRoom?.id ?? null}
        messages={activeRoom ? messages : []}
        isVisible={isDockActive}
        empty={empty}
        onAnswerEvent={answerEvent}
        onDismissEvent={(eventId) => void dismissEvent(eventId)}
        olderEvents={activeRoom ? session?.olderEvents ?? 0 : 0}
        onShowEarlier={() => { if (activeRoomId === null) return; shownEventsRef.current += EVENT_PAGE; void loadSession(activeRoomId); }}
        onOpenPane={onOpenPane}
      />

      {error && !firstLoadFailed ? (
        <DockNotice className="room-agent-error" onDismiss={() => setError(null)}>{error}</DockNotice>
      ) : null}
      {confirmDialog}
    </section>
  );
}
