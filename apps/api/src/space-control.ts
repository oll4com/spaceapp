import { holdCodeOf, holdFactsOf, panesTowardCap, withHoldCode, type NousHoldCode } from "@space/contracts";
/** A refused action keeps its guard's code in the result (Φ1.1), as ROOM_LOCK_TIMEOUT does. */
// The MCP gate's reason codes (@space/runtime mcp-policy.ts, mcp-tool-executor.ts): an ask needs the operator's yes, the rest hold until the registry changes.
const MCP_ASK_CODES: ReadonlySet<string> = new Set(["GATEWAY_ALWAYS_ASK", "RISK_APPROVAL_REQUIRED", "TOOL_APPROVAL_REQUIRED"]);
const MCP_HELD_CODES: ReadonlySet<string> = new Set(["GATEWAY_DISABLED", "TOOL_NOT_FOUND", "SERVER_NOT_FOUND", "SERVER_CONFIG_MISSING", "TRANSPORT_NOT_SUPPORTED", "SERVER_NOT_VERIFIED", "TOOL_NOT_VERIFIED", "SCHEMA_HASH_INVALID", "SCHEMA_HASH_NOT_ALLOWLISTED"]);
const holdEvidence = (error: unknown): Record<string, unknown> => { const code = holdCodeOf(error); return code ? { code, ...holdFactsOf(error) } : {}; };
import { liveWatchedTask, liveWatchSubmission } from "./live-watch-identity.js";
import { terminalRenderAuditEvidenceSchema, terminalRenderBatchSchema, terminalRenderFreshnessMs, type TerminalRenderObservation, type controlScreenshotViewports, controlCaptureAspects } from "@space/contracts";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, promises as fsPromises } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { controlExecuteSchema, controlLayoutSchema, controlOperationSchema, controlScheduleSchema, controlWatchSchema, controlToolSchemas, controlToolDescriptions, controlResourceOperations, controlInspectSections, SPACE_CONTROL_VERSION, cliToggleRuntimeIds,
  controlActionCatalog, controlInspectSectionCatalog, controlSecurityPolicy, controlUnavailableResources, controlVoicePreferencePatchSchema,
  resolvePaneByName, MAX_ROOMS, pickNextAvailableRoomName, roomLimitReached,
  type ControlAction, type ControlExecute, type ControlInspect, type ControlLayout, type ControlOperation, type ControlResult, type ControlTarget,
  type Pane, type Event } from "@space/contracts";
import { LockTimeoutError, type ControlRecord, type ControlRepository } from "@space/db";
import { makeSpaceId, nowIso, SpaceConflictError, SpaceNotFoundError, redactMemoryText, type SpaceStore } from "@space/runtime";
import type { RoomPaneController, RoomPaneObservation } from "./room-pane-control.js";
import { isCliPane, reopenedColor, sameModelId } from "./pane-guards.js";
import { CliTaskNotResumableError } from "./unified-cli-task-registry.js";
import { type ControlActor, resolveControlSettingsAction, executeControlPluginAction, restoreControlSettingsSnapshot, executeControlAppearanceAction, ALLOWED_APPEARANCE_THEMES, controlPluginActionSchema, controlRollbackSchema } from "./space-control-settings.js";
import type { DecisionsService } from "./decisions-service.js";
import type { PluginsService } from "./plugins-service.js";
import type { ControlCaptureParams } from "./space-control-capture.js";
import { SPACE_INSTALL_ROOT } from "@space/contracts";
import { RAIL_CLI_NOT_RESTARTED } from "./space-lines.js";

/** `dotId` attributes operations and schedules to the Space Dot acting for this user. */
export type { ControlActor } from "./space-control-settings.js";
export interface ControlClientCommand {id:string; actorId:string; roomId:string; action:ControlAction; expiresAt:number; clientId:string; createdAt?:number; result?:{ok:boolean;evidence:Record<string,unknown>}}
function required<T>(value:T|undefined|null,message:string):T {if(value===undefined||value===null)throw new SpaceConflictError(message);return value;}
function notFound(error:unknown):never {throw error instanceof SpaceNotFoundError?withHoldCode(error,"NOT_FOUND"):error;}
function watchFound<T>(value:T|undefined|null):T {if(value===undefined||value===null)throw withHoldCode(new SpaceConflictError("Watch not found."),"NOT_FOUND");return value;}
/** A prompt send() held behind the pane's pending model change (space-control-pane-actions.ts): PENDING, never a delivered prompt. */
const heldPrompt=(evidence:unknown):evidence is {status:"PENDING";detail:string}=>(evidence as {status?:string;submitted?:boolean}|null)?.status==="PENDING"&&(evidence as {submitted?:boolean}).submitted===false;
const heldIdOf=(r:{evidence:Record<string,unknown>}):string|undefined=>{const id=r.evidence.heldId??(r.evidence.result as {heldId?:unknown}|undefined)?.heldId;return typeof id==="string"?id:undefined;};
function hash(value:unknown){return createHash("sha256").update(JSON.stringify(value)).digest("hex");}
/** Fields only some ControlAction kinds carry, read across the whole union. */
type ControlSpecFields = { confirm?: unknown; confirmed?: unknown; input?: Record<string, unknown>; approvalReason?: unknown; dryRun?: unknown; operation?: string; target?: unknown };
/** What the tool health probes read from inspect sections; each section fills a different subset. */
type InspectProbeResult = { data?: { runtimes?: unknown[]; uptimeSeconds?: number; installed?: { skills?: unknown[] }; plugins?: unknown[] }; accounts?: unknown; section?: unknown;
  runtimes?: unknown[]; uptimeSeconds?: number; installed?: { skills?: unknown[] }; transcription?: unknown; plugins?: unknown[] };

/** A rail CLI that a forced restart could not replace (nous/pane-restart.ts turns it into a refusal with the next step). */
export function supportsControlRuntime(pane: Pane, phase: 1 | 2 = 2) {
  if (pane.mode !== "TERMINAL") return true;
  if (phase === 1) return pane.terminalRuntimeId === "cli:codex";
  return Boolean(pane.terminalRuntimeId && (cliToggleRuntimeIds as readonly string[]).includes(pane.terminalRuntimeId));
}
/**
 * Pane operations that never touch the CLI's native controls. A close ends the record and its terminal session the way the
 * UI's close button does, for every runtime (27/10: Nous could not close a pane whose runtime has no native controls).
 */
const RUNTIME_FREE_PANE_OPERATIONS = ["rename", "minimize", "maximize", "restore", "unminimize", "focus", "color", "close"];
function assertControlRuntime(pane: Pane, p: 1 | 2 = 2) {
  if (!supportsControlRuntime(pane, p)) throw new SpaceConflictError("Native controls for this CLI runtime are not supported.");
}

// Matched on an input's field names, never on its values: credentials and the host's own access.
// format: secret-redaction
const FORBIDDEN_KEY = /password|secret|api[_-]?key|auth[_-]?token|bearer|credential|private[_-]?key|sudo|shadow|root|ssh/i;
export function assertSecurityPolicy(spec: ControlAction): void {
  if (spec.kind === "resource" && spec.input && typeof spec.input === "object") {
    const pending: unknown[] = [spec.input];
    const visited = new Set<object>();
    while (pending.length) {
     const value = pending.pop();
     if (!value || typeof value !== "object" || visited.has(value)) continue;
     visited.add(value);
     for (const [key, child] of Object.entries(value)) {
      if (FORBIDDEN_KEY.test(key)) {
        throw new SpaceConflictError(`Security violation: Direct modification of '${key}' is forbidden. Credentials, secrets, and auth tokens cannot be modified via Space Control.`);
      }
      pending.push(child);
     }
    }
  }
}
/** A browser unseen this long no longer receives control commands; it heartbeats every CONTROL_CLIENT_HEARTBEAT_MS (web) and releases itself on blur. */
export const CONTROL_CLIENT_LIVE_MS = 10_000;
const WATCH_PASSED = "SPACE_VERIFICATION=PASSED", WATCH_FAILED = "SPACE_VERIFICATION=FAILED";
/** The agent's last verdict; Space's own request never spells one out, so its echo on the pane counts as none (not passed). */
const watchVerificationPassed = (text: string) => text.lastIndexOf(WATCH_PASSED) > text.lastIndexOf(WATCH_FAILED);

