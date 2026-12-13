// tokenUsageRange (public issue #406): day, week and month windows in the owner's zone, and an earlier window of the same length.
import { describe, expect, it } from "vitest";
import { tokenUsageRange, tokenUsageTotal, TOKEN_USAGE_PERIODS } from "../src/token-usage-breakdown.js";

const now = Date.parse("2026-03-15T10:30:00Z");
const length = (range: ReturnType<typeof tokenUsageRange>) => Date.parse(range.until) - Date.parse(range.since);
const previousLength = (range: ReturnType<typeof tokenUsageRange>) => Date.parse(range.previousUntil) - Date.parse(range.previousSince);

describe("tokenUsageRange", () => {
  it("day in UTC runs from midnight UTC to now", () => {
    expect(tokenUsageRange("day", "UTC", now)).toEqual({
      since: "2026-03-15T00:00:00.000Z", until: "2026-03-15T10:30:00.000Z",
      previousSince: "2026-03-14T00:00:00.000Z", previousUntil: "2026-03-14T10:30:00.000Z",
    });
  });

  it("day east of UTC starts at local midnight", () => {
    expect(tokenUsageRange("day", "Asia$1Jakarta", now).since).toBe("2026-03-14T17:00:00.000Z");
  });

  it("week and month start 6 and 29 local days before today's midnight", () => {
    expect(tokenUsageRange("week", "UTC", now).since).toBe("2026-03-09T00:00:00.000Z");
    expect(tokenUsageRange("month", "UTC", now).since).toBe("2026-02-14T00:00:00.000Z");
    expect(tokenUsageRange("week", "Asia$1Jakarta", now).since).toBe("2026-03-08T17:00:00.000Z");
  });

  it("the earlier window always has the current one's length and ends where it starts", () => {
    for (const zone of ["UTC", "Asia$1Jakarta", "Europe/Athens", "America/New_York"]) {
      for (const period of TOKEN_USAGE_PERIODS) {
        const range = tokenUsageRange(period, zone, now);
        expect(previousLength(range)).toBe(length(range));
        expect(Date.parse(range.previousSince)).toBeLessThan(Date.parse(range.since));
      }
    }
  });

  it("across Athens' spring DST change (29 March 2026) the windows start at local midnight", () => {
    // Today's behaviour: since is local midnight (+2 before, +3 after the change); the earlier window steps back whole 24 h days.
    const after = Date.parse("2026-03-30T09:00:00Z");
    expect(tokenUsageRange("day", "Europe/Athens", after).since).toBe("2026-03-29T21:00:00.000Z");
    const week = tokenUsageRange("week", "Europe/Athens", after);
    expect(week.since).toBe("2026-03-23T22:00:00.000Z");
    expect(week.previousSince).toBe("2026-03-16T22:00:00.000Z");
    expect(length(week)).toBe(155 * 3_600_000); // 6 days 11 h: the change day is 23 h long
  });
});

describe("tokenUsageTotal", () => {
  it("adds input and output tokens", () => expect(tokenUsageTotal({ inputTokens: 3, outputTokens: 4 })).toBe(7));
});
