-- Approved empty-table addition. Development only; no inserts or backfills.
-- Run as one transaction. Intentionally fails if any target table exists.
BEGIN;
CREATE TABLE public.app_users (
  user_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_subject text NOT NULL UNIQUE,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('production','supervisor','sales','quality','manager','admin')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.user_line_assignments (
  user_id uuid NOT NULL REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  line_id integer NOT NULL REFERENCES public.production_lines(line_id) ON DELETE RESTRICT,
  PRIMARY KEY (user_id, line_id)
);

CREATE TABLE public.orders (
  order_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_order_id integer UNIQUE REFERENCES public.whatsapp_orders(order_id) ON DELETE RESTRICT,
  origin text NOT NULL CHECK (origin IN ('imported','application')),
  customer_name text,
  channel text,
  message_text text,
  requested_product text,
  requested_qty_kg numeric(12,3) CHECK (requested_qty_kg > 0 AND requested_qty_kg <> 'NaN'::numeric),
  order_received_at timestamp without time zone,
  logged_at timestamp without time zone,
  taken_by text,
  source_status text,
  workflow_status text NOT NULL CHECK (workflow_status IN ('needs_review','new','reserved','in_production','fulfilled','cancelled')),
  reconciliation_status text NOT NULL CHECK (reconciliation_status IN ('unreviewed','covered_by_legacy','needs_new_capacity','closed','not_applicable')),
  reconciled_by uuid REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  reconciled_at timestamptz,
  reconciliation_notes text,
  created_by uuid REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  CONSTRAINT orders_origin_legacy_check CHECK (
    (origin = 'imported' AND legacy_order_id IS NOT NULL AND reconciliation_status <> 'not_applicable')
    OR (origin = 'application' AND legacy_order_id IS NULL AND reconciliation_status = 'not_applicable')
  ),
  CONSTRAINT orders_new_required_fields CHECK (
    origin <> 'application' OR (
      customer_name IS NOT NULL AND length(btrim(customer_name)) > 0
      AND channel IS NOT NULL AND length(btrim(channel)) > 0
      AND requested_product IS NOT NULL AND length(btrim(requested_product)) > 0
      AND requested_qty_kg IS NOT NULL
      AND order_received_at IS NOT NULL AND logged_at IS NOT NULL AND created_by IS NOT NULL
    )
  ),
  CONSTRAINT orders_completed_review_evidence CHECK (
    reconciliation_status NOT IN ('covered_by_legacy','needs_new_capacity','closed')
    OR (reconciled_by IS NOT NULL AND reconciled_at IS NOT NULL
        AND reconciliation_notes IS NOT NULL AND length(btrim(reconciliation_notes)) > 0)
  )
);

CREATE TABLE public.batch_ingredient_lots (
  batch_id text NOT NULL REFERENCES public.batch_records(batch_id) ON DELETE RESTRICT,
  ingredient_lot_id text NOT NULL REFERENCES public.raw_ingredient_lots(lot_id) ON DELETE RESTRICT,
  used_qty_kg numeric(12,3) CHECK (used_qty_kg > 0 AND used_qty_kg <> 'NaN'::numeric),
  origin text NOT NULL CHECK (origin IN ('imported','application')),
  created_by uuid REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, ingredient_lot_id),
  CONSTRAINT ingredient_link_creator_check CHECK (origin <> 'application' OR created_by IS NOT NULL)
);

CREATE TABLE public.production_reservations (
  reservation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(order_id) ON DELETE RESTRICT,
  schedule_id integer NOT NULL REFERENCES public.production_schedule(schedule_id) ON DELETE RESTRICT,
  reserved_qty_kg numeric(12,3) NOT NULL CHECK (reserved_qty_kg > 0 AND reserved_qty_kg <> 'NaN'::numeric),
  status text NOT NULL CHECK (status IN ('reserved','in_progress','completed','cancelled')),
  request_key uuid NOT NULL UNIQUE,
  request_hash text NOT NULL,
  created_by uuid NOT NULL REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  cancelled_at timestamptz,
  cancellation_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  CONSTRAINT reservation_cancellation_details CHECK (
    (status = 'cancelled' AND cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL
     AND cancellation_reason IS NOT NULL AND length(btrim(cancellation_reason)) > 0)
    OR (status <> 'cancelled' AND cancelled_by IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL)
  )
);

CREATE TABLE public.reservation_batches (
  reservation_id uuid NOT NULL REFERENCES public.production_reservations(reservation_id) ON DELETE RESTRICT,
  batch_id text NOT NULL REFERENCES public.batch_records(batch_id) ON DELETE RESTRICT,
  allocated_qty_kg numeric(12,3) NOT NULL CHECK (allocated_qty_kg > 0 AND allocated_qty_kg <> 'NaN'::numeric),
  created_by uuid NOT NULL REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reservation_id, batch_id)
);

CREATE TABLE public.audit_logs (
  audit_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.app_users(user_id) ON DELETE RESTRICT,
  actor_kind text NOT NULL CHECK (actor_kind IN ('user','system','migration')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  entity_type text NOT NULL,
  entity_key jsonb NOT NULL,
  action text NOT NULL CHECK (action IN ('create','update','correct','cancel','reconcile','import')),
  before_values jsonb,
  after_values jsonb,
  reason text,
  request_id uuid NOT NULL,
  CONSTRAINT audit_user_actor CHECK (actor_kind <> 'user' OR actor_id IS NOT NULL),
  CONSTRAINT audit_reason_required CHECK (
    action NOT IN ('correct','cancel','reconcile')
    OR (reason IS NOT NULL AND length(btrim(reason)) > 0)
  )
);
COMMIT;
