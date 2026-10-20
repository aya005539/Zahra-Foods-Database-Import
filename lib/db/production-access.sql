-- Additive, repeatable setup. Do not run drizzle push against the partial ORM schema.
BEGIN;
CREATE TABLE IF NOT EXISTS users (
  id varchar PRIMARY KEY, email varchar UNIQUE, first_name varchar,
  last_name varchar, profile_image_url varchar,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  sid varchar PRIMARY KEY, sess jsonb NOT NULL, expire timestamp NOT NULL
);
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON sessions(expire);
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS can_correct_approved boolean NOT NULL DEFAULT false;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS access_version integer NOT NULL DEFAULT 1;
COMMIT;
