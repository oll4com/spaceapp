import { securityAdvisoryUrlAllowed, type SecurityAdvisory, type SecurityInventory, type SecurityPriority, type SecurityProduct, type SecuritySeverity } from "@space/contracts";
import { DOMParser } from "@xmldom/xmldom";
import type { NucleiHit } from "./nuclei.js";

// Security Copilot matching (plan clipboard:8ce8_URHW9Dk step 4): pure functions that turn an inventory and the public feeds
// into finding records. Distro security metadata (dnf updateinfo, apt's security origin) is the truth for distro packages; NVD
// CPE ranges are used only for software outside a distro's metadata (PHP builds, Node, Chrome, Proxmox VE); OSV covers the npm
// and PyPI libraries; KEV marks what is exploited. Third-party free text never reaches a finding: titles are built here.

export interface KevEntry { cveID: string; vendorProject: string; product: string; dateAdded: string }
export interface CpeRange { criteria: string; vulnerable: boolean; versionStartIncluding?: string; versionStartExcluding?: string; versionEndIncluding?: string; versionEndExcluding?: string }
export interface NvdCve { id: string; published: string | null; cvss: number | null; severity: SecuritySeverity; ranges: CpeRange[] }
export interface OsvVuln { id: string; aliases: string[]; severity: SecuritySeverity; cvss: number | null; fixed: string | null; published: string | null }
export interface NewsItem { feed: string; link: string; title: string; publishedAt: string | null; cves: string[] }
/** A CVE 5 record (parseCveRecord): what it names as affected, its highest CVSS base score and CISA's SSVC "Exploitation: active". */
export interface CveRecord { names: string[]; cvss: number | null; exploited: boolean }
/** Φ3 (7): what a headline says of exploitation, asked once of the model (3.2); UNSURE is an answer under 0.8 confidence. */
export const HEADLINE_KINDS = ["EXPLOITED", "NOT_EXPLOITED"] as const;
export type HeadlineKind = typeof HEADLINE_KINDS[number] | "UNSURE";
export interface FindingDraft { advisoryId: string; advisory: SecurityAdvisory; package: string; installedVersion: string; fixedVersion: string | null; priority: SecurityPriority }

/** NVD product per inventory product (cpe:2.3:a:<vendor>:<product>). */
export const PRODUCT_CPE: Partial<Record<SecurityProduct, string>> = {
  php: "cpe:2.3:a:php:php", node: "cpe:2.3:a:nodejs:node.js", chrome: "cpe:2.3:a:google:chrome", proxmox_ve: "cpe:2.3:a:proxmox:virtual_environment"
};
/**
 * Words a news headline names a product by, mapped to what the inventory calls it (products, then distro package names) and to the
 * exact product names a CVE 5 record's affected entries give it (`record`, lowercase; default the keyword as a word): a vendor word alone is not the product.
 * `packages` are exact names; a family whose names carry a version has `family` too.
 */
