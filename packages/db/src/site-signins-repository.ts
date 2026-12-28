import { SHARED_COMPANY_SITES, signinCodeBlockedUntil, siteSigninCompany, siteSigninKeySchema, siteSigninRecordSchema, signinOfCompany, type SiteSignin, type SiteSigninInput } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";
import { createSpacePgPool, type PgPoolLike } from "./space-store.js";
import { rollbackKeepingError } from "./rollback.js";

export interface SiteSigninsRepository {
  /** Without a label, a page address that names its company reads that company's record, else main's. */
  get(owner: string, site: string, accountLabel?: string): Promise<SiteSignin | null>;
  list(owner: string): Promise<SiteSignin[]>;
  record(owner: string, input: SiteSigninInput, by: string, at?: string): Promise<SiteSignin>;
  dispose(): Promise<void>;
}
/** Omitted fields preserve known facts. A submitted form is an attempt, never proof of authentication. */
function update(old: SiteSignin | null, raw: SiteSigninInput, by: string, at: string): SiteSignin {
  const { outcome, reason, retryAfter, site, accountLabel, ...changes } = siteSigninRecordSchema.parse(raw);
  const blockedUntil = outcome === "CODE_REQUESTED" ? signinCodeBlockedUntil(old, at) : null;
  if (blockedUntil) throw new SpaceConflictError(codeRefusal(old!, blockedUntil));
  const value: SiteSignin = { method: "OTHER", lastSuccessAt: null, lastSuccessBy: null, successCount: 0,
    lastFailureAt: null, lastFailureReason: null, pendingAttempt: null, history: [], ...old, ...changes, site, accountLabel, updatedAt: at };
  if (outcome === "SUCCESS" && old?.pendingAttempt && (!changes.method || changes.method === old.pendingAttempt.method)) {
    // Confirmation adopts the attempted recipe; until this point a failed password attempt cannot replace working SSO.
    value.method = old.pendingAttempt.method ?? "VAULT_LOGIN";
    if (changes.vaultHandle === undefined && old.pendingAttempt.vaultHandle) value.vaultHandle = old.pendingAttempt.vaultHandle;
    if (changes.browserProfileId === undefined && old.pendingAttempt.browserProfileId) value.browserProfileId = old.pendingAttempt.browserProfileId;
  }
  if (outcome === "SUCCESS") { value.lastSuccessAt = at; value.lastSuccessBy = by; value.successCount++; value.pendingAttempt = null; value.codeRequest = null; value.cooldownUntil = null; }
  if (outcome === "FAILURE") { value.lastFailureAt = at; value.lastFailureReason = reason ?? null; value.pendingAttempt = null; value.codeRequest = null; }
  if (outcome === "PENDING") value.pendingAttempt = { at, by, method: changes.method ?? old?.method ?? "OTHER", vaultHandle: changes.vaultHandle ?? null, browserProfileId: changes.browserProfileId ?? null, usernameLabel: changes.username ?? null };
  // A Vault attempt must not replace a proven SSO recipe until the agent confirms it worked.
  if (outcome === "PENDING" && old) { Object.assign(value, old, { updatedAt: at, pendingAttempt: value.pendingAttempt }); }
  // The code ledger is no proof of a recipe either: it keeps the known facts.
  if (outcome === "CODE_REQUESTED" || outcome === "COOLDOWN") {
    // shortcut: 1 hour when the provider names no time (Microsoft's «reached your limit» names none); pass retryAfter when it does.
    const ledger = outcome === "CODE_REQUESTED" ? { codeRequest: { at, by } }
      : { cooldownUntil: new Date(retryAfter ? Date.parse(retryAfter) : Date.parse(at) + 3_600_000).toISOString(), lastFailureAt: at, lastFailureReason: reason ?? "the provider limited code requests" };
    if (old) Object.assign(value, old, { updatedAt: at }); Object.assign(value, ledger);
  }
  value.history = [...value.history.filter((event) => Date.parse(event.at) > Date.parse(at) - 180 * 86400000),
    { at, by, outcome, changes, reason: reason ?? null }].slice(-100);
  return value;
}
function codeRefusal(old: SiteSignin, until: string) {
  const limited = old.cooldownUntil && Date.parse(old.cooldownUntil) >= Date.parse(until);
  const session = old.lastSuccessAt ? ` The last sign-in (${old.lastSuccessAt}, ${old.lastSuccessBy}${old.browserProfileId ? `, browser profile ${old.browserProfileId}` : ""}) may still hold a session: reuse it.` : "";
  return `No new sign-in code for ${old.site} (${old.accountLabel}) before ${until}: ${limited ? `the site limited code requests (${old.lastFailureReason ?? "limit"})`
    : `one was requested at ${old.codeRequest!.at} by ${old.codeRequest!.by}; read it from the mailbox (only a message newer than that time, never a code already tried)`}.${session}`
    + " Do not press Send code, and never ask the operator to press it; report the wait instead.";
}
const labelled = (rows: SiteSignin[], site: string, label: string) => rows.find((row) => row.site === site && row.accountLabel.toLowerCase() === label.toLowerCase());
async function companyRecord(repository: SiteSigninsRepository, owner: string, site: string, label?: string) {
  const key = siteSigninKeySchema.parse({site}).site;
  const company = label ? null : siteSigninCompany(site);
  if (!SHARED_COMPANY_SITES.has(key) || !(label || company)) return null;
  const rows = await repository.list(owner);
  return labelled(rows, key, label ?? company!) ?? (company ? rows.find((row) => row.site === key && signinOfCompany(row, company)) : null) ?? null;
}
/** On a host companies share, a label keeps the spelling its record has, and a login another account's record holds is recorded there: under "main" it would replace the main account's own login (ČSOB over Allianz, 23/12). */
function ownLabel(rows: SiteSignin[], input: SiteSigninInput): SiteSigninInput {
  if (!SHARED_COMPANY_SITES.has(input.site)) return input;
  if (input.accountLabel !== "main" || !input.vaultHandle) return { ...input, accountLabel: labelled(rows, input.site, input.accountLabel)?.accountLabel ?? input.accountLabel };
  const holders = rows.filter((row) => row.site === input.site && row.vaultHandle === input.vaultHandle);
  return holders.length && !holders.some((row) => row.accountLabel === "main") ? { ...input, accountLabel: holders[0]!.accountLabel } : input;
}
export class InMemorySiteSigninsRepository implements SiteSigninsRepository {
  private rows = new Map<string, SiteSignin>();
  private key(owner: string, site: string, accountLabel = "main") { const key = siteSigninKeySchema.parse({site, accountLabel}); return JSON.stringify([owner, key.site, key.accountLabel]); }
  async get(owner: string, site: string, label?: string) { return await companyRecord(this, owner, site, label) ?? structuredClone(this.rows.get(this.key(owner, site, label)) ?? null); }
  async list(owner: string) { return structuredClone([...this.rows].filter(([key]) => JSON.parse(key)[0] === owner).map(([, row]) => row)); }
  async record(owner: string, input: SiteSigninInput, by: string, at = new Date().toISOString()) {
    const parsed = ownLabel(await this.list(owner), siteSigninRecordSchema.parse(input)); const key = this.key(owner, parsed.site, parsed.accountLabel);
    const value = update(this.rows.get(key) ?? null, parsed, by, at); this.rows.set(key, value); return structuredClone(value);
  }
  async dispose() {}
}
export class PostgresSiteSigninsRepository implements SiteSigninsRepository {
  constructor(private pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresSiteSigninsRepository(createSpacePgPool(url, {max: 2})); }
  async get(owner: string, site: string, accountLabel?: string) {
    const own = await companyRecord(this, owner, site, accountLabel);
    if (own) return own;
    const key = siteSigninKeySchema.parse({site, accountLabel});
    return (await this.pool.query<{record: SiteSignin}>("SELECT record FROM site_sign_ins WHERE owner_user_id=$1 AND site=$2 AND account_label=$3", [owner, key.site, key.accountLabel])).rows[0]?.record ?? null;
  }
  async list(owner: string) { return (await this.pool.query<{record: SiteSignin}>("SELECT record FROM site_sign_ins WHERE owner_user_id=$1 ORDER BY site, account_label", [owner])).rows.map((row) => row.record); }
  async record(owner: string, input: SiteSigninInput, by: string, at = new Date().toISOString()) {
    const given = siteSigninRecordSchema.parse(input); const client = await this.pool.connect(); let failed = false;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [JSON.stringify([owner, given.site])]);
      const rows = (await client.query<{record: SiteSignin}>("SELECT record FROM site_sign_ins WHERE owner_user_id=$1 AND site=$2 ORDER BY account_label", [owner, given.site])).rows.map((row) => row.record);
      const parsed = ownLabel(rows, given);
      const old = rows.find((row) => row.accountLabel === parsed.accountLabel) ?? null;
      const value = update(old, parsed, by, at);
      await client.query(`INSERT INTO site_sign_ins(owner_user_id,site,account_label,record,updated_at) VALUES($1,$2,$3,$4::jsonb,$5)
        ON CONFLICT(owner_user_id,site,account_label) DO UPDATE SET record=EXCLUDED.record,updated_at=EXCLUDED.updated_at`, [owner, parsed.site, parsed.accountLabel, JSON.stringify(value), at]);
      await client.query("COMMIT"); return value;
    } catch (error) { const rollback = await rollbackKeepingError(client, error); failed = rollback.failed; throw rollback.error; } finally { client.release?.(failed || undefined); }
  }
  async dispose() { await (this.pool as PgPoolLike & {end?: () => Promise<void>}).end?.(); }
}
