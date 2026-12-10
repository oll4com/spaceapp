/**
 * Operator 7/12 21:52 BKK (nous_msg:09ea03ad, engproj:VDxfdzYuXq6b): the Z.ai $300 grant takes the light non-code helper work Flash 3.8 on
 * Antigravity did. glm-5.4 is the newest GLM at the $1.4/$4.4 per 1M tier (key-pools.ts paidOnGrant); a 12k-token OpenCode turn cost $0.017 on 7/12.
 * A leaf module (tokens.ts reads it): the send guard is busy-pane-guard.ts glmCodeGuard.
 */
export const GLM_HELPER_MODEL = "space-gateway-zai/glm-5.4";
/** Space Gateway's Z.ai row in the provider rooms (api-provider-balance-services.ts gatewayPoolProviderAccounts). */
const ZAI_ROOM = "gateway-zai";

type Rooms = ReadonlyArray<{ key: string; accounts: number; api?: { exhausted: boolean } | null }>;
/** Whether the grant still serves: its pool has a serving account and the ledger has not marked it spent (the Gateway's 90% stop answers 402 apart). */
export const glmGrantOpen = (rooms: Rooms): boolean => rooms.some((room) => room.key === ZAI_ROOM && room.accounts > 0 && !room.api?.exhausted);

export const GLM_HELPER_NEXT = `an OpenCode pane on Z.ai GLM (space_open_panes type opencode: Space sets ${GLM_HELPER_MODEL}, paid by the $300 grant; non-code only)`;

/** A pane on a GLM model takes no code work (CODE_MODEL_RULE), as a Flash or Antigravity pane. */
export const glmPane = (pane: { modelId?: string | null }): boolean => /(?:^|[/:])glm-/i.test(pane.modelId ?? "");

/** space_open_panes: whether its OpenCode panes open on GLM (an OpenCode type asked and the grant serves). */
export async function glmOpening(types: string[], rooms: () => Promise<Rooms> | undefined): Promise<boolean> {
  return types.some((type) => /^open ?code$/i.test(type.trim())) && glmGrantOpen(await Promise.resolve().then(rooms).catch(() => undefined) ?? []);
}

/** A new OpenCode pane starts on big-pickle: each one opened gets the GLM model (held until its CLI starts; freeZenGuard holds work until then). */
export async function withGlmModel<T extends { ok: boolean; result: string }>(glm: boolean, outcome: T, setModel: (pane: string) => Promise<{ result: string }>): Promise<T> {
  if (!glm || !outcome.ok) return outcome;
  const set = await Promise.all([...new Set(outcome.result.match(/pane:[\w-]+/g) ?? [])].map(async (pane) => `${pane}: ${(await setModel(pane)).result}`));
  return { ...outcome, result: `${outcome.result}\nGLM helper model ${GLM_HELPER_MODEL} (non-code work only):\n${set.join("\n")}` };
}
