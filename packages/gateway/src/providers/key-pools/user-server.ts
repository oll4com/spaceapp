import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * A user's own model server (Ollama, LM Studio; plan clipboard:ProxdWUf5jYV step 1α): its account's stored "key" is the server's base URL.
 * Loopback and LAN stay allowed (that is where these servers run); link-local, cloud metadata, unspecified and multicast addresses never are.
 * shortcut: only an ADMIN adds these accounts, so loopback services of this host are reachable under /v1/…; pin an allow-list if non-admins ever add one.
 */
const blocked = new BlockList();
blocked.addSubnet("0.0.0.0", 8, "ipv4");
blocked.addSubnet("169.254.0.0", 16, "ipv4");
blocked.addSubnet("100.100.100.200", 32, "ipv4");
blocked.addSubnet("224.0.0.0", 3, "ipv4");
blocked.addAddress("::", "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");
blocked.addAddress("fd00:ec2::254", "ipv6");
blocked.addSubnet("::ffff:169.254.0.0", 112, "ipv6");
blocked.addSubnet("::ffff:0.0.0.0", 104, "ipv6");

/** The stored base URL from what was pasted (`http://host:11434`, `…/v1/`): http(s), no credentials, query or fragment, without a trailing /v1. */
export function userServerUrlFrom(pasted: string): string | null {
  let url: URL;
  try { url = new URL(pasted.trim()); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
  return `${url.origin}${path}`;
}

/** Why the server's address is refused (null: allowed), by every address its host resolves to now (a later DNS answer is checked again on use). */
export async function userServerRefusal(url: string, resolve: (host: string) => Promise<string[]> = defaultResolve): Promise<string | null> {
  let host: string;
  try { host = new URL(url).hostname.replace(/^\[|\]$/g, ""); } catch { return "not a URL"; }
  // format: url
  if (/^metadata(\.google\.internal)?$/i.test(host)) return `${host} is a cloud metadata address`;
  let addresses: string[];
  try { addresses = isIP(host) ? [host] : await resolve(host); } catch { return `${host} does not resolve`; }
  if (addresses.length === 0) return `${host} does not resolve`;
  const bad = addresses.find((address) => blocked.check(address, isIP(address) === 6 ? "ipv6" : "ipv4"));
  return bad ? `${host} resolves to ${bad}, a link-local, metadata, unspecified or multicast address` : null;
}

const defaultResolve = async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);
