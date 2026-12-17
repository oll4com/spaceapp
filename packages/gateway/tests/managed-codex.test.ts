import Fastify from 'fastify';
import { expect,it,vi } from 'vitest';
import { GATEWAY_DEFAULT_PROVIDER_ORDER } from '@space/contracts';
import type { GatewaySettings } from '@space/contracts';
import type { GatewayApiKeyRecord } from '@space/db';
import { managedCodex } from '../src/providers/space/managed-codex.js';
import { registerSpacePoolRoutes } from '../src/providers/space/space-pool.js';

it('routes the existing tagged Codex HTTP profile, but not unrelated native clients, recursive hops, foreign histories or the legacy Azure profile', async () => {
  const app = Fastify(), model = 'example-deployed', headers = {authorization:'Bearer test-key','x-client':'Codex CLI','x-space-project':'pane:test','session_id':'thread'};
  const calls: string[] = []; let owned = false, nativeOwned = false;
  const lookup = vi.fn(async () => ({id:'test',name:'Codex CLI',isActive:true,allowedProviders:[],accountScopeEnabled:false}) as GatewayApiKeyRecord);
  const managed = managedCodex({findApiKeyByHash:lookup},{get:async()=>owned?'account':undefined,set:()=>{}},
    {threads:{get:async()=>nativeOwned?'native':undefined},continuations:{get:async()=>undefined}},()=> '0.42');
  app.post('/v1/responses',async()=>({native:true})); app.get('/v1/models',async()=>({native:true}));
  app.post('/pools/azure/v1/responses',async()=>({legacy:true}));
  registerSpacePoolRoutes(app,{selfBaseUrl:'http://127.0.0.1:4920',internalToken:'internal',managedCodex:managed,settings:async()=>({disabledModels:["gpt-4.1"],providerOrder:GATEWAY_DEFAULT_PROVIDER_ORDER.map(r=>({...r,enabled:true}))}) as GatewaySettings,
    fetchImpl:async(url,init)=>{const path = new URL(String(url)); calls.push(path.pathname);
      if (path.pathname.endsWith('/models')) {const ids=path.pathname==='/v1/models'?[]:[model];return Response.json(path.searchParams.has('client_version')?{models:ids.map(slug=>({slug}))}:{data:ids.map(id=>({id}))});}
      expect(new Headers(init?.headers).get('x-space-codex-thread')).toMatch(/^[0-9a-f]{64}$/); return Response.json({status:'completed'});}});
  try {
    const req = (extra={}, url='/v1/responses', h=headers) => app.inject({method:'POST',url,headers:h,payload:{model,input:'hello',...extra}});
    expect((await req({model:'gpt-4.1'})).statusCode).toBe(403);
    expect(calls).toEqual([]);
    expect((await req()).headers['x-space-route']).toBe('AZURE_OPENAI');
    expect((await app.inject({url:'/v1/models?client_version=0.42',headers})).json().models).toEqual([{slug:model}]);
    expect((await app.inject({url:'/__space-gateway/admin/codex/pane-models'})).statusCode).toBe(403);
    expect((await app.inject({url:'/__space-gateway/admin/codex/pane-models',headers:{'x-space-internal-token':'internal'}})).json().models).toEqual([{slug:model}]);
    const count=calls.length;
    expect((await req({previous_response_id:'private'})).statusCode).toBe(409); expect(calls).toHaveLength(count);
    nativeOwned=true; expect((await req({input:[{type:'reasoning',encrypted_content:'opaque'}]})).json()).toEqual({native:true});
    owned=true; expect((await req({previous_response_id:'private'})).headers['x-space-route']).toBe('AZURE_OPENAI');
    expect((await req({},'/v1/responses?space_exact=1')).json()).toEqual({native:true});
    expect((await req({},'/v1/responses',{...headers,'x-space-project':'project'})).json()).toEqual({native:true});
    expect((await req({},'/pools/azure/v1/responses')).json()).toEqual({legacy:true});
  } finally {await app.close();}
});

