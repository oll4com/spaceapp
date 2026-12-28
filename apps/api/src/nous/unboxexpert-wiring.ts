import type { FastifyInstance, FastifyRequest } from "fastify";
import type { NousGoal } from "@space/contracts";
import type { NousRepository } from "@space/db";
import type { NousWiringOptions } from "./wiring-options.js";
import type { NousRequests } from "./requests.js";
import { allNotifications } from "./pane-notices.js";
import { createExampleStore, registerExampleStoreRoute } from "./examplestore.js";

export function wireExampleStore(app: FastifyInstance, options: NousWiringOptions, repository: NousRepository,
  goals: { get(owner: string, id: string): Promise<NousGoal | null> }, requests: NousRequests,
  owner: (request: FastifyRequest) => Promise<string>) {
  const service = createExampleStore({
    store: options.store, goal: (account, id) => goals.get(account, id),
    decisions: (account) => repository.listDecisions(account, { statuses: ["OPEN"] }),
    notifications: (account) => allNotifications(options.notifications.list, account, { status: "WAITING" }),
    // One read of the whole list: each page() derives every request again (39 derives, 5-10 s, 22/12).
    requests: (account) => requests.since(account, ""),
    ...(options.copilots.monitoring ? { monitoring: options.copilots.monitoring } : {}),
    ...(options.copilots.mailCampaigns ? { campaigns: options.copilots.mailCampaigns } : {}),
    publicDistribution: options.config.publicDistribution === true
  });
  registerExampleStoreRoute(app, service, { routeOptions: options.routeOptions, owner });
  return service;
}
