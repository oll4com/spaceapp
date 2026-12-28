import { createHash } from "node:crypto";
import { it } from "vitest";

/** `it` for one shard of a long suite run as N test files (api.suite.ts, cli-runtimes.suite.ts): a test belongs to the shard its name hashes to,
 *  so the merge queue runs the files in parallel (20/12: api.test.ts alone took 15+ min) and adding a test moves no other. */
export function shardIt(shard: number, shards: number): typeof it {
  const mine = (name: unknown) => createHash("sha1").update(String(name)).digest()[0] % shards === shard;
  return Object.assign((...args: Parameters<typeof it>) => { if (mine(args[0])) it(...args); },
    { each: (cases: readonly unknown[]) => (...args: Parameters<typeof it>) => { if (mine(args[0])) (it.each(cases) as typeof it)(...args); } }
  ) as unknown as typeof it;
}
