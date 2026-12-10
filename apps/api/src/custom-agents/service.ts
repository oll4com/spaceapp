import { makeSpaceId, SpaceConflictError, SpaceNotFoundError } from "@space/runtime";
import { EMPTY_SPEC, type CustomAgent, type CustomAgentRepository } from "./repository.js";
import { customAgentSpecSchema, generatorSystemPrompt, parseGeneratorAnswer, sanitizeSpec, type CustomAgentCatalog } from "./spec.js";

export interface CustomAgentServiceOptions {
  repository: CustomAgentRepository;
  catalog(): Promise<CustomAgentCatalog>;
  /** One model call through Space Gateway (gateway-fallback): the system and user messages in, the answer's content out. */
  ask(system: string, user: string): Promise<unknown>;
}
export type CustomAgentService = ReturnType<typeof createCustomAgentService>;

/**
 * An agent from one prompt (plan clipboard:ProxdWUf5jYV step 5), like an App Studio brief: the prompt → the generator's questions
 * (answered into the prompt) → a spec the operator reviews → approval. Only an approved agent opens a pane.
 */
export function createCustomAgentService(options: CustomAgentServiceOptions) {
  const { repository } = options;
  const must = async (owner: string, id: string) => {
    const agent = await repository.get(owner, id);
    if (!agent) throw new SpaceNotFoundError(`Custom agent ${id} was not found.`);
    return agent;
  };
  async function generate(owner: string, id: string, prompt: string): Promise<CustomAgent> {
    const catalog = await options.catalog();
    const answer = parseGeneratorAnswer(await options.ask(generatorSystemPrompt(catalog), prompt));
    return repository.save("questions" in answer
      ? { id, ownerUserId: owner, prompt, status: "QUESTIONS", questions: answer.questions, spec: EMPTY_SPEC }
      : { id, ownerUserId: owner, prompt, status: "DRAFT", questions: [], spec: sanitizeSpec(answer.spec, catalog, false) });
  }
  return {
    list: (owner: string) => repository.list(owner),
    create: (owner: string, prompt: string) => generate(owner, makeSpaceId("cagent"), prompt),
    /** The operator's answers join the prompt and the generator runs again (a new spec needs a new approval). */
    async answer(owner: string, id: string, answers: string) {
      const agent = await must(owner, id);
      const asked = agent.questions.length ? `\n\nQuestions:\n${agent.questions.map((q) => `- ${q}`).join("\n")}` : "";
      return generate(owner, id, `${agent.prompt}${asked}\n\nOperator's answers:\n${answers}`);
    },
    /** Approves the spec, with the operator's edits when given: only here may Vault or Space Control tools, or RULES autonomy, be chosen. */
    async approve(owner: string, id: string, edited?: unknown) {
      const agent = await must(owner, id);
      if (agent.status === "QUESTIONS" && !edited) throw new SpaceConflictError("Answer the agent's questions first.");
      const spec = edited ? sanitizeSpec(customAgentSpecSchema.parse(edited), await options.catalog(), true) : agent.spec;
      return repository.save({ ...agent, status: "APPROVED", questions: [], spec });
    },
    /** Opens a pane of an approved agent: `openPane` creates it (POST /api/rooms/:id/panes); the persona reaches its CLI at session start. */
    async launch(owner: string, id: string, openPane: (runtime: string) => Promise<string>) {
      const agent = await must(owner, id);
      if (agent.status !== "APPROVED") throw new SpaceConflictError("Approve the agent before opening it.");
      const paneId = await openPane(agent.spec.runtime);
      // shortcut: the link is saved just after the pane exists; a CLI started within those milliseconds gets no persona until its next start. Pass the agent into pane creation if that bites.
      await repository.addPane(owner, id, paneId);
      return { agent: { ...agent, paneIds: [...agent.paneIds, paneId] }, paneId };
    },
    async delete(owner: string, id: string) { if (!await repository.delete(owner, id)) throw new SpaceNotFoundError(`Custom agent ${id} was not found.`); },
    /** The approved agent a pane was opened for, read when its CLI session starts. */
    async forPane(paneId: string) { const agent = await repository.byPane(paneId); return agent?.status === "APPROVED" ? agent : null; }
  };
}
