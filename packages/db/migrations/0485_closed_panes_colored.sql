-- Operator 19/12: 0484 colored only open panes, so a closed one reopened after it (Bruno Oscar) came back uncolored. Same rule for every pane.
UPDATE panes p SET category_color = CASE
    WHEN p.engineer_copilot_metadata->>'role' = 'WORKER' THEN 'red'
    WHEN EXISTS (SELECT 1 FROM room_pane_commands c, jsonb_array_elements(c.result) AS opened
                 WHERE opened->>'id' = p.id AND c.request_id LIKE 'nous:%') THEN 'blue'
    WHEN EXISTS (SELECT 1 FROM room_pane_commands c, jsonb_array_elements(c.result) AS opened
                 WHERE opened->>'id' = p.id) THEN 'purple'
    ELSE 'yellow'
  END,
  updated_at = now()
WHERE p.category_color IS NULL;
