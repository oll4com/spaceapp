import type { NousToolDeps, NousToolOutcome } from "./tool-deps.js";
import { createMaxRefusals, noBalancePools, noRoomPools, withRoomText } from "./quota-handover.js";
import { NO_PANE_QUOTA, POOL_LOCK_RULE, type NousProviderRoom } from "./tokens.js";
import { providerHasPaneQuota } from "./provider-pane-quota.js";

const hold = (display: string, result: string, holdCode?: NousToolOutcome["holdCode"]): NousToolOutcome => ({ ok: false, refused: true, display, result, ...(holdCode ? { holdCode } : {}) });

/** Keep the provider-advice and emergency checks identical for opens, prompts and model changes. */
export function createPaneQuotaGuard(deps: Pick<NousToolDeps, "providerRooms" | "paceCapEmergency">, maxRefusals: ReturnType<typeof createMaxRefusals>) {
  return async function noRoomGuard(owner: string, pools: Array<string | null>, nothing: string, targets: string[] | null = null, ordered = false): Promise<NousToolOutcome | null> {
    const keys = new Set(pools.filter(Boolean));
    if (!keys.size || !deps.providerRooms) return null;
    const rooms = await deps.providerRooms(owner).catch(() => [] as NousProviderRoom[]);
    // nous_msg:35d3e36f8d414784bde8e43f: the Claude API key out of budget takes no pane's work; no emergency passes it.
    const broke = noBalancePools(rooms).filter((room) => keys.has(room.key)).map((room) => room.name).join(", ");
    if (broke) return hold(`${broke}: no balance left`, `Space's provider advice marks ${broke} "avoid (no balance left)": its monthly budget is spent, so the work `
      + `would only stop. ${withRoomText(rooms)} ${nothing}`, "QUOTA_NO_BALANCE");
    // The room catalog refuses every gemini pane then, so no emergency passes it (queue 5/12: 4 of 151 opens failed on it).
    const unopenable = rooms.filter((room) => !providerHasPaneQuota(room) && keys.has(room.key)).map((room) => room.name).join(", ");
    // engproj:6rLu8JS_Sxj9 (15/12, Bob opened 06:56Z then its first prompt refused): an open pane's prompt meets a quota that ran out after the open, not a refused open.
    if (unopenable) return hold(`${unopenable}: ${NO_PANE_QUOTA}`, `Space's provider advice marks ${unopenable} "avoid (${NO_PANE_QUOTA})": the gemini pane open check finds `
      + `no Google account with Gemini quota, so ${targets?.length ? "the pane's Gemini quota ran out after it opened and the work would only stop. "
        + "A pane you opened for this work and that has no other work: close it with space_close_pane rather than leave it idle." : "the open would be refused."} ${withRoomText(rooms, "cli:gemini")} ${nothing}`, "GEMINI_NO_QUOTA");
    // Work whose panes are all under an active pace-cap emergency (or an all-work one) passes both holds on a pool whose best account has some of both windows, unthrottled; 0% stays refused; new panes need all-work.
    const emergency = await deps.paceCapEmergency?.active(owner).catch(() => null) ?? null;
    const covered = ordered || Boolean(emergency && (emergency.all || (targets?.length && targets.every((id) => emergency.panes.includes(id)))));
    const passes = (room: NousProviderRoom) => covered && (room.nowLeft ?? 0) > 0 && room.bestStatus !== "RATE_LIMITED";
    const names = maxRefusals.note(owner, noRoomPools(rooms).filter((room) => keys.has(room.key) && !passes(room))).map((room) => room.name).join(", ");
    if (names) return hold(`${names}: no room now`, `Space's provider advice marks ${names} "avoid (no room now)": ${POOL_LOCK_RULE}, so `
      + `the work would only stop on its usage limit. ${withRoomText(rooms)} Space hands a pane stopped on such a quota to a provider with room by itself. If the operator's own message ordered this, call again with operatorMessageId: it goes while the pool has anything left. ${nothing}`, "QUOTA_NO_ROOM");
    // A week running ahead of its pace is no refusal; only a spent pool is (nous_msg:eedece6d).
    return null;
  };
}

/** Claude Code cannot select the paid API route, regardless of either pool's quota. */
export function unsupportedPaneApiRoute(runtimeId: string | null | undefined, modelId: string): NousToolOutcome | null {
  return runtimeId === "cli:claude" && /^space-gateway-claude[/:]/i.test(modelId)
    ? hold("API-key route unavailable in Claude Code", `${modelId} uses the paid Claude API key, which Claude Code (cli:claude) cannot use. `
      + "Use an OpenCode pane (cli:opencode) whose catalogue lists space-gateway-claude/claude-opus-5-5, then space_set_pane_model on that pane. "
      + "Its existing quota, budget and approval checks still apply; the API route is allowed only while Claude Max has no room. Nothing changed or queued.") : null;
}

/**
 * Daily Nous errors 4/12 (space_open_panes ×4 "Gemini: No Google account has available Gemini quota."): the room catalog reads Antigravity
 * usage while noRoomGuard reads the Gateway's provider advice, so a Gemini open the advice let through failed. That refusal is a hold naming a provider with room.
 */
export function geminiQuotaHold(outcome: NousToolOutcome, rooms: NousProviderRoom[]): NousToolOutcome {
  return outcome.ok || outcome.holdCode !== "GEMINI_NO_QUOTA" ? outcome
    : hold("Gemini: no quota now", `${outcome.result} ${withRoomText(rooms, "cli:gemini")} No pane was opened; do not repeat this Gemini open before its reset.`, "GEMINI_NO_QUOTA");
}
