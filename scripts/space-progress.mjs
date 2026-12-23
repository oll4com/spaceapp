#!/usr/bin/env node
// space-progress: a pane CLI reports its progress to Nous (operator request 2026-10-17, plan clipboard:ot6-jLKOWDNC), so Nous
// knows what every pane does without reading screens. Space already records the end of every turn on its own.
//
//   space-progress <started|progress|blocked|needs-decision|needs-you|waiting|done|failed> "<one line>"
//     [--plan clipboard:<id>] [--step N] [--percent N] [--ticket q-...] [--next "..."] [--needs "..."] [--report-file <path>]
//     needs-you also takes [--options "A | B | C"] [--recommended "B"]: the operator answers from the Needs you card;
//     [--target thread:<account>:<threadId> | url:https://...] is what Go to pane opens; [--deadline <ISO time>] when it runs out; --checked "A | B" (1-8, required) is what you looked up first.
//     needs-you with no --options and no page, and blocked that needs the operator: --hands <kind> names what only they do (SIGN_IN, CODE, PERSONAL_DATA...).
//     needs-you: --asks <kind> says what it asks (ACT, QUESTION; NEWS is a toast, no card) and --evidence "VAULT | MAIL" what --checked proves; Space reads these, not the words.
//     done (Φ1.5, required): --left "a | b" what is still to do, or --left none when nothing is left.
//     needs-you (operator 12/12, required): --about "what it is and which account or project", --why "why it needs the operator", and with --options --effects "what A sets off | what B sets off".
//
// Reaches the API with the pane's bridge token (SPACE_BROWSER_COMMAND_ENDPOINT, SPACE_BROWSER_ACTION_TOKEN); the token is never printed.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { sharedServerPaneEnvironment } from "../deploy/space-harness-pane-env.mjs";
import { ASKS, EVIDENCE, HANDS } from "./lib/stated-ask.mjs";
import { refusalText } from "./space-site-signins-tools.mjs";

const tokenHeader = "x-space-cli-browser-token";
export const STATUSES = ["started", "progress", "blocked", "needs-decision", "needs-you", "waiting", "done", "failed"];
const VALUE_FLAGS = ["plan", "step", "percent", "ticket", "next", "needs", "options", "recommended", "on-page", "target", "hands", "asks", "checked", "evidence", "files", "deadline", "about", "why", "effects", "left", "inbox-left", "report-file"];

function usage(message) {
  return new Error(`${message}\nUsage: space-progress <${STATUSES.join("|")}> "<one line>" [--plan clipboard:<id>] [--step N] [--percent N] [--ticket q-...] [--next "..."] [--needs "..."] [--options "A | B"] [--recommended "B"] [--on-page "A"] [--target thread:<account>:<threadId>|url:https://...] [--hands ${HANDS.join("|")}] [--asks ${ASKS.join("|")}] [--checked "source: what it showed | ..."] [--evidence "${EVIDENCE.join(" | ")}"] [--files "artifact:<id> | ..."] [--deadline <ISO time>] [--about "what it is, which account or project"] [--why "why it needs the operator"] [--effects "what A sets off | what B sets off"] [--left "still to do | ..." | none (done, required)] [--inbox-left N (Mail Copilot done)] [--report-file <path>]`);
}

