import { execFile } from "../safe-child-process.js";
import { promisify } from "node:util";
import type { MailSender } from "@space/contracts";
import { childProcessEnv } from "../child-process-env.js";

/**
 * Operator 13/12: public-host's (Hestia) campaign signals are a server job of Mail Campaigns, not a pane task (were task:_Q4daX-78-rt and
 * task:M_omYacyxNFD). The API reaches public-host only through one key whose authorized_keys line forces deploy/vm_lab_f/space-mail-signals.sh.
 */
export const MAIL_VM_HOST = "root@192.0.2.110";
/** The catch-all: replies and bounces to oll4.com / spaceapp.dev senders land here (Cloudflare routing -> work). */
export const MAIL_VM_CATCH_ALL = "/home/oll4com/mail/oll4.com/work";
const MAILDIR = /^\/home\/(\*|[a-z0-9]+)\/mail\/[a-z0-9.-]+\/[a-z0-9._-]+$/;

export interface MailVmRead { messages: Buffer[]; tokens: Map<string, string[]> }
export interface MailVmSignals { read(days: number, maildirs: string[]): Promise<MailVmRead>; ack(): Promise<void> }

/** The catch-all and each SMTP sender's own Hestia mailbox (its Return-Path: the signed-in user of the same domain, else the address). */
export function mailVmMaildirs(senders: MailSender[]): string[] {
  return [...new Set([MAIL_VM_CATCH_ALL, ...senders.flatMap((sender) => {
    if (sender.config.route !== "SMTP") return [];
    const user = (sender.config.username.endsWith(`@${sender.domain}`) ? sender.config.username : sender.address).split("@")[0];
    return [`/home/*/mail/${sender.domain}/${user}`];
  }).filter((maildir) => MAILDIR.test(maildir))])];
}

/** "M <base64 message>" and "U <domain> <token>" lines of the public-host script. */
export function parseMailVm(output: string): MailVmRead {
  const read: MailVmRead = { messages: [], tokens: new Map() };
  for (const line of output.split("\n")) {
    if (line.startsWith("M ")) read.messages.push(Buffer.from(line.slice(2), "base64"));
    const token = /^U ([a-z0-9.-]+) ([A-Za-z0-9_.-]{10,600})$/.exec(line);
    if (token) read.tokens.set(token[1]!, [...(read.tokens.get(token[1]!) ?? []), token[2]!]);
  }
  return read;
}

export function mailVmSignals(keyFile: string, run = promisify(execFile)): MailVmSignals {
  const ssh = (command: string) => run("ssh", ["-i", keyFile, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=yes",
    "-o", `UserKnownHostsFile=${keyFile}.known_hosts`, "-o", "ConnectTimeout=15", MAIL_VM_HOST, command],
  // Technical: the find of a 7-day first pass returns a few MB of base64; 200 MB is the bound, `space-mail-lab.mjs signals` reads more.
  { env: childProcessEnv(), encoding: "utf8", timeout: 120_000, maxBuffer: 200 * 1024 * 1024 });
  return {
    read: async (days, maildirs) => parseMailVm((await ssh(["read", String(days), ...maildirs].join(" "))).stdout),
    ack: async () => { await ssh("ack"); }
  };
}
