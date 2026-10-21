-- Additive development migration. Apply only after explicit approval.
-- No changes to workbook/import tables or historical records.
BEGIN;
CREATE TABLE IF NOT EXISTS quality_incidents (
  incident_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES app_users(user_id) ON DELETE RESTRICT,
  target_type text NOT NULL CHECK (target_type IN ('raw_lot','batch')),
  raw_lot_id text REFERENCES raw_ingredient_lots(lot_id) ON DELETE RESTRICT,
  batch_id text REFERENCES batch_records(batch_id) ON DELETE RESTRICT,
  issue text NOT NULL CHECK (issue IN ('pest','expired','packaging','sensory','contamination')),
  action text NOT NULL CHECK (action IN ('scrap','rework','recall')),
  status text NOT NULL CHECK (status IN ('compromised','impacted')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(actor_id, request_id),
  CHECK ((target_type='raw_lot' AND raw_lot_id IS NOT NULL AND batch_id IS NULL)
      OR (target_type='batch' AND batch_id IS NOT NULL AND raw_lot_id IS NULL))
);
CREATE INDEX IF NOT EXISTS quality_incidents_raw_idx ON quality_incidents(raw_lot_id);
CREATE INDEX IF NOT EXISTS quality_incidents_batch_idx ON quality_incidents(batch_id);
CREATE INDEX IF NOT EXISTS quality_incidents_date_idx ON quality_incidents(recorded_at DESC,incident_id DESC);
CREATE TABLE IF NOT EXISTS quality_incident_audit (
  incident_id uuid PRIMARY KEY REFERENCES quality_incidents(incident_id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES app_users(user_id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  evidence jsonb NOT NULL
);
COMMIT;
