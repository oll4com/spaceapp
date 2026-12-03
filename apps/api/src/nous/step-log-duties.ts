import { lastSpacePromptAt } from "../space-prompts.js";
import { nousMovesItem } from "./copilot-round.js";
import { activeStepLog } from "./step-log.js";
import type { NousToolContext, NousToolOutcome } from "./tool-deps.js";

/**
 * Plan clipboard:ctLH0WLP19Wf A2-A6 (operator 30/11 «να ειμαι σιγουρος οτι τα εχει ολα υπο ελεγχο»): one duty step per pane, copilot, goal
 * and program act, from every caller of Nous's tools (its turns and helpers, and Space's own sweep, 3-minute mover and quota handover, named
 * by their turn id). Refs, ids, states and dates only: never a prompt, brief or answer text. Read by `space-nous-step-log.mjs --coverage`.
 */
type Step = [string, Record<string, unknown>];
const COPILOT_LINE = /^(MAIL|MARKETING|FREELANCE|JOB|DESIGN|APP_STUDIO|VIDEO|SECURITY|MONITORING) (\S+) \[[^\]]*\](?: pane (pane:\S+?))?:/gm;
// The pool a pane model id draws on (quota-handover.ts quotaPool's names); 1/12 "claude:opus" and "space-gateway-claude/…" read as codex (false RED).
// shortcut: by model id only (the step has no pane runtime), so a Claude model on an Antigravity pane reads claude; pass the runtime if that case shows up.
const modelPool = (id: string) => /^space-gateway-claude[/:]/i.test(id) ? "anthropic" : /^claude[-:]/i.test(id) ? "claude"
  : /^gemini[-:]/i.test(id) ? "gemini" : /^(gpt-|o[1-9]|codex)/i.test(id) ? "codex" : null;
const cut = (value: unknown) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 160) : undefined;

export function dutySteps(name: string, args: Record<string, unknown>, ctx: Pick<NousToolContext, "turnId">, outcome: NousToolOutcome, now = Date.now()): Step[] {
  const base = { by: ctx.turnId.startsWith("nous_turn:") ? "nous turn" : ctx.turnId, turnId: ctx.turnId, status: outcome.ok ? "DONE" : outcome.refused ? "REFUSED" : "FAILED" };
  const result = String(outcome.result ?? "");
  switch (name) {
    case "space_open_panes": return [["pane.opened", { ...base, room: args.room, types: args.panes,
      panes: [...result.matchAll(/([^:,;\n]*?) ?\((pane:[^)\s]+)\)/g)].map(([, label, id]) => ({ id, label: label?.trim() || null })) }]];
    case "space_close_pane": return [["pane.closed", { ...base, room: args.room, panes: args.panes, force: args.force === true, moved: cut(args.moved),
      // Since Space last typed a prompt into it (space-prompts.ts): how long it sat before the close; null = never prompted since the API started.
      promptedMinAgo: Object.fromEntries((Array.isArray(args.panes) ? args.panes : []).filter((ref): ref is string => typeof ref === "string" && ref.startsWith("pane:"))
        .map((id) => [id, lastSpacePromptAt(id) === -Infinity ? null : Math.round((now - lastSpacePromptAt(id)) / 60_000)])) }]];
    case "space_set_pane_model": return [["pane.model", { ...base, room: args.room, pane: args.pane ?? args.panes, modelId: args.modelId, effort: args.reasoningEffort ?? null,
      when: args.when ?? null, pool: typeof args.modelId === "string" ? modelPool(args.modelId) : null }]];
    case "space_send_to_pane": return [["pane.prompted", { ...base, room: args.room, panes: args.panes }]];
    case "space_goal_update": return [["goal", { ...base, goal: args.goal, progress: args.progress ?? null }]];
    case "space_programs": return args.action === "list" || args.action === "read" ? [] : [["program", { ...base, action: args.action, ...programFields(args) }]];
    default: break;
  }
  if (name.startsWith("space_copilot_")) {
    const items = name === "space_copilot_items" && outcome.ok ? [...result.matchAll(COPILOT_LINE)] : [];
    return [["copilot", { ...base, action: name.slice("space_copilot_".length), copilot: args.copilot ?? null, room: args.room ?? null, pane: args.pane ?? null,
      // The A4 check's open items: the ones only the operator moves are not Nous's to answer (copilot-round.ts).
      ...(name === "space_copilot_items" ? { open: items.filter(([, copilot, kind]) => nousMovesItem(copilot!, kind!)).reduce<Record<string, number>>((by, [, copilot]) => ({ ...by, [copilot!]: (by[copilot!] ?? 0) + 1 }), {}),
        panes: Object.fromEntries(items.filter(([, , , pane]) => pane).map(([, copilot, , pane]) => [pane, copilot])) } : {}) }]];
  }
  // Mail campaigns are the marketing program's pipeline: each draft, check, submit, approve or resume is its act.
  if (/^space_mail_campaign_(draft|lab|submit|approve|resume)$/.test(name)) return [["program", { ...base, action: name.slice("space_mail_campaign_".length),
    page: "marketing", program: args.campaign ?? "new campaign" }]];
  return [];
}

function programFields(args: Record<string, unknown>) {
  const entry = (args.entry && typeof args.entry === "object" ? args.entry : {}) as Record<string, unknown>;
  const reapply = (entry.reapply && typeof entry.reapply === "object" ? entry.reapply : {}) as Record<string, unknown>;
  return { page: entry.page ?? "startup", program: entry.id ?? args.id ?? null, state: entry.status ?? null, next: cut(entry.nextAction) ?? null,
    due: entry.expectedReplyBy ?? reapply.when ?? null };
}

/** tools.ts wraps its execute in this: the call runs as before, then its duty steps go to the step log (a failure there never fails the call). */
export const withDutySteps = (execute: (name: string, args: unknown, ctx: NousToolContext) => Promise<NousToolOutcome>) =>
  async (name: string, rawArgs: unknown, ctx: NousToolContext): Promise<NousToolOutcome> => {
    const outcome = await execute(name, rawArgs, ctx);
    try {
      const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs as Record<string, unknown> : {};
      for (const [step, details] of dutySteps(name, args, ctx, outcome)) activeStepLog(ctx.owner, step, details);
    } catch { /* the step log never fails a call */ }
    return outcome;
  };
