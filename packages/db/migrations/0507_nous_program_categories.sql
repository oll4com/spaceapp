-- Plan clipboard:eGnPLOrIPPAU Φ6 (26): a program's categories and a mail's meeting are declared fields; the pages never read words again.
-- NULL categories: the program's tags show as they are. `tags` stay untouched.
ALTER TABLE nous_programs ADD COLUMN IF NOT EXISTS categories text[];

-- The rows stored before it keep the categories the page showed (the rules nousProgramCategories had until now), once.
WITH base AS (
  SELECT owner_user_id, id, parent || ' ' || program AS name, coalesce(amount->>'text', '') AS raw, array_remove(tags, 'choose') AS tags,
    regexp_replace(coalesce(amount->>'text', ''), '\y(?:no|zero)\y[\w ]*?\y(?:cash|equity|funding)\y', '', 'gi') AS amount,
    concat_ws(' ', what_it_is, how_we_use, notes, (SELECT string_agg(line->>'what', ' ') FROM jsonb_array_elements(benefits) line)) AS about
  FROM nous_programs WHERE categories IS NULL
), read AS (
  SELECT *, name || ' ' || amount || ' ' || about AS words, regexp_replace(amount, '\([^)]*\)', '', 'g') AS bare,
    coalesce((regexp_split_to_array(raw, ';|\(|\s(?:plus|and|\+)\s', 'i'))[1], '') AS lead,
    '\y(credits?|tokens?|seats?|membership|vouchers?|coupons?|vps|hosting|licen[cs]es?|subscriptions?|plans?|tiers?|free|discounts?|off|value|equivalent|allocation|premium|minutes|mentor\w*|workshops?)\y' AS perk,
    '\y(grants?|cash|equity|invest\w*|funding|non-dilutive|prizes?|awards?|bount(?:y|ies)|seed|loans?|subsid\w*|stipends?)\y' AS money
  FROM base
), typed AS (
  SELECT *, bare ~* money OR bare ~ '\ySAFE\y' OR NOT (lead ~* perk OR (lead !~* '[$€£]|\y(?:usd|eur|gbp)\y' AND raw ~* perk)) AS cash,
    CASE WHEN cardinality(tags) > 0 THEN tags ELSE array_remove(ARRAY[
      CASE WHEN words ~* '\y(api credits?|tokens?|llms?|inference|openai|anthropic|claude|gemini|mistral|cohere|groq|ai credits?)\y' THEN 'ai-tokens' END,
      CASE WHEN words ~* '\y(cloud|gpus?|compute|aws|azure|gcp|servers?|hosting|vps|kubernetes|digitalocean|hetzner|ovh)\y' THEN 'server-access' END,
      CASE WHEN words ~* money THEN 'cash-grants' END,
      CASE WHEN words ~* '\y(saas|github|gitlab|sentry|algolia|datadog|jetbrains|figma|notion|licen[cs]es?|software|dev tools?|ide|monitoring)\y' THEN 'dev-tools' END], NULL) END AS types
  FROM read
), done AS (
  SELECT owner_user_id, id, CASE
    WHEN id || ' ' || name ~* '\y(codex|claude for startups)\y' THEN ARRAY['ai-tokens']
    WHEN name ~* '\y(aws|amazon web services|azure|upcloud|google cloud|gcp|digitalocean|hetzner|ovh\w*|oracle|scaleway|vultr|linode|akamai|ibm cloud|alibaba cloud|tencent cloud|outscale|cloudflare|backblaze)\y'
      AND name !~* '\y(bug bounty|bount(?:y|ies)|hackathons?|prizes?|competitions?|challenges?|arena)\y' THEN ARRAY['server-access']
    ELSE coalesce(nullif(CASE WHEN cash THEN types ELSE array_remove(types, 'cash-grants') END, '{}'), ARRAY['perks']) END AS categories
  FROM typed
)
UPDATE nous_programs p SET categories = done.categories FROM done WHERE p.owner_user_id = done.owner_user_id AND p.id = done.id;

-- A calendar invitation or meeting mail with an investor, as the page read it from the subject.
UPDATE nous_programs p SET mails = (SELECT jsonb_agg(CASE
    WHEN mail->>'subject' ~* '^invitation:|\y(meeting|zoom|google meet|calendly|cal\.com|intro call|catch(?:ing)? up)\y|\ycall\y.*@|ραντεβού' THEN mail || '{"meeting": true}' ELSE mail END ORDER BY at)
  FROM jsonb_array_elements(p.mails) WITH ORDINALITY AS listed(mail, at))
WHERE page = 'investors' AND jsonb_array_length(mails) > 0;
