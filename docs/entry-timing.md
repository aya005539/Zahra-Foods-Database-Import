# Informational entry timing

Batch lists (desktop and mobile) and details use the same backend assessment on
read. Nothing is persisted or backfilled. Registration, approval, permissions,
timestamps, and validation are unchanged.

## Assumptions and configuration

Edit `artifacts/api-server/src/lib/entry-timing-config.ts`, then test and restart
the API service. Asia/Gaza, Morning Shift 06:00–14:00 and Evening Shift
14:00–22:00 are user-authorized **provisional assumptions pending confirmation**,
only for this informational assessment. They supersede older “undefined hours”
documentation only here, not as entry deadlines or authoritative shift history.
Changes reassess all reads against the current configuration, including old
records; this is not a retrospective shift-history system.

Configuration requires unique names, valid timezone and HH:mm times, nonempty,
nonoverlapping same-day windows. Overnight schedule windows are unsupported and
produce unknown; entry overnight after a valid production shift is delayed.
Adjacent windows may touch, but exact production-shift endpoints remain unknown
until inclusion/exclusion conventions are confirmed. Nanosecond precision is
preserved. Boundaries that are nonexistent or ambiguous during DST are rejected.
An explicit, valid absolute instant resolves its own DST occurrence; a wall time
alone never does.

## Evidence

Registered records require recognized state, matching timezone, explicit
production and original-entry instants, and agreeing recorded wall times.
Their wall times are checked for consistency, never substituted for missing instants.
The registered entry wall-clock copy may match either the original instant
exactly or its exact millisecond-truncated representation: registration copies
that timestamp through PostgreSQL's JavaScript `Date` result, which loses
sub-millisecond precision. This is not an arbitrary tolerance and does not apply
to production timestamps. Shift boundaries and ordering always use the full
original absolute instants, not the reduced-precision copy.
Missing, malformed or conflicting evidence remains unknown.
Production must be strictly inside its recorded dated shift. Entry cannot
precede production. Entry strictly after that dated shift ends is delayed, even
on another day with the same shift label. Entry inside it is same-shift.

The explanation always compares **current recorded production** with **original
save time**. It does not measure completion, submission or approval. Drafts may
be completed later, and corrections may change the production assertion.
It neither proves actual production nor guarantees timely data entry.

### Confirmed legacy interpretation

On 2026-10-21 the user confirmed that legacy production and entry wall times are
Asia/Gaza, Entered at is original entry, and the provisional hours apply to
historical Morning/Evening labels. The centralized `legacy` configuration enables
this read-only interpretation and maps Morning → Morning Shift and Evening →
Evening Shift. Disabling confirmation restores unknown assessments for legacy
records. Raw timestamps, labels, missing timezone metadata and registration state
remain untouched. The details explanation distinguishes this confirmed
interpretation from stored absolute-instant evidence.

Both local timestamps must resolve uniquely in Asia/Gaza (DST gaps and overlaps
are unknown). Missing fields, unknown labels, mixed timezone/instant provenance,
entry before production, production outside its shift and exact boundaries
remain unknown. No migration, backfill or status persistence is performed.

## Verification and manual checks

Run:

```
pnpm run typecheck
pnpm --filter @workspace/api-server exec tsx --test src/lib/entry-timing.test.ts src/lib/batches.test.ts src/lib/batches.integration.test.ts src/lib/batch-registration.test.ts
```

The registration test uses a disposable schema. Do not modify real timestamps to
manufacture statuses. The classifier fixtures use these local Asia/Gaza examples:

| Production | Original save | Recorded shift | Expected |
| --- | --- | --- | --- |
| 2026-10-20 09:00 | 2026-10-20 10:00 | Morning Shift | Same-shift entry |
| 2026-10-20 09:00 | 2026-10-20 15:00 | Morning Shift | Delayed entry |
| 2026-10-20 09:00 | 2026-10-21 09:00 | Morning Shift | Delayed entry |
| 2026-10-20 21:00 | 2026-10-21 01:00 | Evening Shift | Delayed entry |
| 2026-10-20 09:00 | 2026-10-20 14:00 | Morning Shift | Timing unknown |
| 2026-10-20 09:00 | 2026-10-20 08:00 | Morning Shift | Timing unknown |

In the app, sign in with assigned production access and open Production → Batch
records. Check Entry timing in the desktop table, then at a phone width check the
same badge in each card. Open a batch: its badge must match the list and its
explanation must include the reason, provisional schedule, timezone, dated window
when determinable, and original-save semantics. Legacy records now use the
confirmed interpretation above; drafts without production time remain unknown.

For a newly saved test batch, choose production within the current shift and
before the save time (not an endpoint): expect Same-shift entry. Choose yesterday's
09:00 and Morning Shift: expect Delayed entry. Choose Morning Shift with 15:00
production: expect Timing unknown. Saving remains allowed in every case.
Corrections and later completion must retain original Entered at, not use the
correction/submission time for the assessment.
