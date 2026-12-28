import { afterAll, expect, it, vi } from "vitest";
import { startExecHelper, stopExecHelper } from "../src/safe-child-process.js";
import { runRootGuard } from "../src/root-guard.js";

// Stands in for sudo and the guard: echoes the grant it reads, and fails when told to. Everything else is the real path.
vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  const script = "let t='';process.stdin.on('data',(d)=>t+=d).on('end',()=>{console.log('grant '+t);process.exit(process.argv.includes('fail')?77:0)})";
  return { ...real, execFile: (_file: string, args: string[], ...rest: unknown[]) =>
    (real.execFile as (...a: unknown[]) => unknown)(process.execPath, ["-e", script, "--", ...args.slice(2)], ...rest) };
});
afterAll(stopExecHelper);

it("hands the grant to the guard on stdin while the exec helper runs, as on stable (24/12: the first real root command failed)", async () => {
  expect(startExecHelper()).toBeGreaterThan(0);
  expect(await runRootGuard("host.shell", ["id"], { g: 1 })).toEqual({ code: 0, text: 'Exit code 0.\ngrant {"g":1}' });
  expect(await runRootGuard("host.shell", ["fail"], undefined)).toEqual({ code: 77, text: "Exit code 77.\ngrant null" });
}, 20_000);
