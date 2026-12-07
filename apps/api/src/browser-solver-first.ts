import type { ChallengeAttempt } from "./browser-challenge-attempt.js";

/**
 * Operator nous_msg:2b5890bf (5/12, SaaSHub hCaptcha on Leo): a CAPTCHA reaches the operator only after the matching internal solver ran on
 * that page; a Cloudflare run on the same tab says nothing about its hCaptcha. A leaf, like browser-challenge-attempt.ts.
 */
export const SOLVER_FIRST_MS = 10 * 60_000;
// `label` is what each solver records (scripts/space-browser-*.mjs, the AUDIO_CAPTCHA command); `widget` is browser-reveal.ts's kind.
const SOLVERS = [
  { tool: "space_browser_hcaptcha", label: "hCaptcha", widget: "hcaptcha", words: /\bh-?captcha/i },
  { tool: "space_browser_recaptcha", label: "reCAPTCHA", widget: "recaptcha", words: /\bre-?captcha/i },
  { tool: "space_browser_cloudflare", label: "Cloudflare", widget: "turnstile", words: /turnstile|cloudflare|just a moment|verify you are human/i },
  { tool: "space_browser_audio_captcha", label: "Audio CAPTCHA", widget: "yidun", words: /yidun|netease|网易易盾/i }
] as const;
export type CaptchaSolver = (typeof SOLVERS)[number];

/** The solvers a check calls for, from the page's widgets and the words of the ask. */
export const neededSolvers = (widgets: readonly string[], text: string): CaptchaSolver[] =>
  SOLVERS.filter((solver) => widgets.includes(solver.widget) || solver.words.test(text));

/** The tool to run first, or null: no known check, or one of its solvers ran on this page (`pageId`, null: any) since `windowMs`. */
export function solverFirst(input: { widgets: readonly string[]; text: string; pageId: string | null; attempts: readonly ChallengeAttempt[]; now?: number; windowMs?: number }): string | null {
  const needed = neededSolvers(input.widgets, input.text);
  const since = (input.now ?? Date.now()) - (input.windowMs ?? SOLVER_FIRST_MS);
  const ran = (solver: CaptchaSolver) => input.attempts.some((attempt) => attempt.solver === solver.label && Date.parse(attempt.at) >= since
    && (!input.pageId || !attempt.pageId || attempt.pageId === input.pageId));
  return needed.length && !needed.some(ran) ? needed[0]!.tool : null;
}
