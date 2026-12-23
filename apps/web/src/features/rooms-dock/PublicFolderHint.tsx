import { useEffect, useState } from "react";
import { fetchAppVersion } from "../app-version/version-check.js";

/** The app runs in Docker and cannot mount a host folder itself; only the launcher on the host can (`workspace add`). */
export function publicFolderCommand(updateCommand: string): string {
  return `${updateCommand.slice(0, updateCommand.lastIndexOf(" "))} workspace add <absolute-path-of-your-folder>`;
}

/** Public installs only (updateCommand is set there): says how to give the room a folder from this computer. */
export function PublicFolderHint() {
  const [command, setCommand] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void fetchAppVersion().then((status) => { if (live && status?.updateCommand) setCommand(publicFolderCommand(status.updateCommand)); });
    return () => { live = false; };
  }, []);
  if (!command) return null;
  return (
    <p className="room-dock-project-source">
      A folder from this computer: run <code>{command}</code> on that computer, then type <code>/workspaces/&lt;folder-name&gt;</code> above and save.
    </p>
  );
}
