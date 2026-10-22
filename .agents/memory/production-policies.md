---
name: Production company policies
description: User-confirmed factory policies and limits on interpreting them.
---

Workers record batches within assigned lines; supervisors review and approve.
Active supervisors can also record on assigned lines. Their own explicit complete
submissions (including draft completion and returned resubmission) autoapprove;
ordinary edits and administrator submissions do not. Supervisors may never
manually approve their own records, including old pending ones.

**Why:** The user explicitly requested creator-specific automatic approval at
submission, not a general self-approval permission or historical backfill.

**How to apply:** Keep creator identity immutable, treat draft saves separately,
and preserve existing approval evidence on authorized approved corrections.

Incomplete drafts are allowed and must be clearly labelled. Authorized personnel
may correct approved records while preserving the original date. Every correction
requires a reason. The factory uses morning/evening shifts and Palestine time.

**Why:** The user explicitly confirmed these policies on 2026-10-20. They are
company decisions, not behavior inferred from the current foundation.

**How to apply:** Follow these rules in future planning and implementation.
Do not assume exact shift hours, a fixed UTC offset or reapproval rules. Preserve original
date evidence; clarify whether production-time corrections are permitted.
See `docs/production-data-policy-plan.md` for remaining decisions and proposals.


## New registration policies

On 2026-10-21 the user confirmed legacy wall-clock production and entry timestamps
are Asia/Gaza, Entered at is original entry, and Morning/Evening use provisional
06:00–14:00 / 14:00–22:00 hours for informational assessment.

**Why:** The user explicitly authorized classifying legacy records after being
told their stored timezone and original-save provenance were absent.

**How to apply:** Interpret only on read, disclose this confirmed basis, retain
raw historical values, and reject ambiguous DST times and conflicting evidence.
This supersedes the earlier blanket rule against interpreting legacy times only
for this informational assessment; it is not a timestamp backfill.

For informational entry timing only, the user authorized provisional Asia/Gaza
Morning 06:00–14:00 and Evening 14:00–22:00 assumptions pending confirmation.
Exact endpoint inclusion remains unconfirmed and must not be guessed.

**Why:** This explicit assessment scope supersedes the previously undefined hours,
but does not authorize deadlines, validation changes or authoritative shift history.

**How to apply:** Keep registration rules separate and retain unknown results where
evidence or boundary assignment is unreliable.

Manual unique identifiers; positive decimal kilograms without a three-decimal
restriction; existing accessible product choices only. Morning Shift and Evening
Shift are labels, not hour ranges. Anyone with recording permission may save a
draft without product, shift, output quantity or production time. New drafts also
require raw-material lot usage under the updated consumption policy below. There is no entry-delay limit,
same-shift deadline, backdate cutoff or future-time prohibition.

Use Asia/Gaza for new input and display; leave timezone-less history untouched.

**Why:** The user's detailed timestamp instruction takes precedence over their
conflicting Asia/Hebron dropdown answer. These registration rules were expressly
confirmed, unlike the earlier planning document's proposed precision/timing rules.

**How to apply:** Preserve these policies in subsequent workflows. Do not invent
a product catalog, infer approval from completeness, or reinterpret historical
timestamps. Draft editing and approval remain separate authorization scopes.

## Batch expiry policy

Expiry is an optional authoritative date, for both drafts and complete batches.
Do not calculate it from shelf life, production time, or ingredient dates, and do
not impose past/future or date-order restrictions without confirmation.

**Why:** The user explicitly limited expiry entry to recorded facts, not inferred
business rules or a new completeness requirement.

**How to apply:** Keep expiry date-only without timezone conversion. Changes to
expiry policy or historical backfills require separate authorization.

## Batch editing scope

The user explicitly requested editing after submission for all batches, including
historical and approved records, not just drafts or unapproved registrations.
Original entry timestamps and audit history remain protected; historical edits
do not establish that the record was approved or assign a timezone to it.

**Why:** On 2026-10-20 the user selected “All batches, including historical and
approved records” when asked to clarify the Edit button scope.

**How to apply:** Do not restore a blanket read-only restriction on historical
batches. Continue to enforce correction permissions. Approval itself remains a
separate workflow; unknown historical status is not proof of non-approval.

## Identity and access policy

Quality and traceability must be integrated into the existing Production system,
not delivered as a separate portal or a change to the design canvas.

**Why:** The user explicitly requested one integrated system.

**How to apply:** Reuse the shared application, identity and data boundaries for
future quality/traceability work.

Use shared authentication when available; otherwise temporary Replit Auth for
the MVP, documenting that staff need Replit accounts. New identities get no
permissions. Only an authorized administrator assigns roles and lines; users
cannot assign their own unless already active administrators. One assigned line is selected automatically, multiple
assignments allow choosing only those lines, and no assignments deny Production for non-administrators.
Supervisors view/approve only assigned lines; grant additional lines explicitly.
Correcting approved records requires its own explicit permission for non-administrators;
supervisors do not receive it automatically.

**Why:** The user explicitly confirmed this access policy before implementation.

