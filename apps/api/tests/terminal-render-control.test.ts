import {describe,it,expect,vi} from "vitest";
import {InMemorySpaceStore} from "@space/runtime";
import {InMemoryControlRepository} from "@space/db";
import {controlExecuteSchema,terminalRenderObservationSchema} from "@space/contracts";
import {CONTROL_CLIENT_LIVE_MS,createSpaceControl} from "../src/space-control.js";
const actor={id:'operator:render',role:'ADMIN' as const};
function fixture(){const store=new InMemorySpaceStore(),repository=new InMemoryControlRepository();const room=store.createRoom({name:'Render',kind:'AGENT_PROOF',initialPaneCount:0});const pane=store.createPanes([{roomId:room.id,title:'Fixture',mode:'TERMINAL',terminalRuntimeId:'cli:codex'}])[0]!;const controller={catalog:vi.fn(),inspect:vi.fn(),configure:vi.fn(),command:vi.fn(),start:vi.fn(),resume:vi.fn(),interrupt:vi.fn()};const publish=vi.fn(),publishEvent=vi.fn();const service=createSpaceControl({store,repository,controller,publish,publishEvent,send:vi.fn(),queueDisconnected:true});const action={kind:'pane',operation:'visual_audit',target:{paneIds:[pane.id]}};const execute=(patch={})=>service.execute(actor,controlExecuteSchema.parse({roomId:room.id,requestId:crypto.randomUUID(),actions:[action],...patch}),true);const observation=()=>terminalRenderObservationSchema.parse({schemaVersion:1,roomId:room.id,paneId:pane.id,surfaceGeneration:'surface:test',sessionId:null,runtimeId:null,observedAt:Date.now(),renderer:'UNKNOWN',visibility:'UNMOUNTED',verdict:'INCONCLUSIVE',reasons:['UNMOUNTED'],geometry:null,transportSequence:null,parserSequence:null,renderSequence:null,sampleDurationMs:0});return {store,repository,room,pane,controller,publish,publishEvent,service,action,execute,observation};}
describe('terminal render controls',()=>{
 it('fails closed for no client even when disconnected queuing is enabled',async()=>{const c=fixture();const result=await c.execute();expect(result.status).toBe('UNKNOWN');expect(result.results[0]!.evidence.reason).toBe('NO_CLIENT');expect(c.controller.interrupt).not.toHaveBeenCalled();expect(c.publish).not.toHaveBeenCalled();});
 it('validates explicit single pane and isolated action',()=>{const c=fixture();for(const actions of [[{...c.action,target:{}}],[{...c.action,target:{paneIds:[c.pane.id,'pane:other']}}],[c.action,{kind:'room',operation:'rename',name:'x'}],[{...c.action,text:'shell'}]])expect(()=>controlExecuteSchema.parse({roomId:c.room.id,requestId:'test',actions})).toThrow();});
 it('isolates actors and returns stale observations with their client IDs',async()=>{const c=fixture();const s=c.observation();c.service.registerClient(actor,c.room.id,'client:one',[],{},[{...s,observedAt:Date.now()-30000}]);c.service.registerClient({...actor,id:'other'},c.room.id,'client:other',[],{},[s]);const result=await c.service.inspect(actor,{roomId:c.room.id,section:'TERMINAL_RENDER',offset:0,limit:25}) as any;expect(result.observations).toHaveLength(1);expect(result.observations[0]).toMatchObject({clientId:'client:one',availability:'STALE'});expect(c.controller.inspect).not.toHaveBeenCalled();});
 it('rejects cross-room target and ambiguous active clients',async()=>{const c=fixture();const other=c.store.createRoom({name:'Other',initialPaneCount:1});expect((await c.execute({actions:[{...c.action,target:{paneIds:[c.store.listPanes(other.id)[0]!.id]}}]})).status).toBe('FAILED');c.service.registerClient(actor,c.room.id,'one',[],{});c.service.registerClient(actor,c.room.id,'two',[],{});expect((await c.execute()).status).toBe('FAILED');});
 it('requires current client acknowledgement, rejects text injection, bypasses mutation watchdog',async()=>{
   const c=fixture(),lock=vi.spyOn(c.repository,'withLock');c.service.registerClient(actor,c.room.id,'client:one',[],{});const work=c.execute();let commands:ReturnType<typeof c.service.registerClient>=[];
   await vi.waitFor(()=>{commands=c.service.registerClient(actor,c.room.id,'client:one',[],{});expect(commands).toHaveLength(1);});
   const id=commands[0]!.id,evidence={observation:c.observation(),capture:'NOT_REQUESTED'};
   expect(()=>c.service.acknowledge(actor,'wrong',id,{ok:true,evidence})).toThrow();
   expect(()=>c.service.acknowledge(actor,'client:one',id,{ok:true,evidence:{...evidence,text:'private'}})).toThrow();
   expect(()=>c.service.acknowledge(actor,'client:one',id,{ok:true,evidence:{...evidence,observation:{...c.observation(),observedAt:0}}})).toThrow();
   c.service.acknowledge(actor,'client:one',id,{ok:true,evidence});expect((await work).status).toBe('COMPLETED');expect(lock).not.toHaveBeenCalled();expect(c.controller.inspect).not.toHaveBeenCalled();expect(c.controller.interrupt).not.toHaveBeenCalled();expect(c.publish).not.toHaveBeenCalled();
   // The waiting command wakes the room's browser through the event stream: ids only, nothing of the action.
   expect(c.publishEvent).toHaveBeenCalledWith(expect.objectContaining({type:'CONTROL_CLIENT_COMMAND',roomId:c.room.id,payload:{roomId:c.room.id}}));
 });
 it('keeps a browser heartbeating every 6 s eligible for commands',async()=>{
   vi.useFakeTimers();try{const c=fixture();c.service.registerClient(actor,c.room.id,'client:one',[],{});vi.advanceTimersByTime(CONTROL_CLIENT_LIVE_MS-1);
   const work=c.execute();await vi.advanceTimersByTimeAsync(0);expect(c.publishEvent).toHaveBeenCalledTimes(1);await vi.advanceTimersByTimeAsync(9000);expect((await work).status).toBe('UNKNOWN');}finally{vi.useRealTimers();}
 });
 it('rejects forged room, future timestamp and operator text in passive reports',()=>{const c=fixture();for(const s of [{...c.observation(),roomId:'room:foreign'},{...c.observation(),observedAt:Date.now()+60000},{...c.observation(),text:'private'}])expect(()=>c.service.registerClient(actor,c.room.id,'one',[],{},[s])).toThrow();});
});
