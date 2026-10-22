# Admin invitations before first sign-in

On **Access → Administrator invitations**, an active administrator enters an
email and reason and acknowledges full administrator privileges. No email is
sent: the administrator tells the person to sign in using Replit.

An invitation is single-use, expires after seven days, and can be revoked before
acceptance. Expired invitations must be revoked before another can be created
for that email. Accepted invitations are history; manage the account's access
in the ordinary staff directory, not through invitation revocation.

## Security boundary

- Only validated OIDC ID-token claims from the callback may redeem an invitation.
  `email_verified` must be the boolean `true`. Missing, false, or string values
  do not qualify. Email is not taken from request bodies or cached sessions.
- Replit's public discovery metadata advertises `email_verified` in its supported
  claims. This is capability evidence, not an assumption that every user has it.
- Email matching trims surrounding spaces and ignores case; it does not remove
  dots or plus suffixes, infer aliases, or match display names.
- An explicit existing access record always wins, including a disabled or
  non-admin record. No implicit promotion, reactivation, or changed line assignments.
- The original inviter must still be an active administrator at acceptance.
- More than one known sign-in subject with the same normalized email blocks
  automatic acceptance. An administrator must resolve access explicitly.
- Invitation creation, cancellation, acceptance and existing access mutations
  share the access-administration advisory lock. Identity upsert, grant creation,
  acceptance and audit events commit together before a session is issued.
- Retries cannot grant twice. Cancellation that commits before redemption wins.
- Every invitation action is audited; acceptance also records the access grant.
- The sign-in response does not expose invitation state publicly.

## Storage and rollout

`lib/db/admin-invitations.sql` adds only `admin_email_invitations` with foreign
keys to administrators, lifecycle consistency checks, one outstanding invitation
per normalized email and a newest-first list index. It changes no existing grants.

The development-only setup uses `lib/db/setup-admin-invitations.mjs`; post-merge
setup includes it. No startup or deployment-build migration was added, and the
partial Drizzle schema must not be pushed over the factory schema.

Development storage has been applied. Production has not been modified; publishing
must include the additive table through the normal schema deployment process.

## Verification

The disposable-database suite:

```sh
pnpm --filter @workspace/api-server exec tsx --test ../../lib/db/admin-invitations.test.mjs
```

Covers permissions, strict requests, CSRF, case-insensitive matching, invalid/
missing verification, mismatched email, expiration, cancellation, disabled
existing grants, demoted inviters, ambiguous subjects, audit-failure rollback,
duplicate redemption, concurrent creation, cancel-versus-sign-in and pagination.
Fixtures live in a separate asserted disposable database, not business tables.

Browser verification also passed using synthetic OIDC identities through the
actual callback: UI invitation creation, verified first sign-in, case-normalized
matching, accepted status, repeat sign-in without duplicate access/audits, UI
revocation blocking acceptance, and a missing verification claim refusing access
until a later verified sign-in. The 390px form and revoke dialog fit without page
overflow. Only synthetic invitations, users, grants, sessions and audits were
created for testing, then removed. Original workflows and authentication settings
were restored. This verifies app behavior with signed test claims; it does not
claim that any particular real account has a verified email.
