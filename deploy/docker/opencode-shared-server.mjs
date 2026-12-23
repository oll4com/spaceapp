#!/usr/bin/env node
// One OpenCode 2 server per CLI container; every OpenCode pane attaches to it with --server, as Space's own installation does.
// Two --standalone servers on the one provider store fail: the second exits with "Standalone server exited before reporting
// readiness" (Linux lab, 2026-10-20, two panes started together in the Getting Started room). The next pane start brings a dead
// server back, and changed OpenCode keys or config restart it so new panes see them.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const USERNAME = 'opencode';
const LOCK_STALE_MS = 60_000;
const NATIVE_SESSION = /^ses_[A-Za-z0-9]+$/;

/** The container's address on the compose network, where the core reaches the server; loopback without one. */
export function networkHost() {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) if (entry.family === 'IPv4' && !entry.internal) return entry.address;
  }
  return '127.0.0.1';
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The record lives on the CLI state volume and survives a container restart, after which its PID can belong to any other
// process of the CLI user (pane host, credential agent): only a process that is this port's `opencode serve` is ours to
// reuse or stop (1.1.7 review). Without /proc nothing is ours.
async function ourServer(pid, port) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || !alive(pid)) return false;
  const args = (await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).split('\0');
  const portAt = args.indexOf('--port');
  return args.includes('serve') && portAt !== -1 && args[portAt + 1] === String(port) && args.some((arg) => /(^|\/)opencode$/.test(arg));
}

async function healthy(url, password) {
  try {
    const response = await fetch(`${url}/api/info`, { signal: AbortSignal.timeout(2_000),
      headers: { authorization: `Basic ${Buffer.from(`${USERNAME}:${password}`).toString('base64')}` } });
    return response.status === 200;
  } catch { return false; }
}

/** The keys the wrapper exports for OpenCode and its config: a change means the running server is out of date. */
async function fingerprint(env) {
  const keys = Object.keys(env).filter((key) => /_API_KEY$/.test(key)).sort().map((key) => `${key}=${env[key]}`);
  const config = await readFile(join(env.XDG_CONFIG_HOME, 'opencode', 'opencode.json'), 'utf8').catch(() => '');
  return createHash('sha256').update(JSON.stringify([keys, config])).digest('hex');
}

async function stop(pid) {
  if (!alive(pid)) return;
  try { process.kill(pid, 'SIGTERM'); } catch {}
  for (let i = 0; i < 50 && alive(pid); i++) await delay(100);
  if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  for (let i = 0; i < 20 && alive(pid); i++) await delay(100);
}

async function withLock(directory, timeoutMs, work) {
  const lock = join(directory, 'spaceapp-shared-server.lock');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { await mkdir(lock); break; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      // A start killed mid-way leaves its lock; without this every pane start would wait for it.
      const age = await stat(lock).then((info) => Date.now() - info.mtimeMs, () => 0);
      if (age > LOCK_STALE_MS) { await rm(lock, { recursive: true, force: true }); continue; }
      if (Date.now() > deadline) throw new Error('OpenCode is still starting for another pane. Reopen this pane in a moment.');
      await delay(150);
    }
  }
  try { return await work(); } finally { await rm(lock, { recursive: true, force: true }); }
}

/** Returns the shared server's URL and Basic auth; starts it when none is healthy or its keys and config changed. */
export async function ensureSharedServer({ env = process.env, port = 47047, timeoutMs = 60_000, host = networkHost() } = {}) {
  const directory = join(env.XDG_STATE_HOME, 'opencode');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const recordPath = join(directory, 'spaceapp-shared-server.json');
  const url = `http://${host}:${port}`;
  const wanted = await fingerprint(env);
  return withLock(directory, timeoutMs, async () => {
    const record = JSON.parse(await readFile(recordPath, 'utf8').catch(() => 'null'));
    const ours = record?.port === port && await ourServer(record.pid, port);
    if (ours && record.fingerprint === wanted && (record.host ?? '127.0.0.1') === host) {
      for (let i = 0; i < 20; i++) {
        if (await healthy(url, record.password)) return { url, username: USERNAME, password: record.password, pid: record.pid };
        if (!alive(record.pid)) break;
        await delay(250);
      }
    }
    if (ours) await stop(record.pid);
    // Every pane control named the server just stopped: its panes went with it.
    const controls = join(directory, 'space-cli-control');
    for (const name of await readdir(controls).catch(() => [])) await rm(join(controls, name), { force: true });
    const password = randomBytes(32).toString('hex');
    const log = await open(join(directory, 'spaceapp-shared-server.log'), 'a', 0o600);
    // `serve` is the server itself (no client of a per-user background service). It binds to the container's address on the
    // compose network only (no published port), behind its Basic auth, so the core can switch a pane's model (decision 93231 A).
    const child = spawn('opencode', ['serve', '--hostname', host, '--port', String(port)], {
      env: { ...env, OPENCODE_SERVER_USERNAME: USERNAME, OPENCODE_SERVER_PASSWORD: password },
      cwd: env.HOME ?? directory, detached: true, stdio: ['ignore', log.fd, log.fd] });
    child.unref();
    await log.close();
    const next = { pid: child.pid, host, port, password, fingerprint: wanted, startedAt: new Date().toISOString() };
    await writeFile(`${recordPath}.tmp`, JSON.stringify(next), { mode: 0o600 });
    await rename(`${recordPath}.tmp`, recordPath);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await healthy(url, password)) return { url, username: USERNAME, password, pid: child.pid };
      if (!alive(child.pid)) break;
      await delay(250);
    }
    await stop(child.pid);
    throw new Error('OpenCode did not start. Reopen this pane; run spaceapp doctor if it keeps failing.');
  });
}

