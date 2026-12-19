/**
 * Nous Lanes (plan clipboard:CHtRG1NBudx_ Phase 1, design docs/agents/nous-lanes.md): lasting roles of Nous with their own turn slot, world,
 * tools and inbox lines. A lane judges with AI like Nous (Space Memory 78f39cbb); Space only routes lines to it. Every lane is off by default.
 */
import type { z } from "zod";
import { NOUS_LANE_IDS, nousModelMatchesProvider, type NousLaneId, type NousModelChoice, type NousProvider, type NousSettings } from "@space/contracts";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

export { NOUS_LANE_IDS, type NousLaneId };

export interface NousLane {
  id: NousLaneId;
  title: string;
  /** How its turn is recorded (`nous_turn_facts.reason` LANE, the lane id beside it). */
  reason: `LANE:${NousLaneId}`;
  /** The world sections it sees (a filter over renderNousWorldSections, by name). */
  sections: readonly string[];
  /** The only tools its turn may call; any other is refused with "raise it to Nous". */
  tools: readonly string[];
  /** Whether an inbox line is this lane's (by its key, and its text where the key is shared). */
  routes(line: { key: string; line: string }): boolean;
  /** Its default model; `nous.models.<id>` overrides it. Operator 18/12 (nous_decision:cb5b8b3c): Sonnet 5.5. */
  model: { model: "claude-sonnet-5-5"; effort: "high" | "medium" };
  /** What its turn is for, said in its prompt. */
  orders: string;
}

const PANE_KEYS = ["finished:", "idle:", "free:", "stuck:", "monitor:", "quota-handover:", "held-stuck:", "held-waiting:", "utilization-low", "score-push"];
const COPILOT_LINE = /^[A-Z]+_COPILOT\b|\bcopilot\b/i;

export const NOUS_LANES: readonly NousLane[] = [
  {
    id: "pane-steward", title: "Pane Steward", reason: "LANE:pane-steward", model: { model: "claude-sonnet-5-5", effort: "high" },
    sections: ["The world now", "Operator facts and rules", "Rooms and panes", "Panes not checked", "Open plans"],
    tools: ["space_world", "space_pane_board", "space_pane_reports", "space_pane_checked", "space_send_to_pane", "space_answer_pane", "space_close_pane", "space_open_panes", "space_subagents", "space_lane_report"],
    routes: ({ key, line }) => PANE_KEYS.some((prefix) => key.startsWith(prefix)) && !COPILOT_LINE.test(line),
    orders: "You are Nous's Pane Steward: idle and finished panes (save, then close, through the usual guards), free panes handed work, the next step of a stalled plan its plan already names, quota handovers and double work. Never the operator's panes, plans' contents, goals or decisions.",
  },
  {
    id: "copilot-desk", title: "Copilot Desk", reason: "LANE:copilot-desk", model: { model: "claude-sonnet-5-5", effort: "medium" },
    sections: ["The world now", "Operator facts and rules", "Waiting for the operator now"],
    tools: ["space_world", "space_copilot_state", "space_copilot_answer", "space_copilot_brief", "space_copilot_control", "space_copilot_items", "space_notify_operator", "space_lane_report"],
    routes: ({ key, line }) => key.startsWith("notification:") && COPILOT_LINE.test(line),
    orders: "You are Nous's Copilot Desk: every copilot line (NEEDS_USER, questions, rounds, notices). Answer what a copilot rule or memory covers; a copilot's own item may get its card; direction goes up to Nous.",
  },
];

export const nousLane = (id: string): NousLane | undefined => NOUS_LANES.find((lane) => lane.id === id);
/** A lane turn's model: its saved one, else its Sonnet 5.5 where the provider runs it (Space: its Claude route); null leaves the turn on Nous's own choice. */
export function laneModel(settings: NousSettings, id: NousLaneId, provider: NousProvider): NousModelChoice | null {
  const { model, effort } = nousLane(id)!.model;
  const own = provider === "space" ? `claude:${model}` : model;
  return settings.models[id] ?? (nousModelMatchesProvider(own, provider) ? { model: own, effort } : null);
}

/** The lane that takes this line among the lanes that are on; null leaves it with Nous (as before lanes). */
export function laneFor(line: { key: string; line: string }, on: ReadonlySet<NousLaneId>): NousLaneId | null {
  return NOUS_LANES.find((lane) => on.has(lane.id) && lane.routes(line))?.id ?? null;
}

/** Why a lane's turn may not start now; null when it may. No other cap (No Arbitrary Limits). */
export function laneHeld(state: { enabled: boolean; nousOn: boolean; paused: boolean; hold: string | null; tokenMode: string; load: string | null }): string | null {
  if (!state.enabled) return "the lane is off";
  if (!state.nousOn) return "Nous is off";
  if (state.paused) return "Nous's model is paused after a failure";
  if (state.hold) return state.hold;
  if (state.tokenMode === "CRITICAL") return "low-spend mode is CRITICAL";
  if (state.load === "OVERLOADED") return "the server is OVERLOADED";
  return null;
}

/** space_lane_report (1.7): a lane turn's report goes to the service (service.laneReport); any other turn is refused. */
export function laneToolHandlers(deps: Pick<NousToolDeps, "laneReport">) {
  return {
    async space_lane_report(args: z.infer<(typeof schemas)["space_lane_report"]>, ctx: NousToolContext): Promise<NousToolOutcome> {
      const lane = await deps.laneReport?.(ctx.owner, ctx.turnId, args);
      return lane ? { ok: true, display: "Reported to Nous", result: `Recorded for Nous (${lane}).` }
        : { ok: false, display: "Only a lane's turn reports", result: "Only a lane's turn reports with space_lane_report." };
    }
  };
}
