import { Resolver } from "node:dns/promises";
import type { MailCheckStatus, MailSender, MailTemplateContent } from "@space/contracts";
import type { TextClassify } from "../text-classifier.js";
import { mailSite } from "./site.js";

// The deliverability lab (plan clipboard:IJ2ovfLg1Lbw step 6), the server's own checks: DNS authentication of the sender's domain for its
// route, blocklists of the sending address and link domains, and the content of the template version. Each check answers a status, a
// score (0-100) and concrete fixes. Reputation, not evasion: nothing here suggests hiding content or rotating senders.

export interface LabCheck { kind: "DNS" | "DNSBL" | "LINT"; status: MailCheckStatus; score: number; details: { findings: string[]; fixes: string[]; [key: string]: unknown } }
export interface LabDns {
  txt(name: string): Promise<string[]>;
  mx(name: string): Promise<string[]>;
  a(name: string): Promise<string[]>;
  ptr(ip: string): Promise<string[]>;
  /** A records as the receiving servers see them: the egress name's forward check skips local /etc/hosts overrides (unset: a). */
  publicA?(name: string): Promise<string[]>;
}
/** Each route's DKIM selector on the sender's domain and what SPF must allow (SMTP: the egress address, or a and mx). */
const ROUTE_AUTH: Record<MailSender["config"]["route"], { selector: string; spf: (record: string, ip: string) => boolean; what: (ip: string) => string }> = {
  GMAIL_DELEGATED: { selector: "google", spf: (record) => /include:_spf\.google\.com/.test(record), what: () => "include:_spf.google.com" },
  GMAIL_CONNECTOR: { selector: "google", spf: (record) => /include:_spf\.google\.com/.test(record), what: () => "include:_spf.google.com" },
  SMTP: { selector: "default", spf: (record, ip) => (ip !== "" && record.includes(`ip4:${ip}`)) || /\s[+]?(a|mx)(\s|$)/.test(record), what: (ip) => ip ? `ip4:${ip}` : "a mx" }
};

export function systemDns(timeoutMs = 5_000): LabDns {
  const resolver = new Resolver({ timeout: timeoutMs, tries: 2 });
  const quiet = async <T>(lookup: () => Promise<T[]>) => lookup().catch(() => [] as T[]);
  // The API host's resolver answers example.invalid from /etc/hosts (192.0.2.110, SMTP over wg-host2 since 3/12); receivers ask public DNS.
  const publicResolver = new Resolver({ timeout: timeoutMs, tries: 2 });
  publicResolver.setServers(["1.1.1.1", "8.8.8.8"]);
  return {
    publicA: (name) => quiet(() => publicResolver.resolve4(name)),
    txt: async (name) => (await quiet(() => resolver.resolveTxt(name))).map((chunks) => chunks.join("")),
    mx: async (name) => (await quiet(() => resolver.resolveMx(name))).map((record) => record.exchange.toLowerCase()),
    a: (name) => quiet(() => resolver.resolve4(name)),
    ptr: (ip) => quiet(() => resolver.reverse(ip))
  };
}

const score = (findings: number, fails: number) => Math.max(0, 100 - fails * 40 - findings * 10);
const status = (fails: number, warns: number): MailCheckStatus => fails ? "FAIL" : warns ? "WARN" : "PASS";

/** SPF, DKIM, DMARC and alignment for the route, MX of the From domain, and the egress PTR for SMTP. */
export async function dnsCheck(dns: LabDns, sender: Pick<MailSender, "domain" | "config">, egressIp = mailSite().egressIp): Promise<LabCheck> {
  const auth = ROUTE_AUTH[sender.config.route];
  const what = auth.what(egressIp);
  const findings: string[] = []; const fixes: string[] = []; let fails = 0; let warns = 0;
  const spf = (await dns.txt(sender.domain)).filter((record) => /^v=spf1\b/i.test(record));
  if (spf.length !== 1) { fails++; findings.push(spf.length ? "more than one SPF record" : "no SPF record"); fixes.push(`publish one TXT "v=spf1 ... ${what} ~all" on ${sender.domain}`); }
  else if (!auth.spf(spf[0]!, egressIp)) { fails++; findings.push(`SPF does not allow this route (${what})`); fixes.push(`add ${what} to the SPF record of ${sender.domain}`); }
  else if (spf[0]!.toLowerCase().split(/\s+/).some((term) => term === "+all" || term === "all")) { fails++; findings.push("SPF ends in +all (anyone may send)"); fixes.push("end the SPF record with ~all or -all"); }
  const selector = sender.config.route === "SMTP" && sender.config.dkim ? sender.config.dkim.selector : auth.selector;
  const dkim = (await dns.txt(`${selector}._domainkey.${sender.domain}`)).find((record) => /(^|;)\s*p=[A-Za-z0-9+/]/.test(record));
  if (!dkim) { fails++; findings.push(`no DKIM key at ${selector}._domainkey.${sender.domain}`); fixes.push(`publish the route's DKIM key (selector ${selector}) for ${sender.domain}`); }
  const dmarc = (await dns.txt(`_dmarc.${sender.domain}`)).find((record) => /^v=DMARC1/i.test(record));
  if (!dmarc) { fails++; findings.push("no DMARC record"); fixes.push(`publish _dmarc.${sender.domain} TXT "v=DMARC1; p=none; rua=mailto:..." and tighten later`); }
  else {
    if (!/rua=/i.test(dmarc)) { warns++; findings.push("DMARC has no rua (no reports)"); fixes.push(`add rua=mailto:<a mailbox we read> to _dmarc.${sender.domain} to see who sends as the domain`); }
    if (/p=none/i.test(dmarc)) { warns++; findings.push("DMARC p=none"); fixes.push("move DMARC to p=quarantine once the reports are clean"); }
  }
  if (!(await dns.mx(sender.domain)).length) { fails++; findings.push(`${sender.domain} has no MX (replies and bounces have nowhere to go)`); fixes.push(`publish an MX for ${sender.domain}`); }
  if (sender.config.route === "SMTP" && !egressIp) { fails++; findings.push("no egress address is set, so its reverse name is unchecked"); fixes.push("set SPACE_MAIL_EGRESS_IP to the public address SMTP mail leaves from"); }
  else if (sender.config.route === "SMTP") {
    const names = await dns.ptr(egressIp);
    const forward = names.length ? await (dns.publicA ? dns.publicA(names[0]!) : dns.a(names[0]!)) : [];
    if (!names.length || !forward.includes(egressIp)) { fails++; findings.push(`${egressIp} has no forward-confirmed reverse name`); fixes.push(`set the PTR of ${egressIp} to the HELO name with a matching A record`); }
  }
  return { kind: "DNS", status: status(fails, warns), score: score(warns, fails), details: { findings, fixes, domain: sender.domain, route: sender.config.route, selector } };
}

