import { useEffect, useState } from "react";
import type { GatewayAzureLimits } from "@space/contracts";
import type { SpaceGatewayClient } from "./gateway-client.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";

// Operator 18/12: every latest model at 1M tokens per minute on each Azure account; below that, or a 429 in the last day, is a problem.
const TARGET_TPM = 1_000_000;
const DAY_MS = 24 * 60 * 60_000;
type Row = GatewayAzureLimits["data"][number];
export const azureLimitProblem = (row: Row, now: number) =>
  (row.tokensPerMinute !== null && row.tokensPerMinute < TARGET_TPM) || (row.throttledAt !== null && now - Date.parse(row.throttledAt) < DAY_MS);
const perMinute = (value: number | null) => value === null ? "Not stated" : value.toLocaleString();

/** An Azure account's models with the per-minute limits Azure stated on their last answer; "Problems only" narrows to the ones to fix. */
export function AzureModelLimits({ client, accountId }: { client: SpaceGatewayClient; accountId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problemsOnly, setProblemsOnly] = useState(false);
  useEffect(() => {
    let active = true;
    void client.azureLimits?.().then((list) => { if (active) { setRows(list.data.filter((row) => row.accountId === accountId)); setError(null); } })
      .catch(() => { if (active) setError("Could not load the model limits."); });
    return () => { active = false; };
  }, [client, accountId]);
  if (!client.azureLimits) return null;
  const now = Date.now();
  const all = [...(rows ?? [])].sort((a, b) => Number(azureLimitProblem(b, now)) - Number(azureLimitProblem(a, now)) || a.model.localeCompare(b.model));
  const problems = all.filter((row) => azureLimitProblem(row, now));
  const shown = problemsOnly ? problems : all;
  return (
    <details className="gw-pool-models" open={problems.length > 0}>
      <summary>Model limits ({all.length}, {problems.length} with problems)</summary>
      {error ? <p className="space-gateway-note">{error}</p> : null}
      <SpaceToggle compact className="space-gateway-note" label="Problems only" detail={`Below ${TARGET_TPM.toLocaleString()} tokens per minute, or a 429 in the last 24 hours`} checked={problemsOnly} onChange={setProblemsOnly} />
      {rows && !all.length ? <p className="space-gateway-note">No model has answered on this account since the gateway started; limits appear after each model's next answer.</p> : null}
      {shown.length ? (
        <div className="space-gateway-table-wrap">
          <table className="space-gateway-table">
            <thead><tr><th>Model</th><th>Tokens per minute</th><th>Requests per minute</th><th>Last 429</th><th>Last answer</th></tr></thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.model} className={azureLimitProblem(row, now) ? "tone-warn" : undefined}>
                  <td><code>{row.model}</code></td>
                  <td>{perMinute(row.tokensPerMinute)}</td>
                  <td>{perMinute(row.requestsPerMinute)}</td>
                  <td>{row.throttledAt ? new Date(row.throttledAt).toLocaleString() : "None"}</td>
                  <td>{new Date(row.seenAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </details>
  );
}
