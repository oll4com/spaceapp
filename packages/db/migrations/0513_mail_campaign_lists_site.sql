-- The site whose admin window shows a list is a field, not the list's name; the lists named for it until now keep showing.
ALTER TABLE mail_campaign_lists ADD COLUMN IF NOT EXISTS site text;
UPDATE mail_campaign_lists SET site = 'examplestore.example' WHERE site IS NULL AND name ~* '^(example.invalid customers|examplestore)\y';
