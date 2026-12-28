import { expect, it } from "vitest";
import { parseLoadHostSelector } from "../src/config.js";
import { seriesOf } from "../src/monitoring-copilot/collector.js";
import { classifyLoad, hostSwapOf, hostSwapQuery } from "../src/nous/server-load.js";
import { hostSwapOfResult, hostSwapQuery as gateQuery, overloadReasons, parseLoadHostSelector as gateSelector, readLoad } from "../../../scripts/space-load-gate.mjs";

it("holds agents' heavy commands back exactly when Nous's load state is OVERLOADED, at full precision", () => {
  for (const swapPercent of [null, 0, 44.2, 89.99, 90, 90.004, 90.01, 91, 100])
    for (const host of ["pve", "this machine"]) {
      const nous = classifyLoad({ swapPercent, host });
      expect(overloadReasons({ swapPercent, host }), JSON.stringify({ swapPercent, host })).toEqual(nous.level === "OVERLOADED" ? nous.reasons : []);
    }
});

it("reads the same SPACE_LOAD_HOST_SELECTOR into the same query as the API", () => {
  for (const raw of [undefined, "", "job=proxmox_host,instance=192.0.2.1:9100", " job=proxmox_host ", "job=\"x\"", "__name__=x", "job=a,", "job=a}or{x=y", "job"]) {
    const api = (() => { try { return parseLoadHostSelector(raw); } catch { return "throws"; } })();
    const gate = (() => { try { return gateSelector(raw); } catch { return "throws"; } })();
    expect(gate, String(raw)).toBe(api);
    if (api && api !== "throws") expect(gateQuery(api)).toBe(hostSwapQuery(api));
  }
});

it("accepts and refuses the same collector answers as the API", () => {
  const now = Date.parse("2026-11-03T09:53:00Z"), at = now / 1000 - 10;
  const metric = (name: string, instance = "192.0.2.1:9100") => ({ __name__: name, job: "proxmox_host", instance, node_name: instance === "192.0.2.1:9100" ? "pve" : "pve2" });
  const series = (name: string, value: string, when = at, instance?: string) => ({ metric: metric(name, instance), values: [[when - 15, value], [when, value]] });
  const total = series("node_memory_SwapTotal_bytes", "42940223488"), free = series("node_memory_SwapFree_bytes", "24000131072");
  const answers = [[total, free], [], [total], [free], [total, free, series("node_memory_SwapTotal_bytes", "1", at, "192.0.2.9:9100"), series("node_memory_SwapFree_bytes", "0", at, "192.0.2.9:9100")],
    [total, series("node_memory_SwapFree_bytes", "1", at, "192.0.2.9:9100")], [total, free, series("node_memory_SwapCached_bytes", "1")], [total, total, free],
    [total, series("node_memory_SwapFree_bytes", "NaN")], [total, series("node_memory_SwapFree_bytes", "42940223489")],
    [series("node_memory_SwapTotal_bytes", "100000", at - 200), series("node_memory_SwapFree_bytes", "9995", at - 200)],
    [series("node_memory_SwapTotal_bytes", "100000", at + 120), series("node_memory_SwapFree_bytes", "9995", at + 120)],
    [series("node_memory_SwapTotal_bytes", "100000"), series("node_memory_SwapFree_bytes", "9995")]];
  for (const result of answers) {
    const api = hostSwapOf(seriesOf({ resultType: "matrix", result }).series, now);
    const gate = (() => { try { return hostSwapOfResult(result, now); } catch (error) { return { error: (error as Error).message }; } })();
    expect(gate, JSON.stringify(result)).toEqual(api.percent === null ? { error: api.error } : { host: api.host, swapPercent: api.percent });
  }
});

it("waits while the panes' VM swaps at 100% though pve reads 8.64% (vm_lab_j, 14/11 20:46Z), also with the collector down", async () => {
  const now = Date.parse("2026-11-14T20:46:00Z"), at = now / 1000 - 10;
  const env = { SPACE_LOAD_HOST_SELECTOR: "job=proxmox_host", SPACE_MONITORING_COLLECTOR_HOST: "192.0.2.210" };
  const metric = (name: string) => ({ __name__: name, job: "proxmox_host", instance: "192.0.2.1:9100", node_name: "pve" });
  const pve = { data: { result: [{ metric: metric("node_memory_SwapTotal_bytes"), values: [[at, "42940223488"]] }, { metric: metric("node_memory_SwapFree_bytes"), values: [[at, String(42940223488 * (1 - 0.0864))]] }] } };
  const vm = (usedGiB: number) => () => `MemAvailable: ${5 * 1024 ** 2} kB\nSwapTotal: ${23 * 1024 ** 2} kB\nSwapFree: ${(23 - usedGiB) * 1024 ** 2} kB\n`;
  const get = (async () => ({ ok: true, json: async () => pve })) as unknown as typeof fetch;
  const down = (async () => { throw new Error("connect ETIMEDOUT"); }) as unknown as typeof fetch;
  expect(overloadReasons(await readLoad({ env, read: vm(23), get, now: () => now, vmName: "vm_lab_j" }))).toEqual(["vm_lab_j swap 100.00%"]);
  expect(overloadReasons(await readLoad({ env, read: vm(23), get: down, now: () => now, vmName: "vm_lab_j" }))).toEqual(["vm_lab_j swap 100.00%"]);
  expect(await readLoad({ env, read: vm(1), get, now: () => now, vmName: "vm_lab_j" })).toMatchObject({ host: "pve" });
  await expect(readLoad({ env, read: vm(1), get: down, now: () => now, vmName: "vm_lab_j" })).rejects.toThrow("ETIMEDOUT");
});
