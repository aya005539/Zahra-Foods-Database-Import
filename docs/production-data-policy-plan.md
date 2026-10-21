# Production data and integration plan

**Status: core company policies confirmed; detailed data/integration proposals
remain subject to the open decisions below. Documentation only, not authorization
to implement workflows or change the database.**

Task instruction: Implement only this task. Test the changes, report what was
created and any important decisions, explain exactly how I can test it, then stop
and wait for my next task.

## Scope and evidence

Review date: 2026-10-20. Inspected development database metadata, constraints,
aggregate record counts, batch data-quality aggregates, policies and triggers
using SELECT only. Compared with `lib/db/zahra-schema.sql` and
`lib/db/zahra-additional-tables.sql`; inspected the supplied Member 3 requirements,
team responsibilities and proposed database decisions in `attached_assets/`.
No production database was inspected. No records, schemas, application code or
API contracts were changed. Prior proposals are not verified factory policies.

Member 3 owns production batch capture, actual raw-lot usage and quantities,
separate production/entry timestamps, validation and missing-data indicators,
permission-controlled corrections and their audit evidence. Member 1 uses these
relationships for end-to-end traceability and recall, including finished lots and
customers. Orders & Capacity owns reservations and batch allocation to orders.

## Verified data and reuse

The original seven tables contain 157 rows: 41 batches, 15 raw lots, 2 lines,
30 historical WhatsApp orders, 26 schedules, 12 finished lots and 31 finished-lot
batch links. All seven additional tables exist and are empty.

| Requirement | Reuse | Gaps / implications |
|---|---|---|
| Batch list, detail and filters | `batch_records`: text batch ID, line FK, product, shift, quantity, production time, entry time, expiry, notes; `production_lines` | No batch status, creator/updater, approval metadata, concurrency version or completeness state. Other than ID, batch fields are nullable; produced quantity has no positive-value constraint. Product and shift are free text. Search APIs and UI do not exist. |
| Multiple raw lots and usage | `batch_ingredient_lots` joins batch ID and raw-lot ID; positive nullable `numeric(12,3)` consumption, origin, creator and creation time | Composite key allows one total per batch/lot, not multiple weighing events. Nullable consumption is not a complete record. No stock balances, material master, recipe/BOM or yield tolerance; cannot promise inventory availability or infer input equals output. |
| Raw-lot selection | `raw_ingredient_lots`: lot ID, ingredient, supplier, receipt and expiry dates | Reference metadata only, not stock quantity. Policy needed for expired lots, unknown lots and missing quantities. Never fabricate lot IDs or insert placeholder lots. |
| Entry timing / same shift | `produced_at` and `entered_at` already separate | Both are timestamp without timezone. Morning (21) and Evening (20) are labels only, not definitions. No shift calendar, site timezone or lateness rule. Entry delays range from 1 hour to 2 days 2 hours; cannot classify same-shift performance until shifts are confirmed. |
| User/line permissions | Empty `app_users` and `user_line_assignments`; roles production, supervisor, sales, quality, manager, admin | Identity integration and enforcement do not exist. Role names and assignments are not authorization by themselves. No confirmed role-action matrix or separate correction permission. |
| Corrections / history | Empty `audit_logs`: actor, time, entity/key, action, before/after JSON, reason, request ID | Correct/cancel/reconcile reasons are constrained nonblank. Before/after are nullable. No automatic audit capture, approval workflow, immutable-history protection or batch concurrency check. Querying role has UPDATE/DELETE/TRUNCATE on audit table; no public policies or triggers were found. |
| Orders integration | Empty `orders`, `production_reservations`, `reservation_batches` and existing schedules | Allocation quantities and foreign keys exist, but no aggregate over-allocation/product/line compatibility checks or cross-module correction coordination. Reservation versioning does not protect batch edits. |
| Traceability integration | Existing `finished_lots` and `finished_lot_batches` plus raw-lot links | Finished-lot links carry no quantities; customer is text, not a shipment ledger. A link does not prove full quantity reconciliation or complete recall coverage. |

All 41 batches have production and entry timestamps, none has entry before
production, and no batch has a null/nonpositive/nonfinite produced quantity.
Two batches have no legacy raw-lot reference. These are historical unknowns,
not permission to fill them in. The new raw-lot junction is empty, so querying
only it would incorrectly hide the known historical links.

## Proposed data rules (subject to confirmed policies below)

