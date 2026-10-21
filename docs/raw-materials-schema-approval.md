# Raw Materials & Suppliers — schema approval gate

Status: approved by the user on 2026-10-21. Application is environment-specific:
the original development application did not establish availability in another
workspace database. See `testing/raw-materials-integration-repair.md` for the
identified repair target and actual verification. This is Member 3's
separate section in the existing Production application, not an account role.

## Final proposed additive SQL

The separately applied migration will contain exactly these three new tables.
It will fail rather than silently accept a pre-existing table with a different
shape. The user subsequently approved a guarded **development-only post-merge**
step on 2026-10-21. It applies this exact SQL only when all expected relations
are absent, verifies a complete existing schema, and refuses partial/incompatible
states. This supersedes the earlier exclusion of automatic setup migrations,
but does not authorize production or application-startup migrations.

```sql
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
```

No foreign keys are added: PostgreSQL foreign keys create enforcement triggers,
including on referenced tables. To honor the no-trigger/no-existing-table-change
boundary, the receipt service validates selected register IDs, the actor, and
the new lot within one transaction. These are logical references, not database
foreign keys. Register updates/deletes and sidecar changes are not exposed.
Direct SQL writers could bypass these checks; that is an explicit limitation.

## Impact and intended behavior

- All three tables start empty. No existing rows are matched, copied, normalized,
  updated, deleted, or backfilled. Duplicate register names are allowed; a name
  is not an identity. Original text, including whitespace, is retained.
- A material or supplier can be independently registered with a name and optional
  notes. No dummy raw lot is created.
- A new receipt explicitly selects a material and supplier by register ID.
  Users can register either first and then select it. In a single transaction,
  the service inserts one row into `raw_ingredient_lots` with exactly
  `lot_id text`, `ingredient_name text`, `supplier text`, `received_date date`,
  `expiry_date date`; inserts its sidecar association; and records creation in
  existing `audit_logs`. Register names supply the original lot's name snapshots.
  Date values remain date-only, with unknown dates represented as null.
- A duplicate lot ID returns a conflict; no upsert is used. Any receipt failure
  rolls back the receipt, sidecar and audit writes together.
- Sidecar rows are created only with new receipts. Equal historical names never
  create associations. Explicitly associated suppliers on material detail are
  those selected on its new receipts; no independent supplier approval or
  material/supplier assignment workflow is introduced.
- Legacy names, including nulls, remain browsable as recorded-name groups,
  separate from registered entities. Unknown does not become a register identity.
- No columns, constraints, triggers, cascading operations, relationships, or
  indexes are added to existing tables. No production migration or deployment.
- Catalog reads require an active administrator or active user with assigned
  Production lines. Creation requires an active administrator, rechecked inside
  the write transaction. No new roles or account grants.
- Downstream evidence uses exact recorded legacy and junction edges with current
  server-side line visibility. Missing records mean “not recorded,” not verified
  delivery, exhaustive recall coverage, or absence of impact.
- Member 1 Traceability components, implementation, routes and recall behavior
  stay untouched. API contracts will only gain new namespaced operations.

## Application gate

1. Obtain approval of this exact schema and impact.
2. Implement and test the migration and services against disposable databases.
3. Apply to the development/preview database only after approval and successful
   disposable verification. Never apply to production.
4. Provide exact verification commands and preview steps with the completed work.

## Baseline captured before implementation

Protected-file SHA-256 snapshot and baseline commit are stored for this working
session at `/tmp/raw-materials-baseline/`. Original source files remain unchanged.

Commands from the workspace root:

```sh
pnpm --filter @workspace/api-server exec tsx --test \
  src/lib/traceability.test.ts src/routes/traceability.test.ts \
  src/lib/finished-lots.test.ts
pnpm --filter @workspace/api-server exec tsx --test \
  ../production/src/features/traceability/graph-model.test.ts \
  ../production/src/features/traceability/recall-model.test.ts \
  ../production/src/features/traceability/search-model.test.ts
```

Results: API group 7 passed, 1 failed. The existing finished-lot isolated
fixture fails with `column b.shift does not exist` when calling Traceability.
This predates implementation; do not alter Traceability or claim this suite
passes. Frontend model group: 12 passed, 0 failed. Browser coverage and the
remaining regression suites have not yet been run.