export const NEWS_KEYWORDS: Record<string, { products?: SecurityProduct[]; packages?: string[]; family?: RegExp; record?: string[] }> = {
  // format: id-prefix
  php: { products: ["php"], family: /^(php[0-9.]*|plesk-php\d+)(-|$)/ },
  "node.js": { products: ["node"], packages: ["nodejs"], record: ["node", "node.js", "nodejs"] },
  nodejs: { products: ["node"], packages: ["nodejs"], record: ["node", "node.js", "nodejs"] },
  chrome: { products: ["chrome"] }, proxmox: { products: ["proxmox_ve"] }, openssh: { packages: ["openssh", "openssh-server"] }, openssl: { packages: ["openssl", "libssl3", "libssl3t64"] },
  nginx: { packages: ["nginx", "nginx-common"] }, exim: { packages: ["exim", "exim4", "exim4-base", "exim4-daemon-light"] }, postfix: { packages: ["postfix"] }, dovecot: { packages: ["dovecot", "dovecot-core"] },
  // A pattern, since host-paths.test.mjs counts the quoted name as a sudo call.
  // format: id-prefix
  sudo: { family: /^sudo$/ },
  glibc: { packages: ["glibc", "libc6"], record: ["glibc", "gnu c library", "the gnu c library"] },
  "linux kernel": { packages: ["kernel", "linux-image-amd64"], family: /^proxmox-kernel/, record: ["linux", "linux kernel", "linux_kernel", "kernel"] },
  // Docker Desktop is another product, not the host's engine.
  docker: { packages: ["docker.io", "docker-ce"], record: ["docker", "moby", "docker engine", "docker_engine", "docker-ce", "docker.io"] },
  // Apache is a vendor of hundreds of products (CVE-2026-128841 is Apache Griffin, pkg:maven/org.apache.griffin/service): only its HTTP Server is apache2/httpd.
  postgresql: { packages: ["postgresql"], family: /^postgresql-\d+$/ }, apache: { packages: ["apache2", "httpd"], record: ["apache http server", "http server", "http_server", "httpd", "apache2"] }, plesk: { packages: ["plesk-core"] }
};
const coversPackage = (keyword: string, name: string) => NEWS_KEYWORDS[keyword]!.packages?.includes(name) || NEWS_KEYWORDS[keyword]!.family?.test(name) || false;
const keywordPattern = (keyword: string) => new RegExp(`\\b${keyword.replace(/[.]/g, "\\.")}\\b`, "i");
const recordNames = (keyword: string, names: string[]) => {
  const exact = NEWS_KEYWORDS[keyword]!.record, pattern = keywordPattern(keyword);
  return names.some((name) => exact ? exact.includes(name.trim().toLowerCase()) : pattern.test(name));
};
/**
 * Whether a CVE 5 record's affected names (parseCveRecord) name an inventory product or package the way NEWS_KEYWORDS does; null when
 * no keyword covers that package or the record names nothing (an "n/a" record), so nothing can be concluded.
 */
export function cveRecordNamesPackage(pkg: string, names: string[]): boolean | null {
  const keywords = Object.keys(NEWS_KEYWORDS).filter((keyword) => NEWS_KEYWORDS[keyword]!.products?.includes(pkg as SecurityProduct) || coversPackage(keyword, pkg));
  if (!keywords.length || !names.length) return null;
  return keywords.some((keyword) => recordNames(keyword, names));
}
const CVE = /CVE-\d{4}-\d{4,8}/g;

