import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { mailAddressDomain, mailAddressSchema } from "@space/contracts";
import type { MailCampaignsRepository } from "@space/db";
import type { MailCampaignsService } from "./service.js";
import { checkContactHealth, createDomainCheck } from "./health.js";
import { systemDns, type LabDns } from "./lab.js";
import { MAIL_TRACKING_RELAY_IP } from "./open-tracking.js";
import { mailSiteFeedKey } from "./site-feed.js";

/**
 * Double opt-in for the ExampleStore newsletter (plan clipboard:g8S69Tp0HRwg 5c, part A; decision nous_decision:99b45a5c: grow only from confirmed
 * opt-ins). subscribe mails one confirmation link and stores nothing; only confirm puts the address on the list, with source, time and text version.
 * public-host only, with the site key (public-host hosts other sites). Same answer for any address, so the form tells nobody who is subscribed.
 */
export const MAIL_SUBSCRIBE_ROUTE = "/api/public/mail/subscribe";
export const MAIL_CONFIRM_ROUTE = "/api/public/mail/confirm";
export const EXAMPLESTORE_OPTIN = { listId: "mlist:zayEj9KgxGxT", senderId: "msender:xSCl6N3IieNN" };
const SOURCES = ["examplestore.example/newsletter", "examplestore.example/el/newsletter", "examplestore.example/footer", "examplestore.example/el/footer"] as const;
/** The consent sentence shown next to the form, by version: a member's optin_text names which one they agreed to. */
export const OPTIN_TEXTS = {
  "nl-1": {
    el: "Θέλω να λαμβάνω εβδομαδιαίες προσφορές ψηφιακών παιχνιδιών από το ExampleStore. Μπορώ να διαγραφώ με ένα κλικ.",
    en: "I want to receive weekly digital game deals from ExampleStore. I can unsubscribe with one click."
  }
} as const;
const FOOTER = "ExampleStore · INTRATRADE ΜΟΝΟΠΡΟΣΩΠΗ Ι.Κ.Ε. · Οδός Παραδείγματος 1, 00000 Πάτρα · ΓΕΜΗ 000000000000";
const TOKEN_TTL_MS = 48 * 3_600_000;
const HOUR = 3_600_000;

const subscribeSchema = z.object({
  address: mailAddressSchema,
  source: z.enum(SOURCES),
  textVersion: z.enum(["nl-1"]),
  locale: z.enum(["el", "en"]),
  ipHash: z.string().regex(/^[a-f0-9]{16,64}$/)
}).strict();
type Optin = { a: string; s: (typeof SOURCES)[number]; v: "nl-1"; l: "el" | "en"; e: number };

const mac = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest().subarray(0, 16).toString("base64url");
export function optinToken(key: Buffer, optin: Optin): string {
  const body = Buffer.from(JSON.stringify(optin)).toString("base64url");
  return `${body}.${mac(key, body)}`;
}
export function readOptinToken(key: Buffer, token: string, now = Date.now()): Optin | null {
  const [body, given, extra] = token.split(".");
  if (!body || !given || extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(body)) return null;
  const expected = Buffer.from(mac(key, body));
  if (Buffer.byteLength(given) !== expected.length || !timingSafeEqual(Buffer.from(given), expected)) return null;
  try {
    const optin = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Optin;
    return typeof optin.e === "number" && optin.e > now && (SOURCES as readonly string[]).includes(optin.s) ? optin : null;
  } catch { return null; }
}

function confirmMail(locale: "el" | "en", link: string) {
  return locale === "el" ? {
    subject: "Επιβεβαιώστε την εγγραφή σας στις προσφορές του ExampleStore",
    text: ["Γεια σας,", "", "Ζητήσατε να λαμβάνετε εβδομαδιαίες προσφορές ψηφιακών παιχνιδιών από το ExampleStore.",
      "Για να ολοκληρωθεί η εγγραφή, ανοίξτε τον σύνδεσμο και πατήστε «Επιβεβαίωση» (ισχύει 48 ώρες):", "", link, "",
      "Αν δεν το ζητήσατε εσείς, αγνοήστε αυτό το μήνυμα: χωρίς επιβεβαίωση δεν θα σας στείλουμε τίποτα άλλο.", "", FOOTER].join("\n")
  } : {
    subject: "Confirm your ExampleStore deals subscription",
    text: ["Hello,", "", "You asked to receive weekly digital game deals from ExampleStore.",
      "To finish, open the link and press \"Confirm\" (valid for 48 hours):", "", link, "",
      "If you did not ask for this, ignore this message: without a confirmation we will not send you anything else.", "", FOOTER].join("\n")
  };
}

