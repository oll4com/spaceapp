/* global PROBE */
// Runs on public-host as root, streamed over `ssh vm_lab_f` by space-security-inventory.mjs (with `const PROBE = "...";` before it).
// `list`: the Nous Cloud boxes. `probe <sandboxId|template> <plain|refresh>`: the probe in a box that already runs (a paused box is
// never woken, operator 12/12), or in a throwaway box from the template new boxes start from, killed after. The E2B key stays on public-host.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const { Sandbox } = createRequire("/opt/oll4-cloud/")("e2b");
const env = Object.fromEntries(readFileSync("/etc/oll4-cloud/oll4-cloud.env", "utf8").split("\n")
  .map((line) => /^([A-Z0-9_]+)=["']?(.*?)["']?$/.exec(line.trim())).filter(Boolean).map((m) => [m[1], m[2]]));
const apiKey = readFileSync(env.E2B_API_KEY_FILE, "utf8").trim();
const [command, id, arg] = process.argv.slice(2);

async function boxes() {
  const pages = Sandbox.list({ apiKey, query: { metadata: { purpose: "nous-cloud" } } });
  const all = [];
  while (pages.hasNext) all.push(...await pages.nextItems());
  return all.map((box) => ({ id: box.sandboxId, state: box.state, template: box.templateId, started: String(box.startedAt ?? ""), invite: box.metadata?.invite === "pool" ? "pool" : "user" }));
}
async function probeIn(box) {
  await box.files.write("/tmp/space-security-probe.sh", PROBE);
  const result = await box.commands.run(`sh /tmp/space-security-probe.sh ${arg === "refresh" ? "refresh" : "plain"}`, { timeoutMs: 150_000 })
    .catch((error) => error.result ?? Promise.reject(error));
  await box.commands.run("rm -f /tmp/space-security-probe.sh").catch(() => {});
  return result.stdout;
}

if (command === "list") process.stdout.write(JSON.stringify(await boxes()));
else if (command === "probe" && id === "template") {
  // The newest pool box was made from the template new boxes get now (the rollout may differ from the env's alias).
  const pool = (await boxes()).filter((box) => box.invite === "pool").sort((a, b) => Date.parse(a.started) - Date.parse(b.started));
  const box = await Sandbox.create(pool.at(-1)?.template ?? env.OLL4_CLOUD_TEMPLATE, { apiKey, timeoutMs: 5 * 60_000, metadata: { purpose: "space-security-probe" } });
  try { process.stdout.write(await probeIn(box)); } finally { await box.kill(); }
} else if (command === "probe" && /^[a-z0-9]{8,58}$/.test(id ?? "")) {
  const info = await Sandbox.getInfo(id, { apiKey });
  if (info.state !== "running") throw new Error(`Box ${id} is ${info.state}; a paused box is never woken.`);
  // A connect only extends a running box's time, never shortens it.
  process.stdout.write(await probeIn(await Sandbox.connect(id, { apiKey, timeoutMs: 3 * 60_000 })));
} else throw new Error("usage: list | probe <sandboxId|template> <plain|refresh>");