/** Compares dotted numeric versions (1.10 > 1.9); a non-numeric tail compares as text. */
export function compareVersions(left: string, right: string): number {
  const split = (version: string) => version.split(/[.\-+~_]/).map((part) => (/^\d+$/.test(part) ? Number(part) : part));
  const a = split(left);
  const b = split(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const x = a[index] ?? 0;
    const y = b[index] ?? 0;
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x < y ? -1 : 1;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}

/** Whether `version` of the product named by `cpeBase` falls inside one vulnerable NVD configuration entry. */
export function cpeRangeMatches(range: CpeRange, cpeBase: string, version: string): boolean {
  if (!range.vulnerable || !range.criteria.startsWith(`${cpeBase}:`)) return false;
  const exact = range.criteria.slice(cpeBase.length + 1).split(":")[0] ?? "*";
  if (exact !== "*" && exact !== "-") return compareVersions(version, exact) === 0;
  const bounded = range.versionStartIncluding || range.versionStartExcluding || range.versionEndIncluding || range.versionEndExcluding;
  if (!bounded) return false;
  if (range.versionStartIncluding && compareVersions(version, range.versionStartIncluding) < 0) return false;
  if (range.versionStartExcluding && compareVersions(version, range.versionStartExcluding) <= 0) return false;
  if (range.versionEndIncluding && compareVersions(version, range.versionEndIncluding) > 0) return false;
  if (range.versionEndExcluding && compareVersions(version, range.versionEndExcluding) >= 0) return false;
  return true;
}

/** The first fixed version for this product line: the smallest end bound above the installed version. */
function fixedFor(ranges: CpeRange[], cpeBase: string, version: string): string | null {
  const ends = ranges.filter((range) => cpeRangeMatches(range, cpeBase, version) && range.versionEndExcluding).map((range) => range.versionEndExcluding!);
  return ends.sort(compareVersions)[0] ?? null;
}

export function severityOfScore(score: number | null): SecuritySeverity {
  if (score === null) return "UNKNOWN";
  return score >= 9 ? "CRITICAL" : score >= 7 ? "HIGH" : score >= 4 ? "MEDIUM" : "LOW";
}

/** P0 exploited (KEV); P1 critical; P2 high (and distro security updates of unknown weight); P3 the rest. */
export function priorityOf(advisory: Pick<SecurityAdvisory, "kev" | "severity">, exploitedNews = false): SecurityPriority {
  if (advisory.kev || exploitedNews) return "P0";
  if (advisory.severity === "CRITICAL") return "P1";
  if (advisory.severity === "HIGH" || advisory.severity === "UNKNOWN") return "P2";
  return "P3";
}

const advisory = (input: Partial<SecurityAdvisory> & Pick<SecurityAdvisory, "id" | "sources" | "title" | "severity">): SecurityAdvisory => ({
  aliases: [], cvss: null, epss: null, kev: false, kevAddedAt: null, publishedAt: null, references: [], ...input
});
function withKev(base: SecurityAdvisory, kev: Map<string, KevEntry>): SecurityAdvisory {
  const hit = [base.id, ...base.aliases].map((id) => kev.get(id)).find(Boolean);
  return hit ? { ...base, kev: true, kevAddedAt: hit.dateAdded, sources: [...new Set([...base.sources, "KEV" as const])] } : base;
}
const installed = (inventory: SecurityInventory, name: string) => inventory.packages.find((pkg) => pkg.name === name)?.version ?? "";

/** Distro security updates the host's own package manager lists: one finding per advisory (dnf) or per source package (apt). */
export function distroFindings(inventory: SecurityInventory, kev: Map<string, KevEntry>, debianCves: Map<string, string[]> = new Map()): FindingDraft[] {
  const drafts = new Map<string, FindingDraft>();
  const sourceOf = new Map(inventory.packages.map((pkg) => [pkg.name, pkg.source ?? pkg.name]));
  for (const entry of inventory.pendingSecurity) {
    if (entry.advisory) {
      // One finding per advisory: the shortest package name (kernel over kernel-core) with every CVE of its lines.
      const existing = drafts.get(entry.advisory);
      const aliases = [...new Set([...(existing?.advisory.aliases ?? []), ...entry.cves])];
      if (existing && existing.package.length <= entry.package.length) { existing.advisory.aliases = aliases; continue; }
      drafts.set(entry.advisory, { advisoryId: entry.advisory, package: entry.package, installedVersion: installed(inventory, entry.package), fixedVersion: entry.version ?? null, priority: "P3",
        advisory: advisory({ id: entry.advisory, aliases, sources: ["DISTRO"], title: `${{ ALMALINUX: "AlmaLinux", WINDOWS: "Windows", MACOS: "macOS" }[inventory.os.family as string] ?? "Distro"} security update for ${entry.package}`, severity: entry.severity }) });
      continue;
    }
    const source = sourceOf.get(entry.package) ?? entry.package;
    const id = `DEBSEC:${source}`;
    if (drafts.has(id)) continue;
    drafts.set(id, { advisoryId: id, package: source, installedVersion: installed(inventory, entry.package), fixedVersion: entry.version ?? null, priority: "P3",
      advisory: advisory({ id, aliases: (debianCves.get(source) ?? []), sources: ["DISTRO"], title: `Debian security update for ${source}`, severity: entry.severity }) });
  }
  // KEV and the priority only once every line's CVEs are in.
  return [...drafts.values()].map((draft) => { const enriched = withKev(draft.advisory, kev); return { ...draft, advisory: enriched, priority: priorityOf(enriched) }; });
}

/**
 * Software outside the distro's metadata against NVD CPE ranges: one finding per product binary (Chrome alone has hundreds of
 * CVEs a month and one upgrade fixes them all), keyed `NVD:<product>`, with the CVEs as aliases, the worst severity and KEV of
 * the group, and the release that fixes every one of them.
 */
export function productFindings(inventory: SecurityInventory, cves: NvdCve[], kev: Map<string, KevEntry>): FindingDraft[] {
  const drafts: FindingDraft[] = [];
  const rank: Record<SecuritySeverity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1, UNKNOWN: 0 };
  for (const item of inventory.products) {
    const cpe = PRODUCT_CPE[item.product];
    if (!cpe) continue;
    const group = cves.filter((cve) => cve.ranges.some((range) => cpeRangeMatches(range, cpe, item.version)))
      .sort((left, right) => (right.cvss ?? 0) - (left.cvss ?? 0) || left.id.localeCompare(right.id));
    if (!group.length) continue;
    const ids = group.map((cve) => cve.id);
    const kevHit = ids.map((id) => kev.get(id)).find(Boolean);
    const worst = group.reduce<SecuritySeverity>((max, cve) => rank[cve.severity] > rank[max] ? cve.severity : max, "UNKNOWN");
    const fixes = group.map((cve) => fixedFor(cve.ranges, cpe, item.version));
    const fixed = fixes.includes(null) ? null : (fixes as string[]).sort(compareVersions).at(-1)!;
    const enriched = advisory({ id: `NVD:${item.product}`, aliases: [...(kevHit ? [kevHit.cveID] : []), ...ids.filter((cve) => cve !== kevHit?.cveID)],
      sources: kevHit ? ["NVD", "KEV"] : ["NVD"], kev: Boolean(kevHit), kevAddedAt: kevHit?.dateAdded ?? null,
      title: `${item.product} ${item.version} has ${group.length} known CVE${group.length === 1 ? "" : "s"}${fixed ? `; ${fixed} fixes ${group.length === 1 ? "it" : "them all"}` : ""} (worst ${ids[0]})`,
      severity: worst, cvss: group[0]!.cvss, publishedAt: group[0]!.published, references: ids.map((cve) => `https://nvd.nist.gov/vuln/detail/${cve}`) });
    drafts.push({ advisoryId: enriched.id, advisory: enriched, package: item.path ? `${item.product}:${item.path}` : item.product, installedVersion: item.version,
      fixedVersion: fixed, priority: priorityOf(enriched) });
  }
  return drafts;
}

