import type { PgClientLike } from "./space-store.js";

/** The copilot rails whose operator answers Nous's daily review counts (goal 7365014c-b): table and the event types that are an answer. */
export const RAIL_DECISION_SOURCES = [
  { table: "mail_copilot_events", label: "Mail Copilot", types: ["REVIEW_DECIDED", "RULE_DECIDED", "ANSWERED"] },
  { table: "marketing_copilot_events", label: "Marketing Copilot", types: ["REVIEW_DECIDED", "RULE_DECIDED", "CAMPAIGN_DECIDED", "ANSWERED"] },
  { table: "freelance_copilot_events", label: "Freelance Copilot", types: ["REVIEW_DECIDED", "RULE_DECIDED", "LEAD_DECIDED", "ANSWERED"] },
  { table: "job_apply_events", label: "Job Copilot", types: ["REVIEW_DECIDED", "ANSWERED"] },
  { table: "security_copilot_events", label: "Security Copilot", types: ["REVIEWED", "ANSWERED"] }
] as const;

/** Who ran a rail decision when not the rail itself (event payload `by`): "nous" its decision or answer, "card" the operator's needs-you card
 * (already its own NEEDS_YOU ledger row), "space" Space answering a needs-you card by a standing rule, or a pane's mail sent with no approval asked (no operator answer). */
export type RailAnswerBy = "nous" | "card" | "space";

/** Who gave a rail answer, from typed fields only: `by`, else for a question its `answeredBy` (none before 17/10, so unknown); any other rail event without `by` is the operator's click there
 * (every decide call outside the rail's own routes passes `by`; a copilot's own close carries decision "superseded"). */
const RAIL_CLICK = "payload->>'by' IS NULL AND (type <> 'ANSWERED' OR payload->>'answeredBy' IN ('USER', 'OPERATOR'))";
const RAIL_ACTOR = `CASE WHEN payload->>'by' = 'nous' OR (type = 'ANSWERED' AND payload->>'answeredBy' = 'NOUS') THEN 'Nous'
      WHEN payload->>'by' = 'space' THEN 'Space'
      WHEN payload->>'by' = 'card' OR (${RAIL_CLICK}) THEN 'operator'
      ELSE 'unknown' END`;

export interface RailDecisionCount { source: string; type: string; decision: string; count: number }

/**
 * The answers in every rail since `since`: per source, event type and the operator's decision (approve, edit, reject, ...; a question's answer reads
 * "answered"), or who else gave it ("Nous", "Space", "unknown"); plus needs-you cards (source "Needs you", type the card's source): "answered" by the
 * operator, "Space" by a standing rule (`answer.by`), "Go now" for a visit (`answer.visit`; before 22/12 a card not ACKED, since every other answer acks its card).
 */
export async function countRailDecisions(client: PgClientLike, owner: string, since: string): Promise<RailDecisionCount[]> {
  const rails = RAIL_DECISION_SOURCES.map(({ table, label, types }) => `SELECT '${label}' AS source, type,
      CASE ${RAIL_ACTOR} WHEN 'operator' THEN coalesce(payload->>'decision', 'answered') ELSE ${RAIL_ACTOR} END AS decision
    FROM ${table} WHERE owner_user_id = $1 AND created_at BETWEEN $2::timestamptz AND now() AND type IN (${types.map((type) => `'${type}'`).join(", ")})`);
  // CASE keeps the cast off a value that is not the UTC time Space writes (one would fail the whole query; 'now' would always count); a time still to come is no answer yet.
  const cards = `SELECT 'Needs you' AS source, source AS type,
      CASE WHEN payload->'answer'->>'by' IS NOT NULL THEN 'Space' WHEN payload->'answer' ? 'visit' OR status <> 'ACKED' THEN 'Go now' ELSE 'answered' END AS decision
    FROM space_notifications WHERE owner_user_id = $1 AND payload ? 'answer'
      AND CASE WHEN payload->'answer'->>'at' LIKE '____-__-__T%Z' AND pg_input_is_valid(payload->'answer'->>'at', 'timestamptz') THEN (payload->'answer'->>'at')::timestamptz BETWEEN $2::timestamptz AND now() END`;
  const result = await client.query<{ source: string; type: string; decision: string; count: string }>(
    `SELECT source, type, decision, count(*) AS count FROM (${[...rails, cards].join("\nUNION ALL\n")}) AS answers GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, [owner, since]);
  return result.rows.map((row) => ({ source: row.source, type: row.type, decision: row.decision, count: Number(row.count) }));
}

/**
 * R11-3: one operator answer in a copilot rail (Nous's own answers, since R24-3 a copilot's own SUPERSEDED close, and since 12/11 a decision Nous's
 * decision ran, payload `by: "nous"`, and since USQ6 step 4 a needs-you card's, `by: "card"`, which the ledger holds as its NEEDS_YOU row, and since 20/12 Space's standing-rule answer, `by: "space"`, and any answer of an unknown actor, left out), for the decision ledger.
 */
export interface RailDecision { source: string; id: string; type: string; decision: string; title: string; at: string }

/** The owner's own answers in every rail since `since`, oldest first: the ledger appends the ones it does not hold yet. */
export async function listRailDecisions(client: PgClientLike, owner: string, since: string): Promise<RailDecision[]> {
  const rails = RAIL_DECISION_SOURCES.map(({ table, label, types }) => `SELECT '${label}' AS source, id::text AS id, type, coalesce(payload->>'decision', 'answered') AS decision,
      left(coalesce(message, ''), 300) AS title, created_at AS at
    FROM ${table} WHERE owner_user_id = $1 AND created_at BETWEEN $2::timestamptz AND now() AND type IN (${types.map((type) => `'${type}'`).join(", ")})
      AND coalesce(payload->>'decision', '') <> 'superseded' AND ${RAIL_CLICK}`);
  const result = await client.query<{ source: string; id: string; type: string; decision: string; title: string; at: Date | string }>(
    `SELECT * FROM (${rails.join("\nUNION ALL\n")}) AS answers ORDER BY at ASC, source, id`, [owner, since]);
  return result.rows.map((row) => ({ ...row, at: row.at instanceof Date ? row.at.toISOString() : new Date(row.at).toISOString() }));
}
