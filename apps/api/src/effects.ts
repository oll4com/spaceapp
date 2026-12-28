import { controlResourceOperations, type NousDecisionCategory } from "@space/contracts";

/**
 * Plan clipboard:eGnPLOrIPPAU Φ1.6: what a Nous tool or a Space Control operation does, declared by its type in one registry. The approval
 * policy (effectPolicy) reads these effects and the typed allowances, never the words of its arguments.
 */
export const EFFECTS = ["DESTRUCTIVE", "IRREVERSIBLE", "PAYMENT", "PURCHASE", "EXTERNAL_SEND", "ACCOUNT_CHANGE"] as const;
export type Effect = (typeof EFFECTS)[number];

const NONE: readonly Effect[] = [];
const DESTRUCTIVE: readonly Effect[] = ["DESTRUCTIVE"];
const SEND: readonly Effect[] = ["EXTERNAL_SEND"];

type ResourceOperation = (typeof controlResourceOperations)[number];
/** Every Space Control resource operation; one missing here is refused as destructive (controlEffects) and fails its test. */
export const RESOURCE_EFFECTS: Readonly<Record<ResourceOperation, readonly Effect[]>> = {
  "panes.open": NONE, "panes.move": NONE, "panes.split": NONE, "panes.update": NONE, "rooms.reorder": NONE,
  "browser.navigate": NONE, "browser.back": NONE, "browser.forward": NONE, "browser.reload": NONE, "browser.content": NONE,
  "links.list": NONE, "links.create": NONE, "links.update": NONE, "links.delete": DESTRUCTIVE, "skills.list": NONE, "skills.read": NONE,
  "tasks.list": NONE, "tasks.get": NONE, "tasks.create": NONE, "tasks.update": NONE, "tasks.delete": DESTRUCTIVE,
  "files.publish": SEND, "files.delete": DESTRUCTIVE, "media.publish": SEND, "media.delete": DESTRUCTIVE, "files.preview": NONE,
  "settings.providers": NONE, "settings.tools": NONE, "settings.task_titles": NONE, "settings.plugins": NONE, "settings.voice": NONE, "settings.appearance": NONE,
  "settings.snapshot": NONE, "settings.rollback": ["ACCOUNT_CHANGE"], "settings.update": ["ACCOUNT_CHANGE"], "models.list": NONE,
  "ops.status": NONE, "ops.logs": NONE, "ops.test": DESTRUCTIVE, "ops.verify": DESTRUCTIVE, "ops.deploy": DESTRUCTIVE, "ops.proof": DESTRUCTIVE, "access.cli": ["ACCOUNT_CHANGE"],
  "ui.theme": NONE, "ui.scale": NONE, "asteroids.control": NONE, "vnc.action": NONE
};

/** The other action kinds: one list for the whole kind, or one per operation. */
const KIND_EFFECTS: Readonly<Record<string, readonly Effect[] | Readonly<Record<string, readonly Effect[]>>>> = {
  room: DESTRUCTIVE, cli: ["ACCOUNT_CHANGE"], vpn: ["ACCOUNT_CHANGE"],
  pane: { close: DESTRUCTIVE, restart: DESTRUCTIVE, stop: DESTRUCTIVE, cancel: DESTRUCTIVE },
  clipboard: { delete: DESTRUCTIVE },
  configure: NONE, layout: NONE, playback: NONE, native_command: NONE, watch: NONE, screenshot: NONE
};

/** A Space Control action's effects by its kind and operation; an unknown kind or resource operation counts as destructive. */
export function controlEffects(kind: string, operation: string): readonly Effect[] {
  if (kind === "resource") return Object.hasOwn(RESOURCE_EFFECTS, operation) ? RESOURCE_EFFECTS[operation as ResourceOperation] : DESTRUCTIVE;
  if (!Object.hasOwn(KIND_EFFECTS, kind)) return DESTRUCTIVE;
  const effects = KIND_EFFECTS[kind]!;
  return Array.isArray(effects) ? effects as readonly Effect[] : (effects as Readonly<Record<string, readonly Effect[]>>)[operation] ?? NONE;
}

export interface EffectDecision { level: "RUN" | "ASK" | "REFUSE"; category: NousDecisionCategory }

/** What an effect needs: the operator's yes (its decision category), or a refusal under "Never buy". Exhaustive: a new effect fails to compile here. */
export function effectPolicy(effect: Effect, allow?: { neverBuy?: boolean }): EffectDecision {
  switch (effect) {
    case "DESTRUCTIVE":
    case "IRREVERSIBLE": // The yes needs the protection PIN too (service.answer).
    case "ACCOUNT_CHANGE":
      return { level: "ASK", category: "DESTRUCTIVE" };
    case "EXTERNAL_SEND":
    case "PAYMENT":
      return { level: "ASK", category: "EXTERNAL" };
    case "PURCHASE":
      return { level: allow?.neverBuy ? "REFUSE" : "ASK", category: "EXTERNAL" };
  }
}

const LEVEL = { RUN: 0, ASK: 1, REFUSE: 2 } as const;
/** The strictest decision over a set of effects; none runs. */
export function effectsPolicy(effects: readonly Effect[], allow?: { neverBuy?: boolean }): EffectDecision | null {
  return effects.map((effect) => effectPolicy(effect, allow)).reduce<EffectDecision | null>((worst, next) => !worst || LEVEL[next.level] > LEVEL[worst.level] ? next : worst, null);
}
