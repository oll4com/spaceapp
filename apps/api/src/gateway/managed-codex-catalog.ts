import { readAzureCodexCapabilities } from '../codex-azure-catalog.js';
import { gatewayModelDisabled, azureModelName, withoutAzureCreditSuffix, codexModelCatalogOptionSchema, type PaneCliModelSettings } from '@space/contracts';

/** The description the gateway's catalog gives an Azure OpenAI deployment. */
export const AZURE_DEPLOYMENT = 'Azure OpenAI deployment';
type Model = PaneCliModelSettings['models'][number];
export type ManagedCatalog = {status:'managed'|'legacy'|'unavailable'; models:Model[]; reason?:string};
export function managedCatalogModels(raw: unknown, legacyProbes: Awaited<ReturnType<typeof readAzureCodexCapabilities>> = [], disabled?: string[]): Model[] {
  if (!Array.isArray(raw)) throw new Error('Invalid Codex catalog');
  const probes = new Map(legacyProbes.filter(p => p.model === p.id && p.efforts.length).map(p => [p.id, p.efforts]));
  return raw.filter(row => row?.visibility !== 'hide' && !gatewayModelDisabled(row?.slug, disabled)).map(row => {
    if (!Array.isArray(row?.supported_reasoning_levels)) throw new Error('Invalid Codex efforts');
    const description = typeof row.description === 'string' ? withoutAzureCreditSuffix(row.description) : row.description;
    const verified = description === AZURE_DEPLOYMENT ? probes.get(row.slug) : undefined;
    const levels = verified?.map(effort => ({effort, description:effort})) ?? row.supported_reasoning_levels;
    const options = levels.map((level: {effort:string;description?:string}) => ({reasoningEffort:level.effort,description:level.description}));
    const efforts: string[] = options.map((level: {reasoningEffort:string}) => level.reasoningEffort);
    const name = description === AZURE_DEPLOYMENT && typeof row.slug === 'string' && typeof row.display_name === 'string'
      ? azureModelName(row.slug, row.display_name) : row.display_name || row.slug;
    return codexModelCatalogOptionSchema.parse({id:row.slug,displayName:name,description,
      defaultReasoningEffort:efforts.includes(row.default_reasoning_level) ? row.default_reasoning_level : efforts[0] ?? 'none',
      supportedReasoningEfforts:efforts.length ? efforts : ['none'],reasoningOptions:options,isDefault:row.is_default === true});
  });
}
// The API service cannot read the operator’s CLI credentials. The loopback-only catalog uses the Gateway’s existing internal auth.
export async function readManagedCatalog(): Promise<ManagedCatalog> {
  try {
    const origin = new URL(process.env.SPACE_GATEWAY_URL || 'http://127.0.0.1:4920');
    if (process.env.SPACE_INSTANCE === 'dev' && origin.port === '4920') throw new Error('dev must not read the stable gateway');
    if (!['127.0.0.1','[::1]'].includes(origin.hostname) || !['http:','https:'].includes(origin.protocol) || origin.username || origin.password) throw new Error('gateway URL is not a plain loopback URL');
    const token = process.env.SPACE_INTERNAL_API_TOKEN; if (!token) throw new Error('SPACE_INTERNAL_API_TOKEN is not set');
    const res = await fetch(`${origin.origin}/__space-gateway/admin/codex/pane-models`,{redirect:'error',signal:AbortSignal.timeout(25000),headers:{'x-space-internal-token':token}});
    if (res.status === 404 && res.headers.get('x-space-managed-codex') !== '1') { await res.body?.cancel(); return {status:'legacy',models:[]}; }
    if (!res.ok || res.headers.get('x-space-managed-codex') !== '1') throw new Error(`gateway answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
    // During a rolling upgrade the old listener still returns partial price flags for the very same live deployments.
    const probes = res.headers.get('x-space-azure-efforts') === '1' ? [] : await readAzureCodexCapabilities();
    return {status:'managed',models:managedCatalogModels((await res.json()).models, probes)};
  } catch (error) { return {status:'unavailable',models:[],reason:String(error).slice(0, 600)}; }
}

type PickerCatalog = { managed(): ManagedCatalog; acceptManaged(live: ManagedCatalog): Promise<unknown> };
// A live list becomes the picker's list (18/12); a failed live read falls back to the snapshot the operator was shown.
export async function verifiedPickerCatalog(live: ManagedCatalog | null, picker?: PickerCatalog) {
  if (live?.status === 'managed') await picker?.acceptManaged(live).catch(() => undefined);
  return live?.status === 'unavailable' ? picker?.managed() ?? live : live;
}
