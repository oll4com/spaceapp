import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createDailyPickerCatalog } from '../src/daily-picker-catalog.js';
import { createPickerCatalogCache } from '../src/picker-catalog-cache.js';
import { createNativeCliModelCatalog } from '../src/cli-native-model-picker.js';

const model = (id: string) => ({id,displayName:id,isDefault:false,defaultReasoningEffort:'low',supportedReasoningEfforts:['low','high']});
const command = '/opt/spaceapp/bin/gemini-vscode-parity';
it('refreshes configured providers and profiles once, persists across restarts, and never fetches on menu reads', async () => {
  const dir = await mkdtemp(join(tmpdir(),'space-picker-'));
  const keptPath = join(dir,'native.json'), rankingPath = join(dir,'ranking.json');
  try {
    await writeFile(rankingPath, JSON.stringify({pickerProviders:{'space-gateway-down':{status:'unavailable'}},picker:{'space-gateway-sample/dead':{entry:{name:'dead'}}}}));
    const managed = vi.fn().mockResolvedValue({status:'managed',models:[model('future'),model('off')]});
    const poolModels = vi.fn(async () => ({data:[{models:['new']},{models:null}]}));
    const native = vi.fn(async (_command:string, profile?:string|null) => { if (profile === 'broken') throw new Error(); return [model('latest')]; });
    const runtime = (id:string) => ({id,detectedCommandPath:command,adapterStatus:'ENABLED',authState:'READY'});
    const serverCatalog = vi.fn();
    const input = {keptPath,rankingPath,managed,native,serverCatalog,chat:vi.fn(),enabled:async (id:string)=>id!=='cli:claude',
      registry:async()=>({data:['cli:gemini','cli:claude','cli:codex','cli:opencode'].map(runtime)}),
      store:{listCliAccountProfiles:()=>['main','work','broken'].map(profileId=>({profileId})),listActivePaneCliSessions:(runtimeId:string)=>[{runtimeId}]},
      gateway:()=>({poolModels,getSettings:async()=>({disabledModels:['off']})})} as unknown as Parameters<typeof createDailyPickerCatalog>[0];
    const picker = createDailyPickerCatalog(input);
    expect(picker.managed().status).toBe('unavailable');
    expect(managed).not.toHaveBeenCalled();
    const [one, two] = await Promise.all([picker.refresh(),picker.refresh()]);
    expect(one).toEqual(two); expect(one).toMatchObject({deferred:1,providers:1});
    expect(native.mock.calls.map(call=>call[1])).toEqual([null,'work','broken']);
    expect(serverCatalog).toHaveBeenCalledTimes(2); expect(poolModels).toHaveBeenCalledOnce();
    expect(picker.visible('space-gateway-down/any')).toBe(false);
    expect(picker.visible('space-gateway-sample/dead')).toBe(false);
    expect(picker.visible('space-gateway-another/dead')).toBe(true);
    for (let pane = 0; pane < 3; pane++) expect(picker.managed().models).toEqual([model('future')]);
    expect(managed).toHaveBeenCalledOnce();
    await vi.waitFor(async () => expect(JSON.parse(await readFile(keptPath,'utf8')).managed).toHaveLength(2));
    const after = createDailyPickerCatalog(input);
    await after.bootstrap(); expect(managed).toHaveBeenCalledOnce();
    expect(after.managed().models).toEqual([model('future')]);
    managed.mockResolvedValueOnce({status:'unavailable',models:[]});
    await after.refresh(); expect(after.managed().models).toHaveLength(1);
    after.update([]); expect(after.managed().models).toHaveLength(2);
    managed.mockResolvedValueOnce({status:'managed',models:[]});
    await after.refresh(); expect(after.managed()).toEqual({status:'managed',models:[]});
    await vi.waitFor(async () => expect(JSON.parse(await readFile(keptPath,'utf8')).managed).toEqual([]));
  } finally { await rm(dir,{recursive:true,force:true}); }
});

it('serves every pane on the previous native options during a scheduled refresh and after failures', async () => {
  const run = vi.fn().mockResolvedValueOnce({stdout:'v1-low\tV1 Low'}).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({stdout:'v2-high\tV2 High'});
  const load = createNativeCliModelCatalog({run,cache:createPickerCatalogCache()});
  const first = await load(command,null);
  const refresh = load(command,null,{force:true});
  expect(await load(command,'main')).toBe(first);
  await expect(refresh).rejects.toThrow(); expect(await load(command,null)).toBe(first);
  await load(command,null,{force:true}); expect((await load(command,null))[0]?.id).toBe('v2');
  expect(run).toHaveBeenCalledTimes(3);
});
