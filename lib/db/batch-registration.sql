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
ALTER TABLE batch_registrations DROP CONSTRAINT IF EXISTS batch_registrations_state_check;
ALTER TABLE batch_registrations ADD CONSTRAINT batch_registrations_state_check
 CHECK (state IN ('draft','complete_unapproved','approved','returned'));
ALTER TABLE batch_registrations
 ADD COLUMN IF NOT EXISTS submitted_instant timestamptz,
 ADD COLUMN IF NOT EXISTS approved_instant timestamptz,
 ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES app_users(user_id),
 ADD COLUMN IF NOT EXISTS approval_method text CHECK (approval_method IN ('automatic','manual')),
 ADD COLUMN IF NOT EXISTS returned_instant timestamptz,
 ADD COLUMN IF NOT EXISTS returned_by uuid REFERENCES app_users(user_id),
 ADD COLUMN IF NOT EXISTS return_reason text;
ALTER TABLE batch_registrations DROP CONSTRAINT IF EXISTS batch_approval_evidence;
ALTER TABLE batch_registrations ADD CONSTRAINT batch_approval_evidence CHECK (
 state <> 'approved' OR (cardinality(missing_fields)=0 AND produced_instant IS NOT NULL
   AND approved_by IS NOT NULL AND approved_instant IS NOT NULL AND approval_method IS NOT NULL
   AND (approval_method <> 'automatic' OR (approved_by=created_by AND submitted_instant IS NOT NULL AND approved_instant=submitted_instant))));
ALTER TABLE batch_registrations DROP CONSTRAINT IF EXISTS batch_return_evidence;
ALTER TABLE batch_registrations ADD CONSTRAINT batch_return_evidence CHECK (
 state <> 'returned' OR (returned_by IS NOT NULL AND returned_instant IS NOT NULL AND return_reason IS NOT NULL AND length(btrim(return_reason))>0));
ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_action_check;
ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_action_check
 CHECK (action IN ('create','update','correct','cancel','reconcile','import','approve','return','submit','auto_approve'));
COMMIT;
