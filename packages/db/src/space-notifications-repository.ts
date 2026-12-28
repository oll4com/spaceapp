import { randomUUID } from "node:crypto";
import { cutAtBoundary, NEEDS_YOU_BACK_REPLY_MS, NEEDS_YOU_KINDS, heldForNous, needsYou, unreadForOperator, withoutAccountFacts, type NotificationListQuery, type NotificationRaiseInput, type NotificationSource, type NotificationStatus, type NotificationsPending, type PushDeviceRegistration, type PushLevel, type SpaceNotification } from "@space/contracts";
import { createSpacePgPool, type PgPoolLike } from "./space-store.js";

// One record per thing the operator should see; the API's notification service decides channels. Postgres on
// the live instances, in-memory for tests.

// A read after the record was resolved turned it back into READ, and the Needs you list showed it again (2026-10-25).
const movesForward = (from: NotificationStatus, to: NotificationStatus) => from === "OPEN" || (from === "READ" && to !== "READ");

export interface PushDeviceRecord { token: string; platform: "ANDROID"; appVersion: string | null; level: PushLevel; lastSeenAt: string }
/** What a card that moves to another key takes on; its id, status and times stay. */
export type NotificationMove = Pick<SpaceNotification, "roomId" | "paneId" | "source" | "kind" | "title" | "body" | "link" | "dedupeKey" | "payload">;
export interface SpaceNotificationsRepository {
  /** Inserts, or refreshes the open notification with the same dedupe key; `created` says which. */
  /** `reopen`: refreshing an open or read record makes it unread again (a re-alert). */
  raise(input: NotificationRaiseInput & { id?: string; reopen?: boolean }): Promise<{ notification: SpaceNotification; created: boolean }>;
  get(owner: string, id: string): Promise<SpaceNotification | null>;
  list(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>;
  pending(owner: string): Promise<NotificationsPending>;
  /** Moves a record only forward (OPEN → READ → ACKED/RESOLVED); otherwise answers it unchanged, so a late read never reopens it. */
  /** Forward only; `payload` merges into the record's payload when the status moves (the operator's answer to a needs-you record). */
  setStatus(owner: string, id: string, status: Exclude<NotificationStatus, "OPEN">, payload?: Record<string, unknown>): Promise<SpaceNotification | null>;
  /** R13-6: merges into the payload of a record still waiting (OPEN or READ), its status unchanged; null otherwise. */
  /** `closed`: a closed (ACKED/RESOLVED) record takes it too, its status unchanged (a repeat counted on a dismissed card). */
  addPayload(owner: string, id: string, payload: Record<string, unknown>, closed?: boolean): Promise<SpaceNotification | null>;
  /** Needs you plan step 11: a waiting record's words written again (payload merged), status, times and order unchanged, no alert; null otherwise. */
  rewrite(owner: string, id: string, change: { title: string; body: string; payload: Record<string, unknown> }): Promise<SpaceNotification | null>;
  /** Moves a waiting card to another key in place; null when it no longer waits or a waiting card holds that key. */
  move(owner: string, id: string, change: NotificationMove): Promise<SpaceNotification | null>;
  /** `only`: one card's Mark read (the row's check), stamped as Mark all read would. */
  readAll(owner: string, only?: string): Promise<number>;
  /** Stage 7: the newest closed (ACKED/RESOLVED) card of a subject: its key, a card that folded the key in, or one of its source and kind on the same link target. */
  earlierCard?(owner: string, subject: { dedupeKey: string | null; source: NotificationSource; kind: string; target: string | null }): Promise<SpaceNotification | null>;
  /** A short id as Nous writes it (`notification:69323f1d`): the owner's one card whose id starts with it; null for none or several. */
  byShortId?(owner: string, shortId: string): Promise<SpaceNotification | null>;
  /** Resolves the open notifications carrying a dedupe key (a question answered, a thread handled). */
  resolveByDedupeKey(owner: string, dedupeKey: string): Promise<number>;
  /** Every owner's open or read (not yet resolved) notifications of one source, newest first, at most 500. */
  unresolvedBySource(source: NotificationSource): Promise<SpaceNotification[]>;
  prune(before: string): Promise<number>;
  /** Queues the notification for the paired Telegram bot through the completion outbox; false when Telegram is off. */
  /** One Telegram message per notification; a re-alert passes its own `alertKey` so it is sent again. */
  /** `sentMessageId`: a producer already sent it (a decision card); the row is recorded DELIVERED with its chat message. */
  enqueueTelegram(notification: SpaceNotification, labels: { source: string }, alertKey?: string, sentMessageId?: string): Promise<boolean>;
  /** Spec v2 §7 (step 4b): the current chat's messages of those records (notification ids, or decision ids through their card's key). */
  telegramMessageIds(owner: string, refs: readonly string[]): Promise<string[]>;
  /** Registers or refreshes a push (FCM) token for the user; a token registered by another user moves to this one; no level keeps its level. */
  registerPushDevice(owner: string, device: PushDeviceRegistration): Promise<void>;
  /** Removes one of the user's push tokens; false when it was not theirs. */
  removePushDevice(owner: string, token: string): Promise<boolean>;
  /** The user's active push tokens, most recently seen first; with `levels`, only devices on one of them. */
  pushTokens(owner: string, levels?: readonly PushLevel[]): Promise<string[]>;
  /** The user's active push devices with their tokens, most recently seen first (the devices list; the service hides the tokens). */
  pushDevices(owner: string): Promise<PushDeviceRecord[]>;
  /** FCM reported the token unregistered or invalid: no more pushes until the device registers it again. */
  disablePushDevice(token: string): Promise<void>;
  dispose(): Promise<void>;
}

// What a refresh keeps when its raise does not bring its own: the operator's ask back (stage 4), Space's own work on the card (a translation checks
// its texts itself, Nous's recall) and its history (stage 7); a mail translation only while the card names the same link. Stage 7: a refresh
// that dropped them was rewritten again at once (one card: 531 of 536 log events were its translation coming and going).
const CARRIED = ["back", "translated", "recall", "history"] as const;

const clip = (value: string, max: number) => value.length > max ? `${value.slice(0, max - 1)}…` : value;

function build(input: NotificationRaiseInput & { id?: string }, at: string): SpaceNotification {
  return {
    id: input.id ?? `notification:${randomUUID().replace(/-/g, "").slice(0, 24)}`,
    ownerUserId: input.ownerUserId, roomId: input.roomId, paneId: input.paneId, source: input.source, kind: input.kind, severity: input.severity,
    title: clip(input.title, 200), body: clip(input.body, 2000), link: input.link, dedupeKey: input.dedupeKey, status: "OPEN", payload: input.payload,
    createdAt: at, updatedAt: at, readAt: null, ackedAt: null, resolvedAt: null
  };
}

/**
 * `roomOf`: the room a notification counts for in byRoom: its pane's current room (null when that pane is closed); without a pane,
 * only the room its link opens (a Nous decision names a room but opens the Nous dock, so an empty room showed "Needs attention"),
 * and none when its link names a pane that is gone.
 */
function pendingOf(items: SpaceNotification[], roomOf: (item: SpaceNotification) => string | null = (item) => item.paneId ? item.roomId
  : !item.link.paneId && item.link.roomId === item.roomId ? item.roomId : null): NotificationsPending {
  // A card held for Nous is nobody's "needs you" yet (operator 2/11 15:08 BKK: a held Marketing review still lit its pane).
  const at = Date.now();
  const open = items.filter((item) => unreadForOperator(item) && !heldForNous(item, at)).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const count = (key: (item: SpaceNotification) => string | null, items = open) => {
    const out: Record<string, number> = {};
    for (const item of items) { const value = key(item); if (value) out[value] = (out[value] ?? 0) + 1; }
    return out;
  };
  // byRoom drives the Rooms dock's "Needs attention": INFO (new mail, a finished run) never needs the user.
  return { total: open.length, bySource: count((item) => item.source), byRoom: count(roomOf, open.filter((item) => item.severity !== "INFO")),
    // latest: the newest records a refresh delivers (the polled answer's size, its schema's 50; until 31/10 20); every one stays listed.
    byPane: count((item) => item.paneId), latest: open.slice(0, 50) };
}

export class InMemorySpaceNotificationsRepository implements SpaceNotificationsRepository {
  private readonly items = new Map<string, SpaceNotification>();
  readonly telegram: SpaceNotification[] = [];
  constructor(private readonly now: () => string = () => new Date().toISOString(), private readonly telegramEnabled = false) {}
  async raise(input: NotificationRaiseInput & { id?: string; reopen?: boolean }) {
    const at = this.now();
    const existing = input.dedupeKey ? [...this.items.values()].find((item) => item.ownerUserId === input.ownerUserId && item.dedupeKey === input.dedupeKey && (item.status === "OPEN" || item.status === "READ")) : undefined;
    if (existing) {
      // A pane moved to another room (its old room deleted: room_id SET NULL) gets its card's room back from the next raise (28/10).
      // Mark all read's stamp outlives a refresh that neither reopens the card nor changes its text (`unreadForOperator`).
      const kept = !input.reopen && existing.payload.markedReadAt && existing.title === clip(input.title, 200) && existing.body === clip(input.body, 2000) ? { markedReadAt: existing.payload.markedReadAt } : {};
      for (const key of CARRIED) if (existing.payload[key] != null && input.payload[key] == null) Object.assign(kept, { [key]: existing.payload[key] });
      if (existing.payload.mailTranslated != null && input.payload.mailTranslated == null && JSON.stringify(existing.link) === JSON.stringify(input.link)) Object.assign(kept, { mailTranslated: existing.payload.mailTranslated });
      const refreshed = { ...existing, roomId: input.roomId ?? existing.roomId, paneId: input.paneId ?? existing.paneId,
        title: clip(input.title, 200), body: clip(input.body, 2000), severity: input.severity, link: input.link, payload: { ...input.payload, ...kept }, updatedAt: at,
        ...(input.reopen ? { status: "OPEN" as const, readAt: null } : {}) };
      this.items.set(existing.id, refreshed);
      return { notification: { ...refreshed }, created: false };
    }
    const notification = build(input, at);
    this.items.set(notification.id, notification);
    return { notification: { ...notification }, created: true };
  }
  async earlierCard(owner: string, subject: { dedupeKey: string | null; source: NotificationSource; kind: string; target: string | null }) {
    return [...this.items.values()].filter((item) => item.ownerUserId === owner && (item.status === "ACKED" || item.status === "RESOLVED")
      && ((subject.dedupeKey !== null && (item.dedupeKey === subject.dedupeKey || (Array.isArray(item.payload.mergedKeys) && item.payload.mergedKeys.includes(subject.dedupeKey))))
        || (subject.target !== null && item.source === subject.source && item.kind === subject.kind && item.link.target === subject.target)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
  }
  async get(owner: string, id: string) { const item = this.items.get(id); return item && item.ownerUserId === owner ? { ...item } : null; }
  async byShortId(owner: string, shortId: string) {
    const found = [...this.items.values()].filter((item) => item.ownerUserId === owner && item.id.startsWith(shortId));
    return found.length === 1 ? { ...found[0]! } : null;
  }
  async list(owner: string, query: NotificationListQuery) {
    // shortcut: the in-memory store has no panes, so NEEDS_YOU keeps a closed pane's requests here (Postgres leaves them out).
    const matches = (item: SpaceNotification) => query.status === "ALL" || (query.status === "OPEN" ? item.status === "OPEN"
      : query.status === "WAITING" ? item.status === "OPEN" || item.status === "READ"
        : (item.status === "OPEN" || item.status === "READ") && needsYou(item) && !heldForNous(item, Date.parse(this.now())));
    return [...this.items.values()].filter((item) => item.ownerUserId === owner && matches(item) && (!query.source || item.source === query.source)
      && (!query.excludeSource || item.source !== query.excludeSource)
      && (!query.kind || item.kind === query.kind) && (!query.dedupeKey || item.dedupeKey === query.dedupeKey) && (!query.paneId || item.paneId === query.paneId)
      && (!query.onPane || item.paneId !== null) && (!query.aboveInfo || item.severity !== "INFO") && (!query.payloadHas || item.payload[query.payloadHas] != null)
      && (!query.before || item.createdAt < query.before) && (!query.since || item.createdAt >= query.since)
      && (!query.updatedSince || item.updatedAt >= query.updatedSince)).sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, query.limit).map((item) => ({ ...item }));
  }
  async pending(owner: string) { return pendingOf([...this.items.values()].filter((item) => item.ownerUserId === owner)); }
  async setStatus(owner: string, id: string, status: Exclude<NotificationStatus, "OPEN">, payload?: Record<string, unknown>) {
    const item = this.items.get(id);
    if (!item || item.ownerUserId !== owner) return null;
    if (!movesForward(item.status, status)) return { ...item };
    const at = this.now();
    const next = { ...item, status, updatedAt: at, ...(payload ? { payload: { ...item.payload, ...payload } } : {}), readAt: item.readAt ?? at, ...(status === "ACKED" ? { ackedAt: at } : {}), ...(status === "RESOLVED" ? { resolvedAt: at } : {}) };
    this.items.set(id, next);
    return { ...next };
  }
  async addPayload(owner: string, id: string, payload: Record<string, unknown>, closed = false) {
    const item = this.items.get(id);
    if (!item || item.ownerUserId !== owner || (!closed && item.status !== "OPEN" && item.status !== "READ")) return null;
    const next = { ...item, payload: { ...item.payload, ...payload }, updatedAt: this.now() };
    this.items.set(id, next);
    return { ...next };
  }
  async rewrite(owner: string, id: string, change: { title: string; body: string; payload: Record<string, unknown> }) {
    const item = this.items.get(id);
    if (!item || item.ownerUserId !== owner || (item.status !== "OPEN" && item.status !== "READ")) return null;
    const next = { ...item, title: clip(change.title, 200), body: clip(change.body, 2000), payload: { ...item.payload, ...change.payload }, updatedAt: this.now() };
    this.items.set(id, next);
    return { ...next };
  }
  async move(owner: string, id: string, change: NotificationMove) {
    const item = this.items.get(id);
    if (!item || item.ownerUserId !== owner || (item.status !== "OPEN" && item.status !== "READ")) return null;
    if ([...this.items.values()].some((other) => other.id !== id && other.ownerUserId === owner && other.dedupeKey === change.dedupeKey && (other.status === "OPEN" || other.status === "READ"))) return null;
    const next = { ...item, ...change, title: clip(change.title, 200), body: clip(change.body, 2000), updatedAt: this.now() };
    this.items.set(id, next);
    return { ...next };
  }
  async readAll(owner: string, only?: string) {
    let count = 0;
    const at = this.now();
    // An opened needs-you card is stamped too, or it stays in the unread counts (`unreadForOperator`, operator 17/11 14:04 BKK).
    for (const [id, item] of this.items) {
      if (item.ownerUserId !== owner || (only && id !== only) || !(item.status === "OPEN" || (item.status === "READ" && needsYou(item) && !item.payload.markedReadAt))) continue;
      this.items.set(id, { ...item, status: "READ", readAt: item.readAt ?? at, updatedAt: at, payload: { ...item.payload, markedReadAt: at } });
      count += 1;
    }
    return count;
  }
  async resolveByDedupeKey(owner: string, dedupeKey: string) {
    let count = 0;
    const at = this.now();
    for (const [id, item] of this.items) {
      if (item.ownerUserId === owner && item.dedupeKey === dedupeKey && (item.status === "OPEN" || item.status === "READ")) { this.items.set(id, { ...item, status: "RESOLVED", resolvedAt: at, updatedAt: at }); count += 1; }
    }
    return count;
  }
  async unresolvedBySource(source: NotificationSource) {
    return [...this.items.values()].filter((item) => item.source === source && (item.status === "OPEN" || item.status === "READ"))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }
  async prune(before: string) {
    let count = 0;
    for (const [id, item] of this.items) if ((item.source === "NOUS" && item.kind === "REQUEST_DONE" && item.status === "ACKED" ? item.ackedAt ?? item.createdAt : item.createdAt) < before && !(item.severity !== "INFO" && (item.status === "OPEN" || item.status === "READ"))) { this.items.delete(id); count += 1; }
    return count;
  }
  async enqueueTelegram(notification: SpaceNotification) { if (!this.telegramEnabled) return false; this.telegram.push(notification); return true; }
  async telegramMessageIds(): Promise<string[]> { return []; }
  private readonly devices = new Map<string, { owner: string; appVersion: string | null; level: PushLevel; lastSeenAt: string; disabled: boolean }>();
  async registerPushDevice(owner: string, device: PushDeviceRegistration) {
    const level = device.level ?? this.devices.get(device.token)?.level ?? "NOUS";
    this.devices.delete(device.token);
    this.devices.set(device.token, { owner, appVersion: device.appVersion, level, lastSeenAt: new Date().toISOString(), disabled: false });
  }
  async removePushDevice(owner: string, token: string) { return this.devices.get(token)?.owner === owner && this.devices.delete(token); }
  async pushTokens(owner: string, levels?: readonly PushLevel[]) { return (await this.pushDevices(owner)).filter((device) => !levels || levels.includes(device.level)).map((device) => device.token); }
  async pushDevices(owner: string) {
    return [...this.devices].filter(([, device]) => device.owner === owner && !device.disabled)
      .map(([token, device]) => ({ token, platform: "ANDROID" as const, appVersion: device.appVersion, level: device.level, lastSeenAt: device.lastSeenAt })).reverse();
  }
  async disablePushDevice(token: string) { const device = this.devices.get(token); if (device) device.disabled = true; }
  async dispose() {}
}

interface Row { id: string; ownerUserId: string; roomId: string | null; paneId: string | null; source: NotificationSource; kind: string; severity: SpaceNotification["severity"]; title: string; body: string;
  link: SpaceNotification["link"]; dedupeKey: string | null; status: NotificationStatus; payload: Record<string, unknown>; createdAt: Date | string; updatedAt: Date | string; readAt: Date | string | null; ackedAt: Date | string | null; resolvedAt: Date | string | null }
const columns = `id, owner_user_id AS "ownerUserId", room_id AS "roomId", pane_id AS "paneId", source, kind, severity, title, body, link, dedupe_key AS "dedupeKey", status, payload,
  created_at AS "createdAt", updated_at AS "updatedAt", read_at AS "readAt", acked_at AS "ackedAt", resolved_at AS "resolvedAt"`;
const iso = (value: Date | string | null) => value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();
const fromRow = (row: Row): SpaceNotification => ({ ...row, body: withoutAccountFacts(row.body), createdAt: iso(row.createdAt)!, updatedAt: iso(row.updatedAt)!, readAt: iso(row.readAt), ackedAt: iso(row.ackedAt), resolvedAt: iso(row.resolvedAt) });

export class PostgresSpaceNotificationsRepository implements SpaceNotificationsRepository {
  constructor(private readonly pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresSpaceNotificationsRepository(createSpacePgPool(url, { max: 2 })); }
  async raise(input: NotificationRaiseInput & { id?: string; reopen?: boolean }): Promise<{ notification: SpaceNotification; created: boolean }> {
    if (input.dedupeKey) {
      // The raise's room and pane win: a card whose room was deleted (room_id SET NULL) and whose pane now lives elsewhere was
      // refreshed roomless and the web shows no banner for a roomless card (28/10 03:29 UTC, Cleo/Kate: "no notification reached me").
      // Mark all read's stamp outlives a refresh that neither reopens the card nor changes its text (`unreadForOperator`).
      // What a refresh keeps unless the raise brings its own: `CARRIED` (stage 4 back, stage 7 translation, recall, history), a mail translation on the same link.
      const existing = await this.pool.query<Row>(`UPDATE space_notifications SET title = $3, body = $4, severity = $5, link = $6::jsonb, updated_at = now(),
          payload = CASE WHEN NOT $8 AND title = $3 AND body = $4 AND payload->'markedReadAt' IS NOT NULL THEN $7::jsonb || jsonb_build_object('markedReadAt', payload->'markedReadAt') ELSE $7::jsonb END
            ${CARRIED.map((key) => `|| CASE WHEN payload->'${key}' IS NOT NULL AND $7::jsonb->'${key}' IS NULL THEN jsonb_build_object('${key}', payload->'${key}') ELSE '{}'::jsonb END`).join(" ")}
            || CASE WHEN payload->'mailTranslated' IS NOT NULL AND $7::jsonb->'mailTranslated' IS NULL AND link IS NOT DISTINCT FROM $6::jsonb THEN jsonb_build_object('mailTranslated', payload->'mailTranslated') ELSE '{}'::jsonb END,
          status = CASE WHEN $8 THEN 'OPEN' ELSE status END, read_at = CASE WHEN $8 THEN NULL ELSE read_at END,
          room_id = COALESCE((SELECT id FROM rooms WHERE id = $9), room_id), pane_id = COALESCE((SELECT id FROM panes WHERE id = $10), pane_id)
        WHERE owner_user_id = $1 AND dedupe_key = $2 AND status IN ('OPEN', 'READ') RETURNING ${columns}`,
        [input.ownerUserId, input.dedupeKey, clip(input.title, 200), clip(input.body, 2000), input.severity, JSON.stringify(input.link), JSON.stringify(input.payload), input.reopen === true,
          input.roomId ?? null, input.paneId ?? null]);
      if (existing.rows[0]) return { notification: fromRow(existing.rows[0]), created: false };
    }
    const notification = build(input, new Date().toISOString());
    // Two raises of the same key at once: the partial unique index lets one in; the other refreshes it. A room or pane deleted since its raiser
    // read it is left out, not a foreign-key error that loses the card (stable 3/11 08:15 UTC: an example.invalid campaign paused with no card).
    const inserted = await this.pool.query<Row>(`INSERT INTO space_notifications (id, owner_user_id, room_id, pane_id, source, kind, severity, title, body, link, dedupe_key, status, payload)
      VALUES ($1, $2, (SELECT id FROM rooms WHERE id = $3), (SELECT id FROM panes WHERE id = $4), $5, $6, $7, $8, $9, $10::jsonb, $11, 'OPEN', $12::jsonb) ON CONFLICT DO NOTHING RETURNING ${columns}`,
      [notification.id, notification.ownerUserId, notification.roomId, notification.paneId, notification.source, notification.kind, notification.severity, notification.title, notification.body,
        JSON.stringify(notification.link), notification.dedupeKey, JSON.stringify(notification.payload)]);
    if (inserted.rows[0]) return { notification: fromRow(inserted.rows[0]), created: true };
    return this.raise({ ...input, dedupeKey: input.dedupeKey ?? null });
  }
  async earlierCard(owner: string, subject: { dedupeKey: string | null; source: NotificationSource; kind: string; target: string | null }) {
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM space_notifications WHERE owner_user_id = $1 AND status IN ('ACKED', 'RESOLVED')
      AND ((dedupe_key = $2 OR payload->'mergedKeys' ? $2) OR (source = $3 AND kind = $4 AND link->>'target' = $5)) ORDER BY updated_at DESC LIMIT 1`,
      [owner, subject.dedupeKey, subject.source, subject.kind, subject.target]);
    return result.rows[0] ? fromRow(result.rows[0]) : null;
  }
  async get(owner: string, id: string) {
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM space_notifications WHERE owner_user_id = $1 AND id = $2`, [owner, id]);
    return result.rows[0] ? fromRow(result.rows[0]) : null;
  }
  async byShortId(owner: string, shortId: string) {
    // left(), not LIKE: an id's `_` would be a LIKE wildcard. Two rows mean the short id names no one card.
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM space_notifications WHERE owner_user_id = $1 AND left(id, length($2)) = $2 LIMIT 2`, [owner, shortId]);
    return result.rows.length === 1 ? fromRow(result.rows[0]!) : null;
  }
  async list(owner: string, query: NotificationListQuery) {
    // NEEDS_YOU is `needsYou` in SQL (the same kinds pattern) on panes that still exist, open or closed (operator 8/12: a closed pane's card is
    // never lost; it reopens the pane): one carried away is resolved (`nous:plan:<id>`/`nous:closed-pane:<id>` show on their own); a copilot
    // question held for Nous (`heldForNous`, Ask Last step 7) waits outside it until Nous puts it on a card or its hour ends, and so does a
    // card whose asker owes the operator a reply (`needsYouBackState` WAITING, 12/12 stage 4) until the reply or `NEEDS_YOU_BACK_REPLY_MS`.
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM space_notifications WHERE owner_user_id = $1 AND ($2::text IS NULL OR status = $2)
      AND ($3::text IS NULL OR source = $3) AND ($4::timestamptz IS NULL OR created_at < $4)
      AND ($6::text IS NULL OR (status IN ('OPEN', 'READ') AND severity <> 'INFO' AND kind ~ $6
        AND (dedupe_key LIKE 'nous:plan:%' OR dedupe_key LIKE 'nous:closed-pane:%' OR (room_id IS NOT NULL AND EXISTS (SELECT 1 FROM panes p WHERE p.id = space_notifications.pane_id)))
        AND NOT coalesce((payload->'heldForNous'->>'until')::timestamptz > now(), false) AND payload->'heldForNous'->>'allowance' IS NULL
        AND NOT coalesce(payload->'back'->-1->>'repliedAt' IS NULL AND payload->'back'->-1->>'noReplyAt' IS NULL AND payload->'back'->-1->>'at' > $16::text, false)))
      AND ($7::text IS NULL OR kind = $7) AND ($8::text IS NULL OR dedupe_key = $8) AND (NOT $9::boolean OR status IN ('OPEN', 'READ'))
      AND ($10::text IS NULL OR pane_id = $10) AND (NOT $11::boolean OR pane_id IS NOT NULL) AND (NOT $12::boolean OR severity <> 'INFO')
      AND ($13::text IS NULL OR payload->>$13 IS NOT NULL) AND ($14::text IS NULL OR source <> $14) AND ($15::timestamptz IS NULL OR created_at >= $15)
      AND ($17::timestamptz IS NULL OR updated_at >= $17)
      ORDER BY created_at DESC, id DESC LIMIT $5`,
      [owner, query.status === "OPEN" ? "OPEN" : null, query.source ?? null, query.before ?? null, query.limit, query.status === "NEEDS_YOU" ? NEEDS_YOU_KINDS.source : null, query.kind ?? null, query.dedupeKey ?? null,
        query.status === "WAITING", query.paneId ?? null, query.onPane === true, query.aboveInfo === true, query.payloadHas ?? null, query.excludeSource ?? null, query.since ?? null,
        new Date(Date.now() - NEEDS_YOU_BACK_REPLY_MS).toISOString(), query.updatedSince ?? null]);
    return result.rows.map(fromRow);
  }
  async pending(owner: string) {
    // A pane moved to another room takes its notifications along; a closed pane's ones mark its room too (operator 8/12). Rows that need the user come
    // first: hundreds of open INFO mail notices pushed them past the limit, so rooms lost their "Needs attention". A needs-you card the
    // operator opened (READ) but never answered still waits (`waitsOnOperator`, operator 16/11 21:55 BKK), on an open pane as in NEEDS_YOU;
    // pendingOf leaves out the ones Mark all read stamped (`unreadForOperator`, operator 17/11 14:04 BKK).
    const result = await this.pool.query<Row & { currentRoomId: string | null }>(`SELECT ${columns}, CASE WHEN pane_id IS NULL
      THEN CASE WHEN link->>'paneId' IS NULL AND link->>'roomId' = room_id THEN room_id END ELSE (SELECT p.room_id FROM panes p WHERE p.id = space_notifications.pane_id) END AS "currentRoomId"
      FROM space_notifications WHERE owner_user_id = $1 AND (status = 'OPEN' OR (status = 'READ' AND severity <> 'INFO' AND kind ~ $2
        AND (dedupe_key LIKE 'nous:plan:%' OR dedupe_key LIKE 'nous:closed-pane:%' OR (room_id IS NOT NULL AND EXISTS (SELECT 1 FROM panes p WHERE p.id = space_notifications.pane_id)))))
      ORDER BY severity = 'INFO', created_at DESC, id DESC`, [owner, NEEDS_YOU_KINDS.source]);
    const rooms = new Map(result.rows.map((row) => [row.id, row.currentRoomId]));
    return pendingOf(result.rows.map(({ currentRoomId: _room, ...row }) => fromRow(row)), (item) => rooms.get(item.id) ?? null);
  }
  async setStatus(owner: string, id: string, status: Exclude<NotificationStatus, "OPEN">, payload?: Record<string, unknown>) {
    const result = await this.pool.query<Row>(`UPDATE space_notifications SET status = $3, updated_at = now(), read_at = coalesce(read_at, now()),
      acked_at = CASE WHEN $3 = 'ACKED' THEN now() ELSE acked_at END, resolved_at = CASE WHEN $3 = 'RESOLVED' THEN now() ELSE resolved_at END,
      payload = payload || $4::jsonb
      WHERE owner_user_id = $1 AND id = $2 AND (status = 'OPEN' OR (status = 'READ' AND $3 <> 'READ')) RETURNING ${columns}`, [owner, id, status, JSON.stringify(payload ?? {})]);
    return result.rows[0] ? fromRow(result.rows[0]) : this.get(owner, id);
  }
  async addPayload(owner: string, id: string, payload: Record<string, unknown>, closed = false) {
    const result = await this.pool.query<Row>(`UPDATE space_notifications SET payload = payload || $3::jsonb, updated_at = now()
      WHERE owner_user_id = $1 AND id = $2 AND ($4 OR status IN ('OPEN', 'READ')) RETURNING ${columns}`, [owner, id, JSON.stringify(payload), closed]);
    return result.rows[0] ? fromRow(result.rows[0]) : null;
  }
  async rewrite(owner: string, id: string, change: { title: string; body: string; payload: Record<string, unknown> }) {
    const result = await this.pool.query<Row>(`UPDATE space_notifications SET title = $3, body = $4, payload = payload || $5::jsonb, updated_at = now()
      WHERE owner_user_id = $1 AND id = $2 AND status IN ('OPEN', 'READ') RETURNING ${columns}`, [owner, id, clip(change.title, 200), clip(change.body, 2000), JSON.stringify(change.payload)]);
    return result.rows[0] ? fromRow(result.rows[0]) : null;
  }
  async move(owner: string, id: string, change: NotificationMove) {
    const result = await this.pool.query<Row>(`UPDATE space_notifications SET room_id = (SELECT id FROM rooms WHERE id = $3), pane_id = (SELECT id FROM panes WHERE id = $4), source = $5, kind = $6,
        title = $7, body = $8, link = $9::jsonb, dedupe_key = $10, payload = $11::jsonb, updated_at = now()
      WHERE owner_user_id = $1 AND id = $2 AND status IN ('OPEN', 'READ')
        AND NOT EXISTS (SELECT 1 FROM space_notifications other WHERE other.owner_user_id = $1 AND other.dedupe_key = $10 AND other.status IN ('OPEN', 'READ') AND other.id <> $2) RETURNING ${columns}`,
      [owner, id, change.roomId, change.paneId, change.source, change.kind, clip(change.title, 200), clip(change.body, 2000), JSON.stringify(change.link), change.dedupeKey, JSON.stringify(change.payload)]);
    return result.rows[0] ? fromRow(result.rows[0]) : null;
  }
  async readAll(owner: string, only?: string) {
    // An opened needs-you card (READ, a needs-you kind above INFO) is stamped too, or it stays in the unread counts (`unreadForOperator`, operator 17/11 14:04 BKK).
    const result = await this.pool.query(`UPDATE space_notifications SET status = 'READ', read_at = coalesce(read_at, now()), updated_at = now(),
        payload = payload || jsonb_build_object('markedReadAt', now())
      WHERE owner_user_id = $1 AND (status = 'OPEN' OR (status = 'READ' AND payload->'markedReadAt' IS NULL AND severity <> 'INFO' AND kind ~ $2))
        AND ($3::text IS NULL OR id = $3)`, [owner, NEEDS_YOU_KINDS.source, only ?? null]);
    return (result as { rowCount?: number | null }).rowCount ?? 0;
  }
  async unresolvedBySource(source: NotificationSource) {
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM space_notifications WHERE source = $1 AND status IN ('OPEN', 'READ') ORDER BY created_at DESC, id DESC`, [source]);
    return result.rows.map(fromRow);
  }
  async resolveByDedupeKey(owner: string, dedupeKey: string) {
    const result = await this.pool.query("UPDATE space_notifications SET status = 'RESOLVED', resolved_at = now(), updated_at = now() WHERE owner_user_id = $1 AND dedupe_key = $2 AND status IN ('OPEN', 'READ')", [owner, dedupeKey]);
    return (result as { rowCount?: number | null }).rowCount ?? 0;
  }
  async prune(before: string) {
    // An unresolved ATTENTION or URGENT item (a review, a question, a Nous card) waits for the operator however old it is.
    const result = await this.pool.query("DELETE FROM space_notifications WHERE (CASE WHEN source = 'NOUS' AND kind = 'REQUEST_DONE' AND status = 'ACKED' THEN coalesce(acked_at, created_at) ELSE created_at END) < $1 AND NOT (severity <> 'INFO' AND status IN ('OPEN', 'READ'))", [before]);
    return (result as { rowCount?: number | null }).rowCount ?? 0;
  }
  async enqueueTelegram(notification: SpaceNotification, labels: { source: string }, alertKey?: string, sentMessageId?: string) {
    // Technical: the outbox's agent_label (where it comes from) and task_title (a card's subject or title, a brief line) bounds, migration 0468.
    const TELEGRAM_FROM_MAX = 1_000, TELEGRAM_TITLE_MAX = 300;
    const result = await this.pool.query(`INSERT INTO telegram_notification_outbox (
        delivery_id, integration_generation, source_key, source_type, room_id, pane_id, turn_id, room_name, pane_title,
        agent_label, task_title, final_response, completed_at, status, available_at, created_at, updated_at, message_id, delivered_at)
      SELECT $1, i.generation, $2, 'NOTIFICATION', r.id, p.id, NULL, coalesce(r.name, 'Space'), coalesce(p.title, ''), $3, $4, $5, now(),
        CASE WHEN $8::text IS NULL THEN 'PENDING' ELSE 'DELIVERED' END, now(), now(), now(), $8::text, CASE WHEN $8::text IS NULL THEN NULL ELSE now() END
      FROM telegram_integrations i
      LEFT JOIN rooms r ON r.id = $6
      LEFT JOIN panes p ON p.id = $7
      WHERE i.id = 'global' AND i.connection_status = 'CONNECTED' AND i.is_enabled = true
        AND i.enabled_at IS NOT NULL AND now() >= i.enabled_at
      ON CONFLICT (source_key) DO NOTHING`,
    [`telegram_delivery:${randomUUID()}`, `space-notification:${notification.id}${alertKey ? `:${alertKey}` : ""}`, cutAtBoundary(labels.source, TELEGRAM_FROM_MAX), cutAtBoundary(notification.title, TELEGRAM_TITLE_MAX), cutAtBoundary(notification.body || notification.title, 4000),
      notification.roomId, notification.paneId, sentMessageId ?? null]);
    return ((result as { rowCount?: number | null }).rowCount ?? 0) > 0;
  }
  async telegramMessageIds(owner: string, refs: readonly string[]) {
    if (!refs.length) return [];
    // Only the paired chat's current generation: a re-paired chat never sees an edit meant for the old one.
    const result = await this.pool.query<{ message_id: string }>(`SELECT DISTINCT o.message_id FROM space_notifications n
      JOIN telegram_notification_outbox o ON o.source_key = 'space-notification:' || n.id OR starts_with(o.source_key, 'space-notification:' || n.id || ':')
      JOIN telegram_integrations i ON i.id = 'global' AND i.generation = o.integration_generation
      WHERE n.owner_user_id = $1 AND (n.id = ANY($2) OR n.dedupe_key = ANY($3)) AND o.message_id IS NOT NULL`,
    [owner, [...refs], refs.map((ref) => `nous:decision:${ref}`)]);
    return result.rows.map((row) => row.message_id);
  }
  async registerPushDevice(owner: string, device: PushDeviceRegistration) {
    await this.pool.query(`INSERT INTO space_push_devices (token, user_id, platform, app_version, level) VALUES ($1, $2, $3, $4, COALESCE($5, 'NOUS'))
      ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, app_version = EXCLUDED.app_version,
        level = COALESCE($5, space_push_devices.level), last_seen_at = now(), disabled_at = NULL`,
    [device.token, owner, device.platform, device.appVersion, device.level ?? null]);
  }
  async removePushDevice(owner: string, token: string) {
    const result = await this.pool.query("DELETE FROM space_push_devices WHERE user_id = $1 AND token = $2", [owner, token]);
    return ((result as { rowCount?: number | null }).rowCount ?? 0) > 0;
  }
  async pushTokens(owner: string, levels?: readonly PushLevel[]) {
    const result = await this.pool.query<{ token: string }>(
      "SELECT token FROM space_push_devices WHERE user_id = $1 AND disabled_at IS NULL AND ($2::text[] IS NULL OR level = ANY($2)) ORDER BY last_seen_at DESC", [owner, levels ?? null]);
    return result.rows.map((row) => row.token);
  }
  async pushDevices(owner: string) {
    const result = await this.pool.query<{ token: string; platform: "ANDROID"; app_version: string | null; level: PushLevel; last_seen_at: Date | string }>(
      "SELECT token, platform, app_version, level, last_seen_at FROM space_push_devices WHERE user_id = $1 AND disabled_at IS NULL ORDER BY last_seen_at DESC", [owner]);
    return result.rows.map((row) => ({ token: row.token, platform: row.platform, appVersion: row.app_version, level: row.level, lastSeenAt: new Date(row.last_seen_at).toISOString() }));
  }
  async disablePushDevice(token: string) {
    await this.pool.query("UPDATE space_push_devices SET disabled_at = now() WHERE token = $1 AND disabled_at IS NULL", [token]);
  }
  async dispose() { await (this.pool as PgPoolLike & { end?: () => Promise<void> }).end?.(); }
}
