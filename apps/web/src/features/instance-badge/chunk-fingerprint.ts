/** A built file's name without its content hash: `assets/App-AbCd1234.js` → `assets/App.js`. */
export const chunkName = (file: string): string => file.replace(/([\w.-]+?)-[\w-]{8}\.(js|css)/g, "$1.$2");

type Fingerprints = { files: Record<string, string> };
const fingerprintsUrl = (entry: string) => entry.replace(/\/index-([\w-]+)\.js$/, "/fingerprints-index-$1.json");

/** The scripts and styles this tab loaded from /assets (its entry, preloads, lazy chunks). */
export function loadedAssets(doc: Document = document): string[] {
  const urls = [
    ...Array.from(doc.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[rel="modulepreload"][href], link[rel="stylesheet"][href]'), (node) => node.getAttribute("src") ?? node.getAttribute("href") ?? ""),
    ...(typeof performance !== "undefined" ? performance.getEntriesByType("resource").map((entry) => entry.name) : [])
  ];
  const own = (url: string) => { try { const parsed = new URL(url, doc.baseURI); return parsed.origin === new URL(doc.baseURI).origin ? parsed.pathname : null; } catch { return null; } };
  return [...new Set(urls.map((url) => /^\/(assets\/[^/]+\.(?:js|css))$/.exec(own(url) ?? "")?.[1]).filter((file): file is string => Boolean(file)))];
}

/**
 * Whether the served build changed a file this tab runs (PROBLEMS Π5). True when it cannot tell (no fingerprints, an unknown file):
 * the reload notice then shows as before.
 */
export async function loadedAssetsChanged(loadedEntry: string, servedEntry: string, assets: readonly string[], fetcher: typeof fetch = fetch): Promise<boolean> {
  const read = async (entry: string) => {
    try {
      const response = await fetcher(fingerprintsUrl(entry), { credentials: "same-origin" });
      const body = response.ok ? await response.json() as Fingerprints : null;
      return body && typeof body.files === "object" && body.files ? body.files : null;
    } catch { return null; }
  };
  const [before, after] = await Promise.all([read(loadedEntry), read(servedEntry)]);
  if (!before || !after) return true;
  const served = new Set(Object.entries(after).map(([file, hash]) => `${chunkName(file)} ${hash}`));
  return assets.some((file) => !before[file] || !served.has(`${chunkName(file)} ${before[file]}`));
}
