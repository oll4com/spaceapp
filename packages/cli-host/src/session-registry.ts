import { createHash, randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import type {
  CliHostAttachInput,
  CliHostAttachResult,
  CliHostIdentity,
  CliHostInputResult,
  CliHostEvent,
  CliHostEventListener,
  CliHostOutputEvent,
  CliHostPty,
  CliHostReapResult,
  CliHostSessionSummary,
  CliHostSpawn,
  CliHostSpawnSpec
} from "./types.js";

const immutableIdentityFields = [
  "cliSessionId",
  "paneId",
  "roomId",
  "runtimeId"
] as const satisfies ReadonlyArray<keyof CliHostIdentity>;

export const CLI_HOST_MANUAL_REAP_GRACE_MS = 5 * 60_000;
export const CLI_HOST_TERMINAL_SESSION_RETENTION_MS = 60 * 60_000;

export function resolveCliHostInactiveSessionMs(value: string | undefined): number | null {
  const normalized = value?.trim();
  if (!normalized || !/^\d+$/.test(normalized)) return null;
  const parsed = Number.parseInt(normalized, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

interface ManagedSession {
  identity: CliHostIdentity;
  generationId: string;
  pty: CliHostPty;
  status: "RUNNING" | "EXITED" | "ERROR";
  statusReason: string | null;
  exitCode: number | null;
  signal: number | null;
  nextOutputSequence: number;
  outputBuffer: Array<Omit<CliHostOutputEvent, "data"> & { data: string | Buffer }>;
  outputBufferBytes: number;
  attachments: Map<string, CliHostEventListener | null>;
  detachedAtMs: number | null;
  terminationRequested: boolean;
  pendingHiddenEchoes: Array<{ value: string; remaining: string; expiresAtMs: number }>;
  pendingHiddenTail: string;
  pendingHiddenTailTimer: ReturnType<typeof setTimeout> | null;
  acceptedInputs: Map<string, { acceptedAtMs: number; payloadHash: string }>;
  startedAt: string;
  endedAt: string | null;
}

export class CliHostError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "CliHostError";
  }
}

export class CliHostSessionRegistry {
  private readonly sessions = new Map<string, Promise<ManagedSession>>();
  private readonly resolvedSessions = new Map<string, ManagedSession>();
  private readonly outputBufferBytes: number;
  private readonly inactiveSessionMs: number | null;
  private readonly terminalSessionRetentionMs: number;

  constructor(
    private readonly options: {
      spawn: CliHostSpawn;
      normalizeSpawn?: (identity: CliHostIdentity, spawn: CliHostSpawnSpec) => CliHostSpawnSpec;
      outputBufferBytes?: number;
      inactiveSessionMs?: number;
      terminalSessionRetentionMs?: number;
      now?: () => number;
      killProcess?: (pid: number, signal: NodeJS.Signals | 0) => void;
    }
  ) {
    this.outputBufferBytes = Math.max(1024, options.outputBufferBytes ?? 8 * 1024 * 1024);
    this.inactiveSessionMs = options.inactiveSessionMs ?? null;
    this.terminalSessionRetentionMs = options.terminalSessionRetentionMs ?? CLI_HOST_TERMINAL_SESSION_RETENTION_MS;
  }

  private killProcess(pid: number, signal: NodeJS.Signals | 0): void {
    (this.options.killProcess ?? process.kill)(pid, signal);
  }

  private isProcessAlive(pid: number): boolean {
    try {
      this.killProcess(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException)?.code === "EPERM";
    }
  }

  private processAlive(managed: ManagedSession): boolean {
    const pid = managed.pty.pid;
    return Number.isInteger(pid) && pid > 0 && this.isProcessAlive(pid);
  }

  private markProcessGone(managed: ManagedSession): void {
    managed.status = "EXITED";
    managed.exitCode = null;
    managed.signal = null;
    managed.statusReason = "CLI process is no longer alive; the PTY exit event was missed.";
    managed.endedAt ??= new Date().toISOString();
  }

  private forceKill(managed: ManagedSession): void {
    // node-pty kill() only delivers SIGHUP and swallows signal errors, so a
    // stuck CLI tree (sudo wrapper, broker, agent subprocess) can survive it.
    // Escalate deterministically; the PTY child is a session leader, so the
    // negative-pid group kill covers the whole tree.
    try {
      managed.pty.kill();
    } catch {
      // Best effort only; escalation below still applies.
    }
    const pid = managed.pty.pid;
    if (!Number.isInteger(pid) || pid <= 0 || !this.isProcessAlive(pid)) return;
    try {
      this.killProcess(pid, "SIGTERM");
    } catch {
      // Best effort only; SIGKILL below still applies.
    }
    if (!this.isProcessAlive(pid)) return;
    try {
      this.killProcess(-pid, "SIGKILL");
      return;
    } catch {
      // Fall back to the single pid when the process group is unavailable.
    }
    try {
      this.killProcess(pid, "SIGKILL");
    } catch {
      // Best effort only; the next sweep reconciles liveness again.
    }
  }

  async attach(input: CliHostAttachInput, listener?: CliHostEventListener): Promise<CliHostAttachResult> {
    const managed = await this.getOrCreate(input);
    this.assertIdentity(managed.identity, input.identity);
    if (managed.status !== "RUNNING") {
      throw new CliHostError("CLI_HOST_SESSION_CLOSED", `CLI host session ${input.identity.cliSessionId} is ${managed.status}.`);
    }
    const afterSequence = input.afterSequence ?? -1;
    const earliestSequence = managed.outputBuffer[0]?.sequence;
    if (earliestSequence !== undefined && afterSequence < earliestSequence - 1) {
      throw new CliHostError(
        "CLI_HOST_REPLAY_GAP",
        `CLI host output before sequence ${earliestSequence} is no longer buffered for ${input.identity.cliSessionId}.`
      );
    }
    const attachmentId = randomUUID();
    managed.attachments.set(attachmentId, listener ?? null);
    managed.detachedAtMs = null;
    return {
      attachmentId,
      session: this.summarize(managed),
      replay: managed.outputBuffer.filter((event) => event.sequence > afterSequence).map((event) => ({ ...event, data: event.data.toString() }))
    };
  }

  inspect(identity: CliHostIdentity): CliHostSessionSummary | null {
    const managed = this.resolvedSessions.get(identity.cliSessionId);
    if (!managed) return null;
    this.assertIdentity(managed.identity, identity);
    return this.summarize(managed);
  }

  async inspectAsync(identity: CliHostIdentity): Promise<CliHostSessionSummary | null> {
    const pending = this.sessions.get(identity.cliSessionId);
    if (!pending) return null;
    const managed = await pending;
    this.assertIdentity(managed.identity, identity);
    return this.summarize(managed);
  }

  inspectAll(): CliHostSessionSummary[] {
    return Array.from(this.resolvedSessions.values(), (managed) => this.summarize(managed));
  }

  sessionCount(): number {
    return this.resolvedSessions.size;
  }

  async input(
    identity: CliHostIdentity,
    attachmentId: string,
    data: string,
    display: "visible" | "hidden" = "visible",
    idempotencyKey?: string
  ): Promise<CliHostInputResult> {
    const managed = await this.requireSession(identity);
    this.requireAttachment(managed, attachmentId);
    const payloadHash = idempotencyKey
      ? createHash("sha256").update(display).update("\0").update(data).digest("hex")
      : null;
    if (idempotencyKey) {
      const existing = managed.acceptedInputs.get(idempotencyKey);
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new CliHostError(
            "CLI_HOST_IDEMPOTENCY_CONFLICT",
            `CLI host input key ${idempotencyKey} was already used with a different payload.`
          );
        }
        return { accepted: false, acceptedAtMs: existing.acceptedAtMs };
      }
    }
    if (display === "hidden") {
      const expiresAtMs = Date.now() + 5_000;
      for (const value of hiddenEchoCandidates(data)) {
        managed.pendingHiddenEchoes.push({ value, remaining: value, expiresAtMs });
      }
    }
    managed.pty.write(data);
    const acceptedAtMs = Date.now();
    if (idempotencyKey) {
      managed.acceptedInputs.set(idempotencyKey, { acceptedAtMs, payloadHash: payloadHash! });
      while (managed.acceptedInputs.size > 2_048) {
        const oldest = managed.acceptedInputs.keys().next().value;
        if (typeof oldest !== "string") break;
        managed.acceptedInputs.delete(oldest);
      }
    }
    return { accepted: true, acceptedAtMs };
  }

  async resize(identity: CliHostIdentity, attachmentId: string, cols: number, rows: number): Promise<void> {
    const managed = await this.requireSession(identity);
    this.requireAttachment(managed, attachmentId);
    managed.pty.resize(cols, rows);
  }

  detach(identity: CliHostIdentity, attachmentId: string, nowMs = this.now()): boolean {
    const managed = this.resolvedSessions.get(identity.cliSessionId);
    if (!managed) return false;
    this.assertIdentity(managed.identity, identity);
    const detached = managed.attachments.delete(attachmentId);
    if (detached && managed.attachments.size === 0 && managed.status === "RUNNING") managed.detachedAtMs = nowMs;
    return detached;
  }

  reapInactiveSessions(nowMs: number, inactiveMs: number): string[] {
    const envLease = resolveCliHostInactiveSessionMs(process.env.SPACE_CLI_HOST_INACTIVE_SESSION_MS);
    if (envLease === null && this.inactiveSessionMs === null && process.env.SPACE_CLI_HOST_INACTIVE_SESSION_MS !== undefined) {
      return [];
    }
    const leaseMs = Math.max(1, envLease ?? this.inactiveSessionMs ?? inactiveMs);
    const reaped: string[] = [];
    for (const managed of this.resolvedSessions.values()) {
      if (managed.status !== "RUNNING" || managed.terminationRequested) continue;
      if (!this.processAlive(managed)) {
        this.markProcessGone(managed);
        reaped.push(managed.identity.cliSessionId);
        continue;
      }
      if (
        managed.attachments.size !== 0 ||
        managed.detachedAtMs === null ||
        nowMs - managed.detachedAtMs < leaseMs
      ) {
        continue;
      }
      this.forceKill(managed);
      if (this.processAlive(managed)) managed.terminationRequested = false;
      else reaped.push(managed.identity.cliSessionId);
    }
    return reaped;
  }

  reapDetachedSessions(nowMs = this.now()): CliHostReapResult {
    const killedSessions: CliHostSessionSummary[] = [];
    let skippedCount = 0;
    for (const managed of this.resolvedSessions.values()) {
      if (managed.status !== "RUNNING" || managed.terminationRequested) continue;
      if (!this.processAlive(managed)) {
        // The PTY child is already gone (missed exit event): reconcile the
        // status so the running-session counter drops, and count the session
        // as cleaned even though no kill was necessary.
        this.markProcessGone(managed);
        killedSessions.push(this.summarize(managed));
        continue;
      }
      if (managed.attachments.size !== 0) {
        skippedCount += 1;
        continue;
      }
      if (managed.detachedAtMs === null || nowMs - managed.detachedAtMs < CLI_HOST_MANUAL_REAP_GRACE_MS) {
        skippedCount += 1;
        continue;
      }
      this.forceKill(managed);
      if (this.processAlive(managed)) {
        // The process survived the full escalation; do NOT leave the session
        // marked termination-requested forever, so the next Clean retries.
        managed.terminationRequested = false;
        skippedCount += 1;
      } else {
        killedSessions.push(this.summarize(managed));
      }
    }
    return { killedSessions, skippedCount };
  }

  sweepStaleSessions(nowMs = this.now()): { reconciled: number; pruned: number } {
    let reconciled = 0;
    let pruned = 0;
    for (const managed of this.resolvedSessions.values()) {
      if (managed.status === "RUNNING" && !this.processAlive(managed)) {
        this.markProcessGone(managed);
        reconciled += 1;
      }
    }
    for (const managed of this.resolvedSessions.values()) {
      if (managed.status !== "EXITED" && managed.status !== "ERROR") continue;
      const endedAtMs = managed.endedAt ? Date.parse(managed.endedAt) : Number.NaN;
      if (Number.isFinite(endedAtMs) && nowMs - endedAtMs >= this.terminalSessionRetentionMs) {
        this.resolvedSessions.delete(managed.identity.cliSessionId);
        this.sessions.delete(managed.identity.cliSessionId);
        pruned += 1;
      }
    }
    return { reconciled, pruned };
  }

  terminate(identity: CliHostIdentity): boolean {
    const managed = this.resolvedSessions.get(identity.cliSessionId);
    if (!managed) return false;
    this.assertIdentity(managed.identity, identity);
    if (managed.status !== "RUNNING" || managed.terminationRequested) return false;
    if (!this.processAlive(managed)) {
      this.markProcessGone(managed);
      return true;
    }
    managed.terminationRequested = true;
    this.forceKill(managed);
    if (this.processAlive(managed)) managed.terminationRequested = false;
    return true;
  }

  terminateAll(): void {
    for (const managed of this.resolvedSessions.values()) {
      if (managed.status === "RUNNING" && !managed.terminationRequested) {
        managed.terminationRequested = true;
        this.forceKill(managed);
        if (this.processAlive(managed)) managed.terminationRequested = false;
      }
    }
  }

  private async getOrCreate(input: CliHostAttachInput): Promise<ManagedSession> {
    const existing = this.sessions.get(input.identity.cliSessionId);
    if (existing) return existing;
    if (!input.spawn) {
      throw new CliHostError("CLI_HOST_SESSION_NOT_FOUND", `CLI host session ${input.identity.cliSessionId} was not found.`);
    }
    const pending = this.spawnSession(input.identity, input.spawn).then((managed) => {
      this.resolvedSessions.set(input.identity.cliSessionId, managed);
      return managed;
    });
    this.sessions.set(input.identity.cliSessionId, pending);
    try {
      return await pending;
    } catch (error) {
      if (this.sessions.get(input.identity.cliSessionId) === pending) this.sessions.delete(input.identity.cliSessionId);
      this.resolvedSessions.delete(input.identity.cliSessionId);
      throw error;
    }
  }

  private async spawnSession(identity: CliHostIdentity, spawnSpec: NonNullable<CliHostAttachInput["spawn"]>): Promise<ManagedSession> {
    const normalizedSpawn = this.options.normalizeSpawn?.(identity, spawnSpec) ?? spawnSpec;
    const pty = await this.options.spawn(normalizedSpawn);
    const managed: ManagedSession = {
      identity: { ...identity },
      generationId: randomUUID(),
      pty,
      status: "RUNNING",
      statusReason: "CLI process is running in the independent pane host.",
      exitCode: null,
      signal: null,
      nextOutputSequence: 0,
      outputBuffer: [],
      outputBufferBytes: 0,
      attachments: new Map(),
      detachedAtMs: null,
      terminationRequested: false,
      pendingHiddenEchoes: [],
      pendingHiddenTail: "",
      pendingHiddenTailTimer: null,
      acceptedInputs: new Map(),
      startedAt: new Date().toISOString(),
      endedAt: null
    };
    pty.onData((data) => this.recordOutput(managed, data));
    pty.onExit((event) => {
      this.flushHeldOutput(managed);
      managed.exitCode = event.exitCode;
      managed.signal = event.signal ?? null;
      managed.status = event.exitCode === 0 || event.signal ? "EXITED" : "ERROR";
      managed.statusReason = event.signal
        ? `CLI process exited by signal ${event.signal}.`
        : event.exitCode === 0
          ? "CLI process exited."
          : `CLI process exited with code ${event.exitCode}.`;
      managed.endedAt = new Date().toISOString();
      if (managed.outputBuffer.length > 50) {
        managed.outputBuffer = managed.outputBuffer.slice(-50);
        managed.outputBufferBytes = managed.outputBuffer.reduce((sum, item) => sum + Buffer.byteLength(item.data, "utf8"), 0);
      }
      managed.pendingHiddenEchoes = [];
      managed.acceptedInputs.clear();
      const statusEvent: CliHostEvent = {
        type: "status",
        status: managed.status,
        statusReason: managed.statusReason,
        exitCode: event.exitCode,
        signal: managed.signal
      };
      for (const listener of managed.attachments.values()) listener?.(statusEvent);
    });
    return managed;
  }

  private recordOutput(managed: ManagedSession, data: string): void {
    if (managed.pendingHiddenTailTimer !== null) {
      clearTimeout(managed.pendingHiddenTailTimer);
      managed.pendingHiddenTailTimer = null;
    }
    const raw = managed.pendingHiddenTail ? `${managed.pendingHiddenTail}${data}` : data;
    managed.pendingHiddenTail = "";
    const { visible, held } = splitUploadPathOutput(raw);
    if (held) {
      managed.pendingHiddenTail = held;
      managed.pendingHiddenTailTimer = setTimeout(() => this.flushHeldOutput(managed), CLI_UPLOAD_PATH_HOLD_MS);
    }
    this.recordVisibleOutput(managed, visible);
  }

  private flushHeldOutput(managed: ManagedSession): void {
    if (managed.pendingHiddenTailTimer !== null) {
      clearTimeout(managed.pendingHiddenTailTimer);
      managed.pendingHiddenTailTimer = null;
    }
    const tail = managed.pendingHiddenTail;
    managed.pendingHiddenTail = "";
    if (tail) this.recordVisibleOutput(managed, maskUploadPaths(tail));
  }

  private recordVisibleOutput(managed: ManagedSession, data: string): void {
    const visibleData = consumeHiddenEcho(managed.pendingHiddenEchoes, data);
    if (!visibleData) return;
    for (let offset = 0; offset < visibleData.length; offset += 8_000) {
      this.recordOutputChunk(managed, visibleData.slice(offset, offset + 8_000));
    }
  }

  private recordOutputChunk(managed: ManagedSession, visibleData: string): void {
    const event: CliHostOutputEvent = {
      type: "output",
      generationId: managed.generationId,
      sequence: managed.nextOutputSequence,
      stream: "stdout",
      data: visibleData
    };
    managed.nextOutputSequence += 1;
    const bytes = Buffer.byteLength(visibleData, "utf8");
    // V8 keeps a string with any char above U+00FF at 2 bytes per char: mostly-ASCII TUI output with one glyph is held as UTF-8.
    // Surrogates stay strings: the 8,000-char split can cut a pair, and UTF-8 would turn the half into U+FFFD on replay.
    const smallerAsUtf8 = bytes < visibleData.length * 1.5 && /[\u0100-\uffff]/.test(visibleData) && !/[\ud800-\udfff]/.test(visibleData);
    managed.outputBuffer.push({ ...event, data: smallerAsUtf8 ? Buffer.from(visibleData, "utf8") : visibleData });
    managed.outputBufferBytes += bytes;
    while (managed.outputBuffer.length > 1 && managed.outputBufferBytes > this.outputBufferBytes) {
      const removed = managed.outputBuffer.shift();
      if (removed) managed.outputBufferBytes -= Buffer.byteLength(removed.data, "utf8");
    }
    for (const listener of managed.attachments.values()) listener?.({ ...event });
  }

  private async requireSession(identity: CliHostIdentity): Promise<ManagedSession> {
    const pending = this.sessions.get(identity.cliSessionId);
    if (!pending) {
      throw new CliHostError("CLI_HOST_SESSION_NOT_FOUND", `CLI host session ${identity.cliSessionId} was not found.`);
    }
    const managed = await pending;
    this.assertIdentity(managed.identity, identity);
    if (managed.status !== "RUNNING") {
      throw new CliHostError("CLI_HOST_SESSION_CLOSED", `CLI host session ${identity.cliSessionId} is ${managed.status}.`);
    }
    return managed;
  }

  private requireAttachment(managed: ManagedSession, attachmentId: string): void {
    if (!managed.attachments.has(attachmentId)) {
      throw new CliHostError("CLI_HOST_ATTACHMENT_NOT_FOUND", `CLI host attachment ${attachmentId} was not found.`);
    }
  }

  private assertIdentity(expected: CliHostIdentity, actual: CliHostIdentity): void {
    const mismatch = immutableIdentityFields.find((field) => expected[field] !== actual[field]);
    if (mismatch) {
      throw new CliHostError(
        "CLI_HOST_IDENTITY_MISMATCH",
        `CLI host identity mismatch for ${actual.cliSessionId}: ${mismatch} does not match the immutable session metadata.`
      );
    }
  }

  private summarize(managed: ManagedSession): CliHostSessionSummary {
    return {
      ...managed.identity,
      generationId: managed.generationId,
      pid: managed.pty.pid,
      status: managed.status,
      statusReason: managed.statusReason,
      exitCode: managed.exitCode,
      signal: managed.signal,
      nextOutputSequence: managed.nextOutputSequence,
      attachmentCount: managed.attachments.size,
      startedAt: managed.startedAt,
      detachedAt: managed.detachedAtMs === null ? null : new Date(managed.detachedAtMs).toISOString(),
      endedAt: managed.endedAt
    };
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}

