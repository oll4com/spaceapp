import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import { redactMemoryText, SpaceConflictError, type SpaceStore } from "@space/runtime";
import { z } from "zod";
import type { CliTerminalManager } from "./cli-terminal.js";
import { parseBody } from "./route-parsing.js";

// Fifteen minutes in the operator's own CLI ROOT pane for the agent they approved with the protection PIN (docs/agents/protection-pin.md).
// It lives in this process only and in one shell: a restart of the API, or closing or restarting that pane, ends it.
const SESSION_MS = 15 * 60_000;
const sessions = new Map<string, { sessionId: string; until: number }>();
const inputSchema = z.object({ token: z.string().max(64), text: z.string().min(1).max(20_000).optional() }).strict();

/** The room's open CLI ROOT pane; only the operator opens one. */
export async function rootPaneOf(store: Pick<SpaceStore, "listPanes">, roomId: string | undefined): Promise<string> {
  const pane = roomId ? (await store.listPanes(roomId)).find((candidate) => !candidate.isClosed && candidate.terminalRuntimeId === "cli:root") : null;
  if (!pane) throw new SpaceConflictError("This room has no open CLI ROOT pane. Ask the operator to open one, or ask for one command with host.shell.");
  return pane.id;
}

/** After the operator's press and the guard's check: the one-session token, told only to the pane that asked. */
export async function openRootSession(store: Pick<SpaceStore, "getActivePaneCliSession">, paneId: string, now = Date.now()): Promise<string> {
  const active = await store.getActivePaneCliSession(paneId);
  if (!active) throw new SpaceConflictError("The CLI ROOT pane has no running shell any more; nothing was opened.");
  for (const [token, { until }] of sessions) if (until <= now) sessions.delete(token);
  const token = randomBytes(24).toString("base64url");
  sessions.set(token, { sessionId: active.sessionId, until: now + SESSION_MS });
  return token;
}

export function registerRootSessionRoute(app: FastifyInstance, { store, terminal, routeOptions }: {
  store: Pick<SpaceStore, "getPaneCliSession">; terminal: Pick<CliTerminalManager, "sendInput" | "observeRoomScreen">; routeOptions: Pick<RouteShorthandOptions, "config">;
}): void {
  app.post("/api/nous/root-session", routeOptions, async (request) => {
    const { token, text } = parseBody(inputSchema, request.body);
    const session = sessions.get(token);
    const live = session && session.until > Date.now() ? await store.getPaneCliSession(session.sessionId) : null;
    if (!session || !live?.isActive) throw new SpaceConflictError("This root session has ended. Ask again if you still need it.");
    if (text) {
      await terminal.sendInput(session.sessionId, `${text}\r`, request.requestIdForSpace);
      await wait(1_000);
    }
    return { screen: redactMemoryText((await terminal.observeRoomScreen(session.sessionId)).text), until: new Date(session.until).toISOString() };
  });
}
