/** Operator 19/12 (plan clipboard:Ok4pQEUMw_HI step 3): the header counts every run of the last 24 hours, so a new run does not read 0. */
export const RUN_TOTALS_WINDOW_MS = 24 * 60 * 60_000;

export const runTotalsSince = (now = Date.now()) => new Date(now - RUN_TOTALS_WINDOW_MS).toISOString();

/** Sums each counter the schema names (`shape`: the counters schema's keys) over the runs. */
export function sumRunCounters<C extends Record<string, number>>(shape: Record<keyof C, unknown>, runs: readonly { counters: C }[]): C {
  const sum = Object.fromEntries(Object.keys(shape).map((key) => [key, 0])) as Record<string, number>;
  for (const run of runs) for (const key of Object.keys(sum)) sum[key]! += run.counters[key] ?? 0;
  return sum as C;
}
