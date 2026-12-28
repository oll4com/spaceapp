import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createDailyPickerCatalog } from '../src/daily-picker-catalog.js';
import { createPickerCatalogCache } from '../src/picker-catalog-cache.js';
import { createNativeCliModelCatalog } from '../src/cli-adapters/model-picker.js';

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
    let clock = '2026-12-17T06:30:00.000Z';
    const input = {now:()=>Date.parse(clock), keptPath,rankingPath,managed,native,serverCatalog,chat:vi.fn(),enabled:async (id:string)=>id!=='cli:claude',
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
    expect(picker.managed()).toMatchObject({lastRefreshedAt:clock,lastAttemptAt:clock});
    const after = createDailyPickerCatalog(input);
    await after.bootstrap(); await after.refresh(); expect(managed).toHaveBeenCalledOnce();
    expect(after.managed()).toEqual(picker.managed());
    const lastGood = clock;
    clock = '2026-12-18T06:30:00.000Z';
    managed.mockResolvedValueOnce({status:'unavailable',models:[]});
    await after.refresh();
    expect(after.managed()).toMatchObject({models:[model('future')],lastAttemptAt:clock,lastRefreshedAt:lastGood});
    // A failed read does not hold the day: the next run reads again (18/12).
    const restarted = createDailyPickerCatalog(input);
    await restarted.bootstrap(); await restarted.refresh();
    expect(restarted.managed()).toMatchObject({models:[model('future')],lastAttemptAt:clock,lastRefreshedAt:clock}); expect(managed).toHaveBeenCalledTimes(3);
    await restarted.refresh(); expect(managed).toHaveBeenCalledTimes(3);
    restarted.update([]); expect(restarted.managed().models).toHaveLength(2);
    clock = '2026-12-19T00:00:00.000Z';
    managed.mockResolvedValueOnce({status:'managed',models:[]});
    await restarted.refresh();
    expect(JSON.parse(await readFile(join(dir,'managed.json'),'utf8'))).toEqual({status:'managed',models:[],lastAttemptAt:clock,lastRefreshedAt:clock});
    // An empty catalog does not hold the day: the next restart asks again (operator 17/12).
    const empty = createDailyPickerCatalog(input); await empty.bootstrap();
    expect(managed).toHaveBeenCalledTimes(5);
    expect(empty.managed()).toMatchObject({status:'managed',models:[model('future')],lastAttemptAt:clock});
  } finally { await rm(dir,{recursive:true,force:true}); }
});

it('seeds an undated empty catalog and retries an empty failed attempt on the next restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'space-picker-'));
  try {
    const keptPath = join(dir, 'native.json');
    const managed = vi.fn().mockResolvedValueOnce({status:'unavailable', models:[]})
      .mockResolvedValueOnce({status:'managed', models:[model('ready')]});
    const clock = '2026-12-17T23:59:59.000Z';
    const input = {keptPath, managed, rankingPath:join(dir, 'ranking.json'), now:()=>Date.parse(clock),
      gateway:()=>({getSettings:async()=>({disabledModels:[]})})} as unknown as Parameters<typeof createDailyPickerCatalog>[0];
    await writeFile(keptPath, JSON.stringify({managed: [model('old')]}));
    const old = createDailyPickerCatalog(input);
    await old.bootstrap();
    expect(old.managed()).toMatchObject({models:[model('old')], lastAttemptAt:null, lastRefreshedAt:null});
    expect(managed).not.toHaveBeenCalled();
    await writeFile(keptPath, JSON.stringify({managed: []}));
    const first = createDailyPickerCatalog(input);
    await expect(first.bootstrap()).rejects.toThrow('Managed catalog unavailable');
    expect(first.managed()).toEqual({status:'unavailable', models:[], lastAttemptAt:clock, lastRefreshedAt:null});
    const after = createDailyPickerCatalog(input);
    await Promise.all([after.bootstrap(), after.bootstrap()]);
    expect(managed).toHaveBeenCalledTimes(2);
    expect(after.managed()).toMatchObject({models:[model('ready')], lastAttemptAt:clock, lastRefreshedAt:clock});
  } finally { await rm(dir, {recursive:true, force:true}); }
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

it('reads the managed catalog again the same day when a provider account changes state (operator 17/12)', async () => {
  const managed = vi.fn().mockResolvedValueOnce({status:'managed',models:[model('gpt-6.1-sol')]}).mockResolvedValueOnce({status:'managed',models:[model('gpt-6.2-sol')]});
  const picker = createDailyPickerCatalog({now:()=>Date.parse('2026-12-17T08:00:00.000Z'), managed, native:vi.fn(async () => []), serverCatalog:vi.fn(), chat:vi.fn(),
    enabled:async()=>false, registry:async()=>({data:[]}), store:{listCliAccountProfiles:()=>[],listActivePaneCliSessions:()=>[]},
    gateway:()=>({poolModels:async()=>({data:[]}),getSettings:async()=>({disabledModels:[]})})} as unknown as Parameters<typeof createDailyPickerCatalog>[0]);
  await picker.refresh(); await picker.refresh();
  expect(managed).toHaveBeenCalledOnce();
  await picker.refreshManaged();
  expect(managed).toHaveBeenCalledTimes(2);
  expect(picker.managed().models).toEqual([model('gpt-6.2-sol')]);
});

it('starts the restart discovery once the API listens, since Space Gateway reads Azure credit room back from it', async () => {
  const app = await readFile(new URL('../src/app.ts', import.meta.url), 'utf8');
  expect(app).toMatch(/addHook\("onListen", async \(\) => \{\n\s+void picker\.bootstrap\(\)/);
});

it('re-reads an empty managed catalog while it is shown, at most every 5 minutes', async () => {
  let clock = Date.parse('2026-12-18T09:00:00.000Z');
  const managed = vi.fn().mockResolvedValue({status:'managed',models:[]});
  const picker = createDailyPickerCatalog({now:()=>clock, rankingPath:'/nonexistent/ranking.json', managed, native:vi.fn(), serverCatalog:vi.fn(), chat:vi.fn(),
    enabled:async()=>true, registry:async()=>({data:[]}), store:{listCliAccountProfiles:()=>[],listActivePaneCliSessions:()=>[]},
    gateway:()=>({poolModels:vi.fn(),getSettings:async()=>({disabledModels:[]})})} as unknown as Parameters<typeof createDailyPickerCatalog>[0]);
  await picker.bootstrap();
  expect(managed).toHaveBeenCalledOnce();
  picker.managed(); picker.managed();
  await vi.waitFor(() => expect(managed).toHaveBeenCalledTimes(2));
  managed.mockResolvedValue({status:'managed',models:[model('back')]});
  picker.managed(); expect(managed).toHaveBeenCalledTimes(2);
  clock += 300_000;
  picker.managed();
  await vi.waitFor(() => expect(picker.managed().models).toEqual([model('back')]));
  expect(managed).toHaveBeenCalledTimes(3);
});
