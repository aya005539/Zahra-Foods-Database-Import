-- Approved additive development migration. Guarded development post-merge only;
-- never run during application startup or in production.
BEGIN;
CREATE TABLE public.material_register (
  material_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  notes text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.supplier_register (
  supplier_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  notes text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.raw_material_receipt_register_links (
  lot_id text PRIMARY KEY,
  material_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX raw_material_receipt_material_idx
  ON public.raw_material_receipt_register_links (material_id, lot_id);
CREATE INDEX raw_material_receipt_supplier_idx
  ON public.raw_material_receipt_register_links (supplier_id, lot_id);
COMMIT;
