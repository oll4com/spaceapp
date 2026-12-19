const UNDEFINED_TABLE = "42P01";

/** On a fresh install the core is still migrating when the Browser Host starts: a missing table (42P01) waits instead of crashing with an error log. */
export async function untilSchemaReady<T>(run: () => Promise<T>, sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))): Promise<T> {
  for (;;) {
    try {
      return await run();
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== UNDEFINED_TABLE) throw error;
      await sleep(1_000);
    }
  }
}
