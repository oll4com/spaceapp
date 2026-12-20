import { realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import {
  ENGINEER_REVIEW_FAMILIES, SPACE_AGENT_HOME, engineerReviewOutcome, engineerReviewVerdictSchema,
  type EngineerEvidence, type EngineerProject, type EngineerReview, type EngineerReviewEntry, type EngineerReviewFamily, type EngineerReviewVerdict
} from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";
import { ProviderFailure } from "../asteroids-arena/providers.js";
import type { CouncilServiceDeps } from "../council/service.js";
import { execGit, WORKTREES_ROOT } from "../worktrees/worktree-service.js";

// Plan clipboard:wjbcnXYbOZBZ step 2: the worker (Opus) builds; one model of each family judges the committed diff independently and in parallel.
// A family without a valid verdict stays missing: no substitute model, no smaller panel.
export const ENGINEER_REVIEW_MODELS: Readonly<Record<EngineerReviewFamily, string>> = {
  CLAUDE: "claude/claude-opus-5-5", CODEX: "codex/gpt-6-astra", GEMINI: "antigravity/gemini-4-neon"
};
export type EngineerModelCaller = CouncilServiceDeps["callModel"];

export const engineerReviewPrompt = (project: Pick<EngineerProject, "id" | "title" | "brief">, diff: string) => [
  `Review this SpaceApp change for project ${project.id}: ${project.title}.`,
  `Project brief:\n${project.brief}`,
  "Answer with exactly one JSON object and nothing else:",
  '{"win":"HIGH|MEDIUM|LOW","shippingRisk":"LOW|MEDIUM|HIGH","complexityWorthIt":true|false,"findings":["one concrete problem per entry"]}',
  "win: how much users or operators gain. shippingRisk: the risk of merging this exact diff now; keep it separate from how severe the fixed problem is.",
  "LOW means you would ship this exact diff as is, with no fix, extra test or caveat. Green CI or bot approvals alone are not LOW.",
  "complexityWorthIt: false when the change adds more complexity than it is worth.",
  `Diff against dev:\n${diff}`
].join("\n\n");

/** The JSON object in a reviewer's answer, or null when it is missing or off-schema. */
export function parseEngineerVerdict(answer: string): EngineerReviewVerdict | null {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = engineerReviewVerdictSchema.safeParse(JSON.parse(answer.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function runEngineerReviewPanel(input: { project: Pick<EngineerProject, "id" | "title" | "brief">; commit: string; diff: string; call: EngineerModelCaller; signal: AbortSignal }): Promise<EngineerReview> {
  const prompt = engineerReviewPrompt(input.project, input.diff);
  const reviews = await Promise.all(ENGINEER_REVIEW_FAMILIES.map(async (family): Promise<EngineerReviewEntry> => {
    const model = ENGINEER_REVIEW_MODELS[family];
    try {
      const verdict = parseEngineerVerdict(await input.call({ modelId: model, prompt, role: "member", signal: input.signal, runId: `engineer-review:${input.project.id}:${family}` }));
      return { family, model, verdict, failure: verdict ? null : "invalid_answer" };
    } catch (error) {
      return { family, model, verdict: null, failure: error instanceof ProviderFailure ? error.kind : "error" };
    }
  }));
  return { kind: "REVIEW", commit: input.commit, outcome: engineerReviewOutcome(reviews), reviews, evidence: [] };
}

export const ENGINEER_EVIDENCE_ROOT = join(SPACE_AGENT_HOME, "agent-workspace", "reports");
/** Every evidence file exists under agent-workspace/reports (the path comes from the pane). */
export async function checkEngineerEvidence(evidence: readonly EngineerEvidence[], root = ENGINEER_EVIDENCE_ROOT): Promise<void> {
  const base = await realpath(root);
  for (const item of evidence) {
    const path = await realpath(item.path).catch(() => null);
    const file = path && path.startsWith(base + sep) ? await stat(path).catch(() => null) : null;
    if (!file?.isFile()) throw new SpaceConflictError(`Evidence ${item.path} is not a file under ${root}.`);
  }
}

/** A worker's worktree, only under the worktrees root (the path comes from the pane). */
async function worktreePath(worktree: string): Promise<string> {
  const root = await realpath(WORKTREES_ROOT);
  const path = await realpath(worktree).catch(() => null);
  if (!path || !path.startsWith(root + sep)) throw new SpaceConflictError(`${worktree} is not a worktree under ${WORKTREES_ROOT}.`);
  return path;
}
async function git(path: string, args: string[], timeoutMs?: number): Promise<string> {
  const result = await execGit(path, args, timeoutMs);
  if (result.code !== 0) throw new SpaceConflictError(`git ${args[0]} failed in ${path}: ${result.stderr.trim().slice(0, 300)}`);
  return result.stdout;
}

export async function engineerWorktreeHead(worktree: string): Promise<string> {
  return (await git(await worktreePath(worktree), ["rev-parse", "HEAD"])).trim();
}
/** The committed change the queue would get: HEAD against its merge base with dev (uncommitted edits are not reviewed). */
export async function readEngineerDiff(worktree: string): Promise<{ commit: string; diff: string }> {
  const path = await worktreePath(worktree);
  const commit = (await git(path, ["rev-parse", "HEAD"])).trim();
  const base = (await git(path, ["merge-base", "HEAD", "origin/dev"])).trim();
  const diff = await git(path, ["diff", base, commit], 60_000);
  if (!diff.trim()) throw new SpaceConflictError(`${worktree} has no committed change against dev to review.`);
  return { commit, diff };
}
