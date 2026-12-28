export const cliServerEgressProfileIds = ["azure", "upcloud", "civo-host2", "hetzner", "azure2"] as const;
export const cliVpnProfileIds = ["greece", "thailand", "mullvad", "nord", ...cliServerEgressProfileIds] as const;
export const cliEgressRouteIds = ["direct", ...cliVpnProfileIds] as const;

export const cliEgressRouteNames = {
  direct: "This server",
  greece: "Greece",
  thailand: "Indonesia",
  mullvad: "Mullvad",
  nord: "NordVPN",
  azure: "Azure",
  upcloud: "UpCloud",
  "civo-host2": "Civo host2",
  hetzner: "Hetzner",
  azure2: "Azure 2"
} as const;
