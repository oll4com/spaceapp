/** Every schema.org node of one of `types` in a page's JSON-LD blocks, at any depth. */
export function jsonLdNodes(html: string, ...types: string[]): Array<Record<string, unknown>> {
  const nodes: Array<Record<string, unknown>> = [];
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    if ([node["@type"]].flat().some((type) => types.includes(String(type)))) nodes.push(node);
    Object.values(node).forEach(visit);
  };
  for (const block of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { // format: html
    try { visit(JSON.parse(block[1]!)); } catch { /* a broken block is no data */ }
  }
  return nodes;
}

/** The availability a page's offers publish, as schema.org's own names ("https://schema.org/InStock" is "InStock"). */
export const offerAvailability = (html: string): string[] => jsonLdNodes(html, "Offer", "AggregateOffer")
  .flatMap((offer) => typeof offer.availability === "string" ? [offer.availability.split("/").at(-1)!] : []);
