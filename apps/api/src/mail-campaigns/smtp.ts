import { connect as tcpConnect, type Socket } from "node:net";
import { connect as tlsConnect, type TLSSocket } from "node:tls";

// A minimal SMTP submission client for our own mail server (public-host Plesk): implicit TLS on 465 or STARTTLS on 587, AUTH PLAIN,
// one recipient per message, dot-stuffed DATA, back-to-back mails share a session. Enough for campaign mail; no pipelining, no attachments of its own (the MIME is built
// elsewhere). A 4xx answer is transient, a 5xx permanent.
export class SmtpError extends Error {
  constructor(readonly code: number, message: string, readonly stage: string) { super(message); }
  get permanent(): boolean { return this.code >= 500; }
}
export interface SmtpOptions {
  host: string; port: 465 | 587; username: string; password: string; heloName: string; timeoutMs?: number;
  /** Tests: a plain socket instead of TLS (never used for a real server). */
  plainForTests?: boolean;
}

const endWhenSilent = (socket: Socket | TLSSocket, timeoutMs: number) => socket.setTimeout(timeoutMs, () => socket.destroy(new Error(`The mail server did not answer within ${timeoutMs / 1000} s.`)));

interface Reply { code: number; text: string }
function session(socket: Socket | TLSSocket, timeoutMs: number) {
  let buffer = "";
  const waiting: Array<(reply: Reply | Error) => void> = [];
  const replies: Array<Reply | Error> = [];
  let lines: string[] = [];
  const deliver = (reply: Reply | Error) => { const next = waiting.shift(); if (next) next(reply); else replies.push(reply); };
  const onData = (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    for (let index = buffer.indexOf("\n"); index >= 0; index = buffer.indexOf("\n")) {
      const line = buffer.slice(0, index).replace(/\r$/, "");
      buffer = buffer.slice(index + 1);
      lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) { deliver({ code: Number(line.slice(0, 3)), text: lines.map((entry) => entry.slice(4)).join("\n") }); lines = []; }
    }
  };
  const onError = (error: Error) => deliver(error);
  socket.on("data", onData);
  socket.on("error", onError);
  socket.on("close", () => deliver(new Error("The mail server closed the connection.")));
  endWhenSilent(socket, timeoutMs);
  return {
    read: () => new Promise<Reply>((resolve, reject) => {
      const take = (reply: Reply | Error) => reply instanceof Error ? reject(reply) : resolve(reply);
      const ready = replies.shift();
      if (ready) take(ready); else waiting.push(take);
    }),
    detach: () => { socket.off("data", onData); socket.off("error", onError); socket.removeAllListeners("close"); socket.setTimeout(0); }
  };
}

type Command = (line: string, expect: number[], stage: string) => Promise<Reply>;
interface Session { command: Command; quit(): void }

/** Opens an authenticated session; `quit` sends QUIT and closes the socket (also when opening fails). */
async function openSession(options: SmtpOptions): Promise<Session> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const open = () => new Promise<Socket | TLSSocket>((resolve, reject) => {
    const socket: Socket | TLSSocket = options.plainForTests ? tcpConnect({ host: options.host, port: options.port }, () => resolve(socket))
      : options.port === 465 ? tlsConnect({ host: options.host, port: 465, servername: options.host }, () => resolve(socket))
        : tcpConnect({ host: options.host, port: 587 }, () => resolve(socket));
    endWhenSilent(socket, timeoutMs);
    socket.once("error", reject);
  });
  let socket = await open();
  let talk = session(socket, timeoutMs);
  const command = async (line: string | null, expect: number[], stage: string) => {
    if (line !== null) socket.write(`${line}\r\n`);
    const reply = await talk.read();
    if (!expect.includes(reply.code)) throw new SmtpError(reply.code, `${stage}: ${reply.code} ${reply.text}`.slice(0, 500), stage);
    return reply;
  };
  const quit = () => {
    try { socket.write("QUIT\r\n"); } catch { /* closing anyway */ }
    socket.end();
  };
  try {
    await command(null, [220], "GREETING");
    let ehlo = await command(`EHLO ${options.heloName}`, [250], "EHLO");
    if (options.port === 587 && !options.plainForTests) {
      if (!/STARTTLS/i.test(ehlo.text)) throw new SmtpError(530, "The mail server offers no STARTTLS on 587.", "STARTTLS");
      await command("STARTTLS", [220], "STARTTLS");
      talk.detach();
      socket = await new Promise<TLSSocket>((resolve, reject) => { const secure = tlsConnect({ socket, servername: options.host }, () => resolve(secure)); endWhenSilent(secure, timeoutMs); secure.once("error", reject); });
      talk = session(socket, timeoutMs);
      ehlo = await command(`EHLO ${options.heloName}`, [250], "EHLO");
    }
    if (!/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text)) throw new SmtpError(535, "The mail server offers no AUTH PLAIN.", "AUTH");
    await command(`AUTH PLAIN ${Buffer.from(`\0${options.username}\0${options.password}`, "utf8").toString("base64")}`, [235], "AUTH");
    return { command: (line, expect, stage) => command(line, expect, stage), quit };
  } catch (error) { quit(); throw error; }
}