/** The report body the API takes, from the command line (the report file is read by main). */
export function parseArgs(argv) {
  const [status, summary, ...rest] = argv;
  if (!STATUSES.includes(status)) throw usage(status ? `Unknown status: ${status}` : "Missing status.");
  if (!summary?.trim() || summary.startsWith("--")) throw usage("Give a one-line summary.");
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i].replace(/^--/, "");
    if (!rest[i].startsWith("--") || !VALUE_FLAGS.includes(key)) throw usage(`Unexpected argument: ${rest[i]}`);
    if (i + 1 >= rest.length) throw usage(`--${key} needs a value.`);
    flags[key] = rest[++i];
  }
  const number = (key, min, max) => {
    if (flags[key] === undefined) return undefined;
    const value = Number(flags[key]);
    if (!Number.isInteger(value) || value < min || value > max) throw usage(`--${key} takes a whole number from ${min} to ${max}.`);
    return value;
  };
  if (flags.plan !== undefined && !/^clipboard:[A-Za-z0-9_-]{6,64}$/.test(flags.plan)) throw usage("--plan takes a plan id (clipboard:...).");
  if (flags.ticket !== undefined && !/^q-[A-Za-z0-9_-]{4,80}$/.test(flags.ticket)) throw usage("--ticket takes a merge-queue ticket id (q-...).");
  const options = flags.options?.split("|").map((option) => option.trim()).filter(Boolean);
  if (options && (options.length > 6 || options.some((option) => option.length > 80))) throw usage("--options takes up to 6 answers of at most 80 characters, separated by |.");
  const recommended = flags.recommended?.trim();
  if (recommended && !options?.includes(recommended)) throw usage("--recommended must be one of --options.");
  // Φ5: the options the operator does on --target's page; picking one opens it too.
  const onPage = flags["on-page"]?.split("|").map((option) => option.trim()).filter(Boolean);
  if (onPage && (!onPage.length || onPage.some((option) => !options?.includes(option)))) throw usage("--on-page takes some of --options, separated by |.");
  // R20-asks-3: a question with options names the answer you expect, so the operator's answer can be scored.
  if (options?.length && !recommended) throw usage("--options needs --recommended (one of them): every question carries a prediction.");
  // Go to pane opens what the operator must act on: the mail thread, the page (the server checks the same shape).
  const target = flags.target?.trim();
  if (target && !/^(?:browser|activity|setup|[a-z][a-z-]*:\S+)$/.test(target)) throw usage("--target takes what Go to pane opens: thread:<account>:<threadId>, url:https://..., tab:<tabId>.");
  const hands = flags.hands?.trim();
  if (hands && !HANDS.includes(hands)) throw usage(`--hands takes one of ${HANDS.join(", ")}.`);
  const asks = flags.asks?.trim();
  if (asks && !ASKS.includes(asks)) throw usage(`--asks takes one of ${ASKS.join(", ")}.`);
  const evidence = flags.evidence?.split("|").map((item) => item.trim()).filter(Boolean);
  if (evidence?.some((item) => !EVIDENCE.includes(item))) throw usage(`--evidence takes some of ${EVIDENCE.join(", ")}, separated by |.`);
  // Ask last (goal ee5a573e, plan clipboard:7L5KyWp3kQsP step 4): an ask names what was checked first, like Nous's cards.
  const checked = flags.checked?.split("|").map((item) => item.trim()).filter(Boolean);
  if (checked && (checked.length > 8 || checked.some((item) => item.length < 3 || item.length > 200))) throw usage("--checked takes 1-8 items of 3-200 characters, separated by |.");
  if (status === "needs-you" && !/^(?:none|nothing|-)$/i.test(flags.needs?.trim() ?? "") && !checked?.length)
    throw usage("needs-you needs --checked \"source: what it showed | ...\": find it yourself first (Space Memory, your copilot's memory, the Vault, mail, files, the web).");
  // nous_msg:0cb8d563: the Agent Files a needs-you is about, shown on the card as chips that open them.
  const files = flags.files?.split("|").map((item) => item.trim()).filter(Boolean);
  if (files?.some((id) => !/^artifact:[A-Za-z0-9_-]{6,80}$/.test(id))) throw usage("--files takes Agent File ids (artifact:<id>), separated by |.");
  // Operator 7/12: when the ask runs out; under 12 h the card reads URGENT. An ISO time with its offset, as the server checks.
  const deadline = flags.deadline?.trim();
  if (deadline && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(deadline) || Number.isNaN(Date.parse(deadline))))
    throw usage("--deadline takes an ISO time with its offset (2026-12-07T13:48:00Z or 2026-12-07T20:48:00+07:00).");
  // Operator 12/12 (stage 6): what each option sets off, in the options' order; the server refuses a needs-you without about, why or these and names the field.
  const effects = flags.effects?.split("|").map((item) => item.trim()).filter(Boolean);
  // Φ1.5 (operator 19/12): a done names what it leaves; "none" is the command's word for nothing left, as for --needs.
  const left = flags.left === undefined ? undefined : flags.left.trim() === "none" ? [] : flags.left.split("|").map((item) => item.trim()).filter(Boolean);
  // Technical: the summary is the pane board's one line (300); a longer one keeps its start with "…" and leads the report whole.
  const line = summary.replace(/\s+/g, " ").trim();
  const body = { status, summary: line.length > 300 ? `${line.slice(0, 299)}…` : line };
  if (line.length > 300) body.report = summary.trim();
  for (const [key, value] of Object.entries({ plan: flags.plan, step: number("step", 1, 500), percent: number("percent", 0, 100), ticket: flags.ticket,
    next: flags.next?.trim(), needs: flags.needs?.trim(), options: options?.length ? options : undefined, recommended, onPage, target, hands, asks, checked: checked?.length ? checked : undefined, evidence: evidence?.length ? evidence : undefined, files: files?.length ? files : undefined, deadline,
    about: flags.about?.trim(), why: flags.why?.trim(), effects: effects?.length ? effects : undefined, left, inboxLeft: number("inbox-left", 0, Number.MAX_SAFE_INTEGER) })) if (value !== undefined && value !== "") body[key] = value;
  if (status === "done" && left === undefined) throw usage("done needs --left \"what is still to do | ...\", or --left none when nothing is left.");
  if (status !== "done" && left !== undefined) throw usage("--left goes only with done.");
  if (status !== "done" && body.inboxLeft !== undefined) throw usage("--inbox-left goes only with done.");
  return { body, reportFile: flags["report-file"] };
}

