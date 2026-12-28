import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect,it,vi } from 'vitest';
import { createManagedPickerSnapshot } from '../src/managed-picker-snapshot.js';
import { managedCatalogModels, verifiedPickerCatalog } from '../src/gateway/managed-codex-catalog.js';
it('uses only published slugs and efforts and accepts no selectable models',()=>{
  expect(managedCatalogModels([])).toEqual([]);
  expect(managedCatalogModels([{slug:'live-alias',supported_reasoning_levels:[{effort:'extended'}],default_reasoning_level:null},
    {slug:'not-selectable',visibility:'hide'}])).toMatchObject([{id:'live-alias',defaultReasoningEffort:'extended',supportedReasoningEfforts:['extended']}]);
  expect(()=>managedCatalogModels([{slug:'bad'}])).toThrow();
});

it('removes Azure billing suffixes without renaming models from the subscription catalog',()=>{
  const row = {slug:'gpt-99-test', display_name:'gpt-99-test', supported_reasoning_levels:[]};
  expect(managedCatalogModels([{...row,description:'Azure OpenAI deployment (Azure credits)'}])).toMatchObject([{id:row.slug,displayName:'GPT-99 Test',description:'Azure OpenAI deployment'}]);
  expect(managedCatalogModels([row])).toMatchObject([{displayName:row.slug}]);
});

it('uses checked levels during Gateway handover without adding unavailable models or overriding native subscriptions',()=>{
  const row = {slug:'gpt-6.3-astra',display_name:'gpt-6.3-astra',description:'Azure OpenAI deployment',
    default_reasoning_level:'xhigh', supported_reasoning_levels:[{effort:'xhigh'}]};
  const efforts = ['low','medium','high','xhigh','max'];
  const probes = [row.slug,'missing','native'].map(id=>({id,model:id,efforts}));
  expect(managedCatalogModels([row,{...row,slug:'gpt-4.1'},{...row,slug:'native',description:'Native'}],probes,['gpt-4.1'])).toMatchObject([
    {id:row.slug,supportedReasoningEfforts:efforts,reasoningOptions:efforts.map(reasoningEffort=>({reasoningEffort}))},
    {id:'native',supportedReasoningEfforts:['xhigh']}
  ]);
});

async function pickerOnDisk(models: ReturnType<typeof managedCatalogModels>) {
  const path = join(await mkdtemp(join(tmpdir(), 'picker-snapshot-')), 'managed.json');
  const read = vi.fn(async () => ({status:'managed' as const, models}));
  const snapshot = createManagedPickerSnapshot({path, read, now:()=>Date.parse('2026-12-18T01:49:00Z')});
  await snapshot.refresh();
  read.mockClear();
  return {path, read, snapshot, picker:{managed:snapshot.peek, acceptManaged:snapshot.accept}};
}
const row = (slug: string) => ({slug, supported_reasoning_levels:[{effort:'xhigh'}]});

it('(α) after a 409 the picker shows the live list the change read, with no further Gateway call (18/12)', async () => {
  const {path, read, snapshot, picker} = await pickerOnDisk(managedCatalogModels([row('gpt-6.3-astra'), row('gpt-6.1-sol')]));
  const live = {status:'managed' as const, models:managedCatalogModels([row('gpt-6.1-sol')])};
  const routed = await verifiedPickerCatalog(live, picker);
  // The route refuses gpt-6.3-astra (409): the live list it checks has no such model.
  expect(routed?.models.some(model => model.id === 'gpt-6.3-astra')).toBe(false);
  expect(snapshot.peek().models.map(model => model.id)).toEqual(['gpt-6.1-sol']);
  expect(JSON.parse(await readFile(path, 'utf8')).models.map((model: {id: string}) => model.id)).toEqual(['gpt-6.1-sol']);
  expect(read).not.toHaveBeenCalled();
  // Every account at its limit: the empty live list replaces the shown one, so the next pick is not a second 409 (18/12).
  await verifiedPickerCatalog({status:'managed', models:[]}, picker);
  expect(snapshot.peek().models).toEqual([]);
  // It does not hold the day: the next read asks the Gateway again.
  await snapshot.refresh();
  expect(read).toHaveBeenCalledOnce();
});

it('(β) a failed live read keeps the snapshot and checks the change against it', async () => {
  const {path, read, snapshot, picker} = await pickerOnDisk(managedCatalogModels([row('gpt-6.3-astra')]));
  const kept = await readFile(path, 'utf8');
  const routed = await verifiedPickerCatalog({status:'unavailable', models:[], reason:'gateway answered 503'}, picker);
  expect(routed?.models.map(model => model.id)).toEqual(['gpt-6.3-astra']);
  expect(snapshot.peek().models.map(model => model.id)).toEqual(['gpt-6.3-astra']);
  expect(await readFile(path, 'utf8')).toBe(kept);
  expect(read).not.toHaveBeenCalled();
  expect(await verifiedPickerCatalog({status:'unavailable', models:[]})).toMatchObject({status:'unavailable'});
  expect(await verifiedPickerCatalog(null, picker)).toBeNull();
});