export function registerMailSiteOptin(app: FastifyInstance, service: MailCampaignsService, repository: MailCampaignsRepository, secret: string,
  target: { listId: string; senderId: string; dns?: LabDns } = EXAMPLESTORE_OPTIN) {
  const siteKey = Buffer.from(mailSiteFeedKey(secret));
  const tokenKey = Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.from("space-mail-campaigns"), Buffer.from("optin-confirm"), 32));
  const receives = createDomainCheck(target.dns ?? systemDns());
  // shortcut: in-memory counts (hashed keys, no unconfirmed address is stored), reset by an API restart; move to mail_campaign_events if abused.
  const hits = new Map<string, number[]>();
  const allow = (key: string, max: number, windowMs: number, now: number) => {
    for (const [known, times] of hits) if (times.at(-1)! <= now - 24 * HOUR) hits.delete(known);
    const recent = (hits.get(key) ?? []).filter((at) => at > now - windowMs);
    if (recent.length >= max) return false;
    hits.set(key, [...recent, now]);
    return true;
  };
  const refused = (request: FastifyRequest) => {
    if (request.ip !== MAIL_TRACKING_RELAY_IP && request.ip !== `::ffff:${MAIL_TRACKING_RELAY_IP}`) return 403;
    const given = Buffer.from(String(request.headers["x-space-site-key"] ?? ""));
    return given.length !== siteKey.length || !timingSafeEqual(given, siteKey) ? 401 : 0;
  };
  // The person's own UNSUBSCRIBE rows can be lifted by a confirmed opt-in; any other suppression (bounce, complaint, do not contact, a domain) blocks.
  const suppression = async (siteOwner: string, address: string) => {
    const own = (await repository.listSuppressions(siteOwner, { q: address })).filter((row) => row.pattern === address);
    const liftable = own.length > 0 && own.every((row) => row.reason === "UNSUBSCRIBE");
    return { own, blocked: (await repository.suppressedAmong(siteOwner, [address])).size > 0 && !liftable };
  };
  const owner = async () => {
    for (const candidate of await repository.contactOwners()) if (await repository.getSender(candidate, target.senderId)) return candidate;
    return null;
  };

  app.post(MAIL_SUBSCRIBE_ROUTE, { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const code = refused(request);
    if (code) return reply.code(code).send({ error: "Only the site's server passes subscriptions on." });
    const parsed = subscribeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Not a subscription." });
    const { address, source, textVersion, locale, ipHash } = parsed.data;
    const now = Date.now();
    if (!allow(`ip:${ipHash}`, 3, HOUR, now)) return reply.code(429).send({ error: "Too many subscriptions from this address; try again in an hour." });
    const siteOwner = await owner();
    if (!siteOwner) return reply.code(503).send({ error: "This Space has no ExampleStore sender." });
    // Silently no mail (same answer): an example.invalid placeholder, a domain that takes no mail, or a suppression the person cannot lift (bounce, complaint, do not contact).
    const { blocked } = await suppression(siteOwner, address);
    const health = await checkContactHealth({ address, domain: mailAddressDomain(address), health: "UNKNOWN", softBounces: 0, lastEngagedAt: null }, receives);
    if (address.endsWith("@example.invalid") || blocked || health.health === "INVALID") return { ok: true };
    if (!allow(`to:${createHash("sha256").update(address).digest("hex")}`, 1, 24 * HOUR, now)) return { ok: true };
    const token = optinToken(tokenKey, { a: address, s: source, v: textVersion, l: locale, e: now + TOKEN_TTL_MS });
    const mail = confirmMail(locale, `https://examplestore.example${locale === "el" ? "/el" : ""}/newsletter/confirm/?t=${token}`);
    // Not awaited: a send's duration would tell which addresses got a mail.
    void service.sendTransactional(siteOwner, target.senderId, { to: address, ...mail, fromName: "ExampleStore", utf8: true })
      .catch((error: unknown) => request.log.warn({ err: error }, "Newsletter confirmation mail failed."));
    return { ok: true };
  });

  app.post(MAIL_CONFIRM_ROUTE, { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (request, reply) => {
    const code = refused(request);
    if (code) return reply.code(code).send({ error: "Only the site's server passes confirmations on." });
    const token = (request.body as { token?: unknown } | null)?.token;
    const optin = typeof token === "string" && token.length <= 1500 ? readOptinToken(tokenKey, token) : null;
    if (!optin) return reply.code(400).send({ error: "Not a valid or current confirmation link." });
    const siteOwner = await owner();
    if (!siteOwner) return reply.code(503).send({ error: "This Space has no ExampleStore sender." });
    // The person proved the mailbox: their own old UNSUBSCRIBE is lifted (spec 5c default); a bounce, complaint or do-not-contact never is.
    const known = await repository.getContact(siteOwner, optin.a);
    const { own, blocked } = await suppression(siteOwner, optin.a);
    if (blocked || known?.health === "BOUNCED" || known?.health === "COMPLAINED") return reply.code(409).send({ error: "This address cannot be subscribed." });
    for (const row of own) await service.removeSuppression(siteOwner, row.pattern, `its owner's confirmed opt-in (${optin.s})`);
    const date = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Athens" }).format(new Date());
    const result = await service.importContacts(siteOwner, target.listId,
      { rows: [{ address: optin.a, attributes: { optin_date: date, optin_source: optin.s, optin_text: optin.v } }], overwrite: true }, `double opt-in: ${optin.s}`);
    if (result.suppressed || result.invalid) return reply.code(409).send({ error: "This address cannot be subscribed." });
    if (known?.health === "UNSUBSCRIBED") await repository.updateContactHealth(siteOwner, known.id, { health: "UNKNOWN", reasons: [`subscribed again (double opt-in, ${optin.s})`] });
    return result.added ? { ok: true } : { ok: true, already: true };
  });
}
