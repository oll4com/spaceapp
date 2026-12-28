# Browser challenges, login and MFA handoff

- Unsolved hCaptcha or Turnstile stays pending with its tool reason and no manual CAPTCHA handoff. For reCAPTCHA, INVISIBLE_IDLE means use execute with the last checkpoint only when application submission is authorized, or submit first and inspect any opened challenge; only EXPIRED/BLOCKED uses NEEDS_USER and browser handoff. Other reCAPTCHA failures stay pending with their exact reason. When a login page, an MFA prompt or any decision only the operator can make
  appears: first make sure the live view shows that page (work only in a tab `space_browser_tabs` lists and
  `space_browser_tab_activate` it; tabs Playwright opens itself are not shown to the operator), then
  `space_browser_request_handoff {kind, reason, purpose}` (`purpose`: the job that waits, or it is refused) with a one-line reason that names the
  site, the page and what to click, then `space_job_handoff_wait {timeoutMs: 600000}`. The pane shows the operator an
  overlay with "Take control"; while the operator holds control, `space_playwright_pane` refuses
  connections.
- `space_job_handoff_wait` returns `resumed: true` only when the handoff is over (the operator gave the browser back, or it was
  cancelled or expired), never while the request still waits for them. After it, re-snapshot: the page may have moved.
  If the operator did not take over before the timeout, withdraw the request with
  `space_browser_cancel_handoff` (otherwise its card stays up for 30 minutes), then `NEEDS_USER`,
  `space_job_report {outcome: "needs_user"}` and move on.
- Space gives the browser back on its own 2 minutes after the operator's last click, key or scroll (a hover does
  not count), also during a handoff: the handoff then reads `COMPLETED`. When a browser tool or
  `space_playwright_pane` fails with `BROWSER_CONTROL_HELD` and you are not waiting on a handoff, call
  `space_browser_reclaim_control` to take it back at once once those 2 minutes have passed; on `reclaimed: false`
  wait `retryAfterSeconds`, call it again, then continue where you stopped (re-snapshot first).

**The operator's time (2026-10-20):** before a hand request (sign-in, CAPTCHA, browser handoff, needs-you), read the operator's local time from the tool's answer (`operator.localTime`, `operator.quiet`, `operator.heldUntil`); at night it waits for their morning batch on its own: keep the work ready and continue other work. By day request the handoff itself, one at a time; never ask them when (the operator's standing answer is «now, one by one», 29/10).

## reCAPTCHA notes (failure taxonomy)

| Note | Meaning | Next |
|---|---|---|
| `recaptcha EXPIRED/BLOCKED` | provider expired or blocked the challenge | `NEEDS_USER` |
| `recaptcha INVISIBLE_IDLE` | no open challenge yet | submit if already authorized, then inspect a new challenge |
| `recaptcha timeout/error` | verification remains unconfirmed | pending with exact reason; no `NEEDS_USER` |
