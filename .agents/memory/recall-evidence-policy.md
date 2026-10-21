---
name: Recall evidence boundaries
description: Scope and interpretation constraints for recall summaries.
---

Recall summaries are evidence from the authorized trace result, not a shipment ledger
or a globally exhaustive recall assessment. Do not recursively expand sibling links,
infer customer deliveries, or total free-text finished-lot quantities.

**Why:** The requested recall workflow explicitly excludes inferred customer links,
shipment ledger creation, recursive expansion, and disclosure of restricted batches.
Recorded quantities may include arbitrary units and are not batch allocations.

**How to apply:** Keep identity tied to successfully resolved records, carry scope and
missing-link warnings into every report format, and distinguish “not recorded” from
zero or no impact. Changes to recall execution or coverage require separate scope.

## Separate search scopes

Unified Search should show direct matching evidence; a customer/finished-lot
search must not include other customers' sibling outputs. Ingredient Tracing
expands from the matched raw lots (or the immediate matched batches' raw lots)
to all accessible batches sharing those exact lots, including their outputs.
Do not equate matching ingredient names with a shared lot or recursively expand
through newly discovered sibling ingredients. Typed recall reports retain their
existing bounded scope.

**Why:** On 2026-10-21 the user explicitly requested distinct direct-search and
shared-material impact views, superseding the earlier identical tab behavior.

**How to apply:** Keep both scopes permission-filtered, use recorded links only,
and do not silently apply the expanded ingredient scope to recall exports.

## Unified entry and safety evidence

The user now requests one search field with summary cards and a per-result full-tree
action, replacing tab switching. Preserve direct summary versus expanded tree scope.
Tree reports must retain their explicit evidence boundaries.

**Why:** The single-search request supersedes the earlier two-tab presentation,
not permission boundaries or the prohibition on inventing historical links.

**How to apply:** Treat each tree action as an exact typed selection. Never infer
compromised/safe status from expiry, a search match, or absence of warnings.
The user has now authorized recorded quality incidents as the safety-status
source: the selected target is red for Compromised or yellow for Impacted /
Suspicious; recorded downstream items are yellow. Red takes precedence over
yellow. Unaffected items remain Unknown, never certified safe.

**Why:** The user explicitly confirmed selected-status colors and directed
downstream propagation. A batch incident must not implicate upstream ingredients
or other batches sharing them. A yellow representation does not prove a recall
decision, shipment, or completed market withdrawal.

**How to apply:** Preserve these distinctions in future safety, recall and
incident-resolution work. The initial write policy is active administrators only;
existing authorized readers keep their traceability scope. Do not infer quality
role mutation permission or add release-to-safe behavior without approval.

Incident retry identity must survive later batch-ID corrections.

**Why:** A successful incident response can be lost before a batch is renamed.
Comparing that retry to the current display ID incorrectly rejects the original
submission, while dropping the incident link would lose safety evidence.

**How to apply:** Keep original submission evidence immutable for retry
comparison, retain the incident identity, and move its current target association
atomically with authorized batch corrections. Never rewrite the original audit
to match the latest display ID.
