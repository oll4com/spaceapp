import {
  cliEgressRouteIds, cliEgressRouteNames, cliServerEgressProfileIds,
  type CliEgressRouteId, type CliGlobalEgressStatus, type CliVpnProfileId
} from "@space/contracts";

const serverProfiles = new Set<CliEgressRouteId>(cliServerEgressProfileIds);

export function cliEgressRouteLabel(id: CliEgressRouteId): string {
  const kind = id === "direct" ? "Direct" : serverProfiles.has(id) ? "Server" : "VPN";
  return `${kind} · ${cliEgressRouteNames[id]}`;
}

export function cliVpnProfileLabel(id: CliVpnProfileId): string {
  return `${cliEgressRouteNames[id]} WireGuard`;
}

export function cliEgressOptions(egress: CliGlobalEgressStatus | undefined, hideAddresses: boolean) {
  return cliEgressRouteIds.filter((id) => id === "direct" || !egress?.removedProfiles.includes(id)).map((id) => {
    const connection = id === "direct" ? undefined : egress?.profiles[id];
    const disabled = id !== "direct" && Boolean(egress?.disabledProfiles?.includes(id));
    const connected = id === "direct" || (!disabled && connection?.profileConfigured === true && connection.status === "CONNECTED");
    const address = id === "direct" ? egress?.directEgressIpv4 : connection?.egressIpv4;
    const detail = connected
      ? address ? (hideAddresses ? "IP hidden" : address) : "Not verified"
      : disabled ? "Disabled" : connection?.profileConfigured ? "Unavailable" : "Not set up";
    return { id, disabled: !connected, label: `${cliEgressRouteLabel(id)} · ${detail}` };
  });
}
