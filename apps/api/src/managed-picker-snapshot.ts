import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { paneCliModelOptionSchema } from '@space/contracts';
import { z } from 'zod';
import type { ManagedCatalog } from './gateway/managed-codex-catalog.js';

const snapshotSchema = z.object({
  status: z.enum(['managed', 'legacy', 'unavailable']),
  models: z.array(paneCliModelOptionSchema),
  lastAttemptAt: z.iso.datetime().nullable(),
  lastRefreshedAt: z.iso.datetime().nullable()
});
type Snapshot = z.infer<typeof snapshotSchema>;

export function createManagedPickerSnapshot(input: {
  path?: string;
  previousModels?: ManagedCatalog['models'];
  read: () => Promise<ManagedCatalog>;
  now?: () => number;
}) {
  const { path, read, now = Date.now } = input;
  // An empty pre-upgrade cache has no proof of a daily check; a dated empty list is authoritative.
  let snapshot: Snapshot = {
    status: input.previousModels?.length ? 'managed' : 'unavailable',
    models: input.previousModels ?? [], lastAttemptAt: null, lastRefreshedAt: null
  };
  if (path) {
    try { snapshot = snapshotSchema.parse(JSON.parse(readFileSync(path, 'utf8'))); }
    catch { /* Keep pre-upgrade options without inventing their refresh date. */ }
  }
  let pending: Promise<boolean> | undefined;

  async function save(next: Snapshot) {
    if (path) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(`${path}.tmp`, JSON.stringify(next), { mode: 0o600 });
      await rename(`${path}.tmp`, path);
    }
    snapshot = next;
  }

  async function run(force = false) {
    const at = new Date(now()).toISOString();
    // An empty catalog is retried the same day (operator 17/12: a false empty list showed "No eligible models" all day).
    // Only a successful read holds the day: a failed one kept a pre-failure list all day while the live check refused its models (18/12 409).
    if (!force && snapshot.models.length && snapshot.lastRefreshedAt?.slice(0, 10) === at.slice(0, 10)) return false;
    await save({ ...snapshot, lastAttemptAt: at });
    const result = await read();
    if (result.status === 'unavailable') throw new Error('Managed catalog unavailable.');
    await save({ ...result, lastAttemptAt: at, lastRefreshedAt: new Date(now()).toISOString() });
    return true;
  }

  return {
    peek: () => snapshot,
    refresh: () => pending ??= run().finally(() => { pending = undefined; }),
    /** A model change read the live catalog (18/12): keep it as today's list, with no further Gateway call. */
    async accept(live: ManagedCatalog) {
      // An empty list is kept too (every account at its limit, 18/12): the picker re-reads it every 5 min while shown, so it never stays all day (operator 17/12).
      if (live.status !== 'managed') return;
      const at = new Date(now()).toISOString();
      await save({ status: 'managed', models: live.models, lastAttemptAt: at, lastRefreshedAt: at });
    },
    /** A provider account changed state (operator 17/12): read the catalog again today, after any read in progress. */
    refreshNow() {
      const next: Promise<boolean> = (pending ?? Promise.resolve(false)).catch(() => false).then(() => run(true)).finally(() => { if (pending === next) pending = undefined; });
      return pending = next;
    }
  };
}
