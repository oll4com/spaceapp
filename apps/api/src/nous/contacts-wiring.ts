import type { FastifyInstance, FastifyRequest } from "fastify";
import type { z } from "zod";
import { InMemoryNousContactsRepository, PostgresNousContactsRepository } from "@space/db";
import { createNousContacts, type NousContacts, type NousContactsDeps } from "./contacts.js";
import { registerNousContactRoutes } from "./contacts-routes.js";

// Nous › Contacts (plan clipboard:D-VJNPQKyV41) outside the Nous composition root: its repository, routes and the instance job
// "nous-contacts-sync" (stable only by default; dev reads on demand when the tab or Nous asks).
export function wireNousContacts(app: FastifyInstance, deps: {
  databaseUrl: string | null; job: boolean | undefined; mail: NousContactsDeps["mail"] | undefined; programs: NousContactsDeps["programs"];
  routeOptions: Record<string, unknown>; owner(request: FastifyRequest): Promise<string>; assertPerson(request: FastifyRequest): void;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
}): NousContacts {
  const repository = deps.databaseUrl ? PostgresNousContactsRepository.fromConnectionString(deps.databaseUrl) : new InMemoryNousContactsRepository();
  const warn = (error: unknown, message: string) => app.log.warn({ err: error }, message);
  const contacts = createNousContacts({ repository, mail: deps.mail, programs: deps.programs, warn });
  registerNousContactRoutes(app, { contacts, routeOptions: deps.routeOptions, owner: deps.owner, assertPerson: deps.assertPerson, parseQuery: deps.parseQuery });
  let timer: ReturnType<typeof setInterval> | null = null;
  let ticking: Promise<void> | null = null;
  let closing = false;
  app.addHook("onReady", async () => {
    if (!deps.job) return;
    // A tick still running when the next one is due is left to finish; nothing new starts once the server closes.
    (timer = setInterval(() => {
      if (closing || ticking) return;
      ticking = contacts.tick().catch((error) => warn(error, "Contacts sync failed.")).finally(() => { ticking = null; });
    }, 60_000)).unref?.();
  });
  app.addHook("onClose", async () => {
    closing = true;
    if (timer) clearInterval(timer);
    await Promise.race([contacts.close(), new Promise((resolve) => setTimeout(resolve, 5_000).unref?.())]);
    await repository.dispose();
  });
  return contacts;
}
