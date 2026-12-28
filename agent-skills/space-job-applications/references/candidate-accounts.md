# Candidate accounts and Vault-fenced pages

## Candidate accounts (Vault sign-ups)

Boards that need a candidate account (SAP SuccessFactors, Workday, amazon.jobs, IBM...) get one from the Vault: you never see
or choose the password (skill `space-vault`).

1. Look for the account first: `space_vault_list {site: "<host>"}`; an item of that site signs in with `space_vault_request_fill`.
2. Open the sign-up form with `space_browser_navigate` (a fresh page). From that navigate until the fill, use only the `space_browser`
   tools: `space_browser_page_forms` and `space_browser_masked_screenshot` to read, `space_browser_click`, `space_browser_type`,
   `space_browser_press` and `space_browser_upload_file`. No Playwright `browser_*` call (since 1/12 `browser_snapshot` and `browser_click`
   count too: they run code in the page), no helper script: each makes the page dirty, and the Vault reloads a dirty page
   before it types. A reload loses a Workday "Create Account" dialog and sends amazon.jobs back to "Verify your e-mail" (28/10).
3. Read the password rules the page states and pass them: `space_vault_generate_fill {purpose: "NEW_ACCOUNT", label, username,
   targetPaneId, policy}`. SAP SuccessFactors (`career*.successfactors.*`, `career*.sapsf.com`) caps passwords at 18:
   `policy {minLength: <the stated minimum, else 8>, maxLength: 18}`. Without stated rules, pass no policy. Every class
   (upper, lower, digit, symbol) is in every generated password already; pass `symbols` only when the page restricts them.
4. Answers:
   - `FILLED`/`SUBMITTED`: continue the sign-up (e-mail code: `space_job_mail_wait_for_code`, typed with `space_browser`,
     `space_browser_press`), then sign in with the new item when the site asks.
   - `BLOCKED FIELD_NOT_FOUND_AFTER_RELOAD` with `dirtiedBy`: that command dirtied the page (`Runtime.evaluate` or
     `Runtime.callFunctionOn`: a Playwright `browser_*` call; a `DOM.` method: a DOM change).
     Navigate to the sign-up URL again and redo the steps of point 2 without it, then fill once more. `dirtiedBy`
     `Page.addScriptToEvaluateOnNewDocument` or `UNKNOWN` latches the pane until the API restarts: park the row `NEEDS_USER`
     with that code.
   - `BLOCKED POLICY_NEEDS_HOST_RESTART`: this Browser Host does not take password rules yet; nothing was typed. Park the
     row `NEEDS_USER` with the note "Vault: <site> password rules need the Browser Host restart (item 37)"; it is retried after it.
   - `BLOCKED POLICY_UNSATISFIABLE`: the rules you passed contradict each other (or are under 8); read them again.
5. A sign-up that still fails is `NEEDS_USER` with the site, the code and `dirtiedBy` in the note, never a guess.

## Fenced pages

Where Playwright is refused (a Vault-fenced page, the operator's control) use `space_browser`: to replace a field's
text, Tab or Shift+Tab into it (that selects its text) and type (click + type appends); for a native dropdown, click
it, then `space_browser_press` ArrowDown/ArrowUp and Enter (the open list is in no screenshot and a second click closes it).
A CV, cover letter or photo on a fenced page: `space_browser_upload_file {targetPaneId, paths: [cv.path]}` (`index` when
several file inputs match), then check the file name with `space_browser_masked_screenshot`.

The Greenhouse security code on a fenced page. On a page a Vault fill
fenced (a new account), type the code, `space_browser_press` Enter (or Tab to Verify, then Enter) and check with
`space_browser_masked_screenshot`; never hand a mail code or Verify to the operator;

## Shared site sign-in memory

Before any sign-in call `space_site_signin_get {site}`. Use the stored method, SSO Google account and browser profile; the site's email can differ from the sign-in account. Read resets and codes in the record's mailbox, following its forwarding route. After **every confirmed successful sign-in**, call `space_site_signin_record {site, outcome: "SUCCESS", ...knownFields}`. After any email, password, MFA, mailbox or profile change you make, record `CHANGED` in the **same turn**; record `FAILURE` with a short reason when it fails. Omitted fields preserve facts; null clears an incorrect field. Never put a password, security answer, OTP, cookie or key value in this record: keep Vault handles only. A Vault SUBMITTED result is pending until you confirm sign-in. LOGIN/MFA handoff returns the stored method first: try it and use `triedStored: true` only after it fails.
