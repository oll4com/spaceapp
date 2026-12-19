-- Operator 19/12: every pane shows its opener's color (Nous blue, a copilot red, the operator yellow, a Task or an agent purple). The open
-- uncolored ones get it: Engineer workers red, panes from a "nous:" room command blue, from any other room command (Space Control for a Task,
-- a CLI agent or the Room Agent) purple; the rest were opened without a room command, by the operator's own hands as a rule, so yellow.
UPDATE panes p SET category_color = CASE
    WHEN p.engineer_copilot_metadata->>'role' = 'WORKER' THEN 'red'
    WHEN EXISTS (SELECT 1 FROM room_pane_commands c, jsonb_array_elements(c.result) AS opened
                 WHERE opened->>'id' = p.id AND c.request_id LIKE 'nous:%') THEN 'blue'
    WHEN EXISTS (SELECT 1 FROM room_pane_commands c, jsonb_array_elements(c.result) AS opened
                 WHERE opened->>'id' = p.id) THEN 'purple'
    ELSE 'yellow'
  END,
  updated_at = now()
WHERE p.is_closed = false AND p.category_color IS NULL;
