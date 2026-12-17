import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { SPACE_AGENT_HOME } from "@space/contracts";

/** The MSfS daily Azure check's readings (plan clipboard:dkmX-VVYx-SX): `daily/<day>.json` with the credit left from Azure's balance summary. */
export const AZURE_DAILY_DIR = `${SPACE_AGENT_HOME}/agent-workspace/nous/msfs-150k/daily`;

export type AzureCreditReading = { day: string; readAt: string; leftUsd: number; expires: string; m3Crossed?: boolean; burnEurPerDay?: number; runsOutOn?: string | null; outlastsExpiry?: boolean };

/** The newest daily reading of the shared Azure sponsorship credit (Billing balance summary); null when the check has written none. */
export async function readAzureCredit(dir = AZURE_DAILY_DIR): Promise<AzureCreditReading | null> {
  const day = (await readdir(dir).catch(() => [] as string[])).filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort().at(-1);
  if (!day) return null;
  const reading = JSON.parse(await readFile(join(dir, day), "utf8")) as { readAt?: string; m3Guard?: { crossed?: unknown }; credit?: Omit<AzureCreditReading, "day" | "readAt"> };
  const left = reading.credit;
  if (typeof left?.leftUsd !== "number" || !reading.readAt || !left.expires) throw new Error(`Azure daily check ${day} has no credit left in USD.`);
  return { ...left, day: day.slice(0, 10), readAt: reading.readAt, ...(typeof reading.m3Guard?.crossed === "boolean" ? { m3Crossed: reading.m3Guard.crossed } : {}) };
}
