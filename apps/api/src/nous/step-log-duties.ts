import type { NousCopilot, NousDecision, Pane } from "@space/contracts";
import { lastSpacePromptAt } from "../space-prompts.js";
import { nousMovesItem, nousOpenItems } from "./copilot-round.js";
import { activeStepLog } from "./step-log.js";
import type { NousCopilotItem, NousToolContext, NousToolOutcome } from "./tool-deps.js";
import { markTurnOpened, noteTurnPanes, openWhileBriefHeld } from "./turn-opened-panes.js";

/**
 * Plan clipboard:ctLH0WLP19Wf A2-A6 (operator 30/11 «να ειμαι σιγουρος οτι τα εχει ολα υπο ελεγχο»): one duty step per pane, copilot, goal
 * and program act, from every caller of Nous's tools (its turns and helpers, and Space's own sweep, 3-minute mover and quota handover, named
 * by their turn id). Refs, ids, states and dates only: never a prompt, brief or answer text. Read by `space-nous-step-log.mjs --coverage`.
 */
type Step = [string, Record<string, unknown>];
// format: id-prefix
const COPILOT_LINE = /^(MAIL|MARKETING|FREELANCE|JOB|DESIGN|APP_STUDIO|VIDEO|SECURITY|MONITORING|ENGINEER) (\S+) \[[^\]]*\](?: pane (pane:\S+?))?:/gm;
const COPILOT_KIND_BY_MODE: Partial<Record<Pane["mode"], NousCopilot>> = {
  MAIL_COPILOT: "MAIL", MARKETING_COPILOT: "MARKETING", FREELANCE_COPILOT: "FREELANCE", JOB_APPLY: "JOB", DESIGN: "DESIGN",
  APP_STUDIO: "APP_STUDIO", VIDEO: "VIDEO", SECURITY_COPILOT: "SECURITY", MONITORING_COPILOT: "MONITORING", ENGINEER_COPILOT: "ENGINEER"
};
const DUTY_ONLY_META = new WeakSet<Record<string, unknown>>();
const dutyMeta = (meta: Record<string, unknown>) => { DUTY_ONLY_META.add(meta); return meta; };
/** Step log 20/12 (RED copilot MAIL/MONITORING): state/brief/control by pane label logged copilot:null, invisible to A4; attach the resolved pane's typed kind and id. */
export const copilotPaneMeta = (pane: Pick<Pane, "id" | "mode">): Record<string, unknown> => dutyMeta({
  ...(COPILOT_KIND_BY_MODE[pane.mode] ? { copilot: COPILOT_KIND_BY_MODE[pane.mode] } : {}), paneId: pane.id
});
/** Step log 20/12: cached sinceLastRead ("Unchanged") space_copilot_items wiped open to {}; keep the typed open counts and pane map in meta. */
export const copilotItemsMeta = (items: readonly Pick<NousCopilotItem, "copilot" | "kind" | "id" | "paneId">[], openDecisions: readonly Pick<NousDecision, "action">[]): Record<string, unknown> => dutyMeta({
  copilotOpen: nousOpenItems(items, openDecisions).reduce<Record<string, number>>((by, item) => ({ ...by, [item.copilot]: (by[item.copilot] ?? 0) + 1 }), {}),
  copilotPanes: Object.fromEntries(items.filter((item) => item.paneId).map((item) => [item.paneId!, item.copilot]))
});
// The pool a pane model id draws on (quota-handover.ts quotaPool's names); 1/12 "claude:opus" and "space-gateway-claude/…" read as codex (false RED).
// shortcut: by model id only (the step has no pane runtime), so a Claude model on an Antigravity pane reads claude; pass the runtime if that case shows up.
// format: id-prefix
const modelPool = (id: string) => /^space-gateway-claude[/:]/i.test(id) ? "anthropic" : /^claude[-:]/i.test(id) ? "claude"
  // format: id-prefix
  : /^gemini[-:]/i.test(id) ? "gemini" : /^(gpt-|o[1-9]|codex)/i.test(id) ? "codex" : null;
const cut = (value: unknown) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 160) : undefined;

const openedPanes = (result: string) => [...result.matchAll(/([^:,;\n]*?) ?\((pane:[^)\s]+)\)/g)].map(([, label, id]) => ({ id: id!, label: label?.trim() || null }));