1. Preserve original rows, text IDs and historical timestamps. Never bulk-copy,
   backfill, repair, re-import or manufacture historical links in this task.
2. Read historical `batch_records.ingredient_lot_id` as a legacy relationship,
   with **unknown consumed quantity**, not zero or the produced quantity.
   For future app-created records, use the junction as the canonical multi-lot
   source; leave the legacy column unchanged on original records.
   A shared read contract must deduplicate matching links, preserve provenance,
   and flag conflicting sources. An approved correction needs an explicit
   effective/superseded mapping so an obsolete legacy link is not revived by
   fallback. The present schema has no such correction marker.
3. Use kg and decimal arithmetic to 0.001 kg for new values if confirmed by the
   factory. Original batch quantities are unrestricted numeric: do not silently
   round them. Validate finite, positive quantities and bounds; do not assume
   conservation of raw and produced weights without an approved yield rule.
4. Server-record entry time on first save; never replace it on later edits.
   Record actual production time separately. Propose timezone-aware instants
   for future app entries alongside a confirmed site timezone and shift/date.
   Preserve imported timezone-less wall times as unverified; never assign the
   chat user's timezone to factory data automatically.
5. Derive shift from production time using approved intervals, including
   overnight shifts, boundary instants and DST. Measure entry against that
   shift's end; decide grace periods, backdating, future times and draft versus
   final-submit timing before implementation.
6. Incomplete saving is allowed: explicitly mark records “incomplete draft,” list missing fields,
   and prevent drafts being represented as approved or fully traceable.
   Distinguish “no known link” from “known link, quantity unknown.”
7. Corrections must be explicit operations with authorized actor, reason,
   immutable original entry time, server correction time, full before/after
   snapshots and a common request ID, committed atomically with the change.
   Do not bypass correction reasons by labelling a material correction “update.”
   Proposed approval/correction state and audit immutability require a later,
   separately approved design/migration and enforcement task.
8. Check current batch revision and lock/revalidate related allocations during
   corrections. Reject stale edits. Block quantity reduction below allocations,
   incompatible product/line changes, and changes impacting approved/shipped
   traceability until the appropriate owners approve a controlled resolution.
   Never silently unlink finished lots or change reservations to make an edit fit.
9. No hard deletion of production history; propose explicit corrections/voiding
   only after policy agreement. Audit visibility, retention and fair use of entry
   timing data must be agreed; do not turn delays into individual performance
   judgements without company policy.

## Proposed integration ownership

| Owner | Writes | Reads / coordination |
|---|---|---|
| Member 3 Production | Actual batch fields and consumed raw-lot relationships; associated audit events | Shared user/line scope, raw-lot catalogue, allocation and finished-lot impact checks |
| Orders & Capacity | Orders, reconciliation, schedules/reservations and `reservation_batches` allocations | Production exposes stable batch ID, product, line, produced quantity, completeness/approval state and revision; Orders owns allocation eligibility and totals |
| Member 1 Traceability | Finished lots, their batch links, customer/recall reporting | Shared effective raw-lot relationships with provenance, unknown/conflict indicators, quantities, revision and correction history |
| Shared team foundation | Identity/permissions, audit service, schema and generated contracts | Agree one owner for each schema/contract change; no duplicated local authorization or audit implementations |

Orders chain: order → reservation → allocation (kg) → actual batch. Many-to-many
is supported by the schema but must be confirmed as factory practice. Production
must not auto-create reservations or infer that historical orders are included
in committed capacity. Keep `whatsapp_orders` read-only. Preserve over-capacity
historical schedules; prior proposals block new reservations until reviewed.

Traceability chain: raw lot → effective batch usage → production batch →
finished-lot links → customer information. Production must not implement recall
reports or infer shipments/waste from quantity differences. Member 1 must show
unknown quantities/links rather than reporting complete traceability.

Proposed contracts are conceptual, not implemented endpoints: batch read model,
effective usage read model, allocation eligibility/impact check, traceability
impact check, and correction result with revision and audit reference. Agree
payloads and ownership with teammates before editing `lib/api-spec/openapi.yaml`.
Then use generated `@workspace/api-client-react` and `@workspace/api-zod` through
the existing API server; no source imports between artifact packages. All
mutations and their audit events must share a server transaction, not independent
client calls. Refresh/invalidate dependent Orders and Traceability views after
an accepted correction so stale results are not treated as current.

## Confirmed company policies

Confirmed by the user on 2026-10-20:

