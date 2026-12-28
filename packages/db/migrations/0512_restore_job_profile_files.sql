-- The expiry sweep removed the CV (23/12) and cover letter (8/12) the operator's Job Copilot profile names, after their rooms were deleted.
-- Both files are back on stable with these SHA-256 (checked 23/12); another install has neither row.
UPDATE artifacts SET deleted_at = NULL, expires_at = NULL
WHERE deleted_at IS NOT NULL AND (id, sha256) IN (
  ('artifact:ua0JP6wsFlIZ', '172e43acc10adbb915a807cb4456b6889f2b946284156fa051eb4c757ebe437c'),
  ('artifact:t0qCUnzFbvW5', '4a8e7b2a3424dc16256de4d9be67141a3a7e1791269cad977759b3aa292c6931'));