/** The MCP tool (server space_progress, scripts/space-progress-mcp.mjs; space_browser still accepts it unlisted). */
export const progressReportTool = {
  name: "space_progress_report",
  description: "Report this pane's progress to Nous, the mind that coordinates every pane: at task start, after each finished plan step (step with percent 100: a lower or missing percent leaves the step open), when blocked or needing a decision (give the options and your recommendation in needs), when you submit a merge-queue ticket, and when done or failed (what, tests, ticket, next); done needs left, what is still to do ([] when nothing is). done is refused while the report leaves decisions or answers to the operator: report needs-you for them and keep the plan open. needs-you only when the operator themselves must act or answer in this pane: needs is then the ONE question they answer from their Needs you card, with options (the answers to pick from), recommended (one of them) and target (the mail thread or page Go to pane opens; hands work on a site: open that page in your browser, fill every field you can and leave only theirs, operator 7/12); their answer (a one-time code too) comes back as this pane's next prompt, so end your turn after the report and never wait or poll with timers (a decision Nous can make is needs-decision). needs-you also needs checked: 1-8 items, each a source you looked at first (Space Memory, your copilot's memory, the Vault, mail, files, the web) and what it showed; ask only what none of them holds. One line in summary; the full report in report. For needs-you, report says why you ask (what it unblocks, any deadline) and the link, never steps for the operator (do them yourself) and never a time of day; needs-you only for a CAPTCHA the internal solver tried on that page and could not pass, or data you cannot get (a card at its field; anything else after the Vault, mail and Space Memory lack it), and never again for what the operator already answered (operator rule 13/11); a needs-you card also says what it is about and which account or project (about), why it needs the operator and not you or Nous (why) and, with options, what each one sets off (effects, one per option), or it is refused (operator 12/12); write summary, needs, options, about, why, effects and report in the operator's language (the last line of your AGENTS.md names it). Space records the end of every turn on its own.",
  inputSchema: {
    type: "object",
    properties: {
      status: { type: "string", enum: STATUSES },
      summary: { type: "string", minLength: 1, maxLength: 300 },
      plan: { type: "string", pattern: "^clipboard:[A-Za-z0-9_-]{6,64}$" },
      step: { type: "integer", minimum: 1, maximum: 500 },
      percent: { type: "integer", minimum: 0, maximum: 100 },
      ticket: { type: "string", pattern: "^q-[A-Za-z0-9_-]{4,80}$" },
      next: { type: "string" },
      needs: { type: "string" },
      options: { type: "array", items: { type: "string", minLength: 1, maxLength: 80 }, minItems: 1, maxItems: 6 },
      recommended: { type: "string", maxLength: 80 },
      onPage: { type: "array", items: { type: "string", minLength: 1, maxLength: 80 }, minItems: 1, maxItems: 6, description: "needs-you with a page as target: the options, word for word, that the operator does on that page; picking one also opens it. Any other answer stays on the card." },
      target: { type: "string", maxLength: 500, pattern: "^(?:browser|activity|setup|[a-z][a-z-]*:\\S+)$", description: "needs-you: what Go to pane opens: thread:<gmail account>:<threadId>, url:https://... (a page in this pane's browser), tab:<tabId>." },
      hands: { type: "string", enum: HANDS, description: "needs-you with no options and no page (required), and blocked that only the operator can end: what only their hands do here. SIGN_IN, CAPTCHA, PAYMENT and IDENTITY also need target, the page they act on." },
      asks: { type: "string", enum: ASKS, description: "needs-you: what it asks: ACT (the one act only the operator can do), QUESTION (a choice or a value), SEND_DRAFT, APP_VERSION. NEWS (status, FYI) is a toast, no card. FORM_CLICKS, STEPS, SCHEDULE (when they are free), READINESS (are they ready, will they) and DONE_CHECK (did they) are refused." },
      evidence: { type: "array", items: { type: "string", enum: EVIDENCE }, description: "needs-you: what the checked lines prove: VAULT, MAIL, MEMORY (searched there), PORTAL (tried the site that issues the document), FORM_FILLED (only the bot check is left), SOLVER_FAILED, SITE_BLOCKED (the site blocks this server), VPN_TRIED, AT_COMPUTER, CHANGED (since their last answer), FLOW_PASSES." },
      report: { type: "string" },
      checked: { type: "array", items: { type: "string", minLength: 3, maxLength: 200 }, minItems: 1, maxItems: 8, description: "needs-you, and blocked with hands, target or a link in needs (required): what you looked up before asking, each a source and what it showed." },
      files: { type: "array", items: { type: "string", pattern: "^artifact:[A-Za-z0-9_-]{6,80}$" }, minItems: 1, description: "needs-you: the Agent Files the ask is about (artifact:<id>); the card shows each as a chip that opens it." },
      deadline: { type: "string", format: "date-time", description: "needs-you: when the ask runs out (ISO time with offset); the card counts down and reads URGENT under 12 h." },
      about: { type: "string", minLength: 10, maxLength: 200, description: "needs-you (required): what this is and which account or project, in one line for an operator who has never heard of it." },
      why: { type: "string", minLength: 10, maxLength: 300, description: "needs-you (required): why this needs the operator and not you or Nous." },
      effects: { type: "array", items: { type: "string", minLength: 3, maxLength: 300 }, minItems: 1, maxItems: 12, description: "needs-you with options (required): what each option sets off, one per option in the same order." },
      left: { type: "array", items: { type: "string", minLength: 1 }, description: "done (required): what is still to do, one item each (findings, errors, a next step); [] when nothing is left. Nous sends a non-empty left back to you; only [] lets your pane be saved and closed." },
      inboxLeft: { type: "integer", minimum: 0, description: "done of a Mail Copilot (required there): the INBOX threads left for the operator, Gmail's total from your run's report line; a different count is refused." }
    },
    required: ["status", "summary"],
    additionalProperties: false
  }
};

