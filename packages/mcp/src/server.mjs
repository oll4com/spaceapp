import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const PAGE_SIZE = 100; // the API's own maximum page size; listRooms walks every page

/** Validates SPACEAPP_URL / SPACEAPP_TOKEN and returns the instance's origin. */
export function readConfig(env) {
  const token = env.SPACEAPP_TOKEN?.trim();
  if (!token) throw new Error("SPACEAPP_TOKEN is not set.");
  let url;
  try { url = new URL(env.SPACEAPP_URL ?? ""); } catch { throw new Error("SPACEAPP_URL must be the SpaceApp address, for example https://spaceapp.example:4911."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("SPACEAPP_URL must start with https:// or http://.");
  // The token would travel in clear text to another machine.
  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("SPACEAPP_URL must use https:// unless it is localhost.");
  return { baseUrl: url.origin, token };
}

export function createSpaceAppServer({ baseUrl, token, fetch = globalThis.fetch, version = "0.0.0" }) {
  const api = async (method, path, body) => {
    const response = await fetch(baseUrl + path, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!response.ok) {
      const message = data?.error?.message ?? data?.message ?? (typeof data?.error === "string" ? data.error : `HTTP ${response.status}`);
      throw Object.assign(new Error(`SpaceApp answered ${response.status}: ${message}`), { status: response.status, code: data?.error?.code });
    }
    return data;
  };
  const tool = (run) => async (args) => {
    try {
      return { content: [{ type: "text", text: JSON.stringify(await run(args), null, 1) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }] };
    }
  };
  const id = (what) => z.string().min(1).max(200).describe(`The ${what} id, for example ${what}:AbC123`);
  const path = (value) => encodeURIComponent(value);

  const server = new McpServer({ name: "spaceapp", version });
  server.registerTool("space_list_rooms", {
    description: "List the SpaceApp rooms this token can reach (id, name, description).",
    annotations: { readOnlyHint: true }
  }, tool(async () => {
    const rooms = [];
    for (let page = 1, pages = 1; page <= pages; page += 1) {
      const answer = await api("GET", `/api/rooms?page=${page}&pageSize=${PAGE_SIZE}`);
      rooms.push(...answer.data);
      pages = answer.pagination?.totalPages ?? 1;
    }
    return rooms.map(({ id, name, description }) => ({ id, name, description }));
  }));
  server.registerTool("space_list_panes", {
    description: "List the open panes of a room: id, title, mode (CHAT, TERMINAL, ...), CLI runtime, model and status.",
    inputSchema: { roomId: id("room") },
    annotations: { readOnlyHint: true }
  }, tool(async ({ roomId }) => (await api("GET", `/api/panes?roomId=${path(roomId)}`)).data.map((pane) => ({
    id: pane.id, title: pane.paneName ?? pane.title, mode: pane.mode, runtime: pane.terminalRuntimeId ?? null,
    modelId: pane.modelId, status: pane.status, updatedAt: pane.updatedAt
  }))));
  server.registerTool("space_room_status", {
    description: "Read a room's live agent status: which agent panes are running, idle or need attention.",
    inputSchema: { roomId: id("room") },
    annotations: { readOnlyHint: true }
  }, tool(({ roomId }) => api("GET", `/api/rooms/${path(roomId)}/dashboard-agents`)));
  server.registerTool("space_pane_status", {
    description: "Read one pane: its title, mode, runtime, model, status and task metadata.",
    inputSchema: { paneId: id("pane") },
    annotations: { readOnlyHint: true }
  }, tool(({ paneId }) => api("GET", `/api/panes/${path(paneId)}`)));
  server.registerTool("space_send_prompt", {
    description: "Send a prompt to an agent pane (a CLI agent or chat pane, never a shell). Needs a token with the send_prompt scope. SpaceApp refuses it while the agent is busy; check space_pane_status and retry later.",
    inputSchema: { paneId: id("pane"), text: z.string().trim().min(1).max(20_000).describe("The prompt the agent receives.") },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
  }, tool(async ({ paneId, text }) => {
    try {
      return await api("POST", `/api/panes/${path(paneId)}/cli/prompt`, { text });
    } catch (error) {
      if (error.status === 403 && error.code === "BROKER_SCOPE_DENIED") throw new Error("This SpaceApp token lacks the send_prompt scope. Create a token with \"Allow sending prompts to agent panes\" on (Settings > Account > API tokens) and set it as SPACEAPP_TOKEN.", { cause: error });
      throw error;
    }
  }));
  return server;
}