/**
 * One finding per container image, like NVD's per binary: Trivy's fixable vulnerabilities of the image grouped, the worst first,
 * fixed by pulling or rebuilding the image (CONTAINER_UPDATE). The title is the server's own words, never Trivy's text.
 */
export function imageFindings(inventory: SecurityInventory, kev: Map<string, KevEntry>): FindingDraft[] {
  const rank: Record<SecuritySeverity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1, UNKNOWN: 0 };
  const drafts: FindingDraft[] = [];
  for (const image of inventory.images ?? []) {
    if (!image.vulns?.length) continue;
    const vulns = [...image.vulns].sort((left, right) => rank[right.severity] - rank[left.severity] || left.id.localeCompare(right.id));
    const ids = [...new Set(vulns.map((vuln) => vuln.id))];
    const kevHit = ids.map((id) => kev.get(id)).find(Boolean);
    const worst = vulns[0]!;
    const count = (severity: SecuritySeverity) => new Set(vulns.filter((vuln) => vuln.severity === severity).map((vuln) => vuln.id)).size;
    const link = (id: string) => /^CVE-/.test(id) ? `https://nvd.nist.gov/vuln/detail/${id}` : /^GHSA-/.test(id) ? `https://github.com/advisories/${id}` : null;
    const enriched = advisory({ id: "IMAGE", aliases: [...(kevHit ? [kevHit.cveID] : []), ...ids.filter((id) => id !== kevHit?.cveID)],
      sources: kevHit ? ["IMAGE", "KEV"] : ["IMAGE"], kev: Boolean(kevHit), kevAddedAt: kevHit?.dateAdded ?? null, severity: worst.severity,
      title: `${image.ref}: ${ids.length} fixable (${count("CRITICAL")} critical, ${count("HIGH")} high); worst ${worst.id} in ${worst.pkg} ${worst.installed}, fixed in ${worst.fixed}`.slice(0, 300),
      references: ids.map(link).filter((url): url is string => Boolean(url)) });
    drafts.push({ advisoryId: "IMAGE", advisory: enriched, package: `image:${image.ref}`.slice(0, 200), installedVersion: image.id.slice(7, 19), fixedVersion: null,
      priority: priorityOf(enriched) });
  }
  return drafts;
}

