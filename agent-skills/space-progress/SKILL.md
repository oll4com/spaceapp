---
name: space-progress
description: "Report this pane's progress to Nous: task start, each plan step, blocked or a decision, needs-you, merge-queue ticket, done or failed. Every Space CLI pane on a task; not Chat or Dot."
metadata:
  category: CORE_POLICY
---

# Space progress reports (to Nous)

Nous coordinates every pane for the operator. Space already records the end of every turn on its own (the turn's last
answer). Your reports add what only you know: where you are in the task and what you need.

## When to report

- `started`: you begin a task or plan (name it; `--plan` and `--step` when there is one).
- `progress`: a plan step moved (`--step N --percent N`; only `--percent 100` or `done` closes the step), or you submitted a merge-queue ticket (`--ticket`). Without a plan give `--percent` too: the operator's request shows it.
- `blocked` / `needs-decision`: you cannot go on without someone. Put the options and your recommendation in `--needs`.
- `needs-you`: only the operator themselves can do or answer this (a choice only they can make, a check of your result before you
  go on, something outside the computer). Space brings them to this pane (Needs you, operator request 2026-10-24) and tells
  Nous. Their Needs you card asks ONE question (operator request 2026-10-27): put it in `--needs`, the answers to pick from in
  `--options "A | B | C"` (at most 6) and your pick in `--recommended` (required with options). Ask last: first look it up yourself (Space
  Memory, your copilot's memory, the Vault, mail, files, the web) and name what you checked in `--checked "source: what it showed | ..."`
  (1-8 items, required; the card shows them under "Checked first"). The card also says what it is about and which account or project
  (`--about`), why it needs the operator and not you or Nous (`--why`) and, with options, what each one sets off (`--effects "A | B"`, one
  per option): without them the report is refused (operator 12/12). With neither options nor a page (`--target`), `--hands <kind>` names what
  only they do (CODE, PERSONAL_DATA, DEVICE_APPROVAL, ...); SIGN_IN, CAPTCHA, PAYMENT and IDENTITY always go with their page. With a page and
  options, `--on-page "A"` names the options they do on that page: picking one also opens it, any other stays on the card. `blocked` with
  `--hands` raises the same card. Say what it asks
  with `--asks` (ACT, QUESTION; NEWS is a toast, no card) and what `--checked` proves with `--evidence "VAULT | MAIL"`: Space reads these, not the words. Their answer comes back as your next prompt
  ("Operator's answer to your needs-you (...): ..."), a one-time code too: so end your turn right after the report and never wait
  or poll with timers (15/11: a turn polling for a Braintrust code never ended, and its 3 codes never arrived). The card stays while
  you report other work; it ends with their answer, a `done` or `failed` report that names the ask, or `needs-you "..." --needs none`
  when it no longer needs them; closing the pane does not end it.
  For a decision Nous can make, use `needs-decision`.
- `waiting`: you wait for something that will happen on its own (a deploy, a ticket, a date). Only your own trigger task (`space-task trigger`) can go on with the work: `--next <task:id>`, the id alone; the pane then closes and the task reopens it.
- `done` / `failed`: the task ended. One line in the summary; the full report (what changed, tests, ticket, next,
  what is still needed) in `--report-file`. A task that leaves decisions or answers to the operator is not done: report
  `needs-you` for them with `--plan` and keep the plan under 100 %; Space refuses a `done` whose report says so.
  `done` needs `--left "a | b"`: what is still to do (findings, errors, a next step), one item each, or `--left none` when
  nothing is left; Space refuses a `done` without it. Nous sends a non-empty left back to you as work; only `--left none`
  lets your pane be saved to memory and closed (plan Φ1.5, operator 19/12).

Do not report every small action: at most a few reports per step (30 an hour per pane).

## How

```bash
node /opt/spaceapp/scripts/space-progress.mjs started "Pane reports slice 2: bridge route and script" --plan clipboard:<id> --step 2
node /opt/spaceapp/scripts/space-progress.mjs progress "Submitted slice 2" --plan clipboard:<id> --step 2 --percent 40 --ticket q-<ticket>
node /opt/spaceapp/scripts/space-progress.mjs needs-decision "Which VPN route for the browser?" --needs "Greece or Indonesia; I recommend Greece (lower latency)"
node /opt/spaceapp/scripts/space-progress.mjs needs-you "The invoice is rendered" --needs "Send the invoice to Acme as it is?" --options "Send it | Change it first" --recommended "Send it" --about "Acme invoice 114 for March hosting, billed to the company account" --why "A send to a client goes out in your name" --effects "I send it to Acme today | I wait for your changes" --checked "Mail Copilot memory: no rule for Acme invoices | mail: Acme never answered an invoice before"
node /opt/spaceapp/scripts/space-progress.mjs done "Slice 2 deployed on dev, tests green" --left none --report-file /var/lib/spaceapp-user/agent-workspace/reports/<task>/report.md
```

The same report is the MCP tool `space_progress_report` on the `space_progress` server (`space_browser` still accepts it)
(`status`, `summary`, `plan`, `step`, `percent`, `ticket`, `next`, `needs`, `options`, `recommended`, `onPage`, `checked`, `about`, `why`, `effects`, `left`, `report`).

## Rules

- The summary is one line (at most 300 characters); the report at most 8 KB. Never put a password, token, cookie or
  other secret in a report: reports are stored and shown to Nous (Space redacts what looks like one).
- A report replaces Nous's "tell me what you did" questions: write it so Nous can act on it without reading your screen.
- Plan progress in the operator's clipboard stays recorded as before (`space-admin-action plan-progress`). The plan map (what the operator
  and Nous see as one picture of every plan) goes the same way: `node /opt/spaceapp/scripts/space-admin-action.mjs plan-progress <plan id>
  '{"dependsOn":["clipboard:<other plan>"],"dueAt":"2026-10-30T09:00:00.000Z","waitsOn":{"kind":"THIRD_PARTY","what":"the hosting company's mail server fix"}}'`
  (kinds OPERATOR, DATE, PROMOTE, THIRD_PARTY, NOUS, SERVER; a wait on another plan is `dependsOn`; `null` clears `dueAt`/`waitsOn`).
