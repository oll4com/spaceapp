import type { FreelanceEgressRoute } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";
import type { CliVpnInspectionResult } from "./cli-vpn.js";

export type BrowserRouteAvailability = Pick<CliVpnInspectionResult, "removedProfiles" | "disabledProfiles" | "profiles">;

export async function assertBrowserRouteAvailable(route: FreelanceEgressRoute, read: () => Promise<BrowserRouteAvailability>): Promise<void> {
  if (route === "direct") return;
  const state = await read();
  const profile = state.profiles[route];
  if (state.disabledProfiles?.includes(route)) throw new SpaceConflictError(`The browser route ${route} is disabled in Settings → CLI VPN. Choose an available route.`);
  if (state.removedProfiles.includes(route) || !profile?.profileConfigured) throw new SpaceConflictError(`The browser route ${route} has no configured VPN profile. Choose an available route.`);
}