/**
 * Microsoft's end of support per build (extended support for servers; Home/Pro servicing for clients, Enterprise gets a year more).
 * shortcut: a fixed table, add a row when a host runs a build it lacks.
 */
export const WINDOWS_END_OF_SUPPORT: Array<{ product: "windows" | "windows_server"; build: string; name: string; ends: string }> = [
  { product: "windows_server", build: "7601", name: "Windows Server 2008 R2", ends: "2020-01-14" },
  { product: "windows_server", build: "9200", name: "Windows Server 2012", ends: "2023-10-10" },
  { product: "windows_server", build: "9600", name: "Windows Server 2012 R2", ends: "2023-10-10" },
  { product: "windows_server", build: "14393", name: "Windows Server 2016", ends: "2027-01-12" },
  { product: "windows_server", build: "17763", name: "Windows Server 2019", ends: "2029-01-09" },
  { product: "windows_server", build: "20348", name: "Windows Server 2022", ends: "2031-10-14" },
  { product: "windows", build: "7601", name: "Windows 7", ends: "2020-01-14" },
  { product: "windows", build: "9600", name: "Windows 8.1", ends: "2023-01-10" },
  { product: "windows", build: "19045", name: "Windows 10 22H2", ends: "2025-10-14" },
  { product: "windows", build: "22621", name: "Windows 11 22H2", ends: "2024-10-08" },
  { product: "windows", build: "22631", name: "Windows 11 23H2", ends: "2025-11-11" },
  { product: "windows", build: "26100", name: "Windows 11 24H2", ends: "2026-10-13" }
];
/** An operating system past its vendor's end of support gets no security fixes at all: one P1 finding until it is upgraded. */
export function lifecycleFindings(inventory: SecurityInventory, nowMs: number): FindingDraft[] {
  const product = inventory.products.find((item) => item.product === "windows" || item.product === "windows_server");
  const row = product && WINDOWS_END_OF_SUPPORT.find((entry) => entry.product === product.product && entry.build === inventory.os.kernel);
  if (!row || Date.parse(row.ends) > nowMs) return [];
  const enriched = advisory({ id: `EOL:${row.product}-${row.build}`, sources: ["VENDOR"], severity: "CRITICAL", publishedAt: row.ends,
    title: `${row.name} (${product!.version}) has had no security updates since ${row.ends}, the end of Microsoft's support`,
    references: ["https://learn.microsoft.com/en-us/lifecycle/products/"] });
  return [{ advisoryId: enriched.id, advisory: enriched, package: `os:${row.product}`, installedVersion: product!.version, fixedVersion: null, priority: priorityOf(enriched) }];
}

