import { eventSchema, type Event } from "@space/contracts";
import { makeSpaceId, type SpaceEventBus } from "@space/runtime";

/** A Nous change on the app's shared event stream: ids only, never stored. */
export function publishNousEvent(eventBus: Pick<SpaceEventBus, "publish"> | undefined, event: Pick<Event, "type" | "message" | "payload"> & Partial<Pick<Event, "roomId" | "paneId">>): void {
  eventBus?.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: null, paneId: null, turnId: null, workflowId: null, traceId: makeSpaceId("trace"),
    createdAt: new Date().toISOString(), ...event }));
}
