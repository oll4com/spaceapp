// Plan clipboard:CHtRG1NBudx_ 0.4 (Nous Lanes): one day's load numbers from the step log, the same each day, to compare before and after the lanes.
// Read with `node scripts/space-nous-step-log.mjs --metrics [--day YYYY-MM-DD] [--days N]`; the baseline of 11-17/12 is in docs/agents/nous-step-log.md.

/** A pane counts as idle past this when every tick for this long listed it as open and not working (`tick.idlePanes`, standing-orders.ts). */
export const IDLE_PANE_MS = 60 * 60_000;
// Re-wakes: Space woke Nous again because a turn left an item without an act ("Held: your …" is written as an INBOX row; the rest come as lines).
const HELD = /^Held: your /;
const REWAKE_LINE = /^(?:Woken again|Your answer )/;
// Copilot lines: what a copilot raised for Nous (mail, engineer, freelance … items, questions, rounds, blocked sends).
const COPILOT_KEY = /^(?:notification:[a-z]+-copilot:|[a-z]+-copilot|copilot-|mail-|important-mail|skroutz-order|freelance-|question:)/;
// Ops lines (Nous Lanes 4.3-4.4): gateway, provider, quota and task-run lines that Phase 4 hands to the Monitoring Copilot; the count before is the baseline.
const OPS_KEY = /^(?:task-(?:missed|no-pane|no-room|rerouted|moved|waits|approval|workflow|step|review):|gateway-stop:|gateway-held|quota-held|provider-recovered:|model-unavailable|quota-handover:|losing-week:|token-mode:|claude-direct-account:|held-delivered|utilization-low)/;

const tokensOf = (end) => Object.values(end.tokens ?? {}).reduce((sum, t) => ({
  context: sum.context + (t.inputTokens ?? 0) + (t.cacheReadInputTokens ?? 0) + (t.cacheCreationInputTokens ?? 0),
  write: sum.write + (t.cacheCreationInputTokens ?? 0), out: sum.out + (t.outputTokens ?? 0) }), { context: 0, write: 0, out: 0 });
const pct = (sorted, share) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] : null;

/** The day's numbers: unseen and given-up items, panes idle past an hour, re-wakes, copilot lines, operator reply time, tokens per turn reason. */
export function dayMetrics(events) {
  const reasonOf = new Map(events.filter((e) => e.step === "turn.start").map((e) => [e.turnId, e.reason]));
  // A field the log did not carry yet is null, not 0 (turn.prompt.unseen since 17/12, tick.idlePanes since 13/12).
  const logsUnseen = events.some((e) => e.step === "turn.prompt" && Array.isArray(e.unseen));
  const logsIdle = events.some((e) => e.step === "tick" && Array.isArray(e.idlePanes));
  const prompts = events.filter((e) => e.step === "turn.prompt" && e.unseen?.length);
  const unseenBy = {};
  for (const p of prompts) unseenBy[reasonOf.get(p.turnId) ?? "?"] = (unseenBy[reasonOf.get(p.turnId) ?? "?"] ?? 0) + p.unseen.length;

  // The lanes are judged per open pane (docs/agents/nous-lanes.md): 19-21/12 had 2.7 times the panes of 15-17/12. The tick writes "76 open · …".
  const open = events.map((e) => e.step === "tick" ? Number.parseInt(e.score?.why?.["Open panes"], 10) : NaN).filter(Number.isFinite);
  const openPanes = open.length ? open.reduce((sum, n) => sum + n, 0) / open.length : null;
  const since = new Map(); const idle = new Set(); let peak = 0;
  for (const tick of events.filter((e) => e.step === "tick" && Array.isArray(e.idlePanes))) {
    const at = Date.parse(tick.at); const now = new Set(tick.idlePanes);
    for (const pane of since.keys()) if (!now.has(pane)) since.delete(pane);
    for (const pane of now) if (!since.has(pane)) since.set(pane, at);
    const long = [...since].filter(([, from]) => at - from >= IDLE_PANE_MS).map(([pane]) => pane);
    long.forEach((pane) => idle.add(pane)); peak = Math.max(peak, long.length);
  }

  const lines = events.filter((e) => e.step === "line");
  const held = events.filter((e) => e.step === "message" && e.kind === "INBOX" && HELD.test(e.content ?? "")).length;
  const rewakeLines = lines.filter((e) => REWAKE_LINE.test(e.line ?? ""));
  const woken = rewakeLines.filter((e) => e.line.startsWith("Woken again")).length;

  const answered = new Map();
  for (const end of events.filter((e) => e.step === "turn.end" && e.answers?.length)) for (const id of end.answers) if (!answered.has(id)) answered.set(id, Date.parse(end.at));
  const asked = events.filter((e) => e.step === "message" && e.kind === "OPERATOR");
  const waits = asked.filter((m) => answered.has(m.id)).map((m) => (answered.get(m.id) - Date.parse(m.at)) / 60_000).filter((min) => min >= 0).sort((a, b) => a - b);

  // Nous Lanes 3.5-3.6: on Nous's own turns (not a lane's), new CLI panes against briefs to a copilot.
  const ownTools = events.filter((e) => e.step === "tool" && e.status === "DONE" && !String(reasonOf.get(e.turnId) ?? "").startsWith("LANE"));
  const handoff = { panesOpened: ownTools.filter((e) => e.name === "space_open_panes").length, copilotBriefs: ownTools.filter((e) => e.name === "space_copilot_brief").length };

  const byReason = {};
  for (const end of events.filter((e) => e.step === "turn.end")) {
    const r = (byReason[end.reason ?? "?"] ??= { turns: 0, context: 0, write: 0, out: 0, usd: 0 }); const t = tokensOf(end);
    r.turns += 1; r.context += t.context; r.write += t.write; r.out += t.out; r.usd += end.costUsd ?? 0;
  }
  // Plan clipboard:y53qIzTT8fWv 19: refused calls by tool and code; the turns that left their UTILIZATION item; the turns that got a held item again and moved none of theirs.
  const refusals = {};
  for (const e of events) if (e.step === "tool" && e.status === "REFUSED") { const key = `${e.name} ${e.holdCode ?? "no code"}`; refusals[key] = (refusals[key] ?? 0) + 1; }
  const utilization = { turns: 0, left: 0 }, afterHold = { turns: 0, still: 0 }, heldKeys = new Set(), started = new Map();
  for (const e of events) {
    if (e.step === "items.held") for (const item of e.must ?? []) heldKeys.add(item.key);
    // Read at the start: a turn's own items.held is written just before its turn.end.
    if (e.step === "turn.start") started.set(e.turnId, { must: e.must ?? [], again: (e.must ?? []).filter((item) => heldKeys.delete(item.key)).length > 0 });
    const turn = e.step === "turn.end" && started.get(e.turnId);
    if (!turn) continue;
    const left = new Set((e.left ?? []).map((item) => item.key)), fill = turn.must.filter((item) => item.kind === "UTILIZATION");
    if (fill.length) { utilization.turns += 1; if (fill.some((item) => left.has(item.key))) utilization.left += 1; }
    if (turn.again) { afterHold.turns += 1; if (turn.must.every((item) => left.has(item.key))) afterHold.still += 1; }
  }
  return { refusals, utilization, afterHold, unseen: logsUnseen ? prompts.reduce((sum, p) => sum + p.unseen.length, 0) : null, unseenTurns: prompts.length, unseenBy,
    givenUp: events.filter((e) => e.step === "items.left").reduce((sum, e) => sum + (e.must?.length ?? 0), 0),
    idlePanes: logsIdle ? idle.size : null, idlePeak: peak, openPanes,
    contextPerPane: openPanes ? Object.values(byReason).reduce((sum, r) => sum + r.context, 0) / openPanes : null,
    rewakes: held + rewakeLines.length, held, woken, toldLines: rewakeLines.length - woken,
    copilotLines: lines.filter((e) => COPILOT_KEY.test(e.key ?? "")).length, opsLines: lines.filter((e) => OPS_KEY.test(e.key ?? "")).length, lines: lines.length, handoff,
    operator: { asked: asked.length, answered: waits.length, medianMin: pct(waits, 0.5), p90Min: pct(waits, 0.9) }, byReason };
}

