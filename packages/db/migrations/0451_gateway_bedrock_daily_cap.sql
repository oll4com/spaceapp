-- Claude on Bedrock's daily dollar cap (operator YES 8/12, nous_msg:523e0988): default $150, the pool stops at 90% of it.
ALTER TABLE space_gateway_settings
  ADD COLUMN IF NOT EXISTS bedrock_daily_cap_usd double precision NOT NULL DEFAULT 150 CHECK (bedrock_daily_cap_usd > 0 AND bedrock_daily_cap_usd <= 10000);