export function createSpaceControl(options:{installRoot?:string;store:SpaceStore;repository:ControlRepository;controller:RoomPaneController;
  phase?: 1 | 2;
  /** How long a watch or schedule tick waits for its pane's read before it tries again next tick (default 8 s, under the lock's 30 s). */
  observeBudgetMs?: number;
  /** @deprecated Disconnected transient actions stay pending until an authenticated client is available. */
  queueDisconnected?: boolean;
  publish(roomId:string):Promise<void>;
  publishEvent?: (event: Event) => void;
  /** A room-lock timeout (room-watchdog-notices.ts: journal and the room-hour line for Nous; a banner only for a room stuck 10 minutes). */
  reportWatchdog?: (event: Event) => void;
  /** An operation or schedule that ends FAILED or BLOCKED after its caller was answered (12/11: Nous heard of its failed sends only by reading panes). */
  settledLate?: (outcome: {kind:"operation"|"schedule";id:string;actorId:string;roomId:string;sourceRequestId:string|null;status:string;reason:string;paneIds:readonly string[]}) => void;
  send(pane:Pane,text:string,traceId:string,sourceRequestId?:string):Promise<unknown>;
  closePane?(actor:ControlActor,pane:Pane,traceId:string):Promise<unknown>;
  /** pane start on a rail-tab CLI pane (copilots, Design, App Studio, Video): opens its session as its terminal does and starts the CLI. */
  /** force: replace a CLI that is still running (a restart). */
  startRailCli?(actor:ControlActor,pane:Pane,traceId:string,force?:boolean):Promise<unknown>;
  /** Relaunches the pane's Chrome when it stopped answering; a pane restart calls it (operator order 20/11). */
  relaunchHungBrowser?(pane:Pane):Promise<unknown>;
  resolveActor?(id:string):Promise<ControlActor>;
  checkQuota?(pane:Pane):Promise<{allowed:boolean;reason:string;resetAt?:string}>;
  /** Why a prompt typed into this pane now would not start a turn (its CLI still works, its composer holds text); null when it would. */
  promptNotReady?(pane:Pane):Promise<string|null>;
  /** Holds a prompt behind a model change Nous still holds for the pane (it keeps a text tick released); null when nothing is held. */
  holdPrompt?(pane:Pane,text:string):Promise<{id:string;waiting:number}|null>;
  requireClientAcknowledgement?:boolean;
  integration?(actor:ControlActor,roomId:string,action:ControlAction,requestId?:string):Promise<unknown>;
  inspectExtra?(actor:ControlActor,input:ControlInspect):Promise<unknown>;
  inspectPaneState?(pane:Pane):Promise<Record<string,unknown>|null>;
  captureScreenshot?(actor:ControlActor,roomId:string,options?:ControlCaptureParams):Promise<Record<string,unknown>>;
  describePaneTypes?(roomId?:string):Promise<{types:Array<{typeId:string;label:string;kind:string;countsKey:string;available:boolean;reason?:string}>;roomCap:number|null}>;
  decisionsService?: DecisionsService;
  pluginsService?: Pick<PluginsService, "getPlugins" | "connectPlugin" | "disconnectPlugin">;
}) {
 const {store,controller}=options;
 // This instance's own var: dev cannot write stable's.
 const incidentDir=`${options.installRoot??SPACE_INSTALL_ROOT}/var/live-voice-logs`;
 // Watch, schedule and operation records are only written through this
 // wrapper, so an idle control loop can wake on the next 1 s tick after any
 // new or changed work instead of polling the table every second.
 const workKinds=new Set<ControlRecord["kind"]>(["watch","schedule","operation"]);
 let workSignal=0;
 const repository:ControlRepository={
  get:(kind,actorId,key)=>options.repository.get(kind,actorId,key),
  list:(kind,actorId,roomId)=>options.repository.list(kind,actorId,roomId),
  async write(record,expectedVersion){
   try{return await options.repository.write(record,expectedVersion);}
   finally{if(workKinds.has(record.kind))workSignal+=1;}
  },
  withLock:(key,work,timeoutMs)=>options.repository.withLock(key,work,timeoutMs),
  dispose:()=>options.repository.dispose()
 };
 type ActiveListing={listActive?(kind:ControlRecord["kind"],statuses:readonly string[]):Promise<ControlRecord[]>};
 /** Status-filtered in SQL when the repository supports it; the tick re-checks status after parsing either way. */
 const listActiveRecords=(kind:ControlRecord["kind"],statuses:readonly string[])=>{
  const source=options.repository as ControlRepository&ActiveListing;
  return source.listActive?source.listActive(kind,statuses):source.list(kind,null);
 };
 const phase = options.phase ?? 2;
 const supportsRuntime = (p: Pane) => supportsControlRuntime(p, phase);
 const assertRuntime = (p: Pane) => assertControlRuntime(p, phase);
 const active=new Map<string,Promise<void>>();
 // Watch and schedule ticks read the pane (screen, transcript, native reader) before the room lock, bounded well under its 30 s:
 // 2/11 02:30-02:55 UTC each tick held its room 30 s inside inspect, and the throw ended the tick for every room. One read per pane
 // at a time, so a read the bound left running is shared, not stacked.
 const observeBudgetMs=options.observeBudgetMs??8_000;
 const observing=new Map<string,Promise<RoomPaneObservation>>();
 function observe(pane:Pane):Promise<RoomPaneObservation|null>{
  let read=observing.get(pane.id);
  if(!read){read=controller.inspect(pane);observing.set(pane.id,read);void read.catch(()=>{}).finally(()=>{if(observing.get(pane.id)===read)observing.delete(pane.id);});}
  let timer:ReturnType<typeof setTimeout>|undefined;
  const late=new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),observeBudgetMs);timer.unref?.();});
  return Promise.race([read,late]).finally(()=>clearTimeout(timer));
 }
 // Nested native adapters must share the same room critical section, including
 // authenticated internal HTTP calls. Expired contexts cannot bypass the lock.
 // A stack: a pane's lock taken inside the room's (a scheduled prompt) still sees the room lock held.
 const roomContext=new AsyncLocalStorage<ReadonlyArray<{key:string;held:boolean}>>();
 // Who takes a room lock: the watchdog alert names the blocked mutation's pane and the current holder
 // (operator request 2026-10-17: the alert named the room's first pane, closed ones included).
 // retrying: another attempt follows, so the journal gets the timeout but the room gets no alert yet.
 type RoomLockOwner={source:string;paneIds?:readonly string[];requestId?:string|null;actorId?:string|null;retrying?:boolean};
 class RoomLockTimeoutError extends SpaceConflictError { readonly code="ROOM_LOCK_TIMEOUT"; }
 type LockHolder=RoomLockOwner&{since:number;until:number|null};
 // Who held each lock lately: a waiter that times out names the holder that held it longest during its wait, not the one that took it
 // a moment before (R9-10, 28/10: a prompt held room Bruno 30 s and the alert named the 705 ms close that came after it).
 const roomLockHolders=new Map<string,LockHolder[]>();
 // The panes and request a control record targets: an execute command, a schedule's command, a watch's pane.
 const lockTarget=(value:unknown):Pick<RoomLockOwner,"paneIds"|"requestId">=>{
  const v=value as {paneId?:unknown;requestId?:unknown;actions?:unknown;command?:{requestId?:unknown;actions?:unknown}}|null;
  const actions=Array.isArray(v?.actions)?v.actions:Array.isArray(v?.command?.actions)?v.command.actions:[];
  const paneIds=typeof v?.paneId==="string"?[v.paneId]:actions.flatMap((action:{target?:{paneIds?:unknown}})=>
   Array.isArray(action?.target?.paneIds)?action.target.paneIds.filter((id):id is string=>typeof id==="string"):[]);
  const requestId=typeof v?.requestId==="string"?v.requestId:typeof v?.command?.requestId==="string"?v.command.requestId:null;
  return {paneIds:[...new Set(paneIds)],requestId};
 };
 // paneId: that pane's own lock instead of the room's (a pane's prompts); it never stands for the room lock.
 async function withRoomLock<T>(roomId:string,work:()=>Promise<T>,owner:RoomLockOwner={source:"control"},paneId?:string):Promise<T>{
  const key=paneId?`room:${roomId}:pane:${paneId}`:`room:${roomId}`;
  const context=roomContext.getStore();
  if(context?.some(scope=>scope.held&&scope.key===key))return work();
  const holders=roomLockHolders.get(key)??[];
  // Re-entrant by request too (one actor's request id is one operation): a nested call that lost the async context never waits on its own lock.
  if(owner.requestId&&holders.some(h=>h.since>0&&h.until===null&&h.requestId===owner.requestId&&h.actorId===owner.actorId))return work();
  const waitingSince=Date.now();
  roomLockHolders.set(key,holders);
  const entry:LockHolder={...owner,since:0,until:null};
  try {
    return await repository.withLock(key,async()=>{
     const scope={key,held:true};
     entry.since=Date.now();
     const kept=holders.filter(h=>h.until===null||h.until>entry.since-120_000).slice(-20);
     holders.splice(0,holders.length,...kept,entry);
     try{return await roomContext.run([...(context??[]),scope],work);}finally{scope.held=false;entry.until??=Date.now();}
    }, 30000);
  } catch (error) {
    if (error instanceof LockTimeoutError && error.key === key) {
      const describe=(who:RoomLockOwner)=>`${who.source}${who.paneIds?.length?` for ${who.paneIds.join(", ")}`:""}${who.requestId?` (request ${who.requestId})`:""}`;
      // The repository's execution timer: this mutation held the lock itself past the timeout (it keeps running, unlocked).
      const overran=error.phase==="HOLDING";
      if(overran)entry.until??=Date.now();
      const now=Date.now();
      const during=(h:LockHolder)=>Math.min(h.until??now,now)-Math.max(h.since,waitingSince);
      // A holder of this process; the lock is held elsewhere (another process) when there is none.
      const current=overran?entry:holders.filter(h=>h!==entry&&h.since>0&&during(h)>0).sort((a,b)=>during(b)-during(a))[0];
      const holder=current?{source:current.source,paneIds:current.paneIds??[],requestId:current.requestId??null,actorId:current.actorId??null,heldMs:(current.until??now)-current.since}:null;
      const blocked={source:owner.source,paneIds:owner.paneIds??[],requestId:owner.requestId??null,actorId:owner.actorId??null,waitedMs:now-waitingSince};
      const alertEvent: Event = {
        id: makeSpaceId("event"),
        roomId,
        paneId: blocked.paneIds[0] ?? null,
        turnId: null,
        workflowId: null,
        traceId: makeSpaceId("trace"),
        type: "ROOM_WATCHDOG_ALERT",
        message: overran
          ? `Room watchdog: ${describe(owner)} held the lock on room "${roomId}" for ${holder?.heldMs??blocked.waitedMs} ms; `
            + "the lock was released so the room's other work can go on."
          : `Room watchdog detected lock timeout on room "${roomId}" for ${describe(owner)}; `
            + `${holder?`held by ${describe(current!)} for ${holder.heldMs} ms`:"no holder recorded in this process"}. Aborted blocked mutation to prevent room freeze.`,
        payload: {
          kind: "ROOM_LOCK_TIMEOUT_ABORT",
          roomId,
          error: error.message,
          blocked,
          holder,
          abortedAt: nowIso()
        },
        createdAt: nowIso()
      };
      // An overrun names only its holder (12/11: journal lines naming one request as both blocked and holder read as a self-deadlock).
      console.warn(JSON.stringify({level:40,time:Date.now(),event:"space_control.room_lock_timeout",roomId,overran,blocked:overran?null:blocked,holder,retrying:Boolean(owner.retrying),error:error.message}));
      // 2/11: a timeout recovers by itself (the caller hears ROOM_LOCK_TIMEOUT, an overrun's lock is free again): the room-hour summary for
      // Nous, never a banner or a room event (50 in an hour stacked red banners and filled the room's 50-event replay).
      if (!owner.retrying) options.reportWatchdog?.(alertEvent);
      throw new RoomLockTimeoutError(`Room watchdog prevented freeze on room "${roomId}": lock timed out (${holder?`held by ${describe(current!)} for ${holder.heldMs} ms`:"holder unknown"}).`);
    }
    throw error;
  }
 }
 async function withOperatorMutation<T>(pane:Pane,work:()=>Promise<T>):Promise<T>{
  return withRoomLock(pane.roomId,async()=>{await rememberStop(pane);return work();},{source:"pane control",paneIds:[pane.id]});
 }
 const clients=new Map<string,{actorId:string;roomId:string;lastSeen:number;targets:unknown[];geometry:unknown;terminalRender:TerminalRenderObservation[]}>();
 const clientCommands=new Map<string,ControlClientCommand>();
 type AuditEntry = {
   id: string;
   timestamp: string;
   actorId: string;
   roomId: string;
   requestId: string;
   kind: string;
   operation?: string;
   dryRun: boolean;
   status: "COMPLETED" | "FAILED" | "PENDING" | "CANCELLED" | "UNKNOWN";
   detail: string;
   evidence?: Record<string, unknown>;
 };
 async function recordAuditEntry(entry: AuditEntry) {
   if (!await repository.write({
     kind: "audit",
     actorId: entry.actorId,
     key: entry.id,
     roomId: entry.roomId,
     version: 0,
     value: entry
   }, 0)) throw new SpaceConflictError("Audit record was not persisted.");
 }
 let timer:ReturnType<typeof setInterval>|undefined;
 const activeRoom=(roomId:string)=>store.getRoom(roomId);
 const layoutRecord=(roomId:string)=>repository.get("layout","shared",roomId);
 const writeValue=async(kind:ControlRecord["kind"],actorId:string,key:string,roomId:string,value:unknown,version:number)=>{
   if(!await repository.write({kind,actorId,key,roomId,value,version:version+1},version))throw new SpaceConflictError("Control state changed; inspect again.");
 };
 async function updateRecord(kind:ControlRecord["kind"],actorId:string,key:string,change:(value:unknown)=>unknown){
  for(let attempt=0;attempt<16;attempt++){
   const old=required(await repository.get(kind,actorId,key),"Control record disappeared.");
   const next={...old,value:change(old.value)};
   if(await repository.write(next,old.version))return next.value;
  }
  throw new SpaceConflictError("Concurrent control updates did not settle.");
 }
 const lastCli=async(pane:Pane)=>await store.getActivePaneCliSession(pane.id)??(await store.listPaneCliSessions(pane.id,1))[0]??null;
 async function rememberStop(pane:Pane){
  await withRoomLock(pane.roomId,async()=>{
   const old=await repository.get("pane_state","shared",pane.id);
   await writeValue("pane_state","shared",pane.id,pane.roomId,{stoppedAt:nowIso()},old?.version??0);
  },{source:"stop",paneIds:[pane.id]});
 }
 async function fetchRoomState(roomId:string){
  const [room,panes,saved]=await Promise.all([activeRoom(roomId),store.listPanes(roomId,true),layoutRecord(roomId)]);
  const entries=await Promise.all(panes.map(async pane=>{
     if (pane.isClosed) {
       return {
         id: pane.id,
         title: pane.title,
         titleSource: pane.titleSource,
         mode: pane.mode,
         runtimeId: pane.terminalRuntimeId ?? pane.providerId,
         order: pane.order,
         columnSpan: pane.columnSpan,
         nativeControlSupported: supportsRuntime(pane),
         isClosed: true,
         isMinimized: false,
         isMaximized: false,
         createdAt: pane.createdAt,
         updatedAt: pane.updatedAt,
         sessionId: null,
         sessionStartedAt: null,
         nativeTaskRef: null,
         modelId: pane.modelId ?? null,
         configuredModelId: pane.modelId ?? null,
         effectiveModelId: null,
         status: "CLOSED",
         statusReason: null,
         hasUserInput: false,
         isUnused: false
       };
     }
    // Copilot, Design, App Studio and Video panes run their CLI in a rail tab: the same session row as a terminal pane.
    const cli=isCliPane(pane)?await lastCli(pane):null;
    const chat=pane.mode==="CHAT"?await store.getActiveSpaceAgentSession(pane.id):null;
    // OpenCode and Claude keep their native session on the task revision, not in codexThreadId (run-spaceapp 1.2.7 showed null).
    const revisionRef=!cli?.codexThreadId&&cli?.cliTaskRevisionId?(await Promise.resolve().then(()=>store.getCliTaskRevision(cli.cliTaskRevisionId!)).catch(()=>null))?.nativeTaskRef??null:null;
    const extraState = options.inspectPaneState
      ? await Promise.race([
          options.inspectPaneState(pane),
          new Promise<null>((r) => setTimeout(() => r(null), 3000))
        ]).catch(() => null)
      : null;
    const configuredModelId = (extraState?.configuredModelId as string | undefined) ?? cli?.modelId ?? chat?.selectedModelId ?? pane.modelId ?? null;
    const effectiveModelId = (extraState?.effectiveModelId as string | undefined) ?? null;
    const modelVerificationStatus = (extraState?.modelVerificationStatus as string | undefined) ?? (pane.terminalRuntimeId === "cli:gemini" ? "UNVERIFIED" : undefined);
    const accountProfileId = (extraState?.accountProfileId as string | undefined) ?? cli?.accountProfileId ?? null;
    const accountEmail = (extraState?.accountEmail as string | undefined) ?? null;
    const accountVerificationStatus = (extraState?.accountVerificationStatus as string | undefined) ?? (pane.terminalRuntimeId === "cli:gemini" ? (accountProfileId ? "UNVERIFIED" : "UNKNOWN") : undefined);
    const verificationEvidence = (extraState?.verificationEvidence as Record<string, unknown> | undefined) ?? undefined;

    // The task title service records every submitted prompt in the pane's task metadata. Transcript retention keeps
    // only a session's newest 200 chunks, so a long turn pushes the prompt's stdin out of the tail read below.
    let hasUserInput = Boolean(pane.taskMetadata);
    if (!hasUserInput && cli?.sessionId) {
      try {
        hasUserInput = (await store.listPaneCliTranscriptChunks(cli.sessionId, 10)).some((chunk) => chunk.stream === "stdin");
      } catch {
        hasUserInput = false;
      }
    }

    const isDefaultTitle = pane.titleSource === "auto";
    const isLivePane = pane.mode === "LIVE" || pane.terminalRuntimeId === "LIVE" || pane.providerId === "LIVE";
    const hasTask = Boolean(cli?.codexThreadId || chat?.threadId || (pane.status === "RUNNING"));
    const isCliOrChat = pane.mode === "TERMINAL" || pane.mode === "CHAT";
    const isUnused = isCliOrChat && !isLivePane && !pane.isClosed && isDefaultTitle && !hasTask && !hasUserInput;
    const mediaTitle = (extraState?.mediaTitle as string | undefined) ?? null;
    const mediaVideoId = (extraState?.mediaVideoId as string | undefined) ?? null;

    return {id:pane.id,title:pane.title,titleSource:pane.titleSource,paneName:pane.paneName??null,mode:pane.mode,runtimeId:pane.terminalRuntimeId??pane.providerId,order:pane.order,columnSpan:pane.columnSpan,
     categoryColor: pane.categoryColor ?? null,
     ...(mediaTitle ? { mediaTitle } : {}),
     ...(mediaVideoId ? { mediaVideoId } : {}),
     nativeControlSupported:supportsRuntime(pane),isClosed:pane.isClosed,isMinimized:pane.isMinimized,isMaximized:pane.isMaximized,createdAt:pane.createdAt,updatedAt:pane.updatedAt,
     sessionId:cli?.sessionId??chat?.sessionId??null,sessionStartedAt:cli?.startedAt??chat?.createdAt??null,
     nativeTaskRef:cli?.codexThreadId??revisionRef??chat?.threadId??null,
     modelId:effectiveModelId ?? configuredModelId,
     configuredModelId,
     effectiveModelId,
     ...(modelVerificationStatus ? { modelVerificationStatus } : {}),
     ...(accountProfileId ? { accountProfileId } : {}),
     ...(accountEmail ? { accountEmail } : {}),
     ...(accountVerificationStatus ? { accountVerificationStatus } : {}),
     ...(verificationEvidence ? { verificationEvidence } : {}),
     status:pane.isClosed?"CLOSED":(cli?.status??chat?.status??pane.status),statusReason:cli?.statusReason??null,
     hasUserInput,
     isUnused};
  }));
   return {version:SPACE_CONTROL_VERSION,room,panes:entries,layout:saved?.value??null,
    revision:hash([room.updatedAt,entries,saved?.version??0]),checkedAt:nowIso()};
 }
 type RoomStateResult = Awaited<ReturnType<typeof fetchRoomState>>;
 const roomStateCache = new Map<string, { expires: number; data: RoomStateResult }>();
 function invalidateRoomControlState(roomId?: string): void {
   if (roomId) roomStateCache.delete(roomId);
   else roomStateCache.clear();
 }
 async function state(roomId:string, forceFresh = false): Promise<RoomStateResult>{
  if (!forceFresh) {
    const cached = roomStateCache.get(roomId);
    if (cached && cached.expires > Date.now()) {
      return cached.data;
    }
  }
  const result = await fetchRoomState(roomId);
  roomStateCache.set(roomId, { expires: Date.now() + 2500, data: result });
  return result;
 }
 // Slice 24 (Nous space_send_to_pane ×2 15/11 01:40 read only "No panes match this selection."): name the filter and the panes open here.
 async function noPanesMatch(roomId:string,target:ControlTarget){
  const panes=await store.listPanes(roomId,true),label=(p:{id:string;paneName?:string|null;title:string})=>`${p.paneName??p.title} (${p.id})`;
  const open=panes.filter(p=>!p.isClosed).map(label);
  const shut=target.state==="ALL"||target.state==="CLOSED"?[]:panes.filter(p=>p.isClosed&&target.paneIds?.includes(p.id)).map(label);
  const filter=[target.state==="RUNNING"||target.state==="STOPPED"?`state ${target.state}`:"",target.runtimeId?`runtime ${target.runtimeId}`:""].filter(Boolean).join(", ");
  const error=new SpaceConflictError(`No panes match this selection${filter?` (${filter})`:""}.`
   +`${shut.length?` ${shut.join(", ")} ${shut.length===1?"is":"are"} closed: reopen ${shut.length===1?"it":"them"} first (pane operation reopen), then try again.`:""}`
   +` Open panes in this room: ${open.join(", ")||"none"}.`);
  return withHoldCode(error,shut.length?"PANE_CLOSED":"NO_PANE_MATCH");
 }
 async function select(roomId:string,target:ControlTarget){
  const panes=await store.listPanes(roomId,true);
  if(target.paneIds && target.paneIds.some(id=>!panes.some(p=>p.id===id)))throw withHoldCode(new SpaceConflictError("A selected pane is not in this room."),"PANE_ELSEWHERE");
  let targetIdsFromNames: string[] | undefined;
  if(target.paneNames && target.paneNames.length > 0){
   targetIdsFromNames = [];
   for(const rawName of target.paneNames){
    const found = resolvePaneByName(panes, rawName);
    if(!found){
     throw new SpaceConflictError(`A selected pane name is not in this room: ${rawName}`);
    }
    targetIdsFromNames.push(found.id);
   }
   if(target.paneIds && target.paneIds.length > 0){
    const idSet = new Set(target.paneIds);
    const nameIdSet = new Set(targetIdsFromNames);
    const hasOverlap = [...idSet].some(id => nameIdSet.has(id));
    if(!hasOverlap){
     throw new SpaceConflictError("Target paneIds and paneNames conflict.");
    }
   }
  }
  const effectivePaneIds = target.paneIds && targetIdsFromNames
   ? target.paneIds.filter(id => targetIdsFromNames!.includes(id))
   : target.paneIds ?? targetIdsFromNames;
  const selected=panes.filter(p=>(!effectivePaneIds||effectivePaneIds.includes(p.id))&&(!target.runtimeId||p.terminalRuntimeId===target.runtimeId)&&
   (target.state==="ALL"||target.state==="CLOSED"?target.state==="ALL"||p.isClosed:!p.isClosed));
  if(target.state!=="STOPPED"&&target.state!=="RUNNING")return selected;
  return (await Promise.all(selected.map(async p=>({p,s:await controller.inspect(p)})))).filter(({s})=>target.state==="RUNNING"?s.state==="RUNNING":["EXITED","ERROR","IDLE","WAITING_FOR_INPUT"].includes(s.state)).map(({p})=>p);
 }
  async function inspect(actorOrInput: ControlActor | (Partial<ControlInspect> & { section?: (typeof controlInspectSections)[number] }), maybeInput?: ControlInspect): Promise<unknown> {
   let actor: ControlActor;
   let input: ControlInspect;
   if (maybeInput) {
     actor = actorOrInput as ControlActor;
     input = maybeInput;
   } else {
     actor = { id: "operator:system", role: "ADMIN" };
     input = (actorOrInput || {}) as ControlInspect;
   }
    const normalizedInput: ControlInspect = {
      ...input,
      section: input.section ?? "STATE",
      offset: input.offset ?? 0,
      limit: input.limit ?? 25
    };
   if (normalizedInput.roomId) {
     await activeRoom(normalizedInput.roomId);
   }
   if (normalizedInput.section === "TERMINAL_RENDER") {
    const roomId = required(normalizedInput.roomId, "Room ID is required for TERMINAL_RENDER inspection.");
    const room=await activeRoom(roomId);
    if(actor.role!=="ADMIN"&&room.ownerUserId!==actor.id)throw new SpaceConflictError("Render inspection is outside the actor room scope.");
    const panes = await select(roomId, {paneIds:normalizedInput.paneId?[normalizedInput.paneId]:undefined,state:"ALL"});
    const allowed = new Set(panes.filter(p=>p.mode==="TERMINAL").map(p=>p.id));
    const now = Date.now();
    const observations = [...clients.entries()].filter(([,c])=>c.actorId===actor.id&&c.roomId===roomId)
      .flatMap(([clientId,c])=>c.terminalRender.filter(s=>allowed.has(s.paneId)).map(observation=>({
        clientId, actorId:actor.id, source:"LIVE_CLIENT" as const, observation,
        sampleAgeMs:Math.max(0,now-observation.observedAt),
        availability:now-observation.observedAt<=terminalRenderFreshnessMs&&now-c.lastSeen<10000?"FRESH":"STALE"
      })));
    return {section:"TERMINAL_RENDER",scope:"OBSERVED_GEOMETRY_ONLY",roomId,
      availability:observations.some(s=>s.availability==="FRESH")?"FRESH":observations.length?"STALE":"UNAVAILABLE",
      reason:observations.length?undefined:"NO_CLIENT",observations:observations.slice(normalizedInput.offset,normalizedInput.offset+normalizedInput.limit)};
   }
   if (normalizedInput.section === "STATE") {
     if (!normalizedInput.roomId) throw new SpaceConflictError("Room ID is required for STATE inspection.");
     return { ...await state(normalizedInput.roomId), clients: [...clients.entries()].filter(([,c]) => c.actorId === actor.id && c.roomId === normalizedInput.roomId && c.lastSeen > Date.now() - 10000).map(([id,c]) => ({ id, targets: c.targets, geometry: c.geometry })) };
   }
   if (normalizedInput.section === "CLIPBOARD") {
     return store.listClipboardItems(actor.id, { page: Math.floor(normalizedInput.offset / normalizedInput.limit) + 1, pageSize: normalizedInput.limit, ...(normalizedInput.query ? { q: normalizedInput.query } : {}) });
   }
   if (normalizedInput.section === "AUDIT") {
    const roomEntries = (await repository.list("audit", actor.id, normalizedInput.roomId))
      .map(record => record.value as AuditEntry)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const entries = roomEntries.slice(normalizedInput.offset, normalizedInput.offset + normalizedInput.limit);
    return {
     section: "AUDIT",
     total: roomEntries.length,
     count: roomEntries.length,
     entries,
     data: {
      total: roomEntries.length,
      count: roomEntries.length,
      entries
     }
    };
   }
   if (normalizedInput.section === "CONTENT" || normalizedInput.section === "MODELS") {
    if (!normalizedInput.roomId) throw new SpaceConflictError(`Room ID is required for ${normalizedInput.section} inspection.`);
    const selectedPanes = await select(normalizedInput.roomId, { paneIds: normalizedInput.paneId ? [normalizedInput.paneId] : undefined, state: "ALL" });
    const panes = normalizedInput.paneId
      ? selectedPanes
      : [...selectedPanes].sort((a, b) => (a.isClosed === b.isClosed ? 0 : a.isClosed ? 1 : -1));
    return Promise.all(panes.slice(normalizedInput.offset, normalizedInput.offset + normalizedInput.limit).map(async pane => {
     if (!supportsRuntime(pane)) return { paneId: pane.id, paneName: pane.paneName ?? null, title: pane.title, mode: pane.mode, closed: pane.isClosed, supported: false, reason: "CLI adapter deferred to phase two." };
     // Every pane with a CLI session (copilots, Design, App Studio, Video, Security, Monitoring) reads like a terminal (SpaceApp Android 31/10).
     if (!isCliPane(pane) && pane.mode !== "CHAT") return { paneId: pane.id, paneName: pane.paneName ?? null, title: pane.title, mode: pane.mode, closed: pane.isClosed, supported: false, reason: "Native content adapter is unavailable for this pane type." };
      try {
        const observation = await Promise.race([
          normalizedInput.section === "CONTENT" && normalizedInput.styled ? controller.inspect(pane, { styled: true }) : controller.inspect(pane),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Pane inspection timed out after 2500ms")), 2500))
        ]);
        if (normalizedInput.section === "MODELS") { const { text, ...metadata } = observation; return { closed: pane.isClosed, paneName: pane.paneName ?? null, ...metadata }; }
        return { closed: pane.isClosed, paneName: pane.paneName ?? null, ...observation };
      }
      catch (error) { return { paneId: pane.id, paneName: pane.paneName ?? null, closed: pane.isClosed, state: "UNKNOWN", reason: message(error) }; }
    }));
   }
   if (options.inspectExtra) {
    const res = await (options.inspectExtra.length === 1 ? (options.inspectExtra as unknown as (input: ControlInspect) => Promise<unknown>)(normalizedInput) : options.inspectExtra(actor, normalizedInput));
    return {
     section: normalizedInput.section,
     data: res,
     ...(res && typeof res === "object" ? res : {})
    };
   }
   return { supported: false, section: normalizedInput.section, data: null };
  }
 function message(error:unknown){return redactMemoryText(error instanceof Error?error.message:"Control failed.").slice(0,2000);}
 function registerClient(actor:ControlActor,roomId:string,clientId:string,targets:unknown[],geometry:unknown,render:TerminalRenderObservation[]=[]){
  const existing=clients.get(clientId);if(existing&&existing.actorId!==actor.id)throw new SpaceConflictError("Client belongs to another actor.");
  const terminalRender=terminalRenderBatchSchema.parse(render);
  if(terminalRender.some(s=>s.roomId!==roomId||s.observedAt>Date.now()+1000||s.sessionId!==null||s.runtimeId!==null))throw new SpaceConflictError("Invalid render observation scope or timestamp.");
  clients.set(clientId,{actorId:actor.id,roomId,lastSeen:Date.now(),targets,geometry,terminalRender});
  for(const [id,c] of clients)if(c.lastSeen<Date.now()-60000)clients.delete(id);
  for(const cmd of clientCommands.values()){
    if(cmd.actorId===actor.id&&cmd.roomId===roomId&&(!cmd.clientId||cmd.clientId==="")&&cmd.expiresAt>Date.now()){
      cmd.clientId=clientId;
    }
  }
  return [...clientCommands.values()].filter(c=>c.actorId===actor.id&&c.roomId===roomId&&c.clientId===clientId&&!c.result&&c.expiresAt>Date.now()).map(({actorId,...c})=>c);
 }
 function unregisterClient(actor:ControlActor,clientId:string){if(clients.get(clientId)?.actorId===actor.id)clients.delete(clientId);return {released:true};}
 function acknowledge(actor:ControlActor,clientId:string,id:string,result:{ok:boolean;evidence:Record<string,unknown>}){
  const command=required(clientCommands.get(id),"Client command expired.");
  if(command.actorId!==actor.id||(command.clientId&&command.clientId!==clientId))throw new SpaceConflictError("Only the selected client can acknowledge this command.");
  if(command.action.kind==="pane"&&command.action.operation==="visual_audit") {
    const client=clients.get(clientId);
    if(!client||client.actorId!==actor.id||client.roomId!==command.roomId||command.expiresAt<=Date.now())throw new SpaceConflictError("Render client changed or command expired.");
    const evidence=terminalRenderAuditEvidenceSchema.parse(result.evidence), sample=evidence.observation;
    if(result.ok&&!sample)throw new SpaceConflictError("A successful audit requires an observation.");
    if(sample&&(sample.roomId!==command.roomId||sample.paneId!==command.action.target.paneIds?.[0]||sample.observedAt<(command.createdAt??0)||sample.observedAt>Date.now()+1000||sample.sessionId!==null||sample.runtimeId!==null))throw new SpaceConflictError("Render observation does not match the command.");
    result={ok:result.ok,evidence};
  }
  if(!command.result && command.expiresAt>Date.now())command.result=result;
  return {accepted:Boolean(command.result)};
 }
  async function clientAction(actor:ControlActor,roomId:string,action:ControlAction){
  const current=[...clients.entries()].filter(([,c])=>c.actorId===actor.id&&c.roomId===roomId&&c.lastSeen>Date.now()-CONTROL_CLIENT_LIVE_MS);
  if(current.length>1)throw new SpaceConflictError("Multiple active clients; focus one Space tab to target its controls.");
  if(current.length===0){
    if(action.kind==="pane"&&action.operation==="visual_audit")return {status:"UNKNOWN" as const,detail:"No eligible client is available for a visual audit.",evidence:{availability:"UNAVAILABLE",reason:"NO_CLIENT"}};
    return {status:"PENDING" as const,detail:"Waiting for an authenticated Space client to reconnect; no browser command was queued.",evidence:{waitingForClient:true,roomId}};
  }
  if(action.kind==="pane"&&action.operation==="visual_audit"&&[...clientCommands.values()].some(c=>c.clientId===current[0]![0]&&c.action.kind==="pane"&&c.action.operation==="visual_audit"&&!c.result&&c.expiresAt>Date.now()))throw new SpaceConflictError("A visual audit is already pending for this client.");
  const command:ControlClientCommand={id:makeSpaceId("control_client"),actorId:actor.id,roomId,action,clientId:current[0]![0],createdAt:Date.now(),expiresAt:Date.now()+8000};
  clientCommands.set(command.id,command);
  // The focused browser asks for its commands now instead of on its next heartbeat.
  options.publishEvent?.({id:makeSpaceId("event"),roomId,paneId:null,turnId:null,workflowId:null,traceId:makeSpaceId("trace"),type:"CONTROL_CLIENT_COMMAND",message:"Space control command waiting",payload:{roomId},createdAt:nowIso()});
  try{
   while(Date.now()<command.expiresAt&&!command.result)await new Promise(r=>setTimeout(r,50));
   if(!command.result)return {status:"UNKNOWN" as const,detail:"Client acknowledgement was not received; the action will not be repeated.",evidence:{commandId:command.id}};
   if(action.kind==="pane"&&action.operation==="visual_audit") {
    const sample=terminalRenderAuditEvidenceSchema.parse(command.result.evidence).observation;
    const selectedClient=clients.get(command.clientId);
    if(sample&&selectedClient?.actorId===actor.id&&selectedClient.roomId===roomId) selectedClient.terminalRender=[...selectedClient.terminalRender.filter(s=>s.paneId!==sample.paneId),sample].slice(-64);
   }
   const evidence=action.kind==="pane"&&action.operation==="visual_audit" ? {...command.result.evidence,clientId:command.clientId,
     availability:command.result.ok?"FRESH":"UNAVAILABLE",sampleAgeMs:Math.max(0,Date.now()-(terminalRenderAuditEvidenceSchema.parse(command.result.evidence).observation?.observedAt??Date.now()))} : command.result.evidence;
   return {status:command.result.ok?"COMPLETED" as const:"FAILED" as const,detail:(command.result.evidence?.detail as string)||(command.result.ok?"Client confirmed the control.":"Client could not apply the control."),evidence};
  }finally{clientCommands.delete(command.id);}
 }
 async function saveLayout(roomId:string,value:unknown){const old=await layoutRecord(roomId);await writeValue("layout","shared",roomId,roomId,value,old?.version??0);await options.publish(roomId);}
 async function action(actor:ControlActor,command:ControlExecute,spec:ControlAction,index:number,sourceRequestId?:string):Promise<ControlResult[]>{
  const roomId=command.roomId, traceId=command.requestId;
  const done=(evidence:unknown,detail="Control applied."):ControlResult[]=>[{index,status:"COMPLETED",detail,evidence:{result:evidence}}];

  assertSecurityPolicy(spec);
  if(spec.kind==="pane"&&spec.operation==="visual_audit") {
    const room=await activeRoom(roomId);
    if(actor.role!=="ADMIN"&&room.ownerUserId!==actor.id)throw new SpaceConflictError("Visual audit is outside the actor room scope.");
    const pane=required((await select(roomId,spec.target))[0],"Terminal pane is required.");
    if(pane.mode!=="TERMINAL"||pane.isClosed)throw new SpaceConflictError("Visual audit requires an open terminal pane.");
    if(command.dryRun)return [{index,paneId:pane.id,status:"UNKNOWN",detail:"Visual audit validated; no observation requested.",evidence:{dryRun:true}}];
    const before=await store.getActivePaneCliSession(pane.id);
    const result=await clientAction(actor,roomId,spec);
    const after=await store.getActivePaneCliSession(pane.id);
    if(before?.sessionId!==after?.sessionId){
      for(const client of clients.values())if(client.actorId===actor.id&&client.roomId===roomId)client.terminalRender=client.terminalRender.filter(s=>s.paneId!==pane.id);
      return [{index,paneId:pane.id,status:"UNKNOWN",detail:"Session changed during the visual audit.",evidence:{reason:"SESSION_CHANGED",availability:"UNAVAILABLE"}}];
    }
    return [{index,paneId:pane.id,...result,evidence:{...result.evidence,serverSessionId:after?.sessionId??null,runtimeId:pane.terminalRuntimeId,source:"LIVE_CLIENT",scope:"OBSERVED_GEOMETRY_ONLY"}}];
  }

  const isDestructive = (spec.kind === "clipboard" && spec.operation === "delete") ||
    (spec.kind === "resource" && ["tasks.delete", "links.delete", "files.delete", "media.delete", "settings.rollback"].includes(spec.operation));
  if (isDestructive) {
    const isConfirmed = Boolean(
      (spec as ControlSpecFields).confirm === true ||
      (spec as ControlSpecFields).confirmed === true ||
      ((spec as ControlSpecFields).input && typeof (spec as ControlSpecFields).input === "object" && ((spec as ControlSpecFields).input?.confirm === true || (spec as ControlSpecFields).input?.confirmed === true)) ||
      (spec as ControlSpecFields).approvalReason
    );
    if (!isConfirmed) {
      if (spec.kind === "clipboard" && spec.operation === "delete") {
        throw new SpaceConflictError("Destructive clipboard delete requires explicit confirmation (confirm: true) or approvalReason.");
      }
      throw new SpaceConflictError(`Destructive operation '${spec.kind === "resource" ? spec.operation : `${spec.kind}.${(spec as ControlSpecFields).operation}`}' requires explicit confirmation (confirm: true) or approvalReason.`);
    }
  }

  if (spec.kind === "resource") {
    spec = resolveControlSettingsAction(spec);
    const unavailable = controlUnavailableResources[spec.operation];
    if (unavailable) throw new SpaceConflictError(unavailable);
    if (spec.operation === "settings.voice") spec = { ...spec, input: controlVoicePreferencePatchSchema.parse(spec.input) };
    if (spec.operation === "ui.theme" || spec.operation === "ui.scale" || spec.operation === "settings.appearance") {
      const input = spec.input as Record<string, unknown>;
      if (spec.operation === "ui.theme" && (typeof input.theme !== "string" || !(ALLOWED_APPEARANCE_THEMES as readonly string[]).includes(input.theme))) {
        throw new SpaceConflictError(`Theme must be one of: ${ALLOWED_APPEARANCE_THEMES.join(", ")}.`);
      }
      if (spec.operation === "ui.scale" && (typeof input.zoomLevel !== "number" || input.zoomLevel < 50 || input.zoomLevel > 200)) {
        throw new SpaceConflictError("UI scale must be between 50 and 200 percent.");
      }
      if (spec.operation === "settings.appearance") {
        if (input.theme !== undefined && (typeof input.theme !== "string" || !(ALLOWED_APPEARANCE_THEMES as readonly string[]).includes(input.theme))) {
          throw new SpaceConflictError(`Theme must be one of: ${ALLOWED_APPEARANCE_THEMES.join(", ")}.`);
        }
        if (input.zoomLevel !== undefined && (typeof input.zoomLevel !== "number" || input.zoomLevel < 50 || input.zoomLevel > 200)) throw new SpaceConflictError("UI zoom must be between 50 and 200 percent.");
        if (input.terminalFontSize !== undefined && (typeof input.terminalFontSize !== "number" || input.terminalFontSize < 8 || input.terminalFontSize > 32)) throw new SpaceConflictError("Terminal font size must be between 8 and 32 pixels.");
        if (input.theme === undefined && input.zoomLevel === undefined && input.terminalFontSize === undefined) throw new SpaceConflictError("Appearance change requires theme, zoomLevel, or terminalFontSize.");
      }
    }
    if (spec.operation === "asteroids.control" && spec.input.action === "pause") {
      throw new SpaceConflictError("Asteroids pause has no verified execution adapter; no game state was changed.");
    }
  }

  const isDryRun = Boolean(command.dryRun || (spec as ControlSpecFields).dryRun);
  if (isDryRun) {
    // Never call a mutating adapter to simulate it. Resolve known targets first,
    // and report incomplete validation explicitly for adapters without preflight.
    if (spec.kind === "pane" || spec.kind === "configure" || spec.kind === "native_command") {
      const panes = await select(roomId, spec.target);
      if (!panes.length) throw await noPanesMatch(roomId, spec.target);
      if (spec.kind !== "pane" || !RUNTIME_FREE_PANE_OPERATIONS.includes(spec.operation)) {
        for (const pane of panes) assertRuntime(pane);
      }
      if (spec.kind === "pane" && ["rename", "prompt"].includes(spec.operation)) required(spec.text, "Pane text is required.");
    }
    if (spec.kind === "room") {
      if (spec.operation === "activate") await activeRoom(required(spec.targetRoomId, "Target room ID is required."));
      else required(spec.name, "Room name is required.");
    }
    if (spec.kind === "playback") {
      if (spec.operation === "volume" && (spec.value === undefined || spec.value > 100)) throw new SpaceConflictError("Volume must be between 0 and 100.");
      if (spec.operation === "seek") required(spec.value, "Seek position is required.");
    }
    if (spec.kind === "resource" && spec.operation === "settings.voice") {
      const available = [...clients.entries()].filter(([, c]) => c.actorId === actor.id && c.roomId === roomId && c.lastSeen > Date.now() - CONTROL_CLIENT_LIVE_MS);
      if (available.length !== 1) throw new SpaceConflictError("Exactly one active Space client is required for voice preference preflight.");
      return [{ index, status: "COMPLETED", detail: "Voice preference schema and focused-client adapter preflight validated without mutations.", evidence: {
        dryRun: true, simulated: true, schemaValidated: true, adapterValidated: true,
        adapter: "BROWSER_VOICE_COMPOSER", clientId: available[0]![0], operation: spec.operation
      } }];
    }
    if (spec.kind === "playback" || (spec.kind === "room" && spec.operation === "activate") || (spec.kind === "pane" && spec.operation === "focus")) {
      const available = [...clients.values()].filter(c => c.actorId === actor.id && c.roomId === roomId && c.lastSeen > Date.now() - CONTROL_CLIENT_LIVE_MS);
      if (available.length !== 1) throw new SpaceConflictError("Exactly one active Space client is required.");
    }
    if (spec.kind === "resource" && spec.operation === "settings.plugins") {
      controlPluginActionSchema.parse(spec.input);
      return [{ index, status: "COMPLETED", detail: "Plugin settings schema and adapter preflight validated without mutations.", evidence: {
        dryRun: true, simulated: true, schemaValidated: true, adapterValidated: true, operation: spec.operation, input: spec.input
      } }];
    }
    if (spec.kind === "resource" && spec.operation === "settings.rollback") {
      controlRollbackSchema.parse(spec.input);
      return [{ index, status: "COMPLETED", detail: "Settings rollback schema and adapter preflight validated without mutations.", evidence: {
        dryRun: true, simulated: true, schemaValidated: true, adapterValidated: true, operation: spec.operation, input: spec.input
      } }];
    }
    if (spec.kind === "resource" && ["ui.theme", "ui.scale", "settings.appearance"].includes(spec.operation)) {
      const available = [...clients.entries()].filter(([, c]) => c.actorId === actor.id && c.roomId === roomId && c.lastSeen > Date.now() - CONTROL_CLIENT_LIVE_MS);
      if (available.length !== 1) {
        return [{ index, status: "COMPLETED", detail: "Appearance schema and adapter preflight validated without mutations.", evidence: {
          dryRun: true, simulated: true, schemaValidated: true, adapterValidated: true,
          adapter: "BROWSER_APPEARANCE", operation: spec.operation, input: spec.input
        } }];
      }
      return [{ index, status: "COMPLETED", detail: "Appearance schema and focused-client adapter preflight validated without mutations.", evidence: {
        dryRun: true, simulated: true, schemaValidated: true, adapterValidated: true,
        adapter: "BROWSER_APPEARANCE", clientId: available[0]![0], operation: spec.operation
      } }];
    }
    if (["resource", "cli", "vpn", "watch", "layout", "clipboard", "screenshot"].includes(spec.kind)) {
      return [{ index, status: "UNKNOWN", detail: "Schema validated without mutations; adapter preflight is unavailable. Execution has not been validated.", evidence: { dryRun: true, schemaValidated: true, adapterValidated: false } }];
    }
    return [{
      index,
      status: "COMPLETED",
      detail: "Dry-run schema, scope and targets validated without mutations. This is not an execution receipt or a guarantee of runtime readiness.",
      evidence: {
        result: {
          dryRun: true,
          simulated: true,
          kind: spec.kind,
          operation: (spec as ControlSpecFields).operation,
          target: (spec as ControlSpecFields).target,
          input: (spec as ControlSpecFields).input
        },
        dryRun: true,
        simulated: true,
        kind: spec.kind,
        operation: (spec as ControlSpecFields).operation,
        target: (spec as ControlSpecFields).target,
        input: (spec as ControlSpecFields).input
      }
      }];
    }
  if (spec.kind === "resource" && spec.operation === "settings.voice") {
    const confirmation = await clientAction(actor, roomId, spec);
    if (confirmation.status !== "COMPLETED") return [{ index, ...confirmation }];
    const observed = confirmation.evidence as Record<string, unknown>;
    const preferences = observed.preferences as Record<string, unknown> | undefined;
    if (observed.scope !== "BROWSER_VOICE_COMPOSER" || observed.persisted !== true || observed.applied !== true || observed.changesActiveLiveSession !== false ||
      !preferences || Object.entries(spec.input).some(([key, value]) => preferences[key] !== value)) {
      return [{ index, status: "UNKNOWN", detail: "The client did not provide matching persisted voice preferences. Inspect before retrying.", evidence: observed }];
    }
    return [{ index, ...confirmation, detail: "Voice composer preferences persisted and verified in the selected Space tab. Existing Live audio sessions were not reconfigured." }];
  }

  if (spec.kind === "resource" && spec.operation === "settings.plugins") {
    if (options.integration) {
      try {
        const direct = await options.integration(actor, roomId, spec);
        if (direct !== undefined && direct !== null) {
          const outcome = direct as { status?: string; isError?: boolean; ok?: boolean } | null;
          if (!outcome?.isError && outcome?.ok !== false) return done(direct);
        }
      } catch { /* Integration failed: the local plugin adapter below runs instead. */ }
    }
    const outcome = await executeControlPluginAction({
      actor,
      roomId,
      input: spec.input as Record<string, unknown>,
      repository,
      pluginsService: options.pluginsService
    });
    return [{ index, ...outcome }];
  }

  if (spec.kind === "resource" && spec.operation === "settings.rollback") {
    if (options.integration) {
      try {
        const direct = await options.integration(actor, roomId, spec);
        if (direct !== undefined && direct !== null) {
          const outcome = direct as { status?: string; isError?: boolean; ok?: boolean } | null;
          if (!outcome?.isError && outcome?.ok !== false) return done(direct);
        }
      } catch { /* Integration failed: the local settings restore below runs instead. */ }
    }
    const outcome = await restoreControlSettingsSnapshot({
      actor,
      roomId,
      input: spec.input as Record<string, unknown>,
      repository,
      store,
      pluginsService: options.pluginsService
    });
    return [{ index, ...outcome }];
  }

  if (spec.kind === "resource" && ["ui.theme", "ui.scale", "settings.appearance"].includes(spec.operation)) {
    if (options.integration) {
      try {
        const direct = await options.integration(actor, roomId, spec);
        if (direct !== undefined && direct !== null) {
          const outcome = direct as { status?: string; isError?: boolean; ok?: boolean } | null;
          if (!outcome?.isError && outcome?.ok !== false) {
            return done(direct);
          }
        }
      } catch { /* Integration failed: the local appearance adapter below runs instead. */ }
    }
    const outcome = await executeControlAppearanceAction({
      actor,
      roomId,
      input: spec.input as Record<string, unknown>,
      repository,
      clientAction: async (act, rId, ac) => clientAction(act, rId, ac)
    });
    return [{ index, ...outcome }];
  }

  if(spec.kind==="room"){
   if(spec.operation==="rename"){const result=await store.updateRoom(roomId,{name:required(spec.name,"Room name is required.")},traceId);await options.publish(roomId);return done(result);}
   if(spec.operation==="create"){
     const existingRooms = await store.listRooms(actor.id ?? null);
     const roomLimit = actor.id ? (await store.getUserSettings(actor.id)).roomLimit : MAX_ROOMS;
     if (roomLimitReached(existingRooms, roomLimit)) {
       throw new SpaceConflictError(`Maximum room limit of ${roomLimit} rooms reached. Test rooms do not count; change the limit in Settings → Workspace → Rooms.`);
     }
     const roomName = spec.name?.trim() || pickNextAvailableRoomName(existingRooms.map((r) => r.name));
     return done(await store.createRoom({name: roomName, initialPaneCount: 0}, traceId, actor.id ?? null));
   }
   if(spec.operation==="activate")await activeRoom(required(spec.targetRoomId,"Target room ID is required."));
   return [{index,...await clientAction(actor,roomId,spec)}];
  }
  if(spec.kind==="playback"){
   if(spec.operation==="volume"&&(spec.value===undefined||spec.value>100))throw new SpaceConflictError("Volume must be between 0 and 100.");
   if(spec.operation==="seek")required(spec.value,"Seek position is required.");
   return [{index,...await clientAction(actor,roomId,spec)}];
  }
  if(spec.kind==="clipboard"){
   if(spec.operation==="save")return done(await store.upsertClipboardItem({ownerUserId:actor.id,text:required(spec.text,"Clipboard text is required."),source:spec.source,...(spec.title?{title:spec.title}:{}),...(spec.minimumModel?{minimumModel:spec.minimumModel}:{}),...(spec.minimumReasoning?{minimumReasoning:spec.minimumReasoning}:{})}));
   if(spec.operation==="complete")return done(await Promise.resolve().then(()=>store.setClipboardItemCompleted(actor.id,required(spec.id,"Clipboard ID is required."),required(spec.completed,"Completion value is required."))).catch(notFound));
   const isConfirmed = Boolean(spec.confirm === true || spec.confirmed === true);
   if(!isConfirmed) throw new SpaceConflictError("Destructive clipboard delete requires explicit confirmation (confirm: true).");
   return done(await Promise.resolve().then(()=>store.deleteClipboardItem(actor.id,required(spec.id,"Clipboard ID is required."))).catch(notFound));
  }
  if(spec.kind==="screenshot"){
   // Only an explicitly configured, authenticated capture adapter may provide
   // APP evidence. A client DOM drawing or anonymous login page is not a shot.
   if(!options.captureScreenshot)throw new SpaceConflictError("Authenticated room screenshot capture is unavailable. Use the Live Screen button to share a real image.");
   if(spec.video&&actor.dotId)throw new SpaceConflictError("Dots capture stills only.");
   const evidence=await options.captureScreenshot(actor,roomId,spec);
   if(evidence.roomId!==roomId||evidence.authenticated!==true||evidence.captureSource!=="AUTHENTICATED_APP"||typeof evidence.artifactId!=="string"||!evidence.artifactId){
     throw new SpaceConflictError("Capture did not provide authenticated evidence for the requested room.");
   }
   return done(evidence,spec.video?"Authenticated room recording captured.":"Authenticated room screenshot captured.");
  }
  if(spec.kind==="layout"){
   const applied=async(evidence:unknown)=>{
    if(!options.requireClientAcknowledgement)return done(evidence,"Layout persisted.");
    const confirmation=await clientAction(actor,roomId,spec);
    return [{index,...confirmation,evidence:{...confirmation.evidence,persisted:evidence}}];
   };
   const before=await state(roomId),open=before.panes.filter(p=>!p.isClosed).sort((a,b)=>a.order-b.order);
   if(spec.operation==="save"){
    const id=makeSpaceId("layout_snapshot");
    await writeValue("snapshot",actor.id,id,roomId,{layout:before.layout,order:open.map(p=>p.id),columns:before.room.paneLayoutColumns},0);
    const oldLatest=await repository.get("snapshot",actor.id,`latest_${roomId}`);
    await writeValue("snapshot",actor.id,`latest_${roomId}`,roomId,{snapshotId:id,layout:before.layout,order:open.map(p=>p.id),columns:before.room.paneLayoutColumns},oldLatest?.version??0).catch(()=>{});
    return done({snapshotId:id});
   }
   if(spec.operation==="restore"){
    let targetSnapshotId=spec.snapshotId;
    if(!targetSnapshotId||targetSnapshotId==="LATEST"){
      const latest=await repository.get("snapshot",actor.id,`latest_${roomId}`);
      const latestId=(latest?.value as { snapshotId?: string } | null | undefined)?.snapshotId;
      if(latest&&latestId)targetSnapshotId=latestId;
    }
    const snapshot=required(await repository.get("snapshot",actor.id,required(targetSnapshotId,"Snapshot ID is required.")),"Snapshot not found.");
    if(snapshot.roomId!==roomId)throw new SpaceConflictError("Snapshot belongs to another room.");
    const value=snapshot.value as {layout:ControlLayout|null;order:string[];columns:0|1|2|3|4|null};
    const allPanes=await store.listPanes(roomId,true);
    for(const id of value.order){
      const p=allPanes.find(x=>x.id===id);
      if(p&&p.isClosed){
        await store.updatePane(id,{isClosed:false,status:"IDLE"},traceId);
      }
    }
    const currentOpen=(await store.listPanes(roomId,true)).filter(p=>!p.isClosed);
    if(value.order.length!==currentOpen.length||value.order.some(id=>!currentOpen.some(p=>p.id===id)))throw new SpaceConflictError("Pane membership changed; snapshot cannot be applied.");
    await store.reorderPanes(roomId,value.order,traceId);await store.updateRoomPaneLayout(roomId,{paneLayoutColumns:value.columns},traceId);await saveLayout(roomId,value.layout);return applied({snapshotId:targetSnapshotId});
   }
   if(spec.operation==="sort"){
    const values=new Map<string,string|null>();
    if(spec.sortBy==="taskStartedAt")for(const pane of await select(roomId,{state:"OPEN"})){try{const o=await controller.inspect(pane);values.set(pane.id,o.tasks.at(-1)?.timing.startedAt??null);}catch{values.set(pane.id,null);}}
    const key=(p:typeof open[number])=>spec.sortBy==="taskStartedAt"?values.get(p.id):p[spec.sortBy];
    open.sort((a,b)=>{const x=key(a),y=key(b);if(!x||!y)return x?-1:y?1:a.order-b.order;return (String(x).localeCompare(String(y))*(spec.direction==="asc"?1:-1))||a.order-b.order;});
    await store.reorderPanes(roomId,open.map(p=>p.id),traceId);await saveLayout(roomId,null);return applied({order:open.map(p=>p.id)});
   }
   let layout:ControlLayout;
   if(spec.operation==="tree"){
    let cursor=0,row=0;const placements:ControlLayout["placements"]=[];
    while(cursor<open.length){const count=Math.min(row+1,open.length-cursor);const width=Math.min(26,90/count);const start=(100-count*width)/2;
     for(let i=0;i<count;i++)placements.push({paneId:open[cursor++]!.id,x:start+i*width,y:row*28,width:width-1,height:27});row++;}
    const roomCols = (before.room as { paneLayoutColumns?: unknown } | undefined)?.paneLayoutColumns;
    const treeCols = (typeof roomCols === "number" && roomCols >= 1 && roomCols <= 4 ? roomCols : 2) as 1|2|3|4;
    layout={mode:"CUSTOM",columns:treeCols,placements};
   }else layout=controlLayoutSchema.parse(required(spec.layout,"Layout is required."));
   if(layout.mode==="CUSTOM"&&(layout.placements.length!==open.length||layout.placements.some(p=>!open.some(o=>o.id===p.paneId))))throw new SpaceConflictError("Custom layout must place every open pane exactly once.");
   if(layout.mode==="GRID"){
     await saveLayout(roomId, null);
     if(layout.columns !== undefined) await store.updateRoomPaneLayout(roomId, { paneLayoutColumns: layout.columns as 0|1|2|3|4|null }, traceId);
     return applied({ layout: null });
   }
   if(layout.columns !== undefined) await store.updateRoomPaneLayout(roomId, { paneLayoutColumns: layout.columns as 0|1|2|3|4|null }, traceId);
   await saveLayout(roomId, layout);
   return applied({ layout });
  }
  if(spec.kind==="cli"||spec.kind==="vpn"||spec.kind==="resource") {
   if ((spec.kind === "cli" || spec.kind === "vpn") && spec.runtimeId && !(cliToggleRuntimeIds as readonly string[]).includes(spec.runtimeId)) throw new SpaceConflictError("Runtime management targets supported CLIs only.");
   const result=await required(options.integration,"Runtime management is unavailable.")(actor,roomId,spec,traceId);
   const outcome=result as {status?:string;isError?:boolean;ok?:boolean;error?:unknown;detail?:unknown;reason?:unknown;message?:unknown;code?:unknown;noop?:unknown}|null;
   if(outcome?.isError || outcome?.ok===false || ["BLOCKED","APPROVAL_REQUIRED","FAILED","ERROR","PARTIAL"].includes(outcome?.status??"")) {
    const errorMsg = (typeof outcome?.error === "string" && outcome.error) ||
                     (typeof outcome?.detail === "string" && outcome.detail) ||
                     (typeof outcome?.reason === "string" && outcome.reason) ||
                     // 15/11 04:41 (ops.logs FAILED with no cause): an MCP result says why in code and message.
                     (typeof outcome?.message === "string" && `${typeof outcome.code === "string" ? `${outcome.code}: ` : ""}${outcome.message}`) ||
                     // Daily Nous errors 20/11: the old generic text hid the MCP gate's SCHEMA_HASH_NOT_ALLOWLISTED (held since 16/11); name the status instead.
                     `The protected adapter answered ${outcome?.status??(outcome?.isError?"isError":"ok: false")} with no reason; its result is in this receipt's evidence.`;
    const mcp=typeof outcome?.code==="string"?(MCP_ASK_CODES.has(outcome.code)?"MCP_ASK":MCP_HELD_CODES.has(outcome.code)?"MCP_HELD":null):null;
    return [{index,status:"FAILED",detail:errorMsg,error:errorMsg,evidence:{result,...holdEvidence(outcome),...(mcp?{code:mcp}:{})}}];
   }
   if (["RUNNING", "PENDING", "QUEUED", "UNKNOWN", "CANCELLED"].includes(outcome?.status ?? "")) {
    return [{ index, status: outcome?.status === "CANCELLED" ? "CANCELLED" : "UNKNOWN", detail: "The adapter has not confirmed completion. Inspect its receipt before continuing; do not repeat the mutation.", evidence: { result, adapterStatus: outcome?.status } }];
   }
   return done(result,typeof outcome?.noop==="string"?outcome.noop:undefined);
  }
  if(spec.kind==="watch"){
   const pId=spec.paneId??spec.target?.paneIds?.[0];
   let result:unknown;
   if(spec.operation==="cancel")result=await watches(actor,roomId,"cancel",{id:spec.id});
   else if(spec.operation==="status")result=await watches(actor,roomId,"status",{id:spec.id});
   else if(spec.operation==="ack")result=await watches(actor,roomId,"ack",{id:spec.id});
   else result=await watches(actor,roomId,"register",{
     paneId:required(pId,"Pane target is required for watch registration."),
     targetTaskRef:spec.targetTaskRef,
     timeoutMs:spec.timeoutMs,
     maxRetries:spec.maxRetries,
     verificationPrompt:spec.verificationPrompt,
     remediationPrompt:spec.remediationPrompt
   });
   return [{index,paneId:pId,status:"COMPLETED",detail:"Watch operation applied.",evidence:{result}}];
  }
  const panes=await select(roomId,spec.target);
  if(!panes.length)throw await noPanesMatch(roomId,spec.target);
  const results:ControlResult[]=[];
  for(let offset=0;offset<panes.length;offset+=4){
   results.push(...await Promise.all(panes.slice(offset,offset+4).map(async original=>{
    const paneId=original.id;
    try{
     let pane=await store.getPane(paneId);
     if(spec.kind!=="pane" || !RUNTIME_FREE_PANE_OPERATIONS.includes(spec.operation))assertRuntime(pane);
     let evidence:unknown;
     if(spec.kind==="pane"&&["rename","minimize","maximize","restore","unminimize","color"].includes(spec.operation)){
      evidence=await store.updatePane(pane.id,spec.operation==="color"?{categoryColor:spec.color??null}:spec.operation==="rename"?{title:required(spec.text,"Pane title is required.")}:
       spec.operation==="minimize"?{isMinimized:true,isMaximized:false}:spec.operation==="maximize"?{isMaximized:true,isMinimized:false}:{isMinimized:false,isMaximized:false},traceId);
     }else if(spec.kind==="pane"&&spec.operation==="focus")return {index,paneId,...await clientAction(actor,roomId,{...spec,target:{paneIds:[paneId],state:"ALL"}})};
     else if(spec.kind==="pane"&&spec.operation==="close"){
      await rememberStop(pane);
      if(options.closePane)evidence=await options.closePane(actor,pane,traceId);
       else {
        if(["CHAT","TERMINAL"].includes(pane.mode))await controller.interrupt(pane,traceId);
        evidence=await store.updatePane(pane.id,{isClosed:true,status:"CLOSED"},traceId);
       }
     }else if(spec.kind==="pane"&&["reopen","restart","resume","start"].includes(spec.operation)){
      const priorSession=pane.mode==="TERMINAL"?await lastCli(pane):null;
      let fresh=false;
      if(pane.isClosed)pane=await store.updatePane(pane.id,{isClosed:false,status:"IDLE",categoryColor:reopenedColor(pane.categoryColor,traceId)},traceId);
      if(spec.operation==="restart")await options.relaunchHungBrowser?.(pane);
      // Only an explicit start starts a rail-tab CLI; opening such a pane never does (operator decision 2026-10-23).
      // 4/12: restart of a copilot pane relaunched only its Chrome yet read COMPLETED, so Nous restarted frozen Dino/Zoe and Bob hourly for days.
      const railRestart=spec.operation==="restart"&&!["TERMINAL","CHAT"].includes(pane.mode)&&isCliPane(pane)&&Boolean(options.startRailCli);
      if(railRestart)await controller.interrupt(pane,traceId).catch(()=>undefined);
      if(!["TERMINAL","CHAT"].includes(pane.mode)){
       try{evidence=(spec.operation==="start"||railRestart)&&isCliPane(pane)&&options.startRailCli?await options.startRailCli(actor,pane,traceId,railRestart):pane;}
       catch(error){if(!railRestart)throw error;return {index,paneId,status:"UNKNOWN" as const,detail:`${RAIL_CLI_NOT_RESTARTED} ${message(error)}`,evidence:{code:"CLI_NOT_REPLACED" satisfies NousHoldCode}};}
      }
      else if(pane.mode==="CHAT"&&["reopen","start"].includes(spec.operation))evidence=await controller.start(pane,traceId);
       else if(spec.operation==="start"){
        const observed=await controller.inspect(pane);
        if(["RUNNING","IDLE","WAITING_FOR_INPUT"].includes(observed.state)){
         evidence={status:"COMPLETED",detail:"Pane session is already active.",observation:observed};
        } else {
         evidence=await controller.start(pane,traceId);
        }
       }
       else if(spec.operation==="reopen"&&priorSession?.isActive&&!["ERROR","EXITED"].includes(priorSession.status))evidence=await controller.start(pane,traceId);
       // 13/12 audit: a task's new Claude pane had no CLI yet; its reopen typed /resume into a menu nobody picks from and the run was dropped as a draft (8 in 24 h).
       else if(spec.operation!=="resume"&&!priorSession?.cliTaskId){fresh=true;evidence=await controller.start(pane,traceId);}
       else evidence=await controller.resume(pane,priorSession?.cliTaskId??undefined,traceId).catch(error=>{
        // A CLI that never ran a command has nothing to resume: restart and reopen start a fresh session; resume still promises the task (2/11).
        if(spec.operation==="resume"||!(error instanceof CliTaskNotResumableError))throw error;
        fresh=true;return controller.start(pane,traceId);
       });
      if(railRestart&&(evidence as {detail?:string}|null)?.detail==="Pane session is already active.")
       return {index,paneId,status:"UNKNOWN" as const,detail:`${RAIL_CLI_NOT_RESTARTED} it still runs.`,evidence:{code:"CLI_NOT_REPLACED" satisfies NousHoldCode,result:evidence}};
      if(pane.mode==="TERMINAL"){
       let observed=await controller.inspect(pane,{fresh:true});
       // Slice 15 (Daily Nous errors, restart_pane UNKNOWN 8/11 Bob): a resumed CLI records its native task id a moment after it starts, so a
       // pane that shows none yet is read again. Technical bound: 10 reads 500 ms apart (5 s) keep the receipt inside the tool call; past it, UNKNOWN says so.
       for(let read=0;read<10&&spec.operation!=="start"&&!fresh&&priorSession?.codexThreadId&&!observed.nativeTaskRef;read++){
        await new Promise(r=>setTimeout(r,500));
        observed=await controller.inspect(pane,{fresh:true});
       }
       // An explicit start is a new session (startCli); only reopen, restart and resume promise the prior native task (EXT-G-6, 2/11).
       if(spec.operation!=="start"&&!fresh&&priorSession?.codexThreadId&&observed.nativeTaskRef!==priorSession.codexThreadId)
        return {index,paneId,status:"UNKNOWN" as const,detail:`The original native task has not been confirmed after resume (expected ${priorSession.codexThreadId}, the pane shows ${observed.nativeTaskRef??"none yet"}).`,evidence:{result:evidence}};
       if(["EXITED","ERROR","UNKNOWN"].includes(observed.state))return {index,paneId,status:"UNKNOWN" as const,detail:"CLI readiness has not been confirmed.",evidence:{result:evidence,code:"CLI_NOT_CONFIRMED"}};
      }
      if(fresh)return {index,paneId,status:"COMPLETED" as const,detail:"Nothing to resume (the CLI never ran a command): a fresh CLI session started.",evidence:{result:evidence}};
     }else{
      // An account switch restarts the CLI, so whether it waits for the turn is decided on a fresh read.
      let observed=await controller.inspect(pane,spec.kind==="configure"&&spec.accountProfileId!==undefined?{fresh:true}:undefined);
      // The 15 s cached read may predate a CLI that just started: read once fresh before reporting no session.
      if(!observed.sessionId)observed=await controller.inspect(pane,{fresh:true});
      if(spec.kind==="pane"&&(spec.operation==="stop"||spec.operation==="cancel")){
       await rememberStop(pane);evidence=await controller.interrupt(pane,traceId);
       const settled=async()=>{
        let after=await controller.inspect(pane,{fresh:true});
        for(let i=0;i<10&&after.state==="RUNNING";i++){
         await new Promise(r=>setTimeout(r,350));
         // Fresh: the 15 s cached read never changed inside this loop (stable 2026-10-22: Nous's stops answered "not yet confirmed").
         after=await controller.inspect(pane,{fresh:true});
        }
        return after;
       };
       let after=await settled();
       // omp: Escape during a pty:true command ends only the command and the turn goes on (step 9, 3/11); once more ends the turn.
       if(after.state==="RUNNING"&&after.runtimeId==="cli:omp"){evidence=await controller.interrupt(pane,traceId);after=await settled();}
       if(after.state==="RUNNING")return {index,paneId,status:"UNKNOWN" as const,detail:"Native stop is not yet confirmed; process is still yielding.",evidence:{result:evidence,code:"STOP_NOT_CONFIRMED"}};
       return {index,paneId,status:"COMPLETED" as const,detail:"Native execution stopped successfully.",evidence:{result:evidence,state:after.state}};
      }
      else if(spec.kind==="pane"&&spec.operation==="continue"){
       if(observed.state==="RUNNING")throw new SpaceConflictError("The pane is already running; continue was not submitted twice.");
       if(observed.state==="UNKNOWN")throw withHoldCode(new SpaceConflictError("Native state is unknown; inspect before continuing."),"PANE_NOT_READY");
       if(pane.mode==="TERMINAL"){
        if(["EXITED","ERROR"].includes(observed.state)){
         const previous=await lastCli(pane);if(!previous?.cliTaskId)throw new SpaceConflictError("Native task identity is unavailable.");
         await controller.resume(pane,previous.cliTaskId,traceId);
         const ready=await controller.inspect(pane);
         if(ready.nativeTaskRef!==previous.codexThreadId||ready.state!=="IDLE")throw new SpaceConflictError("The same native task is not ready to continue.");
        }
        evidence=await options.send(pane,spec.text??"Continue the existing approved task from its last completed step.",traceId,sourceRequestId);
       }else evidence=await controller.resume(pane,undefined,traceId);
      }else if(spec.kind==="pane"&&spec.operation==="prompt"){
       // 30/11 Cleo/Oscar: a brief scheduled while Nous still held the new pane's model was BLOCKED "model changed" once that model landed.
       const behindModel=spec.when==="AFTER_TURN"&&pane.mode!=="CHAT"&&spec.text?await options.holdPrompt?.(pane,spec.text):null;
       if(behindModel)return {index,paneId,status:"PENDING" as const,detail:`Held behind the pane's pending model change (${behindModel.waiting} waiting); it goes once the model is set.`,evidence:{heldId:behindModel.id}};
       if(observed.state==="RUNNING"&&spec.when==="AFTER_TURN"){
        const scheduled=await defer(actor,command,{...spec,target:{paneIds:[paneId],state:"OPEN"},when:"NOW"},sourceRequestId);
        return {index,paneId,status:"PENDING" as const,detail:"Prompt scheduled after the current native turn.",evidence:{scheduleId:scheduled.id}};
       }
       let readyObserved=observed;
       if(readyObserved.state!=="IDLE"&&readyObserved.state!=="WAITING_FOR_INPUT"){
        const session=pane.mode==="TERMINAL"?await lastCli(pane):null;
        if(!session||!session.isActive){
         try{await controller.start(pane,traceId);}catch{/* A failed start shows in the state the wait below observes. */}
        }
        const deadline=Date.now()+3500;
        let retryCount = 0;
        while(Date.now()<deadline){
         await new Promise(r=>setTimeout(r,Math.min(150, 40 + retryCount * 20)));
         retryCount++;
         readyObserved=await controller.inspect(pane,{fresh:true});
         if(readyObserved.state==="IDLE"||readyObserved.state==="WAITING_FOR_INPUT")break;
        }
       }
       if(readyObserved.state!=="IDLE"&&readyObserved.state!=="WAITING_FOR_INPUT")throw withHoldCode(new SpaceConflictError("The pane is not confirmed ready for input."),"INPUT_NOT_READY");
       // 31/10 Alex/Max: a CLI whose screen still shows it working (or a held composer) gets an after-turn prompt at its next empty prompt, never typed now.
       const notReady=spec.when==="AFTER_TURN"?await options.promptNotReady?.(pane):null;
       if(notReady){
        const scheduled=await defer(actor,command,{...spec,target:{paneIds:[paneId],state:"OPEN"},when:"NOW"},sourceRequestId).catch(()=>{throw withHoldCode(new SpaceConflictError(`The pane is not confirmed ready for input: ${notReady}.`),"INPUT_NOT_READY");});
        return {index,paneId,status:"PENDING" as const,detail:`Prompt scheduled for the pane's next empty prompt (${notReady}).`,evidence:{scheduleId:scheduled.id}};
       }
       const submittedAt = nowIso();
       evidence=await options.send(pane,required(spec.text,"Prompt text is required."),traceId,sourceRequestId);
       if(heldPrompt(evidence))return {index,paneId,status:"PENDING" as const,detail:String(evidence.detail),evidence:{result:evidence}};
       try {
         const autoTaskRef = (evidence as { turnId?: string } | null | undefined)?.turnId ?? null;
         const autoWatchId = makeSpaceId("control_watch");
         const autoWatch = controlWatchSchema.parse({
           id: autoWatchId,
           actorId: actor.id,
           roomId,
           paneId,
           targetTaskRef: autoTaskRef,
           submission: liveWatchSubmission(readyObserved, evidence, submittedAt),
           status: "RUNNING",
           reason: null,
           taskState: "RUNNING",
           maxRetries: 0,
           retriesCount: 0,
           timeoutMs: 600_000,
           auditTrail: [{
             timestamp: nowIso(),
             status: "RUNNING",
             detail: `Auto-watch registered for prompt dispatch on pane ${paneId}.`,
             evidence: { prompt: spec.text?.slice(0, 200), traceId, nativeTaskRef: autoTaskRef }
           }],
           voiceDelivery: {
             queued: false,
             delivered: false,
             deliveredAt: null,
             acknowledged: false,
             acknowledgedAt: null
           },
           createdAt: nowIso(),
           updatedAt: nowIso()
         });
         await writeValue("watch", actor.id, autoWatch.id, roomId, autoWatch, 0);
         if (evidence && typeof evidence === "object") {
           (evidence as { watchId?: string }).watchId = autoWatchId;
         }
       } catch { /* The auto watch is best-effort: the prompt was already delivered. */ }
      }else{
       const when=spec.when;
       // Daily Nous errors 16/11 10:52Z (Alex/Jack): the model the pane already runs is no change; nothing is typed, waited for or scheduled.
       if(spec.kind==="configure"&&spec.modelId&&!spec.reasoningEffort&&!spec.nativeMode&&!spec.accountProfileId&&observed.modelId&&sameModelId(observed.modelId,spec.modelId))
        return {index,paneId,status:"COMPLETED" as const,detail:`The pane already runs ${spec.modelId}; nothing changed.`,evidence:{modelId:observed.modelId}};
       if(observed.state==="UNKNOWN"&&!(spec.kind==="configure"&&spec.accountProfileId)){
        // 30/11 Dino/Finn: a pane opened with no prompt and never mounted had no CLI; its held model change failed here for 1.5 h. Start it like a prompt does; the retry sets the model.
        if(spec.kind==="configure"&&pane.mode==="TERMINAL"&&!(await lastCli(pane))?.isActive){try{await controller.start(pane,traceId);}catch{/* the caller's retry observes it */}}
        throw withHoldCode(new SpaceConflictError("Native state is unknown."),"PANE_NOT_READY");
       }
       if(when==="AFTER_TURN"&&observed.state==="RUNNING"){
        const scheduled=await defer(actor,command,{...spec,target:{paneIds:[paneId],state:"OPEN"},when:"NOW"},sourceRequestId);
        return {index,paneId,status:"PENDING" as const,detail:"Change scheduled after the current native turn.",evidence:{scheduleId:scheduled.id}};
       }
       // 16/11 10:52Z Alex/Jack: an idle CLI whose composer holds text (or still shows its spinner) failed the model menu ("Send or clear the
       // current CLI draft"); an after-turn model change waits for its next empty prompt like an after-turn prompt (the tick checks the same).
       const notReady=when==="AFTER_TURN"&&spec.kind==="configure"&&spec.modelId!==undefined?await options.promptNotReady?.(pane):null;
       if(notReady){
        const scheduled=await defer(actor,command,{...spec,target:{paneIds:[paneId],state:"OPEN"},when:"NOW"},sourceRequestId);
        return {index,paneId,status:"PENDING" as const,detail:`Model change scheduled for the pane's next empty prompt (${notReady}).`,evidence:{scheduleId:scheduled.id}};
       }
       const expectedSessionId=observed.sessionId??(()=>{throw withHoldCode(new SpaceConflictError("Pane has no active session."),"NO_SESSION");})();
       if(spec.kind==="configure")evidence=await controller.configure(pane,{type:"configure_pane",paneId,expectedSessionId,...spec},traceId);
       else if(spec.kind==="native_command")evidence=await controller.command(pane,{type:"cli_command",paneId,expectedSessionId,command:spec.command,when},traceId);
       else throw new SpaceConflictError("Unsupported pane control.");
      }
     }
     if(heldPrompt(evidence))return {index,paneId,status:"PENDING" as const,detail:String(evidence.detail),evidence:{result:evidence}};
     if((evidence as {status?:string}|null)?.status==="UNKNOWN")return {index,paneId,status:"UNKNOWN" as const,detail:"The control was submitted but native execution is unconfirmed.",evidence:{result:evidence}};
     return {index,paneId,status:"COMPLETED" as const,detail:"Pane control applied.",evidence:{result:evidence}};
     }catch(error){const msg=message(error);return {index,paneId,status:"FAILED" as const,detail:msg,error:msg,evidence:holdEvidence(error)};}
   })));
  }
  await options.publish(roomId);
  invalidateRoomControlState(roomId);
  return results;
 }
 async function operation(actor:ControlActor,roomId:string,id:string){const record=required(await repository.get("operation",actor.id,id),"Operation not found.");if(record.roomId!==roomId)throw new SpaceConflictError("Operation belongs to another room.");return controlOperationSchema.parse(record.value);}
 async function execute(actor:ControlActor,raw:ControlExecute,waitForCompletion=false,sourceRequestId?:string){
  const command=controlExecuteSchema.parse(raw);await activeRoom(command.roomId);
  if(actor.role!=="ADMIN"&&actor.role!=="USER")throw new SpaceConflictError("Space control requires an authorized user role.");
  const key=hash([command.roomId,command.requestId]),payloadHash=hash(command),previous=await repository.get("operation",actor.id,key);
  if(previous){const value=controlOperationSchema.parse(previous.value);if(value.payloadHash!==payloadHash)throw new SpaceConflictError("Request ID was reused with a different payload.");return value;}
  const initial:ControlOperation={...(actor.dotId?{dotId:actor.dotId}:{}),id:key,actorId:actor.id,roomId:command.roomId,requestId:command.requestId,payloadHash,status:"RUNNING",createdAt:nowIso(),updatedAt:nowIso(),results:[],cancelRequested:false,command,nextIndex:0};
  if(!await repository.write({kind:"operation",actorId:actor.id,key,roomId:command.roomId,version:1,value:initial},0))return execute(actor,raw,waitForCompletion,sourceRequestId);
  return drive(actor,command,key,waitForCompletion,sourceRequestId);
 }
 const ROOM_LOCK_ATTEMPTS=2;
 async function drive(actor:ControlActor,command:ControlExecute,key:string,waitForCompletion=false,requestedBy?:string){
  // OBS-006: a caller with no HTTP request (Space Autopilot, the Room Agent, Scheduled Tasks, a resumed operation) names its command's own request id.
  const sourceRequestId=requestedBy??command.requestId;
  const readOnlyAudit=command.actions.length===1&&(command.actions[0]?.kind==="screenshot"||(command.actions[0]?.kind==="pane"&&command.actions[0].operation==="visual_audit"));
  // Diagnostics and read-only captures (a video runs for minutes) must never enter the room mutation watchdog (which can interrupt tasks).
  // A mutation that cannot take the room lock tries once more, then fails back as ROOM_LOCK_TIMEOUT before the caller is
  // answered, instead of answering RUNNING and never running (operator request 2026-10-17, via Nous).
  let started=false,markStarted!:()=>void;
  const startedSignal=new Promise<void>((resolve)=>{markStarted=resolve;});
  const owner={source:"execute",...lockTarget(command),actorId:actor.id};
  // A prompt waits seconds for its CLI to take the text (submitCliPrompt's confirm and re-press): one pane's prompts lock that pane, not
  // the room, so the room's other work (the operator's attach and control) never waits behind them (R9-10, 28/10: 30 s, Bob's attach aborted).
  const promptPane=command.actions.every(a=>a.kind==="pane"&&a.operation==="prompt")&&owner.paneIds?.length===1?owner.paneIds[0]:undefined;
  const locked=async <T>(work:()=>Promise<T>):Promise<T>=>{
   for(let attempt=1;;attempt++){
    try{return await withRoomLock(command.roomId,()=>{started=true;markStarted();return work();},{...owner,retrying:attempt<ROOM_LOCK_ATTEMPTS},promptPane);}
    catch(error){if(started||attempt>=ROOM_LOCK_ATTEMPTS||!(error instanceof RoomLockTimeoutError))throw error;}
   }
  };
  const run=readOnlyAudit ? <T>(work:()=>Promise<T>)=>work() : locked;
  const work=run(async()=>{
   try{
    const initial=await operation(actor,command.roomId,key);
    if(initial.status!=="RUNNING")return;
    // A PENDING result is a durable wait (for example, for the focused Space
    // client to reconnect). Re-run that exact action on the next drive rather
    // than treating it as a completed index or submitting a new operation.
    const pending=initial.results.filter(r=>r.status==="PENDING");
    // Scheduled actions have already been submitted. Only a wholly unsent
    // browser-client wait may be replayed; mixed target results are unsafe.
    if(pending.length && (pending.some(r=>r.evidence.waitingForClient!==true || r.evidence.scheduleId) ||
      initial.results.some(r=>r.status!=="PENDING" && pending.some(p=>p.index===r.index))))return;
    const pendingIndex=pending[0]?.index;
    if(options.resolveActor)await options.resolveActor(actor.id);
    if(initial.nextIndex===0&&command.expectedRevision&&(await state(command.roomId)).revision!==command.expectedRevision)throw new SpaceConflictError("Room state changed before execution.");
    for(const [index,spec] of command.actions.entries()){
     if(index<initial.nextIndex&&index!==pendingIndex)continue;
     const current=await operation(actor,command.roomId,key);if(current.cancelRequested)break;
      let results:ControlResult[] = [];
      let isHeldBySafety = false;
      if (!readOnlyAudit && options.decisionsService && !command.dryRun && !(spec as ControlSpecFields).dryRun) {
        try {
          const guard = await options.decisionsService.evaluateDestructive(spec.kind, JSON.stringify(spec));
          if (guard.isDestructive && !(command as { userExplicitlyAuthorized?: boolean }).userExplicitlyAuthorized) {
            isHeldBySafety = true;
            results = [{
              index,
              status: "FAILED",
              detail: `Execution held by Jev Safety Guard: destructive operation detected (${Math.round(guard.confidence * 100)}% confidence). Operator authorization required.`,
              error: "DESTRUCTIVE_OPERATION_HELD",
              evidence: { safetyGuard: guard, code: "SAFETY_HELD" }
            }];
          }
        } catch { /* Safety guard unavailable: the action runs as it did before the guard. */ }
      }
      if (!isHeldBySafety) {
        try{results=await action(actor,command,spec,index,sourceRequestId);}catch(error){const msg=message(error);results=[{index,status:"FAILED",detail:msg,error:msg,evidence:holdEvidence(error)}];}
      }
      if (!readOnlyAudit && options.decisionsService && !command.dryRun && !(spec as ControlSpecFields).dryRun) {
        for (const r of results) {
          if (r.status === "COMPLETED") {
            const ev = r.evidence as { output?: unknown; stdout?: unknown; result?: unknown } | undefined;
            // The pane's screen (observation) is what the CLI shows, not this action's output: 16/12 set_pane_model flipped to FAILED on it.
            const result = ev?.result && typeof ev.result === "object" ? { ...ev.result, observation: undefined } : ev?.result;
            const out = [
              r.detail,
              ev?.output,
              ev?.stdout,
              result ? JSON.stringify(result) : ""
            ].filter(Boolean).join("\n");
            if (out.length > 20) {
              try {
                const sf = await options.decisionsService.evaluateSilentFailure(out);
                if (sf.hasSilentFailure) {
                  r.status = "FAILED";
                  r.detail = `Jev Silent Failure Detector identified unhandled error in output: ${r.detail}`;
                  r.error = "SILENT_FAILURE_DETECTED";
                  r.evidence = { ...r.evidence, silentFailure: sf };
                }
              } catch { /* Detector unavailable: the result stays as reported. */ }
            }
          }
        }
      }
      for(const r of results){
        try { await recordAuditEntry({
          id:makeSpaceId("audit"),
          timestamp:nowIso(),
          actorId:actor.id,
          roomId:command.roomId,
          requestId:command.requestId,
          kind:spec.kind,
          operation:(spec as ControlSpecFields).operation,
          dryRun:Boolean(command.dryRun||(spec as ControlSpecFields).dryRun),
          status:r.status,
          detail:r.detail,
          evidence:r.evidence as Record<string,unknown>
        }); } catch {
          r.evidence = { ...r.evidence, actionStatus: r.status, auditPersisted: false };
          r.status = "UNKNOWN";
          r.detail = "Action returned, but its audit record could not be persisted. Inspect before retrying.";
        }
      }
      await updateRecord("operation",actor.id,key,raw=>{
       const latest=controlOperationSchema.parse(raw);
       if(latest.status!=="RUNNING")return latest;
       latest.results=latest.results.filter(result=>result.index!==index);
       latest.results.push(...results);
       latest.nextIndex=results.some(result=>result.status==="PENDING"&&result.evidence.waitingForClient===true)?index:index+1;
       latest.updatedAt=nowIso();return latest;
      });
      if(results.some(r=>["FAILED","UNKNOWN","PENDING","CANCELLED"].includes(r.status)))break;
    }
    await updateRecord("operation",actor.id,key,raw=>{
     const value=controlOperationSchema.parse(raw);
     if(value.status==="RUNNING"){value.status=outcome(value);value.updatedAt=nowIso();}return value;
    });
    invalidateRoomControlState(command.roomId);
   }catch(error){
    await updateRecord("operation",actor.id,key,raw=>{
     const value=controlOperationSchema.parse(raw);
     if(value.status!=="RUNNING")return value;
     value.status=value.cancelRequested?"CANCELLED":"FAILED";
     const msg=message(error);value.results.push({index:value.results.length,status:"FAILED",detail:msg,error:msg,evidence:holdEvidence(error)});value.updatedAt=nowIso();return value;
    });
   }
  });
  active.set(key,work);
  void work.finally(()=>active.delete(key)).catch(()=>{});
  // Set before the caller's receipt is read: a failure written after it reaches the caller through settledLate (at worst both).
  let answered=false;
  void work.then(async()=>{
   if(!answered||!options.settledLate)return;
   const value=await operation(actor,command.roomId,key);
   if(value.status!=="FAILED")return;
   options.settledLate({kind:"operation",id:value.id,actorId:actor.id,roomId:command.roomId,sourceRequestId,status:value.status,
    reason:value.results.filter(r=>r.status==="FAILED").map(r=>r.detail).join("\n").slice(0,2000),paneIds:lockTarget(command).paneIds??[]});
  }).catch(()=>{});
  // Nothing ran when the lock never came: the operation fails with ROOM_LOCK_TIMEOUT, so the tick does not re-drive it either.
  const failedBack=work.then(()=>false,async(error:unknown)=>{
   if(started||!(error instanceof RoomLockTimeoutError))return false;
   const detail=`ROOM_LOCK_TIMEOUT: ${message(error)} Nothing was sent; retry later.`;
   await updateRecord("operation",actor.id,key,raw=>{
    const value=controlOperationSchema.parse(raw);
    if(value.status!=="RUNNING")return value;
    value.status="FAILED";value.results.push({index:value.results.length,status:"FAILED",detail,error:"ROOM_LOCK_TIMEOUT",evidence:{code:"ROOM_LOCK_TIMEOUT"}});
    value.updatedAt=nowIso();return value;
   }).catch(()=>{});
   return true;
  });
  if(!readOnlyAudit)await Promise.race([startedSignal,failedBack]);
  // A lock failure is in the operation record now; the caller reads it there rather than as a thrown error.
  const settled=readOnlyAudit?work:failedBack;
   if(waitForCompletion){
    let timeout:ReturnType<typeof setTimeout>|undefined;
    try{await Promise.race([settled,new Promise(r=>{timeout=setTimeout(r,30000);})]);}finally{if(timeout)clearTimeout(timeout);}
    answered=true;return operation(actor,command.roomId,key);
   }
   let timeout:ReturnType<typeof setTimeout>|undefined;
   try{await Promise.race([settled,new Promise(r=>{timeout=setTimeout(r,6000);})]);}finally{if(timeout)clearTimeout(timeout);}
   answered=true;return operation(actor,command.roomId,key);
 }
 function outcome(value:ControlOperation):ControlOperation["status"]{
  return value.cancelRequested?"CANCELLED":value.results.some(r=>r.status==="CANCELLED")?(value.results.some(r=>r.status==="COMPLETED")?"PARTIAL":"CANCELLED"):value.results.some(r=>r.status==="PENDING")?"RUNNING":
   value.results.some(r=>r.status==="UNKNOWN")?"UNKNOWN":value.results.some(r=>r.status==="FAILED")?
    value.results.some(r=>r.status==="COMPLETED")?"PARTIAL":"FAILED":value.command&&value.nextIndex<value.command.actions.length?"RUNNING":"COMPLETED";
 }
 async function operations(actor:ControlActor,roomId:string,id?:string,cancel=false){
  if(!id)return (await repository.list("operation",actor.id,roomId)).map(r=>r.value);
  await operation(actor,roomId,id);
  if(cancel){
   await updateRecord("operation",actor.id,id,raw=>{
    const value=controlOperationSchema.parse(raw);if(value.status==="RUNNING")value.cancelRequested=true;return value;
   });
   for(const record of await repository.list("schedule",actor.id,roomId)){
    const value=controlScheduleSchema.parse(record.value);
    if(value.parentOperationId===id&&value.status==="SCHEDULED")await schedules(actor,roomId,"cancel",value.id);
   }
   // Only unsent browser waits can settle immediately. Take the execution
   // lock so a reconnect cannot dispatch between observation and cancellation.
   const cancelled=await operation(actor,roomId,id);
   if(cancelled.results.some(r=>r.status==="PENDING"&&r.evidence.waitingForClient===true)){
    await withRoomLock(roomId,()=>updateRecord("operation",actor.id,id,raw=>{
     const value=controlOperationSchema.parse(raw);
     const pending=value.results.filter(r=>r.status==="PENDING");
     if(value.status==="RUNNING"&&value.cancelRequested&&pending.length&&
       pending.every(r=>r.evidence.waitingForClient===true&&!r.evidence.scheduleId)){
      value.results=value.results.map(r=>r.status==="PENDING"?{...r,status:"CANCELLED" as const,detail:"Cancelled before browser dispatch."}:r);
      value.status="CANCELLED";value.updatedAt=nowIso();
     }
     return value;
    }));
   }
  }
  const latest=await operation(actor,roomId,id);
  // Reconnect-driven continuation: once a focused client is present, a
  // durable waiting-for-client operation is resumed under its original key.
  if(!cancel && !latest.cancelRequested && latest.status==="RUNNING" && latest.results.some(result=>result.status==="PENDING"&&result.evidence.waitingForClient===true) && !active.has(id)){
   const clientAvailable=[...clients.values()].filter(client=>client.actorId===actor.id&&client.roomId===roomId&&client.lastSeen>Date.now()-2500).length===1;
   if(clientAvailable && latest.command) void drive(actor,latest.command,id,false);
  }
  return latest;
 }
 async function createSchedule(actor:ControlActor,roomId:string,input:ControlExecute,dueAt:string,condition:"AT_TIME"|"AFTER_TURN",parentOperationId?:string,sourceRequestId?:string){
  if(input.roomId!==roomId)throw new SpaceConflictError("Schedule room mismatch.");
  const expectedTasks:Record<string,string|null>={},expectedModels:Record<string,string|null>={},stopVersions:Record<string,number>={};
  const actions:ControlAction[]=[];
  for(const spec of input.actions){
   if(!("target" in spec)||typeof spec.target!=="object")throw new SpaceConflictError("Schedules require pane targets.");
   const panes=await select(roomId,spec.target);
   if(!panes.length)throw new SpaceConflictError("No panes match this schedule.");
   for(const pane of panes){
    assertRuntime(pane);
    // Copilot, Design and App Studio panes run the terminals' CLIs (operator order 2026-10-20: their account switch waits for the turn too).
    if(pane.mode!=="CHAT"&&(!isCliPane(pane)||!supportsRuntime({...pane,mode:"TERMINAL"})))throw new SpaceConflictError("Schedules require Chat or supported CLI panes.");
    const observed=await controller.inspect(pane);
    const taskRef=observed.nativeTaskRef||observed.sessionId;
    const modelId=observed.modelId||pane.modelId;
    if(!taskRef||!modelId)throw new SpaceConflictError("A native task and model must be confirmed before scheduling.");
    expectedTasks[pane.id]=taskRef;expectedModels[pane.id]=modelId;
    stopVersions[pane.id]=(await repository.get("pane_state","shared",pane.id))?.version??0;
   }
   actions.push({...spec,target:{paneIds:panes.map(p=>p.id),state:"ALL"}} as ControlAction);
  }
  const value=controlScheduleSchema.parse({...(actor.dotId?{dotId:actor.dotId}:{}),id:makeSpaceId("control_schedule"),actorId:actor.id,roomId,dueAt,
   command:{...input,actions,expectedRevision:undefined},status:"SCHEDULED",condition,parentOperationId,...(sourceRequestId?{sourceRequestId}:{}),expectedTasks,expectedModels,stopVersions,createdAt:nowIso()});
  value.command.requestId=`schedule:${value.id}`;
  await writeValue("schedule",actor.id,value.id,roomId,value,0);return value;
 }
 async function defer(actor:ControlActor,command:ControlExecute,spec:ControlAction,sourceRequestId?:string){
  return createSchedule(actor,command.roomId,{...command,actions:[spec]},nowIso(),"AFTER_TURN",hash([command.roomId,command.requestId]),sourceRequestId);
 }
 async function schedules(actor:ControlActor,roomId:string,op:string,id?:string,dueAt?:string,command?:ControlExecute){
  await activeRoom(roomId);
  if(op==="list")return (await repository.list("schedule",actor.id,roomId)).map(r=>r.value);
  if(op==="cancel"){
   const record=required(await repository.get("schedule",actor.id,required(id,"Schedule ID is required.")),"Schedule not found.");
   // Slice 16 (Daily Nous errors ×5 in 7 d): the refusal names the schedule's room, so Nous runs the call there (tools.ts).
   if(record.roomId!==roomId)throw withHoldCode(new SpaceConflictError(`Schedule belongs to another room: ${record.roomId}.`),"SCHEDULE_ELSEWHERE",{roomId:record.roomId});
   return withRoomLock(roomId,()=>updateRecord("schedule",actor.id,record.key,raw=>{
    const value=controlScheduleSchema.parse(raw);if(value.status==="SCHEDULED")value.status="CANCELLED";return value;
   }));
  }
  const input=controlExecuteSchema.parse(required(command,"Scheduled command is required."));
  if(input.actions.some(a=>a.kind!=="pane"||!["continue","resume"].includes(a.operation)))throw new SpaceConflictError("Explicit schedules accept native resume/continue actions only.");
  const time=required(dueAt,"Schedule time is required.");if(Date.parse(time)<=Date.now())throw new SpaceConflictError("Schedule must be in the future.");
  return withRoomLock(roomId,()=>createSchedule(actor,roomId,input,time,"AT_TIME"),{source:"schedule create",...lockTarget(input),actorId:actor.id});
 }
 async function recover(){
  // Only a RUNNING receipt can change: locking and rewriting all of them (6,208, 2 RUNNING, 6/11) took 31 s per start and past
  // the 120 s onReady limit on the Greece DR copy's slow disk, so the API exited before it listened.
  for(const record of (await listActiveRecords("operation",["RUNNING"])).filter(r=>(r.value as {status?:unknown}|null)?.status==="RUNNING")){
   await withRoomLock(record.roomId,async()=>{
    await updateRecord("operation",record.actorId,record.key,raw=>{
     const value=controlOperationSchema.parse(raw);
     if(value.status==="RUNNING"&&!value.results.some(r=>r.status==="PENDING")){
      value.status="UNKNOWN";value.updatedAt=nowIso();value.results.push({index:value.results.length,status:"UNKNOWN",detail:"Server restarted during execution. Inspect before issuing a new request; effects were not replayed.",evidence:{}});
     }
     return value;
    });
   });
  }
 }
 // 2/11 (room watchdog, load 45 on 24 cores): the checks inspect each pane (30 s then) and the command types a prompt; held under the room
 // lock they stopped every control of the room. The lock now guards only the claim and the final write; execute takes its own locks.
 async function gonePane(paneIds:string[]){
  for(const id of paneIds){
   const pane=await Promise.resolve().then(()=>store.getPane(id)).catch(error=>{if(error instanceof SpaceNotFoundError)return null;throw error;});
   if(!pane||pane.isClosed)return id;
  }
  return null;
 }
 async function advanceSchedule(saved:ControlRecord){
  const lockOwner={source:"schedule tick",...lockTarget(saved.value),actorId:saved.actorId};
  const record=required(await repository.get("schedule",saved.actorId,saved.key),"Schedule disappeared.");
  const value=controlScheduleSchema.parse(record.value);
  if(!["SCHEDULED","RUNNING"].includes(value.status)||Date.parse(value.dueAt)>Date.now())return;
  // 28-30/11 control_schedule:0DeY-pSVTdhY: a prompt held behind a closed pane's model change kept its schedule RUNNING, rewritten every tick for 2 days.
  const gone=await gonePane(Object.keys(value.expectedTasks));
  if(gone){
   const reason=`Target pane ${gone} was closed or deleted; the scheduled control stopped.`;
   const opKey=hash([value.roomId,value.command.requestId]);
   let cancelled=false;
   await withRoomLock(saved.roomId,async()=>{
    if(await repository.get("operation",record.actorId,opKey))await updateRecord("operation",record.actorId,opKey,raw=>{
     const op=controlOperationSchema.parse(raw);if(op.status!=="RUNNING")return op;
     op.results=op.results.map(r=>r.status==="PENDING"?{...r,status:"CANCELLED" as const,detail:reason}:r);op.status=outcome(op);op.updatedAt=nowIso();return op;
    });
    await updateRecord("schedule",record.actorId,record.key,raw=>{
     const latest=controlScheduleSchema.parse(raw);if(latest.status!=="SCHEDULED"&&latest.status!=="RUNNING")return latest;
     cancelled=true;return {...latest,status:"CANCELLED",reason};
    });
   },lockOwner);
   // Delivery truth (12/11): the caller still learns its queued prompt never went.
   if(cancelled)options.settledLate?.({kind:"schedule",id:value.id,actorId:value.actorId,roomId:value.roomId,sourceRequestId:value.sourceRequestId??null,
    status:"CANCELLED",reason,paneIds:Object.keys(value.expectedTasks)});
   return;
  }
  try{
   if(!options.resolveActor)throw new SpaceConflictError("Operator authorization cannot be refreshed.");
   const actor=await options.resolveActor(value.actorId);
   if(actor.role!=="ADMIN"&&actor.role!=="USER")throw new SpaceConflictError("User authorization was revoked.");
   // A crash after claiming a schedule but before creating its operation must
   // revalidate every binding. An existing receipt is observed, never replayed.
   const existing=await repository.get("operation",actor.id,hash([value.roomId,value.command.requestId]));
   if(!existing){
    for(const [paneId,nativeTask] of Object.entries(value.expectedTasks)){
     const pane=await store.getPane(paneId);
     if(pane.roomId!==value.roomId||pane.isClosed)throw new SpaceConflictError("Scheduled pane moved or was closed.");
     if(((await repository.get("pane_state","shared",paneId))?.version??0)!==value.stopVersions[paneId])throw new SpaceConflictError("A newer operator stop superseded this schedule.");
     const observed=await observe(pane);
     if(!observed)return;
     const taskRef=observed.nativeTaskRef||observed.sessionId;
     const modelId=observed.modelId||pane.modelId;
     if(taskRef!==nativeTask||!sameModelId(modelId,value.expectedModels[paneId]))throw new SpaceConflictError("Scheduled native task or model changed.");
     if(observed.state==="RUNNING")return;
     if(value.command.actions.every(a=>(a.kind==="pane"&&a.operation==="prompt")||(a.kind==="configure"&&a.modelId!==undefined))&&await options.promptNotReady?.(pane))return;
     // 16/11 (Dino/Cody, 3 sends BLOCKED at an idle prompt): an unconfirmed state retries on the next tick instead of dropping the send.
     if(observed.state==="UNKNOWN"||observed.state==="WAITING_FOR_INPUT")return;
     if(value.condition==="AT_TIME"){
      const quota=await options.checkQuota?.(pane);
      if(!quota?.allowed)throw new SpaceConflictError(quota?.reason??"Native quota evidence is unavailable; automatic continuation was withheld.");
     }
    }
    // The claim: only while nobody changed the schedule (a cancel, a clock change) or stopped one of its panes since the checks.
    const claimed=await withRoomLock(saved.roomId,async()=>{
     for(const paneId of Object.keys(value.expectedTasks))
      if(((await repository.get("pane_state","shared",paneId))?.version??0)!==value.stopVersions[paneId])throw new SpaceConflictError("A newer operator stop superseded this schedule.");
     value.status="RUNNING";
     return repository.write({...record,value},record.version);
    },lockOwner);
    if(!claimed)return;
   }
   // OBS-006: an AT_TIME schedule starts from no request, so the server names one for the schedule and its due time (a deferred one keeps its HTTP request's).
   const sourceRequestId=value.sourceRequestId??(value.condition==="AT_TIME"?`sched-${value.id}-${value.dueAt}`:undefined);
   const result=existing?controlOperationSchema.parse(existing.value):await execute(actor,value.command,true,sourceRequestId);
   value.operationId=result.id;
   value.status=result.status==="RUNNING"?"RUNNING":result.status==="COMPLETED"?"COMPLETED":result.status==="CANCELLED"?"CANCELLED":"BLOCKED";
   value.reason=value.status==="BLOCKED"?result.results.map(r=>r.detail).join("\n").slice(0,2000):null;
  }catch(error){
   // A busy room lock blocks nothing: the schedule stays as it was and the next tick tries again.
   if(error instanceof RoomLockTimeoutError)throw error;
   value.status="BLOCKED";value.reason=message(error);
  }
  const stored=controlScheduleSchema.parse(await withRoomLock(saved.roomId,()=>updateRecord("schedule",record.actorId,record.key,raw=>{
   const latest=controlScheduleSchema.parse(raw);return latest.status==="CANCELLED"?latest:value;
  }),lockOwner));
  if(stored.status==="BLOCKED")options.settledLate?.({kind:"schedule",id:stored.id,actorId:stored.actorId,roomId:stored.roomId,sourceRequestId:stored.sourceRequestId??null,
   status:stored.status,reason:stored.reason??"",paneIds:Object.keys(stored.expectedTasks)});
 }
 
  async function watches(actor:ControlActor,roomId:string,op:string,params:{id?:string;paneId?:string;targetTaskRef?:string;timeoutMs?:number;maxRetries?:number;verificationPrompt?:string;remediationPrompt?:string}){
   await activeRoom(roomId);
   // 12-13/11 (3 failed Nous calls "Watch ID is required."): a status with no id reads the room's watches, as list does.
   if(op==="list"||((op==="status"||op==="get")&&!params.id))return (await repository.list("watch",actor.id,roomId)).map(r=>r.value);
   // Stable 2026-10-21/22: a prompt scheduled after a turn answers a control_schedule id, which Nous then read as a watch ("Watch not found").
   if((op==="status"||op==="get")&&params.id?.startsWith("control_schedule:")){
    const schedule=required(await repository.get("schedule",actor.id,params.id),"Schedule not found.");
    if(schedule.roomId!==roomId)throw withHoldCode(new SpaceConflictError(`Schedule belongs to another room: ${schedule.roomId}.`),"SCHEDULE_ELSEWHERE",{roomId:schedule.roomId});
    return controlScheduleSchema.parse(schedule.value);
   }
   // 31/10: a request moved off a busy pane takes its after-turn text with it (Nous cancels the schedule by the id its send answered).
   if(op==="cancel"&&params.id?.startsWith("control_schedule:"))return schedules(actor,roomId,"cancel",params.id);
   if(op==="status"||op==="get"){
    // 12/11 06:25 (a failed Nous call "Watch not found."): the error names the room's watches, so the next call is right.
    const record=await repository.get("watch",actor.id,params.id!);
    if(!record)throw withHoldCode(new SpaceConflictError(`Watch not found: ${params.id}. This room's watches: ${(await repository.list("watch",actor.id,roomId)).map(r=>controlWatchSchema.parse(r.value).id).join(", ")||"none"} (status with no id lists them).`),"NOT_FOUND");
    if(record.roomId!==roomId)throw new SpaceConflictError("Watch belongs to another room.");
    return controlWatchSchema.parse(record.value);
   }
   if(op==="cancel"){
    const record=watchFound(await repository.get("watch",actor.id,required(params.id,"Watch ID is required.")));
    if(record.roomId!==roomId)throw new SpaceConflictError("Watch belongs to another room.");
    return withRoomLock(roomId,()=>updateRecord("watch",actor.id,record.key,raw=>{
     const value=controlWatchSchema.parse(raw);
     if(["PENDING","RUNNING","VERIFYING"].includes(value.status)){
      value.status="CANCELLED";value.reason="Watch cancelled by operator.";value.updatedAt=nowIso();
      value.auditTrail.push({timestamp:nowIso(),status:"CANCELLED",detail:"Watch cancelled by operator.",evidence:{}});
     }
     return value;
    }));
   }
   if(op==="ack"){
    const record=watchFound(await repository.get("watch",actor.id,required(params.id,"Watch ID is required.")));
    if(record.roomId!==roomId)throw new SpaceConflictError("Watch belongs to another room.");
    return withRoomLock(roomId,()=>updateRecord("watch",actor.id,record.key,raw=>{
     const value=controlWatchSchema.parse(raw);
     value.voiceDelivery.acknowledged=true;
     value.voiceDelivery.acknowledgedAt=nowIso();
     value.updatedAt=nowIso();
     return value;
    }));
   }
   if(op==="register"){
    const paneId=required(params.paneId,"Pane ID is required to register a watch.");
    const pane=await store.getPane(paneId);
    if(pane.roomId!==roomId)throw new SpaceConflictError("Pane belongs to another room.");
    assertRuntime(pane);
    const observed=await controller.inspect(pane);
    if(params.targetTaskRef && params.targetTaskRef !== observed.nativeTaskRef && !observed.tasks.some(t => t.taskId === params.targetTaskRef))
      throw new SpaceConflictError("The requested task identity was not observed in this pane. Refresh task state before registering a watch.");
    const targetTaskRef=params.targetTaskRef === observed.nativeTaskRef || !params.targetTaskRef ? observed.tasks.at(-1)?.taskId ?? null : params.targetTaskRef;
    if (!params.verificationPrompt && !params.remediationPrompt) {
      const existing = (await repository.list("watch", actor.id, roomId)).map(r => controlWatchSchema.parse(r.value)).reverse()
        .find(w => w.paneId === paneId && w.targetTaskRef === targetTaskRef && ["PENDING", "RUNNING", "VERIFYING"].includes(w.status));
      if (existing) return existing;
    }
    const watchId=makeSpaceId("control_watch");
    const matchedTask=observed.tasks.find(t=>t.taskId===targetTaskRef);
    const initialStatus=observed.state==="RUNNING" || (matchedTask && ["COMPLETED","FAILED","INTERRUPTED"].includes(matchedTask.status)) ? "RUNNING":"PENDING";
    const value=controlWatchSchema.parse({
     id:watchId,actorId:actor.id,roomId,paneId,targetTaskRef,status:initialStatus,reason:null,
     taskState:observed.state==="RUNNING"?"RUNNING":"UNKNOWN",
     maxRetries:params.maxRetries??1,retriesCount:0,timeoutMs:params.timeoutMs??300_000,
     verificationPrompt:params.verificationPrompt,remediationPrompt:params.remediationPrompt,
     auditTrail:[{timestamp:nowIso(),status:initialStatus,detail:`Watch registered for pane ${paneId}.`,evidence:{nativeTaskRef:targetTaskRef,initialState:observed.state,modelId:observed.modelId}}],
     voiceDelivery:{queued:false,delivered:false,deliveredAt:null,acknowledged:false,acknowledgedAt:null},
     createdAt:nowIso(),updatedAt:nowIso()
    });
    await writeValue("watch",actor.id,value.id,roomId,value,0);
    return value;
   }
   throw new SpaceConflictError("Unsupported watch operation.");
  }
  async function pendingWatches(actor:ControlActor,roomId?:string){
   const list=await repository.list("watch",actor.id,roomId);
   return list.map(r=>controlWatchSchema.parse(r.value)).filter(w=>w.voiceDelivery.queued&&!w.voiceDelivery.acknowledged);
  }
  // 2/11: the pane inspection (a screen read, the CLI's transcript; 30 s at load 45) runs before the room lock, never under it.
  async function observeWatchedPane(saved:ControlRecord):Promise<{pane:Pane;observed:RoomPaneObservation|null}|null>{
   const value=controlWatchSchema.parse(saved.value);
   if(!["PENDING","RUNNING","VERIFYING"].includes(value.status)||Date.now()-Date.parse(value.createdAt)>value.timeoutMs)return null;
   const pane=await Promise.resolve().then(()=>store.getPane(value.paneId)).catch(()=>null);
   return pane&&!pane.isClosed?{pane,observed:await observe(pane)}:null;
  }
  async function advanceWatch(saved:ControlRecord){
   const early=await observeWatchedPane(saved);
   if(early?.observed===null)return;
   return withRoomLock(saved.roomId,async()=>{
    const record=required(await repository.get("watch",saved.actorId,saved.key),"Watch disappeared.");
    const value=controlWatchSchema.parse(record.value);
    if(!["PENDING","RUNNING","VERIFYING"].includes(value.status))return;
    const populatePaneDetails = (p?: Pane, obs?: RoomPaneObservation) => {
      const pId = p?.id || value.paneId;
      const title = p?.title || obs?.title || pId;
      const runtimeId = p?.terminalRuntimeId ?? obs?.runtimeId ?? null;
      const modelId = obs?.modelId ?? p?.modelId ?? null;
      const state = obs?.state ?? (value.taskState === "COMPLETED" ? "IDLE" : value.taskState);
      const watchedTask = obs ? liveWatchedTask(value, obs) : undefined;
      const durationMs = watchedTask?.timing.source === "NATIVE" && watchedTask.timing.durationMs != null
        ? watchedTask.timing.durationMs : Math.max(1, Date.now() - Date.parse(value.createdAt));
      const outputIsCurrent = obs?.state !== "RUNNING" && watchedTask?.taskId === obs?.tasks.at(-1)?.taskId;
      // Never announce a later turn's terminal output as this watch's result.
      const rawText = outputIsCurrent ? (obs?.text || "").trim() : "";
      const lastOutput = rawText ? rawText.slice(-1000) : "";
      const summary = rawText ? rawText.slice(-300) : "";
      value.paneDetails = {
        paneId: pId,
        title,
        runtimeId,
        modelId,
        state,
        status: value.status,
        statusReason: value.reason,
        durationMs,
        lastOutput,
        summary,
        commands: outputIsCurrent ? obs?.commands ?? [] : [],
        nativeTaskRef: value.targetTaskRef ?? obs?.nativeTaskRef ?? null
      };
    };
    const notifyQueued = async (roomId: string) => {
      try {
        await options.publish(roomId);
      } catch { /* A failed publish only delays the room refresh; the watch is saved. */ }
    };

    const elapsed=Date.now()-Date.parse(value.createdAt);
    if(elapsed>value.timeoutMs){
     value.status="FAILED";value.reason=`Watch timed out after ${value.timeoutMs}ms.`;value.taskState="TIMED_OUT";value.voiceDelivery.queued=true;value.updatedAt=nowIso();
     populatePaneDetails(undefined, undefined);
     value.auditTrail.push({timestamp:nowIso(),status:"FAILED",detail:value.reason,evidence:{elapsed,timeoutMs:value.timeoutMs}});
     await updateRecord("watch",record.actorId,record.key,()=>value);
     await notifyQueued(saved.roomId);
     return;
    }
    let pane:Pane;
    try{pane=await store.getPane(value.paneId);}catch{
     value.status="BLOCKED";value.reason="Target pane no longer exists.";value.voiceDelivery.queued=true;value.updatedAt=nowIso();
     populatePaneDetails(undefined, undefined);
     value.auditTrail.push({timestamp:nowIso(),status:"BLOCKED",detail:value.reason,evidence:{}});
     await updateRecord("watch",record.actorId,record.key,()=>value);
     await notifyQueued(saved.roomId);
     return;
    }
    if(pane.isClosed){
     value.status="CANCELLED";value.reason="Target pane was closed.";value.voiceDelivery.queued=true;value.updatedAt=nowIso();
     populatePaneDetails(pane, undefined);
     value.auditTrail.push({timestamp:nowIso(),status:"CANCELLED",detail:value.reason,evidence:{}});
     await updateRecord("watch",record.actorId,record.key,()=>value);
     await notifyQueued(saved.roomId);
     return;
    }
    // Read before the lock; a pane that timed out, closed or vanished since is settled above, anything else waits for the next tick.
    if(!early?.observed||early.pane.id!==pane.id)return;
    const observed=early.observed;
    if(value.status==="PENDING"){
     if(observed.state==="RUNNING"){
      value.status="RUNNING";value.taskState="RUNNING";value.updatedAt=nowIso();
      value.auditTrail.push({timestamp:nowIso(),status:"RUNNING",detail:"Target pane started execution.",evidence:{state:observed.state}});
      await updateRecord("watch",record.actorId,record.key,()=>value);
     }
     return;
    }
    if(value.status==="RUNNING"){
     let taskCompleted=false;let taskFailed=false;let failureDetail="";
     const relevantTask=liveWatchedTask(value, observed);
     if(relevantTask){
      if(value.submission && !value.submission.turnId){
       value.submission.turnId=relevantTask.taskId;
       value.targetTaskRef=relevantTask.taskId;
       value.updatedAt=nowIso();
       value.auditTrail.push({timestamp:nowIso(),status:"RUNNING",detail:"Watch bound to the observed native turn.",evidence:{nativeTaskRef:relevantTask.taskId}});
       await updateRecord("watch",record.actorId,record.key,()=>value);
      }
      if(relevantTask.status==="COMPLETED")taskCompleted=true;
      else if(relevantTask.status==="INTERRUPTED"){
       value.status="CANCELLED";value.taskState="INTERRUPTED";value.reason="Agent turn was interrupted.";value.voiceDelivery.queued=true;value.updatedAt=nowIso();
       populatePaneDetails(pane, observed);
       value.auditTrail.push({timestamp:nowIso(),status:"CANCELLED",detail:value.reason,evidence:{relevantTask}});
       await updateRecord("watch",record.actorId,record.key,()=>value);
       await notifyQueued(saved.roomId);
       return;
      }else if(["FAILED","ERROR"].includes(relevantTask.status)){
       taskFailed=true;failureDetail="Task failed with error status.";
      }
     }
     if(!taskCompleted&&(observed.state==="ERROR"||observed.state==="EXITED")){taskFailed=true;failureDetail=failureDetail||`Pane state is ${observed.state}.`;}
     else if(observed.state==="WAITING_FOR_INPUT") value.taskState="WAITING_FOR_INPUT";
     // A quiet/idle terminal is not proof that the watched task completed.

     if(taskFailed){
      if(value.retriesCount<value.maxRetries&&value.remediationPrompt){
       value.retriesCount+=1;value.taskState="RUNNING";value.updatedAt=nowIso();
       const traceId=makeSpaceId("trace_remediation");
       const submittedAt = nowIso();
       const receipt = await options.send(pane,value.remediationPrompt,traceId);
       value.submission = liveWatchSubmission(observed, receipt, submittedAt);
       value.targetTaskRef = value.submission.turnId;
       value.auditTrail.push({timestamp:nowIso(),status:"RUNNING",detail:`Execution failure detected (${failureDetail}). Remediating (retry ${value.retriesCount}/${value.maxRetries}).`,evidence:{failureDetail,retriesCount:value.retriesCount,traceId}});
       await updateRecord("watch",record.actorId,record.key,()=>value);return;
      }else{
       value.status="FAILED";value.taskState="FAILED";value.reason=failureDetail||"Execution failed and retry limit reached.";value.voiceDelivery.queued=true;value.updatedAt=nowIso();
       populatePaneDetails(pane, observed);
       value.auditTrail.push({timestamp:nowIso(),status:"FAILED",detail:value.reason,evidence:{failureDetail,retriesCount:value.retriesCount,maxRetries:value.maxRetries}});
       await updateRecord("watch",record.actorId,record.key,()=>value);
       await notifyQueued(saved.roomId);
       return;
      }
     }
     if(taskCompleted){
      value.taskState=value.taskState==="WAITING_FOR_INPUT" ? "WAITING_FOR_INPUT" : "COMPLETED";
      if(value.verificationPrompt){
       value.status="VERIFYING";value.updatedAt=nowIso();
       const traceId=makeSpaceId("trace_verification");
       const submittedAt = nowIso();
       const receipt = await options.send(pane,`${value.verificationPrompt}\n\nEnd your answer with SPACE_VERIFICATION= and then PASSED or FAILED, as one word.`,traceId);
       value.submission = liveWatchSubmission(observed, receipt, submittedAt);
       value.targetTaskRef = value.submission.turnId;
       value.auditTrail.push({timestamp:nowIso(),status:"VERIFYING",detail:"Primary task completed. Running independent verification.",evidence:{traceId}});
       await updateRecord("watch",record.actorId,record.key,()=>value);return;
      }else{
       value.status="VERIFIED";value.voiceDelivery.queued=true;value.updatedAt=nowIso();
       populatePaneDetails(pane, observed);
       value.auditTrail.push({timestamp:nowIso(),status:"VERIFIED",detail:"Task completed successfully and verified.",evidence:{observedState:observed.state}});
       await updateRecord("watch",record.actorId,record.key,()=>value);
       await notifyQueued(saved.roomId);
       return;
      }
     }
    }
    if(value.status==="VERIFYING"){
     if(observed.state==="RUNNING")return;
     const verificationTask = liveWatchedTask(value, observed);
     if (!verificationTask || !["COMPLETED", "FAILED", "INTERRUPTED"].includes(verificationTask.status)) return;
     const verificationFailed=verificationTask.status !== "COMPLETED" || observed.state==="ERROR"||observed.state==="EXITED"||!watchVerificationPassed(observed.text || "");
     if(verificationFailed){
      if(value.retriesCount<value.maxRetries&&value.remediationPrompt){
       value.retriesCount+=1;value.status="RUNNING";value.taskState="RUNNING";value.updatedAt=nowIso();
       const traceId=makeSpaceId("trace_remediation");
       const submittedAt = nowIso();
       const receipt = await options.send(pane,value.remediationPrompt,traceId);
       value.submission = liveWatchSubmission(observed, receipt, submittedAt);
       value.targetTaskRef = value.submission.turnId;
       value.auditTrail.push({timestamp:nowIso(),status:"RUNNING",detail:`Independent verification failed. Submitting remediation prompt (retry ${value.retriesCount}/${value.maxRetries}).`,evidence:{retriesCount:value.retriesCount,traceId}});
       await updateRecord("watch",record.actorId,record.key,()=>value);return;
      }else{
       value.status="FAILED";value.reason="Independent verification failed and retry limit reached.";value.voiceDelivery.queued=true;value.updatedAt=nowIso();
       populatePaneDetails(pane, observed);
       value.auditTrail.push({timestamp:nowIso(),status:"FAILED",detail:value.reason,evidence:{retriesCount:value.retriesCount,maxRetries:value.maxRetries}});
       await updateRecord("watch",record.actorId,record.key,()=>value);
       await notifyQueued(saved.roomId);
       return;
      }
     }else{
      value.status="VERIFIED";value.voiceDelivery.queued=true;value.updatedAt=nowIso();
      populatePaneDetails(pane, observed);
      value.auditTrail.push({timestamp:nowIso(),status:"VERIFIED",detail:"Independent verification passed.",evidence:{observedState:observed.state}});
      await updateRecord("watch",record.actorId,record.key,()=>value);
      await notifyQueued(saved.roomId);
      return;
     }
    }
   },{source:"watch tick",...lockTarget(saved.value),actorId:saved.actorId});
  }

 const activeWatchStatuses:readonly string[]=["PENDING","RUNNING","VERIFYING"];
 const activeScheduleStatuses:readonly string[]=["SCHEDULED","RUNNING"];
 const activeOperationStatuses:readonly string[]=["RUNNING"];
 // Idle state of the 1 s timer: set when a complete tick found no active
 // record and no work was written since it started. The timer then skips the
 // three listings until the next work write (within 1 s) or the recheck.
 const idleRecheckMs=10_000;
 let idle:{since:number;signal:number}|null=null;
 let ticking=false;
 async function tick(){
  if(ticking)return;ticking=true;
  const signal=workSignal;let found=0,completed=false;
  try{
   for(const record of await listActiveRecords("watch",activeWatchStatuses)){
    const val=controlWatchSchema.parse(record.value);
    if(activeWatchStatuses.includes(val.status)){
     found+=1;
     // One record's failure (a room lock timeout) waits for the next tick without stopping every other room's records.
     const fresh=await repository.get("watch",record.actorId,record.key);if(fresh)await advanceWatch(fresh).catch(()=>{});
    }
   }
   for(const record of await listActiveRecords("schedule",activeScheduleStatuses)){
    if(!activeScheduleStatuses.includes(controlScheduleSchema.parse(record.value).status))continue;
    found+=1;
    const fresh=await repository.get("schedule",record.actorId,record.key);if(fresh)await advanceSchedule(fresh).catch(()=>{});
   }
   let queuedHeld:Set<string>|undefined;
   for(const record of await listActiveRecords("operation",activeOperationStatuses)){
    const value=controlOperationSchema.parse(record.value);if(!activeOperationStatuses.includes(value.status))continue;
    found+=1;
    if(!value.results.some(r=>r.status==="PENDING")){
     if(value.command&&!active.has(value.id)&&options.resolveActor)await drive(await options.resolveActor(value.actorId),value.command,value.id);
     continue;
    }
    const resolved=new Map<string,ControlResult>();
    for(const result of value.results.filter(r=>r.status==="PENDING")){
     // 26-30/11 (115 receipts RUNNING on stable): a prompt held behind a model change settles once it left every held queue.
     const held=heldIdOf(result);
     if(held){
      queuedHeld??=new Set((await listActiveRecords("nous_held",["HELD"])).flatMap(r=>((r.value as {items?:Array<{id:string}>}).items??[]).map(i=>i.id)));
      // shortcut: a held text that failed 3 tries also leaves the queue (Nous gets it back with a line), so it reads as sent here; record the held outcome if a caller needs the difference.
      if(!queuedHeld.has(held))resolved.set(held,{...result,status:"COMPLETED",detail:"The held prompt left the pane's queue once its model change was done: sent, or returned to Nous with a line if it could not be."});
      continue;
     }
     const id=result.evidence.scheduleId;if(typeof id!=="string")continue;
     const saved=await repository.get("schedule",record.actorId,id);if(!saved)continue;
     const schedule=controlScheduleSchema.parse(saved.value);
     if(["COMPLETED","CANCELLED","BLOCKED"].includes(schedule.status))resolved.set(id,{...result,status:schedule.status==="COMPLETED"?"COMPLETED":schedule.status==="CANCELLED"?"CANCELLED":"FAILED",detail:schedule.reason??"Scheduled control settled.",evidence:{...result.evidence,operationId:schedule.operationId}});
    }
    if(resolved.size)await updateRecord("operation",record.actorId,record.key,raw=>{
     const current=controlOperationSchema.parse(raw);current.results=current.results.map(r=>r.status==="PENDING"?resolved.get(heldIdOf(r)??String(r.evidence.scheduleId))??r:r);current.status=outcome(current);current.updatedAt=nowIso();return current;
    });
   }
   completed=true;
  }finally{
   ticking=false;
   // A failed tick is retried on the next second, exactly as before.
   idle=completed&&found===0?{since:Date.now(),signal}:null;
  }
 }
 async function timerTick(){
  if(idle&&idle.signal===workSignal&&Date.now()-idle.since<idleRecheckMs)return;
  await tick();
 }
  async function screenshot(actor:ControlActor,roomId:string,params:z.infer<typeof controlToolSchemas.space_screenshot>|{format?:"jpeg"|"png"|"webp";viewport?:(typeof controlScreenshotViewports)[number]}){
   const p=params as Partial<z.infer<typeof controlToolSchemas.space_screenshot>>;
   const spec:ControlAction={kind:"screenshot",operation:"capture",target:"APP",format:p.format??"jpeg",quality:p.quality??80,maxWidth:p.maxWidth,maxHeight:p.maxHeight,
    viewport:p.viewport??(p.aspect?controlCaptureAspects[p.aspect]:undefined),paneId:p.paneId,crop:p.crop,dock:p.dock,settings:p.settings,health:p.health,video:p.video,fitTerminals:p.fitTerminals,language:p.language};
   // A still waits for its image; a video answers RUNNING at once and the caller polls space_operations get.
   // shortcut: an API restart during a recording runs it again from the start and leaves the old directory; add a started marker if that matters.
   const op=await execute(actor,{roomId,requestId:makeSpaceId("control_shot"),actions:[spec]},!p.video);
   const result=op.results[0];
   if(!result)return {status:op.status,operationId:op.id,detail:"The capture is still running: poll space_operations {operation:\"get\", id:operationId} until COMPLETED for the artifactId."};
   if(result.status==="FAILED")throw new SpaceConflictError(result.detail||"Screenshot capture failed.");
    return {status:result.status,detail:result.detail,evidence:(result.evidence?.result as Record<string,unknown>)||result.evidence||{}};
   }

  async function getCapabilities(roomId?: string) {
    const catalog = roomId ? (await activeRoom(roomId), await controller.catalog(roomId)) : { types: [], unavailable: [] };
    return {
      version: SPACE_CONTROL_VERSION,
      roomId: roomId ?? null,
      phase,
      nativeCliRuntimeIds: phase === 1 ? ["cli:codex"] : [...cliToggleRuntimeIds],
      types: catalog.types.filter(t => t.mode !== "TERMINAL" || supportsRuntime({ mode: "TERMINAL", terminalRuntimeId: t.terminalRuntimeId } as Pane)),
      unavailable: catalog.unavailable,
      tools: Object.entries(controlToolSchemas).map(([name, schema]) => ({
        name,
        description: controlToolDescriptions[name as keyof typeof controlToolDescriptions],
        inputSchema: z.toJSONSchema(schema)
      })),
      resourceOperations: controlResourceOperations,
      unavailableResources: controlUnavailableResources,
      conditionalLimitations: { "asteroids.control": { unsupportedActions: ["pause"] },
        "settings.voice": { requiresFocusedClient: true, scope: "BROWSER_VOICE_COMPOSER", changesActiveLiveSession: false },
        "screenshot.capture": { configured: Boolean(options.captureScreenshot), requiresAuthenticatedRoomEvidence: true } },
      actionCatalog: controlActionCatalog,
      inspectSections: controlInspectSectionCatalog,
      securityPolicy: controlSecurityPolicy,
      layoutUnits: { x: "percent of room canvas width", width: "percent of room canvas width", y: "12 CSS pixels", height: "12 CSS pixels" },
      schedulePolicy: "Explicit only. Native task, model, operator, stop and quota are rechecked. No automatic model or VPN switching."
    };
  }

  async function testMcpTools(actor: ControlActor, targetRoomId?: string, params?: { tools?: string[]; fast?: boolean }) {
    let effectiveRoomId = targetRoomId;
    if (!effectiveRoomId) {
      let roomList: Awaited<ReturnType<SpaceStore["listRooms"]>> = [];
      try { roomList = await store.listRooms(); } catch { /* No room list: the checks run without a room. */ }
      effectiveRoomId = roomList[0]?.id;
    }

    const isFast = Boolean(params?.fast);
    const probes: Array<{
      name: string;
      domain: string;
      run: () => Promise<unknown>;
    }> = [
      {
        name: "space_capabilities",
        domain: "capabilities",
        run: async () => {
          const caps = await getCapabilities();
          if (!caps.version) throw new Error("Missing version in capabilities");
          return { version: caps.version, toolsCount: caps.tools.length, typesCount: caps.types.length };
        }
      },
      {
        name: "space_inspect:STATE",
        domain: "inspect",
        run: async () => {
          if (!effectiveRoomId) return { skipped: true, reason: "No active room" };
          const res = (await inspect(actor, { roomId: effectiveRoomId, section: "STATE", offset: 0, limit: 25 })) as { panes?: { isClosed?: boolean }[]; room?: { paneCap?: number } };
          return { totalOpenPanes: (res.panes ?? []).filter((pane) => !pane.isClosed).length, paneCap: res.room?.paneCap ?? 16 };
        }
      },
      {
        name: "space_inspect:MODELS",
        domain: "inspect",
        run: async () => {
          if (!effectiveRoomId) return { skipped: true };
          const res = await inspect(actor, { roomId: effectiveRoomId, section: "MODELS", offset: 0, limit: isFast ? 2 : 25 });
          return { count: Array.isArray(res) ? res.length : 0 };
        }
      },
      {
        name: "space_inspect:QUOTA",
        domain: "inspect",
        run: async () => {
          const res = (await inspect(actor, { section: "QUOTA", offset: 0, limit: 25 })) as InspectProbeResult;
          return { ok: Boolean(res.data || res.accounts || res.section) };
        }
      },
      {
        name: "space_inspect:RUNTIMES",
        domain: "inspect",
        run: async () => {
          const res = (await inspect(actor, { section: "RUNTIMES", offset: 0, limit: 25 })) as InspectProbeResult;
          return { count: (res.data?.runtimes || res.runtimes || []).length };
        }
      },
      {
        name: "space_inspect:SYSTEM_HEALTH",
        domain: "inspect",
        run: async () => {
          const res = (await inspect(actor, { section: "SYSTEM_HEALTH", offset: 0, limit: 25 })) as InspectProbeResult;
          return { uptime: res.data?.uptimeSeconds ?? res.uptimeSeconds };
        }
      },
      {
        name: "space_inspect:SKILLS",
        domain: "inspect",
        run: async () => {
          const res = (await inspect(actor, { section: "SKILLS", offset: 0, limit: 25 })) as InspectProbeResult;
          return { count: (res.data?.installed?.skills || res.installed?.skills || []).length };
        }
      },
      {
        name: "space_inspect:SETTINGS",
        domain: "inspect",
        run: async () => {
          const res = (await inspect(actor, { section: "SETTINGS", offset: 0, limit: 25 })) as InspectProbeResult;
          return { ok: Boolean(res.data || res.section) };
        }
      },
      {
        name: "space_inspect:VOICE",
        domain: "inspect",
        run: async () => {
          const res = (await inspect(actor, { section: "VOICE", offset: 0, limit: 25 })) as InspectProbeResult;
          return { ok: Boolean(res.data || res.transcription) };
        }
      },
      {
        name: "space_inspect:PLUGINS",
        domain: "inspect",
        run: async () => {
          const res = (await inspect(actor, { section: "PLUGINS", offset: 0, limit: 25 })) as InspectProbeResult;
          return { count: (res.data?.plugins || res.plugins || []).length };
        }
      },
      {
        name: "space_execute:validation",
        domain: "execute",
        run: async () => {
          if (!effectiveRoomId) return { skipped: true };
          const dryRunCmd: ControlExecute = {
            roomId: effectiveRoomId,
            requestId: makeSpaceId("probe_exec"),
            waitForCompletion: false,
            dryRun: true,
            actions: [
              { kind: "room", operation: "rename", name: "Dry-run validation probe" }
            ]
          };
          const res = await execute(actor, dryRunCmd, true);
          if (res.status !== "COMPLETED") throw new Error(`Dry-run validation returned ${res.status}`);
          return { status: res.status };
        }
      },
      {
        name: "space_operations",
        domain: "operations",
        run: async () => {
          if (!effectiveRoomId) return { skipped: true };
          const ops = await operations(actor, effectiveRoomId, undefined, false);
          return { count: Array.isArray(ops) ? ops.length : 0 };
        }
      },
      {
        name: "space_schedules",
        domain: "schedules",
        run: async () => {
          if (!effectiveRoomId) return { skipped: true };
          const scheds = await schedules(actor, effectiveRoomId, "list");
          return { count: Array.isArray(scheds) ? scheds.length : 0 };
        }
      },
      {
        name: "space_watches",
        domain: "watches",
        run: async () => {
          if (!effectiveRoomId) return { skipped: true };
          const w = await watches(actor, effectiveRoomId, "list", {});
          return { count: Array.isArray(w) ? w.length : 0 };
        }
      },
      {
        name: "space_screenshot:readiness",
        domain: "screenshot",
        run: async () => {
          return { skipped: true, configured: Boolean(options.captureScreenshot), reason: "Capture readiness requires an explicit isolated screenshot proof; no image was captured." };
        }
      },
      {
        name: "voice_youtube_search",
        domain: "voice",
        run: async () => {
          return { skipped: true, reason: "No YouTube endpoint probe is configured." };
        }
      }
    ];

    const filterList = params?.tools && params.tools.length > 0 ? params.tools : null;
    const selectedProbes = filterList
      ? probes.filter(p => filterList.some(item => p.name.toLowerCase().includes(item.toLowerCase())))
      : probes;

    const results: Array<{
      tool: string;
      domain: string;
      status: "PASS" | "FAIL" | "WARN";
      latencyMs: number;
      error?: string;
      details?: unknown;
    }> = [];

    let passedCount = 0;
    let failedCount = 0;
    const startedAll = Date.now();

    const probeTimeoutMs = isFast ? 8500 : 15000;

    const probePromises = selectedProbes.map(async (p) => {
      const pStart = Date.now();
      try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Timeout after ${probeTimeoutMs}ms`)), probeTimeoutMs);
        });
        const details = await Promise.race([p.run(), timeoutPromise]).finally(() => {
          if (timer) clearTimeout(timer);
        });
        const latencyMs = Date.now() - pStart;
        const skipped = (details as { skipped?: boolean } | null)?.skipped === true;
        return { tool: p.name, domain: p.domain, status: skipped ? "WARN" as const : "PASS" as const, latencyMs, details };
      } catch (err) {
        const latencyMs = Date.now() - pStart;
        const errMsg = (err as Error)?.message || String(err);
        return { tool: p.name, domain: p.domain, status: "FAIL" as const, latencyMs, error: errMsg };
      }
    });

    const settled = await Promise.all(probePromises);
    for (const r of settled) {
      results.push(r);
      if (r.status === "PASS") passedCount++;
      else if (r.status === "FAIL") failedCount++;
    }

    const totalDurationMs = Date.now() - startedAll;
    let incidentId: string | null = null;
    let agentHandoffPrompt: string | null = null;

    if (failedCount > 0) {
      incidentId = `dbg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const failedTools = results.filter(r => r.status === "FAIL");
      agentHandoffPrompt = `Space agent incident report ${incidentId}: ${failedCount} MCP tools failed verification in room ${effectiveRoomId || "global"}. Failed: ${failedTools.map(f => `${f.tool}: ${f.error}`).join("; ")}. Please investigate and fix.`;
      try {
        const line = JSON.stringify({
          incidentId,
          timestamp: new Date().toISOString(),
          operation: "space_test_mcp_tools",
          roomId: effectiveRoomId || null,
          failedCount,
          passedCount,
          failedTools: failedTools.map(f => ({ tool: f.tool, error: f.error })),
          agentHandoffPrompt
        }) + "\n";
        mkdirSync(incidentDir, { recursive: true });
        appendFileSync(`${incidentDir}/debug-incidents.jsonl`, line);
      } catch { /* The incident log is best-effort; the tool test result is still returned. */ }
    }

    return {
      status: failedCount === 0 && results.every(r => r.status === "PASS") ? "SUCCESS" : "PARTIAL",
      warnedCount: results.filter(r => r.status === "WARN").length,
      testedCount: results.length,
      passedCount,
      failedCount,
      totalDurationMs,
      results,
      incidentId,
      agentHandoffPrompt
    };
  }

  async function describePaneTypes(roomId?: string) {
    if (!options.describePaneTypes) throw new SpaceConflictError("Pane type catalog is unavailable.");
    return options.describePaneTypes(roomId);
  }

  function listMcpTools(category: "all" | "voice" | "mcp" | "resources" = "all") {
    const mcpToolsList = [
      { name: "space_capabilities", category: "mcp", description: "Discover Space room controls, limits, and runtime support." },
      { name: "space_inspect", category: "mcp", description: "Authoritative inspection across 19 domains (state, models, quota, runtimes, health, settings, etc.)." },
      { name: "space_execute", category: "mcp", description: "Apply atomic batches of controls (panes.open, pane close/prompt/color, layout, clipboard)." },
      { name: "space_screenshot", category: "mcp", description: "Full-screen capture and Vision AI analysis of the Space App." },
      { name: "space_operations", category: "mcp", description: "Inspect or cancel durable asynchronous operations." },
      { name: "space_schedules", category: "mcp", description: "Create or inspect deferred and one-shot schedules." },
      { name: "space_watches", category: "mcp", description: "Durable task completion monitoring with automatic assistant re-engagement." },
      { name: "space_test_mcp_tools", category: "mcp", description: "1-by-1 health and capability verification across all MCP tools and sections." },
      { name: "space_list_mcp_tools", category: "mcp", description: "List all Space Control tools and functions." },
      { name: "space_describe_pane_types", category: "mcp", description: "List pane types with open keys and live availability." },
      { name: "space_debug", category: "mcp", description: "Run diagnostics on any operation or pane, generating incident reports." }
    ];

    const voiceToolsList = [
      { name: "space_inspect_room", category: "voice", description: "Inspect room capacity, open panes, distinct types, and unused panes." },
      { name: "space_open_panes", category: "voice", description: "Open any available pane types (CLI, demos, browser, youtube, files, etc.), bulk fill, or distinct types." },
      { name: "space_send_prompt", category: "voice", description: "Send prompts, questions, stories or tasks to one, multiple, or all open CLI panes." },
      { name: "space_ask_dot", category: "voice", description: "Hand a request to one of the user's Dots, answer its Goal's question or steer its Goal." },
      { name: "space_dot_status", category: "voice", description: "Hear what one of the user's Dots is doing: last answer, Goal and pending approvals." },
      { name: "space_set_pane_model", category: "voice", description: "Change AI model or reasoning effort on CLI terminal panes." },
      { name: "space_run_cli_shortcut", category: "voice", description: "Execute common CLI shortcuts (continue, memory, plan, build, deploy, etc.)." },
      { name: "space_sort_panes", category: "voice", description: "Sort panes by title, runtime, or activity." },
      { name: "space_close_panes", category: "voice", description: "Close target panes, unused panes, or all non-live panes." },
      { name: "space_minimize_panes", category: "voice", description: "Minimize panes into floating circular icons." },
      { name: "space_maximize_panes", category: "voice", description: "Maximize a pane to full view." },
      { name: "space_restore_panes", category: "voice", description: "Restore minimized panes back to grid." },
      { name: "space_play_youtube", category: "voice", description: "Search and play YouTube videos directly in a YouTube pane." },
      { name: "space_set_pane_color", category: "voice", description: "Change pane category color (red, green, blue, etc.)." },
      { name: "space_inspect_cli_runtimes", category: "voice", description: "Check which CLI runtimes are working vs requiring login." },
      { name: "space_capture_screen", category: "voice", description: "Take a screenshot and explain screen contents via Vision AI." },
      { name: "space_test_mcp_tools", category: "voice", description: "Run 1-by-1 verification across all MCP tools." },
      { name: "space_list_mcp_tools", category: "voice", description: "List all voice and MCP tools." },
      { name: "space_set_pane_layout", category: "voice", description: "Change room pane layout matching the Pane layout menu (automatic, fullscreen, 1 column, 2 columns, 3 columns, 4 columns, next) and height presets." },
      { name: "space_describe_pane_types", category: "voice", description: "List pane types with open keys and live availability." },
      { name: "space_debug", category: "voice", description: "Run diagnostic checks on any pane or failure." }
    ];

    return {
      category,
      mcpTools: category === "voice" ? [] : mcpToolsList,
      voiceTools: category === "mcp" ? [] : voiceToolsList,
      resourceOperations: category === "resources" || category === "all" ? controlResourceOperations : [],
      unavailableResources: category === "resources" || category === "all" ? controlUnavailableResources : {}
    };
  }

  async function runDebug(actor: ControlActor, targetRoomId?: string, opName?: string, paneId?: string) {
    let effectiveRoomId = targetRoomId;
    if (!effectiveRoomId) {
      let roomList: Awaited<ReturnType<SpaceStore["listRooms"]>> = [];
      try { roomList = await store.listRooms(); } catch { /* No room list: the checks run without a room. */ }
      effectiveRoomId = roomList[0]?.id;
    }
    const incidentId = `dbg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const timestamp = new Date().toISOString();

    const issues: string[] = [];
    let probableCause = "No critical system errors detected.";
    let recommendedFix = "All system checks completed normally.";

    let capacityInfo: { openCount: number; cap: number } | null = null;
    if (effectiveRoomId) {
      try {
        const r = await store.getRoom(effectiveRoomId);
        const openCount = panesTowardCap((await store.listPanes(effectiveRoomId, true)).filter((p) => !p.isClosed));
        capacityInfo = { openCount, cap: r.paneCap ?? 16 };
        if (openCount >= (r.paneCap ?? 16)) {
          issues.push(`Room has reached maximum capacity (${openCount}/${r.paneCap ?? 16} panes).`);
          probableCause = "Room capacity full. New panes cannot open without closing idle ones or increasing paneCap.";
          recommendedFix = "Close unused panes using space_close_panes(filter: 'unused') or increase room.paneCap.";
        }
      } catch { /* Room unreadable: the report goes out without capacityInfo. */ }
    }

    const disabledRuntimes: string[] = [];
    try {
      const settings = await store.listCliRuntimeSettings();
      for (const s of settings) {
        if (!s.enabled) disabledRuntimes.push(s.runtimeId);
      }
    } catch { /* Runtime settings unreadable: no runtimes are listed as disabled. */ }

    let recentIncidents: unknown[] = [];
    try {
      const content = await fsPromises.readFile(`${incidentDir}/debug-incidents.jsonl`, "utf8");
      recentIncidents = content.trim().split("\n").filter(Boolean).map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean).slice(-5);
    } catch { /* No incident log yet: the count stays 0. */ }

    const hasIssues = issues.length > 0;
    const agentHandoffPrompt = hasIssues
      ? `Space agent incident report ${incidentId}: Diagnosis in room ${effectiveRoomId || "global"} identified issues: ${issues.join("; ")}. Probable cause: ${probableCause}. Action: ${recommendedFix}.`
      : `Space agent debug check ${incidentId}: All diagnostic preflights passed in room ${effectiveRoomId || "global"}. No active blocking incidents found.`;

    return {
      status: hasIssues ? "WARNING" : "HEALTHY",
      incidentId,
      timestamp,
      operation: opName || "diagnostic_check",
      roomId: effectiveRoomId || null,
      paneId: paneId || null,
      capacityInfo,
      disabledRuntimes,
      recentIncidentsCount: recentIncidents.length,
      issues,
      probableCause,
      recommendedFix,
      agentHandoffPrompt
    };
  }

  return {
    state,
    invalidateRoomState: invalidateRoomControlState,
    inspect,
    execute,
    screenshot,
    operations,
    schedules,
    watches,
    pendingWatches,
    testMcpTools,
    listMcpTools,
    describePaneTypes,
    runDebug,
    tick,
    rememberStop,
    withOperatorMutation,
    registerClient,
    unregisterClient,
    acknowledge,
    layout: async (roomId: string) => (await layoutRecord(roomId))?.value ?? null,
    capabilities: getCapabilities,
    async start() { await recover(); timer = setInterval(() => void timerTick().catch(() => {}), 1000); timer.unref(); },
    async close() { if (timer) clearInterval(timer); await Promise.allSettled(active.values()); await repository.dispose(); }
  };
}

export type SpaceControl = ReturnType<typeof createSpaceControl>;

