import { describe, expect, it, vi } from "vitest";
import type { Room } from "@space/contracts";
import { offerAvailability } from "../src/json-ld.js";
import { createPageTriggers, pageSignals, type WatchedPage } from "../src/nous/page-triggers.js";

// Plan clipboard:lIJvTm_bz0ck step Ε11: a watched page's price or stock change comes to Nous as one line; nothing else on the page does.
const owner = "user:person";
const rooms = [{ ownerUserId: owner, kind: "WORKSPACE" }, { ownerUserId: "user:proof", kind: "AGENT_PROOF" }] as Room[];

describe("Nous page triggers (Ε11)", () => {
  it("reads amounts beside a currency symbol or ISO code, and the offers' availability, once each", () => {
    expect(pageSignals({ text: "PS5 Slim €499.99 now 449,00 EUR · THB 12,500 · ₹39,990 · €499.99 · In stock · 12 reviews", availability: ["InStock", "InStock"] }))
      .toEqual({ prices: ["449,00EUR", "THB12,500", "€499.99", "₹39,990"], stock: ["InStock"] });
    expect(pageSignals({ text: "Coffee €5 or 3 USD, 7 stars" }).prices).toEqual(["3USD", "€5"]);
    // Three capitals that are no currency are no price; words about stock are not read.
    expect(pageSignals({ text: "Weather today: 31 degrees · RTX 4090 · 144 FPS · Out of stock" })).toEqual({ prices: [], stock: [] });
  });

  it("reads an offer's availability from a page's JSON-LD at any depth; a broken block is no data", () => {
    const page = (data: unknown) => `<html><script type="application/ld+json">{broken</script><script type="application/ld+json">${JSON.stringify(data)}</script></html>`;
    expect(offerAvailability(page({ "@graph": [{ "@type": "ProductGroup", hasVariant: [{ "@type": "Product", offers: { "@type": "Offer", availability: "https://schema.org/OutOfStock" } }] }] }))).toEqual(["OutOfStock"]);
    expect(offerAvailability(page({ "@type": ["Product"], offers: [{ "@type": ["Offer"], availability: "InStock" }, { "@type": "Offer" }] }))).toEqual(["InStock"]);
    expect(offerAvailability("<p>In stock</p>")).toEqual([]);
  });

  it("seeds on the first read, tells Nous of a price change only, and forgets a deleted watch", async () => {
    let page: WatchedPage = { text: "PlayStation 5 · $499.99 · visited 10:00", availability: ["OutOfStock"] };
    let notes = [{ key: "page-watch-ps5", text: "Tell me when https://shop.example/ps5 drops under $450 or is back in stock." }, { key: "groceries", text: "milk https://x.example" }];
    const read = vi.fn(async () => page);
    const notice = vi.fn(async () => undefined);
    const tick = createPageTriggers({ rooms: () => rooms, notes: async (who) => who === owner ? notes : [{ key: "page-watch-proof", text: "https://proof.example" }], read, notice });
    expect(await tick()).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith("https://shop.example/ps5");
    page = { text: "PlayStation 5 · $499.99 · visited 10:15", availability: ["OutOfStock"] };
    expect(await tick()).toBe(0);
    page = { text: "PlayStation 5 · $449.00 · visited 10:30", availability: ["InStock"] };
    expect(await tick()).toBe(1);
    expect(notice).toHaveBeenCalledWith(owner, "page-trigger:page-watch-ps5", expect.stringMatching(/^Watched page changed: page-watch-ps5 \(https:\/\/shop\.example\/ps5\): prices \$499\.99 -> \$449\.00; stock OutOfStock -> InStock .*NOTHING_NEW\.$/));
    read.mockRejectedValueOnce(new Error("site down"));
    expect(await tick()).toBe(0);
    notes = [];
    await tick();
    notes = [{ key: "page-watch-ps5", text: "https://shop.example/ps5" }];
    page = { text: "PlayStation 5 · $399.00" };
    expect(await tick()).toBe(0);
  });
});
