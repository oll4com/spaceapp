export function formatRelativeTime(isoString: string): string {
  const diffMs = new Date(isoString).getTime() - Date.now();
  if (!Number.isFinite(diffMs)) return "";
  const minutes = Math.floor(Math.abs(diffMs) / 60_000);
  const hours = Math.floor(minutes / 60);
  const text = minutes < 1
    ? `${Math.floor(Math.abs(diffMs) / 1000)}s`
    : minutes < 60 ? `${minutes}m`
      : hours < 24 ? (minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`)
        : (hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${Math.floor(hours / 24)}d`);
  return diffMs < 0 ? `${text} ago` : `in ${text}`;
}
