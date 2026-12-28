import type { PgPoolLike } from "./space-store.js";

/** The room's hidden Room Agent pane, when it has one. */
export async function roomAgentPaneId(db: Pick<PgPoolLike, "query">, roomId: string): Promise<string | null> {
  const result = await db.query<{ paneId: string }>('SELECT pane_id AS "paneId" FROM room_agent_bindings WHERE room_id = $1', [roomId]);
  return result.rows[0]?.paneId ?? null;
}

export async function roomAgentTranscriptClearedAt(db: Pick<PgPoolLike, "query">, roomId: string): Promise<Date | string | null> {
  const result = await db.query<{ transcriptClearedAt: Date | string | null }>(
    `SELECT transcript_cleared_at AS "transcriptClearedAt" FROM room_agent_bindings WHERE room_id = $1`,
    [roomId]
  );
  return result.rows[0]?.transcriptClearedAt ?? null;
}
