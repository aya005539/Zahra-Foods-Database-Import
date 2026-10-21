# Quality incident storage

## Approved development application

The user explicitly approved the development migration on 2026-10-21. It was
applied successfully as one transaction; the API and frontend were restarted.

`lib/db/quality-incidents.sql` adds two empty tables and indexes:

- `quality_incidents`: immutable typed raw-lot or production-batch identity,
  constrained issue/action/safety values, server timestamp, administrator actor,
  and per-actor retry identity.
- `quality_incident_audit`: the recorded evidence and actor, inserted in the same
  transaction as the incident. Failed audit writes roll back the incident.

Foreign keys prevent deleting targets or actors referenced by evidence.
There are no changes to historical production rows, workbook/import schemas,
quantities, existing relationships, or role grants. No historical backfill,
inventory adjustment, recall execution, shipment creation, or safe certification
is performed.

**Do not apply this migration to a non-disposable database without explicit
approval.** The approved repeatable migration is included in development
post-merge setup, so merging the code does not leave the main development app
without its required tables. No startup-time or deploy-time migration is
installed. No production deployment is part of this work.

For an authorized development setup, apply the SQL transaction to development
only via `node lib/db/setup-quality-incidents.mjs`. The updated trace queries
depend on these tables; deploy/merge activation must be coordinated with the
approved development application. A missing migration is an error, not evidence
of Unknown safety. Do not hide it with an empty-incident fallback.

## Authorization and interpretation

Supported batch-ID corrections move the incident's current target link in the
same transaction as the other batch relationships. The incident UUID, actor,
timestamp and original audit evidence remain unchanged. Idempotent retries are
compared with the immutable submitted evidence, so retrying the original
request after a rename returns the same incident with its current target ID,
instead of failing or creating a duplicate. The correction's existing audit
trail records the ID change.

Only an active administrator may record incidents. The transaction takes the
existing access-mutation advisory lock before rechecking access. Read access
uses existing traceability line scope, including legacy and junction
consumption relationships. History only includes visible targets, and does
not expose actors or inaccessible source identities.

Raw incidents affect recorded consuming batches and their finished outputs.
Batch incidents affect only that batch and its finished outputs. The selected
red/yellow status applies to the target; downstream records are yellow.
Any direct red classification takes precedence over yellow. Customer names,
supplier names, production lines, shared ingredient names and search matches
are never propagation edges. A customer representation describes only its
recorded finished lot, not every delivery to a same-named customer.

Safety reads calculate from persisted evidence and current recorded directed
links, not client graphs or date/search filters. Later links are included on
the next read. Effective statuses disclose no restricted source identity.
Unknown means no incident evidence, not certified safe. Yellow is not itself
a recall decision or confirmation of market withdrawal. Missing ship dates
remain unconfirmed.

## Verification and manual checks after approval

### Automated verification

- API and frontend TypeScript checks passed.
- Six incident/HTTP tests passed, including disposable PostgreSQL integration
  and committed concurrent-retry tests.
- Four existing traceability regression tests passed, including the
  operational-database read-only trace test after migration.
- Fifteen frontend traceability model/graph/recall regression tests passed.
- Five batch registration/correction regression tests and one focused incident
  rename integration test passed after correcting the relationship-transfer
  regression. The latter verifies original audit preservation, retry behavior,
  downstream safety and rollback if the correction audit fails.
- The operational trace test initially failed before approval because the new
  table did not exist; it passed after the approved migration.
- Signed-in browser verification passed using supported test OIDC claims for
  an existing authorized administrator, without changing account roles.

### Browser verification

Verified both target types and both safety selections, type-change clearing,
real target browsing through three pages, partial-ID lookup, newest-first
history with Asia/Gaza labeling, and history independent of the trace search.
A simulated 503 retained input and created no incident; retry saved successfully.
A rapid double-click made one POST and one incident/audit pair.

Verified raw-lot downstream yellow, direct batch red with downstream yellow,
isolated batch-yellow leaving upstream ingredients and sibling branches Unknown,
and an unrelated same-name customer's output staying Unknown. A saved batch
incident survived reload. A second-tab save refreshed history while the original
full-tree dialog remained open with the same target selected.

The tester initially misinterpreted downstream yellow from a red batch as a
failure; the agreed rule was clarified and the finding retracted. No code change
was required. All disposable fixture and incident/audit rows were removed, the
test OIDC override was cleared, and normal workflows were restored successfully.
Browser testing did not separately exercise history pagination beyond 20 rows
or line-scoped/revoked users; those are covered by isolated API/database tests,
not claimed as browser-verified.

The isolated database tests create only disposable schemas/temporary tables;
committed race fixtures are dropped afterward. They exercise persistence across
connections, idempotent concurrent retries, fresh access/revocation, audit
rollback, strict input, typed-ID collisions, scope, pagination, directed
propagation, multiple outputs, overlap, red precedence and newly linked outputs.

1. As an administrator, open Traceability before searching; browse both target
   types, search by partial ID, and advance target/history pages.
2. Record each safety selection against each target type using approved test
   records. Confirm history dates use Asia/Gaza and input failures retain data.
3. Search/open a tree, save an incident, and confirm refreshed labels without
   losing the search or selection. Reload and repeat a different search.
4. Confirm batch incidents leave ingredients and sibling batches unchanged.
   Confirm raw-lot incidents affect only recorded consuming batches/outputs.
5. As a line-scoped reader, confirm read-only history and restricted branches;
   revoke access and confirm requests cannot continue to mutate.
6. Check shipment warnings and recall reports still describe recorded evidence,
   not completed withdrawal or exhaustive coverage.

Do not perform operational test incidents casually: incident editing/deletion
is deliberately not exposed. Use disposable browser fixtures where possible.
