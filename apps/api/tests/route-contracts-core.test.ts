import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance, InjectOptions } from "fastify";
import { z } from "zod";
import {
  clipboardItemListResponseSchema, clipboardItemSchema, nousDecisionSchema, nousGoalSchema, nousGoalsViewSchema, nousMessageSchema, nousOverviewSchema,
  nousStateSchema, notificationsPendingSchema, paginated, roomPanesResultSchema, roomSchema, spaceNotificationSchema
} from "@space/contracts";
import { buildRouteContractApp, sessionHeaders, structuredError } from "./support/route-contracts-app.js";

// ΦT5 (plan clipboard:eGnPLOrIPPAU): valid input answers 2xx in the contract's zod schema (α, δ), wrong input a 4xx with error.code (β),
// another user sees none of it (γ). Clipboard/plans, notifications, Nous, rooms/panes; every route's generic case: route-contracts.test.ts.
describe("HTTP route contracts: core areas", () => {
  let app: FastifyInstance;
  beforeAll(async () => { app = await buildRouteContractApp(); }, 300_000);
  afterAll(async () => { await app?.close(); });

  const call = (method: InjectOptions["method"], url: string, payload?: object, role?: "ADMIN" | "OPERATOR" | "USER") =>
    app.inject({ method, url, headers: sessionHeaders(role), ...(payload ? { payload } : {}) });
  /** A 2xx answer parsed by its contract schema. */
  const ok = async <T extends z.ZodType>(schema: T, pending: ReturnType<typeof call>, status = 200): Promise<z.infer<T>> => {
    const response = await pending;
    expect(response.statusCode, response.body).toBe(status);
    return schema.parse(response.json());
  };
  /** A refusal with the structured error (status and error.code). */
  const refused = async (pending: ReturnType<typeof call>, status: number, code?: string) => {
    const response = await pending;
    expect(response.statusCode, response.body).toBe(status);
    const error = structuredError(response);
    expect(error, response.body).not.toBeNull();
    if (code) expect(error!.code).toBe(code);
  };

  it("clipboard and plans: create, list, filter, complete, edit, progress, delete", async () => {
    const note = await ok(clipboardItemSchema, call("POST", "/api/clipboard-items", { text: "Contract note", source: "MANUAL_NOTE" }), 201);
    const plan = await ok(clipboardItemSchema, call("POST", "/api/clipboard-items", { text: "Contract plan", source: "PLAN", title: "Contract plan", minimumModel: "gpt-5.5" }), 201);
    expect(plan).toMatchObject({ source: "PLAN", title: "Contract plan", isCompleted: false });
    const list = await ok(clipboardItemListResponseSchema, call("GET", "/api/clipboard-items"));
    expect(list.data.map((item) => item.id)).toEqual(expect.arrayContaining([note.id, plan.id]));
    expect((await ok(clipboardItemListResponseSchema, call("GET", "/api/clipboard-items?source=PLAN"))).data.map((item) => item.id)).toEqual([plan.id]);
    expect((await ok(clipboardItemSchema, call("PATCH", `/api/clipboard-items/${note.id}`, { completed: true }))).isCompleted).toBe(true);
    expect((await ok(clipboardItemSchema, call("PATCH", `/api/clipboard-items/${note.id}/text`, { text: "Edited note" }))).text).toBe("Edited note");
    expect((await ok(clipboardItemSchema, call("PATCH", `/api/clipboard-items/${plan.id}/progress`, { progressPercentage: 40 }))).progressPercentage).toBe(40);
    // Owner-scoped: another user lists none of it.
    expect((await ok(clipboardItemListResponseSchema, call("GET", "/api/clipboard-items", undefined, "USER"))).data).toEqual([]);

    await refused(call("POST", "/api/clipboard-items", { text: "x", source: "AGENT_NOTE" }), 422, "VALIDATION_ERROR");
    await refused(call("POST", "/api/clipboard-items", { text: "   ", source: "MANUAL_NOTE" }), 422, "VALIDATION_ERROR");
    await refused(call("PATCH", `/api/clipboard-items/${note.id}`, { completed: "yes" }), 422, "VALIDATION_ERROR");
    await refused(call("GET", "/api/clipboard-items?source=NOPE"), 422, "VALIDATION_ERROR");

    expect(z.object({ id: z.string(), deleted: z.literal(true) }).parse((await call("DELETE", `/api/clipboard-items/${note.id}`)).json())).toEqual({ id: note.id, deleted: true });
    await refused(call("DELETE", `/api/clipboard-items/${note.id}`), 404, "NOT_FOUND");
    expect(z.object({ deletedCount: z.number().int() }).parse((await call("DELETE", "/api/clipboard-items")).json()).deletedCount).toBe(1);
  });

  it("notifications and needs-you: raise, list, pending, read, acknowledge, read all", async () => {
    const { notification } = await ok(z.object({ notification: spaceNotificationSchema }), call("POST", "/api/notifications/test"));
    expect(notification.status).toBe("OPEN");
    const { notifications } = await ok(z.object({ notifications: z.array(spaceNotificationSchema) }), call("GET", "/api/notifications"));
    expect(notifications.map((item) => item.id)).toContain(notification.id);
    expect((await ok(notificationsPendingSchema, call("GET", "/api/notifications/pending"))).total).toBeGreaterThanOrEqual(1);
    expect((await ok(z.object({ notification: spaceNotificationSchema }), call("GET", `/api/notifications/${notification.id}`))).notification.id).toBe(notification.id);
    expect((await ok(z.object({ notification: spaceNotificationSchema }), call("POST", `/api/notifications/${notification.id}/read`))).notification.status).toBe("READ");
    expect((await ok(z.object({ notification: spaceNotificationSchema }), call("POST", `/api/notifications/${notification.id}/ack`))).notification.status).toBe("ACKED");
    await ok(z.object({ read: z.number().int().min(0) }), call("POST", "/api/notifications/read-all", {}));
    // Owner-scoped: another user cannot read it.
    await refused(call("GET", `/api/notifications/${notification.id}`, undefined, "USER"), 404, "NOT_FOUND");

    await refused(call("GET", "/api/notifications/notification:missing0001"), 404, "NOT_FOUND");
    await refused(call("GET", "/api/notifications/not-an-id"), 422, "VALIDATION_ERROR");
    await refused(call("POST", `/api/notifications/${notification.id}/answer`, {}), 422, "VALIDATION_ERROR");
    await refused(call("GET", "/api/notifications?severity=LOUD"), 422, "VALIDATION_ERROR");
  });

  it("Nous: state, messages, decisions, overview and goals", async () => {
    await ok(z.object({ state: nousStateSchema }), call("GET", "/api/nous"));
    const page = await ok(z.object({ messages: z.array(nousMessageSchema), hasMore: z.boolean() }).passthrough(), call("GET", "/api/nous/messages"));
    expect(page.hasMore).toBe(false);
    await ok(z.object({ decisions: z.array(nousDecisionSchema) }), call("GET", "/api/nous/decisions"));
    await ok(z.object({ overview: nousOverviewSchema }), call("GET", "/api/nous/overview"));
    const { goal } = await ok(z.object({ goal: nousGoalSchema }), call("POST", "/api/nous/goals", { text: "Contract goal" }), 201);
    const { view } = await ok(z.object({ view: nousGoalsViewSchema }), call("GET", "/api/nous/goals"));
    expect(JSON.stringify(view)).toContain(goal.id);
    // A USER session answers not found here (locked as today).
    await refused(call("GET", "/api/nous/goals", undefined, "USER"), 404, "NOT_FOUND");

    await refused(call("POST", "/api/nous/goals", { text: "" }), 422, "VALIDATION_ERROR");
    await refused(call("POST", "/api/nous/goals", { text: "x", extra: true }), 422, "VALIDATION_ERROR");
    await refused(call("PATCH", `/api/nous/goals/${goal.id}`, {}), 422);
    await refused(call("GET", "/api/nous/decisions?before=yesterday"), 422, "VALIDATION_ERROR");
    await refused(call("GET", "/api/nous/goals/nous_goal:nobody000001/history"), 404, "NOT_FOUND");
  });

  it("rooms and panes: create, list, rename, add a Files pane, delete", async () => {
    const room = await ok(roomSchema, call("POST", "/api/rooms", { name: "Contract room", initialPaneCount: 0 }));
    expect(room.name).toBe("Contract room");
    expect((await ok(paginated(roomSchema), call("GET", "/api/rooms"))).data.map((item) => item.id)).toContain(room.id);
    expect((await ok(roomSchema, call("PATCH", `/api/rooms/${room.id}`, { name: "Contract room 2" }))).name).toBe("Contract room 2");
    const panes = await ok(roomPanesResultSchema, call("POST", `/api/rooms/${room.id}/panes`, { panes: [{ mode: "FILES" }] }));
    expect(panes.data.map((pane) => pane.mode)).toEqual(["FILES"]);
    // A USER sees only their own rooms.
    expect((await ok(paginated(roomSchema), call("GET", "/api/rooms", undefined, "USER"))).data.map((item) => item.id)).not.toContain(room.id);

    await refused(call("POST", "/api/rooms", { initialPaneCount: 99 }), 422, "VALIDATION_ERROR");
    await refused(call("POST", `/api/rooms/${room.id}/panes`, { panes: [] }), 422, "VALIDATION_ERROR");
    await refused(call("POST", `/api/rooms/${room.id}/panes`, { panes: [{ mode: "NOPE" }] }), 422, "VALIDATION_ERROR");
    await refused(call("PATCH", "/api/rooms/room:missing00001", { name: "x" }), 404, "NOT_FOUND");
    await refused(call("GET", "/api/panes/pane:missing00001"), 404, "NOT_FOUND");

    expect(z.object({ ok: z.literal(true), roomId: z.string() }).parse((await call("DELETE", `/api/rooms/${room.id}`)).json()).roomId).toBe(room.id);
    await refused(call("DELETE", `/api/rooms/${room.id}`), 404, "NOT_FOUND");
  });
});