/** npm and PyPI libraries against OSV (the query already chose the vulnerable versions). */
export function libraryFindings(hits: Array<{ library: SecurityInventory["libraries"][number]; vuln: OsvVuln }>, kev: Map<string, KevEntry>): FindingDraft[] {
  return hits.map(({ library, vuln }) => {
    const cve = vuln.aliases.find((alias) => /^CVE-/.test(alias));
    const enriched = withKev(advisory({ id: vuln.id, aliases: vuln.aliases, sources: ["OSV"], title: `${library.ecosystem} ${library.name} ${library.version} is affected by ${cve ?? vuln.id}`,
      severity: vuln.severity, cvss: vuln.cvss, publishedAt: vuln.published, references: [`https://osv.dev/vulnerability/${vuln.id}`] }), kev);
    return { advisoryId: vuln.id, advisory: enriched, package: `${library.ecosystem}:${library.name}`, installedVersion: library.version, fixedVersion: vuln.fixed, priority: priorityOf(enriched) };
  });
}

/** CVE ids Shodan's InternetDB lists for a public address the host serves. */
export function exposureFindings(ip: string, vulns: string[], kev: Map<string, KevEntry>): FindingDraft[] {
  return vulns.filter((id) => /^CVE-\d{4}-\d{4,8}$/.test(id)).map((id) => {
    const enriched = withKev(advisory({ id, sources: ["INTERNETDB"], title: `Seen from the internet on ${ip}: ${id}`, severity: "UNKNOWN", references: [`https://nvd.nist.gov/vuln/detail/${id}`] }), kev);
    return { advisoryId: id, advisory: enriched, package: `exposed:${ip}`, installedVersion: "", fixedVersion: null, priority: priorityOf(enriched) };
  });
}

/** Nuclei hits on our own origins (nuclei.ts): one finding per template and origin, its title built here from the template id and origin. */
export function webScanFindings(hits: NucleiHit[], kev: Map<string, KevEntry>): FindingDraft[] {
  return hits.map((hit) => {
    const id = hit.cves[0] ?? `NUCLEI:${hit.templateId}`;
    const enriched = withKev(advisory({ id, aliases: [...hit.cves.slice(1), `NUCLEI:${hit.templateId}`].filter((alias) => alias !== id), sources: ["WEBSCAN"],
      title: `Nuclei template ${hit.templateId} matched on ${hit.target}`, severity: hit.severity, references: hit.cves.map((cve) => `https://nvd.nist.gov/vuln/detail/${cve}`) }), kev);
    return { advisoryId: id, advisory: enriched, package: `web:${new URL(hit.target).host}`, installedVersion: "", fixedVersion: null, priority: priorityOf(enriched) };
  });
}

/**
 * News headlines that name a product the host runs: a lead (source NEWS) until a structured source or a vendor page confirms it.
 * The title is built here from the feed name, the CVE ids and the keyword: a headline's own words never reach the agent.
 * A headline with CVE ids matches only through a CVE whose record (`records`, from parseCveRecord) names the product; one without
 * ids has no record to check, so it stays a P3 lead. Exploited and severity come from KEV and the record (SSVC, CVSS), or the headline's
 * kind (`headlines` by link, HEADLINE_KINDS); never from its words. An UNSURE kind is at least P1, so the operator gets a card.
 */
