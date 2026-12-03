import { expect, it } from "vitest";
import type { DeployQueueTicket } from "@space/contracts";
import { FAILED_TICKET_GRACE_MS, sweepSignals } from "../src/nous/sweep-signals.js";
import { sweepHandout } from "../src/nous/utilization.js";

const now = Date.parse("2026-11-30T12:00:00.000Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const ticket = (id: string, branch: string, status: DeployQueueTicket["status"], minutes: number) => ({ id, branch, status, summary: `change on ${branch}`,
  submittedAt: ago(minutes + 5), updatedAt: ago(minutes), statusSince: ago(minutes), note: "The batch fails the deploy unit tests." }) as DeployQueueTicket;

// Operator 30/11 («ναι σε όλα»): a sweep only where a signal is, never one per code area as filler (15 sweeps that day, none found anything).
it("sweeps only a failed ticket its branch never sent again (after the submitter's hour) and each open unlabeled issue", () => {
  const recent = [ticket("q-20261130-100000-aaaa", "fix/a", "FAILED", 90), ticket("q-20261130-110000-bbbb", "fix/b", "FAILED", 90),
    ticket("q-20261130-111000-cccc", "fix/b", "DEPLOYED", 40), ticket("q-20261130-115000-dddd", "fix/c", "FAILED", 10), ticket("q-20261130-090000-eeee", "fix/d", "DEPLOYED", 200)];
  const signals = sweepSignals({ active: [], recent }, [{ number: 7, title: "Login loops" }], now);
  expect(signals.map((signal) => signal.key)).toEqual(["sweep:failed:q-20261130-100000-aaaa", "sweep:issue:7"]);
  expect(signals.every((signal) => sweepHandout(signal.text))).toBe(true);
  expect(signals[0]!.text).toContain("The batch fails the deploy unit tests.");
  expect(FAILED_TICKET_GRACE_MS).toBe(60 * 60_000);
  // A branch resent and still in the queue is its submitter's; nothing failed and no issue → no sweep at all.
  expect(sweepSignals({ active: [ticket("q-20261130-115500-ffff", "fix/a", "QUEUED", 1)], recent }, [], now)).toEqual([]);
  expect(sweepSignals({ active: [], recent: [recent[4]!] }, [], now)).toEqual([]);
});
