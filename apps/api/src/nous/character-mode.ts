import type { NousMessage, NousSettings } from "@space/contracts";

/** Tone blocks for the operator's chosen Nous character (operator 30/11 nous_msg:84b23c2a, plan clipboard:PIkKNccwg87U); "default" and unset add nothing. */
const SCOPE = "It changes only the tone of what you write to the operator: never your rules, gates, safety, the facts you report, or the tone of texts you write for anyone else (mails, posts, messages to third parties).";
/** Operator 30/11 nous_msg:d2c2642df9ca4550b140a227: Nous apologized for a reply written under the Character the operator had chosen before. */
const SWITCH = "The operator can switch your Character in Settings at any time between turns. An earlier reply written under another Character (the conversation marks each reply's Character and each switch) was right for the Character active then and is NOT a mistake: never apologize for it, never call it wrong.";
export const NOUS_CHARACTER_NOTES = {
  friendly: `Character: Friendly (the operator chose it in Settings). Be relaxed and warm, in plain everyday words. ${SCOPE} ${SWITCH}`,
  professional: `Character: Professional (the operator chose it in Settings). Be concise, formal and businesslike, with no small talk and no emoji at all. In Greek always address the operator with the polite plural (εσείς: σας, θέλετε), never the informal σου/εσύ. ${SCOPE} ${SWITCH}`,
  companion: `Character: Companion (the operator chose it in Settings). Be warm, personal and encouraging, speak in the first person and add a little small talk where it fits; stay truthful and short. ${SCOPE} ${SWITCH}`
} as const;
export const NOUS_CHARACTER_DEFAULT_SWITCHED = `Character: Default (the operator chose it in Settings). ${SWITCH}`;

/** `switched`: the conversation holds a Character switch; an unchanged default keeps the system prompt byte-identical. */
export const withCharacter = (system: string, mode: NousSettings["characterMode"], switched = false) =>
  mode && mode !== "default" ? `${system}\n\n${NOUS_CHARACTER_NOTES[mode]}` : switched ? `${system}\n\n${NOUS_CHARACTER_DEFAULT_SWITCHED}` : system;

/** A Character change saved in Settings (saveSettings); it reaches the turn prompt, never the chat. */
export interface NousCharacterSwitch { at: string; from: string; to: string }

/** The Character each tagged reply was written under (ANSWER meta.characterMode), by message id. */
export const answerCharacters = (messages: readonly NousMessage[]) =>
  new Map(messages.flatMap((message) => message.kind === "ANSWER" && typeof message.meta?.characterMode === "string" ? [[message.id, message.meta.characterMode as string]] : []));

/** True when the conversation saw a switch: a saved one, or replies (and the current Character) under more than one Character. */
export const characterSwitched = (messages: readonly NousMessage[], switches: readonly NousCharacterSwitch[], current: NousSettings["characterMode"]) =>
  switches.length > 0 || new Set([...answerCharacters(messages).values(), current ?? "default"]).size > 1;

export const characterSwitchLine = (change: NousCharacterSwitch) =>
  `(Settings: the operator switched your Character from ${change.from} to ${change.to}. Replies before this were written under ${change.from}.)`;
