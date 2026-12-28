import { expect, it } from 'vitest';
import { InMemorySpaceStore } from '@space/runtime';
import { createApp } from '../src/app.js';
import { getApiConfig } from '../src/config.js';

it('gives only the authenticated loopback worker access to sponsorship decisions', async () => {
  const config = getApiConfig({}), token = 'test-internal';
  const app = await createApp({store:new InMemorySpaceStore(),config:{...config,internalApiToken:token,instanceJobs:{...config.instanceJobs,"gateway-priority-panes":false}},auth:{sessionSecret:'test-gateway-room',devLogin:false,secureCookies:false}});
  try {
    const url='/api/internal/gateway/azure-sponsorship-room', headers={'x-space-internal-token':token};
    expect((await app.inject({url})).statusCode).toBe(401);
    expect((await app.inject({url,headers,remoteAddress:'192.0.2.2'})).statusCode).not.toBe(200);
    const local = await app.inject({url,headers,remoteAddress:'127.0.0.1'});
    const capabilities = '/api/internal/gateway/azure-codex-capabilities';
    expect((await app.inject({url:capabilities})).statusCode).toBe(401);
    expect((await app.inject({url:capabilities,headers,remoteAddress:'192.0.2.2'})).statusCode).not.toBe(200);
    const probed = await app.inject({url:capabilities,headers,remoteAddress:'127.0.0.1'});
    expect(probed.statusCode).toBe(200); expect(Array.isArray(probed.json())).toBe(true);
    expect(local.statusCode).toBe(200); expect(local.json()).toEqual([]); expect(local.headers['cache-control']).toBe('no-store');
  } finally { await app.close(); }
});
