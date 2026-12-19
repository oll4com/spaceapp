import { existsSync } from "node:fs";
import { stat, statfs } from "node:fs/promises";
import { storageReadinessSchema, type StorageReadiness } from "@space/contracts";
import { SPACE_INSTALL_ROOT } from "@space/contracts";

// The launch storage check of /readyz (moved out of the composition root): a dedicated app data volume with 20 GB free.
// Measured at <install root>/var: the app itself may sit on / while its data lives on its own disk (public-host: disk 2 bound on var).
const defaultAppDataPath = `${SPACE_INSTALL_ROOT}/var`;
// A public install keeps its data on the spaceapp-data volume at /var/lib/spaceapp; its /opt/spaceapp/var is the container layer.
export const PUBLIC_APP_DATA_PATH = "/var/lib/spaceapp";
/** The Docker volume when present; the desktop app (public too, no volume) measures its own var folder. */
export const publicAppDataPath = () => (existsSync(PUBLIC_APP_DATA_PATH) ? PUBLIC_APP_DATA_PATH : defaultAppDataPath);
const storageMinimumRecommendedFreeBytes = 20 * 1024 * 1024 * 1024;

function usedPercent(sizeBytes: number, availableBytes: number): number {
  if (sizeBytes <= 0) return 0;
  return Math.round(((sizeBytes - availableBytes) / sizeBytes) * 1000) / 10;
}

async function collectStorageMount(targetPath: string) {
  const [fsStats, pathStats] = await Promise.all([statfs(targetPath), stat(targetPath)]);
  const sizeBytes = fsStats.blocks * fsStats.bsize;
  const availableBytes = fsStats.bavail * fsStats.bsize;
  return {
    path: targetPath,
    deviceId: String(pathStats.dev),
    sizeBytes,
    availableBytes,
    usedPercent: usedPercent(sizeBytes, availableBytes)
  };
}

// A public install (SPACE_PUBLIC_DISTRIBUTION) runs on the user's one disk: the dedicated-volume rule is for the operator's hosts only.
export async function collectStorageReadiness({ requireDedicatedVolume = true, appDataPath = defaultAppDataPath } = {}): Promise<StorageReadiness> {
  const [root, app] = await Promise.all([collectStorageMount("/"), collectStorageMount(appDataPath)]);
  const dedicatedAppVolume = root.deviceId !== app.deviceId;
  const missingVolume = requireDedicatedVolume && !dedicatedAppVolume;
  const freeSpaceBlocked = app.availableBytes < storageMinimumRecommendedFreeBytes;
  const rootWarn = root.usedPercent >= 80;
  const status = missingVolume || freeSpaceBlocked ? "BLOCKED" : rootWarn ? "WARN" : "VERIFIED";
  const statusReason = missingVolume
    ? `Dedicated ${appDataPath} volume is not detected; production/browser-heavy launch requires isolated dedicated app storage with at least 20GB free.`
    : freeSpaceBlocked
      ? `${dedicatedAppVolume ? `Dedicated ${appDataPath} volume exists but available` : "Available"} space is below the 20GB minimum recommendation.`
      : rootWarn
        ? "Root filesystem is above the 80% warning threshold."
        : "Storage readiness meets the current Space launch thresholds.";

  return storageReadinessSchema.parse({
    id: "space-storage",
    status,
    statusReason,
    root,
    app,
    dedicatedAppVolume,
    minimumRecommendedFreeBytes: storageMinimumRecommendedFreeBytes,
    checkedAt: new Date().toISOString()
  });
}
