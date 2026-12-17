import { expect,it } from 'vitest';
import { managedCatalogModels } from '../src/gateway/managed-codex-catalog.js';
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
