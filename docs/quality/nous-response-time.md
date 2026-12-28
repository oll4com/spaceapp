# Nous response time to operator messages

Project `engproj:i7m0g0RAW7PC` (Score lever "Response time", −196 on 7/12). Measured 2026-12-07 ~17:00 UTC, read-only
(`space-admin-action.mjs db-query`) over `nous_messages` and `nous_turn_facts`.

## What the lever counts

`score.ts`: −2 per first answer over 2 min (−2 more past 20 min), −2 per Done over 6 h (−4 more past 24 h).
On 7/12 the tile was −192: −166 from earlier days, almost all **Dones over 6 h** (3/12: 27 of 46, −102); first answers
went over 2 min only on 7/12 (6 messages). Slow Dones are a separate lever from this project's first-answer latency.

## First answer, last 3 days (operator turns)

| Measure | Value |
|---|---|
| Wait before the operator turn starts | p50 0 s (it runs beside background turns); 107 of 166 started at once, 55 were carried into a running operator turn |
| First tool step of the model | p50 ~10 s after the turn starts |
| First answer, all ANSWER rows | p50 20 s, p90 65 s — **misleading**: 77 of 183 were the canned «Το είδα, το δουλεύω» ack (removed 6/12 ~15:37) |
| First real answer (no ack), since 4/12 | n=203, **p50 48 s, p90 72 s**; median 4 tool calls before it; 29 answered with no tool |
| First real answer, since the ack removal (6/12 15:40) | n=62, **p50 49.5 s, p90 70 s**; median 5 tool calls before it |

## Causes

1. **Provider outage (all >2 min cases but one, 7/12 08:38–10:00 UTC).** Claude via OpenCode: Space Gateway 400 "API usage
   limits until 2027-01-01"; Claude Code: 429, no active subscription account; the Gemini fallback answered 503. 23 operator
   turns failed in 3–5 s each; Claude Code came back at 10:00 and the next retry answered. Not code in this project's area:
   routing order and quota are operator decisions and the model stays Claude Opus.
2. **One 107 s model step** (7/12 05:46, 124 s): no tool answer in between, so no reminder can reach it.
3. **Reads before `space_reply_now` (every turn: the median).** The model reads 4–5 tools first; the "operator has waited"
   reminder only started at 30 s (`NOUS_REPLY_NUDGE_MS`), together with the hold-once, so most first answers came one step
   after 30 s: p50 ~49 s.
- Waiting behind background turns: none measurable (operator turns run in their own slot).
- `reply_now` refusals: the 30 s hold-once fires on purpose; kept.

## Fix (cause 3)

`service.ts`: the reminder appended to tool answers starts at `NOUS_REPLY_REMIND_MS` = 5 s instead of 30 s. The hold-once at
30 s (`NOUS_REPLY_NUDGE_MS`) and every send guard stay as they were.

Replay estimate (first tool answer past the threshold + median 3.3 s step to `space_reply_now`), turns since 6/12 15:40:
p50 49.5 s → ~13 s, p90 70 s → ~32 s. Measure again with the same queries after a few days on dev/stable.

## 22/12: one ToolSearch round before every first answer (plan clipboard:y53qIzTT8fWv step 9)

62 operator turns, stable 20-22/12, Claude Code session times: every one opened with a `ToolSearch` round (p50 5.1 s, p90 13.1 s), 57 had to load
`space_reply_now` itself that way; p50 4 model rounds to the first answer. `mcp.ts` now marks that one tool `anthropic/alwaysLoad` on OPERATOR
turns (lanes, INBOX and DECISION lists unchanged). Checked on Claude Code 2.1.355 with a fake MCP server: with the mark the reply is the first call.
Not measured yet: whether Nous answers before its reads; compare the same split on stable after a promote.

### The step after the first is the wait

67 answered operator turns, stable 20-22/12 (step log):

| | p50 | p90 |
|---|---|---|
| Turn start to prompt | 0.7 s | |
| To the chosen route | 1.6 s | 3.2 s |
| First tool call | 10.6 s | 26.4 s |
| The model step after the first calls (compaction, 120k window) | 28 s | 46.8 s |
| First answer | 37.1 s | 90.6 s |

Queue and model choice cost next to nothing. A reply in the first step came at 10.7 s p50 (13 turns); after reads at 41.4 s (34 turns), and with
the final message only at 56.9 s (16 turns). `TURN_PROMPT.OPERATOR` now asks for `space_reply_now` in the first step, beside the reads.

Replay of real prompts (Opus 5.5 high, tools that do nothing, 120k window, `space_reply_now` preloaded in both): old wording 5 prompts, p50 55.9 s;
new wording 8 prompts, 6 answered in the first step at 7.8-11.8 s, 2 at 69-71 s (turns with no listed operator message).
Not measured on stable: compare the same split after a promote. Open: a 200k window needs the operator's approval (decision 3c4a8346).
