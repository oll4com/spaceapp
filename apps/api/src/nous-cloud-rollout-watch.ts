import type { NotificationRaiseInput, NousCloudRollout } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import type { FastifyInstance } from "fastify";
import { readNousCloud } from "./nous-cloud-routes.js";

const dedupeKey = "nous-cloud:rollout";

/**
 * Plan clipboard:wlUxcV7ZoUHe step 12: a card for the admins (and so Nous) only when the Nous Cloud rollout halts (the fleet brake, a
 * quarantine, `rollout halt`, a major version's hold) or goes back (`rollout rollback`); a normal upgrade raises nothing. The card is
 * raised again when the reason changes and closed once the rollout runs forward again.
 */
export function createNousCloudRolloutWatch(input: {
  read: () => Promise<NousCloudRollout | null>;
  admins: () => Promise<string[]>;
  raise: (notification: NotificationRaiseInput) => Promise<unknown>;
  resolve: (ownerUserId: string, dedupeKey: string) => Promise<unknown>;
  log: { warn(meta: Record<string, unknown>, message: string): void };
  intervalMs?: number;
}) {
  let alerted: string | null = null;
  let timer: NodeJS.Timeout | null = null;

  async function tick(): Promise<void> {
    const rollout = await input.read();
    // Unread (oll4.com down, no key): nothing is known, so nothing changes.
    if (!rollout) return;
    const why = rollout.halted ? `halted: ${rollout.halted}` : rollout.mode === "rollback" ? "rollback" : null;
    const state = why && `${rollout.target}|${rollout.mode}|${why}`;
    if (state === alerted) return;
    if (!state) {
      alerted = null;
      for (const owner of await input.admins()) await input.resolve(owner, dedupeKey);
      return;
    }
    alerted = state;
    const fix = rollout.halted
      ? "Look at the boxes in attention (deploy/rollout.sh status), then deploy/rollout.sh resume, or deploy/rollout.sh rollback to take the upgraded ones back."
      : "Boxes upgraded to the bad version go back while they sleep; deploy/rollout.sh status shows each one.";
    for (const ownerUserId of await input.admins()) {
      await input.raise({
        ownerUserId, roomId: null, paneId: null, source: "SYSTEM", kind: "NOUS_CLOUD_ROLLOUT", severity: "ATTENTION",
        title: rollout.mode === "rollback" ? `Nous Cloud is rolling back to ${rollout.target}` : `Nous Cloud rollout of ${rollout.target} halted`,
        body: `${rollout.line} ${fix} (oll4-cloud on public-host)`,
        link: {}, dedupeKey, payload: { target: rollout.target, mode: rollout.mode, halted: rollout.halted, at: rollout.at }, telegram: null
      });
    }
  }

  return {
    tick,
    start() {
      timer ??= setInterval(() => { void tick().catch((error: unknown) => input.log.warn({ err: error }, "Nous Cloud rollout watch failed.")); }, input.intervalMs ?? 5 * 60_000);
      timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    }
  };
}

/** Starts the watch on the instance that runs `nous-cloud-rollout-notify` (stable; dev reads the same oll4.com). */
export function registerNousCloudRolloutWatch(app: FastifyInstance, input: {
  enabled: boolean; store: Pick<SpaceStore, "listUsersWithRoomCounts">;
  notifications: { raise(notification: NotificationRaiseInput): Promise<unknown>; resolve(owner: string, dedupeKey: string): Promise<unknown> };
}): void {
  if (!input.enabled) return;
  const watch = createNousCloudRolloutWatch({
    read: async () => (await readNousCloud(1).catch(() => null))?.rollout ?? null,
    raise: (notification) => input.notifications.raise(notification),
    resolve: (owner, key) => input.notifications.resolve(owner, key),
    log: app.log,
    admins: async () => ((await input.store.listUsersWithRoomCounts?.()) ?? []).filter((user) => user.role === "ADMIN").map((user) => user.id)
  });
  app.addHook("onReady", async () => watch.start());
  app.addHook("onClose", async () => watch.stop());
}