// Keep wrap/whitespace branches disjoint: nested optional whitespace can
// catastrophically backtrack on PTY padding and block every hosted session.
export const CLI_UPLOAD_WRAPPED_PATH_PATTERN =
  // eslint-disable-next-line no-control-regex -- PTY output: ESC (\x1b) starts the CSI sequences these paths are wrapped in
  /(?<![ \t\r\n])(?:[ \t\r\n]|\x1b\[[0-9;?]*[ -/]*[@-~])*['"]?(?:\/opt\/spaceapp\/var\/artifacts)?\/cli-uploads\/(?:[a-zA-Z0-9_./-]|\x1b\[[0-9;?]*[ -/]*[@-~]|[\r\n][ \t]*|(?<![ \t\r\n])[ \t]+(?=[\r\n]))+\.[a-zA-Z0-9]{1,10}['"]?[ \t]*/gi;

const CLI_UPLOAD_MARKER = "/cli-uploads/";
const CLI_UPLOAD_ARTIFACT_ROOT = "/opt/spaceapp/var/artifacts";
const CLI_UPLOAD_FULL_PREFIX = `${CLI_UPLOAD_ARTIFACT_ROOT}${CLI_UPLOAD_MARKER}`;
const CLI_UPLOAD_PATH_MAX_HOLD_CHARS = 1_024;
// Same alternatives as the path body of CLI_UPLOAD_WRAPPED_PATH_PATTERN, plus
// an unfinished trailing CSI or padding: the chunk may stop anywhere inside.
const CLI_UPLOAD_PATH_CONTINUATION_PATTERN =
  // eslint-disable-next-line no-control-regex -- PTY output: ESC (\x1b) starts the CSI sequences these paths are wrapped in
  /^(?:[a-zA-Z0-9_./-]|\x1b\[[0-9;?]*[ -/]*[@-~]|[\r\n][ \t]*|(?<![ \t\r\n])[ \t]+(?=[\r\n]))*(?:\x1b(?:\[[0-9;?]*[ -/]*)?|[ \t]+)?$/;
// eslint-disable-next-line no-control-regex -- same ESC-introduced CSI sequences as above
const CLI_UPLOAD_PATH_SEPARATOR_PATTERN = /(\x1b\[[0-9;?]*[ -/]*[@-~]|[ \t\r\n])/;
const CLI_UPLOAD_PATH_START_PATTERN = /(?=\/opt\/spaceapp\/var\/artifacts\/cli-uploads\/)|(?<!\/opt\/spaceapp\/var\/artifacts)(?=\/cli-uploads\/)/;
export const CLI_UPLOAD_PATH_HOLD_MS = 150;

function uploadPathLabel(pathText: string): string {
  if (!pathText.includes(CLI_UPLOAD_MARKER)) return " ".repeat(pathText.length);
  const fileName = pathText.replace(/['"]/g, "").split("/").pop() ?? "";
  const originalName = fileName.replace(/^upload_[A-Za-z0-9_-]{12}-/, "") || fileName;
  // "/cli-uploads/" alone is wider than the label decoration, so the label fits.
  return `[upload: ${originalName}]`.slice(0, pathText.length).padEnd(pathText.length, " ");
}

function maskUploadPathMatch(match: string): string {
  const parts = match.split(CLI_UPLOAD_PATH_SEPARATOR_PATTERN);
  let pathText = "";
  for (let index = 0; index < parts.length; index += 2) pathText += parts[index];
  // Consecutive wrapped paths form one regex match; label each path on its own.
  const label = pathText.split(CLI_UPLOAD_PATH_START_PATTERN).map(uploadPathLabel).join("");
  let offset = 0;
  return parts.map((part, index) => {
    if (index % 2 === 1) return part;
    const masked = label.slice(offset, offset + part.length);
    offset += part.length;
    return masked;
  }).join("");
}

/**
 * Hide upload paths in terminal output by overwriting their characters in
 * place, never by removing bytes. TUIs such as Claude Code redraw with
 * relative cursor moves, so a removed newline, escape sequence or cell
 * desynchronises their screen model and later frames land on the wrong rows
 * (an almost blank pane). Every control sequence, newline and whitespace byte
 * is kept and each path cell becomes exactly one ASCII cell.
 */
export function maskUploadPaths(text: string): string {
  if (!text.includes(CLI_UPLOAD_MARKER)) return text;
  return text.replace(CLI_UPLOAD_WRAPPED_PATH_PATTERN, maskUploadPathMatch);
}

/**
 * Index where `text` ends inside a possibly unfinished upload path, so only
 * that path is held until the next chunk; -1 when nothing needs holding.
 */
export function uploadPathHoldStart(text: string): number {
  for (let length = Math.min(text.length, CLI_UPLOAD_FULL_PREFIX.length - 1); length >= 8; length -= 1) {
    if (text.endsWith(CLI_UPLOAD_FULL_PREFIX.slice(0, length))) return text.length - length;
  }
  for (let length = Math.min(text.length, CLI_UPLOAD_MARKER.length - 1); length >= 5; length -= 1) {
    if (text.endsWith(CLI_UPLOAD_MARKER.slice(0, length))) return text.length - length;
  }
  const markerIndex = text.lastIndexOf(CLI_UPLOAD_MARKER);
  if (markerIndex < 0) return -1;
  const remainder = text.slice(markerIndex + CLI_UPLOAD_MARKER.length);
  if (remainder.length > CLI_UPLOAD_PATH_MAX_HOLD_CHARS) return -1;
  if (!CLI_UPLOAD_PATH_CONTINUATION_PATTERN.test(remainder)) return -1;
  let start = markerIndex;
  if (start >= CLI_UPLOAD_ARTIFACT_ROOT.length && text.slice(start - CLI_UPLOAD_ARTIFACT_ROOT.length, start) === CLI_UPLOAD_ARTIFACT_ROOT) {
    start -= CLI_UPLOAD_ARTIFACT_ROOT.length;
  }
  if (start > 0 && (text[start - 1] === "'" || text[start - 1] === '"')) start -= 1;
  return start;
}

export function splitUploadPathOutput(text: string): { visible: string; held: string } {
  const holdStart = uploadPathHoldStart(text);
  if (holdStart < 0) return { visible: maskUploadPaths(text), held: "" };
  return { visible: maskUploadPaths(text.slice(0, holdStart)), held: text.slice(holdStart) };
}

export function hiddenEchoCandidates(data: string): string[] {
  const candidates = new Set<string>();
  if (data) candidates.add(data);
  for (const token of data.split(/\s+/)) {
    if (token.length >= 8) candidates.add(token);
  }
  // A terminal reply (cursor position, focus) starts as every escape sequence does: hiding it cut the CLI's own output.
  return [...candidates].filter((candidate) => !/\p{Cc}/u.test(candidate));
}

export function consumeHiddenEcho(
  pendingHiddenEchoes: Array<{ value: string; remaining: string; expiresAtMs: number }>,
  data: string
): string {
  const active = pendingHiddenEchoes.filter((item) => item.remaining && item.expiresAtMs > Date.now());
  pendingHiddenEchoes.splice(0, pendingHiddenEchoes.length, ...active);
  let output = data;
  for (const pending of active) {
    if (!output) break;
    if (pending.value.includes("/cli-uploads/")) continue;
    const exactIndex = output.indexOf(pending.remaining);
    if (exactIndex >= 0) {
      output = `${output.slice(0, exactIndex)}${output.slice(exactIndex + pending.remaining.length)}`;
      pending.remaining = pending.value;
      continue;
    }
    if (pending.remaining.startsWith(output)) {
      pending.remaining = pending.remaining.slice(output.length) || pending.value;
      return "";
    }
    const maximum = Math.min(output.length, pending.remaining.length - 1);
    for (let length = maximum; length > 0; length -= 1) {
      if (!output.endsWith(pending.remaining.slice(0, length))) continue;
      pending.remaining = pending.remaining.slice(length) || pending.value;
      output = output.slice(0, -length);
      break;
    }
  }
  return output;
}