it('internal catalog auth is loopback GET-only, strips the credential and observes current key activation',async()=>{
  const {InMemoryGatewayRepository} = await import('@space/db');
  const {createGatewayServer} = await import('../src/server.js');
  const {generateGatewayApiKey} = await import('../src/api-keys.js');
  const repository = new InMemoryGatewayRepository(), {keyHash,keyPrefix}=generateGatewayApiKey(), id=`gw_key:${'b'.repeat(32)}`;
  await repository.createApiKey({keyId:id,name:'Codex CLI',keyHash,keyPrefix,trafficClass:'INTERACTIVE',allowedModels:['account-model'],
    enforcedModel:null,allowedReasoningEfforts:[],enforcedReasoningEffort:null,accountIds:[],compressionOverride:null,limits:[],expiresAt:null,createdBy:null});
  const {app} = createGatewayServer({repository,version:'test',internalToken:'internal',credentialKeyPresent:()=>true,routes:(app,helpers)=>{
    app.get('/v1/models',async(req,reply)=>await helpers.authenticate(req,reply)?{ids:req.gatewayApiKey!.allowedModels,redacted:req.headers['x-space-internal-token']===undefined}:reply);
    app.post('/v1/responses',async(req,reply)=>await helpers.authenticate(req,reply)?{executed:true}:reply);
  }});
  const url='/v1/models?space_pilot_catalog=1',headers={'x-space-internal-token':'internal','x-space-codex-catalog':'1'};
  try{
    expect((await app.inject({url,headers})).json()).toEqual({ids:['account-model'],redacted:true});
    expect((await app.inject({url:'/v1/models',headers})).statusCode).toBe(401);
    expect((await app.inject({url,headers:{...headers,'x-space-internal-token':'incorrect'}})).statusCode).toBe(401);
    expect((await app.inject({url,headers,remoteAddress:'192.0.2.1'})).statusCode).not.toBe(200);
    expect((await app.inject({method:'POST',url:'/v1/responses?space_pilot_catalog=1',headers,payload:{model:'account-model'}})).statusCode).toBe(401);
    await repository.updateApiKey(id,{isActive:false});expect((await app.inject({url,headers})).statusCode).toBe(503);
  }finally{await app.close();}
});

// 16/12: a Codex turn streams for seconds through the managed preHandler, and a client that leaves mid-answer used
// to leave reply.sent false; Fastify then answered the already-started reply, its fallback error handler wrote the
// headers a second time, and the unhandled ERR_HTTP_HEADERS_SENT restarted space-gateway every 60 s. One answer, or
// one closed socket, must never cost the worker.
it('a client that leaves mid-stream closes that reply instead of taking the gateway down', async () => {
  const app = Fastify(), model = 'example-deployed', headers = {authorization:'Bearer test-key','x-client':'Codex CLI','x-space-project':'pane:test','session_id':'thread'};
  const lookup = vi.fn(async () => ({id:'test',name:'Codex CLI',isActive:true,allowedProviders:[],accountScopeEnabled:false}) as GatewayApiKeyRecord);
  const managed = managedCodex({findApiKeyByHash:lookup},{get:async()=>undefined,set:()=>{}},
    {threads:{get:async()=>undefined},continuations:{get:async()=>undefined}},()=> '0.42');
  app.post('/v1/responses',async()=>({native:true}));
  app.get('/health',async()=>({status:'ok'}));
  registerSpacePoolRoutes(app,{selfBaseUrl:'http://127.0.0.1:4920',internalToken:'internal',managedCodex:managed,settings:async()=>({disabledModels:["gpt-4.1"],providerOrder:GATEWAY_DEFAULT_PROVIDER_ORDER.map(r=>({...r,enabled:true}))}) as GatewaySettings,
    fetchImpl:(async(url: string)=>{const path = new URL(String(url));
      if (path.pathname.endsWith('/models')) return Response.json({data:path.pathname==='/v1/models'?[]:[{id:model}]});
      // One event, then still open: exactly a turn the client abandons between tokens.
      let timer: ReturnType<typeof setInterval> | undefined;
      const events = new ReadableStream({start(controller){const encoder=new TextEncoder();
        controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"hi"}\n\n'));
        timer=setInterval(()=>controller.enqueue(encoder.encode(': keepalive\n\n')),25);},cancel(){if(timer)clearInterval(timer);}});
      return new Response(events,{headers:{'content-type':'text/event-stream'}});}) as typeof fetch});
  await app.listen({port:0,host:'127.0.0.1'});
  const {port}=app.server.address() as {port:number};
  try {
    const abort = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/v1/responses`,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({model,input:'hello',stream:true}),signal:abort.signal});
    expect((await res.body!.getReader().read()).value).toBeInstanceOf(Uint8Array);
    abort.abort();
    await new Promise((done)=>setTimeout(done,300));
    // The worker is still serving, not unwound by an error handler retry.
    expect((await app.inject({url:'/health'})).statusCode).toBe(200);
  } finally {await app.close();}
});
