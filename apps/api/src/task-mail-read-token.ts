import { createHmac, timingSafeEqual } from "node:crypto";
import type { TaskWebhookAuth } from "@space/runtime";

// A trigger check's mail token (space-task trigger, scripts/space-task-triggers.mjs): it reads the owner's mail through the Mail Copilot's
// read routes and nothing else. Stateless: an HMAC of the task and its current webhook token hash, so the task's end (done, deleted)
// or a new trigger (new webhook token) revokes it, and no table holds it.
const prefix = "spt_mr.";

const sign = (secret: string, taskId: string, webhookTokenHash: string) =>
  createHmac("sha256", `task-mail-read:${secret}`).update(`${taskId}\n${webhookTokenHash}`).digest("base64url");

export const isTaskMailReadToken = (token: string) => token.startsWith(prefix);

export function issueTaskMailReadToken(secret: string, taskId: string, webhookTokenHash: string): string {
  return `${prefix}${taskId}.${sign(secret, taskId, webhookTokenHash)}`;
}

/** The task id a token names (to look up its webhook auth), or null for a malformed one. */
export function taskIdOfMailReadToken(token: string): string | null {
  return /^spt_mr\.(task:[A-Za-z0-9_-]{1,80})\.[A-Za-z0-9_-]{43}$/.exec(token)?.[1] ?? null;
}

/** The owner the token reads mail for, or null: wrong signature, or the task is no longer an open BEARER-webhook task. */
export function taskMailReadOwner(secret: string, token: string, auth: TaskWebhookAuth | null): string | null {
  const taskId = taskIdOfMailReadToken(token);
  if (!taskId || !auth?.tokenHash || auth.signing !== "BEARER") return null;
  const expected = Buffer.from(issueTaskMailReadToken(secret, taskId, auth.tokenHash));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given) ? auth.ownerUserId : null;
}
