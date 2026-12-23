// SpaceApp Native (plan clipboard:h1Gkm3AUkEMV, Phase 2 sub-step 6): the three Temporal workers in one process on the desktop;
// the server keeps one systemd unit each. Leave SPACE_WORKER_TEMPORAL_METRICS_BIND unset: its Runtime.install must precede every connection.
await Promise.all([import("./worker.js"), import("./memory-mutation-worker.js"), import("./memory-maintenance-worker.js")]).catch((error: unknown) => {
  // One failed queue stops the process so the supervisor restarts all three rather than run with a queue missing.
  console.error(JSON.stringify({ service: "space-native-workers", status: "failed", error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
// Each import ends when its worker has drained; open sockets then kept the process up until the supervisor's SIGKILL, 10 s into every quit (23/12).
process.exit();
