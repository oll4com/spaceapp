import { makeSpaceId, redactSecretText } from "@space/runtime";
import type { NousRunner } from "./nous/service.js";
import type { RoomAgentTools } from "./room-agent-tools.js";

/**
 * The Room Agent's autopilot decisions on exactly Nous's models (operator 23/12): Nous's own runner with the owner's Nous settings,
 * provider order and failover. The run reaches Nous's MCP address (mcp.ts), which serves such a turn only the read-only room_status.
 */
const TURN_ID = "room_agent_turn";
export const ROOM_AGENT_TURN_PREFIX = `${TURN_ID}:`;
/** Claude Code denies an unanswered permission prompt at 2 minutes. */
const DECISION_MS = 2 * 60_000;
const STATUS_TOOL = "space_room_status";

interface LiveTurn {
  owner: string;
  tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown>; _meta: Record<string, unknown> }>;
  call(name: string): Promise<string>;
}

export function createRoomAgentNous(runner: NousRunner, unavailable: () => Promise<string | null>) {
  const live = new Map<string, LiveTurn>();
  return {
    /** The turn an MCP token names, while it runs. */
    running(owner: string, turnId: string): LiveTurn | null {
      const turn = live.get(turnId);
      return turn?.owner === owner ? turn : null;
    },
    /** Null where Nous's models cannot run (dev) and in a room without an owner, whose settings would name them. */
    async forRoom(owner: string | null) {
      if (!owner || await unavailable()) return null;
      return {
        /** The runners refuse a turn without tools, so a decision may read the room. */
        async decide(system: string, prompt: string, tools: RoomAgentTools["definitions"], describeRoom: () => Promise<string>): Promise<string> {
          const turnId = makeSpaceId(TURN_ID);
          live.set(turnId, {
            owner,
            // Loaded up front, so Claude Code spends no ToolSearch round on it.
            tools: tools.filter(({ function: tool }) => tool.name === "room_status").map(({ function: tool }) =>
              ({ name: STATUS_TOOL, description: tool.description, inputSchema: tool.parameters, _meta: { "anthropic/alwaysLoad": true } })),
            call: async (name) => name === STATUS_TOOL ? redactSecretText(await describeRoom()) : `There is no tool named ${name}.`
          });
          try {
            const result = await runner({ owner, turnId, reason: "DECISION", system, prompt: redactSecretText(prompt) }, AbortSignal.timeout(DECISION_MS));
            if (result.isError) throw new Error(result.text || "Nous's models did not answer.");
            return result.text;
          } finally {
            live.delete(turnId);
          }
        }
      };
    }
  };
}
export type RoomAgentNous = ReturnType<typeof createRoomAgentNous>;
