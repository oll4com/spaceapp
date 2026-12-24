import { existsSync } from "node:fs";
import { createConnection, type NetConnectOpts } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * SpaceApp Native: the desktop supervisor (apps/native/supervisor) stops Temporal and its workers while idle and starts the browser
 * host with its first call. The server never sets SPACE_NATIVE_DEMAND_PORT, so there everything here is a no-op.
 */
export const startsServicesOnDemand = (): boolean => Boolean(process.env.SPACE_NATIVE_DEMAND_PORT);

/** Asks for the service and waits until it runs. Never throws: the caller's own connect then reports what is wrong. */
export async function wakeNativeService(name: "temporal" | "browser-host"): Promise<void> {
  if (!startsServicesOnDemand()) return;
  await new Promise<void>((done) => {
    const socket = createConnection({ host: "127.0.0.1", port: Number(process.env.SPACE_NATIVE_DEMAND_PORT) }, () => socket.write(`${name}\n`));
    // The supervisor closes the connection once the service is up; a stop in progress and a cold disk are the slow case.
    socket.setTimeout(90_000, () => socket.destroy());
    socket.on("error", () => undefined).once("close", () => done()).resume();
  });
}

/** The supervisor starts the API beside Postgres and makes this file once the database is migrated; if Postgres fails, it stops the API. */
export async function nativeDatabaseReady(): Promise<void> {
  const file = process.env.SPACE_NATIVE_DATABASE_READY;
  while (file && !existsSync(file)) await sleep(25);
}

/** Whether the desktop has a service it has not started, or stopped again; looking never starts it. */
export const isNativeServiceIdle = async (target: NetConnectOpts): Promise<boolean> => startsServicesOnDemand() && !await isListening(target);

function isListening(target: NetConnectOpts): Promise<boolean> {
  return new Promise((done) => {
    const socket = createConnection(target, () => { socket.destroy(); done(true); });
    socket.setTimeout(1_000, () => { socket.destroy(); done(false); });
    socket.once("error", () => done(false));
  });
}
