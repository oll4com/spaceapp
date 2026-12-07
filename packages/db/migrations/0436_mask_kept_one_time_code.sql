-- R27-3: the AWS MFA code the operator typed on card notification:270d940687024b2c801a9029 (29/11, a card that asked for a code
-- without code: true) was kept in clear text in the card, the decision ledger, Nous's messages, inbox events, two pane reports and a
-- pane transcript. It expired long ago; every copy becomes a marker. The code is read from the card, so this file never holds it, and
-- once the card is masked (or on a database without it) this does nothing.
DO $$
DECLARE
  card constant text := 'notification:270d940687024b2c801a9029';
  mark constant text := '[code, not kept]';
  code text;
  pat text;
BEGIN
  SELECT btrim(payload->'answer'->>'text') INTO code FROM space_notifications WHERE id = card AND payload->'answer'->>'text' ~ '^\s*[0-9]{4,8}\s*$';
  IF code IS NULL THEN RETURN; END IF;
  pat := '(?<![0-9])' || code || '(?![0-9])';
  UPDATE nous_decision_ledger SET answer = regexp_replace(answer, pat, mark, 'g') WHERE ref = card AND answer ~ pat;
  UPDATE nous_messages SET content = regexp_replace(content, pat, mark, 'g'), meta = regexp_replace(meta::text, pat, mark, 'g')::jsonb
    WHERE id IN ('nous_msg:5fa004ff1cbb4d24b1e537d7', 'nous_msg:134c8e6bc27740e7b4d58f1f', 'nous_msg:52203ca1a307473ba8e6a058', 'nous_msg:f3bad947a86744ab9b7b2397',
      'nous_msg:384db9c08c034ab788710fe8', 'nous_msg:5e6b5ca27bf3411da9164f58', 'nous_msg:b5776dd033c74cd78c4b7a26', 'nous_msg:2e4e92e7eade4dc2bc8d304d');
  UPDATE space_inbox_events SET title = regexp_replace(title, pat, mark, 'g'), body = regexp_replace(body, pat, mark, 'g')
    WHERE id IN ('ievent:c9536150e4ca47c2af16031c', 'ievent:2555d111e3134864addd92a7', 'ievent:1986d6c010b344f3b6aaa454');
  UPDATE pane_reports SET body = regexp_replace(body, pat, mark, 'g') WHERE id IN (64715, 65126);
  -- Same length in a transcript, so its byte_length and replay offsets hold.
  UPDATE pane_cli_transcript_chunks SET content = regexp_replace(content, pat, repeat('#', length(code)), 'g')
    WHERE chunk_id IN ('cli_chunk:6OXG8kkUcDSa', 'cli_chunk:dL6YHZnqHayJ', 'cli_chunk:rfu6iEbaHk6G', 'cli_chunk:ct68KJnukfB9');
  UPDATE space_notifications SET payload = jsonb_set(payload, '{answer,text}', to_jsonb(mark)), updated_at = now() WHERE id = card;
END $$;
