import type { DocumentSyncApi } from "../../src/features/design-pane/whiteboard-store.js";

/** Space's design_documents as the API answers them: a save lands only over the version the writer read. */
export function fakeSpace(initial: { data: Record<string, unknown>; updatedAt: string } | null = null) {
  const space = { stored: initial, puts: [] as Array<{ data: Record<string, unknown>; base: string | null }>, fail: null as Error | null, clock: 0 };
  const client: DocumentSyncApi = {
    get: async () => { if (space.fail) throw space.fail; return { document: space.stored }; },
    put: async (_pane, _kind, data, base) => {
      if (space.fail) throw space.fail;
      space.puts.push({ data, base });
      if (space.stored && space.stored.updatedAt !== base) return { document: space.stored, conflict: true };
      space.stored = { data, updatedAt: new Date(Date.UTC(2026, 11, 12, 10, 0, ++space.clock)).toISOString() };
      return { document: space.stored, conflict: false };
    }
  };
  return { space, client };
}
