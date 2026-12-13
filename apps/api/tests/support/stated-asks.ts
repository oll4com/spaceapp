import type { FastifyInstance } from "fastify";

/** What an ask through a copilot's route states (stage 6, operator 12/12): what it is about and why it needs the operator. Synthetic. */
export const STATED = { about: "The synthetic order 114 of the test shop", why: "Only you know which answer you want on it" };

/**
 * These suites test other rules through the copilots' ask routes: their asks state STATED unless a test names `about` itself
 * (`about: undefined` asks with none, for the refusal's own test).
 */
export function statedByDefault<T extends FastifyInstance>(app: T): T {
  const inject = app.inject.bind(app) as (options: unknown) => unknown;
  app.inject = ((options: { method?: string; url?: string; payload?: unknown }) => {
    const payload = options?.payload;
    const asks = options?.method === "POST" && payload && typeof payload === "object" && !("about" in payload)
      && (/\/(?:question|ask)$/.test(options.url ?? "") || "ask" in payload);
    return inject(asks ? { ...options, payload: { ...STATED, ...payload } } : options);
  }) as T["inject"];
  return app;
}
