/** Older data-plane rows omit state/capacity; never offer a deployment Azure explicitly says cannot serve. */
export function azureDeploymentReady(row: Record<string, unknown>) {
  const sku = row.sku as {name?: unknown; capacity?: unknown} | null;
  const scale = row.scale_settings as {capacity?: unknown} | null;
  return (row.status === undefined || row.status === "succeeded" || row.status === "Succeeded") &&
    (sku?.name === undefined || sku.name === "GlobalStandard") && sku?.capacity !== 0 && scale?.capacity !== 0;
}

/** Azure continuation URLs may carry the resource's API key only to the original deployments endpoint. */
export async function azureDeploymentPages(first: unknown, endpoint: string, load: (url: string) => Promise<unknown>) {
  const base = new URL(endpoint), seen = new Set([base.href]);
  const data: Record<string, unknown>[] = [];
  let page = first;
  while (true) {
    const p = page as { data?: unknown; nextLink?: unknown; next?: unknown; has_more?: unknown } | null;
    if (!Array.isArray(p?.data) || p.data.some(row => typeof row?.id !== 'string' || !row.id)) throw new Error('Invalid Azure deployment page.');
    for (const row of p.data) data.push(row);
    const next = p.nextLink ?? p.next;
    if (next == null && !p.has_more) return { data };
    if (typeof next !== 'string' || !next) throw new Error('Missing Azure continuation.');
    const url = new URL(next, base);
    if (url.origin !== base.origin || url.pathname !== base.pathname || url.username || url.password || url.hash || seen.has(url.href)) throw new Error('Invalid Azure continuation.');
    seen.add(url.href);
    page = await load(url.href);
  }
}
