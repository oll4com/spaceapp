/**
 * Nous Lanes (plan clipboard:CHtRG1NBudx_ Phase 1, design docs/agents/nous-lanes.md): lasting roles of Nous with their own turn slot, world,
 * tools and inbox lines. A lane judges with AI like Nous (Space Memory 78f39cbb); Space only routes lines to it. Every lane is on unless the operator turns it off (operator 19/12).
 */
import type { z } from "zod";
import { NOUS_LANE_IDS, nousModelMatchesProvider, type NousLaneId, type NousModelChoice, type NousProvider, type NousSettings } from "@space/contracts";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";
import type { NousTurnItem } from "./turn-items.js";
import { operatorPaneReason, operatorPromptedRecently } from "../queue-operator-grants.js";
import { PANE_STEWARD_ORDERS } from "./pane-steward-prompt.js";
import { NOUS_SAVE_REQUEST, nousMemoryOnly } from "./save-request.js";
import { COPILOT_DESK_ORDERS } from "./copilot-desk-prompt.js";
import { NOUS_SUBAGENT_EXCLUDED } from "./subagents.js";
import { NO_PANE, OPEN_REQUESTS } from "../space-lines.js";

export { NOUS_LANE_IDS, type NousLaneId };

export interface NousLane {
  id: NousLaneId;
  title: string;
  /** How its turn is recorded (`nous_turn_facts.reason` LANE, the lane id beside it). */
  reason: `LANE:${NousLaneId}`;
  /** The world sections it sees (a filter over renderNousWorldSections, by name); null: all of Nous's world. */
  sections: readonly string[] | null;
  /** The only tools its turn may call; any other is refused with "raise it to Nous". */
  tools: Pick<readonly string[], "includes">;
  /** What its helpers (space_subagents) may call: reads only (plan 2.2); none without it. */
  helperTools?: readonly string[];
  /** Why a call of one of its tools is refused for its arguments (3.2); null when it may. */
  argsRefusal?(name: string, args: Record<string, unknown>): string | null;
  /** Why a call may not run while the server is OVERLOADED (operator 24/12); a lane without this takes no turn then. */
  overloadRefusal?(name: string, args: Record<string, unknown>): string | null;
  /** Whether an inbox line is this lane's (by its key, and its text where the key is shared). */
  routes(line: { key: string; line: string }): boolean;
  /** Its default model; `nous.models.<id>` overrides it. Operator 18/12 (nous_decision:cb5b8b3c): Sonnet 5.5. */
  model: { model: "claude-sonnet-5-5"; effort: "high" | "medium" };
  /** What its turn is for, said in its prompt. */
  orders: string;
}

// 2.1: finished and done notices (report:, space-closed:), idle/stuck/free panes, the pane round (parked past date), monitor events (OVERLAP = double work), quota handovers and stops.
// Step 26 (operator 20/12): the score push stays Nous's: it asks for briefs and follow-ups the Steward lacks (19/12: 15 of 17 Steward turns raised it to Nous); so does the utilization push (19/12: 32 of 33).
const PANE_KEYS = ["finished:", "report:", "space-closed:", "idle:", "free:", "stuck:", "monitor:", "pane-round", "quota-handover:", "gateway-stop:", "held-stuck:", "held-waiting:"];
// A copilot's line starts with its Space code (MAIL_COPILOT …); a word "copilot" in the text routes nothing (No Text Heuristics: live 19/12 sent
// every utilization push, which names the Mail Copilot review, and pane reports that mention a copilot to Nous instead of the Steward).
const COPILOT_LINE = /^[A-Z]+_COPILOT\b/;
// Step log 21/12: 190 Steward acts on panes the operator prompted were refused (laneOperatorPaneHold) and went up as needsNous; such a line goes to Nous at once.
const operatorPaneKey = (key: string): boolean => { const id = /pane:[\w-]+/.exec(key)?.[0]; return Boolean(id && operatorPromptedRecently(id)); };
// 3.1: copilot rounds and the notices of copilot panes (Mail, Marketing, Freelance, Engineer Copilot, briefs untaken, reopened or missing copilot panes).
const DESK_KEYS = ["copilot-round:", "mail-copilot-", "mail-send-blocked:", "mail-draft-unsent:", "marketing-copilot:", "freelance-copilot:", "engineer-copilot:", "briefs-waiting:", "copilot-no-pane:", "copilot-briefs-wait:", "copilot-reopen:", "copilot-window:"];
// shortcut: a Desk card's items must each name a ref, not that the ref is a copilot's card; check the ref against the copilot items if a lane misuses it.
/** Operator 24/12 (finished panes stayed open 4 h of a night's OVERLOADED): closes, saves, answers and checks go on then; panes and work wait. */
const stewardOverload = (name: string, args: Record<string, unknown>): string | null =>
  name === "space_open_panes" || (name === "space_send_to_pane" && !(NOUS_SAVE_REQUEST.test(String(args.text)) || nousMemoryOnly(String(args.text))) && !(args.when === "calm" && args.priority !== "urgent"))
    ? "The server is OVERLOADED: you open no panes and start no work now. Send the text with when \"calm\" (Space holds it until the load allows); saves, closes, answers and checks go at once. Nothing was done." : null;
