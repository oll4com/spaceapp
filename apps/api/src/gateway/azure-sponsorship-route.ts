import { readAzureCodexCapabilities } from "../codex-azure-catalog.js";
import type { FastifyInstance } from "fastify";
import { azureCreditRoom } from "@space/gateway";
import type { GatewayRepository } from "@space/db";

export function registerAzureSponsorshipRoute(app: FastifyInstance, repository: () => Pick<GatewayRepository, 'listAccounts' | 'accountDailyUsage'>) {
  // /api/internal is authenticated by the API's existing internal-token hook. It exposes no billing identity or credential.
  app.get('/api/internal/gateway/azure-codex-capabilities', async (request, reply) => {
    if (!['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(request.socket.remoteAddress ?? '')) return reply.code(403).send();
    reply.header('cache-control','no-store');
    return readAzureCodexCapabilities();
  });
  app.get('/api/internal/gateway/azure-sponsorship-room', async (request, reply) => {
    if (!['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(request.socket.remoteAddress ?? '')) return reply.code(403).send();
    const db = repository();
    const accounts = (await db.listAccounts()).filter(a => a.provider === 'AZURE_OPENAI');
    const room = await azureCreditRoom(accounts.map(a => a.id), db, Date.now());
    reply.header('cache-control','no-store');
    return [...room].map(([id, value]) => ({id,...value}));
  });
}
