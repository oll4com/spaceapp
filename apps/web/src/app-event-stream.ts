import { useEffect, useRef, type MutableRefObject } from "react";
import { eventTypeSchema } from "@space/contracts";
import { api } from "./api.js";
import { forwardAppDiagnosticsChanges } from "./app-diagnostics/app-diagnostics-bootstrap.js";
import { parseStreamEvent } from "./app-shell-utils.js";
import { forwardRoomPaneEvents } from "./hidden-room-pane-events.js";
import { dispatchCliRuntimeVisibilityChange } from "./cli-runtime-visibility-events.js";
import { forwardCopilotStreamEvents } from "./features/copilot-kit/copilot-stream.js";
import { forwardCliPaneStatusEvents } from "./features/terminal-pane/cli-pane-status-poll.js";
import { forwardControlClientCommands } from "./features/room-agent/space-control-client.js";
import { dispatchNotificationStreamEvent } from "./features/notifications/useNotifications.js";
import { forwardNousPaneBoardEvents } from "./features/nous-focus/nous-focus-events.js";
import { eventGateway } from "./runtime/SpaceRuntime.js";

export const GLOBAL_EVENT_STREAM_KEY = "global";

// Last event id each stream delivered (key: room id or GLOBAL_EVENT_STREAM_KEY), sent as afterId on reopen so the server replays only newer events (operator 18/12).
const lastEventIds = new Map<string, string>();

function noteStreamEventId(key: string, id: string | undefined): void {
  if (id) lastEventIds.set(key, id);
}

export function streamResumeId(key: string): string | undefined {
  return lastEventIds.get(key);
}

/** Records the id of every Space event the source delivers, in delivery order. */
export function trackStreamEventIds(source: Pick<EventSource, "addEventListener" | "removeEventListener">, key: string): () => void {
  const listener = (message: MessageEvent<string>) => {
    try {
      const id = (JSON.parse(message.data) as { id?: unknown } | null)?.id;
      if (typeof id === "string") noteStreamEventId(key, id);
    } catch { /* a malformed frame carries no id to resume from */ }
  };
  for (const type of eventTypeSchema.options) source.addEventListener(type, listener as EventListener);
  return () => { for (const type of eventTypeSchema.options) source.removeEventListener(type, listener as EventListener); };
}

/** The general stream waits for the first terminal bootstrap, then stays open across room switches and new panes until sign-out (operator 18/12). */
export function useEventStreamArmed(authenticated: boolean, terminalsBootstrapped: boolean): boolean {
  const armed = useRef(false);
  if (!authenticated) {
    armed.current = false;
    lastEventIds.clear(); // another account must not resume from this one's ids
  }
  else if (terminalsBootstrapped) armed.current = true;
  return armed.current;
}

/** The general (room-less) event stream: room catalog, CLI capability status, copilot and Nous board updates, notifications. */
export function useAppEventStream(authenticated: boolean, terminalsBootstrapped: boolean, requestRoomCatalogRefreshRef: MutableRefObject<() => Promise<void>>): void {
  const armed = useEventStreamArmed(authenticated, terminalsBootstrapped);
  useEffect(() => {
    if (!armed || !eventGateway.supported) return;
    const source = eventGateway.open(api.eventStreamUrl({ replayLimit: 200, afterId: streamResumeId(GLOBAL_EVENT_STREAM_KEY) }), { withCredentials: true });
    const stopTracking = trackStreamEventIds(source, GLOBAL_EVENT_STREAM_KEY);
    let replaying = true;
    let replayCreatedRoom = false;
    let replayCapabilityStatusChanged = false;
    const refreshRoomCatalog = () => {
      void requestRoomCatalogRefreshRef.current().catch(() => {
        // The catalog remains usable from its last successful snapshot during temporary failures.
      });
    };
    const handleRoomCreated = (message: MessageEvent<string>) => {
      const event = parseStreamEvent(message.data);
      if (!event || event.type !== "ROOM_CREATED") return;
      if (replaying) {
        replayCreatedRoom = true;
        return;
      }
      refreshRoomCatalog();
    };
    const handleReplayStart = () => {
      replaying = true;
      replayCreatedRoom = false;
      replayCapabilityStatusChanged = false;
    };
    const handleReplayComplete = () => {
      replaying = false;
      if (replayCreatedRoom) refreshRoomCatalog();
      if (replayCapabilityStatusChanged) dispatchCliRuntimeVisibilityChange({ source: "server" });
      replayCreatedRoom = false;
      replayCapabilityStatusChanged = false;
    };
    const handleCapabilityStatusChanged = (message: MessageEvent<string>) => {
      const event = parseStreamEvent(message.data);
      if (!event || event.type !== "CAPABILITY_STATUS_CHANGED") return;
      if (replaying) {
        replayCapabilityStatusChanged = true;
        return;
      }
      dispatchCliRuntimeVisibilityChange({ source: "server" });
    };
    source.addEventListener("replay-start", handleReplayStart);
    source.addEventListener("replay-complete", handleReplayComplete);
    source.addEventListener("ROOM_CREATED", handleRoomCreated as EventListener);
    source.addEventListener("ROOM_DELETED", refreshRoomCatalog);
    source.addEventListener("CAPABILITY_STATUS_CHANGED", handleCapabilityStatusChanged as EventListener);
    // Copilot activity (copilot-kit/copilot-stream.ts), the Nous pane board's updates (nous-focus), CLI pane status changes and waiting Space control commands reach the page as window events.
    // A browser handoff reaches the operator as its notification: the needs-you flow (nous-focus) brings them to the pane and takes control.
    const stopWindowStreams = [forwardCopilotStreamEvents(source), forwardNousPaneBoardEvents(source), forwardCliPaneStatusEvents(source), forwardControlClientCommands(source), forwardAppDiagnosticsChanges(source), forwardRoomPaneEvents(source)];
    // Notifications and inbox Threads travel as ids only; the store reads the owner's records and delivers the new ones.
    const handleNotification = (message: MessageEvent<string>) => {
      const event = parseStreamEvent(message.data);
      if (!event || (event.type !== "NOTIFICATION_CREATED" && event.type !== "NOTIFICATION_UPDATED" && event.type !== "INBOX_UPDATED") || replaying) return;
      dispatchNotificationStreamEvent(event.payload);
    };
    source.addEventListener("NOTIFICATION_CREATED", handleNotification as EventListener);
    source.addEventListener("NOTIFICATION_UPDATED", handleNotification as EventListener);
    source.addEventListener("INBOX_UPDATED", handleNotification as EventListener);
    return () => {
      source.removeEventListener("replay-start", handleReplayStart);
      source.removeEventListener("replay-complete", handleReplayComplete);
      source.removeEventListener("ROOM_CREATED", handleRoomCreated as EventListener);
      source.removeEventListener("ROOM_DELETED", refreshRoomCatalog);
      source.removeEventListener("CAPABILITY_STATUS_CHANGED", handleCapabilityStatusChanged as EventListener);
      for (const stop of stopWindowStreams) stop();
      source.removeEventListener("NOTIFICATION_CREATED", handleNotification as EventListener);
      source.removeEventListener("NOTIFICATION_UPDATED", handleNotification as EventListener);
      source.removeEventListener("INBOX_UPDATED", handleNotification as EventListener);
      stopTracking();
      source.close();
      lastEventIds.clear(); // closes only on sign-out or unmount: nothing is left to resume
    };
  }, [armed, requestRoomCatalogRefreshRef]);
}
