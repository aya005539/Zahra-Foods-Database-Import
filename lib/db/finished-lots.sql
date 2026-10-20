-- Repeatable and additive: legacy metadata and links remain untouched.
ALTER TABLE finished_lots ADD COLUMN IF NOT EXISTS quantity text;
ALTER TABLE finished_lots ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1;
-- Historical entry times are unknown. Set the default only after adding the
-- nullable column, so existing rows are not assigned fabricated timestamps.
ALTER TABLE finished_lots ADD COLUMN IF NOT EXISTS created_at timestamptz;
ALTER TABLE finished_lots ALTER COLUMN created_at SET DEFAULT clock_timestamp();