const IP_LISTS = ["zen.spamhaus.org", "b.barracudacentral.org", "bl.spamcop.net"];
const DOMAIN_LISTS = ["dbl.spamhaus.org", "multi.surbl.org"];
/** The IP blocklists listing this address (a campaign IP route's auto-pause); Spamhaus's refusal of public resolvers is no listing. */
export async function ipListings(dns: LabDns, ip: string): Promise<string[]> {
  const reversed = ip.split(".").reverse().join(".");
  const found: string[] = [];
  for (const list of IP_LISTS) if ((await dns.a(`${reversed}.${list}`)).some((answer) => answer.startsWith("127.") && !answer.startsWith("127.255.255."))) found.push(list);
  return found;
}
/** Blocklists of the sending address (SMTP route) and of the sender's and links' domains. Spamhaus refuses public resolvers (127.255.255.x): UNKNOWN. */
export async function dnsblCheck(dns: LabDns, sender: Pick<MailSender, "domain" | "config">, linkDomains: string[], egressIp = mailSite().egressIp): Promise<LabCheck> {
  const findings: string[] = []; const fixes: string[] = []; const unknown: string[] = []; let fails = 0;
  const listed = async (name: string, list: string) => {
    const answers = await dns.a(`${name}.${list}`);
    if (answers.some((answer) => answer.startsWith("127.255.255."))) { unknown.push(list); return false; }
    return answers.some((answer) => answer.startsWith("127."));
  };
  // Without an egress address (unset SPACE_MAIL_EGRESS_IP) the DNS check already fails the SMTP route.
  if (sender.config.route === "SMTP" && egressIp) {
    const reversed = egressIp.split(".").reverse().join(".");
    for (const list of IP_LISTS) if (await listed(reversed, list)) { fails++; findings.push(`${egressIp} is listed on ${list}`); fixes.push(`request delisting of ${egressIp} at ${list} and find what sent spam from it`); }
  }
  for (const domain of new Set([sender.domain, ...linkDomains])) {
    for (const list of DOMAIN_LISTS) if (await listed(domain, list)) { fails++; findings.push(`${domain} is listed on ${list}`); fixes.push(`remove links to ${domain} or get it delisted at ${list}`); }
  }
  if (unknown.length) findings.push(`not answered (needs a registered resolver): ${[...new Set(unknown)].join(", ")}`);
  return { kind: "DNSBL", status: fails ? "FAIL" : "PASS", score: fails ? 0 : 100, details: { findings, fixes, unknown: [...new Set(unknown)] } };
}

