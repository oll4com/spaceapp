import { describe, expect, it, vi } from "vitest";
import { mapLimited } from "../src/map-limited.js";

describe("mapLimited", () => {
  it("returns results in input order even when later items resolve first", async () => {
    const delays = [30, 20, 10, 0];
    const results = await mapLimited(delays, 4, async (delay) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      return delay * 2;
    });
    expect(results).toEqual([60, 40, 20, 0]);
  });

  it("runs no more than limit calls at the same time", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const results = await mapLimited([1, 2, 3, 4, 5, 6], 2, async (item) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return item * 10;
    });
    expect(results).toEqual([10, 20, 30, 40, 50, 60]);
    expect(maxInFlight).toBe(2);
  });

  it("works when the limit is larger than the list", async () => {
    await expect(mapLimited([1, 2], 100, async (item) => item + 1)).resolves.toEqual([2, 3]);
  });

  it("returns an empty array for an empty list without calling map", async () => {
    const map = vi.fn(async (item: number) => item);
    await expect(mapLimited([], 4, map)).resolves.toEqual([]);
    expect(map).not.toHaveBeenCalled();
  });

  it("rejects with the same error when a map call rejects", async () => {
    const error = new Error("boom");
    await expect(
      mapLimited([1, 2, 3], 2, async (item) => {
        if (item === 2) throw error;
        return item;
      })
    ).rejects.toBe(error);
  });

  it.each([0, -1, Number.NaN, 1.5, Number.POSITIVE_INFINITY])(
    "throws a RangeError for an invalid limit (%s)",
    async (limit) => {
      const map = vi.fn(async (item: number) => item);
      await expect(mapLimited([1, 2], limit, map)).rejects.toThrow(RangeError);
      expect(map).not.toHaveBeenCalled();
    }
  );
});
