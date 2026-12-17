import type { FastifyRequest } from 'fastify';
import type { GatewayApiKeyRecord, GatewayRepository } from '@space/db';
import type { StickyStore } from '../../accounts/sticky-store.js';
import { hashGatewayApiKey, readPresentedApiKey } from '../../api-keys.js';
import { detectClient } from '../../client-detect.js';
import { hashKey, header } from '../../proxy-util.js';
import { isLoopback } from '../../lan-access.js';
import { sameToken } from '../../admin/codex-sign-in.js';

export const MANAGED_CODEX_CATALOG = '/__space-gateway/admin/codex/pane-models';
export function isManagedProfile(key: GatewayApiKeyRecord, now: number) {
  return key.name === 'Codex CLI' && key.isActive && (!key.expiresAt || Date.parse(key.expiresAt) > now) && !key.accountScopeEnabled && !key.allowedProviders?.length;
}
// The admin catalog can read native metadata as this profile, never send prompts or obtain the profile key.
export function trustedCatalogRead(request: FastifyRequest, token: string | null) {
  const path = request.url.split('?')[0];
  return request.method === 'GET' && (path === '/v1/models' || path === '/pools/azure/v1/models') &&
    (request.query as {space_pilot_catalog?:string}).space_pilot_catalog === '1' && request.headers['x-space-codex-catalog'] === '1' &&
    isLoopback(request.socket.remoteAddress) && sameToken(header(request,'x-space-internal-token'),token);
}
export type ManagedCodex = ReturnType<typeof managedCodex>;
export function managedCodex(repository: Pick<GatewayRepository,'findApiKeyByHash'>, azure: Pick<StickyStore,'get'|'set'>,
  native: {threads: Pick<StickyStore,'get'>; continuations: Pick<StickyStore,'get'>}, clientVersion: () => string) {
  return {azure, clientVersion, async identify(request: FastifyRequest) {
    if (request.headers['anthropic-version'] || request.headers.upgrade || request.headers['x-space-gateway-account'] || detectClient(request.headers) !== 'Codex CLI' ||
      !/^pane:[A-Za-z0-9_-]+$/.test(String(request.headers['x-space-project'] ?? ''))) return;
    const raw = readPresentedApiKey(request.headers);
    const key = raw && await repository.findApiKeyByHash(hashGatewayApiKey(raw));
    if (!key || !isManagedProfile(key,Date.now())) return;
    const body = request.body as Record<string,unknown> | undefined;
    const thread = header(request,'session_id') || header(request,'x-codex-session-id') || (typeof body?.prompt_cache_key === 'string' ? body.prompt_cache_key : '');
    const hash = thread ? hashKey(JSON.stringify(['space-managed-codex',key.id,request.headers['x-space-project'],thread])) : null;
    return {hash, async nativeOwns() {
      if (typeof body?.previous_response_id === 'string') return Boolean(await native.continuations.get(hashKey(`codex-response:${body.previous_response_id}`)));
      const sticky = typeof body?.prompt_cache_key === 'string' ? body.prompt_cache_key : thread;
      return Boolean(sticky && await native.threads.get(hashKey(`codex:${sticky}`)));
    }};
  }};
}
export function managedAzureThread(request: FastifyRequest, token: string | null | undefined) {
  const hash = header(request,'x-space-codex-thread');
  return hash && /^[0-9a-f]{64}$/.test(hash) && isLoopback(request.socket.remoteAddress) &&
    sameToken(header(request,'x-space-internal-token'), token ?? null) ? hash : undefined;
}
