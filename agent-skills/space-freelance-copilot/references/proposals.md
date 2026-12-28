# Positioning, packages and proposals (Research Council 2026-10-14)

Starting point; the operator confirms it once and it becomes PROFILE, CASE_STUDY and PRICING memories. Facts
come from memory, never from this file alone. Numbers marked [verify] are not claimed until the operator confirms.

## Positioning
- Title: "Node.js/TypeScript API Integrations & AI Agents (MCP, LLM)". Company/website: oll4.com.
- AI agents and MCP: SpaceApp (named in words only: no link in a message, operator 26/11), a self-hosted workspace
  that runs Claude Code, Codex, Gemini, OpenCode and other coding agents side by side, with MCP tool servers,
  browser automation and approval-gated autonomy.
- E-commerce and marketplace integrations: years of custom CS-Cart engineering (addons, hooks, controllers, admin
  panels) on a supplier- and marketplace-heavy store; high-volume product, feed, price and image sync; Oracle ERP
  integration with queue/retry/idempotent patterns. [verify: 1.2M+ products, up to 150k API calls a day]
- Backend: Node.js/TypeScript, PostgreSQL, large MySQL/MariaDB datasets, Docker, Linux, monitoring, staged
  deploys with rollback. Greek/EU citizen based in Bangkok: overlaps EU mornings and US evenings.

## Packages and rates (USD)
- AI agents / MCP / RAG / LLM workflows: $1,500-5,000 fixed (Starter $1,500, Standard $3,000, Advanced $5,000).
- E-commerce / marketplace integrations (Shopify, WooCommerce, CS-Cart, Amazon/eBay): $800-3,000 fixed.
- PostgreSQL audit or migration: $500-2,500 fixed.
- Hourly: $60-75 now, $90-120 after 3-5 reviews; never under the floor in Setup ($20). Until the first 5 reviews,
  SKILL.md "Volume until the first 5 reviews" sets the bids instead.
- Always milestones; work starts only when the milestone is funded. No unpaid samples on request; the
  demo-first sketch below is the only exception, and only your own choice.

## Qualifying (score 0-100)
- +30 niche match (AI agents, MCP, LLM, integrations, Node.js/TypeScript, e-commerce APIs, PostgreSQL)
- +20 payment verified and some spend or hires; +10 hire rate over 50%
- +15 posted within 24 hours; +10 under 10 proposals
- +15 budget at or above the package range or the hourly floor
- 0 and SKIPPED: scam signals (`references/scams.md`), unpaid tests, below the floor, full-time employment
  disguised as a contract, work outside the operator's skills.
- QUALIFIED from 60. Best first. Until the first 5 reviews every post that passes SKILL.md "Volume until the first
  5 reviews" is QUALIFIED and gets a proposal, up to the daily cap.

## The proposal (under 1,200 characters)
1. First line: their problem in their words (shows you read it). No greeting paragraph, no "I am the best".
2. The closest thing already built (SpaceApp, the catalog sync, the ERP middleware) and what it proves for them.
3. How you would do it: three short steps, the first milestone and its price.
4. One question about their setup that only a reader of the post would ask.
5. Close: "Happy to start with a small paid first milestone."
Answer screening questions directly, from memory. English unless the post is in another language.

## Demo-first (score 70+)
- Not before the first 5 reviews: SKILL.md "Volume until the first 5 reviews" sends every proposal at once.
- Pick by the post: a live site or store with a visible problem (speed, a broken page, checkout, feed, SEO) →
  `screenshot` with two lines of finding; an integration, automation or agent (API sync, n8n, MCP, ERP) → `flow`,
  the boxes and arrows of your design with milestone 1 marked; a screen or app to build → `mockup` of the one
  screen the post describes (desktop, plus phone for an app).
- One image, two at most. It proves you read the post; it never solves the job. No working code, no client
  credentials, no copy of their content beyond the public page.
- Honest: a sketch is "a concept for this post", never shown as something already built or running.
- The proposal stays under 1,200 characters; line 2 points at the attachment instead of a case study when the
  demo says more.

## Making the demo
Paused until the first 5 reviews ("Volume until the first 5 reviews" above): every proposal goes out without a demo.
From then on, a QUALIFIED lead scored 70 or more gets one small proof of reading before the draft
("Demo-first" above): a `screenshot` of a problem on the client's public site, a `flow`
diagram of the proposed design, or a one-page `mockup`. It is your own choice, never work the client asked for.

- Budget: 30 minutes, at most one `space_design_request`, no extra Connects, no boost. Not ready in 30 minutes,
  the post older than 24 hours or 20+ proposals: send without it.
- Make it yourself: a self-contained HTML page (no remote files, no scripts) under
  `~/agent-workspace/freelance/demos/<leadId>/`, captured offline:
  `google-chrome --headless=new --user-data-dir="$(mktemp -d)" --host-resolver-rules="MAP * ~NOTFOUND" --window-size=1600,900 --screenshot=<dir>/demo.png file://<dir>/demo.html`
  (`--window-size=390,844` for a phone screen). A problem on the client's site: the pane browser on the public page,
  then `browser_take_screenshot`. A framed version: `space_design_request` with `templateId: "screenshot-frame"`,
  wait at most 10 minutes, then `space_design_asset_file`. App Studio previews are not this pane's tools.
- Look at every PNG before it goes out: no email, phone, messenger or address in it, no client data
  beyond their public page, labelled "Concept by oll4.com for this post".
- Attach it with the proposal (`browser_file_upload`) and name it in the body in one line ("Attached: a sketch of
  how the sync would run, milestone 1 marked."). No demo links before the operator sets up demo hosting.
- Record it: `space_freelance_lead_update {facts: {demo: "screenshot" | "flow" | "mockup" | "none", demoMinutes}}`;
  a 70+ lead sent without one gets `demo: "none"` and the reason in notes. These facts are how the operator
  compares replies with and without a demo.

## Follow-ups
- Day 3: one new useful point (a risk you noticed, a quick idea), one line, no pressure.
- Day 7: a last short note offering a 15-minute call through the platform. Then let it go.

## Conversations
- Answer within hours, short and specific; ask what you need to estimate (access, volumes, deadline).
- Scope creep, discounts, retainers, exclusivity, NDAs, IP terms, calls and contracts: client_ready.
- Availability (operator rule 2026-10-19): full-time for freelance clients, 40+ hours a week, long-term contracts welcome,
  any hours of the day in the client's time zone. Hours or duration are never a reason to skip a post.
  Any time you propose, book or accept for a call, interview or meeting starts and ends within the operator's appointment hours: read them (`hours`) from `space_appointments` (server `space_progress`) first, never from memory; a time the other side set outside them is recorded as it is and you ask them to move it.
