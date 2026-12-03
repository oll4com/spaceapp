import { describe, expect, it, vi } from "vitest";
import type { Room } from "@space/contracts";
import { createPageTriggers, pageSignals } from "../src/nous/page-triggers.js";

// Plan clipboard:lIJvTm_bz0ck step Ε11: a watched page's price or stock change comes to Nous as one line; nothing else on the page does.
const owner = "user:person";
const rooms = [{ ownerUserId: owner, kind: "WORKSPACE" }, { ownerUserId: "user:proof", kind: "AGENT_PROOF" }] as Room[];

describe("Nous page triggers (Ε11)", () => {
  it("reads prices and stock words, once each, from page text", () => {
    expect(pageSignals("PS5 Slim €499.99 now 449,00 EUR · In stock · Add to cart · Add to Cart · 12 reviews")).toEqual({ prices: ["449,00EUR", "€499.99"], stock: ["add to cart", "in stock"] });
    expect(pageSignals("Weather today: 31 degrees")).toEqual({ prices: [], stock: [] });
  });

  it("seeds on the first read, tells Nous of a price change only, and forgets a deleted watch", async () => {
    let page = "PlayStation 5 · $499.99 · Out of stock · visited 10:00";
    let notes = [{ key: "page-watch-ps5", text: "Tell me when https://shop.example/ps5 drops under $450 or is back in stock." }, { key: "groceries", text: "milk https://x.example" }];
    const read = vi.fn(async () => page);
    const notice = vi.fn(async () => undefined);
    const tick = createPageTriggers({ rooms: () => rooms, notes: async (who) => who === owner ? notes : [{ key: "page-watch-proof", text: "https://proof.example" }], read, notice });
    expect(await tick()).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith("https://shop.example/ps5");
    page = "PlayStation 5 · $499.99 · Out of stock · visited 10:15";
    expect(await tick()).toBe(0);
    page = "PlayStation 5 · $449.00 · In stock · visited 10:30";
    expect(await tick()).toBe(1);
    expect(notice).toHaveBeenCalledWith(owner, "page-trigger:page-watch-ps5", expect.stringMatching(/^Watched page changed: page-watch-ps5 \(https:\/\/shop\.example\/ps5\): prices \$499\.99 -> \$449\.00; stock words out of stock -> in stock .*NOTHING_NEW\.$/));
    read.mockRejectedValueOnce(new Error("site down"));
    expect(await tick()).toBe(0);
    notes = [];
    await tick();
    notes = [{ key: "page-watch-ps5", text: "https://shop.example/ps5" }];
    page = "PlayStation 5 · $399.00 · In stock";
    expect(await tick()).toBe(0);
  });
});
