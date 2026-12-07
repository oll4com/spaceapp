import { describe, expect, it } from "vitest";
import { formatUsd, groupModelTokens, recordedTotal, sumCost, sumTokenCounts } from "../src/features/system-analytics/token-totals.js";

interface Row {
  modelId: string;
  providerId: string;
  tokensIn: number | null;
  tokensOut: number | null;
  tokensReasoning: number | null;
  costUsd?: number | null;
}

// Only the fields groupModelTokens reads; the cast keeps the fixture short.
const row = (overrides: Partial<Row>) => ({
  modelId: "model-a",
  providerId: "provider-1",
  tokensIn: 10,
  tokensOut: 20,
  tokensReasoning: null,
  costUsd: null,
  ...overrides
}) as unknown as Parameters<typeof groupModelTokens>[0][number];

describe("recordedTotal", () => {
  it("returns null when neither side is recorded", () => {
    expect(recordedTotal({ tokensIn: null, tokensOut: null })).toBe(null);
  });

  it("counts a null side as 0", () => {
    expect(recordedTotal({ tokensIn: 7, tokensOut: null })).toBe(7);
    expect(recordedTotal({ tokensIn: null, tokensOut: 5 })).toBe(5);
  });

  it("adds both recorded sides", () => {
    expect(recordedTotal({ tokensIn: 7, tokensOut: 5 })).toBe(12);
  });
});

describe("sumTokenCounts", () => {
  it("keeps null when every row is null", () => {
    expect(sumTokenCounts([
      { tokensIn: null, tokensOut: null, tokensReasoning: null },
      { tokensIn: null, tokensOut: null, tokensReasoning: null }
    ])).toEqual({ tokensIn: null, tokensOut: null, tokensReasoning: null });
  });

  it("sums only the recorded values, ignoring null rows", () => {
    expect(sumTokenCounts([
      { tokensIn: 10, tokensOut: 4, tokensReasoning: 1 },
      { tokensIn: null, tokensOut: 6, tokensReasoning: null }
    ])).toEqual({ tokensIn: 10, tokensOut: 10, tokensReasoning: 1 });
  });

  it("sums an empty row set to null on every side", () => {
    expect(sumTokenCounts([])).toEqual({ tokensIn: null, tokensOut: null, tokensReasoning: null });
  });
});

describe("sumCost", () => {
  it("returns null when no row has a price", () => {
    expect(sumCost([{ costUsd: null }, { costUsd: undefined }, {}])).toBe(null);
    expect(sumCost([])).toBe(null);
  });

  it("adds the priced rows only", () => {
    expect(sumCost([{ costUsd: 1.5 }, { costUsd: null }, { costUsd: 2.25 }])).toBe(3.75);
  });
});

describe("formatUsd", () => {
  it("renders null and undefined as an em dash", () => {
    expect(formatUsd(null)).toBe("—");
    expect(formatUsd(undefined)).toBe("—");
  });

  it("renders a positive sub-cent value as < $0.01", () => {
    expect(formatUsd(0.004)).toBe("< $0.01");
  });

  it("renders a cent amount with two digits and thousands separators", () => {
    expect(formatUsd(1234.5)).toBe("$1,234.50");
    expect(formatUsd(0)).toBe("$0.00");
  });
});

describe("groupModelTokens", () => {
  it("merges rows of the same model and counts distinct providers", () => {
    const groups = groupModelTokens([
      row({ modelId: "model-a", providerId: "p1", tokensIn: 10, tokensOut: 5, costUsd: 1 }),
      row({ modelId: "model-a", providerId: "p1", tokensIn: 1, tokensOut: 2, costUsd: 0.5 }),
      row({ modelId: "model-a", providerId: "p2", tokensIn: 3, tokensOut: 3, costUsd: null })
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ modelId: "model-a", providerCount: 2, tokensIn: 14, tokensOut: 10, costUsd: 1.5, incomplete: false });
  });

  it("flags a group incomplete when any row lacks a side", () => {
    const groups = groupModelTokens([
      row({ tokensIn: 1, tokensOut: null }),
      row({ tokensIn: 1, tokensOut: 1 })
    ]);
    expect(groups[0]?.incomplete).toBe(true);
  });

  it("sorts by recorded total first", () => {
    const groups = groupModelTokens([
      row({ modelId: "model-c", tokensIn: 1, tokensOut: 1 }),
      row({ modelId: "model-a", tokensIn: 5, tokensOut: 5 }),
      row({ modelId: "model-b", tokensIn: 10, tokensOut: 1 })
    ]);
    expect(groups.map(group => group.modelId)).toEqual(["model-b", "model-a", "model-c"]);
  });

  it("breaks a total tie by model id", () => {
    const groups = groupModelTokens([
      row({ modelId: "model-b", tokensIn: 5, tokensOut: 5 }),
      row({ modelId: "model-a", tokensIn: 5, tokensOut: 5 })
    ]);
    expect(groups.map(group => group.modelId)).toEqual(["model-a", "model-b"]);
  });

  it("sorts unrecorded groups after every recorded group", () => {
    const groups = groupModelTokens([
      row({ modelId: "model-z", tokensIn: null, tokensOut: null }),
      row({ modelId: "model-a", tokensIn: 0, tokensOut: 1 })
    ]);
    expect(groups.map(group => group.modelId)).toEqual(["model-a", "model-z"]);
  });
});