**How to apply:** Enforce on both server and interface; do not promote first
sign-in automatically or create a separate login system. Authentication is shared; a future team provider should
replace the temporary identity adapter, not create a second set of access rules.

The user explicitly designated the existing first signed-in account as the initial
administrator. Treat this as a one-time nomination tied to its verified identity,
not a rule to auto-promote whichever account next signs in first.

**Why:** The user wants the same person recognized as administrator on subsequent
logins while other sign-ins do not automatically become administrators.

**How to apply:** Use persisted identity-linked grants; never select an
administrator dynamically from session order, display name or email.

## Administrator override

Active administrators have full access to all existing production lines and all
Production capabilities, including recording, approval, corrections and access
administration. They can manage their own access. Inactive accounts remain denied.
Do not require explicit assignments or a separate correction flag for admins.

**Why:** The user explicitly changed the earlier restrictive admin policy,
requesting that an administrator can do everything in the app.

**How to apply:** Apply this exception consistently in server checks and UI.
Keep non-admin scope unchanged. Preserve validation, audit reasons and safeguards
against disabling/demoting the last active administrator; full permission does not
mean bypassing data integrity or creating workflows outside the current task.

## Requested sign-in direction

The user wants direct Google-account sign-in while retaining the existing
administrator and administrator-assigned staff roles/lines.

**Why:** Staff should not need Replit accounts just to use Production.

**How to apply:** Preserve identity-to-permission mappings when changing providers.
Do not replace the administrator with the first new Google login, grant roles
from Google profile claims, or treat a matching display name as account ownership.
Provider changes must follow the supported migration path, not overwrite grants.

## Explicit pre-sign-in administrator invitations

The user approved nominating an administrator by email before their first Replit
sign-in. This is a narrow exception to the earlier no-role-on-sign-in policy,
not permission to grant roles to arbitrary matching emails.

**Why:** The user wants a nominated person to enter directly as admin without
first copying their account identifier and waiting for a second approval.

**How to apply:** Require an explicit active-admin invitation and verified
ownership from the validated identity provider. Preserve existing access
decisions, including disabled accounts; never infer ownership from display names
or create a standing email rule that restores revoked privileges on later login.

## Manual customer orders

Sales employees manually record customer orders received through WhatsApp or
phone. This workflow is not an automatic message import or a phone integration.
Managers and admins may also enter orders; the creator must not be assumed to
have the sales role. Taken by can name a different person from the creator.

**Why:** The user explicitly clarified the business workflow and asked to retain
custom channels and historical values, rather than normalize or backfill them.

**How to apply:** Describe new manual entry separately from historical imports.
Preserve the existing received/logged wall-clock convention; this workflow
clarification does not authorize a timezone-policy change.


## Finished-lot management policy

Active administrators, production recorders (including eligible supervisors),
and sales staff may create/edit finished lots. Non-admins must control every old
and proposed batch's line; partially visible lots are read-only. Sales permission
does not extend to recording production batches. Quantity is optional free text,
not inventory or an allocation across linked batches.

**Why:** The user explicitly confirmed these role and scope boundaries.

**How to apply:** Keep linking authorization separate from batch-recording
capabilities and never drop hidden relationships to make an edit succeed.

## Capacity evidence

Capacity management is a read-only view of recorded schedules, not an inference
from order demand. Preserve independent records for the same line/date, unknown
quantities, and negative remaining values.

**Why:** The user explicitly excluded reservations, allocation, reconciliation,
backfills and schedule editing from the capacity view.

**How to apply:** Future capacity work must not silently equate orders with
committed load or normalize historical schedule evidence. Changes to these
business rules require separate authorization.


## Reservation planning safety policy

Committed production quantities include existing production reservations.
Available capacity is capacity minus committed; never subtract reservations
again. The project owner/admin may create reservations and approve production
plans subject to capacity validation; over-capacity reservations must be rejected.

**Why:** The user explicitly confirmed inclusion and admin authorization on
2026-10-20, superseding the earlier unresolved inclusion question.

Approval creates reservations and commits capacity once; proposed plans hold
nothing. Admin cancellation releases capacity only for unstarted reservations
with no batch links. Completion releases nothing.

**Why:** The user explicitly accepted these lifecycle rules on 2026-10-20.

**How to apply:** Do not ask these settled accounting/lifecycle questions again.
Use verified active admin access, not an inferred owner identity. Which historical
orders are already covered remains unverified: preserve them and keep
whatsapp_orders read-only, never automatically reserve historical demand.

## Raw-material consumption evidence

New registrations require at least one lot and a positive consumed quantity per
lot, including drafts. The user changed the earlier optional-usage policy and
asked for a browsable searchable list with selected-lot details (including expiry).
Historical missing links mean not recorded, and linked lots without quantities remain
unknown. Do not infer consumption from output, backfill history, or interpret
recording as inventory deduction or proof of exhaustive usage.

**Why:** On 2026-10-20 the user explicitly said “make it not optional” and requested
list-based lot selection and visible lot data to make entry clearer.

**How to apply:** Keep production output's precision policy separate from the
existing storage limits for consumed quantities. Future correction or inventory
work needs separate authorization.