async function serverJson(server, path, init = {}) {
  const response = await fetch(`${server.url}${path}`, { ...init, signal: AbortSignal.timeout(10_000), headers: { ...init.headers,
    authorization: `Basic ${Buffer.from(`${server.username}:${server.password}`).toString('base64')}` } });
  return response.ok ? response.json() : null;
}

/** The pane's OpenCode session: the directory's latest one to continue, else a new one; null when the server gives none. */
async function paneSession(server, directory, resume) {
  if (resume) {
    const latest = (await serverJson(server, `/api/session?directory=${encodeURIComponent(directory)}&limit=1`))?.data?.[0]?.id;
    if (NATIVE_SESSION.test(latest ?? '')) return latest;
  }
  const created = (await serverJson(server, '/api/session', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ location: { directory } }) }))?.data;
  return NATIVE_SESSION.test(created?.id ?? '') && created.location?.directory === directory ? created.id : null;
}

/**
 * Picks the pane's session and writes its control file, read by the core's model picker (readOpenCodeServerControl in
 * packages/opencode-control) from the read-only spaceapp-opencode-control volume. Returns the session id, or null.
 * The file goes when the pane's process (panePid) ends.
 */
export async function preparePane(server, { env = process.env, directory, resume = false, panePid } = {}) {
  const sessionId = await paneSession(server, directory, resume);
  const spaceSessionId = env.SPACE_CLI_SESSION_ID;
  if (!sessionId || !spaceSessionId) return sessionId;
  const root = join(env.XDG_STATE_HOME, 'opencode', 'space-cli-control');
  await mkdir(root, { recursive: true, mode: 0o700 });
  await chmod(root, 0o700);
  const path = join(root, `${spaceSessionId.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`);
  const { hostname, port } = new URL(server.url);
  await writeFile(`${path}.${process.pid}.tmp`, `${JSON.stringify({ version: 1, spaceSessionId, nativeSessionId: sessionId,
    serverPort: Number(port), serverHost: hostname, serverNetwork: 'docker', serverUsername: server.username,
    serverPassword: server.password, updatedAt: new Date().toISOString() })}\n`, { mode: 0o600 });
  await rename(`${path}.${process.pid}.tmp`, path);
  // Detached: closing a pane kills its process group. The inode check spares the file of a pane reopened meanwhile.
  if (panePid) {
    spawn('sh', ['-c', 'tail --pid="$1" -f /dev/null; [ "$(stat -c %i "$2" 2>/dev/null)" != "$3" ] || rm -f "$2"',
      'sh', String(panePid), path, String((await stat(path)).ino)], { detached: true, stdio: 'ignore', cwd: '/', env: { PATH: env.PATH } }).unref();
  }
  return sessionId;
}

// argv: the pane's directory, its process and its first argument (--continue or -c resumes the directory's latest session).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  ensureSharedServer().then(async (server) => {
    const [directory, panePid, first] = process.argv.slice(2);
    // A pane without its own session (or control file) still opens on the server, as before 1.3.1.
    const sessionId = directory ? await preparePane(server, { directory, panePid, resume: first === '--continue' || first === '-c' })
      .catch(() => null) : null;
    process.stdout.write(`OPENCODE_SERVER_URL=${server.url}\nOPENCODE_SERVER_USERNAME=${server.username}\nOPENCODE_SERVER_PASSWORD=${server.password}\n`
      + (sessionId ? `OPENCODE_SESSION_ID=${sessionId}\n` : ''));
  }, (error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
