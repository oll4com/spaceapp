import type { ControlRepository } from "@space/db";
import type { Room } from "@space/contracts";

/** All pane refusals that predate the same confirmed recovery wake their owner once. */
export function createRecoverySignal(records: Pick<ControlRepository, "withLock" | "get" | "write">,
  notify: (owner: string, room: Room, event: string, pool: string) => Promise<void>, now = Date.now) {
  return async (room: Room, stoppedAt: string, delivery: string, pool = "claude") => {
    const owner = room.ownerUserId ?? "user:operator", key = `provider-recovered:${pool}`;
    await records.withLock(`${key}:${owner}`, async () => {
      const old = await records.get("pane_state", owner, key);
      const prior = old?.value as { at: number; event: string; notified: boolean } | undefined;
      let version = old?.version ?? 0;
      const same = prior && Date.parse(stoppedAt) <= prior.at;
      if (same && prior.notified) return;
      const signal = same ? prior : { at: now(), event: delivery, notified: false };
      const write = (notified: boolean) => records.write({ actorId: owner, kind: "pane_state", key, roomId: room.id,
        value: { ...signal, notified }, version: version + 1 }, version);
      if (!same) { if (!await write(false)) throw new Error("Provider signal changed"); version++; }
      await notify(owner, room, signal.event, pool);
      if (!await write(true)) throw new Error("Provider signal not acknowledged");
    });
  };
}
