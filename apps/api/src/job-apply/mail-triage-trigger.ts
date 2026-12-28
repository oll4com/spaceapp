import type { FastifyInstance } from "fastify";

/** Mails that arrive together share a pass, and Gmail's search finds a mail some seconds after its history shows it. */
export const NEW_MAIL_TRIAGE_DELAY_MS = 20_000;

/**
 * Job Copilot mail triage, started by new mail in the owner's Mail Copilot pane and by nothing else (operator 23/12: a trigger, no
 * 15-minute timer; stable only, as a dev copy would act on real Gmail). One pass at a time; mail that arrives during one gets its own.
 */
export function createMailTriageTrigger(app: Pick<FastifyInstance, "addHook" | "log">, input: { enabled: boolean; triage(owner: string): Promise<unknown> }): (owner: string) => void {
  const waiting = new Map<string, NodeJS.Timeout>();
  let last: Promise<unknown> = Promise.resolve();
  app.addHook("onClose", async () => { for (const timer of waiting.values()) clearTimeout(timer); });
  return (owner) => {
    if (!input.enabled || waiting.has(owner)) return;
    const timer = setTimeout(() => {
      waiting.delete(owner);
      last = last.then(() => input.triage(owner)).catch((error) => app.log.warn({ err: error, owner }, "Job Copilot mail triage failed for an owner"));
    }, NEW_MAIL_TRIAGE_DELAY_MS);
    timer.unref();
    waiting.set(owner, timer);
  };
}