/** dayMetrics as text, one block per day. */
export function metricsReport(day, events) {
  const m = dayMetrics(events); const k = (n) => `${Math.round(n / 1_000)}k`; const min = (n) => n === null ? "-" : `${n.toFixed(1)}'`;
  const reasons = Object.entries(m.byReason).sort((a, b) => b[1].usd - a[1].usd)
    .map(([r, v]) => `${r} ${v.turns} turns ${k(v.context / v.turns)} tokens in/turn (cache write ${k(v.write / v.turns)}) $${v.usd.toFixed(2)}`).join(" · ");
  return [`${day} metrics (Nous Lanes 0.4):`,
    m.unseen === null ? "  unseen items: not in this day's log" : `  unseen items: ${m.unseen} in ${m.unseenTurns} turns${m.unseen ? ` (${Object.entries(m.unseenBy).map(([r, n]) => `${r} ${n}`).join(", ")})` : ""}`,
    `  items given up (items.left): ${m.givenUp}`,
    m.idlePanes === null ? "  idle panes: not in this day's log" :
    `  panes idle past ${IDLE_PANE_MS / 60_000}': ${m.idlePanes} (at most ${m.idlePeak} at once)`,
    m.contextPerPane === null ? "  tokens in per open pane: open panes not in this day's log" : `  tokens in per open pane: ${k(m.contextPerPane)} (${m.openPanes.toFixed(0)} open on average)`,
    `  re-wakes: ${m.rewakes} (Held ${m.held}, Woken again ${m.woken}, Your answer … ${m.toldLines})`,
    `  refused calls: ${Object.entries(m.refusals).sort((a, b) => b[1] - a[1]).map(([key, n]) => `${key} ${n}`).join(", ") || "none"}`,
    `  utilization turns that filled nothing: ${m.utilization.left} of ${m.utilization.turns}`,
    `  turns after a hold that moved nothing: ${m.afterHold.still} of ${m.afterHold.turns}`,
    `  copilot lines: ${m.copilotLines} of ${m.lines} lines`,
    `  ops lines: ${m.opsLines} of ${m.lines} lines`,
    `  Nous's hand-offs: ${m.handoff.panesOpened} space_open_panes, ${m.handoff.copilotBriefs} space_copilot_brief`,
    `  operator → answer: ${m.operator.answered} of ${m.operator.asked} answered, median ${min(m.operator.medianMin)}, p90 ${min(m.operator.p90Min)}`,
    `  by reason: ${reasons || "no turn"}`].join("\n");
}
