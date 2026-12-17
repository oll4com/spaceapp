import { it, expect, vi } from 'vitest';
import { InMemoryGatewayRepository } from '@space/db';
import type { AccountPool } from '../src/accounts/account-pool.js';
import { keyPoolProviders } from '../src/providers/key-pools/key-pools.js';
import { ModelChecks, startModelProbe } from '../src/providers/key-pools/model-checks.js';

it('reuses provider inventory and real answers, skips manual exclusions, and retries unavailable models on the next day', async () => {
  let at = Date.UTC(2026,11,16,3);
  const repo = new InMemoryGatewayRepository(), now = () => at;
  const checks = new ModelChecks(repo,now);
  await checks.record('NVIDIA','answered',200,null);
  await checks.record('NVIDIA','gone',410,'gone');
  const pool = {accounts:async()=>[{status:'ACTIVE'}],credentials:async()=>({accessToken:'test'})} as unknown as AccountPool;
  const fetchImpl = vi.fn(async (_url:unknown,init?:RequestInit)=>Response.json({}, {status:JSON.parse(String(init?.body)).model==='new'?404:200}));
  const options = {targets:[{entry:keyPoolProviders.nvidia,pool}], now, scheduledExternally:true, disabledModels:async()=>['blocked'], fetchImpl, sleep:async()=>{}};
  const inventory = new Map([['NVIDIA' as const,['new','blocked','answered']]]);
  const first = startModelProbe({...options,checks});
  await Promise.all([first.runOnce(inventory),first.runOnce(inventory)]);
  expect(fetchImpl).toHaveBeenCalledOnce(); expect(checks.isDead('NVIDIA','new')).toBe(true);
  const kept = new ModelChecks(repo,now); await kept.load();
  const next = startModelProbe({...options,checks:kept});
  await next.runOnce(inventory); expect(fetchImpl).toHaveBeenCalledOnce();
  at += 23*3600_000;
  await next.runOnce(inventory);
  expect(kept.isDead('NVIDIA','gone')).toBe(false);
  expect(fetchImpl.mock.calls.map(([,init])=>JSON.parse(String(init?.body)).model)).toEqual(['new','new','answered','gone']);
});
