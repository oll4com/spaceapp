import type { SpaceRouteFailure } from "./space-provider.js";

// An exhausted subscription can be skipped by the catalog before any model call. A missing model alone is not a quota signal.
export function laneQuotaFailure(failures: SpaceRouteFailure[]): SpaceRouteFailure | undefined {
  if (failures.length !== 1) return;
  const failure = failures[0]!;
  if (failure.kind === "quota" || (failure.kind === "skipped" && Number.isFinite(Date.parse(failure.resetAt ?? "")))) return failure;
}

// Catalog-only exhaustion can clear on a route cooldown or a fresh snapshot before a subscription resets.
export function laneCatalogRetryAt(failures: SpaceRouteFailure[], now: number, probeMs: number): number | null {
  if (!failures.length || !failures.every((failure) => failure.kind === "skipped")) return null;
  const resets = failures.map((failure) => Date.parse(failure.resetAt ?? "")).filter((at) => at > now);
  return resets.length ? Math.min(now + probeMs, ...resets) : null;
}

export function interruptedLaneRoute(failures: SpaceRouteFailure[]): SpaceRouteFailure | undefined {
  const last = failures.findLast((failure) => failure.kind !== "skipped");
  if (last && (last.kind === "quota" || last.kind === "throttle" || last.kind === "unavailable")) return last;
}

// A newer notice owns its key; only the lines restored to the lane keep their callbacks.
export function restoreLaneLines<T>(pending: Map<string, T>, batch: Array<[string, T]>) {
  const superseded: Array<[string, T]> = [];
  for (const [key, line] of batch) {
    if (pending.has(key)) superseded.push([key, line]);
    else pending.set(key, line);
  }
  return superseded;
}
