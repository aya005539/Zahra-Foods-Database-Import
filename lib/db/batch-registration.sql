BEGIN;
-- Separate metadata: no UPDATE or reinterpretation of imported factory rows.
CREATE TABLE IF NOT EXISTS batch_registrations (
 batch_id text PRIMARY KEY REFERENCES batch_records(batch_id) ON DELETE RESTRICT,
 state text NOT NULL CHECK (state IN ('draft','complete_unapproved')),
 missing_fields text[] NOT NULL,
 produced_instant timestamptz,
 entered_instant timestamptz NOT NULL DEFAULT clock_timestamp(),
 timezone text NOT NULL DEFAULT 'Asia/Gaza' CHECK (timezone='Asia/Gaza'),
 created_by uuid NOT NULL REFERENCES app_users(user_id),
 request_key uuid NOT NULL UNIQUE,
 request_hash text NOT NULL,
 CHECK (state <> 'complete_unapproved' OR (cardinality(missing_fields)=0 AND produced_instant IS NOT NULL))
);
COMMIT;