const SHORTENERS = /^(bit\.ly|t\.co|tinyurl\.com|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly|shorturl\.at|tiny\.cc)$/i;
const WORDING_QUESTION = `The text is the subject and the visible text of one marketing mail, in any language. BAIT: a spam filter or a wary reader would take its wording for spam: pressure to act at once, exaggerated or unbelievable promises, prizes, easy money, "free" as the lure, or miracle, gambling or crypto pitches. OTHER: it says plainly what is offered, also when it names a price, a discount, free shipping or an end date once.`;
/** The domains every https link points at (in HTML links or plain text). */
export function linkDomains(content: string): string[] {
  return [...new Set([...content.matchAll(/https:\/\/([^/"'?#:\s<>]+)/gi)].map((match) => match[1]!.toLowerCase().replace(/[.,;)]+$/, "")))];
}
/** The template version's content: plain text, size (Gmail clips at 102 KB), images against text, link domains, hidden text, the subject. */
/** A built message as text: its headers, and its base64 parts and encoded-word headers decoded. */
export function mimeText(raw: Buffer): string {
  return raw.toString("utf8")
    .replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]*)\?=/gi, (_, part: string) => Buffer.from(part, "base64").toString("utf8"))
    .replace(/(Content-Transfer-Encoding: base64\r\n(?:[^\r\n]+\r\n)*\r\n)((?:[A-Za-z0-9+/=]+\r\n)+)/gi, (_, head: string, body: string) => head + Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"));
}
/** The template version's content and, with `sent` (plan vxtgxdSGE586 step 7b), the built message: one-click unsubscribe and no host of the
 * shared endpoints in mail from a domain with its own (operator 23/11: examplestore.example mail never names oll4.com). Authentication and ARC are
 * the DNS check and the seed verdict. */
export async function lintCheck(content: Pick<MailTemplateContent, "subject" | "preheader" | "html" | "text">, senderDomain: string, sent?: { text: string; foreignHosts: string[] }, classify?: TextClassify): Promise<LabCheck> {
  const findings: string[] = []; const fixes: string[] = []; let fails = 0; let warns = 0;
  const htmlBytes = Buffer.byteLength(content.html, "utf8");
  if (htmlBytes > 90_000) { fails++; findings.push(`HTML is ${Math.round(htmlBytes / 1024)} KB`); fixes.push("cut the HTML under 90 KB (Gmail clips at 102 KB and hides the unsubscribe line)"); }
  const visible = content.html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim(); // format: html
  const images = (content.html.match(/<img\b/gi) ?? []).length; // format: html
  if (images && visible.length < 200) { warns++; findings.push(`${images} image(s) with only ${visible.length} characters of text`); fixes.push("write the offer in real text; images alone read as spam and show nothing when images are off"); }
  if (content.text.trim().length < Math.min(200, visible.length / 3)) { warns++; findings.push("the plain-text part is much shorter than the HTML"); fixes.push("make the plain-text part say what the HTML says"); }
  if (/<img\b(?![^>]*\balt=)/i.test(content.html)) { warns++; findings.push("images without alt text"); fixes.push("give every image an alt text"); } // format: html
  const domains = linkDomains(`${content.html}\n${content.text}`);
  const short = domains.filter((domain) => SHORTENERS.test(domain));
  if (short.length) { fails++; findings.push(`link shorteners: ${short.join(", ")}`); fixes.push("link to the real page on our own domain"); }
  const foreign = domains.filter((domain) => !domain.endsWith(senderDomain) && !SHORTENERS.test(domain));
  if (foreign.length > 3) { warns++; findings.push(`links to ${foreign.length} other domains`); fixes.push("keep links on the brand's own domain"); }
  if (/(display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(px)?\b)/i.test(content.html)) { fails++; findings.push("hidden text in the template"); fixes.push("remove hidden text (the server adds the preheader itself)"); } // format: html
  if (content.subject.length > 78) { warns++; findings.push(`the subject is ${content.subject.length} characters`); fixes.push("keep the subject under about 60 characters"); }
  const letters = content.subject.replace(/[^\p{L}]/gu, "");
  if (letters.length >= 8 && letters === letters.toUpperCase()) { warns++; findings.push("the subject is in capitals"); fixes.push("write the subject in sentence case"); }
  if (/[!?]{2,}|€€|\$\$/.test(content.subject)) { warns++; findings.push("repeated punctuation or currency signs in the subject"); fixes.push("one exclamation mark at most, no repeated symbols"); }
  const wording = await classify?.({ question: WORDING_QUESTION, kinds: ["BAIT", "OTHER"], text: `${content.subject}\n${visible}` }).catch(() => null);
  if (!wording) findings.push("the wording was not checked for spam bait (no answer from the model)");
  else if (wording.kind === "BAIT" && wording.confidence >= 0.8) { warns++; findings.push("the wording reads as spam bait"); fixes.push("say the offer plainly, without pressure or big promises"); }
  if (!content.preheader) { warns++; findings.push("no preheader"); fixes.push("add a preheader: the line inboxes show after the subject"); }
  if (sent) {
    if (!/^List-Unsubscribe: <https:/m.test(sent.text) || !/^List-Unsubscribe-Post: List-Unsubscribe=One-Click\r?$/m.test(sent.text)) { warns++; findings.push("no one-click unsubscribe (mailto only)"); fixes.push("give the instance an https unsubscribe endpoint (SPACE_MAIL_UNSUBSCRIBE_BASE_URL or _URLS)"); }
    const named = sent.foreignHosts.filter((host) => sent.text.toLowerCase().includes(host.toLowerCase()));
    if (named.length) { fails++; findings.push(`the message names ${named.join(", ")}`); fixes.push(`keep ${senderDomain} mail on its own domain: take ${named.join(", ")} out of the template, the sender's footer and the endpoints`); }
  }
  return { kind: "LINT", status: status(fails, warns), score: score(warns, fails), details: { findings, fixes, htmlBytes, images, linkDomains: domains } };
}
