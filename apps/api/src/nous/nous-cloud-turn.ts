import { setTimeout as delay } from "node:timers/promises";
import type { CredentialHost } from "../cli-auth-transfer.js";
import { saysInstallRunning } from "../cli-adapters/notices.js";
import type { NousRunResult } from "./service.js";
import { nousCloudModelFamily } from "./nous-cloud-operator.js";
import { NOUS_CLOUD_BUILT_IN_ROUTES } from "./nous-cloud-policy.js";

const NOUS_CLOUD_PROBE_MS = 10_000;
const NOUS_GATEWAY_UNREACHABLE_STEP = "The Space Gateway did not answer.";
const NOUS_FREE_MODEL_REFUSED = "The CLI container answered on OpenCode's free model, which a Nous Cloud box never uses.";
type OpenCode = CredentialHost["openCodeAgentTools"];
/** Ends a box step's system prompt with its model's family (operator 29/11: «ποιο μοντέλο είναι αυτό», then «θελω απλα να γραφει claude»). */
export const withModelNote = (system: string, model: string) => `${system}\n\nThis answer runs on ${nousCloudModelFamily(model)}. When asked which model you are, `
  + `say ${nousCloudModelFamily(model)}; never name a version or the exact model.`;

/** The `auto` route is the key's Chat Completions auto: Codex once Claude has no room, so its answer names Codex (`space/auto` alone reads as Claude). */
const AUTO_ROUTE_MODEL = "space/codex-auto";

/**
 * A Nous Cloud turn's Gateway steps (operator 28/11; the nouscloud.example admin's policy may reorder them): the box's key on Claude, then on Gemini (Antigravity), then the key's Space Auto; one probe
 * serves them all. Only the operator's own turns take Claude or Auto (operator 27/11: background turns stay on the cheap models), so background work
 * never spends the key's daily budget they need (28/11: an INBOX turn and an operator turn spent the US$5 in 21 requests). Operator 27/11 «να έχει
 * πάντα διαθέσιμα μοντέλα»: 1/12 Claude had no room and Gemini 3.8 Flash answered 404, so every operator turn ended "every model is busy".
 */
export function nousCloudGatewaySteps(gateway: { baseUrl: string; apiKey: string }, openCode: OpenCode, tools: Parameters<OpenCode>[0], onText?: Parameters<OpenCode>[2], operator = true,
  routes = NOUS_CLOUD_BUILT_IN_ROUTES[operator ? "operator" : "background"]) {
  let reached: Promise<boolean> | undefined;
  return routes.map((route) => ({ label: route, run: async (step: AbortSignal): Promise<NousRunResult> => {
    // An unreachable Gateway (no route, blackholed) would hang the step to its end: any HTTP answer within the probe's time means it is there.
    reached ??= fetch(`${gateway.baseUrl.replace(/\/$/, "")}/models`, { headers: { authorization: `Bearer ${gateway.apiKey}` }, signal: AbortSignal.any([step, AbortSignal.timeout(NOUS_CLOUD_PROBE_MS)]) })
      .then(async (answer) => { await answer.body?.cancel(); return true; }, () => false);
    if (!await reached) throw Object.assign(new Error(NOUS_GATEWAY_UNREACHABLE_STEP), { code: "GATEWAY_UNREACHABLE" });
    const r = await openCode({ ...tools, system: withModelNote(tools.system, route === "auto" ? AUTO_ROUTE_MODEL : route), gateway: { ...gateway, route } }, step, onText);
    const used = Object.keys(r.tokens ?? {})[0] ?? route;
    // format: id-prefix
    const model = route === "auto" && /^(space\/)?auto$/.test(used) ? AUTO_ROUTE_MODEL : used;
    // A CLI container older than the Gateway turn (run-spaceapp 1.2.4) ignores `gateway` and answers on OpenCode's free model: never on a box (operator 29/11).
    if (model.startsWith("opencode/")) throw new Error(NOUS_FREE_MODEL_REFUSED);
    return { ...r, model };
  } }));
}


const INSTALL_POLL_MS = 2_000;
/**
 * A box's Claude Code step waits out an install another turn started (30/11 lab, reset box: a background turn installed Claude Code, the operator's
 * «Τι ώρα είναι;» gave way to a 20 s Gateway step that refused, then "busy": 29 s; the retry once installed took 5 s). Bounded by the step's own signal.
 */
export async function afterRunningInstall(run: () => Promise<NousRunResult>, step: AbortSignal, poll = INSTALL_POLL_MS): Promise<NousRunResult> {
  for (;;) {
    const result = await run().catch((error: unknown) => { if (!saysInstallRunning(error instanceof Error ? error.message : String(error))) throw error; return null; });
    if (result && !(result.isError && saysInstallRunning(result.text))) return result;
    await delay(poll, undefined, { signal: step });
  }
}
