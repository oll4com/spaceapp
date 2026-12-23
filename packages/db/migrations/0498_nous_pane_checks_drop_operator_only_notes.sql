-- Operator 22/12: Nous's own notes "the operator's pane, only they close it" (or "I do not touch it") outlived the line they came from and kept panes open for days.
-- They are cleared once: with no verdict Nous looks at the pane again under today's rule (the operator holds a pane only while they work in it). A WAITING_DATE keeps its date.
UPDATE nous_pane_checks
SET note = NULL,
    verdict = CASE WHEN verdict = 'WAITING_DATE' THEN verdict END,
    next_check_at = CASE WHEN verdict = 'WAITING_DATE' THEN next_check_at END
WHERE note ~* '(?:pane|πανε|πάνε|πάνο|πάνελ|πανελ|πανέλ|shell)[ ,(]+(?:είναι |ανήκει )?(?:(?:του|στον) (?:ίδιου του )?)?(?:χειριστή|operator)|pane που άνοιξε ο (?:χειριστής|operator)|operator[''’]s(?: \w+){0,3} pane|operator(?:-opened|-prompted) pane|operator-pane (?:by|rule)|operator test pane|δικό (?:σου|του) pane|κλε[ιί]\S*[^.;]{0,12} μόνο (?:με|από|ο|η)[^.;]{0,25}(?:εντολή|χειριστή|operator|ίδιος)|(?:μόνο εκείνος|μόνο ο ίδιος|μόνο ο χειριστής|μόνο ο operator)[^.;]{0,15}κλε[ιί]|only (?:the )?operator[^.;]{0,25}clos';
