import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  nousContactAddressCreateSchema, nousContactAddressPatchSchema, nousContactCompanyCreateSchema, nousContactCompanyPatchSchema, nousContactDomainAddSchema,
  nousContactMergeSchema, nousContactMessagesQuerySchema, nousContactsQuerySchema
} from "@space/contracts";
import type { NousContacts } from "./contacts.js";

// Nous › Contacts (plan clipboard:D-VJNPQKyV41): the tab reads companies, addresses and the mail exchanged; a person (never a proof,
// broker or automation session) pins, notes, merges or adds by hand. Nothing here writes to a mailbox.
const idParams = z.object({ id: z.string().min(1).max(80) }).strict();

export function registerNousContactRoutes(app: FastifyInstance, deps: {
  contacts: NousContacts; routeOptions: Record<string, unknown>; owner(request: FastifyRequest): Promise<string>; assertPerson(request: FastifyRequest): void;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
}): void {
  const { contacts } = deps;
  const person = async (request: FastifyRequest) => {
    const owner = await deps.owner(request);
    deps.assertPerson(request);
    return owner;
  };
  app.get("/api/nous/contacts", deps.routeOptions, async (request) => {
    const query = deps.parseQuery(nousContactsQuerySchema, request.query);
    return contacts.list(await deps.owner(request), query);
  });
  app.get("/api/nous/contacts/companies/:id", deps.routeOptions, async (request) => {
    const { id } = deps.parseQuery(idParams, request.params);
    return contacts.company(await deps.owner(request), id);
  });
  app.get("/api/nous/contacts/messages", deps.routeOptions, async (request) => {
    const { address, before } = deps.parseQuery(nousContactMessagesQuerySchema, request.query);
    return contacts.messages(await deps.owner(request), address, before);
  });
  app.post("/api/nous/contacts/sync", deps.routeOptions, async (request) => {
    const owner = await deps.owner(request);
    void contacts.sync(owner);
    return { sync: await contacts.syncStatus(owner) };
  });
  app.post("/api/nous/contacts/companies", deps.routeOptions, async (request) => {
    const owner = await person(request);
    return { company: await contacts.createCompany(owner, deps.parseQuery(nousContactCompanyCreateSchema, request.body)) };
  });
  app.patch("/api/nous/contacts/companies/:id", deps.routeOptions, async (request) => {
    const owner = await person(request);
    const { id } = deps.parseQuery(idParams, request.params);
    return { company: await contacts.patchCompany(owner, id, deps.parseQuery(nousContactCompanyPatchSchema, request.body)) };
  });
  app.post("/api/nous/contacts/companies/:id/domains", deps.routeOptions, async (request) => {
    const owner = await person(request);
    const { id } = deps.parseQuery(idParams, request.params);
    return { company: await contacts.addDomain(owner, id, deps.parseQuery(nousContactDomainAddSchema, request.body).domain) };
  });
  app.post("/api/nous/contacts/companies/:id/merge", deps.routeOptions, async (request) => {
    const owner = await person(request);
    const { id } = deps.parseQuery(idParams, request.params);
    return { company: await contacts.merge(owner, id, deps.parseQuery(nousContactMergeSchema, request.body).from) };
  });
  app.post("/api/nous/contacts/addresses", deps.routeOptions, async (request) => {
    const owner = await person(request);
    return { address: await contacts.addAddress(owner, deps.parseQuery(nousContactAddressCreateSchema, request.body)) };
  });
  app.patch("/api/nous/contacts/addresses", deps.routeOptions, async (request) => {
    const owner = await person(request);
    return { address: await contacts.patchAddress(owner, deps.parseQuery(nousContactAddressPatchSchema, request.body)) };
  });
}