const deskArgs = (name: string, args: Record<string, unknown>): string | null =>
  name === "space_copilot_control" && args.action !== "pause" && args.action !== "resume" ? "The Copilot Desk only pauses or resumes a copilot: starting or stopping its CLI or its run goes up to Nous (needsNous)."
    : name === "space_notify_operator" && (args.plan || !Array.isArray(args.items) || !args.items.length || (args.items as Array<{ ref?: unknown }>).some((item) => typeof item?.ref !== "string" || !item.ref.trim()))
      ? "A Copilot Desk card is only for a copilot's own item: no plan, and each item's ref names the copilot's card or question. Anything else for the operator goes up with space_lane_report (needsOperator)." : null;

/** space_lane_assign's lines; no other line routes to the Custom lane. */
export const LANE_ASSIGN_KEY = "lane-assign:";
// Phase 6 (step log 19-21/12: 0 tasks assigned; 123 of 200 helper reports past 45 s never read, 74 of them ended after their turn).
export const CUSTOM_LANE_RULE = "The Custom lane is on: a task whose result this turn's own answer does not need (research, a personal errand of the operator, a long check of mails, pages or reports) "
  + "goes to it with space_lane_assign, not to a helper: a helper stops with your turn, and its report is lost unless you read it before you end. Give the whole task with the goal or request id it serves; "
  + "the result comes to you as a line from the lane. Helpers stay for what you read in this same turn, panes for code and signed-in sites.";
const CUSTOM_LANE_ORDERS = [
  "You are Nous's Custom lane: Nous handed you the task under \"Your lane's lines\" (space_lane_assign) and works on beside you. Do that task fully, with your tools: "
    + "Nous's own except the operator's (decisions, cards, Away), the Vault, memory saves, notes, plans, tasks, rooms and opening or closing panes.",
  "When you are done call space_lane_report once: what you did in done, and the result Nous asked for (an answer, findings, what is left) with the goal or request id the task names in needsNous: only needsNous reaches Nous. "
    + "What only the operator can do goes in needsOperator. You never speak to the operator. A refused call is a guard: never work around it; raise what it needs."
].join("\n");

