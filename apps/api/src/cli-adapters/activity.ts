export type ScreenState = "RUNNING" | "IDLE" | "WAITING_FOR_INPUT" | "UNKNOWN";

/**
 * Screen rules for the dashboard, checked in order: a question for the operator, then a busy hint, then an
 * empty composer. Busy hints win over the composer because several CLIs (Qwen, Qoder, Gemini) keep their input
 * placeholder visible while a turn runs. Busy and idle hints are read only from the bottom of the screen, where
 * every supported TUI draws its status line (Reasonix keeps six footer lines below it), so transcript text such as "- working tree clean" cannot hold an
 * agent in Working.
 */
const screenRules: ReadonlyArray<{ id: string; state: ScreenState; lines: number; pattern: RegExp }> = [
  { id: "approval", state: "WAITING_FOR_INPUT", lines: 24, pattern: /select (?:a |an )?(?:session|model|option)|enter to (?:confirm|select)|allow (?:once|always)|approve this|switch model\?[\s\S]{0,800}?\b1\.\s+yes,?\s+switch\b|do you want to (?:proceed|allow|run|make this edit|create|apply)|\byes,? (?:allow|and don't ask|proceed)\b|waiting for (?:your )?(?:approval|confirmation|permission)|\((?:y\/n|y\/n\/a)\)|\[y\/n\]|\bpermission (?:required|request)\b/i },
  // A menu waiting for a pick, e.g. Grok's plan upgrade question.
  { id: "choice", state: "WAITING_FOR_INPUT", lines: 6, pattern: /↑\s*\/\s*↓\s*(?:to\s+)?navigate[^\n]*\benter\s*:?\s*(?:to\s+)?(?:submit|select|confirm)\b/i },
  // Grok shows "Ctrl+c:cancel"; Gemini "esc to cancel"; Droid "Press ESC to stop"; OpenCode "esc interrupt".
  { id: "busy-key", state: "RUNNING", lines: 16, pattern: /\b(?:esc|escape)\b\s*(?:to\s+)?(?:interrupt|cancel|stop|abort)\b|\bctrl\s*\+\s*c\s*[:\s]\s*(?:to\s+)?(?:interrupt|cancel|stop|abort)\b/i },
  { id: "busy-thinking", state: "RUNNING", lines: 14, pattern: /\bthinking(?:\.{3}|…)|running\s+(?:background\s+)?(?:command|task|subagent|process)(?:\.{3}|…)/i },
  // Oh My Pi shows "⎋ Working…" and a status rail that starts "⠹ 2s >" instead of its idle "π >"; Claude's
  // spinner frames include "* Levitating…  24s" when its native status is unreadable.
  { id: "busy-spinner", state: "RUNNING", lines: 14, pattern: /^[ \t]*[\u2800-\u28ff✶✻✽✢✳◐◓◑◒⎋][ \t]*\p{L}[^\n]{0,60}?(?:…|\.{3})|^[ \t]*[\u2800-\u28ff][ \t]*\d+(?:\.\d+)?s\b|^[ \t]*[*·][ \t]*\p{L}+…[ \t]+\d+s\b|^[ \t]*[\u2800-\u28ff•●*o|/\\-][ \t]*working[ \t]*(?:$|[.…(·•])|\bworking[ \t]*[(·•][ \t]*\d+[a-z]*/imu },
  { id: "busy-task", state: "RUNNING", lines: 14, pattern: /^[ \t]*(?:[•●*o-][ \t]*)?\[(?:\d{1,2}:\d{2}:\d{2}(?:\s*[ap]m)?|task-[a-z0-9_-]+|\d+)\]\s+[^\n]+?\brunning(?:\s*\([^)]*\))?\s*$/im },
  { id: "composer", state: "IDLE", lines: 16, pattern: /ask (?:codex|opencode|gemini|claude)?(?:\s+to do)?\s+anything|ask anything|type (?:your )?message|send a message|try something|plan, search, build anything/i },
  { id: "prompt", state: "IDLE", lines: 6, pattern: /(?:^|\n)\s*(?:[│┃|]\s*)?[❯›>→]\s*[^\n]*$/m },
];

/**
 * A turn that stopped on the account's quota, plan or balance (Grok's upgrade menu, Cursor's usage limit and
 * free-plan model refusal, Droid without a subscription, DeepSeek's insufficient balance, Antigravity's "Individual quota reached"). Qoder's "Credits exhausted" is only a notice: it keeps answering on a fallback model.
 * A 429 the CLI gave up on (14/11: Codex's "■ exceeded retry limit, last status: 429" read idle and Nous closed the pane) counts only as the
 * CLI's own error line (Codex's, or Claude's and Gemini's "API Error:"), so a diff or log that quotes it does not.
 */
// nous_msg:8bd8bc39 (26/11): Space Gateway's 503 "No Antigravity account in Space Gateway can serve this model right now" is a pool out of quota too.
const usageLimitPattern = /^[ \t]*(?:[■⎿✕×✗⚠●•][ \t]*)*(?:stream error: )?exceeded retry limit, last status: 429\b|^[ \t]*(?:[■⎿✕×✗⚠●•][ \t]*)*\[?API Error:[^\n]*?(?:\b429\b|RESOURCE_EXHAUSTED|exhausted your)|\bmonthly quota\b|\byou(?:'ve| have)? (?:hit|reached|exceeded|run out of) (?:your |the )?(?:free |daily |weekly |monthly )?(?:usage|rate|quota|credit)s?(?: limit)?\b|\b(?:usage|quota) limit (?:reached|exceeded)\b|\bquota (?:reached|exceeded|exhausted)\b|\bupgrade (?:your )?plans? to continue\b|\bno active subscription\b|\binsufficient (?:balance|credits?|funds|quota)\b|\byou(?:'ve| have)? hit your (?:session |weekly |opus |sonnet )?limit\b|\/rate-limit-options\b|\bcan serve this model right now\b/im;

/**
 * Goal e803a663 (4/12 Dino/Hugo, Dino/Leo, Bruno/Bob, Bruno/Finn, Bruno/Jack): Google answered Antigravity 403 PERMISSION_DENIED
 * VALIDATION_REQUIRED "Verify your account to continue." on every pool account the Gateway tried, and agy ended its turn on
 * "Verification Required … Error ID: …": the pane read idle with its work undone. Only the operator's browser verification lifts it.
 */
const verificationPattern = /^[ \t]*(?:[■⎿✕×✗⚠●•│][ \t]*)*verification required\b[^\n]*(?:\n[^\n]*){0,6}?\berror id:|\bplease complete verification in your browser to continue\b/im;
export const ACCOUNT_VERIFICATION_RULE = "verification-required";

// Goal 401b115b (22/11 Leo, Jack: 7-9 min "Needs input" waits): Antigravity's "You are currently not signed in. Select login method:" chooser.
const signInPattern = /\bsign in at\b|\bdevice (?:login|code)\b|\blogin code\b|\b(?:log|sign) in to continue\b|\bselect login method\b/i;

/** The CLI stopped on its account's quota, plan or balance and waits at its composer (the dashboard's "Usage limit"). */
export function screenShowsAccountLimit(screen: string): boolean {
  return dashboardScreenState(screen).reason === "Usage limit";
}

/** "Individual quota reached ... Resets in 153h22m" (Gemini CLI, Antigravity), or Codex's "Try again at 2026-12-16 15:30:47 UTC": when the limit on screen resets, else null. */
export function screenLimitResetsAt(screen: string, now = Date.now()): string | null {
  const at = [...screen.matchAll(/\btry again at\s+(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*UTC\b/gi)].at(-1);
  if (at && Number.isFinite(Date.parse(`${at[1]}T${at[2]}Z`))) return new Date(`${at[1]}T${at[2]}Z`).toISOString();
  const match = [...screen.matchAll(/\bresets? in ((?:\d+\s*[dhms]\s*)+)/gi)].at(-1);
  let ms = 0;
  for (const part of match?.[1]?.matchAll(/(\d+)\s*([dhms])/gi) ?? []) ms += Number(part[1]) * { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }[part[2]!.toLowerCase() as "d"];
  return ms > 0 ? new Date(now + ms).toISOString() : null;
}

/** Classify a bounded room screen for the dashboard; returns the fixed id of the deciding rule. */
export function dashboardScreenState(screen: string): { state: ScreenState; rule: string; reason?: string } {
  // A finished background job keeps its "esc to interrupt" hint beside the idle composer.
  const lines = screen.replace(/waiting for background terminal[^\n]*(?:esc(?:ape)? to interrupt|\/ps to view|\/stop to close)[^\n]*/gi, "")
    .split("\n").filter(line => line.trim());
  // A quota stop right above the composer means the agent cannot continue until the operator acts.
  const verify = verificationPattern.test(lines.slice(-14).join("\n"));
  const limited = verify || usageLimitPattern.test(lines.slice(-14).join("\n"));
  // Muse and other device-code logins wait for the operator to approve a sign-in.
  const signIn = signInPattern.test(lines.slice(-14).join("\n"));
  // A CLI's dialog replaces its composer, so question words above an empty composer are transcript (14/11 Emma's report line
  // "remains on hold waiting for approval/login" read as a 13-minute wait).
  const composerAt = lines.findLastIndex(line => /^\s*(?:[│┃|]\s*)?[❯›>]\s*(?:[│┃|]\s*)?$/.test(line));
  for (const rule of screenRules) {
    const from = rule.state === "WAITING_FOR_INPUT" ? Math.max(composerAt + 1, lines.length - rule.lines) : lines.length - rule.lines;
    if (!rule.pattern.test(lines.slice(Math.max(0, from)).join("\n"))) continue;
    if (rule.state === "WAITING_FOR_INPUT") return { state: rule.state, rule: verify ? ACCOUNT_VERIFICATION_RULE : rule.id, ...(limited ? { reason: "Usage limit" } : signIn ? { reason: "Sign-in required" } : {}) };
    if (rule.state === "IDLE" && limited) break;
    return { state: rule.state, rule: rule.id };
  }
  return limited ? { state: "WAITING_FOR_INPUT", rule: verify ? ACCOUNT_VERIFICATION_RULE : "usage-limit", reason: "Usage limit" } : { state: "UNKNOWN", rule: "none" };
}

/** The model a CLI's footer marks unavailable (OpenCode: "claude-sonnet-5-5 (unavailable)"), from the screen's last lines; null otherwise. */
export function cliModelUnavailable(text: string): string | null {
  const tail = text.split("\n").map((line) => line.trim()).filter(Boolean).slice(-8).join("\n");
  return /([\w.:/@-]{3,80})\s+\(unavailable\)/i.exec(tail)?.[1] ?? null;
}

/**
 * Plan clipboard:ProxdWUf5jYV step 2b: a limit of one model family (Claude's "You've hit your Opus limit") leaves the other family open on the
 * same account, so a pane that cannot move to Space Gateway switches model in its own conversation (/model) and continues. Null for other limits.
 */
export function claudeModelLimitFallback(screen: string): "sonnet" | "opus" | null {
  const family = /\bhit your (opus|sonnet) limit\b/i.exec(screen)?.[1]?.toLowerCase();
  return family === "opus" ? "sonnet" : family === "sonnet" ? "opus" : null;
}

const PROVIDER_ERRORS: Array<[RegExp, string]> = [
  [/\b429\b|rate.?limit|too many requests/i, "RATE_LIMIT"], [/quota|usage limit|credit balance|out of credits/i, "QUOTA"],
  [/\b40[13]\b|unauthori[sz]ed|authenticat|invalid api key|log ?in again|expired token/i, "AUTH"],
  [/out of memory|\bENOMEM\b|\bOOM\b|heap limit/i, "OOM"]
];

export const providerErrorIn = (text: string): string | undefined => PROVIDER_ERRORS.find(([pattern]) => pattern.test(text))?.[1];