export function dutySteps(name: string, args: Record<string, unknown>, ctx: Pick<NousToolContext, "turnId" | "piece">, outcome: NousToolOutcome, now = Date.now()): Step[] {
  const base = { by: ctx.turnId.startsWith("nous_turn:") ? "nous turn" : ctx.turnId, turnId: ctx.turnId, status: outcome.ok ? "DONE" : outcome.refused ? "REFUSED" : "FAILED" };
  const result = String(outcome.result ?? "");
  switch (name) {
    case "space_open_panes": return [["pane.opened", { ...base, room: args.room, types: args.panes, panes: openedPanes(result) }]];
    case "space_close_pane": return [["pane.closed", { ...base, room: args.room, panes: args.panes, force: args.force === true, moved: cut(args.moved),
      // Since Space last typed a prompt into it (space-prompts.ts): how long it sat before the close; null = never prompted since the API started.
      promptedMinAgo: Object.fromEntries((Array.isArray(args.panes) ? args.panes : []).filter((ref): ref is string => typeof ref === "string" && ref.startsWith("pane:"))
        .map((id) => [id, lastSpacePromptAt(id) === -Infinity ? null : Math.round((now - lastSpacePromptAt(id)) / 60_000)])),
      // Step log 12/12: 11 refused closes said not why; like a send, a close not done carries its refusal.
      ...(outcome.ok ? {} : { reason: result }) }]];
    case "space_set_pane_model": return [["pane.model", { ...base, room: args.room, pane: args.pane ?? args.panes, modelId: args.modelId, effort: args.reasoningEffort ?? null,
      when: args.when ?? null, pool: typeof args.modelId === "string" ? modelPool(args.modelId) : null }]];
    // A send to one pane names it in `pane` (step log 3/12: Dino/Paul read as never prompted, 9 of 538 sends without a pane).
    // 4/12: 23 hand-out refusals since 07:30Z said neither the piece nor why; a send not done carries its refusal (redacted and capped by step-log.ts).
    case "space_send_to_pane": return [["pane.prompted", { ...base, room: args.room, panes: args.panes ?? (args.pane === undefined ? undefined : [args.pane]),
      ...(ctx.piece ? { piece: ctx.piece } : {}), ...(outcome.ok ? {} : { reason: result }) }]];
    case "space_goal_update": return [["goal", { ...base, goal: args.goal, progress: args.progress ?? null }]];
    case "space_programs": return args.action === "list" || args.action === "read" || args.action === "runway" ? [] : [["program", { ...base, action: args.action, ...programFields(args) }]];
    // Step log 20/12 (RED copilot MAIL): copilot reviews/rules/campaigns only move through space_ask_operator COPILOT, so count it as an A4 exchange.
    case "space_ask_operator": {
      const action = args.action && typeof args.action === "object" ? args.action as Record<string, unknown> : null;
      return action?.type === "COPILOT" && typeof action.copilot === "string"
        ? [["copilot", { ...base, action: "decide", copilot: action.copilot, room: null, pane: typeof action.paneId === "string" ? action.paneId : null }]] : [];
    }
    default: break;
  }
  if (name.startsWith("space_copilot_")) {
    const meta = outcome.meta;
    const typedOpen = name === "space_copilot_items" && outcome.ok && meta?.copilotOpen && typeof meta.copilotOpen === "object"
      ? { open: meta.copilotOpen as Record<string, number>, panes: (meta.copilotPanes && typeof meta.copilotPanes === "object" ? meta.copilotPanes : {}) as Record<string, string> } : null;
    const items = name === "space_copilot_items" && outcome.ok && !typedOpen ? [...result.matchAll(COPILOT_LINE)] : [];
    return [["copilot", { ...base, action: name.slice("space_copilot_".length),
      copilot: args.copilot ?? (typeof meta?.copilot === "string" ? meta.copilot : null), room: args.room ?? null,
      pane: (typeof meta?.paneId === "string" ? meta.paneId : null) ?? args.pane ?? null,
      // The A4 check's open items: the ones only the operator moves are not Nous's to answer (copilot-round.ts).
      ...(name === "space_copilot_items" ? typedOpen ?? { open: items.filter(([, copilot, kind]) => nousMovesItem(copilot!, kind!)).reduce<Record<string, number>>((by, [, copilot]) => ({ ...by, [copilot!]: (by[copilot!] ?? 0) + 1 }), {}),
        panes: Object.fromEntries(items.filter(([, , , pane]) => pane).map(([, copilot, , pane]) => [pane, copilot])) } : {}) }]];
  }
  // Mail campaigns are the marketing program's pipeline: each draft, check, submit, approve or resume is its act.
  if (CAMPAIGN_ACTS.has(name)) return [["program", { ...base, action: name.slice("space_mail_campaign_".length),
    page: "marketing", program: args.campaign ?? "new campaign" }]];
  return [];
}

const CAMPAIGN_ACTS = new Set(["draft", "lab", "submit", "approve", "resume"].map((act) => `space_mail_campaign_${act}`));
function programFields(args: Record<string, unknown>) {
  const entry = (args.entry && typeof args.entry === "object" ? args.entry : {}) as Record<string, unknown>;
  const reapply = (entry.reapply && typeof entry.reapply === "object" ? entry.reapply : {}) as Record<string, unknown>;
  return { page: entry.page ?? "startup", program: entry.id ?? args.id ?? null, state: entry.status ?? null, next: cut(entry.nextAction) ?? null,
    due: entry.expectedReplyBy ?? reapply.when ?? null };
}

/** tools.ts wraps its execute in this: the call runs as before, then its duty steps go to the step log (a failure there never fails the call). */
export const withDutySteps = (execute: (name: string, args: unknown, ctx: NousToolContext) => Promise<NousToolOutcome>) =>
  async (name: string, rawArgs: unknown, ctx: NousToolContext): Promise<NousToolOutcome> => {
    const turn = ctx.turnId.startsWith("nous_turn:");
    const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs as Record<string, unknown> : {};
    const briefHeld = turn && name === "space_open_panes" ? openWhileBriefHeld(ctx.turnId) : null;
    const outcome: NousToolOutcome = briefHeld ? { ok: false, refused: true, display: "Brief the pane you opened first", result: briefHeld } : await execute(name, rawArgs, ctx);
    const opened = name === "space_open_panes" && outcome.ok ? openedPanes(String(outcome.result ?? "")) : [];
    // A Nous turn's new pane waits for that turn's brief, not the load push, and its next open names it while its brief is held (turn-opened-panes.ts).
    if (turn && opened.length) markTurnOpened(ctx.owner, opened.map((pane) => pane.id));
    if (turn) noteTurnPanes(ctx.turnId, name, args, outcome, opened);
    try {
      for (const [step, details] of dutySteps(name, args, ctx, outcome)) activeStepLog(ctx.owner, step, details);
    } catch { /* the step log never fails a call */ }
    if (outcome.meta && DUTY_ONLY_META.has(outcome.meta)) { const { meta: _dutyMeta, ...clean } = outcome; return clean; }
    return outcome;
  };