export const NOUS_LANES: readonly NousLane[] = [
  {
    id: "pane-steward", title: "Pane Steward", reason: "LANE:pane-steward", model: { model: "claude-sonnet-5-5", effort: "high" },
    sections: ["The world now", "Score levers now", "Operator facts and rules", "Rooms and panes", "Panes not checked", "Open plans"],
    // 20/12: its orders say "read it" and "the next step the plan already names"; without these reads 82% of its reports went up to Nous.
    tools: ["space_world", "space_pane_board", "space_pane_reports", "space_read_pane", "space_room_status", "space_plan_read", "space_memory_recall", "space_pane_checked", "space_send_to_pane", "space_answer_pane", "space_close_pane", "space_open_panes", "space_subagents", "space_lane_report"],
    helperTools: ["space_world", "space_pane_board", "space_pane_reports", "space_read_pane", "space_room_status", "space_plan_read", "space_memory_recall"],
    overloadRefusal: stewardOverload,
    routes: ({ key, line }) => PANE_KEYS.some((prefix) => key.startsWith(prefix)) && !COPILOT_LINE.test(line) && !operatorPaneKey(key),
    orders: PANE_STEWARD_ORDERS,
  },
  {
    id: "copilot-desk", title: "Copilot Desk", reason: "LANE:copilot-desk", model: { model: "claude-sonnet-5-5", effort: "medium" },
    sections: ["The world now", "Score levers now", "Operator facts and rules", "Waiting for the operator now"],
    tools: ["space_world", "space_copilot_state", "space_copilot_answer", "space_copilot_brief", "space_copilot_control", "space_copilot_items", "space_memory_recall", "space_mail_search", "space_mail_read", "space_read_pane", "space_notify_operator", "space_lane_report"],
    argsRefusal: deskArgs,
    // Nous's own tool failures (MONITORING_COPILOT MONITORING_NOUS, live 19/12) name a copilot but are Nous's to fix.
    routes: ({ key, line }) => DESK_KEYS.some((prefix) => key.startsWith(prefix)) || key.startsWith("question:") || (["notification:", "monitor:"].some((prefix) => key.startsWith(prefix)) && COPILOT_LINE.test(line) && !key.startsWith("notification:monitoring:nous:")),
    orders: COPILOT_DESK_ORDERS,
  },
  {
    // Step 24 (operator 19/12): a task Nous hands over with space_lane_assign, with Nous's helper tools (none of the operator's, no Vault, no structure).
    id: "custom", title: "Custom lane", reason: "LANE:custom", model: { model: "claude-sonnet-5-5", effort: "high" },
    sections: null,
    tools: { includes: (name: string) => !NOUS_SUBAGENT_EXCLUDED.has(name) },
    routes: ({ key }) => key.startsWith(LANE_ASSIGN_KEY),
    orders: CUSTOM_LANE_ORDERS,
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
export function laneFor(line: { key: string; line: string }, on: ReadonlySet<NousLaneId>, items: readonly Pick<NousTurnItem, "kind">[] = []): NousLaneId | null {
  // Step log 19/12 07:40Z: a round with review mktpost:_nFkXOmEoLNB went to the Desk, which only raised it (reviews are Nous's) and the item was lost.
  if (items.some((item) => item.kind === "REVIEW")) return null;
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

/** Why a lane's turn may not make this call (2.2): a tool outside its list (its helpers: reads only) or a world section not its own; null when it may. */
export function laneRefusal(lane: NousLane, name: string, args: Record<string, unknown>, helper: boolean): string | null {
  if (!(helper ? lane.helperTools ?? [] : lane.tools).includes(name))
    return `${name} is not one of the ${lane.title}'s ${helper ? "helpers' reads" : "tools"}: raise it to Nous with space_lane_report (needsNous) instead.`;
  const own = lane.argsRefusal?.(name, args);
  if (own) return own;
  const section = typeof args.section === "string" ? args.section.trim().toLowerCase() : "";
  return name === "space_world" && lane.sections && !lane.sections.some((own) => own.toLowerCase() === section)
    ? `The ${lane.title} reads only its own world sections (space_world with section: ${lane.sections.join("; ")}); what a line needs from Nous's world goes up with space_lane_report (needsNous).` : null;
}

type LanePane = Parameters<typeof operatorPaneReason>[0] & { paneName?: string | null; title?: string | null };
/** The panes among these the operator works in now or just opened, each with why. */
export const operatorPaneNames = (panes: readonly LanePane[]): Array<{ id: string; name: string }> =>
  panes.flatMap((pane) => { const why = operatorPromptedRecently(pane.id) ? "the operator prompted it last" : operatorPaneReason(pane, Date.now(), true); return why ? [{ id: pane.id, name: `${pane.paneName ?? pane.title ?? pane.id} (${why})` }] : []; });
/** 2.3: a lane never acts on a pane the operator just opened or prompted in the last 2 h (operatorPaneNames), whatever an earlier operator message says; null for Nous's own turns. */
export function laneOperatorPaneHold(reason: string | undefined, panes: readonly LanePane[]): NousToolOutcome | null {
  if (reason !== "LANE") return null;
  const theirs = operatorPaneNames(panes).map((pane) => pane.name);
  return theirs.length ? { ok: false, refused: true, display: "Held: the operator's pane", result: `${theirs.join("; ")}: the operator's pane. A lane never acts on it; raise what it needs with space_lane_report (needsNous). Nothing was done.`, holdCode: "LANE_OPERATOR_PANE" } : null;
}
const PANE_ACTS = ["space_send_to_pane", "space_answer_pane", "space_close_pane"];
export const actsOnPanes = (lane: NousLane | null): boolean => PANE_ACTS.some((name) => lane?.tools.includes(name));
/** Step log 21/12: 190 lane calls refused on the operator's panes, which its lines asked it to act on; the lane now reads which they are before it acts. */
export const laneOperatorPanesText = (panes: ReadonlyArray<{ id: string; name: string }>): string => panes.length
  ? ["# The operator's panes now (every text, answer or close from you is refused, whatever a line asks: what one needs goes up with space_lane_report needsNous)", ...panes.map((pane) => `- ${pane.id} · ${pane.name}`)].join("\n") : "";

const PANELESS_TASKS = "## Scheduled agent tasks with no pane";
const NOUS_STANDING = ["## Your cards on finished panes", PANELESS_TASKS];
/**
 * 2.1: a Standing orders turn split between the Pane Steward and Nous. Nous keeps its cards, paneless scheduled tasks, the open requests
 * with no pane (a REQUEST item without `pane`, or a listed row that says "no pane") and the rows of plans whose item has no pane (stalled or parked; 20/12: the Steward
 * can only send a plan's step to its pane, so it raised each one to Nous again, every turn) and the idle panes that take an act but are the
 * operator's (`operatorPanes`; 21/12: 98 lane calls refused on them, while Nous's own turn may act there); every other section and item is the Steward's.
 */
export function stewardStanding(text: string, items: readonly NousTurnItem[] = [], operatorPanes: ReadonlySet<string> = new Set()): { lane: { text: string; items: NousTurnItem[] } | null; nous: { text: string; items: NousTurnItem[] } | null } {
  const [head = "", ...parts] = text.split("\n\n");
  const lane: string[] = [], nous: string[] = [], nousPlans = new Set<string>();
  const paneless = (row: string) => { const item = items.find((entry) => entry.kind === "REQUEST" && entry.line === row); return item ? !item.pane : row.includes(` · ${NO_PANE} · `); };
  const panelessPlan = (row: string) => { const item = items.find((entry) => entry.kind === "PLAN" && entry.plan && row.startsWith(`- [${entry.plan}]`)); return item && !item.pane ? item.plan! : null; };
  // Only an item whose whole row is in the text moves, so its row and its item never part.
  const listed = new Set(text.split("\n")), idle = new Map(items.filter((item) => item.kind === "IDLE").map((item) => [`- ${item.line}`, item]));
  // An `operator` item is flag-only (no text, no close), which the lane may do.
  const theirIdle = (item: NousTurnItem) => item.kind === "IDLE" && !item.operator && operatorPanes.has(item.pane ?? "") && listed.has(`- ${item.line}`);
  for (const part of parts) {
    if (NOUS_STANDING.some((heading) => part.startsWith(heading))) { nous.push(part); continue; }
    // A plan row is known by its item's id in any section, not by the section's heading (No Text Heuristics).
    const plans = !part.startsWith(OPEN_REQUESTS);
    const lines = part.split("\n"), isRow = (line: string) => line.startsWith("- [") || idle.has(line), rows = lines.filter(isRow), header = lines.filter((line) => !isRow(line));
    const isNous = (row: string) => { const idler = idle.get(row); if (idler) return theirIdle(idler); if (!plans) return paneless(row); const plan = panelessPlan(row); if (plan) nousPlans.add(plan); return Boolean(plan); };
    const theirs = rows.filter(isNous), mine = rows.filter((row) => !theirs.includes(row));
    if (plans && !theirs.length) { lane.push(part); continue; }
    // The idle heading counts every row, so each part says how many it kept.
    const kept = (own: string[]) => [...header.map((line, at) => !at && idle.has(own[0]!) ? `${line} · ${own.length} listed here` : line), ...own].join("\n");
    if (mine.length) lane.push(kept(mine));
    if (theirs.length) nous.push(kept(theirs));
  }
  const isNousItem = (item: NousTurnItem) => theirIdle(item) || (item.kind === "REQUEST" && !item.pane) || (item.kind === "PLAN" && !item.pane && nousPlans.has(item.plan ?? ""));
  const nousItems = items.filter(isNousItem), laneItems = items.filter((item) => !isNousItem(item));
  // The paneless tasks ride along, never a turn of their own (standing-orders.ts; 22/12: 129 Nous turns on that list alone).
  return { lane: lane.length ? { text: [head, ...lane].join("\n\n"), items: laneItems } : null,
    nous: nous.some((part) => !part.startsWith(PANELESS_TASKS)) ? { text: [head, ...nous].join("\n\n"), items: nousItems } : null };
}
/** space_lane_report (1.7): a lane turn's report goes to the service (service.laneReport); any other turn is refused. space_lane_assign: Nous's task for the Custom lane. */
export function laneToolHandlers(deps: Pick<NousToolDeps, "laneReport" | "laneAssign">) {
  return {
    async space_lane_report(args: z.infer<(typeof schemas)["space_lane_report"]>, ctx: NousToolContext): Promise<NousToolOutcome> {
      const lane = await deps.laneReport?.(ctx.owner, ctx.turnId, args);
      return lane ? { ok: true, display: "Reported to Nous", result: `Recorded for Nous (${lane}).` }
        : { ok: false, display: "Only a lane's turn reports", result: "Only a lane's turn reports with space_lane_report." };
    },
    async space_lane_assign(args: z.infer<(typeof schemas)["space_lane_assign"]>, ctx: NousToolContext): Promise<NousToolOutcome> {
      const key = await deps.laneAssign?.(ctx.owner, args.task);
      return key ? { ok: true, display: "Handed to the Custom lane", result: `The Custom lane takes it (${key}); its report reaches you as a line from the lane.` }
        : { ok: false, display: "The Custom lane is off", result: "The Custom lane is off (Settings › Nous › Lanes): do the task yourself or with space_subagents." };
    }
  };
}
