import {
  cliEgressRouteIds, cliEgressRouteNames, cliServerEgressProfileIds,
  type CliEgressRouteId, type CliGlobalEgressStatus, type CliVpnProfileId
} from "@space/contracts";

const serverProfiles = new Set<CliEgressRouteId>(cliServerEgressProfileIds);

type Say = (text: string) => string;
const asWritten: Say = (text) => text;

export function cliEgressRouteLabel(id: CliEgressRouteId, t = asWritten): string {
  const kind = id === "direct" ? "Direct" : serverProfiles.has(id) ? "Server" : "VPN";
  return `${t(kind)} · ${t(cliEgressRouteNames[id])}`;
}

export function cliVpnProfileLabel(id: CliVpnProfileId): string {
  return `${cliEgressRouteNames[id]} WireGuard`;
}

export function cliEgressOptions(egress: CliGlobalEgressStatus | undefined, hideAddresses: boolean, t = asWritten) {
  // A disabled VPN is hidden (operator 20/12) unless it is still the selected route, so the select keeps a matching option.
  const hidden = (id: CliEgressRouteId) => id !== "direct" && id !== egress?.selectedRoute && Boolean(egress?.removedProfiles.includes(id) || egress?.disabledProfiles?.includes(id));
  return cliEgressRouteIds.filter((id) => !hidden(id)).map((id) => {
    const connection = id === "direct" ? undefined : egress?.profiles[id];
    const disabled = id !== "direct" && Boolean(egress?.disabledProfiles?.includes(id));
    const connected = id === "direct" || (!disabled && connection?.profileConfigured === true && connection.status === "CONNECTED");
    const address = id === "direct" ? egress?.directEgressIpv4 : connection?.egressIpv4;
    const detail = connected
      ? address ? (hideAddresses ? "IP hidden" : address) : "Not verified"
      : disabled ? "Disabled" : connection?.profileConfigured ? "Unavailable" : "Not set up";
    return { id, disabled: !connected, label: `${cliEgressRouteLabel(id, t)} · ${t(detail)}` };
  });
}
