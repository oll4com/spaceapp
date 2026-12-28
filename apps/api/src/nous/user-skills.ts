import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { NousNote } from "@space/db";
import { parseQuery } from "../route-parsing.js";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

/**
 * The user's skills (plan clipboard:lIJvTm_bz0ck step Δ5): how Nous did a task that worked, kept as a `skills-<name>` note in SKILL.md form.
 * No recall of their own: every note is ranked against the turn's text (rankByWords in digest.ts), so a skill about the ask comes whole.
 */
export const isSkillNote = (key: string) => key.startsWith("skills-");

export function renderSkill(skill: { name: string; description: string; steps: string[] }): string {
  return ["---", `name: ${skill.name}`, `description: ${skill.description.replace(/\s+/g, " ").trim()}`, "---",
    `Your skill, saved after it worked: when ${skill.description.trim()}, follow these steps (adapt them; save the skill again if they change).`,
    ...skill.steps.map((step, index) => `${index + 1}. ${step.replace(/\s+/g, " ").trim()}`)].join("\n");
}

export function userSkillHandlers(deps: Pick<NousToolDeps, "setNote" | "listNotes">) {
  return {
    async space_skill_save(args: z.infer<(typeof schemas)["space_skill_save"]>, ctx: NousToolContext): Promise<NousToolOutcome> {
      const key = `skills-${args.name}`;
      const known = (await deps.listNotes?.(ctx.owner) ?? []).some((note) => note.key === key);
      await deps.setNote(ctx.owner, key, renderSkill(args));
      return { ok: true, display: `${known ? "Updated" : "Learned"} the skill ${args.name}`,
        result: `${known ? "Replaced" : "Saved"} ${key}. It comes whole under "Your notes" when a turn is about it; space_notes {"key": "${key}"} reads it.` };
    }
  };
}

const skillParams = z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,52}$/) });

/** shortcut: only the kinds a key names as the user's (skills, saved operator messages); a free-form note needs a stored owner kind before it can show. */
const isUserMemory = (key: string) => isSkillNote(key) || key.startsWith("operator-message-");

/** Δ6: the phone's "I learned something" card deletes a skill (keep needs nothing; a correction goes to Nous, who saves it again). */
export function registerUserSkillRoutes(app: FastifyInstance, deps: { routeOptions: Record<string, unknown>; owner(request: FastifyRequest): Promise<string>;
  setNote(owner: string, key: string, text: null): Promise<void>; listNotes(owner: string): Promise<NousNote[]> }): void {
  app.get("/api/nous/memory", deps.routeOptions, async (request) =>
    ({ entries: (await deps.listNotes(await deps.owner(request))).filter((note) => isUserMemory(note.key)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }));
  app.delete("/api/nous/skills/:name", deps.routeOptions, async (request, reply) => {
    const { name } = parseQuery(skillParams, request.params);
    await deps.setNote(await deps.owner(request), `skills-${name}`, null);
    return reply.code(204).send();
  });
}
