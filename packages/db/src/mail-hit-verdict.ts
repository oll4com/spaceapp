// Which tracked mail opens and clicks a person made and which a machine made (operator nous_msg:4de4dd34, 4/12: "measure it, don't estimate it").
// Mail-security gateways (Microsoft Safe Links, Proofpoint, Mimecast, Barracuda), Gmail's link check, Apple's privacy prefetch and cloud crawlers
// open and click mail nobody read. Judged at read time from what each hit stored, so every past hit is classified the same way. Pure: no network.
import type { MailOpenHit } from "@space/contracts";

/** A hit with its verdict: `scanner` names why a machine made it, null for a person. */
export type JudgedHit = MailOpenHit & { scanner: string | null };

// A delivery scan comes within seconds of the send; a reader is rarely that fast.
const AFTER_SEND_MS = 20_000;
// A scanner follows every link of a mail at once; a person clicks one, maybe two, in this window.
const BURST_MS = 10_000;
const BURST_LINKS = 3;
// One recipient's mail clicked from this many networks is a gateway's farm, not a person (3/12: one mail 931 clicks, 231 IPs, 32 ASNs).
const FANOUT_NETWORKS = 4;

// Data-centre ASNs seen on our mail 1-3/12 (8075: Microsoft Safe Links), sure before the classifier answers; its networkKind judges every other network (migration 0490).
const DATACENTRE_ASN = new Set([8075, 212238, 42708, 137409, 202448, 43289, 206092, 35526, 22616, 62044, 26211, 22843, 30031, 15324]);
// Reverse-DNS domains of clouds and mail-security gateways (Proofpoint pphosted.com, Mimecast, Symantec messagelabs.com), matched on whole labels.
const SCANNER_DOMAINS = ["amazonaws.com", "googleusercontent.com", "google.com", "outlook.com", "pphosted.com", "mimecast.com", "messagelabs.com", "barracudanetworks.com",
  "your-server.de", "ovh.net", "linode.com", "linodeusercontent.com", "digitalocean.com", "vultrusercontent.com"];
// Image proxies fetch the pixel when the reader opens the mail, so their network is no sign of a machine for an open (open-tracking.ts mailProxy's names).
const READER_PROXY = new Set(["Google Image Proxy", "Yahoo proxy", "Outlook proxy"]);

const under = (host: string | null, domains: string[]) => !!host && domains.some((domain) => host.toLowerCase() === domain || host.toLowerCase().endsWith(`.${domain}`));
// format: http-header — User-Agent comment items (RFC 9110 §10.1.5); Gmail's image proxy names itself "GoogleImageProxy" via "ggpht.com".
const uaItems = (ua: string | null) => new Set((ua ?? "").toLowerCase().split(/[\s;()]+/));
const asn = (hit: MailOpenHit) => /^AS(\d+)\b/.exec(hit.isp ?? "")?.[1] ?? null;
const network = (hit: MailOpenHit) => asn(hit) ?? hit.ip ?? "?";
const datacentre = (hit: MailOpenHit) => DATACENTRE_ASN.has(Number(asn(hit))) || hit.networkKind === "DATACENTRE" || under(hit.rdns, SCANNER_DOMAINS);

/** Why one hit, alone, is a machine's; null when nothing about it says so. */
function ownSign(hit: MailOpenHit, sentAt: number): string | null {
  const ua = hit.userAgent;
  if (hit.method === "HEAD") return "HEAD request";
  const items = uaItems(ua);
  if (hit.kind === "OPEN" && under(hit.rdns, ["google.com", "googleusercontent.com"]) && !items.has("googleimageproxy") && !items.has("ggpht.com")) return "Gmail delivery scan";
  if (hit.kind === "OPEN" && hit.proxy === "Apple Mail Privacy") return "Apple privacy prefetch";
  // A bare "Mozilla/5.0" is no browser's: every browser adds its platform and engine.
  if (hit.agentKind === "AUTOMATED" || ua?.trim() === "Mozilla/5.0") return "scanner user agent";
  if (datacentre(hit) && !(hit.kind === "OPEN" && READER_PROXY.has(hit.proxy ?? ""))) return "data-centre network";
  const delay = Date.parse(hit.at) - sentAt;
  if (delay >= 0 && delay < AFTER_SEND_MS) return "within 20 s of the send";
  return null;
}

/** Every hit of one tracked mail with its verdict, in the order given. */
export function judgeHits(hits: MailOpenHit[], sentAtIso: string): JudgedHit[] {
  const sentAt = Date.parse(sentAtIso);
  const clicks = hits.filter((hit) => hit.kind === "CLICK");
  const networks = new Set(clicks.map(network)).size;
  return hits.map((hit) => {
    let scanner = ownSign(hit, sentAt);
    if (!scanner && hit.kind === "CLICK") {
      const at = Date.parse(hit.at);
      const near = new Set(clicks.filter((other) => Math.abs(Date.parse(other.at) - at) <= BURST_MS).map((other) => other.url));
      if (near.size >= BURST_LINKS) scanner = `${near.size} links within ${BURST_MS / 1000} s`;
      else if (networks >= FANOUT_NETWORKS) scanner = `one mail clicked from ${networks} networks`;
    }
    return { ...hit, scanner };
  });
}
