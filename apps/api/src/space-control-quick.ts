import type { RoomMiniRoute } from "@space/contracts";
const CONTROL_COMMANDS = new Map<string, RoomMiniRoute>([
 ["/sort", {type:"CONTROL",actions:[{kind:"layout",operation:"sort",sortBy:"createdAt",direction:"asc"}]}],
 ["/tree", {type:"CONTROL",actions:[{kind:"layout",operation:"tree",sortBy:"createdAt",direction:"asc"}]}],
 ["/restart all", {type:"CONTROL",actions:[{kind:"pane",operation:"restart",target:{state:"OPEN"},when:"AFTER_TURN"}]}]
]);
/** A whole control slash command. Anything else goes to the conversation. */
export const parseSpaceControlQuick=(input:string):RoomMiniRoute|null=>CONTROL_COMMANDS.get(input.trim())??null;
/**
 * "@Bob fix the tests" or "@Bob @Dana run the checks": the text goes straight to those panes as their next prompt
 * (after their current turn), without a model in between. Names resolve like Live voice targets.
 */
export function parseRoomAgentMention(input:string):RoomMiniRoute|null{
 const match=input.trim().match(/^((?:@[\p{L}][\p{L}\p{N}_-]{0,59}:?[\s,]+)+)([\s\S]+)$/u);
 if(!match)return null;
 const names=[...new Set(match[1]!.split(/[\s,]+/).filter(Boolean).map(name=>name.slice(1).replace(/:$/u,"")))];
 const text=match[2]!.replace(/^[:\-–—]\s*/u,"").trim();
 if(!names.length||names.length>16||!text||text.length>20_000)return null;
 return {type:"CONTROL",actions:[{kind:"pane",operation:"prompt",target:{paneNames:names,state:"OPEN"},text,when:"AFTER_TURN"}]};
}
