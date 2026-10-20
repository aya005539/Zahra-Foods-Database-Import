-- Repeatable and additive: legacy metadata and links remain untouched.
ALTER TABLE finished_lots ADD COLUMN IF NOT EXISTS quantity text;
ALTER TABLE finished_lots ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1;