| Topic | Confirmed rule | Implementation implication (no implementation in this task) |
|---|---|---|
| Recording | Workers record entries within their assigned lines. | Enforce line scope on the server, not only by hiding choices. |
| Approval | Supervisors review and approve entries. | Approval is required in the future workflow; current batch schema has no approval fields. |
| Incomplete saving | Allow saving as an “incomplete draft,” clearly indicated. | Add explicit state in a future approved design; do not treat drafts as approved records. |
| Approved corrections | Authorized personnel can correct approved records, preserving the original date. | Keep original date evidence and record correction time separately; do not assume every supervisor/admin is authorized. |
| Reasons | A reason is mandatory for every correction. | Reject blank reasons; do not bypass the rule using a generic update operation. |
| Shifts/timezone | Morning and evening shifts; Palestine time zone. | Use a DST-aware Palestine timezone, not a fixed UTC offset. Exact hours and IANA identifier still need confirmation. |

The original-date requirement is confirmed. Pending clarification of which date
fields may themselves be corrected, retain both original production date/time
and original entry date/time as evidence; do not overwrite them silently.
If correcting an incorrectly recorded production time is permitted, the original
must remain in history and the corrected value must be distinguishable.

## Remaining implementation decisions

These details are **not implied by the confirmed policies** and must be resolved
before their dependent operational features are built:

- **Permissions:** active administrators now have all-line access and all Production
  permissions under the user's revised policy. For non-administrators, correction
  remains a separate explicit grant. Supervisors are limited to assigned lines, and
  additional lines require explicit assignments. New identities have no access;
  non-administrators cannot grant their own roles/lines. See `production-access.md`.
  Draft-editing details, self-approval and audit-history access still need policy.
- **Shifts/timezone:** Morning/Evening start and end times, overnight date
  attribution, weekends/holidays, grace period, timestamp-edit rules and IANA
  identifier (`Asia/Hebron` or `Asia/Gaza`, as appropriate to the factory).
  Do not infer the factory's location from the user's chat timezone.
- **Incomplete records:** minimum draft fields, who may use drafts, and whether
  same-shift measurement uses first save or completed submission.
- **Approved corrections:** whether corrections require reapproval, who reviews
  them, treatment after allocation/finished-lot linkage/shipment, and whether
  correcting production time is permitted while preserving its original value.
- **Reasons/history:** free text versus reason codes plus explanation, audit
  access, retention and permitted use of entry timing. Mandatory reasons for
  every correction are already confirmed and do not need reconfirmation.
- **Other data rules:** kg/0.001 precision, independent production lines, multiple
  reservations per batch, batch-number assignment, missing/expired raw lots,
  product compatibility and whether consumption is a per-lot total.

The integration boundaries and technical data rules above remain proposals;
confirmation of company policies does not automatically approve migrations,
all suggested technical choices, or teammates' API contracts.

## How to review / test this planning task

Reservation safety decision (2026-10-20): Orders may expose recorded reservations
and a blocked Suggest Production Plan entry point, but no capacity accounting
model is approved. Keep creation, approval and cancellation disabled until
committed-quantity inclusion, consuming/releasing statuses, reservation roles,
and cancellation rules are verified with the user. Compatibility, balancing,
horizon/calendar, deadlines and grouping remain undecided. See
`docs/orders-management.md` for the read-only implementation and verification
limits; it does not authorize any migrations or operational changes.

1. Read the reuse table against the two SQL definition files (do not execute them).
2. In the development database viewer, inspect table columns/constraints and row
   counts; expect 14 public tables, 157 original rows and empty added tables.
3. Verify the raw-lot junction is empty while legacy batch links exist; the plan
   must not claim those 39 known references have known consumption quantities.
4. Walk through a hypothetical batch using two lots, an overnight entry, an
   incomplete save, and a quantity correction below existing allocations.
   Check that each has a policy decision or identified implementation gap, not
   an invented supported workflow.
5. Have Orders and Member 1 confirm ownership and historical-link/correction
   semantics. Check the confirmed-policy table against the user's six policies,
   then resolve only the remaining decisions relevant to the next authorized task.

Executed verification: read-only live column/constraint inspection matched the
relevant SQL definitions; counts and timestamp/quantity aggregates were queried;
audit trigger/policy/grant inspection exposed enforcement gaps. No UI/runtime
changes exist to browser-test. The user's six policies are recorded above.
Remaining implementation details are explicit blockers for their dependent
features; no operational task should start on this document alone.
