// Nous Cloud second phone (plan clipboard:-5Mce2Hy6JSm step 3): an extra phone slot's own secret signs in as the box owner, and its
// session carries the slot's id (`dc`). The provisioner adds and deletes rows from outside this process, so the live ids are re-read.
import { createHash, timingSafeEqual } from "node:crypto";
import type { OwnerDeviceCredential } from "@space/runtime";

export const OWNER_DEVICE_REFRESH_MS = 30_000;

// null until the first read: a device session is refused, never let through.
let liveIds: Set<string> | null = null;
let readAt = 0;

/** A session's `dc`: the row id plus its secret's hash prefix, so a re-added row that reuses an id never revives an old phone's sessions. */
export function ownerDeviceSessionId(row: OwnerDeviceCredential): string {
  return `${row.id}:${row.secretSha256.slice(0, 16)}`;
}

/** Refused once the last good read is older than 4 refreshes: a database that stays unreadable must not keep a revoked slot alive. */
export function ownerDeviceSessionLive(dc: string): boolean {
  return Date.now() - readAt <= 4 * OWNER_DEVICE_REFRESH_MS && (liveIds?.has(dc) ?? false);
}

/** The rows just read from the database (login reads them too, so a slot added a moment ago works at once). */
export function noteOwnerDeviceCredentials(rows: readonly OwnerDeviceCredential[]): void {
  liveIds = new Set(rows.map(ownerDeviceSessionId));
  readAt = Date.now();
}

// What gives or changes sign-in to the owner account (password, Google sign-in and link, phone pairing, invites, instance links): a phone
// slot could otherwise turn itself into access that revoking the slot does not end (security review 2026-12-04, finding 1).
// format: url
const OWNER_ACCESS = /^\/api\/(auth\/(password|google\/(configure|unlink|credential|start|accounts))|mobile\/(pairing|instance)|admin\/users|instance-links)(\/|\?|$)/;
export function ownerDeviceRefused(method: string, url: string): boolean {
  // format: url
  return OWNER_ACCESS.test(url) && (method !== "GET" || /^\/api\/auth\/google\/(start|accounts\/link)(\?|$)/.test(url));
}

/** The row whose secret this is; every row is compared, in constant time, whatever matched first. */
export function matchOwnerDeviceSecret(rows: readonly OwnerDeviceCredential[], password: string): OwnerDeviceCredential | null {
  const digest = createHash("sha256").update(password).digest();
  let found: OwnerDeviceCredential | null = null;
  for (const row of rows) {
    const stored = Buffer.from(row.secretSha256, "hex");
    if (stored.length === digest.length && timingSafeEqual(stored, digest) && !found) found = row;
  }
  return found;
}

/** Re-reads the live ids every 30 s, so a revoked slot's sessions end within that; a failed read keeps the last set. Returns the stop. */
export function watchOwnerDeviceCredentials(list: () => Promise<OwnerDeviceCredential[]> | OwnerDeviceCredential[], warn: (error: unknown) => void): () => void {
  const read = async () => {
    try {
      noteOwnerDeviceCredentials(await list());
    } catch (error) {
      warn(error);
    }
  };
  void read();
  const timer = setInterval(read, OWNER_DEVICE_REFRESH_MS);
  timer.unref();
  return () => clearInterval(timer);
}