/** The pane's bridge: the URL of an /api/cli path and the pane's token (space-test-resource shares it). */
export function endpoint(env, path = "/api/cli/progress") {
  // A Harness or shared-OpenCode agent has no pane session in its environment: its harness or OpenCode session names the pane's tokens.
  if (!env.SPACE_BROWSER_ACTION_TOKEN) env = { ...env, ...sharedServerPaneEnvironment(env) };
  const base = (env.SPACE_BROWSER_COMMAND_ENDPOINT || "").match(/^(https?:\/\/[^/?#]+(?:\/[^?#]*?)?)\/api\/cli\/browser\/commands\/?$/)?.[1];
  if (!base || !env.SPACE_BROWSER_ACTION_TOKEN) throw new Error("space-progress runs inside a Space CLI pane (SPACE_BROWSER_COMMAND_ENDPOINT, SPACE_BROWSER_ACTION_TOKEN).");
  return { url: `${base}${path}`, token: env.SPACE_BROWSER_ACTION_TOKEN };
}

export async function main(argv, env = process.env) {
  const { body, reportFile } = parseArgs(argv);
  if (reportFile) {
    const text = (await readFile(reportFile, "utf8")).trim();
    if (text) body.report = body.report ? `${body.report}\n\n${text}` : text;
  }
  const payload = await postProgress(body, env);
  // Stage 10 live proof: a pane that withdrew its ask could not tell its card had closed.
  const withdrawn = body.status === "needs-you" && /^(?:none|nothing|-)$/i.test(body.needs?.trim() ?? "");
  // Operator 22/12: a request's % in his Inbox comes from these reports; 4 of 5 progress reports named none.
  const unmeasured = (body.status === "started" || body.status === "progress") && !body.plan && body.percent === undefined;
  // 23/12: a done at 40%, or with items left, closed its plan step; pane-report-routes.ts leaves it open now, and the pane must know.
  const stepOpen = body.status === "done" && body.plan && body.step !== undefined && (body.left?.length > 0 || (body.percent ?? 100) < 100);
  return `${payload.notDelivered ? `Saved ${body.status} (${payload.id}). ${payload.notDelivered}` : `Reported ${body.status} to Nous (${payload.id}).`}${unmeasured ? " Add --percent N (how much of the whole task is done): the operator's request shows it." : ""}${withdrawn ? " This pane's open Needs you card, if it had one, is closed: it no longer waits for the operator." : ""}${stepOpen ? ` This report did not close step ${body.step}: ${body.left?.length ? "--left" : `--percent ${body.percent}`} says it is not finished. Is what is left a check on a later date? Add its task (space-task add --plan ${body.plan} --at <time> ...): the plan then names that task and stays open until it runs. If the step itself is finished, report it again with --left none.` : ""}`;
}

/** POST one report (the API validates it) with the pane's bridge token; answers the API's JSON. */
export async function postProgress(body, env = process.env, path = undefined) {
  const { url, token } = endpoint(env, path);
  const response = await fetch(url, { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    headers: { "content-type": "application/json", [tokenHeader]: token } });
  const payload = await response.json().catch(() => null);
  // 14/11: a done whose words leave work to the operator showed only "Invalid request data."; name the field and why.
  if (!response.ok) throw new Error(refusalText(payload, `Space answered HTTP ${response.status}.`));
  return payload;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main(process.argv.slice(2)).then((out) => console.log(out), (error) => { console.error(error.message.replace(/(token)\s*[:=]\s*\S+/gi, "$1=[REDACTED]")); process.exit(1); });
}
