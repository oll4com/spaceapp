import type { ChallengeAttempt } from "./browser-challenge-attempt.js";

/**
 * Operator nous_msg:2b5890bf (5/12, SaaSHub hCaptcha on Leo): a CAPTCHA reaches the operator only after the matching internal solver ran on
 * that page; a Cloudflare run on the same tab says nothing about its hCaptcha. A leaf, like browser-challenge-attempt.ts.
 */
export const SOLVER_FIRST_MS = 10 * 60_000;
// `label` is what each solver records (scripts/space-browser-*.mjs, the AUDIO_CAPTCHA command); `widget` is pageChallenge's kind.
const SOLVERS = [
  { tool: "space_browser_hcaptcha", label: "hCaptcha", widget: "hcaptcha" },
  { tool: "space_browser_recaptcha", label: "reCAPTCHA", widget: "recaptcha" },
  { tool: "space_browser_cloudflare", label: "Cloudflare", widget: "turnstile" },
  { tool: "space_browser_audio_captcha", label: "Audio CAPTCHA", widget: "yidun" }
] as const;

/**
 * The tools to run first, or none: one of the page's own solvers ran on it (`pageId`, null: any) since `windowMs`. `unknownCheck` (a CAPTCHA
 * ask on a read page that shows no known widget): any solver's run passes it, one with no run yet gets them all to pick from.
 */
export function solversFirst(input: { widgets: readonly string[]; unknownCheck?: boolean; pageId: string | null; attempts: readonly ChallengeAttempt[]; now?: number; windowMs?: number }): string[] {
  const own = SOLVERS.filter((solver) => input.widgets.includes(solver.widget));
  const since = (input.now ?? Date.now()) - (input.windowMs ?? SOLVER_FIRST_MS);
  const runs = input.attempts.filter((attempt) => Date.parse(attempt.at) >= since && (!input.pageId || !attempt.pageId || attempt.pageId === input.pageId));
  if (own.length) return own.some((solver) => runs.some((attempt) => attempt.solver === solver.label)) ? [] : [own[0]!.tool];
  return input.unknownCheck && !runs.length ? SOLVERS.map((solver) => solver.tool) : [];
}
