import type { ControlAction, RoomQuickCommand } from "@space/contracts";
type MusicCommand = Extract<RoomQuickCommand, { type: "MUSIC" }>;
export interface PlaybackTarget {
  roomId: string;
  kind: "YOUTUBE" | "MUSIC";
  playing: boolean;
  control?(command: Extract<ControlAction,{kind:"playback"}>): boolean | Promise<boolean>;
  run(command: MusicCommand): boolean | Promise<boolean>;
}
const targets = new Map<string, PlaybackTarget>();
export function registerRoomPlaybackTarget(id: string, target: PlaybackTarget) {
  targets.set(id, target);
  return () => { if (targets.get(id) === target) targets.delete(id); };
}
/** Resolve once a different target registers under `id` for `roomId` (null on timeout). */
export function waitForRoomPlaybackTarget(id: string, roomId: string, exclude: PlaybackTarget, timeoutMs = 10_000): Promise<PlaybackTarget | null> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const check = () => {
      const target = targets.get(id);
      if (target && target !== exclude && target.roomId === roomId) resolve(target);
      else if (Date.now() >= deadline) resolve(null);
      else setTimeout(check, 50);
    };
    check();
  });
}
export function inspectPlaybackTargets(roomId:string){return [...targets.entries()].filter(([,t])=>t.roomId===roomId).map(([id,t])=>({id,kind:t.kind,playing:t.playing}));}
export async function runExtendedPlaybackCommand(roomId:string,command:Extract<ControlAction,{kind:"playback"}>):Promise<boolean | { ok: boolean; evidence: Record<string, unknown> }>{
 const candidates=[...targets.entries()].filter(([id,t])=>t.roomId===roomId&&(!command.targetId||id===command.targetId)&&(command.target==="AUTO"||t.kind===command.target));
 if(candidates.length===0){
  return { ok: false, evidence: { applied: false, reason: "MISSING_PLAYER", detail: `No ${command.target} player is active in room.` } };
 }
 const playing=candidates.filter(([,t])=>t.playing);
 const youtube=candidates.filter(([,t])=>t.kind==="YOUTUBE");
 const music=candidates.filter(([,t])=>t.kind==="MUSIC");
 const targetEntries = command.targetId
   ? candidates
   : playing.length > 0
     ? playing
     : command.target === "YOUTUBE"
       ? youtube
       : command.target === "MUSIC"
         ? music
         : youtube.length > 0
           ? youtube
           : candidates;
 const target = targetEntries[0]?.[1];
 const targetId = targetEntries[0]?.[0];
 if(!target) return { ok: false, evidence: { applied: false, reason: "MISSING_TARGET", detail: "Playback target not found." } };
 let applied = false;
 if(target.control) applied = Boolean(await target.control(command));
 else if(["play","pause","next","previous"].includes(command.operation)) {
  applied = Boolean(await target.run({type:"MUSIC",action:command.operation.toUpperCase() as MusicCommand["action"],target:command.target==="MUSIC"?"AUTO":command.target}));
 }
 return {
  ok: applied,
  evidence: {
   applied,
   targetKind: target.kind,
   targetId,
   operation: command.operation,
   playing: target.playing,
   detail: applied ? `Client confirmed ${command.operation} on ${target.kind}.` : `Player could not apply ${command.operation}.`
  }
 };
}
