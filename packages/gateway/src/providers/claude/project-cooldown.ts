/**
 * Per-(apiKeyId, project) 429 breaker: a client that ignores x-should-retry (5-6/12: a detached script kept a closed pane's
 * project at 110-290 req/min for 2 h) gets fast refusals without reaching the pool, and other projects on the key keep routing.
 */
export function createProjectCooldown(now: () => number, { threshold = 10, windowMs = 60_000, holdMs = 60_000 } = {}) {
  const hits = new Map<string, number[]>();
  const holds = new Map<string, number>();
  return {
    /** Epoch ms the bucket is held until, or null when it may route. */
    heldUntil(bucket: string): number | null {
      const until = holds.get(bucket);
      if (until === undefined) return null;
      if (until > now()) return until;
      holds.delete(bucket);
      return null;
    },
    /** One 429 sent to the bucket; past `threshold` within `windowMs` it is held until the reset or `holdMs`, whichever is first. */
    record(bucket: string, resetAtMs: number | null): void {
      const at = now();
      for (const [other, times] of hits) if (times[times.length - 1]! <= at - windowMs) hits.delete(other);
      const times = (hits.get(bucket) ?? []).filter((time) => time > at - windowMs);
      times.push(at);
      if (times.length <= threshold) { hits.set(bucket, times); return; }
      hits.delete(bucket);
      holds.set(bucket, Math.min(resetAtMs !== null && resetAtMs > at ? resetAtMs : Number.POSITIVE_INFINITY, at + holdMs));
    }
  };
}
