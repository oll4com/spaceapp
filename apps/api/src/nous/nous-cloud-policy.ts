import { nousCloudPolicySchema, type NOUS_CLOUD_ROUTES, type NousCloudPolicy } from "@space/contracts";

type Route = typeof NOUS_CLOUD_ROUTES[number];
/** A box's Gateway steps when the admin's policy names none (operator 28/11: background turns stay on the cheap model). */
export const NOUS_CLOUD_BUILT_IN_ROUTES: { operator: Route[]; background: Route[] } = { operator: ["claude", "gemini", "auto"], background: ["gemini"] };
/** Technical: the box asks again at most this often, failed asks included, so a Gateway that does not answer slows one turn per window. */
const POLICY_TTL_MS = 5 * 60_000;
const POLICY_TIMEOUT_MS = 3_000;

/**
 * The nouscloud.example admin's policy for this box (Space Gateway `nousCloudPolicy`, read with the box's own key). When the Gateway does not
 * answer, the last policy read stays; with none read yet, the built-in order runs.
 */
export function createNousCloudPolicyReader(fetchImpl: typeof fetch = fetch, now: () => number = Date.now) {
  let last: { at: number; policy: NousCloudPolicy } | null = null;
  const read = async (gateway: { baseUrl: string; apiKey: string }): Promise<NousCloudPolicy> => {
    if (last && now() - last.at < POLICY_TTL_MS) return last.policy;
    const fresh = await fetchImpl(`${gateway.baseUrl.replace(/\/$/, "")}/policy`, { headers: { authorization: `Bearer ${gateway.apiKey}` }, signal: AbortSignal.timeout(POLICY_TIMEOUT_MS) })
      .then(async (answer) => (answer.ok ? nousCloudPolicySchema.parse(((await answer.json()) as { policy?: unknown }).policy) : null))
      .catch(() => null);
    last = { at: now(), policy: fresh ?? last?.policy ?? {} };
    return last.policy;
  };
  return {
    read,
    routes: async (gateway: { baseUrl: string; apiKey: string }, operator: boolean): Promise<Route[]> =>
      (await read(gateway)).turns?.[operator ? "operator" : "background"] ?? NOUS_CLOUD_BUILT_IN_ROUTES[operator ? "operator" : "background"]
  };
}
export const nousCloudPolicyReader = createNousCloudPolicyReader();