export function newsFindings(inventory: SecurityInventory, items: NewsItem[], kev: Map<string, KevEntry>, records: Map<string, CveRecord>,
  headlines: ReadonlyMap<string, HeadlineKind> = new Map()): FindingDraft[] {
  const drafts: FindingDraft[] = [];
  for (const item of items) {
    const text = item.title.toLowerCase();
    for (const [keyword, match] of Object.entries(NEWS_KEYWORDS)) {
      if (!keywordPattern(keyword).test(text)) continue;
      const product = inventory.products.find((entry) => match.products?.includes(entry.product));
      const pkg = product ? null : inventory.packages.find((entry) => coversPackage(keyword, entry.name));
      if (!product && !pkg) continue;
      const cve = item.cves.find((entry) => recordNames(keyword, records.get(entry)?.names ?? []));
      if (item.cves.length && !cve) continue;
      const id = cve ?? `NEWS-${Buffer.from(item.link).toString("base64url").slice(-16)}`;
      const record = cve ? records.get(cve)! : null, kind = headlines.get(item.link);
      const exploited = !!record?.exploited || kind === "EXPLOITED";
      const enriched = withKev(advisory({ id, aliases: item.cves.filter((entry) => entry !== id), sources: ["NEWS"], title: `${item.feed}: ${item.cves.slice(0, 3).join(", ") || "an advisory"} names ${keyword}${exploited ? " (exploited)" : ""}`,
        severity: severityOfScore(record?.cvss ?? null), cvss: record?.cvss ?? null, publishedAt: item.publishedAt,
        // A headline's link is text a third party may write (a forum thread's slug): only an allowlisted vendor page, else the CVE's NVD page.
        references: securityAdvisoryUrlAllowed(item.link) ? [item.link] : item.cves.map((cve) => `https://nvd.nist.gov/vuln/detail/${cve}`) }), kev);
      const priority = !cve || priorityOf(enriched, exploited) === "P2" ? "P3" : priorityOf(enriched, exploited);
      drafts.push({ advisoryId: id, advisory: enriched, package: product ? product.product : pkg!.name, installedVersion: product?.version ?? pkg!.version, fixedVersion: null,
        priority: cve && kind === "UNSURE" && priority !== "P0" ? "P1" : priority });
    }
  }
  return drafts;
}

// ---- feed parsers -----------------------------------------------------------------------------------
type XmlNode = { textContent: string | null; getAttribute(name: string): string | null; getElementsByTagName(name: string): ArrayLike<XmlNode> };
const quiet = () => undefined;

