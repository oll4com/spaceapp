import { realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import {
  ENGINEER_REVIEW_FAMILIES, REVIEW_PROMPT_MAX_BYTES, SPACE_AGENT_HOME, SPACE_INSTALL_ROOT, engineerReviewOutcome, engineerReviewVerdictSchema,
  type EngineerEvidence, type EngineerProject, type EngineerReview, type EngineerReviewEntry, type EngineerReviewFamily, type EngineerReviewVerdict
} from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";
import { ProviderFailure } from "../asteroids-arena/providers.js";
import { loadArenaModelCatalog } from "../benchmark-routes.js";
import type { CouncilServiceDeps } from "../council/service.js";
import { execGit, WORKTREES_ROOT } from "../worktrees/worktree-service.js";

// Plan clipboard:wjbcnXYbOZBZ step 2: the worker (Opus) builds; one model of each family judges the committed diff independently and in parallel.
// A family without a valid verdict stays missing: no substitute model, no smaller panel.
// Gemini is Hydrogen (operator 22/12): Neon needs a paid account with room.
/** Used only for a family the live catalog does not list. */
export const ENGINEER_REVIEW_MODELS: Readonly<Record<EngineerReviewFamily, string>> = {
  CLAUDE: "claude/claude-opus-5-5", CODEX: "codex/gpt-6-astra", GEMINI: "antigravity/gemini-4-hydrogen-high"
};
/** Claude and GPT follow Space Gateway's catalog (operator 23/12): the newest Opus and the strongest GPT, which it lists first. */
export async function engineerReviewModels(catalog: () => Promise<{ models: Array<{ id: string }> }> = loadArenaModelCatalog): Promise<typeof ENGINEER_REVIEW_MODELS> {
  const { models } = await catalog();
  const first = (prefix: string) => models.find((model) => model.id.startsWith(prefix))?.id;
  return { ...ENGINEER_REVIEW_MODELS, CLAUDE: first("claude/claude-opus-") ?? ENGINEER_REVIEW_MODELS.CLAUDE, CODEX: first("codex/") ?? ENGINEER_REVIEW_MODELS.CODEX };
}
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

// The CLI agent-review bound: a larger diff fails as too_large, not "error".
export const ENGINEER_REVIEW_PROMPT_MAX_BYTES = REVIEW_PROMPT_MAX_BYTES;

export async function runEngineerReviewPanel(input: { project: Pick<EngineerProject, "id" | "title" | "brief">; commit: string; diff: string; models: typeof ENGINEER_REVIEW_MODELS; call: EngineerModelCaller; signal: AbortSignal }): Promise<EngineerReview> {
  const prompt = engineerReviewPrompt(input.project, input.diff);
  const reviews = await Promise.all(ENGINEER_REVIEW_FAMILIES.map(async (family): Promise<EngineerReviewEntry> => {
    const model = input.models[family];
    if (Buffer.byteLength(prompt) > ENGINEER_REVIEW_PROMPT_MAX_BYTES) return { family, model, verdict: null, failure: "too_large" };
    try {
      const verdict = parseEngineerVerdict(await input.call({ modelId: model, prompt, role: "member", signal: input.signal, runId: `engineer-review:${input.project.id}:${family}` }));
      return { family, model, verdict, failure: verdict ? null : "invalid_answer" };
    } catch (error) {
      return { family, model, verdict: null, failure: `${error instanceof ProviderFailure ? error.kind : "error"}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300) };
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

// Other repos (nous-app, spaceapp-android) keep their worktrees under agent-workspace/active.
export const ENGINEER_OTHER_WORKTREES_ROOT = join(SPACE_AGENT_HOME, "agent-workspace", "active");
export interface EngineerWorktreeRoots { space: string; other: string }
const DEFAULT_ROOTS: EngineerWorktreeRoots = { space: WORKTREES_ROOT, other: ENGINEER_OTHER_WORKTREES_ROOT };
/** A worker's git worktree top level under one of the roots after realpath, so a symlink cannot escape (the path comes from the pane). */
export async function engineerWorktreePath(worktree: string, roots: EngineerWorktreeRoots = DEFAULT_ROOTS): Promise<{ path: string; space: boolean }> {
  const path = await realpath(worktree).catch(() => null);
  for (const [name, root] of Object.entries(roots)) {
    const base = await realpath(root).catch(() => null);
    if (!path || !base || !path.startsWith(base + sep)) continue;
    const top = await execGit(path, ["rev-parse", "--show-toplevel"]);
    if (top.code === 0 && top.stdout.trim() === path) return { path, space: name === "space" };
    throw new SpaceConflictError(`${worktree} is not the top level of a git worktree${top.code ? `: ${top.stderr.trim().slice(0, 300)}` : "."}`);
  }
  throw new SpaceConflictError(`${worktree} is not a worktree under ${roots.space} or ${roots.other}.`);
}
async function git(path: string, args: string[], timeoutMs?: number): Promise<string> {
  const result = await execGit(path, args, timeoutMs);
  if (result.code !== 0) throw new SpaceConflictError(`git ${args[0]} failed in ${path}: ${result.stderr.trim().slice(0, 300)}`);
  return result.stdout;
}

export async function engineerWorktreeHead(worktree: string): Promise<string> {
  return (await git((await engineerWorktreePath(worktree)).path, ["rev-parse", "HEAD"])).trim();
}
/** The committed change the queue would get: HEAD against its merge base with the base ref (uncommitted edits are not reviewed). */
export async function readEngineerDiff(worktree: string, base: string | undefined, roots: EngineerWorktreeRoots = DEFAULT_ROOTS, devRepo = `${SPACE_INSTALL_ROOT}-dev`): Promise<{ commit: string; diff: string; baseCommit: string }> {
  const { path, space } = await engineerWorktreePath(worktree, roots);
  // A SpaceApp worktree only ships to dev; another repo has no shared default, so its worker names the base.
  if (space && (base ?? "origin/dev") !== "origin/dev") throw new SpaceConflictError(`${worktree} is a SpaceApp worktree: its review base is origin/dev, not ${base}.`);
  if (!space && !base) throw new SpaceConflictError(`${worktree} is outside the SpaceApp worktrees: pass its base (e.g. origin/rel/nous-<previous>).`);
  // SpaceApp: dev's live clone HEAD (only the queue moves it; the gate checks against it too), not a worktree ref a worker can move or that goes stale.
  // Elsewhere refs/remotes/ explicitly: a local tag or branch named origin/... must not stand in for the remote ref.
  const ref = space ? (await git(devRepo, ["rev-parse", "HEAD"], 10_000)).trim() : `refs/remotes/${base}`;
  if ((await execGit(path, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`])).code !== 0) throw new SpaceConflictError(space ? `Dev's live HEAD ${ref.slice(0, 12)} is not in ${worktree}'s repo yet; retry after the dev queue lands it.` : `Base ${base} does not exist in ${worktree}; fetch it first.`);
  const commit = (await git(path, ["rev-parse", "HEAD"])).trim();
  const mergeBase = (await git(path, ["merge-base", commit, ref])).trim();
  // The repo's own config could name an external diff or textconv command; the API never runs it.
  const diff = await git(path, ["diff", "--no-ext-diff", "--no-textconv", mergeBase, commit], 60_000);
  if (!diff.trim()) throw new SpaceConflictError(`${worktree} has no committed change against ${space ? "dev" : base} to review.`);
  return { commit, diff, baseCommit: mergeBase };
}
/** The queue gate: a SpaceApp review's merge-base must be in dev's live clone (only the queue moves it); a worker-made commit is not. Other repos have no target the API can trust yet, so a person answers their gate. Any git failure (no dev clone, a dev rollback) also holds the ticket for a person: fail closed. */
export async function engineerBaseOnTarget(worktree: string, baseCommit: string, roots: EngineerWorktreeRoots = DEFAULT_ROOTS, devRepo = `${SPACE_INSTALL_ROOT}-dev`): Promise<boolean> {
  if (!/^[0-9a-f]{40}$/.test(baseCommit) || !(await engineerWorktreePath(worktree, roots).catch(() => null))?.space) return false;
  return (await execGit(devRepo, ["merge-base", "--is-ancestor", baseCommit, "HEAD"], 10_000)).code === 0;
}
