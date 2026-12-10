-- Marketing Copilot: Discord joins the channels (operator 8/12; published through the pane browser, every post approved).
ALTER TABLE marketing_copilot_posts DROP CONSTRAINT IF EXISTS marketing_copilot_posts_channel_check,
  ADD CONSTRAINT marketing_copilot_posts_channel_check CHECK (channel IN ('X','LINKEDIN','REDDIT','HACKER_NEWS','PRODUCT_HUNT','DEVTO','BLOG','YOUTUBE','GITHUB','DISCORD'));
ALTER TABLE marketing_copilot_memory DROP CONSTRAINT IF EXISTS marketing_copilot_memory_channel_check,
  ADD CONSTRAINT marketing_copilot_memory_channel_check CHECK (channel IS NULL OR channel IN ('X','LINKEDIN','REDDIT','HACKER_NEWS','PRODUCT_HUNT','DEVTO','BLOG','YOUTUBE','GITHUB','DISCORD'));
ALTER TABLE marketing_copilot_rules DROP CONSTRAINT IF EXISTS marketing_copilot_rules_channel_check,
  ADD CONSTRAINT marketing_copilot_rules_channel_check CHECK (channel IN ('X','LINKEDIN','REDDIT','HACKER_NEWS','PRODUCT_HUNT','DEVTO','BLOG','YOUTUBE','GITHUB','DISCORD'));
ALTER TABLE marketing_copilot_campaigns DROP CONSTRAINT IF EXISTS marketing_copilot_campaigns_channels_check,
  ADD CONSTRAINT marketing_copilot_campaigns_channels_check CHECK (cardinality(channels) <= 10);
