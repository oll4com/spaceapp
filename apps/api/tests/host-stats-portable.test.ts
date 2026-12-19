import { afterEach, describe, expect, it, vi } from "vitest";
import { parseMeminfo, parseProcStat, readMeminfo, readProcStat } from "../src/host-stats.js";

// Φ1-3 (plan clipboard:h1Gkm3AUkEMV): off Linux the readers write /proc-shaped lines from node:os.
describe("host stats off Linux", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gives memory and CPU totals on macOS and Windows", async () => {
    for (const platform of ["darwin", "win32"]) {
      vi.stubGlobal("process", { ...process, platform });
      const { memory, swap } = parseMeminfo(await readMeminfo());
      expect(memory.totalBytes).toBeGreaterThan(0);
      expect(memory.usagePercent).not.toBeNull();
      expect(swap.totalBytes).toBeNull();
      const cpu = parseProcStat(await readProcStat());
      expect(cpu.total).toBeGreaterThan(cpu.idle);
    }
  });
});