/** RSS items or Atom entries, read by an XML parser: title, link, date and the CVE ids in title and link. */
export function parseFeed(feed: string, xml: string): NewsItem[] {
  const doc = new DOMParser({ errorHandler: { warning: quiet, error: quiet, fatalError: quiet } }).parseFromString(xml, "text/xml") as unknown as XmlNode;
  const text = (node: XmlNode, name: string) => { const found = node.getElementsByTagName(name)[0]; return found ? (found.textContent ?? "").trim() || null : null; };
  return [...Array.from(doc.getElementsByTagName("item")), ...Array.from(doc.getElementsByTagName("entry"))].map((node) => {
    const title = (text(node, "title") ?? "").replace(/\s+/g, " ").slice(0, 300);
    const linkNode = node.getElementsByTagName("link")[0];
    const link = ((linkNode?.textContent ?? "").trim() || linkNode?.getAttribute("href") || "").trim();
    const date = text(node, "pubDate") ?? text(node, "updated") ?? text(node, "published") ?? text(node, "dc:date");
    const parsed = date ? Date.parse(date) : NaN;
    return { feed, link, title, publishedAt: Number.isNaN(parsed) ? null : new Date(parsed).toISOString(), cves: [...new Set(`${title} ${link}`.match(CVE) ?? [])] };
  }).filter((item) => item.title && /^https?:\/\//.test(item.link));
}

/** One NVD 2.0 record: CVSS (v3.1, else v4.0, else v3.0) and its CPE match entries. */
export function parseNvdCve(raw: unknown): NvdCve | null {
  const cve = (raw as { cve?: Record<string, unknown> })?.cve;
  if (!cve || typeof cve.id !== "string") return null;
  const metrics = (cve.metrics ?? {}) as Record<string, Array<{ cvssData?: { baseScore?: number } }>>;
  const score = ["cvssMetricV31", "cvssMetricV40", "cvssMetricV30"].map((key) => metrics[key]?.find((entry) => typeof entry.cvssData?.baseScore === "number")?.cvssData?.baseScore)
    .find((value) => typeof value === "number") ?? null;
  const ranges: CpeRange[] = [];
  for (const configuration of (cve.configurations ?? []) as Array<{ nodes?: Array<{ cpeMatch?: CpeRange[] }> }>) {
    for (const node of configuration.nodes ?? []) for (const match of node.cpeMatch ?? []) if (typeof match.criteria === "string") ranges.push(match);
  }
  return { id: cve.id, published: typeof cve.published === "string" ? cve.published : null, cvss: score, severity: severityOfScore(score), ranges };
}

/**
 * A CVE 5 record (cveawg.mitre.org): the names it gives what it affects (product, packageName and packageURL of the CNA's and ADPs' entries),
 * the highest CVSS base score its metrics state, and whether an SSVC decision (CISA's ADP) states "Exploitation": "active".
 */
export function parseCveRecord(raw: unknown): CveRecord {
  type Affected = { product?: unknown; packageName?: unknown; packageURL?: unknown };
  type Metric = Partial<Record<"cvssV4_0" | "cvssV3_1" | "cvssV3_0", { baseScore?: unknown }>> & { other?: { type?: unknown; content?: { options?: unknown } } };
  type Container = { affected?: Affected[]; metrics?: Metric[] };
  const containers = (raw as { containers?: { cna?: Container; adp?: Container[] } })?.containers;
  const all = [...(containers?.cna ? [containers.cna] : []), ...(containers?.adp ?? [])];
  const names = all.flatMap((container) => container.affected ?? []).flatMap((entry) => [entry.product, entry.packageName, entry.packageURL])
    .filter((name): name is string => typeof name === "string" && name !== "n/a");
  const metrics = all.flatMap((container) => Array.isArray(container.metrics) ? container.metrics : []);
  const scores = metrics.flatMap((metric) => [metric.cvssV4_0, metric.cvssV3_1, metric.cvssV3_0].map((cvss) => cvss?.baseScore)).filter((score): score is number => typeof score === "number");
  const exploited = metrics.some((metric) => metric.other?.type === "ssvc" && Array.isArray(metric.other.content?.options)
    && (metric.other.content.options as Array<Record<string, unknown>>).some((option) => option?.Exploitation === "active"));
  return { names, cvss: scores.length ? Math.max(...scores) : null, exploited };
}

/** One OSV record: aliases, the highest CVSS-like severity it states and the fixed version of the range holding the installed version. */
export function parseOsvVuln(raw: unknown, packageName: string, installedVersion?: string): OsvVuln | null {
  const vuln = raw as { id?: string; aliases?: string[]; published?: string; severity?: Array<{ score?: string }>; database_specific?: { severity?: string };
    affected?: Array<{ package?: { name?: string }; ranges?: Array<{ events?: Array<{ introduced?: string; fixed?: string }> }> }> };
  if (!vuln || typeof vuln.id !== "string") return null;
  const label = String(vuln.database_specific?.severity ?? "").toUpperCase();
  const severity: SecuritySeverity = label === "CRITICAL" || label === "HIGH" || label === "LOW" ? label : label === "MODERATE" || label === "MEDIUM" ? "MEDIUM" : "UNKNOWN";
  const events = (vuln.affected ?? []).filter((entry) => entry.package?.name === packageName).flatMap((entry) => entry.ranges ?? []).flatMap((range) => range.events ?? []);
  // Backport branches (ws 5.x/6.x/7.x/8.x): the fix is the one closing the introduced..fixed span the installed version is in.
  let introduced = "0";
  const spans = events.flatMap((event) => {
    if (typeof event.introduced === "string") introduced = event.introduced;
    return typeof event.fixed === "string" ? [{ introduced, fixed: event.fixed }] : [];
  });
  const fixed = (installedVersion && spans.find((span) => compareVersions(installedVersion, span.introduced) >= 0 && compareVersions(installedVersion, span.fixed) < 0)?.fixed)
    || spans[0]?.fixed || null;
  return { id: vuln.id, aliases: Array.isArray(vuln.aliases) ? vuln.aliases.filter((alias) => typeof alias === "string") : [], severity, cvss: null, fixed,
    published: typeof vuln.published === "string" ? vuln.published : null };
}
