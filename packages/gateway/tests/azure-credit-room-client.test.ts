import { expect, it, vi } from 'vitest';
import { azureCodexCapabilitiesClient, azureRoomClient } from '../src/azure-credit-room-client.js';
it('uses only this instance’s loopback internal API, filters the scope, and fails closed', async () => {
  const id = 'gw_account:'+ '1'.repeat(32);
  const get = vi.fn(async () => Response.json([{id, fraction:.7, resource:'a', leftUsd:12.5}, {id:'another',fraction:1,resource:null}]));
  const base = { SPACE_INSTANCE:'dev',SPACE_INTERNAL_API_TOKEN:'fixture' };
  for (const env of [base,{...base,SPACE_API_PORT:'4910'}, {SPACE_API_PORT:'4941'}]) expect((await azureRoomClient(env,get)([id])).size).toBe(0);
  expect(get).not.toHaveBeenCalled();
  expect([...(await azureRoomClient({...base,SPACE_API_PORT:'4941'},get)([id]))]).toEqual([[id,{fraction:.7,resource:'a',leftUsd:12.5}]]);
  expect(get).toHaveBeenCalledWith('http://127.0.0.1:4941/api/internal/gateway/azure-sponsorship-room',expect.objectContaining({redirect:'error',headers:{'x-space-internal-token':'fixture'}}));
  expect((await azureRoomClient({...base,SPACE_API_PORT:'4941'},async()=>new Response(null,{status:401}))([id])).size).toBe(0);
});

it('reads only model capabilities from the authenticated instance and ignores malformed observations', async () => {
  const env = {SPACE_INSTANCE:'dev',SPACE_API_PORT:'4941',SPACE_INTERNAL_API_TOKEN:'fixture'};
  const get = vi.fn(async () => Response.json([{id:'alias',model:'release',version:'v2',efforts:['low','max'],other:'ignored'},
    {id:'bad',model:'bad',efforts:['invalid level']}, {id:'not-a-list'}]));
  expect([...(await azureCodexCapabilitiesClient(env,get)())]).toEqual([['alias',{model:'release',version:'v2',efforts:['low','max']}] ]);
  expect(get).toHaveBeenCalledWith('http://127.0.0.1:4941/api/internal/gateway/azure-codex-capabilities',expect.objectContaining({redirect:'error',headers:{'x-space-internal-token':'fixture'}}));
});