/** `use` gets a command function. QUIT is sent and the socket closed whatever happens. */
async function withSession<T>(options: SmtpOptions, use: (command: Command) => Promise<T>): Promise<T> {
  const session = await openSession(options);
  try { return await use(session.command); } finally { session.quit(); }
}

// One TLS+AUTH per sender pass, not per mail (4/12: 183 ms RTT vm_lab_j -> public-host made each mail ~3.3 s, ~1,050/h). A session is reused
// only between back-to-back mails of the same login and closes after this idle time, so in practice it lives for one pass.
const IDLE_CLOSE_MS = 2_000;
const idle = new Map<string, { session: Session; timer: NodeJS.Timeout }>();
const idleKey = (options: SmtpOptions) => JSON.stringify([options.host, options.port, options.username, options.password, options.heloName, options.plainForTests ?? false]);
function takeIdle(key: string): Session | null {
  const entry = idle.get(key);
  if (!entry) return null;
  clearTimeout(entry.timer);
  idle.delete(key);
  return entry.session;
}
function putIdle(key: string, session: Session) {
  takeIdle(key)?.quit();
  const timer = setTimeout(() => { if (idle.get(key)?.session === session) { idle.delete(key); session.quit(); } }, IDLE_CLOSE_MS);
  timer.unref();
  idle.set(key, { session, timer });
}

/** Signs in and leaves (a sender's check): no mail. */
export async function smtpCheck(options: SmtpOptions): Promise<string> {
  return withSession(options, async () => `Signed in to ${options.host}:${options.port} as ${options.username}.`);
}

/** Submits one message; the answer is the server's queue line (its id). Reuses the idle session of the same login (RSET first). */
export async function smtpSubmit(options: SmtpOptions, envelope: { from: string; to: string }, raw: Buffer): Promise<{ providerId: string }> {
  if (/[\r\n<>]/.test(envelope.from + envelope.to)) throw new SmtpError(501, "Bad envelope address.", "ENVELOPE");
  const key = idleKey(options);
  let session = takeIdle(key);
  let mailFrom = false;
  if (session) {
    try {
      await session.command("RSET", [250], "RSET");
      await session.command(`MAIL FROM:<${envelope.from}>`, [250], "MAIL FROM");
      mailFrom = true;
    } catch {
      // The server may have ended the reused session (idle timeout, per-connection limit, 421); it accepted nothing yet: one fresh session.
      session.quit();
      session = null;
    }
  }
  session ??= await openSession(options);
  try {
    if (!mailFrom) await session.command(`MAIL FROM:<${envelope.from}>`, [250], "MAIL FROM");
    await session.command(`RCPT TO:<${envelope.to}>`, [250, 251], "RCPT TO");
    await session.command("DATA", [354], "DATA");
    const body = raw.toString("utf8").replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
    const done = await session.command(`${body}${body.endsWith("\r\n") ? "" : "\r\n"}.`, [250], "MESSAGE");
    putIdle(key, session);
    return { providerId: done.text.slice(0, 200) };
  } catch (error) {
    // After any failure the session's state is unknown: close it, the next mail opens a new one.
    session.quit();
    throw error;
  }
}
