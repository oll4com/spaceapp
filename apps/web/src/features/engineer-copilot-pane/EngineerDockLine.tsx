import { useEffect, useState } from "react";
import { api } from "../../api.js";
import { engineerCounts } from "./types.js";

/** The Nous dock's line for an Engineer lead pane (plan clipboard:Gi_zzOto4H1X S6): its projects' counts, read again when the board refreshes. */
export function EngineerDockLine({ paneId, refreshKey }: { paneId: string; refreshKey: string }) {
  const [counts, setCounts] = useState<ReturnType<typeof engineerCounts> | null>(null);
  useEffect(() => {
    let live = true;
    api.engineerCopilotState(paneId).then((state) => { if (live) setCounts(engineerCounts(state.projects)); }, () => { if (live) setCounts(null); });
    return () => { live = false; };
  }, [paneId, refreshKey]);
  if (!counts) return null;
  return <span className="nous-board-engineer">Engineer: {counts.running} running · {counts.waiting} waiting · {counts.blocked} blocked</span>;
}
